import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { createApp } from '../server/app.js';
import {
  ESCALATION_TIMEOUT_MESSAGE,
  ESCALATION_WAIT_MESSAGE,
  adminTakeoverSession,
  processDueEscalations,
  triggerOutOfKbEscalation,
  type EscalationRuntimeDeps,
} from '../server/escalation.js';

type Row = Record<string, any>;

/**
 * In-memory PostgreSQL/Supabase harness mirroring the exact constraints and
 * PL/pgSQL RPC semantics defined in 001..004 migrations for deterministic testing.
 */
function createInMemorySupabaseHarness(options?: { simulateMissing004?: boolean }) {
  let nowMs = Date.now();

  const tables: Record<string, Row[]> = {
    contact_info: [
      {
        id: crypto.randomUUID(),
        whatsapp_url: 'https://wa.me/919999999999',
        instagram_url: 'https://instagram.com/yashwanth',
        is_published: true,
        updated_at: new Date(nowMs).toISOString(),
      },
    ],
    visitor_sessions: [],
    chat_messages: [],
    unanswered_questions: [],
    escalation_jobs: [],
  };

  function advanceMinutes(minutes: number) {
    nowMs += minutes * 60 * 1000;
  }

  function currentIso() {
    return new Date(nowMs).toISOString();
  }

  function matchesFilters(row: Row, filters: Array<{ op: 'eq' | 'neq'; col: string; val: any }>) {
    return filters.every((f) => (f.op === 'eq' ? row[f.col] === f.val : row[f.col] !== f.val));
  }

  function makeQueryBuilder(tableName: string) {
    const filters: Array<{ op: 'eq' | 'neq'; col: string; val: any }> = [];
    let action: 'select' | 'insert' | 'update' = 'select';
    let payload: any = null;
    let singleMode: 'none' | 'single' | 'maybeSingle' = 'none';

    const builder: any = {
      select() {
        return builder;
      },
      insert(data: any) {
        action = 'insert';
        payload = data;
        return builder;
      },
      update(data: any) {
        action = 'update';
        payload = data;
        return builder;
      },
      eq(col: string, val: any) {
        filters.push({ op: 'eq', col, val });
        return builder;
      },
      neq(col: string, val: any) {
        filters.push({ op: 'neq', col, val });
        return builder;
      },
      limit() {
        return builder;
      },
      single() {
        singleMode = 'single';
        return builder;
      },
      maybeSingle() {
        singleMode = 'maybeSingle';
        return builder;
      },
      then(resolve: (res: any) => void, reject?: (err: any) => void) {
        try {
          const rows = tables[tableName];
          if (!rows) throw new Error(`Unknown table ${tableName}`);

          if (action === 'insert') {
            const items = Array.isArray(payload) ? payload : [payload];
            const inserted = items.map((item) => {
              if (
                tableName === 'escalation_jobs' &&
                (item.status ?? 'PENDING') === 'PENDING' &&
                rows.some((r) => r.session_id === item.session_id && r.status === 'PENDING')
              ) {
                throw new Error('duplicate key value violates unique constraint "uq_escalation_one_pending_per_session"');
              }
              const row: Row = {
                id: item.id || crypto.randomUUID(),
                created_at: item.created_at || currentIso(),
                ...item,
              };
              rows.push(row);
              return { ...row };
            });
            const data = singleMode === 'none' ? inserted : inserted[0] ?? null;
            resolve({ data, error: null });
            return;
          }

          if (action === 'update') {
            const updated: Row[] = [];
            for (const row of rows) {
              if (matchesFilters(row, filters)) {
                Object.assign(row, payload);
                updated.push({ ...row });
              }
            }
            if (singleMode === 'single') {
              resolve(
                updated.length > 0
                  ? { data: updated[0], error: null }
                  : { data: null, error: { message: 'Row not found' } },
              );
              return;
            }
            if (singleMode === 'maybeSingle') {
              resolve({ data: updated[0] ?? null, error: null });
              return;
            }
            resolve({ data: updated, error: null });
            return;
          }

          const selected = rows.filter((r) => matchesFilters(r, filters)).map((r) => ({ ...r }));
          if (singleMode === 'single') {
            resolve(
              selected.length > 0
                ? { data: selected[0], error: null }
                : { data: null, error: { message: 'Row not found' } },
            );
            return;
          }
          if (singleMode === 'maybeSingle') {
            resolve({ data: selected[0] ?? null, error: null });
            return;
          }
          resolve({ data: selected, error: null });
        } catch (err) {
          if (reject) reject(err);
          else resolve({ data: null, error: { message: err instanceof Error ? err.message : String(err) } });
        }
      },
    };
    return builder;
  }

  let rpcCallCount = 0;

  const supabase = {
    from(tableName: string) {
      return makeQueryBuilder(tableName);
    },
    async rpc(fnName: string, args: Record<string, any> = {}) {
      if (
        options?.simulateMissing004 &&
        (fnName === 'process_due_escalations' || fnName === 'create_escalation_job_if_eligible')
      ) {
        return {
          data: null,
          error: {
            code: 'PGRST202',
            message: `Could not find the function public.${fnName} without parameters in the schema cache`,
          },
        };
      }

      if (fnName === 'create_escalation_job_if_eligible') {
        const session = tables.visitor_sessions.find((s) => s.id === args.p_session_id);
        if (!session) {
          return { data: [{ aborted: true, session_status: 'NOT_FOUND', job_id: null, run_at: null }], error: null };
        }
        if (session.status === 'ADMIN_TAKEOVER' || session.status === 'CLOSED') {
          return { data: [{ aborted: true, session_status: session.status, job_id: null, run_at: null }], error: null };
        }
        for (const job of tables.escalation_jobs) {
          if (job.session_id === args.p_session_id && job.status === 'PENDING') {
            job.status = 'CANCELLED';
            job.outcome = 'SUPERSEDED';
            job.processed_at = currentIso();
          }
        }
        const jobRow: Row = {
          id: crypto.randomUUID(),
          session_id: args.p_session_id,
          unanswered_question_id: args.p_unanswered_question_id,
          run_at: args.p_run_at,
          status: 'PENDING',
          outcome: '',
          attempts: 0,
          max_attempts: 3,
          last_error: '',
          processed_at: null,
          created_at: currentIso(),
        };
        tables.escalation_jobs.push(jobRow);
        session.status = 'WAITING_FOR_ADMIN';
        session.escalation_status = 'PENDING';
        session.escalation_deadline_at = args.p_run_at;
        session.last_message_at = currentIso();

        return {
          data: [{ aborted: false, session_status: 'WAITING_FOR_ADMIN', job_id: jobRow.id, run_at: jobRow.run_at }],
          error: null,
        };
      }

      if (fnName === 'claim_session_takeover') {
        const session = tables.visitor_sessions.find((s) => s.id === args.p_session_id);
        if (!session) return { data: [], error: null };
        const prev = session.status;
        if (prev === 'CLOSED') {
          return {
            data: [{ session_id: session.id, previous_status: prev, new_status: prev, cancelled_jobs: 0 }],
            error: null,
          };
        }
        let cancelled = 0;
        for (const job of tables.escalation_jobs) {
          if (job.session_id === session.id && job.status === 'PENDING') {
            job.status = 'CANCELLED';
            job.outcome = 'ADMIN_TAKEOVER';
            job.processed_at = currentIso();
            cancelled += 1;
          }
        }
        session.status = 'ADMIN_TAKEOVER';
        if (session.escalation_status === 'PENDING') {
          session.escalation_status = 'TAKEN_OVER';
        }
        session.escalation_deadline_at = null;
        session.unread_admin_count = 0;
        for (const uq of tables.unanswered_questions) {
          if (uq.session_id === session.id && uq.status === 'PENDING') {
            uq.status = 'ADMIN_REPLIED';
          }
        }
        return {
          data: [{ session_id: session.id, previous_status: prev, new_status: 'ADMIN_TAKEOVER', cancelled_jobs: cancelled }],
          error: null,
        };
      }

      if (fnName === 'claim_due_escalation_jobs') {
        const claimed: Row[] = [];
        for (const job of tables.escalation_jobs) {
          if (job.status !== 'PENDING') continue;
          if (new Date(job.run_at).getTime() > nowMs) continue;
          const session = tables.visitor_sessions.find((s) => s.id === job.session_id);
          if (!session || session.status !== 'WAITING_FOR_ADMIN') continue;
          job.status = 'COMPLETED';
          job.outcome = 'TIMED_OUT';
          job.processed_at = currentIso();
          claimed.push({ ...job });
        }
        return { data: claimed, error: null };
      }

      if (fnName === 'process_due_escalations') {
        rpcCallCount += 1;
        // Clean up orphaned pending jobs where session is no longer WAITING_FOR_ADMIN
        for (const job of tables.escalation_jobs) {
          if (job.status !== 'PENDING') continue;
          const session = tables.visitor_sessions.find((s) => s.id === job.session_id);
          if (!session || session.status !== 'WAITING_FOR_ADMIN') {
            job.status = 'CANCELLED';
            job.outcome = 'SESSION_NOT_WAITING';
            job.processed_at = currentIso();
          }
        }

        const contact = tables.contact_info.find((c) => c.is_published);
        const results: Array<{ job_id: string; session_id: string; message_id: string; outcome: string }> = [];

        for (const job of tables.escalation_jobs) {
          if (job.status !== 'PENDING') continue;
          if (new Date(job.run_at).getTime() > nowMs) continue;
          const session = tables.visitor_sessions.find((s) => s.id === job.session_id);
          if (!session || session.status !== 'WAITING_FOR_ADMIN') continue;

          let existingMsg = tables.chat_messages.find(
            (m) => m.session_id === session.id && m.metadata?.escalationJobId === job.id && m.metadata?.type === 'ESCALATION_TIMEOUT',
          );
          if (!existingMsg) {
            existingMsg = {
              id: crypto.randomUUID(),
              session_id: session.id,
              sender_type: 'SYSTEM',
              sender_name: 'System',
              content: ESCALATION_TIMEOUT_MESSAGE,
              metadata: {
                type: 'ESCALATION_TIMEOUT',
                whatsappUrl: contact?.whatsapp_url || '',
                instagramUrl: contact?.instagram_url || '',
                escalationJobId: job.id,
              },
              created_at: currentIso(),
            };
            tables.chat_messages.push(existingMsg);
          }

          session.status = 'AI_ACTIVE';
          session.escalation_status = 'TIMED_OUT';
          session.escalation_deadline_at = null;
          session.last_message_at = currentIso();

          if (job.unanswered_question_id) {
            const uq = tables.unanswered_questions.find((u) => u.id === job.unanswered_question_id && u.status === 'PENDING');
            if (uq) uq.status = 'TIMED_OUT';
          }

          job.status = 'COMPLETED';
          job.outcome = 'TIMED_OUT';
          job.attempts = (job.attempts || 0) + 1;
          job.last_error = '';
          job.processed_at = currentIso();

          results.push({
            job_id: job.id,
            session_id: session.id,
            message_id: existingMsg.id,
            outcome: 'TIMED_OUT',
          });
        }

        return { data: results, error: null };
      }

      return { data: null, error: { message: `Unknown RPC ${fnName}` } };
    },
  };

  const events: Array<{ target: string; event: string; payload: any }> = [];
  const deps: EscalationRuntimeDeps = {
    supabase: supabase as any,
    broadcastVisitor: (sessionId, event, payload) => {
      events.push({ target: `visitor:${sessionId}`, event, payload });
    },
    broadcastAdmins: (event, payload) => {
      events.push({ target: 'admin', event, payload });
    },
    sendEmail: async () => ({ ok: true, id: 'test-email-id' }),
    adminEmail: 'admin@example.com',
  };

  function seedSession(status: 'AI_ACTIVE' | 'WAITING_FOR_ADMIN' | 'ADMIN_TAKEOVER' | 'CLOSED' = 'AI_ACTIVE') {
    const id = crypto.randomUUID();
    const row = {
      id,
      full_name: 'Priya Sharma',
      visitor_category: 'HR',
      profile_source: 'LinkedIn',
      mobile_country_code: '+91',
      mobile_number: '9876543210',
      email: 'priya@example.com',
      status,
      escalation_status: 'NONE',
      escalation_deadline_at: null,
      last_message_at: currentIso(),
    };
    tables.visitor_sessions.push(row);
    return row;
  }

  return {
    tables,
    deps,
    events,
    advanceMinutes,
    seedSession,
    getRpcCallCount: () => rpcCallCount,
  };
}

