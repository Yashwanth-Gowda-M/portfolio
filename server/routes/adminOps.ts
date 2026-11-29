import { Router } from 'express';
import { z } from 'zod';
import { config, getIntegrationStatus } from '../config.js';
import { getSupabaseAdmin } from '../supabase.js';
import { recordSecurityEvent, requireAdminAuth, sanitizeExternalUrl } from '../security.js';
import {
  adminHandBackToAi,
  adminTakeoverSession,
  processDueEscalations,
} from '../escalation.js';
import { broadcastToAdmins, broadcastToVisitorSession } from '../realtime.js';
import { invalidateAiContextCache } from '../ai.js';

export const adminOpsRouter = Router();
adminOpsRouter.use(requireAdminAuth);

// Admin Dashboard Overview
adminOpsRouter.get('/overview', async (_req, res) => {
  await processDueEscalations();
  const supabase = getSupabaseAdmin();

  const [
    visitorsRes,
    waitingRes,
    takeoverRes,
    unansweredRes,
    kbActiveRes,
    secHighRes,
    projectsRes,
    recentEventsRes,
  ] = await Promise.all([
    supabase.from('visitor_sessions').select('id', { count: 'exact', head: true }),
    supabase.from('visitor_sessions').select('id', { count: 'exact', head: true }).eq('status', 'WAITING_FOR_ADMIN'),
    supabase.from('visitor_sessions').select('id', { count: 'exact', head: true }).eq('status', 'ADMIN_TAKEOVER'),
    supabase.from('unanswered_questions').select('id', { count: 'exact', head: true }).in('status', ['PENDING', 'TIMED_OUT']),
    supabase.from('ai_knowledge_base').select('id', { count: 'exact', head: true }).eq('is_active', true),
    supabase.from('security_events').select('id', { count: 'exact', head: true }).in('severity', ['HIGH', 'CRITICAL']),
    supabase.from('projects').select('id', { count: 'exact', head: true }),
    supabase.from('security_events').select('*').order('created_at', { ascending: false }).limit(8),
  ]);

  res.json({
    metrics: {
      totalVisitors: visitorsRes.count || 0,
      waitingForAdmin: waitingRes.count || 0,
      activeTakeovers: takeoverRes.count || 0,
      pendingUnanswered: unansweredRes.count || 0,
      activeKbEntries: kbActiveRes.count || 0,
      highSecurityAlerts: secHighRes.count || 0,
      totalProjects: projectsRes.count || 0,
    },
    recentSecurityEvents: recentEventsRes.data || [],
    integrations: getIntegrationStatus(),
  });
});

// Visitors Management
adminOpsRouter.get('/visitors', async (_req, res) => {
  await processDueEscalations();
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('visitor_sessions')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json({ visitors: data || [] });
});

// Live Chats & Unanswered Questions
adminOpsRouter.get('/chats', async (_req, res) => {
  await processDueEscalations();
  const supabase = getSupabaseAdmin();

  const [sessionsRes, unansweredRes, messagesRes] = await Promise.all([
    supabase.from('visitor_sessions').select('*').order('last_message_at', { ascending: false }),
    supabase.from('unanswered_questions').select('*').order('created_at', { ascending: false }),
    supabase.from('chat_messages').select('*').order('created_at', { ascending: false }).limit(200),
  ]);

  if (sessionsRes.error) return res.status(500).json({ error: sessionsRes.error.message });

  const latestBySession = new Map<string, unknown>();
  for (const m of messagesRes.data || []) {
    if (!latestBySession.has(m.session_id)) {
      latestBySession.set(m.session_id, m);
    }
  }

  const sessions = (sessionsRes.data || []).map((s) => ({
    ...s,
    latestMessage: latestBySession.get(s.id) || null,
  }));

  res.json({
    sessions,
    unansweredQuestions: unansweredRes.data || [],
  });
});

