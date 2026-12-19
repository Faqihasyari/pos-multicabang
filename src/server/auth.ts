import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Context, Next } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { DbService } from '../db/service.js';
import { SEED_USERS } from '../db/seed.js';

export type ServerUserRole = 'OWNER' | 'WAREHOUSE' | 'CASHIER' | 'BRANCH_STAFF' | 'CUSTOMER';

export const STAFF_ROLES: ServerUserRole[] = ['OWNER', 'WAREHOUSE', 'CASHIER', 'BRANCH_STAFF'];

export const ROLE_LABELS: Record<ServerUserRole, string> = {
  OWNER: 'Pemilik / Super Admin (Lintas Gerai)',
  WAREHOUSE: 'Petugas Gudang Toko 1 (Pusat & Pasokan)',
  CASHIER: 'Kasir POS',
  BRANCH_STAFF: 'Petugas Gerai Toko 2 (Cabang)',
  CUSTOMER: 'Pelanggan Online',
};

export interface UserLookupRecord {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: ServerUserRole;
  roleLabel: string;
  outletId: string | null;
  outletName: string;
  avatar?: string;
  phone?: string | null;
  isActive?: boolean;
}

type InMemoryUserOverride = UserLookupRecord;
const IN_MEMORY_ADMIN_USERS = new Map<string, InMemoryUserOverride>();

export function registerInMemoryUsers(usersList: InMemoryUserOverride[]) {
  IN_MEMORY_ADMIN_USERS.clear();
  for (const u of usersList) {
    IN_MEMORY_ADMIN_USERS.set(u.email.trim().toLowerCase(), u);
  }
}

export function upsertInMemoryUser(u: InMemoryUserOverride) {
  IN_MEMORY_ADMIN_USERS.set(u.email.trim().toLowerCase(), u);
}

export function getInMemoryUsers(): InMemoryUserOverride[] {
  if (IN_MEMORY_ADMIN_USERS.size === 0) {
    registerInMemoryUsers(SEED_USERS as InMemoryUserOverride[]);
  }
  return Array.from(IN_MEMORY_ADMIN_USERS.values());
}

export function hashPasswordWithSalt(plain: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(plain, salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: ServerUserRole;
  roleLabel: string;
  outletId: 'toko-1' | 'toko-2' | 'ALL';
  outletName: string;
  avatar: string;
}

export const SESSION_COOKIE_NAME = 'pos_session';
const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours
const LEGACY_PASSWORD_SALT = 'pos-multicabang-umc-2026';

// Ephemeral fallback only for local dev/test when NODE_ENV !== 'production'
const EPHEMERAL_SECRET = randomBytes(32).toString('hex');

export function assertProductionSessionSecret(): void {
  if (process.env.NODE_ENV === 'production') {
    const configured = process.env.SESSION_SECRET?.trim();
    if (!configured || configured.length < 32) {
      throw new Error(
        'FATAL: SESSION_SECRET wajib diset minimal 32 karakter saat NODE_ENV=production.'
      );
    }
  }
}

function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (process.env.NODE_ENV === 'production') {
    if (!configured || configured.length < 32) {
      throw new Error(
        'FATAL: SESSION_SECRET wajib diset minimal 32 karakter saat NODE_ENV=production.'
      );
    }
    return configured;
  }
  if (configured && configured.length >= 16) return configured;
  return EPHEMERAL_SECRET;
}

