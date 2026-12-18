import { describe, it, expect, beforeAll, beforeEach } from 'bun:test';
import app, { _testing } from '../src/server/app';
import { loginAs, authHeaders } from './helpers/authHelper';

describe('Tiket 06: Stok Terpadu, Kartu Stok & Audit Opname (TDD)', () => {
  let ownerCookie = '';
  let kasir1Cookie = '';
  let gudangCookie = '';
  let customerCookie = '';

  beforeAll(async () => {
    ownerCookie = await loginAs('owner@pos.id');
    kasir1Cookie = await loginAs('kasir1@pos.id');
    gudangCookie = await loginAs('gudang@pos.id');
    customerCookie = await loginAs('pelanggan@pos.id');
  });

  beforeEach(() => {
    _testing.setUseDb(false);
    _testing.clearIdempotency();
    _testing.setStock('p-1', 60, 15);
  });

  it('enforces RBAC and outlet isolation on /api/inventory/movements', async () => {
    const unauth = await app.request('/api/inventory/movements');
    expect(unauth.status).toBe(401);

    const cust = await app.request('/api/inventory/movements', {
      headers: authHeaders(customerCookie),
    });
    expect(cust.status).toBe(403);

    const crossOutlet = await app.request('/api/inventory/movements?outletId=toko-2', {
      headers: authHeaders(kasir1Cookie),
    });
    expect(crossOutlet.status).toBe(403);

    const allowed = await app.request('/api/inventory/movements?outletId=toko-1', {
      headers: authHeaders(gudangCookie),
    });
    expect(allowed.status).toBe(200);
  });

  it('records stock card entries (before/delta/after/source/reference/actor) on checkout, void, opname, and transfers', async () => {
    // 1. POS checkout 3 units at Toko 1 (60 -> 57)
    const trxRes = await app.request('/api/pos/checkout', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        items: [{ productId: 'p-1', qty: 3 }],
        paymentMethod: 'CASH',
        cashReceived: 300000,
      }),
    });
    expect(trxRes.status).toBe(200);
    const trxData = await trxRes.json();
    const orderId = trxData.order.id;

    // 2. Void same transaction (57 -> 60)
    const voidRes = await app.request(`/api/pos/orders/${orderId}/void`, {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ reason: 'Salah input item' }),
    });
    expect(voidRes.status).toBe(200);

    // 3. Stock opname (60 -> 55, server computes -5 even if client sends bogus difference/previousStock)
    const opnameRes = await app.request('/api/inventory/stock-opname', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        productId: 'p-1',
        actualStock: 55,
        previousStock: 999,
        difference: 999,
        reason: 'Audit fisik harian gudang',
      }),
    });
    expect(opnameRes.status).toBe(200);
    const opnameData = await opnameRes.json();
    expect(opnameData.opname.previousStock).toBe(60);
    expect(opnameData.opname.difference).toBe(-5);

    const movRes = await app.request('/api/inventory/movements?outletId=toko-1&productId=p-1', {
      headers: authHeaders(ownerCookie),
    });
    expect(movRes.status).toBe(200);
    const movements = await movRes.json();
    expect(Array.isArray(movements)).toBe(true);

    const checkoutMov = movements.find((m: any) => m.referenceId === orderId && m.source === 'POS_CHECKOUT');
    expect(checkoutMov).toBeDefined();
    expect(checkoutMov.beforeQty).toBe(60);
    expect(checkoutMov.deltaQty).toBe(-3);
    expect(checkoutMov.afterQty).toBe(57);
    expect(checkoutMov.actorName).toBeTruthy();

    const voidMov = movements.find((m: any) => m.referenceId === orderId && m.source === 'POS_VOID');
    expect(voidMov).toBeDefined();
    expect(voidMov.beforeQty).toBe(57);
    expect(voidMov.deltaQty).toBe(3);
    expect(voidMov.afterQty).toBe(60);

    const opnameMov = movements.find((m: any) => m.referenceId === opnameData.opname.id && m.source === 'STOCK_OPNAME');
    expect(opnameMov).toBeDefined();
    expect(opnameMov.beforeQty).toBe(60);
    expect(opnameMov.deltaQty).toBe(-5);
    expect(opnameMov.afterQty).toBe(55);

    // Audit log also contains STOCK_OPNAME oldValue & newValue
    const auditRes = await app.request('/api/admin/audit-logs', {
      headers: authHeaders(ownerCookie),
    });
    expect(auditRes.status).toBe(200);
    const audits = await auditRes.json();
    const opnameAudit = audits.find(
      (a: any) => a.entityId === 'p-1' && a.action === 'STOCK_OPNAME'
    );
    expect(opnameAudit).toBeDefined();
    expect(opnameAudit.oldValue.stock).toBe(60);
    expect(opnameAudit.newValue.stock).toBe(55);
  });

  it('rejects stock opname without reason (400)', async () => {
    const res = await app.request('/api/inventory/stock-opname', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        productId: 'p-1',
        actualStock: 50,
        reason: '   ',
      }),
    });
    expect(res.status).toBe(400);
  });
});