adminOpsRouter.get('/chats/:sessionId', async (req, res) => {
  await processDueEscalations();
  const supabase = getSupabaseAdmin();
  const { sessionId } = req.params;

  const [sessionRes, msgsRes, uqRes] = await Promise.all([
    supabase.from('visitor_sessions').select('*').eq('id', sessionId).maybeSingle(),
    supabase.from('chat_messages').select('*').eq('session_id', sessionId).order('created_at', { ascending: true }),
    supabase.from('unanswered_questions').select('*').eq('session_id', sessionId).order('created_at', { ascending: false }),
  ]);

  if (sessionRes.error || !sessionRes.data) {
    return res.status(404).json({ error: 'Visitor session not found.' });
  }

  // Mark unread messages as read when admin opens session
  await supabase.from('visitor_sessions').update({ unread_admin_count: 0 }).eq('id', sessionId);

  res.json({
    session: { ...sessionRes.data, unread_admin_count: 0 },
    messages: msgsRes.data || [],
    unansweredQuestions: uqRes.data || [],
  });
});

adminOpsRouter.post('/chats/:sessionId/takeover', async (req, res) => {
  try {
    const result = await adminTakeoverSession(req.params.sessionId, req.admin!.email);
    if (!result) return res.status(404).json({ error: 'Session not found.' });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Takeover failed' });
  }
});

adminOpsRouter.post('/chats/:sessionId/handback', async (req, res) => {
  try {
    const result = await adminHandBackToAi(req.params.sessionId, req.admin!.email);
    if (!result) return res.status(404).json({ error: 'Session not found or already closed.' });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Handback failed' });
  }
});

adminOpsRouter.post('/chats/:sessionId/close', async (req, res) => {
  const supabase = getSupabaseAdmin();
  const { sessionId } = req.params;

  await supabase
    .from('escalation_jobs')
    .update({ status: 'CANCELLED', outcome: 'SESSION_CLOSED', processed_at: new Date().toISOString() })
    .eq('session_id', sessionId)
    .eq('status', 'PENDING');

  const { data: session, error } = await supabase
    .from('visitor_sessions')
    .update({ status: 'CLOSED', escalation_deadline_at: null })
    .eq('id', sessionId)
    .select()
    .single();

  if (error || !session) return res.status(404).json({ error: 'Session not found.' });

  const { data: sysMsg } = await supabase
    .from('chat_messages')
    .insert({
      session_id: sessionId,
      sender_type: 'SYSTEM',
      sender_name: 'System',
      content: 'This conversation has been closed by the administrator.',
      metadata: { type: 'SESSION_CLOSED' },
    })
    .select()
    .single();

  if (sysMsg) broadcastToVisitorSession(sessionId, 'chat:message', sysMsg);
  broadcastToVisitorSession(sessionId, 'session:status', { status: 'CLOSED' });
  broadcastToAdmins('session:updated', { session, message: sysMsg });

  res.json({ ok: true, session, message: sysMsg });
});

const adminMsgSchema = z.object({
  message: z.string().trim().min(1).max(3000),
});

adminOpsRouter.post('/chats/:sessionId/message', async (req, res) => {
  const parsed = adminMsgSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Message cannot be empty.' });

  const supabase = getSupabaseAdmin();
  const { sessionId } = req.params;

  const { data: session } = await supabase.from('visitor_sessions').select('*').eq('id', sessionId).maybeSingle();
  if (!session) return res.status(404).json({ error: 'Session not found.' });
  if (session.status === 'CLOSED') return res.status(409).json({ error: 'Session is closed.' });

  // Automatically engage takeover if admin replies while WAITING_FOR_ADMIN or AI_ACTIVE
  if (session.status !== 'ADMIN_TAKEOVER') {
    await adminTakeoverSession(sessionId, req.admin!.email);
  }

  const { data: adminMsg, error } = await supabase
    .from('chat_messages')
    .insert({
      session_id: sessionId,
      sender_type: 'ADMIN',
      sender_name: req.admin!.displayName || 'Yashwanth',
      content: parsed.data.message,
      metadata: { adminEmail: req.admin!.email },
    })
    .select()
    .single();

  if (error || !adminMsg) return res.status(500).json({ error: error?.message || 'Failed to send message.' });

  await supabase
    .from('visitor_sessions')
    .update({ last_message_at: new Date().toISOString(), unread_admin_count: 0 })
    .eq('id', sessionId);

  broadcastToVisitorSession(sessionId, 'chat:message', adminMsg);
  broadcastToAdmins('chat:message', { sessionId, message: adminMsg });

  res.json({ ok: true, message: adminMsg });
});

