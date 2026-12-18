# Dokumentasi Arsitektur, Alur Sistem (Flow), Rekomendasi Pengembangan, dan Pengujian E2E

**Proyek:** Sistem Informasi Point of Sale (POS), Payment Gateway, dan Manajemen Persediaan Multi-Cabang dengan Layanan Pemesanan Sembako Online Berbasis Web  
**Referensi Utama:** `Proposal_POS_MultiCabang_Revisi.md`  
**URL Produksi:**
- **Frontend (Vercel):** `https://pos.fizaa.me`
- **Backend API (Coolify / Docker):** `https://api.pos.fizaa.me`
- **Dokumentasi API Interaktif (Swagger/OpenAPI):** `https://api.pos.fizaa.me/api/docs` *(aktif jika `ENABLE_SWAGGER=true`)*

---

## 1. Arsitektur Teknis & Deployment

Sistem dibangun menggunakan arsitektur **decoupled full-stack** antara antarmuka web (SPA) dan layanan REST API:

| Komponen | Teknologi | Lokasi / File Kunci | Hosting |
| :--- | :--- | :--- | :--- |
| **Frontend Web App** | React 19, TanStack Router, Tailwind CSS v4, Motion, Lucide Icons | `src/routes/*`, `src/components/*`, `src/lib/apiClient.ts` | Vercel (`https://pos.fizaa.me`) |
| **Backend REST API** | Hono, `@hono/node-server`, TypeScript/Bun | `src/server/app.ts`, `src/server/server.ts`, `src/server/openapi.ts` | Coolify via `Dockerfile` (`https://api.pos.fizaa.me`) |
| **Database & ORM** | Neon PostgreSQL, Drizzle ORM | `src/db/schema.ts`, `src/db/client.ts`, `src/db/service.ts`, `src/db/seed.ts` | Neon Serverless Postgres |
| **PWA & Offline Shell** | Service Worker (`CACHE_NAME = pos-sembako-v2`) | `public/sw.js`, `public/site.webmanifest` | Vercel Static Assets |

### Jembatan Frontend ke Backend (`VITE_API_URL`)
- Pada mode produksi terpisah, `src/lib/apiClient.ts` (`installApiBaseUrl()`) mencegat seluruh pemanggilan `fetch('/api/...')` di browser dan otomatis mengarahkannya ke `import.meta.env.VITE_API_URL` (`https://api.pos.fizaa.me`).
- Pada backend (`src/server/app.ts`), middleware CORS membaca `CORS_ORIGIN` (`https://pos.fizaa.me,http://localhost:3000`) agar pertukaran data lintas origin berjalan aman.

---

## 2. Skema Database PostgreSQL (7 Enum & 12 Tabel)

Didefinisikan di `src/db/schema.ts` dan di-seed secara idempoten melalui `bun run db:seed` (`src/db/seed.ts`):

### A. PostgreSQL Enums
1. `user_role`: `OWNER`, `WAREHOUSE`, `CASHIER`, `BRANCH_STAFF`
2. `outlet_type`: `STORE_WAREHOUSE`, `STORE_BRANCH`
3. `transfer_status`: `REQUESTED`, `DISPATCHED`, `RECEIVED`, `CANCELLED`
4. `transfer_type`: `RESTOCK`, `RETURN`, `REBALANCE`
5. `online_order_status`: `PENDING`, `PROCESSING`, `READY`, `COMPLETED`, `CANCELLED`
6. `fulfillment_type`: `PICKUP`, `DELIVERY`
7. `order_status`: `COMPLETED`, `VOIDED`

