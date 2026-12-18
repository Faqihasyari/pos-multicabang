# AGENTS.md — pos-multicabang

Panduan kerja untuk agen AI (Antigravity, Muse, dll.) dan kontributor manusia
di repo ini. Baca file ini sebelum mengubah kode.

## Proyek
Sistem POS kasir, inventaris multi-outlet (Toko 1 Pusat & Gudang, Toko 2 Cabang),
dan etalase penjualan online (`/shop`). Referensi produk utama: Laporan Perancangan Sistem POS Multi-Cabang
(FR-01..FR-26, BR-01..BR-12, NFR-01..NFR-10) dan Proposal Capstone TI23B,
ditambah `PRD.md`, `SPEC.md`, `DESIGN.md`. Keputusan Rizqi 2026-12-18:
alur dibuat align dengan laporan, KECUALI tech stack tetap
Bun + Hono + React + PostgreSQL (bukan Laravel/MySQL/Blade di laporan).

- Frontend: Vite + React 19 + TanStack Router + Tailwind CSS v4, deploy Vercel
  (`https://pos.fizaa.me`).
- Backend: Hono + TypeScript/Bun di `src/server/`, deploy Coolify/Docker
  (`https://api.pos.fizaa.me`).
- Database: Neon PostgreSQL + Drizzle ORM (`src/db/schema.ts`).
- Storage gambar: S3-compatible, prefix ter-scope per proyek.

## Pembagian peran
- **Antigravity**: editor kode utama (fitur dan perbaikan besar).
- **Muse**: editor kecil + reviewer penuh (audit, review diff/commit,
  verifikasi produksi).
- **Rizqi**: pemilik keputusan produk dan aturan bisnis. Jika aturan bisnis
  tidak tertulis di PRD/docs, tanya Rizqi — jangan mengarang.

## Aturan wajib
1. **Jangan pernah commit secret.** Semua kredensial lewat environment variable
   (`.env` sudah di-gitignore; contoh placeholder di `.env.example`).
   Kunci payment sandbox pun hanya di env, tidak di kode/chat/repo.
2. **Harga dan stok ditentukan server.** Jangan percaya harga, total, atau
   qty dari client. Qty produk pcs bilangan bulat positif, produk curah desimal positif
   (mis. 0,25 kg) dengan konversi karungan ke satuan dasar; produk tidak dikenal
   ditolak, bukan diberi harga dari client.
3. **Otorisasi di server.** Pembatasan role/outlet tidak cukup di UI;
   endpoint non-publik wajib memeriksa autentikasi + role + outlet di backend.
   Route publik hanya: health, daftar outlet, katalog; checkout online
   wajib login pelanggan sesuai laporan.
4. **Mutasi stok harus atomik dan persisten.** Checkout, void, mutasi,
   opname, dan perubahan status pesanan online tidak boleh hanya mengubah
   state in-memory; kegagalan database harus menggagalkan request.
5. **Webhook payment wajib diverifikasi signature-nya** dan idempoten
   secara persisten sebelum status pembayaran diubah.
6. **Perubahan kecil dan terverifikasi.** Satu tiket = commit kecil yang
   bisa di-revert. Jalankan test dan typecheck sebelum push.
7. **Jangan mengubah skema database / env produksi tanpa memberi tahu Rizqi.**
   Migrasi dan perubahan env adalah keputusan eksplisit.
8. **Jangan mengklaim fitur selesai sebelum ada bukti** (test lulus,
   commit hash, atau verifikasi di URL produksi).

## Perintah
```bash
bun install
bun run dev        # dev server lokal
bun test           # test suite (tes DB butuh DATABASE_URL)
bunx tsc --noEmit  # typecheck
bun run build      # build produksi
```

## Konvensi
- Bahasa UI dan dokumentasi: Bahasa Indonesia. Nama variabel/fungsi: Inggris.
- Uang dalam rupiah bulat (integer), ditampilkan `font-mono tabular-nums`
  sesuai `DESIGN.md`.
- ID transaksi/order tidak boleh bisa ditebak dari waktu.
- Ikuti pola yang sudah ada di file sekitarnya; jangan refactor besar
  tanpa tiket khusus.
- Perbarui `docs/ARSITEKTUR_FLOW_DAN_E2E_TEST.md` bila alur bisnis berubah.

## Prioritas saat ini
Fase 1 fondasi aman (auth backend + RBAC server, hapus demo auto-login,
validasi input) sebelum integrasi payment sandbox apa pun.
Detail tiket ada pada prompt yang diberikan Rizqi ke masing-masing agen;
jangan menaruh temuan keamanan rinci di repo publik ini.
