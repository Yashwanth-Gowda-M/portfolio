import test from 'node:test';
import assert from 'node:assert/strict';
import { EmailTemplates } from '../server/email.js';
import { createApp } from '../server/app.js';

test('EmailTemplates.contactMessage escapes HTML and strips CR/LF from subject', () => {
  const tpl = EmailTemplates.contactMessage({
    name: 'Alice\r\nBcc: evil@example.com',
    email: 'alice+test@example.com',
    message: '<script>alert(1)</script>\nHello & welcome',
    ipAddress: '203.0.113.10',
    timestamp: '2026-12-15T17:30:00.000Z',
  });

  assert.equal(tpl.subject.includes('\r'), false);
  assert.equal(tpl.subject.includes('\n'), false);
  assert.equal(tpl.subject, 'New portfolio message from Alice Bcc: evil@example.com');
  assert.ok(tpl.html.includes('NEW MESSAGE · CONTACT FORM'));
  assert.equal(tpl.html.includes('<script>'), false);
  assert.ok(tpl.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(tpl.html.includes('white-space:pre-wrap'));
});

test('POST /api/contact validates inputs, honors honeypot, enforces 10kb body limit, and rate limits per IP', async () => {
  const app = createApp();
  const server = app.listen(0);
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Validation error (400)
    const badRes = await fetch(`${baseUrl}/api/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'A', email: 'not-an-email', message: 'short' }),
    });
    assert.equal(badRes.status, 400);
    const badBody = (await badRes.json()) as { error?: string };
    assert.ok(badBody.error);

    // 2. Oversized JSON > 10kb rejected with 400
    const largeRes = await fetch(`${baseUrl}/api/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Alice', email: 'alice@example.com', message: 'x'.repeat(12_000) }),
    });
    assert.equal(largeRes.status, 400);

    // 3. Honeypot filled -> 200 { ok: true } immediately without DB or email
    const hpRes = await fetch(`${baseUrl}/api/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.77' },
      body: JSON.stringify({
        name: 'Bot User',
        email: 'bot@example.com',
        message: 'This is a spam message body.',
        website: 'https://spam.example',
      }),
    });
    assert.equal(hpRes.status, 200);
    assert.deepEqual(await hpRes.json(), { ok: true });

    // 4. Rate limit after 3 requests from same IP (429 on 4th)
    const rateIp = '198.51.100.88';
    for (let i = 0; i < 3; i++) {
      const r = await fetch(`${baseUrl}/api/contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': rateIp },
        body: JSON.stringify({
          name: 'Valid Visitor',
          email: 'visitor@example.com',
          message: 'Hello, reaching out regarding an opportunity.',
        }),
      });
      assert.notEqual(r.status, 429);
    }
    const limitedRes = await fetch(`${baseUrl}/api/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': rateIp },
      body: JSON.stringify({
        name: 'Valid Visitor',
        email: 'visitor@example.com',
        message: 'Fourth attempt within 10 minutes should rate limit.',
      }),
    });
    assert.equal(limitedRes.status, 429);
  } finally {
    server.close();
  }
});
