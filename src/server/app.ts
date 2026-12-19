import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { DbService, DomainError, isDbEnabled } from '../db/service.js';
import { SEED_ROLES, SEED_CATEGORIES } from '../db/seed.js';
import {
  type SessionUser,
  type ServerUserRole,
  ROLE_LABELS,
  authenticateUserWithStatus,
  hashPasswordWithSalt,
  getInMemoryUsers,
  upsertInMemoryUser,
  signSessionToken,
  setSessionCookie,
  clearSessionCookie,
  getSessionUser,
  requireAuth,
  requireRoles,
  requireStaff,
  canAccessOutlet,
} from './auth.js';
import { checkRateLimit, clearRateLimit } from './rateLimit.js';
import {
  posCheckoutSchema,
  midtransChargeSchema,
  onlineOrderSchema,
  stockOpnameSchema,
  voidOrderSchema,
  onlineOrderStatusSchema,
  transferRequestSchema,
  adminCreateUserSchema,
  adminUpdateUserSchema,
  adminOutletSchema,
  adminCreateOutletSchema,
  adminCategorySchema,
  adminCreateProductSchema,
  adminUpdateProductSchema,
  transferDispatchSchema,
  transferReceiveSchema,
  transferRejectSchema,
  customerRegisterSchema,
  customerProfileSchema,
} from './validation.js';
import { resolveProductLineItem, roundQty3 } from './pricingHelper.js';
import {
  computeRoadDistanceKm,
  evaluateDeliveryEligibility,
  evaluateStoreDistances,
} from './geoHelper.js';
import {
  INITIAL_OUTLETS,
  INITIAL_PRODUCTS,
  INITIAL_INVENTORY,
  INITIAL_TRANSFERS,
  INITIAL_ORDERS,
  INITIAL_SALES_TREND,
} from './seedData.js';
import {
  buildFinancialReport,
  buildFinancialReportCsv,
  buildSalesTrend7Days,
  type FinancialReportFilters,
} from './reportsHelper.js';
import { isSwaggerEnabled, buildOpenApiSpec, renderSwaggerHtml } from './openapi.js';
import {
  cancelMidtransGateway,
  chargeMidtransQrisGateway,
  computeMidtransSignature,
  fetchMidtransStatusGateway,
  getEffectiveWebhookSecret,
  isMidtransLiveMode,
  refundMidtransGateway,
  verifyMidtransWebhook,
} from './midtransHelper.js';
import {
  isS3Configured,
  validateProductImageFile,
  validateImageMagicBytes,
  buildProductImageKey,
  uploadProductImage,
  getProductImageObject,
  S3_BUCKET,
  S3_ENDPOINT,
  PRODUCT_IMAGE_PREFIX,
} from './storage.js';

export const app = new Hono<{ Variables: { user: SessionUser } }>().basePath('/api');

export function resolveCorsOrigin(
  origin: string | undefined,
  corsEnv = process.env.CORS_ORIGIN,
  nodeEnv = process.env.NODE_ENV
): string | null {
  const raw = (corsEnv || '').trim();
  const isProd = nodeEnv === 'production';

  if (isProd) {
    if (!raw || raw === '*') return null; // Fail-closed in production
    const allowed = raw
      .split(',')
      .map((o) => o.trim())
      .filter((o) => o && o !== '*');
    if (origin && allowed.includes(origin)) return origin;
    return null;
  }

  if (!raw || raw === '*') {
    return origin || '*';
  }
  const allowed = raw
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (origin && allowed.includes(origin)) return origin;
  return null;
}

app.use('*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('X-Frame-Options', 'DENY');
  if (!c.req.path.endsWith('/docs')) {
    c.header(
      'Content-Security-Policy',
      "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'"
    );
  }
});

app.use(
  '*',
  cors({
    origin: (origin) => resolveCorsOrigin(origin) ?? '',
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Requested-With'],
    credentials: true,
  })
);

// Health Check
app.get('/', (c) => {
  return c.json({
    status: 'healthy',
    system: 'POS & Multi-Outlet Inventory API',
    timestamp: new Date().toISOString(),
  });
});

app.get('/health', (c) => {
  return c.json({
    status: 'healthy',
    system: 'POS & Multi-Outlet Inventory API',
    timestamp: new Date().toISOString(),
  });
});

// 0. Authentication & Session Management (HttpOnly Cookie + Login Rate Limit)
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

app.post('/auth/login', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const email = typeof body.email === 'string' ? body.email.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!email || !password) {
    return c.json({ success: false, error: 'Email dan password wajib diisi' }, 400);
  }

  const clientIp =
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
    c.req.header('x-real-ip') ||
    'unknown';
  const rateKey = `login:${clientIp}:${email.toLowerCase()}`;
  const preCheck = checkRateLimit(rateKey, LOGIN_MAX_ATTEMPTS, LOGIN_WINDOW_MS, false);
  if (!preCheck.allowed) {
    c.header('Retry-After', String(preCheck.retryAfterSeconds));
    return c.json(
      {
        success: false,
        error: `Terlalu banyak percobaan login gagal. Coba lagi dalam ${Math.ceil(preCheck.retryAfterSeconds / 60)} menit.`,
      },
      429
    );
  }

  const authResult = await authenticateUserWithStatus(email, password, useDb());
  if (authResult.disabled) {
    return c.json({ success: false, error: 'Akun Anda sedang dinonaktifkan oleh Admin' }, 403);
  }
  const user = authResult.user;
  if (!user) {
    checkRateLimit(rateKey, LOGIN_MAX_ATTEMPTS, LOGIN_WINDOW_MS, true);
    return c.json({ success: false, error: 'Email atau password salah' }, 401);
  }

  clearRateLimit(rateKey);
  const token = signSessionToken(user);
  setSessionCookie(c, token);
  return c.json({ success: true, user });
});

app.post('/auth/logout', (c) => {
  clearSessionCookie(c);
  return c.json({ success: true });
});

app.get('/auth/me', (c) => {
  const user = getSessionUser(c);
  if (!user) {
    return c.json({ success: false, error: 'Unauthorized' }, 401);
  }
  return c.json({ success: true, user });
});

app.post('/auth/register-customer', async (c) => {
  const clientIp =
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
    c.req.header('x-real-ip') ||
    'unknown';
  const rateCheck = checkRateLimit(`register:${clientIp}`, 10, LOGIN_WINDOW_MS, true);
  if (!rateCheck.allowed) {
    c.header('Retry-After', String(rateCheck.retryAfterSeconds));
    return c.json({ success: false, error: 'Terlalu banyak percobaan pendaftaran. Coba lagi nanti.' }, 429);
  }

  const rawBody = await c.req.json().catch(() => null);
  const parsed = customerRegisterSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ success: false, error: parsed.error.issues[0]?.message || 'Input pendaftaran tidak valid' }, 400);
  }
  const data = parsed.data;
  const normEmail = data.email.trim().toLowerCase();
  const passwordHash = hashPasswordWithSalt(data.password);
  const newUserId = generateId('CUST');
  const outletsList = useDb() ? (await DbService.getOutlets()) || OUTLETS : OUTLETS;

  let distanceEval: Awaited<ReturnType<typeof evaluateStoreDistances>> | null = null;
  if (typeof data.latitude === 'number' && typeof data.longitude === 'number') {
    distanceEval = await evaluateStoreDistances({ latitude: data.latitude, longitude: data.longitude }, outletsList);
  }

  let sessionUser: SessionUser;
  if (useDb()) {
    try {
      const created = await DbService.createAdminUser({
        id: newUserId,
        name: data.name,
        email: normEmail,
        passwordHash,
        role: 'CUSTOMER',
        roleLabel: 'Pelanggan Online',
        outletId: null,
        outletName: 'Etalase Online',
        phone: data.whatsapp,
        isActive: true,
      });
      await DbService.upsertCustomerProfile(created.id, {
        name: data.name,
        email: normEmail,
        whatsapp: data.whatsapp,
        address: data.address ?? null,
        landmark: data.landmark ?? null,
        latitude: data.latitude ?? null,
        longitude: data.longitude ?? null,
        ...(distanceEval || {}),
      });
      sessionUser = {
        id: created.id,
        name: created.name,
        email: created.email,
        role: 'CUSTOMER',
        roleLabel: created.roleLabel,
        outletId: 'ALL',
        outletName: created.outletName,
        avatar: '',
      };
    } catch (err) {
      if (err instanceof DomainError) return c.json({ success: false, error: err.message }, err.statusCode as any);
      return c.json({ success: false, error: 'Gagal mendaftarkan akun pelanggan ke database' }, 500);
    }
  } else {
    if (getInMemoryUsers().some((u) => u.email.toLowerCase() === normEmail)) {
      return c.json({ success: false, error: 'Email sudah terdaftar pada akun lain' }, 409);
    }
    const record = {
      id: newUserId,
      name: data.name,
      email: normEmail,
      passwordHash,
      role: 'CUSTOMER' as ServerUserRole,
      roleLabel: 'Pelanggan Online',
      outletId: null,
      outletName: 'Etalase Online',
      avatar: '',
      phone: data.whatsapp,
      isActive: true,
    };
    upsertInMemoryUser(record);
    CUSTOMER_PROFILES.set(newUserId, {
      name: data.name,
      email: normEmail,
      whatsapp: data.whatsapp,
      address: data.address ?? null,
      landmark: data.landmark ?? null,
      latitude: data.latitude ?? null,
      longitude: data.longitude ?? null,
      ...(distanceEval || {}),
    });
    sessionUser = {
      id: newUserId,
      name: data.name,
      email: normEmail,
      role: 'CUSTOMER',
      roleLabel: 'Pelanggan Online',
      outletId: 'ALL',
      outletName: 'Etalase Online',
      avatar: '',
    };
  }

  const token = signSessionToken(sessionUser);
  setSessionCookie(c, token);
  return c.json({
    success: true,
    user: sessionUser,
    profile: {
      name: data.name,
      email: normEmail,
      whatsapp: data.whatsapp,
      address: data.address ?? null,
      landmark: data.landmark ?? null,
      latitude: data.latitude ?? null,
      longitude: data.longitude ?? null,
      ...(distanceEval || {}),
    },
  }, 201);
});

app.get('/customer/profile', requireAuth, async (c) => {
  const user = c.get('user') as SessionUser;
  const outletsList = useDb() ? (await DbService.getOutlets()) || OUTLETS : OUTLETS;
  const stored = useDb()
    ? await DbService.getCustomerProfile(user.id)
    : CUSTOMER_PROFILES.get(user.id);
  const profile = stored || {
    name: user.name,
    email: user.email,
    whatsapp: '',
    address: null,
    landmark: null,
    latitude: null,
    longitude: null,
  };
  let distanceEval: any = null;
  if (typeof profile.latitude === 'number' && typeof profile.longitude === 'number') {
    distanceEval = await evaluateStoreDistances({ latitude: profile.latitude, longitude: profile.longitude }, outletsList);
  }
  return c.json({ success: true, profile: { ...profile, ...(distanceEval || {}) } });
});

app.put('/customer/profile', requireAuth, async (c) => {
  const user = c.get('user') as SessionUser;
  const rawBody = await c.req.json().catch(() => null);
  const parsed = customerProfileSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ success: false, error: parsed.error.issues[0]?.message || 'Input profil tidak valid' }, 400);
  }
  const patch = parsed.data;
  const outletsList = useDb() ? (await DbService.getOutlets()) || OUTLETS : OUTLETS;
  const prev = useDb() ? await DbService.getCustomerProfile(user.id) : CUSTOMER_PROFILES.get(user.id);
  const nextLat = patch.latitude !== undefined ? patch.latitude : prev?.latitude ?? null;
  const nextLng = patch.longitude !== undefined ? patch.longitude : prev?.longitude ?? null;
  let distanceEval: any = {};
  if (typeof nextLat === 'number' && typeof nextLng === 'number') {
    distanceEval = await evaluateStoreDistances({ latitude: nextLat, longitude: nextLng }, outletsList);
  }
  const merged = {
    name: patch.name ?? prev?.name ?? user.name,
    email: user.email,
    whatsapp: patch.whatsapp ?? prev?.whatsapp ?? '',
    address: patch.address !== undefined ? patch.address : prev?.address ?? null,
    landmark: patch.landmark !== undefined ? patch.landmark : prev?.landmark ?? null,
    latitude: nextLat,
    longitude: nextLng,
    ...distanceEval,
  };
  if (useDb()) {
    await DbService.upsertCustomerProfile(user.id, merged);
  } else {
    CUSTOMER_PROFILES.set(user.id, merged);
  }
  return c.json({ success: true, profile: merged });
});

app.post('/customer/delivery-quote', requireAuth, async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const lat = Number(rawBody?.latitude);
  const lng = Number(rawBody?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return c.json({ success: false, error: 'Koordinat lokasi tidak valid' }, 400);
  }
  const outletsList = useDb() ? (await DbService.getOutlets()) || OUTLETS : OUTLETS;
  const evalRes = await evaluateStoreDistances({ latitude: lat, longitude: lng }, outletsList);
  return c.json({ success: true, ...evalRes });
});

app.delete('/customer/account', requireAuth, async (c) => {
  const user = c.get('user') as SessionUser;
  if (user.role !== 'CUSTOMER') {
    return c.json({ success: false, error: 'Forbidden: Penghapusan akun mandiri hanya tersedia untuk pelanggan' }, 403);
  }
  if (useDb()) {
    await DbService.anonymizeCustomerAccount(user.id, user.email);
  } else {
    const existing = getInMemoryUsers().find((u) => u.id === user.id || u.email.toLowerCase() === user.email.toLowerCase());
    if (existing) {
      upsertInMemoryUser({ ...existing, name: 'Pelanggan Dihapus (UU PDP)', phone: null, isActive: false });
    }
    CUSTOMER_PROFILES.delete(user.id);
  }
  clearSessionCookie(c);
  return c.json({ success: true, message: 'Data pribadi Anda telah dihapus sesuai UU PDP.' });
});

// OpenAPI / Swagger Docs (Gated by ENABLE_SWAGGER; returns 404 in production by default)
app.get('/openapi.json', (c) => {
  if (!isSwaggerEnabled()) {
    return c.json({ error: 'Not Found' }, 404);
  }
  const url = new URL(c.req.url);
  return c.json(buildOpenApiSpec(url.origin));
});

app.get('/docs', (c) => {
  if (!isSwaggerEnabled()) {
    return c.json({ error: 'Not Found' }, 404);
  }
  return c.html(renderSwaggerHtml('/api/openapi.json'));
});

let forceInMemoryForTest = process.env.NODE_ENV === 'test';
const useDb = () => isDbEnabled() && !forceInMemoryForTest;
const generateId = (prefix: string) => `${prefix}-${randomUUID()}`;
const IN_MEMORY_IDEMPOTENCY = new Map<string, { statusCode: number; response: any }>();

const OUTLETS: any[] = INITIAL_OUTLETS.map((o) => ({ ...o }));
let PRODUCTS: any[] = INITIAL_PRODUCTS.map((p) => ({
  ...p,
  allowDecimal: false,
  isActive: true,
  units: [],
}));
let INVENTORY: Record<string, { t1Stock: number; t2Stock: number; minAlert: number }> = Object.fromEntries(
  Object.entries(INITIAL_INVENTORY).map(([k, v]) => [k, { ...v }])
);
let CATEGORIES: Array<{ id: string; name: string; slug: string }> = SEED_CATEGORIES.map((c) => ({ ...c }));
const AUDIT_LOGS: any[] = [];
const STOCK_MOVEMENTS: any[] = [];
const CUSTOMER_PROFILES = new Map<string, any>();
const PULLED_ONLINE_ORDERS = new Set<string>();
const formatSmbOrderNumber = (id: string) => `#SMB-${id.slice(-6).toUpperCase()}`;

function buildWaOrderUrl(officialWhatsapp: string | undefined | null, order: any, outletName: string): string {
  const digits = String(officialWhatsapp || '6281122334401').replace(/\D/g, '');
  const waNum = digits.startsWith('0') ? `62${digits.slice(1)}` : digits || '6281122334401';
  const ordNo = order.orderNumber || formatSmbOrderNumber(order.id);
  const itemLines = (order.items || [])
    .map((it: any) => `- ${it.productName} x${it.qty} = Rp ${Number(it.subtotal).toLocaleString('id-ID')}`)
    .join('\n');
  const msg = [
    `Halo ${outletName}, konfirmasi pesanan ${ordNo}:`,
    `Nama: ${order.customerName}`,
    `Layanan: ${order.fulfillmentType}`,
    order.deliveryAddress ? `Alamat: ${order.deliveryAddress}` : null,
    itemLines,
    `Ongkir: ${Number(order.deliveryFee || 0) > 0 ? `Rp ${Number(order.deliveryFee).toLocaleString('id-ID')}` : 'GRATIS'}`,
    `Total: Rp ${Number(order.totalAmount).toLocaleString('id-ID')}`,
  ]
    .filter(Boolean)
    .join('\n');
  return `https://wa.me/${waNum}?text=${encodeURIComponent(msg)}`;
}

function recordMemoryStockMovement(entry: {
  outletId: string;
  productId: string;
  productName: string;
  sku?: string;
  beforeQty: number;
  deltaQty: number;
  afterQty: number;
  source: string;
  referenceId: string;
  actorName: string;
  reason?: string;
}) {
  STOCK_MOVEMENTS.unshift({
    id: `MOV-${randomUUID()}`,
    ...entry,
    createdAt: new Date().toISOString(),
  });
}
let TRANSFERS: any[] = [...INITIAL_TRANSFERS];
let ORDERS: any[] = [...INITIAL_ORDERS];
const SALES_TREND = [...INITIAL_SALES_TREND];

// 1. Outlets List
app.get('/outlets', async (c) => {
  if (useDb()) {
    const rows = await DbService.getOutlets();
    if (!rows) return c.json({ success: false, error: 'Gagal memuat daftar outlet dari database' }, 500);
    return c.json(rows);
  }
  return c.json(OUTLETS);
});

