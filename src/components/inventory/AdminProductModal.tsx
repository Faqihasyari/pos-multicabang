import { useState, useEffect } from 'react';
import { X, Package, Plus, Trash2 } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';

interface ProductUnitDraft {
  unitName: string;
  conversionToBase: number;
  sellingPrice: number;
  isDefault?: boolean;
}

interface AdminProductModalProps {
  isOpen: boolean;
  onClose: () => void;
  editingProduct?: any | null;
  categories: string[];
  onSaved: () => void;
}

export function AdminProductModal({
  isOpen,
  onClose,
  editingProduct,
  categories,
  onSaved,
}: AdminProductModalProps) {
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Sembako');
  const [unit, setUnit] = useState('PCS');
  const [allowDecimal, setAllowDecimal] = useState(false);
  const [costPrice, setCostPrice] = useState('0');
  const [sellingPrice, setSellingPrice] = useState('0');
  const [minAlert, setMinAlert] = useState('5');
  const [isActive, setIsActive] = useState(true);
  const [units, setUnits] = useState<ProductUnitDraft[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    if (editingProduct) {
      setSku(editingProduct.sku || '');
      setName(editingProduct.name || '');
      setCategory(editingProduct.category || categories[0] || 'Sembako');
      setUnit(editingProduct.unit || 'PCS');
      setAllowDecimal(Boolean(editingProduct.allowDecimal));
      setCostPrice(String(editingProduct.costPrice ?? 0));
      setSellingPrice(String(editingProduct.sellingPrice ?? 0));
      setMinAlert(String(editingProduct.minAlert ?? 5));
      setIsActive(editingProduct.isActive !== false);
      setUnits(Array.isArray(editingProduct.units) ? editingProduct.units : []);
    } else {
      setSku('');
      setName('');
      setCategory(categories[0] || 'Sembako');
      setUnit('KG');
      setAllowDecimal(false);
      setCostPrice('');
      setSellingPrice('');
      setMinAlert('5');
      setIsActive(true);
      setUnits([]);
    }
  }, [isOpen, editingProduct, categories]);

  if (!isOpen) return null;

  const addUnitRow = () => {
    setUnits((prev) => [
      ...prev,
      { unitName: 'Karung 25 KG', conversionToBase: 25, sellingPrice: Number(sellingPrice || 0) * 25, isDefault: false },
    ]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const payload = {
        ...(editingProduct ? {} : { sku }),
        name,
        category,
        unit,
        allowDecimal,
        costPrice: Math.round(Number(costPrice || 0)),
        sellingPrice: Math.round(Number(sellingPrice || 0)),
        minAlert: Number(minAlert || 5),
        isActive,
        units: units.filter((u) => u.unitName.trim() && u.conversionToBase > 0),
      };

      const url = editingProduct ? `/api/admin/products/${editingProduct.id}` : '/api/admin/products';
      const method = editingProduct ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan produk.');
      onSaved();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Terjadi kesalahan saat menyimpan produk.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4 shadow-xl max-h-[90dvh] overflow-y-auto"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Package className="size-4 text-zinc-600 dark:text-zinc-300" />
            <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
              {editingProduct ? `Ubah Master Produk (${editingProduct.sku})` : 'Tambah Master Produk Baru'}
            </h3>
          </div>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-zinc-700 cursor-pointer">
            <X className="size-4" />
          </button>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          {!editingProduct && (
            <label className="space-y-1">
              <span className="font-semibold text-zinc-700 dark:text-zinc-300">SKU</span>
              <input
                required
                placeholder="BRG-013"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                className="w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-transparent px-3 py-2 outline-none font-mono"
              />
            </label>
          )}
          <label className={`space-y-1 ${editingProduct ? 'sm:col-span-2' : ''}`}>
            <span className="font-semibold text-zinc-700 dark:text-zinc-300">Nama Produk</span>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-transparent px-3 py-2 outline-none"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-zinc-700 dark:text-zinc-300">Kategori</span>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 outline-none"
            >
              {(categories.length > 0 ? categories : ['Sembako', 'Bahan Kue', 'Minuman', 'Kebersihan']).map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-zinc-700 dark:text-zinc-300">Satuan Dasar</span>
            <input
              required
              placeholder="KG / PCS / SAK"
              value={unit}
              onChange={(e) => setUnit(e.target.value.toUpperCase())}
              className="w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-transparent px-3 py-2 outline-none font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-zinc-700 dark:text-zinc-300">HPP / Harga Modal (Rp)</span>
            <input
              required
              type="number"
              min={0}
              value={costPrice}
              onChange={(e) => setCostPrice(e.target.value)}
              className="w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-transparent px-3 py-2 outline-none font-mono tabular-nums"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-zinc-700 dark:text-zinc-300">Harga Jual Master (Rp)</span>
            <input
              required
              type="number"
              min={0}
              value={sellingPrice}
              onChange={(e) => setSellingPrice(e.target.value)}
              className="w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-transparent px-3 py-2 outline-none font-mono tabular-nums"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-zinc-700 dark:text-zinc-300">Ambang Stok Minimum</span>
            <input
              required
              type="number"
              min={0}
              step="any"
              value={minAlert}
              onChange={(e) => setMinAlert(e.target.value)}
              className="w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-transparent px-3 py-2 outline-none font-mono tabular-nums"
            />
          </label>
          <div className="flex flex-col justify-end gap-2.5 pb-1">
            <div className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200 dark:border-zinc-800 px-3 py-2">
              <Label htmlFor="prod-allow-decimal" className="text-xs font-semibold cursor-pointer">
                Curah Desimal (0,25 / 0,5 kg)
              </Label>
              <Switch
                id="prod-allow-decimal"
                size="sm"
                checked={allowDecimal}
                onCheckedChange={setAllowDecimal}
              />
            </div>
            <div className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200 dark:border-zinc-800 px-3 py-2">
              <Label htmlFor="prod-is-active" className="text-xs font-semibold cursor-pointer">
                Produk Aktif di Katalog
              </Label>
              <Switch
                id="prod-is-active"
                size="sm"
                checked={isActive}
                onCheckedChange={setIsActive}
              />
            </div>
          </div>
        </div>

        {/* Multi-unit / Karungan conversions */}
        <div className="space-y-2 border-t border-zinc-200 dark:border-zinc-800 pt-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-zinc-800 dark:text-zinc-200">
              Konversi Satuan / Karungan (Opsional)
            </span>
            <button
              type="button"
              onClick={addUnitRow}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 dark:border-zinc-700 px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
            >
              <Plus className="size-3" /> Tambah Satuan
            </button>
          </div>
          {units.map((u, idx) => (
            <div key={idx} className="grid grid-cols-12 gap-2 items-center text-xs">
              <input
                placeholder="Karung 25 KG"
                value={u.unitName}
                onChange={(e) =>
                  setUnits((prev) => prev.map((x, i) => (i === idx ? { ...x, unitName: e.target.value } : x)))
                }
                className="col-span-5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-transparent px-2.5 py-1.5"
              />
              <input
                type="number"
                step="any"
                placeholder="Konversi"
                value={u.conversionToBase}
                onChange={(e) =>
                  setUnits((prev) =>
                    prev.map((x, i) => (i === idx ? { ...x, conversionToBase: Number(e.target.value) } : x))
                  )
                }
                className="col-span-3 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-transparent px-2.5 py-1.5 font-mono"
              />
              <input
                type="number"
                placeholder="Harga Rp"
                value={u.sellingPrice}
                onChange={(e) =>
                  setUnits((prev) =>
                    prev.map((x, i) => (i === idx ? { ...x, sellingPrice: Number(e.target.value) } : x))
                  )
                }
                className="col-span-3 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-transparent px-2.5 py-1.5 font-mono"
              />
              <button
                type="button"
                onClick={() => setUnits((prev) => prev.filter((_, i) => i !== idx))}
                className="col-span-1 text-red-500 hover:text-red-700 cursor-pointer flex justify-center"
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>
          ))}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-zinc-200 dark:border-zinc-700 px-3.5 py-2 text-xs font-semibold cursor-pointer"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 px-4 py-2 text-xs font-semibold disabled:opacity-50 cursor-pointer"
          >
            {submitting ? 'Menyimpan...' : editingProduct ? 'Simpan Perubahan' : 'Simpan Produk Baru'}
          </button>
        </div>
      </form>
    </div>
  );
}
