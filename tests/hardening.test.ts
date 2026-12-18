import { describe, it, expect, afterEach } from 'bun:test';
import app, { resolveCorsOrigin } from '../src/server/app';
import { validateImageMagicBytes } from '../src/server/storage';
import { resetAllRateLimits } from '../src/server/rateLimit';
import { loginAs, authHeaders } from './helpers/authHelper';

describe('Basic Security Hardening (Tiket 4)', () => {
  const origAccess = process.env.ACCESS_KEY;
  const origSecret = process.env.SECRET_KEY;

  afterEach(() => {
    resetAllRateLimits();
    if (origAccess !== undefined) process.env.ACCESS_KEY = origAccess;
    else delete process.env.ACCESS_KEY;
    if (origSecret !== undefined) process.env.SECRET_KEY = origSecret;
    else delete process.env.SECRET_KEY;
  });

  it('fails closed on CORS in production when CORS_ORIGIN is empty, wildcard, or foreign', () => {
    expect(resolveCorsOrigin('https://evil.com', '', 'production')).toBeNull();
    expect(resolveCorsOrigin('https://evil.com', '*', 'production')).toBeNull();
    expect(resolveCorsOrigin('https://evil.com', 'https://pos.fizaa.me', 'production')).toBeNull();
    expect(resolveCorsOrigin('https://pos.fizaa.me', 'https://pos.fizaa.me', 'production')).toBe(
      'https://pos.fizaa.me'
    );
  });

  it('sets security headers on API responses', async () => {
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('X-Frame-Options')).toBe('DENY');
    expect(res.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
  });

  it('validates image magic bytes and rejects spoofed MIME types on upload', async () => {
    const fakePng = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00]); // MZ header
    expect(validateImageMagicBytes(fakePng, 'png').valid).toBe(false);

    const realPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    expect(validateImageMagicBytes(realPng, 'png').valid).toBe(true);
    expect(validateImageMagicBytes(realPng, 'jpg').valid).toBe(false);

    // Endpoint test with S3 keys configured in memory
    process.env.ACCESS_KEY = 'dummy-access';
    process.env.SECRET_KEY = 'dummy-secret';
    const ownerCookie = await loginAs('owner@pos.id');
    const form = new FormData();
    form.append('file', new File([fakePng], 'malicious.png', { type: 'image/png' }));

    const uploadRes = await app.request('/api/products/upload-image', {
      method: 'POST',
      headers: authHeaders(ownerCookie),
      body: form,
    });
    expect(uploadRes.status).toBe(400);
  });

  it('rate-limits excessive public online-order creation per IP (429)', async () => {
    resetAllRateLimits();
    const custCookie = await loginAs('pelanggan@pos.id');
    const headers = authHeaders(custCookie, {
      'Content-Type': 'application/json',
      'x-forwarded-for': '203.0.113.42',
    });

    for (let i = 0; i < 15; i++) {
      const res = await app.request('/api/online-orders', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          outletId: 'toko-2',
          customerName: 'Rate Tester',
          customerPhone: '08120000000',
          fulfillmentType: 'PICKUP',
          items: [{ productId: 'p-1', qty: 1 }],
        }),
      });
      expect(res.status).toBe(200);
    }

    const blockedRes = await app.request('/api/online-orders', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        outletId: 'toko-2',
        customerName: 'Rate Tester',
        customerPhone: '08120000000',
        fulfillmentType: 'PICKUP',
        items: [{ productId: 'p-1', qty: 1 }],
      }),
    });
    expect(blockedRes.status).toBe(429);
    expect(blockedRes.headers.get('Retry-After')).toBeTruthy();
  });
});
