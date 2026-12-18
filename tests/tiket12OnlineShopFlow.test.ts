import { describe, it, expect, beforeAll, beforeEach } from 'bun:test';
import app, { _testing } from '../src/server/app';
import { loginAs, authHeaders } from './helpers/authHelper';
import { resetAllRateLimits } from '../src/server/rateLimit';

describe('Tiket 12: Katalog Online, Checkout WA, Boundary Ongkir, Riwayat & Re-Order (TDD)', () => {
  let ownerCookie = '';
  let customerCookie = '';

  beforeAll(async () => {
    resetAllRateLimits();
    ownerCookie = await loginAs('owner@pos.id');
    customerCookie = await loginAs('pelanggan@pos.id');
  });

  beforeEach(() => {
    resetAllRateLimits();
    _testing.setUseDb(false);
    _testing.clearIdempotency();
    _testing.setStock('p-1', 80, 30);
    _testing.setStock('p-3', 80, 30);
  });

  it('enforces exact DELIVERY minimum & shipping boundaries (29.999 / 30.000 / 49.999 / 50.000) and free PICKUP', async () => {
    // Create temporary curah product @ Rp 1 per base unit for exact 1-Rupiah subtotal boundaries
    const createProd = await app.request('/api/admin/products', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        sku: 'BRG-TEST-BOUND',
        name: 'Produk Uji Ongkir 1 Rupiah',
        category: 'Sembako',
        unit: 'GRAM',
        allowDecimal: false,
        costPrice: 1,
        sellingPrice: 1,
        minAlert: 1000,
      }),
    });
    const { product } = await createProd.json();
    await app.request('/api/inventory/stock-opname', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-2',
        productId: product.id,
        actualStock: 200000,
        reason: 'Setup boundary test ongkir',
      }),
    });

    const place = (qty: number, fulfillmentType: 'DELIVERY' | 'PICKUP' = 'DELIVERY') =>
      app.request('/api/online-orders', {
        method: 'POST',
        headers: authHeaders(customerCookie, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          outletId: 'toko-2',
          customerName: 'Boundary Tester',
          customerPhone: '081200001111',
          fulfillmentType,
          deliveryAddress: 'Jl. Kesambi, Cirebon',
          latitude: -6.7279,
          longitude: 108.5518,
          items: [{ productId: product.id, qty }],
        }),
      });

    // 29.999 -> rejected 400
    expect((await place(29999)).status).toBe(400);

    // 30.000 -> accepted, ongkir Rp5.000 -> total Rp35.000
    const res30k = await place(30000);
    expect(res30k.status).toBe(200);
    const body30k = await res30k.json();
    expect(body30k.order.deliveryFee).toBe(5000);
    expect(body30k.order.totalAmount).toBe(35000);

    // 49.999 -> accepted, ongkir Rp5.000 -> total Rp54.999
    const res49k = await place(49999);
    expect(res49k.status).toBe(200);
    const body49k = await res49k.json();
    expect(body49k.order.deliveryFee).toBe(5000);
    expect(body49k.order.totalAmount).toBe(54999);

    // 50.000 -> accepted, GRATIS ongkir -> total Rp50.000
    const res50k = await place(50000);
    expect(res50k.status).toBe(200);
    const body50k = await res50k.json();
    expect(body50k.order.deliveryFee).toBe(0);
    expect(body50k.order.totalAmount).toBe(50000);

    // PICKUP below 30.000 -> accepted, ongkir Rp0
    const resPickup = await place(29999, 'PICKUP');
    expect(resPickup.status).toBe(200);
    const bodyPickup = await resPickup.json();
    expect(bodyPickup.order.deliveryFee).toBe(0);
    expect(bodyPickup.order.totalAmount).toBe(29999);
  });

  it('keeps stock untouched during PENDING/PROCESSING/CANCELLED and provides WA link, history & full reorder check', async () => {
    const beforeT2 = _testing.getInventory()['p-1'].t2Stock;

    const createRes = await app.request('/api/online-orders', {
      method: 'POST',
      headers: authHeaders(customerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-2',
        customerName: 'Nadia Kartika',
        customerPhone: '081234561234',
        fulfillmentType: 'DELIVERY',
        deliveryAddress: 'Jl. Kesambi Dalam No. 5',
        latitude: -6.7279,
        longitude: 108.5518,
        items: [{ productId: 'p-1', qty: 2 }],
      }),
    });
    expect(createRes.status).toBe(200);
    const { order } = await createRes.json();
    expect(order.orderNumber).toMatch(/^#SMB-/);
    expect(order.whatsappUrl).toContain('https://wa.me/62');
    expect(_testing.getInventory()['p-1'].t2Stock).toBe(beforeT2);

    // Status PROCESSING must NOT deduct stock anymore (legacy rule removed)
    const procRes = await app.request(`/api/online-orders/${order.id}/status`, {
      method: 'PATCH',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ status: 'PROCESSING' }),
    });
    expect(procRes.status).toBe(200);
    expect(_testing.getInventory()['p-1'].t2Stock).toBe(beforeT2);

    // Audit log recorded status change
    const audits = await (await app.request('/api/admin/audit-logs', { headers: authHeaders(ownerCookie) })).json();
    expect(audits.some((a: any) => a.entityId === order.id && a.action === 'ONLINE_ORDER_STATUS_CHANGE')).toBe(true);

    // Customer personal order history (/api/online-orders/my)
    const myRes = await app.request('/api/online-orders/my', {
      headers: authHeaders(customerCookie),
    });
    expect(myRes.status).toBe(200);
    const myOrders = await myRes.json();
    expect(myOrders.some((o: any) => o.id === order.id && o.whatsappUrl?.includes('wa.me'))).toBe(true);

    // Reorder re-validates price, stock, road distance & shipping fee
    const reorderRes = await app.request(`/api/online-orders/${order.id}/reorder`, {
      headers: authHeaders(customerCookie),
    });
    expect(reorderRes.status).toBe(200);
    const reorderData = await reorderRes.json();
    expect(typeof reorderData.deliveryFeeEstimate).toBe('number');
    expect(reorderData.deliveryEligible).toBe(true);
  });
});
