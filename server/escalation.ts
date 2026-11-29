import { config } from './config.js';
import { getSupabaseAdmin, isSupabaseConfigured } from './supabase.js';
import { EmailTemplates, sendResendEmail } from './email.js';
import { broadcastToAdmins, broadcastToVisitorSession } from './realtime.js';

export const ESCALATION_WAIT_MESSAGE =
  "That's outside my current knowledge base. Let me notify Yashwanth about this—please wait for a little while.";

export const ESCALATION_TIMEOUT_MESSAGE =
  'It seems Yashwanth is currently away or busy with work. Please reach out to him directly via Instagram or WhatsApp.';

async function getPublicFallbackLinks() {
  const supabase = getSupabaseAdmin();
  const { data: contact } = await supabase
    .from('contact_info')
    .select('whatsapp_url, instagram_url')
    .eq('is_published', true)
    .limit(1)
    .maybeSingle();

  return {
    whatsappUrl: (contact?.whatsapp_url || '').trim(),
    instagramUrl: (contact?.instagram_url || '').trim(),
  };
}

export async function triggerOutOfKbEscalation(params: {
  sessionId: string;
  visitorMessageId: string;
  question: string;
  visitorName: string;
  visitorEmail: string;
  visitorCategory: string;
  origin?: string;
}) {
  const supabase = getSupabaseAdmin();
  const now = new Date();
  const deadline = new Date(now.getTime() + config.escalationTimeoutSeconds * 1000).toISOString();

  // 1. Store exact bot waiting message
  const { data: botMsg, error: msgErr } = await supabase
    .from('chat_messages')
    .insert({
      session_id: params.sessionId,
      sender_type: 'AI',
      sender_name: 'AI Assistant',
      content: ESCALATION_WAIT_MESSAGE,
      metadata: { type: 'ESCALATION_TRIGGERED' },
    })
    .select()
    .single();

  if (msgErr) throw new Error(msgErr.message);

  // 2. Log unanswered question
  const { data: uqRow, error: uqErr } = await supabase
    .from('unanswered_questions')
    .insert({
      session_id: params.sessionId,
      message_id: params.visitorMessageId,
      question: params.question,
      status: 'PENDING',
    })
    .select()
    .single();

  if (uqErr) throw new Error(uqErr.message);

  // 3. Cancel any older pending job for this session, create new 5-minute server-side job
  await supabase
    .from('escalation_jobs')
    .update({ status: 'CANCELLED', outcome: 'SUPERSEDED', processed_at: now.toISOString() })
    .eq('session_id', params.sessionId)
    .eq('status', 'PENDING');

  const { data: jobRow, error: jobErr } = await supabase
    .from('escalation_jobs')
    .insert({
      session_id: params.sessionId,
      unanswered_question_id: uqRow.id,
      run_at: deadline,
      status: 'PENDING',
    })
    .select()
    .single();

  if (jobErr) throw new Error(jobErr.message);

  // 4. Update session status to WAITING_FOR_ADMIN
  const { data: updatedSession } = await supabase
    .from('visitor_sessions')
    .update({
      status: 'WAITING_FOR_ADMIN',
      escalation_status: 'PENDING',
      escalation_deadline_at: deadline,
      last_message_at: now.toISOString(),
    })
    .eq('id', params.sessionId)
    .select()
    .single();

  // 5. Real-time push to visitor & admin dashboard
  broadcastToVisitorSession(params.sessionId, 'chat:message', botMsg);
  broadcastToVisitorSession(params.sessionId, 'session:status', {
    status: 'WAITING_FOR_ADMIN',
    escalationDeadlineAt: deadline,
  });

  broadcastToAdmins('chat:escalation', {
    session: updatedSession,
    message: botMsg,
    unansweredQuestion: uqRow,
    escalationJob: jobRow,
  });

  // 6. High-priority email notification to registered administrator
  if (config.adminEmail) {
    const tpl = EmailTemplates.unansweredQuestion({
      visitorName: params.visitorName,
      visitorEmail: params.visitorEmail,
      visitorCategory: params.visitorCategory,
      question: params.question,
      sessionId: params.sessionId,
      origin: params.origin,
    });
    await sendResendEmail({
      to: config.adminEmail,
      subject: tpl.subject,
      html: tpl.html,
      templateName: 'unanswered_question',
      metadata: { sessionId: params.sessionId, unansweredQuestionId: uqRow.id },
    });
  }

  return { botMsg, unansweredQuestion: uqRow, escalationJob: jobRow, session: updatedSession };
}

let sweeping = false;

