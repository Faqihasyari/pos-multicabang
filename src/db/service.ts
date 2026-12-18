import { randomUUID } from 'node:crypto';
import { db } from './client.js';
import {
  outlets,
  products,
  inventory,
  orders,
  orderItems,
  stockTransfers,
  transferItems,
  onlineOrders,
  onlineOrderItems,
  stockOpnameLogs,
  users,
  idempotencyKeys,
} from './schema.js';
import { sql, eq, and, gte, desc, ne } from 'drizzle-orm';

export class DomainError extends Error {
  public readonly statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'DomainError';
    this.statusCode = statusCode;
  }
}

export function isDbEnabled(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

export class DbService {
  static async testConnection(): Promise<boolean> {
    try {
      if (!process.env.DATABASE_URL) return false;
      await db.select({ count: sql`1` }).from(outlets).limit(1);
      return true;
    } catch {
      return false;
    }
  }

  static async getUserByEmail(email: string) {
    try {
      if (!process.env.DATABASE_URL) return null;
      const rows = await db
        .select()
        .from(users)
        .where(eq(users.email, email.trim().toLowerCase()))
        .limit(1);
      return rows[0] || null;
    } catch {
      return null;
    }
  }

  static async getOutlets() {
    try {
      return await db.select().from(outlets);
    } catch {
      return null;
    }
  }

  static async getProductsWithInventory() {
    try {
      const [prods, invs] = await Promise.all([
        db.select().from(products),
        db.select().from(inventory),
      ]);

      return prods.map((p) => {
        const t1Inv = invs.find((i) => i.productId === p.id && i.outletId === 'toko-1');
        const t2Inv = invs.find((i) => i.productId === p.id && i.outletId === 'toko-2');
        return {
          ...p,
          t1Stock: t1Inv?.stockQty ?? 0,
          t2Stock: t2Inv?.stockQty ?? 0,
          minAlert: t2Inv?.minAlertQty ?? 6,
        };
      });
    } catch {
      return null;
    }
  }

  static async updateProductImage(productId: string, imageUrl: string) {
    const updated = await db
      .update(products)
      .set({ image: imageUrl, updatedAt: new Date() })
      .where(eq(products.id, productId))
      .returning();
    return updated[0] || null;
  }

  static async saveKeyValue(key: string, endpoint: string, payload: unknown, statusCode = 200) {
    await db
      .insert(idempotencyKeys)
      .values({
        key,
        endpoint,
        responseJson: JSON.stringify(payload),
        statusCode,
      })
      .onConflictDoUpdate({
        target: idempotencyKeys.key,
        set: {
          endpoint,
          responseJson: JSON.stringify(payload),
          statusCode,
        },
      });
  }

  static async getKeyValue<T = any>(key: string): Promise<{ statusCode: number; payload: T } | null> {
    const rows = await db
      .select()
      .from(idempotencyKeys)
      .where(eq(idempotencyKeys.key, key))
      .limit(1);
    if (!rows[0]) return null;
    return {
      statusCode: rows[0].statusCode,
      payload: JSON.parse(rows[0].responseJson) as T,
    };
  }

  static async getOrders(outletId?: string) {
    const outletRows = await db.select().from(outlets);
    const outletMap = new Map(outletRows.map((o) => [o.id, o.name]));

    const orderRows =
      outletId && outletId !== 'ALL'
        ? await db.select().from(orders).where(eq(orders.outletId, outletId)).orderBy(desc(orders.createdAt))
        : await db.select().from(orders).orderBy(desc(orders.createdAt));

    if (orderRows.length === 0) return [];
    const allItems = await db.select().from(orderItems);
    const itemsByOrder = new Map<string, typeof allItems>();
    for (const it of allItems) {
      const arr = itemsByOrder.get(it.orderId) || [];
      arr.push(it);
      itemsByOrder.set(it.orderId, arr);
    }

    return orderRows.map((o) => ({
      id: o.id,
      outletId: o.outletId,
      outletName: outletMap.get(o.outletId) || o.outletId,
      status: o.status,
      totalAmount: o.totalAmount,
      paymentMethod: o.paymentMethod,
      cashReceived: o.cashReceived,
      cashChange: o.cashChange,
      cashierName: o.cashierName,
      voidReason: o.voidReason,
      voidedBy: o.voidedBy,
      voidedAt: o.voidedAt ? o.voidedAt.toISOString() : undefined,
      items: (itemsByOrder.get(o.id) || []).map((it) => ({
        productId: it.productId,
        productName: it.productName,
        qty: it.qty,
        unitPrice: it.unitPrice,
        subtotal: it.subtotal,
      })),
      createdAt: o.createdAt.toISOString(),
    }));
  }

  static async getOnlineOrders(outletId?: string) {
    const orderRows =
      outletId && outletId !== 'ALL'
        ? await db.select().from(onlineOrders).where(eq(onlineOrders.outletId, outletId)).orderBy(desc(onlineOrders.createdAt))
        : await db.select().from(onlineOrders).orderBy(desc(onlineOrders.createdAt));

    if (orderRows.length === 0) return [];
    const allItems = await db.select().from(onlineOrderItems);
    const itemsByOrder = new Map<string, typeof allItems>();
    for (const it of allItems) {
      const arr = itemsByOrder.get(it.orderId) || [];
      arr.push(it);
      itemsByOrder.set(it.orderId, arr);
    }

    return orderRows.map((o) => ({
      id: o.id,
      outletId: o.outletId,
      customerName: o.customerName,
      customerPhone: o.customerPhone,
      fulfillmentType: o.fulfillmentType,
      deliveryAddress: o.deliveryAddress,
      status: o.status,
      subtotal: o.subtotal,
      deliveryFee: o.deliveryFee,
      totalAmount: o.totalAmount,
      notes: o.notes,
      items: (itemsByOrder.get(o.id) || []).map((it) => ({
        productId: it.productId,
        productName: it.productName,
        qty: it.qty,
        unitPrice: it.unitPrice,
        subtotal: it.subtotal,
      })),
      createdAt: o.createdAt.toISOString(),
      updatedAt: o.updatedAt.toISOString(),
    }));
  }

  static async getOnlineOrderById(id: string) {
    const rows = await db.select().from(onlineOrders).where(eq(onlineOrders.id, id)).limit(1);
    const o = rows[0];
    if (!o) return null;
    const items = await db.select().from(onlineOrderItems).where(eq(onlineOrderItems.orderId, o.id));
    return {
      id: o.id,
      outletId: o.outletId,
      customerName: o.customerName,
      customerPhone: o.customerPhone,
      fulfillmentType: o.fulfillmentType,
      deliveryAddress: o.deliveryAddress,
      status: o.status,
      subtotal: o.subtotal,
      deliveryFee: o.deliveryFee,
      totalAmount: o.totalAmount,
      notes: o.notes,
      items: items.map((it) => ({
        productId: it.productId,
        productName: it.productName,
        qty: it.qty,
        unitPrice: it.unitPrice,
        subtotal: it.subtotal,
      })),
      createdAt: o.createdAt.toISOString(),
      updatedAt: o.updatedAt.toISOString(),
    };
  }

  static async getTransfers() {
    const [trRows, trItems, prodRows] = await Promise.all([
      db.select().from(stockTransfers).orderBy(desc(stockTransfers.requestedAt)),
      db.select().from(transferItems),
      db.select().from(products),
    ]);
    const prodMap = new Map(prodRows.map((p) => [p.id, p.name]));
    const itemsByTr = new Map<string, typeof trItems>();
    for (const it of trItems) {
      const arr = itemsByTr.get(it.transferId) || [];
      arr.push(it);
      itemsByTr.set(it.transferId, arr);
    }

    return trRows.map((t) => ({
      id: t.id,
      fromOutletId: t.fromOutletId,
      toOutletId: t.toOutletId,
      type: t.type,
      status: t.status,
      courierName: t.courierName,
      dispatchedBy: t.dispatchedBy,
      receivedBy: t.receivedBy,
      notes: t.notes || '',
      items: (itemsByTr.get(t.id) || []).map((it) => ({
        productId: it.productId,
        productName: prodMap.get(it.productId) || it.productId,
        qtyRequested: it.qtyRequested,
        qtyDispatched: it.qtyDispatched ?? 0,
        qtyReceived: it.qtyReceived ?? 0,
      })),
      requestedAt: t.requestedAt.toISOString(),
      dispatchedAt: t.dispatchedAt ? t.dispatchedAt.toISOString() : undefined,
      receivedAt: t.receivedAt ? t.receivedAt.toISOString() : undefined,
    }));
  }

  static async getStockOpnameLogs(outletId?: string) {
    const rows =
      outletId && outletId !== 'ALL'
        ? await db.select().from(stockOpnameLogs).where(eq(stockOpnameLogs.outletId, outletId)).orderBy(desc(stockOpnameLogs.createdAt))
        : await db.select().from(stockOpnameLogs).orderBy(desc(stockOpnameLogs.createdAt));

    return rows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  static async executePosCheckout(orderData: {
    id: string;
    outletId: string;
    outletName: string;
    totalAmount: number;
    paymentMethod: string;
    cashReceived?: number;
    cashChange?: number;
    cashierName?: string;
    idempotencyKey?: string;
    items: Array<{
      productId: string;
      productName: string;
      qty: number;
      unitPrice: number;
      subtotal: number;
    }>;
  }) {
    return await db.transaction(async (tx) => {
      if (orderData.idempotencyKey) {
        const existing = await tx
          .select()
          .from(idempotencyKeys)
          .where(eq(idempotencyKeys.key, orderData.idempotencyKey))
          .limit(1);
        if (existing[0]) {
          return {
            replayed: true,
            statusCode: existing[0].statusCode,
            response: JSON.parse(existing[0].responseJson),
          };
        }
      }

      // Atomic stock deduction per item with stock >= qty guard
      for (const item of orderData.items) {
        const updated = await tx
          .update(inventory)
          .set({
            stockQty: sql`${inventory.stockQty} - ${item.qty}`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(inventory.outletId, orderData.outletId),
              eq(inventory.productId, item.productId),
              gte(inventory.stockQty, item.qty)
            )
          )
          .returning();

        if (updated.length === 0) {
          throw new DomainError(
            `Stok "${item.productName}" tidak mencukupi di ${orderData.outletName}`,
            400
          );
        }
      }

      const [inserted] = await tx
        .insert(orders)
        .values({
          id: orderData.id,
          outletId: orderData.outletId,
          status: 'COMPLETED',
          totalAmount: orderData.totalAmount,
          paymentMethod: orderData.paymentMethod,
          cashReceived: orderData.cashReceived ?? orderData.totalAmount,
          cashChange: orderData.cashChange ?? 0,
          cashierName: orderData.cashierName || 'Kasir',
        })
        .returning();

      for (const item of orderData.items) {
        await tx.insert(orderItems).values({
          id: `${orderData.id}-${item.productId}-${randomUUID().slice(0, 8)}`,
          orderId: orderData.id,
          productId: item.productId,
          productName: item.productName,
          qty: item.qty,
          unitPrice: item.unitPrice,
          subtotal: item.subtotal,
        });
      }

      const orderObj = {
        id: inserted.id,
        outletId: inserted.outletId,
        outletName: orderData.outletName,
        status: inserted.status,
        totalAmount: inserted.totalAmount,
        paymentMethod: inserted.paymentMethod,
        cashReceived: inserted.cashReceived,
        cashChange: inserted.cashChange,
        cashierName: inserted.cashierName,
        items: orderData.items,
        createdAt: inserted.createdAt.toISOString(),
      };

      const response = { success: true, order: orderObj };
      if (orderData.idempotencyKey) {
        await tx
          .insert(idempotencyKeys)
          .values({
            key: orderData.idempotencyKey,
            endpoint: '/api/pos/checkout',
            responseJson: JSON.stringify(response),
            statusCode: 200,
          })
          .onConflictDoNothing();
      }

      return { replayed: false, statusCode: 200, response };
    });
  }

  static async executeVoidOrder(voidData: {
    orderId: string;
    reason: string;
    voidedBy: string;
    allowedOutletId?: string | 'ALL';
  }) {
    return await db.transaction(async (tx) => {
      const existingRows = await tx.select().from(orders).where(eq(orders.id, voidData.orderId)).limit(1);
      const existing = existingRows[0];
      if (!existing) {
        throw new DomainError('Transaksi POS tidak ditemukan', 404);
      }
      if (voidData.allowedOutletId && voidData.allowedOutletId !== 'ALL' && existing.outletId !== voidData.allowedOutletId) {
        throw new DomainError('Forbidden: Tidak memiliki akses void untuk outlet ini', 403);
      }
      if (existing.status === 'VOIDED') {
        throw new DomainError('Transaksi ini sudah pernah dibatalkan / diretur sebelumnya', 400);
      }

      const updatedOrders = await tx
        .update(orders)
        .set({
          status: 'VOIDED',
          voidReason: voidData.reason,
          voidedBy: voidData.voidedBy,
          voidedAt: new Date(),
        })
        .where(and(eq(orders.id, voidData.orderId), ne(orders.status, 'VOIDED')))
        .returning();

      if (updatedOrders.length === 0) {
        throw new DomainError('Transaksi ini sudah pernah dibatalkan / diretur sebelumnya', 400);
      }

      const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, voidData.orderId));
      for (const item of items) {
        await tx
          .update(inventory)
          .set({
            stockQty: sql`${inventory.stockQty} + ${item.qty}`,
            updatedAt: new Date(),
          })
          .where(and(eq(inventory.outletId, existing.outletId), eq(inventory.productId, item.productId)));
      }

      const outletRows = await tx.select().from(outlets).where(eq(outlets.id, existing.outletId)).limit(1);
      const outletName = outletRows[0]?.name || existing.outletId;
      const updated = updatedOrders[0];

      return {
        id: updated.id,
        outletId: updated.outletId,
        outletName,
        status: updated.status,
        totalAmount: updated.totalAmount,
        paymentMethod: updated.paymentMethod,
        voidReason: updated.voidReason,
        voidedBy: updated.voidedBy,
        voidedAt: updated.voidedAt?.toISOString(),
        items: items.map((it) => ({
          productId: it.productId,
          productName: it.productName,
          qty: it.qty,
          unitPrice: it.unitPrice,
          subtotal: it.subtotal,
        })),
        createdAt: updated.createdAt.toISOString(),
      };
    });
  }

  static async executeCreateOnlineOrder(orderData: {
    id: string;
    outletId: string;
    outletName: string;
    customerName: string;
    customerPhone: string;
    fulfillmentType: 'PICKUP' | 'DELIVERY';
    deliveryAddress?: string | null;
    subtotal: number;
    deliveryFee: number;
    totalAmount: number;
    notes?: string;
    idempotencyKey?: string;
    items: Array<{
      productId: string;
      productName: string;
      qty: number;
      unitPrice: number;
      subtotal: number;
    }>;
  }) {
    return await db.transaction(async (tx) => {
      if (orderData.idempotencyKey) {
        const existing = await tx
          .select()
          .from(idempotencyKeys)
          .where(eq(idempotencyKeys.key, orderData.idempotencyKey))
          .limit(1);
        if (existing[0]) {
          return {
            replayed: true,
            statusCode: existing[0].statusCode,
            response: JSON.parse(existing[0].responseJson),
          };
        }
      }

      // Check current DB stock availability before creating PENDING order
      for (const item of orderData.items) {
        const invRows = await tx
          .select()
          .from(inventory)
          .where(and(eq(inventory.outletId, orderData.outletId), eq(inventory.productId, item.productId)))
          .limit(1);
        const available = invRows[0]?.stockQty ?? 0;
        if (available < item.qty) {
          throw new DomainError(
            `Stok "${item.productName}" tidak mencukupi di ${orderData.outletName}. Tersedia: ${available}, Diminta: ${item.qty}`,
            400
          );
        }
      }

      const [inserted] = await tx
        .insert(onlineOrders)
        .values({
          id: orderData.id,
          outletId: orderData.outletId,
          customerName: orderData.customerName,
          customerPhone: orderData.customerPhone,
          fulfillmentType: orderData.fulfillmentType,
          deliveryAddress: orderData.deliveryAddress || null,
          status: 'PENDING',
          subtotal: orderData.subtotal,
          deliveryFee: orderData.deliveryFee,
          totalAmount: orderData.totalAmount,
          notes: orderData.notes || '',
        })
        .returning();

      for (const item of orderData.items) {
        await tx.insert(onlineOrderItems).values({
          id: `${orderData.id}-${item.productId}-${randomUUID().slice(0, 8)}`,
          orderId: orderData.id,
          productId: item.productId,
          productName: item.productName,
          qty: item.qty,
          unitPrice: item.unitPrice,
          subtotal: item.subtotal,
        });
      }

      const orderObj = {
        id: inserted.id,
        outletId: inserted.outletId,
        customerName: inserted.customerName,
        customerPhone: inserted.customerPhone,
        fulfillmentType: inserted.fulfillmentType,
        deliveryAddress: inserted.deliveryAddress,
        status: inserted.status,
        subtotal: inserted.subtotal,
        deliveryFee: inserted.deliveryFee,
        totalAmount: inserted.totalAmount,
        notes: inserted.notes,
        items: orderData.items,
        createdAt: inserted.createdAt.toISOString(),
        updatedAt: inserted.updatedAt.toISOString(),
      };

      const response = { success: true, order: orderObj };
      if (orderData.idempotencyKey) {
        await tx
          .insert(idempotencyKeys)
          .values({
            key: orderData.idempotencyKey,
            endpoint: '/api/online-orders',
            responseJson: JSON.stringify(response),
            statusCode: 200,
          })
          .onConflictDoNothing();
      }

      return { replayed: false, statusCode: 200, response };
    });
  }

  static async executeUpdateOnlineOrderStatus(params: {
    id: string;
    newStatus: 'PENDING' | 'PROCESSING' | 'READY' | 'COMPLETED' | 'CANCELLED';
    allowedOutletId?: string | 'ALL';
  }) {
    return await db.transaction(async (tx) => {
      const rows = await tx.select().from(onlineOrders).where(eq(onlineOrders.id, params.id)).limit(1);
      const order = rows[0];
      if (!order) {
        throw new DomainError('Pesanan online tidak ditemukan', 404);
      }
      if (params.allowedOutletId && params.allowedOutletId !== 'ALL' && order.outletId !== params.allowedOutletId) {
        throw new DomainError('Forbidden: Tidak memiliki akses mengubah pesanan outlet ini', 403);
      }

      const items = await tx.select().from(onlineOrderItems).where(eq(onlineOrderItems.orderId, order.id));
      const previousStatus = order.status;

      if (
        previousStatus === 'PENDING' &&
        (params.newStatus === 'PROCESSING' || params.newStatus === 'READY' || params.newStatus === 'COMPLETED')
      ) {
        for (const item of items) {
          const updated = await tx
            .update(inventory)
            .set({
              stockQty: sql`${inventory.stockQty} - ${item.qty}`,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(inventory.outletId, order.outletId),
                eq(inventory.productId, item.productId),
                gte(inventory.stockQty, item.qty)
              )
            )
            .returning();

          if (updated.length === 0) {
            throw new DomainError(`Stok "${item.productName}" tidak mencukupi untuk memproses pesanan`, 400);
          }
        }
      }

      if ((previousStatus === 'PROCESSING' || previousStatus === 'READY') && params.newStatus === 'CANCELLED') {
        for (const item of items) {
          await tx
            .update(inventory)
            .set({
              stockQty: sql`${inventory.stockQty} + ${item.qty}`,
              updatedAt: new Date(),
            })
            .where(and(eq(inventory.outletId, order.outletId), eq(inventory.productId, item.productId)));
        }
      }

      const updatedRows = await tx
        .update(onlineOrders)
        .set({ status: params.newStatus, updatedAt: new Date() })
        .where(and(eq(onlineOrders.id, order.id), eq(onlineOrders.status, previousStatus)))
        .returning();

      if (updatedRows.length === 0) {
        throw new DomainError('Status pesanan berubah secara bersamaan, silakan muat ulang', 409);
      }

      const updated = updatedRows[0];
      return {
        id: updated.id,
        outletId: updated.outletId,
        customerName: updated.customerName,
        customerPhone: updated.customerPhone,
        fulfillmentType: updated.fulfillmentType,
        deliveryAddress: updated.deliveryAddress,
        status: updated.status,
        subtotal: updated.subtotal,
        deliveryFee: updated.deliveryFee,
        totalAmount: updated.totalAmount,
        notes: updated.notes,
        items: items.map((it) => ({
          productId: it.productId,
          productName: it.productName,
          qty: it.qty,
          unitPrice: it.unitPrice,
          subtotal: it.subtotal,
        })),
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      };
    });
  }

  static async executeCreateTransfer(transferData: {
    id: string;
    fromOutletId: string;
    toOutletId: string;
    type: 'RESTOCK' | 'RETURN' | 'REBALANCE';
    courierName?: string | null;
    notes?: string;
    items: Array<{
      productId: string;
      productName: string;
      qtyRequested: number;
    }>;
  }) {
    return await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(stockTransfers)
        .values({
          id: transferData.id,
          fromOutletId: transferData.fromOutletId,
          toOutletId: transferData.toOutletId,
          type: transferData.type,
          status: 'REQUESTED',
          courierName: transferData.courierName || null,
          notes: transferData.notes || '',
        })
        .returning();

      for (const item of transferData.items) {
        await tx.insert(transferItems).values({
          id: `${transferData.id}-${item.productId}-${randomUUID().slice(0, 8)}`,
          transferId: transferData.id,
          productId: item.productId,
          qtyRequested: item.qtyRequested,
          qtyDispatched: 0,
          qtyReceived: 0,
        });
      }

      return {
        id: inserted.id,
        fromOutletId: inserted.fromOutletId,
        toOutletId: inserted.toOutletId,
        type: inserted.type,
        status: inserted.status,
        courierName: inserted.courierName,
        dispatchedBy: inserted.dispatchedBy,
        receivedBy: inserted.receivedBy,
        notes: inserted.notes || '',
        items: transferData.items.map((it) => ({
          productId: it.productId,
          productName: it.productName,
          qtyRequested: it.qtyRequested,
          qtyDispatched: 0,
          qtyReceived: 0,
        })),
        requestedAt: inserted.requestedAt.toISOString(),
      };
    });
  }

  static async executeDispatchTransfer(params: {
    id: string;
    courierName?: string;
    dispatchedBy: string;
    allowedOutletId?: string | 'ALL';
  }) {
    return await db.transaction(async (tx) => {
      const rows = await tx.select().from(stockTransfers).where(eq(stockTransfers.id, params.id)).limit(1);
      const transfer = rows[0];
      if (!transfer) {
        throw new DomainError('Transfer not found', 404);
      }
      if (params.allowedOutletId && params.allowedOutletId !== 'ALL' && transfer.fromOutletId !== params.allowedOutletId) {
        throw new DomainError('Forbidden: Hanya outlet pengirim atau Owner yang dapat mengirim barang', 403);
      }
      if (transfer.status !== 'REQUESTED') {
        throw new DomainError('Mutasi hanya dapat dikirim dari status REQUESTED', 400);
      }

      const items = await tx.select().from(transferItems).where(eq(transferItems.transferId, transfer.id));
      for (const item of items) {
        const updated = await tx
          .update(inventory)
          .set({
            stockQty: sql`${inventory.stockQty} - ${item.qtyRequested}`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(inventory.outletId, transfer.fromOutletId),
              eq(inventory.productId, item.productId),
              gte(inventory.stockQty, item.qtyRequested)
            )
          )
          .returning();

        if (updated.length === 0) {
          throw new DomainError(`Stok sumber tidak mencukupi untuk mengirim mutasi ${transfer.id}`, 400);
        }

        await tx
          .update(transferItems)
          .set({ qtyDispatched: item.qtyRequested })
          .where(eq(transferItems.id, item.id));
      }

      const updatedTr = await tx
        .update(stockTransfers)
        .set({
          status: 'DISPATCHED',
          courierName: params.courierName || transfer.courierName,
          dispatchedBy: params.dispatchedBy,
          dispatchedAt: new Date(),
        })
        .where(and(eq(stockTransfers.id, transfer.id), eq(stockTransfers.status, 'REQUESTED')))
        .returning();

      if (updatedTr.length === 0) {
        throw new DomainError('Status mutasi berubah secara bersamaan, silakan muat ulang', 409);
      }

      const t = updatedTr[0];
      return {
        id: t.id,
        fromOutletId: t.fromOutletId,
        toOutletId: t.toOutletId,
        type: t.type,
        status: t.status,
        courierName: t.courierName,
        dispatchedBy: t.dispatchedBy,
        receivedBy: t.receivedBy,
        notes: t.notes || '',
        items: items.map((it) => ({
          productId: it.productId,
          qtyRequested: it.qtyRequested,
          qtyDispatched: it.qtyRequested,
          qtyReceived: 0,
        })),
        requestedAt: t.requestedAt.toISOString(),
        dispatchedAt: t.dispatchedAt?.toISOString(),
      };
    });
  }

  static async executeReceiveTransfer(params: {
    id: string;
    receivedBy: string;
    allowedOutletId?: string | 'ALL';
  }) {
    return await db.transaction(async (tx) => {
      const rows = await tx.select().from(stockTransfers).where(eq(stockTransfers.id, params.id)).limit(1);
      const transfer = rows[0];
      if (!transfer) {
        throw new DomainError('Transfer not found', 404);
      }
      if (params.allowedOutletId && params.allowedOutletId !== 'ALL' && transfer.toOutletId !== params.allowedOutletId) {
        throw new DomainError('Forbidden: Hanya outlet penerima atau Owner yang dapat konfirmasi penerimaan', 403);
      }
      if (transfer.status !== 'DISPATCHED') {
        throw new DomainError('Mutasi hanya dapat diterima dari status DISPATCHED', 400);
      }

      const items = await tx.select().from(transferItems).where(eq(transferItems.transferId, transfer.id));
      for (const item of items) {
        const receiveQty = item.qtyDispatched ?? item.qtyRequested;
        const updatedInv = await tx
          .update(inventory)
          .set({
            stockQty: sql`${inventory.stockQty} + ${receiveQty}`,
            updatedAt: new Date(),
          })
          .where(and(eq(inventory.outletId, transfer.toOutletId), eq(inventory.productId, item.productId)))
          .returning();

        if (updatedInv.length === 0) {
          await tx.insert(inventory).values({
            id: `inv-${transfer.toOutletId}-${item.productId}`,
            outletId: transfer.toOutletId,
            productId: item.productId,
            stockQty: receiveQty,
            minAlertQty: 6,
          });
        }

        await tx
          .update(transferItems)
          .set({ qtyReceived: receiveQty })
          .where(eq(transferItems.id, item.id));
      }

      const updatedTr = await tx
        .update(stockTransfers)
        .set({
          status: 'RECEIVED',
          receivedBy: params.receivedBy,
          receivedAt: new Date(),
        })
        .where(and(eq(stockTransfers.id, transfer.id), eq(stockTransfers.status, 'DISPATCHED')))
        .returning();

      if (updatedTr.length === 0) {
        throw new DomainError('Mutasi sudah diterima atau status berubah secara bersamaan', 409);
      }

      const t = updatedTr[0];
      return {
        id: t.id,
        fromOutletId: t.fromOutletId,
        toOutletId: t.toOutletId,
        type: t.type,
        status: t.status,
        courierName: t.courierName,
        dispatchedBy: t.dispatchedBy,
        receivedBy: t.receivedBy,
        notes: t.notes || '',
        items: items.map((it) => ({
          productId: it.productId,
          qtyRequested: it.qtyRequested,
          qtyDispatched: it.qtyDispatched ?? it.qtyRequested,
          qtyReceived: it.qtyDispatched ?? it.qtyRequested,
        })),
        requestedAt: t.requestedAt.toISOString(),
        dispatchedAt: t.dispatchedAt?.toISOString(),
        receivedAt: t.receivedAt?.toISOString(),
      };
    });
  }

  static async executeStockOpname(opnameData: {
    id: string;
    outletId: string;
    outletName: string;
    productId: string;
    productName: string;
    sku: string;
    actualStock: number;
    reason: string;
    adjustedBy: string;
  }) {
    return await db.transaction(async (tx) => {
      const invRows = await tx
        .select()
        .from(inventory)
        .where(and(eq(inventory.outletId, opnameData.outletId), eq(inventory.productId, opnameData.productId)))
        .limit(1);

      const previousStock = invRows[0]?.stockQty ?? 0;
      const difference = opnameData.actualStock - previousStock;

      const updatedInv = await tx
        .update(inventory)
        .set({
          stockQty: opnameData.actualStock,
          updatedAt: new Date(),
        })
        .where(and(eq(inventory.outletId, opnameData.outletId), eq(inventory.productId, opnameData.productId)))
        .returning();

      if (updatedInv.length === 0) {
        await tx.insert(inventory).values({
          id: `inv-${opnameData.outletId}-${opnameData.productId}`,
          outletId: opnameData.outletId,
          productId: opnameData.productId,
          stockQty: opnameData.actualStock,
          minAlertQty: 6,
        });
      }

      const [inserted] = await tx
        .insert(stockOpnameLogs)
        .values({
          id: opnameData.id,
          outletId: opnameData.outletId,
          outletName: opnameData.outletName,
          productId: opnameData.productId,
          productName: opnameData.productName,
          sku: opnameData.sku,
          previousStock,
          actualStock: opnameData.actualStock,
          difference,
          reason: opnameData.reason,
          adjustedBy: opnameData.adjustedBy,
        })
        .returning();

      return {
        ...inserted,
        createdAt: inserted.createdAt.toISOString(),
      };
    });
  }

  // Legacy wrappers preserved for existing db.test.ts compatibility
  static async recordOrder(orderData: {
    id: string;
    outletId: string;
    totalAmount: number;
    paymentMethod: string;
    cashReceived?: number;
    cashChange?: number;
    cashierName?: string;
    items: Array<{
      productId: string;
      productName: string;
      qty: number;
      unitPrice: number;
      subtotal: number;
    }>;
  }) {
    try {
      await DbService.executePosCheckout({
        ...orderData,
        outletName: orderData.outletId,
      });
      return true;
    } catch (e) {
      console.error('Failed to record order to DB:', e);
      return false;
    }
  }

  static async recordStockTransfer(transferData: {
    id: string;
    fromOutletId: string;
    toOutletId: string;
    type: 'RESTOCK' | 'RETURN' | 'REBALANCE';
    notes?: string;
    items: Array<{ productId: string; qtyRequested: number }>;
  }) {
    try {
      await DbService.executeCreateTransfer({
        ...transferData,
        items: transferData.items.map((it) => ({ ...it, productName: it.productId })),
      });
      return true;
    } catch (e) {
      console.error('Failed to record transfer to DB:', e);
      return false;
    }
  }

  static async recordOnlineOrder(orderData: {
    id: string;
    outletId: string;
    customerName: string;
    customerPhone: string;
    fulfillmentType: 'PICKUP' | 'DELIVERY';
    deliveryAddress?: string;
    totalAmount: number;
    notes?: string;
    items: Array<{
      productId: string;
      productName: string;
      qty: number;
      unitPrice: number;
      subtotal: number;
    }>;
  }) {
    try {
      await DbService.executeCreateOnlineOrder({
        ...orderData,
        outletName: orderData.outletId,
        subtotal: orderData.totalAmount,
        deliveryFee: 0,
      });
      return true;
    } catch (e) {
      console.error('Failed to record online order to DB:', e);
      return false;
    }
  }

  static async recordStockOpname(opnameData: {
    id: string;
    outletId: string;
    outletName: string;
    productId: string;
    productName: string;
    sku: string;
    previousStock: number;
    actualStock: number;
    difference: number;
    reason: string;
    adjustedBy: string;
  }) {
    try {
      await DbService.executeStockOpname(opnameData);
      return true;
    } catch (e) {
      console.error('Failed to record stock opname to DB:', e);
      return false;
    }
  }

  static async voidOrder(voidData: {
    orderId: string;
    outletId: string;
    reason: string;
    voidedBy: string;
    items: Array<{ productId: string; qty: number }>;
  }) {
    try {
      await DbService.executeVoidOrder({
        orderId: voidData.orderId,
        reason: voidData.reason,
        voidedBy: voidData.voidedBy,
      });
      return true;
    } catch (e) {
      console.error('Failed to persist voided order to DB:', e);
      return false;
    }
  }
}
