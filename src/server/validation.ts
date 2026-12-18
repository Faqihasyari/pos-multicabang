import { z } from 'zod';

export const outletIdSchema = z.enum(['toko-1', 'toko-2']);

export const positiveQtySchema = z
  .number({ message: 'Qty harus berupa angka' })
  .positive('Qty harus bernilai positif');

export const positiveIntQtySchema = z
  .number({ message: 'Qty harus berupa angka' })
  .int('Qty harus bilangan bulat')
  .positive('Qty harus bilangan bulat positif');

export const cartItemSchema = z
  .object({
    productId: z.string().trim().min(1, 'productId wajib diisi'),
    qty: positiveQtySchema,
    unitName: z.string().trim().optional(),
    unitId: z.string().trim().optional(),
  })
  .passthrough();

export const posCheckoutSchema = z
  .object({
    outletId: outletIdSchema.optional(),
    onlineOrderId: z.string().trim().optional(),
    items: z.array(cartItemSchema).min(1, 'Keranjang belanja kosong'),
    paymentMethod: z.enum(['CASH', 'QRIS', 'DEBIT', 'TRANSFER']).optional(),
    cashReceived: z.number().nonnegative('Nominal bayar tidak boleh negatif').optional(),
  })
  .passthrough();

export const midtransChargeSchema = z
  .object({
    outletId: outletIdSchema.optional(),
    onlineOrderId: z.string().trim().optional(),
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
    landmark: z.string().trim().nullable().optional(),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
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
      .nonnegative('Jumlah stok fisik riil tidak boleh negatif'),
    reason: z.string().trim().min(1, 'Alasan penyesuaian wajib diisi (Aturan Bisnis 11)'),
    adjustedBy: z.string().trim().optional(),
  })
  .passthrough();

export const voidOrderSchema = z
  .object({
    reason: z.string().trim().min(1, 'Alasan pembatalan/retur wajib diisi (Proposal F-13)'),
    voidedBy: z.string().trim().optional(),
    refundKey: z.string().trim().min(1).optional(),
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

export const userRoleSchema = z.enum(['OWNER', 'WAREHOUSE', 'CASHIER', 'BRANCH_STAFF', 'CUSTOMER']);

export const adminCreateUserSchema = z.object({
  name: z.string().trim().min(2, 'Nama minimal 2 karakter'),
  email: z.string().trim().email('Format email tidak valid'),
  password: z.string().min(6, 'Password minimal 6 karakter'),
  role: userRoleSchema,
  outletId: z.string().trim().nullable().optional(),
  phone: z.string().trim().nullable().optional(),
  isActive: z.boolean().optional(),
});

export const adminUpdateUserSchema = z.object({
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').optional(),
  password: z.string().min(6, 'Password minimal 6 karakter').optional(),
  role: userRoleSchema.optional(),
  outletId: z.string().trim().nullable().optional(),
  phone: z.string().trim().nullable().optional(),
  isActive: z.boolean().optional(),
});

export const adminOutletSchema = z.object({
  name: z.string().trim().min(2, 'Nama gerai wajib diisi').optional(),
  address: z.string().trim().min(5, 'Alamat gerai wajib diisi').optional(),
  phone: z.string().trim().nullable().optional(),
  officialWhatsapp: z.string().trim().nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  maxDeliveryRadiusKm: z.number().positive('Radius maksimal harus positif').max(50).optional(),
  isPusat: z.boolean().optional(),
});

export const adminCategorySchema = z.object({
  name: z.string().trim().min(2, 'Nama kategori minimal 2 karakter'),
});

export const productUnitInputSchema = z.object({
  id: z.string().trim().optional(),
  unitName: z.string().trim().min(1, 'Nama satuan wajib diisi'),
  conversionToBase: z.number().positive('Konversi harus positif'),
  sellingPrice: z.number().int().nonnegative('Harga satuan harus integer non-negatif'),
  isDefault: z.boolean().optional(),
});

export const adminCreateProductSchema = z.object({
  sku: z.string().trim().min(2, 'SKU wajib diisi'),
  barcode: z.string().trim().optional(),
  name: z.string().trim().min(2, 'Nama produk wajib diisi'),
  category: z.string().trim().min(2, 'Kategori wajib diisi'),
  unit: z.string().trim().min(1, 'Satuan dasar wajib diisi'),
  allowDecimal: z.boolean().optional(),
  costPrice: z.number().int().nonnegative('HPP tidak boleh negatif'),
  sellingPrice: z.number().int().nonnegative('Harga jual tidak boleh negatif'),
  minAlert: z.number().nonnegative('Ambang batas minimum tidak boleh negatif').optional(),
  image: z.string().trim().nullable().optional(),
  isActive: z.boolean().optional(),
  units: z.array(productUnitInputSchema).optional(),
});

export const adminUpdateProductSchema = adminCreateProductSchema.partial();

export const transferDispatchSchema = z.object({
  courierName: z.string().trim().optional(),
  dispatchedBy: z.string().trim().optional(),
  items: z
    .array(
      z.object({
        productId: z.string().trim().min(1),
        qtyDispatched: z.number().positive('Jumlah kirim harus positif'),
      })
    )
    .optional(),
});

export const transferReceiveSchema = z.object({
  receivedBy: z.string().trim().optional(),
  notes: z.string().trim().optional(),
  items: z
    .array(
      z.object({
        productId: z.string().trim().min(1),
        qtyReceived: z.number().nonnegative('Jumlah diterima tidak boleh negatif'),
      })
    )
    .optional(),
});

export const transferRejectSchema = z.object({
  reason: z.string().trim().min(1, 'Alasan penolakan mutasi wajib diisi'),
});

export const customerRegisterSchema = z.object({
  name: z.string().trim().min(2, 'Nama lengkap minimal 2 karakter'),
  email: z.string().trim().email('Format email tidak valid'),
  password: z.string().min(6, 'Password minimal 6 karakter'),
  whatsapp: z.string().trim().min(8, 'Nomor WhatsApp minimal 8 digit'),
  address: z.string().trim().nullable().optional(),
  landmark: z.string().trim().nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
});

export const customerProfileSchema = z.object({
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').optional(),
  whatsapp: z.string().trim().min(8, 'Nomor WhatsApp minimal 8 digit').optional(),
  address: z.string().trim().nullable().optional(),
  landmark: z.string().trim().nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
});

export const adminCreateOutletSchema = z.object({
  id: z.string().trim().min(2, 'ID gerai wajib diisi').regex(/^[a-z0-9-]+$/, 'ID hanya huruf kecil, angka, dan tanda hubung'),
  name: z.string().trim().min(2, 'Nama gerai wajib diisi'),
  code: z.string().trim().min(2, 'Kode gerai wajib diisi').optional(),
  address: z.string().trim().min(5, 'Alamat gerai wajib diisi'),
  phone: z.string().trim().nullable().optional(),
  officialWhatsapp: z.string().trim().min(8, 'Nomor WhatsApp resmi wajib diisi'),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  maxDeliveryRadiusKm: z.number().positive().max(50).optional(),
  isPusat: z.boolean().optional(),
});
