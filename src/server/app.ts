import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { DbService } from '../db/service.js';
import {
  type SessionUser,
  authenticateUser,
  signSessionToken,
  setSessionCookie,
  clearSessionCookie,
  getSessionUser,
  requireAuth,
  requireRoles,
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
} from './validation.js';
import {
  INITIAL_OUTLETS,
  INITIAL_PRODUCTS,
  INITIAL_INVENTORY,
  INITIAL_TRANSFERS,
  INITIAL_ORDERS,
  INITIAL_SALES_TREND,
} from './seedData.js';
import { buildFinancialReport, buildSalesTrend7Days } from './reportsHelper.js';
import { isSwaggerEnabled, buildOpenApiSpec, renderSwaggerHtml } from './openapi.js';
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
    allowHeaders: ['Content-Type', 'Authorization'],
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

  const user = await authenticateUser(email, password);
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

const OUTLETS = [...INITIAL_OUTLETS];
let PRODUCTS = INITIAL_PRODUCTS.map((p) => ({ ...p }));
let INVENTORY: Record<string, { t1Stock: number; t2Stock: number; minAlert: number }> = Object.fromEntries(
  Object.entries(INITIAL_INVENTORY).map(([k, v]) => [k, { ...v }])
);
let TRANSFERS: any[] = [...INITIAL_TRANSFERS];
let ORDERS: any[] = [...INITIAL_ORDERS];
const SALES_TREND = [...INITIAL_SALES_TREND];

// 1. Outlets List
app.get('/outlets', (c) => c.json(OUTLETS));

