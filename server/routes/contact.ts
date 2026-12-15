import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { EmailTemplates, sendResendEmail } from '../email.js';
import { checkRateLimit, getClientMeta } from '../security.js';
import { getSupabaseAdmin, isSupabaseConfigured } from '../supabase.js';

export const contactRouter = Router();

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

    const meta = getClientMeta(req);
    const ip = meta.ipAddress || 'unknown';
    const rate = checkRateLimit(`contact:${ip}`, 3, 10 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({
        error: 'Too many messages. Please try again later.',
      });
    }

    if (!isSupabaseConfigured()) {
      return res.status(503).json({
        error: 'Contact service is temporarily unavailable.',
      });
    }

    const supabase = getSupabaseAdmin();
    const visitorEmail = parsed.data.email.toLowerCase();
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
