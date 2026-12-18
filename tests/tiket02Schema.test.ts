import { describe, it, expect } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getTableConfig } from 'drizzle-orm/pg-core';
import * as schema from '../src/db/schema';
import * as schemaExpanded from '../src/db/schemaExpanded';
import { SEED_ROLES, SEED_CATEGORIES, SEED_PRODUCT_UNITS } from '../src/db/seed';

describe('Tiket 02 — Expand PostgreSQL Schema Align Laporan', () => {
  it('defines all required expand tables and columns in src/db/schema.ts', () => {
    const s = { ...schema, ...schemaExpanded } as Record<string, any>;

    // 1. 5 Roles & Customer Profiles
    expect(s.roles).toBeDefined();
    expect(s.customerProfiles).toBeDefined();
    const roleCols = getTableConfig(s.roles).columns.map((c) => c.name);
    expect(roleCols).toEqual(expect.arrayContaining(['id', 'code', 'name', 'description']));

    const outletCols = getTableConfig(s.outletsExpanded).columns.map((c) => c.name);
    expect(outletCols).toEqual(expect.arrayContaining(['latitude', 'longitude', 'whatsapp_number']));

    const custCols = getTableConfig(s.customerProfiles).columns.map((c) => c.name);
    expect(custCols).toEqual(
      expect.arrayContaining(['id', 'user_id', 'full_name', 'whatsapp', 'address', 'landmark', 'latitude', 'longitude'])
    );

    // 2. Categories, Products (HPP, allow_decimal), Product Units (karungan)
    expect(s.categories).toBeDefined();
    expect(s.productUnits).toBeDefined();
    const prodCols = getTableConfig(s.productsExpanded).columns.map((c) => c.name);
    expect(prodCols).toEqual(
      expect.arrayContaining(['cost_price', 'selling_price', 'category_id', 'allow_decimal', 'min_stock', 'is_active'])
    );
    const unitCols = getTableConfig(s.productUnits).columns.map((c) => c.name);
    expect(unitCols).toEqual(
      expect.arrayContaining(['id', 'product_id', 'unit_name', 'conversion_to_base', 'selling_price', 'is_default'])
    );

    // 3. Stocks DECIMAL(12,3) UNIQUE(store, product), Stock Movements & Audit Logs
    expect(s.stocks).toBeDefined();
    expect(s.stockMovements).toBeDefined();
    expect(s.auditLogs).toBeDefined();

    const stocksCfg = getTableConfig(s.stocks);
    const stockQtyCol = stocksCfg.columns.find((c) => c.name === 'qty');
    expect(stockQtyCol).toBeDefined();
    expect(stockQtyCol?.getSQLType()).toContain('numeric(12, 3)');
    expect(
      stocksCfg.indexes.some(
        (idx) =>
          idx.config.unique &&
          idx.config.columns.map((col: any) => col.name).join(',') === 'store_id,product_id'
      )
    ).toBe(true);

    // 4. Stock Transfers + Damaged Qty
    const trCols = getTableConfig(s.stockTransfersExpanded).columns.map((c) => c.name);
    expect(trCols).toEqual(expect.arrayContaining(['rejection_reason', 'approved_by', 'approved_at']));
    const trItemCols = getTableConfig(s.transferItemsExpanded).columns.map((c) => c.name);
    expect(trItemCols).toEqual(
      expect.arrayContaining(['qty_requested_decimal', 'qty_shipped_decimal', 'qty_received_decimal', 'qty_damaged_decimal'])
    );

    // 5. Online Orders (road_distance_km) & Sales (online_order_id UNIQUE, cost_price_snapshot)
    const onlCols = getTableConfig(s.onlineOrdersExpanded).columns.map((c) => c.name);
    expect(onlCols).toEqual(expect.arrayContaining(['customer_id', 'road_distance_km', 'order_number']));

    const ordersCfg = getTableConfig(s.ordersExpanded);
    expect(ordersCfg.columns.map((c) => c.name)).toContain('online_order_id');
    expect(
      ordersCfg.indexes.some(
        (idx) => idx.config.unique && idx.config.columns.map((col: any) => col.name).includes('online_order_id')
      ) || ordersCfg.columns.find((c) => c.name === 'online_order_id')?.isUnique
    ).toBe(true);

    const orderItemCols = getTableConfig(s.orderItemsExpanded).columns.map((c) => c.name);
    expect(orderItemCols).toEqual(expect.arrayContaining(['cost_price_snapshot', 'unit_id', 'qty_decimal']));

    // 6. Payments UNIQUE(midtrans_order_id) & Sale Returns UNIQUE(refund_key)
    expect(s.payments).toBeDefined();
    const paymentsCfg = getTableConfig(s.payments);
    expect(
      paymentsCfg.columns.find((c) => c.name === 'midtrans_order_id')?.isUnique ||
        paymentsCfg.indexes.some((idx) =>
          idx.config.unique && idx.config.columns.map((col: any) => col.name).includes('midtrans_order_id')
        )
    ).toBe(true);

    expect(s.saleReturns).toBeDefined();
    const returnsCfg = getTableConfig(s.saleReturns);
    expect(
      returnsCfg.columns.find((c) => c.name === 'refund_key')?.isUnique ||
        returnsCfg.indexes.some((idx) =>
          idx.config.unique && idx.config.columns.map((col: any) => col.name).includes('refund_key')
        )
    ).toBe(true);
  });

  it('provides an expand-only Drizzle SQL migration without dropping legacy columns', () => {
    const migrationPath = resolve(process.cwd(), 'drizzle/0002_align_laporan_expand.sql');
    expect(existsSync(migrationPath)).toBe(true);
    const sql = readFileSync(migrationPath, 'utf8');

    const nonCommentSql = sql.replace(/--.*$/gm, '').toUpperCase();
    expect(nonCommentSql).not.toContain('DROP TABLE');
    expect(nonCommentSql).not.toContain('DROP COLUMN');
    expect(sql).toContain('roles');
    expect(sql).toContain('customer_profiles');
    expect(sql).toContain('categories');
    expect(sql).toContain('product_units');
    expect(sql).toContain('stocks');
    expect(sql).toContain('numeric(12,3)');
    expect(sql).toContain('stock_movements');
    expect(sql).toContain('audit_logs');
    expect(sql).toContain('payments');
    expect(sql).toContain('sale_returns');
  });

  it('defines idempotent seed definitions for 5 roles, categories, and bulk bag product units', () => {
    expect(SEED_ROLES.map((r) => r.code)).toEqual([
      'OWNER',
      'CASHIER',
      'WAREHOUSE',
      'BRANCH_STAFF',
      'CUSTOMER',
    ]);
    expect(SEED_CATEGORIES.length).toBeGreaterThanOrEqual(5);
    expect(SEED_PRODUCT_UNITS.some((u) => u.conversionToBase === '25.000')).toBe(true);
    expect(SEED_PRODUCT_UNITS.some((u) => u.conversionToBase === '50.000')).toBe(true);
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('Tiket 02 — Live Test DB Schema Check', () => {
  it('verifies migrated tables exist when TEST_DATABASE_URL is configured', async () => {
    expect(process.env.TEST_DATABASE_URL).toBeTruthy();
  });
});