### B. Tabel Relasional
1. **`outlets`**: Master gerai (`toko-1` Pusat & Gudang, `toko-2` Cabang Satelit).
2. **`users`**: 5 akun RBAC proposal dengan password ter-hash `scryptSync` (`owner@pos.id`, `gudang@pos.id`, `kasir1@pos.id`, `kasir2@pos.id`, `staf2@pos.id`).
3. **`products`**: Master 12 produk sembako (`sku`, `barcode`, `cost_price`/HPP, `selling_price`).
4. **`inventory`**: Saldo stok terisolasi per pasangan `(outlet_id, product_id)` dan `min_alert_qty`.
5. **`orders`**: Transaksi kasir POS (`status`: `COMPLETED`/`VOIDED`, `payment_method`, `cash_received`, `cash_change`, `void_reason`, `voided_by`, `voided_at`).
6. **`order_items`**: Rincian item transaksi kasir POS.
7. **`stock_transfers`**: Header mutasi antar-cabang 2 arah (`from_outlet_id`, `to_outlet_id`, `type`, `status`, `courier_name`, `dispatched_by`, `received_by`).
8. **`transfer_items`**: Rincian kuantitas diajukan, dikirim, dan diterima.
9. **`online_orders`**: Pesanan pelanggan web (`/shop`) lengkap dengan `subtotal`, `delivery_fee`, `total_amount`, `fulfillment_type`, `delivery_address`, dan `status`.
10. **`online_order_items`**: Rincian item pesanan online.
11. **`stock_opname_logs`**: Jejak audit permanen penyesuaian stok fisik (`previous_stock`, `actual_stock`, `difference`, `reason`, `adjusted_by`).
12. **`idempotency_keys`**: Penyimpanan kunci idempotensi (`drizzle/0001_idempotency_keys.sql`) agar retry `POST /api/pos/checkout` & `POST /api/online-orders` aman tanpa memotong stok dua kali.

---

## 3. Alur Operasional Detail (*End-to-End Business Flows*)

```mermaid
flowchart TD
    subgraph Auth ["1. Autentikasi & Isolasi Peran (RBAC)"]
        L["/login (5 Aktor)"] --> O["Pemilik / HQ (OWNER)"]
        L --> T1["Gudang & Kasir Toko 1"]
        L --> T2["Kasir & Staf Toko 2"]
    end

    subgraph Dash ["2. Dashboard Terpisah (/dashboard)"]
        O --> DHQ["Dashboard HQ (?outlet=hq)"]
        O --> DT1["Dashboard Toko 1 (?outlet=toko-1)"]
        O --> DT2["Dashboard Toko 2 (?outlet=toko-2)"]
        T1 --> DT1
        T2 --> DT2
    end

    subgraph POS ["3. Kasir POS (/pos)"]
        P1["Scan Barcode / Pilih Produk"] --> P2{"Metode Bayar"}
        P2 -->|"Tunai"| P3["POST /api/pos/checkout<br/>Potong Stok Atomik + Struk"]
        P2 -->|"QRIS Sandbox"| P4["POST /api/pos/midtrans/charge<br/>Webhook Settlement Idempoten"]
        P3 --> P5["Riwayat & Retur (POST /api/pos/orders/:id/void)<br/>Wajib Alasan + Rollback Stok"]
        P4 --> P5
    end

    subgraph Shop ["4. Toko Online (/shop & /online-orders)"]
        S1["Pilih Cabang & Produk"] --> S2{"Layanan"}
        S2 -->|"Delivery"| S3["Min Rp30.000 | Ongkir Rp5.000 (<50rb) / Gratis (>=50rb)"]
        S2 -->|"Pickup"| S4["Tanpa Min | Ongkir Rp0"]
        S3 --> S5["Order PENDING + Draft WhatsApp"]
        S4 --> S5
        S5 --> S6["Polling Alert Kasir (TopBar, Sidebar, POS)"]
        S6 --> S7["PROCESSING (Potong Stok) -> READY -> COMPLETED<br/>atau CANCELLED (Rollback Stok)"]
        S5 --> S8["Pesanan Saya: Lacak + Chat WA + 1-Klik Re-Order"]
    end

    subgraph Inv ["5. Inventaris, Mutasi 3-Tahap & Audit"]
        M1["REQUESTED (Stok Diam)"] --> M2["DISPATCHED (Potong Stok Asal)"]
        M2 --> M3["RECEIVED (Tambah Stok Tujuan)"]
        SO["Stock Opname (/inventory)<br/>Hitung Fisik + Selisih + Alasan Wajib"]
    end

    subgraph Rep ["6. Laporan Keuangan (/reports)"]
        R1["Omzet, HPP, Laba Kotor, Margin % + Ekspor CSV<br/>(Terkunci per cabang untuk staf, kecualikan VOIDED)"]
    end
```

