import type { UserRole } from './authStore';
import { canViewInternalHpp } from './inventoryApi';
import type { SalesTrendPoint } from '@/components/dashboard/SalesTrendChart';

export type ReportPaymentFilter = 'ALL' | 'CASH' | 'QRIS_MIDTRANS';

export interface ProductProfitReport {
  productId: string;
  sku: string;
  name: string;
  category: string;
  unitsSold: number;
  totalRevenue: number;
  totalCost?: number;
  grossProfit?: number;
  marginPercent?: number;
}

export interface TopProductSummary {
  productId: string;
  sku: string;
  name: string;
  qty: number;
  revenue: number;
  cost?: number;
  profit?: number;
  margin?: string;
}

export interface FinancialReportData {
  totalRevenue: number;
  totalCost?: number;
  grossProfit?: number;
  grossMarginPercent?: number;
  totalTransactions?: number;
  totalItemsSold?: number;
  paymentBreakdown?: {
    cashCount: number;
    cashRevenue: number;
    qrisCount: number;
    qrisRevenue: number;
    onlineCount: number;
    onlineRevenue: number;
  };
  topProducts?: TopProductSummary[];
  productBreakdown: ProductProfitReport[];
  salesTrend?: SalesTrendPoint[];
}

export interface FinancialReportQuery {
  outletId?: string;
  startDate?: string;
  endDate?: string;
  paymentMethod?: ReportPaymentFilter;
}

export interface AuditLogRecord {
  id: string;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string;
  oldValue?: unknown;
  newValue?: unknown;
  reason?: string;
  createdAt: string;
}

export function buildFinancialReportQueryString(
  filters: FinancialReportQuery
): string {
  const params = new URLSearchParams();
  if (filters.outletId && filters.outletId !== 'ALL') {
    params.set('outletId', filters.outletId);
  }
  if (filters.startDate) {
    params.set('startDate', filters.startDate);
  }
  if (filters.endDate) {
    params.set('endDate', filters.endDate);
  }
  if (filters.paymentMethod && filters.paymentMethod !== 'ALL') {
    params.set('paymentMethod', filters.paymentMethod);
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

/**
 * Ensures HPP (totalCost), grossProfit, and margin fields are never exposed in UI state
 * for non-OWNER roles (BR-03), even before backend strips those fields.
 */
export function sanitizeReportForRole(
  report: FinancialReportData,
  role?: UserRole | null
): FinancialReportData {
  if (canViewInternalHpp(role)) {
    return report;
  }

  return {
    ...report,
    totalCost: undefined,
    grossProfit: undefined,
    grossMarginPercent: undefined,
    topProducts: report.topProducts?.map(({ cost: _c, profit: _p, margin: _m, ...rest }) => rest),
    productBreakdown: (report.productBreakdown || []).map(
      ({ totalCost: _tc, grossProfit: _gp, marginPercent: _mp, ...rest }) => rest
    ),
  };
}

export async function fetchFinancialReport(
  filters: FinancialReportQuery,
  signal?: AbortSignal
): Promise<FinancialReportData> {
  const qs = buildFinancialReportQueryString(filters);
  const res = await fetch(`/api/analytics/financial-report${qs}`, {
    credentials: 'include',
    signal,
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return (await res.json()) as FinancialReportData;
}

export async function exportFinancialReportCsv(
  filters: FinancialReportQuery,
  signal?: AbortSignal
): Promise<string> {
  const qs = buildFinancialReportQueryString(filters);
  const res = await fetch(`/api/reports/financial/export${qs}`, {
    credentials: 'include',
    signal,
  });
  if (!res.ok) {
    throw new Error(`Export gagal (HTTP ${res.status})`);
  }
  return await res.text();
}

export async function fetchAuditLogs(
  action = 'ALL',
  signal?: AbortSignal
): Promise<AuditLogRecord[]> {
  const qs = action && action !== 'ALL' ? `?action=${encodeURIComponent(action)}` : '';
  const res = await fetch(`/api/admin/audit-logs${qs}`, {
    credentials: 'include',
    signal,
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const rows = await res.json();
  return Array.isArray(rows) ? rows : [];
}