test('vercel.json is Hobby-plan compatible (contains no crons config)', () => {
  const raw = fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf-8');
  const parsed = JSON.parse(raw);
  assert.equal('crons' in parsed, false, 'vercel.json must not declare Vercel Cron jobs');
  assert.ok(parsed.functions?.['api/index.ts'], 'Vercel serverless function config preserved');
  assert.ok(Array.isArray(parsed.rewrites) && parsed.rewrites.length > 0, 'Vercel rewrites preserved');
});

test('public /api/cron/escalations endpoint is removed from Express app', async () => {
  const publicSource = fs.readFileSync(path.resolve(process.cwd(), 'server/routes/public.ts'), 'utf-8');
  assert.equal(publicSource.includes('/cron/escalations'), false);

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));

  try {
    const addr = server.address() as { port: number };
    const getRes = await fetch(`http://127.0.0.1:${addr.port}/api/cron/escalations`);
    const postRes = await fetch(`http://127.0.0.1:${addr.port}/api/cron/escalations`, { method: 'POST' });
    assert.equal(getRes.status, 404);
    assert.equal(postRes.status, 404);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('SQL migration 004 defines database-native pg_cron scheduler, locking, and constraints', () => {
  const sql003 = fs.readFileSync(path.resolve(process.cwd(), 'supabase/migrations/003_optional_pg_cron.sql'), 'utf-8');
  const sql004 = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/migrations/004_supabase_escalation_scheduler.sql'),
    'utf-8',
  );
  const edgeFn = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/functions/process-escalations/index.ts'),
    'utf-8',
  );

  assert.equal(sql003.includes('net.http_post'), false, 'Legacy pg_net HTTP trigger must be removed');
  assert.ok(sql004.includes('uq_escalation_one_pending_per_session'));
  assert.ok(sql004.includes('FOR UPDATE OF vs, j SKIP LOCKED'));
  assert.ok(sql004.includes('CREATE OR REPLACE FUNCTION public.process_due_escalations()'));
  assert.ok(sql004.includes('CREATE OR REPLACE FUNCTION public.create_escalation_job_if_eligible('));
  assert.ok(sql004.includes("cron.schedule(\n      'process-due-escalations-every-minute',\n      '* * * * *',\n      'SELECT public.process_due_escalations();'"));
  assert.ok(sql004.includes(ESCALATION_TIMEOUT_MESSAGE));
  assert.ok(sql004.includes('REVOKE ALL ON FUNCTION public.process_due_escalations() FROM PUBLIC, anon, authenticated;'));
  assert.ok(edgeFn.includes("status: 401"), 'Edge function must reject unauthenticated calls');
  assert.ok(edgeFn.includes("rpc('process_due_escalations')"));
});

