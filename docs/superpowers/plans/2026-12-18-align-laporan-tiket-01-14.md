# Align Laporan Perancangan (Tiket 01–14) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan ticket-by-ticket strictly respecting `Blocked by` edges. Do NOT skip TDD ("failing test -> minimal implementation -> passing test -> `bun test` + `tsc --noEmit` + `bun run build` -> commit").

**Goal:** Menyelaraskan seluruh sistem `pos-multicabang` (FR-01..26, BR-01..12, NFR-01..10) dengan Laporan Perancangan Sistem melalui 14 tiket berurutan yang aman di production.

**Architecture:** Bun + Hono REST API (`src/server/`), React 19 + TanStack Router + Tailwind CSS v4 (`src/routes/`, `src/components/`), Drizzle ORM + Neon PostgreSQL (`src/db/schema.ts`, `src/db/service.ts`). Migrasi skema memakai pola **expand-only** hingga seluruh pembaca/penulis lama dipensiunkan, dan migrasi ke Neon production hanya dijalankan setelah persetujuan eksplisit Rizqi.

**Tech Stack:** Bun, Hono, React 19, TanStack Router, Tailwind CSS v4, Recharts, Zod, Drizzle ORM, Neon PostgreSQL, Leaflet (Tiket 11), Midtrans Core API Sandbox (Tiket 09–10).

**Spec:** User prompt `Tiket Align Laporan — pos-multicabang` (18 Des 2026), `AGENTS.md`, `PRD.md`, `SPEC.md`, `DESIGN.md`.

## Global Constraints
- Bahasa UI dan dokumentasi: Bahasa Indonesia; nama simbol/kode: Bahasa Inggris.
- Uang dalam rupiah bulat (integer) dengan `font-mono tabular-nums`; stok curah memakai `DECIMAL(12,3)`.
- Panel auto-fill demo penuh di `/login` dipertahankan atas keputusan Rizqi (`VITE_ENABLE_DEMO_LOGIN !== 'false'`).
- Jangan commit secret apa pun (Midtrans Server Key, S3 key, DB URL hanya via env).
- Migrasi skema Drizzle & perubahan env production wajib persetujuan eksplisit Rizqi sebelum dijalankan.
- Setiap tiket: tulis failing test terlebih dahulu (TDD), implementasi minimal, lulus `bun test` + `tsc --noEmit` + `bun run build` (jika ada perubahan UI), commit kecil per tiket, laporkan hash + hasil tes + cara verifikasi Muse di `https://pos.fizaa.me`.

## Review Focus
1. **Stok curah desimal vs konversi karungan (Tiket 05/06/08):** Checkout `0,25 kg` atau `1 karung (25 kg)` pada produk `kg` tidak boleh terpotong sebagai integer `Math.floor` atau gagal Zod `.int()`, dan pembulatan rupiah subtotal tetap integer konsisten antara POS & `/shop`.
2. **Double-pull pesanan `#SMB` ke POS & double-refund (Tiket 08/10):** Dua kasir menarik pesanan `#SMB` yang sama secara bersamaan -> constraint `sales.online_order_id UNIQUE` memastikan hanya satu berhasil; dua permintaan refund -> `sale_returns.refund_key UNIQUE` mencegah refund ganda.
3. **Mutasi parsial & selisih barang rusak (Tiket 07):** Saat `qty_received < qty_shipped`, selisih wajib masuk `damaged_loss` di `stock_movements` & `audit_logs`, dan tidak pernah dikembalikan ke stok Toko 1.
4. **Boundary radius jalan 5 km & ongkir `/shop` (Tiket 11/12):** Uji persis di batas `4,99 / 5,00 / 5,01 km` dan subtotal `Rp29.999 / Rp30.000 / Rp49.999 / Rp50.000` di client dan di server (re-validasi saat checkout).
5. **Isolasi 5 peran & UU PDP (Tiket 04/11):** Pelanggan (`CUSTOMER`) ditolak `403` pada semua route internal; endpoint publik tidak boleh membocorkan PII pelanggan lain; HPP (`cost_price`) tidak dikirim ke katalog publik/peran non-berwenang.

---

## Dependency Graph & Ticket Overview

