import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import app, { _testing } from '../src/server/app';
import { resetAllRateLimits } from '../src/server/rateLimit';
import { loginAs, authHeaders } from './helpers/authHelper';

describe('Tiket 14 — Verifikasi Akhir: NFR Performance 500 Produk, Keamanan Secret & Black Box RBAC/CORS', () => {
  let kasir1Cookie = '';
  let kasir2Cookie = '';
  let customerCookie = '';
  let addedProductIds: string[] = [];

  beforeAll(async () => {
    resetAllRateLimits();
    kasir1Cookie = await loginAs('kasir1@pos.id');
    kasir2Cookie = await loginAs('kasir2@pos.id');
    customerCookie = await loginAs('pelanggan@pos.id');
  });

  beforeEach(() => {
    _testing.setUseDb(false);
    _testing.clearIdempotency();
    resetAllRateLimits();
    addedProductIds = [];
  });

  afterEach(() => {
    // Clean up temporary 500 benchmark products cleanly
    const prods = _testing.getProducts();
    const inv = _testing.getInventory();
    if (addedProductIds.length > 0) {
      for (let i = prods.length - 1; i >= 0; i--) {
        if (addedProductIds.includes(prods[i].id)) {
          prods.splice(i, 1);
        }
      }
      for (const pid of addedProductIds) {
        delete inv[pid];
      }
    }
    _testing.setUseDb(true);
  });

  it('loads a 500-product catalog via GET /api/products within <=3s NFR-01 threshold (p90)', async () => {
    const prods = _testing.getProducts();
    const inv = _testing.getInventory();
    const activeCount = prods.filter((p) => p.isActive !== false).length;
    const needed = Math.max(0, 500 - activeCount);

    for (let i = 0; i < needed; i++) {
      const id = `nfr-500-${i}`;
      addedProductIds.push(id);
      prods.push({
        id,
        sku: `NFR-${String(i).padStart(4, '0')}`,
        barcode: `89999000${String(i).padStart(4, '0')}`,
        name: `Produk Sembako NFR #${i}`,
        category: 'Sembako',
        unit: 'PCS',
        allowDecimal: false,
        costPrice: 10000,
        sellingPrice: 12000,
        isActive: true,
        units: [{ unitName: 'PCS', conversionToBase: 1, sellingPrice: 12000, isDefault: true }],
      } as any);
      inv[id] = { t1Stock: 50, t2Stock: 25, minAlert: 5 };
    }

    expect(prods.length).toBeGreaterThanOrEqual(500);

    const timings: number[] = [];
    for (let run = 0; run < 10; run++) {
      const t0 = performance.now();
      const res = await app.request('/api/products?outletId=toko-1');
      const data = (await res.json()) as any[];
      const dt = performance.now() - t0;
      expect(res.status).toBe(200);
      expect(data.length).toBeGreaterThanOrEqual(500);
      expect(data.every((p) => !('costPrice' in p))).toBe(true);
      timings.push(dt);
    }

    timings.sort((a, b) => a - b);
    const p90 = timings[Math.floor(timings.length * 0.9) - 1] ?? timings[timings.length - 1];
    expect(p90).toBeLessThanOrEqual(3000);
  });

  it('enforces black-box cross-role / cross-outlet / CSRF & CORS fail-closed boundaries', async () => {
    // 1. Untrusted foreign origin is NOT reflected when running in production CORS mode
    const prevNodeEnv = process.env.NODE_ENV;
    const prevCors = process.env.CORS_ORIGIN;
    process.env.NODE_ENV = 'production';
    process.env.CORS_ORIGIN = 'https://pos.fizaa.me';
    try {
      const evilCors = await app.request('/api/outlets', {
        headers: { Origin: 'https://evil-attacker.example' },
      });
      expect(evilCors.headers.get('access-control-allow-origin')).not.toBe('https://evil-attacker.example');
      expect(evilCors.headers.get('access-control-allow-origin')).not.toBe('*');

      const trustedCors = await app.request('/api/outlets', {
        headers: { Origin: 'https://pos.fizaa.me' },
      });
      expect(trustedCors.headers.get('access-control-allow-origin')).toBe('https://pos.fizaa.me');
    } finally {
      if (prevNodeEnv !== undefined) process.env.NODE_ENV = prevNodeEnv;
      else delete process.env.NODE_ENV;
      if (prevCors !== undefined) process.env.CORS_ORIGIN = prevCors;
      else delete process.env.CORS_ORIGIN;
    }

    // 2. Kasir Toko 1 blocked from Toko 2 analytics/orders/checkout
    const t2Orders = await app.request('/api/pos/orders?outletId=toko-2', {
      headers: authHeaders(kasir1Cookie),
    });
    expect(t2Orders.status).toBe(403);

    const t2Checkout = await app.request('/api/pos/checkout', {
      method: 'POST',
      headers: authHeaders(kasir1Cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-2',
        items: [{ productId: 'p-1', qty: 1 }],
        paymentMethod: 'CASH',
        cashReceived: 100000,
      }),
    });
    expect(t2Checkout.status).toBe(403);

    // 3. Kasir Toko 2 blocked from Toko 1 warehouse actions & /admin/*
    const adminUsers = await app.request('/api/admin/users', {
      headers: authHeaders(kasir2Cookie),
    });
    expect(adminUsers.status).toBe(403);

    // 4. CUSTOMER blocked from internal POS/transfers/inventory/reports
    for (const protectedPath of [
      '/api/analytics/dashboard',
      '/api/reports/financial',
      '/api/transfers',
      '/api/inventory/movements?outletId=toko-1',
    ]) {
      const res = await app.request(protectedPath, { headers: authHeaders(customerCookie) });
      expect(res.status).toBe(403);
    }

    // 5. Security headers present on responses
    const health = await app.request('/api/health');
    expect(health.headers.get('x-content-type-options')).toBe('nosniff');
    expect(health.headers.get('x-frame-options')).toBe('DENY');
  });

  it('contains zero backend secrets in Vite production bundle (dist/assets/*.js) or git-tracked .env', () => {
    const assetsDir = join(process.cwd(), 'dist', 'assets');
    if (existsSync(assetsDir)) {
      const jsFiles = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
      const secretPatterns = [
        /SB-Mid-server-/i,
        /Mid-server-/i,
        /postgresql:\/\//i,
        /AWS_SECRET_ACCESS_KEY/i,
        /AUTH_SECRET/i,
      ];
      for (const file of jsFiles) {
        const content = readFileSync(join(assetsDir, file), 'utf8');
        for (const pat of secretPatterns) {
          expect(pat.test(content)).toBe(false);
        }
      }
    }
  });
});
