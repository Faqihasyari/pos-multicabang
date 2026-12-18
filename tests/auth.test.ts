import { describe, it, expect } from 'bun:test';
import app from '../src/server/app';
import { loginAs, authHeaders } from './helpers/authHelper';
import { resetAllRateLimits } from '../src/server/rateLimit';

describe('Authentication & RBAC Server Guards (Tiket 1)', () => {
  it('allows public endpoints without authentication', async () => {
    const health = await app.request('/api/health');
    expect(health.status).toBe(200);

    const outlets = await app.request('/api/outlets');
    expect(outlets.status).toBe(200);

    const products = await app.request('/api/products');
    expect(products.status).toBe(200);
  });

  it('returns 401 for protected endpoints without session cookie', async () => {
    const endpoints: Array<{ method: string; path: string; body?: unknown }> = [
      { method: 'GET', path: '/api/auth/me' },
      { method: 'GET', path: '/api/inventory/monitoring' },
      { method: 'GET', path: '/api/pos/orders' },
      { method: 'GET', path: '/api/online-orders' },
      { method: 'GET', path: '/api/online-orders/pending-count' },
      { method: 'GET', path: '/api/transfers' },
      { method: 'GET', path: '/api/analytics/dashboard' },
      { method: 'GET', path: '/api/reports/financial' },
      { method: 'POST', path: '/api/pos/checkout', body: { outletId: 'toko-2', items: [] } },
      { method: 'PATCH', path: '/api/online-orders/ORD-1/status', body: { status: 'PROCESSING' } },
      { method: 'POST', path: '/api/inventory/stock-opname', body: {} },
      { method: 'POST', path: '/api/products/upload-image' },
    ];

    for (const ep of endpoints) {
      const res = await app.request(ep.path, {
        method: ep.method,
        headers: ep.body ? { 'Content-Type': 'application/json' } : undefined,
        body: ep.body ? JSON.stringify(ep.body) : undefined,
      });
      expect(res.status).toBe(401);
    }
  });

  it('rejects invalid credentials and issues HttpOnly cookie on valid login', async () => {
    const badRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@pos.id', password: 'wrong-password' }),
    });
    expect(badRes.status).toBe(401);

    const cookie = await loginAs('owner@pos.id', 'password123');
    expect(cookie).toContain('pos_session=');

    const meRes = await app.request('/api/auth/me', {
      headers: authHeaders(cookie),
    });
    expect(meRes.status).toBe(200);
    const meData = await meRes.json();
    expect(meData.user.email).toBe('owner@pos.id');
    expect(meData.user.role).toBe('OWNER');
  }, 15000);

  it('enforces role and outlet boundaries (403 on wrong outlet or role, 200 on valid)', async () => {
    const cashierT1Cookie = await loginAs('kasir1@pos.id');
    const warehouseT1Cookie = await loginAs('gudang@pos.id');
    const ownerCookie = await loginAs('owner@pos.id');

    // Kasir Toko 1 cannot checkout for Toko 2 -> 403
    const crossOutletCheckout = await app.request('/api/pos/checkout', {
      method: 'POST',
      headers: authHeaders(cashierT1Cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-2',
        items: [{ productId: 'p-1', name: 'Beras', qty: 1, unitPrice: 75000 }],
        paymentMethod: 'CASH',
        cashReceived: 100000,
      }),
    });
    expect(crossOutletCheckout.status).toBe(403);

    // Kasir Toko 1 cannot view Toko 2 financial report or ALL -> 403
    const crossReport = await app.request('/api/reports/financial?outletId=toko-2', {
      headers: authHeaders(cashierT1Cookie),
    });
    expect(crossReport.status).toBe(403);

    const allReportByCashier = await app.request('/api/reports/financial?outletId=ALL', {
      headers: authHeaders(cashierT1Cookie),
    });
    expect(allReportByCashier.status).toBe(403);

    // Warehouse cannot perform POS checkout -> 403 (wrong role)
    const warehouseCheckout = await app.request('/api/pos/checkout', {
      method: 'POST',
      headers: authHeaders(warehouseT1Cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: 'p-1', name: 'Beras', qty: 1, unitPrice: 75000 }],
        paymentMethod: 'CASH',
        cashReceived: 100000,
      }),
    });
    expect(warehouseCheckout.status).toBe(403);

    // Owner can access ALL financial reports -> 200
    const ownerReport = await app.request('/api/reports/financial?outletId=ALL', {
      headers: authHeaders(ownerCookie),
    });
    expect(ownerReport.status).toBe(200);
  });

  it('masks customer PII in public customer-lookup endpoint', async () => {
    const custCookie = await loginAs('pelanggan@pos.id');
    // Seeded online order has phone 081234567890 or similar; create one first
    const createRes = await app.request('/api/online-orders', {
      method: 'POST',
      headers: authHeaders(custCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-2',
        customerName: 'Siti Aminah',
        customerPhone: '081299887766',
        fulfillmentType: 'DELIVERY',
        deliveryAddress: 'Jl. Rahasia No. 99 Jakarta',
        latitude: -6.7279,
        longitude: 108.5518,
        notes: 'Catatan rahasia pelanggan',
        items: [{ productId: 'p-1', qty: 1 }],
      }),
    });
    expect(createRes.status).toBe(200);

    const lookupRes = await app.request('/api/online-orders/customer-lookup?phone=081299887766');
    expect(lookupRes.status).toBe(200);
    const list = await lookupRes.json();
    expect(Array.isArray(list)).toBe(true);
    expect(list.length).toBeGreaterThan(0);

    const first = list[0];
    expect(first.deliveryAddress).toBeNull();
    expect(first.customerPhone).toBe('');
    expect(first.notes).toBeUndefined();
    expect(first.customerName).not.toBe('Siti Aminah');
    expect(first.customerName).toContain('*');
  });

  it('rate-limits repeated failed login attempts per IP and account (429)', async () => {
    resetAllRateLimits();
    const headers = {
      'Content-Type': 'application/json',
      'x-forwarded-for': '198.51.100.77',
    };

    for (let i = 0; i < 5; i++) {
      const res = await app.request('/api/auth/login', {
        method: 'POST',
        headers,
        body: JSON.stringify({ email: 'kasir1@pos.id', password: 'wrong-password' }),
      });
      expect(res.status).toBe(401);
    }

    const lockedRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers,
      body: JSON.stringify({ email: 'kasir1@pos.id', password: 'password123' }),
    });
    expect(lockedRes.status).toBe(429);
    expect(lockedRes.headers.get('Retry-After')).toBeTruthy();

    resetAllRateLimits();
  }, 15000);
});
