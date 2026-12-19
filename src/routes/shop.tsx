import { createFileRoute, Link } from '@tanstack/react-router';
import { useState, useEffect, useMemo, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ShoppingBag,
  Store,
  Building2,
  Search,
  Plus,
  Minus,
  Trash2,
  CheckCircle2,
  Phone,
  User,
  Truck,
  ArrowRight,
  X,
  AlertCircle,
  MessageCircle,
  QrCode,
  CreditCard,
  Banknote,
  Sparkles,
  Wheat,
  Coffee,
  Cake,
  Flame,
  UtensilsCrossed,
  Cookie,
  Package,
  Lock,
  LayoutDashboard,
  Star,
  Eye,
  BadgeCheck,
  Download,
  ClipboardList,
} from 'lucide-react';
import { ThemeSwitch } from '@/components/ui/theme-switch';
import { authStore, UserProfile } from '@/lib/authStore';
import { playBeep } from '@/lib/audio';
import { cartStore, CartItem } from '@/lib/cartStore';
import { CompletedOrderModal } from '@/components/shop/CompletedOrderModal';
import { CustomerOrderHistoryModal } from '@/components/shop/CustomerOrderHistoryModal';
import { LeafletPinPicker } from '@/components/shop/LeafletPinPicker';
import {
  INITIAL_SEMBAKO_PRODUCTS,
  FALLBACK_PRODUCT_IMAGES,
  ProductItem,
} from '@/lib/productsData';

// Re-export for compatibility with other files if imported
export { INITIAL_SEMBAKO_PRODUCTS, FALLBACK_PRODUCT_IMAGES };
export type { ProductItem };

export const Route = createFileRoute('/shop')({
  component: PublicShopPage,
});

const font = {
  fontFamily: "var(--font-geist-sans), Geist, Inter, system-ui, sans-serif",
} as const;

const CATEGORY_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  ALL: ShoppingBag,
  Sembako: Wheat,
  Minuman: Coffee,
  'Bahan Kue': Cake,
  'Bumbu Dapur': Flame,
  Kebersihan: Sparkles,
  'Makanan Cepat': UtensilsCrossed,
  Snack: Cookie,
};

