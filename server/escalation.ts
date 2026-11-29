import { config } from './config.js';
import { getSupabaseAdmin, isSupabaseConfigured } from './supabase.js';
import { EmailTemplates, sendResendEmail } from './email.js';
import { broadcastToAdmins, broadcastToVisitorSession } from './realtime.js';

export const ESCALATION_WAIT_MESSAGE =
  "That's outside my current knowledge base. Let me notify Yashwanth about this—please wait for a little while.";

export const ESCALATION_TIMEOUT_MESSAGE =
  'It seems Yashwanth is currently away or busy with work. Please reach out to him directly via Instagram or WhatsApp.';

export interface EscalationRuntimeDeps {
  supabase?: ReturnType<typeof getSupabaseAdmin>;
  broadcastVisitor?: typeof broadcastToVisitorSession;
  broadcastAdmins?: typeof broadcastToAdmins;
  sendEmail?: typeof sendResendEmail;
  adminEmail?: string;
}

function isMissingRpcError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === 'PGRST202' || err.code === '42883') return true;
  const msg = err.message || '';
  return /Could not find the function|does not exist|schema cache/i.test(msg);
}

let warnedMissing004 = false;
let processDueFallbackUntil = 0;

function warnMissing004Once(fnName: string) {
  if (!warnedMissing004) {
    warnedMissing004 = true;
    console.warn(
      `[escalation] Supabase RPC "${fnName}" is not installed yet (run supabase/migrations/004_supabase_escalation_scheduler.sql). Using migration 002 compatibility fallback.`,
    );
  }
}

