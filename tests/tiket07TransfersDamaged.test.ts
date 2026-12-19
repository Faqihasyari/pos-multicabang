import { describe, it, expect, beforeAll, beforeEach } from 'bun:test';
import app, { _testing } from '../src/server/app';
import { loginAs, authHeaders } from './helpers/authHelper';

describe('Tiket 07: Mutasi T1 ke T2, Penyesuaian Kirim, Tolak & Selisih Barang Rusak (TDD)', () => {
  let ownerCookie = '';
  let gudangCookie = '';
  let staf2Cookie = '';

  beforeAll(async () => {
    ownerCookie = await loginAs('owner@pos.id');
    gudangCookie = await loginAs('gudang@pos.id');
    staf2Cookie = await loginAs('staf2@pos.id');
  });

  beforeEach(() => {
    _testing.setUseDb(false);
    _testing.clearIdempotency();
    _testing.setStock('p-1', 85, 4);
  });

  it('allows adjusted qtyDispatched on dispatch and partial qtyReceived recording damaged_loss without returning to T1', async () => {
    // 1. Toko 2 requests 20 units from Toko 1
    const reqRes = await app.request('/api/transfers/request', {
      method: 'POST',
      headers: authHeaders(staf2Cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        fromOutletId: 'toko-1',
        toOutletId: 'toko-2',
        type: 'RESTOCK',
        items: [{ productId: 'p-1', qtyRequested: 20 }],
      }),
    });
    expect(reqRes.status).toBe(200);
    const { transfer } = await reqRes.json();

    // 2. Gudang Toko 1 adjusts qtyDispatched to 15 and dispatches atomically
    const dispRes = await app.request(`/api/transfers/${transfer.id}/dispatch`, {
      method: 'POST',
      headers: authHeaders(gudangCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        courierName: 'Budi Armada',
        items: [{ productId: 'p-1', qtyDispatched: 15 }],
      }),
    });
    expect(dispRes.status).toBe(200);
    const dispData = await dispRes.json();
    expect(dispData.transfer.items[0].qtyDispatched).toBe(15);
    expect(_testing.getInventory()['p-1'].t1Stock).toBe(70); // 85 - 15

    // 3. Toko 2 confirms receipt of only 12 units (3 units damaged in transit!)
    const recvRes = await app.request(`/api/transfers/${transfer.id}/receive`, {
      method: 'POST',
      headers: authHeaders(staf2Cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        notes: '3 kemasan robek basah selama pengiriman',
        items: [{ productId: 'p-1', qtyReceived: 12 }],
      }),
    });
    expect(recvRes.status).toBe(200);
    const recvData = await recvRes.json();
    expect(recvData.transfer.status).toBe('RECEIVED');
    expect(recvData.transfer.items[0].qtyReceived).toBe(12);
    expect(recvData.transfer.items[0].qtyDamaged).toBe(3);

    // Toko 2 gained only 12 (4 -> 16), Toko 1 did NOT get the 3 damaged back (stays 70)
    expect(_testing.getInventory()['p-1'].t2Stock).toBe(16);
    expect(_testing.getInventory()['p-1'].t1Stock).toBe(70);

    // Kartu stok has TRANSFER_DISPATCH (-15), TRANSFER_RECEIVE (+12), and DAMAGED_LOSS (-3)
    const movRes = await app.request('/api/inventory/movements?productId=p-1', {
      headers: authHeaders(ownerCookie),
    });
    expect(movRes.status).toBe(200);
    const movements = await movRes.json();
    expect(movements.some((m: any) => m.referenceId === transfer.id && m.source === 'TRANSFER_DISPATCH' && m.deltaQty === -15)).toBe(true);
    expect(movements.some((m: any) => m.referenceId === transfer.id && m.source === 'TRANSFER_RECEIVE' && m.deltaQty === 12)).toBe(true);
    expect(movements.some((m: any) => m.referenceId === transfer.id && m.source === 'DAMAGED_LOSS' && m.deltaQty === -3)).toBe(true);

    // Audit log recorded TRANSFER_DAMAGED_LOSS
    const auditRes = await app.request('/api/admin/audit-logs', {
      headers: authHeaders(ownerCookie),
    });
    const audits = await auditRes.json();
    expect(
      audits.some((a: any) => a.entityId === transfer.id && a.action === 'TRANSFER_DAMAGED_LOSS' && a.newValue.qtyDamaged === 3)
    ).toBe(true);
  });

  it('rejects a transfer request only with mandatory reason and cancels cleanly without moving stock', async () => {
    const reqRes = await app.request('/api/transfers/request', {
      method: 'POST',
      headers: authHeaders(staf2Cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        fromOutletId: 'toko-1',
        toOutletId: 'toko-2',
        items: [{ productId: 'p-1', qtyRequested: 10 }],
      }),
    });
    const { transfer } = await reqRes.json();

    // Missing reason -> 400
    const noReason = await app.request(`/api/transfers/${transfer.id}/reject`, {
      method: 'POST',
      headers: authHeaders(gudangCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ reason: '' }),
    });
    expect(noReason.status).toBe(400);

    const rejected = await app.request(`/api/transfers/${transfer.id}/reject`, {
      method: 'POST',
      headers: authHeaders(gudangCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ reason: 'Stok gudang disiapkan untuk pesanan grosir' }),
    });
    expect(rejected.status).toBe(200);
    const data = await rejected.json();
    expect(data.transfer.status).toBe('CANCELLED');
    expect(_testing.getInventory()['p-1'].t1Stock).toBe(85);
    expect(_testing.getInventory()['p-1'].t2Stock).toBe(4);
  });

  it('rejects qtyReceived exceeding qtyDispatched (400) and supports 0 qtyReceived (100% damaged loss)', async () => {
    const reqRes = await app.request('/api/transfers/request', {
      method: 'POST',
      headers: authHeaders(staf2Cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        fromOutletId: 'toko-1',
        toOutletId: 'toko-2',
        items: [{ productId: 'p-1', qtyRequested: 5 }],
      }),
    });
    expect(reqRes.status).toBe(200);
    const { transfer } = await reqRes.json();

    const dispRes = await app.request(`/api/transfers/${transfer.id}/dispatch`, {
      method: 'POST',
      headers: authHeaders(gudangCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        courierName: 'Kurir Malam',
        items: [{ productId: 'p-1', qtyDispatched: 5 }],
      }),
    });
    expect(dispRes.status).toBe(200);
    expect(_testing.getInventory()['p-1'].t1Stock).toBe(80); // 85 - 5

    // Over-receiving (6 > 5 dispatched) must fail 400
    const overRes = await app.request(`/api/transfers/${transfer.id}/receive`, {
      method: 'POST',
      headers: authHeaders(staf2Cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        items: [{ productId: 'p-1', qtyReceived: 6 }],
      }),
    });
    expect(overRes.status).toBe(400);

    // Total loss (0 good received, all 5 damaged)
    const zeroRecvRes = await app.request(`/api/transfers/${transfer.id}/receive`, {
      method: 'POST',
      headers: authHeaders(staf2Cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        notes: 'Semua 5 karung terkena banjir di perjalanan',
        items: [{ productId: 'p-1', qtyReceived: 0 }],
      }),
    });
    expect(zeroRecvRes.status).toBe(200);
    const zeroData = await zeroRecvRes.json();
    expect(zeroData.transfer.status).toBe('RECEIVED');
    expect(zeroData.transfer.items[0].qtyReceived).toBe(0);
    expect(zeroData.transfer.items[0].qtyDamaged).toBe(5);
    expect(_testing.getInventory()['p-1'].t2Stock).toBe(4); // untouched
    expect(_testing.getInventory()['p-1'].t1Stock).toBe(80); // NOT returned to T1
  });
});
