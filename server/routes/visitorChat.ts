import { Router } from 'express';
import { z } from 'zod';
import { config, getRequestOrigin } from '../config.js';
import { getSupabaseAdmin, isSupabaseConfigured } from '../supabase.js';
import {
  VISITOR_COOKIE_NAME,
  checkRateLimit,
  clearAuthCookie,
  generateOtpCode,
  generateSessionToken,
  getClientMeta,
  hashSecretValue,
  requireVisitorAuth,
  safeTimingEqual,
  setAuthCookie,
} from '../security.js';
import { EmailTemplates, sendResendEmail, sendVisitorOtpEmail } from '../email.js';
import { AiServiceError, generateGroundedResponse, loadAiContext, parseGeminiError } from '../ai.js';
import { processDueEscalations, triggerOutOfKbEscalation } from '../escalation.js';
import { broadcastToAdmins, broadcastToVisitorSession } from '../realtime.js';

export const visitorChatRouter = Router();

const onboardingSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  visitorCategory: z.enum(['HR', 'Consultancy', 'Hiring Manager', 'Visitor', 'Other']),
  profileSource: z.enum(['WhatsApp Forward', 'Reference', 'Naukri', 'LinkedIn', 'Other']),
  mobileCountryCode: z.string().trim().regex(/^\+\d{1,4}$/, 'Invalid country code'),
  mobileNumber: z.string().trim().regex(/^\d{6,15}$/, 'Enter a valid mobile number (digits only)'),
  email: z.string().trim().email().max(254),
});

const verifyVisitorOtpSchema = z.object({
  email: z.string().trim().email().max(254),
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit code'),
});

const sendMessageSchema = z.object({
  message: z.string().trim().min(1).max(2000),
});

visitorChatRouter.post('/auth/request-otp', async (req, res) => {
  if (!isSupabaseConfigured()) {
    return res.status(503).json({ error: 'Database service unavailable.' });
  }

  const parsed = onboardingSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Please complete all required verification fields.',
    });
  }

  const data = parsed.data;
  const email = data.email.toLowerCase();
  const meta = getClientMeta(req);

  const ipRate = checkRateLimit(`visitor-otp-ip:${meta.ipAddress}`, 12, 15 * 60 * 1000);
  if (!ipRate.allowed) {
    return res.status(429).json({
      error: `Too many verification requests. Please retry in ${ipRate.retryAfterSec}s.`,
    });
  }

  const emailRate = checkRateLimit(`visitor-otp-email:${email}`, 5, 15 * 60 * 1000);
  if (!emailRate.allowed) {
    return res.status(429).json({
      error: `Too many OTP requests for this email. Please retry in ${emailRate.retryAfterSec}s.`,
    });
  }

  const supabase = getSupabaseAdmin();

  const { data: latestOtp } = await supabase
    .from('otp_verifications')
    .select('resend_available_at')
    .eq('purpose', 'VISITOR_VERIFY')
    .eq('email', email)
    .is('verified_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (latestOtp && new Date(latestOtp.resend_available_at).getTime() > Date.now()) {
    const waitSec = Math.ceil((new Date(latestOtp.resend_available_at).getTime() - Date.now()) / 1000);
    return res.status(429).json({
      error: `Please wait ${waitSec}s before resending OTP.`,
      retryAfterSeconds: waitSec,
    });
  }

  const otp = generateOtpCode();
  const now = Date.now();
  const expiresAt = new Date(now + config.otpExpirySeconds * 1000).toISOString();
  const resendAvailableAt = new Date(now + config.otpResendCooldownSeconds * 1000).toISOString();

  const { error: insertErr } = await supabase.from('otp_verifications').insert({
    purpose: 'VISITOR_VERIFY',
    email,
    otp_hash: hashSecretValue(`VISITOR:${email}:${otp}`),
    max_attempts: config.otpMaxAttempts,
    expires_at: expiresAt,
    resend_available_at: resendAvailableAt,
    ip_address: meta.ipAddress,
    user_agent: meta.userAgent,
    metadata: {
      fullName: data.fullName,
      visitorCategory: data.visitorCategory,
      profileSource: data.profileSource,
      mobileCountryCode: data.mobileCountryCode,
      mobileNumber: data.mobileNumber,
      email,
    },
  });

  if (insertErr) {
    return res.status(500).json({ error: 'Unable to initiate OTP verification.' });
  }

  const tpl = EmailTemplates.visitorOtp({
    fullName: data.fullName,
    otp,
    expiryMinutes: Math.max(1, Math.round(config.otpExpirySeconds / 60)),
  });

  const emailRes = await sendVisitorOtpEmail({
    to: email,
    subject: tpl.subject,
    html: tpl.html,
    templateName: 'visitor_otp',
    metadata: { email },
  });

  if (!emailRes.ok) {
    return res.status(503).json({
      error: `Email delivery unavailable: ${emailRes.error}`,
    });
  }

  return res.json({
    ok: true,
    expiresInSeconds: config.otpExpirySeconds,
    resendCooldownSeconds: config.otpResendCooldownSeconds,
    message: `Verification OTP sent to ${email}.`,
  });
});