async function getPublicFallbackLinks(supabase: ReturnType<typeof getSupabaseAdmin>) {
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

export async function triggerOutOfKbEscalation(
  params: {
    sessionId: string;
    visitorMessageId: string;
    question: string;
    visitorName: string;
    visitorEmail: string;
    visitorCategory: string;
    origin?: string;
  },
  deps?: EscalationRuntimeDeps,
) {
  const supabase = deps?.supabase ?? getSupabaseAdmin();
  const pushVisitor = deps?.broadcastVisitor ?? broadcastToVisitorSession;
  const pushAdmins = deps?.broadcastAdmins ?? broadcastToAdmins;
  const deliverEmail = deps?.sendEmail ?? sendResendEmail;
  const adminEmail = deps?.adminEmail !== undefined ? deps.adminEmail : config.adminEmail;

  const now = new Date();
  const deadline = new Date(now.getTime() + config.escalationTimeoutSeconds * 1000).toISOString();

  // 1. Log unanswered question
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

  // 2. Atomically lock visitor_sessions & create escalation job (with 002 compatibility fallback if 004 not yet run)
  let eligibility: { aborted: boolean; session_status: string; job_id: string | null; run_at: string | null } | null =
    null;

  const { data: rpcRows, error: rpcErr } = await supabase.rpc('create_escalation_job_if_eligible', {
    p_session_id: params.sessionId,
    p_unanswered_question_id: uqRow.id,
    p_run_at: deadline,
  });

  if (rpcErr) {
    if (!isMissingRpcError(rpcErr)) {
      throw new Error(rpcErr.message);
    }
    warnMissing004Once('create_escalation_job_if_eligible');

    const { data: existingSession } = await supabase
      .from('visitor_sessions')
      .select('id, status')
      .eq('id', params.sessionId)
      .maybeSingle();

    if (!existingSession) {
      eligibility = { aborted: true, session_status: 'NOT_FOUND', job_id: null, run_at: null };
    } else if (existingSession.status === 'ADMIN_TAKEOVER' || existingSession.status === 'CLOSED') {
      eligibility = { aborted: true, session_status: existingSession.status, job_id: null, run_at: null };
    } else {
      await supabase
        .from('escalation_jobs')
        .update({ status: 'CANCELLED', outcome: 'SUPERSEDED', processed_at: now.toISOString() })
        .eq('session_id', params.sessionId)
        .eq('status', 'PENDING');

      const { data: insertedJob, error: jobErr } = await supabase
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

      await supabase
        .from('visitor_sessions')
        .update({
          status: 'WAITING_FOR_ADMIN',
          escalation_status: 'PENDING',
          escalation_deadline_at: deadline,
          last_message_at: now.toISOString(),
        })
        .eq('id', params.sessionId);

      eligibility = {
        aborted: false,
        session_status: 'WAITING_FOR_ADMIN',
        job_id: insertedJob.id,
        run_at: insertedJob.run_at || deadline,
      };
    }
  } else {
    eligibility = Array.isArray(rpcRows) ? rpcRows[0] : rpcRows;
  }

  if (!eligibility || eligibility.aborted) {
    const abortedStatus = eligibility?.session_status || 'ADMIN_TAKEOVER';
    await supabase
      .from('unanswered_questions')
      .update({ status: abortedStatus === 'ADMIN_TAKEOVER' ? 'ADMIN_REPLIED' : 'DISMISSED' })
      .eq('id', uqRow.id);

    return {
      aborted: true as const,
      sessionStatus: abortedStatus,
      botMsg: null,
      unansweredQuestion: null,
      escalationJob: null,
      session: null,
    };
  }

  // 3. Store exact bot waiting message only after atomic eligibility check succeeds
  const { data: botMsg, error: msgErr } = await supabase
    .from('chat_messages')
    .insert({
      session_id: params.sessionId,
      sender_type: 'AI',
      sender_name: 'AI Assistant',
      content: ESCALATION_WAIT_MESSAGE,
      metadata: {
        type: 'ESCALATION_TRIGGERED',
        escalationJobId: eligibility.job_id,
      },
    })
    .select()
    .single();

  if (msgErr) throw new Error(msgErr.message);

  const { data: updatedSession } = await supabase
    .from('visitor_sessions')
    .select('*')
    .eq('id', params.sessionId)
    .single();

  const jobRow = {
    id: eligibility.job_id,
    session_id: params.sessionId,
    unanswered_question_id: uqRow.id,
    run_at: eligibility.run_at || deadline,
    status: 'PENDING',
  };

  // 4. Real-time push to visitor & admin dashboard
  pushVisitor(params.sessionId, 'chat:message', botMsg);
  pushVisitor(params.sessionId, 'session:status', {
    status: 'WAITING_FOR_ADMIN',
    escalationDeadlineAt: jobRow.run_at,
  });

  pushAdmins('chat:escalation', {
    session: updatedSession,
    message: botMsg,
    unansweredQuestion: uqRow,
    escalationJob: jobRow,
  });

  // 5. High-priority email notification to registered administrator
  if (adminEmail) {
    const tpl = EmailTemplates.unansweredQuestion({
      visitorName: params.visitorName,
      visitorEmail: params.visitorEmail,
      visitorCategory: params.visitorCategory,
      question: params.question,
      sessionId: params.sessionId,
      origin: params.origin,
    });
    await deliverEmail({
      to: adminEmail,
      subject: tpl.subject,
      html: tpl.html,
      templateName: 'unanswered_question',
      metadata: { sessionId: params.sessionId, unansweredQuestionId: uqRow.id },
    });
  }

  return {
    aborted: false as const,
    sessionStatus: 'WAITING_FOR_ADMIN',
    botMsg,
    unansweredQuestion: uqRow,
    escalationJob: jobRow,
    session: updatedSession,
  };
}

let sweeping = false;

async function processDueEscalationsFallback(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  pushVisitor: typeof broadcastToVisitorSession,
  pushAdmins: typeof broadcastToAdmins,
): Promise<number> {
  const { data: claimedJobs, error: claimErr } = await supabase.rpc('claim_due_escalation_jobs');
  if (claimErr) {
    if (!isMissingRpcError(claimErr)) {
      console.error('claim_due_escalation_jobs RPC error:', claimErr.message);
    }
    return 0;
  }

  const jobs = Array.isArray(claimedJobs) ? claimedJobs : [];
  if (jobs.length === 0) return 0;

  const links = await getPublicFallbackLinks(supabase);
  let processed = 0;

  for (const job of jobs) {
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
      pushVisitor(job.session_id, 'chat:message', fallbackMsg);
    }
    pushVisitor(job.session_id, 'session:status', {
      status: 'AI_ACTIVE',
      escalationStatus: 'TIMED_OUT',
    });
    pushAdmins('chat:timeout', {
      session: updatedSession,
      message: fallbackMsg,
      escalationJobId: job.id,
    });

    processed += 1;
  }

  return processed;
}

