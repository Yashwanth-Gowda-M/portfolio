// Supabase Edge Function: process-escalations
// Atomically claims due 5-minute escalation jobs and sends the fallback message
// so escalation timeouts remain reliable even in serverless deployments.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const FALLBACK_MESSAGE =
  'It seems Yashwanth is currently away or busy with work. Please reach out to him directly via Instagram or WhatsApp.';

Deno.serve(async () => {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    return new Response(JSON.stringify({ error: 'Missing Supabase credentials' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: claimedJobs, error: claimErr } = await supabase.rpc('claim_due_escalation_jobs');
  if (claimErr) {
    return new Response(JSON.stringify({ error: claimErr.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const { data: contact } = await supabase
    .from('contact_info')
    .select('whatsapp_url, instagram_url')
    .eq('is_published', true)
    .limit(1)
    .maybeSingle();

  const whatsappUrl = contact?.whatsapp_url || '';
  const instagramUrl = contact?.instagram_url || '';

  let processed = 0;
  for (const job of claimedJobs ?? []) {
    await supabase.from('chat_messages').insert({
      session_id: job.session_id,
      sender_type: 'SYSTEM',
      sender_name: 'System',
      content: FALLBACK_MESSAGE,
      metadata: {
        type: 'ESCALATION_TIMEOUT',
        whatsappUrl,
        instagramUrl,
        escalationJobId: job.id,
      },
    });

    await supabase
      .from('visitor_sessions')
      .update({
        status: 'AI_ACTIVE',
        escalation_status: 'TIMED_OUT',
        escalation_deadline_at: null,
        last_message_at: new Date().toISOString(),
      })
      .eq('id', job.session_id)
      .eq('status', 'WAITING_FOR_ADMIN');

    if (job.unanswered_question_id) {
      await supabase
        .from('unanswered_questions')
        .update({ status: 'TIMED_OUT' })
        .eq('id', job.unanswered_question_id)
        .eq('status', 'PENDING');
    }

    processed += 1;
  }

  return new Response(JSON.stringify({ ok: true, processed }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