visitorChatRouter.post('/auth/verify-otp', async (req, res) => {
  if (!isSupabaseConfigured()) {
    return res.status(503).json({ error: 'Database service unavailable.' });
  }

  const parsed = verifyVisitorOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Please provide a valid email and 6-digit OTP.' });
  }

  const email = parsed.data.email.toLowerCase();
  const otp = parsed.data.otp;
  const meta = getClientMeta(req);

  const supabase = getSupabaseAdmin();
  const { data: challenge } = await supabase
    .from('otp_verifications')
    .select('*')
    .eq('purpose', 'VISITOR_VERIFY')
    .eq('email', email)
    .is('verified_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!challenge) {
    return res.status(400).json({ error: 'No pending OTP found. Please request a new code.' });
  }

  if (new Date(challenge.expires_at).getTime() <= Date.now()) {
    return res.status(400).json({ error: 'OTP expired. Please request a new verification code.' });
  }

  if (challenge.attempts >= challenge.max_attempts) {
    return res.status(429).json({ error: 'Maximum OTP attempts exceeded. Please request a new code.' });
  }

  const expectedHash = hashSecretValue(`VISITOR:${email}:${otp}`);
  if (!safeTimingEqual(challenge.otp_hash, expectedHash)) {
    await supabase
      .from('otp_verifications')
      .update({ attempts: challenge.attempts + 1 })
      .eq('id', challenge.id);
    return res.status(401).json({ error: 'Incorrect OTP. Please try again.' });
  }

  await supabase
    .from('otp_verifications')
    .update({ verified_at: new Date().toISOString() })
    .eq('id', challenge.id);

  const details = (challenge.metadata || {}) as {
    fullName?: string;
    visitorCategory?: string;
    profileSource?: string;
    mobileCountryCode?: string;
    mobileNumber?: string;
  };

  const rawToken = generateSessionToken();
  const tokenHash = hashSecretValue(rawToken);
  const nowIso = new Date().toISOString();

  const { data: session, error: sessionErr } = await supabase
    .from('visitor_sessions')
    .insert({
      session_token_hash: tokenHash,
      full_name: details.fullName || 'Verified Visitor',
      visitor_category: details.visitorCategory || 'Visitor',
      profile_source: details.profileSource || 'Other',
      mobile_country_code: details.mobileCountryCode || '+91',
      mobile_number: details.mobileNumber || '',
      email,
      is_verified: true,
      verified_at: nowIso,
      status: 'AI_ACTIVE',
      ip_address: meta.ipAddress,
      user_agent: meta.userAgent,
      device_meta: {
        acceptLanguage: req.headers['accept-language'] || '',
      },
      last_message_at: nowIso,
    })
    .select()
    .single();

  if (sessionErr || !session) {
    return res.status(500).json({ error: 'Failed to create verified visitor session.' });
  }

  // Initial AI greeting message persisted in chat_messages
  const { data: instr } = await supabase
    .from('ai_instructions')
    .select('greeting_message')
    .eq('instruction_key', 'default')
    .eq('is_active', true)
    .maybeSingle();

  const greetingText =
    instr?.greeting_message ||
    `Welcome ${session.full_name}! Your identity is verified. Ask me anything about Yashwanth's experience, skills, certifications, or projects.`;

  const { data: welcomeMsg } = await supabase
    .from('chat_messages')
    .insert({
      session_id: session.id,
      sender_type: 'AI',
      sender_name: 'AI Assistant',
      content: greetingText,
      metadata: { type: 'WELCOME' },
    })
    .select()
    .single();

  setAuthCookie(req, res, VISITOR_COOKIE_NAME, rawToken, config.visitorSessionMaxAgeSeconds);

  // Instant admin notification (WebSocket + Resend)
  broadcastToAdmins('visitor:verified', { session, welcomeMsg });

  if (config.adminEmail) {
    const tpl = EmailTemplates.newVisitorVerified({
      fullName: session.full_name,
      visitorCategory: session.visitor_category,
      profileSource: session.profile_source,
      mobile: `${session.mobile_country_code} ${session.mobile_number}`,
      email: session.email,
      sessionId: session.id,
      origin: getRequestOrigin(req),
    });
    await sendResendEmail({
      to: config.adminEmail,
      subject: tpl.subject,
      html: tpl.html,
      templateName: 'new_visitor_verified',
      metadata: { sessionId: session.id },
    });
  }

  return res.json({
    ok: true,
    session: {
      id: session.id,
      fullName: session.full_name,
      visitorCategory: session.visitor_category,
      profileSource: session.profile_source,
      email: session.email,
      status: session.status,
    },
    messages: welcomeMsg ? [welcomeMsg] : [],
  });
});

