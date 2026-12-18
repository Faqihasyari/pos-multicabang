import { useEffect, useRef, useState } from 'react';
import { MapPin, Navigation, Search, Loader2 } from 'lucide-react';

interface LeafletPinPickerProps {
  latitude: number | null;
  longitude: number | null;
  onChange: (lat: number, lng: number, resolvedAddress?: string) => void;
}

export function LeafletPinPicker({ latitude, longitude, onChange }: LeafletPinPickerProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<any>(null);
  const markerRef = useRef<any>(null);
  const [addressQuery, setAddressQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);

  const centerLat = latitude ?? -6.722;
  const centerLng = longitude ?? 108.553;

  useEffect(() => {
    if (typeof window === 'undefined' || !mapContainerRef.current) return;
    let cancelled = false;

    (async () => {
      const L = (await import('leaflet')).default;
      if (cancelled || !mapContainerRef.current) return;

      // Ensure Leaflet stylesheet is loaded safely once
      if (!document.getElementById('leaflet-css-cdn')) {
        const link = document.createElement('link');
        link.id = 'leaflet-css-cdn';
        link.rel = 'stylesheet';
        link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
        document.head.appendChild(link);
      }

      if (!mapInstanceRef.current) {
        const map = L.map(mapContainerRef.current).setView([centerLat, centerLng], 13);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          attribution: '&copy; OpenStreetMap',
        }).addTo(map);

        const pinIcon = L.divIcon({
          className: 'custom-pin',
          html: '<div style="width:18px;height:18px;border-radius:9999px;background:#10b981;border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35)"></div>',
          iconSize: [18, 18],
          iconAnchor: [9, 9],
        });

        const marker = L.marker([centerLat, centerLng], { icon: pinIcon, draggable: true }).addTo(map);
        marker.on('dragend', () => {
          const pos = marker.getLatLng();
          onChange(Number(pos.lat.toFixed(6)), Number(pos.lng.toFixed(6)));
        });

        map.on('click', (e: any) => {
          const lat = Number(e.latlng.lat.toFixed(6));
          const lng = Number(e.latlng.lng.toFixed(6));
          marker.setLatLng([lat, lng]);
          onChange(lat, lng);
        });

        mapInstanceRef.current = map;
        markerRef.current = marker;
      } else {
        mapInstanceRef.current.setView([centerLat, centerLng], mapInstanceRef.current.getZoom());
        markerRef.current?.setLatLng([centerLat, centerLng]);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [centerLat, centerLng]);

  useEffect(() => {
    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, []);

  const handleGeocodeSearch = async () => {
    if (!addressQuery.trim()) return;
    setSearching(true);
    setGeoError(null);
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(addressQuery.trim())}`
      );
      const list = await res.json();
      if (!Array.isArray(list) || list.length === 0) {
        setGeoError('Alamat tidak ditemukan. Coba tambah nama kecamatan/kota (mis. Cirebon).');
        return;
      }
      const lat = Number(Number(list[0].lat).toFixed(6));
      const lng = Number(Number(list[0].lon).toFixed(6));
      onChange(lat, lng, list[0].display_name);
    } catch {
      setGeoError('Gagal mencari koordinat alamat.');
    } finally {
      setSearching(false);
    }
  };

  const handleUseGps = () => {
    if (!navigator?.geolocation) {
      setGeoError('Browser tidak mendukung GPS.');
      return;
    }
    setLocating(true);
    setGeoError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        onChange(Number(pos.coords.latitude.toFixed(6)), Number(pos.coords.longitude.toFixed(6)));
      },
      () => {
        setLocating(false);
        setGeoError('Izin GPS ditolak atau sinyal lokasi tidak tersedia.');
      },
      { timeout: 6000 }
    );
  };

  return (
    <div className="space-y-2 rounded-xl border border-zinc-200 dark:border-zinc-700 p-2.5 bg-zinc-50/70 dark:bg-zinc-900/50">
      <div className="flex flex-wrap gap-1.5">
        <div className="flex flex-1 min-w-[180px] gap-1">
          <input
            type="text"
            value={addressQuery}
            onChange={(e) => setAddressQuery(e.target.value)}
            placeholder="Cari jalan / daerah di Cirebon..."
            className="flex-1 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 py-1.5 text-[11px] outline-none"
          />
          <button
            type="button"
            onClick={handleGeocodeSearch}
            disabled={searching}
            className="inline-flex items-center gap-1 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
          >
            {searching ? <Loader2 className="size-3 animate-spin" /> : <Search className="size-3" />}
            Cari
          </button>
        </div>
        <button
          type="button"
          onClick={handleUseGps}
          disabled={locating}
          className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
        >
          {locating ? <Loader2 className="size-3 animate-spin" /> : <Navigation className="size-3" />}
          GPS Saya
        </button>
      </div>

      {geoError && <p className="text-[11px] text-rose-600 dark:text-rose-400">{geoError}</p>}

      <div
        ref={mapContainerRef}
        className="w-full h-40 rounded-lg border border-zinc-200 dark:border-zinc-700 overflow-hidden z-0"
      />

      <div className="flex items-center justify-between text-[10px] text-zinc-500 font-mono">
        <span className="inline-flex items-center gap-1">
          <MapPin className="size-3 text-emerald-600" />
          Klik / geser pin pada peta Leaflet
        </span>
        <span>
          {latitude != null && longitude != null ? `${latitude}, ${longitude}` : 'Belum dipin'}
        </span>
      </div>
    </div>
  );
}
