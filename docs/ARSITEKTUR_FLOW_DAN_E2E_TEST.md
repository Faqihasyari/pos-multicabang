# Dokumentasi Arsitektur, Alur Sistem (Flow), Deployment & Pengujian E2E

**Proyek:** Sistem Informasi Point of Sale (POS), Payment Gateway, dan Manajemen Persediaan Multi-Cabang dengan Layanan Pemesanan Sembako Online Berbasis Web  
**Referensi Utama:** `Proposal_POS_MultiCabang_Revisi.md` & Laporan Perancangan Sistem (`FR-01..26`, `BR-01..12`, `NFR-01..10`)  
**URL Produksi:**
- **Frontend (Vercel):** `https://pos.fizaa.me`
- **Backend API (Coolify / Docker):** `https://api.pos.fizaa.me`
- **Dokumentasi API Interaktif (Swagger/OpenAPI):** `https://api.pos.fizaa.me/api/docs` *(aktif jika `ENABLE_SWAGGER=true`)*

---

## 1. Arsitektur Teknis & Deployment

Sistem dibangun menggunakan arsitektur **decoupled full-stack** antara antarmuka web (SPA) dan layanan REST API:

| Komponen | Teknologi | Lokasi / File Kunci | Hosting |
| :--- | :--- | :--- | :--- |
| **Frontend Web App** | React 19, TanStack Router, Tailwind CSS v4, Motion, Lucide, Recharts, Leaflet | `src/routes/*`, `src/components/*`, `src/lib/apiClient.ts` | Vercel (`https://pos.fizaa.me`) |
| **Backend REST API** | Hono, `@hono/node-server`, TypeScript/Bun, Zod | `src/server/app.ts`, `src/server/*Helper.ts`, `src/server/openapi.ts` | Coolify via `Dockerfile` (`https://api.pos.fizaa.me`) |
| **Database & ORM** | Neon PostgreSQL, Drizzle ORM | `src/db/schema.ts`, `src/db/schemaExpanded.ts`, `src/db/service.ts`, `drizzle/0002_align_laporan_expand.sql` | Neon Serverless Postgres |
| **Object Storage** | S3-Compatible (`@aws-sdk/client-s3`) | `src/server/storage.ts` | S3 Dahono |
| **PWA & Offline Shell** | Service Worker (`CACHE_NAME = pos-sembako-v2`) | `public/sw.js`, `public/site.webmanifest` | Vercel Static Assets |

### Jembatan Frontend ke Backend (`VITE_API_URL`)
- Pada mode produksi terpisah, `src/lib/apiClient.ts` (`installApiBaseUrl()`) mencegat pemanggilan `fetch('/api/...')` dan mengarahkannya ke `import.meta.env.VITE_API_URL` (`https://api.pos.fizaa.me`) dengan `credentials: 'include'`.
- Middleware CORS backend (`src/server/app.ts`) bersifat **fail-closed** di production berdasarkan `CORS_ORIGIN` (`https://pos.fizaa.me`) dan memasang security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `CSP`).

---

## 2. Skema Database PostgreSQL & Migrasi Expand

- Skema aktif tersinkron di `src/db/schema.ts` + tabel ekspansi laporan di `src/db/schemaExpanded.ts` dan skrip SQL idempoten `drizzle/0002_align_laporan_expand.sql`.
- **Peran Laporan (5 Peran, `FR-01..03`):**
  1. `OWNER` (Pemilik / Admin HQ — konsolidasi & manajemen semua gerai)
  2. `WAREHOUSE` (Gudang Toko 1 — stok, opname, kirim mutasi T1)
  3. `CASHIER` (Kasir gerai — POS, struk, tarik `#SMB`, retur/refund)
  4. `BRANCH_STAFF` (Petugas Toko 2 — ajukan & terima mutasi T2, POS cabang)
  5. `CUSTOMER` (Pelanggan web `/shop` — belanja, profil alamat/koordinat, riwayat `#SMB`)