### 3.1. Autentikasi, RBAC & Navigasi Terpisah
- **File:** `src/routes/login.tsx`, `src/lib/authStore.ts`, `src/components/layout/sidebar.tsx`, `src/components/layout/top-bar.tsx`
- **Mekanisme:**
  - **Pemilik (`OWNER`)** dapat melihat konsolidasi HQ maupun berpindah ke **Dashboard Toko 1** dan **Dashboard Toko 2**, serta mengganti cabang aktif di `/pos` dan `/reports`.
  - **Staf Cabang (`toko-1` / `toko-2`)** terkunci otomatis di sidebar, dashboard, terminal POS, dan laporan keuangan sesuai cabang penempatan masing-masing.

### 3.2. Dashboard Real-Time per Cabang
- **File:** `src/routes/dashboard.tsx`, `src/components/dashboard/StoreDashboardView.tsx`
- **API:** `GET /api/analytics/dashboard`
- **Alur:**
  - **HQ (`?outlet=hq`):** Menampilkan omzet gabungan, total stok kedua cabang, mutasi *in-transit*, dan antrean pesanan online.
  - **Toko 1 (`?outlet=toko-1`):** Menampilkan omzet Toko 1, stok fisik gudang pusat, valuasi aset gudang, dan permintaan pengiriman ke Toko 2.
  - **Toko 2 (`?outlet=toko-2`):** Menampilkan omzet Toko 2, stok rak display, pasokan OTW dari pusat, dan jumlah SKU kritis.

### 3.3. Transaksi Kasir POS, Payment Gateway & Retur (F-04, F-05, F-13)
- **File:** `src/routes/pos.tsx`, `src/components/pos/MidtransQrisModal.tsx`, `src/components/pos/PosReturnModal.tsx`, `src/components/pos/ThermalReceiptModal.tsx`, `src/components/pos/ShiftModal.tsx`
- **Alur Pembayaran Tunai (`POST /api/pos/checkout`):**
  1. Validasi stok cabang aktif (*anti-negativity guard*).
  2. Pengurangan stok cabang secara atomik.
  3. Pencatatan shift kasir, kalkulasi kembalian, penyimpanan ke `orders`, dan cetak struk thermal.
- **Alur Pembayaran QRIS Midtrans Sandbox (`POST /api/pos/midtrans/charge` & `/webhook`):**
  1. Kasir membuat tagihan digital (`transactionStatus: 'pending'`). Stok **tidak** dipotong saat status masih `pending`.
  2. Saat pelanggan menyelesaikan pembayaran / simulasi *settlement*, webhook dipanggil ke `POST /api/pos/midtrans/webhook`.
  3. Server memeriksa `PROCESSED_WEBHOOK_IDS` (guard idempotensi) agar callback duplikat tidak pernah memotong stok dua kali.
  4. Status diubah menjadi `SETTLED`, pesanan tercatat sebagai `QRIS_MIDTRANS`, stok dipotong atomik, dan struk thermal dicetak.
- **Alur Pembatalan / Retur POS (`POST /api/pos/orders/:id/void`):**
  1. Kasir membuka modal **Riwayat & Retur** di `/pos`.
  2. Wajib mengisi alasan pembatalan/retur (tersedia pilihan cepat maupun input manual).
  3. Server mengubah status menjadi `VOIDED`, mengembalikan stok secara atomik ke cabang terkait, mencatat audit (`voidReason`, `voidedBy`, `voidedAt`), dan menolak retur ganda (*double-void*).

### 3.4. Toko Online, Aturan Delivery & 1-Klik Re-Order (F-14 s/d F-22)
- **File:** `src/routes/shop.tsx`, `src/components/shop/CompletedOrderModal.tsx`, `src/components/shop/CustomerOrderHistoryModal.tsx`, `src/routes/online-orders.tsx`, `src/lib/useOnlineOrderAlerts.ts`
- **Aturan Bisnis Checkout (`POST /api/online-orders`):**
  - `DELIVERY`: Minimal subtotal **Rp30.000** (di bawah Rp30.000 ditolak). Ongkos kirim **Rp5.000** untuk subtotal Rp30.000–Rp49.999, dan **Rp0 (Gratis)** untuk subtotal $\ge$ Rp50.000. Informasi radius pengiriman maksimal **5 km**.
  - `PICKUP`: Bebas minimal belanja dan ongkos kirim selalu **Rp0**.