test('5-minute escalation timeout posts exact fallback message once and resets session to AI_ACTIVE', async () => {
  const h = createInMemorySupabaseHarness();
  const session = h.seedSession('AI_ACTIVE');

  const escalation = await triggerOutOfKbEscalation(
    {
      sessionId: session.id,
      visitorMessageId: crypto.randomUUID(),
      question: 'Can you share your expected CTC in Singapore dollars?',
      visitorName: session.full_name,
      visitorEmail: session.email,
      visitorCategory: session.visitor_category,
    },
    h.deps,
  );

  assert.equal(escalation.aborted, false);
  assert.equal(h.tables.visitor_sessions[0].status, 'WAITING_FOR_ADMIN');
  assert.equal(h.tables.escalation_jobs.length, 1);
  assert.equal(h.tables.escalation_jobs[0].status, 'PENDING');
  assert.equal(h.tables.chat_messages[0].content, ESCALATION_WAIT_MESSAGE);

  // Before 5 minutes elapse, sweep processes nothing
  h.advanceMinutes(3);
  const earlyProcessed = await processDueEscalations(h.deps);
  assert.equal(earlyProcessed, 0);
  assert.equal(h.tables.visitor_sessions[0].status, 'WAITING_FOR_ADMIN');

  // After 5+ minutes elapse (even with visitor offline), scheduler posts fallback and resets to AI_ACTIVE
  h.advanceMinutes(3);
  const dueProcessed = await processDueEscalations(h.deps);
  assert.equal(dueProcessed, 1);
  assert.equal(h.tables.visitor_sessions[0].status, 'AI_ACTIVE');
  assert.equal(h.tables.visitor_sessions[0].escalation_status, 'TIMED_OUT');
  assert.equal(h.tables.visitor_sessions[0].escalation_deadline_at, null);
  assert.equal(h.tables.escalation_jobs[0].status, 'COMPLETED');
  assert.equal(h.tables.escalation_jobs[0].outcome, 'TIMED_OUT');
  assert.equal(h.tables.unanswered_questions[0].status, 'TIMED_OUT');

  const timeoutMsgs = h.tables.chat_messages.filter((m) => m.metadata?.type === 'ESCALATION_TIMEOUT');
  assert.equal(timeoutMsgs.length, 1);
  assert.equal(timeoutMsgs[0].sender_type, 'SYSTEM');
  assert.equal(timeoutMsgs[0].content, ESCALATION_TIMEOUT_MESSAGE);
  assert.equal(timeoutMsgs[0].metadata.whatsappUrl, 'https://wa.me/919999999999');
  assert.equal(timeoutMsgs[0].metadata.instagramUrl, 'https://instagram.com/yashwanth');

  // Re-running sweep never duplicates the fallback message
  const repeatProcessed = await processDueEscalations(h.deps);
  assert.equal(repeatProcessed, 0);
  assert.equal(
    h.tables.chat_messages.filter((m) => m.metadata?.type === 'ESCALATION_TIMEOUT').length,
    1,
  );
});

