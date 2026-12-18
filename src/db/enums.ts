import { pgEnum } from 'drizzle-orm/pg-core';

export const userRoleEnum = pgEnum('user_role', [
  'OWNER',           // Pemilik / Super Admin
  'WAREHOUSE',       // Petugas Gudang Toko 1
  'CASHIER',         // Kasir Toko 1 / Toko 2
  'BRANCH_STAFF',    // Petugas Gerai Toko 2
  'CUSTOMER',        // Pelanggan E-Commerce (/shop)
]);

export const outletTypeEnum = pgEnum('outlet_type', [
  'STORE_WAREHOUSE', // Toko 1 (Pusat & Gudang)
  'STORE_BRANCH',    // Toko 2 (Cabang)
]);

export const transferStatusEnum = pgEnum('transfer_status', [
  'REQUESTED',       // Diajukan oleh Cabang/Pusat
  'DISPATCHED',      // Dikirim oleh Asal (In-Transit)
  'RECEIVED',        // Diterima & Diverifikasi oleh Tujuan
  'CANCELLED',       // Dibatalkan
]);

export const transferTypeEnum = pgEnum('transfer_type', [
  'RESTOCK',         // Toko 1 -> Toko 2 (Pasokan)
  'RETURN',          // Toko 2 -> Toko 1 (Retur Barang Rusak/Kadaluarsa)
  'REBALANCE',       // Toko 2 -> Toko 1 (Relokasi Kelebihan Stok)
]);

export const onlineOrderStatusEnum = pgEnum('online_order_status', [
  'PENDING',         // Menunggu konfirmasi pembayaran / verifikasi
  'PROCESSING',      // Sedang diproses / packing
  'READY',           // Siap diambil pelanggan / kurir
  'COMPLETED',       // Transaksi selesai
  'CANCELLED',       // Dibatalkan
]);

export const fulfillmentTypeEnum = pgEnum('fulfillment_type', [
  'PICKUP',          // Ambil di toko sendiri
  'DELIVERY',        // Dikirim kurir ke alamat
]);

export const orderStatusEnum = pgEnum('order_status', [
  'COMPLETED',       // Transaksi POS selesai
  'VOIDED',          // Transaksi dibatalkan / diretur (Proposal F-13)
]);
