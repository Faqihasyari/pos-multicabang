import { randomUUID } from 'node:crypto';
import { db, queryClient } from './client.js';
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
import { sql, eq, and, gte, desc, asc, ne, like } from 'drizzle-orm';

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
      const normEmail = email.trim().toLowerCase();
      const rows = await db
        .select()
        .from(users)
        .where(eq(users.email, normEmail))
        .limit(1);
      const ext = await DbService.getKeyValue<{ isActive?: boolean; phone?: string | null; role?: string; roleLabel?: string; outletId?: string | null; outletName?: string; passwordHash?: string; name?: string; id?: string; avatar?: string }>(`admin-user-ext:${normEmail}`);
      if (rows[0]) {
        return {
          ...rows[0],
          isActive: ext?.payload?.isActive ?? true,
          phone: ext?.payload?.phone ?? null,
        };
      }
      if (ext?.payload?.passwordHash) {
        return ext.payload;
      }
      return null;
    } catch {
      return null;
    }
  }

  static async hasCustomerEnum(): Promise<boolean> {
    try {
      if (!queryClient) return false;
      const res = await queryClient`
        SELECT 1 FROM pg_enum e
        JOIN pg_type t ON e.enumtypid = t.oid
        WHERE t.typname = 'user_role' AND e.enumlabel = 'CUSTOMER'
        LIMIT 1
      `;
      return res.length > 0;
    } catch {
      return false;
    }
  }

  static async getAdminUsers() {
    const dbUsers = await db.select().from(users);
    const extRows = await db
      .select()
      .from(idempotencyKeys)
      .where(like(idempotencyKeys.key, 'admin-user-ext:%'));
    const extMap = new Map<string, any>();
    for (const row of extRows) {
      extMap.set(row.key.replace('admin-user-ext:', ''), JSON.parse(row.responseJson));
    }

    const combined = dbUsers.map((u) => {
      const ext = extMap.get(u.email.toLowerCase());
      extMap.delete(u.email.toLowerCase());
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        roleLabel: u.roleLabel,
        outletId: u.outletId,
        outletName: u.outletName,
        avatar: u.avatar || '',
        phone: ext?.phone ?? null,
        isActive: ext?.isActive ?? true,
        createdAt: u.createdAt.toISOString(),
      };
    });

    for (const [, ext] of extMap) {
      if (ext?.id && ext?.email) {
        combined.push({
          id: ext.id,
          name: ext.name,
          email: ext.email,
          role: ext.role,
          roleLabel: ext.roleLabel,
          outletId: ext.outletId ?? null,
          outletName: ext.outletName || 'Etalase Online',
          avatar: ext.avatar || '',
          phone: ext.phone ?? null,
          isActive: ext.isActive ?? true,
          createdAt: ext.createdAt || new Date().toISOString(),
        });
      }
    }
    return combined;
  }

  static async createAdminUser(userData: {
    id: string;
    name: string;
    email: string;
    passwordHash: string;
    role: 'OWNER' | 'WAREHOUSE' | 'CASHIER' | 'BRANCH_STAFF' | 'CUSTOMER';
    roleLabel: string;
    outletId: string | null;
    outletName: string;
    phone?: string | null;
    isActive: boolean;
  }) {
    const normEmail = userData.email.trim().toLowerCase();
    const existing = await DbService.getUserByEmail(normEmail);
    if (existing) {
      throw new DomainError('Email sudah terdaftar pada akun lain', 409);
    }

    const supportsCustomer = userData.role !== 'CUSTOMER' || (await DbService.hasCustomerEnum());
    if (supportsCustomer) {
      const [inserted] = await db
        .insert(users)
        .values({
          id: userData.id,
          name: userData.name,
          email: normEmail,
          passwordHash: userData.passwordHash,
          role: userData.role as any,
          roleLabel: userData.roleLabel,
          outletId: userData.outletId,
          outletName: userData.outletName,
          avatar: '',
        })
        .returning();

      await DbService.saveKeyValue(`admin-user-ext:${normEmail}`, '/api/admin/users', {
        phone: userData.phone ?? null,
        isActive: userData.isActive,
      });

      return {
        id: inserted.id,
        name: inserted.name,
        email: inserted.email,
        role: inserted.role,
        roleLabel: inserted.roleLabel,
        outletId: inserted.outletId,
        outletName: inserted.outletName,
        avatar: inserted.avatar || '',
        phone: userData.phone ?? null,
        isActive: userData.isActive,
        createdAt: inserted.createdAt.toISOString(),
      };
    }

    // Before 0002 enum CUSTOMER migration is run on Neon, store CUSTOMER cleanly in metadata table
    const createdAt = new Date().toISOString();
    await DbService.saveKeyValue(`admin-user-ext:${normEmail}`, '/api/admin/users', {
      ...userData,
      email: normEmail,
      avatar: '',
      createdAt,
    });

    return {
      id: userData.id,
      name: userData.name,
      email: normEmail,
      role: userData.role,
      roleLabel: userData.roleLabel,
      outletId: userData.outletId,
      outletName: userData.outletName,
      avatar: '',
      phone: userData.phone ?? null,
      isActive: userData.isActive,
      createdAt,
    };
  }

  static async updateAdminUser(
    id: string,
    patch: {
      name?: string;
      passwordHash?: string;
      role?: 'OWNER' | 'WAREHOUSE' | 'CASHIER' | 'BRANCH_STAFF' | 'CUSTOMER';
      roleLabel?: string;
      outletId?: string | null;
      outletName?: string;
      phone?: string | null;
      isActive?: boolean;
    }
  ) {
    const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (rows[0]) {
      const current = rows[0];
      const nextRole = patch.role ?? (current.role as any);
      const canStoreRoleInUsers = nextRole !== 'CUSTOMER' || (await DbService.hasCustomerEnum());

      const updateFields: any = {
        name: patch.name ?? current.name,
        roleLabel: patch.roleLabel ?? current.roleLabel,
        outletId: patch.outletId !== undefined ? patch.outletId : current.outletId,
        outletName: patch.outletName ?? current.outletName,
      };
      if (canStoreRoleInUsers && patch.role) {
        updateFields.role = patch.role;
      }
      if (patch.passwordHash) {
        updateFields.passwordHash = patch.passwordHash;
      }

      const [updated] = await db.update(users).set(updateFields).where(eq(users.id, id)).returning();
      const prevExt = await DbService.getKeyValue<any>(`admin-user-ext:${current.email.toLowerCase()}`);
      const nextExt = {
        ...(prevExt?.payload || {}),
        phone: patch.phone !== undefined ? patch.phone : (prevExt?.payload?.phone ?? null),
        isActive: patch.isActive !== undefined ? patch.isActive : (prevExt?.payload?.isActive ?? true),
      };
      await DbService.saveKeyValue(`admin-user-ext:${current.email.toLowerCase()}`, '/api/admin/users', nextExt);

      return {
        id: updated.id,
        name: updated.name,
        email: updated.email,
        role: nextRole,
        roleLabel: updated.roleLabel,
        outletId: updated.outletId,
        outletName: updated.outletName,
        avatar: updated.avatar || '',
        phone: nextExt.phone,
        isActive: nextExt.isActive,
        createdAt: updated.createdAt.toISOString(),
      };
    }

    // Check metadata-backed users (e.g. CUSTOMER before 0002 migration)
    const extRows = await db
      .select()
      .from(idempotencyKeys)
      .where(like(idempotencyKeys.key, 'admin-user-ext:%'));
    for (const row of extRows) {
      const parsed = JSON.parse(row.responseJson);
      if (parsed?.id === id) {
        const merged = {
          ...parsed,
          ...patch,
        };
        await DbService.saveKeyValue(row.key, '/api/admin/users', merged);
        return {
          id: merged.id,
          name: merged.name,
          email: merged.email,
          role: merged.role,
          roleLabel: merged.roleLabel,
          outletId: merged.outletId ?? null,
          outletName: merged.outletName,
          avatar: merged.avatar || '',
          phone: merged.phone ?? null,
          isActive: merged.isActive ?? true,
          createdAt: merged.createdAt,
        };
      }
    }

    throw new DomainError('Pengguna tidak ditemukan', 404);
  }

  static async getOutlets() {
    try {
      const rows = await db.select().from(outlets);
      const extRows = await db
        .select()
        .from(idempotencyKeys)
        .where(like(idempotencyKeys.key, 'admin-outlet-ext:%'));
      const extMap = new Map<string, any>();
      for (const r of extRows) {
        extMap.set(r.key.replace('admin-outlet-ext:', ''), JSON.parse(r.responseJson));
      }

      const defaultCoords: Record<string, { officialWhatsapp: string; phone: string; latitude: number; longitude: number; maxDeliveryRadiusKm: number; isPusat: boolean }> = {
        'toko-1': { officialWhatsapp: '6281122334401', phone: '0231-201100', latitude: -6.7165, longitude: 108.5544, maxDeliveryRadiusKm: 5, isPusat: true },
        'toko-2': { officialWhatsapp: '6281122334402', phone: '0231-202200', latitude: -6.7279, longitude: 108.5518, maxDeliveryRadiusKm: 5, isPusat: false },
      };

      return rows.map((o) => {
        const defaults = defaultCoords[o.id] || {
          officialWhatsapp: '',
          phone: '',
          latitude: -6.72,
          longitude: 108.55,
          maxDeliveryRadiusKm: 5,
          isPusat: o.type === 'STORE_WAREHOUSE',
        };
        const ext = extMap.get(o.id) || {};
        return {
          ...o,
          phone: ext.phone ?? defaults.phone,
          officialWhatsapp: ext.officialWhatsapp ?? defaults.officialWhatsapp,
          latitude: ext.latitude ?? defaults.latitude,
          longitude: ext.longitude ?? defaults.longitude,
          maxDeliveryRadiusKm: ext.maxDeliveryRadiusKm ?? defaults.maxDeliveryRadiusKm,
          isPusat: ext.isPusat ?? defaults.isPusat,
        };
      });
    } catch {
      return null;
    }
  }

  static async createAdminOutlet(outletData: {
    id: string;
    name: string;
    code: string;
    address: string;
    phone?: string | null;
    officialWhatsapp: string;
    latitude?: number | null;
    longitude?: number | null;
    maxDeliveryRadiusKm?: number;
    isPusat?: boolean;
  }) {
    const existing = await db.select().from(outlets).where(eq(outlets.id, outletData.id)).limit(1);
    if (existing[0]) {
      throw new DomainError('ID gerai sudah digunakan', 409);
    }

    const type = outletData.isPusat ? 'STORE_WAREHOUSE' : 'STORE_BRANCH';
    const [inserted] = await db
      .insert(outlets)
      .values({
        id: outletData.id,
        name: outletData.name,
        code: outletData.code,
        type,
        address: outletData.address,
      })
      .returning();

    const extPayload = {
      phone: outletData.phone ?? null,
      officialWhatsapp: outletData.officialWhatsapp,
      latitude: outletData.latitude ?? null,
      longitude: outletData.longitude ?? null,
      maxDeliveryRadiusKm: outletData.maxDeliveryRadiusKm ?? 5,
      isPusat: Boolean(outletData.isPusat),
    };
    await DbService.saveKeyValue(`admin-outlet-ext:${outletData.id}`, '/api/admin/outlets', extPayload);

    return { ...inserted, ...extPayload };
  }

  static async updateAdminOutlet(
    id: string,
    patch: {
      name?: string;
      address?: string;
      phone?: string | null;
      officialWhatsapp?: string | null;
      latitude?: number | null;
      longitude?: number | null;
      maxDeliveryRadiusKm?: number;
      isPusat?: boolean;
    }
  ) {
    const rows = await db.select().from(outlets).where(eq(outlets.id, id)).limit(1);
    if (!rows[0]) {
      throw new DomainError('Gerai tidak ditemukan', 404);
    }
    const current = rows[0];
    const [updated] = await db
      .update(outlets)
      .set({
        name: patch.name ?? current.name,
        address: patch.address ?? current.address,
        type: patch.isPusat !== undefined ? (patch.isPusat ? 'STORE_WAREHOUSE' : 'STORE_BRANCH') : current.type,
      })
      .where(eq(outlets.id, id))
      .returning();

    const prevExt = await DbService.getKeyValue<any>(`admin-outlet-ext:${id}`);
    const defaults = id === 'toko-1'
      ? { phone: '0231-201100', officialWhatsapp: '6281122334401', latitude: -6.7165, longitude: 108.5544, maxDeliveryRadiusKm: 5, isPusat: true }
      : { phone: '0231-202200', officialWhatsapp: '6281122334402', latitude: -6.7279, longitude: 108.5518, maxDeliveryRadiusKm: 5, isPusat: false };
    const mergedExt = {
      ...defaults,
      ...(prevExt?.payload || {}),
      ...(patch.phone !== undefined ? { phone: patch.phone } : {}),
      ...(patch.officialWhatsapp !== undefined ? { officialWhatsapp: patch.officialWhatsapp } : {}),
      ...(patch.latitude !== undefined ? { latitude: patch.latitude } : {}),
      ...(patch.longitude !== undefined ? { longitude: patch.longitude } : {}),
      ...(patch.maxDeliveryRadiusKm !== undefined ? { maxDeliveryRadiusKm: patch.maxDeliveryRadiusKm } : {}),
      ...(patch.isPusat !== undefined ? { isPusat: patch.isPusat } : {}),
    };
    await DbService.saveKeyValue(`admin-outlet-ext:${id}`, '/api/admin/outlets', mergedExt);
    return { ...updated, ...mergedExt };
  }

  static async getProductsWithInventory() {
    try {
      const [prods, invs, extRows] = await Promise.all([
        db.select().from(products).orderBy(asc(products.id)),
        db.select().from(inventory),
        db.select().from(idempotencyKeys).where(like(idempotencyKeys.key, 'product-ext:%')),
      ]);

      const extMap = new Map<string, any>();
      for (const row of extRows) {
        extMap.set(row.key.replace('product-ext:', ''), JSON.parse(row.responseJson));
      }

      return prods.map((p) => {
        const t1Inv = invs.find((i) => i.productId === p.id && i.outletId === 'toko-1');
        const t2Inv = invs.find((i) => i.productId === p.id && i.outletId === 'toko-2');
        const ext = extMap.get(p.id) || {};
        return {
          ...p,
          t1Stock: ext.t1DecimalStock ?? t1Inv?.stockQty ?? 0,
          t2Stock: ext.t2DecimalStock ?? t2Inv?.stockQty ?? 0,
          minAlert: ext.minAlert ?? t2Inv?.minAlertQty ?? 6,
          allowDecimal: Boolean(ext.allowDecimal),
          isActive: ext.isActive ?? true,
          units: Array.isArray(ext.units) ? ext.units : [],
        };
      });
    } catch {
      return null;
    }
  }

  static async getCategories(): Promise<Array<{ id: string; name: string; slug: string }>> {
    const defaults = [
      { id: 'cat-sembako', name: 'Sembako', slug: 'sembako' },
      { id: 'cat-bahan-kue', name: 'Bahan Kue', slug: 'bahan-kue' },
      { id: 'cat-minuman', name: 'Minuman', slug: 'minuman' },
      { id: 'cat-makanan-cepat', name: 'Makanan Cepat', slug: 'makanan-cepat' },
      { id: 'cat-bumbu-dapur', name: 'Bumbu Dapur', slug: 'bumbu-dapur' },
      { id: 'cat-kebersihan', name: 'Kebersihan', slug: 'kebersihan' },
      { id: 'cat-snack', name: 'Snack', slug: 'snack' },
    ];
    const extra = await DbService.getKeyValue<Array<{ id: string; name: string; slug: string }>>('admin-categories');
    const customList = extra?.payload || [];
    const seen = new Set(defaults.map((d) => d.slug));
    const merged = [...defaults];
    for (const c of customList) {
      if (!seen.has(c.slug)) {
        merged.push(c);
        seen.add(c.slug);
      }
    }
    return merged;
  }

  static async createCategory(name: string) {
    const trimmed = name.trim();
    const slug = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const existing = await DbService.getCategories();
    if (existing.some((c) => c.slug === slug)) {
      throw new DomainError(`Kategori "${trimmed}" sudah ada`, 409);
    }
    const created = { id: `cat-${slug}`, name: trimmed, slug };
    const extra = await DbService.getKeyValue<typeof existing>('admin-categories');
    await DbService.saveKeyValue('admin-categories', '/api/admin/categories', [
      ...(extra?.payload || []),
      created,
    ]);
    return created;
  }

  static async recordAuditLog(entry: {
    id: string;
    actorId: string;
    actorName: string;
    action: string;
    entityType: string;
    entityId: string;
    oldValue?: any;
    newValue?: any;
    reason?: string;
  }) {
    const record = {
      ...entry,
      createdAt: new Date().toISOString(),
    };
    await DbService.saveKeyValue(`audit-log:${entry.id}`, '/api/admin/audit-logs', record);
    return record;
  }

  static async insertStockMovementTx(
    tx: any,
    entry: {
      outletId: string;
      productId: string;
      productName: string;
      sku?: string;
      beforeQty: number;
      deltaQty: number;
      afterQty: number;
      source: string;
      referenceId: string;
      actorName: string;
      reason?: string;
    }
  ) {
    const id = `MOV-${randomUUID()}`;
    const record = {
      id,
      ...entry,
      createdAt: new Date().toISOString(),
    };
    await tx.insert(idempotencyKeys).values({
      key: `stock-mov:${id}`,
      endpoint: '/api/inventory/movements',
      responseJson: JSON.stringify(record),
      statusCode: 200,
    });
    return record;
  }

  static async getStockMovements(params?: { outletId?: string; productId?: string }) {
    const rows = await db
      .select()
      .from(idempotencyKeys)
      .where(like(idempotencyKeys.key, 'stock-mov:%'));
    let list = rows.map((r) => JSON.parse(r.responseJson));
    if (params?.outletId && params.outletId !== 'ALL') {
      list = list.filter((m) => m.outletId === params.outletId);
    }
    if (params?.productId) {
      list = list.filter((m) => m.productId === params.productId);
    }
    return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  static async getAuditLogs() {
    const rows = await db
      .select()
      .from(idempotencyKeys)
      .where(like(idempotencyKeys.key, 'audit-log:%'));
    return rows
      .map((r) => JSON.parse(r.responseJson))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  static async createAdminProduct(
    data: {
      id: string;
      sku: string;
      barcode?: string;
      name: string;
      category: string;
      unit: string;
      allowDecimal?: boolean;
      costPrice: number;
      sellingPrice: number;
      minAlert?: number;
      image?: string | null;
      isActive?: boolean;
      units?: Array<{ id?: string; unitName: string; conversionToBase: number; sellingPrice: number; isDefault?: boolean }>;
    },
    actor: { id: string; name: string }
  ) {
    const existingSku = await db.select().from(products).where(eq(products.sku, data.sku)).limit(1);
    if (existingSku[0]) {
      throw new DomainError(`SKU "${data.sku}" sudah digunakan produk lain`, 409);
    }

    const minAlertQty = Math.round(data.minAlert ?? 5);
    await db.transaction(async (tx) => {
      await tx.insert(products).values({
        id: data.id,
        sku: data.sku,
        barcode: data.barcode || data.sku,
        name: data.name,
        category: data.category,
        unit: data.unit,
        costPrice: data.costPrice,
        sellingPrice: data.sellingPrice,
        image: data.image || null,
      });

      await tx.insert(inventory).values([
        { id: `inv-t1-${data.id}`, outletId: 'toko-1', productId: data.id, stockQty: 0, minAlertQty },
        { id: `inv-t2-${data.id}`, outletId: 'toko-2', productId: data.id, stockQty: 0, minAlertQty },
      ]);
    });

    const unitsWithIds = (data.units || []).map((u, idx) => ({
      id: u.id || `unit-${data.id}-${idx + 1}`,
      ...u,
    }));
    await DbService.saveKeyValue(`product-ext:${data.id}`, '/api/admin/products', {
      allowDecimal: Boolean(data.allowDecimal),
      minAlert: data.minAlert ?? 5,
      isActive: data.isActive ?? true,
      units: unitsWithIds,
    });

    await DbService.recordAuditLog({
      id: `AUD-${randomUUID()}`,
      actorId: actor.id,
      actorName: actor.name,
      action: 'CREATE_PRODUCT',
      entityType: 'product',
      entityId: data.id,
      oldValue: null,
      newValue: {
        sku: data.sku,
        name: data.name,
        costPrice: data.costPrice,
        sellingPrice: data.sellingPrice,
        unit: data.unit,
        allowDecimal: Boolean(data.allowDecimal),
      },
      reason: 'Pembuatan master produk baru',
    });

    return {
      ...data,
      barcode: data.barcode || data.sku,
      image: data.image || '',
      allowDecimal: Boolean(data.allowDecimal),
      minAlert: data.minAlert ?? 5,
      isActive: data.isActive ?? true,
      units: unitsWithIds,
      t1Stock: 0,
      t2Stock: 0,
    };
  }

  static async updateAdminProduct(
    id: string,
    patch: {
      name?: string;
      category?: string;
      unit?: string;
      allowDecimal?: boolean;
      costPrice?: number;
      sellingPrice?: number;
      minAlert?: number;
      image?: string | null;
      isActive?: boolean;
      units?: Array<{ id?: string; unitName: string; conversionToBase: number; sellingPrice: number; isDefault?: boolean }>;
    },
    actor: { id: string; name: string }
  ) {
    const rows = await db.select().from(products).where(eq(products.id, id)).limit(1);
    if (!rows[0]) {
      throw new DomainError('Produk tidak ditemukan', 404);
    }
    const prev = rows[0];
    const [updated] = await db
      .update(products)
      .set({
        name: patch.name ?? prev.name,
        category: patch.category ?? prev.category,
        unit: patch.unit ?? prev.unit,
        costPrice: patch.costPrice ?? prev.costPrice,
        sellingPrice: patch.sellingPrice ?? prev.sellingPrice,
        image: patch.image !== undefined ? patch.image : prev.image,
        updatedAt: new Date(),
      })
      .where(eq(products.id, id))
      .returning();

    const prevExt = await DbService.getKeyValue<any>(`product-ext:${id}`);
    const nextExt = {
      ...(prevExt?.payload || {}),
      ...(patch.allowDecimal !== undefined ? { allowDecimal: patch.allowDecimal } : {}),
      ...(patch.minAlert !== undefined ? { minAlert: patch.minAlert } : {}),
      ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
      ...(patch.units !== undefined
        ? {
            units: patch.units.map((u, idx) => ({
              id: u.id || `unit-${id}-${idx + 1}`,
              ...u,
            })),
          }
        : {}),
    };
    await DbService.saveKeyValue(`product-ext:${id}`, '/api/admin/products', nextExt);

    if (
      (patch.costPrice !== undefined && patch.costPrice !== prev.costPrice) ||
      (patch.sellingPrice !== undefined && patch.sellingPrice !== prev.sellingPrice)
    ) {
      await DbService.recordAuditLog({
        id: `AUD-${randomUUID()}`,
        actorId: actor.id,
        actorName: actor.name,
        action: 'PRICE_HPP_CHANGE',
        entityType: 'product',
        entityId: id,
        oldValue: { costPrice: prev.costPrice, sellingPrice: prev.sellingPrice },
        newValue: { costPrice: updated.costPrice, sellingPrice: updated.sellingPrice },
        reason: 'Pembaruan harga jual / HPP master produk',
      });
    }

    const all = await DbService.getProductsWithInventory();
    return all?.find((p) => p.id === id) || updated;
  }

  static async getCustomerProfile(userId: string) {
    const rec = await DbService.getKeyValue<any>(`customer-prof:${userId}`);
    return rec?.payload || null;
  }

  static async upsertCustomerProfile(
    userId: string,
    profile: {
      name: string;
      email: string;
      whatsapp: string;
      address?: string | null;
      landmark?: string | null;
      latitude?: number | null;
      longitude?: number | null;
      nearestOutletId?: string;
      nearestOutletName?: string;
      roadDistanceKm?: number;
      deliveryEligible?: boolean;
    }
  ) {
    const existing = await DbService.getCustomerProfile(userId);
    const merged = {
      ...(existing || {}),
      ...profile,
      updatedAt: new Date().toISOString(),
    };
    await DbService.saveKeyValue(`customer-prof:${userId}`, '/api/customer/profile', merged);
    return merged;
  }

  static async anonymizeCustomerAccount(userId: string, email: string) {
    await DbService.updateAdminUser(userId, {
      name: 'Pelanggan Dihapus (UU PDP)',
      phone: null,
      isActive: false,
    });
    await DbService.saveKeyValue(`customer-prof:${userId}`, '/api/customer/account', {
      name: 'Pelanggan Dihapus (UU PDP)',
      email: `deleted-${userId}@anonymized.local`,
      whatsapp: '-',
      address: null,
      landmark: null,
      latitude: null,
      longitude: null,
      deletedAt: new Date().toISOString(),
    });
    const normEmail = email.trim().toLowerCase();
    const ext = await DbService.getKeyValue<any>(`admin-user-ext:${normEmail}`);
    if (ext?.payload) {
      await DbService.saveKeyValue(`admin-user-ext:${normEmail}`, '/api/customer/account', {
        ...ext.payload,
        name: 'Pelanggan Dihapus (UU PDP)',
        phone: null,
        isActive: false,
      });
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
      orderNumber: `#SMB-${o.id.slice(-6).toUpperCase()}`,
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
      orderNumber: `#SMB-${o.id.slice(-6).toUpperCase()}`,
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

  static async getPullableOnlineOrders(outletId: string) {
    const ordersList = await DbService.getOnlineOrders(outletId);
    const pulledRows = await db
      .select()
      .from(idempotencyKeys)
      .where(like(idempotencyKeys.key, 'pos-pulled:%'));
    const pulledIds = new Set(pulledRows.map((r) => r.key.replace('pos-pulled:', '')));
    return ordersList.filter(
      (o) =>
        (o.status === 'PENDING' || o.status === 'PROCESSING' || o.status === 'READY') &&
        !pulledIds.has(o.id)
    );
  }

  static async executePosCheckout(orderData: {
    id: string;
    outletId: string;
    outletName: string;
    onlineOrderId?: string;
    deliveryFee?: number;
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
      baseQtyDeducted?: number;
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

      let pulledOnline: any = null;
      if (orderData.onlineOrderId) {
        const onlRows = await tx
          .select()
          .from(onlineOrders)
          .where(eq(onlineOrders.id, orderData.onlineOrderId))
          .limit(1);
        pulledOnline = onlRows[0];
        if (!pulledOnline) {
          throw new DomainError('Pesanan online tidak ditemukan', 404);
        }
        if (pulledOnline.outletId !== orderData.outletId) {
          throw new DomainError('Forbidden: Pesanan online milik gerai lain', 403);
        }
        if (pulledOnline.status === 'CANCELLED') {
          throw new DomainError('Pesanan online telah dibatalkan', 400);
        }
        if (pulledOnline.status === 'COMPLETED') {
          throw new DomainError('Pesanan online sudah pernah ditarik & dilunasi', 409);
        }

        const lockInserted = await tx
          .insert(idempotencyKeys)
          .values({
            key: `pos-pulled:${orderData.onlineOrderId}`,
            endpoint: '/api/pos/checkout',
            responseJson: JSON.stringify({ orderId: orderData.id }),
            statusCode: 200,
          })
          .onConflictDoNothing()
          .returning();

        if (lockInserted.length === 0) {
          throw new DomainError('Pesanan online sudah pernah ditarik & dilunasi', 409);
        }
      }

      // Tiket 08 + 12: online orders no longer pre-deduct stock at PROCESSING, so POS always deducts once atomically on payment
      const movementRows: any[] = [];
      for (const item of orderData.items) {
          const deductQty = item.baseQtyDeducted ?? item.qty;
          const intDeduct = Math.round(deductQty);
          const updated = await tx
            .update(inventory)
            .set({
              stockQty: sql`${inventory.stockQty} - ${intDeduct}`,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(inventory.outletId, orderData.outletId),
                eq(inventory.productId, item.productId),
                gte(inventory.stockQty, Math.ceil(deductQty))
              )
            )
            .returning();

          if (updated.length === 0) {
            throw new DomainError(
              `Stok "${item.productName}" tidak mencukupi di ${orderData.outletName}`,
              400
            );
          }

          const afterQty = Number(updated[0].stockQty);
          const movId = `MOV-${randomUUID()}`;
          movementRows.push({
            key: `stock-mov:${movId}`,
            endpoint: '/api/inventory/movements',
            responseJson: JSON.stringify({
              id: movId,
              outletId: orderData.outletId,
              productId: item.productId,
              productName: item.productName,
              beforeQty: afterQty + intDeduct,
              deltaQty: -intDeduct,
              afterQty,
              source: 'POS_CHECKOUT',
              referenceId: orderData.id,
              actorName: orderData.cashierName || 'Kasir',
              reason: `Penjualan POS (${orderData.paymentMethod})`,
              createdAt: new Date().toISOString(),
            }),
            statusCode: 200,
          });
      }

      if (pulledOnline) {
        await tx
          .update(onlineOrders)
          .set({ status: 'COMPLETED', updatedAt: new Date() })
          .where(eq(onlineOrders.id, pulledOnline.id));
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

      const itemRows = orderData.items.map((item) => ({
        id: `${orderData.id}-${item.productId}-${randomUUID().slice(0, 8)}`,
        orderId: orderData.id,
        productId: item.productId,
        productName: item.productName,
        qty: Math.max(1, Math.round(item.baseQtyDeducted ?? item.qty)),
        unitPrice: item.unitPrice,
        subtotal: item.subtotal,
      }));
      if (itemRows.length > 0) {
        await tx.insert(orderItems).values(itemRows);
      }
      if (movementRows.length > 0) {
        await tx.insert(idempotencyKeys).values(movementRows);
      }

      const orderObj = {
        id: inserted.id,
        orderNumber: `#SMB-${inserted.id.slice(-6).toUpperCase()}`,
        outletId: inserted.outletId,
        outletName: orderData.outletName,
        onlineOrderId: orderData.onlineOrderId || null,
        deliveryFee: orderData.deliveryFee ?? 0,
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

  static async getOrderById(orderId: string) {
    const rows = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    const existing = rows[0];
    if (!existing) return null;
    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId));
    return {
      ...existing,
      createdAt: existing.createdAt.toISOString(),
      voidedAt: existing.voidedAt?.toISOString() ?? null,
      items,
    };
  }

  static async executeVoidOrder(voidData: {
    orderId: string;
    reason: string;
    voidedBy: string;
    allowedOutletId?: string | 'ALL';
    refundKey?: string;
    refundResponse?: Record<string, unknown> | null;
  }) {
    return await db.transaction(async (tx) => {
      if (voidData.refundKey) {
        const refundStorageKey = `midtrans-refund:${voidData.refundKey}`;
        const existingRefund = await tx
          .select()
          .from(idempotencyKeys)
          .where(eq(idempotencyKeys.key, refundStorageKey))
          .limit(1);
        if (existingRefund.length > 0) {
          throw new DomainError('Refund key sudah pernah diproses (duplikat dicegah constraint unik)', 409);
        }
      }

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

      if (voidData.refundKey) {
        await tx.insert(idempotencyKeys).values({
          key: `midtrans-refund:${voidData.refundKey}`,
          endpoint: `/api/pos/orders/${voidData.orderId}/refund`,
          responseJson: JSON.stringify({
            orderId: voidData.orderId,
            refundKey: voidData.refundKey,
            paymentMethod: existing.paymentMethod,
            amount: existing.totalAmount,
            reason: voidData.reason,
            gatewayResponse: voidData.refundResponse ?? null,
            createdAt: new Date().toISOString(),
          }),
          statusCode: 200,
        });
      }

      const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, voidData.orderId));
      for (const item of items) {
        const updatedInv = await tx
          .update(inventory)
          .set({
            stockQty: sql`${inventory.stockQty} + ${item.qty}`,
            updatedAt: new Date(),
          })
          .where(and(eq(inventory.outletId, existing.outletId), eq(inventory.productId, item.productId)))
          .returning();

        const afterQty = updatedInv[0]?.stockQty ?? item.qty;
        await DbService.insertStockMovementTx(tx, {
          outletId: existing.outletId,
          productId: item.productId,
          productName: item.productName,
          beforeQty: afterQty - item.qty,
          deltaQty: item.qty,
          afterQty,
          source: 'POS_VOID',
          referenceId: voidData.orderId,
          actorName: voidData.voidedBy,
          reason: voidData.reason,
        });
      }

      const auditId = `AUD-${randomUUID()}`;
      await tx.insert(idempotencyKeys).values({
        key: `audit-log:${auditId}`,
        endpoint: '/api/admin/audit-logs',
        responseJson: JSON.stringify({
          id: auditId,
          actorId: voidData.voidedBy,
          actorName: voidData.voidedBy,
          action: 'POS_REFUND',
          entityType: 'ORDER',
          entityId: voidData.orderId,
          oldValue: { status: 'COMPLETED', paymentMethod: existing.paymentMethod, totalAmount: existing.totalAmount },
          newValue: {
            status: 'VOIDED',
            reason: voidData.reason,
            refundKey: voidData.refundKey || null,
            gatewayResponse: voidData.refundResponse || null,
          },
          createdAt: new Date().toISOString(),
        }),
        statusCode: 200,
      });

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
        refundKey: voidData.refundKey || null,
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
        orderNumber: `#SMB-${inserted.id.slice(-6).toUpperCase()}`,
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
    actorName?: string;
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

      // Tiket 12: Alur lama potong stok saat PROCESSING/rollback saat CANCELLED dihapus; stok hanya berkurang saat dilunasi di POS

      const updatedRows = await tx
        .update(onlineOrders)
        .set({ status: params.newStatus, updatedAt: new Date() })
        .where(and(eq(onlineOrders.id, order.id), eq(onlineOrders.status, previousStatus)))
        .returning();

      if (updatedRows.length === 0) {
        throw new DomainError('Status pesanan berubah secara bersamaan, silakan muat ulang', 409);
      }

      const auditId = `AUD-${randomUUID()}`;
      await tx.insert(idempotencyKeys).values({
        key: `audit-log:${auditId}`,
        endpoint: '/api/admin/audit-logs',
        responseJson: JSON.stringify({
          id: auditId,
          actorId: params.actorName || 'Admin',
          actorName: params.actorName || 'Admin',
          action: 'ONLINE_ORDER_STATUS_CHANGE',
          entityType: 'online_order',
          entityId: order.id,
          oldValue: { status: previousStatus },
          newValue: { status: params.newStatus },
          reason: `Perubahan status pesanan online (${previousStatus} -> ${params.newStatus})`,
          createdAt: new Date().toISOString(),
        }),
        statusCode: 200,
      });

      const updated = updatedRows[0];
      return {
        id: updated.id,
        orderNumber: `#SMB-${updated.id.slice(-6).toUpperCase()}`,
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
    items?: Array<{ productId: string; qtyDispatched: number }>;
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
      const shippedMap = new Map((params.items || []).map((it) => [it.productId, it.qtyDispatched]));
      const shippedResults: Array<{ productId: string; qtyRequested: number; qtyDispatched: number; qtyReceived: number }> = [];

      for (const item of items) {
        const dispatchQty = shippedMap.has(item.productId)
          ? shippedMap.get(item.productId)!
          : item.qtyRequested;
        if (dispatchQty <= 0) {
          throw new DomainError('Jumlah kirim harus lebih dari 0', 400);
        }

        const updated = await tx
          .update(inventory)
          .set({
            stockQty: sql`${inventory.stockQty} - ${dispatchQty}`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(inventory.outletId, transfer.fromOutletId),
              eq(inventory.productId, item.productId),
              gte(inventory.stockQty, dispatchQty)
            )
          )
          .returning();

        if (updated.length === 0) {
          throw new DomainError(`Stok sumber tidak mencukupi untuk mengirim mutasi ${transfer.id}`, 400);
        }

        await tx
          .update(transferItems)
          .set({ qtyDispatched: dispatchQty })
          .where(eq(transferItems.id, item.id));

        const afterQty = updated[0].stockQty;
        await DbService.insertStockMovementTx(tx, {
          outletId: transfer.fromOutletId,
          productId: item.productId,
          productName: item.productId,
          beforeQty: afterQty + dispatchQty,
          deltaQty: -dispatchQty,
          afterQty,
          source: 'TRANSFER_DISPATCH',
          referenceId: transfer.id,
          actorName: params.dispatchedBy,
          reason: `Kirim mutasi ke ${transfer.toOutletId}`,
        });

        shippedResults.push({
          productId: item.productId,
          qtyRequested: item.qtyRequested,
          qtyDispatched: dispatchQty,
          qtyReceived: 0,
        });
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
        items: shippedResults,
        requestedAt: t.requestedAt.toISOString(),
        dispatchedAt: t.dispatchedAt?.toISOString(),
      };
    });
  }

  static async executeReceiveTransfer(params: {
    id: string;
    receivedBy: string;
    notes?: string;
    allowedOutletId?: string | 'ALL';
    items?: Array<{ productId: string; qtyReceived: number }>;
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
      const recvMap = new Map((params.items || []).map((it) => [it.productId, it.qtyReceived]));
      const resultItems: Array<{
        productId: string;
        qtyRequested: number;
        qtyDispatched: number;
        qtyReceived: number;
        qtyDamaged: number;
      }> = [];

      for (const item of items) {
        const dispatchedQty = item.qtyDispatched ?? item.qtyRequested;
        const receiveQty = recvMap.has(item.productId) ? recvMap.get(item.productId)! : dispatchedQty;
        if (receiveQty < 0 || receiveQty > dispatchedQty) {
          throw new DomainError(
            `Jumlah diterima (${receiveQty}) tidak boleh negatif atau melebihi jumlah kirim (${dispatchedQty})`,
            400
          );
        }
        const damagedQty = Math.max(0, dispatchedQty - receiveQty);

        if (receiveQty > 0) {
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

          const afterQty = updatedInv[0]?.stockQty ?? receiveQty;
          await DbService.insertStockMovementTx(tx, {
            outletId: transfer.toOutletId,
            productId: item.productId,
            productName: item.productId,
            beforeQty: afterQty - receiveQty,
            deltaQty: receiveQty,
            afterQty,
            source: 'TRANSFER_RECEIVE',
            referenceId: transfer.id,
            actorName: params.receivedBy,
            reason: `Terima mutasi dari ${transfer.fromOutletId}`,
          });
        }

        if (damagedQty > 0) {
          await DbService.insertStockMovementTx(tx, {
            outletId: transfer.toOutletId,
            productId: item.productId,
            productName: item.productId,
            beforeQty: 0,
            deltaQty: -damagedQty,
            afterQty: 0,
            source: 'DAMAGED_LOSS',
            referenceId: transfer.id,
            actorName: params.receivedBy,
            reason: params.notes || 'Selisih barang rusak saat pengiriman mutasi',
          });

          const auditId = `AUD-${randomUUID()}`;
          await tx.insert(idempotencyKeys).values({
            key: `audit-log:${auditId}`,
            endpoint: '/api/admin/audit-logs',
            responseJson: JSON.stringify({
              id: auditId,
              actorId: params.receivedBy,
              actorName: params.receivedBy,
              action: 'TRANSFER_DAMAGED_LOSS',
              entityType: 'stock_transfer',
              entityId: transfer.id,
              oldValue: { productId: item.productId, qtyDispatched: dispatchedQty },
              newValue: { productId: item.productId, qtyReceived: receiveQty, qtyDamaged: damagedQty },
              reason: params.notes || 'Barang rusak/susut saat pengiriman mutasi',
              createdAt: new Date().toISOString(),
            }),
            statusCode: 200,
          });
        }

        await tx
          .update(transferItems)
          .set({ qtyReceived: receiveQty })
          .where(eq(transferItems.id, item.id));

        resultItems.push({
          productId: item.productId,
          qtyRequested: item.qtyRequested,
          qtyDispatched: dispatchedQty,
          qtyReceived: receiveQty,
          qtyDamaged: damagedQty,
        });
      }

      const updatedTr = await tx
        .update(stockTransfers)
        .set({
          status: 'RECEIVED',
          receivedBy: params.receivedBy,
          receivedAt: new Date(),
          ...(params.notes ? { notes: `${transfer.notes ? transfer.notes + ' | ' : ''}${params.notes}` } : {}),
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
        items: resultItems,
        requestedAt: t.requestedAt.toISOString(),
        dispatchedAt: t.dispatchedAt?.toISOString(),
        receivedAt: t.receivedAt?.toISOString(),
      };
    });
  }

  static async executeRejectTransfer(params: {
    id: string;
    reason: string;
    rejectedBy: string;
    allowedOutletId?: string | 'ALL';
  }) {
    return await db.transaction(async (tx) => {
      const rows = await tx.select().from(stockTransfers).where(eq(stockTransfers.id, params.id)).limit(1);
      const transfer = rows[0];
      if (!transfer) {
        throw new DomainError('Transfer not found', 404);
      }
      if (params.allowedOutletId && params.allowedOutletId !== 'ALL' && transfer.fromOutletId !== params.allowedOutletId) {
        throw new DomainError('Forbidden: Hanya outlet pengirim atau Owner yang dapat menolak mutasi', 403);
      }
      if (transfer.status !== 'REQUESTED') {
        throw new DomainError('Mutasi hanya dapat ditolak dari status REQUESTED', 400);
      }

      const updatedTr = await tx
        .update(stockTransfers)
        .set({
          status: 'CANCELLED',
          notes: `${transfer.notes ? transfer.notes + ' | ' : ''}Ditolak (${params.rejectedBy}): ${params.reason}`,
        })
        .where(and(eq(stockTransfers.id, transfer.id), eq(stockTransfers.status, 'REQUESTED')))
        .returning();

      if (updatedTr.length === 0) {
        throw new DomainError('Status mutasi berubah secara bersamaan', 409);
      }
      const items = await tx.select().from(transferItems).where(eq(transferItems.transferId, transfer.id));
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
        items,
        requestedAt: t.requestedAt.toISOString(),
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

      await DbService.insertStockMovementTx(tx, {
        outletId: opnameData.outletId,
        productId: opnameData.productId,
        productName: opnameData.productName,
        sku: opnameData.sku,
        beforeQty: previousStock,
        deltaQty: difference,
        afterQty: opnameData.actualStock,
        source: 'STOCK_OPNAME',
        referenceId: opnameData.id,
        actorName: opnameData.adjustedBy,
        reason: opnameData.reason,
      });

      const auditId = `AUD-${randomUUID()}`;
      await tx.insert(idempotencyKeys).values({
        key: `audit-log:${auditId}`,
        endpoint: '/api/admin/audit-logs',
        responseJson: JSON.stringify({
          id: auditId,
          actorId: opnameData.adjustedBy,
          actorName: opnameData.adjustedBy,
          action: 'STOCK_OPNAME',
          entityType: 'inventory',
          entityId: opnameData.productId,
          oldValue: { outletId: opnameData.outletId, stock: previousStock },
          newValue: { outletId: opnameData.outletId, stock: opnameData.actualStock, difference },
          reason: opnameData.reason,
          createdAt: new Date().toISOString(),
        }),
        statusCode: 200,
      });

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