test('concurrent processDueEscalations calls cannot duplicate timeout processing', async () => {
  const h = createInMemorySupabaseHarness();
  const session = h.seedSession('AI_ACTIVE');

  await triggerOutOfKbEscalation(
    {
      sessionId: session.id,
      visitorMessageId: crypto.randomUUID(),
      question: 'Are you available to join next Monday?',
      visitorName: session.full_name,
      visitorEmail: session.email,
      visitorCategory: session.visitor_category,
    },
    h.deps,
  );

  h.advanceMinutes(6);

  const counts = await Promise.all([
    processDueEscalations(h.deps),
    processDueEscalations(h.deps),
    processDueEscalations(h.deps),
  ]);

  assert.equal(counts.reduce((acc, n) => acc + n, 0), 1);
  assert.equal(h.getRpcCallCount(), 1, 'In-process sweeping mutex blocks overlapping sweeps');
  assert.equal(
    h.tables.chat_messages.filter((m) => m.metadata?.type === 'ESCALATION_TIMEOUT').length,
    1,
  );
});

test('admin Take Over Chat within 5 minutes cancels pending escalation and prevents timeout message', async () => {
  const h = createInMemorySupabaseHarness();
  const session = h.seedSession('AI_ACTIVE');

  await triggerOutOfKbEscalation(
    {
      sessionId: session.id,
      visitorMessageId: crypto.randomUUID(),
      question: 'Can we schedule an interview tomorrow at 11 AM IST?',
      visitorName: session.full_name,
      visitorEmail: session.email,
      visitorCategory: session.visitor_category,
    },
    h.deps,
  );

  h.advanceMinutes(2);
  const takeover = await adminTakeoverSession(session.id, 'admin@example.com', h.deps);
  assert.ok(takeover);
  assert.equal(h.tables.visitor_sessions[0].status, 'ADMIN_TAKEOVER');
  assert.equal(h.tables.visitor_sessions[0].escalation_status, 'TAKEN_OVER');
  assert.equal(h.tables.visitor_sessions[0].escalation_deadline_at, null);
  assert.equal(h.tables.escalation_jobs[0].status, 'CANCELLED');
  assert.equal(h.tables.escalation_jobs[0].outcome, 'ADMIN_TAKEOVER');
  assert.equal(h.tables.unanswered_questions[0].status, 'ADMIN_REPLIED');

  // Even after the original 5-minute window expires, no fallback message is posted and status stays ADMIN_TAKEOVER
  h.advanceMinutes(10);
  const processed = await processDueEscalations(h.deps);
  assert.equal(processed, 0);
  assert.equal(h.tables.visitor_sessions[0].status, 'ADMIN_TAKEOVER');
  assert.equal(
    h.tables.chat_messages.filter((m) => m.metadata?.type === 'ESCALATION_TIMEOUT').length,
    0,
  );
});

