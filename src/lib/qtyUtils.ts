/**
 * Rounds quantity values to 3 decimal places to prevent floating-point drift
 * (e.g. 64.25 - 64 or 0.1 + 0.2) for bulk kilogram products (BR-02).
 */
export function roundQty3(qty: number): number {
  if (!Number.isFinite(qty)) return 0;
  const rounded = Math.round((qty + Number.EPSILON * Math.sign(qty || 1)) * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function hasAtMost3Decimals(qty: number): boolean {
  if (!Number.isFinite(qty)) return false;
  return Math.abs(qty * 1000 - Math.round(qty * 1000)) < 1e-6;
}

export function calcQtyDifference(actualStock: number, systemStock: number): number {
  return roundQty3(actualStock - systemStock);
}

export function formatQty(qty: number, allowDecimal = false): string {
  if (!Number.isFinite(qty)) return '0';
  if (allowDecimal) {
    return String(roundQty3(qty));
  }
  return String(Math.round(qty));
}

export function formatQtyWithUnit(
  qty: number,
  unit: string,
  allowDecimal = false
): string {
  return `${formatQty(qty, allowDecimal)} ${unit}`.trim();
}

export function validatePhysicalStockInput(
  rawValue: string,
  allowDecimal = false
): { valid: boolean; value: number | null; error?: string } {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return { valid: false, value: null, error: 'Masukkan angka stok fisik riil yang valid (minimal 0).' };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) {
    return { valid: false, value: null, error: 'Masukkan angka stok fisik riil yang valid (minimal 0).' };
  }
  if (!allowDecimal && !Number.isInteger(num)) {
    return {
      valid: false,
      value: null,
      error: 'Stok fisik produk satuan utuh harus berupa bilangan bulat.',
    };
  }
  if (allowDecimal && !hasAtMost3Decimals(num)) {
    return {
      valid: false,
      value: null,
      error: 'Stok fisik produk curah maksimal 3 angka di belakang koma.',
    };
  }
  return {
    valid: true,
    value: allowDecimal ? roundQty3(num) : Math.round(num),
  };
}