export async function processDueEscalations(): Promise<number> {
  if (!isSupabaseConfigured() || sweeping) return 0;
  sweeping = true;
  try {
    const supabase = getSupabaseAdmin();
    const { data: claimedJobs, error } = await supabase.rpc('claim_due_escalation_jobs');
    if (error) {
      console.error('claim_due_escalation_jobs error:', error.message);
      return 0;
    }
    if (!claimedJobs || claimedJobs.length === 0) {
      return 0;
    }

    const links = await getPublicFallbackLinks();
    let processed = 0;

    for (const job of claimedJobs) {
      const { data: fallbackMsg } = await supabase
        .from('chat_messages')
        .insert({
          session_id: job.session_id,
          sender_type: 'SYSTEM',
          sender_name: 'System',
          content: ESCALATION_TIMEOUT_MESSAGE,
          metadata: {
            type: 'ESCALATION_TIMEOUT',
            whatsappUrl: links.whatsappUrl,
            instagramUrl: links.instagramUrl,
            escalationJobId: job.id,
          },
        })
        .select()
        .single();

      const { data: updatedSession } = await supabase
        .from('visitor_sessions')
        .update({
          status: 'AI_ACTIVE',
          escalation_status: 'TIMED_OUT',
          escalation_deadline_at: null,
          last_message_at: new Date().toISOString(),
        })
        .eq('id', job.session_id)
        .eq('status', 'WAITING_FOR_ADMIN')
        .select()
        .single();

      if (job.unanswered_question_id) {
        await supabase
          .from('unanswered_questions')
          .update({ status: 'TIMED_OUT' })
          .eq('id', job.unanswered_question_id)
          .eq('status', 'PENDING');
      }

      if (fallbackMsg) {
        broadcastToVisitorSession(job.session_id, 'chat:message', fallbackMsg);
      }
      broadcastToVisitorSession(job.session_id, 'session:status', {
        status: 'AI_ACTIVE',
        escalationStatus: 'TIMED_OUT',
      });
      broadcastToAdmins('chat:timeout', {
        session: updatedSession,
        message: fallbackMsg,
        escalationJobId: job.id,
      });

      processed += 1;
    }

    return processed;
  } finally {
    sweeping = false;
  }
}

export async function adminTakeoverSession(sessionId: string, adminEmail: string) {
  const supabase = getSupabaseAdmin();

  // Atomic RPC cancels pending escalation timer and switches status to ADMIN_TAKEOVER
  const { data: rows, error } = await supabase.rpc('claim_session_takeover', {
    p_session_id: sessionId,
  });

  if (error) {
    throw new Error(error.message);
  }
  const result = Array.isArray(rows) ? rows[0] : rows;
  if (!result) {
    return null;
  }

  const { data: sysMsg } = await supabase
    .from('chat_messages')
    .insert({
      session_id: sessionId,
      sender_type: 'SYSTEM',
      sender_name: 'System',
      content: 'Yashwanth has joined the chat and taken over from the AI assistant.',
      metadata: { type: 'ADMIN_TAKEOVER', adminEmail },
    })
    .select()
    .single();

  const { data: session } = await supabase
    .from('visitor_sessions')
    .select('*')
    .eq('id', sessionId)
    .single();

  if (sysMsg) {
    broadcastToVisitorSession(sessionId, 'chat:message', sysMsg);
  }
  broadcastToVisitorSession(sessionId, 'session:status', {
    status: 'ADMIN_TAKEOVER',
    escalationDeadlineAt: null,
  });
  broadcastToAdmins('session:updated', { session, message: sysMsg });

  return { session, message: sysMsg, takeoverResult: result };
}

export async function adminHandBackToAi(sessionId: string, adminEmail: string) {
  const supabase = getSupabaseAdmin();

  const { data: session, error } = await supabase
    .from('visitor_sessions')
    .update({
      status: 'AI_ACTIVE',
      escalation_deadline_at: null,
    })
    .eq('id', sessionId)
    .neq('status', 'CLOSED')
    .select()
    .single();

  if (error || !session) return null;

  const { data: sysMsg } = await supabase
    .from('chat_messages')
    .insert({
      session_id: sessionId,
      sender_type: 'SYSTEM',
      sender_name: 'System',
      content: 'Control has been handed back to the AI assistant.',
      metadata: { type: 'HAND_BACK_TO_AI', adminEmail },
    })
    .select()
    .single();

  if (sysMsg) {
    broadcastToVisitorSession(sessionId, 'chat:message', sysMsg);
  }
  broadcastToVisitorSession(sessionId, 'session:status', { status: 'AI_ACTIVE' });
  broadcastToAdmins('session:updated', { session, message: sysMsg });

  return { session, message: sysMsg };
}