> **Catatan Migrasi Produksi:** File `drizzle/0002_align_laporan_expand.sql` disiapkan dalam pola **expand-first** dan hanya boleh dijalankan ke Neon PostgreSQL produksi setelah mendapat persetujuan eksplisit **Rizqi** (pemilik produk) serta selesai verifikasi backup.

---

## 3. Alur Operasional Detail (*End-to-End Business Flows*)

```mermaid
flowchart TD
    subgraph Auth ["1. Autentikasi, 5 Peran & CRUD Admin (/login, /settings)"]
        L["/login (Staff Demo/Login + Daftar Pelanggan)"] --> O["OWNER (Semua Cabang + CRUD User/Gerai)"]
        L --> W["WAREHOUSE Toko 1"]
        L --> C1["CASHIER Toko 1 / Toko 2"]
        L --> B2["BRANCH_STAFF Toko 2"]
        L --> CU["CUSTOMER (/shop)"]
    end

    subgraph Master ["2. Master Produk, Curah & Kartu Stok (/inventory)"]
        MP["Master Produk + HPP (Rahasia Internal) + Kategori + Satuan Karung 25/50kg & Curah Desimal"]
        KS["Kartu Stok Real-Time (/api/inventory/movements) + Opname Wajib Alasan"]
    end

    subgraph POS ["3. Kasir POS, Tarik #SMB & QRIS Dinamis (/pos)"]
        P0["Tarik Pesanan #SMB (PENDING/PROCESSING/READY) -> Masuk Keranjang + Ongkir"]
        P1["Pilih Tunai (Cek Kurang Bayar) atau QRIS Dinamis (Hitung Mundur 15 Menit)"]
        P2["Webhook Midtrans SHA-512 Idempoten -> Settlement 1x & Pesanan Online COMPLETED"]
        P3["Retur/Void Wajib Alasan -> API Refund Midtrans (refund_key Unik) + Rollback Stok"]
    end

    subgraph Shop ["4. Toko Online Wajib Login & Radius 5 km (/shop)"]
        S1["Profil Pelanggan + Pin Leaflet / GPS -> Hitung Jarak Jalan ke T1 & T2"]
        S2{"Jarak <= 5,00 km?"}
        S2 -->|"Ya"| S3["Delivery: Min Rp30rb, Ongkir Rp5rb (<50rb) / Gratis (>=50rb)"]
        S2 -->|"Tidak (>5,00 km)"| S4["Delivery Nonaktif -> Diarahkan Pick-Up Toko Terdekat"]
        S3 --> S5["Simpan #SMB (TANPA Potong Stok) -> Buka wa.me Gerai Resmi + Riwayat/Re-Order"]
        S4 --> S5
    end

    subgraph Inv ["5. Mutasi T1 -> T2 & Barang Rusak (/transfers)"]
        M1["REQUESTED -> DISPATCHED (Sesuaikan Qty Kirim, Potong T1 Atomik)"]
        M1 --> M2["RECEIVED (Terima < Kirim -> Selisih Otomatis DAMAGED_LOSS + Audit Log)"]
        M1 --> M3["REJECTED (Wajib Alasan Penolakan, Tanpa Potong Stok)"]
    end
```

### 3.1. Master Produk, HPP, Curah & Karungan (`FR-04..06`, `BR-02/03`)
- Admin (`OWNER`) mengelola produk/kategori/HPP/foto (magic-bytes validated S3)/satuan di `/inventory` (`AdminProductModal.tsx`).
- Harga jual POS dan katalog `/shop` berasal dari master yang sama. HPP (`costPrice`) disembunyikan dari publik & role `CUSTOMER`.
- Produk curah (`allowDecimal=true`) mendukung pecahan bebas (mis. `0.25`, `0.5`, `1` kg) dan unit konversi `Karung 25 KG` / `Karung 50 KG` yang memotong stok dasar `kg` secara proporsional. Produk `PCS` tetap wajib bilangan bulat positif.

