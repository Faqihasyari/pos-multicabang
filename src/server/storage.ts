import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';

const rawEndpoint =
  process.env.ENDPOINT_URL ||
  process.env.S3_ENDPOINT ||
  process.env.DAHONO_S3_ENDPOINT ||
  'https://s3.dahono.com/bkt-2a45ca39de27ab13';

function parseS3Endpoint(input: string) {
  try {
    const parsed = new URL(input);
    const baseEndpoint = `${parsed.protocol}//${parsed.host}`;
    const bucketFromPath = parsed.pathname.replace(/^\/+|\/+$/g, '');
    return { baseEndpoint, bucketFromPath };
  } catch {
    return { baseEndpoint: 'https://s3.dahono.com', bucketFromPath: '' };
  }
}

const { baseEndpoint, bucketFromPath } = parseS3Endpoint(rawEndpoint);

export const S3_ENDPOINT = baseEndpoint;
export const S3_BUCKET =
  process.env.S3_BUCKET ||
  process.env.DAHONO_S3_BUCKET ||
  bucketFromPath ||
  'bkt-2a45ca39de27ab13';
export const S3_REGION =
  process.env.S3_REGION || process.env.DAHONO_S3_REGION || 'us-east-1';

export const PRODUCT_IMAGE_PREFIX = 'pos-multicabang/products';

const ALLOWED_IMAGE_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

function getCredentials() {
  const accessKeyId =
    process.env.ACCESS_KEY ||
    process.env.S3_ACCESS_KEY_ID ||
    process.env.DAHONO_S3_ACCESS_KEY ||
    '';
  const secretAccessKey =
    process.env.SECRET_KEY ||
    process.env.S3_SECRET_ACCESS_KEY ||
    process.env.DAHONO_S3_SECRET_KEY ||
    '';
  return { accessKeyId, secretAccessKey };
}

export function isS3Configured(): boolean {
  const { accessKeyId, secretAccessKey } = getCredentials();
  return Boolean(accessKeyId.trim() && secretAccessKey.trim() && S3_BUCKET);
}

let cachedClient: S3Client | null = null;

export function getS3Client(): S3Client {
  if (cachedClient) return cachedClient;
  const credentials = getCredentials();
  cachedClient = new S3Client({
    endpoint: S3_ENDPOINT,
    region: S3_REGION,
    credentials,
    forcePathStyle: true,
  });
  return cachedClient;
}

export function validateProductImageFile(
  contentType: string,
  sizeBytes: number
): { valid: true; ext: string } | { valid: false; error: string } {
  const normalizedType = contentType.toLowerCase().split(';')[0].trim();
  const ext = ALLOWED_IMAGE_TYPES[normalizedType];
  if (!ext) {
    return {
      valid: false,
      error: 'Format gambar tidak didukung. Gunakan JPG, PNG, WebP, atau GIF.',
    };
  }
  if (sizeBytes <= 0) {
    return { valid: false, error: 'File gambar kosong.' };
  }
  if (sizeBytes > MAX_IMAGE_BYTES) {
    return {
      valid: false,
      error: 'Ukuran gambar maksimal 5 MB.',
    };
  }
  return { valid: true, ext };
}

export function validateImageMagicBytes(
  bytes: Uint8Array,
  expectedExt?: string
): { valid: true; detectedExt: string } | { valid: false; error: string } {
  if (!bytes || bytes.length < 12) {
    return { valid: false, error: 'File gambar tidak valid atau korup (header terlalu pendek).' };
  }

  let detectedExt: string | null = null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    detectedExt = 'jpg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  else if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    detectedExt = 'png';
  }
  // GIF: GIF87a / GIF89a
  else if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    detectedExt = 'gif';
  }
  // WebP: RIFF....WEBP
  else if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    detectedExt = 'webp';
  }

  if (!detectedExt) {
    return {
      valid: false,
      error: 'Signature file tidak cocok dengan format gambar yang diizinkan (JPG, PNG, WebP, GIF).',
    };
  }

  if (expectedExt && expectedExt !== detectedExt) {
    return {
      valid: false,
      error: `Ekstensi/MIME gambar (${expectedExt}) tidak sesuai dengan isi file (${detectedExt}).`,
    };
  }

  return { valid: true, detectedExt };
}

export function buildProductImageKey(filenameOrId: string, ext: string): string {
  const safeBase = filenameOrId
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'product';
  return `${PRODUCT_IMAGE_PREFIX}/${safeBase}-${randomUUID().slice(0, 8)}.${ext}`;
}

export async function uploadProductImage(
  key: string,
  buffer: Buffer | Uint8Array,
  contentType: string
) {
  const client = getS3Client();
  await client.send(
    new PutObjectCommand({
      Bucket: S3_BUCKET,
      Key: key,
      Body: buffer,
      ContentType: contentType,
    })
  );
  return {
    key,
    bucket: S3_BUCKET,
    url: `${S3_ENDPOINT}/${S3_BUCKET}/${key}`,
    proxyUrl: `/api/products/image?key=${encodeURIComponent(key)}`,
  };
}

export async function getProductImageObject(key: string) {
  const client = getS3Client();
  return client.send(
    new GetObjectCommand({
      Bucket: S3_BUCKET,
      Key: key,
    })
  );
}

export async function deleteProductImage(key: string) {
  const client = getS3Client();
  return client.send(
    new DeleteObjectCommand({
      Bucket: S3_BUCKET,
      Key: key,
    })
  );
}