// 2. Master Products & Search
app.get('/products', (c) => {
  const q = c.req.query('q')?.toLowerCase() || '';
  const outletId = c.req.query('outletId') || 'toko-2';
  const filtered = PRODUCTS.filter(
    (p) =>
      p.name.toLowerCase().includes(q) ||
      p.sku.toLowerCase().includes(q) ||
      (p.barcode && p.barcode.includes(q)) ||
      p.category.toLowerCase().includes(q)
  ).map((p) => {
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
app.get('/products/storage/status', requireAuth, (c) => {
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
app.get('/inventory/monitoring', requireAuth, (c) => {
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

app.get('/inventory/stock-opname/audit', requireAuth, (c) => {
  const user = c.get('user') as SessionUser;
  const outletId = c.req.query('outletId');
  if (outletId && outletId !== 'ALL' && !canAccessOutlet(user, outletId)) {
    return c.json({ success: false, error: 'Forbidden: Tidak memiliki akses ke audit outlet ini' }, 403);
  }
  let result = [...STOCK_OPNAME_LOGS];
  if (user.role !== 'OWNER' && user.outletId !== 'ALL') {
    result = result.filter((r) => r.outletId === user.outletId);
  } else if (outletId && outletId !== 'ALL') {
    result = result.filter((r) => r.outletId === outletId);
  }
  return c.json(result);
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
  const currentOutlet = OUTLETS.find((o) => o.id === targetOutletId) || OUTLETS[1];
  const prod = PRODUCTS.find((p) => p.id === productId);

  if (!prod) {
    return c.json({ success: false, error: 'Produk tidak ditemukan' }, 400);
  }

  const parsedActual = actualStock;
  const inv = INVENTORY[prod.id] || { t1Stock: 0, t2Stock: 0, minAlert: 5 };
  const previousStock = targetOutletId === 'toko-1' ? inv.t1Stock : inv.t2Stock;
  const difference = parsedActual - previousStock;

  // Apply atomic adjustment to memory inventory
  if (targetOutletId === 'toko-1') {
    inv.t1Stock = parsedActual;
  } else {
    inv.t2Stock = parsedActual;
  }

  const opnameRecord: StockOpnameRecord = {
    id: `OPN-${Date.now().toString().slice(-6)}`,
    outletId: currentOutlet.id,
    outletName: currentOutlet.name,
    productId: prod.id,
    productName: prod.name,
    sku: prod.sku,
    previousStock,
    actualStock: parsedActual,
    difference,
    reason: reason.trim(),
    adjustedBy: adjustedBy?.trim() || 'Petugas Toko',
    createdAt: new Date().toISOString(),
  };

  STOCK_OPNAME_LOGS.unshift(opnameRecord);

  // Persist opname audit log & updated stock to Neon DB asynchronously
  DbService.recordStockOpname(opnameRecord).catch((err) =>
    console.error('DB async stock opname record error:', err)
  );

  return c.json({
    success: true,
    message: `Stok "${prod.name}" di ${currentOutlet.name} disesuaikan dari ${previousStock} menjadi ${parsedActual} (Selisih: ${difference >= 0 ? '+' : ''}${difference})`,
    opname: opnameRecord,
  });
});

// 4. POS Checkout
app.post('/pos/checkout', requireAuth, requireRoles('OWNER', 'CASHIER', 'BRANCH_STAFF'), async (c) => {
  const user = c.get('user') as SessionUser;
  const rawBody = await c.req.json().catch(() => null);
  const parsed = posCheckoutSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ success: false, error: parsed.error.issues[0]?.message || 'Input checkout tidak valid' }, 400);
  }
  const { outletId, items, paymentMethod, cashReceived } = parsed.data;

  const targetOutletId = outletId === 'toko-1' ? 'toko-1' : 'toko-2';
  if (!canAccessOutlet(user, targetOutletId)) {
    return c.json({ success: false, error: 'Forbidden: Kasir hanya boleh memproses transaksi di outlet penempatannya' }, 403);
  }
  const currentOutlet = OUTLETS.find((o) => o.id === targetOutletId) || OUTLETS[1];

  // 1. Validasi Produk & Ketersediaan Stok Sebelum Pengurangan (Anti-Negativity Guard)
  for (const item of items) {
    const prod = PRODUCTS.find((p) => p.id === item.productId);
    if (!prod) {
      return c.json({ success: false, error: `Produk "${item.productId}" tidak dikenal` }, 400);
    }
    const inv = INVENTORY[item.productId];
    const available = targetOutletId === 'toko-1' ? (inv?.t1Stock ?? 0) : (inv?.t2Stock ?? 0);

    if (available < item.qty) {
      return c.json(
        {
          success: false,
          error: `Stok "${prod.name}" tidak mencukupi di ${currentOutlet.name}. Tersedia: ${available}, Diminta: ${item.qty}`,
        },
        400
      );
    }
  }

  let totalAmount = 0;

  const processedItems = items.map((item) => {
    const prod = PRODUCTS.find((p) => p.id === item.productId)!;
    const unitPrice = prod.sellingPrice; // Server-authoritative price
    const subtotal = unitPrice * item.qty;
    totalAmount += subtotal;

    // Deduct stock atomik dari outlet terkait
    const inv = INVENTORY[item.productId];
    if (inv) {
      if (targetOutletId === 'toko-1') {
        inv.t1Stock = Math.max(0, inv.t1Stock - item.qty);
      } else {
        inv.t2Stock = Math.max(0, inv.t2Stock - item.qty);
      }
    }

    return {
      productId: item.productId,
      productName: prod.name,
      qty: item.qty,
      unitPrice,
      subtotal,
    };
  });

  const cashChange = cashReceived ? Math.max(0, cashReceived - totalAmount) : 0;
  const order = {
    id: `TRX-${Date.now().toString().slice(-6)}`,
    outletId: currentOutlet.id,
    outletName: currentOutlet.name,
    status: 'COMPLETED',
    totalAmount,
    paymentMethod: paymentMethod || 'CASH',
    cashReceived: cashReceived || totalAmount,
    cashChange,
    items: processedItems,
    createdAt: new Date().toISOString(),
  };

  ORDERS.unshift(order);

  // Persist to Neon DB asynchronously
  DbService.recordOrder({
    id: order.id,
    outletId: order.outletId,
    totalAmount: order.totalAmount,
    paymentMethod: order.paymentMethod,
    cashReceived: order.cashReceived,
    cashChange: order.cashChange,
    items: order.items,
  }).catch((err) => console.error('DB async order record error:', err));

  return c.json({ success: true, order });
});

// 4.0b. POS Order History & Void / Return (Proposal F-13)
app.get('/pos/orders', requireAuth, (c) => {
  const user = c.get('user') as SessionUser;
  const outletId = c.req.query('outletId');
  if (outletId && outletId !== 'ALL' && !canAccessOutlet(user, outletId)) {
    return c.json({ success: false, error: 'Forbidden: Tidak memiliki akses ke riwayat outlet ini' }, 403);
  }
  let results = [...ORDERS];
  if (user.role !== 'OWNER' && user.outletId !== 'ALL') {
    results = results.filter((o) => o.outletId === user.outletId);
  } else if (outletId && outletId !== 'ALL') {
    results = results.filter((o) => o.outletId === outletId);
  }
  return c.json(results);
});

app.post('/pos/orders/:id/void', requireAuth, requireRoles('OWNER', 'CASHIER', 'BRANCH_STAFF'), async (c) => {
  const user = c.get('user') as SessionUser;
  const id = c.req.param('id');
  const rawBody = await c.req.json().catch(() => null);
  const parsed = voidOrderSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ success: false, error: parsed.error.issues[0]?.message || 'Alasan pembatalan/retur wajib diisi (Proposal F-13)' }, 400);
  }
  const reason = parsed.data.reason;
  const voidedBy = parsed.data.voidedBy || user.name;

  const order = ORDERS.find((o) => o.id === id);
  if (!order) {
    return c.json({ success: false, error: 'Transaksi POS tidak ditemukan' }, 404);
  }
  if (!canAccessOutlet(user, order.outletId)) {
    return c.json({ success: false, error: 'Forbidden: Tidak memiliki akses void untuk outlet ini' }, 403);
  }
  if (order.status === 'VOIDED') {
    return c.json({ success: false, error: 'Transaksi ini sudah pernah dibatalkan / diretur sebelumnya' }, 400);
  }

  // Atomic stock rollback to the order's branch
  for (const item of order.items || []) {
    const inv = INVENTORY[item.productId];
    if (inv) {
      if (order.outletId === 'toko-1') inv.t1Stock += item.qty;
      else inv.t2Stock += item.qty;
    }
  }

  order.status = 'VOIDED';
  order.voidReason = reason;
  order.voidedBy = voidedBy;
  order.voidedAt = new Date().toISOString();

  // Persist void status & stock rollback to Neon DB asynchronously
  DbService.voidOrder({
    orderId: order.id,
    outletId: order.outletId,
    reason,
    voidedBy,
    items: (order.items || []).map((it: any) => ({ productId: it.productId, qty: it.qty })),
  }).catch((err) => console.error('DB async void order error:', err));

  return c.json({
    success: true,
    message: `Transaksi ${order.id} berhasil dibatalkan/diretur dan stok dikembalikan ke ${order.outletName}.`,
    order,
  });
});

// 4.1. Midtrans Sandbox Digital Payment (QRIS & Webhook with Idempotency)
interface MidtransTx {
  orderId: string;
  outletId: string;
  grossAmount: number;
  items: Array<{ productId: string; productName: string; qty: number; unitPrice: number; subtotal: number }>;
  paymentType: string;
  status: 'pending' | 'settlement' | 'expire' | 'cancel';
  qrString: string;
  cashierName: string;
  createdAt: string;
}

const MIDTRANS_TRANSACTIONS: Record<string, MidtransTx> = {};
const PROCESSED_WEBHOOK_IDS = new Set<string>();

app.post('/pos/midtrans/charge', requireAuth, requireRoles('OWNER', 'CASHIER', 'BRANCH_STAFF'), async (c) => {
  const user = c.get('user') as SessionUser;
  const rawBody = await c.req.json().catch(() => null);
  const parsed = midtransChargeSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ success: false, error: parsed.error.issues[0]?.message || 'Input charge tidak valid' }, 400);
  }
  const { outletId, items, cashierName } = parsed.data;

  const targetOutletId = outletId === 'toko-1' ? 'toko-1' : 'toko-2';
  if (!canAccessOutlet(user, targetOutletId)) {
    return c.json({ success: false, error: 'Forbidden: Tidak memiliki akses ke outlet ini' }, 403);
  }
  const currentOutlet = OUTLETS.find((o) => o.id === targetOutletId) || OUTLETS[1];

  // Pre-validate product existence and stock availability (WITHOUT deducting yet!)
  for (const item of items) {
    const prod = PRODUCTS.find((p) => p.id === item.productId);
    if (!prod) {
      return c.json({ success: false, error: `Produk "${item.productId}" tidak dikenal` }, 400);
    }
    const inv = INVENTORY[item.productId];
    const available = targetOutletId === 'toko-1' ? (inv?.t1Stock ?? 0) : (inv?.t2Stock ?? 0);

    if (available < item.qty) {
      return c.json(
        {
          success: false,
          error: `Stok "${prod.name}" tidak mencukupi di ${currentOutlet.name}. Tersedia: ${available}, Diminta: ${item.qty}`,
        },
        400
      );
    }
  }

  let grossAmount = 0;
  const processedItems = items.map((item) => {
    const prod = PRODUCTS.find((p) => p.id === item.productId)!;
    const unitPrice = prod.sellingPrice; // Server-authoritative price
    const subtotal = unitPrice * item.qty;
    grossAmount += subtotal;

    return {
      productId: item.productId,
      productName: prod.name,
      qty: item.qty,
      unitPrice,
      subtotal,
    };
  });

  const orderId = `TRX-${Date.now().toString().slice(-6)}`;
  const qrString = `00020101021226580016ID.CO.MIDTRANS.WWW01189360091800000000005204541153033605802ID5914POS MULTICABANG6007CIREBON62070703A016304${orderId.slice(-4)}`;

  const tx: MidtransTx = {
    orderId,
    outletId: currentOutlet.id,
    grossAmount,
    items: processedItems,
    paymentType: 'qris',
    status: 'pending',
    qrString,
    cashierName: cashierName || 'Kasir',
    createdAt: new Date().toISOString(),
  };

  MIDTRANS_TRANSACTIONS[orderId] = tx;

  return c.json({
    success: true,
    orderId,
    grossAmount,
    paymentType: 'qris',
    transactionStatus: 'pending',
    qrString,
    outletName: currentOutlet.name,
    environment: 'sandbox',
  });
});

