import { outletStore, OutletId } from './outletStore';

export type UserRole = 'OWNER' | 'MANAGER' | 'CASHIER' | 'WAREHOUSE' | 'BRANCH_STAFF';

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  roleLabel: string;
  outletId: OutletId | 'ALL';
  outletName: string;
  avatar: string;
}

export interface DemoAccount {
  label: string;
  email: string;
  password: string;
  user: UserProfile;
}

// Keputusan produk Rizqi (17 Des 2026): panel auto-fill demo penuh
// (termasuk password + Masuk Langsung) tetap tampil di production.
// Matikan hanya bila VITE_ENABLE_DEMO_LOGIN=false secara eksplisit.
const ENABLE_DEMO_LOGIN = import.meta.env.VITE_ENABLE_DEMO_LOGIN !== 'false';

export function isDemoLoginEnabled(): boolean {
  return ENABLE_DEMO_LOGIN;
}

export const DEMO_ACCOUNTS: DemoAccount[] = ENABLE_DEMO_LOGIN
  ? [
  {
    label: 'Pemilik Toko (Super Admin)',
    email: 'owner@pos.id',
    password: 'password123',
    user: {
      id: 'usr-owner',
      name: 'H. Budi Santoso',
      email: 'owner@pos.id',
      role: 'OWNER',
      roleLabel: 'Pemilik / Super Admin (Lintas Gerai)',
      outletId: 'ALL',
      outletName: 'Semua Cabang (Konsolidasi)',
      avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=100&h=100&fit=crop&crop=faces',
    },
  },
  {
    label: 'Petugas Gudang Toko 1',
    email: 'gudang@pos.id',
    password: 'password123',
    user: {
      id: 'usr-gudang-t1',
      name: 'Rian Kurniawan',
      email: 'gudang@pos.id',
      role: 'WAREHOUSE',
      roleLabel: 'Petugas Gudang Toko 1 (Pusat & Pasokan)',
      outletId: 'toko-1',
      outletName: 'Toko 1 (Pusat & Gudang)',
      avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100&h=100&fit=crop&crop=faces',
    },
  },
  {
    label: 'Kasir Toko 1 (Pusat)',
    email: 'kasir1@pos.id',
    password: 'password123',
    user: {
      id: 'usr-kasir-t1',
      name: 'Fajar Ramadhan',
      email: 'kasir1@pos.id',
      role: 'CASHIER',
      roleLabel: 'Kasir POS Toko 1 (Pusat)',
      outletId: 'toko-1',
      outletName: 'Toko 1 (Pusat & Gudang)',
      avatar: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=100&h=100&fit=crop&crop=faces',
    },
  },
  {
    label: 'Kasir Toko 2 (Cabang)',
    email: 'kasir2@pos.id',
    password: 'password123',
    user: {
      id: 'usr-kasir-t2',
      name: 'Dewi Lestari',
      email: 'kasir2@pos.id',
      role: 'CASHIER',
      roleLabel: 'Kasir POS Toko 2 (Cabang Satelit)',
      outletId: 'toko-2',
      outletName: 'Toko 2 (Cabang Satelit)',
      avatar: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=100&h=100&fit=crop&crop=faces',
    },
  },
  {
    label: 'Petugas Toko 2 (Cabang)',
    email: 'staf2@pos.id',
    password: 'password123',
    user: {
      id: 'usr-staf-t2',
      name: 'Agus Setiawan',
      email: 'staf2@pos.id',
      role: 'BRANCH_STAFF',
      roleLabel: 'Petugas Gerai Toko 2 (Cabang)',
      outletId: 'toko-2',
      outletName: 'Toko 2 (Cabang Satelit)',
      avatar: 'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?w=100&h=100&fit=crop&crop=faces',
    },
  },
]
  : [];

type AuthListener = (user: UserProfile | null) => void;

class AuthStore {
  private currentUser: UserProfile | null = null;
  private listeners: Set<AuthListener> = new Set();
  private initPromise: Promise<UserProfile | null> | null = null;
  private sessionChecked = false;

  constructor() {
    // Never auto-login or trust client localStorage in production.
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem('pos_auth_user');
      } catch {}
    }
  }

  public isSessionChecked(): boolean {
    return this.sessionChecked;
  }

  public async initSession(): Promise<UserProfile | null> {
    if (typeof window === 'undefined') return this.currentUser;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        const res = await fetch('/api/auth/me', { credentials: 'include' });
        if (res.ok) {
          const data = await res.json();
          if (data?.user) {
            this.setUser(data.user);
            return this.currentUser;
          }
        }
        this.currentUser = null;
        this.listeners.forEach((fn) => fn(null));
        return null;
      } catch {
        return this.currentUser;
      } finally {
        this.sessionChecked = true;
        this.initPromise = null;
      }
    })();

    return this.initPromise;
  }

  public getUser(): UserProfile | null {
    return this.currentUser;
  }

  public isAuthenticated(): boolean {
    return this.currentUser !== null;
  }

  public async login(email: string, password: string): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.user) {
        return { success: false, error: data?.error || 'Email atau password salah.' };
      }
      this.setUser(data.user);
      this.sessionChecked = true;
      return { success: true };
    } catch {
      return { success: false, error: 'Gagal terhubung ke server autentikasi.' };
    }
  }

  public async loginWithDemo(account: DemoAccount): Promise<{ success: boolean; error?: string }> {
    if (!ENABLE_DEMO_LOGIN) {
      return { success: false, error: 'Login demo dinonaktifkan di lingkungan produksi.' };
    }
    return this.login(account.email, account.password);
  }

  public async logout(): Promise<void> {
    this.currentUser = null;
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem('pos_auth_user');
      } catch {}
      try {
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
      } catch {}
    }
    this.listeners.forEach((fn) => fn(null));
  }

  public setUser(user: UserProfile) {
    this.currentUser = user;

    // Automatically synchronize with outletStore
    if (user.outletId === 'toko-1' || user.outletId === 'toko-2') {
      outletStore.setOutlet(user.outletId);
    }

    this.listeners.forEach((fn) => fn(user));
  }

  public subscribe(listener: AuthListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export const authStore = new AuthStore();
