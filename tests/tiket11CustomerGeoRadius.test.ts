import { describe, it, expect, beforeAll, beforeEach } from 'bun:test';
import app, { _testing } from '../src/server/app';
import { loginAs, authHeaders } from './helpers/authHelper';
import { evaluateDeliveryEligibility } from '../src/server/geoHelper';

describe('Tiket 11: Pelanggan Auth Wajib, Profil, Radius Jalan 5 km & UU PDP (TDD)', () => {
  let customerCookie = '';

  beforeAll(async () => {
    customerCookie = await loginAs('pelanggan@pos.id');
  });

  beforeEach(() => {
    _testing.setUseDb(false);
    _testing.clearIdempotency();
    _testing.setStock('p-1', 80, 20);
  });

  it('rejects unauthenticated guest checkout on POST /api/online-orders with 401', async () => {
    const guestRes = await app.request('/api/online-orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        outletId: 'toko-2',
        customerName: 'Tamu Tanpa Login',
        customerPhone: '081234567890',
        fulfillmentType: 'PICKUP',
        items: [{ productId: 'p-1', qty: 1 }],
      }),
    });
    expect(guestRes.status).toBe(401);
  });

  it('allows public customer registration (always assigning CUSTOMER role) and profile CRUD', async () => {
    const regRes = await app.request('/api/auth/register-customer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Sari Melati',
        email: 'sari.melati@gmail.com',
        password: 'password123',
        role: 'OWNER', // Privilege escalation attempt must be ignored
        whatsapp: '081234560001',
        address: 'Jl. Tuparev No. 14, Cirebon',
        landmark: 'Depan Apotek Sehat',
        latitude: -6.715,
        longitude: 108.545,
      }),
    });
    expect(regRes.status).toBe(201);
    const regData = await regRes.json();
    expect(regData.user.role).toBe('CUSTOMER');
    const cookie = regRes.headers.get('set-cookie')?.split(';')[0] || '';
    expect(cookie).toContain('pos_session=');

    const profRes = await app.request('/api/customer/profile', {
      headers: authHeaders(cookie),
    });
    expect(profRes.status).toBe(200);
    const prof = await profRes.json();
    expect(prof.profile.whatsapp).toBe('081234560001');
    expect(prof.profile.landmark).toBe('Depan Apotek Sehat');

    // Update profile
    const updRes = await app.request('/api/customer/profile', {
      method: 'PUT',
      headers: authHeaders(cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        name: 'Sari Melati Putri',
        whatsapp: '081234560002',
        address: 'Jl. Kesambi Dalam No. 5',
        landmark: 'Sebelah Masjid',
        latitude: -6.728,
        longitude: 108.552,
      }),
    });
    expect(updRes.status).toBe(200);
    const updated = await updRes.json();
    expect(updated.profile.nearestOutletId).toBe('toko-2');
    expect(updated.profile.deliveryEligible).toBe(true);
  });

  it('enforces exact 5.00 km road radius boundaries (4.99 allowed, 5.00 allowed, 5.01 rejected for DELIVERY)', async () => {
    const stores = [
      { id: 'toko-1', name: 'Toko 1', latitude: -6.7165, longitude: 108.5544, maxDeliveryRadiusKm: 5 },
      { id: 'toko-2', name: 'Toko 2', latitude: -6.7279, longitude: 108.5518, maxDeliveryRadiusKm: 5 },
    ];

    expect(evaluateDeliveryEligibility(4.99, 5)).toBe(true);
    expect(evaluateDeliveryEligibility(5.0, 5)).toBe(true);
    expect(evaluateDeliveryEligibility(5.01, 5)).toBe(false);

    // Real coordinate ~12 km away from Cirebon outlets (outside 5 km road distance)
    const farRes = await app.request('/api/online-orders', {
      method: 'POST',
      headers: authHeaders(customerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-2',
        customerName: 'Pelanggan Jauh',
        customerPhone: '081234567890',
        fulfillmentType: 'DELIVERY',
        deliveryAddress: 'Kec. Sumber Kab. Cirebon',
        latitude: -6.762,
        longitude: 108.475, // > 10 km away from Toko 2
        items: [{ productId: 'p-1', qty: 1 }],
      }),
    });
    expect(farRes.status).toBe(400);

    // Boundary 5.01 via road quote -> PICKUP still works!
    const pickupFarRes = await app.request('/api/online-orders', {
      method: 'POST',
      headers: authHeaders(customerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-2',
        customerName: 'Pelanggan Jauh Pickup',
        customerPhone: '081234567890',
        fulfillmentType: 'PICKUP',
        latitude: -6.762,
        longitude: 108.475,
        items: [{ productId: 'p-1', qty: 1 }],
      }),
    });
    expect(pickupFarRes.status).toBe(200);

    // Near coordinate (~0.5 km away) with DELIVERY allowed
    const nearRes = await app.request('/api/online-orders', {
      method: 'POST',
      headers: authHeaders(customerCookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        outletId: 'toko-2',
        customerName: 'Pelanggan Dekat',
        customerPhone: '081234567890',
        fulfillmentType: 'DELIVERY',
        deliveryAddress: 'Jl. Kesambi No. 50, Cirebon',
        latitude: stores[1].latitude + 0.002,
        longitude: stores[1].longitude + 0.002,
        items: [{ productId: 'p-1', qty: 1 }],
      }),
    });
    expect(nearRes.status).toBe(200);
    const nearData = await nearRes.json();
    expect(nearData.order.roadDistanceKm).toBeLessThanOrEqual(5);
  });

  it('supports UU PDP self-service customer account anonymization & erasure', async () => {
    const regRes = await app.request('/api/auth/register-customer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Hapus Akun Saya',
        email: 'hapus.akun@gmail.com',
        password: 'password123',
        whatsapp: '081234569999',
      }),
    });
    expect(regRes.status).toBe(201);
    const cookie = regRes.headers.get('set-cookie')?.split(';')[0] || '';

    const delRes = await app.request('/api/customer/account', {
      method: 'DELETE',
      headers: authHeaders(cookie),
    });
    expect(delRes.status).toBe(200);

    // Deleted customer cannot log in again
    const retryLogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'hapus.akun@gmail.com', password: 'password123' }),
    });
    expect([401, 403]).toContain(retryLogin.status);
  });
});
