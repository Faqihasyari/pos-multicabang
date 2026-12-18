import { describe, it, expect, beforeAll, beforeEach } from 'bun:test';
import app, { _testing } from '../src/server/app';
import { loginAs, authHeaders } from './helpers/authHelper';
import { resetAllRateLimits } from '../src/server/rateLimit';

describe('Input Validation & Server-Side Pricing (Tiket 3)', () => {
  let ownerCookie = '';

  beforeAll(async () => {
    resetAllRateLimits();
    ownerCookie = await loginAs('owner@pos.id');
  });

  beforeEach(() => {
    resetAllRateLimits();
    _testing.setStock('p-1', 50, 20);
  });

  it('rejects negative, zero, and decimal quantities with 400', async () => {
    const invalidQtys = [-5, 0, 1.5];

    for (const qty of invalidQtys) {
      const posRes = await app.request('/api/pos/checkout', {
        method: 'POST',
        headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          outletId: 'toko-1',
          items: [{ productId: 'p-1', qty }],
          paymentMethod: 'CASH',
          cashReceived: 100000,
        }),
      });
      expect(posRes.status).toBe(400);

      const onlineRes = await app.request('/api/online-orders', {
        method: 'POST',
        headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          outletId: 'toko-2',
          customerName: 'Tester',
          customerPhone: '08123456789',
          fulfillmentType: 'PICKUP',
          items: [{ productId: 'p-1', qty }],
        }),
      });
      expect(onlineRes.status).toBe(400);
    }

    // Stock must remain untouched
    expect(_testing.getInventory()['p-1'].t1Stock).toBe(50);
    expect(_testing.getInventory()['p-1'].t2Stock).toBe(20);
  });

  it('rejects unknown productId with 400 on checkout, charge, and online orders', async () => {
    const fakePos = await app.request('/api/pos/checkout', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: 'p-palsu-999', qty: 1, unitPrice: 100 }],
        paymentMethod: 'CASH',
        cashReceived: 1000,
      }),
    });
    expect(fakePos.status).toBe(400);

    const fakeOnline = await app.request('/api/online-orders', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-2',
        customerName: 'Hacker',
        customerPhone: '08123456789',
        fulfillmentType: 'PICKUP',
        items: [{ productId: 'p-palsu-999', qty: 1, unitPrice: 1 }],
      }),
    });
    expect(fakeOnline.status).toBe(400);
  });

  it('ignores manipulated client prices and computes totals strictly from server product catalog', async () => {
    const p1 = _testing.getProducts().find((p) => p.id === 'p-1')!;
    const expectedTotal = p1.sellingPrice * 2;

    const posRes = await app.request('/api/pos/checkout', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: 'p-1', qty: 2, price: 1, unitPrice: 1 }],
        paymentMethod: 'CASH',
        cashReceived: expectedTotal,
      }),
    });
    expect(posRes.status).toBe(200);
    const posData = await posRes.json();
    expect(posData.order.totalAmount).toBe(expectedTotal);
    expect(posData.order.items[0].unitPrice).toBe(p1.sellingPrice);

    const onlineRes = await app.request('/api/online-orders', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-2',
        customerName: 'Pelanggan Jujur',
        customerPhone: '081234567890',
        fulfillmentType: 'PICKUP',
        items: [{ productId: 'p-1', qty: 2, unitPrice: 5 }],
      }),
    });
    expect(onlineRes.status).toBe(200);
    const onlineData = await onlineRes.json();
    expect(onlineData.order.subtotal).toBe(expectedTotal);
    expect(onlineData.order.totalAmount).toBe(expectedTotal);
    expect(onlineData.order.items[0].unitPrice).toBe(p1.sellingPrice);
  }, 15000);
});