// 2. Master Products & Search (Public catalog: active only, NEVER leaks HPP/costPrice)
app.get('/products', async (c) => {
  const q = c.req.query('q')?.toLowerCase() || '';
  const outletId = c.req.query('outletId') || 'toko-2';
  c.header('Cache-Control', 'no-store, no-cache, must-revalidate');

  if (useDb()) {
    const dbProds = await DbService.getProductsWithInventory();
    if (!dbProds) return c.json({ success: false, error: 'Gagal memuat produk dari database' }, 500);
    const filtered = dbProds
      .filter((p) => p.isActive !== false)
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.barcode && p.barcode.includes(q)) ||
          p.category.toLowerCase().includes(q)
      )
      .map(({ costPrice: _hiddenHpp, ...p }) => {
        const fallbackImg = INITIAL_PRODUCTS.find((ip) => ip.id === p.id)?.image || '';
        const stock = outletId === 'toko-1' ? p.t1Stock : p.t2Stock;
        return {
          ...p,
          image: p.image || fallbackImg,
          stock,
          isLow: stock <= p.minAlert,
        };
      });
    return c.json(filtered);
  }

  const filtered = PRODUCTS
    .filter((p) => p.isActive !== false)
    .filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.includes(q)) ||
        p.category.toLowerCase().includes(q)
    )
    .map(({ costPrice: _hiddenHpp, ...p }) => {
      const inv = INVENTORY[p.id] || { t1Stock: 0, t2Stock: 0, minAlert: 5 };
      const stock = outletId === 'toko-1' ? inv.t1Stock : inv.t2Stock;
      return {
        ...p,
        stock,
        t1Stock: inv.t1Stock,
        t2Stock: inv.t2Stock,
        minAlert: inv.minAlert,
        isLow: stock <= inv.minAlert,
      };
    });
  return c.json(filtered);
});

// 2.1. Product Image Upload & Proxy via S3-Compatible Storage (Proposal F-03)
app.get('/products/storage/status', requireAuth, requireStaff, (c) => {
  return c.json({
    configured: isS3Configured(),
    endpoint: S3_ENDPOINT,
    bucket: S3_BUCKET,
    prefix: PRODUCT_IMAGE_PREFIX,
  });
});

app.post('/products/upload-image', requireAuth, requireRoles('OWNER', 'WAREHOUSE', 'BRANCH_STAFF'), async (c) => {
  if (!isS3Configured()) {
    return c.json(
      {
        success: false,
        error: 'S3 storage belum dikonfigurasi. Isi ACCESS_KEY dan SECRET_KEY di environment server.',
      },
      503
    );
  }

  const formData = await c.req.formData();
  const file = formData.get('file');
  const productId = formData.get('productId')?.toString().trim();

  if (!file || !(file instanceof File)) {
    return c.json({ success: false, error: 'File gambar wajib disertakan (field: file)' }, 400);
  }

  const validation = validateProductImageFile(file.type, file.size);
  if (!validation.valid) {
    return c.json({ success: false, error: validation.error }, 400);
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const magicCheck = validateImageMagicBytes(buffer, validation.ext);
  if (!magicCheck.valid) {
    return c.json({ success: false, error: magicCheck.error }, 400);
  }
  const key = buildProductImageKey(productId || file.name.replace(/\.[^.]+$/, ''), validation.ext);

  try {
    const uploaded = await uploadProductImage(key, buffer, file.type);
    const fwdHost = c.req.header('x-forwarded-host');
    const fwdProto = c.req.header('x-forwarded-proto') || 'https';
    const reqOrigin = fwdHost ? `${fwdProto}://${fwdHost}` : new URL(c.req.url).origin;
    const isLocal = reqOrigin.includes('localhost') || reqOrigin.includes('127.0.0.1');
    const resolvedProxyUrl = isLocal ? uploaded.proxyUrl : `${reqOrigin}${uploaded.proxyUrl}`;

    if (productId) {
      if (useDb()) {
        await DbService.updateProductImage(productId, resolvedProxyUrl);
      }
      const targetProd = PRODUCTS.find((p) => p.id === productId);
      if (targetProd) {
        targetProd.image = resolvedProxyUrl;
      }
    }

    return c.json({
      success: true,
      ...uploaded,
      proxyUrl: resolvedProxyUrl,
      productId: productId || null,
    });
  } catch (err: any) {
    console.error('S3 upload error:', err);
    return c.json(
      {
        success: false,
        error: 'Gagal mengunggah gambar ke S3 storage.',
      },
      502
    );
  }
});

app.get('/products/image', async (c) => {
  const key = c.req.query('key');
  if (!key || !key.startsWith(`${PRODUCT_IMAGE_PREFIX}/`)) {
    return c.json({ success: false, error: 'Key gambar tidak valid' }, 400);
  }
  if (!isS3Configured()) {
    return c.json({ success: false, error: 'S3 storage belum dikonfigurasi' }, 503);
  }

  try {
    const obj = await getProductImageObject(key);
    if (!obj.Body) {
      return c.json({ success: false, error: 'Gambar tidak ditemukan' }, 404);
    }
    const bytes = await obj.Body.transformToByteArray();
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        'Content-Type': obj.ContentType || 'image/jpeg',
        'Cache-Control': 'public, max-age=86400',
      },
    });
  } catch {
    return c.json({ success: false, error: 'Gambar tidak ditemukan di S3' }, 404);
  }
});

// 3. Multi-Outlet Stock Monitoring & Alerts
app.get('/inventory/monitoring', requireAuth, requireStaff, async (c) => {
  if (useDb()) {
    const dbProds = await DbService.getProductsWithInventory();
    if (!dbProds) return c.json({ success: false, error: 'Gagal memuat monitoring stok dari database' }, 500);
    return c.json(
      dbProds.map((p) => {
        const fallbackImg = INITIAL_PRODUCTS.find((ip) => ip.id === p.id)?.image || '';
        return {
          product: { ...p, image: p.image || fallbackImg },
          toko1Stock: p.t1Stock,
          toko2Stock: p.t2Stock,
          minAlertQty: p.minAlert,
          isToko2Low: p.t2Stock <= p.minAlert,
          isToko1Low: p.t1Stock <= p.minAlert,
        };
      })
    );
  }

  const result = PRODUCTS.map((prod) => {
    const inv = INVENTORY[prod.id] || { t1Stock: 0, t2Stock: 0, minAlert: 5 };
    return {
      product: prod,
      toko1Stock: inv.t1Stock,
      toko2Stock: inv.t2Stock,
      minAlertQty: inv.minAlert,
      isToko2Low: inv.t2Stock <= inv.minAlert,
      isToko1Low: inv.t1Stock <= inv.minAlert,
    };
  });
  return c.json(result);
});

// 3.1. Physical Stock Opname & Audit Logging (Proposal F-08, F-09, Aturan Bisnis 11)
interface StockOpnameRecord {
  id: string;
  outletId: string;
  outletName: string;
  productId: string;
  productName: string;
  sku: string;
  previousStock: number;
  actualStock: number;
  difference: number;
  reason: string;
  adjustedBy: string;
  createdAt: string;
}

let STOCK_OPNAME_LOGS: StockOpnameRecord[] = [
  {
    id: 'OPN-20261025-001',
    outletId: 'toko-2',
    outletName: 'Toko 2 (Cabang Satelit)',
    productId: 'p-1',
    productName: 'Beras Pandan Wangi 5kg',
    sku: 'BRG-001',
    previousStock: 5,
    actualStock: 4,
    difference: -1,
    reason: '1 Sak beras sobek terkena sudut etalase saat display',
    adjustedBy: 'Kasir Toko 2',
    createdAt: new Date(Date.now() - 259200000).toISOString(),
  },
];

app.get('/inventory/stock-opname/audit', requireAuth, requireStaff, async (c) => {
  const user = c.get('user') as SessionUser;
  const outletId = c.req.query('outletId');
  if (outletId && outletId !== 'ALL' && !canAccessOutlet(user, outletId)) {
    return c.json({ success: false, error: 'Forbidden: Tidak memiliki akses ke audit outlet ini' }, 403);
  }
  const effectiveOutlet =
    user.role !== 'OWNER' && user.outletId !== 'ALL' ? user.outletId : outletId || 'ALL';

  if (useDb()) {
    try {
      const logs = await DbService.getStockOpnameLogs(effectiveOutlet);
      return c.json(logs);
    } catch {
      return c.json({ success: false, error: 'Gagal memuat audit opname dari database' }, 500);
    }
  }

  let result = [...STOCK_OPNAME_LOGS];
  if (effectiveOutlet !== 'ALL') {
    result = result.filter((r) => r.outletId === effectiveOutlet);
  }
  return c.json(result);
});

app.get('/inventory/movements', requireAuth, requireStaff, async (c) => {
  const user = c.get('user') as SessionUser;
  const outletId = c.req.query('outletId');
  const productId = c.req.query('productId');

  if (outletId && outletId !== 'ALL' && !canAccessOutlet(user, outletId)) {
    return c.json({ success: false, error: 'Forbidden: Tidak memiliki akses ke kartu stok outlet ini' }, 403);
  }
  const effectiveOutlet =
    user.role !== 'OWNER' && user.outletId !== 'ALL' ? user.outletId : outletId || 'ALL';

  if (useDb()) {
    try {
      return c.json(await DbService.getStockMovements({ outletId: effectiveOutlet, productId }));
    } catch {
      return c.json({ success: false, error: 'Gagal memuat kartu stok dari database' }, 500);
    }
  }

  let list = [...STOCK_MOVEMENTS];
  if (effectiveOutlet !== 'ALL') {
    list = list.filter((m) => m.outletId === effectiveOutlet);
  }
  if (productId) {
    list = list.filter((m) => m.productId === productId);
  }
  return c.json(list);
});

app.post('/inventory/stock-opname', requireAuth, requireRoles('OWNER', 'WAREHOUSE', 'BRANCH_STAFF'), async (c) => {
  const user = c.get('user') as SessionUser;
  const rawBody = await c.req.json().catch(() => null);
  const parsed = stockOpnameSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ success: false, error: parsed.error.issues[0]?.message || 'Input stock opname tidak valid' }, 400);
  }
  const { outletId, productId, actualStock, reason, adjustedBy } = parsed.data;

  const targetOutletId = outletId === 'toko-1' ? 'toko-1' : 'toko-2';
  if (!canAccessOutlet(user, targetOutletId)) {
    return c.json({ success: false, error: 'Forbidden: Anda tidak memiliki akses ke outlet ini' }, 403);
  }
  if (useDb()) {
    try {
      const [dbOutlets, dbProds] = await Promise.all([
        DbService.getOutlets(),
        DbService.getProductsWithInventory(),
      ]);
      if (!dbOutlets || !dbProds) {
        return c.json({ success: false, error: 'Gagal memuat master outlet/produk dari database' }, 500);
      }
      const currentOutlet = dbOutlets.find((o) => o.id === targetOutletId) || dbOutlets[0];
      const prod = dbProds.find((p) => p.id === productId);
      if (!currentOutlet || !prod) {
        return c.json({ success: false, error: 'Produk atau outlet tidak ditemukan' }, 400);
      }
      const opnameRecord = await DbService.executeStockOpname({
        id: generateId('OPN'),
        outletId: currentOutlet.id,
        outletName: currentOutlet.name,
        productId: prod.id,
        productName: prod.name,
        sku: prod.sku,
        actualStock,
        reason: reason.trim(),
        adjustedBy: adjustedBy?.trim() || user.name || 'Petugas Toko',
      });
      return c.json({
        success: true,
        message: `Stok "${prod.name}" di ${currentOutlet.name} disesuaikan dari ${opnameRecord.previousStock} menjadi ${opnameRecord.actualStock} (Selisih: ${opnameRecord.difference >= 0 ? '+' : ''}${opnameRecord.difference})`,
        opname: opnameRecord,
      });
    } catch (err) {
      if (err instanceof DomainError) return c.json({ success: false, error: err.message }, err.statusCode as any);
      return c.json({ success: false, error: 'Gagal menyimpan stock opname ke database' }, 500);
    }
  }

  const currentOutlet = OUTLETS.find((o) => o.id === targetOutletId) || OUTLETS[1];
  const prod = PRODUCTS.find((p) => p.id === productId);

  if (!prod) {
    return c.json({ success: false, error: 'Produk tidak ditemukan' }, 400);
  }
  if (!prod.allowDecimal && !Number.isInteger(actualStock)) {
    return c.json({ success: false, error: 'Stok fisik produk satuan utuh harus bilangan bulat' }, 400);
  }

  const parsedActual = roundQty3(actualStock);
  const inv = INVENTORY[prod.id] || { t1Stock: 0, t2Stock: 0, minAlert: 5 };
  const previousStock = targetOutletId === 'toko-1' ? inv.t1Stock : inv.t2Stock;
  const difference = roundQty3(parsedActual - previousStock);

  // Apply atomic adjustment to memory inventory
  if (targetOutletId === 'toko-1') {
    inv.t1Stock = parsedActual;
  } else {
    inv.t2Stock = parsedActual;
  }

  const opnameRecord: StockOpnameRecord = {
    id: generateId('OPN'),
    outletId: currentOutlet.id,
    outletName: currentOutlet.name,
    productId: prod.id,
    productName: prod.name,
    sku: prod.sku,
    previousStock,
    actualStock: parsedActual,
    difference,
    reason: reason.trim(),
    adjustedBy: adjustedBy?.trim() || user.name || 'Petugas Toko',
    createdAt: new Date().toISOString(),
  };

  STOCK_OPNAME_LOGS.unshift(opnameRecord);
  recordMemoryStockMovement({
    outletId: currentOutlet.id,
    productId: prod.id,
    productName: prod.name,
    sku: prod.sku,
    beforeQty: previousStock,
    deltaQty: difference,
    afterQty: parsedActual,
    source: 'STOCK_OPNAME',
    referenceId: opnameRecord.id,
    actorName: opnameRecord.adjustedBy,
    reason: opnameRecord.reason,
  });
  AUDIT_LOGS.unshift({
    id: `AUD-${randomUUID()}`,
    actorId: user.id,
    actorName: opnameRecord.adjustedBy,
    action: 'STOCK_OPNAME',
    entityType: 'inventory',
    entityId: prod.id,
    oldValue: { outletId: currentOutlet.id, stock: previousStock },
    newValue: { outletId: currentOutlet.id, stock: parsedActual, difference },
    reason: opnameRecord.reason,
    createdAt: opnameRecord.createdAt,
  });

  return c.json({
    success: true,
    message: `Stok "${prod.name}" di ${currentOutlet.name} disesuaikan dari ${previousStock} menjadi ${parsedActual} (Selisih: ${difference >= 0 ? '+' : ''}${difference})`,
    opname: opnameRecord,
  });
});

// 4. POS Checkout
app.get('/pos/pullable-online-orders', requireAuth, requireRoles('OWNER', 'CASHIER', 'BRANCH_STAFF'), async (c) => {
  const user = c.get('user') as SessionUser;
  const outletId = c.req.query('outletId') || (user.outletId === 'toko-1' ? 'toko-1' : 'toko-2');
  if (!canAccessOutlet(user, outletId)) {
    return c.json({ success: false, error: 'Forbidden: Tidak memiliki akses ke pesanan outlet ini' }, 403);
  }
  if (useDb()) {
    try {
      return c.json(await DbService.getPullableOnlineOrders(outletId));
    } catch {
      return c.json({ success: false, error: 'Gagal memuat pesanan siap tarik dari database' }, 500);
    }
  }
  const list = ONLINE_ORDERS.filter(
    (o) =>
      o.outletId === outletId &&
      (o.status === 'PENDING' || o.status === 'PROCESSING' || o.status === 'READY') &&
      !PULLED_ONLINE_ORDERS.has(o.id)
  ).map((o) => ({
    ...o,
    orderNumber: o.orderNumber || formatSmbOrderNumber(o.id),
  }));
  return c.json(list);
});