test('triggerOutOfKbEscalation aborts safely if admin takes over or closes session during slow AI response', async () => {
  const h = createInMemorySupabaseHarness();
  const takeoverSession = h.seedSession('ADMIN_TAKEOVER');
  const closedSession = h.seedSession('CLOSED');

  const takeoverRes = await triggerOutOfKbEscalation(
    {
      sessionId: takeoverSession.id,
      visitorMessageId: crypto.randomUUID(),
      question: 'Late out-of-KB question during takeover',
      visitorName: takeoverSession.full_name,
      visitorEmail: takeoverSession.email,
      visitorCategory: takeoverSession.visitor_category,
    },
    h.deps,
  );

  assert.equal(takeoverRes.aborted, true);
  assert.equal(takeoverRes.sessionStatus, 'ADMIN_TAKEOVER');
  assert.equal(h.tables.visitor_sessions[0].status, 'ADMIN_TAKEOVER');
  assert.equal(h.tables.escalation_jobs.length, 0);
  assert.equal(h.tables.chat_messages.length, 0);
  assert.equal(h.tables.unanswered_questions[0].status, 'ADMIN_REPLIED');

  const closedRes = await triggerOutOfKbEscalation(
    {
      sessionId: closedSession.id,
      visitorMessageId: crypto.randomUUID(),
      question: 'Late out-of-KB question after close',
      visitorName: closedSession.full_name,
      visitorEmail: closedSession.email,
      visitorCategory: closedSession.visitor_category,
    },
    h.deps,
  );

  assert.equal(closedRes.aborted, true);
  assert.equal(closedRes.sessionStatus, 'CLOSED');
  assert.equal(h.tables.visitor_sessions[1].status, 'CLOSED');
  assert.equal(h.tables.escalation_jobs.length, 0);
  assert.equal(h.tables.unanswered_questions[1].status, 'DISMISSED');
});

