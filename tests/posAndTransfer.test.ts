import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'bun:test';
import app, { _testing } from '../src/server/app';
import { resetAllRateLimits } from '../src/server/rateLimit';
import { loginAs, authHeaders } from './helpers/authHelper';

describe('POS & Multi-Outlet Inventory Engineering Test Suite', () => {
  let ownerCookie = '';
  beforeAll(async () => {
    resetAllRateLimits();
    ownerCookie = await loginAs('owner@pos.id');
  });
  const req = (path: string, init?: RequestInit) =>
    app.request(path, {
      ...init,
      headers: authHeaders(ownerCookie, (init?.headers as Record<string, string>) || {}),
    });
  beforeEach(() => {
    _testing.setUseDb(false);
    resetAllRateLimits();
    // Reset baseline stock for predictable test assertions
    _testing.setStock('p-1', 85, 4);  // Beras Pandan Wangi (minAlert: 6 -> Toko 2 Low!)
    _testing.setStock('p-2', 120, 3); // Minyak Goreng (minAlert: 10 -> Toko 2 Low!)
    _testing.setStock('p-3', 95, 18); // Gula Pasir (minAlert: 10 -> Safe)
  });

  afterEach(() => {
    _testing.setUseDb(true);
  });

  describe('Group 1: Outlets & Catalog Isolation', () => {
    it('should return healthy status', async () => {
      const res = await req('/api/health');
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.status).toBe('healthy');
    });

    it('should return 2 distinct outlets with warehouse and branch designations', async () => {
      const res = await req('/api/outlets');
      expect(res.status).toBe(200);
      const outlets = await res.json();
      expect(outlets.length).toBe(2);

      const t1 = outlets.find((o: any) => o.id === 'toko-1');
      const t2 = outlets.find((o: any) => o.id === 'toko-2');

      expect(t1.type).toBe('STORE_WAREHOUSE');
      expect(t2.type).toBe('STORE_BRANCH');
    });

    it('should return outlet-isolated stock on /api/products query', async () => {
      const resT1 = await req('/api/products?outletId=toko-1&q=Beras');
      const dataT1 = await resT1.json();
      expect(dataT1.length).toBeGreaterThan(0);
      expect(dataT1[0].stock).toBe(85); // Toko 1 warehouse stock

      const resT2 = await req('/api/products?outletId=toko-2&q=Beras');
      const dataT2 = await resT2.json();
      expect(dataT2[0].stock).toBe(4); // Toko 2 satellite branch stock
      expect(dataT2[0].isLow).toBe(true); // 4 <= minAlert(6)
    });
  });

  describe('Group 2: POS Atomic Deductions & Out-of-Stock Protection', () => {
    it('should deduct stock strictly from the active branch during POS checkout', async () => {
      const invBefore = _testing.getInventory()['p-3'];
      const t1Before = invBefore.t1Stock; // 95
      const t2Before = invBefore.t2Stock; // 18

      const checkoutRes = await req('/api/pos/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          outletId: 'toko-2',
          items: [{ productId: 'p-3', qty: 2 }],
          paymentMethod: 'CASH',
          cashReceived: 50000,
        }),
      });

      expect(checkoutRes.status).toBe(200);
      const body = await checkoutRes.json();
      expect(body.success).toBe(true);
      expect(body.order.outletId).toBe('toko-2');
      expect(body.order.totalAmount).toBe(35000); // 17500 * 2
      expect(body.order.cashChange).toBe(15000); // 50000 - 35000

      // Toko 2 stock must decrease from 18 to 16
      const invAfter = _testing.getInventory()['p-3'];
      expect(invAfter.t2Stock).toBe(t2Before - 2);
      // Toko 1 warehouse stock MUST remain completely untouched!
      expect(invAfter.t1Stock).toBe(t1Before);
    });

    it('should reject checkout and rollback if requested quantity exceeds branch stock', async () => {
      const invBefore = _testing.getInventory()['p-1'];
      expect(invBefore.t2Stock).toBe(4);

      // Attempt to purchase 10 units at Toko 2 when only 4 are available
      const overOrderRes = await req('/api/pos/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          outletId: 'toko-2',
          items: [{ productId: 'p-1', qty: 10 }],
          paymentMethod: 'CASH',
        }),
      });

      expect(overOrderRes.status).toBe(400);
      const resBody = await overOrderRes.json();
      expect(resBody.success).toBe(false);
      expect(resBody.error).toContain('tidak mencukupi');

      // Stock must NOT have decreased
      const invAfter = _testing.getInventory()['p-1'];
      expect(invAfter.t2Stock).toBe(4);
    });

    it('should create a Midtrans Sandbox digital charge without deducting stock while pending (F-05 & BAB 3.3)', async () => {
      const invBefore = _testing.getInventory()['p-3'];
      const t2Before = invBefore.t2Stock; // 18

      const chargeRes = await req('/api/pos/midtrans/charge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          outletId: 'toko-2',
          items: [{ productId: 'p-3', qty: 2 }],
          cashierName: 'Dewi Lestari',
        }),
      });

      expect(chargeRes.status).toBe(200);
      const chargeData = await chargeRes.json();
      expect(chargeData.success).toBe(true);
      expect(chargeData.orderId).toMatch(/^TRX-/);
      expect(chargeData.grossAmount).toBe(35000);
      expect(chargeData.paymentType).toBe('qris');
      expect(chargeData.transactionStatus).toBe('pending');

      // Stock must NOT be deducted yet while payment is pending
      expect(_testing.getInventory()['p-3'].t2Stock).toBe(t2Before);
    });

    it('should finalize order and deduct stock atomically once upon valid Midtrans webhook settlement (F-05)', async () => {
      const invBefore = _testing.getInventory()['p-3'];
      const t2Before = invBefore.t2Stock;

      // 1. Create charge
      const chargeRes = await req('/api/pos/midtrans/charge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          outletId: 'toko-2',
          items: [{ productId: 'p-3', qty: 2 }],
          cashierName: 'Dewi Lestari',
        }),
      });
      const chargeData = await chargeRes.json();
      const orderId = chargeData.orderId;

      // 2. Midtrans Webhook Callback (settlement)
      const webhookRes = await req('/api/pos/midtrans/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_id: orderId,
          status_code: '200',
          transaction_status: 'settlement',
          payment_type: 'qris',
          gross_amount: '35000.00',
          signature_key: chargeData.simulationSignature,
        }),
      });

      expect(webhookRes.status).toBe(200);
      const webhookData = await webhookRes.json();
      expect(webhookData.success).toBe(true);
      expect(webhookData.status).toBe('SETTLED');

      // Stock must decrease by 2 at Toko 2
      expect(_testing.getInventory()['p-3'].t2Stock).toBe(t2Before - 2);

      // 3. Idempotency test: duplicate webhook must NOT deduct stock a second time!
      const duplicateRes = await req('/api/pos/midtrans/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_id: orderId,
          status_code: '200',
          transaction_status: 'settlement',
          payment_type: 'qris',
          gross_amount: '35000.00',
          signature_key: chargeData.simulationSignature,
        }),
      });

      expect(duplicateRes.status).toBe(200);
      const dupData = await duplicateRes.json();
      expect(dupData.alreadyProcessed).toBe(true);

      // Stock must remain unchanged (still t2Before - 2)
      expect(_testing.getInventory()['p-3'].t2Stock).toBe(t2Before - 2);
    });

    it('should NOT deduct stock if Midtrans transaction expires or fails (BAB 3.3 rule 6)', async () => {
      const invBefore = _testing.getInventory()['p-3'];
      const t2Before = invBefore.t2Stock;

      // 1. Create charge
      const chargeRes = await req('/api/pos/midtrans/charge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          outletId: 'toko-2',
          items: [{ productId: 'p-3', qty: 1 }],
        }),
      });
      const chargeData2 = await chargeRes.json();
      const orderId = chargeData2.orderId;

      // 2. Webhook Callback (expire)
      const webhookRes = await req('/api/pos/midtrans/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_id: orderId,
          status_code: '200',
          transaction_status: 'expire',
          payment_type: 'qris',
          gross_amount: '17500.00',
          signature_key: chargeData2.simulationSignature,
        }),
      });

      expect(webhookRes.status).toBe(200);
      const webhookData = await webhookRes.json();
      expect(webhookData.status).toBe('EXPIRED');

      // Stock must remain untouched
      expect(_testing.getInventory()['p-3'].t2Stock).toBe(t2Before);
    });

    it('should void/return a POS transaction with mandatory reason, rollback stock atomically, and prevent double-void (F-13)', async () => {
      const t1Before = _testing.getInventory()['p-1'].t1Stock;

      // 1. Create a POS cash order at toko-1 for 2 units of p-1
      const checkoutRes = await req('/api/pos/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          outletId: 'toko-1',
          paymentMethod: 'CASH',
          cashReceived: 200000,
          items: [{ productId: 'p-1', qty: 2 }],
        }),
      });
      const checkoutData = await checkoutRes.json();
      expect(checkoutData.success).toBe(true);
      const orderId = checkoutData.order.id;
      expect(_testing.getInventory()['p-1'].t1Stock).toBe(t1Before - 2);

      // 2. Reject void without reason
      const rejectRes = await req(`/api/pos/orders/${orderId}/void`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: '' }),
      });
      expect(rejectRes.status).toBe(400);

      // 3. Void with valid reason -> stock rolled back atomically
      const voidRes = await req(`/api/pos/orders/${orderId}/void`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Kemasan bocor saat serah terima', voidedBy: 'Fajar Ramadhan' }),
      });
      expect(voidRes.status).toBe(200);
      const voidData = await voidRes.json();
      expect(voidData.success).toBe(true);
      expect(voidData.order.status).toBe('VOIDED');
      expect(voidData.order.voidReason).toBe('Kemasan bocor saat serah terima');
      expect(_testing.getInventory()['p-1'].t1Stock).toBe(t1Before);

      // 4. Reject duplicate void (must not double-restore stock)
      const dupRes = await req(`/api/pos/orders/${orderId}/void`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Duplikat retur' }),
      });
      expect(dupRes.status).toBe(400);
      expect(_testing.getInventory()['p-1'].t1Stock).toBe(t1Before);
    });
  });

  describe('Group 3: 3-Stage Stock Transfer Protocol', () => {
    it('should enforce Stage 1 (REQUESTED) without touching inventory ledgers', async () => {
      const t1StockBefore = _testing.getInventory()['p-2'].t1Stock;
      const t2StockBefore = _testing.getInventory()['p-2'].t2Stock;

      const reqRes = await req('/api/transfers/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          notes: 'Restock darurat Toko 2',
          items: [{ productId: 'p-2', qtyRequested: 15 }],
        }),
      });

      expect(reqRes.status).toBe(200);
      const reqData = await reqRes.json();
      expect(reqData.success).toBe(true);
      expect(reqData.transfer.status).toBe('REQUESTED');
      expect(reqData.transfer.items[0].qtyRequested).toBe(15);

      // Inventory MUST remain untouched in Stage 1!
      expect(_testing.getInventory()['p-2'].t1Stock).toBe(t1StockBefore);
      expect(_testing.getInventory()['p-2'].t2Stock).toBe(t2StockBefore);

      const transferId = reqData.transfer.id;

      // Stage 2: DISPATCHED from Toko 1 (Gudang Pusat)
      const dispatchRes = await req(`/api/transfers/${transferId}/dispatch`, {
        method: 'POST',
      });
      expect(dispatchRes.status).toBe(200);
      const dispatchData = await dispatchRes.json();
      expect(dispatchData.transfer.status).toBe('DISPATCHED');
      expect(dispatchData.transfer.items[0].qtyDispatched).toBe(15);

      // Warehouse stock must decrease by 15!
      expect(_testing.getInventory()['p-2'].t1Stock).toBe(t1StockBefore - 15);
      // Branch stock has NOT received the goods yet (in transit)!
      expect(_testing.getInventory()['p-2'].t2Stock).toBe(t2StockBefore);

      // Stage 3: RECEIVED at Toko 2 (Cabang Satelit)
      const receiveRes = await req(`/api/transfers/${transferId}/receive`, {
        method: 'POST',
      });
      expect(receiveRes.status).toBe(200);
      const receiveData = await receiveRes.json();
      expect(receiveData.transfer.status).toBe('RECEIVED');
      expect(receiveData.transfer.items[0].qtyReceived).toBe(15);

      // Branch stock is now officially replenished (+15)!
      expect(_testing.getInventory()['p-2'].t2Stock).toBe(t2StockBefore + 15);
    });

    it('should support bidirectional reverse transfer: Toko 2 -> Toko 1 (Return) with courier tracking', async () => {
      // Baseline setup
      _testing.setStock('p-4', 60, 20); // Toko 1: 60, Toko 2: 20
      const t1Before = _testing.getInventory()['p-4'].t1Stock; // 60
      const t2Before = _testing.getInventory()['p-4'].t2Stock; // 20

      // Stage 1: Request return from Toko 2 to Toko 1
      const reqRes = await req('/api/transfers/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromOutletId: 'toko-2',
          toOutletId: 'toko-1',
          type: 'RETURN',
          notes: 'Retur kelebihan stok Tepung Terigu dari Cabang ke Pusat',
          items: [{ productId: 'p-4', qtyRequested: 5 }],
        }),
      });

      expect(reqRes.status).toBe(200);
      const reqData = await reqRes.json();
      expect(reqData.success).toBe(true);
      expect(reqData.transfer.fromOutletId).toBe('toko-2');
      expect(reqData.transfer.toOutletId).toBe('toko-1');
      expect(reqData.transfer.type).toBe('RETURN');
      expect(reqData.transfer.status).toBe('REQUESTED');

      // Stage 2: Dispatch from Toko 2 with courier
      const transferId = reqData.transfer.id;
      const dispatchRes = await req(`/api/transfers/${transferId}/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          courierName: 'Budi (Kurir Internal)',
          dispatchedBy: 'Staf Kasir Toko 2',
        }),
      });

      expect(dispatchRes.status).toBe(200);
      const dispatchData = await dispatchRes.json();
      expect(dispatchData.transfer.status).toBe('DISPATCHED');
      expect(dispatchData.transfer.courierName).toBe('Budi (Kurir Internal)');

      // In reverse transfer, Toko 2 stock MUST decrease! Toko 1 has not received yet!
      expect(_testing.getInventory()['p-4'].t2Stock).toBe(t2Before - 5);
      expect(_testing.getInventory()['p-4'].t1Stock).toBe(t1Before);

      // Stage 3: Receive at Toko 1
      const receiveRes = await req(`/api/transfers/${transferId}/receive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          receivedBy: 'Kepala Gudang Toko 1',
        }),
      });

      expect(receiveRes.status).toBe(200);
      const receiveData = await receiveRes.json();
      expect(receiveData.transfer.status).toBe('RECEIVED');
      expect(receiveData.transfer.receivedBy).toBe('Kepala Gudang Toko 1');

      // Toko 1 warehouse stock is now increased (+5)
      expect(_testing.getInventory()['p-4'].t1Stock).toBe(t1Before + 5);
    });
  });

  describe('Group 4: Monitoring Alerts & Executive KPIs', () => {
    it('should compute low-stock alerts correctly in monitoring matrix', async () => {
      const res = await req('/api/inventory/monitoring');
      expect(res.status).toBe(200);
      const matrix = await res.json();

      const p1 = matrix.find((m: any) => m.product.id === 'p-1');
      expect(p1.isToko2Low).toBe(true); // 4 <= 6

      const p3 = matrix.find((m: any) => m.product.id === 'p-3');
      expect(p3.isToko2Low).toBe(false); // 18 > 10
    });

    it('should calculate executive dashboard KPIs and sales trend without zero errors', async () => {
      const res = await req('/api/analytics/dashboard');
      expect(res.status).toBe(200);
      const dashboard = await res.json();

      // Seed katalog 12 produk; suite lain menambah produk ke state bersama,
      // jadi total hanya boleh >= seed, bukan angka persis yang rapuh urutan.
      expect(dashboard.kpis.totalProducts).toBeGreaterThanOrEqual(12);
      expect(dashboard.kpis.totalToko1Stock).toBeGreaterThan(0);
      expect(dashboard.kpis.totalToko2Stock).toBeGreaterThan(0);
      expect(dashboard.kpis.lowStockToko2Count).toBeGreaterThan(0);
      expect(dashboard.salesTrend.length).toBe(7);
      expect(dashboard.recentOrders.length).toBeGreaterThan(0);
    });
  });
});
