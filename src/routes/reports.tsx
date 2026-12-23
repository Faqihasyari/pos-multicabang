import { createFileRoute } from "@tanstack/react-router";
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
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
import { SalesTrendChart } from "@/components/dashboard/SalesTrendChart";
import { AuditLogPanel } from "@/components/reports/AuditLogPanel";
import { authStore } from "@/lib/authStore";
import { canViewInternalHpp } from "@/lib/inventoryApi";
import {
  exportFinancialReportCsv,
  fetchFinancialReport,
  sanitizeReportForRole,
  type FinancialReportData,
  type ReportPaymentFilter,
} from "@/lib/reportsApi";
import { DatePicker } from "@/components/ui/date-picker";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription } from "@/components/ui/alert";

export const Route = createFileRoute("/reports")({
  component: ReportsPage,
});

function ReportsPage() {
  const [currentUser, setCurrentUser] = useState(() => authStore.getUser());
  const isOwner = currentUser?.role === "OWNER";
  const showHpp = canViewInternalHpp(currentUser?.role);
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
  const [paymentMethod, setPaymentMethod] = useState<ReportPaymentFilter>("ALL");
  const activeReportController = useRef<AbortController | null>(null);

  useEffect(() => {
    const unsub = authStore.subscribe((u) => {
      setCurrentUser(u);
      if (u?.outletId === "toko-1" || u?.outletId === "toko-2") {
        setOutletFilter(u.outletId);
      } else if (u?.outletId === "ALL") {
        setOutletFilter("ALL");
      }
      if (u?.role !== "OWNER") {
        setActiveTab("SALES");
      }
    });
    return unsub;
  }, []);

  const effectiveOutlet =
    currentUser?.outletId === "toko-1" || currentUser?.outletId === "toko-2"
      ? currentUser.outletId
      : outletFilter;

  const loadReport = useCallback(async () => {
    if (!currentUser) return;
    activeReportController.current?.abort();
    const controller = new AbortController();
    activeReportController.current = controller;

    setLoading(true);
    setError(null);
    try {
      const raw = await fetchFinancialReport(
        {
          outletId: effectiveOutlet,
          startDate,
          endDate,
          paymentMethod,
        },
        controller.signal
      );
      setData(sanitizeReportForRole(raw, currentUser.role));
      setLoading(false);
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      setError("Gagal memuat laporan penjualan dari server. Silakan coba lagi.");
      setLoading(false);
    }
  }, [currentUser, effectiveOutlet, startDate, endDate, paymentMethod]);

  useEffect(() => {
    if (!currentUser) return;
    loadReport();
    return () => {
      activeReportController.current?.abort();
    };
  }, [currentUser, loadReport]);

  const handleExportCsv = async () => {
    if (!showHpp) return;
    try {
      const csv = await exportFinancialReportCsv({
        outletId: effectiveOutlet,
        startDate,
        endDate,
        paymentMethod,
      });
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
      return showHpp
        ? [
            { label: "Total Omzet Penjualan", value: "-", delta: "Gagal muat" },
            { label: "Beban Pokok Penjualan (HPP)", value: "-", delta: "Gagal muat" },
            { label: "Laba Kotor (Gross Profit)", value: "-", delta: "Gagal muat" },
            { label: "Rata-rata Margin Laba", value: "-", delta: "Gagal muat" },
          ]
        : [
            { label: "Total Omzet Penjualan", value: "-", delta: "Gagal muat" },
            { label: "Total Transaksi", value: "-", delta: "Gagal muat" },
            { label: "Penjualan Tunai", value: "-", delta: "Gagal muat" },
            { label: "QRIS & Online", value: "-", delta: "Gagal muat" },
          ];
    }
    if (!data) {
      return showHpp
        ? [
            { label: "Total Omzet Penjualan", value: "Memuat...", delta: "0%" },
            { label: "Beban Pokok Penjualan (HPP)", value: "Memuat...", delta: "0%" },
            { label: "Laba Kotor (Gross Profit)", value: "Memuat...", delta: "0%" },
            { label: "Rata-rata Margin Laba", value: "Memuat...", delta: "0%" },
          ]
        : [
            { label: "Total Omzet Penjualan", value: "Memuat...", delta: "0 trx" },
            { label: "Total Transaksi", value: "Memuat...", delta: "0 item" },
            { label: "Penjualan Tunai", value: "Memuat...", delta: "0 trx" },
            { label: "QRIS & Online", value: "Memuat...", delta: "0 trx" },
          ];
    }

    if (!showHpp) {
      const cashRev = data.paymentBreakdown?.cashRevenue ?? 0;
      const cashCount = data.paymentBreakdown?.cashCount ?? 0;
      const nonCashRev =
        (data.paymentBreakdown?.qrisRevenue ?? 0) +
        (data.paymentBreakdown?.onlineRevenue ?? 0);
      const nonCashCount =
        (data.paymentBreakdown?.qrisCount ?? 0) +
        (data.paymentBreakdown?.onlineCount ?? 0);

      return [
        {
          label: "Total Omzet Penjualan",
          value: `Rp ${data.totalRevenue.toLocaleString("id-ID")}`,
          delta: `${data.totalTransactions ?? 0} transaksi`,
        },
        {
          label: "Total Transaksi",
          value: `${data.totalTransactions ?? 0} Trx`,
          delta: `${data.totalItemsSold ?? 0} unit terjual`,
        },
        {
          label: "Penjualan Tunai",
          value: `Rp ${cashRev.toLocaleString("id-ID")}`,
          delta: `${cashCount} trx tunai`,
        },
        {
          label: "QRIS & Online",
          value: `Rp ${nonCashRev.toLocaleString("id-ID")}`,
          delta: `${nonCashCount} order/trx`,
        },
      ];
    }

    const totalCost = data.totalCost ?? 0;
    const grossProfit = data.grossProfit ?? 0;
    const grossMarginPercent = data.grossMarginPercent ?? 0;

    return [
      {
        label: "Total Omzet Penjualan",
        value: `Rp ${data.totalRevenue.toLocaleString("id-ID")}`,
        delta: `${data.totalTransactions ?? 0} transaksi`,
      },
      {
        label: "Beban Pokok Penjualan (HPP)",
        value: `Rp ${totalCost.toLocaleString("id-ID")}`,
        delta: "Biaya Pokok",
      },
      {
        label: "Laba Kotor (Gross Profit)",
        value: `Rp ${grossProfit.toLocaleString("id-ID")}`,
        delta: "Omzet - HPP",
      },
      {
        label: "Rata-rata Margin Laba",
        value: `${grossMarginPercent}%`,
        delta: grossMarginPercent >= 15 ? "Margin Sehat" : "Margin Tipis",
      },
    ];
  }, [data, error, showHpp]);

  const columns: ColumnDef[] = useMemo(() => {
    const base: ColumnDef[] = [
      { key: "sku", label: "SKU" },
      { key: "name", label: "Nama Produk Sembako" },
      { key: "category", label: "Kategori" },
      { key: "unitsSold", label: "Volume Terjual", numeric: true },
      { key: "revenue", label: "Total Omzet" },
    ];
    if (showHpp) {
      base.push(
        { key: "cost", label: "Total HPP" },
        { key: "profit", label: "Laba Kotor" },
        { key: "margin", label: "Margin" }
      );
    }
    return base;
  }, [showHpp]);

  const rows: TableRow[] = useMemo(() => {
    if (!data?.productBreakdown) return [];
    return data.productBreakdown.map((p) => {
      const cells: Record<string, string | number> = {
        sku: p.sku,
        name: p.name,
        category: p.category,
        unitsSold: `${p.unitsSold} unit`,
        revenue: `Rp ${p.totalRevenue.toLocaleString("id-ID")}`,
      };
      if (showHpp) {
        cells.cost = `Rp ${(p.totalCost ?? 0).toLocaleString("id-ID")}`;
        cells.profit = `Rp ${(p.grossProfit ?? 0).toLocaleString("id-ID")}`;
        cells.margin = `${p.marginPercent ?? 0}%`;
      }
      return {
        id: p.productId,
        status: showHpp ? ((p.marginPercent ?? 0) >= 20 ? "HIGH MARGIN" : "NORMAL") : undefined,
        cells,
      };
    });
  }, [data, showHpp]);

  return (
    <DashboardLayout
      title={
        showHpp
          ? "Analitik, Laporan Penjualan & Log Audit"
          : "Laporan Penjualan Gerai"
      }
    >
      {error && (
        <Alert
          variant="destructive"
          className="mx-4 sm:mx-6 mt-5 rounded-2xl flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 font-semibold text-xs">
            <AlertTriangle size={15} className="shrink-0" />
            <AlertDescription>{error}</AlertDescription>
          </div>
          <Button
            type="button"
            variant="destructive"
            size="xs"
            onClick={loadReport}
            className="shrink-0 cursor-pointer"
          >
            <RefreshCw size={12} />
            <span>Muat Ulang</span>
          </Button>
        </Alert>
      )}

      {/* Tab Switcher (Laporan Penjualan vs Log Audit untuk OWNER) */}
      <div className="px-4 sm:px-6 pt-5 flex items-center justify-between flex-wrap gap-3">
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as "SALES" | "AUDIT")}
          className="max-w-full"
        >
          <TabsList className="rounded-xl max-w-full">
            <TabsTrigger value="SALES" className="rounded-lg text-xs font-bold cursor-pointer">
              <span className="sm:hidden">
                {showHpp ? "Penjualan & Laba" : "Penjualan"}
              </span>
              <span className="hidden sm:inline">
                {showHpp ? "Laporan Penjualan & Laba-Rugi" : "Laporan Penjualan Gerai"}
              </span>
            </TabsTrigger>
            {isOwner && (
              <TabsTrigger
                value="AUDIT"
                className="rounded-lg text-xs font-bold gap-1.5 cursor-pointer"
              >
                <ShieldAlert size={13} aria-hidden="true" />
                <span className="sm:hidden">Audit Sistem</span>
                <span className="hidden sm:inline">Log Audit Sistem</span>
              </TabsTrigger>
            )}
          </TabsList>
        </Tabs>
      </div>

      {activeTab === "AUDIT" && isOwner ? (
        <AuditLogPanel enabled={isOwner && activeTab === "AUDIT"} />
      ) : (
        <>
          <StatsCards stats={stats} />

          {/* Multi-Axis Filters: Outlet, Tanggal, Metode Pembayaran & CSV Export (OWNER only) */}
          <div className="px-4 sm:px-6 pt-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
              <div className="flex flex-wrap items-center gap-2">
                {isOwner ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setOutletFilter("ALL")}
                      className={`flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                        outletFilter === "ALL"
                          ? "bg-primary text-primary-foreground shadow-2xs"
                          : "text-muted-foreground hover:bg-muted"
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
                          : "text-muted-foreground hover:bg-muted"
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
                          : "text-muted-foreground hover:bg-muted"
                      }`}
                    >
                      <Store size={13} />
                      Toko 2 (Cabang Satelit)
                    </button>
                  </>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-muted px-3.5 py-1.5 text-xs font-bold text-foreground">
                    {lockedOutlet === "toko-1" ? (
                      <Building2 size={13} className="text-blue-600" />
                    ) : (
                      <Store size={13} className="text-emerald-600" />
                    )}
                    <span>
                      Laporan Khusus:{" "}
                      {lockedOutlet === "toko-1"
                        ? "Toko 1 (Pusat & Gudang)"
                        : "Toko 2 (Cabang Satelit)"}
                    </span>
                  </span>
                )}
              </div>

              {showHpp && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleExportCsv}
                  disabled={!data}
                  className="rounded-xl text-xs font-semibold gap-1.5 cursor-pointer"
                >
                  <Download size={13} />
                  Export Laporan CSV
                </Button>
              )}
            </div>

            {/* Filter Tanggal & Metode Pembayaran */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1 text-muted-foreground font-semibold">
                  <Calendar size={13} />
                  <span>Periode:</span>
                </span>
                <DatePicker
                  value={startDate}
                  onChange={setStartDate}
                  placeholder="Tanggal Mulai"
                  ariaLabel="Tanggal Mulai"
                />
                <span className="text-muted-foreground">s/d</span>
                <DatePicker
                  value={endDate}
                  onChange={setEndDate}
                  placeholder="Tanggal Selesai"
                  ariaLabel="Tanggal Selesai"
                />
                {(startDate || endDate) && (
                  <Button
                    type="button"
                    variant="link"
                    size="xs"
                    onClick={() => {
                      setStartDate("");
                      setEndDate("");
                    }}
                    className="text-destructive cursor-pointer px-1"
                  >
                    Reset Semua
                  </Button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="inline-flex items-center gap-1 text-muted-foreground font-semibold mr-1">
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
                        : "bg-card border border-border text-muted-foreground"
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
            <div className="px-4 sm:px-6 pt-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
              {data.paymentBreakdown && (
                <div className="lg:col-span-5 rounded-2xl border border-border bg-card p-4 space-y-2.5">
                  <h3 className="text-xs font-bold text-foreground">
                    Rincian Kanal &amp; Metode Pembayaran
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                    <div className="rounded-xl bg-muted p-2.5 space-y-1">
                      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground font-semibold">
                        <Banknote size={11} /> Tunai
                      </span>
                      <div className="font-mono font-bold text-foreground tabular-nums">
                        Rp {data.paymentBreakdown.cashRevenue.toLocaleString("id-ID")}
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {data.paymentBreakdown.cashCount} trx
                      </span>
                    </div>
                    <div className="rounded-xl bg-muted p-2.5 space-y-1">
                      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground font-semibold">
                        <QrCode size={11} /> QRIS
                      </span>
                      <div className="font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                        Rp {data.paymentBreakdown.qrisRevenue.toLocaleString("id-ID")}
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {data.paymentBreakdown.qrisCount} trx
                      </span>
                    </div>
                    <div className="rounded-xl bg-muted p-2.5 space-y-1">
                      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground font-semibold">
                        <ShoppingBag size={11} /> Online WA
                      </span>
                      <div className="font-mono font-bold text-blue-700 dark:text-blue-400 tabular-nums">
                        Rp {data.paymentBreakdown.onlineRevenue.toLocaleString("id-ID")}
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {data.paymentBreakdown.onlineCount} order
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {data.topProducts && data.topProducts.length > 0 && (
                <div className="lg:col-span-7 rounded-2xl border border-border bg-card p-4 space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                    <TrendingUp size={14} className="text-emerald-600" />
                    <span>Produk Terlaris (Top 5 Volume Terjual)</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                    {data.topProducts.map((tp, idx) => (
                      <div
                        key={tp.productId || idx}
                        className="rounded-xl bg-muted p-2.5 space-y-0.5 text-xs"
                      >
                        <div className="font-bold text-foreground truncate" title={tp.name}>
                          #{idx + 1} {tp.name}
                        </div>
                        <div className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                          {tp.qty} terjual
                        </div>
                        <div className="font-mono text-xs text-muted-foreground tabular-nums">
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
              subtitle="Sumber data terpadu dengan laporan penjualan & dashboard"
            />

            {loading && !data ? (
              <div className="mx-4 sm:mx-6 space-y-2.5">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-12 rounded-xl bg-muted motion-safe:animate-pulse" />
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
