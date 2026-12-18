export interface SalesTrendPoint {
  day: string;
  dateKey: string;
  toko1: number;
  toko2: number;
  offline: number;
  online: number;
  total: number;
}

export interface FinancialReportFilters {
  outletId?: string;
  startDate?: string;
  endDate?: string;
  paymentMethod?: string;
}

const DAY_NAMES_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

function toDateKey(raw: unknown): string {
  if (!raw) return '';
  if (raw instanceof Date) return raw.toISOString().slice(0, 10);
  return String(raw).slice(0, 10);
}

function inDateRange(raw: unknown, startDate?: string, endDate?: string): boolean {
  if (!startDate && !endDate) return true;
  const key = toDateKey(raw);
  if (!key) return false;
  if (startDate && key < startDate) return false;
  if (endDate && key > endDate) return false;
  return true;
}

function normalizePaymentFilter(paymentMethod?: string): 'ALL' | 'CASH' | 'QRIS_MIDTRANS' {
  const upper = (paymentMethod || 'ALL').trim().toUpperCase();
  if (upper === 'CASH') return 'CASH';
  if (upper === 'QRIS' || upper === 'QRIS_MIDTRANS') return 'QRIS_MIDTRANS';
  return 'ALL';
}

export function buildSalesTrend7Days(
  orders: any[],
  onlineOrders: any[],
  outletId = 'ALL',
  paymentMethod = 'ALL'
): SalesTrendPoint[] {
  const now = new Date();
  const buckets: SalesTrendPoint[] = [];
  const byDate = new Map<string, SalesTrendPoint>();
  const normalizedMethod = normalizePaymentFilter(paymentMethod);

  for (let offset = 6; offset >= 0; offset--) {
    const d = new Date(now);
    d.setDate(now.getDate() - offset);
    const dateKey = d.toISOString().slice(0, 10);
    const dayLabel = offset === 0 ? `${DAY_NAMES_ID[d.getDay()]} (Hari Ini)` : DAY_NAMES_ID[d.getDay()];
    const point: SalesTrendPoint = {
      day: dayLabel,
      dateKey,
      toko1: 0,
      toko2: 0,
      offline: 0,
      online: 0,
      total: 0,
    };
    buckets.push(point);
    byDate.set(dateKey, point);
  }

  const validPos = orders.filter(
    (o) =>
      o.status !== 'VOIDED' &&
      (outletId === 'ALL' || o.outletId === outletId) &&
      (normalizedMethod === 'ALL' || (o.paymentMethod || 'CASH').toUpperCase() === normalizedMethod)
  );
  const validOnline =
    normalizedMethod === 'ALL'
      ? onlineOrders.filter(
          (o) =>
            (o.status === 'COMPLETED' || o.status === 'READY' || o.status === 'PROCESSING') &&
            (outletId === 'ALL' || o.outletId === outletId)
        )
      : [];

  for (const o of validPos) {
    const key = toDateKey(o.createdAt);
    const bucket = byDate.get(key);
    if (!bucket) continue;
    const amt = Number(o.totalAmount) || 0;
    bucket.offline += amt;
    bucket.total += amt;
    if (o.outletId === 'toko-1') bucket.toko1 += amt;
    else if (o.outletId === 'toko-2') bucket.toko2 += amt;
  }

  for (const o of validOnline) {
    const key = toDateKey(o.createdAt);
    const bucket = byDate.get(key);
    if (!bucket) continue;
    const amt = Number(o.totalAmount) || 0;
    bucket.online += amt;
    bucket.total += amt;
    if (o.outletId === 'toko-1') bucket.toko1 += amt;
    else if (o.outletId === 'toko-2') bucket.toko2 += amt;
  }

  return buckets;
}