app.post('/pos/checkout', requireAuth, requireRoles('OWNER', 'CASHIER', 'BRANCH_STAFF'), async (c) => {
  const user = c.get('user') as SessionUser;
  const rawBody = await c.req.json().catch(() => null);
  const parsed = posCheckoutSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ success: false, error: parsed.error.issues[0]?.message || 'Input checkout tidak valid' }, 400);
  }
  const { outletId, onlineOrderId, items, paymentMethod, cashReceived } = parsed.data;

  const targetOutletId = outletId === 'toko-1' ? 'toko-1' : 'toko-2';
  if (!canAccessOutlet(user, targetOutletId)) {
    return c.json({ success: false, error: 'Forbidden: Kasir hanya boleh memproses transaksi di outlet penempatannya' }, 403);
  }
  const currentOutlet = OUTLETS.find((o) => o.id === targetOutletId) || OUTLETS[1];

  const idempotencyKey =
    c.req.header('idempotency-key')?.trim() ||
    (typeof rawBody?.idempotencyKey === 'string' ? rawBody.idempotencyKey.trim() : '');

  if (idempotencyKey && !useDb()) {
    const cached = IN_MEMORY_IDEMPOTENCY.get(`pos:${idempotencyKey}`);
    if (cached) {
      return c.json(cached.response, cached.statusCode as any);
    }
  }

  if (useDb()) {
    try {
      const [dbOutlets, dbProds] = await Promise.all([
        DbService.getOutlets(),
        DbService.getProductsWithInventory(),
      ]);
      if (!dbOutlets || !dbProds) {
        return c.json({ success: false, error: 'Gagal membaca katalog outlet/produk dari database' }, 500);
      }
      const currentOutlet = dbOutlets.find((o) => o.id === targetOutletId) || dbOutlets[0];
      if (!currentOutlet) {
        return c.json({ success: false, error: 'Outlet tidak valid' }, 400);
      }

      let itemsSubtotal = 0;
      const processedItems = items.map((item) => {
        const prod = dbProds.find((p) => p.id === item.productId);
        if (!prod) {
          throw new DomainError(`Produk "${item.productId}" tidak dikenal`, 400);
        }
        const resolved = resolveProductLineItem(prod, item);
        itemsSubtotal += resolved.subtotal;
        return resolved;
      });

      let deliveryFee = 0;
      if (onlineOrderId) {
        const pulled = await DbService.getOnlineOrderById(onlineOrderId);
        if (!pulled) return c.json({ success: false, error: 'Pesanan online tidak ditemukan' }, 404);
        deliveryFee = pulled.deliveryFee ?? 0;
      }

      const totalAmount = itemsSubtotal + deliveryFee;
      const resolvedPaymentMethod = paymentMethod || 'CASH';
      if (resolvedPaymentMethod === 'CASH' && cashReceived !== undefined && cashReceived < totalAmount) {
        return c.json({ success: false, error: 'Nominal uang tunai kurang dari total transaksi' }, 400);
      }

      const cashChange = cashReceived !== undefined ? Math.max(0, cashReceived - totalAmount) : 0;
      const result = await DbService.executePosCheckout({
        id: generateId('TRX'),
        outletId: currentOutlet.id,
        outletName: currentOutlet.name,
        onlineOrderId,
        deliveryFee,
        totalAmount,
        paymentMethod: resolvedPaymentMethod,
        cashReceived: cashReceived ?? totalAmount,
        cashChange,
        cashierName: user.name || 'Kasir',
        idempotencyKey: idempotencyKey ? `pos:${idempotencyKey}` : undefined,
        items: processedItems,
      });
      return c.json(result.response, result.statusCode as any);
    } catch (err) {
      if (err instanceof DomainError) return c.json({ success: false, error: err.message }, err.statusCode as any);
      return c.json({ success: false, error: 'Gagal memproses checkout ke database' }, 500);
    }
  }

  let pulledOnlineOrder: any = null;
  if (onlineOrderId) {
    pulledOnlineOrder = ONLINE_ORDERS.find((o) => o.id === onlineOrderId);
    if (!pulledOnlineOrder) {
      return c.json({ success: false, error: 'Pesanan online tidak ditemukan' }, 404);
    }
    if (pulledOnlineOrder.outletId !== targetOutletId) {
      return c.json({ success: false, error: 'Forbidden: Pesanan online bukan milik gerai ini' }, 403);
    }
    if (pulledOnlineOrder.status === 'CANCELLED') {
      return c.json({ success: false, error: 'Pesanan online ini telah dibatalkan' }, 400);
    }
    if (pulledOnlineOrder.status === 'COMPLETED' || PULLED_ONLINE_ORDERS.has(onlineOrderId)) {
      return c.json({ success: false, error: 'Pesanan online sudah pernah ditarik & dilunasi sebelumnya' }, 409);
    }
  }

  // 1. Validasi Produk, Satuan (curah/karungan) & Ketersediaan Stok Sebelum Pengurangan (Anti-Negativity Guard)
  let itemsSubtotal = 0;
  let processedItems: Array<ReturnType<typeof resolveProductLineItem>>;

  try {
    processedItems = items.map((item) => {
      const prod = PRODUCTS.find((p) => p.id === item.productId);
      if (!prod) {
        throw new DomainError(`Produk "${item.productId}" tidak dikenal`, 400);
      }
      const resolved = resolveProductLineItem(prod, item);
      const inv = INVENTORY[item.productId];
      const available = targetOutletId === 'toko-1' ? (inv?.t1Stock ?? 0) : (inv?.t2Stock ?? 0);
      if (available < resolved.baseQtyDeducted) {
        throw new DomainError(
          `Stok "${prod.name}" tidak mencukupi di ${currentOutlet.name}. Tersedia: ${available}, Diminta: ${resolved.baseQtyDeducted}`,
          400
        );
      }
      itemsSubtotal += resolved.subtotal;
      return resolved;
    });
  } catch (err) {
    if (err instanceof DomainError) return c.json({ success: false, error: err.message }, err.statusCode as any);
    return c.json({ success: false, error: 'Item keranjang tidak valid' }, 400);
  }

  const deliveryFee = pulledOnlineOrder?.deliveryFee ?? 0;
  const totalAmount = itemsSubtotal + deliveryFee;
  const resolvedPaymentMethod = paymentMethod || 'CASH';

  if (resolvedPaymentMethod === 'CASH' && cashReceived !== undefined && cashReceived < totalAmount) {
    return c.json({ success: false, error: 'Nominal uang tunai kurang dari total transaksi' }, 400);
  }

  if (pulledOnlineOrder) {
    if (PULLED_ONLINE_ORDERS.has(pulledOnlineOrder.id) || pulledOnlineOrder.status === 'COMPLETED') {
      return c.json({ success: false, error: 'Pesanan online sudah pernah ditarik & dilunasi sebelumnya' }, 409);
    }
    PULLED_ONLINE_ORDERS.add(pulledOnlineOrder.id);
    pulledOnlineOrder.status = 'COMPLETED';
    pulledOnlineOrder.updatedAt = new Date().toISOString();
  }

  const orderId = generateId('TRX');
  for (const resolved of processedItems) {
    const inv = INVENTORY[resolved.productId];
    if (inv) {
      if (targetOutletId === 'toko-1') {
        const before = inv.t1Stock;
        const after = roundQty3(Math.max(0, before - resolved.baseQtyDeducted));
        inv.t1Stock = after;
        recordMemoryStockMovement({
          outletId: currentOutlet.id,
          productId: resolved.productId,
          productName: resolved.productName,
          beforeQty: before,
          deltaQty: -resolved.baseQtyDeducted,
          afterQty: after,
          source: 'POS_CHECKOUT',
          referenceId: orderId,
          actorName: user.name || 'Kasir',
          reason: `Penjualan POS (${resolvedPaymentMethod})`,
        });
      } else {
        const before = inv.t2Stock;
        const after = roundQty3(Math.max(0, before - resolved.baseQtyDeducted));
        inv.t2Stock = after;
        recordMemoryStockMovement({
          outletId: currentOutlet.id,
          productId: resolved.productId,
          productName: resolved.productName,
          beforeQty: before,
          deltaQty: -resolved.baseQtyDeducted,
          afterQty: after,
          source: 'POS_CHECKOUT',
          referenceId: orderId,
          actorName: user.name || 'Kasir',
          reason: `Penjualan POS (${resolvedPaymentMethod})`,
        });
      }
    }
  }

  const cashChange = cashReceived !== undefined ? Math.max(0, cashReceived - totalAmount) : 0;
  const order = {
    id: orderId,
    outletId: currentOutlet.id,
    outletName: currentOutlet.name,
    onlineOrderId: pulledOnlineOrder?.id || null,
    deliveryFee,
    status: 'COMPLETED',
    totalAmount,
    paymentMethod: resolvedPaymentMethod,
    cashReceived: cashReceived ?? totalAmount,
    cashChange,
    cashierName: user.name || 'Kasir',
    items: processedItems,
    createdAt: new Date().toISOString(),
  };

  ORDERS.unshift(order);

  const responsePayload = { success: true, order };
  if (idempotencyKey) {
    IN_MEMORY_IDEMPOTENCY.set(`pos:${idempotencyKey}`, { statusCode: 200, response: responsePayload });
  }

  return c.json(responsePayload);
});

// 4.0b. POS Order History & Void / Return (Proposal F-13)
app.get('/pos/orders', requireAuth, requireStaff, async (c) => {
  const user = c.get('user') as SessionUser;
  const outletId = c.req.query('outletId');
  if (outletId && outletId !== 'ALL' && !canAccessOutlet(user, outletId)) {
    return c.json({ success: false, error: 'Forbidden: Tidak memiliki akses ke riwayat outlet ini' }, 403);
  }
  const effectiveOutlet =
    user.role !== 'OWNER' && user.outletId !== 'ALL' ? user.outletId : outletId || 'ALL';

  if (useDb()) {
    try {
      const dbOrders = await DbService.getOrders(effectiveOutlet);
      return c.json(dbOrders);
    } catch {
      return c.json({ success: false, error: 'Gagal memuat riwayat transaksi dari database' }, 500);
    }
  }

  let results = [...ORDERS];
  if (effectiveOutlet !== 'ALL') {
    results = results.filter((o) => o.outletId === effectiveOutlet);
  }
  return c.json(results);
});

const PROCESSED_REFUND_KEYS = new Map<string, any>();

async function handleVoidOrRefundOrder(c: any) {
  const user = c.get('user') as SessionUser;
  const id = c.req.param('id') || '';
  const rawBody = await c.req.json().catch(() => null);
  const parsed = voidOrderSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      { success: false, error: parsed.error.issues[0]?.message || 'Alasan pembatalan/retur wajib diisi (Proposal F-13)' },
      400
    );
  }
  const reason = parsed.data.reason;
  const voidedBy = parsed.data.voidedBy || user.name;
  const explicitRefundKey = parsed.data.refundKey?.trim();

  if (useDb()) {
    try {
      const existing = await DbService.getOrderById(id);
      if (!existing) {
        return c.json({ success: false, error: 'Transaksi POS tidak ditemukan' }, 404);
      }
      if (!canAccessOutlet(user, existing.outletId)) {
        return c.json({ success: false, error: 'Forbidden: Tidak memiliki akses void untuk outlet ini' }, 403);
      }
      const resolvedRefundKey =
        explicitRefundKey || (existing.paymentMethod === 'QRIS_MIDTRANS' ? `refund-${id}` : undefined);

      if (resolvedRefundKey) {
        const dup = await DbService.getKeyValue(`midtrans-refund:${resolvedRefundKey}`);
        if (dup) {
          return c.json(
            { success: false, error: 'Refund key sudah pernah digunakan (duplikat dicegah constraint unik)' },
            409
          );
        }
      }
      if (existing.status === 'VOIDED') {
        return c.json({ success: false, error: 'Transaksi ini sudah pernah dibatalkan / diretur sebelumnya' }, 400);
      }

      let refundResult: Awaited<ReturnType<typeof refundMidtransGateway>> | null = null;
      if (existing.paymentMethod === 'QRIS_MIDTRANS') {
        try {
          refundResult = await refundMidtransGateway({
            orderId: existing.id,
            refundKey: resolvedRefundKey!,
            amount: existing.totalAmount,
            reason,
          });
        } catch (gatewayErr: any) {
          return c.json(
            {
              success: false,
              error: `API Refund Midtrans gagal / timeout (${gatewayErr?.message || 'error'}). Stok dan status transaksi tidak diubah.`,
            },
            502
          );
        }
      }

      const voidedOrder = await DbService.executeVoidOrder({
        orderId: id,
        reason,
        voidedBy,
        allowedOutletId: user.role === 'OWNER' || user.outletId === 'ALL' ? 'ALL' : user.outletId,
        refundKey: resolvedRefundKey,
        refundResponse: refundResult?.raw || null,
      });

      return c.json({
        success: true,
        message: `Transaksi ${voidedOrder.id} berhasil dibatalkan/diretur dan stok dikembalikan ke ${voidedOrder.outletName}.`,
        order: voidedOrder,
        refund: refundResult,
      });
    } catch (err) {
      if (err instanceof DomainError) return c.json({ success: false, error: err.message }, err.statusCode as any);
      return c.json({ success: false, error: 'Gagal memproses void/refund transaksi di database' }, 500);
    }
  }

  const order = ORDERS.find((o) => o.id === id);
  if (!order) {
    return c.json({ success: false, error: 'Transaksi POS tidak ditemukan' }, 404);
  }
  if (!canAccessOutlet(user, order.outletId)) {
    return c.json({ success: false, error: 'Forbidden: Tidak memiliki akses void untuk outlet ini' }, 403);
  }

  const resolvedRefundKey =
    explicitRefundKey || (order.paymentMethod === 'QRIS_MIDTRANS' ? `refund-${id}` : undefined);

  if (resolvedRefundKey && PROCESSED_REFUND_KEYS.has(resolvedRefundKey)) {
    return c.json(
      { success: false, error: 'Refund key sudah pernah digunakan (duplikat dicegah constraint unik)' },
      409
    );
  }
  if (order.status === 'VOIDED') {
    return c.json({ success: false, error: 'Transaksi ini sudah pernah dibatalkan / diretur sebelumnya' }, 400);
  }

  let refundResult: Awaited<ReturnType<typeof refundMidtransGateway>> | null = null;
  if (order.paymentMethod === 'QRIS_MIDTRANS') {
    try {
      refundResult = await refundMidtransGateway({
        orderId: order.id,
        refundKey: resolvedRefundKey!,
        amount: order.totalAmount,
        reason,
      });
    } catch (gatewayErr: any) {
      return c.json(
        {
          success: false,
          error: `API Refund Midtrans gagal / timeout (${gatewayErr?.message || 'error'}). Stok dan status transaksi tidak diubah.`,
        },
        502
      );
    }
  }

  // Atomic stock rollback to the order's branch AFTER gateway refund succeeds
  for (const item of order.items || []) {
    const rollbackQty = item.baseQtyDeducted ?? item.qty;
    const inv = INVENTORY[item.productId];
    if (inv) {
      if (order.outletId === 'toko-1') {
        const before = inv.t1Stock;
        inv.t1Stock = roundQty3(before + rollbackQty);
        recordMemoryStockMovement({
          outletId: order.outletId,
          productId: item.productId,
          productName: item.productName,
          beforeQty: before,
          deltaQty: rollbackQty,
          afterQty: inv.t1Stock,
          source: 'POS_VOID',
          referenceId: order.id,
          actorName: voidedBy,
          reason,
        });
      } else {
        const before = inv.t2Stock;
        inv.t2Stock = roundQty3(before + rollbackQty);
        recordMemoryStockMovement({
          outletId: order.outletId,
          productId: item.productId,
          productName: item.productName,
          beforeQty: before,
          deltaQty: rollbackQty,
          afterQty: inv.t2Stock,
          source: 'POS_VOID',
          referenceId: order.id,
          actorName: voidedBy,
          reason,
        });
      }
    }
  }

  order.status = 'VOIDED';
  order.voidReason = reason;
  order.voidedBy = voidedBy;
  order.voidedAt = new Date().toISOString();
  if (resolvedRefundKey) {
    order.refundKey = resolvedRefundKey;
    order.refundResponse = refundResult?.raw || null;
    PROCESSED_REFUND_KEYS.set(resolvedRefundKey, refundResult || { refundKey: resolvedRefundKey });
  }

  AUDIT_LOGS.unshift({
    id: `AUD-${randomUUID()}`,
    actorId: user.id,
    actorName: voidedBy,
    action: 'POS_REFUND',
    entityType: 'ORDER',
    entityId: order.id,
    oldValue: { status: 'COMPLETED', paymentMethod: order.paymentMethod, totalAmount: order.totalAmount },
    newValue: {
      status: 'VOIDED',
      reason,
      refundKey: resolvedRefundKey || null,
      gatewayResponse: refundResult?.raw || null,
    },
    reason,
    createdAt: order.voidedAt,
  });

  return c.json({
    success: true,
    message: `Transaksi ${order.id} berhasil dibatalkan/diretur dan stok dikembalikan ke ${order.outletName}.`,
    order,
    refund: refundResult,
  });
}

app.post('/pos/orders/:id/void', requireAuth, requireRoles('OWNER', 'CASHIER', 'BRANCH_STAFF'), handleVoidOrRefundOrder);
app.post('/pos/orders/:id/refund', requireAuth, requireRoles('OWNER', 'CASHIER', 'BRANCH_STAFF'), handleVoidOrRefundOrder);

// 4.1. Midtrans Sandbox / Simulasi Digital Payment (QRIS & SHA-512 Idempotent Webhook)
type MidtransResolvedItem = ReturnType<typeof resolveProductLineItem>;

interface MidtransTx {
  orderId: string;
  outletId: string;
  outletName?: string;
  onlineOrderId?: string | null;
  deliveryFee: number;
  grossAmount: number;
  items: MidtransResolvedItem[];
  paymentType: string;
  status: 'pending' | 'settlement' | 'expire' | 'cancel';
  qrString: string;
  expiresAt: string;
  mode: 'live_sandbox' | 'simulation';
  cashierName: string;
  createdAt: string;
  settledOrder?: any;
}

const MIDTRANS_TRANSACTIONS: Record<string, MidtransTx> = {};
const PROCESSED_WEBHOOK_IDS = new Set<string>();

