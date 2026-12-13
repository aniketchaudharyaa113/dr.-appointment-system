export interface KolkataPreset {
  label: string;
  address: string;
  lat: number;
  lng: number;
}

export const KOLKATA_CENTER = {
  lat: 22.5726,
  lng: 88.3639,
} as const;

export const KOLKATA_MAX_SERVICE_RADIUS_KM = 60;

export const KOLKATA_PRESETS: KolkataPreset[] = [
  {
    label: 'Park Street',
    address: 'Park Street Crossing, Kolkata',
    lat: 22.5512,
    lng: 88.3524,
  },
  {
    label: 'Howrah Station',
    address: 'Howrah Station, Kolkata',
    lat: 22.5857,
    lng: 88.3426,
  },
  {
    label: 'Salt Lake Sec V',
    address: 'Salt Lake Sec V, Kolkata',
    lat: 22.5735,
    lng: 88.4331,
  },
  {
    label: 'SSKM Hospital',
    address: 'SSKM Hospital, Kolkata',
    lat: 22.5398,
    lng: 88.3442,
  },
];

export const DEFAULT_KOLKATA_PRESET: KolkataPreset = KOLKATA_PRESETS[0];

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return earthRadiusKm * c;
}

export function checkKolkataServiceArea(
  lat: number,
  lng: number,
): { withinServiceArea: boolean; distanceKm: number } {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { withinServiceArea: false, distanceKm: Infinity };
  }
  const distanceKm = haversineDistanceKm(
    lat,
    lng,
    KOLKATA_CENTER.lat,
    KOLKATA_CENTER.lng,
  );
  return {
    withinServiceArea: distanceKm <= KOLKATA_MAX_SERVICE_RADIUS_KM,
    distanceKm,
  };
}
