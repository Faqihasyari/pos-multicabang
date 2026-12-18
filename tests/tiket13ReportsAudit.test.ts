import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import app, { _testing } from '../src/server/app';
import { resetAllRateLimits } from '../src/server/rateLimit';
import { loginAs, authHeaders } from './helpers/authHelper';

describe('Tiket 13 — Laporan Penjualan, Filter, Ekspor CSV, Konsistensi KPI & Audit Log Lengkap (TDD)', () => {
  let ownerCookie = '';
  let kasir1Cookie = '';
  let kasir2Cookie = '';
  let warehouseCookie = '';
  let custCookie = '';

  beforeAll(async () => {
    resetAllRateLimits();
    ownerCookie = await loginAs('owner@pos.id');
    kasir1Cookie = await loginAs('kasir1@pos.id');
    kasir2Cookie = await loginAs('kasir2@pos.id');
    warehouseCookie = await loginAs('gudang@pos.id');
    custCookie = await loginAs('pelanggan@pos.id');
  });

  beforeEach(() => {
    _testing.setUseDb(false);
    _testing.clearIdempotency();
    _testing.setStock('p-1', 100, 100);
    _testing.setStock('p-2', 100, 100);
    delete process.env.MIDTRANS_SERVER_KEY;
    resetAllRateLimits();
  });

  afterEach(() => {
    _testing.setUseDb(true);
  });

  it('filters financial reports by date, outlet, and paymentMethod (CASH vs QRIS_MIDTRANS), exports CSV, and matches dashboard KPI', async () => {
    // 1. Toko 1 CASH sale (2x p-1)
    const cashRes = await app.request('/api/pos/checkout', {
      method: 'POST',
      headers: authHeaders(kasir1Cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: 'p-1', qty: 2 }],
        paymentMethod: 'CASH',
        cashReceived: 200000,
      }),
    });
    expect(cashRes.status).toBe(200);
    const cashOrder = ((await cashRes.json()) as any).order;

    // 2. Toko 2 QRIS settlement (3x p-2)
    const chargeRes = await app.request('/api/pos/midtrans/charge', {
      method: 'POST',
      headers: authHeaders(kasir2Cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-2',
        items: [{ productId: 'p-2', qty: 3 }],
      }),
    });
    expect(chargeRes.status).toBe(200);
    const charge = (await chargeRes.json()) as any;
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

    // Filter CASH -> includes cashOrder, excludes QRIS order
    const cashReportRes = await app.request('/api/reports/financial?outletId=ALL&paymentMethod=CASH', {
      headers: authHeaders(ownerCookie),
    });
    expect(cashReportRes.status).toBe(200);
    const cashReport = (await cashReportRes.json()) as any;
    expect(cashReport.allOrders.some((o: any) => o.id === cashOrder.id)).toBe(true);
    expect(cashReport.allOrders.some((o: any) => o.id === charge.orderId)).toBe(false);
    expect(cashReport.totalRevenue).toBeGreaterThanOrEqual(cashOrder.totalAmount);

    // Filter QRIS_MIDTRANS -> includes settled QRIS order, excludes cashOrder
    const qrisReportRes = await app.request('/api/reports/financial?outletId=ALL&paymentMethod=QRIS_MIDTRANS', {
      headers: authHeaders(ownerCookie),
    });
    expect(qrisReportRes.status).toBe(200);
    const qrisReport = (await qrisReportRes.json()) as any;
    expect(qrisReport.allOrders.some((o: any) => o.id === charge.orderId)).toBe(true);
    expect(qrisReport.allOrders.some((o: any) => o.id === cashOrder.id)).toBe(false);

    // Future date range -> returns 0 revenue
    const futureRes = await app.request(
      '/api/reports/financial?outletId=ALL&startDate=2099-01-01&endDate=2099-01-31',
      { headers: authHeaders(ownerCookie) }
    );
    expect(futureRes.status).toBe(200);
    const futureReport = (await futureRes.json()) as any;
    expect(futureReport.totalRevenue).toBe(0);
    expect(futureReport.totalTransactions).toBe(0);

    // Server CSV export endpoint
    const csvRes = await app.request('/api/reports/financial/export?outletId=ALL&paymentMethod=CASH', {
      headers: authHeaders(ownerCookie),
    });
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get('content-type') || '').toContain('text/csv');
    const csvBody = await csvRes.text();
    expect(csvBody).toContain('SKU,Nama Produk,Kategori,Volume Terjual,Total Omzet,Total HPP,Laba Kotor,Margin (%)');
    expect(csvBody).toContain('BRG-001');

    // KPI Consistency between dashboard & financial reports at the exact same moment
    const [dashRes, fullRepRes, t1RepRes, t2RepRes] = await Promise.all([
      app.request('/api/analytics/dashboard', { headers: authHeaders(ownerCookie) }),
      app.request('/api/reports/financial?outletId=ALL', { headers: authHeaders(ownerCookie) }),
      app.request('/api/reports/financial?outletId=toko-1', { headers: authHeaders(ownerCookie) }),
      app.request('/api/reports/financial?outletId=toko-2', { headers: authHeaders(ownerCookie) }),
    ]);
    const dash = (await dashRes.json()) as any;
    const fullRep = (await fullRepRes.json()) as any;
    const t1Rep = (await t1RepRes.json()) as any;
    const t2Rep = (await t2RepRes.json()) as any;

    expect(fullRep.totalRevenue).toBe(dash.kpis.todayRevenue);
    expect(t1Rep.totalRevenue).toBe(dash.kpis.toko1.totalRevenue);
    expect(t2Rep.totalRevenue).toBe(dash.kpis.toko2.totalRevenue);
    expect(t1Rep.totalRevenue + t2Rep.totalRevenue).toBe(fullRep.totalRevenue);
  });

  it('captures and filters all 5 required audit actions (PRICE_HPP_CHANGE, STOCK_OPNAME, TRANSFER_DAMAGED_LOSS, POS_REFUND, ONLINE_ORDER_STATUS_CHANGE)', async () => {
    // 1. PRICE_HPP_CHANGE (save original and restore after verification so other suites stay isolated)
    const origP1 = _testing.getProducts().find((p) => p.id === 'p-1')!;
    const origCost = origP1.costPrice;
    const origSell = origP1.sellingPrice;

    const prodUpdRes = await app.request('/api/admin/products/p-1', {
      method: 'PATCH',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ costPrice: 59000, sellingPrice: 70000 }),
    });
    expect(prodUpdRes.status).toBe(200);

    // Restore original master prices immediately after audit log capture
    await app.request('/api/admin/products/p-1', {
      method: 'PATCH',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ costPrice: origCost, sellingPrice: origSell }),
    });

    // 2. STOCK_OPNAME
    const opRes = await app.request('/api/inventory/stock-opname', {
      method: 'POST',
      headers: authHeaders(warehouseCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        productId: 'p-1',
        actualStock: 95,
        reason: 'Audit fisik harian gudang',
      }),
    });
    expect(opRes.status).toBe(200);

    // 3. TRANSFER_DAMAGED_LOSS
    const trReqRes = await app.request('/api/transfers/request', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        fromOutletId: 'toko-1',
        toOutletId: 'toko-2',
        type: 'RESTOCK',
        items: [{ productId: 'p-1', qtyRequested: 10 }],
      }),
    });
    expect(trReqRes.status).toBe(200);
    const transferId = ((await trReqRes.json()) as any).transfer.id;

    await app.request(`/api/transfers/${transferId}/dispatch`, {
      method: 'POST',
      headers: authHeaders(warehouseCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        courierName: 'Budi',
        items: [{ productId: 'p-1', qtyDispatched: 10 }],
      }),
    });
    const recvRes = await app.request(`/api/transfers/${transferId}/receive`, {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        items: [{ productId: 'p-1', qtyReceived: 8 }],
        notes: '2 karung sobek di jalan',
      }),
    });
    expect(recvRes.status).toBe(200);

    // 4. POS_REFUND
    const saleRes = await app.request('/api/pos/checkout', {
      method: 'POST',
      headers: authHeaders(kasir1Cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: 'p-1', qty: 1 }],
        paymentMethod: 'CASH',
        cashReceived: 100000,
      }),
    });
    const saleOrderId = ((await saleRes.json()) as any).order.id;
    const voidRes = await app.request(`/api/pos/orders/${saleOrderId}/void`, {
      method: 'POST',
      headers: authHeaders(kasir1Cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ reason: 'Audit retur kasir' }),
    });
    expect(voidRes.status).toBe(200);

    // 5. ONLINE_ORDER_STATUS_CHANGE
    const onlRes = await app.request('/api/online-orders', {
      method: 'POST',
      headers: authHeaders(custCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        fulfillmentType: 'PICKUP',
        items: [{ productId: 'p-1', qty: 1 }],
      }),
    });
    const onlId = ((await onlRes.json()) as any).order.id;
    const statusRes = await app.request(`/api/online-orders/${onlId}/status`, {
      method: 'PATCH',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ status: 'PROCESSING' }),
    });
    expect(statusRes.status).toBe(200);

    // Query all logs + filtered by action
    const allLogsRes = await app.request('/api/admin/audit-logs', {
      headers: authHeaders(ownerCookie),
    });
    expect(allLogsRes.status).toBe(200);
    const logs = (await allLogsRes.json()) as any[];
    const actions = new Set(logs.map((l) => l.action));
    expect(actions.has('PRICE_HPP_CHANGE')).toBe(true);
    expect(actions.has('STOCK_OPNAME')).toBe(true);
    expect(actions.has('TRANSFER_DAMAGED_LOSS')).toBe(true);
    expect(actions.has('POS_REFUND')).toBe(true);
    expect(actions.has('ONLINE_ORDER_STATUS_CHANGE')).toBe(true);

    const filteredRes = await app.request('/api/admin/audit-logs?action=TRANSFER_DAMAGED_LOSS', {
      headers: authHeaders(ownerCookie),
    });
    expect(filteredRes.status).toBe(200);
    const filtered = (await filteredRes.json()) as any[];
    expect(filtered.length).toBeGreaterThan(0);
    expect(filtered.every((l) => l.action === 'TRANSFER_DAMAGED_LOSS')).toBe(true);
  });
});
