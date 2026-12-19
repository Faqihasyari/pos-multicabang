import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import app, { _testing } from '../src/server/app';
import { assertProductionSessionSecret } from '../src/server/auth';
import { resetAllRateLimits } from '../src/server/rateLimit';
import { authHeaders, loginAs } from './helpers/authHelper';

describe('P0/P1 Security Hardening, QRIS Cancel & RBAC Regression Suite', () => {
  let ownerCookie = '';
  let kasir1Cookie = '';
  let kasir2Cookie = '';

  beforeAll(async () => {
    resetAllRateLimits();
    ownerCookie = await loginAs('owner@pos.id');
    kasir1Cookie = await loginAs('kasir1@pos.id');
    kasir2Cookie = await loginAs('kasir2@pos.id');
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

  it('P1.1: assertProductionSessionSecret throws when NODE_ENV=production and SESSION_SECRET is missing or < 32 chars', () => {
    const prevEnv = process.env.NODE_ENV;
    const prevSecret = process.env.SESSION_SECRET;
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.SESSION_SECRET;
      expect(() => assertProductionSessionSecret()).toThrow();

      process.env.SESSION_SECRET = 'short-secret-under-32-chars';
      expect(() => assertProductionSessionSecret()).toThrow();

      process.env.SESSION_SECRET = 'this-is-a-strong-production-secret-at-least-32-chars';
      expect(() => assertProductionSessionSecret()).not.toThrow();
    } finally {
      if (prevEnv !== undefined) process.env.NODE_ENV = prevEnv;
      else delete process.env.NODE_ENV;
      if (prevSecret !== undefined) process.env.SESSION_SECRET = prevSecret;
      else delete process.env.SESSION_SECRET;
    }
  });

  it('P1.1: login & logout cookies use SameSite=Lax (never SameSite=None) even under HTTPS production', async () => {
    const prevEnv = process.env.NODE_ENV;
    const prevSecret = process.env.SESSION_SECRET;
    try {
      process.env.NODE_ENV = 'production';
      process.env.SESSION_SECRET = 'this-is-a-strong-production-secret-at-least-32-chars';

      const loginRes = await app.request('/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-proto': 'https',
        },
        body: JSON.stringify({ email: 'kasir1@pos.id', password: 'password123' }),
      });
      expect(loginRes.status).toBe(200);
      const setCookie = loginRes.headers.get('set-cookie') || '';
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('SameSite=Lax');
      expect(setCookie).not.toContain('SameSite=None');
      expect(setCookie).toContain('Secure');

      const cookiePair = setCookie.split(';')[0];
      const logoutRes = await app.request('/api/auth/logout', {
        method: 'POST',
        headers: {
          Cookie: cookiePair,
          'x-forwarded-proto': 'https',
        },
      });
      expect(logoutRes.status).toBe(200);
      const clearedCookie = logoutRes.headers.get('set-cookie') || '';
      expect(clearedCookie).toContain('SameSite=Lax');
      expect(clearedCookie).not.toContain('SameSite=None');
    } finally {
      if (prevEnv !== undefined) process.env.NODE_ENV = prevEnv;
      else delete process.env.NODE_ENV;
      if (prevSecret !== undefined) process.env.SESSION_SECRET = prevSecret;
      else delete process.env.SESSION_SECRET;
    }
  });

  it('P0.3: POST /api/pos/midtrans/cancel/:orderId cancels pending QRIS on server, blocks late webhook, and lets cashier pay CASH', async () => {
    const chargeRes = await app.request('/api/pos/midtrans/charge', {
      method: 'POST',
      headers: authHeaders(kasir1Cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: 'p-1', qty: 1 }],
        cashierName: 'Kasir Toko 1',
      }),
    });
    expect(chargeRes.status).toBe(200);
    const chargeData = (await chargeRes.json()) as {
      orderId: string;
      grossAmount: number;
      simulationSignature: string;
    };

    // Foreign outlet cashier cannot cancel toko-1 QRIS charge
    const foreignCancel = await app.request(`/api/pos/midtrans/cancel/${chargeData.orderId}`, {
      method: 'POST',
      headers: authHeaders(kasir2Cookie),
    });
    expect(foreignCancel.status).toBe(403);

    // Owner/cashier of outlet cancels pending QRIS
    const cancelRes = await app.request(`/api/pos/midtrans/cancel/${chargeData.orderId}`, {
      method: 'POST',
      headers: authHeaders(kasir1Cookie),
    });
    expect(cancelRes.status).toBe(200);
    const cancelBody = (await cancelRes.json()) as { success: boolean; status: string };
    expect(cancelBody.success).toBe(true);
    expect(cancelBody.status).toBe('cancel');

    // Idempotent double-cancel: cancelling a second time still returns 200 & cancel without error
    const cancelTwiceRes = await app.request(`/api/pos/midtrans/cancel/${chargeData.orderId}`, {
      method: 'POST',
      headers: authHeaders(kasir1Cookie),
    });
    expect(cancelTwiceRes.status).toBe(200);
    const cancelTwiceBody = (await cancelTwiceRes.json()) as { success: boolean; status: string };
    expect(cancelTwiceBody.success).toBe(true);
    expect(cancelTwiceBody.status).toBe('cancel');

    // Audit log records MIDTRANS_QRIS_CANCEL on server
    const auditRes = await app.request('/api/admin/audit-logs?action=MIDTRANS_QRIS_CANCEL', {
      headers: authHeaders(ownerCookie),
    });
    expect(auditRes.status).toBe(200);
    const audits = (await auditRes.json()) as Array<{ entityId: string; action: string }>;
    expect(audits.some((a) => a.entityId === chargeData.orderId && a.action === 'MIDTRANS_QRIS_CANCEL')).toBe(true);

    // Status endpoint reflects cancel
    const statusRes = await app.request(`/api/pos/midtrans/status/${chargeData.orderId}`, {
      headers: authHeaders(kasir1Cookie),
    });
    expect(statusRes.status).toBe(200);
    const statusData = (await statusRes.json()) as { status: string };
    expect(statusData.status).toBe('cancel');

    // Webhook settlement on cancelled QRIS must fail 409 & keep stock intact
    const webhookRes = await app.request('/api/pos/midtrans/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: chargeData.orderId,
        status_code: '200',
        transaction_status: 'settlement',
        payment_type: 'qris',
        gross_amount: `${chargeData.grossAmount}.00`,
        signature_key: chargeData.simulationSignature,
      }),
    });
    expect(webhookRes.status).toBe(409);

    // Cashier switches cleanly to CASH in same cart
    const cashRes = await app.request('/api/pos/checkout', {
      method: 'POST',
      headers: authHeaders(kasir1Cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: 'p-1', qty: 1 }],
        paymentMethod: 'CASH',
        cashReceived: 100000,
      }),
    });
    expect(cashRes.status).toBe(200);
  });

  it('P0.3b: cancelling an already-settled QRIS transaction returns 409 and preserves settlement', async () => {
    const chargeRes = await app.request('/api/pos/midtrans/charge', {
      method: 'POST',
      headers: authHeaders(kasir1Cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: 'p-1', qty: 1 }],
        cashierName: 'Kasir Toko 1',
      }),
    });
    expect(chargeRes.status).toBe(200);
    const charge = (await chargeRes.json()) as {
      orderId: string;
      grossAmount: number;
      simulationSignature: string;
    };

    const settleRes = await app.request('/api/pos/midtrans/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: charge.orderId,
        status_code: '200',
        transaction_status: 'settlement',
        payment_type: 'qris',
        gross_amount: `${charge.grossAmount}.00`,
        signature_key: charge.simulationSignature,
      }),
    });
    expect(settleRes.status).toBe(200);

    const cancelSettledRes = await app.request(`/api/pos/midtrans/cancel/${charge.orderId}`, {
      method: 'POST',
      headers: authHeaders(kasir1Cookie),
    });
    expect(cancelSettledRes.status).toBe(409);

    const statusRes = await app.request(`/api/pos/midtrans/status/${charge.orderId}`, {
      headers: authHeaders(kasir1Cookie),
    });
    expect(statusRes.status).toBe(200);
    const statusData = (await statusRes.json()) as { status: string };
    expect(statusData.status).toBe('settlement');
  });

  it('P0.2: CASHIER role receives 403 on transfer reject & dispatch endpoints', async () => {
    const rejectRes = await app.request('/api/transfers/MUT-ANY/reject', {
      method: 'POST',
      headers: authHeaders(kasir1Cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ reason: 'Test' }),
    });
    expect(rejectRes.status).toBe(403);

    const dispatchRes = await app.request('/api/transfers/MUT-ANY/dispatch', {
      method: 'POST',
      headers: authHeaders(kasir1Cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ courierName: 'Budi' }),
    });
    expect(dispatchRes.status).toBe(403);
  });

  it('Tiket 6: GET /api/products disables stale HTTP caching and stays consistent across consecutive loads', async () => {
    const res1 = await app.request('/api/products');
    expect(res1.status).toBe(200);
    expect(res1.headers.get('cache-control')).toContain('no-store');
    const list1 = (await res1.json()) as Array<{ id: string; sellingPrice: number; t1Stock: number; t2Stock: number }>;

    const res2 = await app.request('/api/products');
    expect(res2.status).toBe(200);
    const list2 = (await res2.json()) as Array<{ id: string; sellingPrice: number; t1Stock: number; t2Stock: number }>;

    expect(list1.map((p) => p.id)).toEqual(list2.map((p) => p.id));
    expect(list1.map((p) => p.sellingPrice)).toEqual(list2.map((p) => p.sellingPrice));
    expect(list1.map((p) => p.t1Stock)).toEqual(list2.map((p) => p.t1Stock));
    expect(list1.map((p) => p.t2Stock)).toEqual(list2.map((p) => p.t2Stock));
  });
});