async function finalizeMidtransSettlement(tx: MidtransTx) {
  if (tx.status === 'expire' || tx.status === 'cancel' || new Date(tx.expiresAt).getTime() <= Date.now()) {
    tx.status = tx.status === 'cancel' ? 'cancel' : 'expire';
    if (useDb()) {
      await DbService.saveKeyValue(`midtrans-tx:${tx.orderId}`, '/api/pos/midtrans/charge', tx).catch(() => null);
    }
    throw new DomainError('Tagihan QRIS sudah kedaluwarsa atau dibatalkan; stok tidak dipotong', 409);
  }

  const targetOutletId = tx.outletId;

  if (useDb()) {
    const dbOutlets = await DbService.getOutlets();
    if (!dbOutlets) throw new DomainError('Gagal memuat outlet dari database', 500);
    const currentOutlet = dbOutlets.find((o) => o.id === targetOutletId);
    const result = await DbService.executePosCheckout({
      id: tx.orderId,
      outletId: tx.outletId,
      outletName: tx.outletName || currentOutlet?.name || targetOutletId,
      onlineOrderId: tx.onlineOrderId || undefined,
      deliveryFee: tx.deliveryFee || 0,
      totalAmount: tx.grossAmount,
      paymentMethod: 'QRIS_MIDTRANS',
      cashReceived: tx.grossAmount,
      cashChange: 0,
      cashierName: tx.cashierName,
      idempotencyKey: `midtrans:${tx.orderId}`,
      items: tx.items,
    });
    PROCESSED_WEBHOOK_IDS.add(tx.orderId);
    tx.status = 'settlement';
    tx.settledOrder = result.response.order;
    await DbService.saveKeyValue(`midtrans-tx:${tx.orderId}`, '/api/pos/midtrans/charge', tx);
    return { alreadyProcessed: result.replayed, order: result.response.order };
  }

  const currentOutlet = OUTLETS.find((o) => o.id === targetOutletId) || OUTLETS[1];

  // Validate stock & pulled online order atomically before mutating memory state
  if (tx.onlineOrderId) {
    const pulled = ONLINE_ORDERS.find((o) => o.id === tx.onlineOrderId);
    if (!pulled) throw new DomainError('Pesanan online tidak ditemukan', 404);
    if (PULLED_ONLINE_ORDERS.has(pulled.id) || pulled.status === 'COMPLETED') {
      throw new DomainError('Pesanan online sudah pernah ditarik & dilunasi sebelumnya', 409);
    }
  }

  for (const item of tx.items) {
    const inv = INVENTORY[item.productId];
    const needed = item.baseQtyDeducted ?? item.qty;
    const available = targetOutletId === 'toko-1' ? (inv?.t1Stock ?? 0) : (inv?.t2Stock ?? 0);
    if (!inv || available < needed) {
      throw new DomainError(`Stok "${item.productName}" tidak mencukupi saat settlement QRIS`, 400);
    }
  }

  if (tx.onlineOrderId) {
    const pulled = ONLINE_ORDERS.find((o) => o.id === tx.onlineOrderId);
    if (pulled) {
      PULLED_ONLINE_ORDERS.add(pulled.id);
      pulled.status = 'COMPLETED';
      pulled.updatedAt = new Date().toISOString();
    }
  }

  for (const item of tx.items) {
    const inv = INVENTORY[item.productId];
    const deducted = item.baseQtyDeducted ?? item.qty;
    if (inv) {
      if (targetOutletId === 'toko-1') {
        const before = inv.t1Stock;
        const after = roundQty3(Math.max(0, before - deducted));
        inv.t1Stock = after;
        recordMemoryStockMovement({
          outletId: targetOutletId,
          productId: item.productId,
          productName: item.productName,
          beforeQty: before,
          deltaQty: -deducted,
          afterQty: after,
          source: 'POS_CHECKOUT',
          referenceId: tx.orderId,
          actorName: tx.cashierName,
          reason: 'Penjualan POS (QRIS_MIDTRANS)',
        });
      } else {
        const before = inv.t2Stock;
        const after = roundQty3(Math.max(0, before - deducted));
        inv.t2Stock = after;
        recordMemoryStockMovement({
          outletId: targetOutletId,
          productId: item.productId,
          productName: item.productName,
          beforeQty: before,
          deltaQty: -deducted,
          afterQty: after,
          source: 'POS_CHECKOUT',
          referenceId: tx.orderId,
          actorName: tx.cashierName,
          reason: 'Penjualan POS (QRIS_MIDTRANS)',
        });
      }
    }
  }

  const order = {
    id: tx.orderId,
    outletId: tx.outletId,
    outletName: tx.outletName || currentOutlet.name,
    onlineOrderId: tx.onlineOrderId || null,
    deliveryFee: tx.deliveryFee || 0,
    status: 'COMPLETED',
    totalAmount: tx.grossAmount,
    paymentMethod: 'QRIS_MIDTRANS',
    cashReceived: tx.grossAmount,
    cashChange: 0,
    cashierName: tx.cashierName,
    items: tx.items,
    createdAt: new Date().toISOString(),
  };

  ORDERS.unshift(order);
  PROCESSED_WEBHOOK_IDS.add(tx.orderId);
  tx.status = 'settlement';
  tx.settledOrder = order;
  return { alreadyProcessed: false, order };
}

app.post('/pos/midtrans/charge', requireAuth, requireRoles('OWNER', 'CASHIER', 'BRANCH_STAFF'), async (c) => {
  const user = c.get('user') as SessionUser;
  const rawBody = await c.req.json().catch(() => null);
  const parsed = midtransChargeSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ success: false, error: parsed.error.issues[0]?.message || 'Input charge tidak valid' }, 400);
  }
  const { outletId, onlineOrderId, items, cashierName } = parsed.data;

  const targetOutletId = outletId === 'toko-1' ? 'toko-1' : 'toko-2';
  if (!canAccessOutlet(user, targetOutletId)) {
    return c.json({ success: false, error: 'Forbidden: Tidak memiliki akses ke outlet ini' }, 403);
  }

  let currentOutlet: { id: string; name: string };
  let itemsSubtotal = 0;
  let deliveryFee = 0;
  let processedItems: MidtransResolvedItem[];

  if (useDb()) {
    try {
      const [dbOutlets, dbProds] = await Promise.all([
        DbService.getOutlets(),
        DbService.getProductsWithInventory(),
      ]);
      if (!dbOutlets || !dbProds) {
        return c.json({ success: false, error: 'Gagal memuat master produk/outlet dari database' }, 500);
      }
      const foundOutlet = dbOutlets.find((o) => o.id === targetOutletId) || dbOutlets[0];
      if (!foundOutlet) {
        return c.json({ success: false, error: 'Outlet tidak ditemukan' }, 400);
      }
      currentOutlet = foundOutlet;

      processedItems = items.map((item) => {
        const prod = dbProds.find((p) => p.id === item.productId);
        if (!prod) {
          throw new DomainError(`Produk "${item.productId}" tidak dikenal`, 400);
        }
        const resolved = resolveProductLineItem(prod, item);
        const available = targetOutletId === 'toko-1' ? prod.t1Stock : prod.t2Stock;
        if (available < resolved.baseQtyDeducted) {
          throw new DomainError(
            `Stok "${prod.name}" tidak mencukupi di ${currentOutlet.name}. Tersedia: ${available}, Diminta: ${resolved.baseQtyDeducted}`,
            400
          );
        }
        itemsSubtotal += resolved.subtotal;
        return resolved;
      });

      if (onlineOrderId) {
        const pulled = await DbService.getOnlineOrderById(onlineOrderId);
        if (!pulled) return c.json({ success: false, error: 'Pesanan online tidak ditemukan' }, 404);
        if (pulled.outletId !== targetOutletId) {
          return c.json({ success: false, error: 'Forbidden: Pesanan online bukan milik gerai ini' }, 403);
        }
        if (pulled.status === 'CANCELLED') {
          return c.json({ success: false, error: 'Pesanan online ini telah dibatalkan' }, 400);
        }
        if (pulled.status === 'COMPLETED') {
          return c.json({ success: false, error: 'Pesanan online sudah pernah ditarik & dilunasi sebelumnya' }, 409);
        }
        deliveryFee = pulled.deliveryFee ?? 0;
      }
    } catch (err) {
      if (err instanceof DomainError) return c.json({ success: false, error: err.message }, err.statusCode as any);
      return c.json({ success: false, error: 'Gagal memvalidasi tagihan QRIS ke database' }, 500);
    }
  } else {
    currentOutlet = OUTLETS.find((o) => o.id === targetOutletId) || OUTLETS[1];

    if (onlineOrderId) {
      const pulled = ONLINE_ORDERS.find((o) => o.id === onlineOrderId);
      if (!pulled) return c.json({ success: false, error: 'Pesanan online tidak ditemukan' }, 404);
      if (pulled.outletId !== targetOutletId) {
        return c.json({ success: false, error: 'Forbidden: Pesanan online bukan milik gerai ini' }, 403);
      }
      if (pulled.status === 'CANCELLED') {
        return c.json({ success: false, error: 'Pesanan online ini telah dibatalkan' }, 400);
      }
      if (pulled.status === 'COMPLETED' || PULLED_ONLINE_ORDERS.has(onlineOrderId)) {
        return c.json({ success: false, error: 'Pesanan online sudah pernah ditarik & dilunasi sebelumnya' }, 409);
      }
      deliveryFee = pulled.deliveryFee ?? 0;
    }

    try {
      processedItems = items.map((item) => {
        const prod = PRODUCTS.find((p) => p.id === item.productId);
        if (!prod) {
          throw new DomainError(`Produk "${item.productId}" tidak dikenal`, 400);
        }
        const resolved = resolveProductLineItem(prod, item);
        const inv = INVENTORY[item.productId];
        const available = targetOutletId === 'toko-1' ? (inv?.t1Stock ?? 0) : (inv?.t2Stock ?? 0);
        if (available < resolved.baseQtyDeducted) {
          throw new DomainError(
            `Stok "${prod.name}" tidak mencukupi di ${currentOutlet.name}. Tersedia: ${available}, Diminta: ${resolved.baseQtyDeducted}`,
            400
          );
        }
        itemsSubtotal += resolved.subtotal;
        return resolved;
      });
    } catch (err) {
      if (err instanceof DomainError) return c.json({ success: false, error: err.message }, err.statusCode as any);
      return c.json({ success: false, error: 'Item keranjang QRIS tidak valid' }, 400);
    }
  }

  const grossAmount = itemsSubtotal + deliveryFee;
  const orderId = generateId('TRX');
  const resolvedCashierName = cashierName || user.name || 'Kasir';

  let gatewayCharge: Awaited<ReturnType<typeof chargeMidtransQrisGateway>>;
  try {
    gatewayCharge = await chargeMidtransQrisGateway({
      orderId,
      grossAmount,
      cashierName: resolvedCashierName,
    });
  } catch (err: any) {
    return c.json({ success: false, error: err?.message || 'Gagal menghubungi gateway Midtrans QRIS' }, 502);
  }

  const tx: MidtransTx = {
    orderId,
    outletId: currentOutlet.id,
    outletName: currentOutlet.name,
    onlineOrderId: onlineOrderId || null,
    deliveryFee,
    grossAmount,
    items: processedItems,
    paymentType: 'qris',
    status: 'pending',
    qrString: gatewayCharge.qrString,
    expiresAt: gatewayCharge.expiresAt,
    mode: gatewayCharge.mode,
    cashierName: resolvedCashierName,
    createdAt: new Date().toISOString(),
  };

  if (useDb()) {
    try {
      await DbService.saveKeyValue(`midtrans-tx:${orderId}`, '/api/pos/midtrans/charge', tx);
    } catch {
      return c.json({ success: false, error: 'Gagal menyimpan tagihan QRIS ke database' }, 500);
    }
  }
  MIDTRANS_TRANSACTIONS[orderId] = tx;

  const simulationSignature = !isMidtransLiveMode()
    ? computeMidtransSignature(orderId, '200', `${grossAmount}.00`, getEffectiveWebhookSecret())
    : undefined;

  return c.json({
    success: true,
    orderId,
    grossAmount,
    deliveryFee,
    onlineOrderId: tx.onlineOrderId,
    paymentType: 'qris',
    transactionStatus: 'pending',
    qrString: tx.qrString,
    expiresAt: tx.expiresAt,
    outletName: currentOutlet.name,
    environment: 'sandbox',
    mode: tx.mode,
    ...(simulationSignature ? { simulationSignature } : {}),
  });
});

app.post('/pos/midtrans/webhook', async (c) => {
  const body = await c.req.json().catch(() => ({} as Record<string, any>));
  const orderId = String(body.order_id || body.orderId || '').trim();
  const transactionStatus = String(body.transaction_status || body.transactionStatus || '').toLowerCase();

  if (!orderId) {
    return c.json({ success: false, error: 'order_id wajib disertakan' }, 400);
  }

  let tx: MidtransTx | undefined = MIDTRANS_TRANSACTIONS[orderId];
  if (!tx && useDb()) {
    try {
      const persisted = await DbService.getKeyValue<MidtransTx>(`midtrans-tx:${orderId}`);
      tx = persisted?.payload;
    } catch {
      return c.json({ success: false, error: 'Gagal memuat transaksi QRIS dari database' }, 500);
    }
  }
  if (!tx) {
    return c.json({ success: false, error: 'Transaksi tidak ditemukan' }, 404);
  }

  const verification = verifyMidtransWebhook({
    orderId,
    statusCode: body.status_code ? String(body.status_code) : '200',
    grossAmountRaw: body.gross_amount ?? body.grossAmount,
    expectedGrossAmount: tx.grossAmount,
    signatureKey: body.signature_key || body.signatureKey,
  });
  if (!verification.ok) {
    return c.json({ success: false, error: verification.error }, verification.statusCode);
  }

  if (useDb()) {
    try {
      const existingSettled = await DbService.getKeyValue(`midtrans:${orderId}`);
      if (existingSettled) {
        return c.json({
          success: true,
          status: 'SETTLED',
          alreadyProcessed: true,
          order: tx.settledOrder || null,
          message: 'Notifikasi webhook telah diproses sebelumnya (Idempotency Active)',
        });
      }
    } catch {
      return c.json({ success: false, error: 'Gagal memverifikasi idempotency webhook di database' }, 500);
    }
  } else if (PROCESSED_WEBHOOK_IDS.has(orderId)) {
    return c.json({
      success: true,
      status: 'SETTLED',
      alreadyProcessed: true,
      order: tx.settledOrder || null,
      message: 'Notifikasi webhook telah diproses sebelumnya (Idempotency Active)',
    });
  }

  if (transactionStatus === 'settlement' || transactionStatus === 'capture') {
    try {
      const finalized = await finalizeMidtransSettlement(tx);
      return c.json({
        success: true,
        status: 'SETTLED',
        alreadyProcessed: finalized.alreadyProcessed,
        order: finalized.order,
      });
    } catch (err) {
      if (err instanceof DomainError) return c.json({ success: false, error: err.message }, err.statusCode as any);
      return c.json({ success: false, error: 'Gagal menyimpan settlement Midtrans ke database' }, 500);
    }
  }

  if (transactionStatus === 'expire' || transactionStatus === 'cancel' || transactionStatus === 'deny') {
    tx.status = transactionStatus === 'cancel' ? 'cancel' : 'expire';
    if (useDb()) {
      await DbService.saveKeyValue(`midtrans-tx:${orderId}`, '/api/pos/midtrans/charge', tx).catch(() => null);
    }
    return c.json({
      success: true,
      status: 'EXPIRED',
      message: 'Transaksi kedaluwarsa atau dibatalkan. Stok aman.',
    });
  }

  return c.json({ success: true, status: tx.status });
});

app.get('/pos/midtrans/status/:orderId', requireAuth, requireStaff, async (c) => {
  const user = c.get('user') as SessionUser;
  const orderId = c.req.param('orderId') || '';
  let tx: MidtransTx | undefined = MIDTRANS_TRANSACTIONS[orderId];
  if (!tx && useDb()) {
    try {
      const persisted = await DbService.getKeyValue<MidtransTx>(`midtrans-tx:${orderId}`);
      tx = persisted?.payload;
    } catch {
      return c.json({ error: 'Gagal memuat status QRIS dari database' }, 500);
    }
  }
  if (!tx) return c.json({ error: 'Transaksi tidak ditemukan' }, 404);
  if (!canAccessOutlet(user, tx.outletId)) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  if (tx.status === 'pending' && new Date(tx.expiresAt).getTime() <= Date.now()) {
    tx.status = 'expire';
    if (useDb()) {
      await DbService.saveKeyValue(`midtrans-tx:${orderId}`, '/api/pos/midtrans/charge', tx).catch(() => null);
    }
  }

  if (tx.status === 'pending') {
    try {
      const remote = await fetchMidtransStatusGateway(orderId);
      if (remote.liveChecked && (remote.transactionStatus === 'settlement' || remote.transactionStatus === 'capture')) {
        await finalizeMidtransSettlement(tx);
      } else if (
        remote.liveChecked &&
        (remote.transactionStatus === 'expire' || remote.transactionStatus === 'cancel' || remote.transactionStatus === 'deny')
      ) {
        tx.status = remote.transactionStatus === 'cancel' ? 'cancel' : 'expire';
      }
    } catch {
      // Keep local status if gateway status temporarily unreachable
    }
  }

  return c.json({
    orderId,
    status: tx.status,
    grossAmount: tx.grossAmount,
    expiresAt: tx.expiresAt,
    qrString: tx.qrString,
    mode: tx.mode,
    deliveryFee: tx.deliveryFee,
    onlineOrderId: tx.onlineOrderId,
    order: tx.settledOrder || null,
  });
});

app.post('/pos/midtrans/cancel/:orderId', requireAuth, requireRoles('OWNER', 'CASHIER', 'BRANCH_STAFF'), async (c) => {
  const user = c.get('user') as SessionUser;
  const orderId = c.req.param('orderId') || '';
  let tx: MidtransTx | undefined = MIDTRANS_TRANSACTIONS[orderId];
  if (!tx && useDb()) {
    try {
      const persisted = await DbService.getKeyValue<MidtransTx>(`midtrans-tx:${orderId}`);
      tx = persisted?.payload;
    } catch {
      return c.json({ success: false, error: 'Gagal memuat tagihan QRIS dari database' }, 500);
    }
  }
  if (!tx) {
    return c.json({ success: false, error: 'Tagihan QRIS tidak ditemukan' }, 404);
  }
  if (!canAccessOutlet(user, tx.outletId)) {
    return c.json({ success: false, error: 'Forbidden' }, 403);
  }
  if (tx.status === 'settlement') {
    return c.json({ success: false, error: 'Tagihan QRIS sudah lunas dan tidak dapat dibatalkan; gunakan Retur/Void.' }, 409);
  }
  if (tx.status === 'cancel' || tx.status === 'expire') {
    return c.json({ success: true, orderId, status: tx.status, message: 'Tagihan QRIS sudah dibatalkan/kedaluwarsa.' });
  }

  await cancelMidtransGateway(orderId);
  tx.status = 'cancel';
  const cancelledAt = new Date().toISOString();
  (tx as any).cancelledAt = cancelledAt;
  (tx as any).cancelledBy = user.name || user.email;
  MIDTRANS_TRANSACTIONS[orderId] = tx;

  const auditEntry = {
    id: `AUD-${randomUUID()}`,
    actorId: user.id,
    actorName: user.name || user.email,
    action: 'MIDTRANS_QRIS_CANCEL',
    entityType: 'midtrans_tx',
    entityId: orderId,
    oldValue: { status: 'pending', grossAmount: tx.grossAmount, outletId: tx.outletId },
    newValue: { status: 'cancel', cancelledAt },
    reason: 'Tagihan QRIS dibatalkan di server oleh kasir',
    createdAt: cancelledAt,
  };
  AUDIT_LOGS.unshift(auditEntry);

  if (useDb()) {
    try {
      await DbService.saveKeyValue(`midtrans-tx:${orderId}`, '/api/pos/midtrans/charge', tx);
      await DbService.recordAuditLog(auditEntry).catch(() => null);
    } catch {
      return c.json({ success: false, error: 'Gagal menyimpan pembatalan QRIS ke database' }, 500);
    }
  }

  return c.json({
    success: true,
    orderId,
    status: tx.status,
    cancelledAt,
    message: 'Tagihan QRIS dibatalkan di server. Kasir dapat mengganti ke pembayaran tunai.',
  });
});