visitorChatRouter.get('/session', requireVisitorAuth, async (req, res) => {
  await processDueEscalations();
  const supabase = getSupabaseAdmin();

  const [{ data: session }, { data: messages }] = await Promise.all([
    supabase
      .from('visitor_sessions')
      .select('id, full_name, visitor_category, profile_source, email, status, escalation_status, escalation_deadline_at')
      .eq('id', req.visitor!.sessionId)
      .single(),
    supabase
      .from('chat_messages')
      .select('*')
      .eq('session_id', req.visitor!.sessionId)
      .order('created_at', { ascending: true }),
  ]);

  return res.json({
    authenticated: true,
    session,
    messages: messages || [],
  });
});

visitorChatRouter.get('/chat/messages', requireVisitorAuth, async (req, res) => {
  await processDueEscalations();
  const supabase = getSupabaseAdmin();

  const [{ data: session }, { data: messages }] = await Promise.all([
    supabase
      .from('visitor_sessions')
      .select('id, status, escalation_status, escalation_deadline_at')
      .eq('id', req.visitor!.sessionId)
      .single(),
    supabase
      .from('chat_messages')
      .select('*')
      .eq('session_id', req.visitor!.sessionId)
      .order('created_at', { ascending: true }),
  ]);

  return res.json({
    session,
    messages: messages || [],
  });
});

