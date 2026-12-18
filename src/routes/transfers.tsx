import { createFileRoute } from '@tanstack/react-router';
import { useState, useEffect } from 'react';
import {
  ArrowLeftRight,
  Send,
  CheckCircle2,
  Plus,
  Building2,
  X,
  AlertTriangle,
  Truck,
  Ban,
  UserCheck,
} from 'lucide-react';
import { DashboardLayout } from '@/components/layout/dashboard-layout';
import { authStore } from '@/lib/authStore';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

export const Route = createFileRoute('/transfers')({
  component: TransfersPage,
});

interface TransferItem {
  productId: string;
  productName: string;
  qtyRequested: number;
  qtyDispatched: number;
  qtyReceived: number;
}

interface TransferRecord {
  id: string;
  fromOutletId: string;
  toOutletId: string;
  type?: 'RESTOCK' | 'RETURN' | 'REBALANCE';
  status: 'REQUESTED' | 'DISPATCHED' | 'RECEIVED' | 'CANCELLED';
  courierName?: string | null;
  dispatchedBy?: string | null;
  receivedBy?: string | null;
  notes: string;
  items: TransferItem[];
  requestedAt: string;
  dispatchedAt?: string;
  receivedAt?: string;
}

function TransfersPage() {
  const [transfers, setTransfers] = useState<TransferRecord[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  // Form State
  const [fromOutletId, setFromOutletId] = useState<string>('toko-1');
  const [toOutletId, setToOutletId] = useState<string>('toko-2');
  const [transferType, setTransferType] = useState<'RESTOCK' | 'RETURN' | 'REBALANCE'>('RESTOCK');
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [requestQty, setRequestQty] = useState<number>(10);
  const [requestNotes, setRequestNotes] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Dispatch Courier Modal State
  const [dispatchModalTransfer, setDispatchModalTransfer] = useState<TransferRecord | null>(null);
  const [courierNameInput, setCourierNameInput] = useState<string>('');
  const [dispatchQtys, setDispatchQtys] = useState<Record<string, number>>({});
  const [isDispatching, setIsDispatching] = useState(false);

  // Reject Modal State
  const [rejectModalTransfer, setRejectModalTransfer] = useState<TransferRecord | null>(null);
  const [rejectReason, setRejectReason] = useState<string>('');
  const [isRejecting, setIsRejecting] = useState(false);

  // Receive / Partial Damaged Modal State
  const [receiveModalTransfer, setReceiveModalTransfer] = useState<TransferRecord | null>(null);
  const [receiveQtys, setReceiveQtys] = useState<Record<string, number>>({});
  const [receiveNotes, setReceiveNotes] = useState<string>('');
  const [isReceiving, setIsReceiving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [trRes, invRes] = await Promise.all([
        fetch('/api/transfers'),
        fetch('/api/inventory/monitoring'),
      ]);
      if (!trRes.ok || !invRes.ok) throw new Error('HTTP error');
      const [trData, invData] = await Promise.all([trRes.json(), invRes.json()]);
      setTransfers(Array.isArray(trData) ? trData : []);
      setProducts(Array.isArray(invData) ? invData : []);
    } catch {
      setLoadError('Gagal memuat data mutasi stok dari server. Silakan coba lagi.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();

    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const preselect = params.get('requestProductId');
      if (preselect) {
        setSelectedProductId(preselect);
        setIsModalOpen(true);
      }
    }
  }, []);

  const handleOpenDispatchModal = (transfer: TransferRecord) => {
    setDispatchModalTransfer(transfer);
    setCourierNameInput('Kurir Internal Toko');
    const initialQtys: Record<string, number> = {};
    transfer.items.forEach((it) => {
      initialQtys[it.productId] = it.qtyRequested;
    });
    setDispatchQtys(initialQtys);
    setActionError(null);
  };

  const handleConfirmDispatch = async () => {
    if (!dispatchModalTransfer) return;
    setIsDispatching(true);
    setActionError(null);

    try {
      const res = await fetch(`/api/transfers/${dispatchModalTransfer.id}/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          courierName: courierNameInput.trim() || 'Kurir Internal Toko',
          dispatchedBy: authStore.getUser()?.name || 'Petugas Gudang Toko 1',
          items: dispatchModalTransfer.items.map((it) => ({
            productId: it.productId,
            qtyDispatched: Math.max(1, Number(dispatchQtys[it.productId] ?? it.qtyRequested)),
          })),
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setDispatchModalTransfer(null);
        loadData();
      } else {
        setActionError(data.error || 'Gagal mengirim barang.');
      }
    } catch {
      setActionError('Gagal menghubungi server.');
    } finally {
      setIsDispatching(false);
    }
  };

  const handleOpenRejectModal = (transfer: TransferRecord) => {
    setRejectModalTransfer(transfer);
    setRejectReason('');
    setActionError(null);
  };

  const handleConfirmReject = async () => {
    if (!rejectModalTransfer) return;
    if (!rejectReason.trim()) {
      setActionError('Alasan penolakan mutasi wajib diisi.');
      return;
    }
    setIsRejecting(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/transfers/${rejectModalTransfer.id}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: rejectReason.trim() }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setRejectModalTransfer(null);
        setRejectReason('');
        loadData();
      } else {
        setActionError(data.error || 'Gagal menolak permintaan mutasi.');
      }
    } catch {
      setActionError('Gagal menghubungi server.');
    } finally {
      setIsRejecting(false);
    }
  };

  const handleOpenReceiveModal = (transfer: TransferRecord) => {
    setReceiveModalTransfer(transfer);
    const initialQtys: Record<string, number> = {};
    transfer.items.forEach((it) => {
      initialQtys[it.productId] = it.qtyDispatched || it.qtyRequested;
    });
    setReceiveQtys(initialQtys);
    setReceiveNotes('');
    setActionError(null);
  };

  const handleConfirmReceive = async () => {
    if (!receiveModalTransfer) return;
    setIsReceiving(true);
    setActionError(null);

    try {
      const res = await fetch(`/api/transfers/${receiveModalTransfer.id}/receive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          receivedBy: authStore.getUser()?.name || 'Petugas Penerima Cabang',
          notes: receiveNotes.trim() || undefined,
          items: receiveModalTransfer.items.map((it) => ({
            productId: it.productId,
            qtyReceived: Math.max(0, Number(receiveQtys[it.productId] ?? it.qtyDispatched ?? it.qtyRequested)),
          })),
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setReceiveModalTransfer(null);
        loadData();
      } else {
        setActionError(data.error || 'Gagal memproses penerimaan.');
      }
    } catch {
      setActionError('Gagal menghubungi server.');
    } finally {
      setIsReceiving(false);
    }
  };

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!selectedProductId) {
      setFormError('Harap pilih produk yang ingin dimutasi.');
      return;
    }

    if (requestQty <= 0) {
      setFormError('Jumlah mutasi minimal 1 pcs.');
      return;
    }

    const selectedItem = products.find((p) => p.product.id === selectedProductId);
    if (!selectedItem) {
      setFormError('Data produk tidak ditemukan.');
      return;
    }

    setIsSubmitting(true);

    try {
      const res = await fetch('/api/transfers/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromOutletId,
          toOutletId,
          type: transferType,
          notes: requestNotes.trim() || `${transferType === 'RESTOCK' ? 'Permintaan restock' : 'Retur/Relokasi'} ${selectedItem.product.name}`,
          items: [
            {
              productId: selectedItem.product.id,
              productName: selectedItem.product.name,
              qtyRequested: Number(requestQty),
            },
          ],
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setIsModalOpen(false);
        setSelectedProductId('');
        setRequestQty(10);
        setRequestNotes('');
        loadData();
      } else {
        setFormError(data.error || 'Gagal mengajukan permintaan transfer.');
      }
    } catch {
      setFormError('Gangguan jaringan saat menghubungi server.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredTransfers = transfers.filter((t) => {
    if (statusFilter === 'ALL') return true;
    return t.status === statusFilter;
  });

  const selectedProductData = products.find((p) => p.product.id === selectedProductId);

  const getOutletName = (id: string) => {
    if (id === 'toko-1') return 'Toko 1 (Pusat & Gudang)';
    if (id === 'toko-2') return 'Toko 2 (Cabang Satelit)';
    return id;
  };

  return (
    <DashboardLayout title="Distribusi & Mutasi Stok Antar-Cabang">
      <div className="p-6 space-y-4">
        {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-zinc-900 p-4 sm:p-5 rounded-2xl border border-zinc-200/80 dark:border-zinc-800 shadow-xs">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300">
              <ArrowLeftRight className="size-4" />
            </span>
            <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100 tracking-tight">
              Mutasi &amp; Transfer Stok Dua Arah
            </h2>
          </div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            Protokol distribusi 3 tahap (Toko 1 &harr; Toko 2): Permintaan &rarr; Pengiriman Berkurir &rarr; Konfirmasi Diterima
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setFormError(null);
            setIsModalOpen(true);
          }}
          className="px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-900 font-semibold text-xs flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer self-start sm:self-auto"
        >
          <Plus className="size-4" />
          <span>Buat Mutasi / Retur Baru</span>
        </button>
      </div>

      {/* Filter Tabs */}
      <div className="overflow-x-auto scrollbar-none max-w-full py-0.5">
        <div className="flex items-center gap-1.5 p-1 bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-xl text-xs w-fit shrink-0 shadow-xs">
          {[
            { label: 'Semua Status', value: 'ALL' },
            { label: 'Menunggu Pengiriman', value: 'REQUESTED' },
            { label: 'Dalam Perjalanan', value: 'DISPATCHED' },
            { label: 'Selesai Diterima', value: 'RECEIVED' },
            { label: 'Ditolak / Dibatalkan', value: 'CANCELLED' },
          ].map((tab) => (
            <button
              key={tab.value}
              type="button"
              onClick={() => setStatusFilter(tab.value)}
              className={`px-3 py-1.5 rounded-lg font-semibold text-xs transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                statusFilter === tab.value
                  ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Transfer List */}
      <div className="space-y-3">
        {loading && transfers.length === 0 ? (
          <div className="space-y-3">
            {[1, 2, 3].map((idx) => (
              <div key={idx} className="h-32 rounded-2xl bg-zinc-100 dark:bg-zinc-900 motion-safe:animate-pulse" />
            ))}
          </div>
        ) : loadError && transfers.length === 0 ? (
          <div className="p-10 text-center space-y-3 bg-white dark:bg-zinc-900 border border-rose-200 dark:border-rose-900/50 rounded-2xl shadow-xs">
            <p className="text-xs font-semibold text-rose-600 dark:text-rose-400">{loadError}</p>
            <button
              type="button"
              onClick={loadData}
              className="px-3.5 py-1.5 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-bold cursor-pointer"
            >
              Coba Lagi
            </button>
          </div>
        ) : filteredTransfers.length === 0 ? (
          <div className="p-12 text-center text-xs text-zinc-400 dark:text-zinc-500 bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl shadow-xs">
            Tidak ada dokumen mutasi transfer stok dengan filter yang dipilih.
          </div>
        ) : (
          filteredTransfers.map((t) => {
            const isReverse = t.fromOutletId === 'toko-2';
            const typeLabel =
              t.type === 'RETURN'
                ? 'Retur Barang'
                : t.type === 'REBALANCE'
                ? 'Relokasi Stok'
                : 'Restock Pasokan';

            return (
              <div
                key={t.id}
                className="p-4 sm:p-5 bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl shadow-xs space-y-3.5"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-zinc-900 dark:text-zinc-100">
                        {t.id}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                          isReverse
                            ? 'bg-purple-500/10 text-purple-700 dark:text-purple-400 border-purple-500/20'
                            : 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20'
                        }`}
                      >
                        {typeLabel}
                      </span>
                      <span className="text-[10px] text-zinc-400 dark:text-zinc-500 font-mono">
                        {new Date(t.requestedAt).toLocaleString('id-ID')}
                      </span>
                    </div>

                    <h4 className="font-semibold text-xs text-zinc-800 dark:text-zinc-200 mt-1.5 flex items-center gap-1.5 flex-wrap">
                      <Building2 className="size-3.5 text-zinc-400" />
                      <span className="text-zinc-900 dark:text-zinc-100 font-bold">
                        {getOutletName(t.fromOutletId)}
                      </span>
                      <span className="text-zinc-400">&rarr;</span>
                      <Building2 className="size-3.5 text-zinc-400" />
                      <span className="text-zinc-900 dark:text-zinc-100 font-bold">
                        {getOutletName(t.toOutletId)}
                      </span>
                    </h4>

                    {t.notes && (
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 italic">
                        &ldquo;{t.notes}&rdquo;
                      </p>
                    )}
                  </div>

                  <Badge
                    variant="outline"
                    className={`rounded-full text-[10px] font-semibold self-start ${
                      t.status === 'REQUESTED'
                        ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30'
                        : t.status === 'DISPATCHED'
                        ? 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/30'
                        : t.status === 'CANCELLED'
                        ? 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/30'
                        : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20'
                    }`}
                  >
                    {t.status === 'REQUESTED'
                      ? 'Tahap 1: Menunggu Pengiriman'
                      : t.status === 'DISPATCHED'
                      ? 'Tahap 2: Dalam Pengiriman'
                      : t.status === 'CANCELLED'
                      ? 'Ditolak / Dibatalkan'
                      : 'Tahap 3: Selesai Diverifikasi'}
                  </Badge>
                </div>

                {/* Visual Timeline Tracking */}
                <div className="p-3 bg-zinc-50 dark:bg-zinc-800/40 rounded-xl border border-zinc-200/60 dark:border-zinc-800 text-xs">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {/* Stage 1 */}
                    <div className="flex items-start gap-2.5">
                      <div className="size-5 rounded-full bg-emerald-600 text-white flex items-center justify-center text-[10px] font-bold shrink-0">
                        1
                      </div>
                      <div>
                        <span className="font-semibold text-[11px] text-zinc-900 dark:text-zinc-100 block">
                          Permintaan Diajukan
                        </span>
                        <span className="text-[10px] text-zinc-400 dark:text-zinc-500 block font-mono">
                          {new Date(t.requestedAt).toLocaleTimeString('id-ID', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                    </div>

                    {/* Stage 2 */}
                    <div className="flex items-start gap-2.5">
                      <div
                        className={`size-5 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 ${
                          t.dispatchedAt
                            ? 'bg-blue-600 text-white'
                            : 'bg-zinc-200 dark:bg-zinc-700 text-zinc-500 dark:text-zinc-400'
                        }`}
                      >
                        2
                      </div>
                      <div>
                        <span className="font-semibold text-[11px] text-zinc-900 dark:text-zinc-100 flex items-center gap-1">
                          <Truck className="size-3 text-zinc-400" />
                          <span>{t.dispatchedAt ? 'Dikirim via Kurir' : 'Menunggu Pengiriman'}</span>
                        </span>
                        {t.courierName && (
                          <span className="text-[10px] text-blue-600 dark:text-blue-400 font-medium block">
                            Kurir: {t.courierName}
                          </span>
                        )}
                        {t.dispatchedAt && (
                          <span className="text-[10px] text-zinc-400 dark:text-zinc-500 font-mono block">
                            {new Date(t.dispatchedAt).toLocaleTimeString('id-ID', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Stage 3 */}
                    <div className="flex items-start gap-2.5">
                      <div
                        className={`size-5 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 ${
                          t.receivedAt
                            ? 'bg-emerald-600 text-white'
                            : 'bg-zinc-200 dark:bg-zinc-700 text-zinc-500 dark:text-zinc-400'
                        }`}
                      >
                        3
                      </div>
                      <div>
                        <span className="font-semibold text-[11px] text-zinc-900 dark:text-zinc-100 flex items-center gap-1">
                          <UserCheck className="size-3 text-zinc-400" />
                          <span>{t.receivedAt ? 'Diterima & Selesai' : 'Menunggu Penerimaan'}</span>
                        </span>
                        {t.receivedBy && (
                          <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium block">
                            Oleh: {t.receivedBy}
                          </span>
                        )}
                        {t.receivedAt && (
                          <span className="text-[10px] text-zinc-400 dark:text-zinc-500 font-mono block">
                            {new Date(t.receivedAt).toLocaleTimeString('id-ID', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Transfer Items Details */}
                <div className="p-3 bg-zinc-50 dark:bg-zinc-800/40 rounded-xl space-y-2 text-xs border border-zinc-200/60 dark:border-zinc-800">
                  <span className="text-[10px] font-semibold text-zinc-400 dark:text-zinc-500 uppercase tracking-wider block">
                    Rincian Barang yang Dimutasi:
                  </span>
                  <div className="space-y-1.5">
                    {t.items.map((item) => (
                      <div key={item.productId} className="flex items-center justify-between text-xs">
                        <span className="font-medium text-zinc-800 dark:text-zinc-200">
                          {item.productName}
                        </span>
                        <div className="flex items-center gap-3 font-mono text-[11px]">
                          <span className="text-zinc-500 dark:text-zinc-400">
                            Diminta: <strong className="text-zinc-900 dark:text-zinc-100 font-bold">{item.qtyRequested}</strong>
                          </span>
                          {item.qtyDispatched > 0 && (
                            <span className="text-blue-600 dark:text-blue-400">
                              Dikirim: <strong className="font-bold">{item.qtyDispatched}</strong>
                            </span>
                          )}
                          {item.qtyReceived > 0 && (
                            <span className="text-emerald-600 dark:text-emerald-400">
                              Diterima: <strong className="font-bold">{item.qtyReceived}</strong>
                            </span>
                          )}
                          {item.qtyDispatched > 0 && item.qtyReceived > 0 && item.qtyReceived < item.qtyDispatched && (
                            <span className="text-rose-600 dark:text-rose-400">
                              Rusak/Selisih: <strong className="font-bold">{item.qtyDispatched - item.qtyReceived}</strong>
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Action Buttons based on Role/Step */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 border-t border-zinc-100 dark:border-zinc-800 text-xs">
                  <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
                    {t.status === 'REQUESTED' && `Menunggu pengemasan & kirim dari ${getOutletName(t.fromOutletId)}`}
                    {t.status === 'DISPATCHED' && `Barang sedang dibawa kurir menuju ${getOutletName(t.toOutletId)}`}
                    {t.status === 'RECEIVED' && `Stok resmi dibukukan di ${getOutletName(t.toOutletId)}`}
                    {t.status === 'CANCELLED' && `Permintaan mutasi ditolak / dibatalkan (stok tidak berkurang)`}
                  </span>

                  <div className="flex items-center gap-2 self-end sm:self-auto flex-wrap">
                    {t.status === 'REQUESTED' &&
                      (() => {
                        const user = authStore.getUser();
                        const canApproveSource = !user || user.outletId === 'ALL' || user.outletId === t.fromOutletId;
                        return canApproveSource ? (
                          <>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => handleOpenRejectModal(t)}
                              className="h-8 rounded-lg border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-semibold gap-1.5 cursor-pointer"
                            >
                              <Ban className="size-3.5" />
                              <span>Tolak Mutasi</span>
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => handleOpenDispatchModal(t)}
                              className="h-8 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold gap-1.5 cursor-pointer"
                            >
                              <Send className="size-3.5" />
                              <span>Kirim Barang &amp; Input Kurir</span>
                            </Button>
                          </>
                        ) : null;
                      })()}

                    {t.status === 'DISPATCHED' &&
                      (() => {
                        const user = authStore.getUser();
                        const canReceive = !user || user.outletId === 'ALL' || user.outletId === t.toOutletId;
                        return canReceive ? (
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => handleOpenReceiveModal(t)}
                            className="h-8 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold gap-1.5 cursor-pointer"
                          >
                            <CheckCircle2 className="size-3.5" />
                            <span>Konfirmasi Terima Barang</span>
                          </Button>
                        ) : null;
                      })()}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Dispatch Modal (Input Courier Name) */}
      {dispatchModalTransfer && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Input Kurir Pengiriman">
          <div className="bg-white dark:bg-zinc-900 rounded-2xl max-w-sm w-full p-5 shadow-2xl border border-zinc-200 dark:border-zinc-800 space-y-4">
            <div className="flex items-center justify-between border-b border-zinc-100 dark:border-zinc-800 pb-3">
              <div className="flex items-center gap-2">
                <div className="size-8 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                  <Truck className="size-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-zinc-900 dark:text-zinc-100">Kirim Barang (Dispatch)</h3>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono">ID: {dispatchModalTransfer.id}</p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setDispatchModalTransfer(null)}
                className="size-7 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-center text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3 bg-zinc-50 dark:bg-zinc-800/50 rounded-xl text-zinc-700 dark:text-zinc-300 border border-zinc-200/60 dark:border-zinc-800">
                <span className="block text-[11px] text-zinc-400 dark:text-zinc-500">Rute Pengiriman:</span>
                <span className="font-semibold text-zinc-900 dark:text-zinc-100 block mt-0.5">
                  {getOutletName(dispatchModalTransfer.fromOutletId)} &rarr; {getOutletName(dispatchModalTransfer.toOutletId)}
                </span>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-zinc-700 dark:text-zinc-300 block">Nama Kurir / Petugas Ekspedisi *</label>
                <input
                  type="text"
                  value={courierNameInput}
                  onChange={(e) => setCourierNameInput(e.target.value)}
                  placeholder="Contoh: Budi (Kurir Internal) atau GrabExpress"
                  className="w-full bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-xl p-2.5 text-xs text-zinc-900 dark:text-zinc-100 font-medium focus:outline-none focus:ring-1 focus:ring-zinc-400 dark:focus:ring-zinc-600"
                  required
                />
              </div>

              <div className="space-y-2">
                <label className="font-semibold text-zinc-700 dark:text-zinc-300 block">
                  Jumlah Dikirim (bisa disesuaikan sesuai stok siap kirim):
                </label>
                {dispatchModalTransfer.items.map((it) => (
                  <div key={it.productId} className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200 dark:border-zinc-700 p-2">
                    <div className="min-w-0">
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100 block truncate">{it.productName}</span>
                      <span className="text-[10px] text-zinc-500">Diminta: {it.qtyRequested}</span>
                    </div>
                    <input
                      type="number"
                      min={1}
                      value={dispatchQtys[it.productId] ?? it.qtyRequested}
                      onChange={(e) =>
                        setDispatchQtys((prev) => ({ ...prev, [it.productId]: Number(e.target.value) }))
                      }
                      className="w-20 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1 text-right font-mono font-bold text-xs"
                    />
                  </div>
                ))}
              </div>

              {actionError && (
                <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 font-semibold">
                  {actionError}
                </div>
              )}

              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Stok pada outlet pengirim akan langsung dipotong setelah Anda menekan tombol di bawah.
              </p>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setDispatchModalTransfer(null)}
                  className="px-3.5 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 font-medium text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDispatch}
                  disabled={isDispatching}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold shadow-xs cursor-pointer disabled:opacity-50 transition-colors"
                >
                  {isDispatching ? 'Memproses...' : 'Kirim Sekarang'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Reject Modal (Wajib Alasan) */}
      {rejectModalTransfer && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Tolak Permintaan Mutasi">
          <div className="bg-white dark:bg-zinc-900 rounded-2xl max-w-sm w-full p-5 shadow-2xl border border-zinc-200 dark:border-zinc-800 space-y-4">
            <div className="flex items-center justify-between border-b border-zinc-100 dark:border-zinc-800 pb-3">
              <div className="flex items-center gap-2">
                <div className="size-8 rounded-xl bg-rose-500/10 text-rose-600 flex items-center justify-center">
                  <Ban className="size-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-zinc-900 dark:text-zinc-100">Tolak Permintaan Mutasi</h3>
                  <p className="text-[11px] text-zinc-500 font-mono">ID: {rejectModalTransfer.id}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRejectModalTransfer(null)}
                className="size-7 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-center text-zinc-400 cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              {actionError && (
                <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 font-semibold">
                  {actionError}
                </div>
              )}
              <div className="space-y-1">
                <label className="font-semibold text-zinc-700 dark:text-zinc-300 block">
                  Alasan Penolakan (Wajib Diisi) *
                </label>
                <input
                  type="text"
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="Contoh: Stok gudang pusat sedang kosong / salah cabang tujuan"
                  className="w-full bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-xl p-2.5 text-xs text-zinc-900 dark:text-zinc-100"
                />
              </div>
              <p className="text-[11px] text-zinc-500">
                Penolakan tidak memotong stok di cabang mana pun dan akan mencatat alasan pada riwayat mutasi.
              </p>
              <div className="flex justify-end gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
                <Button type="button" variant="outline" size="sm" onClick={() => setRejectModalTransfer(null)}>
                  Batal
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={isRejecting}
                  onClick={handleConfirmReject}
                  className="cursor-pointer"
                >
                  {isRejecting ? 'Menolak...' : 'Konfirmasi Tolak Mutasi'}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Receive Modal (Dengan Input Qty Diterima & Selisih Rusak) */}
      {receiveModalTransfer && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Konfirmasi Terima Mutasi">
          <div className="bg-white dark:bg-zinc-900 rounded-2xl max-w-md w-full p-5 shadow-2xl border border-zinc-200 dark:border-zinc-800 space-y-4">
            <div className="flex items-center justify-between border-b border-zinc-100 dark:border-zinc-800 pb-3">
              <div className="flex items-center gap-2">
                <div className="size-8 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center">
                  <CheckCircle2 className="size-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-zinc-900 dark:text-zinc-100">Konfirmasi Terima Barang</h3>
                  <p className="text-[11px] text-zinc-500 font-mono">ID: {receiveModalTransfer.id}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReceiveModalTransfer(null)}
                className="size-7 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-center text-zinc-400 cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              {actionError && (
                <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 font-semibold">
                  {actionError}
                </div>
              )}

              <div className="space-y-2">
                <span className="font-semibold text-zinc-700 dark:text-zinc-300 block">
                  Jumlah Fisik Diterima Baik (selisih otomatis dicatat sbg barang rusak):
                </span>
                {receiveModalTransfer.items.map((it) => {
                  const shipped = it.qtyDispatched || it.qtyRequested;
                  const received = receiveQtys[it.productId] ?? shipped;
                  const damaged = Math.max(0, shipped - received);
                  return (
                    <div key={it.productId} className="rounded-xl border border-zinc-200 dark:border-zinc-700 p-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-semibold text-zinc-900 dark:text-zinc-100 block truncate">{it.productName}</span>
                          <span className="text-[10px] text-zinc-500">Dikirim: {shipped}</span>
                        </div>
                        <input
                          type="number"
                          min={0}
                          max={shipped}
                          value={received}
                          onChange={(e) =>
                            setReceiveQtys((prev) => ({ ...prev, [it.productId]: Number(e.target.value) }))
                          }
                          className="w-20 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1 text-right font-mono font-bold text-xs"
                        />
                      </div>
                      {damaged > 0 && (
                        <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                          Selisih {damaged} unit akan dicatat sebagai Barang Rusak (DAMAGED_LOSS) &amp; tidak dikembalikan ke T1.
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-zinc-700 dark:text-zinc-300 block">
                  Catatan Penerimaan / Keterangan Selisih (Opsional)
                </label>
                <input
                  type="text"
                  value={receiveNotes}
                  onChange={(e) => setReceiveNotes(e.target.value)}
                  placeholder="Contoh: Diterima lengkap / 1 karung robek di pengiriman"
                  className="w-full bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-xl p-2.5 text-xs text-zinc-900 dark:text-zinc-100"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
                <Button type="button" variant="outline" size="sm" onClick={() => setReceiveModalTransfer(null)}>
                  Batal
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={isReceiving}
                  onClick={handleConfirmReceive}
                  className="bg-emerald-700 hover:bg-emerald-800 text-white cursor-pointer"
                >
                  {isReceiving ? 'Menyimpan...' : 'Simpan Penerimaan'}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Buat Permintaan Mutasi Stok Dua Arah */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Buat Permintaan Mutasi Stok">
          <div className="bg-white dark:bg-zinc-900 rounded-2xl max-w-lg w-full p-5 shadow-2xl border border-zinc-200 dark:border-zinc-800 space-y-4">
            <div className="flex items-center justify-between border-b border-zinc-100 dark:border-zinc-800 pb-3">
              <div className="flex items-center gap-2">
                <div className="size-8 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 flex items-center justify-center">
                  <ArrowLeftRight className="size-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-zinc-900 dark:text-zinc-100">Form Mutasi &amp; Retur Stok</h3>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Mendukung alur Toko 1 &harr; Toko 2</p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="size-7 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-center text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>

            {formError && (
              <div className="p-3 bg-rose-500/10 border border-rose-500/20 rounded-xl text-xs text-rose-700 dark:text-rose-400 font-semibold flex items-center gap-2">
                <AlertTriangle className="size-4 text-rose-600 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleCreateRequest} className="space-y-3.5 text-xs">
              {/* Pilihan Arah Mutasi */}
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="font-semibold text-zinc-700 dark:text-zinc-300 block">Cabang Asal (Pengirim) *</label>
                  <select
                    value={fromOutletId}
                    onChange={(e) => {
                      const newFrom = e.target.value;
                      setFromOutletId(newFrom);
                      setToOutletId(newFrom === 'toko-1' ? 'toko-2' : 'toko-1');
                      setTransferType(newFrom === 'toko-1' ? 'RESTOCK' : 'RETURN');
                    }}
                    className="w-full bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-xl p-2.5 text-xs text-zinc-900 dark:text-zinc-100 font-medium focus:outline-none focus:ring-1 focus:ring-zinc-400 dark:focus:ring-zinc-600"
                  >
                    <option value="toko-1">Toko 1 (Pusat &amp; Gudang)</option>
                    <option value="toko-2">Toko 2 (Cabang Satelit)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="font-semibold text-zinc-700 dark:text-zinc-300 block">Cabang Tujuan (Penerima) *</label>
                  <select
                    value={toOutletId}
                    onChange={(e) => {
                      const newTo = e.target.value;
                      setToOutletId(newTo);
                      setFromOutletId(newTo === 'toko-1' ? 'toko-2' : 'toko-1');
                      setTransferType(newTo === 'toko-2' ? 'RESTOCK' : 'RETURN');
                    }}
                    className="w-full bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-xl p-2.5 text-xs text-zinc-900 dark:text-zinc-100 font-medium focus:outline-none focus:ring-1 focus:ring-zinc-400 dark:focus:ring-zinc-600"
                  >
                    <option value="toko-2">Toko 2 (Cabang Satelit)</option>
                    <option value="toko-1">Toko 1 (Pusat &amp; Gudang)</option>
                  </select>
                </div>
              </div>

              {/* Tipe Mutasi */}
              <div className="space-y-1">
                <label className="font-semibold text-zinc-700 dark:text-zinc-300 block">Tipe Mutasi *</label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'RESTOCK', label: 'Restock Pasokan' },
                    { id: 'RETURN', label: 'Retur Cacat/Exp' },
                    { id: 'REBALANCE', label: 'Relokasi Stok' },
                  ].map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTransferType(t.id as any)}
                      className={`p-2 rounded-xl text-center font-semibold text-[11px] border transition-colors cursor-pointer ${
                        transferType === t.id
                          ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-zinc-900 dark:border-zinc-100 shadow-xs'
                          : 'bg-zinc-50 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-700/60'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-zinc-700 dark:text-zinc-300 block">Pilih Barang yang Dimutasi *</label>
                <select
                  value={selectedProductId}
                  onChange={(e) => setSelectedProductId(e.target.value)}
                  className="w-full bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-xl p-2.5 text-xs text-zinc-900 dark:text-zinc-100 font-medium focus:outline-none focus:ring-1 focus:ring-zinc-400 dark:focus:ring-zinc-600"
                  required
                >
                  <option value="">-- Pilih Barang dari Master Katalog --</option>
                  {products.map((row) => (
                    <option key={row.product.id} value={row.product.id}>
                      {row.product.name} ({row.product.sku}) — T1: {row.toko1Stock} | T2: {row.toko2Stock}
                    </option>
                  ))}
                </select>
              </div>

              {/* Live Stock Comparison Card */}
              {selectedProductData && (
                <div className="grid grid-cols-2 gap-2.5 p-3 rounded-xl bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200/80 dark:border-zinc-700 text-xs">
                  <div>
                    <span className="text-[10px] text-zinc-500 dark:text-zinc-400 block">Stok Toko 1 (Pusat):</span>
                    <span className="font-mono font-bold text-sm text-zinc-900 dark:text-zinc-100 block tabular-nums">
                      {selectedProductData.toko1Stock} {selectedProductData.product.unit}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-zinc-500 dark:text-zinc-400 block">Stok Toko 2 (Cabang):</span>
                    <span
                      className={`font-mono font-bold text-sm block tabular-nums ${
                        selectedProductData.isToko2Low ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {selectedProductData.toko2Stock} {selectedProductData.product.unit}
                    </span>
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <label className="font-semibold text-zinc-700 dark:text-zinc-300 block">Jumlah yang Dimutasi (Pcs / Unit) *</label>
                <input
                  type="number"
                  min="1"
                  value={requestQty}
                  onChange={(e) => setRequestQty(Number(e.target.value))}
                  className="w-full bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-xl p-2.5 text-xs font-mono font-bold text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-zinc-400 dark:focus:ring-zinc-600"
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-zinc-700 dark:text-zinc-300 block">Catatan / Alasan Mutasi</label>
                <input
                  type="text"
                  placeholder="Contoh: Retur kemasan penyok / Restock akhir pekan"
                  value={requestNotes}
                  onChange={(e) => setRequestNotes(e.target.value)}
                  className="w-full bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-xl p-2.5 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-zinc-400 dark:focus:ring-zinc-600"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-3.5 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 font-medium text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-900 font-semibold shadow-xs cursor-pointer disabled:opacity-50 transition-colors"
                >
                  {isSubmitting ? 'Mengirim Data...' : 'Ajukan Mutasi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      </div>
    </DashboardLayout>
  );
}
