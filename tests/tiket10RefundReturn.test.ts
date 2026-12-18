import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import app, { _testing } from '../src/server/app';
import { resetAllRateLimits } from '../src/server/rateLimit';
import { loginAs, authHeaders } from './helpers/authHelper';

describe('Tiket 10 — Retur & API Refund Midtrans (Simulasi / Sandbox)', () => {
  const prevMidtransKey = process.env.MIDTRANS_SERVER_KEY;
  const origFetch = globalThis.fetch;
  let ownerCookie = '';
  let kasirCookie = '';

  beforeAll(async () => {
    resetAllRateLimits();
    ownerCookie = await loginAs('owner@pos.id');
    kasirCookie = await loginAs('kasir1@pos.id');
  });

  beforeEach(() => {
    _testing.setUseDb(false);
    _testing.clearIdempotency();
    _testing.setStock('p-1', 100, 50);
    delete process.env.MIDTRANS_SERVER_KEY;
    globalThis.fetch = origFetch;
    resetAllRateLimits();
  });

  afterEach(() => {
    _testing.setUseDb(true);
    globalThis.fetch = origFetch;
    if (prevMidtransKey !== undefined) {
      process.env.MIDTRANS_SERVER_KEY = prevMidtransKey;
    } else {
      delete process.env.MIDTRANS_SERVER_KEY;
    }
  });

  async function createSettledQrisOrder(qty = 2) {
    const chargeRes = await app.request('/api/pos/midtrans/charge', {
      method: 'POST',
      headers: authHeaders(kasirCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: 'p-1', qty }],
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
    const settled = (await settleRes.json()) as any;
    return settled.order;
  }

  it('requires mandatory reason and processes simulated QRIS refund saving response, stock restoration & audit log', async () => {
    const order = await createSettledQrisOrder(3);
    expect(_testing.getInventory()['p-1'].t1Stock).toBe(97);

    // 1. Blank reason -> 400
    const noReasonRes = await app.request(`/api/pos/orders/${order.id}/refund`, {
      method: 'POST',
      headers: authHeaders(kasirCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ reason: '   ' }),
    });
    expect(noReasonRes.status).toBe(400);
    expect(_testing.getInventory()['p-1'].t1Stock).toBe(97);

    // 2. Valid refund -> 200, gateway response saved, stock restored (97 -> 100), audit log recorded
    const refundRes = await app.request(`/api/pos/orders/${order.id}/refund`, {
      method: 'POST',
      headers: authHeaders(kasirCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        reason: 'Kemasan beras sobek saat diserahkan',
        refundKey: `REF-${order.id}`,
      }),
    });
    expect(refundRes.status).toBe(200);
    const refundData = (await refundRes.json()) as any;
    expect(refundData.success).toBe(true);
    expect(refundData.order.status).toBe('VOIDED');
    expect(refundData.refund).toBeTruthy();
    expect(refundData.refund.refundKey).toBe(`REF-${order.id}`);
    expect(refundData.refund.transactionStatus).toBe('refund');
    expect(_testing.getInventory()['p-1'].t1Stock).toBe(100);

    // Check Audit Logs contain POS_REFUND with gateway response
    const auditRes = await app.request('/api/admin/audit-logs', {
      headers: authHeaders(ownerCookie),
    });
    expect(auditRes.status).toBe(200);
    const audits = (await auditRes.json()) as any[];
    const refundAudit = audits.find(
      (a) => a.action === 'POS_REFUND' && a.entityId === order.id
    );
    expect(refundAudit).toBeTruthy();
    expect(refundAudit.newValue.refundKey).toBe(`REF-${order.id}`);

    // 3. Duplicate refundKey blocked with 409 unique constraint and never double-restores stock
    const dupKeyRes = await app.request(`/api/pos/orders/${order.id}/refund`, {
      method: 'POST',
      headers: authHeaders(kasirCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        reason: 'Coba refund ganda',
        refundKey: `REF-${order.id}`,
      }),
    });
    expect(dupKeyRes.status).toBe(409);
    expect(_testing.getInventory()['p-1'].t1Stock).toBe(100);
  });

  it('does NOT modify stock or order status when Midtrans refund API fails/times out, then succeeds on retry', async () => {
    const order = await createSettledQrisOrder(4);
    expect(_testing.getInventory()['p-1'].t1Stock).toBe(96);

    // Turn on live server key & stub Midtrans HTTP refund to fail first
    process.env.MIDTRANS_SERVER_KEY = 'SB-Mid-server-LIVE-REFUND-TEST';
    let callCount = 0;
    let capturedRefundBody: any = null;
    globalThis.fetch = (async (_url: any, init?: any) => {
      callCount += 1;
      if (callCount === 1) {
        return new Response(
          JSON.stringify({ status_code: '500', status_message: 'Midtrans timeout' }),
          { status: 500, headers: { 'Content-Type': 'application/json' } }
        );
      }
      capturedRefundBody = init?.body ? JSON.parse(String(init.body)) : null;
      return new Response(
        JSON.stringify({
          status_code: '200',
          status_message: 'Success, refund is approved',
          refund_key: capturedRefundBody?.refund_key,
          transaction_status: 'refund',
          refund_amount: `${order.totalAmount}.00`,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    // Attempt 1 fails -> 502, stock MUST stay 96, order stays COMPLETED
    const failRes = await app.request(`/api/pos/orders/${order.id}/void`, {
      method: 'POST',
      headers: authHeaders(kasirCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        reason: 'Retur QRIS test timeout',
        refundKey: `REF-LIVE-${order.id}`,
      }),
    });
    expect(failRes.status).toBe(502);
    expect(_testing.getInventory()['p-1'].t1Stock).toBe(96);

    // Attempt 2 recovers -> 200, stock restored to 100, exact refund_key sent to Midtrans
    const okRes = await app.request(`/api/pos/orders/${order.id}/void`, {
      method: 'POST',
      headers: authHeaders(kasirCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        reason: 'Retur QRIS test timeout',
        refundKey: `REF-LIVE-${order.id}`,
      }),
    });
    expect(okRes.status).toBe(200);
    expect(capturedRefundBody?.refund_key).toBe(`REF-LIVE-${order.id}`);
    expect(capturedRefundBody?.amount).toBe(order.totalAmount);
    expect(_testing.getInventory()['p-1'].t1Stock).toBe(100);
  });
});
