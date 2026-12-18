import { outletStore, OutletId } from './outletStore';

export type UserRole = 'OWNER' | 'MANAGER' | 'CASHIER' | 'WAREHOUSE' | 'BRANCH_STAFF' | 'CUSTOMER';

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
  {
    label: 'Pelanggan Online (Shop)',
    email: 'pelanggan@pos.id',
    password: 'password123',
    user: {
      id: 'usr-pelanggan-1',
      name: 'Nadia Kartika',
      email: 'pelanggan@pos.id',
      role: 'CUSTOMER',
      roleLabel: 'Pelanggan Online',
      outletId: 'ALL',
      outletName: 'Etalase Online',
      avatar: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=100&h=100&fit=crop&crop=faces',
    },
  },
]
  : [];

type AuthListener = (user: UserProfile | null) => void;
type SessionListener = (checked: boolean) => void;
const AUTH_CHANNEL_NAME = 'pos_auth_channel';
const AUTH_SYNC_STORAGE_KEY = 'pos_auth_sync_event';

class AuthStore {
  private currentUser: UserProfile | null = null;
  private listeners: Set<AuthListener> = new Set();
  private sessionListeners: Set<SessionListener> = new Set();
  private initPromise: Promise<UserProfile | null> | null = null;
  private sessionChecked = false;
  private channel: BroadcastChannel | null = null;

  constructor() {
    // Never auto-login or trust client localStorage for user profile.
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem('pos_auth_user');
      } catch {}

      if (typeof BroadcastChannel !== 'undefined') {
        try {
          this.channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
          this.channel.onmessage = (event) => {
            this.handleExternalSync(event.data);
          };
        } catch {}
      }

      window.addEventListener('storage', (event) => {
        if (event.key === AUTH_SYNC_STORAGE_KEY && event.newValue) {
          try {
            this.handleExternalSync(JSON.parse(event.newValue));
          } catch {}
        }
      });
    }
  }

  private handleExternalSync(payload: { type?: string; user?: UserProfile | null } | null) {
    if (!payload) return;
    if (payload.type === 'LOGOUT') {
      this.currentUser = null;
      this.sessionChecked = true;
      this.listeners.forEach((fn) => fn(null));
      this.sessionListeners.forEach((fn) => fn(true));
    } else if (payload.type === 'LOGIN') {
      if (payload.user) {
        this.setUser(payload.user);
        this.sessionChecked = true;
        this.sessionListeners.forEach((fn) => fn(true));
      } else {
        this.initSession(true);
      }
    }
  }

  private broadcastSync(type: 'LOGIN' | 'LOGOUT', user?: UserProfile | null) {
    const payload = { type, user: user ?? null, ts: Date.now() };
    try {
      this.channel?.postMessage(payload);
    } catch {}
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(AUTH_SYNC_STORAGE_KEY, JSON.stringify(payload));
      } catch {}
    }
  }

  public isSessionChecked(): boolean {
    return this.sessionChecked;
  }

  public subscribeSessionChecked(listener: SessionListener): () => void {
    this.sessionListeners.add(listener);
    return () => this.sessionListeners.delete(listener);
  }

  public async initSession(force = false): Promise<UserProfile | null> {
    if (typeof window === 'undefined') return this.currentUser;
    if (!force && this.sessionChecked && !this.initPromise) return this.currentUser;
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
        this.sessionListeners.forEach((fn) => fn(true));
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

  public async login(email: string, password: string): Promise<{ success: boolean; user?: UserProfile; error?: string }> {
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
      this.sessionListeners.forEach((fn) => fn(true));
      this.broadcastSync('LOGIN', data.user);
      return { success: true, user: data.user };
    } catch {
      return { success: false, error: 'Gagal terhubung ke server autentikasi.' };
    }
  }

  public async loginWithDemo(account: DemoAccount): Promise<{ success: boolean; user?: UserProfile; error?: string }> {
    if (!ENABLE_DEMO_LOGIN) {
      return { success: false, error: 'Login demo dinonaktifkan di lingkungan produksi.' };
    }
    return this.login(account.email, account.password);
  }

  public async logout(): Promise<void> {
    this.currentUser = null;
    this.sessionChecked = true;
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem('pos_auth_user');
      } catch {}
      try {
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
      } catch {}
    }
    this.broadcastSync('LOGOUT', null);
    this.listeners.forEach((fn) => fn(null));
    this.sessionListeners.forEach((fn) => fn(true));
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
