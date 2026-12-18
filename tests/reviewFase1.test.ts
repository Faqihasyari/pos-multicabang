import { describe, it, expect, afterEach } from 'bun:test';
import app from '../src/server/app';
import { loginAs, authHeaders } from './helpers/authHelper';
import { resetAllRateLimits } from '../src/server/rateLimit';

// Review independen Muse atas Fase 1 (Tiket 1-4, commit 8d717fe..ace3bb4).
// Fokus: kasus adversarial yang belum dicakup suite Antigravity.
describe('Review Fase 1 — adversarial checks (Muse)', () => {
  afterEach(() => resetAllRateLimits());

  it('rejects a forged session cookie with escalated role', async () => {
    const cookie = await loginAs('kasir1@pos.id');
    const token = cookie.split('=')[1];
    const [payload, sig] = token.split('.');
    const forgedPayload = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')),
        role: 'OWNER',
        outletId: 'ALL',
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
      'utf8'
    ).toString('base64url');

    const res = await app.request('/api/auth/me', {
      headers: { Cookie: `pos_session=${forgedPayload}.${sig}` },
    });
    expect(res.status).toBe(401);
  });

  it('rejects garbage and empty session cookies', async () => {
    for (const value of ['pos_session=abc', 'pos_session=', 'pos_session=a.b.c']) {
      const res = await app.request('/api/pos/orders', { headers: { Cookie: value } });
      expect(res.status).toBe(401);
    }
  });

  it('enforces outlet boundary on reports and role boundary on checkout', async () => {
    const kasir2 = await loginAs('kasir2@pos.id');
    const report = await app.request('/api/reports/financial?outletId=toko-1', {
      headers: authHeaders(kasir2),
    });
    expect(report.status).toBe(403);

    const gudang = await loginAs('gudang@pos.id');
    const checkout = await app.request('/api/pos/checkout', {
      method: 'POST',
      headers: authHeaders(gudang, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: 'p-1', qty: 1 }],
        paymentMethod: 'CASH',
        cashReceived: 100000,
      }),
    });
    expect(checkout.status).toBe(403);
  });

  it('rejects negative, zero, and fractional qty plus unknown product on public online order', async () => {
    const base = {
      outletId: 'toko-1',
      customerName: 'Review Muse',
      customerPhone: '089900001111',
      fulfillmentType: 'PICKUP',
    };
    for (const items of [
      [{ productId: 'p-1', qty: -1 }],
      [{ productId: 'p-1', qty: 0 }],
      [{ productId: 'p-1', qty: 1.5 }],
      [{ productId: 'produk-palsu', qty: 1 }],
      [],
    ]) {
      const custCookie = await loginAs('pelanggan@pos.id');
      const res = await app.request('/api/online-orders', {
        method: 'POST',
        headers: authHeaders(custCookie, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ ...base, items }),
      });
      expect(res.status).toBe(400);
    }
  }, 15000);

  it('ignores client-supplied price on online order (server price wins)', async () => {
    const productsRes = await app.request('/api/products?outletId=toko-1');
    const products = await productsRes.json();
    const list = Array.isArray(products) ? products : products.products;
    const target = list.find((p: any) => (p.t1Stock ?? p.stock ?? 1) > 0) || list[0];

    const custCookie = await loginAs('pelanggan@pos.id');
    const res = await app.request('/api/online-orders', {
      method: 'POST',
      headers: authHeaders(custCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        customerName: 'Review Harga',
        customerPhone: '089900002222',
        fulfillmentType: 'PICKUP',
        items: [{ productId: target.id, qty: 1, unitPrice: 1, price: 1 }],
        totalAmount: 1,
      }),
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.order.items[0].unitPrice).toBe(target.sellingPrice);
    expect(data.order.totalAmount).toBe(target.sellingPrice);
  }, 15000);

  it('customer-lookup masks name and never returns phone or address', async () => {
    const custCookie = await loginAs('pelanggan@pos.id');
    const phone = '089900003333';
    const create = await app.request('/api/online-orders', {
      method: 'POST',
      headers: authHeaders(custCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        customerName: 'Budi Santoso',
        customerPhone: phone,
        fulfillmentType: 'DELIVERY',
        deliveryAddress: 'Jl. Rahasia No. 99, Cirebon',
        latitude: -6.7165,
        longitude: 108.5544,
        items: [{ productId: 'p-1', qty: 1 }],
      }),
    });
    expect(create.status).toBe(200);

    const lookup = await app.request(`/api/online-orders/customer-lookup?phone=${phone}`);
    expect(lookup.status).toBe(200);
    const rows = await lookup.json();
    expect(rows.length).toBeGreaterThan(0);
    const raw = JSON.stringify(rows);
    expect(raw).not.toContain('Budi Santoso');
    expect(raw).not.toContain('Jl. Rahasia');
    expect(raw).not.toContain(phone);
    expect(rows[0].deliveryAddress).toBeNull();
  }, 15000);

  it('does not reflect foreign Origin in production CORS', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevCors = process.env.CORS_ORIGIN;
    process.env.NODE_ENV = 'production';
    process.env.CORS_ORIGIN = 'https://pos.fizaa.me';
    try {
      const evil = await app.request('/api/health', {
        headers: { Origin: 'https://evil.com' },
      });
      expect(evil.headers.get('access-control-allow-origin')).not.toBe('https://evil.com');
      expect(evil.headers.get('access-control-allow-origin')).not.toBe('*');

      const good = await app.request('/api/health', {
        headers: { Origin: 'https://pos.fizaa.me' },
      });
      expect(good.headers.get('access-control-allow-origin')).toBe('https://pos.fizaa.me');
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevCors === undefined) delete process.env.CORS_ORIGIN;
      else process.env.CORS_ORIGIN = prevCors;
    }
  });
});