app.post('/pos/midtrans/webhook', async (c) => {
  const body = await c.req.json();
  const orderId = body.order_id || body.orderId;
  const transactionStatus = (body.transaction_status || body.transactionStatus || '').toLowerCase();

  if (!orderId) {
    return c.json({ success: false, error: 'order_id wajib disertakan' }, 400);
  }

  // Idempotency Guard: prevent duplicate stock deductions
  if (PROCESSED_WEBHOOK_IDS.has(orderId)) {
    return c.json({
      success: true,
      alreadyProcessed: true,
      message: 'Notifikasi webhook telah diproses sebelumnya (Idempotency Active)',
    });
  }

  const tx = MIDTRANS_TRANSACTIONS[orderId];
  if (!tx) {
    return c.json({ success: false, error: 'Transaksi tidak ditemukan' }, 404);
  }

  if (transactionStatus === 'settlement' || transactionStatus === 'capture') {
    // Deduct stock atomik TEPAT SATU KALI
    const targetOutletId = tx.outletId;
    for (const item of tx.items) {
      const inv = INVENTORY[item.productId];
      if (inv) {
        if (targetOutletId === 'toko-1') {
          inv.t1Stock = Math.max(0, inv.t1Stock - item.qty);
        } else {
          inv.t2Stock = Math.max(0, inv.t2Stock - item.qty);
        }
      }
    }

    const currentOutlet = OUTLETS.find((o) => o.id === targetOutletId) || OUTLETS[1];
    const order = {
      id: tx.orderId,
      outletId: tx.outletId,
      outletName: currentOutlet.name,
      totalAmount: tx.grossAmount,
      paymentMethod: 'QRIS_MIDTRANS',
      cashReceived: tx.grossAmount,
      cashChange: 0,
      cashierName: tx.cashierName,
      items: tx.items,
      createdAt: new Date().toISOString(),
    };

    ORDERS.unshift(order);
    PROCESSED_WEBHOOK_IDS.add(orderId);
    tx.status = 'settlement';

    // Persist to Neon DB asynchronously
    DbService.recordOrder({
      id: order.id,
      outletId: order.outletId,
      totalAmount: order.totalAmount,
      paymentMethod: order.paymentMethod,
      cashReceived: order.cashReceived,
      cashChange: order.cashChange,
      items: order.items,
    }).catch((err) => console.error('DB async order record error:', err));

    return c.json({ success: true, status: 'SETTLED', order });
  }

  if (transactionStatus === 'expire' || transactionStatus === 'cancel' || transactionStatus === 'deny') {
    tx.status = 'expire';
    return c.json({ success: true, status: 'EXPIRED', message: 'Transaksi kedaluwarsa atau dibatalkan. Stok aman.' });
  }

  return c.json({ success: true, status: tx.status });
});

