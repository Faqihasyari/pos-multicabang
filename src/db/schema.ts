import {
  pgTable,
  text,
  integer,
  boolean,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import {
  userRoleEnum,
  outletTypeEnum,
  transferStatusEnum,
  transferTypeEnum,
  onlineOrderStatusEnum,
  fulfillmentTypeEnum,
  orderStatusEnum,
} from './enums.js';
export {
  userRoleEnum,
  outletTypeEnum,
  transferStatusEnum,
  transferTypeEnum,
  onlineOrderStatusEnum,
  fulfillmentTypeEnum,
  orderStatusEnum,
} from './enums.js';

// 1. OUTLETS (Active production columns preserved)
export const outlets = pgTable('outlets', {
  id: text('id').primaryKey(), // e.g. "toko-1", "toko-2"
  name: text('name').notNull(),
  code: text('code').notNull().unique(), // e.g. "T1-PUSAT", "T2-CABANG"
  type: outletTypeEnum('type').notNull().default('STORE_BRANCH'),
  address: text('address'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 2. MASTER PRODUCTS & PRICES (Active production columns preserved)
export const products = pgTable('products', {
  id: text('id').primaryKey(),
  sku: text('sku').notNull().unique(),
  barcode: text('barcode'),
  name: text('name').notNull(),
  category: text('category').notNull(),
  unit: text('unit').notNull().default('PCS'),
  costPrice: integer('cost_price').notNull().default(0), // HPP
  sellingPrice: integer('selling_price').notNull().default(0), // Harga Jual
  image: text('image'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 3. INVENTORY PER OUTLET
export const inventory = pgTable(
  'inventory',
  {
    id: text('id').primaryKey(),
    outletId: text('outlet_id')
      .notNull()
      .references(() => outlets.id),
    productId: text('product_id')
      .notNull()
      .references(() => products.id),
    stockQty: integer('stock_qty').notNull().default(0),
    minAlertQty: integer('min_alert_qty').notNull().default(5),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('outlet_product_unique_idx').on(table.outletId, table.productId),
  ]
);

// 4. POS TRANSACTIONS (ORDERS)
export const orders = pgTable('orders', {
  id: text('id').primaryKey(),
  outletId: text('outlet_id')
    .notNull()
    .references(() => outlets.id),
  status: orderStatusEnum('status').notNull().default('COMPLETED'),
  totalAmount: integer('total_amount').notNull(),
  paymentMethod: text('payment_method').notNull().default('CASH'),
  cashReceived: integer('cash_received'),
  cashChange: integer('cash_change'),
  cashierName: text('cashier_name').notNull().default('Kasir'),
  voidReason: text('void_reason'),
  voidedBy: text('voided_by'),
  voidedAt: timestamp('voided_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const orderItems = pgTable('order_items', {
  id: text('id').primaryKey(),
  orderId: text('order_id')
    .notNull()
    .references(() => orders.id),
  productId: text('product_id')
    .notNull()
    .references(() => products.id),
  productName: text('product_name').notNull(),
  qty: integer('qty').notNull(),
  unitPrice: integer('unit_price').notNull(),
  subtotal: integer('subtotal').notNull(),
});

// 5. STOCK TRANSFERS
export const stockTransfers = pgTable('stock_transfers', {
  id: text('id').primaryKey(),
  fromOutletId: text('from_outlet_id')
    .notNull()
    .references(() => outlets.id),
  toOutletId: text('to_outlet_id')
    .notNull()
    .references(() => outlets.id),
  type: transferTypeEnum('type').notNull().default('RESTOCK'),
  status: transferStatusEnum('status').notNull().default('REQUESTED'),
  courierName: text('courier_name'),
  dispatchedBy: text('dispatched_by'),
  receivedBy: text('received_by'),
  notes: text('notes'),
  requestedAt: timestamp('requested_at').defaultNow().notNull(),
  dispatchedAt: timestamp('dispatched_at'),
  receivedAt: timestamp('received_at'),
});

export const transferItems = pgTable('transfer_items', {
  id: text('id').primaryKey(),
  transferId: text('transfer_id')
    .notNull()
    .references(() => stockTransfers.id),
  productId: text('product_id')
    .notNull()
    .references(() => products.id),
  qtyRequested: integer('qty_requested').notNull(),
  qtyDispatched: integer('qty_dispatched').default(0),
  qtyReceived: integer('qty_received').default(0),
});

// 6. ONLINE ORDERS & ITEMS
export const onlineOrders = pgTable('online_orders', {
  id: text('id').primaryKey(),
  outletId: text('outlet_id')
    .notNull()
    .references(() => outlets.id),
  customerName: text('customer_name').notNull(),
  customerPhone: text('customer_phone').notNull(),
  fulfillmentType: fulfillmentTypeEnum('fulfillment_type').notNull().default('PICKUP'),
  deliveryAddress: text('delivery_address'),
  status: onlineOrderStatusEnum('status').notNull().default('PENDING'),
  subtotal: integer('subtotal').notNull().default(0),
  deliveryFee: integer('delivery_fee').notNull().default(0),
  totalAmount: integer('total_amount').notNull(),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const onlineOrderItems = pgTable('online_order_items', {
  id: text('id').primaryKey(),
  orderId: text('order_id')
    .notNull()
    .references(() => onlineOrders.id),
  productId: text('product_id')
    .notNull()
    .references(() => products.id),
  productName: text('product_name').notNull(),
  qty: integer('qty').notNull(),
  unitPrice: integer('unit_price').notNull(),
  subtotal: integer('subtotal').notNull(),
});

// 7. USERS & RBAC ACCOUNTS
export const users = pgTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: userRoleEnum('role').notNull().default('CASHIER'),
  roleLabel: text('role_label').notNull(),
  outletId: text('outlet_id').references(() => outlets.id),
  outletName: text('outlet_name').notNull(),
  avatar: text('avatar'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 8. STOCK OPNAME AUDIT LOGS
export const stockOpnameLogs = pgTable('stock_opname_logs', {
  id: text('id').primaryKey(),
  outletId: text('outlet_id')
    .notNull()
    .references(() => outlets.id),
  outletName: text('outlet_name').notNull(),
  productId: text('product_id')
    .notNull()
    .references(() => products.id),
  productName: text('product_name').notNull(),
  sku: text('sku').notNull(),
  previousStock: integer('previous_stock').notNull(),
  actualStock: integer('actual_stock').notNull(),
  difference: integer('difference').notNull(),
  reason: text('reason').notNull(),
  adjustedBy: text('adjusted_by').notNull().default('Petugas Toko'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 9. IDEMPOTENCY KEYS
export const idempotencyKeys = pgTable('idempotency_keys', {
  key: text('key').primaryKey(),
  endpoint: text('endpoint').notNull(),
  responseJson: text('response_json').notNull(),
  statusCode: integer('status_code').notNull().default(200),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
