import { createFileRoute } from '@tanstack/react-router';
import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  AlertTriangle,
  Search,
  Filter,
  Boxes,
  Building2,
  Store,
  Layers,
  ClipboardCheck,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { outletStore, OutletId, OUTLET_CONFIG } from '@/lib/outletStore';
import { authStore } from '@/lib/authStore';
import { DashboardLayout } from '@/components/layout/dashboard-layout';
import { StockOpnameModal } from '@/components/inventory/StockOpnameModal';
import { ProductImageUploadModal } from '@/components/inventory/ProductImageUploadModal';
import { AdminProductModal } from '@/components/inventory/AdminProductModal';
import { StockMonitoringTable } from '@/components/inventory/StockMonitoringTable';
import { StockCardPanel } from '@/components/inventory/StockCardPanel';
import {
  canPerformStockOpname,
  canUploadProductImage,
  canViewInternalHpp,
  fetchAdminCategories,
  fetchInventoryMonitoring,
  fetchStockMovements,
  filterInventoryMonitoringRows,
  type InventoryMonitoringRow,
  type InventoryProduct,
  type InventoryViewScope,
  type StockMovementRecord,
} from '@/lib/inventoryApi';

export const Route = createFileRoute('/inventory')({
  component: InventoryPage,
});

function InventoryPage() {
  const [data, setData] = useState<InventoryMonitoringRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [onlyLowStock, setOnlyLowStock] = useState(false);

  const [isOpnameModalOpen, setIsOpnameModalOpen] = useState(false);
  const [isProductModalOpen, setIsProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<any | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [uploadTargetProduct, setUploadTargetProduct] = useState<{
    id: string;
    sku: string;
    name: string;
    image?: string;
  } | null>(null);

  const [movements, setMovements] = useState<StockMovementRecord[]>([]);
  const [movementsLoading, setMovementsLoading] = useState(false);
  const [movementsError, setMovementsError] = useState<string | null>(null);
  const [movementDate, setMovementDate] = useState<string>('');
  const [movementOutlet, setMovementOutlet] = useState<string>('ALL');
  const [movementProduct, setMovementProduct] = useState<string>('ALL');
  const [movementSource, setMovementSource] = useState<string>('ALL');

  const [activeOutlet, setActiveOutlet] = useState<OutletId>(outletStore.getOutlet());
  const [currentUser, setCurrentUser] = useState(() => authStore.getUser());

  const [scope, setScope] = useState<InventoryViewScope>(() => {
    const u = authStore.getUser();
    if (u?.outletId === 'toko-1') return 'TOKO_1';
    if (u?.outletId === 'toko-2') return 'TOKO_2';
    if (u?.outletId === 'ALL') return 'MATRIX';
    return 'ACTIVE_STORE';
  });

  useEffect(() => {
    const unsubOutlet = outletStore.subscribe((id) => setActiveOutlet(id));
    const unsubAuth = authStore.subscribe((u) => {
      setCurrentUser(u);
      if (u?.outletId === 'toko-1' || u?.outletId === 'toko-2') {
        setMovementOutlet(u.outletId);
      } else if (u?.outletId === 'ALL') {
        setMovementOutlet('ALL');
      }
    });
    return () => {
      unsubOutlet();
      unsubAuth();
    };
  }, []);

  const isOwner = currentUser?.role === 'OWNER';
  const showHpp = canViewInternalHpp(currentUser?.role);
  const allowUploadImage = canUploadProductImage(currentUser?.role);
  const allowOpname = canPerformStockOpname(currentUser?.role);

  const loadMonitoring = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setLoadError(null);
    try {
      const rows = await fetchInventoryMonitoring(signal);
      setData(rows);
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      setLoadError('Gagal memuat data stok inventaris dari server. Silakan coba lagi.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadMovements = useCallback(
    async (signal?: AbortSignal) => {
      if (!currentUser) return;
      setMovementsLoading(true);
      setMovementsError(null);
      try {
        const lockedOutlet =
          currentUser.outletId === 'toko-1' || currentUser.outletId === 'toko-2'
            ? currentUser.outletId
            : movementOutlet;
        const rows = await fetchStockMovements(
          {
            outletId: lockedOutlet,
            productId: movementProduct,
          },
          signal
        );
        setMovements(rows);
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        setMovementsError('Gagal memuat riwayat kartu stok dari server.');
      } finally {
        setMovementsLoading(false);
      }
    },
    [currentUser, movementOutlet, movementProduct]
  );

  useEffect(() => {
    if (!currentUser) return;
    const controller = new AbortController();
    loadMonitoring(controller.signal);
    fetchAdminCategories(controller.signal)
      .then((cats) => {
        if (cats.length > 0) setCategories(cats);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [currentUser, loadMonitoring]);

  useEffect(() => {
    if (!currentUser || scope !== 'STOCK_CARD') return;
    const controller = new AbortController();
    loadMovements(controller.signal);
    return () => controller.abort();
  }, [currentUser, scope, loadMovements]);

  const targetOutletId: OutletId =
    scope === 'TOKO_1' ? 'toko-1' : scope === 'TOKO_2' ? 'toko-2' : activeOutlet;
  const targetOutletInfo = OUTLET_CONFIG[targetOutletId];

  const filteredData = useMemo(
    () =>
      filterInventoryMonitoringRows(data, {
        search,
        onlyLowStock,
        scope,
        targetOutletId,
      }),
    [data, search, onlyLowStock, scope, targetOutletId]
  );

  const lowStockCountToko1 = data.filter((d) => d.isToko1Low).length;
  const lowStockCountToko2 = data.filter((d) => d.isToko2Low).length;
  const totalSkuCount = data.length;

  return (
    <DashboardLayout title="Manajemen Stok & Inventaris">
      <div className="p-4 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-card p-4 sm:p-5 rounded-2xl border border-border shadow-xs">
          <div>
            <div className="flex items-center gap-2">
              <span
                className={`p-1.5 rounded-lg ${
                  targetOutletId === 'toko-1'
                    ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                    : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                }`}
              >
                <Boxes className="size-4" />
              </span>
              <h2 className="text-base font-bold text-foreground tracking-tight">
                {scope === 'STOCK_CARD'
                  ? 'Riwayat Pergerakan Stok (Kartu Stok)'
                  : `Data Stok & Inventaris — ${scope === 'MATRIX' ? 'Semua Cabang (Matriks)' : targetOutletInfo.name}`}
              </h2>
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {scope === 'TOKO_1' && 'Data stok fisik yang berada di Gudang Toko 1 (Pusat & Distribusi)'}
              {scope === 'TOKO_2' && 'Data stok fisik yang berada di rak display Toko 2 (Cabang Satelit)'}
              {scope === 'ACTIVE_STORE' && `Data stok yang disinkronkan khusus untuk toko aktif Anda (${targetOutletInfo.shortName})`}
              {scope === 'MATRIX' && 'Perbandingan langsung ketersediaan stok antara Toko 1 (Gudang) dan Toko 2 (Cabang)'}
              {scope === 'STOCK_CARD' && 'Jejak mutasi stok real-time dari penjualan POS, transfer antar-cabang, barang rusak, dan opname'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isOwner && (
              <button
                type="button"
                onClick={() => {
                  setEditingProduct(null);
                  setIsProductModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-primary text-primary-foreground text-xs font-bold shadow-xs cursor-pointer transition-all hover:opacity-90"
              >
                <Plus className="size-3.5" />
                <span>Tambah Produk</span>
              </button>
            )}
            {allowOpname && (
              <button
                type="button"
                onClick={() => setIsOpnameModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold shadow-xs cursor-pointer transition-all"
              >
                <ClipboardCheck className="size-3.5" />
                <span>Stock Opname</span>
              </button>
            )}

            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-muted border border-border text-foreground text-xs font-medium">
              <span className="font-mono font-bold text-foreground">{totalSkuCount}</span> Total SKU
            </span>

            {lowStockCountToko1 > 0 && scope === 'TOKO_1' && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-400 text-xs font-semibold">
                <AlertTriangle className="size-3.5 text-amber-600 dark:text-amber-400" />
                <span>{lowStockCountToko1} Menipis di Toko 1</span>
              </span>
            )}

            {lowStockCountToko2 > 0 && scope !== 'TOKO_1' && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-400 text-xs font-semibold">
                <AlertTriangle className="size-3.5 text-amber-600 dark:text-amber-400" />
                <span>{lowStockCountToko2} Menipis di Toko 2</span>
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Scope Selector */}
          <div className="overflow-x-auto max-w-full scrollbar-none py-0.5">
            <div className="flex items-center gap-1 p-1 bg-muted rounded-xl border border-border text-xs font-semibold w-fit shrink-0 shadow-xs">
              <button
                type="button"
                onClick={() => setScope('ACTIVE_STORE')}
                className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 shrink-0 ${
                  scope === 'ACTIVE_STORE'
                    ? 'bg-card text-zinc-950 dark:text-white shadow-xs font-bold'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Store className="size-3.5" />
                <span>Toko Aktif ({targetOutletInfo.shortName})</span>
              </button>

              <button
                type="button"
                onClick={() => setScope('TOKO_1')}
                className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 shrink-0 ${
                  scope === 'TOKO_1'
                    ? 'bg-card text-blue-700 dark:text-blue-400 shadow-xs font-bold'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Building2 className="size-3.5" />
                <span>Hanya Toko 1 (Gudang)</span>
              </button>

              <button
                type="button"
                onClick={() => setScope('TOKO_2')}
                className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 shrink-0 ${
                  scope === 'TOKO_2'
                    ? 'bg-card text-emerald-700 dark:text-emerald-400 shadow-xs font-bold'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Store className="size-3.5" />
                <span>Hanya Toko 2 (Cabang)</span>
              </button>

              <button
                type="button"
                onClick={() => setScope('MATRIX')}
                className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 shrink-0 ${
                  scope === 'MATRIX'
                    ? 'bg-primary text-primary-foreground shadow-xs font-bold'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Layers className="size-3.5" />
                <span>Matriks Lengkap (T1 &amp; T2)</span>
              </button>

              <button
                type="button"
                onClick={() => setScope('STOCK_CARD')}
                className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 shrink-0 ${
                  scope === 'STOCK_CARD'
                    ? 'bg-indigo-600 text-white shadow-xs font-bold'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <ClipboardCheck className="size-3.5" />
                <span>Kartu Stok</span>
              </button>
            </div>
          </div>

          {/* Filter & Search Toolbar (flex-wrap prevents 360px horizontal overflow) */}
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 min-w-[200px] sm:min-w-[240px]">
              <Search className="size-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder={
                  scope === 'STOCK_CARD'
                    ? 'Cari produk, SKU, referensi, pelaku...'
                    : 'Cari SKU, nama produk, kategori...'
                }
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full bg-card border border-border rounded-xl pl-10 pr-4 py-2 text-xs font-medium text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors shadow-xs"
              />
            </div>

            {scope !== 'STOCK_CARD' && (
              <>
                <button
                  type="button"
                  onClick={() => setOnlyLowStock(!onlyLowStock)}
                  className={`px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer shrink-0 ${
                    onlyLowStock
                      ? 'bg-amber-500/15 border-amber-500/40 text-amber-800 dark:text-amber-300 shadow-xs'
                      : 'bg-card border-border text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <Filter className="size-3.5" />
                  <span>Stok Kritis Saja</span>
                </button>

                <button
                  type="button"
                  onClick={() => loadMonitoring()}
                  disabled={loading}
                  aria-label="Muat ulang stok monitoring"
                  className="px-3 py-2 rounded-xl border border-border bg-card text-xs font-semibold text-muted-foreground hover:text-foreground flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
                >
                  <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
                  <span className="hidden sm:inline">Segarkan</span>
                </button>
              </>
            )}
          </div>
        </div>

        {scope === 'STOCK_CARD' ? (
          <StockCardPanel
            movements={movements}
            products={data}
            loading={movementsLoading}
            error={movementsError}
            isOwner={isOwner}
            outletFilter={movementOutlet}
            onOutletFilterChange={setMovementOutlet}
            productFilter={movementProduct}
            onProductFilterChange={setMovementProduct}
            sourceFilter={movementSource}
            onSourceFilterChange={setMovementSource}
            movementDate={movementDate}
            onMovementDateChange={setMovementDate}
            search={search}
            onResetFilters={() => {
              if (isOwner) setMovementOutlet('ALL');
              setMovementProduct('ALL');
              setMovementSource('ALL');
              setMovementDate('');
              setSearch('');
            }}
            onReload={() => loadMovements()}
          />
        ) : (
          <StockMonitoringTable
            rows={filteredData}
            hasAnyData={data.length > 0}
            loading={loading}
            loadError={loadError}
            scope={scope}
            targetOutletId={targetOutletId}
            targetOutletInfo={targetOutletInfo}
            isOwner={isOwner}
            showHpp={showHpp}
            canUploadImage={allowUploadImage}
            onRetry={() => loadMonitoring()}
            onUploadProductImage={(product: InventoryProduct) =>
              setUploadTargetProduct({
                id: product.id,
                sku: product.sku,
                name: product.name,
                image: product.image,
              })
            }
            onEditProduct={(row) => {
              setEditingProduct({
                ...row.product,
                minAlert: row.minAlertQty,
              });
              setIsProductModalOpen(true);
            }}
          />
        )}
      </div>

      {/* Stock Opname Modal */}
      <StockOpnameModal
        isOpen={isOpnameModalOpen}
        onClose={() => setIsOpnameModalOpen(false)}
        products={data}
        activeOutletId={targetOutletId === 'toko-1' ? 'toko-1' : 'toko-2'}
        onOpnameSuccess={() => {
          loadMonitoring();
          if (scope === 'STOCK_CARD') {
            loadMovements();
          }
        }}
      />

      {/* S3 Product Image Upload Modal */}
      {allowUploadImage && (
        <ProductImageUploadModal
          isOpen={Boolean(uploadTargetProduct)}
          product={uploadTargetProduct}
          onClose={() => setUploadTargetProduct(null)}
          onUploaded={(productId, newUrl) => {
            setData((prev) =>
              prev.map((row) =>
                row.product.id === productId
                  ? { ...row, product: { ...row.product, image: newUrl } }
                  : row
              )
            );
          }}
        />
      )}

      {/* Admin Product Master CRUD Modal */}
      <AdminProductModal
        isOpen={isProductModalOpen}
        onClose={() => setIsProductModalOpen(false)}
        editingProduct={editingProduct}
        categories={categories}
        onSaved={() => loadMonitoring()}
      />
    </DashboardLayout>
  );
}
