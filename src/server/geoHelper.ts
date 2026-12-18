export interface GeoPoint {
  latitude: number;
  longitude: number;
}

export interface OutletGeoInfo {
  id: string;
  name: string;
  latitude?: number | null;
  longitude?: number | null;
  maxDeliveryRadiusKm?: number;
}

export function roundKm(km: number): number {
  return Math.round(km * 100) / 100;
}

export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const R = 6371; // Earth radius in km
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function evaluateDeliveryEligibility(roadDistanceKm: number, maxRadiusKm = 5): boolean {
  return roundKm(roadDistanceKm) <= roundKm(maxRadiusKm);
}

export async function computeRoadDistanceKm(
  from: GeoPoint,
  to: GeoPoint,
  useLiveOsrm = process.env.NODE_ENV !== 'test'
): Promise<{ distanceKm: number; source: 'osrm' | 'haversine_fallback' }> {
  if (useLiveOsrm) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1800);
      const url = `https://router.project-osrm.org/route/v1/driving/${from.longitude},${from.latitude};${to.longitude},${to.latitude}?overview=false`;
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);
      if (res.ok) {
        const data = await res.json();
        const meters = data?.routes?.[0]?.distance;
        if (typeof meters === 'number' && Number.isFinite(meters)) {
          return { distanceKm: roundKm(meters / 1000), source: 'osrm' };
        }
      }
    } catch {
      // Fallback to Haversine road factor silently
    }
  }

  const straightKm = haversineKm(from, to);
  return {
    distanceKm: roundKm(straightKm * 1.3),
    source: 'haversine_fallback',
  };
}

export async function evaluateStoreDistances(
  customerCoords: GeoPoint,
  outlets: OutletGeoInfo[],
  useLiveOsrm = process.env.NODE_ENV !== 'test'
) {
  const evaluated = await Promise.all(
    outlets.map(async (outlet) => {
      const lat = outlet.latitude ?? -6.72;
      const lng = outlet.longitude ?? 108.55;
      const maxRadiusKm = outlet.maxDeliveryRadiusKm ?? 5;
      const { distanceKm, source } = await computeRoadDistanceKm(
        customerCoords,
        { latitude: lat, longitude: lng },
        useLiveOsrm
      );
      return {
        outletId: outlet.id,
        outletName: outlet.name,
        roadDistanceKm: distanceKm,
        maxDeliveryRadiusKm: maxRadiusKm,
        deliveryEligible: evaluateDeliveryEligibility(distanceKm, maxRadiusKm),
        source,
      };
    })
  );

  evaluated.sort((a, b) => a.roadDistanceKm - b.roadDistanceKm);
  const nearest = evaluated[0];
  return {
    nearestOutletId: nearest?.outletId || 'toko-1',
    nearestOutletName: nearest?.outletName || 'Toko 1',
    roadDistanceKm: nearest?.roadDistanceKm ?? 0,
    maxDeliveryRadiusKm: nearest?.maxDeliveryRadiusKm ?? 5,
    deliveryEligible: nearest?.deliveryEligible ?? false,
    stores: evaluated,
  };
}