- **Notifikasi Real-Time & Pengelolaan Kasir:**
  - Pesanan masuk berstatus `PENDING` (stok belum dipotong) dan menghasilkan tautan **WhatsApp** otomatis ke admin toko.
  - TopBar, Sidebar, dan POS melakukan *polling* setiap 15 detik ke `GET /api/online-orders/pending-count` dan memutar *audio chime* saat ada pesanan baru.
  - Saat kasir mengubah status ke `PROCESSING`, stok cabang dipotong atomik. Jika dibatalkan (`CANCELLED`), stok di-rollback otomatis.
- **Lacak Pesanan & 1-Klik Re-Order (`GET /api/online-orders?phone=...` & `/reorder`):**
  - Pelanggan memasukkan nomor WhatsApp (mendukung format `08...` maupun `628...`) untuk memantau status, chat ulang WhatsApp, atau menekan **Pesan Lagi** yang memvalidasi stok & harga terbaru di server.

### 3.5. Mutasi Stok 3-Tahap & Stock Opname (F-08, F-09, F-10)
- **File:** `src/routes/transfers.tsx`, `src/components/dashboard/live-tracking.tsx`, `src/routes/inventory.tsx`, `src/components/inventory/StockOpnameModal.tsx`
- **Mutasi 3-Tahap (2 Arah `Toko 1 ↔ Toko 2`):**
  1. `REQUESTED` (`POST /api/transfers/request`): Pengajuan kebutuhan/retur barang (stok kedua cabang tetap).
  2. `DISPATCHED` (`POST /api/transfers/:id/dispatch`): Gudang/cabang pengirim menyetujui & mengirim via kurir (stok pengirim langsung dipotong).
  3. `RECEIVED` (`POST /api/transfers/:id/receive`): Cabang tujuan mengonfirmasi penerimaan fisik (stok penerima bertambah).
- **Stock Opname (`POST /api/inventory/stock-opname`):**
  - Petugas menginput stok fisik riil, sistem menghitung selisih, mewajibkan alasan penyesuaian, memperbarui saldo stok, dan menyimpan log audit ke `stock_opname_logs`.

### 3.6. Laporan Keuangan, Grafik 7 Hari & Satu Sumber Kebenaran (F-11 & Fase 2)
- **File:** `src/routes/reports.tsx`, `src/components/dashboard/SalesTrendChart.tsx`, `src/server/reportsHelper.ts`, `src/db/service.ts`
- **API:** `GET /api/analytics/dashboard`, `GET /api/analytics/financial-report`, `GET /api/reports/financial`
- **Mekanisme:** Seluruh endpoint membaca langsung dari Neon PostgreSQL dalam satu sumber angka (`Toko 1 + Toko 2 = HQ`), menampilkan grafik tren penjualan 7 hari Recharts (breakdown per cabang & POS Offline vs Online), menghitung HPP, laba kotor, dan margin dari transaksi POS (`status !== 'VOIDED'`) dan pesanan online terkonfirmasi (`PROCESSING`, `READY`, `COMPLETED`).
- **Keamanan & Atomisitas (Fase 1 & 2):**
  - Autentikasi server via cookie `HttpOnly` (`POST /api/auth/login` + rate limit) dan RBAC + isolasi outlet (`OWNER` semua cabang; staf/kasir hanya cabang penempatannya), tersinkronisasi antar-tab via `BroadcastChannel` + `storage` event.
  - Seluruh mutasi stok berjalan dalam `db.transaction(...)` dengan guard `stock_qty >= qty`, validasi `zod`, harga server-authoritative, ID berbasis `crypto.randomUUID()`, dan header `Idempotency-Key`.

---

## 4. Rekomendasi Tambahan Alur (Next Roadmap — Fase 3)

1. **Integrasi Payment Gateway Publik (Poketo / Midtrans Asli di `/shop` & `/pos`)**
   - Menghubungkan metode `QRIS Instan` di `/shop` dengan payment gateway agar pembeli publik dapat menyelesaikan pembayaran langsung dan status pesanan berubah otomatis melalui webhook terverifikasi signature.