// 5. Stock Transfers (Request, Dispatch, Receive)
app.get('/transfers', requireAuth, requireStaff, async (c) => {
  const user = c.get('user') as SessionUser;
  if (useDb()) {
    try {
      const dbTransfers = await DbService.getTransfers();
      if (user.role === 'OWNER' || user.outletId === 'ALL') {
        return c.json(dbTransfers);
      }
      return c.json(dbTransfers.filter((t) => t.fromOutletId === user.outletId || t.toOutletId === user.outletId));
    } catch {
      return c.json({ success: false, error: 'Gagal memuat data mutasi dari database' }, 500);
    }
  }
  if (user.role === 'OWNER' || user.outletId === 'ALL') {
    return c.json(TRANSFERS);
  }
  return c.json(TRANSFERS.filter((t) => t.fromOutletId === user.outletId || t.toOutletId === user.outletId));
});

app.post('/transfers/request', requireAuth, requireRoles('OWNER', 'WAREHOUSE', 'BRANCH_STAFF'), async (c) => {
  const user = c.get('user') as SessionUser;
  const rawBody = await c.req.json().catch(() => null);
  const parsed = transferRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ success: false, error: parsed.error.issues[0]?.message || 'Input mutasi stok tidak valid' }, 400);
  }
  const body = parsed.data as {
    items?: Array<{ productId: string; qtyRequested: number }>;
    productId?: string;
    qtyRequested?: number;
    fromOutletId?: 'toko-1' | 'toko-2';
    toOutletId?: 'toko-1' | 'toko-2';
    type?: 'RESTOCK' | 'RETURN';
    courierName?: string | null;
    notes?: string;
  };
  const rawItems = Array.isArray(body.items)
    ? body.items
    : [{ productId: body.productId!, qtyRequested: body.qtyRequested! }];

  const fromOutletId = body.fromOutletId || 'toko-1';
  const toOutletId = body.toOutletId || (fromOutletId === 'toko-1' ? 'toko-2' : 'toko-1');
  if (!canAccessOutlet(user, fromOutletId) && !canAccessOutlet(user, toOutletId)) {
    return c.json({ success: false, error: 'Forbidden: Anda tidak memiliki akses ke outlet mutasi ini' }, 403);
  }
  const type = body.type || (fromOutletId === 'toko-1' ? 'RESTOCK' : 'RETURN');

  if (useDb()) {
    try {
      const dbProds = await DbService.getProductsWithInventory();
      if (!dbProds) {
        return c.json({ success: false, error: 'Gagal membaca katalog produk dari database' }, 500);
      }
      const resolvedItems = rawItems.map((item) => {
        const prod = dbProds.find((p) => p.id === item.productId);
        if (!prod) {
          throw new DomainError(`Produk "${item.productId}" tidak dikenal`, 400);
        }
        return {
          productId: item.productId,
          productName: prod.name,
          qtyRequested: item.qtyRequested,
        };
      });

      const newTransfer = await DbService.executeCreateTransfer({
        id: generateId('MUT'),
        fromOutletId,
        toOutletId,
        type,
        courierName: body.courierName || null,
        notes: body.notes || (type === 'RESTOCK' ? 'Permintaan stok tambahan' : 'Retur / Relokasi stok cabang'),
        items: resolvedItems,
      });
      return c.json({ success: true, transfer: newTransfer });
    } catch (err) {
      if (err instanceof DomainError) return c.json({ success: false, error: err.message }, err.statusCode as any);
      return c.json({ success: false, error: 'Gagal membuat permintaan mutasi di database' }, 500);
    }
  }

  for (const item of rawItems) {
    if (!PRODUCTS.some((p) => p.id === item.productId)) {
      return c.json({ success: false, error: `Produk "${item.productId}" tidak dikenal` }, 400);
    }
  }

  const items = rawItems.map((item) => {
    const prod = PRODUCTS.find((p) => p.id === item.productId)!;
    return {
      productId: item.productId,
      productName: prod.name,
      qtyRequested: item.qtyRequested,
      qtyDispatched: 0,
      qtyReceived: 0,
    };
  });

  const newTransfer = {
    id: generateId('MUT'),
    fromOutletId,
    toOutletId,
    type,
    status: 'REQUESTED',
    courierName: body.courierName || null,
    dispatchedBy: null,
    receivedBy: null,
    notes: body.notes || (type === 'RESTOCK' ? 'Permintaan stok tambahan' : 'Retur / Relokasi stok cabang'),
    items,
    requestedAt: new Date().toISOString(),
  };

  TRANSFERS.unshift(newTransfer);

  return c.json({ success: true, transfer: newTransfer });
});

app.post('/transfers/:id/dispatch', requireAuth, requireRoles('OWNER', 'WAREHOUSE', 'BRANCH_STAFF'), async (c) => {
  const user = c.get('user') as SessionUser;
  const id = c.req.param('id') || '';
  const rawBody = await c.req.json().catch(() => ({}));
  const parsed = transferDispatchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ success: false, error: parsed.error.issues[0]?.message || 'Input kirim mutasi tidak valid' }, 400);
  }
  const body = parsed.data;

  if (useDb()) {
    try {
      const transfer = await DbService.executeDispatchTransfer({
        id,
        courierName: body.courierName,
        dispatchedBy: body.dispatchedBy || user.name || 'Petugas Gudang',
        allowedOutletId: user.role === 'OWNER' || user.outletId === 'ALL' ? 'ALL' : user.outletId,
        items: body.items,
      });
      return c.json({ success: true, transfer });
    } catch (err) {
      if (err instanceof DomainError) return c.json({ success: false, error: err.message }, err.statusCode as any);
      return c.json({ success: false, error: 'Gagal mengirim mutasi di database' }, 500);
    }
  }

  const transfer = TRANSFERS.find((t) => t.id === id);
  if (!transfer) return c.json({ error: 'Transfer not found' }, 404);
  if (!canAccessOutlet(user, transfer.fromOutletId)) {
    return c.json({ success: false, error: 'Forbidden: Hanya outlet pengirim atau Owner yang dapat mengirim barang' }, 403);
  }
  if (transfer.status !== 'REQUESTED') {
    return c.json({ success: false, error: 'Mutasi hanya dapat dikirim dari status REQUESTED' }, 400);
  }

  const shippedMap = new Map((body.items || []).map((it) => [it.productId, it.qtyDispatched]));
  const actorName = body.dispatchedBy || user.name || (transfer.fromOutletId === 'toko-1' ? 'Gudang Pusat Toko 1' : 'Staf Toko 2');

  // Pre-validate stock before mutating
  for (const item of transfer.items) {
    const inv = INVENTORY[item.productId];
    const dispatchQty = shippedMap.has(item.productId) ? shippedMap.get(item.productId)! : item.qtyRequested;
    const available = transfer.fromOutletId === 'toko-1' ? (inv?.t1Stock ?? 0) : (inv?.t2Stock ?? 0);
    if (dispatchQty <= 0 || available < dispatchQty) {
      return c.json({ success: false, error: `Stok sumber tidak mencukupi untuk "${item.productName || item.productId}"` }, 400);
    }
  }

  transfer.items.forEach((item: any) => {
    const inv = INVENTORY[item.productId];
    const dispatchQty = shippedMap.has(item.productId) ? shippedMap.get(item.productId)! : item.qtyRequested;
    if (inv) {
      if (transfer.fromOutletId === 'toko-1') {
        const before = inv.t1Stock;
        inv.t1Stock = roundQty3(before - dispatchQty);
        item.qtyDispatched = dispatchQty;
        recordMemoryStockMovement({
          outletId: transfer.fromOutletId,
          productId: item.productId,
          productName: item.productName || item.productId,
          beforeQty: before,
          deltaQty: -dispatchQty,
          afterQty: inv.t1Stock,
          source: 'TRANSFER_DISPATCH',
          referenceId: transfer.id,
          actorName,
          reason: `Kirim mutasi ke ${transfer.toOutletId}`,
        });
      } else {
        const before = inv.t2Stock;
        inv.t2Stock = roundQty3(before - dispatchQty);
        item.qtyDispatched = dispatchQty;
        recordMemoryStockMovement({
          outletId: transfer.fromOutletId,
          productId: item.productId,
          productName: item.productName || item.productId,
          beforeQty: before,
          deltaQty: -dispatchQty,
          afterQty: inv.t2Stock,
          source: 'TRANSFER_DISPATCH',
          referenceId: transfer.id,
          actorName,
          reason: `Kirim mutasi ke ${transfer.toOutletId}`,
        });
      }
    }
  });

  transfer.status = 'DISPATCHED';
  if (body.courierName) transfer.courierName = body.courierName;
  transfer.dispatchedBy = actorName;
  transfer.dispatchedAt = new Date().toISOString();

  return c.json({ success: true, transfer });
});

app.post('/transfers/:id/reject', requireAuth, requireRoles('OWNER', 'WAREHOUSE', 'BRANCH_STAFF'), async (c) => {
  const user = c.get('user') as SessionUser;
  const id = c.req.param('id') || '';
  const rawBody = await c.req.json().catch(() => null);
  const parsed = transferRejectSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ success: false, error: parsed.error.issues[0]?.message || 'Alasan penolakan mutasi wajib diisi' }, 400);
  }
  const { reason } = parsed.data;

  if (useDb()) {
    try {
      const transfer = await DbService.executeRejectTransfer({
        id,
        reason,
        rejectedBy: user.name || 'Petugas Gudang',
        allowedOutletId: user.role === 'OWNER' || user.outletId === 'ALL' ? 'ALL' : user.outletId,
      });
      return c.json({ success: true, transfer });
    } catch (err) {
      if (err instanceof DomainError) return c.json({ success: false, error: err.message }, err.statusCode as any);
      return c.json({ success: false, error: 'Gagal menolak mutasi di database' }, 500);
    }
  }

  const transfer = TRANSFERS.find((t) => t.id === id);
  if (!transfer) return c.json({ error: 'Transfer not found' }, 404);
  if (!canAccessOutlet(user, transfer.fromOutletId)) {
    return c.json({ success: false, error: 'Forbidden: Hanya outlet pengirim atau Owner yang dapat menolak mutasi' }, 403);
  }
  if (transfer.status !== 'REQUESTED') {
    return c.json({ success: false, error: 'Mutasi hanya dapat ditolak dari status REQUESTED' }, 400);
  }
  transfer.status = 'CANCELLED';
  transfer.notes = `${transfer.notes ? transfer.notes + ' | ' : ''}Ditolak (${user.name}): ${reason}`;
  return c.json({ success: true, transfer });
});

app.post('/transfers/:id/receive', requireAuth, requireRoles('OWNER', 'WAREHOUSE', 'BRANCH_STAFF'), async (c) => {
  const user = c.get('user') as SessionUser;
  const id = c.req.param('id') || '';
  const rawBody = await c.req.json().catch(() => ({}));
  const parsed = transferReceiveSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ success: false, error: parsed.error.issues[0]?.message || 'Input penerimaan mutasi tidak valid' }, 400);
  }
  const body = parsed.data;

  if (useDb()) {
    try {
      const transfer = await DbService.executeReceiveTransfer({
        id,
        receivedBy: body.receivedBy || user.name || 'Petugas Penerima',
        notes: body.notes,
        allowedOutletId: user.role === 'OWNER' || user.outletId === 'ALL' ? 'ALL' : user.outletId,
        items: body.items,
      });
      return c.json({ success: true, transfer });
    } catch (err) {
      if (err instanceof DomainError) return c.json({ success: false, error: err.message }, err.statusCode as any);
      return c.json({ success: false, error: 'Gagal konfirmasi penerimaan mutasi di database' }, 500);
    }
  }

  const transfer = TRANSFERS.find((t) => t.id === id);
  if (!transfer) return c.json({ error: 'Transfer not found' }, 404);
  if (!canAccessOutlet(user, transfer.toOutletId)) {
    return c.json({ success: false, error: 'Forbidden: Hanya outlet penerima atau Owner yang dapat konfirmasi penerimaan' }, 403);
  }
  if (transfer.status !== 'DISPATCHED') {
    return c.json({ success: false, error: 'Mutasi hanya dapat diterima dari status DISPATCHED' }, 400);
  }

  const recvMap = new Map((body.items || []).map((it) => [it.productId, it.qtyReceived]));
  const actorName = body.receivedBy || user.name || (transfer.toOutletId === 'toko-1' ? 'Kepala Gudang Toko 1' : 'Staf Toko 2');

  for (const item of transfer.items) {
    const dispatchedQty = item.qtyDispatched ?? item.qtyRequested;
    const receiveQty = recvMap.has(item.productId) ? recvMap.get(item.productId)! : dispatchedQty;
    if (receiveQty < 0 || receiveQty > dispatchedQty) {
      return c.json(
        { success: false, error: `Jumlah diterima (${receiveQty}) tidak boleh melebihi jumlah dikirim (${dispatchedQty})` },
        400
      );
    }
  }

  transfer.items.forEach((item: any) => {
    const dispatchedQty = item.qtyDispatched ?? item.qtyRequested;
    const receiveQty = recvMap.has(item.productId) ? recvMap.get(item.productId)! : dispatchedQty;
    const damagedQty = roundQty3(Math.max(0, dispatchedQty - receiveQty));

    const inv = INVENTORY[item.productId];
    if (inv && receiveQty > 0) {
      if (transfer.toOutletId === 'toko-1') {
        const before = inv.t1Stock;
        inv.t1Stock = roundQty3(before + receiveQty);
        recordMemoryStockMovement({
          outletId: transfer.toOutletId,
          productId: item.productId,
          productName: item.productName || item.productId,
          beforeQty: before,
          deltaQty: receiveQty,
          afterQty: inv.t1Stock,
          source: 'TRANSFER_RECEIVE',
          referenceId: transfer.id,
          actorName,
          reason: `Terima mutasi dari ${transfer.fromOutletId}`,
        });
      } else {
        const before = inv.t2Stock;
        inv.t2Stock = roundQty3(before + receiveQty);
        recordMemoryStockMovement({
          outletId: transfer.toOutletId,
          productId: item.productId,
          productName: item.productName || item.productId,
          beforeQty: before,
          deltaQty: receiveQty,
          afterQty: inv.t2Stock,
          source: 'TRANSFER_RECEIVE',
          referenceId: transfer.id,
          actorName,
          reason: `Terima mutasi dari ${transfer.fromOutletId}`,
        });
      }
    }

    if (damagedQty > 0) {
      recordMemoryStockMovement({
        outletId: transfer.toOutletId,
        productId: item.productId,
        productName: item.productName || item.productId,
        beforeQty: 0,
        deltaQty: -damagedQty,
        afterQty: 0,
        source: 'DAMAGED_LOSS',
        referenceId: transfer.id,
        actorName,
        reason: body.notes || 'Selisih barang rusak saat pengiriman mutasi',
      });
      AUDIT_LOGS.unshift({
        id: `AUD-${randomUUID()}`,
        actorId: user.id,
        actorName,
        action: 'TRANSFER_DAMAGED_LOSS',
        entityType: 'stock_transfer',
        entityId: transfer.id,
        oldValue: { productId: item.productId, qtyDispatched: dispatchedQty },
        newValue: { productId: item.productId, qtyReceived: receiveQty, qtyDamaged: damagedQty },
        reason: body.notes || 'Selisih barang rusak saat pengiriman mutasi',
        createdAt: new Date().toISOString(),
      });
    }

    item.qtyReceived = receiveQty;
    item.qtyDamaged = damagedQty;
  });

  transfer.status = 'RECEIVED';
  transfer.receivedBy = actorName;
  transfer.receivedAt = new Date().toISOString();
  if (body.notes) {
    transfer.notes = `${transfer.notes ? transfer.notes + ' | ' : ''}${body.notes}`;
  }

  return c.json({ success: true, transfer });
});

// 6. Online Customer Orders (Model B - Public Web Store)
let ONLINE_ORDERS: any[] = [
  {
    id: 'ONL-20261119-001',
    outletId: 'toko-1',
    customerName: 'Aisyah Putri',
    customerPhone: '081234567890',
    fulfillmentType: 'DELIVERY',
    deliveryAddress: 'Jl. Pemuda No. 88, Cirebon',
    status: 'PENDING',
    totalAmount: 112500,
    notes: 'Mohon diantar sebelum sore',
    items: [
      { productId: 'p-1', productName: 'Beras Pandan Wangi 5kg', qty: 1, unitPrice: 76000, subtotal: 76000 },
      { productId: 'p-2', productName: 'Minyak Goreng Sawit 2L', qty: 1, unitPrice: 36500, subtotal: 36500 },
    ],
    createdAt: new Date(Date.now() - 3600000).toISOString(),
    updatedAt: new Date(Date.now() - 3600000).toISOString(),
  },
  {
    id: 'ONL-20261119-002',
    outletId: 'toko-2',
    customerName: 'Hendra Gunawan',
    customerPhone: '081988776655',
    fulfillmentType: 'PICKUP',
    deliveryAddress: null,
    status: 'PROCESSING',
    totalAmount: 34000,
    notes: 'Akan diambil setelah jam kantor',
    items: [
      { productId: 'p-3', productName: 'Gula Pasir Kristal 1kg', qty: 1, unitPrice: 17500, subtotal: 17500 },
      { productId: 'p-5', productName: 'Kopi Kapal Api Spesial 165g', qty: 1, unitPrice: 16500, subtotal: 16500 },
    ],
    createdAt: new Date(Date.now() - 7200000).toISOString(),
    updatedAt: new Date(Date.now() - 3600000).toISOString(),
  },
];

