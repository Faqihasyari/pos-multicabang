import { useState, useEffect, useRef } from 'react';
import { Camera, X, Barcode, Check } from 'lucide-react';
import { playBeep } from '@/lib/audio';

export function BarcodeScannerModal({
  isOpen,
  products,
  onScanSuccess,
  onClose,
}: {
  isOpen: boolean;
  products: any[];
  onScanSuccess: (product: any) => void;
  onClose: () => void;
}) {
  const [manualCode, setManualCode] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    let stream: MediaStream | null = null;
    if (isOpen) {
      setErrorMsg('');
      setManualCode('');
      // Attempt camera access
      if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        navigator.mediaDevices
          .getUserMedia({ video: { facingMode: 'environment' } })
          .then((s) => {
            stream = s;
            if (videoRef.current) {
              videoRef.current.srcObject = s;
              setCameraActive(true);
            }
          })
          .catch(() => {
            setCameraActive(false);
          });
      }
    }

    return () => {
      if (stream) {
        stream.getTracks().forEach((track) => track.stop());
      }
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleProcessCode = (code: string) => {
    const trimmed = code.trim();
    if (!trimmed) return;

    const matched = products.find(
      (p) =>
        (p.barcode && p.barcode.toLowerCase() === trimmed.toLowerCase()) ||
        (p.sku && p.sku.toLowerCase() === trimmed.toLowerCase())
    );

    if (matched) {
      playBeep(1400, 0.1);
      onScanSuccess(matched);
      onClose();
    } else {
      playBeep(400, 0.2);
      setErrorMsg(`Barcode "${trimmed}" tidak cocok dengan produk manapun.`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Pemindai Barcode Kasir">
      <div className="bg-card rounded-3xl max-w-sm w-full shadow-2xl border border-border overflow-hidden flex flex-col">
        {/* Header */}
        <div className="p-4 border-b border-border flex items-center justify-between bg-muted">
          <div className="flex items-center gap-2">
            <span className="p-2 rounded-xl bg-primary text-primary-foreground">
              <Camera className="size-4" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-foreground">
                Pemindai Barcode Kasir
              </h3>
              <p className="text-xs text-muted-foreground">
                Arahkan barcode ke dalam bingkai kamera
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pemindai barcode"
            className="p-1.5 text-muted-foreground hover:text-foreground dark:text-muted-foreground rounded-lg cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        {/* Viewfinder Area */}
        <div className="relative bg-black h-56 flex items-center justify-center overflow-hidden">
          {cameraActive ? (
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="text-center p-4 text-muted-foreground space-y-2">
              <Barcode className="size-10 mx-auto text-muted-foreground motion-safe:animate-pulse" aria-hidden="true" />
              <p className="text-xs">
                Kamera tidak aktif atau gunakan barcode scanner gun USB (keystroke otomatis).
              </p>
            </div>
          )}

          {/* Reticle Overlay */}
          <div className="absolute inset-x-8 inset-y-8 border-2 border-dashed border-emerald-400/80 rounded-2xl pointer-events-none flex items-center justify-center">
            <div className="w-full h-0.5 bg-red-500 shadow-[0_0_8px_#ef4444] animate-bounce" />
          </div>
        </div>

        {/* Manual Barcode Input Fallback */}
        <div className="p-4 space-y-3">
          {errorMsg && (
            <p className="text-xs font-semibold text-red-500 bg-red-50 dark:bg-red-950/40 p-2 rounded-lg border border-red-200 dark:border-red-900">
              {errorMsg}
            </p>
          )}

          <div className="space-y-1">
            <label className="text-xs font-bold text-muted-foreground">
              Input Barcode Manual / Uji Kode
            </label>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleProcessCode(manualCode);
                }}
                placeholder="Contoh: 89912345601 atau BRG-001"
                className="flex-1 p-2.5 bg-muted border border-border rounded-xl text-xs font-mono font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus:border-emerald-600"
              />
              <button
                type="button"
                onClick={() => handleProcessCode(manualCode)}
                className="px-3 py-2 bg-primary hover:bg-primary/90 text-primary-foreground rounded-xl text-xs font-bold cursor-pointer"
              >
                Cari
              </button>
            </div>
          </div>

          {/* Quick preset barcode chips for instant testing */}
          <div className="space-y-1">
            <span className="text-xs text-muted-foreground block">Klik cepat contoh barcode produk:</span>
            <div className="flex flex-wrap gap-1">
              {products.slice(0, 4).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleProcessCode(p.barcode || p.sku)}
                  className="px-2 py-1 rounded-lg bg-muted text-xs font-mono font-semibold text-muted-foreground hover:bg-muted cursor-pointer"
                >
                  {p.barcode || p.sku} ({p.name.slice(0, 10)}...)
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