// Add Unanswered Question directly to Knowledge Base
const addToKbSchema = z.object({
  category: z.string().trim().min(1).max(100),
  title: z.string().trim().min(1).max(300),
  content: z.string().trim().min(1).max(5000),
  keywords: z.array(z.string().trim()).optional().default([]),
});

adminOpsRouter.post('/unanswered/:id/add-to-kb', async (req, res) => {
  const parsed = addToKbSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });

  const supabase = getSupabaseAdmin();
  const { id } = req.params;

  const { data: kbRow, error: kbErr } = await supabase
    .from('ai_knowledge_base')
    .insert({
      category: parsed.data.category,
      title: parsed.data.title,
      content: parsed.data.content,
      keywords: parsed.data.keywords,
      is_active: true,
      created_by: req.admin!.email,
      updated_by: req.admin!.email,
    })
    .select()
    .single();

  if (kbErr || !kbRow) return res.status(500).json({ error: kbErr?.message || 'KB insert failed' });

  await supabase.from('ai_knowledge_history').insert({
    kb_id: kbRow.id,
    action: 'CREATE',
    category: kbRow.category,
    title: kbRow.title,
    content: kbRow.content,
    is_active: true,
    changed_by: req.admin!.email,
  });

  await supabase
    .from('unanswered_questions')
    .update({
      status: 'ADDED_TO_KB',
      resolved_kb_id: kbRow.id,
      resolved_answer: parsed.data.content,
      resolved_at: new Date().toISOString(),
    })
    .eq('id', id);

  invalidateAiContextCache();
  res.json({ ok: true, kbEntry: kbRow });
});

// Knowledge Base CRUD + History + Custom Instructions
adminOpsRouter.get('/kb', async (req, res) => {
  const supabase = getSupabaseAdmin();
  const q = String(req.query.q || '').trim().toLowerCase();
  const category = String(req.query.category || '').trim();

  const [entriesRes, historyRes, instrRes] = await Promise.all([
    supabase.from('ai_knowledge_base').select('*').order('category', { ascending: true }).order('sort_order', { ascending: true }),
    supabase.from('ai_knowledge_history').select('*').order('created_at', { ascending: false }).limit(100),
    supabase.from('ai_instructions').select('*').eq('instruction_key', 'default').maybeSingle(),
  ]);

  let entries = entriesRes.data || [];
  if (category && category !== 'ALL') {
    entries = entries.filter((e) => e.category === category);
  }
  if (q) {
    entries = entries.filter(
      (e) =>
        e.title.toLowerCase().includes(q) ||
        e.content.toLowerCase().includes(q) ||
        e.category.toLowerCase().includes(q)
    );
  }

  res.json({
    entries,
    history: historyRes.data || [],
    instructions: instrRes.data || {
      instruction_key: 'default',
      system_instructions: '',
      greeting_message: "Hi, I'm Yashwanth's portfolio AI assistant. How can I help you?",
      is_active: true,
    },
  });
});

const kbEntrySchema = z.object({
  id: z.string().uuid().optional(),
  category: z.string().trim().min(1).max(100),
  title: z.string().trim().min(1).max(300),
  content: z.string().trim().min(1).max(8000),
  keywords: z.array(z.string().trim()).optional().default([]),
  is_active: z.boolean().optional().default(true),
  sort_order: z.coerce.number().int().optional().default(0),
});

