import { describe, it, expect, beforeAll, beforeEach } from 'bun:test';
import app, { _testing } from '../src/server/app';
import { loginAs, authHeaders } from './helpers/authHelper';

describe('Tiket 08: POS Tunai, Struk, Pembayaran Kurang & Tarik Data Pesanan Online (TDD)', () => {
  let ownerCookie = '';
  let kasir1Cookie = '';
  let kasir2Cookie = '';
  let customerCookie = '';

  beforeAll(async () => {
    ownerCookie = await loginAs('owner@pos.id');
    kasir1Cookie = await loginAs('kasir1@pos.id');
    kasir2Cookie = await loginAs('kasir2@pos.id');
    customerCookie = await loginAs('pelanggan@pos.id');
  });

  beforeEach(() => {
    _testing.setUseDb(false);
    _testing.clearIdempotency();
    _testing.setStock('p-1', 50, 20);
    _testing.setStock('p-3', 50, 20);
  });

  it('rejects CASH checkout when cashReceived is less than totalAmount (400)', async () => {
    const res = await app.request('/api/pos/checkout', {
      method: 'POST',
      headers: authHeaders(kasir1Cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: 'p-1', qty: 1 }], // 76.000
        paymentMethod: 'CASH',
        cashReceived: 50000,
      }),
    });
    expect(res.status).toBe(400);
  });

  it('pulls a #SMB online order including shipping fee, settles POS & marks COMPLETED only once under concurrency', async () => {
    // 1. Customer creates DELIVERY order at Toko 2: p-3 (17.500) x 2 = 35.000 + ongkir 5.000 = 40.000
    const createRes = await app.request('/api/online-orders', {
      method: 'POST',
      headers: authHeaders(customerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-2',
        customerName: 'Pembeli Tarik POS',
        customerPhone: '081234567788',
        fulfillmentType: 'DELIVERY',
        deliveryAddress: 'Jl. Kesambi No. 12, Cirebon',
        latitude: -6.7279,
        longitude: 108.5518,
        items: [{ productId: 'p-3', qty: 2 }],
      }),
    });
    expect(createRes.status).toBe(200);
    const { order: onlineOrder } = await createRes.json();
    expect(onlineOrder.orderNumber).toMatch(/^#SMB-/);

    // 2. Kasir Toko 2 can list pullable orders; Kasir Toko 1 cannot pull Toko 2 order (403)
    const pullListRes = await app.request('/api/pos/pullable-online-orders?outletId=toko-2', {
      headers: authHeaders(kasir2Cookie),
    });
    expect(pullListRes.status).toBe(200);
    const pullList = await pullListRes.json();
    expect(pullList.some((o: any) => o.id === onlineOrder.id)).toBe(true);

    const crossPull = await app.request('/api/pos/checkout', {
      method: 'POST',
      headers: authHeaders(kasir1Cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-2',
        onlineOrderId: onlineOrder.id,
        items: [{ productId: 'p-3', qty: 2 }],
        paymentMethod: 'CASH',
        cashReceived: 50000,
      }),
    });
    expect(crossPull.status).toBe(403);

    // 3. Concurrent double-pull on the same onlineOrderId: strictly ONE 200 and ONE 409!
    const makePull = () =>
      app.request('/api/pos/checkout', {
        method: 'POST',
        headers: authHeaders(kasir2Cookie, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          outletId: 'toko-2',
          onlineOrderId: onlineOrder.id,
          items: [{ productId: 'p-3', qty: 2 }],
          paymentMethod: 'CASH',
          cashReceived: 50000,
        }),
      });

    const [resA, resB] = await Promise.all([makePull(), makePull()]);
    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const winnerBody = resA.status === 200 ? await resA.json() : await resB.json();
    // 35.000 + 5.000 deliveryFee = 40.000, cashReceived 50.000 -> change 10.000
    expect(winnerBody.order.deliveryFee).toBe(5000);
    expect(winnerBody.order.totalAmount).toBe(40000);
    expect(winnerBody.order.cashChange).toBe(10000);
    expect(winnerBody.order.onlineOrderId).toBe(onlineOrder.id);

    // Toko 2 stock deducted by 2 (20 -> 18) ONLY ONCE
    expect(_testing.getInventory()['p-3'].t2Stock).toBe(18);

    // Online order status automatically became COMPLETED
    const checkOnlineRes = await app.request('/api/online-orders?outletId=toko-2', {
      headers: authHeaders(ownerCookie),
    });
    const listOnline = await checkOnlineRes.json();
    const updatedOnline = listOnline.find((o: any) => o.id === onlineOrder.id);
    expect(updatedOnline.status).toBe('COMPLETED');
  });
});
