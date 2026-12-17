import { useState, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, Upload, Image as ImageIcon, CheckCircle2, AlertTriangle } from 'lucide-react';

interface ProductImageUploadModalProps {
  isOpen: boolean;
  product: { id: string; sku: string; name: string; image?: string } | null;
  onClose: () => void;
  onUploaded: (productId: string, newUrl: string) => void;
}

export function ProductImageUploadModal({
  isOpen,
  product,
  onClose,
  onUploaded,
}: ProductImageUploadModalProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  if (!isOpen || !product) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setError(null);
    setSuccessMsg(null);
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Harap pilih file gambar (JPG, PNG, WebP, atau GIF).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Ukuran gambar maksimal 5 MB.');
      return;
    }
    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
  };

  const handleUpload = async () => {
    if (!selectedFile) {
      setError('Pilih gambar produk terlebih dahulu.');
      return;
    }
    setUploading(true);
    setError(null);
    setSuccessMsg(null);

    try {
      const formData = new FormData();
      formData.append('file', selectedFile);
      formData.append('productId', product.id);

      const res = await fetch('/api/products/upload-image', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (res.ok && data.success) {
        const finalUrl = data.proxyUrl || data.url;
        setSuccessMsg(`Foto berhasil diunggah ke S3 (${data.key}).`);
        onUploaded(product.id, finalUrl);
      } else {
        setError(data.error || 'Gagal mengunggah gambar ke S3.');
      }
    } catch {
      setError('Terjadi gangguan jaringan saat mengunggah gambar.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Upload Foto Produk">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 bg-black/50 backdrop-blur-xs"
        />

        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 12 }}
          className="relative z-10 w-full max-w-md bg-white dark:bg-neutral-900 border border-gray-200 dark:border-neutral-800 rounded-2xl shadow-2xl overflow-hidden"
        >
          <div className="px-5 py-4 border-b border-gray-100 dark:border-neutral-800 flex items-center justify-between">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="size-9 rounded-xl bg-gray-900 dark:bg-neutral-100 text-white dark:text-neutral-900 flex items-center justify-center shrink-0">
                <ImageIcon className="size-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-gray-900 dark:text-neutral-50 truncate">
                  Upload Foto Produk (S3)
                </h2>
                <p className="text-[11px] text-gray-500 dark:text-neutral-400 truncate">
                  {product.sku} &bull; {product.name}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup dialog upload foto"
              className="p-1.5 rounded-xl text-gray-500 hover:bg-gray-100 dark:text-neutral-400 dark:hover:bg-neutral-800 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>

          <div className="p-5 space-y-4">
            {/* Preview Box */}
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="w-full border-2 border-dashed border-gray-200 dark:border-neutral-700 hover:border-gray-400 dark:hover:border-neutral-500 rounded-2xl p-4 text-center cursor-pointer transition-colors bg-gray-50/50 dark:bg-neutral-800/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
            >
              {previewUrl || product.image ? (
                <img
                  src={previewUrl || product.image}
                  alt={product.name}
                  className="h-40 w-full object-cover rounded-xl mx-auto"
                />
              ) : (
                <div className="py-8 space-y-2">
                  <Upload className="size-7 text-gray-400 mx-auto" />
                  <p className="text-xs font-semibold text-gray-600 dark:text-neutral-300">
                    Klik untuk memilih foto produk
                  </p>
                </div>
              )}
              <p className="text-[11px] text-gray-400 dark:text-neutral-500 mt-2">
                Format: JPG, PNG, WebP, GIF (Maks. 5 MB)
              </p>
              <input
                ref={inputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={handleFileChange}
                className="hidden"
              />
            </button>

            {error && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300 font-semibold flex items-center gap-2">
                <AlertTriangle className="size-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {successMsg && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-700 dark:text-emerald-300 font-semibold flex items-center gap-2">
                <CheckCircle2 className="size-4 shrink-0" />
                <span>{successMsg}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-gray-200 dark:border-neutral-700 text-xs font-semibold text-gray-700 dark:text-neutral-300 cursor-pointer"
              >
                Tutup
              </button>
              <button
                type="button"
                disabled={uploading || !selectedFile}
                onClick={handleUpload}
                className="px-4 py-2 rounded-xl bg-gray-900 hover:bg-gray-800 dark:bg-neutral-100 dark:hover:bg-neutral-200 text-white dark:text-neutral-900 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Upload className="size-3.5" />
                <span>{uploading ? 'Mengunggah...' : 'Unggah ke S3'}</span>
              </button>
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
