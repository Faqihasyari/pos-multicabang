import { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ClipboardCheck,
  X,
  AlertCircle,
  CheckCircle2,
  Building2,
  Store,
  RefreshCw,
  History,
  FileText,
  Lock,
} from 'lucide-react';
import { playBeep } from '@/lib/audio';
import { authStore } from '@/lib/authStore';
import {
  fetchStockOpnameAudit,
  submitStockOpname,
  type StockOpnameAuditRecord,
} from '@/lib/inventoryApi';
import {
  calcQtyDifference,
  formatQty,
  roundQty3,
  validatePhysicalStockInput,
} from '@/lib/qtyUtils';

export interface ProductInventoryOption {
  product: {
    id: string;
    name: string;
    sku: string;
    unit: string;
    allowDecimal?: boolean;
  };
  toko1Stock: number;
  toko2Stock: number;
}

interface StockOpnameModalProps {
  isOpen: boolean;
  onClose: () => void;
  products: ProductInventoryOption[];
  activeOutletId: 'toko-1' | 'toko-2';
  onOpnameSuccess: () => void;
}

export function StockOpnameModal({
  isOpen,
  onClose,
  products,
  activeOutletId,
  onOpnameSuccess,
}: StockOpnameModalProps) {
  const currentUser = authStore.getUser();
  const lockedOutlet: 'toko-1' | 'toko-2' | null =
    currentUser?.outletId === 'toko-1' || currentUser?.outletId === 'toko-2'
      ? currentUser.outletId
      : null;

  const [selectedOutlet, setSelectedOutlet] = useState<'toko-1' | 'toko-2'>(
    lockedOutlet || activeOutletId
  );
  const [selectedProductId, setSelectedProductId] = useState<string>(
    products[0]?.product.id || ''
  );
  const [actualStock, setActualStock] = useState<string>('');
  const [reason, setReason] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'FORM' | 'LOGS'>('FORM');
  const [auditLogs, setAuditLogs] = useState<StockOpnameAuditRecord[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedOutlet(lockedOutlet || activeOutletId);
    setError(null);
    setSuccessMessage(null);
    if (!selectedProductId && products[0]?.product.id) {
      setSelectedProductId(products[0].product.id);
    }
  }, [isOpen, lockedOutlet, activeOutletId, products, selectedProductId]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const loadAuditLogs = useCallback(async () => {
    setLoadingLogs(true);
    try {
      const targetOutlet = lockedOutlet || selectedOutlet;
      const rows = await fetchStockOpnameAudit(targetOutlet);
      setAuditLogs(rows);
    } catch {
      // ignore transient log fetch errors
    } finally {
      setLoadingLogs(false);
    }
  }, [lockedOutlet, selectedOutlet]);

  if (!isOpen) return null;

  const currentItem =
    products.find((p) => p.product.id === selectedProductId) || products[0];
  const allowDecimal = Boolean(currentItem?.product.allowDecimal);
  const systemStock = currentItem
    ? selectedOutlet === 'toko-1'
      ? currentItem.toko1Stock
      : currentItem.toko2Stock
    : 0;

  const parsedActual = actualStock !== '' ? Number(actualStock) : NaN;
  const hasValidPreview = Number.isFinite(parsedActual) && parsedActual >= 0;
  const roundedActualPreview = hasValidPreview
    ? allowDecimal
      ? roundQty3(parsedActual)
      : parsedActual
    : NaN;
  const difference = hasValidPreview
    ? calcQtyDifference(roundedActualPreview, systemStock)
    : 0;

  const handleTabChange = (tab: 'FORM' | 'LOGS') => {
    setActiveTab(tab);
    setError(null);
    setSuccessMessage(null);
    if (tab === 'LOGS') {
      loadAuditLogs();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);

    if (!currentItem) {
      setError('Produk belum tersedia untuk dilakukan stock opname.');
      return;
    }

    const validation = validatePhysicalStockInput(actualStock, allowDecimal);
    if (!validation.valid || validation.value === null) {
      setError(validation.error || 'Masukkan angka stok fisik riil yang valid.');
      return;
    }

    if (!reason.trim()) {
      setError('Alasan penyesuaian wajib diisi untuk jejak audit.');
      return;
    }

    const targetOutlet = lockedOutlet || selectedOutlet;
    setIsSubmitting(true);
    try {
      const data = await submitStockOpname({
        outletId: targetOutlet,
        productId: currentItem.product.id,
        actualStock: validation.value,
        reason: reason.trim(),
        adjustedBy: currentUser?.name || 'Petugas Inventaris Toko',
      });

      if (data.success) {
        playBeep(1400, 0.15);
        setSuccessMessage(data.message || 'Stok fisik berhasil disesuaikan.');
        setActualStock('');
        setReason('');
        onOpnameSuccess();
        await loadAuditLogs();
      } else {
        setError(data.error || 'Gagal menyimpan penyesuaian stok.');
      }
    } catch {
      setError('Terjadi gangguan jaringan saat memproses stock opname.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
        role="dialog"
        aria-modal="true"
        aria-label="Stock Opname dan Penyesuaian Fisik"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95 }}
          className="bg-card rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-2xl border border-border space-y-4 max-h-[92dvh] overflow-y-auto"
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-border pb-3">
            <div className="flex items-center gap-2">
              <div className="size-9 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                <ClipboardCheck className="size-5" />
              </div>
              <div>
                <h3 className="font-bold text-sm text-foreground">
                  Stock Opname &amp; Penyesuaian Fisik
                </h3>
                <span className="text-xs text-muted-foreground">
                  Audit fisik barang, hitung selisih presisi, dan rekam jejak audit
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup dialog stock opname"
              className="size-8 rounded-lg hover:bg-muted flex items-center justify-center text-muted-foreground cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>

          {/* Navigation Tabs */}
          <div className="flex gap-1.5 p-1 bg-muted rounded-xl text-xs font-semibold">
            <button
              type="button"
              onClick={() => handleTabChange('FORM')}
              className={`flex-1 py-1.5 rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                activeTab === 'FORM'
                  ? 'bg-card text-foreground shadow-2xs font-bold'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <FileText className="size-3.5" />
              <span>Input Hasil Fisik</span>
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('LOGS')}
              className={`flex-1 py-1.5 rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                activeTab === 'LOGS'
                  ? 'bg-card text-foreground shadow-2xs font-bold'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <History className="size-3.5" />
              <span>Riwayat Audit Opname</span>
            </button>
          </div>

          {error && (
            <div className="p-3 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-700 dark:text-rose-400 text-xs flex items-center gap-2">
              <AlertCircle className="size-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {successMessage && (
            <div className="p-3 bg-emerald-500/10 border border-emerald-500/20 rounded-xl text-emerald-700 dark:text-emerald-400 text-xs flex items-center gap-2">
              <CheckCircle2 className="size-4 shrink-0" />
              <span>{successMessage}</span>
            </div>
          )}

          {activeTab === 'FORM' ? (
            <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
              {/* Outlet Selection (locked to assigned outlet for non-OWNER staff) */}
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider block">
                    Pilih Cabang Opname:
                  </label>
                  {lockedOutlet && (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
                      <Lock className="size-3" />
                      Terkunci ke gerai Anda
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={Boolean(lockedOutlet && lockedOutlet !== 'toko-1')}
                    onClick={() => setSelectedOutlet('toko-1')}
                    className={`p-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-all ${
                      selectedOutlet === 'toko-1'
                        ? 'border-blue-600 bg-blue-500/10 text-blue-700 dark:text-blue-400 font-bold'
                        : 'border-border text-muted-foreground'
                    } ${
                      lockedOutlet && lockedOutlet !== 'toko-1'
                        ? 'opacity-40 cursor-not-allowed'
                        : 'cursor-pointer'
                    }`}
                  >
                    <Building2 className="size-3.5" />
                    <span>Toko 1 (Gudang Pusat)</span>
                  </button>

                  <button
                    type="button"
                    disabled={Boolean(lockedOutlet && lockedOutlet !== 'toko-2')}
                    onClick={() => setSelectedOutlet('toko-2')}
                    className={`p-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-all ${
                      selectedOutlet === 'toko-2'
                        ? 'border-emerald-600 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 font-bold'
                        : 'border-border text-muted-foreground'
                    } ${
                      lockedOutlet && lockedOutlet !== 'toko-2'
                        ? 'opacity-40 cursor-not-allowed'
                        : 'cursor-pointer'
                    }`}
                  >
                    <Store className="size-3.5" />
                    <span>Toko 2 (Cabang Satelit)</span>
                  </button>
                </div>
              </div>

              {/* Product Selection */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider block">
                  Pilih Produk:
                </label>
                <select
                  value={selectedProductId}
                  onChange={(e) => {
                    setSelectedProductId(e.target.value);
                    setError(null);
                  }}
                  className="w-full bg-muted border border-border rounded-xl px-3 py-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {products.map((item) => (
                    <option key={item.product.id} value={item.product.id}>
                      [{item.product.sku}] {item.product.name} (Stok Sistem:{' '}
                      {selectedOutlet === 'toko-1' ? item.toko1Stock : item.toko2Stock}{' '}
                      {item.product.unit})
                    </option>
                  ))}
                </select>
              </div>

              {/* System vs Physical Grid */}
              <div className="grid grid-cols-3 gap-2 p-3 bg-muted rounded-2xl border border-border text-center">
                <div className="space-y-0.5">
                  <span className="text-xs text-muted-foreground block font-medium">
                    Stok Sistem
                  </span>
                  <span className="font-mono font-bold tabular-nums text-base text-foreground">
                    {formatQty(systemStock, allowDecimal)}{' '}
                    <span className="text-xs font-normal">{currentItem?.product.unit}</span>
                  </span>
                </div>

                <div className="space-y-0.5">
                  <span className="text-xs text-muted-foreground block font-medium">
                    Hasil Fisik
                  </span>
                  <span className="font-mono font-bold tabular-nums text-base text-foreground">
                    {hasValidPreview ? formatQty(roundedActualPreview, allowDecimal) : '-'}
                  </span>
                </div>

                <div className="space-y-0.5">
                  <span className="text-xs text-muted-foreground block font-medium">
                    Selisih Penyesuaian
                  </span>
                  <span
                    className={`font-mono font-black tabular-nums text-base ${
                      difference < 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : difference > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-muted-foreground'
                    }`}
                  >
                    {hasValidPreview
                      ? `${difference > 0 ? '+' : ''}${formatQty(difference, true)}`
                      : '-'}
                  </span>
                </div>
              </div>

              {/* Actual Physical Count Input */}
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider block">
                    Jumlah Stok Fisik Riil Terhitung *
                  </label>
                  {allowDecimal && (
                    <span className="rounded bg-blue-500/10 px-1.5 py-0.5 text-xs font-bold text-blue-700 dark:text-blue-300">
                      CURAH DESIMAL (0,001)
                    </span>
                  )}
                </div>
                <input
                  type="number"
                  min="0"
                  step={allowDecimal ? '0.001' : '1'}
                  required
                  placeholder={`Contoh: ${systemStock}`}
                  value={actualStock}
                  onChange={(e) => setActualStock(e.target.value)}
                  className="w-full bg-card border border-border rounded-xl px-3 py-2 text-xs font-mono font-bold tabular-nums text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus:border-amber-500"
                />
              </div>

              {/* Reason Textarea (Mandatory) */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider block">
                  Alasan Penyesuaian Stok Fisik *
                </label>
                <textarea
                  required
                  rows={2}
                  placeholder="Contoh: 1 Sak bocor saat dipindahkan, selisih hitung fisik bulanan..."
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full bg-card border border-border rounded-xl p-2.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>

              {/* Submit Buttons */}
              <div className="pt-2 flex gap-2">
                <button
                  type="submit"
                  disabled={isSubmitting || actualStock === ''}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 font-bold text-xs shadow-xs transition-all cursor-pointer disabled:opacity-50"
                >
                  {isSubmitting
                    ? 'Menyimpan Penyesuaian...'
                    : 'Simpan Penyesuaian & Rekam Audit'}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="py-2.5 px-4 rounded-xl border border-border text-muted-foreground hover:bg-muted text-xs font-semibold cursor-pointer"
                >
                  Batal
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto text-xs pr-1">
              {loadingLogs ? (
                <div className="py-8 text-center text-muted-foreground flex items-center justify-center gap-2">
                  <RefreshCw className="size-4 animate-spin" />
                  <span>Memuat riwayat audit...</span>
                </div>
              ) : auditLogs.length === 0 ? (
                <div className="py-8 text-center text-muted-foreground">
                  Belum ada catatan audit stock opname untuk cabang ini.
                </div>
              ) : (
                auditLogs.map((log) => (
                  <div
                    key={log.id}
                    className="p-3 bg-muted rounded-xl border border-border space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-foreground">
                        {log.productName}
                      </span>
                      <span
                        className={`font-mono font-bold tabular-nums text-xs ${
                          log.difference < 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {log.difference >= 0 ? `+${log.difference}` : log.difference}
                      </span>
                    </div>
                    <div className="flex justify-between text-xs text-muted-foreground font-mono tabular-nums">
                      <span>
                        Stok: {log.previousStock} &rarr; {log.actualStock}
                      </span>
                      <span>{new Date(log.createdAt).toLocaleDateString('id-ID')}</span>
                    </div>
                    <p className="text-xs text-muted-foreground italic pt-0.5">
                      &ldquo;{log.reason}&rdquo;
                    </p>
                    <div className="text-xs text-muted-foreground">
                      Oleh: {log.adjustedBy} &bull; {log.id}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
