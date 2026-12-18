import {
  pgTable,
  text,
  integer,
  numeric,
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
import {
  outlets,
  products,
  orders,
  onlineOrders,
  stockTransfers,
  users,
} from './schema.js';

// New standalone tables introduced in Tiket 02 (safe before & after migration 0002)
export const roles = pgTable('roles', {
  id: text('id').primaryKey(),
  code: text('code').notNull().unique(), // OWNER | CASHIER | WAREHOUSE | BRANCH_STAFF | CUSTOMER
  name: text('name').notNull(),
  description: text('description'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const categories = pgTable('categories', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const productUnits = pgTable(
  'product_units',
  {
    id: text('id').primaryKey(),
    productId: text('product_id')
      .notNull()
      .references(() => products.id),
    unitName: text('unit_name').notNull(),
    conversionToBase: numeric('conversion_to_base', { precision: 12, scale: 3 }).notNull().default('1.000'),
    sellingPrice: integer('selling_price').notNull().default(0),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('product_unit_name_unique_idx').on(table.productId, table.unitName),
  ]
);

export const stocks = pgTable(
  'stocks',
  {
    id: text('id').primaryKey(),
    storeId: text('store_id')
      .notNull()
      .references(() => outlets.id),
    productId: text('product_id')
      .notNull()
      .references(() => products.id),
    qty: numeric('qty', { precision: 12, scale: 3 }).notNull().default('0.000'),
    minAlertQty: numeric('min_alert_qty', { precision: 12, scale: 3 }).notNull().default('5.000'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('stocks_store_product_unique_idx').on(table.storeId, table.productId),
  ]
);

export const stockMovements = pgTable('stock_movements', {
  id: text('id').primaryKey(),
  storeId: text('store_id')
    .notNull()
    .references(() => outlets.id),
  productId: text('product_id')
    .notNull()
    .references(() => products.id),
  beforeQty: numeric('before_qty', { precision: 12, scale: 3 }).notNull(),
  afterQty: numeric('after_qty', { precision: 12, scale: 3 }).notNull(),
  deltaQty: numeric('delta_qty', { precision: 12, scale: 3 }).notNull(),
  sourceType: text('source_type').notNull(),
  referenceId: text('reference_id').notNull(),
  actorId: text('actor_id'),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const customerProfiles = pgTable('customer_profiles', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .unique()
    .references(() => users.id),
  fullName: text('full_name').notNull(),
  whatsapp: text('whatsapp').notNull(),
  address: text('address'),
  landmark: text('landmark'),
  latitude: numeric('latitude', { precision: 10, scale: 7 }),
  longitude: numeric('longitude', { precision: 10, scale: 7 }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const payments = pgTable('payments', {
  id: text('id').primaryKey(),
  orderId: text('order_id').references(() => orders.id),
  provider: text('provider').notNull().default('MIDTRANS_SANDBOX'),
  paymentMethod: text('payment_method').notNull().default('QRIS'),
  midtransOrderId: text('midtrans_order_id').notNull().unique(),
  grossAmount: integer('gross_amount').notNull(),
  status: text('status').notNull().default('pending'),
  qrString: text('qr_string'),
  rawResponseJson: text('raw_response_json'),
  paidAt: timestamp('paid_at'),
  expiresAt: timestamp('expires_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const saleReturns = pgTable('sale_returns', {
  id: text('id').primaryKey(),
  orderId: text('order_id')
    .notNull()
    .references(() => orders.id),
  refundKey: text('refund_key').notNull().unique(),
  reason: text('reason').notNull(),
  refundAmount: integer('refund_amount').notNull(),
  gatewayStatus: text('gateway_status').notNull().default('MANUAL_CASH'),
  rawGatewayJson: text('raw_gateway_json'),
  actorId: text('actor_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: text('id').primaryKey(),
  actorId: text('actor_id'),
  actorName: text('actor_name').notNull().default('System'),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  oldValueJson: text('old_value_json'),
  newValueJson: text('new_value_json'),
  reason: text('reason'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Expanded Drizzle views of existing tables (used after migration 0002 is approved & applied)
export const outletsExpanded = pgTable('outlets', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  code: text('code').notNull().unique(),
  type: outletTypeEnum('type').notNull().default('STORE_BRANCH'),
  address: text('address'),
  latitude: numeric('latitude', { precision: 10, scale: 7 }),
  longitude: numeric('longitude', { precision: 10, scale: 7 }),
  whatsappNumber: text('whatsapp_number'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const productsExpanded = pgTable('products', {
  id: text('id').primaryKey(),
  sku: text('sku').notNull().unique(),
  barcode: text('barcode'),
  name: text('name').notNull(),
  category: text('category').notNull(),
  categoryId: text('category_id').references(() => categories.id),
  unit: text('unit').notNull().default('PCS'),
  allowDecimal: boolean('allow_decimal').notNull().default(false),
  minStock: integer('min_stock').notNull().default(5),
  isActive: boolean('is_active').notNull().default(true),
  costPrice: integer('cost_price').notNull().default(0),
  sellingPrice: integer('selling_price').notNull().default(0),
  image: text('image'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const ordersExpanded = pgTable('orders', {
  id: text('id').primaryKey(),
  outletId: text('outlet_id')
    .notNull()
    .references(() => outlets.id),
  onlineOrderId: text('online_order_id').unique(),
  receiptNumber: text('receipt_number'),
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

export const orderItemsExpanded = pgTable('order_items', {
  id: text('id').primaryKey(),
  orderId: text('order_id')
    .notNull()
    .references(() => orders.id),
  productId: text('product_id')
    .notNull()
    .references(() => products.id),
  productName: text('product_name').notNull(),
  qty: integer('qty').notNull(),
  qtyDecimal: numeric('qty_decimal', { precision: 12, scale: 3 }),
  unitId: text('unit_id').references(() => productUnits.id),
  costPriceSnapshot: integer('cost_price_snapshot').notNull().default(0),
  unitPrice: integer('unit_price').notNull(),
  subtotal: integer('subtotal').notNull(),
});

export const stockTransfersExpanded = pgTable('stock_transfers', {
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
  approvedBy: text('approved_by'),
  rejectionReason: text('rejection_reason'),
  notes: text('notes'),
  requestedAt: timestamp('requested_at').defaultNow().notNull(),
  approvedAt: timestamp('approved_at'),
  dispatchedAt: timestamp('dispatched_at'),
  receivedAt: timestamp('received_at'),
});

export const transferItemsExpanded = pgTable('transfer_items', {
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
  qtyRequestedDecimal: numeric('qty_requested_decimal', { precision: 12, scale: 3 }),
  qtyShippedDecimal: numeric('qty_shipped_decimal', { precision: 12, scale: 3 }),
  qtyReceivedDecimal: numeric('qty_received_decimal', { precision: 12, scale: 3 }),
  qtyDamagedDecimal: numeric('qty_damaged_decimal', { precision: 12, scale: 3 }).default('0.000'),
});

export const onlineOrdersExpanded = pgTable('online_orders', {
  id: text('id').primaryKey(),
  orderNumber: text('order_number').unique(),
  outletId: text('outlet_id')
    .notNull()
    .references(() => outlets.id),
  customerId: text('customer_id').references(() => users.id),
  customerName: text('customer_name').notNull(),
  customerPhone: text('customer_phone').notNull(),
  fulfillmentType: fulfillmentTypeEnum('fulfillment_type').notNull().default('PICKUP'),
  deliveryAddress: text('delivery_address'),
  roadDistanceKm: numeric('road_distance_km', { precision: 8, scale: 3 }),
  status: onlineOrderStatusEnum('status').notNull().default('PENDING'),
  subtotal: integer('subtotal').notNull().default(0),
  deliveryFee: integer('delivery_fee').notNull().default(0),
  totalAmount: integer('total_amount').notNull(),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const onlineOrderItemsExpanded = pgTable('online_order_items', {
  id: text('id').primaryKey(),
  orderId: text('order_id')
    .notNull()
    .references(() => onlineOrders.id),
  productId: text('product_id')
    .notNull()
    .references(() => products.id),
  productName: text('product_name').notNull(),
  qty: integer('qty').notNull(),
  qtyDecimal: numeric('qty_decimal', { precision: 12, scale: 3 }),
  unitId: text('unit_id').references(() => productUnits.id),
  unitPrice: integer('unit_price').notNull(),
  subtotal: integer('subtotal').notNull(),
});

export const usersExpanded = pgTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: userRoleEnum('role').notNull().default('CASHIER'),
  roleId: text('role_id').references(() => roles.id),
  roleLabel: text('role_label').notNull(),
  outletId: text('outlet_id').references(() => outlets.id),
  outletName: text('outlet_name').notNull(),
  avatar: text('avatar'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
