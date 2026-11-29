import { Resend } from 'resend';
import { config } from './config.js';
import { getSupabaseAdmin, isSupabaseConfigured } from './supabase.js';

let resendClient: Resend | null = null;

function getResendClient(): Resend {
  if (!config.resendApiKey) {
    throw new Error('RESEND_API_KEY is not configured.');
  }
  if (!resendClient) {
    resendClient = new Resend(config.resendApiKey);
  }
  return resendClient;
}

function escapeHtml(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function wrapEmailLayout(title: string, badge: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin:0;padding:24px;background:#070b16;color:#dbe4f8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="max-width:580px;margin:0 auto;background:#0e1527;border:1px solid #1d2a47;border-radius:12px;overflow:hidden;">
    <div style="padding:18px 24px;border-bottom:1px solid #1d2a47;background:#050810;">
      <span style="display:inline-block;padding:3px 10px;border-radius:99px;font-size:11px;font-family:monospace;background:rgba(50,108,229,.2);color:#7fb2ff;border:1px solid #326ce5;">${escapeHtml(badge)}</span>
      <h1 style="margin:10px 0 0;font-size:20px;color:#ffffff;">${escapeHtml(title)}</h1>
    </div>
    <div style="padding:24px;font-size:14px;line-height:1.65;color:#dbe4f8;">
      ${bodyHtml}
    </div>
    <div style="padding:14px 24px;border-top:1px solid #1d2a47;font-size:12px;color:#8192b5;font-family:monospace;">
      ${escapeHtml(config.defaultSiteName)} · Automated Control Plane Notification
    </div>
  </div>
</body>
</html>`;
}

export const EmailTemplates = {
  unauthorizedAdminAttempt(params: {
    attemptedEmail: string;
    ipAddress: string;
    userAgent: string;
    timestamp: string;
  }) {
    return {
      subject: 'Security Alert – Unauthorized Admin Portal Access',
      html: wrapEmailLayout(
        'Unauthorized Admin Portal Access Attempt',
        'HIGH SEVERITY · SECURITY ALERT',
        `<p style="color:#ff5d6c;font-weight:600;">An unauthorized email address was submitted on the administrator login portal.</p>
         <table style="width:100%;border-collapse:collapse;margin-top:12px;font-family:monospace;font-size:13px;">
           <tr><td style="padding:6px 0;color:#8192b5;">Event Type</td><td style="color:#fff;">Unauthorized Admin Portal Access Attempt</td></tr>
           <tr><td style="padding:6px 0;color:#8192b5;">Unauthorized Email</td><td style="color:#fff;">${escapeHtml(params.attemptedEmail)}</td></tr>
           <tr><td style="padding:6px 0;color:#8192b5;">Date &amp; Time (UTC)</td><td style="color:#fff;">${escapeHtml(params.timestamp)}</td></tr>
           <tr><td style="padding:6px 0;color:#8192b5;">IP Address</td><td style="color:#fff;">${escapeHtml(params.ipAddress || 'Unavailable')}</td></tr>
           <tr><td style="padding:6px 0;color:#8192b5;">Browser / User-Agent</td><td style="color:#fff;">${escapeHtml(params.userAgent || 'Unavailable')}</td></tr>
         </table>
         <p style="margin-top:16px;color:#8192b5;">Action taken: Access rejected immediately, no OTP issued, no account or session created, event recorded in Supabase.</p>`
      ),
    };
  },

  adminLoginOtp(params: { otp: string; expiryMinutes: number }) {
    return {
      subject: 'Admin Portal – Login Verification',
      html: wrapEmailLayout(
        'Administrator Login Verification',
        'ADMIN OTP · RESEND',
        `<p>Use the one-time passcode below to sign in to your Administrator Control Plane:</p>
         <div style="margin:20px 0;padding:16px;text-align:center;background:#050810;border:1px solid #3fd68a;border-radius:10px;font-size:32px;letter-spacing:8px;font-weight:700;font-family:monospace;color:#3fd68a;">${escapeHtml(params.otp)}</div>
         <p style="color:#8192b5;">This code expires in ${params.expiryMinutes} minutes and can only be used once. If you did not request this sign-in, review your Security &amp; Logs dashboard immediately.</p>`
      ),
    };
  },

  visitorOtp(params: { fullName: string; otp: string; expiryMinutes: number }) {
    return {
      subject: `${params.otp} is your verification code — ${config.defaultSiteName}`,
      html: wrapEmailLayout(
        'Verify Your Identity to Chat',
        'VISITOR VERIFICATION',
        `<p>Hello ${escapeHtml(params.fullName)},</p>
         <p>Please enter this verification code in the chat widget to start chatting with Yashwanth's AI assistant:</p>
         <div style="margin:20px 0;padding:16px;text-align:center;background:#050810;border:1px solid #2fa8f5;border-radius:10px;font-size:32px;letter-spacing:8px;font-weight:700;font-family:monospace;color:#2fa8f5;">${escapeHtml(params.otp)}</div>
         <p style="color:#8192b5;">This code expires in ${params.expiryMinutes} minutes.</p>`
      ),
    };
  },

  newVisitorVerified(params: {
    fullName: string;
    visitorCategory: string;
    profileSource: string;
    mobile: string;
    email: string;
    sessionId: string;
    origin?: string;
  }) {
    const adminUrl = params.origin ? `${params.origin.replace(/\/$/, '')}/admin/chats` : '/admin/chats';
    return {
      subject: `[New Verified Visitor] ${params.fullName} (${params.visitorCategory})`,
      html: wrapEmailLayout(
        'Verified Visitor Started Chat Session',
        'VISITOR ONLINE',
        `<p>A visitor completed email OTP verification and unlocked the AI chat:</p>
         <table style="width:100%;border-collapse:collapse;margin-top:12px;font-family:monospace;font-size:13px;">
           <tr><td style="padding:6px 0;color:#8192b5;">Name</td><td style="color:#fff;">${escapeHtml(params.fullName)}</td></tr>
           <tr><td style="padding:6px 0;color:#8192b5;">Category</td><td style="color:#fff;">${escapeHtml(params.visitorCategory)}</td></tr>
           <tr><td style="padding:6px 0;color:#8192b5;">Source</td><td style="color:#fff;">${escapeHtml(params.profileSource)}</td></tr>
           <tr><td style="padding:6px 0;color:#8192b5;">Mobile</td><td style="color:#fff;">${escapeHtml(params.mobile)}</td></tr>
           <tr><td style="padding:6px 0;color:#8192b5;">Email</td><td style="color:#fff;">${escapeHtml(params.email)}</td></tr>
           <tr><td style="padding:6px 0;color:#8192b5;">Session ID</td><td style="color:#fff;">${escapeHtml(params.sessionId)}</td></tr>
         </table>
         ${params.origin ? `<p style="margin-top:18px;"><a href="${escapeHtml(adminUrl)}" style="display:inline-block;padding:10px 18px;background:#326ce5;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;">Open Live Chat Monitor</a></p>` : ''}`
      ),
    };
  },

  unansweredQuestion(params: {
    visitorName: string;
    visitorEmail: string;
    visitorCategory: string;
    question: string;
    sessionId: string;
    origin?: string;
  }) {
    const adminUrl = params.origin ? `${params.origin.replace(/\/$/, '')}/admin/chats` : '/admin/chats';
    return {
      subject: `[URGENT: 5-Min Takeover] Unanswered Question from ${params.visitorName}`,
      html: wrapEmailLayout(
        'Out-of-KB Question · 5-Minute Takeover Window Active',
        'HIGH PRIORITY ESCALATION',
        `<p style="color:#f5a524;font-weight:600;">The AI assistant could not answer a visitor question from the Knowledge Base. A 5-minute takeover timer has started.</p>
         <div style="margin:16px 0;padding:14px;background:#050810;border-left:3px solid #f5a524;border-radius:6px;color:#fff;">"${escapeHtml(params.question)}"</div>
         <p style="color:#8192b5;">Visitor: ${escapeHtml(params.visitorName)} (${escapeHtml(params.visitorCategory)}) · ${escapeHtml(params.visitorEmail)}</p>
         ${params.origin ? `<p style="margin-top:18px;"><a href="${escapeHtml(adminUrl)}" style="display:inline-block;padding:10px 18px;background:#ff7a1a;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;">Take Over Chat Now</a></p>` : ''}`
      ),
    };
  },
};

async function logNotification(entry: {
  channel: 'RESEND_EMAIL' | 'BROWSER_WS';
  recipient: string;
  templateName: string;
  status: 'SENT' | 'FAILED' | 'SKIPPED';
  providerId?: string;
  errorMessage?: string;
  metadata?: Record<string, unknown>;
}) {
  if (!isSupabaseConfigured()) return;
  try {
    const supabase = getSupabaseAdmin();
    await supabase.from('notification_logs').insert({
      channel: entry.channel,
      recipient: entry.recipient,
      template_name: entry.templateName,
      status: entry.status,
      provider_id: entry.providerId || '',
      error_message: entry.errorMessage || '',
      metadata: entry.metadata || {},
    });
  } catch (err) {
    console.error('Failed to log notification:', err);
  }
}

async function deliverViaResend(params: {
  from: string;
  missingFromError: string;
  to: string | string[];
  subject: string;
  html: string;
  templateName: string;
  metadata?: Record<string, unknown>;
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  const recipients = (Array.isArray(params.to) ? params.to : [params.to])
    .map((r) => r.trim())
    .filter(Boolean);
  const recipientLabel = recipients.join(', ');

  if (recipients.length === 0) {
    const msg = 'No recipient email configured (set ADMIN_EMAIL).';
    await logNotification({
      channel: 'RESEND_EMAIL',
      recipient: '',
      templateName: params.templateName,
      status: 'SKIPPED',
      errorMessage: msg,
      metadata: params.metadata,
    });
    return { ok: false, error: msg };
  }

  if (!config.resendApiKey || !params.from) {
    const msg = !config.resendApiKey ? 'RESEND_API_KEY is not configured.' : params.missingFromError;
    await logNotification({
      channel: 'RESEND_EMAIL',
      recipient: recipientLabel,
      templateName: params.templateName,
      status: 'SKIPPED',
      errorMessage: msg,
      metadata: params.metadata,
    });
    return { ok: false, error: msg };
  }

  try {
    const resend = getResendClient();
    const { data, error } = await resend.emails.send({
      from: params.from,
      to: recipients,
      subject: params.subject,
      html: params.html,
    });

    if (error) {
      await logNotification({
        channel: 'RESEND_EMAIL',
        recipient: recipientLabel,
        templateName: params.templateName,
        status: 'FAILED',
        errorMessage: error.message,
        metadata: params.metadata,
      });
      return { ok: false, error: error.message };
    }

    await logNotification({
      channel: 'RESEND_EMAIL',
      recipient: recipientLabel,
      templateName: params.templateName,
      status: 'SENT',
      providerId: data?.id || '',
      metadata: params.metadata,
    });
    return { ok: true, id: data?.id };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Resend delivery failed';
    await logNotification({
      channel: 'RESEND_EMAIL',
      recipient: recipientLabel,
      templateName: params.templateName,
      status: 'FAILED',
      errorMessage: msg,
      metadata: params.metadata,
    });
    return { ok: false, error: msg };
  }
}

// Separate Security Alert Email Flow -> uses SECURITY_FROM_EMAIL (security@<custom_domain>)
export async function sendSecurityAlertEmail(params: {
  attemptedEmail: string;
  ipAddress: string;
  userAgent: string;
  timestamp: string;
  metadata?: Record<string, unknown>;
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  const tpl = EmailTemplates.unauthorizedAdminAttempt({
    attemptedEmail: params.attemptedEmail,
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
    timestamp: params.timestamp,
  });

  return deliverViaResend({
    from: config.securityFromEmail,
    missingFromError: 'SECURITY_FROM_EMAIL is not configured.',
    to: config.adminEmail,
    subject: tpl.subject,
    html: tpl.html,
    templateName: 'unauthorized_admin_attempt',
    metadata: params.metadata,
  });
}

// AI Assistant Visitor OTP Flow -> uses USER_VERIFY_EMAIL (verify@<custom_domain>)
export async function sendVisitorOtpEmail(params: {
  to: string;
  subject: string;
  html: string;
  templateName: string;
  metadata?: Record<string, unknown>;
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  return deliverViaResend({
    from: config.userVerifyEmail,
    missingFromError: 'USER_VERIFY_EMAIL is not configured.',
    to: params.to,
    subject: params.subject,
    html: params.html,
    templateName: params.templateName,
    metadata: params.metadata,
  });
}

// Admin OTP & Admin Operational Notification Flow -> uses OTP_FROM_EMAIL (admin@<custom_domain>)
export async function sendResendEmail(params: {
  to: string | string[];
  subject: string;
  html: string;
  templateName: string;
  metadata?: Record<string, unknown>;
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  return deliverViaResend({
    from: config.otpFromEmail,
    missingFromError: 'OTP_FROM_EMAIL is not configured.',
    to: params.to,
    subject: params.subject,
    html: params.html,
    templateName: params.templateName,
    metadata: params.metadata,
  });
}
