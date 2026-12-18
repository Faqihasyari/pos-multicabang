import { createFileRoute } from "@tanstack/react-router";
import { useState, useEffect, useMemo } from "react";
import {
  Download,
  Building2,
  Store,
  Layers,
  AlertTriangle,
  RefreshCw,
  Calendar,
  CreditCard,
  ShieldAlert,
  TrendingUp,
  Banknote,
  QrCode,
  ShoppingBag,
} from "lucide-react";
import { DashboardLayout } from "@/components/layout/dashboard-layout";
import { StatsCards, StatItem } from "@/components/dashboard/stats-cards";
import { BagTable, ColumnDef, TableRow } from "@/components/dashboard/bag-table";
import { SalesTrendChart, SalesTrendPoint } from "@/components/dashboard/SalesTrendChart";
import { authStore } from "@/lib/authStore";

export const Route = createFileRoute("/reports")({
  component: ReportsPage,
});

interface ProductProfitReport {
  productId: string;
  sku: string;
  name: string;
  category: string;
  unitsSold: number;
  totalRevenue: number;
  totalCost: number;
  grossProfit: number;
  marginPercent: number;
}

interface TopProductSummary {
  productId: string;
  sku: string;
  name: string;
  qty: number;
  revenue: number;
  cost: number;
  profit: number;
  margin: string;
}

interface FinancialReportData {
  totalRevenue: number;
  totalCost: number;
  grossProfit: number;
  grossMarginPercent: number;
  totalTransactions?: number;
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

interface AuditLogRecord {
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

const AUDIT_ACTION_LABELS: Record<string, string> = {
  ALL: "Semua Aktivitas",
  PRICE_HPP_CHANGE: "Perubahan Harga / HPP",
  STOCK_OPNAME: "Stock Opname",
  TRANSFER_DAMAGED_LOSS: "Selisih Barang Rusak",
  POS_REFUND: "Retur & Refund POS",
  ONLINE_ORDER_STATUS_CHANGE: "Status Pesanan Online",
};

function ReportsPage() {
  const [currentUser, setCurrentUser] = useState(() => authStore.getUser());
  const isOwner = currentUser?.role === "OWNER" || currentUser?.outletId === "ALL";
  const lockedOutlet =
    currentUser?.outletId === "toko-1" || currentUser?.outletId === "toko-2"
      ? currentUser.outletId
      : null;

  const [activeTab, setActiveTab] = useState<"SALES" | "AUDIT">("SALES");
  const [data, setData] = useState<FinancialReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [outletFilter, setOutletFilter] = useState<string>(() => lockedOutlet || "ALL");
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const [paymentMethod, setPaymentMethod] = useState<"ALL" | "CASH" | "QRIS_MIDTRANS">("ALL");

  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditAction, setAuditAction] = useState<string>("ALL");

  useEffect(() => {
    const unsub = authStore.subscribe((u) => {
      setCurrentUser(u);
      if (u?.outletId === "toko-1" || u?.outletId === "toko-2") {
        setOutletFilter(u.outletId);
      } else if (u?.outletId === "ALL") {
        setOutletFilter("ALL");
      }
    });
    return unsub;
  }, []);

  const effectiveOutlet =
    currentUser?.outletId === "toko-1" || currentUser?.outletId === "toko-2"
      ? currentUser.outletId
      : outletFilter;

  const buildFilterQuery = () => {
    const params = new URLSearchParams();
    if (effectiveOutlet && effectiveOutlet !== "ALL") params.set("outletId", effectiveOutlet);
    if (startDate) params.set("startDate", startDate);
    if (endDate) params.set("endDate", endDate);
    if (paymentMethod !== "ALL") params.set("paymentMethod", paymentMethod);
    const qs = params.toString();
    return qs ? `?${qs}` : "";
  };