const normalizePhone = (raw: string) => {
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('62')) return `0${digits.slice(2)}`;
  return digits;
};

const maskCustomerName = (name: string): string => {
  return name
    .trim()
    .split(/\s+/)
    .map((part) => (part.length <= 1 ? part : `${part[0]}${'*'.repeat(Math.min(part.length - 1, 3))}`))
    .join(' ');
};

// Public customer order lookup by phone — omits PII (deliveryAddress, customerPhone, notes)
app.get('/online-orders/customer-lookup', async (c) => {
  const phone = c.req.query('phone')?.trim() || '';
  const queryNorm = normalizePhone(phone);
  if (queryNorm.length < 10) {
    return c.json(
      { success: false, error: 'Masukkan nomor WhatsApp lengkap (minimal 10 digit) untuk melacak pesanan' },
      400
    );
  }

  const source = useDb() ? await DbService.getOnlineOrders('ALL').catch(() => null) : ONLINE_ORDERS;
  if (!source) {
    return c.json({ success: false, error: 'Gagal memuat riwayat pesanan dari database' }, 500);
  }

  const results = source
    .filter((o) => {
      const orderNorm = normalizePhone(o.customerPhone || '');
      return orderNorm.length >= 10 && orderNorm === queryNorm;
    })
    .map((o) => ({
      id: o.id,
      outletId: o.outletId,
      customerName: maskCustomerName(o.customerName || 'Pelanggan'),
      customerPhone: '',
      fulfillmentType: o.fulfillmentType,
      deliveryAddress: null,
      status: o.status,
      subtotal: o.subtotal,
      deliveryFee: o.deliveryFee,
      totalAmount: o.totalAmount,
      items: o.items,
      createdAt: o.createdAt,
    }));

  return c.json(results);
});

app.get('/online-orders', requireAuth, requireStaff, async (c) => {
  const user = c.get('user') as SessionUser;
  const outletId = c.req.query('outletId');
  const status = c.req.query('status');
  const phone = c.req.query('phone');

  if (outletId && outletId !== 'ALL' && !canAccessOutlet(user, outletId)) {
    return c.json({ success: false, error: 'Forbidden: Tidak memiliki akses ke pesanan outlet ini' }, 403);
  }

  const effectiveOutlet =
    user.role !== 'OWNER' && user.outletId !== 'ALL' ? user.outletId : outletId || 'ALL';

  let results = useDb()
    ? await DbService.getOnlineOrders(effectiveOutlet).catch(() => null)
    : [...ONLINE_ORDERS];
  if (!results) {
    return c.json({ success: false, error: 'Gagal memuat pesanan online dari database' }, 500);
  }

  if (!useDb() && effectiveOutlet !== 'ALL') {
    results = results.filter((o) => o.outletId === effectiveOutlet);
  }
  if (status && status !== 'ALL') {
    results = results.filter((o) => o.status === status);
  }
  if (phone && phone.trim()) {
    const queryNorm = normalizePhone(phone.trim());
    results = results.filter((o) => {
      const orderNorm = normalizePhone(o.customerPhone || '');
      return queryNorm.length > 0 && (orderNorm.includes(queryNorm) || queryNorm.includes(orderNorm));
    });
  }
  return c.json(results);
});

app.get('/online-orders/pending-count', requireAuth, requireStaff, async (c) => {
  const user = c.get('user') as SessionUser;
  const outletId = c.req.query('outletId');
  if (outletId && outletId !== 'ALL' && !canAccessOutlet(user, outletId)) {
    return c.json({ success: false, error: 'Forbidden: Tidak memiliki akses ke outlet ini' }, 403);
  }

  const effectiveOutlet =
    user.role !== 'OWNER' && user.outletId !== 'ALL' ? user.outletId : outletId || 'ALL';

  const source = useDb()
    ? await DbService.getOnlineOrders(effectiveOutlet).catch(() => null)
    : ONLINE_ORDERS;
  if (!source) {
    return c.json({ success: false, error: 'Gagal memuat jumlah pesanan pending' }, 500);
  }

  let pending = source.filter((o) => o.status === 'PENDING');
  if (!useDb() && effectiveOutlet !== 'ALL') {
    pending = pending.filter((o) => o.outletId === effectiveOutlet);
  }
  const latest = pending[0]
    ? {
        id: pending[0].id,
        outletId: pending[0].outletId,
        customerName: pending[0].customerName,
        totalAmount: pending[0].totalAmount,
        fulfillmentType: pending[0].fulfillmentType,
        createdAt: pending[0].createdAt,
      }
    : null;

  return c.json({
    pendingCount: pending.length,
    latestOrder: latest,
  });
});

app.get('/online-orders/my', requireAuth, async (c) => {
  const user = c.get('user') as SessionUser;
  const outs = useDb() ? (await DbService.getOutlets()) || OUTLETS : OUTLETS;
  const prof = useDb() ? await DbService.getCustomerProfile(user.id) : CUSTOMER_PROFILES.get(user.id);
  const myPhoneNorm = normalizePhone(prof?.whatsapp || '');

  const source = useDb() ? await DbService.getOnlineOrders('ALL').catch(() => null) : ONLINE_ORDERS;
  if (!source) {
    return c.json({ success: false, error: 'Gagal memuat riwayat pesanan Anda' }, 500);
  }

  const mine = source
    .filter((o: any) => {
      if (o.customerId && o.customerId === user.id) return true;
      const ordPhone = normalizePhone(o.customerPhone || '');
      return myPhoneNorm.length >= 6 && ordPhone === myPhoneNorm;
    })
    .map((o: any) => {
      const out = outs.find((x) => x.id === o.outletId) || outs[0];
      return {
        ...o,
        orderNumber: o.orderNumber || formatSmbOrderNumber(o.id),
        officialWhatsapp: out?.officialWhatsapp || '6281122334401',
        whatsappUrl: buildWaOrderUrl(out?.officialWhatsapp, o, out?.name || 'Toko'),
      };
    });

  return c.json(mine);
});

app.get('/online-orders/:id/reorder', async (c) => {
  const id = c.req.param('id');
  const sessionUser = getSessionUser(c);
  let order: any;
  let dbProducts: Awaited<ReturnType<typeof DbService.getProductsWithInventory>> = null;
  let targetOutlet: any;

  if (useDb()) {
    try {
      const [dbOrder, prods, outs] = await Promise.all([
        DbService.getOnlineOrderById(id),
        DbService.getProductsWithInventory(),
        DbService.getOutlets(),
      ]);
      if (!prods || !outs) {
        return c.json({ success: false, error: 'Gagal memuat data katalog/outlet dari database' }, 500);
      }
      if (!dbOrder) {
        return c.json({ success: false, error: 'Pesanan tidak ditemukan' }, 404);
      }
      order = dbOrder;
      dbProducts = prods;
      targetOutlet = outs.find((o) => o.id === order.outletId) || outs[0];
    } catch {
      return c.json({ success: false, error: 'Gagal memvalidasi ulang pesanan dari database' }, 500);
    }
  } else {
    order = ONLINE_ORDERS.find((o) => o.id === id);
    if (!order) {
      return c.json({ success: false, error: 'Pesanan tidak ditemukan' }, 404);
    }
    targetOutlet = OUTLETS.find((o) => o.id === order.outletId) || OUTLETS[0];
  }

  if (!targetOutlet) {
    return c.json({ success: false, error: 'Outlet pesanan tidak ditemukan' }, 404);
  }
  const resolvedOutlet = targetOutlet;
  const warnings: string[] = [];
  let subtotalEstimate = 0;

  const validatedItems = (order.items || []).map((item: any) => {
    const dbProd = dbProducts?.find((p) => p.id === item.productId);
    const prod = useDb() ? dbProd : PRODUCTS.find((p) => p.id === item.productId);
    const inv = INVENTORY[item.productId];
    const availableQty = dbProd
      ? order.outletId === 'toko-1'
        ? dbProd.t1Stock
        : dbProd.t2Stock
      : order.outletId === 'toko-1'
        ? (inv?.t1Stock ?? 0)
        : (inv?.t2Stock ?? 0);
    const currentUnitPrice = prod?.sellingPrice ?? item.unitPrice ?? 0;
    const priceChanged = currentUnitPrice !== item.unitPrice;
    const outOfStock = availableQty <= 0;
    const adjustedQty = Math.min(item.qty, availableQty);
    subtotalEstimate += Math.round(adjustedQty * currentUnitPrice);

    if (outOfStock) {
      warnings.push(`Stok "${item.productName}" sedang habis di ${resolvedOutlet.name}.`);
    } else if (adjustedQty < item.qty) {
      warnings.push(`Stok "${item.productName}" hanya tersisa ${availableQty} (diminta ${item.qty}).`);
    }
    if (priceChanged && !outOfStock) {
      warnings.push(`Harga "${item.productName}" diperbarui menjadi Rp ${currentUnitPrice.toLocaleString('id-ID')}.`);
    }

    return {
      productId: item.productId,
      productName: prod?.name || item.productName,
      requestedQty: item.qty,
      availableQty,
      adjustedQty,
      previousUnitPrice: item.unitPrice,
      currentUnitPrice,
      priceChanged,
      outOfStock,
      unit: prod?.unit || 'PCS',
      image: prod?.image || '',
      outletId: resolvedOutlet.id,
      outletName: resolvedOutlet.name,
    };
  });

  // Validate delivery radius & shipping fee cleanly for reorder
  let roadDistanceKm: number | null = order.roadDistanceKm ?? null;
  const savedProf = sessionUser
    ? useDb()
      ? await DbService.getCustomerProfile(sessionUser.id)
      : CUSTOMER_PROFILES.get(sessionUser.id)
    : null;
  const lat = order.latitude ?? savedProf?.latitude ?? null;
  const lng = order.longitude ?? savedProf?.longitude ?? null;
  if (typeof lat === 'number' && typeof lng === 'number') {
    const dist = await computeRoadDistanceKm(
      { latitude: lat, longitude: lng },
      { latitude: resolvedOutlet.latitude ?? -6.72, longitude: resolvedOutlet.longitude ?? 108.55 }
    );
    roadDistanceKm = dist.distanceKm;
  }
  const maxRadius = resolvedOutlet.maxDeliveryRadiusKm ?? 5;
  const deliveryEligible =
    order.fulfillmentType === 'PICKUP'
      ? true
      : roadDistanceKm !== null
        ? evaluateDeliveryEligibility(roadDistanceKm, maxRadius)
        : false;
  if (order.fulfillmentType === 'DELIVERY' && roadDistanceKm !== null && !deliveryEligible) {
    warnings.push(`Lokasi (${roadDistanceKm} km) di luar radius delivery ${maxRadius} km. Dialihkan ke Pick-up.`);
  }
  const deliveryFeeEstimate =
    order.fulfillmentType === 'DELIVERY' && deliveryEligible && subtotalEstimate >= 30000
      ? subtotalEstimate < 50000
        ? 5000
        : 0
      : 0;

  return c.json({
    success: true,
    orderId: order.id,
    outletId: resolvedOutlet.id,
    outletName: resolvedOutlet.name,
    fulfillmentType: order.fulfillmentType,
    roadDistanceKm,
    deliveryEligible,
    subtotalEstimate,
    deliveryFeeEstimate,
    items: validatedItems,
    warnings,
  });
});

const ONLINE_ORDER_MAX_ATTEMPTS = 15;
const ONLINE_ORDER_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

app.post('/online-orders', requireAuth, async (c) => {
  const user = c.get('user') as SessionUser;
  const clientIp =
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
    c.req.header('x-real-ip') ||
    'unknown';
  const rateCheck = checkRateLimit(
    `online-order:${clientIp}`,
    ONLINE_ORDER_MAX_ATTEMPTS,
    ONLINE_ORDER_WINDOW_MS,
    true
  );
  if (!rateCheck.allowed) {
    c.header('Retry-After', String(rateCheck.retryAfterSeconds));
    return c.json(
      {
        success: false,
        error: 'Terlalu banyak permintaan pesanan dalam waktu singkat. Silakan coba beberapa menit lagi.',
      },
      429
    );
  }

  const rawBody = await c.req.json().catch(() => null);
  const parsed = onlineOrderSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ success: false, error: parsed.error.issues[0]?.message || 'Input pesanan online tidak valid' }, 400);
  }
  const body = parsed.data;
  const outletId = body.outletId || 'toko-1';
  const rawItems = body.items;
  const idempotencyKey =
    c.req.header('idempotency-key')?.trim() ||
    (typeof rawBody?.idempotencyKey === 'string' ? rawBody.idempotencyKey.trim() : '');

  if (useDb()) {
    try {
      const [dbOutlets, dbProds] = await Promise.all([
        DbService.getOutlets(),
        DbService.getProductsWithInventory(),
      ]);
      if (!dbOutlets || !dbProds) {
        return c.json({ success: false, error: 'Gagal memuat master outlet/produk dari database' }, 500);
      }
      const targetOutlet = dbOutlets.find((o) => o.id === outletId);
      if (!targetOutlet) {
        return c.json({ success: false, error: 'Outlet tidak valid' }, 400);
      }

      let subtotalAmount = 0;
      const processedItems = rawItems.map((item) => {
        const prod = dbProds.find((p) => p.id === item.productId);
        if (!prod) {
          throw new DomainError(`Produk "${item.productId}" tidak dikenal`, 400);
        }
        const resolved = resolveProductLineItem(prod, item);
        const available = outletId === 'toko-1' ? prod.t1Stock : prod.t2Stock;
        if (available < resolved.baseQtyDeducted) {
          throw new DomainError(
            `Stok "${prod.name}" tidak mencukupi di ${targetOutlet.name}. Tersedia: ${available}, Diminta: ${resolved.baseQtyDeducted}`,
            400
          );
        }
        subtotalAmount += resolved.subtotal;
        return resolved;
      });

      const fulfillmentType = body.fulfillmentType || 'PICKUP';
      let roadDistanceKm: number | null = null;
      const savedProf = await DbService.getCustomerProfile(user.id);
      const custLat = typeof body.latitude === 'number' ? body.latitude : savedProf?.latitude ?? null;
      const custLng = typeof body.longitude === 'number' ? body.longitude : savedProf?.longitude ?? null;

      if (typeof custLat === 'number' && typeof custLng === 'number') {
        const dist = await computeRoadDistanceKm(
          { latitude: custLat, longitude: custLng },
          { latitude: targetOutlet.latitude ?? -6.72, longitude: targetOutlet.longitude ?? 108.55 }
        );
        roadDistanceKm = dist.distanceKm;
      }

      if (fulfillmentType === 'DELIVERY') {
        const maxRadius = targetOutlet.maxDeliveryRadiusKm ?? 5;
        if (roadDistanceKm === null) {
          return c.json(
            {
              success: false,
              error: 'Pin lokasi / koordinat pelanggan wajib diisi untuk layanan delivery agar sistem memverifikasi radius maksimal 5 km.',
            },
            400
          );
        }
        if (!evaluateDeliveryEligibility(roadDistanceKm, maxRadius)) {
          return c.json(
            {
              success: false,
              roadDistanceKm,
              maxRadiusKm: maxRadius,
              error: `Jarak jalan raya (${roadDistanceKm.toFixed(2)} km) melebihi batas delivery ${maxRadius} km. Silakan pilih opsi Ambil di Toko (Pick-up).`,
            },
            400
          );
        }
      }

      if (fulfillmentType === 'DELIVERY' && subtotalAmount < 30000) {
        return c.json(
          {
            success: false,
            error: 'Layanan delivery memerlukan subtotal belanja minimal Rp30.000. Silakan tambah item atau pilih opsi Ambil di Toko (Pickup).',
          },
          400
        );
      }

      const deliveryFee = fulfillmentType === 'DELIVERY' ? (subtotalAmount < 50000 ? 5000 : 0) : 0;
      const totalAmount = subtotalAmount + deliveryFee;

      const result = await DbService.executeCreateOnlineOrder({
        id: generateId('ONL'),
        outletId,
        outletName: targetOutlet.name,
        customerName: body.customerName || savedProf?.name || user.name || 'Pelanggan Online',
        customerPhone: body.customerPhone || savedProf?.whatsapp || '-',
        fulfillmentType,
        deliveryAddress: body.deliveryAddress || savedProf?.address || null,
        subtotal: subtotalAmount,
        deliveryFee,
        totalAmount,
        notes: body.notes || '',
        idempotencyKey: idempotencyKey ? `online:${idempotencyKey}` : undefined,
        items: processedItems,
      });
      if (result.response?.order) {
        result.response.order.roadDistanceKm = roadDistanceKm;
        result.response.order.customerId = user.id;
        result.response.order.officialWhatsapp = targetOutlet.officialWhatsapp || '6281122334401';
        result.response.order.whatsappUrl = buildWaOrderUrl(
          targetOutlet.officialWhatsapp,
          result.response.order,
          targetOutlet.name
        );
      }
      return c.json(result.response, result.statusCode as any);
    } catch (err) {
      if (err instanceof DomainError) return c.json({ success: false, error: err.message }, err.statusCode as any);
      return c.json({ success: false, error: 'Gagal menyimpan pesanan online ke database' }, 500);
    }
  }

  const targetOutlet = OUTLETS.find((o) => o.id === outletId);
  if (!targetOutlet) {
    return c.json({ success: false, error: 'Outlet tidak valid' }, 400);
  }

  let subtotalAmount = 0;
  let processedItems: Array<ReturnType<typeof resolveProductLineItem>>;
  try {
    processedItems = rawItems.map((item) => {
      const prod = PRODUCTS.find((p) => p.id === item.productId);
      if (!prod) {
        throw new DomainError(`Produk "${item.productId}" tidak dikenal`, 400);
      }
      const resolved = resolveProductLineItem(prod, item);
      const inv = INVENTORY[item.productId];
      const available = outletId === 'toko-1' ? (inv?.t1Stock ?? 0) : (inv?.t2Stock ?? 0);
      if (available < resolved.baseQtyDeducted) {
        throw new DomainError(
          `Stok "${prod.name}" tidak mencukupi di ${targetOutlet.name}. Tersedia: ${available}, Diminta: ${resolved.baseQtyDeducted}`,
          400
        );
      }
      subtotalAmount += resolved.subtotal;
      return resolved;
    });
  } catch (err) {
    if (err instanceof DomainError) return c.json({ success: false, error: err.message }, err.statusCode as any);
    return c.json({ success: false, error: 'Item pesanan online tidak valid' }, 400);
  }

  const fulfillmentType = body.fulfillmentType || 'PICKUP';
  let roadDistanceKm: number | null = null;
  const savedProf = CUSTOMER_PROFILES.get(user.id);
  const custLat = typeof body.latitude === 'number' ? body.latitude : savedProf?.latitude ?? null;
  const custLng = typeof body.longitude === 'number' ? body.longitude : savedProf?.longitude ?? null;

  if (typeof custLat === 'number' && typeof custLng === 'number') {
    const dist = await computeRoadDistanceKm(
      { latitude: custLat, longitude: custLng },
      { latitude: targetOutlet.latitude ?? -6.72, longitude: targetOutlet.longitude ?? 108.55 }
    );
    roadDistanceKm = dist.distanceKm;
  }

  if (fulfillmentType === 'DELIVERY') {
    const maxRadius = targetOutlet.maxDeliveryRadiusKm ?? 5;
    if (roadDistanceKm === null) {
      return c.json(
        {
          success: false,
          error: 'Pin lokasi / koordinat pelanggan wajib diisi untuk layanan delivery agar sistem memverifikasi radius maksimal 5 km.',
        },
        400
      );
    }
    if (!evaluateDeliveryEligibility(roadDistanceKm, maxRadius)) {
      return c.json(
        {
          success: false,
          roadDistanceKm,
          maxRadiusKm: maxRadius,
          error: `Jarak jalan raya (${roadDistanceKm.toFixed(2)} km) melebihi batas delivery ${maxRadius} km. Silakan pilih opsi Ambil di Toko (Pick-up).`,
        },
        400
      );
    }
  }

  // Proposal Rules: F-16 & F-17 (Minimum Belanja Rp30.000 & Ongkir Rp5.000 / Gratis)
  if (fulfillmentType === 'DELIVERY') {
    if (subtotalAmount < 30000) {
      return c.json(
        {
          success: false,
          error: 'Layanan delivery memerlukan subtotal belanja minimal Rp30.000. Silakan tambah item atau pilih opsi Ambil di Toko (Pickup).',
        },
        400
      );
    }
  }

  const deliveryFee = fulfillmentType === 'DELIVERY' ? (subtotalAmount < 50000 ? 5000 : 0) : 0;
  const totalAmount = subtotalAmount + deliveryFee;

  if (idempotencyKey && !useDb()) {
    const cached = IN_MEMORY_IDEMPOTENCY.get(`online:${idempotencyKey}`);
    if (cached) {
      return c.json(cached.response, cached.statusCode as any);
    }
  }

  const onlId = generateId('ONL');
  const orderNumber = formatSmbOrderNumber(onlId);
  const newOrder: any = {
    id: onlId,
    orderNumber,
    outletId,
    customerId: user.id,
    customerName: body.customerName || savedProf?.name || user.name || 'Pelanggan Online',
    customerPhone: body.customerPhone || savedProf?.whatsapp || '-',
    fulfillmentType,
    deliveryAddress: body.deliveryAddress || savedProf?.address || null,
    latitude: custLat,
    longitude: custLng,
    roadDistanceKm,
    status: 'PENDING',
    subtotal: subtotalAmount,
    deliveryFee,
    totalAmount,
    notes: body.notes || '',
    officialWhatsapp: targetOutlet.officialWhatsapp || '6281122334401',
    items: processedItems,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  newOrder.whatsappUrl = buildWaOrderUrl(targetOutlet.officialWhatsapp, newOrder, targetOutlet.name);

  ONLINE_ORDERS.unshift(newOrder);

  const responsePayload = { success: true, order: newOrder };
  if (idempotencyKey) {
    IN_MEMORY_IDEMPOTENCY.set(`online:${idempotencyKey}`, { statusCode: 200, response: responsePayload });
  }

  return c.json(responsePayload);
});

