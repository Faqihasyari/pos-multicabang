import { describe, it, expect, beforeAll } from 'bun:test';
import app from '../src/server/app';
import { authStore, DEMO_ACCOUNTS, isDemoLoginEnabled } from '../src/lib/authStore';
import { loginAs, authHeaders } from './helpers/authHelper';

describe('Tiket 01 — Production Bug Fixes Verification', () => {
  let ownerCookie = '';
  let kasirT1Cookie = '';

  beforeAll(async () => {
    ownerCookie = await loginAs('owner@pos.id');
    kasirT1Cookie = await loginAs('kasir1@pos.id');
  });

  it('returns identical 7-day salesTrend and KPI totals from analytics & financial report', async () => {
    const [dashRes, reportRes] = await Promise.all([
      app.request('/api/analytics/dashboard', { headers: authHeaders(ownerCookie) }),
      app.request('/api/reports/financial?outletId=ALL', { headers: authHeaders(ownerCookie) }),
    ]);

    expect(dashRes.status).toBe(200);
    expect(reportRes.status).toBe(200);

    const dash = await dashRes.json();
    const report = await reportRes.json();

    expect(Array.isArray(dash.salesTrend)).toBe(true);
    expect(dash.salesTrend).toHaveLength(7);
    expect(dash.salesTrend).toEqual(report.salesTrend);
    expect(dash.kpis.todayRevenue).toBe(report.totalRevenue);

    for (const point of dash.salesTrend) {
      expect(typeof point.day).toBe('string');
      expect(point.toko1 + point.toko2).toBe(point.total);
      expect(point.offline + point.online).toBe(point.total);
    }
  });

  it('blocks Kasir Toko 1 from reading any Toko 2 endpoint (403, zero data leak)', async () => {
    const crossOutletReads = [
      '/api/reports/financial?outletId=toko-2',
      '/api/analytics/financial-report?outletId=toko-2',
      '/api/online-orders?outletId=toko-2',
      '/api/online-orders/pending-count?outletId=toko-2',
      '/api/pos/orders?outletId=toko-2',
      '/api/inventory/stock-opname/audit?outletId=toko-2',
    ];

    for (const path of crossOutletReads) {
      const res = await app.request(path, { headers: authHeaders(kasirT1Cookie) });
      expect(res.status).toBe(403);
    }
  });

  it('starts authStore unauthenticated (no guest/owner flash) and keeps demo role flag aligned', () => {
    expect(authStore.getUser()).toBeNull();
    expect(isDemoLoginEnabled()).toBe(true);
    expect(DEMO_ACCOUNTS.length).toBeGreaterThanOrEqual(5);
  });
});