### 3.2. Stok Terpadu, Kartu Stok & Mutasi Barang Rusak (`FR-07..13`, `BR-01/08`)
- Setiap transaksi POS, retur/void, stock opname, maupun kirim/terima mutasi otomatis menulis **Kartu Stok** (`GET /api/inventory/movements`).
- Penolakan permintaan mutasi (`POST /api/transfers/:id/reject`) wajib menyertakan alasan.
- Jika penerima menginput `qtyReceived < qtyDispatched`, selisihnya otomatis dicatat sebagai `DAMAGED_LOSS` di Kartu Stok serta `TRANSFER_DAMAGED_LOSS` di Audit Log tanpa mengembalikan barang rusak ke stok Toko 1.

### 3.3. POS Tunai, Tarik `#SMB`, QRIS Dinamis & Refund Midtrans (`FR-14..18`, `BR-05/06/07`)
- Kasir dapat menarik pesanan online `#SMB` yang aktif untuk gerainya (`GET /api/pos/pullable-online-orders`), otomatis memasukkan item & ongkir, dan mengunci pesanan dengan constraint penarikan tunggal (`pos-pulled:${onlineOrderId}`, `409 Conflict` bila ditarik bersamaan).
- **QRIS Dinamis (`MidtransQrisModal.tsx` & `src/server/midtransHelper.ts`):**
  - Mendukung mode **Live Sandbox** (bila `MIDTRANS_SERVER_KEY` dikonfigurasi di Coolify env) maupun **Simulasi Terverifikasi SHA-512** (bila env key belum diisi).
  - Nominal terkunci di tagihan server, dilengkapi hitung mundur kedaluwarsa (`15 menit`) dan tombol **Cek Status Pembayaran**.
  - `POST /api/pos/midtrans/webhook` memverifikasi signature SHA-512 + nominal `gross_amount` + status kedaluwarsa sebelum menyelesaikan order & memotong stok tepat 1x (idempoten).
- **Retur & Refund (`POST /api/pos/orders/:id/refund` & `/void`):**
  - Wajib alasan retur. Untuk transaksi `QRIS_MIDTRANS`, server memanggil Midtrans Refund API dengan `refund_key` unik; jika gateway gagal/timeout (`502`), status transaksi & stok tidak diubah sama sekali.

### 3.4. Pelanggan Wajib Login, Radius 5 km & Checkout WhatsApp (`FR-19..24`, `BR-09..12`, `NFR-07`)
- Tamu tanpa login diarahkan ke `/login` (mendukung tab **Daftar Pelanggan** + login staf/demo).
- Pelanggan dapat mengatur titik pin peta Leaflet/GPS serta koreksi/hapus akun mandiri (`DELETE /api/customer/account`, UU PDP).
- Radius jalan raya maksimal **5,00 km** ke gerai terdekat (diatas `5,00 km` -> Delivery dinonaktifkan dan diarahkan ke Pick-Up).
- Checkout `/shop` menyimpan order `#SMB` **tanpa memotong stok** (penghapusan pemotongan prematur saat `PROCESSING`) dan membuka tautan `wa.me` resmi gerai. Pemotongan stok terjadi saat transaksi dibayar/dilunasi di POS.

### 3.5. Laporan Penjualan & Log Audit Sistem (`FR-25..26`)
- `/reports` mendukung filter **Cabang**, **Rentang Tanggal (`startDate`–`endDate`)**, dan **Metode Pembayaran (`ALL` / `CASH` / `QRIS_MIDTRANS`)**, ringkasan **Produk Terlaris Top 5**, grafik tren 7 hari Recharts, HPP/margin, serta **Export CSV server-side** (`/api/reports/financial/export`).
- Tab **Log Audit Sistem** (`OWNER`) menampilkan seluruh perubahan kritis (`PRICE_HPP_CHANGE`, `STOCK_OPNAME`, `TRANSFER_DAMAGED_LOSS`, `POS_REFUND`, `ONLINE_ORDER_STATUS_CHANGE`).

---

## 4. Verifikasi Otomatis, Runbook Deploy, Backup/Restore & UAT (Tiket 14)