export function PublicShopPage() {
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [selectedStoreFilter, setSelectedStoreFilter] = useState<'ALL' | 'toko-1' | 'toko-2'>('ALL');
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(authStore.getUser());

  // Global Cart State from cartStore
  const [cart, setCart] = useState<CartItem[]>(() => cartStore.getItems());
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [fulfillmentType, setFulfillmentType] = useState<'PICKUP' | 'DELIVERY'>('PICKUP');
  const [paymentMethod, setPaymentMethod] = useState<'QRIS' | 'TRANSFER' | 'CASH'>('QRIS');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [landmark, setLandmark] = useState('');
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [deliveryQuote, setDeliveryQuote] = useState<{
    nearestOutletId?: string;
    nearestOutletName?: string;
    roadDistanceKm?: number;
    deliveryEligible?: boolean;
  } | null>(null);
  const [orderNotes, setOrderNotes] = useState('');
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [completedOrder, setCompletedOrder] = useState<any>(null);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const checkoutKeyRef = useRef<string>('');

  useEffect(() => {
    checkoutKeyRef.current =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random()}`;
  }, [cart]);

  useEffect(() => {
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
  }, []);

  const triggerInstall = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice?.outcome === 'accepted') {
      setInstallPrompt(null);
    }
  };

  useEffect(() => {
    const unsubAuth = authStore.subscribe((u) => setCurrentUser(u));
    const unsubCart = cartStore.subscribe((items) => setCart(items));
    authStore.initSession();
    return () => {
      unsubAuth();
      unsubCart();
    };
  }, []);

  useEffect(() => {
    if (!currentUser) return;
    fetch('/api/customer/profile', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const prof = data?.profile;
        if (!prof) return;
        setCustomerName((prev) => prev || prof.name || currentUser.name || '');
        setCustomerPhone((prev) => prev || prof.whatsapp || '');
        if (prof.address) setDeliveryAddress((prev) => prev || prof.address);
        if (prof.landmark) setLandmark((prev) => prev || prof.landmark);
        if (typeof prof.latitude === 'number' && typeof prof.longitude === 'number') {
          setLatitude(prof.latitude);
          setLongitude(prof.longitude);
          setDeliveryQuote({
            nearestOutletId: prof.nearestOutletId,
            nearestOutletName: prof.nearestOutletName,
            roadDistanceKm: prof.roadDistanceKm,
            deliveryEligible: prof.deliveryEligible,
          });
        }
      })
      .catch(() => {});
  }, [currentUser]);

  const handlePinLocationChange = async (lat: number, lng: number, resolvedAddress?: string) => {
    setLatitude(lat);
    setLongitude(lng);
    if (resolvedAddress) {
      setDeliveryAddress(resolvedAddress);
    }
    if (!currentUser) return;
    try {
      const res = await fetch('/api/customer/delivery-quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ latitude: lat, longitude: lng }),
      });
      if (res.ok) {
        const quote = await res.json();
        setDeliveryQuote(quote);
        if (quote.deliveryEligible === false) {
          setFulfillmentType('PICKUP');
        }
      }
    } catch {}
  };

  const fetchCatalog = () => {
    setLoading(true);
    setLoadError(null);
    fetch(`/api/products`, { cache: 'no-store' })
      .then((res) => {
        if (!res.ok) throw new Error('Network error');
        return res.json();
      })
      .then((data) => {
        if (Array.isArray(data)) {
          const merged = data.map((apiItem) => {
            const initial = INITIAL_SEMBAKO_PRODUCTS.find((p) => p.id === apiItem.id);
            const assignedOutlet =
              initial?.outletId || (apiItem.id.charCodeAt(apiItem.id.length - 1) % 2 === 0 ? 'toko-2' : 'toko-1');
            const t1Stock = apiItem.t1Stock ?? initial?.t1Stock ?? apiItem.stock ?? 20;
            const t2Stock = apiItem.t2Stock ?? initial?.t2Stock ?? 10;
            const outletSpecificStock = assignedOutlet === 'toko-1' ? t1Stock : t2Stock;

            return {
              ...apiItem,
              outletId: assignedOutlet,
              outletName: initial?.outletName || (assignedOutlet === 'toko-2' ? 'Toko 2 (Cabang Satelit)' : 'Toko 1 (Pusat & Gudang)'),
              outletLocation: initial?.outletLocation || (assignedOutlet === 'toko-2' ? 'Jl. Kesambi, Cirebon' : 'Jl. Pemuda, Cirebon'),
              rating: initial?.rating || 4.9,
              soldCount: initial?.soldCount || 350,
              description: initial?.description || `${apiItem.name} kualitas pilihan segar dan bermutu untuk kebutuhan sembako keluarga Anda.`,
              specification: initial?.specification || {
                packaging: `Pack Standard ${apiItem.unit}`,
                weight: `1 ${apiItem.unit}`,
                shelfLife: '12 Bulan',
                origin: 'Produsen Terpercaya',
              },
              stock: outletSpecificStock,
              t1Stock,
              t2Stock,
              image: apiItem.image || initial?.image || FALLBACK_PRODUCT_IMAGES[apiItem.id],
            };
          });
          setProducts(merged);
        }
        setLoading(false);
      })
      .catch(() => {
        setLoadError('Gagal memuat katalog terbaru dari server. Menampilkan katalog offline.');
        setProducts(INITIAL_SEMBAKO_PRODUCTS);
        setLoading(false);
      });
  };

  useEffect(() => {
    fetchCatalog();
  }, []);

  // Cart Actions using cartStore
  const handleAddToCart = (product: ProductItem) => {
    if (product.stock <= 0) return;
    playBeep(1400, 0.05);
    cartStore.addItem({
      id: product.id,
      name: product.name,
      sellingPrice: product.sellingPrice,
      unit: product.unit,
      stock: product.stock,
      image: product.image,
      outletId: product.outletId,
      outletName: product.outletName,
    });
  };

  const handleUpdateCartQty = (productId: string, delta: number) => {
    playBeep(delta > 0 ? 1500 : 900, 0.04);
    cartStore.updateQty(productId, delta);
  };

  const totalCartCount = cartStore.getTotalCount();
  const totalCartAmount = cartStore.getTotalAmount();
  const subtotalCartAmount = totalCartAmount;
  const deliveryFee = fulfillmentType === 'DELIVERY' ? (subtotalCartAmount < 50000 ? 5000 : 0) : 0;
  const finalCheckoutAmount = subtotalCartAmount + (fulfillmentType === 'DELIVERY' ? deliveryFee : 0);
  const isDeliveryUnderMin = fulfillmentType === 'DELIVERY' && subtotalCartAmount < 30000;

  const categories = useMemo(() => {
    return ['ALL', ...Array.from(new Set(products.map((p) => p.category)))];
  }, [products]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { ALL: products.length };
    products.forEach((p) => {
      counts[p.category] = (counts[p.category] || 0) + 1;
    });
    return counts;
  }, [products]);

  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      const matchCategory = selectedCategory === 'ALL' || p.category === selectedCategory;
      const matchStore = selectedStoreFilter === 'ALL' || p.outletId === selectedStoreFilter;
      const matchSearch =
        !searchQuery.trim() ||
        p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        p.sku.toLowerCase().includes(searchQuery.toLowerCase()) ||
        p.outletName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        p.category.toLowerCase().includes(searchQuery.toLowerCase());
      return matchCategory && matchStore && matchSearch;
    });
  }, [products, selectedCategory, selectedStoreFilter, searchQuery]);

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    setCheckoutError(null);

    if (!currentUser) {
      setCheckoutError('Silakan masuk atau daftar akun pelanggan terlebih dahulu sebelum checkout.');
      return;
    }

    if (cart.length === 0) {
      setCheckoutError('Keranjang Anda masih kosong.');
      return;
    }

    if (!customerName.trim() || !customerPhone.trim()) {
      setCheckoutError('Harap lengkapi nama dan nomor WhatsApp Anda.');
      return;
    }

    if (fulfillmentType === 'DELIVERY' && !deliveryAddress.trim()) {
      setCheckoutError('Alamat pengiriman wajib diisi untuk layanan kurir.');
      return;
    }

    if (fulfillmentType === 'DELIVERY' && (latitude == null || longitude == null)) {
      setCheckoutError('Tandai pin lokasi / GPS pada peta untuk verifikasi jarak jalan raya <= 5 km.');
      return;
    }

    if (fulfillmentType === 'DELIVERY' && deliveryQuote?.deliveryEligible === false) {
      setCheckoutError('Jarak lokasi Anda melebihi 5,00 km. Silakan pilih Ambil di Toko (Pick-up).');
      return;
    }

    if (fulfillmentType === 'DELIVERY' && subtotalCartAmount < 30000) {
      setCheckoutError(
        `Layanan delivery memerlukan subtotal belanja minimal Rp 30.000 (Subtotal Anda: ${formatRupiah(
          subtotalCartAmount
        )}, kurang ${formatRupiah(30000 - subtotalCartAmount)}).`
      );
      return;
    }

    setIsSubmitting(true);
    const primaryOutlet = cart[0]?.outletId || 'toko-1';
    if (!checkoutKeyRef.current) {
      checkoutKeyRef.current =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random()}`;
    }
    const idempotencyKey = checkoutKeyRef.current;

    try {
      const res = await fetch('/api/online-orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({
          idempotencyKey,
          outletId: primaryOutlet,
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          fulfillmentType,
          deliveryAddress: fulfillmentType === 'DELIVERY' ? deliveryAddress.trim() : null,
          landmark: landmark.trim() || null,
          latitude,
          longitude,
          notes: orderNotes.trim() ? `[${paymentMethod}] ${orderNotes.trim()}` : `[${paymentMethod}]`,
          items: cart.map((item) => ({
            productId: item.productId,
            qty: item.qty,
          })),
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        playBeep(1200, 0.15);
        try {
          if (customerPhone.trim()) localStorage.setItem('pos_last_customer_phone', customerPhone.trim());
        } catch {}
        setCompletedOrder(data.order);
        cartStore.clearCart();
        setIsCartOpen(false);
      } else {
        setCheckoutError(data.error || 'Gagal membuat pesanan online.');
      }
    } catch {
      setCheckoutError('Terjadi gangguan jaringan saat memproses pesanan.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const formatRupiah = (val: number) => `Rp ${(val || 0).toLocaleString('id-ID')}`;

  return (
    <div style={font} className="min-h-screen bg-background text-foreground font-sans pb-28 transition-colors">
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-card/90 backdrop-blur-md border-b border-border shadow-2xs">
        <div className="max-w-5xl mx-auto px-3 sm:px-4 py-2.5 sm:py-3 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
            <img src="/brand-logo.svg" alt="POS Logo" className="size-8 sm:size-9 rounded-xl shadow-xs shrink-0 object-contain" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="font-extrabold text-xs sm:text-sm leading-tight text-foreground tracking-tight whitespace-nowrap">
                  <span className="sm:hidden">Sembako</span>
                  <span className="hidden sm:inline">Pasar Sembako Online</span>
                </h1>
                <span className="hidden sm:inline-block px-1.5 py-0.5 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-xs font-bold uppercase tracking-wider shrink-0">
                  Official Store
                </span>
              </div>
              <p className="hidden sm:block text-xs text-muted-foreground truncate">
                Belanja sembako segar multi-toko dengan harga grosir resmi
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2">
            {/* Install PWA Button (Native Prompt) */}
            {installPrompt && (
              <button
                type="button"
                onClick={triggerInstall}
                className="px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer motion-safe:animate-pulse"
                title="Pasang Aplikasi POS Sembako di Perangkat Anda"
              >
                <Download className="size-3.5" />
                <span className="hidden sm:inline">Install App</span>
              </button>
            )}

            {/* Customer Order History Trigger (F-22) */}
            <button
              type="button"
              onClick={() => setIsHistoryOpen(true)}
              aria-label="Lacak status dan riwayat pesanan saya"
              className="min-h-10 px-3 py-1.5 rounded-xl border border-border bg-card text-foreground hover:bg-muted text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-2xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              title="Lacak Status & Riwayat Pesanan Saya"
            >
              <ClipboardList className="size-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Pesanan Saya</span>
            </button>

            {/* Cart Trigger */}
            <button
              type="button"
              onClick={() => setIsCartOpen(true)}
              aria-label="Buka keranjang belanja"
              className="relative min-h-10 min-w-10 p-2 rounded-xl border border-border bg-card text-foreground hover:bg-muted cursor-pointer shadow-2xs transition-colors flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              title="Buka Keranjang"
            >
              <ShoppingBag className="size-4" aria-hidden="true" />
              {totalCartCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 bg-emerald-600 text-white text-xs font-mono font-bold size-4.5 rounded-full flex items-center justify-center shadow-xs">
                  {totalCartCount}
                </span>
              )}
            </button>

            {/* Theme Switch */}
            <ThemeSwitch compact />

            {/* Portal Staf & Kasir */}
            {currentUser ? (
              <div className="flex items-center gap-1.5">
                <Link
                  to="/pos"
                  className="px-3 py-1.5 rounded-xl border border-border bg-card text-foreground hover:bg-muted text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-2xs"
                >
                  <Store className="size-3.5" />
                  <span className="hidden sm:inline">Kasir POS</span>
                </Link>
                <Link
                  to="/dashboard"
                  className="px-3.5 py-1.5 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-bold hover:opacity-90 transition-opacity shadow-2xs flex items-center gap-1.5"
                >
                  <LayoutDashboard className="size-3.5" />
                  <span className="hidden sm:inline">{currentUser.name}</span>
                  <span className="sm:hidden">Dashboard</span>
                </Link>
              </div>
            ) : (
              <Link
                to="/login"
                className="px-2.5 sm:px-3.5 py-1.5 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-bold hover:opacity-90 transition-opacity shadow-2xs flex items-center gap-1.5"
              >
                <Lock className="size-3.5" />
                <span className="hidden sm:inline">Portal Kasir &amp; Staf</span>
                <span className="sm:hidden">Masuk</span>
              </Link>
            )}
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="max-w-5xl mx-auto px-4 py-5 space-y-4">
        {/* Search Bar & Sticky Category & Store Filter */}
        <div className="space-y-2.5 sticky top-14 z-20 bg-background backdrop-blur-md pt-2 pb-1">
          {/* Search Box */}
          <div className="relative">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <input
              type="text"
              placeholder="Cari sembako murah (beras, minyak, gula, tepung, telur, mi)..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-card border border-border rounded-2xl pl-10 pr-10 py-2.5 text-xs text-foreground placeholder:text-muted-foreground dark:placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring font-medium shadow-2xs transition-all"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Hapus pencarian produk"
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Store Filter Tabs (Clean marketplace pills) */}
          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
            <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider shrink-0 mr-1 flex items-center gap-1">
              <Store className="size-3" />
              Lokasi Toko:
            </span>
            <button
              type="button"
              onClick={() => setSelectedStoreFilter('ALL')}
              className={`min-h-10 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                selectedStoreFilter === 'ALL'
                  ? 'bg-primary text-primary-foreground shadow-2xs'
                  : 'bg-card text-muted-foreground border border-border hover:bg-muted'
              }`}
            >
              Semua Toko ({products.length})
            </button>
            <button
              type="button"
              onClick={() => setSelectedStoreFilter('toko-1')}
              className={`min-h-10 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                selectedStoreFilter === 'toko-1'
                  ? 'bg-emerald-600 text-white shadow-2xs'
                  : 'bg-card text-muted-foreground border border-border hover:bg-muted'
              }`}
            >
              <Building2 className="size-3" />
              <span>Toko 1 (Pusat &amp; Gudang)</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedStoreFilter('toko-2')}
              className={`min-h-10 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                selectedStoreFilter === 'toko-2'
                  ? 'bg-blue-600 text-white shadow-2xs'
                  : 'bg-card text-muted-foreground border border-border hover:bg-muted'
              }`}
            >
              <Store className="size-3" />
              <span>Toko 2 (Cabang Satelit)</span>
            </button>
          </div>

          {/* Category Pills (Wrap cleanly on desktop, scroll on narrow mobile) */}
          <div className="overflow-x-auto sm:overflow-visible scrollbar-none py-0.5">
            <div className="flex sm:flex-wrap items-center gap-1.5 w-fit sm:w-full">
              {categories.map((cat) => {
                const count = categoryCounts[cat] || 0;
                const IconComponent = CATEGORY_ICONS[cat] || Package;
                const isActive = selectedCategory === cat;

                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`min-h-10 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      isActive
                        ? 'bg-primary text-primary-foreground shadow-2xs'
                        : 'bg-card text-muted-foreground border border-border hover:bg-muted'
                    }`}
                  >
                    <IconComponent className="size-3.5 shrink-0" />
                    <span>{cat === 'ALL' ? 'Semua Kategori' : cat}</span>
                    <span
                      className={`text-xs px-1.5 py-0.2 rounded-md font-mono ${
                        isActive
                          ? 'bg-primary-foreground/20 text-primary-foreground'
                          : 'bg-muted text-muted-foreground'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Product Grid */}
        {loadError && (
          <div className="mb-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-3 text-xs text-amber-800 dark:text-amber-300">
            <span>{loadError}</span>
            <button
              type="button"
              onClick={fetchCatalog}
              className="px-3 py-1.5 rounded-lg bg-card border border-border text-foreground font-semibold hover:bg-muted cursor-pointer shrink-0"
            >
              Coba Lagi
            </button>
          </div>
        )}
        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5" aria-busy="true" aria-label="Memuat produk">
            {[1, 2, 3, 4, 5, 6].map((slot) => (
              <div key={slot} className="bg-card rounded-2xl border border-border overflow-hidden animate-pulse">
                <div className="aspect-[16/10] bg-muted" />
                <div className="p-3.5 space-y-2.5">
                  <div className="h-3 w-20 bg-muted rounded" />
                  <div className="h-4 w-3/4 bg-muted rounded" />
                  <div className="h-3 w-1/2 bg-muted rounded" />
                  <div className="pt-2 flex items-center justify-between">
                    <div className="h-5 w-24 bg-muted rounded" />
                    <div className="h-10 w-24 bg-muted rounded-xl" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="p-16 text-center text-xs text-muted-foreground bg-card rounded-3xl border border-border shadow-xs">
            Tidak ada produk yang cocok dengan pencarian atau filter toko yang dipilih.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {filteredProducts.map((p) => {
              const cartItem = cart.find((item) => item.productId === p.id);
              const inCartQty = cartItem?.qty || 0;
              const isAvailable = p.stock > 0;
              const isLowStock = isAvailable && p.stock <= 5;
              const imgSrc = p.image || FALLBACK_PRODUCT_IMAGES[p.id] || FALLBACK_PRODUCT_IMAGES['p-1'];

              return (
                <div
                  key={p.id}
                  className="p-3.5 bg-card rounded-3xl border border-border shadow-xs flex flex-col justify-between hover:border-border dark:hover:border-neutral-700 transition-all group overflow-hidden"
                >
                  <div className="space-y-2.5">
                    {/* Real Product Photo with Store Badge */}
                    <Link
                      to="/product/$productId"
                      params={{ productId: p.id }}
                      className="block relative aspect-4/3 w-full rounded-2xl overflow-hidden bg-muted border border-border cursor-pointer"
                    >
                      <img
                        src={imgSrc}
                        alt={p.name}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        onError={(e) => {
                          (e.target as HTMLImageElement).src =
                            'https://images.unsplash.com/photo-1542838132-92c53300491e?w=500&auto=format&fit=crop&q=80';
                        }}
                      />
                      {/* Category Badge Top Left */}
                      <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-lg text-xs font-bold bg-card/90 backdrop-blur-md text-foreground shadow-2xs uppercase tracking-wider">
                        {p.category}
                      </span>

                      {/* Store Origin Badge Top Right */}
                      <div className="absolute top-2.5 right-2.5 flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold bg-card/95 text-foreground backdrop-blur-md shadow-2xs border border-border">
                        {p.outletId === 'toko-1' ? (
                          <Building2 className="size-3 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Store className="size-3 text-blue-600 dark:text-blue-400" />
                        )}
                        <span>{p.outletId === 'toko-1' ? 'Toko 1 (Pusat)' : 'Toko 2 (Cabang)'}</span>
                      </div>
                    </Link>

                    {/* Store Name & Location Line */}
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground font-medium">
                      <BadgeCheck className="size-3.5 text-emerald-500 shrink-0" />
                      <span className="truncate">{p.outletName}</span>
                      <span>&bull;</span>
                      <span className="text-muted-foreground shrink-0">{p.outletLocation}</span>
                    </div>

                    {/* Product Title */}
                    <div>
                      <Link
                        to="/product/$productId"
                        params={{ productId: p.id }}
                        className="font-extrabold text-sm text-foreground leading-snug line-clamp-2 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors block"
                      >
                        {p.name}
                      </Link>
                      <p className="font-mono text-xs text-muted-foreground mt-0.5">
                        SKU: {p.sku} &bull; Satuan: {p.unit}
                      </p>
                    </div>

                    {/* Ratings & Sold Count & Stock Pill */}
                    <div className="flex items-center gap-2 text-xs">
                      <div className="flex items-center gap-1 text-amber-500 font-bold">
                        <Star className="size-3.5 fill-amber-400 text-amber-400" />
                        <span>{p.rating.toFixed(1)}</span>
                      </div>
                      <span className="text-muted-foreground">&bull;</span>
                      <span className="text-muted-foreground font-medium">
                        {p.soldCount}+ terjual
                      </span>
                      <span className="text-muted-foreground">&bull;</span>
                      <span
                        className={`text-xs font-bold px-1.5 py-0.2 rounded-md ${
                          !isAvailable
                            ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                            : isLowStock
                            ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400'
                            : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {!isAvailable ? 'Habis' : `Stok: ${p.stock} ${p.unit}`}
                      </span>
                    </div>
                  </div>

                  {/* Price & Action Buttons */}
                  <div className="pt-2.5 mt-2 border-t border-border flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-xs text-muted-foreground block">Harga</span>
                      <div className="flex items-baseline gap-1 whitespace-nowrap">
                        <span className="font-mono font-extrabold text-sm text-foreground">
                          {formatRupiah(p.sellingPrice)}
                        </span>
                        <span className="text-xs text-muted-foreground font-mono">/{p.unit}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {/* Navigate to Dedicated Product Detail Page */}
                      <Link
                        to="/product/$productId"
                        params={{ productId: p.id }}
                        className="min-h-10 px-3 py-1.5 rounded-xl border border-border hover:bg-muted text-foreground text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                        title="Buka Halaman Rincian & Spesifikasi Produk"
                      >
                        <Eye className="size-3.5" />
                        <span className="hidden sm:inline">Detail</span>
                      </Link>

                      {inCartQty > 0 ? (
                        <div className="flex items-center gap-1 bg-muted p-0.5 rounded-xl border border-border">
                          <button
                            type="button"
                            aria-label={`Kurangi jumlah ${p.name}`}
                            onClick={() => handleUpdateCartQty(p.id, -1)}
                            className="size-10 rounded-lg bg-card border border-border flex items-center justify-center font-bold text-foreground hover:bg-muted cursor-pointer shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <Minus className="size-3.5" aria-hidden="true" />
                          </button>
                          <span className="font-mono font-extrabold text-xs px-2 text-foreground min-w-6 text-center tabular-nums">
                            {inCartQty}
                          </span>
                          <button
                            type="button"
                            aria-label={`Tambah jumlah ${p.name}`}
                            disabled={inCartQty >= p.stock}
                            onClick={() => handleUpdateCartQty(p.id, 1)}
                            className="size-10 rounded-lg bg-card border border-border flex items-center justify-center font-bold text-foreground hover:bg-muted cursor-pointer shadow-2xs disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <Plus className="size-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={p.stock <= 0}
                          onClick={() => handleAddToCart(p)}
                          className="min-h-10 px-3 py-1.5 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-bold transition-colors shadow-2xs flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 enabled:active:scale-[0.96]"
                        >
                          <Plus className="size-3.5 shrink-0" />
                          <span>Keranjang</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* Floating Bottom Cart Bar */}
      {totalCartCount > 0 && (
        <div className="fixed bottom-4 left-0 right-0 z-40 px-4 pointer-events-none">
          <div className="max-w-xl mx-auto bg-primary/95 backdrop-blur-md text-primary-foreground p-3.5 rounded-2xl shadow-xl flex items-center justify-between gap-4 pointer-events-auto border border-primary-foreground/15">
            <div className="flex items-center gap-3 min-w-0">
              <div className="size-9 rounded-xl bg-card/10 dark:bg-black/10 flex items-center justify-center shrink-0">
                <ShoppingBag className="size-4.5 text-emerald-400 dark:text-emerald-600" />
              </div>
              <div className="min-w-0">
                <span className="text-xs text-primary-foreground/80 font-medium block">
                  Keranjang ({totalCartCount} item)
                </span>
                <span className="font-mono font-extrabold text-sm truncate block">
                  {formatRupiah(totalCartAmount)}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsCartOpen(true)}
              className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-extrabold flex items-center gap-1.5 shadow-md transition-colors cursor-pointer shrink-0"
            >
              <span>Lihat &amp; Checkout</span>
              <ArrowRight className="size-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Cart & Checkout Drawer Modal */}
      <AnimatePresence>
        {isCartOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Keranjang Belanja dan Checkout">
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 20 }}
              transition={{ duration: 0.2 }}
              className="bg-card rounded-3xl max-w-lg w-full max-h-[92vh] flex flex-col shadow-2xl border border-border overflow-hidden"
            >
              {/* Drawer Header */}
              <div className="p-4 border-b border-border flex items-center justify-between bg-muted">
                <div className="flex items-center gap-2.5">
                  <div className="size-8 rounded-xl bg-muted text-foreground flex items-center justify-center">
                    <ShoppingBag className="size-4" />
                  </div>
                  <div>
                    <h3 className="font-extrabold text-sm text-foreground">
                      Keranjang Belanja
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      Total {totalCartCount} item barang sembako
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setIsCartOpen(false)}
                  aria-label="Tutup keranjang belanja"
                  className="size-10 rounded-xl hover:bg-muted flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              </div>

              {/* Drawer Content */}
              <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
                {checkoutError && (
                  <div className="p-3 bg-rose-500/10 border border-rose-500/20 rounded-2xl text-rose-700 dark:text-rose-400 font-semibold flex items-center gap-2 text-xs">
                    <AlertCircle className="size-4 text-rose-600 shrink-0" />
                    <span>{checkoutError}</span>
                  </div>
                )}

                {/* Items List */}
                <div className="space-y-2">
                  <div className="flex justify-between items-center">
                    <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                      Daftar Barang ({cart.length} SKU):
                    </span>
                    <button
                      type="button"
                      onClick={() => cartStore.clearCart()}
                      className="text-xs text-red-500 hover:underline cursor-pointer"
                    >
                      Kosongkan Keranjang
                    </button>
                  </div>

                  {cart.map((item) => (
                    <div
                      key={item.productId}
                      className="p-2.5 bg-muted rounded-2xl border border-border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={item.image || FALLBACK_PRODUCT_IMAGES[item.productId]}
                          alt={item.name}
                          referrerPolicy="no-referrer"
                          className="size-11 rounded-xl object-cover shrink-0 border border-border bg-card"
                          onError={(e) => {
                            (e.target as HTMLImageElement).src =
                              'https://images.unsplash.com/photo-1542838132-92c53300491e?w=500&auto=format&fit=crop&q=80';
                          }}
                        />
                        <div className="min-w-0">
                          <h4 className="font-bold text-foreground truncate text-xs">
                            {item.name}
                          </h4>
                          <div className="flex items-center gap-1 text-xs text-muted-foreground mt-0.5">
                            {item.outletId === 'toko-1' ? (
                              <Building2 className="size-3 text-emerald-600" />
                            ) : (
                              <Store className="size-3 text-blue-600" />
                            )}
                            <span>{item.outletName}</span>
                          </div>
                          <span className="font-mono text-xs text-muted-foreground block mt-0.5">
                            {formatRupiah(item.price)} &times; {item.qty} ={' '}
                            <strong className="text-foreground font-bold">
                              {formatRupiah(item.price * item.qty)}
                            </strong>
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0 self-end sm:self-auto">
                        <button
                          type="button"
                          aria-label={`Kurangi jumlah ${item.name}`}
                          onClick={() => handleUpdateCartQty(item.productId, -1)}
                          className="size-10 rounded-lg bg-card border border-border flex items-center justify-center text-foreground font-bold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <Minus className="size-3.5" aria-hidden="true" />
                        </button>
                        <span className="font-mono font-bold text-xs w-6 text-center text-foreground tabular-nums">
                          {item.qty}
                        </span>
                        <button
                          type="button"
                          aria-label={`Tambah jumlah ${item.name}`}
                          disabled={item.qty >= item.maxStock}
                          onClick={() => handleUpdateCartQty(item.productId, 1)}
                          className="size-10 rounded-lg bg-card border border-border flex items-center justify-center text-foreground font-bold cursor-pointer disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <Plus className="size-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Hapus ${item.name} dari keranjang`}
                          onClick={() => cartStore.removeItem(item.productId)}
                          className="size-10 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Checkout Form */}
                {!currentUser ? (
                  <div className="rounded-2xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 p-4 space-y-2.5 text-xs">
                    <div className="flex items-start gap-2">
                      <Lock className="size-4 text-amber-600 shrink-0 mt-0.5" />
                      <div>
                        <strong className="font-bold text-amber-900 dark:text-amber-200 block">
                          Wajib Login Pelanggan untuk Checkout
                        </strong>
                        <p className="text-xs text-amber-800 dark:text-amber-300 mt-0.5">
                          Sesuai prosedur toko, tamu perlu masuk atau daftar akun pelanggan agar riwayat &amp; jarak pengiriman tersimpan aman.
                        </p>
                      </div>
                    </div>
                    <Link
                      to="/login"
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-primary text-primary-foreground py-2.5 text-xs font-bold"
                    >
                      <span>Masuk / Daftar Pelanggan</span>
                      <ArrowRight className="size-3.5" />
                    </Link>
                  </div>
                ) : (
                <form id="checkout-form" onSubmit={handleCheckout} className="space-y-3.5 pt-2 border-t border-border">
                  {/* Fulfillment Type */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider block">
                        Metode Pemenuhan:
                      </label>
                      <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                        Maksimal Radius 5 km
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setFulfillmentType('PICKUP')}
                        className={`p-2.5 rounded-2xl border text-xs font-bold flex flex-col items-center gap-1 transition-all cursor-pointer ${
                          fulfillmentType === 'PICKUP'
                            ? 'border-gray-900 dark:border-border bg-primary text-primary-foreground shadow-2xs'
                            : 'border-border bg-muted text-muted-foreground'
                        }`}
                      >
                        <Store className="size-4" />
                        <span>Ambil di Toko (Pickup)</span>
                        <span className="text-xs font-normal opacity-80">Tanpa Minimum • Gratis</span>
                      </button>
                      <button
                        type="button"
                        disabled={deliveryQuote?.deliveryEligible === false}
                        onClick={() => setFulfillmentType('DELIVERY')}
                        className={`p-2.5 rounded-2xl border text-xs font-bold flex flex-col items-center gap-1 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                          fulfillmentType === 'DELIVERY'
                            ? 'border-gray-900 dark:border-border bg-primary text-primary-foreground shadow-2xs'
                            : 'border-border bg-muted text-muted-foreground'
                        }`}
                      >
                        <Truck className="size-4" />
                        <span>Kirim Kurir (Delivery)</span>
                        <span className="text-xs font-normal opacity-80">
                          {deliveryQuote?.deliveryEligible === false
                            ? `Di luar 5 km (${deliveryQuote.roadDistanceKm} km)`
                            : subtotalCartAmount >= 50000
                              ? 'Gratis Ongkir'
                              : 'Ongkir Rp5.000'}
                        </span>
                      </button>
                    </div>

                    {/* Delivery Rule Alert Banner */}
                    {fulfillmentType === 'DELIVERY' && isDeliveryUnderMin && (
                      <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs flex items-start gap-2">
                        <AlertCircle className="size-4 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
                        <div>
                          <strong className="font-bold">Min. Belanja Delivery Rp 30.000:</strong>
                          <p className="mt-0.5 text-xs">
                            Subtotal belanjaan Anda saat ini {formatRupiah(subtotalCartAmount)}. Kurang{' '}
                            <strong>{formatRupiah(30000 - subtotalCartAmount)}</strong> lagi untuk pengiriman delivery, atau pilih opsi Ambil di Toko.
                          </p>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Customer Info */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-muted-foreground">
                        Nama Pemesan *
                      </label>
                      <div className="relative">
                        <User className="absolute left-3 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
                        <input
                          type="text"
                          required
                          placeholder="Ibu Siti / Bpk Budi"
                          value={customerName}
                          onChange={(e) => setCustomerName(e.target.value)}
                          className="w-full bg-card border border-border rounded-xl pl-8 pr-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs font-bold text-muted-foreground">
                        Nomor WhatsApp *
                      </label>
                      <div className="relative">
                        <Phone className="absolute left-3 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
                        <input
                          type="tel"
                          required
                          placeholder="08123456789"
                          value={customerPhone}
                          onChange={(e) => setCustomerPhone(e.target.value)}
                          className="w-full bg-card border border-border rounded-xl pl-8 pr-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Delivery Address & Leaflet Location Pin */}
                  {fulfillmentType === 'DELIVERY' && (
                    <div className="space-y-2">
                      <LeafletPinPicker
                        latitude={latitude}
                        longitude={longitude}
                        onChange={handlePinLocationChange}
                      />
                      {deliveryQuote?.roadDistanceKm != null && (
                        <div className="rounded-xl border border-border bg-muted px-3 py-2 text-xs flex items-center justify-between">
                          <span>Gerai Terdekat: <strong>{deliveryQuote.nearestOutletName}</strong></span>
                          <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                            {deliveryQuote.roadDistanceKm} km
                          </span>
                        </div>
                      )}
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-muted-foreground">
                          Alamat Lengkap Pengiriman *
                        </label>
                        <textarea
                          required
                          rows={2}
                          placeholder="Nama jalan, nomor rumah, RT/RW, kelurahan..."
                          value={deliveryAddress}
                          onChange={(e) => setDeliveryAddress(e.target.value)}
                          className="w-full bg-card border border-border rounded-xl p-2.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-muted-foreground">
                          Patokan Lokasi (Opsional)
                        </label>
                        <input
                          type="text"
                          placeholder="Contoh: Pagar hijau depan masjid"
                          value={landmark}
                          onChange={(e) => setLandmark(e.target.value)}
                          className="w-full bg-card border border-border rounded-xl px-3 py-2 text-xs text-foreground"
                        />
                      </div>
                    </div>
                  )}

                  {/* Payment Method Selector */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider block">
                      Metode Pembayaran:
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPaymentMethod('QRIS')}
                        className={`p-2 rounded-xl border text-xs font-bold flex flex-col items-center gap-1 transition-all cursor-pointer ${
                          paymentMethod === 'QRIS'
                            ? 'border-emerald-600 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                            : 'border-border text-muted-foreground'
                        }`}
                      >
                        <QrCode className="size-4" />
                        <span>QRIS Instan</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setPaymentMethod('TRANSFER')}
                        className={`p-2 rounded-xl border text-xs font-bold flex flex-col items-center gap-1 transition-all cursor-pointer ${
                          paymentMethod === 'TRANSFER'
                            ? 'border-emerald-600 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                            : 'border-border text-muted-foreground'
                        }`}
                      >
                        <CreditCard className="size-4" />
                        <span>Transfer Bank</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setPaymentMethod('CASH')}
                        className={`p-2 rounded-xl border text-xs font-bold flex flex-col items-center gap-1 transition-all cursor-pointer ${
                          paymentMethod === 'CASH'
                            ? 'border-emerald-600 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                            : 'border-border text-muted-foreground'
                        }`}
                      >
                        <Banknote className="size-4" />
                        <span>Bayar Tunai</span>
                      </button>
                    </div>
                  </div>

                  {/* Order Notes */}
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-muted-foreground">
                      Catatan Pesanan (Opsional)
                    </label>
                    <input
                      type="text"
                      placeholder="Contoh: Beras minta karung yang baru, telur jangan pecah..."
                      value={orderNotes}
                      onChange={(e) => setOrderNotes(e.target.value)}
                      className="w-full bg-card border border-border rounded-xl px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </div>
                </form>
                )}
              </div>

              {/* Drawer Footer */}
              <div className="p-4 border-t border-border bg-muted space-y-2.5">
                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between text-muted-foreground">
                    <span>Subtotal Barang ({totalCartCount} item)</span>
                    <span className="font-mono font-bold text-foreground">
                      {formatRupiah(subtotalCartAmount)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-muted-foreground">
                    <span>Ongkos Kirim Kurir</span>
                    {fulfillmentType === 'DELIVERY' ? (
                      deliveryFee === 0 ? (
                        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                          GRATIS (Promo &ge; 50rb)
                        </span>
                      ) : (
                        <span className="font-mono font-bold text-foreground">
                          {formatRupiah(deliveryFee)}
                        </span>
                      )
                    ) : (
                      <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                        GRATIS (Ambil Sendiri)
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between pt-1 border-t border-border font-semibold">
                    <span className="text-foreground font-bold">Total Pembayaran</span>
                    <span className="font-mono font-extrabold text-base text-foreground">
                      {formatRupiah(finalCheckoutAmount)}
                    </span>
                  </div>
                </div>

                <button
                  type="submit"
                  form="checkout-form"
                  disabled={isSubmitting || cart.length === 0 || isDeliveryUnderMin}
                  className="w-full min-h-11 py-3 bg-primary text-primary-foreground hover:bg-primary/90 rounded-2xl text-xs font-bold transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {isSubmitting ? (
                    <span>Memproses Pesanan...</span>
                  ) : isDeliveryUnderMin ? (
                    <span>Min. Belanja Delivery Rp 30.000</span>
                  ) : (
                    <>
                      <span>Konfirmasi Pesanan Sembako</span>
                      <ArrowRight className="size-3.5" />
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Completed Order Modal with Direct WhatsApp Routing */}
      <CompletedOrderModal
        order={completedOrder}
        onClose={() => setCompletedOrder(null)}
        formatRupiah={formatRupiah}
      />

      {/* Customer Order History & 1-Click Re-Order Modal (F-22) */}
      <CustomerOrderHistoryModal
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
        onReorderComplete={() => setIsCartOpen(true)}
        formatRupiah={formatRupiah}
      />
    </div>
  );
}
