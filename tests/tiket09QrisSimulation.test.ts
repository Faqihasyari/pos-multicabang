import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import app, { _testing } from '../src/server/app';
import { resetAllRateLimits } from '../src/server/rateLimit';
import { loginAs, authHeaders } from './helpers/authHelper';

describe('Tiket 09 — QRIS Dinamis Simulasi & Webhook Idempotent', () => {
  const prevMidtransKey = process.env.MIDTRANS_SERVER_KEY;
  let ownerCookie = '';
  let kasirCookie = '';
  let custCookie = '';

  beforeAll(async () => {
    resetAllRateLimits();
    ownerCookie = await loginAs('owner@pos.id');
    kasirCookie = await loginAs('kasir1@pos.id');
    custCookie = await loginAs('pelanggan@pos.id');
  });

  beforeEach(() => {
    _testing.setUseDb(false);
    _testing.clearIdempotency();
    _testing.setStock('p-1', 100, 50);
    _testing.setStock('p-2', 100, 50);
    delete process.env.MIDTRANS_SERVER_KEY;
    resetAllRateLimits();
  });

  afterEach(() => {
    _testing.setUseDb(true);
    if (prevMidtransKey !== undefined) {
      process.env.MIDTRANS_SERVER_KEY = prevMidtransKey;
    } else {
      delete process.env.MIDTRANS_SERVER_KEY;
    }
  });

  it('creates QRIS charge with locked nominal, countdown expiresAt, and without deducting stock while pending', async () => {
    // Create curah product (allowDecimal: true) with Karung 25 KG unit
    const prodRes = await app.request('/api/admin/products', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        sku: 'QRIS-CURAH-01',
        name: 'Gula Curah QRIS',
        category: 'Sembako',
        unit: 'KG',
        allowDecimal: true,
        costPrice: 14000,
        sellingPrice: 17000,
        minAlert: 5,
        isActive: true,
        units: [
          { unitName: 'KG', conversionToBase: 1, sellingPrice: 17000, isDefault: true },
          { unitName: 'Karung 25 KG', conversionToBase: 25, sellingPrice: 410000, isDefault: false },
        ],
      }),
    });
    expect(prodRes.status).toBe(201);
    const createdProd = (await prodRes.json()) as any;
    const curahId = createdProd.product.id;

    // Seed stock via opname
    const opRes = await app.request('/api/inventory/stock-opname', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        productId: curahId,
        actualStock: 50,
        reason: 'Stok awal test QRIS',
      }),
    });
    expect(opRes.status).toBe(200);

    // Charge 0.5 kg curah -> server calculates Rp 8.500 and sets expiresAt without deducting stock
    const chargeRes = await app.request('/api/pos/midtrans/charge', {
      method: 'POST',
      headers: authHeaders(kasirCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: curahId, qty: 0.5, unitName: 'KG' }],
      }),
    });
    expect(chargeRes.status).toBe(200);
    const charge = (await chargeRes.json()) as any;
    expect(charge.success).toBe(true);
    expect(charge.orderId).toBeTruthy();
    expect(charge.grossAmount).toBe(8500);
    expect(charge.expiresAt).toBeTruthy();
    expect(new Date(charge.expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(charge.qrString).toBeTruthy();

    // Stock MUST NOT be deducted while pending
    const invAfterRes = await app.request('/api/products?outletId=toko-1', {
      headers: authHeaders(kasirCookie),
    });
    const invAfter = (await invAfterRes.json()) as any[];
    expect(invAfter.find((p) => p.id === curahId).t1Stock).toBe(50);
  });

  it('rejects forged SHA-512 signature (403) and mismatched gross_amount (400) without touching stock', async () => {
    const invBeforeRes = await app.request('/api/products?outletId=toko-1', {
      headers: authHeaders(kasirCookie),
    });
    const invBefore = (await invBeforeRes.json()) as any[];
    const minyak = invBefore.find((p) => p.id === 'p-2');

    const chargeRes = await app.request('/api/pos/midtrans/charge', {
      method: 'POST',
      headers: authHeaders(kasirCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: 'p-2', qty: 2 }],
      }),
    });
    expect(chargeRes.status).toBe(200);
    const charge = (await chargeRes.json()) as any;
    expect(charge.grossAmount).toBe(minyak.sellingPrice * 2);

    // 1. Tampered signature -> 403
    const badSigRes = await app.request('/api/pos/midtrans/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: charge.orderId,
        status_code: '200',
        transaction_status: 'settlement',
        gross_amount: `${charge.grossAmount}.00`,
        signature_key: 'forged-invalid-signature',
      }),
    });
    expect(badSigRes.status).toBe(403);

    // 2. Real SHA-512 computed with configured env key, but nominal tampered -> 400
    process.env.MIDTRANS_SERVER_KEY = 'SB-Mid-server-TEST-SECRET-KEY';
    const { computeMidtransSignature } = await import('../src/server/midtransHelper');
    const tamperedAmount = '1000.00';
    const sigForWrongAmount = computeMidtransSignature(
      charge.orderId,
      '200',
      tamperedAmount,
      process.env.MIDTRANS_SERVER_KEY
    );
    const badAmountRes = await app.request('/api/pos/midtrans/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: charge.orderId,
        status_code: '200',
        transaction_status: 'settlement',
        gross_amount: tamperedAmount,
        signature_key: sigForWrongAmount,
      }),
    });
    expect(badAmountRes.status).toBe(400);

    // Stock untouched
    const invAfterRes = await app.request('/api/products?outletId=toko-1', {
      headers: authHeaders(kasirCookie),
    });
    const invAfter = (await invAfterRes.json()) as any[];
    expect(invAfter.find((p) => p.id === 'p-2').t1Stock).toBe(minyak.t1Stock);
  });

  it('settles karung charge strictly 1x via SHA-512 webhook, ignores duplicates (200), and blocks late settlement after expire (409)', async () => {
    const { computeMidtransSignature } = await import('../src/server/midtransHelper');

    const prodRes = await app.request('/api/admin/products', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        sku: 'QRIS-KARUNG-01',
        name: 'Beras QRIS Test',
        category: 'Sembako',
        unit: 'KG',
        allowDecimal: true,
        costPrice: 12000,
        sellingPrice: 15000,
        minAlert: 5,
        isActive: true,
        units: [
          { unitName: 'KG', conversionToBase: 1, sellingPrice: 15000, isDefault: true },
          { unitName: 'Karung 25 KG', conversionToBase: 25, sellingPrice: 360000, isDefault: false },
        ],
      }),
    });
    const prodId = ((await prodRes.json()) as any).product.id;

    await app.request('/api/inventory/stock-opname', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        productId: prodId,
        actualStock: 80,
        reason: 'Stok awal test karung QRIS',
      }),
    });

    const karungChargeRes = await app.request('/api/pos/midtrans/charge', {
      method: 'POST',
      headers: authHeaders(kasirCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: prodId, qty: 1, unitName: 'Karung 25 KG' }],
      }),
    });
    expect(karungChargeRes.status).toBe(200);
    const karungCharge = (await karungChargeRes.json()) as any;
    expect(karungCharge.grossAmount).toBe(360000);

    // Enable server key for webhook SHA-512 verification test
    process.env.MIDTRANS_SERVER_KEY = 'SB-Mid-server-TEST-SECRET-KEY';
    const validSig = computeMidtransSignature(
      karungCharge.orderId,
      '200',
      '360000.00',
      process.env.MIDTRANS_SERVER_KEY
    );

    const settleRes1 = await app.request('/api/pos/midtrans/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: karungCharge.orderId,
        status_code: '200',
        transaction_status: 'settlement',
        payment_type: 'qris',
        gross_amount: '360000.00',
        signature_key: validSig,
      }),
    });
    expect(settleRes1.status).toBe(200);
    expect(((await settleRes1.json()) as any).status).toBe('SETTLED');

    // Duplicate webhook -> 200 alreadyProcessed
    const settleRes2 = await app.request('/api/pos/midtrans/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: karungCharge.orderId,
        status_code: '200',
        transaction_status: 'settlement',
        payment_type: 'qris',
        gross_amount: '360000.00',
        signature_key: validSig,
      }),
    });
    expect(settleRes2.status).toBe(200);
    expect(((await settleRes2.json()) as any).alreadyProcessed).toBe(true);

    // Deducted 25 KG strictly once
    const invMidRes = await app.request('/api/products?outletId=toko-1', {
      headers: authHeaders(kasirCookie),
    });
    const invMid = (await invMidRes.json()) as any[];
    expect(invMid.find((p) => p.id === prodId).t1Stock).toBe(55);

    const statusRes = await app.request(`/api/pos/midtrans/status/${karungCharge.orderId}`, {
      headers: authHeaders(kasirCookie),
    });
    expect(statusRes.status).toBe(200);
    expect(((await statusRes.json()) as any).status).toBe('settlement');

    // Create second charge in simulation mode then expire via webhook
    delete process.env.MIDTRANS_SERVER_KEY;
    const charge2Res = await app.request('/api/pos/midtrans/charge', {
      method: 'POST',
      headers: authHeaders(kasirCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: prodId, qty: 1, unitName: 'KG' }],
      }),
    });
    const charge2 = (await charge2Res.json()) as any;
    process.env.MIDTRANS_SERVER_KEY = 'SB-Mid-server-TEST-SECRET-KEY';
    const expireSig = computeMidtransSignature(
      charge2.orderId,
      '202',
      `${charge2.grossAmount}.00`,
      process.env.MIDTRANS_SERVER_KEY
    );
    const expireRes = await app.request('/api/pos/midtrans/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: charge2.orderId,
        status_code: '202',
        transaction_status: 'expire',
        gross_amount: `${charge2.grossAmount}.00`,
        signature_key: expireSig,
      }),
    });
    expect(expireRes.status).toBe(200);
    expect(((await expireRes.json()) as any).status).toBe('EXPIRED');

    const lateSig = computeMidtransSignature(
      charge2.orderId,
      '200',
      `${charge2.grossAmount}.00`,
      process.env.MIDTRANS_SERVER_KEY
    );
    const lateRes = await app.request('/api/pos/midtrans/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: charge2.orderId,
        status_code: '200',
        transaction_status: 'settlement',
        gross_amount: `${charge2.grossAmount}.00`,
        signature_key: lateSig,
      }),
    });
    expect(lateRes.status).toBe(409);

    const invEndRes = await app.request('/api/products?outletId=toko-1', {
      headers: authHeaders(kasirCookie),
    });
    const invEnd = (await invEndRes.json()) as any[];
    expect(invEnd.find((p) => p.id === prodId).t1Stock).toBe(55);
  });

  it('includes deliveryFee when charging pulled #SMB onlineOrderId and marks it COMPLETED on settlement', async () => {
    const createOnlineRes = await app.request('/api/online-orders', {
      method: 'POST',
      headers: authHeaders(custCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        fulfillmentType: 'DELIVERY',
        latitude: -6.712,
        longitude: 108.552,
        deliveryAddress: 'Jl. Tuparev No. 10',
        items: [{ productId: 'p-1', qty: 1 }],
      }),
    });
    expect(createOnlineRes.status).toBe(200);
    const onlineOrder = ((await createOnlineRes.json()) as any).order;

    const chargeRes = await app.request('/api/pos/midtrans/charge', {
      method: 'POST',
      headers: authHeaders(kasirCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        onlineOrderId: onlineOrder.id,
        items: [{ productId: 'p-1', qty: 1 }],
      }),
    });
    expect(chargeRes.status).toBe(200);
    const charge = (await chargeRes.json()) as any;
    expect(charge.grossAmount).toBe(onlineOrder.totalAmount);
    expect(charge.deliveryFee).toBe(onlineOrder.deliveryFee);
    expect(charge.simulationSignature).toBeTruthy();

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
    expect(settled.status).toBe('SETTLED');
    expect(settled.order.onlineOrderId).toBe(onlineOrder.id);

    const pullableRes = await app.request('/api/pos/pullable-online-orders?outletId=toko-1', {
      headers: authHeaders(kasirCookie),
    });
    const pullable = (await pullableRes.json()) as any[];
    expect(pullable.some((o) => o.id === onlineOrder.id)).toBe(false);
  });

  it('falls back cleanly to simulation mode when MIDTRANS_SERVER_KEY contains placeholder values like SB-Mid-server-xxxxxxxxxxxxxxxx', async () => {
    process.env.MIDTRANS_SERVER_KEY = 'SB-Mid-server-xxxxxxxxxxxxxxxx';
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
    expect(charge.mode).toBe('simulation');
    expect(charge.simulationSignature).toBeTruthy();
  });
});