app.patch('/online-orders/:id/status', requireAuth, requireRoles('OWNER', 'CASHIER', 'WAREHOUSE', 'BRANCH_STAFF'), async (c) => {
  const user = c.get('user') as SessionUser;
  const id = c.req.param('id') || '';
  const rawBody = await c.req.json().catch(() => null);
  const parsed = onlineOrderStatusSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ success: false, error: 'Status pesanan tidak valid' }, 400);
  }
  const newStatus = parsed.data.status;

  if (useDb()) {
    try {
      const updated = await DbService.executeUpdateOnlineOrderStatus({
        id,
        newStatus,
        allowedOutletId: user.role === 'OWNER' || user.outletId === 'ALL' ? 'ALL' : user.outletId,
        actorName: user.name,
      });
      return c.json({ success: true, order: updated });
    } catch (err) {
      if (err instanceof DomainError) return c.json({ success: false, error: err.message }, err.statusCode as any);
      return c.json({ success: false, error: 'Gagal memperbarui status pesanan online di database' }, 500);
    }
  }

  const order = ONLINE_ORDERS.find((o) => o.id === id);
  if (!order) {
    return c.json({ success: false, error: 'Pesanan online tidak ditemukan' }, 404);
  }
  if (!canAccessOutlet(user, order.outletId)) {
    return c.json({ success: false, error: 'Forbidden: Tidak memiliki akses mengubah pesanan outlet ini' }, 403);
  }

  const previousStatus = order.status;
  // Tiket 12: Alur lama potong stok saat PROCESSING & rollback CANCELLED dihapus; stok hanya dipotong saat transaksi dilunasi di POS.

  order.status = newStatus;
  order.updatedAt = new Date().toISOString();

  AUDIT_LOGS.unshift({
    id: `AUD-${randomUUID()}`,
    actorId: user.id,
    actorName: user.name || 'Admin',
    action: 'ONLINE_ORDER_STATUS_CHANGE',
    entityType: 'online_order',
    entityId: order.id,
    oldValue: { status: previousStatus },
    newValue: { status: newStatus },
    reason: `Perubahan status pesanan online (${previousStatus} -> ${newStatus})`,
    createdAt: order.updatedAt,
  });

  return c.json({ success: true, order });
});

// 7. Analytics & Performance Dashboard
app.get('/analytics/dashboard', requireAuth, requireStaff, async (c) => {
  let dbProds: Awaited<ReturnType<typeof DbService.getProductsWithInventory>> = null;
  let ordersSource = ORDERS;
  let onlineSource = ONLINE_ORDERS;
  let transfersSource = TRANSFERS;

  if (useDb()) {
    try {
      const [pRows, oRows, onlRows, trRows] = await Promise.all([
        DbService.getProductsWithInventory(),
        DbService.getOrders('ALL'),
        DbService.getOnlineOrders('ALL'),
        DbService.getTransfers(),
      ]);
      if (!pRows) return c.json({ success: false, error: 'Gagal memuat analitik dari database' }, 500);
      dbProds = pRows;
      ordersSource = oRows;
      onlineSource = onlRows;
      transfersSource = trRows;
    } catch {
      return c.json({ success: false, error: 'Gagal memuat analitik dari database' }, 500);
    }
  }

  // Base Inventory Calculations
  const totalToko1Stock = dbProds
    ? dbProds.reduce((acc, p) => acc + p.t1Stock, 0)
    : Object.values(INVENTORY).reduce((acc, curr) => acc + curr.t1Stock, 0);
  const totalToko2Stock = dbProds
    ? dbProds.reduce((acc, p) => acc + p.t2Stock, 0)
    : Object.values(INVENTORY).reduce((acc, curr) => acc + curr.t2Stock, 0);
  const lowStockToko2Count = dbProds
    ? dbProds.filter((p) => p.t2Stock <= p.minAlert).length
    : Object.values(INVENTORY).filter((curr) => curr.t2Stock <= curr.minAlert).length;
  const lowStockToko1Count = dbProds
    ? dbProds.filter((p) => p.t1Stock <= p.minAlert).length
    : Object.values(INVENTORY).filter((curr) => curr.t1Stock <= curr.minAlert).length;

  // Stock Valuation Calculation (Based on Cost & Selling Price)
  const toko1Valuation = dbProds
    ? dbProds.reduce((acc, p) => acc + p.t1Stock * p.costPrice, 0)
    : PRODUCTS.reduce((acc, p) => acc + (INVENTORY[p.id]?.t1Stock || 0) * p.costPrice, 0);

  const toko2Valuation = dbProds
    ? dbProds.reduce((acc, p) => acc + p.t2Stock * p.costPrice, 0)
    : PRODUCTS.reduce((acc, p) => acc + (INVENTORY[p.id]?.t2Stock || 0) * p.costPrice, 0);

  // Transfer Metrics
  const pendingTransfersCount = transfersSource.filter((t) => t.status === 'REQUESTED').length;
  const inTransitTransfersCount = transfersSource.filter((t) => t.status === 'DISPATCHED').length;
  const pendingOnlineOrdersCount = onlineSource.filter((o) => o.status === 'PENDING').length;

  // Segmented Orders & Revenues (exclude VOIDED POS orders, match reportsHelper realized online revenue)
  const activePosOrders = ordersSource.filter((o) => o.status !== 'VOIDED');
  const activeOnlineOrders = onlineSource.filter(
    (o) => o.status === 'COMPLETED' || o.status === 'READY' || o.status === 'PROCESSING'
  );
  const toko1PosOrders = activePosOrders.filter((o) => o.outletId === 'toko-1');
  const toko2PosOrders = activePosOrders.filter((o) => o.outletId === 'toko-2');
  const toko1OnlineOrders = activeOnlineOrders.filter((o) => o.outletId === 'toko-1');
  const toko2OnlineOrders = activeOnlineOrders.filter((o) => o.outletId === 'toko-2');

  const toko1PosRevenue = toko1PosOrders.reduce((acc, o) => acc + o.totalAmount, 0);
  const toko2PosRevenue = toko2PosOrders.reduce((acc, o) => acc + o.totalAmount, 0);
  const toko1OnlineRevenue = toko1OnlineOrders.reduce((acc, o) => acc + o.totalAmount, 0);
  const toko2OnlineRevenue = toko2OnlineOrders.reduce((acc, o) => acc + o.totalAmount, 0);

  const toko1TotalRevenue = toko1PosRevenue + toko1OnlineRevenue;
  const toko2TotalRevenue = toko2PosRevenue + toko2OnlineRevenue;

  const posRevenue = activePosOrders.reduce((acc, o) => acc + o.totalAmount, 0);
  const onlineRevenue = activeOnlineOrders.reduce((acc, o) => acc + o.totalAmount, 0);
  const todayRevenue = posRevenue + onlineRevenue;
  const salesTrend = buildSalesTrend7Days(ordersSource, onlineSource, 'ALL');

  // Cache-Control for High Speed & Cold Start Mitigation
  c.header('Cache-Control', 's-maxage=5, stale-while-revalidate=30');

  return c.json({
    kpis: {
      totalProducts: dbProds ? dbProds.length : PRODUCTS.length,
      totalToko1Stock,
      totalToko2Stock,
      lowStockToko2Count,
      lowStockToko1Count,
      pendingTransfersCount,
      inTransitTransfersCount,
      pendingOnlineOrdersCount,
      totalOrdersToday: ordersSource.length + onlineSource.length,
      posOrdersToday: ordersSource.length,
      onlineOrdersToday: onlineSource.length,
      posRevenue,
      onlineRevenue,
      todayRevenue,
      // Store Specific Breakdown
      toko1: {
        name: 'Toko 1 (Pusat & Gudang)',
        totalStock: totalToko1Stock,
        stockValuation: toko1Valuation,
        posRevenue: toko1PosRevenue,
        onlineRevenue: toko1OnlineRevenue,
        totalRevenue: toko1TotalRevenue,
        ordersCount: toko1PosOrders.length + toko1OnlineOrders.length,
        pendingDispatchToToko2: transfersSource.filter((t) => t.fromOutletId === 'toko-1' && t.status === 'REQUESTED').length,
        inboundReturns: transfersSource.filter((t) => t.toOutletId === 'toko-1' && t.status === 'DISPATCHED').length,
      },
      toko2: {
        name: 'Toko 2 (Cabang Satelit)',
        totalStock: totalToko2Stock,
        stockValuation: toko2Valuation,
        posRevenue: toko2PosRevenue,
        onlineRevenue: toko2OnlineRevenue,
        totalRevenue: toko2TotalRevenue,
        ordersCount: toko2PosOrders.length + toko2OnlineOrders.length,
        criticalStockCount: lowStockToko2Count,
        inTransitFromPusat: transfersSource.filter((t) => t.toOutletId === 'toko-2' && t.status === 'DISPATCHED').length,
        pendingRestockRequests: transfersSource.filter((t) => t.toOutletId === 'toko-2' && t.status === 'REQUESTED').length,
      },
    },
    salesTrend,
    recentOrders: ordersSource.slice(0, 5),
    recentOnlineOrders: onlineSource.slice(0, 5),
    toko1RecentOrders: toko1PosOrders.slice(0, 5),
    toko2RecentOrders: toko2PosOrders.slice(0, 5),
  });
});

// 8. Financial Report & Profit/Loss Analysis (Single source of truth)
async function buildReportFromSource(filters: FinancialReportFilters) {
  if (useDb()) {
    const [oRows, onlRows, pRows] = await Promise.all([
      DbService.getOrders('ALL'),
      DbService.getOnlineOrders('ALL'),
      DbService.getProductsWithInventory(),
    ]);
    if (!pRows) {
      throw new Error('Gagal memuat master produk dari database');
    }
    return buildFinancialReport(oRows, onlRows, pRows, filters);
  }
  return buildFinancialReport(ORDERS, ONLINE_ORDERS, PRODUCTS, filters);
}

function extractReportFilters(c: any, user: SessionUser): { ok: true; filters: FinancialReportFilters } | { ok: false } {
  const requestedOutlet = c.req.query('outletId');
  const outletId = requestedOutlet || (user.role === 'OWNER' || user.outletId === 'ALL' ? 'ALL' : user.outletId);
  if (!canAccessOutlet(user, outletId)) {
    return { ok: false };
  }
  return {
    ok: true,
    filters: {
      outletId,
      startDate: c.req.query('startDate') || undefined,
      endDate: c.req.query('endDate') || undefined,
      paymentMethod: c.req.query('paymentMethod') || undefined,
    },
  };
}

app.get('/reports/financial', requireAuth, requireStaff, async (c) => {
  const user = c.get('user') as SessionUser;
  const parsed = extractReportFilters(c, user);
  if (!parsed.ok) {
    return c.json({ success: false, error: 'Forbidden: Tidak memiliki akses ke laporan outlet ini' }, 403);
  }
  try {
    return c.json(await buildReportFromSource(parsed.filters));
  } catch {
    return c.json({ success: false, error: 'Gagal memuat laporan keuangan dari database' }, 500);
  }
});

app.get('/analytics/financial-report', requireAuth, requireStaff, async (c) => {
  const user = c.get('user') as SessionUser;
  const parsed = extractReportFilters(c, user);
  if (!parsed.ok) {
    return c.json({ success: false, error: 'Forbidden: Tidak memiliki akses ke laporan outlet ini' }, 403);
  }
  try {
    return c.json(await buildReportFromSource(parsed.filters));
  } catch {
    return c.json({ success: false, error: 'Gagal memuat laporan keuangan dari database' }, 500);
  }
});