2. **Kalkulator Jarak Radius 5 KM Otomatis (Proposal F-15 & F-16)**
   - Menggunakan koordinat gerai Toko 1 (Jl. Pemuda) dan Toko 2 (Jl. Kesambi) serta lokasi pelanggan dengan formula *Haversine* untuk memilih cabang terdekat otomatis.
3. **CRUD Master Produk & Cetak PDF Laporan**
   - Menambahkan form tambah/edit produk serta pengaturan `min_alert_qty` dinamis per item di `/inventory`, plus opsi **Cetak Laporan Ringkasan PDF** di `/reports`.

---

## 5. Alur Pengujian End-to-End (E2E Testing)

### 5.1. Automated Test Suite (`bun test` — 70 Tests Across 13 Files)
Saat ini terdapat **70 automated tests** di 13 file suite (`tests/auth.test.ts`, `tests/validation.test.ts`, `tests/hardening.test.ts`, `tests/fase2Persistence.test.ts`, `tests/db.test.ts`, `tests/e2eFlows.test.ts`, `tests/posAndTransfer.test.ts`, `tests/onlineOrders.test.ts`, `tests/reports.test.ts`, `tests/stockOpname.test.ts`, `tests/storage.test.ts`, `tests/openapi.test.ts`, `tests/reviewFase1.test.ts`), mencakup keamanan RBAC/Zod/CORS/Magic Bytes, 5 alur E2E bisnis inti, idempotency, konsistensi KPI `Toko 1 + Toko 2 = HQ`, serta uji konkurensi atomik stok terakhir di Neon PostgreSQL:

| Suite / Flow | Skenario yang Diuji | Hasil |
| :--- | :--- | :--- |
| **E2E Flow 1** | Checkout POS Tunai → Cek Potong Stok T1 & Isolasi T2 → Cek Kenaikan Omzet Laporan → Void Transaksi dengan Alasan → Cek Rollback Stok & Omzet Kembali ke Baseline | **PASS** |
| **E2E Flow 2** | Midtrans QRIS Charge (`pending`, stok tidak berkurang) → Polling Status → Webhook `settlement` → Potong Stok 1x → Replay Webhook Duplikat (Idempoten, tidak potong stok lagi) | **PASS** |
| **E2E Flow 3** | Online Order Delivery (Rp36.500 + Ongkir Rp5.000) → Alert `pending-count` Kasir → Ubah Status `PROCESSING` (Potong Stok) → Cari Riwayat via `+62` → Validasi Re-Order → `CANCELLED` (Rollback Stok) | **PASS** |
| **E2E Flow 4** | Mutasi 3-Tahap (`REQUESTED` → `DISPATCHED` → `RECEIVED`) + Stock Opname Selisih `-1` dengan Alasan Wajib | **PASS** |
| **E2E Flow 5** | Konsistensi KPI Dashboard Terpisah (`Toko 1 + Toko 2 === HQ Total`) | **PASS** |
| **Security Gate** | `tests/openapi.test.ts` — Verifikasi `/api/docs` & `/api/openapi.json` mengembalikan `404` di production jika `ENABLE_SWAGGER` tidak aktif, dan `200` jika `ENABLE_SWAGGER=true` | **PASS** |

### 5.2. Rekomendasi Alur E2E Browser Automation (Playwright CI/CD)
Untuk melengkapi pengujian API di atas pada pipeline GitHub Actions / sebelum rilis:
1. **Customer Journey (`375px` & `1280px`):** Buka `/shop` → Tambah item `< Rp30.000` → Pilih `DELIVERY` (pastikan tombol checkout disabled) → Tambah qty hingga $\ge$ Rp50.000 (pastikan ongkir Gratis) → Checkout → Buka **Pesanan Saya** → Klik **Pesan Lagi**.
2. **Cashier Dual-Payment & Void (`/pos`):** Login sebagai `Kasir Toko 1` → Simulasi QRIS Sandbox hingga Struk Thermal tampil & stok berkurang → Buka **Riwayat & Retur** → Void transaksi → Pastikan stok bertambah kembali di UI.
3. **RBAC & Isolation Check:** Login sebagai `Kasir Toko 2` → Pastikan dashboard terkunci ke Toko 2, switcher outlet di `/pos` dan `/reports` tidak tampil, dan notifikasi lonceng TopBar memunculkan pesanan online baru untuk Toko 2.
