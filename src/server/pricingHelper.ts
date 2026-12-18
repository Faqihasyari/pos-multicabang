import { DomainError } from '../db/service.js';

export interface ProductUnitConfig {
  id?: string;
  unitName: string;
  conversionToBase: number;
  sellingPrice: number;
  isDefault?: boolean;
}

export interface ProductCatalogRecord {
  id: string;
  name: string;
  unit?: string;
  allowDecimal?: boolean;
  sellingPrice: number;
  costPrice?: number;
  isActive?: boolean;
  units?: ProductUnitConfig[];
}

export function roundQty3(qty: number): number {
  return Math.round(qty * 1000) / 1000;
}

export function hasAtMost3Decimals(qty: number): boolean {
  return Math.abs(qty * 1000 - Math.round(qty * 1000)) < 1e-6;
}

export function resolveProductLineItem(
  product: ProductCatalogRecord,
  requested: { productId: string; qty: number; unitName?: string; unitId?: string }
) {
  const qty = requested.qty;
  if (typeof qty !== 'number' || !Number.isFinite(qty) || qty <= 0) {
    throw new DomainError(`Qty untuk "${product.name}" harus berupa angka positif`, 400);
  }

  if (!hasAtMost3Decimals(qty)) {
    throw new DomainError(`Qty curah untuk "${product.name}" maksimal 3 angka di belakang koma`, 400);
  }

  const units = product.units || [];
  let selectedUnit: ProductUnitConfig | undefined;

  if (requested.unitId || requested.unitName) {
    selectedUnit = units.find(
      (u) =>
        (requested.unitId && u.id === requested.unitId) ||
        (requested.unitName && u.unitName.toLowerCase() === requested.unitName.toLowerCase())
    );
    const matchesBaseUnit =
      requested.unitName &&
      product.unit &&
      requested.unitName.toLowerCase() === product.unit.toLowerCase();

    if (!selectedUnit && !matchesBaseUnit) {
      throw new DomainError(`Satuan "${requested.unitName || requested.unitId}" tidak valid untuk "${product.name}"`, 400);
    }
  } else {
    selectedUnit = units.find((u) => u.isDefault) || undefined;
  }

  const conversionToBase = selectedUnit ? Number(selectedUnit.conversionToBase) : 1;
  const unitName = selectedUnit ? selectedUnit.unitName : product.unit || 'PCS';
  const unitPrice = selectedUnit ? Math.round(selectedUnit.sellingPrice) : Math.round(product.sellingPrice);

  const isBulkBaseDecimalAllowed = Boolean(product.allowDecimal) && conversionToBase === 1;
  if (!isBulkBaseDecimalAllowed && !Number.isInteger(qty)) {
    throw new DomainError(
      `Produk "${product.name}" (${unitName}) hanya dapat dibeli dalam jumlah bilangan bulat`,
      400
    );
  }

  const normalizedQty = roundQty3(qty);
  const baseQtyDeducted = roundQty3(normalizedQty * conversionToBase);
  const subtotal = Math.round(normalizedQty * unitPrice);

  return {
    productId: product.id,
    productName: product.name,
    qty: normalizedQty,
    unitName,
    conversionToBase,
    baseQtyDeducted,
    unitPrice,
    subtotal,
  };
}