async function handleFinancialCsvExport(c: any) {
  const user = c.get('user') as SessionUser;
  const parsed = extractReportFilters(c, user);
  if (!parsed.ok) {
    return c.json({ success: false, error: 'Forbidden: Tidak memiliki akses ke laporan outlet ini' }, 403);
  }
  try {
    const report = await buildReportFromSource(parsed.filters);
    const csv = buildFinancialReportCsv(report);
    const outletSlug = (parsed.filters.outletId || 'ALL').toLowerCase();
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="laporan-keuangan-${outletSlug}.csv"`);
    return c.body(csv);
  } catch {
    return c.json({ success: false, error: 'Gagal mengekspor laporan keuangan' }, 500);
  }
}

app.get('/reports/financial/export', requireAuth, requireStaff, handleFinancialCsvExport);
app.get('/analytics/financial-report/export', requireAuth, requireStaff, handleFinancialCsvExport);

// 9. Admin RBAC Management: Roles, Users & Outlets (Tiket 04)
function resolveRoleOutletBinding(
  role: ServerUserRole,
  requestedOutletId: string | null | undefined,
  outletsList: Array<{ id: string; name: string }>
): { outletId: string | null; outletName: string } {
  if (role === 'OWNER') {
    return { outletId: null, outletName: 'Semua Cabang (Konsolidasi)' };
  }
  if (role === 'CUSTOMER') {
    return { outletId: null, outletName: 'Etalase Online' };
  }
  if (role === 'WAREHOUSE') {
    const t1 = outletsList.find((o) => o.id === 'toko-1');
    return { outletId: 'toko-1', outletName: t1?.name || 'Toko 1 (Pusat & Gudang)' };
  }
  if (role === 'BRANCH_STAFF') {
    const t2 = outletsList.find((o) => o.id === 'toko-2');
    return { outletId: 'toko-2', outletName: t2?.name || 'Toko 2 (Cabang Satelit)' };
  }
  const resolvedId = requestedOutletId === 'toko-1' || requestedOutletId === 'toko-2' ? requestedOutletId : 'toko-2';
  const match = outletsList.find((o) => o.id === resolvedId);
  return { outletId: resolvedId, outletName: match?.name || resolvedId };
}

app.get('/admin/roles', requireAuth, requireRoles('OWNER'), (c) => {
  return c.json(SEED_ROLES);
});

app.get('/admin/users', requireAuth, requireRoles('OWNER'), async (c) => {
  if (useDb()) {
    try {
      const list = await DbService.getAdminUsers();
      return c.json(list);
    } catch {
      return c.json({ success: false, error: 'Gagal memuat daftar pengguna dari database' }, 500);
    }
  }
  const list = getInMemoryUsers().map(({ passwordHash: _ph, ...safe }) => ({
    ...safe,
    isActive: safe.isActive ?? true,
  }));
  return c.json(list);
});

app.post('/admin/users', requireAuth, requireRoles('OWNER'), async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parsed = adminCreateUserSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ success: false, error: parsed.error.issues[0]?.message || 'Input pengguna tidak valid' }, 400);
  }
  const data = parsed.data;
  const outletsList = useDb() ? (await DbService.getOutlets()) || OUTLETS : OUTLETS;
  const binding = resolveRoleOutletBinding(data.role, data.outletId, outletsList);
  const passwordHash = hashPasswordWithSalt(data.password);
  const newUserId = generateId('USR');
  const roleLabel =
    data.role === 'CASHIER'
      ? `Kasir POS ${binding.outletId === 'toko-1' ? 'Toko 1' : 'Toko 2'}`
      : ROLE_LABELS[data.role];

  if (useDb()) {
    try {
      const created = await DbService.createAdminUser({
        id: newUserId,
        name: data.name,
        email: data.email.trim().toLowerCase(),
        passwordHash,
        role: data.role,
        roleLabel,
        outletId: binding.outletId,
        outletName: binding.outletName,
        phone: data.phone ?? null,
        isActive: data.isActive ?? true,
      });
      return c.json({ success: true, user: created }, 201);
    } catch (err) {
      if (err instanceof DomainError) return c.json({ success: false, error: err.message }, err.statusCode as any);
      return c.json({ success: false, error: 'Gagal membuat pengguna di database' }, 500);
    }
  }

  const normEmail = data.email.trim().toLowerCase();
  if (getInMemoryUsers().some((u) => u.email.toLowerCase() === normEmail)) {
    return c.json({ success: false, error: 'Email sudah terdaftar pada akun lain' }, 409);
  }

  const record = {
    id: newUserId,
    name: data.name,
    email: normEmail,
    passwordHash,
    role: data.role as ServerUserRole,
    roleLabel,
    outletId: binding.outletId,
    outletName: binding.outletName,
    avatar: '',
    phone: data.phone ?? null,
    isActive: data.isActive ?? true,
  };
  upsertInMemoryUser(record);
  const { passwordHash: _ph, ...safeUser } = record;
  return c.json({ success: true, user: safeUser }, 201);
});

app.patch('/admin/users/:id', requireAuth, requireRoles('OWNER'), async (c) => {
  const actor = c.get('user') as SessionUser;
  const targetId = c.req.param('id') || '';
  const rawBody = await c.req.json().catch(() => null);
  const parsed = adminUpdateUserSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ success: false, error: parsed.error.issues[0]?.message || 'Input pembaruan pengguna tidak valid' }, 400);
  }
  const patch = parsed.data;
  if (targetId === actor.id && patch.isActive === false) {
    return c.json({ success: false, error: 'Tidak dapat menonaktifkan akun yang sedang login' }, 400);
  }

  const outletsList = useDb() ? (await DbService.getOutlets()) || OUTLETS : OUTLETS;

  if (useDb()) {
    try {
      const existingList = await DbService.getAdminUsers();
      const target = existingList.find((u) => u.id === targetId);
      if (!target) return c.json({ success: false, error: 'Pengguna tidak ditemukan' }, 404);
      const nextRole = (patch.role || target.role) as ServerUserRole;
      const binding =
        patch.role !== undefined || patch.outletId !== undefined
          ? resolveRoleOutletBinding(nextRole, patch.outletId ?? target.outletId, outletsList)
          : undefined;
      const updated = await DbService.updateAdminUser(targetId, {
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.password ? { passwordHash: hashPasswordWithSalt(patch.password) } : {}),
        ...(patch.role !== undefined ? { role: patch.role } : {}),
        ...(binding
          ? {
              outletId: binding.outletId,
              outletName: binding.outletName,
              roleLabel:
                nextRole === 'CASHIER'
                  ? `Kasir POS ${binding.outletId === 'toko-1' ? 'Toko 1' : 'Toko 2'}`
                  : ROLE_LABELS[nextRole],
            }
          : {}),
        ...(patch.phone !== undefined ? { phone: patch.phone } : {}),
        ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
      });
      return c.json({ success: true, user: updated });
    } catch (err) {
      if (err instanceof DomainError) return c.json({ success: false, error: err.message }, err.statusCode as any);
      return c.json({ success: false, error: 'Gagal memperbarui pengguna di database' }, 500);
    }
  }

  const target = getInMemoryUsers().find((u) => u.id === targetId);
  if (!target) {
    return c.json({ success: false, error: 'Pengguna tidak ditemukan' }, 404);
  }
  const nextRole = (patch.role || target.role) as ServerUserRole;
  const binding =
    patch.role !== undefined || patch.outletId !== undefined
      ? resolveRoleOutletBinding(nextRole, patch.outletId ?? target.outletId, outletsList)
      : { outletId: target.outletId, outletName: target.outletName };

  const updatedRecord = {
    ...target,
    name: patch.name ?? target.name,
    passwordHash: patch.password ? hashPasswordWithSalt(patch.password) : target.passwordHash,
    role: nextRole,
    outletId: binding.outletId,
    outletName: binding.outletName,
    roleLabel:
      patch.role !== undefined || patch.outletId !== undefined
        ? nextRole === 'CASHIER'
          ? `Kasir POS ${binding.outletId === 'toko-1' ? 'Toko 1' : 'Toko 2'}`
          : ROLE_LABELS[nextRole]
        : target.roleLabel,
    phone: patch.phone !== undefined ? patch.phone : target.phone,
    isActive: patch.isActive !== undefined ? patch.isActive : target.isActive,
  };
  upsertInMemoryUser(updatedRecord);
  const { passwordHash: _ph, ...safeUser } = updatedRecord;
  return c.json({ success: true, user: safeUser });
});

app.get('/admin/outlets', requireAuth, requireRoles('OWNER'), async (c) => {
  if (useDb()) {
    const rows = await DbService.getOutlets();
    if (!rows) return c.json({ success: false, error: 'Gagal memuat gerai dari database' }, 500);
    return c.json(rows);
  }
  return c.json(OUTLETS);
});

app.post('/admin/outlets', requireAuth, requireRoles('OWNER'), async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parsed = adminCreateOutletSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ success: false, error: parsed.error.issues[0]?.message || 'Input gerai tidak valid' }, 400);
  }
  const data = parsed.data;
  const code = data.code || data.id.toUpperCase();

  if (useDb()) {
    try {
      const created = await DbService.createAdminOutlet({
        id: data.id,
        name: data.name,
        code,
        address: data.address,
        phone: data.phone ?? null,
        officialWhatsapp: data.officialWhatsapp,
        latitude: data.latitude ?? null,
        longitude: data.longitude ?? null,
        maxDeliveryRadiusKm: data.maxDeliveryRadiusKm ?? 5,
        isPusat: Boolean(data.isPusat),
      });
      return c.json({ success: true, outlet: created }, 201);
    } catch (err) {
      if (err instanceof DomainError) return c.json({ success: false, error: err.message }, err.statusCode as any);
      return c.json({ success: false, error: 'Gagal membuat gerai di database' }, 500);
    }
  }

  if (OUTLETS.some((o) => o.id === data.id)) {
    return c.json({ success: false, error: 'ID gerai sudah digunakan' }, 409);
  }
  const created = {
    id: data.id,
    name: data.name,
    code,
    type: data.isPusat ? 'STORE_WAREHOUSE' : 'STORE_BRANCH',
    address: data.address,
    phone: data.phone ?? null,
    officialWhatsapp: data.officialWhatsapp,
    latitude: data.latitude ?? null,
    longitude: data.longitude ?? null,
    maxDeliveryRadiusKm: data.maxDeliveryRadiusKm ?? 5,
    isPusat: Boolean(data.isPusat),
  };
  OUTLETS.push(created);
  return c.json({ success: true, outlet: created }, 201);
});

app.patch('/admin/outlets/:id', requireAuth, requireRoles('OWNER'), async (c) => {
  const id = c.req.param('id') || '';
  const rawBody = await c.req.json().catch(() => null);
  const parsed = adminOutletSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ success: false, error: parsed.error.issues[0]?.message || 'Input gerai tidak valid' }, 400);
  }

  if (useDb()) {
    try {
      const updated = await DbService.updateAdminOutlet(id, parsed.data);
      return c.json({ success: true, outlet: updated });
    } catch (err) {
      if (err instanceof DomainError) return c.json({ success: false, error: err.message }, err.statusCode as any);
      return c.json({ success: false, error: 'Gagal memperbarui gerai di database' }, 500);
    }
  }

  const idx = OUTLETS.findIndex((o) => o.id === id);
  if (idx === -1) {
    return c.json({ success: false, error: 'Gerai tidak ditemukan' }, 404);
  }
  OUTLETS[idx] = {
    ...OUTLETS[idx],
    ...parsed.data,
    type:
      parsed.data.isPusat !== undefined
        ? parsed.data.isPusat
          ? 'STORE_WAREHOUSE'
          : 'STORE_BRANCH'
        : OUTLETS[idx].type,
  };
  return c.json({ success: true, outlet: OUTLETS[idx] });
});

// 10. Admin Master Produk, Kategori, Satuan & Audit Harga/HPP (Tiket 05)
app.get('/admin/categories', requireAuth, requireStaff, async (c) => {
  if (useDb()) {
    try {
      return c.json(await DbService.getCategories());
    } catch {
      return c.json({ success: false, error: 'Gagal memuat kategori dari database' }, 500);
    }
  }
  return c.json(CATEGORIES);
});

app.post('/admin/categories', requireAuth, requireRoles('OWNER'), async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parsed = adminCategorySchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ success: false, error: parsed.error.issues[0]?.message || 'Nama kategori tidak valid' }, 400);
  }
  if (useDb()) {
    try {
      const cat = await DbService.createCategory(parsed.data.name);
      return c.json({ success: true, category: cat }, 201);
    } catch (err) {
      if (err instanceof DomainError) return c.json({ success: false, error: err.message }, err.statusCode as any);
      return c.json({ success: false, error: 'Gagal membuat kategori di database' }, 500);
    }
  }
  const trimmed = parsed.data.name.trim();
  const slug = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (CATEGORIES.some((cat) => cat.slug === slug)) {
    return c.json({ success: false, error: `Kategori "${trimmed}" sudah ada` }, 409);
  }
  const cat = { id: `cat-${slug}`, name: trimmed, slug };
  CATEGORIES.push(cat);
  return c.json({ success: true, category: cat }, 201);
});

app.get('/admin/products', requireAuth, requireRoles('OWNER', 'WAREHOUSE', 'BRANCH_STAFF'), async (c) => {
  if (useDb()) {
    const rows = await DbService.getProductsWithInventory();
    if (!rows) return c.json({ success: false, error: 'Gagal memuat master produk dari database' }, 500);
    return c.json(rows);
  }
  return c.json(
    PRODUCTS.map((p) => {
      const inv = INVENTORY[p.id] || { t1Stock: 0, t2Stock: 0, minAlert: 5 };
      return {
        ...p,
        t1Stock: inv.t1Stock,
        t2Stock: inv.t2Stock,
        minAlert: inv.minAlert,
      };
    })
  );
});

app.post('/admin/products', requireAuth, requireRoles('OWNER'), async (c) => {
  const actor = c.get('user') as SessionUser;
  const rawBody = await c.req.json().catch(() => null);
  const parsed = adminCreateProductSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ success: false, error: parsed.error.issues[0]?.message || 'Input produk tidak valid' }, 400);
  }
  const data = parsed.data;
  const newId = `p-${randomUUID().slice(0, 8)}`;

  if (useDb()) {
    try {
      const product = await DbService.createAdminProduct(
        {
          id: newId,
          ...data,
        },
        { id: actor.id, name: actor.name }
      );
      return c.json({ success: true, product }, 201);
    } catch (err) {
      if (err instanceof DomainError) return c.json({ success: false, error: err.message }, err.statusCode as any);
      return c.json({ success: false, error: 'Gagal membuat produk baru di database' }, 500);
    }
  }

  if (PRODUCTS.some((p) => p.sku.toLowerCase() === data.sku.toLowerCase())) {
    return c.json({ success: false, error: `SKU "${data.sku}" sudah digunakan produk lain` }, 409);
  }
  const unitsWithIds = (data.units || []).map((u, idx) => ({
    id: u.id || `unit-${newId}-${idx + 1}`,
    ...u,
  }));
  const newProd = {
    id: newId,
    sku: data.sku,
    barcode: data.barcode || data.sku,
    name: data.name,
    category: data.category,
    unit: data.unit,
    allowDecimal: Boolean(data.allowDecimal),
    costPrice: data.costPrice,
    sellingPrice: data.sellingPrice,
    image: data.image || '',
    isActive: data.isActive ?? true,
    units: unitsWithIds,
  };
  PRODUCTS.push(newProd);
  INVENTORY[newId] = { t1Stock: 0, t2Stock: 0, minAlert: data.minAlert ?? 5 };
  AUDIT_LOGS.unshift({
    id: `AUD-${randomUUID()}`,
    actorId: actor.id,
    actorName: actor.name,
    action: 'CREATE_PRODUCT',
    entityType: 'product',
    entityId: newId,
    oldValue: null,
    newValue: {
      sku: data.sku,
      name: data.name,
      costPrice: data.costPrice,
      sellingPrice: data.sellingPrice,
      unit: data.unit,
      allowDecimal: Boolean(data.allowDecimal),
    },
    reason: 'Pembuatan master produk baru',
    createdAt: new Date().toISOString(),
  });
  return c.json(
    {
      success: true,
      product: {
        ...newProd,
        t1Stock: 0,
        t2Stock: 0,
        minAlert: data.minAlert ?? 5,
      },
    },
    201
  );
});

app.patch('/admin/products/:id', requireAuth, requireRoles('OWNER'), async (c) => {
  const actor = c.get('user') as SessionUser;
  const id = c.req.param('id') || '';
  const rawBody = await c.req.json().catch(() => null);
  const parsed = adminUpdateProductSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ success: false, error: parsed.error.issues[0]?.message || 'Input pembaruan produk tidak valid' }, 400);
  }
  const patch = parsed.data;

  if (useDb()) {
    try {
      const updated = await DbService.updateAdminProduct(id, patch, { id: actor.id, name: actor.name });
      return c.json({ success: true, product: updated });
    } catch (err) {
      if (err instanceof DomainError) return c.json({ success: false, error: err.message }, err.statusCode as any);
      return c.json({ success: false, error: 'Gagal memperbarui produk di database' }, 500);
    }
  }

  const idx = PRODUCTS.findIndex((p) => p.id === id);
  if (idx === -1) {
    return c.json({ success: false, error: 'Produk tidak ditemukan' }, 404);
  }
  const prev = PRODUCTS[idx];
  const nextUnits = patch.units
    ? patch.units.map((u, uIdx) => ({ id: u.id || `unit-${id}-${uIdx + 1}`, ...u }))
    : prev.units;

  const updated = {
    ...prev,
    ...patch,
    units: nextUnits,
  };
  PRODUCTS[idx] = updated;
  if (patch.minAlert !== undefined && INVENTORY[id]) {
    INVENTORY[id].minAlert = patch.minAlert;
  }
  if (
    (patch.costPrice !== undefined && patch.costPrice !== prev.costPrice) ||
    (patch.sellingPrice !== undefined && patch.sellingPrice !== prev.sellingPrice)
  ) {
    AUDIT_LOGS.unshift({
      id: `AUD-${randomUUID()}`,
      actorId: actor.id,
      actorName: actor.name,
      action: 'PRICE_HPP_CHANGE',
      entityType: 'product',
      entityId: id,
      oldValue: { costPrice: prev.costPrice, sellingPrice: prev.sellingPrice },
      newValue: { costPrice: updated.costPrice, sellingPrice: updated.sellingPrice },
      reason: 'Pembaruan harga jual / HPP master produk',
      createdAt: new Date().toISOString(),
    });
  }
  const inv = INVENTORY[id] || { t1Stock: 0, t2Stock: 0, minAlert: 5 };
  return c.json({
    success: true,
    product: {
      ...updated,
      t1Stock: inv.t1Stock,
      t2Stock: inv.t2Stock,
      minAlert: inv.minAlert,
    },
  });
});

app.get('/admin/audit-logs', requireAuth, requireRoles('OWNER'), async (c) => {
  const actionFilter = c.req.query('action')?.trim();
  const limitRaw = Number(c.req.query('limit') || 200);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 500) : 200;

  let logs: any[];
  if (useDb()) {
    try {
      logs = await DbService.getAuditLogs();
    } catch {
      return c.json({ success: false, error: 'Gagal memuat audit log dari database' }, 500);
    }
  } else {
    logs = AUDIT_LOGS;
  }

  const filtered = actionFilter && actionFilter !== 'ALL' ? logs.filter((l) => l.action === actionFilter) : logs;
  return c.json(filtered.slice(0, limit));
});

// Helper testing state accessors
export const _testing = {
  getInventory: () => INVENTORY,
  getProducts: () => PRODUCTS,
  getOrders: () => ORDERS,
  getOnlineOrders: () => ONLINE_ORDERS,
  getTransfers: () => TRANSFERS,
  setUseDb: (use: boolean) => {
    forceInMemoryForTest = !use;
  },
  clearIdempotency: () => {
    IN_MEMORY_IDEMPOTENCY.clear();
    PULLED_ONLINE_ORDERS.clear();
    PROCESSED_WEBHOOK_IDS.clear();
    PROCESSED_REFUND_KEYS.clear();
    for (const k of Object.keys(MIDTRANS_TRANSACTIONS)) {
      delete MIDTRANS_TRANSACTIONS[k];
    }
  },
  setStock: (productId: string, t1: number, t2: number) => {
    if (INVENTORY[productId]) {
      INVENTORY[productId].t1Stock = t1;
      INVENTORY[productId].t2Stock = t2;
    }
  },
};

export default app;
