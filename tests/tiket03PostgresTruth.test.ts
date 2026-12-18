import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, spyOn } from 'bun:test';
import app, { _testing } from '../src/server/app';
import { DbService } from '../src/db/service';
import { loginAs, authHeaders } from './helpers/authHelper';

describe('Tiket 03: Postgres Source of Truth & Atomic Mutation Enforcement (TDD)', () => {
  let ownerCookie = '';
  const origDatabaseUrl = process.env.DATABASE_URL;
  const spies: Array<{ mockRestore: () => void }> = [];

  beforeAll(async () => {
    ownerCookie = await loginAs('owner@pos.id');
  });

  beforeEach(() => {
    _testing.setUseDb(false);
    _testing.clearIdempotency();
  });

  afterEach(() => {
    while (spies.length > 0) {
      spies.pop()?.mockRestore();
    }
    if (origDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = origDatabaseUrl;
    }
    _testing.setUseDb(false);
  });

  afterAll(() => {
    if (origDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = origDatabaseUrl;
    }
    _testing.setUseDb(false);
  });

  function enableMockedDb() {
    process.env.DATABASE_URL = origDatabaseUrl || 'postgres://mock:mock@127.0.0.1:5432/mock';
    _testing.setUseDb(true);
  }

  const dbOnlyProduct = {
    id: 'p-db-only-999',
    sku: 'SKU-DB-999',
    barcode: '8999999999999',
    name: 'Beras Khusus DB Only',
    category: 'Sembako',
    unit: 'KG',
    costPrice: 12000,
    sellingPrice: 15000,
    image: '',
    t1Stock: 40,
    t2Stock: 25,
    minAlert: 5,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const dbOutlets = [
    {
      id: 'toko-1',
      name: 'Toko 1 (Pusat & Gudang DB)',
      address: 'Jl. DB Pusat',
      phone: '0811111111',
      isPusat: true,
      createdAt: new Date(),
    },
    {
      id: 'toko-2',
      name: 'Toko 2 (Cabang DB)',
      address: 'Jl. DB Cabang',
      phone: '0822222222',
      isPusat: false,
      createdAt: new Date(),
    },
  ];

  it('uses Postgres (not in-memory PRODUCTS/INVENTORY) for online orders, transfers, opname, and Midtrans charge when DB is enabled', async () => {
    enableMockedDb();

    spies.push(spyOn(DbService, 'getOutlets').mockResolvedValue(dbOutlets as any));
    spies.push(spyOn(DbService, 'getProductsWithInventory').mockResolvedValue([dbOnlyProduct] as any));
    spies.push(spyOn(DbService, 'saveKeyValue').mockResolvedValue());
    spies.push(spyOn(DbService, 'getKeyValue').mockResolvedValue(null));
    spies.push(spyOn(DbService, 'getCustomerProfile').mockResolvedValue(null));
    spies.push(
      spyOn(DbService, 'executeStockOpname').mockResolvedValue({
        id: 'OPN-MOCK-1',
        outletId: 'toko-1',
        outletName: dbOutlets[0].name,
        productId: dbOnlyProduct.id,
        productName: dbOnlyProduct.name,
        sku: dbOnlyProduct.sku,
        previousStock: 40,
        actualStock: 42,
        difference: 2,
        reason: 'Audit stok awal',
        adjustedBy: 'Owner',
        createdAt: new Date().toISOString(),
      })
    );
    spies.push(
      spyOn(DbService, 'executeCreateTransfer').mockResolvedValue({
        id: 'MUT-MOCK-1',
        fromOutletId: 'toko-1',
        toOutletId: 'toko-2',
        type: 'RESTOCK',
        status: 'REQUESTED',
        courierName: null,
        dispatchedBy: null,
        receivedBy: null,
        notes: 'Test mutasi',
        items: [{ productId: dbOnlyProduct.id, productName: dbOnlyProduct.name, qtyRequested: 5, qtyDispatched: 0, qtyReceived: 0 }],
        requestedAt: new Date().toISOString(),
      })
    );
    spies.push(
      spyOn(DbService, 'executeCreateOnlineOrder').mockResolvedValue({
        replayed: false,
        statusCode: 200,
        response: {
          success: true,
          order: {
            id: 'ONL-MOCK-1',
            outletId: 'toko-2',
            customerName: 'Pembeli DB',
            customerPhone: '08123456789',
            fulfillmentType: 'PICKUP',
            deliveryAddress: null,
            status: 'PENDING',
            subtotal: 30000,
            deliveryFee: 0,
            totalAmount: 30000,
            notes: '',
            items: [{ productId: dbOnlyProduct.id, productName: dbOnlyProduct.name, qty: 2, unitPrice: 15000, subtotal: 30000 }],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        },
      })
    );

    const opnameRes = await app.request('/api/inventory/stock-opname', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-1',
        productId: dbOnlyProduct.id,
        actualStock: 42,
        reason: 'Audit stok DB only',
      }),
    });
    expect(opnameRes.status).toBe(200);

    const transferRes = await app.request('/api/transfers/request', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        fromOutletId: 'toko-1',
        toOutletId: 'toko-2',
        items: [{ productId: dbOnlyProduct.id, qtyRequested: 5 }],
      }),
    });
    expect(transferRes.status).toBe(200);

    const chargeRes = await app.request('/api/pos/midtrans/charge', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-2',
        items: [{ productId: dbOnlyProduct.id, qty: 2 }],
      }),
    });
    expect(chargeRes.status).toBe(200);
    const chargeData = await chargeRes.json();
    expect(chargeData.grossAmount).toBe(30000);

    const onlRes = await app.request('/api/online-orders', {
      method: 'POST',
      headers: authHeaders(ownerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-2',
        customerName: 'Pembeli DB Only',
        customerPhone: '081234567890',
        fulfillmentType: 'PICKUP',
        items: [{ productId: dbOnlyProduct.id, qty: 2 }],
      }),
    });
    expect(onlRes.status).toBe(200);
  });

  it('fails HTTP requests with 500 instead of falling back to in-memory data when DB reads fail', async () => {
    enableMockedDb();

    spies.push(spyOn(DbService, 'getProductsWithInventory').mockResolvedValue(null));
    spies.push(
      spyOn(DbService, 'getOnlineOrderById').mockResolvedValue({
        id: 'ONL-TEST-1',
        outletId: 'toko-1',
        customerName: 'Tester',
        customerPhone: '08123456789',
        fulfillmentType: 'PICKUP',
        deliveryAddress: null,
        status: 'PENDING',
        subtotal: 15000,
        deliveryFee: 0,
        totalAmount: 15000,
        notes: '',
        items: [{ productId: 'p-1', productName: 'Test', qty: 1, unitPrice: 15000, subtotal: 15000 }],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      } as any)
    );
    spies.push(spyOn(DbService, 'getOrders').mockResolvedValue([]));
    spies.push(spyOn(DbService, 'getOnlineOrders').mockResolvedValue([]));

    const reorderRes = await app.request('/api/online-orders/ONL-TEST-1/reorder');
    expect(reorderRes.status).toBe(500);

    const reportRes = await app.request('/api/reports/financial?outletId=ALL', {
      headers: authHeaders(ownerCookie),
    });
    expect(reportRes.status).toBe(500);
  });
});
