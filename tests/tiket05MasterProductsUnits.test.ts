import { describe, it, expect, beforeAll, beforeEach } from 'bun:test';
import app, { _testing } from '../src/server/app';
import { loginAs, authHeaders } from './helpers/authHelper';

describe('Tiket 05: Master Produk, HPP, Curah Desimal & Konversi Karungan (TDD)', () => {
  let ownerCookie = '';
  let kasir1Cookie = '';
  let customerCookie = '';

  beforeAll(async () => {
    ownerCookie = await loginAs('owner@pos.id');
    kasir1Cookie = await loginAs('kasir1@pos.id');
    customerCookie = await loginAs('pelanggan@pos.id');
  });

  beforeEach(() => {
    _testing.setUseDb(false);
    _testing.clearIdempotency();
    _testing.setStock('p-1', 100, 50);
  });

  it('hides costPrice (HPP) from public and CUSTOMER /api/products while exposing it to authorized internal staff', async () => {
    const pubRes = await app.request('/api/products?outletId=toko-1');
    expect(pubRes.status).toBe(200);
    const pubList = await pubRes.json();
    expect(pubList.length).toBeGreaterThan(0);
    expect(pubList.every((p: any) => !('costPrice' in p))).toBe(true);

    const custRes = await app.request('/api/products?outletId=toko-1', {
      headers: authHeaders(customerCookie),
    });
    expect(custRes.status).toBe(200);
    const custList = await custRes.json();
    expect(custList.every((p: any) => !('costPrice' in p))).toBe(true);

    const adminRes = await app.request('/api/admin/products', {
      headers: authHeaders(ownerCookie),
    });
    expect(adminRes.status).toBe(200);
    const adminList = await adminRes.json();
    expect(typeof adminList[0].costPrice).toBe('number');
  });

  it('allows OWNER to CRUD categories & products with auto 0 stock T1/T2, and logs price/HPP audit', async () => {
    // Non-OWNER blocked
    const forbiddenCreate = await app.request('/api/admin/products', {
      method: 'POST',
      headers: authHeaders(kasir1Cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        sku: 'BRG-TEST-403',
        name: 'Produk Dilarang',
        category: 'Sembako',
        unit: 'PCS',
        costPrice: 1000,
        sellingPrice: 2000,
      }),
    });
    expect(forbiddenCreate.status).toBe(403);

    // Create category
    const catRes = await app.request('/api/admin/categories', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ name: 'Beras & Palawija' }),
    });
    expect(catRes.status).toBe(201);

    // Create bulk decimal product with bag conversions
    const createRes = await app.request('/api/admin/products', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        sku: 'BRG-CURAH-01',
        name: 'Gula Curah Premium',
        category: 'Sembako',
        unit: 'KG',
        allowDecimal: true,
        costPrice: 14500,
        sellingPrice: 17501,
        minAlert: 10,
        isActive: true,
        units: [
          { unitName: 'KG', conversionToBase: 1, sellingPrice: 17501, isDefault: true },
          { unitName: 'Karung 25 KG', conversionToBase: 25, sellingPrice: 430000, isDefault: false },
          { unitName: 'Karung 50 KG', conversionToBase: 50, sellingPrice: 850000, isDefault: false },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    expect(created.product.t1Stock).toBe(0);
    expect(created.product.t2Stock).toBe(0);
    expect(created.product.allowDecimal).toBe(true);
    const newId = created.product.id;

    // PATCH price & HPP -> audit log recorded + same price in POS & online catalog
    const patchRes = await app.request(`/api/admin/products/${newId}`, {
      method: 'PATCH',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        costPrice: 15000,
        sellingPrice: 18000,
      }),
    });
    expect(patchRes.status).toBe(200);

    const auditRes = await app.request('/api/admin/audit-logs', {
      headers: authHeaders(ownerCookie),
    });
    expect(auditRes.status).toBe(200);
    const audits = await auditRes.json();
    const priceAudit = audits.find(
      (a: any) => a.entityId === newId && a.action === 'PRICE_HPP_CHANGE'
    );
    expect(priceAudit).toBeDefined();
    expect(priceAudit.oldValue.sellingPrice).toBe(17501);
    expect(priceAudit.newValue.sellingPrice).toBe(18000);
    expect(priceAudit.oldValue.costPrice).toBe(14500);
    expect(priceAudit.newValue.costPrice).toBe(15000);

    // Public catalog matches updated master sellingPrice
    const pubList = await (await app.request('/api/products?outletId=toko-1')).json();
    const inCatalog = pubList.find((p: any) => p.id === newId);
    expect(inCatalog.sellingPrice).toBe(18000);

    // Deactivating product hides it from public catalog
    await app.request(`/api/admin/products/${newId}`, {
      method: 'PATCH',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ isActive: false }),
    });
    const pubAfterDeactivate = await (await app.request('/api/products?outletId=toko-1')).json();
    expect(pubAfterDeactivate.some((p: any) => p.id === newId)).toBe(false);
  });

  it('supports curah decimal boundaries (0.25/0.5/1 kg) & Rupiah rounding while keeping PCS integer-only', async () => {
    const createRes = await app.request('/api/admin/products', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        sku: 'BRG-CURAH-BOUND',
        name: 'Tepung Curah',
        category: 'Bahan Kue',
        unit: 'KG',
        allowDecimal: true,
        costPrice: 11000,
        sellingPrice: 17501, // odd price to test Math.round(0.5 * 17501) = 8751
        minAlert: 5,
      }),
    });
    const { product } = await createRes.json();

    // Seed stock 10 kg at Toko 1 via opname
    await app.request('/api/inventory/stock-opname', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        productId: product.id,
        actualStock: 10,
        reason: 'Stok awal curah',
      }),
    });

    // 0.25 kg + 0.5 kg POS checkout boundaries
    const checkoutHalf = await app.request('/api/pos/checkout', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: product.id, qty: 0.5 }],
        paymentMethod: 'CASH',
        cashReceived: 20000,
      }),
    });
    expect(checkoutHalf.status).toBe(200);
    const halfData = await checkoutHalf.json();
    expect(halfData.order.totalAmount).toBe(8751);
    expect(_testing.getInventory()[product.id].t1Stock).toBe(9.5);

    const onlineQuarter = await app.request('/api/online-orders', {
      method: 'POST',
      headers: authHeaders(customerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        customerName: 'Pembeli Curah',
        customerPhone: '081234567890',
        fulfillmentType: 'PICKUP',
        items: [{ productId: product.id, qty: 0.25 }],
      }),
    });
    expect(onlineQuarter.status).toBe(200);
    const quarterData = await onlineQuarter.json();
    expect(quarterData.order.subtotal).toBe(Math.round(0.25 * 17501)); // 4375

    // Too many decimal places (4 digits) rejected
    const badPrecision = await app.request('/api/pos/checkout', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: product.id, qty: 0.1234 }],
        paymentMethod: 'CASH',
        cashReceived: 10000,
      }),
    });
    expect(badPrecision.status).toBe(400);

    // Non-decimal product p-1 still rejects decimal qty
    const pcsDecimal = await app.request('/api/pos/checkout', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: 'p-1', qty: 0.5 }],
        paymentMethod: 'CASH',
        cashReceived: 50000,
      }),
    });
    expect(pcsDecimal.status).toBe(400);
  });

  it('deducts base KG stock proportionally for Karung 25/50 KG units and rejects fractional sacks', async () => {
    const createRes = await app.request('/api/admin/products', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        sku: 'BRG-KARUNG-01',
        name: 'Beras Curah & Karungan',
        category: 'Sembako',
        unit: 'KG',
        allowDecimal: true,
        costPrice: 12000,
        sellingPrice: 15000,
        minAlert: 25,
        units: [
          { unitName: 'KG', conversionToBase: 1, sellingPrice: 15000, isDefault: true },
          { unitName: 'Karung 25 KG', conversionToBase: 25, sellingPrice: 370000, isDefault: false },
          { unitName: 'Karung 50 KG', conversionToBase: 50, sellingPrice: 735000, isDefault: false },
        ],
      }),
    });
    const { product } = await createRes.json();

    await app.request('/api/inventory/stock-opname', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        productId: product.id,
        actualStock: 100,
        reason: 'Stok 100kg awal',
      }),
    });

    // Fractional sack must fail
    const fracSack = await app.request('/api/pos/checkout', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: product.id, qty: 0.5, unitName: 'Karung 25 KG' }],
        paymentMethod: 'CASH',
        cashReceived: 200000,
      }),
    });
    expect(fracSack.status).toBe(400);

    // 2x Karung 25 KG deducts 50 KG base stock and charges 740,000
    const sackRes = await app.request('/api/pos/checkout', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: product.id, qty: 2, unitName: 'Karung 25 KG' }],
        paymentMethod: 'CASH',
        cashReceived: 750000,
      }),
    });
    expect(sackRes.status).toBe(200);
    const sackData = await sackRes.json();
    expect(sackData.order.totalAmount).toBe(740000);
    expect(_testing.getInventory()[product.id].t1Stock).toBe(50);
  });
});
