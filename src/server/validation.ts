import { z } from 'zod';

export const outletIdSchema = z.enum(['toko-1', 'toko-2']);

export const positiveIntQtySchema = z
  .number({ message: 'Qty harus berupa angka' })
  .int('Qty harus bilangan bulat')
  .positive('Qty harus bilangan bulat positif');

export const cartItemSchema = z
  .object({
    productId: z.string().trim().min(1, 'productId wajib diisi'),
    qty: positiveIntQtySchema,
  })
  .passthrough();

export const posCheckoutSchema = z
  .object({
    outletId: outletIdSchema.optional(),
    items: z.array(cartItemSchema).min(1, 'Keranjang belanja kosong'),
    paymentMethod: z.enum(['CASH', 'QRIS', 'DEBIT', 'TRANSFER']).optional(),
    cashReceived: z.number().nonnegative('Nominal bayar tidak boleh negatif').optional(),
  })
  .passthrough();

export const midtransChargeSchema = z
  .object({
    outletId: outletIdSchema.optional(),
    items: z.array(cartItemSchema).min(1, 'Keranjang belanja kosong'),
    cashierName: z.string().trim().optional(),
  })
  .passthrough();

export const onlineOrderSchema = z
  .object({
    outletId: outletIdSchema.optional(),
    customerName: z.string().trim().optional(),
    customerPhone: z.string().trim().optional(),
    fulfillmentType: z.enum(['PICKUP', 'DELIVERY']).optional(),
    deliveryAddress: z.string().nullable().optional(),
    notes: z.string().optional(),
    items: z.array(cartItemSchema).min(1, 'Keranjang belanja tidak boleh kosong'),
  })
  .passthrough();

export const stockOpnameSchema = z
  .object({
    outletId: outletIdSchema.optional(),
    productId: z.string().trim().min(1, 'productId wajib diisi'),
    actualStock: z
      .number({ message: 'Jumlah stok fisik riil harus berupa angka' })
      .int('Jumlah stok fisik riil harus bilangan bulat')
      .nonnegative('Jumlah stok fisik riil tidak boleh negatif'),
    reason: z.string().trim().min(1, 'Alasan penyesuaian wajib diisi (Aturan Bisnis 11)'),
    adjustedBy: z.string().trim().optional(),
  })
  .passthrough();

export const voidOrderSchema = z
  .object({
    reason: z.string().trim().min(1, 'Alasan pembatalan/retur wajib diisi (Proposal F-13)'),
    voidedBy: z.string().trim().optional(),
  })
  .passthrough();

export const onlineOrderStatusSchema = z.object({
  status: z.enum(['PENDING', 'PROCESSING', 'READY', 'COMPLETED', 'CANCELLED']),
});

export const transferItemSchema = z
  .object({
    productId: z.string().trim().min(1, 'productId wajib diisi'),
    qtyRequested: positiveIntQtySchema,
  })
  .passthrough();

export const transferRequestSchema = z.union([
  z
    .object({
      items: z.array(transferItemSchema).min(1, 'Daftar item mutasi tidak boleh kosong'),
      fromOutletId: outletIdSchema.optional(),
      toOutletId: outletIdSchema.optional(),
      type: z.enum(['RESTOCK', 'RETURN']).optional(),
      courierName: z.string().nullable().optional(),
      notes: z.string().optional(),
    })
    .passthrough(),
  z
    .object({
      productId: z.string().trim().min(1, 'productId wajib diisi'),
      qtyRequested: positiveIntQtySchema,
      fromOutletId: outletIdSchema.optional(),
      toOutletId: outletIdSchema.optional(),
      type: z.enum(['RESTOCK', 'RETURN']).optional(),
      courierName: z.string().nullable().optional(),
      notes: z.string().optional(),
    })
    .passthrough(),
]);
