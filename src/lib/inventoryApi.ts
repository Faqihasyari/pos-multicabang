import type { UserRole } from './authStore';
import type { OutletId } from './outletStore';

export type InventoryViewScope =
  | 'ACTIVE_STORE'
  | 'TOKO_1'
  | 'TOKO_2'
  | 'MATRIX'
  | 'STOCK_CARD';

export interface ProductUnitConfig {
  id?: string;
  unitName: string;
  conversionToBase: number;
  sellingPrice: number;
  isDefault?: boolean;
}

export interface InventoryProduct {
  id: string;
  sku: string;
  barcode?: string | null;
  name: string;
  category: string;
  unit: string;
  allowDecimal?: boolean;
  costPrice?: number;
  sellingPrice: number;
  image?: string;
  isActive?: boolean;
  units?: ProductUnitConfig[];
}

export interface InventoryMonitoringRow {
  product: InventoryProduct;
  toko1Stock: number;
  toko2Stock: number;
  minAlertQty: number;
  isToko1Low: boolean;
  isToko2Low: boolean;
}

export interface StockMovementRecord {
  id: string;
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
  createdAt: string;
}

export interface StockOpnameAuditRecord {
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
  createdAt: string;
}

export interface StockOpnamePayload {
  outletId: OutletId;
  productId: string;
  actualStock: number;
  reason: string;
  adjustedBy?: string;
}

export interface StockOpnameResponse {
  success: boolean;
  message?: string;
  error?: string;
  opname?: StockOpnameAuditRecord;
}

export const STOCK_MOVEMENT_SOURCE_LABELS: Record<string, string> = {
  ALL: 'Semua Jenis Mutasi',
  POS_CHECKOUT: 'Penjualan POS',
  POS_VOID: 'Retur / Void POS',
  TRANSFER_DISPATCH: 'Mutasi Keluar (Kirim)',
  TRANSFER_RECEIVE: 'Mutasi Masuk (Terima)',
  DAMAGED_LOSS: 'Barang Rusak / Susut',
  STOCK_OPNAME: 'Stock Opname Fisik',
};

/**
 * Only OWNER may see internal HPP (costPrice) and profit margins (BR-03).
 */
export function canViewInternalHpp(role?: UserRole | null): boolean {
  return role === 'OWNER';
}

/**
 * Matches POST /api/products/upload-image authorization (excludes CASHIER & CUSTOMER).
 */
export function canUploadProductImage(role?: UserRole | null): boolean {
  return role === 'OWNER' || role === 'WAREHOUSE' || role === 'BRANCH_STAFF';
}

/**
 * Matches POST /api/inventory/stock-opname authorization (excludes CASHIER & CUSTOMER).
 */
export function canPerformStockOpname(role?: UserRole | null): boolean {
  return role === 'OWNER' || role === 'WAREHOUSE' || role === 'BRANCH_STAFF';
}

export function filterInventoryMonitoringRows(
  rows: InventoryMonitoringRow[],
  options: {
    search?: string;
    onlyLowStock?: boolean;
    scope: InventoryViewScope;
    targetOutletId: OutletId;
  }
): InventoryMonitoringRow[] {
  const q = (options.search || '').trim().toLowerCase();

  return rows.filter((row) => {
    const matchSearch =
      !q ||
      row.product.name.toLowerCase().includes(q) ||
      row.product.sku.toLowerCase().includes(q) ||
      row.product.category.toLowerCase().includes(q);

    if (!matchSearch) return false;
    if (!options.onlyLowStock) return true;

    if (options.scope === 'TOKO_1') return row.isToko1Low;
    if (options.scope === 'TOKO_2') return row.isToko2Low;
    if (options.scope === 'MATRIX') return row.isToko1Low || row.isToko2Low;
    return options.targetOutletId === 'toko-1' ? row.isToko1Low : row.isToko2Low;
  });
}

export function filterStockMovements(
  movements: StockMovementRecord[],
  options: {
    outletId?: string;
    productId?: string;
    source?: string;
    date?: string;
    search?: string;
  }
): StockMovementRecord[] {
  const q = (options.search || '').trim().toLowerCase();

  return movements.filter((m) => {
    if (options.outletId && options.outletId !== 'ALL' && m.outletId !== options.outletId) {
      return false;
    }
    if (options.productId && options.productId !== 'ALL' && m.productId !== options.productId) {
      return false;
    }
    if (options.source && options.source !== 'ALL' && m.source !== options.source) {
      return false;
    }
    if (options.date && String(m.createdAt).slice(0, 10) !== options.date) {
      return false;
    }
    if (q) {
      const haystack = [
        m.productName,
        m.sku || '',
        m.referenceId,
        m.actorName,
        m.reason || '',
        m.source,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export async function fetchInventoryMonitoring(
  signal?: AbortSignal
): Promise<InventoryMonitoringRow[]> {
  const res = await fetch('/api/inventory/monitoring', {
    credentials: 'include',
    signal,
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

export async function fetchAdminCategories(signal?: AbortSignal): Promise<string[]> {
  const res = await fetch('/api/admin/categories', {
    credentials: 'include',
    signal,
  });
  if (!res.ok) return [];
  const cats = await res.json();
  return Array.isArray(cats) ? cats.map((c: any) => String(c.name)) : [];
}

export async function fetchStockMovements(
  params?: { outletId?: string; productId?: string },
  signal?: AbortSignal
): Promise<StockMovementRecord[]> {
  const qs = new URLSearchParams();
  if (params?.outletId && params.outletId !== 'ALL') {
    qs.set('outletId', params.outletId);
  }
  if (params?.productId && params.productId !== 'ALL') {
    qs.set('productId', params.productId);
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const res = await fetch(`/api/inventory/movements${suffix}`, {
    credentials: 'include',
    signal,
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const rows = await res.json();
  return Array.isArray(rows) ? rows : [];
}

export async function fetchStockOpnameAudit(
  outletId?: string,
  signal?: AbortSignal
): Promise<StockOpnameAuditRecord[]> {
  const qs = outletId && outletId !== 'ALL' ? `?outletId=${encodeURIComponent(outletId)}` : '';
  const res = await fetch(`/api/inventory/stock-opname/audit${qs}`, {
    credentials: 'include',
    signal,
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

export async function submitStockOpname(
  payload: StockOpnamePayload
): Promise<StockOpnameResponse> {
  const res = await fetch('/api/inventory/stock-opname', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    return {
      success: false,
      error: data?.error || `Gagal menyimpan penyesuaian stok (HTTP ${res.status}).`,
    };
  }
  return data;
}