adminOpsRouter.post('/kb', async (req, res) => {
  const parsed = kbEntrySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
  const { id, ...fields } = parsed.data;
  const supabase = getSupabaseAdmin();

  if (id) {
    const { data, error } = await supabase
      .from('ai_knowledge_base')
      .update({ ...fields, updated_by: req.admin!.email })
      .eq('id', id)
      .select()
      .single();
    if (error || !data) return res.status(500).json({ error: error?.message || 'Update failed' });

    await supabase.from('ai_knowledge_history').insert({
      kb_id: data.id,
      action: 'UPDATE',
      category: data.category,
      title: data.title,
      content: data.content,
      is_active: data.is_active,
      changed_by: req.admin!.email,
    });
    invalidateAiContextCache();
    return res.json({ ok: true, entry: data });
  }

  const { data, error } = await supabase
    .from('ai_knowledge_base')
    .insert({ ...fields, created_by: req.admin!.email, updated_by: req.admin!.email })
    .select()
    .single();
  if (error || !data) return res.status(500).json({ error: error?.message || 'Create failed' });

  await supabase.from('ai_knowledge_history').insert({
    kb_id: data.id,
    action: 'CREATE',
    category: data.category,
    title: data.title,
    content: data.content,
    is_active: data.is_active,
    changed_by: req.admin!.email,
  });

  invalidateAiContextCache();
  res.json({ ok: true, entry: data });
});

adminOpsRouter.patch('/kb/:id/toggle', async (req, res) => {
  const supabase = getSupabaseAdmin();
  const { data: existing } = await supabase.from('ai_knowledge_base').select('*').eq('id', req.params.id).maybeSingle();
  if (!existing) return res.status(404).json({ error: 'KB entry not found.' });

  const nextState = !existing.is_active;
  const { data, error } = await supabase
    .from('ai_knowledge_base')
    .update({ is_active: nextState, updated_by: req.admin!.email })
    .eq('id', req.params.id)
    .select()
    .single();

  if (error || !data) return res.status(500).json({ error: error?.message || 'Toggle failed' });

  await supabase.from('ai_knowledge_history').insert({
    kb_id: data.id,
    action: 'TOGGLE',
    category: data.category,
    title: data.title,
    content: data.content,
    is_active: nextState,
    changed_by: req.admin!.email,
  });

  invalidateAiContextCache();
  res.json({ ok: true, entry: data });
});

adminOpsRouter.delete('/kb/:id', async (req, res) => {
  const supabase = getSupabaseAdmin();
  const { data: existing } = await supabase.from('ai_knowledge_base').select('*').eq('id', req.params.id).maybeSingle();
  if (!existing) return res.status(404).json({ error: 'KB entry not found.' });

  await supabase.from('ai_knowledge_history').insert({
    kb_id: null,
    action: 'DELETE',
    category: existing.category,
    title: existing.title,
    content: existing.content,
    is_active: false,
    changed_by: req.admin!.email,
  });

  const { error } = await supabase.from('ai_knowledge_base').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });

  invalidateAiContextCache();
  res.json({ ok: true });
});

const aiInstructionsSchema = z.object({
  system_instructions: z.string().max(6000),
  greeting_message: z.string().trim().min(1).max(600),
  is_active: z.boolean().optional().default(true),
});

adminOpsRouter.post('/kb/instructions', async (req, res) => {
  const parsed = aiInstructionsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
  const supabase = getSupabaseAdmin();

  const { data, error } = await supabase
    .from('ai_instructions')
    .upsert(
      {
        instruction_key: 'default',
        system_instructions: parsed.data.system_instructions,
        greeting_message: parsed.data.greeting_message,
        is_active: parsed.data.is_active,
        updated_by: req.admin!.email,
      },
      { onConflict: 'instruction_key' }
    )
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  invalidateAiContextCache();
  res.json({ ok: true, instructions: data });
});

// Security Events & Audit Logs
adminOpsRouter.get('/security', async (_req, res) => {
  const supabase = getSupabaseAdmin();
  const [eventsRes, notifRes, sessionsRes] = await Promise.all([
    supabase.from('security_events').select('*').order('created_at', { ascending: false }).limit(150),
    supabase.from('notification_logs').select('*').order('created_at', { ascending: false }).limit(100),
    supabase
      .from('admin_sessions')
      .select('id, email, ip_address, user_agent, expires_at, revoked_at, last_seen_at, created_at')
      .order('created_at', { ascending: false })
      .limit(30),
  ]);

  res.json({
    events: eventsRes.data || [],
    notifications: notifRes.data || [],
    adminSessions: sessionsRes.data || [],
  });
});