### 4.1. Automated Test Suite (`bun test`)
Seluruh skenario bisnis, batas boundary, konkurensi DB, NFR katalog 500 produk (`<= 3 detik`), keamanan RBAC/CORS/secret, dan simulasi/refund QRIS tercakup pada suite `tests/*.test.ts`.

### 4.2. Urutan Deploy Production yang Aman & Rollback
1. **Persetujuan Rizqi:** Pastikan jadwal migrasi DB & perubahan env disetujui pemilik produk.
2. **Backup Pre-Deploy (Wajib):** Buat snapshot/branch Neon PostgreSQL (`pg_dump` / Neon instant branch) sebelum menjalankan SQL apa pun.
3. **Migrasi Database Expand (`0002_align_laporan_expand.sql`):** Jalankan skrip expand-only terhadap Neon setelah backup terverifikasi. (Kode backend bersifat mundur-kompatibel sehingga zero-downtime).
4. **Deploy Backend (Coolify):** Push ke `main` -> verifikasi `GET https://api.pos.fizaa.me/api/health` mengembalikan `200 OK` dan `db: true`. *(Bila berintegrasi ke Midtrans nyata, tambahkan `MIDTRANS_SERVER_KEY` hanya di Coolify Environment Variables, bukan di kode/Vercel).*
5. **Deploy Frontend (Vercel):** Vercel build otomatis (`VITE_API_URL=https://api.pos.fizaa.me`) -> verifikasi `https://pos.fizaa.me` memuat halaman `/login` & `/shop` tanpa error konsol.
6. **Prosedur Rollback Cepat:**
   - **Frontend/Backend:** Redeploy commit stable sebelumnya melalui Dashboard Vercel & Coolify dalam 1 klik.
   - **Database:** Kembalikan ke branch/snapshot Neon sebelum migrasi jika terjadi anomali data (`0002` tidak melakukan `DROP` kolom sehingga aplikasi versi sebelumnya tetap berjalan aman sebelum rollback penuh).

### 4.3. Prosedur Uji Backup & Restore (Sebelum Serah Terima)
1. Ekspor dump database Neon staging/prod menggunakan `pg_dump "$DATABASE_URL" -Fc -f backup_pos.dump` (atau buat Neon Branch baru).
2. Restore ke database uji kosong: `pg_restore -d "$TEST_RESTORE_DATABASE_URL" backup_pos.dump`.
3. Validasi jumlah baris di `outlets`, `users`, `products`, `inventory`, `orders`, `online_orders`, dan `idempotency_keys` cocok 100% serta aplikasi bisa login & checkout di instance restore tersebut.

### 4.4. Daftar Periksa Verifikasi Staging/Produksi & UAT (Rizqi & Muse)
- **Responsif & Lintas Perangkat (`NFR`):** Uji pada lebar layar `360px` (mobile) tanpa *horizontal overflow* di `/shop`, `/pos`, dan `/reports`, serta pada 2 browser desktop (Chrome/Edge & Firefox) + 1 browser mobile.
- **Uji Black Box di `https://pos.fizaa.me`:**
  1. Login sebagai `OWNER`, `Kasir T1`, `Kasir T2`, dan `Pelanggan` -> pastikan RBAC & isolasi outlet aktif tanpa flash data gerai lain.
  2. Buat order `/shop` dengan pin jarak `<= 5 km` vs `> 5 km`, lalu checkout WA `#SMB`.
  3. Login `Kasir T1` -> **Tarik Pesanan `#SMB`** -> bayar **QRIS Simulasi** (tunggu/cek timer & settlement) -> cek **Riwayat & Retur** -> proses **Refund QRIS** -> pastikan stok kembali & tercatat di **Kartu Stok** & **Log Audit**.
  4. Uji filter tanggal/metode & **Export CSV** di `/reports`.
- **Target UAT:** Pemilik (1 orang), Kasir Toko 1 & Toko 2 (2 orang), Pelanggan ($\ge 3$ orang) — target kelayakan $\ge 80\%$ responden memberi skor $\ge 4/5$.