export async function processDueEscalations(deps?: EscalationRuntimeDeps): Promise<number> {
  if ((!deps?.supabase && !isSupabaseConfigured()) || sweeping) return 0;
  sweeping = true;
  try {
    const supabase = deps?.supabase ?? getSupabaseAdmin();
    const pushVisitor = deps?.broadcastVisitor ?? broadcastToVisitorSession;
    const pushAdmins = deps?.broadcastAdmins ?? broadcastToAdmins;

    if (!deps?.supabase && Date.now() < processDueFallbackUntil) {
      return await processDueEscalationsFallback(supabase, pushVisitor, pushAdmins);
    }

    const { data: processedRows, error } = await supabase.rpc('process_due_escalations');
    if (error) {
      if (isMissingRpcError(error)) {
        warnMissing004Once('process_due_escalations');
        if (!deps?.supabase) {
          processDueFallbackUntil = Date.now() + 60_000;
        }
        return await processDueEscalationsFallback(supabase, pushVisitor, pushAdmins);
      }
      console.error('process_due_escalations RPC error:', error.message);
      return 0;
    }

    if (!deps?.supabase) {
      processDueFallbackUntil = 0;
    }

    const rows = Array.isArray(processedRows) ? processedRows : [];
    if (rows.length === 0) {
      return 0;
    }

    for (const row of rows) {
      const [{ data: fallbackMsg }, { data: updatedSession }] = await Promise.all([
        row.message_id
          ? supabase.from('chat_messages').select('*').eq('id', row.message_id).maybeSingle()
          : Promise.resolve({ data: null }),
        supabase.from('visitor_sessions').select('*').eq('id', row.session_id).maybeSingle(),
      ]);

      if (fallbackMsg) {
        pushVisitor(row.session_id, 'chat:message', fallbackMsg);
      }
      pushVisitor(row.session_id, 'session:status', {
        status: 'AI_ACTIVE',
        escalationStatus: 'TIMED_OUT',
      });
      pushAdmins('chat:timeout', {
        session: updatedSession,
        message: fallbackMsg,
        escalationJobId: row.job_id,
      });
    }

    return rows.length;
  } finally {
    sweeping = false;
  }
}

export async function adminTakeoverSession(
  sessionId: string,
  adminEmail: string,
  deps?: EscalationRuntimeDeps,
) {
  const supabase = deps?.supabase ?? getSupabaseAdmin();
  const pushVisitor = deps?.broadcastVisitor ?? broadcastToVisitorSession;
  const pushAdmins = deps?.broadcastAdmins ?? broadcastToAdmins;

  // Atomic RPC cancels pending escalation timer and switches status to ADMIN_TAKEOVER
  const { data: rows, error } = await supabase.rpc('claim_session_takeover', {
    p_session_id: sessionId,
  });

  if (error) {
    throw new Error(error.message);
  }
  const result = Array.isArray(rows) ? rows[0] : rows;
  if (!result || result.new_status !== 'ADMIN_TAKEOVER') {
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
    pushVisitor(sessionId, 'chat:message', sysMsg);
  }
  pushVisitor(sessionId, 'session:status', {
    status: 'ADMIN_TAKEOVER',
    escalationDeadlineAt: null,
  });
  pushAdmins('session:updated', { session, message: sysMsg });

  return { session, message: sysMsg, takeoverResult: result };
}

export async function adminHandBackToAi(
  sessionId: string,
  adminEmail: string,
  deps?: EscalationRuntimeDeps,
) {
  const supabase = deps?.supabase ?? getSupabaseAdmin();
  const pushVisitor = deps?.broadcastVisitor ?? broadcastToVisitorSession;
  const pushAdmins = deps?.broadcastAdmins ?? broadcastToAdmins;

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
    pushVisitor(sessionId, 'chat:message', sysMsg);
  }
  pushVisitor(sessionId, 'session:status', { status: 'AI_ACTIVE' });
  pushAdmins('session:updated', { session, message: sysMsg });

  return { session, message: sysMsg };
}
