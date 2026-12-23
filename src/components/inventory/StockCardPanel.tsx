import { RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import {
  STOCK_MOVEMENT_SOURCE_LABELS,
  filterStockMovements,
  type InventoryMonitoringRow,
  type StockMovementRecord,
} from '@/lib/inventoryApi';

interface StockCardPanelProps {
  movements: StockMovementRecord[];
  products: InventoryMonitoringRow[];
  loading: boolean;
  error: string | null;
  isOwner: boolean;
  outletFilter: string;
  onOutletFilterChange: (value: string) => void;
  productFilter: string;
  onProductFilterChange: (value: string) => void;
  sourceFilter: string;
  onSourceFilterChange: (value: string) => void;
  movementDate: string;
  onMovementDateChange: (value: string) => void;
  search: string;
  onResetFilters: () => void;
  onReload: () => void;
}

export function StockCardPanel({
  movements,
  products,
  loading,
  error,
  isOwner,
  outletFilter,
  onOutletFilterChange,
  productFilter,
  onProductFilterChange,
  sourceFilter,
  onSourceFilterChange,
  movementDate,
  onMovementDateChange,
  search,
  onResetFilters,
  onReload,
}: StockCardPanelProps) {
  const filteredMovements = filterStockMovements(movements, {
    outletId: outletFilter,
    productId: productFilter,
    source: sourceFilter,
    date: movementDate,
    search,
  });

  const hasActiveFilter =
    (isOwner && outletFilter !== 'ALL') ||
    productFilter !== 'ALL' ||
    sourceFilter !== 'ALL' ||
    Boolean(movementDate) ||
    Boolean(search.trim());

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-card border border-border rounded-2xl p-3.5 shadow-xs">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {isOwner && (
            <select
              aria-label="Filter Gerai Kartu Stok"
              value={outletFilter}
              onChange={(e) => onOutletFilterChange(e.target.value)}
              className="h-8 rounded-xl border border-border bg-card px-2.5 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="ALL">Semua Gerai (T1 &amp; T2)</option>
              <option value="toko-1">Toko 1 (Pusat &amp; Gudang)</option>
              <option value="toko-2">Toko 2 (Cabang Satelit)</option>
            </select>
          )}

          <select
            aria-label="Filter Produk Kartu Stok"
            value={productFilter}
            onChange={(e) => onProductFilterChange(e.target.value)}
            className="h-8 max-w-[220px] rounded-xl border border-border bg-card px-2.5 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="ALL">Semua Produk</option>
            {products.map((row) => (
              <option key={row.product.id} value={row.product.id}>
                [{row.product.sku}] {row.product.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter Jenis Mutasi Kartu Stok"
            value={sourceFilter}
            onChange={(e) => onSourceFilterChange(e.target.value)}
            className="h-8 rounded-xl border border-border bg-card px-2.5 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {Object.entries(STOCK_MOVEMENT_SOURCE_LABELS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>

          <DatePicker
            value={movementDate}
            onChange={onMovementDateChange}
            placeholder="Tanggal Mutasi"
            ariaLabel="Filter Tanggal Kartu Stok"
          />

          {hasActiveFilter && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={onResetFilters}
              className="text-destructive cursor-pointer"
            >
              Reset Filter
            </Button>
          )}
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onReload}
          disabled={loading}
          className="h-8 rounded-xl text-xs font-semibold gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Muat Ulang</span>
        </Button>
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs font-semibold text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={onReload}
            className="underline font-bold cursor-pointer"
          >
            Coba Lagi
          </button>
        </div>
      )}

      <div className="bg-card border border-border rounded-2xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted border-b border-border text-xs text-muted-foreground font-semibold uppercase tracking-wider">
              <tr>
                <th className="p-3.5 px-4">Waktu</th>
                <th className="p-3.5">Gerai &amp; Produk</th>
                <th className="p-3.5">Sumber / Referensi</th>
                <th className="p-3.5 text-right">Sebelum</th>
                <th className="p-3.5 text-right">Perubahan</th>
                <th className="p-3.5 text-right">Sesudah</th>
                <th className="p-3.5 px-4">Pelaku &amp; Alasan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
              {loading && movements.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-muted-foreground">
                    Memuat kartu stok real-time...
                  </td>
                </tr>
              ) : filteredMovements.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-10 text-center text-muted-foreground">
                    Belum ada riwayat pergerakan stok yang tercatat pada filter ini.
                  </td>
                </tr>
              ) : (
                filteredMovements.map((m) => (
                  <tr key={m.id} className="hover:bg-muted/40">
                    <td className="p-3.5 px-4 font-mono text-xs text-muted-foreground whitespace-nowrap">
                      {new Date(m.createdAt).toLocaleString('id-ID')}
                    </td>
                    <td className="p-3.5">
                      <div className="font-semibold text-foreground">{m.productName}</div>
                      <div className="text-xs font-mono text-muted-foreground uppercase">
                        {m.outletId}
                      </div>
                    </td>
                    <td className="p-3.5">
                      <Badge variant="secondary" className="rounded-md text-xs font-bold">
                        {STOCK_MOVEMENT_SOURCE_LABELS[m.source] || m.source}
                      </Badge>
                      <div className="text-xs font-mono text-muted-foreground mt-0.5">
                        {m.referenceId}
                      </div>
                    </td>
                    <td className="p-3.5 text-right font-mono tabular-nums text-muted-foreground">
                      {m.beforeQty}
                    </td>
                    <td
                      className={`p-3.5 text-right font-mono font-bold tabular-nums ${
                        m.deltaQty >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {m.deltaQty >= 0 ? `+${m.deltaQty}` : m.deltaQty}
                    </td>
                    <td className="p-3.5 text-right font-mono font-bold tabular-nums text-foreground">
                      {m.afterQty}
                    </td>
                    <td className="p-3.5 px-4">
                      <div className="font-semibold text-foreground">{m.actorName}</div>
                      <div className="text-xs text-muted-foreground">{m.reason}</div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