test('gracefully falls back to migration 002 RPC when migration 004 functions are not yet in Supabase schema cache', async () => {
  const h = createInMemorySupabaseHarness({ simulateMissing004: true });
  const session = h.seedSession('AI_ACTIVE');

  const escalation = await triggerOutOfKbEscalation(
    {
      sessionId: session.id,
      visitorMessageId: crypto.randomUUID(),
      question: 'Fallback test question before migration 004 is applied',
      visitorName: session.full_name,
      visitorEmail: session.email,
      visitorCategory: session.visitor_category,
    },
    h.deps,
  );

  assert.equal(escalation.aborted, false);
  assert.equal(h.tables.visitor_sessions[0].status, 'WAITING_FOR_ADMIN');
  assert.equal(h.tables.escalation_jobs.length, 1);

  h.advanceMinutes(6);
  const processed = await processDueEscalations(h.deps);
  assert.equal(processed, 1);
  assert.equal(h.tables.visitor_sessions[0].status, 'AI_ACTIVE');
  assert.equal(h.tables.visitor_sessions[0].escalation_status, 'TIMED_OUT');
  const timeoutMsgs = h.tables.chat_messages.filter((m) => m.metadata?.type === 'ESCALATION_TIMEOUT');
  assert.equal(timeoutMsgs.length, 1);
  assert.equal(timeoutMsgs[0].content, ESCALATION_TIMEOUT_MESSAGE);
});
