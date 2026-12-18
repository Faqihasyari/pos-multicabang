import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import QRCode from 'qrcode';
import app, { _testing } from '../src/server/app';
import { resetAllRateLimits } from '../src/server/rateLimit';
import { loginAs, authHeaders } from './helpers/authHelper';

describe('Muse Re-Test Regression Suite (R1 CORS Idempotency-Key, R4 Scannable QR, R5 Lookup Privacy)', () => {
  let kasirCookie = '';
  let custCookie = '';

  beforeAll(async () => {
    resetAllRateLimits();
    kasirCookie = await loginAs('kasir1@pos.id');
    custCookie = await loginAs('pelanggan@pos.id');
  });

  beforeEach(() => {
    _testing.setUseDb(false);
    _testing.clearIdempotency();
    _testing.setStock('p-1', 100, 100);
    delete process.env.MIDTRANS_SERVER_KEY;
    resetAllRateLimits();
  });

  afterEach(() => {
    _testing.setUseDb(true);
  });

  it('R1: allows Idempotency-Key in CORS preflight OPTIONS for /api/online-orders and /api/pos/checkout', async () => {
    const prevEnv = process.env.NODE_ENV;
    const prevCors = process.env.CORS_ORIGIN;
    process.env.NODE_ENV = 'production';
    process.env.CORS_ORIGIN = 'https://pos.fizaa.me';
    try {
      for (const path of ['/api/online-orders', '/api/pos/checkout']) {
        const optRes = await app.request(path, {
          method: 'OPTIONS',
          headers: {
            Origin: 'https://pos.fizaa.me',
            'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': 'content-type,idempotency-key',
          },
        });
        expect(optRes.status).toBeLessThan(400);
        expect(optRes.headers.get('access-control-allow-origin')).toBe('https://pos.fizaa.me');
        const allowedHeaders = (optRes.headers.get('access-control-allow-headers') || '').toLowerCase();
        expect(allowedHeaders).toContain('idempotency-key');
      }
    } finally {
      if (prevEnv !== undefined) process.env.NODE_ENV = prevEnv;
      else delete process.env.NODE_ENV;
      if (prevCors !== undefined) process.env.CORS_ORIGIN = prevCors;
      else delete process.env.CORS_ORIGIN;
    }
  });

  it('R4: generates a valid QRIS qrString (never MOCK_QR_PAYLOAD) renderable to a real scannable SVG QR code', async () => {
    const chargeRes = await app.request('/api/pos/midtrans/charge', {
      method: 'POST',
      headers: authHeaders(kasirCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: 'p-1', qty: 1 }],
      }),
    });
    expect(chargeRes.status).toBe(200);
    const charge = (await chargeRes.json()) as any;
    expect(charge.qrString).toBeTruthy();
    expect(charge.qrString).not.toContain('MOCK_QR_PAYLOAD');

    const svg = await QRCode.toString(charge.qrString, { type: 'svg', margin: 1, width: 176 });
    expect(svg).toContain('<svg');
    expect(svg).toContain('<path');
  });

  it('R5: prevents partial/substring phone matching from leaking other customers orders in customer-lookup', async () => {
    await app.request('/api/online-orders', {
      method: 'POST',
      headers: authHeaders(custCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        customerName: 'Pelanggan Satu',
        customerPhone: '081211112222',
        fulfillmentType: 'PICKUP',
        items: [{ productId: 'p-1', qty: 1 }],
      }),
    });
    await app.request('/api/online-orders', {
      method: 'POST',
      headers: authHeaders(custCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        customerName: 'Pelanggan Dua',
        customerPhone: '081233334444',
        fulfillmentType: 'PICKUP',
        items: [{ productId: 'p-1', qty: 1 }],
      }),
    });

    // 1. Short 6-digit prefix MUST be rejected (400) instead of matching both!
    const shortRes = await app.request('/api/online-orders/customer-lookup?phone=081211');
    expect(shortRes.status).toBe(400);

    // 2. Partial 10-digit prefix of Pelanggan Satu MUST NOT return Pelanggan Satu (strict exact phone match)
    const partialRes = await app.request('/api/online-orders/customer-lookup?phone=0812111122');
    expect(partialRes.status).toBe(200);
    const partialRows = (await partialRes.json()) as any[];
    expect(partialRows.length).toBe(0);

    // 3. Exact phone of Pelanggan Satu returns ONLY Pelanggan Satu's order (not Pelanggan Dua)
    const exactRes = await app.request('/api/online-orders/customer-lookup?phone=081211112222');
    expect(exactRes.status).toBe(200);
    const exactRows = (await exactRes.json()) as any[];
    expect(exactRows.length).toBeGreaterThan(0);
    const rawJson = JSON.stringify(exactRows);
    expect(rawJson).not.toContain('P** Dua');
  });
});