app.get('/pos/midtrans/status/:orderId', requireAuth, (c) => {
  const user = c.get('user') as SessionUser;
  const orderId = c.req.param('orderId') || '';
  const tx = MIDTRANS_TRANSACTIONS[orderId];
  if (!tx) return c.json({ error: 'Transaksi tidak ditemukan' }, 404);
  if (!canAccessOutlet(user, tx.outletId)) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  return c.json({ orderId, status: tx.status, grossAmount: tx.grossAmount });
});

// 5. Stock Transfers (Request, Dispatch, Receive)
app.get('/transfers', requireAuth, (c) => {
  const user = c.get('user') as SessionUser;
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

  const fromOutletId = body.fromOutletId || 'toko-1';
  const toOutletId = body.toOutletId || (fromOutletId === 'toko-1' ? 'toko-2' : 'toko-1');
  if (!canAccessOutlet(user, fromOutletId) && !canAccessOutlet(user, toOutletId)) {
    return c.json({ success: false, error: 'Forbidden: Anda tidak memiliki akses ke outlet mutasi ini' }, 403);
  }
  const type = body.type || (fromOutletId === 'toko-1' ? 'RESTOCK' : 'RETURN');

  const newTransfer = {
    id: `MUT-${Date.now().toString().slice(-6)}`,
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

  // Persist to Neon DB asynchronously
  DbService.recordStockTransfer({
    id: newTransfer.id,
    fromOutletId: newTransfer.fromOutletId,
    toOutletId: newTransfer.toOutletId,
    type: newTransfer.type,
    notes: newTransfer.notes,
    items: newTransfer.items.map((i: any) => ({
      productId: i.productId,
      qtyRequested: i.qtyRequested,
    })),
  }).catch((err) => console.error('DB async transfer record error:', err));

  return c.json({ success: true, transfer: newTransfer });
});

app.post('/transfers/:id/dispatch', requireAuth, requireRoles('OWNER', 'WAREHOUSE', 'BRANCH_STAFF'), async (c) => {
  const user = c.get('user') as SessionUser;
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const transfer = TRANSFERS.find((t) => t.id === id);
  if (!transfer) return c.json({ error: 'Transfer not found' }, 404);
  if (!canAccessOutlet(user, transfer.fromOutletId)) {
    return c.json({ success: false, error: 'Forbidden: Hanya outlet pengirim atau Owner yang dapat mengirim barang' }, 403);
  }

  // Deduct from source outlet (fromOutletId)
  transfer.items.forEach((item: any) => {
    const inv = INVENTORY[item.productId];
    if (inv) {
      if (transfer.fromOutletId === 'toko-1') {
        const dispatchQty = Math.min(inv.t1Stock, item.qtyRequested);
        inv.t1Stock = Math.max(0, inv.t1Stock - dispatchQty);
        item.qtyDispatched = dispatchQty;
      } else {
        const dispatchQty = Math.min(inv.t2Stock, item.qtyRequested);
        inv.t2Stock = Math.max(0, inv.t2Stock - dispatchQty);
        item.qtyDispatched = dispatchQty;
      }
    }
  });

  transfer.status = 'DISPATCHED';
  if (body.courierName) transfer.courierName = body.courierName;
  transfer.dispatchedBy = body.dispatchedBy || (transfer.fromOutletId === 'toko-1' ? 'Gudang Pusat Toko 1' : 'Staf Toko 2');
  transfer.dispatchedAt = new Date().toISOString();

  return c.json({ success: true, transfer });
});

app.post('/transfers/:id/receive', requireAuth, requireRoles('OWNER', 'WAREHOUSE', 'BRANCH_STAFF'), async (c) => {
  const user = c.get('user') as SessionUser;
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const transfer = TRANSFERS.find((t) => t.id === id);
  if (!transfer) return c.json({ error: 'Transfer not found' }, 404);
  if (!canAccessOutlet(user, transfer.toOutletId)) {
    return c.json({ success: false, error: 'Forbidden: Hanya outlet penerima atau Owner yang dapat konfirmasi penerimaan' }, 403);
  }

  // Add to destination outlet (toOutletId)
  transfer.items.forEach((item: any) => {
    const inv = INVENTORY[item.productId];
    if (inv) {
      const receiveQty = item.qtyDispatched ?? item.qtyRequested;
      if (transfer.toOutletId === 'toko-1') {
        inv.t1Stock += receiveQty;
      } else {
        inv.t2Stock += receiveQty;
      }
      item.qtyReceived = receiveQty;
    }
  });

  transfer.status = 'RECEIVED';
  transfer.receivedBy = body.receivedBy || (transfer.toOutletId === 'toko-1' ? 'Kepala Gudang Toko 1' : 'Staf Toko 2');
  transfer.receivedAt = new Date().toISOString();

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
app.get('/online-orders/customer-lookup', (c) => {
  const phone = c.req.query('phone')?.trim() || '';
  const queryNorm = normalizePhone(phone);
  if (queryNorm.length < 6) {
    return c.json({ success: false, error: 'Masukkan minimal 6 digit nomor WhatsApp/telepon' }, 400);
  }

  const results = ONLINE_ORDERS.filter((o) => {
    const orderNorm = normalizePhone(o.customerPhone || '');
    return orderNorm.length >= 6 && (orderNorm.includes(queryNorm) || queryNorm.includes(orderNorm));
  }).map((o) => ({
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

app.get('/online-orders', requireAuth, (c) => {
  const user = c.get('user') as SessionUser;
  const outletId = c.req.query('outletId');
  const status = c.req.query('status');
  const phone = c.req.query('phone');

  if (outletId && outletId !== 'ALL' && !canAccessOutlet(user, outletId)) {
    return c.json({ success: false, error: 'Forbidden: Tidak memiliki akses ke pesanan outlet ini' }, 403);
  }

  let results = [...ONLINE_ORDERS];
  if (user.role !== 'OWNER' && user.outletId !== 'ALL') {
    results = results.filter((o) => o.outletId === user.outletId);
  } else if (outletId && outletId !== 'ALL') {
    results = results.filter((o) => o.outletId === outletId);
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

app.get('/online-orders/pending-count', requireAuth, (c) => {
  const user = c.get('user') as SessionUser;
  const outletId = c.req.query('outletId');
  if (outletId && outletId !== 'ALL' && !canAccessOutlet(user, outletId)) {
    return c.json({ success: false, error: 'Forbidden: Tidak memiliki akses ke outlet ini' }, 403);
  }

  let pending = ONLINE_ORDERS.filter((o) => o.status === 'PENDING');
  if (user.role !== 'OWNER' && user.outletId !== 'ALL') {
    pending = pending.filter((o) => o.outletId === user.outletId);
  } else if (outletId && outletId !== 'ALL') {
    pending = pending.filter((o) => o.outletId === outletId);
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

app.get('/online-orders/:id/reorder', (c) => {
  const id = c.req.param('id');
  const order = ONLINE_ORDERS.find((o) => o.id === id);
  if (!order) {
    return c.json({ success: false, error: 'Pesanan tidak ditemukan' }, 404);
  }

  const targetOutlet = OUTLETS.find((o) => o.id === order.outletId) || OUTLETS[0];
  const warnings: string[] = [];

  const validatedItems = (order.items || []).map((item: any) => {
    const prod = PRODUCTS.find((p) => p.id === item.productId);
    const inv = INVENTORY[item.productId];
    const availableQty = order.outletId === 'toko-1' ? (inv?.t1Stock ?? 0) : (inv?.t2Stock ?? 0);
    const currentUnitPrice = prod?.sellingPrice ?? item.unitPrice ?? 0;
    const priceChanged = currentUnitPrice !== item.unitPrice;
    const outOfStock = availableQty <= 0;
    const adjustedQty = Math.min(item.qty, availableQty);

    if (outOfStock) {
      warnings.push(`Stok "${item.productName}" sedang habis di ${targetOutlet.name}.`);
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
      outletId: targetOutlet.id,
      outletName: targetOutlet.name,
    };
  });

  return c.json({
    success: true,
    orderId: order.id,
    outletId: targetOutlet.id,
    outletName: targetOutlet.name,
    items: validatedItems,
    warnings,
  });
});

const ONLINE_ORDER_MAX_ATTEMPTS = 15;
const ONLINE_ORDER_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

app.post('/online-orders', async (c) => {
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
  const targetOutlet = OUTLETS.find((o) => o.id === outletId);
  if (!targetOutlet) {
    return c.json({ success: false, error: 'Outlet tidak valid' }, 400);
  }

  const rawItems = body.items;

  // Pre-validate product existence and stock availability at selected outlet
  for (const item of rawItems) {
    const prod = PRODUCTS.find((p) => p.id === item.productId);
    if (!prod) {
      return c.json({ success: false, error: `Produk "${item.productId}" tidak dikenal` }, 400);
    }
    const inv = INVENTORY[item.productId];
    const available = outletId === 'toko-1' ? (inv?.t1Stock ?? 0) : (inv?.t2Stock ?? 0);

    if (available < item.qty) {
      return c.json(
        {
          success: false,
          error: `Stok "${prod.name}" tidak mencukupi di ${targetOutlet.name}. Tersedia: ${available}, Diminta: ${item.qty}`,
        },
        400
      );
    }
  }

  let subtotalAmount = 0;
  const processedItems = rawItems.map((item) => {
    const prod = PRODUCTS.find((p) => p.id === item.productId)!;
    const unitPrice = prod.sellingPrice; // Server-authoritative price
    const itemSubtotal = unitPrice * item.qty;
    subtotalAmount += itemSubtotal;

    return {
      productId: item.productId,
      productName: prod.name,
      qty: item.qty,
      unitPrice,
      subtotal: itemSubtotal,
    };
  });

  const fulfillmentType = body.fulfillmentType || 'PICKUP';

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

  const newOrder = {
    id: `ONL-${Date.now().toString().slice(-6)}`,
    outletId,
    customerName: body.customerName || 'Pelanggan Online',
    customerPhone: body.customerPhone || '-',
    fulfillmentType,
    deliveryAddress: body.deliveryAddress || null,
    status: 'PENDING',
    subtotal: subtotalAmount,
    deliveryFee,
    totalAmount,
    notes: body.notes || '',
    items: processedItems,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  ONLINE_ORDERS.unshift(newOrder);

  // Persist to Neon DB asynchronously
  DbService.recordOnlineOrder({
    id: newOrder.id,
    outletId: newOrder.outletId,
    customerName: newOrder.customerName,
    customerPhone: newOrder.customerPhone,
    fulfillmentType: newOrder.fulfillmentType,
    deliveryAddress: newOrder.deliveryAddress || undefined,
    totalAmount: newOrder.totalAmount,
    notes: newOrder.notes,
    items: newOrder.items,
  }).catch((err) => console.error('DB async online order record error:', err));

  return c.json({ success: true, order: newOrder });
});

app.patch('/online-orders/:id/status', requireAuth, requireRoles('OWNER', 'CASHIER', 'WAREHOUSE', 'BRANCH_STAFF'), async (c) => {
  const user = c.get('user') as SessionUser;
  const id = c.req.param('id');
  const rawBody = await c.req.json().catch(() => null);
  const parsed = onlineOrderStatusSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ success: false, error: 'Status pesanan tidak valid' }, 400);
  }
  const newStatus = parsed.data.status;

  const order = ONLINE_ORDERS.find((o) => o.id === id);
  if (!order) {
    return c.json({ success: false, error: 'Pesanan online tidak ditemukan' }, 404);
  }
  if (!canAccessOutlet(user, order.outletId)) {
    return c.json({ success: false, error: 'Forbidden: Tidak memiliki akses mengubah pesanan outlet ini' }, 403);
  }

  const previousStatus = order.status;

  // If moving from PENDING to PROCESSING -> deduct stock
  if (previousStatus === 'PENDING' && (newStatus === 'PROCESSING' || newStatus === 'READY' || newStatus === 'COMPLETED')) {
    // Check and deduct stock
    for (const item of order.items) {
      const inv = INVENTORY[item.productId];
      if (inv) {
        if (order.outletId === 'toko-1') {
          inv.t1Stock = Math.max(0, inv.t1Stock - item.qty);
        } else {
          inv.t2Stock = Math.max(0, inv.t2Stock - item.qty);
        }
      }
    }
  }

  // If order was already PROCESSING or READY and is now CANCELLED -> rollback stock
  if ((previousStatus === 'PROCESSING' || previousStatus === 'READY') && newStatus === 'CANCELLED') {
    for (const item of order.items) {
      const inv = INVENTORY[item.productId];
      if (inv) {
        if (order.outletId === 'toko-1') {
          inv.t1Stock += item.qty;
        } else {
          inv.t2Stock += item.qty;
        }
      }
    }
  }

  order.status = newStatus;
  order.updatedAt = new Date().toISOString();

  return c.json({ success: true, order });
});

// 7. Analytics & Performance Dashboard
app.get('/analytics/dashboard', requireAuth, (c) => {
  // Base Inventory Calculations
  const totalToko1Stock = Object.values(INVENTORY).reduce((acc, curr) => acc + curr.t1Stock, 0);
  const totalToko2Stock = Object.values(INVENTORY).reduce((acc, curr) => acc + curr.t2Stock, 0);
  const lowStockToko2Count = Object.values(INVENTORY).filter((curr) => curr.t2Stock <= curr.minAlert).length;
  const lowStockToko1Count = Object.values(INVENTORY).filter((curr) => curr.t1Stock <= curr.minAlert).length;

  // Stock Valuation Calculation (Based on Cost & Selling Price)
  const toko1Valuation = PRODUCTS.reduce((acc, p) => {
    const inv = INVENTORY[p.id]?.t1Stock || 0;
    return acc + inv * p.costPrice;
  }, 0);

  const toko2Valuation = PRODUCTS.reduce((acc, p) => {
    const inv = INVENTORY[p.id]?.t2Stock || 0;
    return acc + inv * p.costPrice;
  }, 0);

  // Transfer Metrics
  const pendingTransfersCount = TRANSFERS.filter((t) => t.status === 'REQUESTED').length;
  const inTransitTransfersCount = TRANSFERS.filter((t) => t.status === 'DISPATCHED').length;
  const pendingOnlineOrdersCount = ONLINE_ORDERS.filter((o) => o.status === 'PENDING').length;

  // Segmented Orders & Revenues (exclude VOIDED POS orders, match reportsHelper realized online revenue)
  const activePosOrders = ORDERS.filter((o) => o.status !== 'VOIDED');
  const activeOnlineOrders = ONLINE_ORDERS.filter(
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
  const salesTrend = buildSalesTrend7Days(ORDERS, ONLINE_ORDERS, 'ALL');

  // Cache-Control for High Speed & Cold Start Mitigation
  c.header('Cache-Control', 's-maxage=5, stale-while-revalidate=30');

  return c.json({
    kpis: {
      totalProducts: PRODUCTS.length,
      totalToko1Stock,
      totalToko2Stock,
      lowStockToko2Count,
      lowStockToko1Count,
      pendingTransfersCount,
      inTransitTransfersCount,
      pendingOnlineOrdersCount,
      totalOrdersToday: ORDERS.length + ONLINE_ORDERS.length,
      posOrdersToday: ORDERS.length,
      onlineOrdersToday: ONLINE_ORDERS.length,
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
        pendingDispatchToToko2: TRANSFERS.filter((t) => t.fromOutletId === 'toko-1' && t.status === 'REQUESTED').length,
        inboundReturns: TRANSFERS.filter((t) => t.toOutletId === 'toko-1' && t.status === 'DISPATCHED').length,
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
        inTransitFromPusat: TRANSFERS.filter((t) => t.toOutletId === 'toko-2' && t.status === 'DISPATCHED').length,
        pendingRestockRequests: TRANSFERS.filter((t) => t.toOutletId === 'toko-2' && t.status === 'REQUESTED').length,
      },
    },
    salesTrend,
    recentOrders: ORDERS.slice(0, 5),
    recentOnlineOrders: ONLINE_ORDERS.slice(0, 5),
    toko1RecentOrders: toko1PosOrders.slice(0, 5),
    toko2RecentOrders: toko2PosOrders.slice(0, 5),
  });
});

// 8. Financial Report & Profit/Loss Analysis
app.get('/reports/financial', requireAuth, (c) => {
  const user = c.get('user') as SessionUser;
  const requestedOutlet = c.req.query('outletId');
  const outletId = requestedOutlet || (user.role === 'OWNER' || user.outletId === 'ALL' ? 'ALL' : user.outletId);
  if (!canAccessOutlet(user, outletId)) {
    return c.json({ success: false, error: 'Forbidden: Tidak memiliki akses ke laporan outlet ini' }, 403);
  }
  return c.json(buildFinancialReport(ORDERS, ONLINE_ORDERS, PRODUCTS, outletId));
});

app.get('/analytics/financial-report', requireAuth, (c) => {
  const user = c.get('user') as SessionUser;
  const requestedOutlet = c.req.query('outletId');
  const outletId = requestedOutlet || (user.role === 'OWNER' || user.outletId === 'ALL' ? 'ALL' : user.outletId);
  if (!canAccessOutlet(user, outletId)) {
    return c.json({ success: false, error: 'Forbidden: Tidak memiliki akses ke laporan outlet ini' }, 403);
  }
  return c.json(buildFinancialReport(ORDERS, ONLINE_ORDERS, PRODUCTS, outletId));
});

// Helper testing state accessors
export const _testing = {
  getInventory: () => INVENTORY,
  getProducts: () => PRODUCTS,
  getOrders: () => ORDERS,
  getOnlineOrders: () => ONLINE_ORDERS,
  getTransfers: () => TRANSFERS,
  setStock: (productId: string, t1: number, t2: number) => {
    if (INVENTORY[productId]) {
      INVENTORY[productId].t1Stock = t1;
      INVENTORY[productId].t2Stock = t2;
    }
  },
};

export default app;
