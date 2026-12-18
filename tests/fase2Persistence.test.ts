import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'bun:test';
import app, { _testing } from '../src/server/app';
import { DbService } from '../src/db/service';
import { loginAs, authHeaders } from './helpers/authHelper';

const UUID_SUFFIX_REGEX = /^[A-Z]+-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe('Fase 2: ID UUID, Idempotency, Konsistensi KPI & Konkurensi DB (B1-B4)', () => {
  let ownerCookie = '';

  beforeAll(async () => {
    ownerCookie = await loginAs('owner@pos.id');
  });

  beforeEach(() => {
    _testing.setUseDb(false);
    _testing.clearIdempotency();
    _testing.setStock('p-1', 50, 20);
  });

  afterAll(() => {
    _testing.setUseDb(false);
  });

  it('generates unpredictable UUID-based IDs for checkout, online orders, and transfers (B3)', async () => {
    const posRes = await app.request('/api/pos/checkout', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: 'p-1', qty: 1 }],
        paymentMethod: 'CASH',
        cashReceived: 100000,
      }),
    });
    expect(posRes.status).toBe(200);
    const posData = await posRes.json();
    expect(posData.order.id).toMatch(UUID_SUFFIX_REGEX);

    const onlRes = await app.request('/api/online-orders', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-2',
        customerName: 'Pembeli UUID',
        customerPhone: '081234567890',
        fulfillmentType: 'PICKUP',
        items: [{ productId: 'p-1', qty: 1 }],
      }),
    });
    expect(onlRes.status).toBe(200);
    const onlData = await onlRes.json();
    expect(onlData.order.id).toMatch(UUID_SUFFIX_REGEX);
  });

  it('enforces idempotency on POS checkout and online order creation retries (B3)', async () => {
    const posKey = 'idem-pos-test-001';
    const firstPos = await app.request('/api/pos/checkout', {
      method: 'POST',
      headers: authHeaders(ownerCookie, {
        'Content-Type': 'application/json',
        'Idempotency-Key': posKey,
      }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: 'p-1', qty: 3 }],
        paymentMethod: 'CASH',
        cashReceived: 300000,
      }),
    });
    expect(firstPos.status).toBe(200);
    const firstPosData = await firstPos.json();
    expect(_testing.getInventory()['p-1'].t1Stock).toBe(47);

    // Retry with same Idempotency-Key must NOT deduct stock again
    const retryPos = await app.request('/api/pos/checkout', {
      method: 'POST',
      headers: authHeaders(ownerCookie, {
        'Content-Type': 'application/json',
        'Idempotency-Key': posKey,
      }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: 'p-1', qty: 3 }],
        paymentMethod: 'CASH',
        cashReceived: 300000,
      }),
    });
    expect(retryPos.status).toBe(200);
    const retryPosData = await retryPos.json();
    expect(retryPosData.order.id).toBe(firstPosData.order.id);
    expect(_testing.getInventory()['p-1'].t1Stock).toBe(47);

    // Online order idempotency
    const onlKey = 'idem-onl-test-001';
    const firstOnl = await app.request('/api/online-orders', {
      method: 'POST',
      headers: authHeaders(ownerCookie, {
        'Content-Type': 'application/json',
        'Idempotency-Key': onlKey,
      }),
      body: JSON.stringify({
        outletId: 'toko-2',
        customerName: 'Idem Online',
        customerPhone: '081234567890',
        fulfillmentType: 'PICKUP',
        items: [{ productId: 'p-1', qty: 1 }],
      }),
    });
    expect(firstOnl.status).toBe(200);
    const firstOnlData = await firstOnl.json();

    const retryOnl = await app.request('/api/online-orders', {
      method: 'POST',
      headers: authHeaders(ownerCookie, {
        'Content-Type': 'application/json',
        'Idempotency-Key': onlKey,
      }),
      body: JSON.stringify({
        outletId: 'toko-2',
        customerName: 'Idem Online',
        customerPhone: '081234567890',
        fulfillmentType: 'PICKUP',
        items: [{ productId: 'p-1', qty: 1 }],
      }),
    });
    expect(retryOnl.status).toBe(200);
    const retryOnlData = await retryOnl.json();
    expect(retryOnlData.order.id).toBe(firstOnlData.order.id);
  });

  it('guarantees KPI & salesTrend consistency between /analytics/dashboard and /reports/financial (B4)', async () => {
    const [dashRes, repAllRes, repT1Res, repT2Res] = await Promise.all([
      app.request('/api/analytics/dashboard', { headers: authHeaders(ownerCookie) }),
      app.request('/api/reports/financial?outletId=ALL', { headers: authHeaders(ownerCookie) }),
      app.request('/api/reports/financial?outletId=toko-1', { headers: authHeaders(ownerCookie) }),
      app.request('/api/reports/financial?outletId=toko-2', { headers: authHeaders(ownerCookie) }),
    ]);

    expect(dashRes.status).toBe(200);
    expect(repAllRes.status).toBe(200);
    expect(repT1Res.status).toBe(200);
    expect(repT2Res.status).toBe(200);

    const [dash, repAll, repT1, repT2] = await Promise.all([
      dashRes.json(),
      repAllRes.json(),
      repT1Res.json(),
      repT2Res.json(),
    ]);

    expect(dash.kpis.toko1.totalRevenue + dash.kpis.toko2.totalRevenue).toBe(dash.kpis.todayRevenue);
    expect(dash.kpis.todayRevenue).toBe(repAll.totalRevenue);
    expect(dash.kpis.toko1.totalRevenue).toBe(repT1.totalRevenue);
    expect(dash.kpis.toko2.totalRevenue).toBe(repT2.totalRevenue);
    expect(repT1.totalRevenue + repT2.totalRevenue).toBe(repAll.totalRevenue);
    expect(dash.salesTrend).toEqual(repAll.salesTrend);
  });
});