export function buildFinancialReport(
  orders: any[],
  onlineOrders: any[],
  products: any[],
  outletOrFilters: string | FinancialReportFilters = 'ALL'
) {
  const filters: FinancialReportFilters =
    typeof outletOrFilters === 'string' ? { outletId: outletOrFilters } : outletOrFilters;

  const outletId = filters.outletId || 'ALL';
  const startDate = filters.startDate?.trim() || undefined;
  const endDate = filters.endDate?.trim() || undefined;
  const paymentFilter = normalizePaymentFilter(filters.paymentMethod);

  const validPosOrders = orders.filter((o) => o.status !== 'VOIDED');
  const filteredOrders = validPosOrders.filter((o) => {
    if (outletId !== 'ALL' && o.outletId !== outletId) return false;
    if (!inDateRange(o.createdAt, startDate, endDate)) return false;
    if (paymentFilter !== 'ALL' && String(o.paymentMethod || 'CASH').toUpperCase() !== paymentFilter) {
      return false;
    }
    return true;
  });

  const validOnline = onlineOrders.filter(
    (o) => o.status === 'COMPLETED' || o.status === 'READY' || o.status === 'PROCESSING'
  );
  const filteredOnline =
    paymentFilter === 'ALL'
      ? validOnline.filter((o) => {
          if (outletId !== 'ALL' && o.outletId !== outletId) return false;
          if (!inDateRange(o.createdAt, startDate, endDate)) return false;
          return true;
        })
      : [];

  let grossRevenue = 0;
  let totalCost = 0;
  let totalItemsSold = 0;
  let cashCount = 0;
  let cashRevenue = 0;
  let qrisCount = 0;
  let qrisRevenue = 0;
  let onlineCount = 0;
  let onlineRevenue = 0;

  const productSalesMap: Record<
    string,
    { productId: string; sku: string; name: string; category: string; qty: number; revenue: number; cost: number }
  > = {};

  const accumulate = (list: any[]) => {
    list.forEach((o) => {
      grossRevenue += Number(o.totalAmount) || 0;
      o.items?.forEach((it: any) => {
        const displayQty = Number(it.qty) || 0;
        const baseQty = Number(it.baseQtyDeducted ?? it.qty) || 0;
        totalItemsSold += displayQty;
        const prod = products.find((p) => p.id === it.productId);
        const unitCost = Number(it.costPriceSnapshot ?? prod?.costPrice ?? 0);
        const cost = Math.round(unitCost * baseQty);
        totalCost += cost;

        if (!productSalesMap[it.productId]) {
          productSalesMap[it.productId] = {
            productId: it.productId,
            sku: prod?.sku || it.productId,
            name: it.productName || prod?.name || it.productId,
            category: prod?.category || 'Sembako',
            qty: 0,
            revenue: 0,
            cost: 0,
          };
        }
        productSalesMap[it.productId].qty += displayQty;
        productSalesMap[it.productId].revenue += Number(it.subtotal) || 0;
        productSalesMap[it.productId].cost += cost;
      });
    });
  };

  for (const o of filteredOrders) {
    const method = String(o.paymentMethod || 'CASH').toUpperCase();
    const amt = Number(o.totalAmount) || 0;
    if (method === 'QRIS_MIDTRANS') {
      qrisCount += 1;
      qrisRevenue += amt;
    } else {
      cashCount += 1;
      cashRevenue += amt;
    }
  }
  for (const o of filteredOnline) {
    onlineCount += 1;
    onlineRevenue += Number(o.totalAmount) || 0;
  }

  accumulate(filteredOrders);
  accumulate(filteredOnline);

  const grossProfit = grossRevenue - totalCost;
  const grossMarginPct = Number(grossRevenue > 0 ? ((grossProfit / grossRevenue) * 100).toFixed(1) : '0');

  const productBreakdown = Object.values(productSalesMap)
    .sort((a, b) => b.revenue - a.revenue)
    .map((p) => {
      const profit = p.revenue - p.cost;
      const marginPercent = Number(p.revenue > 0 ? ((profit / p.revenue) * 100).toFixed(1) : '0');
      return {
        productId: p.productId,
        sku: p.sku,
        name: p.name,
        category: p.category,
        unitsSold: Number(p.qty.toFixed(3)),
        totalRevenue: p.revenue,
        totalCost: p.cost,
        grossProfit: profit,
        marginPercent,
      };
    });

  const topProducts = [...productBreakdown]
    .sort((a, b) => b.unitsSold - a.unitsSold || b.totalRevenue - a.totalRevenue)
    .slice(0, 5)
    .map((p) => ({
      productId: p.productId,
      sku: p.sku,
      name: p.name,
      qty: p.unitsSold,
      revenue: p.totalRevenue,
      cost: p.totalCost,
      profit: p.grossProfit,
      margin: String(p.marginPercent),
    }));

  return {
    outletId,
    filters: {
      outletId,
      startDate: startDate || null,
      endDate: endDate || null,
      paymentMethod: paymentFilter,
    },
    grossRevenue,
    totalRevenue: grossRevenue,
    totalCost,
    grossProfit,
    grossMarginPct,
    grossMarginPercent: grossMarginPct,
    totalTransactions: filteredOrders.length + filteredOnline.length,
    totalItemsSold: Number(totalItemsSold.toFixed(3)),
    paymentBreakdown: {
      cashCount,
      cashRevenue,
      qrisCount,
      qrisRevenue,
      onlineCount,
      onlineRevenue,
    },
    topProducts,
    productBreakdown,
    salesTrend: buildSalesTrend7Days(filteredOrders, filteredOnline, outletId, paymentFilter),
    allOrders: filteredOrders,
  };
}

export function buildFinancialReportCsv(report: ReturnType<typeof buildFinancialReport>): string {
  const header = 'SKU,Nama Produk,Kategori,Volume Terjual,Total Omzet,Total HPP,Laba Kotor,Margin (%)';
  const lines = report.productBreakdown.map((p) => {
    const safeName = `"${String(p.name || '').replace(/"/g, '""')}"`;
    const safeCat = `"${String(p.category || '').replace(/"/g, '""')}"`;
    return `${p.sku},${safeName},${safeCat},${p.unitsSold},${p.totalRevenue},${p.totalCost},${p.grossProfit},${p.marginPercent}%`;
  });
  const summary = [
    '',
    `RINGKASAN,"Outlet: ${report.outletId}","Metode: ${report.filters?.paymentMethod || 'ALL'}","Transaksi: ${report.totalTransactions}",${report.totalRevenue},${report.totalCost},${report.grossProfit},${report.grossMarginPercent}%`,
  ];
  return [header, ...lines, ...summary].join('\n');
}
