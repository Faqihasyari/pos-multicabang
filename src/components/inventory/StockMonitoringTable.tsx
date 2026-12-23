import { Link } from '@tanstack/react-router';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ImagePlus,
  Package,
} from 'lucide-react';
import type { OutletId, OutletInfo } from '@/lib/outletStore';
import type {
  InventoryMonitoringRow,
  InventoryProduct,
  InventoryViewScope,
} from '@/lib/inventoryApi';

interface StockMonitoringTableProps {
  rows: InventoryMonitoringRow[];
  hasAnyData: boolean;
  loading: boolean;
  loadError: string | null;
  scope: Exclude<InventoryViewScope, 'STOCK_CARD'>;
  targetOutletId: OutletId;
  targetOutletInfo: OutletInfo;
  isOwner: boolean;
  showHpp: boolean;
  canUploadImage: boolean;
  onRetry: () => void;
  onUploadProductImage: (product: InventoryProduct) => void;
  onEditProduct: (row: InventoryMonitoringRow) => void;
}

export function StockMonitoringTable({
  rows,
  hasAnyData,
  loading,
  loadError,
  scope,
  targetOutletId,
  targetOutletInfo,
  isOwner,
  showHpp,
  canUploadImage,
  onRetry,
  onUploadProductImage,
  onEditProduct,
}: StockMonitoringTableProps) {
  const colSpanCount = (showHpp ? 4 : 3) + 4;

  return (
    <div className="bg-card border border-border rounded-2xl overflow-hidden shadow-xs">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-muted border-b border-border text-xs text-muted-foreground font-semibold uppercase tracking-wider">
            <tr>
              <th className="p-3.5 px-4">Kode &amp; Nama Barang</th>
              <th className="p-3.5">Kategori</th>
              {showHpp && <th className="p-3.5">HPP (Internal)</th>}
              <th className="p-3.5">Harga Jual</th>

              {scope === 'TOKO_1' ? (
                <>
                  <th className="p-3.5 text-center">Stok Toko 1 (Gudang)</th>
                  <th className="p-3.5 text-center">Status Gudang Pusat</th>
                  <th className="p-3.5 text-center">Stok Cabang T2</th>
                  <th className="p-3.5 text-right px-4">Tindakan Logistik</th>
                </>
              ) : scope === 'TOKO_2' ? (
                <>
                  <th className="p-3.5 text-center">Stok Toko 2 (Cabang)</th>
                  <th className="p-3.5 text-center">Batas Minimum</th>
                  <th className="p-3.5 text-center">Kesiapan Stok Cabang</th>
                  <th className="p-3.5 text-center">Stok di Pusat</th>
                  <th className="p-3.5 text-right px-4">Aksi Pasokan</th>
                </>
              ) : scope === 'ACTIVE_STORE' ? (
                <>
                  <th className="p-3.5 text-center">
                    Stok Fisik {targetOutletInfo.shortName}
                  </th>
                  <th className="p-3.5 text-center">Batas Minimum</th>
                  <th className="p-3.5 text-center">Status Ketersediaan</th>
                  <th className="p-3.5 text-right px-4">Aksi</th>
                </>
              ) : (
                <>
                  <th className="p-3.5 text-center">Stok Toko 1 (Gudang)</th>
                  <th className="p-3.5 text-center">Stok Toko 2 (Cabang)</th>
                  <th className="p-3.5 text-center">Status Toko 2</th>
                  <th className="p-3.5 text-right px-4">Aksi Suplai</th>
                </>
              )}
            </tr>
          </thead>

          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
            {loading && !hasAnyData ? (
              [1, 2, 3, 4, 5].map((idx) => (
                <tr key={idx}>
                  <td colSpan={colSpanCount} className="p-3.5 px-4">
                    <div className="h-9 w-full rounded-xl bg-muted motion-safe:animate-pulse" />
                  </td>
                </tr>
              ))
            ) : loadError && !hasAnyData ? (
              <tr>
                <td colSpan={colSpanCount} className="p-10 text-center space-y-3">
                  <p className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                    {loadError}
                  </p>
                  <button
                    type="button"
                    onClick={onRetry}
                    className="px-3.5 py-1.5 rounded-xl bg-primary text-primary-foreground text-xs font-bold cursor-pointer"
                  >
                    Coba Lagi
                  </button>
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={colSpanCount} className="p-12 text-center text-xs text-muted-foreground">
                  Tidak ada barang yang cocok dengan kriteria filter pencarian.
                </td>
              </tr>
            ) : (
              rows.map((row) => {
                const isT1Low = row.isToko1Low;
                const isT2Low = row.isToko2Low;
                const isCurrentToko1 = targetOutletId === 'toko-1';
                const activeStock = isCurrentToko1 ? row.toko1Stock : row.toko2Stock;
                const isCurrentLow = isCurrentToko1 ? isT1Low : isT2Low;

                return (
                  <tr
                    key={row.product.id}
                    className="hover:bg-muted/40 transition-colors"
                  >
                    <td className="p-3.5 px-4">
                      <div className="flex items-center gap-2.5">
                        {canUploadImage ? (
                          <button
                            type="button"
                            onClick={() => onUploadProductImage(row.product)}
                            title="Upload / Ganti Foto Produk (S3)"
                            aria-label={`Upload foto ${row.product.name}`}
                            className="relative group size-9 rounded-lg border border-border overflow-hidden shrink-0 bg-muted cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {row.product.image ? (
                              <img
                                src={row.product.image}
                                alt={row.product.name}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <Package className="size-4 text-muted-foreground m-auto" />
                            )}
                            <span className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                              <ImagePlus className="size-3.5" />
                            </span>
                          </button>
                        ) : (
                          <div className="size-9 rounded-lg border border-border overflow-hidden shrink-0 bg-muted flex items-center justify-center">
                            {row.product.image ? (
                              <img
                                src={row.product.image}
                                alt={row.product.name}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <Package className="size-4 text-muted-foreground" />
                            )}
                          </div>
                        )}
                        <div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono text-xs text-muted-foreground">
                              {row.product.sku}
                            </span>
                            {row.product.allowDecimal && (
                              <span className="rounded bg-blue-500/10 px-1 py-0.5 text-xs font-bold text-blue-700 dark:text-blue-300">
                                CURAH
                              </span>
                            )}
                            {isOwner && (
                              <button
                                type="button"
                                onClick={() => onEditProduct(row)}
                                className="text-xs font-semibold text-muted-foreground hover:text-foreground underline cursor-pointer"
                              >
                                Edit Master
                              </button>
                            )}
                          </div>
                          <strong className="font-semibold text-foreground text-xs block">
                            {row.product.name}
                          </strong>
                        </div>
                      </div>
                    </td>

                    <td className="p-3.5 text-muted-foreground font-medium">
                      <span className="px-2 py-0.5 rounded-md bg-muted text-xs text-muted-foreground font-medium">
                        {row.product.category}
                      </span>
                    </td>

                    {showHpp && (
                      <td className="p-3.5 font-mono text-muted-foreground tabular-nums">
                        Rp {(row.product.costPrice ?? 0).toLocaleString('id-ID')}
                      </td>
                    )}

                    <td className="p-3.5 font-mono font-semibold text-foreground tabular-nums">
                      Rp {row.product.sellingPrice.toLocaleString('id-ID')}
                    </td>

                    {scope === 'TOKO_1' ? (
                      <>
                        <td className="p-3.5 text-center">
                          <span
                            className={`inline-block px-2.5 py-1 rounded-lg font-mono font-bold tabular-nums ${
                              isT1Low
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30'
                                : 'bg-blue-500/10 text-blue-700 dark:text-blue-400'
                            }`}
                          >
                            {row.toko1Stock} {row.product.unit}
                          </span>
                        </td>
                        <td className="p-3.5 text-center">
                          {isT1Low ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/30">
                              <AlertTriangle className="size-3" />
                              <span>Menipis</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
                              <CheckCircle2 className="size-3" />
                              <span>Gudang Siap</span>
                            </span>
                          )}
                        </td>
                        <td className="p-3.5 text-center font-mono tabular-nums text-muted-foreground">
                          {row.toko2Stock} {row.product.unit}
                          {isT2Low && (
                            <span className="block text-xs text-amber-600 dark:text-amber-400 font-bold">
                              Minta Tambah
                            </span>
                          )}
                        </td>
                        <td className="p-3.5 text-right px-4">
                          <Link
                            to="/transfers"
                            search={{ requestProductId: row.product.id } as any}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white transition-colors"
                          >
                            <span>Kirim ke T2</span>
                            <ArrowRight className="size-3" />
                          </Link>
                        </td>
                      </>
                    ) : scope === 'TOKO_2' ? (
                      <>
                        <td className="p-3.5 text-center">
                          <span
                            className={`inline-block px-2.5 py-1 rounded-lg font-mono font-bold tabular-nums ${
                              isT2Low
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30'
                                : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20'
                            }`}
                          >
                            {row.toko2Stock} {row.product.unit}
                          </span>
                        </td>
                        <td className="p-3.5 text-center font-mono tabular-nums text-muted-foreground">
                          {row.minAlertQty} {row.product.unit}
                        </td>
                        <td className="p-3.5 text-center">
                          {isT2Low ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/30">
                              <AlertTriangle className="size-3" />
                              <span>Menipis</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
                              <CheckCircle2 className="size-3" />
                              <span>Aman</span>
                            </span>
                          )}
                        </td>
                        <td className="p-3.5 text-center font-mono tabular-nums text-muted-foreground">
                          {row.toko1Stock} {row.product.unit}
                        </td>
                        <td className="p-3.5 text-right px-4">
                          <Link
                            to="/transfers"
                            search={{ requestProductId: row.product.id } as any}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                              isT2Low
                                ? 'bg-amber-600 hover:bg-amber-500 text-white shadow-xs'
                                : 'bg-muted text-foreground hover:bg-muted/80'
                            }`}
                          >
                            <span>Minta Tambah</span>
                            <ArrowRight className="size-3" />
                          </Link>
                        </td>
                      </>
                    ) : scope === 'ACTIVE_STORE' ? (
                      <>
                        <td className="p-3.5 text-center">
                          <span
                            className={`inline-block px-2.5 py-1 rounded-lg font-mono font-bold tabular-nums ${
                              isCurrentLow
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30'
                                : 'bg-muted text-foreground'
                            }`}
                          >
                            {activeStock} {row.product.unit}
                          </span>
                        </td>
                        <td className="p-3.5 text-center font-mono tabular-nums text-muted-foreground">
                          {row.minAlertQty} {row.product.unit}
                        </td>
                        <td className="p-3.5 text-center">
                          {isCurrentLow ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/30">
                              <AlertTriangle className="size-3" />
                              <span>Perlu Restock</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
                              <CheckCircle2 className="size-3" />
                              <span>Stok Tersedia</span>
                            </span>
                          )}
                        </td>
                        <td className="p-3.5 text-right px-4">
                          <Link
                            to="/transfers"
                            search={{ requestProductId: row.product.id } as any}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
                          >
                            <span>Mutasi</span>
                            <ArrowRight className="size-3" />
                          </Link>
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="p-3.5 text-center">
                          <span
                            className={`inline-block px-2.5 py-1 rounded-lg font-mono font-bold tabular-nums ${
                              isT1Low
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30'
                                : 'bg-muted text-foreground'
                            }`}
                          >
                            {row.toko1Stock} {row.product.unit}
                          </span>
                        </td>
                        <td className="p-3.5 text-center">
                          <span
                            className={`inline-block px-2.5 py-1 rounded-lg font-mono font-bold tabular-nums ${
                              isT2Low
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30'
                                : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20'
                            }`}
                          >
                            {row.toko2Stock} {row.product.unit}
                          </span>
                        </td>
                        <td className="p-3.5 text-center">
                          {isT2Low ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/30">
                              <AlertTriangle className="size-3 text-amber-600 dark:text-amber-400" />
                              <span>Minta Tambah</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
                              <CheckCircle2 className="size-3 text-emerald-600 dark:text-emerald-400" />
                              <span>Aman</span>
                            </span>
                          )}
                        </td>
                        <td className="p-3.5 text-right px-4">
                          <Link
                            to="/transfers"
                            search={{ requestProductId: row.product.id } as any}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition-all ${
                              isT2Low
                                ? 'bg-amber-600 hover:bg-amber-500 text-white shadow-xs'
                                : 'bg-muted hover:bg-muted/80 text-foreground'
                            }`}
                          >
                            <span>Minta Suplai</span>
                            <ArrowRight className="size-3" />
                          </Link>
                        </td>
                      </>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