adminOpsRouter.post('/security/sessions/:id/revoke', async (req, res) => {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from('admin_sessions')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });

  await recordSecurityEvent({
    eventType: 'ADMIN_SESSION_REVOKED',
    severity: 'MEDIUM',
    actorEmail: req.admin!.email,
    path: req.originalUrl,
    details: { revokedSessionId: req.params.id },
  });

  res.json({ ok: true });
});

// Application Settings (Website Config, Resume Config, Admin Config)
adminOpsRouter.get('/settings', async (_req, res) => {
  const supabase = getSupabaseAdmin();
  const [siteRes, resumeRes, adminsRes, contactRes] = await Promise.all([
    supabase.from('website_configs').select('*').order('updated_at', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('resume_configs').select('*').order('updated_at', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('admin_configs').select('id, email, display_name, role, is_active, last_login_at, created_at'),
    supabase.from('contact_info').select('whatsapp_url, instagram_url').limit(1).maybeSingle(),
  ]);

  res.json({
    websiteConfig: siteRes.data || null,
    resumeConfig: resumeRes.data || null,
    admins: adminsRes.data || [],
    fallbackLinks: {
      whatsappUrl: contactRes.data?.whatsapp_url || '',
      instagramUrl: contactRes.data?.instagram_url || '',
    },
    integrations: getIntegrationStatus(),
    envAllowlistCount: config.adminEmail ? 1 : 0,
  });
});

const settingsSchema = z.object({
  websiteConfig: z.object({
    site_title: z.string().trim().min(1).max(160),
    site_description: z.string().trim().max(400),
    brand_prompt_text: z.string().trim().min(1).max(40),
    hero_status_label: z.string().trim().min(1).max(120),
    contact_subtitle: z.string().trim().max(240),
    footer_text: z.string().trim().max(240),
    default_theme: z.enum(['dark', 'light']),
  }),
  resumeConfig: z.object({
    filename_prefix: z.string().trim().min(1).max(100),
    header_note: z.string().trim().max(200).optional().default(''),
    ats_footer: z.string().trim().max(200).optional().default(''),
    include_sections: z.object({
      summary: z.boolean(),
      skills: z.boolean(),
      experience: z.boolean(),
      projects: z.boolean(),
      education: z.boolean(),
      certifications: z.boolean(),
      achievements: z.boolean(),
    }),
  }),
  fallbackLinks: z
    .object({
      whatsappUrl: z.string().trim().max(500).optional().default(''),
      instagramUrl: z.string().trim().max(500).optional().default(''),
    })
    .optional(),
});

adminOpsRouter.post('/settings', async (req, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
  const supabase = getSupabaseAdmin();

  const { data: existingSite } = await supabase.from('website_configs').select('id').limit(1).maybeSingle();
  if (existingSite) {
    await supabase.from('website_configs').update(parsed.data.websiteConfig).eq('id', existingSite.id);
  } else {
    await supabase.from('website_configs').insert(parsed.data.websiteConfig);
  }

  const { data: existingResume } = await supabase.from('resume_configs').select('id').limit(1).maybeSingle();
  if (existingResume) {
    await supabase
      .from('resume_configs')
      .update({ ...parsed.data.resumeConfig, is_active: true })
      .eq('id', existingResume.id);
  } else {
    await supabase.from('resume_configs').insert({ ...parsed.data.resumeConfig, is_active: true });
  }

  if (parsed.data.fallbackLinks) {
    const { data: existingContact } = await supabase.from('contact_info').select('id').limit(1).maybeSingle();
    if (existingContact) {
      await supabase
        .from('contact_info')
        .update({
          whatsapp_url: sanitizeExternalUrl(parsed.data.fallbackLinks.whatsappUrl),
          instagram_url: sanitizeExternalUrl(parsed.data.fallbackLinks.instagramUrl),
        })
        .eq('id', existingContact.id);
    }
  }

  res.json({ ok: true });
});
