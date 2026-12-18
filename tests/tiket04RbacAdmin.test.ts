import { describe, it, expect, beforeAll, beforeEach } from 'bun:test';
import app, { _testing } from '../src/server/app';
import { DEMO_ACCOUNTS } from '../src/lib/authStore';
import { loginAs, authHeaders } from './helpers/authHelper';

describe('Tiket 04: RBAC Lima Peran Laporan & Admin CRUD Pengguna/Gerai (TDD)', () => {
  let ownerCookie = '';
  let kasir1Cookie = '';
  let staf2Cookie = '';

  beforeAll(async () => {
    ownerCookie = await loginAs('owner@pos.id');
    kasir1Cookie = await loginAs('kasir1@pos.id');
    staf2Cookie = await loginAs('staf2@pos.id');
  });

  beforeEach(() => {
    _testing.setUseDb(false);
  });

  it('maps DEMO_ACCOUNTS to all 5 report roles including CUSTOMER', () => {
    const roles = new Set(DEMO_ACCOUNTS.map((a) => a.user.role));
    expect(roles.has('OWNER')).toBe(true);
    expect(roles.has('WAREHOUSE')).toBe(true);
    expect(roles.has('CASHIER')).toBe(true);
    expect(roles.has('BRANCH_STAFF')).toBe(true);
    expect(roles.has('CUSTOMER')).toBe(true);
  });

  it('isolates CUSTOMER role from all internal dashboard/POS/inventory/report/admin endpoints (403)', async () => {
    const customerCookie = await loginAs('pelanggan@pos.id');

    const internalEndpoints = [
      '/api/analytics/dashboard',
      '/api/inventory/monitoring',
      '/api/pos/orders',
      '/api/transfers',
      '/api/reports/financial',
      '/api/online-orders',
      '/api/online-orders/pending-count',
      '/api/admin/users',
      '/api/admin/outlets',
    ];

    for (const path of internalEndpoints) {
      const res = await app.request(path, { headers: authHeaders(customerCookie) });
      expect(res.status).toBe(403);
    }

    const checkoutRes = await app.request('/api/pos/checkout', {
      method: 'POST',
      headers: authHeaders(customerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: 'p-1', qty: 1 }],
        paymentMethod: 'CASH',
        cashReceived: 100000,
      }),
    });
    expect(checkoutRes.status).toBe(403);
  });

  it('blocks non-OWNER staff from admin user/outlet CRUD (403) and enforces outlet isolation', async () => {
    for (const cookie of [kasir1Cookie, staf2Cookie]) {
      const uRes = await app.request('/api/admin/users', { headers: authHeaders(cookie) });
      expect(uRes.status).toBe(403);
      const oRes = await app.request('/api/admin/outlets', { headers: authHeaders(cookie) });
      expect(oRes.status).toBe(403);
    }

    // Kasir Toko 1 cannot inspect Toko 2 reports or online orders
    const crossRep = await app.request('/api/reports/financial?outletId=toko-2', {
      headers: authHeaders(kasir1Cookie),
    });
    expect(crossRep.status).toBe(403);

    // Petugas Toko 2 cannot inspect Toko 1 orders
    const crossOrders = await app.request('/api/pos/orders?outletId=toko-1', {
      headers: authHeaders(staf2Cookie),
    });
    expect(crossOrders.status).toBe(403);
  });

  it('allows OWNER to list roles and CRUD users including role, outlet, and active toggle', async () => {
    const rolesRes = await app.request('/api/admin/roles', { headers: authHeaders(ownerCookie) });
    expect(rolesRes.status).toBe(200);
    const rolesData = await rolesRes.json();
    expect(rolesData.map((r: any) => r.code)).toEqual(
      expect.arrayContaining(['OWNER', 'WAREHOUSE', 'CASHIER', 'BRANCH_STAFF', 'CUSTOMER'])
    );

    const listRes = await app.request('/api/admin/users', { headers: authHeaders(ownerCookie) });
    expect(listRes.status).toBe(200);
    const users = await listRes.json();
    expect(Array.isArray(users)).toBe(true);
    expect(users.every((u: any) => !('passwordHash' in u))).toBe(true);

    // Create new cashier
    const createRes = await app.request('/api/admin/users', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        name: 'Siti Aminah',
        email: 'siti.kasir@pos.id',
        password: 'password123',
        role: 'CASHIER',
        outletId: 'toko-2',
        phone: '081299988877',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    expect(created.user.email).toBe('siti.kasir@pos.id');
    expect(created.user.isActive).toBe(true);
    expect('passwordHash' in created.user).toBe(false);

    // Created user can log in
    const loginCreated = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'siti.kasir@pos.id', password: 'password123' }),
    });
    expect(loginCreated.status).toBe(200);

    // Deactivate user via PATCH
    const patchRes = await app.request(`/api/admin/users/${created.user.id}`, {
      method: 'PATCH',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ isActive: false }),
    });
    expect(patchRes.status).toBe(200);
    const patched = await patchRes.json();
    expect(patched.user.isActive).toBe(false);

    // Deactivated user is rejected at login
    const disabledLogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'siti.kasir@pos.id', password: 'password123' }),
    });
    expect(disabledLogin.status).toBe(403);
  });

  it('allows OWNER to read and update outlet coordinates, address, and official WhatsApp', async () => {
    const patchRes = await app.request('/api/admin/outlets/toko-2', {
      method: 'PATCH',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        address: 'Jl. Kesambi Raya No. 88B, Cirebon',
        officialWhatsapp: '6281222334455',
        latitude: -6.7321,
        longitude: 108.5523,
        maxDeliveryRadiusKm: 5,
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = await patchRes.json();
    expect(patched.outlet.officialWhatsapp).toBe('6281222334455');
    expect(patched.outlet.latitude).toBeCloseTo(-6.7321, 4);
    expect(patched.outlet.longitude).toBeCloseTo(108.5523, 4);

    // Public /api/outlets reflects updated address & officialWhatsapp
    const pubOutlets = await app.request('/api/outlets');
    expect(pubOutlets.status).toBe(200);
    const list = await pubOutlets.json();
    const toko2 = list.find((o: any) => o.id === 'toko-2');
    expect(toko2.address).toBe('Jl. Kesambi Raya No. 88B, Cirebon');
    expect(toko2.officialWhatsapp).toBe('6281222334455');
  });
});