- **Tiket 01** (`Blocked by: None`): Verifikasi akhir bug production (`f57bd93..c118da0` — grafik 7 hari, flash RBAC, loading state, cross-tab sync, laporan flag panel Ganti Role).
- **Tiket 02** (`Blocked by: 01`): Expand skema Drizzle (`roles` 5 peran, koordinat+WA gerai, `customer_profiles`, `categories`, `products` HPP/`allow_decimal`, `product_units`, `stocks` `DECIMAL(12,3)` `UNIQUE(store,product)`, `stock_movements`, `audit_logs`, `stock_transfers`+`items` `damaged`, `online_orders` `road_distance_km`, `sales.online_order_id UNIQUE`, `sale_items.cost_price_snapshot`, `payments.midtrans_order_id UNIQUE`, `sale_returns.refund_key UNIQUE`) + seed idempoten + tes constraint DB.
- **Tiket 03** (`Blocked by: 02`): Konsolidasi Postgres sebagai sumber kebenaran penuh di atas skema expand Tiket 02, transaksi atomik + `stock_movements`, hilangkan in-memory operasional fallback di endpoint produksi, tes konkurensi + idempotency + UUID.
- **Tiket 04** (`Blocked by: 03`): RBAC 5 peran (`OWNER/ADMIN`, `CASHIER`, `WAREHOUSE`, `BRANCH_STAFF`, `CUSTOMER`) + Admin CRUD Pengguna & Gerai (koordinat & WA resmi) + tes akses lintas peran/gerai.
- **Tiket 05** (`Blocked by: 03`): Admin CRUD Produk/Kategori/Foto/HPP/Satuan Dasar/`allow_decimal`/`product_units` karungan, stok awal `0` otomatis di T1 & T2, boundary desimal & konversi karung, audit log perubahan harga/HPP.
- **Tiket 06** (`Blocked by: 05`): Monitoring stok terpadu T1 vs T2, halaman Kartu Stok (`stock_movements`), Opname & Restock manual wajib alasan + `audit_logs`.
- **Tiket 07** (`Blocked by: 06`): Mutasi T1 → T2 (ajukan dari T2, setujui/sesuaikan/tolak ber-alasan di T1, `DISPATCHED` potong T1, `RECEIVED` tambah T2, selisih `< dikirim` masuk `damaged_loss` + audit).
- **Tiket 11** (`Blocked by: 04`): Registrasi/login wajib `CUSTOMER`, profil pelanggan (nama, WA, alamat, patokan, koordinat), peta Leaflet + geocoding + jarak jalan raya 5 km, mekanisme koreksi/hapus data UU PDP.
- **Tiket 08** (`Blocked by: 05, 11`): POS tunai dengan satuan curah/karung, struk lengkap, dan tombol "Tarik Data Pesanan Online" (`#SMB`, `sales.online_order_id UNIQUE`, status online -> `COMPLETED` saat POS paid, tes tarik ganda).
- **Tiket 12** (`Blocked by: 11, 05`): Katalog online per gerai, aturan delivery min `Rp30.000` / ongkir `Rp5.000` / gratis `>= Rp50.000`, checkout `#SMB` via WA gerai **tanpa potong/reservasi stok**, riwayat & re-order validasi ulang harga/stok/jarak/ongkir; hapus alur lama potong stok saat `PROCESSING`.
- **Tiket 09** (`Blocked by: 08`): Integrasi Charge QRIS Dinamis Midtrans Sandbox, countdown UI, webhook verifikasi SHA-512 + nominal + `payments.midtrans_order_id UNIQUE`, idempoten.
- **Tiket 10** (`Blocked by: 09`): Retur transaksi lunas wajib alasan + Midtrans Refund API dengan `sale_returns.refund_key UNIQUE`, respons gateway tersimpan, rollback stok hanya jika refund sukses.
- **Tiket 13** (`Blocked by: 06, 08`): Laporan penjualan lengkap (filter tanggal, gerai, metode Tunai/QRIS, produk terlaris, referensi HPP, CSV) + Audit Log viewer menyeluruh (harga/HPP, opname, `damaged_loss`, refund, status online).
- **Tiket 14** (`Blocked by: 01-13`): Black box semua FR & boundary, uji katalog 500 produk (`<= 3 detik`), responsif 360px, backup & 1x restore test, dokumentasi UAT & urutan deploy/rollback, verifikasi live Muse di `https://pos.fizaa.me`.
