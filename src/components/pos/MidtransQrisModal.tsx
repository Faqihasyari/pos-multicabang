import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import QRCode from 'qrcode';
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
  const [isCancelling, setIsCancelling] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(900);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !orderId) {
      setQrDataUrl(null);
      return;
    }
    const payload = (qrString || orderId).trim();
    let cancelled = false;
    QRCode.toDataURL(payload, {
      width: 200,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#0a0a0a', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, orderId, qrString]);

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

  const handleCancelCharge = async () => {
    if (!orderId || isCancelling) return;
    setIsCancelling(true);
    setError(null);
    try {
      const res = await fetch(`/api/pos/midtrans/cancel/${encodeURIComponent(orderId)}`, {
        method: 'POST',
        credentials: 'include',
      });
      if (res.status === 409) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error || 'Tagihan QRIS sudah terbayar; memeriksa status...');
        await handleCheckStatus();
        return;
      }
      onClose();
    } catch {
      onClose();
    } finally {
      setIsCancelling(false);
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
          className="bg-card rounded-3xl max-w-sm w-full p-5 shadow-2xl border border-border space-y-4 text-center"
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-border pb-3">
            <div className="flex items-center gap-2 text-left">
              <div className="size-8 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <QrCode className="size-4" />
              </div>
              <div>
                <h3 className="font-extrabold text-xs text-foreground">
                  {mode === 'live_sandbox' ? 'QRIS Dinamis Midtrans' : 'QRIS Dinamis (Mode Simulasi)'}
                </h3>
                <span className="text-xs text-muted-foreground">
                  {outletName} • {cashierName}
                </span>
              </div>
            </div>
            <button
              type="button"
              disabled={isCancelling}
              onClick={handleCancelCharge}
              aria-label="Tutup dan batalkan tagihan QRIS"
              className="size-8 rounded-lg hover:bg-muted flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
            <div className="p-2 bg-amber-500/10 border border-amber-500/20 rounded-xl text-amber-700 dark:text-amber-300 text-xs font-medium">
              {statusMessage}
            </div>
          )}

          {/* Amount & Countdown Display */}
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs text-muted-foreground font-medium">
              <Lock className="size-3 text-emerald-600" />
              <span>Total Tagihan POS (Nominal Terkunci)</span>
            </div>
            <div className="font-mono font-black text-xl text-foreground tracking-tight tabular-nums">
              {formatRupiah(grossAmount)}
            </div>
            <div className="flex items-center justify-center gap-2">
              <span className="inline-block px-2 py-0.5 rounded-full text-xs font-mono bg-blue-500/10 text-blue-600 dark:text-blue-400 font-bold">
                ID: {orderId}
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-mono font-bold tabular-nums ${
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

          {/* Real Scannable QR Code Frame */}
          <div className="p-4 bg-white rounded-2xl border-2 border-dashed border-border mx-auto w-fit space-y-2">
            <div
              className={`size-44 bg-white p-1.5 rounded-xl flex items-center justify-center relative overflow-hidden border border-zinc-200 ${
                isExpired ? 'opacity-40 grayscale' : ''
              }`}
            >
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={`QRIS ${orderId}`}
                  className="size-full object-contain rounded-lg"
                />
              ) : (
                <div className="flex flex-col items-center gap-1.5 text-muted-foreground">
                  <RefreshCw className="size-5 animate-spin" />
                  <span className="text-xs font-semibold">Menyiapkan QR...</span>
                </div>
              )}
            </div>
            <div className="flex items-center justify-center gap-1 text-xs text-muted-foreground font-semibold">
              <ShieldCheck className="size-3 text-emerald-600" />
              <span>NMID: ID102026111901</span>
            </div>
            {qrString && (
              <p className="text-xs font-mono text-muted-foreground max-w-44 truncate mx-auto" title={qrString}>
                {qrString}
              </p>
            )}
          </div>

          <p className="text-xs text-muted-foreground leading-snug">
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
              disabled={isCancelling || isSimulating}
              onClick={handleCancelCharge}
              className="w-full min-h-10 py-2 rounded-xl border border-border text-xs text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer font-semibold disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {isCancelling ? 'Membatalkan tagihan QRIS...' : 'Batal & Pilih Tunai'}
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
