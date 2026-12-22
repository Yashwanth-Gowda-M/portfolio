import dns from 'node:dns/promises';
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { validateContactEmail } from '../../src/shared/emailValidation.js';
import { config } from '../config.js';
import { EmailTemplates, sendResendEmail } from '../email.js';
import { checkDistributedRateLimit, getClientMeta } from '../security.js';
import { getSupabaseAdmin, isSupabaseConfigured } from '../supabase.js';

export const contactRouter = Router();

async function verifyEmailDomainHasMx(email: string): Promise<{ ok: boolean; error?: string }> {
  const domain = email.split('@')[1] || '';
  if (!domain) return { ok: false, error: 'Please enter a valid email address.' };

  const withTimeout = <T,>(promise: Promise<T>, ms = 2500): Promise<T> =>
    Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        setTimeout(() => reject(Object.assign(new Error('DNS_TIMEOUT'), { code: 'ETIMEOUT' })), ms);
      }),
    ]);

  try {
    const mxRecords = await withTimeout(dns.resolveMx(domain));
    const hasValidMx = mxRecords.some((rec) => Boolean(rec.exchange && rec.exchange.trim() && rec.exchange.trim() !== '.'));
    if (!hasValidMx) {
      return { ok: false, error: 'This email domain does not accept incoming mail.' };
    }
    return { ok: true };
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'ENOTFOUND' || code === 'NXDOMAIN') {
      return { ok: false, error: 'Email domain does not exist. Please enter a real email address.' };
    }
    if (code === 'ENODATA') {
      try {
        const aRecords = await withTimeout(dns.resolve4(domain));
        if (aRecords.length > 0) return { ok: true };
      } catch {
        // check IPv6 fallback below
      }
      try {
        const aaaaRecords = await withTimeout(dns.resolve6(domain));
        if (aaaaRecords.length > 0) return { ok: true };
      } catch {
        return { ok: false, error: 'Please enter an email address with a valid mail domain.' };
      }
      return { ok: false, error: 'Please enter an email address with a valid mail domain.' };
    }
    // Fail open only on transient DNS network/timeout errors so legitimate visitors aren't blocked
    return { ok: true };
  }
}

const contactBodySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Name must be at least 2 characters.')
      .max(80, 'Name must be 80 characters or fewer.'),
    email: z
      .string()
      .trim()
      .min(1, 'Email is required.')
      .max(254, 'Email must be 254 characters or fewer.')
      .email('Please enter a valid email address.'),
    message: z
      .string()
      .trim()
      .min(10, 'Message must be at least 10 characters.')
      .max(2000, 'Message must be 2000 characters or fewer.'),
    website: z.string().max(256, 'Invalid input.').optional().default(''),
  })
  .strict();