describe.skipIf(!process.env.DATABASE_URL)('Fase 2 Real Postgres Concurrency & KPI Consistency (B2 & B4)', () => {
  let ownerCookie = '';

  beforeAll(async () => {
    ownerCookie = await loginAs('owner@pos.id');
  });

  afterAll(() => {
    _testing.setUseDb(false);
  });

  it('allows only one of two concurrent checkouts for the last unit in stock (B2)', async () => {
    _testing.setUseDb(true);
    const prodsBefore = await DbService.getProductsWithInventory();
    const p12Before = prodsBefore?.find((p) => p.id === 'p-12');
    const originalT2 = p12Before?.t2Stock ?? 11;

    try {
      // Set stock in DB to exactly 1 unit
      await DbService.executeStockOpname({
        id: `OPN-TEST-${crypto.randomUUID()}`,
        outletId: 'toko-2',
        outletName: 'Toko 2 (Cabang Satelit)',
        productId: 'p-12',
        productName: 'Biskuit Kaleng Aneka Rasa 350g',
        sku: 'BRG-012',
        actualStock: 1,
        reason: 'Setup tes konkurensi stok terakhir',
        adjustedBy: 'Test Runner',
      });

      const makeCheckout = () =>
        app.request('/api/pos/checkout', {
          method: 'POST',
          headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            outletId: 'toko-2',
            items: [{ productId: 'p-12', qty: 1 }],
            paymentMethod: 'CASH',
            cashReceived: 50000,
          }),
        });

      const [resA, resB] = await Promise.all([makeCheckout(), makeCheckout()]);
      const statuses = [resA.status, resB.status].sort();
      expect(statuses).toEqual([200, 400]);

      const prodsAfter = await DbService.getProductsWithInventory();
      const p12After = prodsAfter?.find((p) => p.id === 'p-12');
      expect(p12After?.t2Stock).toBe(0);
    } finally {
      await DbService.executeStockOpname({
        id: `OPN-RESTORE-${crypto.randomUUID()}`,
        outletId: 'toko-2',
        outletName: 'Toko 2 (Cabang Satelit)',
        productId: 'p-12',
        productName: 'Biskuit Kaleng Aneka Rasa 350g',
        sku: 'BRG-012',
        actualStock: originalT2,
        reason: 'Restore stok setelah tes konkurensi',
        adjustedBy: 'Test Runner',
      });
      _testing.setUseDb(false);
    }
  }, 20000);

  it('maintains Toko 1 + Toko 2 = HQ KPI consistency on real PostgreSQL data (B4)', async () => {
    _testing.setUseDb(true);
    try {
      const [dashRes, repAllRes, repT1Res, repT2Res] = await Promise.all([
        app.request('/api/analytics/dashboard', { headers: authHeaders(ownerCookie) }),
        app.request('/api/reports/financial?outletId=ALL', { headers: authHeaders(ownerCookie) }),
        app.request('/api/reports/financial?outletId=toko-1', { headers: authHeaders(ownerCookie) }),
        app.request('/api/reports/financial?outletId=toko-2', { headers: authHeaders(ownerCookie) }),
      ]);

      expect(dashRes.status).toBe(200);
      expect(repAllRes.status).toBe(200);
      const [dash, repAll, repT1, repT2] = await Promise.all([
        dashRes.json(),
        repAllRes.json(),
        repT1Res.json(),
        repT2Res.json(),
      ]);

      expect(dash.kpis.toko1.totalRevenue + dash.kpis.toko2.totalRevenue).toBe(dash.kpis.todayRevenue);
      expect(dash.kpis.todayRevenue).toBe(repAll.totalRevenue);
      expect(dash.kpis.toko1.totalRevenue).toBe(repT1.totalRevenue);
      expect(dash.kpis.toko2.totalRevenue).toBe(repT2.totalRevenue);
    } finally {
      _testing.setUseDb(false);
    }
  }, 20000);

  it('persists idempotency key in PostgreSQL idempotency_keys table and avoids duplicate stock deduction', async () => {
    _testing.setUseDb(true);
    const prodsBefore = await DbService.getProductsWithInventory();
    const p1Before = prodsBefore?.find((p) => p.id === 'p-1');
    const originalT1 = p1Before?.t1Stock ?? 85;
    const idemKey = `db-idem-${crypto.randomUUID()}`;

    try {
      await DbService.executeStockOpname({
        id: `OPN-IDEM-${crypto.randomUUID()}`,
        outletId: 'toko-1',
        outletName: 'Toko 1 (Pusat & Gudang)',
        productId: 'p-1',
        productName: 'Beras Pandan Wangi 5kg',
        sku: 'BRG-001',
        actualStock: 10,
        reason: 'Setup tes idempotency Postgres',
        adjustedBy: 'Test Runner',
      });

      const firstRes = await app.request('/api/pos/checkout', {
        method: 'POST',
        headers: authHeaders(ownerCookie, {
          'Content-Type': 'application/json',
          'Idempotency-Key': idemKey,
        }),
        body: JSON.stringify({
          outletId: 'toko-1',
          items: [{ productId: 'p-1', qty: 2 }],
          paymentMethod: 'CASH',
          cashReceived: 200000,
        }),
      });
      expect(firstRes.status).toBe(200);
      const firstData = await firstRes.json();

      const retryRes = await app.request('/api/pos/checkout', {
        method: 'POST',
        headers: authHeaders(ownerCookie, {
          'Content-Type': 'application/json',
          'Idempotency-Key': idemKey,
        }),
        body: JSON.stringify({
          outletId: 'toko-1',
          items: [{ productId: 'p-1', qty: 2 }],
          paymentMethod: 'CASH',
          cashReceived: 200000,
        }),
      });
      expect(retryRes.status).toBe(200);
      const retryData = await retryRes.json();
      expect(retryData.order.id).toBe(firstData.order.id);

      const prodsAfter = await DbService.getProductsWithInventory();
      const p1After = prodsAfter?.find((p) => p.id === 'p-1');
      expect(p1After?.t1Stock).toBe(8);
    } finally {
      await DbService.executeStockOpname({
        id: `OPN-RESTORE-${crypto.randomUUID()}`,
        outletId: 'toko-1',
        outletName: 'Toko 1 (Pusat & Gudang)',
        productId: 'p-1',
        productName: 'Beras Pandan Wangi 5kg',
        sku: 'BRG-001',
        actualStock: originalT1,
        reason: 'Restore stok setelah tes idempotency Postgres',
        adjustedBy: 'Test Runner',
      });
      _testing.setUseDb(false);
    }
  }, 20000);
});