visitorChatRouter.post('/chat/message', requireVisitorAuth, async (req, res) => {
  const parsed = sendMessageSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Message cannot be empty.' });
  }

  const visitor = req.visitor!;
  const supabase = getSupabaseAdmin();

  let currentStatus = visitor.status;
  // Only sweep due escalations synchronously when this session is currently waiting on admin
  if (currentStatus === 'WAITING_FOR_ADMIN') {
    const resolvedCount = await processDueEscalations();
    if (resolvedCount > 0) {
      const { data: refreshed } = await supabase
        .from('visitor_sessions')
        .select('status')
        .eq('id', visitor.sessionId)
        .maybeSingle();
      if (!refreshed) {
        return res.status(404).json({ error: 'Session not found.' });
      }
      currentStatus = refreshed.status;
    }
  }

  if (currentStatus === 'CLOSED') {
    return res.status(409).json({ error: 'This chat session has been closed.' });
  }

  const msgRate = checkRateLimit(`visitor-msg:${visitor.sessionId}`, 25, 60 * 1000);
  if (!msgRate.allowed) {
    return res.status(429).json({ error: 'Sending messages too quickly. Please pause briefly.' });
  }

  const question = parsed.data.message;
  const shouldQueryAi = currentStatus === 'AI_ACTIVE';

  const [vMsgRes, _sessUpd, historyRes, aiContext] = await Promise.all([
    supabase
      .from('chat_messages')
      .insert({
        session_id: visitor.sessionId,
        sender_type: 'VISITOR',
        sender_name: visitor.fullName,
        content: question,
      })
      .select()
      .single(),
    supabase
      .from('visitor_sessions')
      .update({
        last_message_at: new Date().toISOString(),
        unread_admin_count: (visitor.unreadAdminCount || 0) + 1,
      })
      .eq('id', visitor.sessionId),
    shouldQueryAi
      ? supabase
          .from('chat_messages')
          .select('sender_type, content')
          .eq('session_id', visitor.sessionId)
          .order('created_at', { ascending: false })
          .limit(6)
      : Promise.resolve({ data: [] as Array<{ sender_type: string; content: string }> }),
    shouldQueryAi ? loadAiContext() : Promise.resolve(undefined),
  ]);

  const visitorMsg = vMsgRes.data;
  if (vMsgRes.error || !visitorMsg) {
    return res.status(500).json({ error: 'Failed to store visitor message.' });
  }

  broadcastToVisitorSession(visitor.sessionId, 'chat:message', visitorMsg);
  broadcastToAdmins('chat:message', { sessionId: visitor.sessionId, message: visitorMsg });

  // When human takeover or waiting for admin is active, AI stays silent
  if (!shouldQueryAi) {
    return res.json({
      ok: true,
      sessionStatus: currentStatus,
      visitorMessage: visitorMsg,
      replyMessage: null,
    });
  }

  // AI_ACTIVE -> Strictly grounded Gemini response from active Knowledge Base
  try {
    const orderedHistory = [...(historyRes.data || [])].reverse();
    const aiResult = await generateGroundedResponse({
      question,
      history: orderedHistory,
      context: aiContext,
    });

    if (aiResult.inKnowledgeBase) {
      const { data: aiMsg } = await supabase
        .from('chat_messages')
        .insert({
          session_id: visitor.sessionId,
          sender_type: 'AI',
          sender_name: 'AI Assistant',
          content: aiResult.answer,
          metadata: { matchedEntryIds: aiResult.matchedEntryIds },
        })
        .select()
        .single();

      broadcastToVisitorSession(visitor.sessionId, 'chat:message', aiMsg);
      broadcastToAdmins('chat:message', { sessionId: visitor.sessionId, message: aiMsg });

      return res.json({
        ok: true,
        sessionStatus: 'AI_ACTIVE',
        visitorMessage: visitorMsg,
        replyMessage: aiMsg,
      });
    }

    // Outside Knowledge Base -> exact Escalation & 5-Minute Server Timer
    const escalation = await triggerOutOfKbEscalation({
      sessionId: visitor.sessionId,
      visitorMessageId: visitorMsg.id,
      question,
      visitorName: visitor.fullName,
      visitorEmail: visitor.email,
      visitorCategory: visitor.visitorCategory,
      origin: getRequestOrigin(req),
    });

    if (escalation.aborted || !escalation.escalationJob) {
      return res.json({
        ok: true,
        sessionStatus: escalation.sessionStatus,
        visitorMessage: visitorMsg,
        replyMessage: null,
      });
    }

    return res.json({
      ok: true,
      sessionStatus: 'WAITING_FOR_ADMIN',
      escalationDeadlineAt: escalation.escalationJob.run_at,
      visitorMessage: visitorMsg,
      replyMessage: escalation.botMsg,
    });
  } catch (err) {
    console.error('AI processing error:', err);
    if (err instanceof AiServiceError) {
      return res.status(err.statusCode).json({
        error: err.message,
        visitorMessage: visitorMsg,
      });
    }
    const parsedErr = parseGeminiError(err);
    return res.status(parsedErr.httpStatus).json({
      error: parsedErr.userMessage,
      visitorMessage: visitorMsg,
    });
  }
});

visitorChatRouter.post('/auth/logout', (req, res) => {
  clearAuthCookie(req, res, VISITOR_COOKIE_NAME);
  res.json({ ok: true });
});