contactRouter.post(
  '/contact',
  express.json({ limit: '10kb' }),
  async (req: Request, res: Response) => {
    const parsed = contactBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Please check your form inputs.',
      });
    }

    // Hidden honeypot: accept silently without saving or sending email
    if (parsed.data.website.trim().length > 0) {
      return res.json({ ok: true });
    }

    const emailCheck = validateContactEmail(parsed.data.email);
    if (!emailCheck.valid) {
      return res.status(400).json({
        error: emailCheck.error || 'Please enter a real email address.',
      });
    }

    const meta = getClientMeta(req);
    const ip = meta.ipAddress || 'unknown';
    const rate = await checkDistributedRateLimit(`contact:${ip}`, 3, 10 * 60 * 1000);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({
        error: 'Too many messages. Please try again later.',
      });
    }

    const mxCheck = await verifyEmailDomainHasMx(emailCheck.normalized);
    if (!mxCheck.ok) {
      return res.status(400).json({
        error: mxCheck.error || 'Please enter an email address with a valid mail domain.',
      });
    }

    if (!isSupabaseConfigured()) {
      return res.status(503).json({
        error: 'Contact service is temporarily unavailable.',
      });
    }

    const supabase = getSupabaseAdmin();
    const visitorEmail = emailCheck.normalized;
    const nowMs = Date.now();
    const tenMinutesAgoIso = new Date(nowMs - 10 * 60 * 1000).toISOString();
    const oneHourAgoIso = new Date(nowMs - 60 * 60 * 1000).toISOString();

    try {
      // Persistent DB rate limit (guards across serverless instances)
      if (meta.ipAddress) {
        const { count, error: countErr } = await supabase
          .from('contact_messages')
          .select('id', { count: 'exact', head: true })
          .eq('ip_address', meta.ipAddress)
          .gte('created_at', tenMinutesAgoIso);

        if (countErr) {
          console.error('Contact DB rate-limit check failed:', countErr.message);
          return res.status(500).json({
            error: 'Could not send your message. Please try again.',
          });
        }

        if ((count ?? 0) >= 3) {
          res.setHeader('Retry-After', '600');
          return res.status(429).json({
            error: 'Too many messages. Please try again later.',
          });
        }
      }

      // Deduplicate identical email + message within the last hour
      const { data: existingDup, error: dupErr } = await supabase
        .from('contact_messages')
        .select('id')
        .eq('email', visitorEmail)
        .eq('message', parsed.data.message)
        .gte('created_at', oneHourAgoIso)
        .limit(1)
        .maybeSingle();

      if (dupErr) {
        console.error('Contact duplicate check failed:', dupErr.message);
        return res.status(500).json({
          error: 'Could not send your message. Please try again.',
        });
      }

      if (existingDup) {
        return res.json({ ok: true });
      }

      const { data: inserted, error: insertErr } = await supabase
        .from('contact_messages')
        .insert({
          name: parsed.data.name,
          email: visitorEmail,
          message: parsed.data.message,
          ip_address: meta.ipAddress,
          user_agent: meta.userAgent,
          email_status: 'PENDING',
        })
        .select('id')
        .single();

      if (insertErr || !inserted) {
        console.error('Contact message insert failed:', insertErr?.message || 'Unknown DB error');
        return res.status(500).json({
          error: 'Could not send your message. Please try again.',
        });
      }

      const timestamp = new Date(nowMs).toISOString();
      const tpl = EmailTemplates.contactMessage({
        name: parsed.data.name,
        email: visitorEmail,
        message: parsed.data.message,
        ipAddress: meta.ipAddress,
        timestamp,
      });

      const mailRes = await sendResendEmail({
        to: config.adminEmail,
        subject: tpl.subject,
        html: tpl.html,
        templateName: 'contact_message',
        replyTo: visitorEmail,
        metadata: { messageId: inserted.id, ip: meta.ipAddress },
      });

      const emailStatus = mailRes.ok ? 'SENT' : 'FAILED';
      const { error: statusUpdateErr } = await supabase
        .from('contact_messages')
        .update({ email_status: emailStatus })
        .eq('id', inserted.id);

      if (statusUpdateErr) {
        console.error('Contact message status update failed:', statusUpdateErr.message);
      }

      if (!mailRes.ok) {
        console.error('Contact alert email failed:', mailRes.error);
      }

      return res.json({ ok: true });
    } catch (err) {
      console.error('POST /api/contact unexpected error:', err);
      return res.status(500).json({
        error: 'Could not send your message. Please try again.',
      });
    }
  }
);

contactRouter.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (!err || typeof err !== 'object') return next(err);
  const bodyErr = err as { type?: string; status?: number };
  if (bodyErr.type === 'entity.too.large' || bodyErr.status === 413) {
    return res.status(400).json({ error: 'Message payload is too large.' });
  }
  if (bodyErr.type === 'entity.parse.failed' || bodyErr.status === 400) {
    return res.status(400).json({ error: 'Invalid JSON request.' });
  }
  return next(err);
});
