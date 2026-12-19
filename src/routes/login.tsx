import { createFileRoute, useNavigate, Link } from '@tanstack/react-router';
import { useState } from 'react';
import {
  Store,
  Building2,
  Lock,
  Mail,
  ArrowRight,
  ShieldCheck,
  CheckCircle2,
  Zap,
  Eye,
  EyeOff,
  Sparkles,
} from 'lucide-react';
import { authStore, DEMO_ACCOUNTS, DemoAccount, isDemoLoginEnabled } from '@/lib/authStore';
import { ThemeSwitch } from '@/components/ui/theme-switch';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

export const Route = createFileRoute('/login')({
  component: LoginPage,
});

function LoginPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedDemo, setSelectedDemo] = useState<string | null>(null);
  const [authTab, setAuthTab] = useState<'login' | 'register'>('login');
  const [regName, setRegName] = useState('');
  const [regWhatsapp, setRegWhatsapp] = useState('');
  const [regAddress, setRegAddress] = useState('');
  const [regLandmark, setRegLandmark] = useState('');

  const handleApplyAutoFill = (acc: DemoAccount) => {
    setEmail(acc.email);
    setPassword(acc.password);
    setSelectedDemo(acc.label);
    setError(null);
  };

  const handleQuickLogin = async (acc: DemoAccount) => {
    setError(null);
    setLoading(true);
    const res = await authStore.loginWithDemo(acc);
    if (res.success) {
      navigate({ to: res.user?.role === 'CUSTOMER' || acc.user.role === 'CUSTOMER' ? '/shop' : '/dashboard' });
    } else {
      setError(res.error || 'Login demo gagal.');
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const res = await authStore.login(email, password);
    if (res.success) {
      navigate({ to: res.user?.role === 'CUSTOMER' ? '/shop' : '/dashboard' });
    } else {
      setError(res.error || 'Login gagal, periksa email dan password.');
      setLoading(false);
    }
  };

  const handleRegisterCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/register-customer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          name: regName,
          email,
          password,
          whatsapp: regWhatsapp,
          address: regAddress || null,
          landmark: regLandmark || null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.user) {
        setError(data?.error || 'Pendaftaran gagal, periksa kembali data Anda.');
        setLoading(false);
        return;
      }
      await authStore.initSession(true);
      navigate({ to: '/shop' });
    } catch {
      setError('Gagal terhubung ke server pendaftaran.');
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-background flex flex-col justify-center py-12 sm:px-6 lg:px-8 font-sans transition-colors relative">
      <div className="fixed top-4 right-4 z-30">
        <ThemeSwitch />
      </div>
      <div className="sm:mx-auto sm:w-full sm:max-w-md px-4">
        {/* Brand Header */}
        <div className="text-center">
          <div className="inline-flex size-12 rounded-2xl bg-primary text-primary-foreground items-center justify-center font-black shadow-md mb-3">
            <Store className="size-6" />
          </div>
          <h2 className="text-xl font-bold tracking-tight text-foreground">
            Masuk ke POS Multi-Cabang
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Sistem Kasir, Pergudangan &amp; Distribusi Terintegrasi
          </p>
        </div>

        {/* Card Container */}
        <Card className="mt-6 py-8 px-6 shadow-xs border-border rounded-3xl space-y-6">
          <Tabs
            value={authTab}
            onValueChange={(val) => {
              setAuthTab(val as 'login' | 'register');
              setError(null);
            }}
            className="w-full"
          >
            <TabsList className="grid w-full grid-cols-2 rounded-xl">
              <TabsTrigger value="login" className="rounded-lg text-xs font-semibold cursor-pointer">
                Masuk Akun
              </TabsTrigger>
              <TabsTrigger value="register" className="rounded-lg text-xs font-semibold cursor-pointer">
                Daftar Pelanggan
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {authTab === 'login' && isDemoLoginEnabled() && DEMO_ACCOUNTS.length > 0 && (
            <>
              {/* Quick 1-Click Auto Fill Selector */}
              <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5">
                <Zap className="size-3 text-amber-500 fill-amber-500" />
                <span>Pilih Cepat &amp; Auto-Fill Akun:</span>
              </span>
              <span className="text-xs text-muted-foreground">Klik untuk isi otomatis</span>
            </div>

            <div className="grid grid-cols-1 gap-2">
              {DEMO_ACCOUNTS.map((acc) => {
                const isSelected = selectedDemo === acc.label || email === acc.email;
                const isT1 = acc.user.outletId === 'toko-1';
                const isOwner = acc.user.outletId === 'ALL';

                return (
                  <div
                    key={acc.label}
                    className={`p-3 rounded-2xl border text-xs transition-all flex flex-col gap-2 ${
                      isSelected
                        ? 'border-zinc-900 dark:border-border bg-muted shadow-xs'
                        : 'border-border hover:border-border dark:hover:border-zinc-700 bg-card'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`size-8 rounded-xl flex items-center justify-center shrink-0 ${
                          isOwner
                            ? 'bg-purple-500/10 text-purple-600 dark:text-purple-400'
                            : isT1
                            ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                            : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {isOwner ? (
                          <Sparkles className="size-4" />
                        ) : (
                          <Building2 className="size-4" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <span className="font-bold text-foreground block leading-snug">
                          {acc.label}
                        </span>
                        <span className="text-xs text-muted-foreground block font-mono">
                          {acc.email} &bull; {acc.user.roleLabel}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-1.5 pt-1.5 border-t border-border">
                      <button
                        type="button"
                        onClick={() => handleApplyAutoFill(acc)}
                        className="px-2.5 py-1 rounded-lg border border-border text-xs font-semibold text-foreground hover:bg-muted cursor-pointer transition-colors"
                      >
                        Auto-Fill
                      </button>
                      <button
                        type="button"
                        onClick={() => handleQuickLogin(acc)}
                        className="px-3 py-1 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-bold shadow-xs cursor-pointer transition-colors"
                      >
                        Masuk Langsung &rarr;
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="relative">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-border" />
            </div>
            <div className="relative flex justify-center text-xs">
              <span className="bg-card px-3 text-muted-foreground text-xs">
                Atau masuk dengan email
              </span>
            </div>
          </div>
            </>
          )}

          {/* Form */}
          <form onSubmit={authTab === 'register' ? handleRegisterCustomer : handleSubmit} className="space-y-4 text-xs">
            {error && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-400 text-xs font-semibold"
              >
                {error}
              </div>
            )}

            {authTab === 'register' && (
              <>
                <div className="space-y-1">
                  <label className="font-semibold text-foreground block">
                    Nama Lengkap *
                  </label>
                  <input
                    required
                    value={regName}
                    onChange={(e) => setRegName(e.target.value)}
                    placeholder="Contoh: Ibu Siti Aminah"
                    className="w-full bg-muted border border-border rounded-xl px-3.5 py-2.5 text-xs text-foreground"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-foreground block">
                    Nomor WhatsApp *
                  </label>
                  <input
                    required
                    type="tel"
                    value={regWhatsapp}
                    onChange={(e) => setRegWhatsapp(e.target.value)}
                    placeholder="081234567890"
                    className="w-full bg-muted border border-border rounded-xl px-3.5 py-2.5 text-xs text-foreground font-mono"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="font-semibold text-foreground block">Alamat (Opsional)</span>
                    <input
                      value={regAddress}
                      onChange={(e) => setRegAddress(e.target.value)}
                      placeholder="Jl. Pemuda No. 10"
                      className="w-full bg-muted border border-border rounded-xl px-3 py-2 text-xs"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-foreground block">Patokan (Opsional)</span>
                    <input
                      value={regLandmark}
                      onChange={(e) => setRegLandmark(e.target.value)}
                      placeholder="Sebelah Minimarket"
                      className="w-full bg-muted border border-border rounded-xl px-3 py-2 text-xs"
                    />
                  </label>
                </div>
              </>
            )}

            <div className="space-y-1">
              <label htmlFor="login-email" className="font-semibold text-foreground block">
                Email Pengguna
              </label>
              <div className="relative">
                <Mail className="size-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                <input
                  id="login-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="nama@pos.id"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full bg-muted border border-border rounded-xl pl-10 pr-3.5 py-2.5 text-base sm:text-xs text-foreground placeholder:text-muted-foreground dark:placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 transition-colors font-mono"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="login-password" className="font-semibold text-foreground block">
                Kata Sandi
              </label>
              <div className="relative">
                <Lock className="size-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full bg-muted border border-border rounded-xl pl-10 pr-10 py-2.5 text-base sm:text-xs text-foreground placeholder:text-muted-foreground dark:placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 transition-colors font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground dark:text-muted-foreground cursor-pointer rounded-md p-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
                >
                  {showPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
                </button>
              </div>
            </div>

          <Button
            type="submit"
            disabled={loading}
            className="w-full h-10 rounded-xl font-bold text-xs cursor-pointer mt-2"
          >
            <span>
              {loading
                ? 'Memvalidasi...'
                : authTab === 'register'
                  ? 'Daftar Akun Pelanggan'
                  : 'Masuk ke Sistem POS'}
            </span>
            <ArrowRight className="size-4" />
          </Button>
          </form>

          {/* Footer Navigation */}
          <div className="pt-2 border-t border-border flex items-center justify-between text-xs text-muted-foreground">
            <span>Pelanggan umum?</span>
            <Link
              to="/shop"
              className="font-semibold text-emerald-600 dark:text-emerald-400 hover:underline"
            >
              Buka Katalog Toko Online (/shop) &rarr;
            </Link>
          </div>
        </Card>
      </div>
    </div>
  );
}
