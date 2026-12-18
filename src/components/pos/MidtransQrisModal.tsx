import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { QrCode, X, CheckCircle2, ShieldCheck, RefreshCw, AlertCircle, Clock, Lock } from 'lucide-react';
import { playBeep } from '@/lib/audio';

interface MidtransQrisModalProps {
  isOpen: boolean;
  orderId: string | null;
  grossAmount: number;
  expiresAt?: string | null;
  qrString?: string | null;
  mode?: 'live_sandbox' | 'simulation';
  simulationSignature?: string | null;
  outletName: string;
  cashierName: string;
  onSuccess: (order: any) => void;
  onClose: () => void;
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function MidtransQrisModal({
  isOpen,
  orderId,
  grossAmount,
  expiresAt,
  qrString,
  mode = 'simulation',
  simulationSignature,
  outletName,
  cashierName,
  onSuccess,
  onClose,
}: MidtransQrisModalProps) {
  const [isSimulating, setIsSimulating] = useState(false);
  const [isCheckingStatus, setIsCheckingStatus] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(900);

  useEffect(() => {
    if (!isOpen || !orderId) return;
    setError(null);
    setStatusMessage(null);

    const computeRemaining = () => {
      if (!expiresAt) return 900;
      return Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
    };

    setRemainingSeconds(computeRemaining());
    const timer = setInterval(() => {
      setRemainingSeconds(computeRemaining());
    }, 1000);
    return () => clearInterval(timer);
  }, [isOpen, orderId, expiresAt]);

  if (!isOpen || !orderId) return null;

  const isExpired = remainingSeconds <= 0;

  const handleCheckStatus = async () => {
    setIsCheckingStatus(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/pos/midtrans/status/${encodeURIComponent(orderId)}`);
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Gagal memeriksa status QRIS.');
        return;
      }
      if (data.status === 'settlement' && data.order) {
        playBeep(1600, 0.15);
        onSuccess(data.order);
        return;
      }
      if (data.status === 'expire' || data.status === 'cancel') {
        setRemainingSeconds(0);
        setError('Tagihan QRIS telah kedaluwarsa atau dibatalkan. Silakan buat tagihan baru.');
        return;
      }
      setStatusMessage('Status: Menunggu pembayaran pelanggan (pending).');
    } catch {
      setError('Terjadi gangguan jaringan saat memeriksa status QRIS.');
    } finally {
      setIsCheckingStatus(false);
    }
  };

  const handleSimulateSettlement = async () => {
    if (isExpired) {
      setError('Tagihan QRIS sudah kedaluwarsa. Tutup dan buat tagihan QRIS baru.');
      return;
    }
    setIsSimulating(true);
    setError(null);

    try {
      const res = await fetch('/api/pos/midtrans/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_id: orderId,
          status_code: '200',
          transaction_status: 'settlement',
          payment_type: 'qris',
          gross_amount: `${grossAmount}.00`,
          signature_key: simulationSignature || 'missing-signature',
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        playBeep(1600, 0.15);
        onSuccess(data.order);
      } else {
        setError(data.error || 'Simulasi pembayaran gagal.');
      }
    } catch {
      setError('Terjadi gangguan jaringan saat memverifikasi pembayaran.');
    } finally {
      setIsSimulating(false);
    }
  };

  const formatRupiah = (val: number) => `Rp ${(val || 0).toLocaleString('id-ID')}`;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95 }}
          className="bg-white dark:bg-neutral-900 rounded-3xl max-w-sm w-full p-5 shadow-2xl border border-gray-200 dark:border-neutral-800 space-y-4 text-center"
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-gray-100 dark:border-neutral-800 pb-3">
            <div className="flex items-center gap-2 text-left">
              <div className="size-8 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <QrCode className="size-4" />
              </div>
              <div>
                <h3 className="font-extrabold text-xs text-gray-900 dark:text-neutral-100">
                  {mode === 'live_sandbox' ? 'QRIS Dinamis Midtrans' : 'QRIS Dinamis (Mode Simulasi)'}
                </h3>
                <span className="text-[10px] text-gray-500 dark:text-neutral-400">
                  {outletName} • {cashierName}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="size-7 rounded-lg hover:bg-gray-100 dark:hover:bg-neutral-800 flex items-center justify-center text-gray-400 cursor-pointer"
            >
              <X className="size-4" />
            </button>
          </div>

          {error && (
            <div className="p-2.5 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-700 dark:text-rose-400 text-xs flex items-center gap-2 text-left">
              <AlertCircle className="size-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {statusMessage && !error && (
            <div className="p-2 bg-amber-500/10 border border-amber-500/20 rounded-xl text-amber-700 dark:text-amber-300 text-[11px] font-medium">
              {statusMessage}
            </div>
          )}

          {/* Amount & Countdown Display */}
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-[11px] text-gray-500 dark:text-neutral-400 font-medium">
              <Lock className="size-3 text-emerald-600" />
              <span>Total Tagihan POS (Nominal Terkunci)</span>
            </div>
            <div className="font-mono font-black text-xl text-gray-900 dark:text-neutral-50 tracking-tight tabular-nums">
              {formatRupiah(grossAmount)}
            </div>
            <div className="flex items-center justify-center gap-2">
              <span className="inline-block px-2 py-0.5 rounded-full text-[9px] font-mono bg-blue-500/10 text-blue-600 dark:text-blue-400 font-bold">
                ID: {orderId}
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold tabular-nums ${
                  isExpired
                    ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                    : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                }`}
              >
                <Clock className="size-3" />
                {isExpired ? 'Kedaluwarsa' : formatCountdown(remainingSeconds)}
              </span>
            </div>
          </div>

          {/* QR Code Frame */}
          <div className="p-4 bg-white rounded-2xl border-2 border-dashed border-gray-300 dark:border-neutral-700 mx-auto w-fit space-y-2">
            <div className={`size-44 bg-neutral-950 p-2 rounded-xl flex items-center justify-center relative overflow-hidden ${isExpired ? 'opacity-40 grayscale' : ''}`}>
              <div className="size-full bg-white rounded-lg p-2 flex flex-col justify-between">
                <div className="flex justify-between">
                  <div className="size-8 border-4 border-black rounded-xs flex items-center justify-center">
                    <div className="size-3 bg-black" />
                  </div>
                  <div className="size-8 border-4 border-black rounded-xs flex items-center justify-center">
                    <div className="size-3 bg-black" />
                  </div>
                </div>
                <div className="flex flex-col items-center justify-center my-auto gap-1">
                  <span className="px-1.5 py-0.5 bg-emerald-600 text-white text-[8px] font-black rounded-xs">
                    QRIS DINAMIS
                  </span>
                  {qrString && (
                    <span className="text-[7px] font-mono text-gray-500 max-w-28 truncate">
                      {qrString}
                    </span>
                  )}
                </div>
                <div className="flex justify-between">
                  <div className="size-8 border-4 border-black rounded-xs flex items-center justify-center">
                    <div className="size-3 bg-black" />
                  </div>
                  <div className="size-6 grid grid-cols-2 gap-1 p-0.5">
                    <div className="bg-black size-2" />
                    <div className="bg-black size-2" />
                  </div>
                </div>
              </div>
            </div>
            <div className="flex items-center justify-center gap-1 text-[10px] text-gray-500 font-semibold">
              <ShieldCheck className="size-3 text-emerald-600" />
              <span>NMID: ID102026111901</span>
            </div>
          </div>

          <p className="text-[11px] text-gray-500 dark:text-neutral-400 leading-snug">
            Arahkan kamera e-wallet (GoPay, OVO, Dana, BCA, Livin&apos;) pelanggan ke kode QRIS di atas sebelum waktu habis.
          </p>

          {/* Actions */}
          <div className="pt-1 space-y-2">
            <button
              type="button"
              disabled={isCheckingStatus}
              onClick={handleCheckStatus}
              className="w-full py-2 px-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 hover:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-50"
            >
              <RefreshCw className={`size-3.5 ${isCheckingStatus ? 'animate-spin' : ''}`} />
              <span>{isCheckingStatus ? 'Memeriksa Status...' : 'Cek Status Pembayaran'}</span>
            </button>

            {mode !== 'live_sandbox' && (
              <button
                type="button"
                disabled={isSimulating || isExpired}
                onClick={handleSimulateSettlement}
                className="w-full py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer shadow-md transition-all disabled:opacity-50"
              >
                {isSimulating ? (
                  <>
                    <RefreshCw className="size-3.5 animate-spin" />
                    <span>Memverifikasi Webhook SHA-512...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="size-4" />
                    <span>Simulasi Pembayaran Berhasil (Settlement)</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="w-full py-2 rounded-xl border border-gray-200 dark:border-neutral-800 text-xs text-gray-600 dark:text-neutral-400 hover:bg-gray-50 dark:hover:bg-neutral-800 cursor-pointer font-semibold"
            >
              Batal &amp; Pilih Tunai
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