  const loadReport = () => {
    if (!currentUser) return;
    setLoading(true);
    setError(null);

    fetch(`/api/analytics/financial-report${buildFilterQuery()}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((d) => {
        setData(d);
        setLoading(false);
      })
      .catch(() => {
        setError("Gagal memuat laporan keuangan dari server. Silakan coba lagi.");
        setLoading(false);
      });
  };

  const loadAuditLogs = () => {
    if (!isOwner) return;
    setAuditLoading(true);
    setAuditError(null);
    const qs = auditAction !== "ALL" ? `?action=${encodeURIComponent(auditAction)}` : "";
    fetch(`/api/admin/audit-logs${qs}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((rows) => {
        setAuditLogs(Array.isArray(rows) ? rows : []);
        setAuditLoading(false);
      })
      .catch(() => {
        setAuditError("Gagal memuat log audit sistem.");
        setAuditLoading(false);
      });
  };

  useEffect(() => {
    if (!currentUser) return;
    loadReport();
  }, [outletFilter, startDate, endDate, paymentMethod, currentUser]);

  useEffect(() => {
    if (!currentUser || !isOwner || activeTab !== "AUDIT") return;
    loadAuditLogs();
  }, [activeTab, auditAction, currentUser, isOwner]);

  const handleExportCsv = async () => {
    try {
      const res = await fetch(`/api/reports/financial/export${buildFilterQuery()}`);
      if (!res.ok) throw new Error("Export gagal");
      const csv = await res.text();
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `laporan-penjualan-${effectiveOutlet.toLowerCase()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError("Gagal mengekspor CSV laporan penjualan.");
    }
  };

  const stats: StatItem[] = useMemo(() => {
    if (error && !data) {
      return [
        { label: "Total Omzet Penjualan", value: "-", delta: "Gagal muat" },
        { label: "Beban Pokok Penjualan (HPP)", value: "-", delta: "Gagal muat" },
        { label: "Laba Kotor (Gross Profit)", value: "-", delta: "Gagal muat" },
        { label: "Rata-rata Margin Laba", value: "-", delta: "Gagal muat" },
      ];
    }
    if (!data) {
      return [
        { label: "Total Omzet Penjualan", value: "Memuat...", delta: "0%" },
        { label: "Beban Pokok Penjualan (HPP)", value: "Memuat...", delta: "0%" },
        { label: "Laba Kotor (Gross Profit)", value: "Memuat...", delta: "0%" },
        { label: "Rata-rata Margin Laba", value: "Memuat...", delta: "0%" },
      ];
    }
    return [
      {
        label: "Total Omzet Penjualan",
        value: `Rp ${data.totalRevenue.toLocaleString("id-ID")}`,
        delta: `${data.totalTransactions ?? 0} transaksi`,
      },
      {
        label: "Beban Pokok Penjualan (HPP)",
        value: `Rp ${data.totalCost.toLocaleString("id-ID")}`,
        delta: "Biaya Pokok",
      },
      {
        label: "Laba Kotor (Gross Profit)",
        value: `Rp ${data.grossProfit.toLocaleString("id-ID")}`,
        delta: "Omzet - HPP",
      },
      {
        label: "Rata-rata Margin Laba",
        value: `${data.grossMarginPercent}%`,
        delta: data.grossMarginPercent >= 15 ? "Margin Sehat" : "Margin Tipis",
      },
    ];
  }, [data, error]);

  const columns: ColumnDef[] = useMemo(
    () => [
      { key: "sku", label: "SKU" },
      { key: "name", label: "Nama Produk Sembako" },
      { key: "category", label: "Kategori" },
      { key: "unitsSold", label: "Volume Terjual", numeric: true },
      { key: "revenue", label: "Total Omzet" },
      { key: "cost", label: "Total HPP" },
      { key: "profit", label: "Laba Kotor" },
      { key: "margin", label: "Margin" },
    ],
    [],
  );

  const rows: TableRow[] = useMemo(() => {
    if (!data?.productBreakdown) return [];
    return data.productBreakdown.map((p) => ({
      id: p.productId,
      status: p.marginPercent >= 20 ? "HIGH MARGIN" : "NORMAL",
      cells: {
        sku: p.sku,
        name: p.name,
        category: p.category,
        unitsSold: `${p.unitsSold} unit`,
        revenue: `Rp ${p.totalRevenue.toLocaleString("id-ID")}`,
        cost: `Rp ${p.totalCost.toLocaleString("id-ID")}`,
        profit: `Rp ${p.grossProfit.toLocaleString("id-ID")}`,
        margin: `${p.marginPercent}%`,
      },
    }));
  }, [data]);

  return (
    <DashboardLayout title="Analitik, Laporan Penjualan & Log Audit">
      {error && (
        <div className="mx-6 mt-5 p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 flex items-center justify-between gap-3 text-xs text-rose-800 dark:text-rose-300">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle size={15} className="shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={loadReport}
            className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <RefreshCw size={12} />
            <span>Muat Ulang</span>
          </button>
        </div>
      )}

      {/* Tab Switcher (Laporan Penjualan vs Log Audit untuk OWNER) */}
      <div className="px-6 pt-5 flex items-center justify-between flex-wrap gap-3">
        <div className="inline-flex rounded-xl border border-gray-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-1">
          <button
            type="button"
            onClick={() => setActiveTab("SALES")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              activeTab === "SALES"
                ? "bg-gray-900 text-white dark:bg-neutral-100 dark:text-neutral-900"
                : "text-gray-600 dark:text-neutral-400 hover:text-gray-900"
            }`}
          >
            Laporan Penjualan &amp; Laba-Rugi
          </button>
          {isOwner && (
            <button
              type="button"
              onClick={() => setActiveTab("AUDIT")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                activeTab === "AUDIT"
                  ? "bg-gray-900 text-white dark:bg-neutral-100 dark:text-neutral-900"
                  : "text-gray-600 dark:text-neutral-400 hover:text-gray-900"
              }`}
            >
              <ShieldAlert size={13} />
              <span>Log Audit Sistem</span>
            </button>
          )}
        </div>
      </div>

      {activeTab === "AUDIT" && isOwner ? (
        <div className="p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {Object.entries(AUDIT_ACTION_LABELS).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setAuditAction(key)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-all ${
                    auditAction === key
                      ? "bg-gray-900 text-white dark:bg-neutral-100 dark:text-neutral-900"
                      : "bg-white dark:bg-neutral-900 border border-gray-200 dark:border-neutral-800 text-gray-600 dark:text-neutral-300"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={loadAuditLogs}
              className="px-3 py-1.5 rounded-xl border border-gray-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-gray-700 dark:text-neutral-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={12} />
              <span>Muat Ulang Log</span>
            </button>
          </div>

          {auditError && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
              {auditError}
            </div>
          )}

          {auditLoading ? (
            <div className="space-y-2">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-16 rounded-xl bg-zinc-100 dark:bg-zinc-900 motion-safe:animate-pulse" />
              ))}
            </div>
          ) : auditLogs.length === 0 ? (
            <div className="rounded-2xl border border-gray-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-8 text-center text-xs text-gray-500">
              Belum ada catatan log audit untuk kategori ini.
            </div>
          ) : (
            <div className="space-y-2">
              {auditLogs.map((log) => (
                <div
                  key={log.id}
                  className="rounded-2xl border border-gray-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 text-xs space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold font-mono bg-blue-500/10 text-blue-700 dark:text-blue-300">
                        {log.action}
                      </span>
                      <span className="font-bold text-gray-900 dark:text-neutral-100">
                        {log.actorName}
                      </span>
                      <span className="text-gray-400 font-mono text-[10px]">
                        • {log.entityType} #{log.entityId}
                      </span>
                    </div>
                    <span className="text-[10px] text-gray-400 font-mono">
                      {new Date(log.createdAt).toLocaleString("id-ID")}
                    </span>
                  </div>
                  {log.reason && <p className="text-gray-700 dark:text-neutral-300">Catatan: {log.reason}</p>}
                  {(log.oldValue !== undefined || log.newValue !== undefined) && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1 font-mono text-[10px]">
                      <div className="rounded-lg bg-gray-50 dark:bg-neutral-800/80 p-2 overflow-x-auto text-gray-800 dark:text-neutral-200">
                        <span className="text-gray-500 dark:text-neutral-400 block mb-0.5">Nilai Lama</span>
                        {JSON.stringify(log.oldValue ?? "-")}
                      </div>
                      <div className="rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 p-2 overflow-x-auto text-gray-800 dark:text-neutral-100">
                        <span className="text-emerald-700 dark:text-emerald-400 block mb-0.5">Nilai Baru</span>
                        {JSON.stringify(log.newValue ?? "-")}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* KPI Cards */}
          <StatsCards stats={stats} />

          {/* Multi-Axis Filters: Outlet, Tanggal, Metode Pembayaran & CSV Export */}
          <div className="px-6 pt-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-4 dark:border-neutral-800">
              <div className="flex flex-wrap items-center gap-2">
                {isOwner ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setOutletFilter("ALL")}
                      className={`flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                        outletFilter === "ALL"
                          ? "bg-gray-900 text-white dark:bg-neutral-100 dark:text-neutral-900 shadow-2xs"
                          : "text-gray-600 hover:bg-gray-100 dark:text-neutral-400 dark:hover:bg-neutral-800"
                      }`}
                    >
                      <Layers size={13} />
                      Konsolidasi Semua Cabang
                    </button>
                    <button
                      type="button"
                      onClick={() => setOutletFilter("toko-1")}
                      className={`flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                        outletFilter === "toko-1"
                          ? "bg-blue-600 text-white dark:bg-blue-500 dark:text-white shadow-2xs"
                          : "text-gray-600 hover:bg-gray-100 dark:text-neutral-400 dark:hover:bg-neutral-800"
                      }`}
                    >
                      <Building2 size={13} />
                      Toko 1 (Pusat &amp; Gudang)
                    </button>
                    <button
                      type="button"
                      onClick={() => setOutletFilter("toko-2")}
                      className={`flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                        outletFilter === "toko-2"
                          ? "bg-emerald-700 text-white dark:bg-emerald-600 dark:text-white shadow-2xs"
                          : "text-gray-600 hover:bg-gray-100 dark:text-neutral-400 dark:hover:bg-neutral-800"
                      }`}
                    >
                      <Store size={13} />
                      Toko 2 (Cabang Satelit)
                    </button>
                  </>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 dark:border-neutral-800 bg-gray-50 dark:bg-neutral-900 px-3.5 py-1.5 text-xs font-bold text-gray-800 dark:text-neutral-200">
                    {lockedOutlet === "toko-1" ? (
                      <Building2 size={13} className="text-blue-600" />
                    ) : (
                      <Store size={13} className="text-emerald-600" />
                    )}
                    <span>
                      Laporan Khusus: {lockedOutlet === "toko-1" ? "Toko 1 (Pusat & Gudang)" : "Toko 2 (Cabang Satelit)"}
                    </span>
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={handleExportCsv}
                disabled={!data}
                className="flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:bg-neutral-800 shadow-2xs cursor-pointer disabled:opacity-50"
              >
                <Download size={13} />
                Export Laporan CSV
              </button>
            </div>

            {/* Filter Tanggal & Metode Pembayaran */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1 text-gray-500 font-semibold">
                  <Calendar size={13} />
                  <span>Periode:</span>
                </span>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="rounded-xl border border-gray-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 px-2.5 py-1 text-xs"
                  aria-label="Tanggal Mulai"
                />
                <span className="text-gray-400">s/d</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="rounded-xl border border-gray-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 px-2.5 py-1 text-xs"
                  aria-label="Tanggal Selesai"
                />
                {(startDate || endDate) && (
                  <button
                    type="button"
                    onClick={() => {
                      setStartDate("");
                      setEndDate("");
                    }}
                    className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer"
                  >
                    Reset Tanggal
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="inline-flex items-center gap-1 text-gray-500 font-semibold mr-1">
                  <CreditCard size={13} />
                  <span>Metode:</span>
                </span>
                {(
                  [
                    { id: "ALL", label: "Semua" },
                    { id: "CASH", label: "Tunai (CASH)" },
                    { id: "QRIS_MIDTRANS", label: "QRIS Midtrans" },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setPaymentMethod(m.id)}
                    className={`rounded-xl px-3 py-1 text-xs font-semibold cursor-pointer transition-colors ${
                      paymentMethod === m.id
                        ? "bg-emerald-600 text-white"
                        : "bg-white dark:bg-neutral-900 border border-gray-200 dark:border-neutral-800 text-gray-600 dark:text-neutral-300"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Payment Split & Produk Terlaris */}
          {data && (
            <div className="px-6 pt-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
              {data.paymentBreakdown && (
                <div className="lg:col-span-5 rounded-2xl border border-gray-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 space-y-2.5">
                  <h3 className="text-xs font-bold text-gray-900 dark:text-neutral-100">
                    Rincian Kanal &amp; Metode Pembayaran
                  </h3>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div className="rounded-xl bg-gray-50 dark:bg-neutral-800/60 p-2.5 space-y-1">
                      <span className="inline-flex items-center gap-1 text-[10px] text-gray-500 font-semibold">
                        <Banknote size={11} /> Tunai
                      </span>
                      <div className="font-mono font-bold text-gray-900 dark:text-neutral-100 tabular-nums">
                        Rp {data.paymentBreakdown.cashRevenue.toLocaleString("id-ID")}
                      </div>
                      <span className="text-[10px] text-gray-400">{data.paymentBreakdown.cashCount} trx</span>
                    </div>
                    <div className="rounded-xl bg-gray-50 dark:bg-neutral-800/60 p-2.5 space-y-1">
                      <span className="inline-flex items-center gap-1 text-[10px] text-gray-500 font-semibold">
                        <QrCode size={11} /> QRIS
                      </span>
                      <div className="font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                        Rp {data.paymentBreakdown.qrisRevenue.toLocaleString("id-ID")}
                      </div>
                      <span className="text-[10px] text-gray-400">{data.paymentBreakdown.qrisCount} trx</span>
                    </div>
                    <div className="rounded-xl bg-gray-50 dark:bg-neutral-800/60 p-2.5 space-y-1">
                      <span className="inline-flex items-center gap-1 text-[10px] text-gray-500 font-semibold">
                        <ShoppingBag size={11} /> Online WA
                      </span>
                      <div className="font-mono font-bold text-blue-700 dark:text-blue-400 tabular-nums">
                        Rp {data.paymentBreakdown.onlineRevenue.toLocaleString("id-ID")}
                      </div>
                      <span className="text-[10px] text-gray-400">{data.paymentBreakdown.onlineCount} order</span>
                    </div>
                  </div>
                </div>
              )}

              {data.topProducts && data.topProducts.length > 0 && (
                <div className="lg:col-span-7 rounded-2xl border border-gray-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-gray-900 dark:text-neutral-100">
                    <TrendingUp size={14} className="text-emerald-600" />
                    <span>Produk Terlaris (Top 5 Volume Terjual)</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                    {data.topProducts.map((tp, idx) => (
                      <div
                        key={tp.productId || idx}
                        className="rounded-xl bg-gray-50 dark:bg-neutral-800/60 p-2.5 space-y-0.5 text-xs"
                      >
                        <div className="font-bold text-gray-900 dark:text-neutral-100 truncate" title={tp.name}>
                          #{idx + 1} {tp.name}
                        </div>
                        <div className="font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                          {tp.qty} terjual
                        </div>
                        <div className="font-mono text-[10px] text-gray-500 tabular-nums">
                          Rp {tp.revenue.toLocaleString("id-ID")}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Chart & Table Breakdown */}
          <div className="pt-2 space-y-4">
            <SalesTrendChart
              data={data?.salesTrend}
              loading={loading}
              title="Grafik Tren Penjualan 7 Hari"
              subtitle="Sumber data terpadu dengan laporan laba-rugi & dashboard"
            />

            {loading && !data ? (
              <div className="mx-6 space-y-2.5">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-12 rounded-xl bg-zinc-100 dark:bg-zinc-900 motion-safe:animate-pulse" />
                ))}
              </div>
            ) : (
              <BagTable
                columns={columns}
                rows={rows}
                searchPlaceholder="Cari nama produk sembako atau SKU..."
              />
            )}
          </div>
        </>
      )}
    </DashboardLayout>
  );
}
export default ReportsPage;
