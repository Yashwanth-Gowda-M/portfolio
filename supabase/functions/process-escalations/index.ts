// Supabase Edge Function: process-escalations
// Authenticated wrapper invoking the atomic public.process_due_escalations() PostgreSQL RPC.
// Primary periodic execution is handled directly by Supabase pg_cron every minute;
// this endpoint requires the Supabase Service Role Bearer token and blocks unauthenticated callers.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

function safeTimingEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!supabaseUrl || !serviceRoleKey) {
    return new Response(JSON.stringify({ error: 'Missing Supabase credentials' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const authHeader = req.headers.get('authorization') || '';
  const bearerToken = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!bearerToken || !safeTimingEqual(bearerToken, serviceRoleKey)) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: processedRows, error } = await supabase.rpc('process_due_escalations');
  if (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const rows = Array.isArray(processedRows) ? processedRows : [];
  return new Response(JSON.stringify({ ok: true, processed: rows.length, rows }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