export function verifyStoredPassword(plain: string, storedHash: string): boolean {
  if (!plain || !storedHash) return false;
  try {
    // Support per-user salted format "<salt>:<hex>" as well as legacy static-salt scrypt hex
    if (storedHash.includes(':')) {
      const [salt, expectedHex] = storedHash.split(':');
      if (!salt || !expectedHex) return false;
      const derived = scryptSync(plain, salt, 32);
      const expected = Buffer.from(expectedHex, 'hex');
      if (derived.length !== expected.length) return false;
      return timingSafeEqual(derived, expected);
    }

    const derived = scryptSync(plain, LEGACY_PASSWORD_SALT, 32);
    const expected = Buffer.from(storedHash, 'hex');
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export async function authenticateUserWithStatus(
  email: string,
  password: string,
  useDatabase = Boolean(process.env.DATABASE_URL)
): Promise<{ user: SessionUser | null; disabled?: boolean }> {
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail || !password) return { user: null };

  let record: any = null;
  if (useDatabase) {
    record = await DbService.getUserByEmail(normalizedEmail);
  } else {
    record = getInMemoryUsers().find((u) => u.email.toLowerCase() === normalizedEmail) || null;
  }

  if (!record) return { user: null };
  if (!verifyStoredPassword(password, record.passwordHash)) return { user: null };
  if (record.isActive === false) return { user: null, disabled: true };

  return {
    user: {
      id: record.id,
      name: record.name,
      email: record.email,
      role: record.role as ServerUserRole,
      roleLabel: record.roleLabel || ROLE_LABELS[record.role as ServerUserRole] || record.role,
      outletId:
        record.role === 'CUSTOMER'
          ? 'ALL'
          : record.outletId === 'toko-1' || record.outletId === 'toko-2'
            ? record.outletId
            : 'ALL',
      outletName: record.outletName || 'Semua Cabang',
      avatar: record.avatar || '',
    },
  };
}

export async function authenticateUser(
  email: string,
  password: string
): Promise<SessionUser | null> {
  const res = await authenticateUserWithStatus(email, password);
  return res.user;
}

export function signSessionToken(user: SessionUser): string {
  const payload = {
    ...user,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined): SessionUser | null {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return {
      id: parsed.id,
      name: parsed.name,
      email: parsed.email,
      role: parsed.role,
      roleLabel: parsed.roleLabel,
      outletId: parsed.outletId,
      outletName: parsed.outletName,
      avatar: parsed.avatar || '',
    };
  } catch {
    return null;
  }
}

export function setSessionCookie(c: Context, token: string) {
  const isProd = process.env.NODE_ENV === 'production';
  const reqProto = c.req.header('x-forwarded-proto') || (c.req.url.startsWith('https://') ? 'https' : 'http');
  const isHttps = isProd || reqProto === 'https';

  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
    sameSite: 'Lax',
    secure: isHttps,
  });
}

export function clearSessionCookie(c: Context) {
  const isProd = process.env.NODE_ENV === 'production';
  const reqProto = c.req.header('x-forwarded-proto') || (c.req.url.startsWith('https://') ? 'https' : 'http');
  const isHttps = isProd || reqProto === 'https';

  deleteCookie(c, SESSION_COOKIE_NAME, {
    path: '/',
    sameSite: 'Lax',
    secure: isHttps,
  });
}

export function getSessionUser(c: Context): SessionUser | null {
  const token = getCookie(c, SESSION_COOKIE_NAME);
  return verifySessionToken(token);
}

export async function requireAuth(c: Context, next: Next) {
  const user = getSessionUser(c);
  if (!user) {
    return c.json({ success: false, error: 'Unauthorized: Sesi login diperlukan' }, 401);
  }
  c.set('user', user);
  await next();
}

export function requireRoles(...roles: ServerUserRole[]) {
  return async (c: Context, next: Next) => {
    const user = c.get('user') as SessionUser | undefined;
    if (!user) {
      return c.json({ success: false, error: 'Unauthorized: Sesi login diperlukan' }, 401);
    }
    if (!roles.includes(user.role)) {
      return c.json({ success: false, error: 'Forbidden: Peran Anda tidak memiliki akses ke fitur ini' }, 403);
    }
    await next();
  };
}

export const requireStaff = requireRoles(...STAFF_ROLES);

export function canAccessOutlet(user: SessionUser, targetOutletId: string): boolean {
  if (user.role === 'CUSTOMER') return false;
  if (user.role === 'OWNER' || user.outletId === 'ALL') return true;
  return user.outletId === targetOutletId;
}
