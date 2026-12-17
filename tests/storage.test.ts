import { describe, it, expect, afterEach } from 'bun:test';
import app from '../src/server/app';
import { loginAs, authHeaders } from './helpers/authHelper';
import {
  S3_ENDPOINT,
  S3_BUCKET,
  S3_REGION,
  PRODUCT_IMAGE_PREFIX,
  validateProductImageFile,
  buildProductImageKey,
  isS3Configured,
} from '../src/server/storage';

describe('S3 Product Image Storage Configuration & Validation', () => {
  const origAccessKey = process.env.ACCESS_KEY;
  const origSecretKey = process.env.SECRET_KEY;

  afterEach(() => {
    if (origAccessKey === undefined) delete process.env.ACCESS_KEY;
    else process.env.ACCESS_KEY = origAccessKey;

    if (origSecretKey === undefined) delete process.env.SECRET_KEY;
    else process.env.SECRET_KEY = origSecretKey;
  });

  it('should configure s3.dahono.com endpoint, bucket, region, and project-scoped prefix', () => {
    expect(S3_ENDPOINT).toBe('https://s3.dahono.com');
    expect(S3_BUCKET).toBe('bkt-2a45ca39de27ab13');
    expect(S3_REGION).toBe('us-east-1');
    expect(PRODUCT_IMAGE_PREFIX).toBe('pos-multicabang/products');
  });

  it('should validate image MIME types and max 5MB size limit', () => {
    expect(validateProductImageFile('image/png', 1024)).toEqual({ valid: true, ext: 'png' });
    expect(validateProductImageFile('image/jpeg', 2048)).toEqual({ valid: true, ext: 'jpg' });
    expect(validateProductImageFile('image/webp', 2048)).toEqual({ valid: true, ext: 'webp' });

    const invalidType = validateProductImageFile('application/pdf', 1024);
    expect(invalidType.valid).toBe(false);

    const tooLarge = validateProductImageFile('image/png', 6 * 1024 * 1024);
    expect(tooLarge.valid).toBe(false);
  });

  it('should build clean project-scoped S3 object keys', () => {
    const key = buildProductImageKey('Beras Pandan Wangi 5kg', 'jpg');
    expect(key.startsWith('pos-multicabang/products/beras-pandan-wangi-5kg-')).toBe(true);
    expect(key.endsWith('.jpg')).toBe(true);
  });

  it('should expose storage status endpoint and guard unconfigured uploads with 503', async () => {
    delete process.env.ACCESS_KEY;
    delete process.env.SECRET_KEY;
    expect(isS3Configured()).toBe(false);

    const ownerCookie = await loginAs('owner@pos.id');
    const statusRes = await app.request('/api/products/storage/status', {
      headers: authHeaders(ownerCookie),
    });
    expect(statusRes.status).toBe(200);
    const statusData = await statusRes.json();
    expect(statusData.endpoint).toBe('https://s3.dahono.com');
    expect(statusData.bucket).toBe('bkt-2a45ca39de27ab13');

    const form = new FormData();
    form.append('file', new File([new Uint8Array([1, 2, 3])], 'test.png', { type: 'image/png' }));
    const uploadRes = await app.request('/api/products/upload-image', {
      method: 'POST',
      headers: authHeaders(ownerCookie),
      body: form,
    });
    expect(uploadRes.status).toBe(503);
  });
});
