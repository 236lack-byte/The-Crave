/**
 * Unified Location, Geocoding & Address Service for South Africa
 * Provides accurate GPS acquisition, reverse geocoding, address formatting,
 * and place search across Profile, Order Now, Driver Tracking, and Portals.
 */

export interface StructuredAddress {
  streetNumber?: string;
  streetName?: string;
  suburb?: string;
  city?: string;
  municipality?: string;
  province?: string;
  postalCode?: string;
  country?: string;
  township?: string;
  blockOrSuburb?: string;
  isConnectedStreet?: boolean;
  descriptiveFormat?: string;
  shortFormatted: string;
  fullFormatted: string;
}

export type StructuredAddressDetails = StructuredAddress;

export interface ActiveStreetAnchor {
  lat: number;
  lng: number;
  streetName?: string;
  township?: string;
  blockOrSuburb?: string;
  isConnectedStreet?: boolean;
  fullFormatted: string;
  descriptiveFormat?: string;
  lockedAt: number;
}

export interface ReverseGeocodeResult {
  address: string;
  structured: StructuredAddress;
  postalCode: string;
  suburb?: string;
  city?: string;
  municipality?: string;
  street?: string;
  raw?: any;
}

export type GeolocationFailureReason =
  | 'permission_denied'
  | 'position_unavailable'
  | 'timeout'
  | 'unsupported'
  | 'none';

export interface DeviceLocationResult {
  lat: number;
  lng: number;
  accuracy: number;
  address: string;
  structured?: StructuredAddress;
  postalCode: string;
  source: 'gps-fresh' | 'gps-cached' | 'default' | 'native';
  failureReason?: GeolocationFailureReason;
  errorMessage?: string;
  isProvisionalAddress?: boolean;
}

export type LocationData = DeviceLocationResult;
export type ResilientLocationResult = DeviceLocationResult;

export interface PlaceSearchResult {
  display_name: string;
  structured?: StructuredAddress;
  lat: string;
  lon: string;
  postalCode: string;
  address?: any;
  subTitle?: string;
  category?: string;
  isGoogleMapsGrounding?: boolean;
}

// Default operational center when no user or restaurant location is available yet (Thorntree View / Soshanguve / Pretoria)
export const DEFAULT_PRETORIA_LOCATION = {
  lat: -25.559632,
  lng: 28.06413,
  address: 'Rooimelkhout Street, Thorntree View, Soshanguve, 0152',
  postalCode: '0152',
};

export const DEFAULT_OPERATIONAL_LOCATION = DEFAULT_PRETORIA_LOCATION;

const reverseGeocodeCache = new Map<string, ReverseGeocodeResult>();
const inFlightReverseGeocode = new Map<string, Promise<ReverseGeocodeResult>>();
const placeSearchCache = new Map<string, { timestamp: number; results: PlaceSearchResult[] }>();
let activeStreetAnchorState: ActiveStreetAnchor | null = null;

export function getCachedReverseGeocode(
  lat?: number,
  lng?: number,
  lockedStreet?: string
): ReverseGeocodeResult | null {
  if (!isValidCoordinates(lat, lng)) return null;
  const exactKey = `${lat!.toFixed(5)},${lng!.toFixed(5)},${lockedStreet || ''}`;
  const exact = reverseGeocodeCache.get(exactKey);
  if (exact) return exact;
  if (!lockedStreet) {
    const prefix = `${lat!.toFixed(5)},${lng!.toFixed(5)},`;
    for (const [k, val] of reverseGeocodeCache.entries()) {
      if (k.startsWith(prefix) && val.address) {
        return val;
      }
    }
  }
  return null;
}

export function getActiveStreetAnchor(): ActiveStreetAnchor | null {
  return activeStreetAnchorState;
}

export function setActiveStreetAnchor(anchor: ActiveStreetAnchor | null): void {
  activeStreetAnchorState = anchor;
}

export function clearActiveStreetAnchor(): void {
  activeStreetAnchorState = null;
}

export function isNativeWebView(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean((window as any).ReactNativeWebView);
}

export function isAndroidDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /android/i.test(navigator.userAgent || '');
}

export function requestNativeDeviceLocation(): boolean {
  if (typeof window !== 'undefined' && (window as any).ReactNativeWebView?.postMessage) {
    try {
      (window as any).ReactNativeWebView.postMessage(JSON.stringify({ type: 'REQUEST_LOCATION' }));
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export interface NativeDeviceLocation {
  lat: number;
  lng: number;
  accuracy?: number;
  heading?: number;
  speed?: number;
}

/** Accept both the wrapper's latitude/longitude payload and older lat/lng payloads. */
export function parseNativeLocation(data: any): NativeDeviceLocation | null {
  if (!data || (data.type !== 'NATIVE_LOCATION' && data.type !== 'BACKGROUND_LOCATION')) return null;
  const lat = typeof data.lat === 'number' ? data.lat : data.latitude;
  const lng = typeof data.lng === 'number' ? data.lng : data.longitude;
  if (!isValidCoordinates(lat, lng)) return null;
  return {
    lat,
    lng,
    accuracy: Number.isFinite(data.accuracy) ? data.accuracy : undefined,
    heading: Number.isFinite(data.heading) ? data.heading : undefined,
    speed: Number.isFinite(data.speed) ? data.speed : undefined,
  };
}

function decodeNativeMessage(value: unknown): any {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return null; }
}

export function listenForNativeLocation(
  callback: (loc: NativeDeviceLocation) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const handleValue = (value: unknown) => {
    const data = decodeNativeMessage(value);
    const location = parseNativeLocation(data);
    if (location) callback(location);
  };
  const handleMessage = (event: MessageEvent) => handleValue(event.data);
  const handleCustomEvent = (event: Event) => {
    const detail = (event as CustomEvent).detail;
    handleValue({ type: 'NATIVE_LOCATION', ...(detail || {}) });
  };
  window.addEventListener('message', handleMessage);
  // React Native WebView may dispatch native messages on document on some platforms.
  document.addEventListener('message', handleMessage as EventListener);
  window.addEventListener('nativeLocationGranted', handleCustomEvent);
  return () => {
    window.removeEventListener('message', handleMessage);
    document.removeEventListener('message', handleMessage as EventListener);
    window.removeEventListener('nativeLocationGranted', handleCustomEvent);
  };
}

let lastKnownNativeLocation: (NativeDeviceLocation & { receivedAt: number }) | null = null;
let nativeCaptureInitialized = false;

function ensureNativeLocationCapture(): void {
  if (nativeCaptureInitialized || typeof window === 'undefined') return;
  nativeCaptureInitialized = true;
  listenForNativeLocation((loc) => {
    lastKnownNativeLocation = { ...loc, receivedAt: Date.now() };
  });
}

if (typeof window !== 'undefined') {
  ensureNativeLocationCapture();
}

function requestNativePosition(timeoutMs: number): Promise<NativeDeviceLocation> {
  ensureNativeLocationCapture();
  if (lastKnownNativeLocation && Date.now() - lastKnownNativeLocation.receivedAt < 25000) {
    return Promise.resolve({
      lat: lastKnownNativeLocation.lat,
      lng: lastKnownNativeLocation.lng,
      accuracy: lastKnownNativeLocation.accuracy,
      heading: lastKnownNativeLocation.heading,
      speed: lastKnownNativeLocation.speed,
    });
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    let permissionDenied = false;
    let removeLocationListener = () => {};
    const finish = (error?: Error, location?: NativeDeviceLocation) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      removeLocationListener();
      window.removeEventListener('message', handlePermissionMessage);
      document.removeEventListener('message', handlePermissionMessage as EventListener);
      if (error) reject(error);
      else if (location) {
        lastKnownNativeLocation = { ...location, receivedAt: Date.now() };
        resolve(location);
      }
    };
    const handlePermissionMessage = (event: MessageEvent) => {
      const data = decodeNativeMessage(event.data);
      if (data?.type === 'NATIVE_LOCATION_PERMISSION' && data.granted === false) {
        permissionDenied = true;
        finish(Object.assign(new Error('Location permission was denied.'), { code: 1 }));
      } else if (data?.type === 'NATIVE_LOCATION_ERROR') {
        finish(Object.assign(new Error(data.message || 'The phone could not return a GPS location.'), { code: 2 }));
      }
    };
    const timer = setTimeout(() => {
      if (!permissionDenied && lastKnownNativeLocation && Date.now() - lastKnownNativeLocation.receivedAt < 180000) {
        finish(undefined, {
          lat: lastKnownNativeLocation.lat,
          lng: lastKnownNativeLocation.lng,
          accuracy: lastKnownNativeLocation.accuracy,
          heading: lastKnownNativeLocation.heading,
          speed: lastKnownNativeLocation.speed,
        });
        return;
      }
      finish(Object.assign(new Error(permissionDenied ? 'Location permission was denied.' : 'Native location request timed out.'), { code: permissionDenied ? 1 : 3 }));
    }, timeoutMs);
    removeLocationListener = listenForNativeLocation(location => finish(undefined, location));
    window.addEventListener('message', handlePermissionMessage);
    document.addEventListener('message', handlePermissionMessage as EventListener);
    if (!requestNativeDeviceLocation()) finish(new Error('The app location bridge is unavailable.'));
  });
}

function getGoogleMapsApiKey(): string {
  try {
    return (import.meta as any).env?.VITE_GOOGLE_MAPS_API_KEY || '';
  } catch {
    return '';
  }
}

/**
 * Checks if coordinates are valid non-zero numbers within reasonable bounds.
 */
export function isValidCoordinates(lat?: number | null, lng?: number | null): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (isNaN(lat) || isNaN(lng)) return false;
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  return true;
}

/**
 * Calculates great-circle distance between two coordinates in kilometers (Haversine formula).
 */
export function calculateDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  if (!isValidCoordinates(lat1, lon1) || !isValidCoordinates(lat2, lon2)) return 0;
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Provides a synchronous area fallback label from coordinates while async geocoding resolves.
 */
export function getAreaNameFromCoords(lat?: number, lng?: number): string {
  if (!isValidCoordinates(lat, lng)) return 'Select delivery location';
  const cachePrefix = `${lat!.toFixed(5)},${lng!.toFixed(5)}`;
  for (const [key, val] of reverseGeocodeCache.entries()) {
    if (key.startsWith(cachePrefix) && val.address) {
      return val.address;
    }
  }
  // Check if near Soshanguve / Thorntree View
  const distToThorntree = calculateDistanceKm(lat!, lng!, -25.559632, 28.06413);
  if (distToThorntree <= 2.5) {
    return 'Thorntree View, Soshanguve, 0152';
  }
  if (distToThorntree <= 12) {
    return 'Soshanguve, Pretoria, 0152';
  }
  return `Pinned Location (${lat!.toFixed(4)}, ${lng!.toFixed(4)})`;
}

const ADMINISTRATIVE_NOISE_PATTERNS = [
  /city of tshwane metropolitan municipality/i,
  /city of johannesburg metropolitan municipality/i,
  /city of ekurhuleni metropolitan municipality/i,
  /ethekwini metropolitan municipality/i,
  /city of cape town/i,
  /mangaung metropolitan municipality/i,
  /nelson mandela bay metropolitan municipality/i,
  /buffalo city metropolitan municipality/i,
  /metropolitan municipality/i,
  /local municipality/i,
  /district municipality/i,
  /^tshwane ward \d+$/i,
  /^ward \d+$/i,
  /^south africa$/i,
  /^za$/i,
];

function isNoiseSegment(part: string): boolean {
  const trimmed = part.trim();
  if (!trimmed) return true;
  return ADMINISTRATIVE_NOISE_PATTERNS.some((p) => p.test(trimmed));
}

/**
 * Parses and cleans a South African address into structured components without
 * overriding or fabricating street numbers/names.
 */
export function parseSouthAfricanAddress(
  rawDisplayName?: string,
  lat?: number,
  lng?: number,
  extraData?: { googleResults?: any[]; nominatimAddress?: any; bdcData?: any },
  lockedStreet?: string
): StructuredAddress {
  let streetNumber = '';
  let streetName = '';
  let suburb = '';
  let city = '';
  let municipality = '';
  let province = '';
  let postalCode = '';
  const country = 'South Africa';

  // 1. Extract from Google Geocoding results if provided
  if (extraData?.googleResults && extraData.googleResults.length > 0) {
    for (const res of extraData.googleResults) {
      const comps = res.address_components || [];
      for (const c of comps) {
        const types: string[] = c.types || [];
        if (types.includes('street_number') && !streetNumber) streetNumber = c.long_name;
        if (types.includes('route') && !streetName) streetName = c.long_name;
        if ((types.includes('sublocality') || types.includes('sublocality_level_1') || types.includes('neighborhood')) && !suburb) {
          suburb = c.long_name;
        }
        if ((types.includes('locality') || types.includes('administrative_area_level_2')) && !city) {
          if (!isNoiseSegment(c.long_name)) city = c.long_name;
        }
        if (types.includes('administrative_area_level_2') && !municipality) municipality = c.long_name;
        if (types.includes('administrative_area_level_1') && !province) province = c.long_name;
        if (types.includes('postal_code') && !postalCode) postalCode = c.long_name;
      }
    }
  }

  // 2. Extract from Nominatim address object if provided
  if (extraData?.nominatimAddress) {
    const addr = extraData.nominatimAddress;
    if (!municipality && addr.municipality) municipality = String(addr.municipality).trim();
    if (!streetNumber && addr.house_number) streetNumber = String(addr.house_number).trim();
    if (!streetName && (addr.road || addr.pedestrian || addr.street || addr.residential)) {
      streetName = String(addr.road || addr.pedestrian || addr.street || addr.residential).trim();
    }
    if (!suburb && (addr.suburb || addr.neighbourhood || addr.quarter || addr.residential || addr.village || addr.hamlet)) {
      suburb = String(addr.suburb || addr.neighbourhood || addr.quarter || addr.residential || addr.village || addr.hamlet).trim();
    }
    if (!city && (addr.city || addr.town || addr.municipality)) {
      const candidateCity = String(addr.city || addr.town || addr.municipality).trim();
      if (!isNoiseSegment(candidateCity)) {
        city = candidateCity;
      } else if (/tshwane/i.test(candidateCity)) {
        city = 'Pretoria';
      } else if (/johannesburg/i.test(candidateCity)) {
        city = 'Johannesburg';
      }
    }
    if (!province && addr.state) province = String(addr.state).trim();
    if (!postalCode && addr.postcode) postalCode = String(addr.postcode).trim();
  }

  // 3. Extract from BigDataCloud fallback object if provided
  if (extraData?.bdcData) {
    const bdc = extraData.bdcData;
    if (!suburb && bdc.locality) suburb = String(bdc.locality).trim();
    if (!city && bdc.city && !isNoiseSegment(String(bdc.city))) city = String(bdc.city).trim();
    if (!province && bdc.principalSubdivision) province = String(bdc.principalSubdivision).trim();
    if (!postalCode && bdc.postcode) postalCode = String(bdc.postcode).trim();
  }

  // 4. Parse from rawDisplayName string if fields are still missing
  if (rawDisplayName) {
    const pcMatch = rawDisplayName.match(/\b(\d{4})\b/);
    if (!postalCode && pcMatch) {
      postalCode = pcMatch[1];
    }

    const parts = rawDisplayName
      .split(',')
      .map((p) => p.trim())
      .filter((p) => p.length > 0 && !isNoiseSegment(p) && !/^\d{4}$/.test(p));

    if (parts.length > 0) {
      if (!streetName) {
        if (parts.length >= 2 && /^\d+[A-Za-z]?$/.test(parts[0])) {
          if (!streetNumber) streetNumber = parts[0];
          streetName = parts[1];
          if (!suburb && parts[2]) suburb = parts[2];
          if (!city && parts[3]) city = parts[3];
        } else {
          streetName = parts[0];
          if (!suburb && parts[1]) suburb = parts[1];
          if (!city && parts[2]) city = parts[2];
        }
      } else if (!suburb && parts.length >= 2) {
        const secondPart = parts.find((p) => p.toLowerCase() !== streetName.toLowerCase() && p !== streetNumber);
        if (secondPart) suburb = secondPart;
      }
    }
  }

  if (lockedStreet && lockedStreet.trim()) {
    streetName = lockedStreet.trim();
  }

  // Deduplicate segments to form clean address
  const segments: string[] = [];
  const addUnique = (val?: string) => {
    if (!val) return;
    const clean = val.trim();
    if (!clean || isNoiseSegment(clean)) return;
    const exists = segments.some((s) => s.toLowerCase() === clean.toLowerCase());
    if (!exists) segments.push(clean);
  };

  const fullStreet = [streetNumber, streetName].filter(Boolean).join(' ').trim();
  if (fullStreet) addUnique(fullStreet);
  if (suburb) addUnique(suburb);
  if (city) addUnique(city);
  if (postalCode) addUnique(postalCode);

  const fallbackText =
    rawDisplayName && rawDisplayName.trim()
      ? rawDisplayName
          .split(',')
          .map((p) => p.trim())
          .filter((p) => p && !isNoiseSegment(p))
          .slice(0, 4)
          .join(', ')
      : isValidCoordinates(lat, lng)
      ? `Lat ${lat!.toFixed(5)}, Lng ${lng!.toFixed(5)}`
      : 'Location not set';

  const formatted = segments.length > 0 ? segments.join(', ') : fallbackText;

  return {
    streetNumber: streetNumber || undefined,
    streetName: fullStreet || streetName || undefined,
    suburb: suburb || undefined,
    city: city || undefined,
    municipality: municipality || undefined,
    province: province || undefined,
    postalCode: postalCode || undefined,
    country,
    township: suburb || city || undefined,
    blockOrSuburb: suburb || undefined,
    // A normal named road is not necessarily a connected-street alias. Only
    // mark this when the caller can explicitly identify such a connection.
    isConnectedStreet: false,
    descriptiveFormat: formatted,
    shortFormatted: formatted,
    fullFormatted: formatted,
  };
}

/**
 * Cleans a raw display address string into a concise, readable South African address.
 */
export function cleanAreaAddress(
  rawDisplayName?: string,
  addressObj?: any,
  lat?: number,
  lng?: number,
  lockedStreet?: string
): string {
  if (!rawDisplayName && !addressObj && !isValidCoordinates(lat, lng)) {
    return '';
  }
  return parseSouthAfricanAddress(
    rawDisplayName,
    lat,
    lng,
    { nominatimAddress: addressObj },
    lockedStreet
  ).fullFormatted;
}

/**
 * Fast, resilient reverse geocoding for South African coordinates.
 * Uses in-memory caching, Google Maps Geocoding API (if configured),
 * OpenStreetMap Nominatim (zoom=18 street level), and BigDataCloud as fallback.
 */
export async function reverseGeocodeFast(
  lat: number,
  lng: number,
  timeoutMs: number = 4000,
  options?: { lockedStreet?: string }
): Promise<ReverseGeocodeResult> {
  if (!isValidCoordinates(lat, lng)) {
    const emptyStructured = parseSouthAfricanAddress('', 0, 0);
    return {
      address: '',
      structured: emptyStructured,
      postalCode: '',
    };
  }

  const cacheKey = `${lat.toFixed(5)},${lng.toFixed(5)},${options?.lockedStreet || ''}`;
  const cached = reverseGeocodeCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const inFlight = inFlightReverseGeocode.get(cacheKey);
  if (inFlight) {
    return inFlight;
  }

  const lookupPromise = (async (): Promise<ReverseGeocodeResult> => {
    const googleKey = getGoogleMapsApiKey();

  // 1. Try Google Maps Geocoding API if key is available
  if (googleKey) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const res = await fetch(
        `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${encodeURIComponent(googleKey)}&region=za`,
        { signal: controller.signal }
      );
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        if (data.status === 'OK' && Array.isArray(data.results) && data.results.length > 0) {
          const top = data.results[0];
          const structured = parseSouthAfricanAddress(
            top.formatted_address,
            lat,
            lng,
            { googleResults: data.results },
            options?.lockedStreet
          );
          const result: ReverseGeocodeResult = {
            address: structured.fullFormatted,
            structured,
            postalCode: structured.postalCode || '',
            suburb: structured.suburb,
            city: structured.city,
            municipality: structured.municipality,
            street: structured.streetName,
            raw: top,
          };
          reverseGeocodeCache.set(cacheKey, result);
          return result;
        }
      }
    } catch {
      // Fall through to Nominatim
    }
  }

  // 2 & 3. Run OpenStreetMap Nominatim (street-level) and BigDataCloud concurrently
  // so a throttled/slow Nominatim request never adds another 3–4 seconds of delay.
  const nominatimTimeoutMs = Math.min(timeoutMs, 2800);
  const bdcTimeoutMs = Math.min(timeoutMs, 2500);

  const nominatimPromise = (async (): Promise<ReverseGeocodeResult | null> => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), nominatimTimeoutMs);
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`,
        {
          headers: { 'Accept-Language': 'en' },
          signal: controller.signal,
        }
      );
      clearTimeout(timer);

      if (res.ok) {
        const data = await res.json();
        if (data && (data.display_name || data.address)) {
          const structured = parseSouthAfricanAddress(
            data.display_name,
            lat,
            lng,
            { nominatimAddress: data.address },
            options?.lockedStreet
          );
          return {
            address: structured.fullFormatted,
            structured,
            postalCode: structured.postalCode || data.address?.postcode || '',
            suburb: structured.suburb,
            city: structured.city,
            municipality: structured.municipality,
            street: structured.streetName,
            raw: data,
          };
        }
      }
    } catch {
      // Fall through to BigDataCloud
    }
    return null;
  })();

  const bdcPromise = (async (): Promise<ReverseGeocodeResult | null> => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), bdcTimeoutMs);
      const res = await fetch(
        `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=en`,
        { signal: controller.signal }
      );
      clearTimeout(timer);
      if (res.ok) {
        const bdcData = await res.json();
        const rawParts = [bdcData.locality, bdcData.city, bdcData.principalSubdivision, bdcData.postcode]
          .filter(Boolean)
          .join(', ');
        const structured = parseSouthAfricanAddress(
          rawParts,
          lat,
          lng,
          { bdcData },
          options?.lockedStreet
        );
        return {
          address: structured.fullFormatted,
          structured,
          postalCode: structured.postalCode || bdcData.postcode || '',
          suburb: structured.suburb,
          city: structured.city,
          municipality: structured.municipality,
          raw: bdcData,
        };
      }
    } catch {
      // Ignore
    }
    return null;
  })();

  const [nominatimResult, bdcResult] = await Promise.all([nominatimPromise, bdcPromise]);
  if (nominatimResult) {
    reverseGeocodeCache.set(cacheKey, nominatimResult);
    return nominatimResult;
  }
  if (bdcResult) {
    reverseGeocodeCache.set(cacheKey, bdcResult);
    return bdcResult;
  }

    // 4. Coordinate-based fallback if offline/blocked
    const fallbackLabel = getAreaNameFromCoords(lat, lng);
    const fallbackStructured = parseSouthAfricanAddress(fallbackLabel, lat, lng);
    return {
      address: fallbackStructured.fullFormatted,
      structured: fallbackStructured,
      postalCode: fallbackStructured.postalCode || '',
    };
  })();

  inFlightReverseGeocode.set(cacheKey, lookupPromise);
  try {
    return await lookupPromise;
  } finally {
    inFlightReverseGeocode.delete(cacheKey);
  }
}

/**
 * Searches South African places/addresses using Google Geocoding (if configured),
 * OpenStreetMap Nominatim, and backend AI Google Search Grounding (/api/ai-location-search).
 */
export async function searchSouthAfricanPlaces(
  userQuery: string,
  options?: { userLat?: number; userLng?: number }
): Promise<PlaceSearchResult[]> {
  const q = userQuery.trim();
  if (q.length < 2) return [];

  const userLat = typeof options?.userLat === 'number' && !isNaN(options.userLat) ? options.userLat : undefined;
  const userLng = typeof options?.userLng === 'number' && !isNaN(options.userLng) ? options.userLng : undefined;
  const cacheKey = `${q.toLowerCase()}|${userLat ? userLat.toFixed(2) : ''},${userLng ? userLng.toFixed(2) : ''}`;
  const cached = placeSearchCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < 5 * 60 * 1000) {
    return cached.results;
  }

  const results: PlaceSearchResult[] = [];
  const googleKey = getGoogleMapsApiKey();

  const pushUniqueResult = (candidate: PlaceSearchResult) => {
    const latNum = parseFloat(candidate.lat);
    const lngNum = parseFloat(candidate.lon);
    if (isNaN(latNum) || isNaN(lngNum)) return;
    const isDup = results.some((existing) => {
      const exLat = parseFloat(existing.lat);
      const exLng = parseFloat(existing.lon);
      const sameName = existing.display_name.trim().toLowerCase() === candidate.display_name.trim().toLowerCase();
      const closeCoords = calculateDistanceKm(exLat, exLng, latNum, lngNum) < 0.08;
      return sameName && closeCoords;
    });
    if (!isDup) results.push(candidate);
  };

  // 1. Try Google Geocoding search if API key is present
  if (googleKey) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      const res = await fetch(
        `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(
          q + ', South Africa'
        )}&region=za&components=country:ZA&key=${encodeURIComponent(googleKey)}`,
        { signal: controller.signal }
      );
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        if (data.status === 'OK' && Array.isArray(data.results)) {
          for (const item of data.results.slice(0, 6)) {
            const lat = item.geometry?.location?.lat;
            const lng = item.geometry?.location?.lng;
            if (typeof lat === 'number' && typeof lng === 'number') {
              const structured = parseSouthAfricanAddress(item.formatted_address, lat, lng, {
                googleResults: [item],
              });
              pushUniqueResult({
                display_name: structured.fullFormatted,
                structured,
                lat: String(lat),
                lon: String(lng),
                postalCode: structured.postalCode || '',
                address: item,
              });
            }
          }
        }
      }
    } catch {
      // Fall through to Nominatim & AI search
    }
  }

  // 2. Run OpenStreetMap Nominatim + backend AI Location Search in parallel when needed
  const nominatimPromise = (async (): Promise<PlaceSearchResult[]> => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(
          q
        )}&countrycodes=za&limit=6&addressdetails=1`,
        {
          headers: { 'Accept-Language': 'en' },
          signal: controller.signal,
        }
      );
      clearTimeout(timer);
      if (!res.ok) return [];
      const data = await res.json();
      if (!Array.isArray(data)) return [];
      return data
        .map((item: any): PlaceSearchResult | null => {
          const latNum = parseFloat(item.lat);
          const lonNum = parseFloat(item.lon);
          if (isNaN(latNum) || isNaN(lonNum)) return null;
          const structured = parseSouthAfricanAddress(item.display_name, latNum, lonNum, {
            nominatimAddress: item.address,
          });
          return {
            display_name: structured.fullFormatted,
            structured,
            lat: String(latNum),
            lon: String(lonNum),
            postalCode: structured.postalCode || item.address?.postcode || '',
            address: item.address,
            subTitle: [structured.suburb, structured.city, structured.postalCode].filter(Boolean).join(', ') || undefined,
            category: 'Street / Area',
          };
        })
        .filter((x): x is PlaceSearchResult => x !== null);
    } catch {
      return [];
    }
  })();

  const aiSearchPromise = (async (): Promise<PlaceSearchResult[]> => {
    if (q.length < 3 || typeof window === 'undefined') return [];
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch('/api/ai-location-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q, userLat, userLng }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return [];
      const data = await res.json();
      if (!Array.isArray(data?.places)) return [];
      return data.places
        .map((p: any): PlaceSearchResult | null => {
          const latNum = parseFloat(p.lat);
          const lonNum = parseFloat(p.lon ?? p.lng);
          if (!p?.display_name || isNaN(latNum) || isNaN(lonNum)) return null;
          const structured = parseSouthAfricanAddress(p.display_name, latNum, lonNum);
          return {
            display_name: String(p.display_name).trim(),
            structured,
            lat: String(latNum),
            lon: String(lonNum),
            postalCode: structured.postalCode || '',
            subTitle: p.subTitle,
            category: p.category,
            isGoogleMapsGrounding: Boolean(p.isGoogleMapsGrounding),
          };
        })
        .filter((x): x is PlaceSearchResult => x !== null);
    } catch {
      return [];
    }
  })();

  const [nominatimResults, aiResults] = await Promise.all([nominatimPromise, aiSearchPromise]);
  aiResults.forEach(pushUniqueResult);
  nominatimResults.forEach(pushUniqueResult);

  if (results.length > 0) {
    if (placeSearchCache.size > 100) {
      placeSearchCache.clear();
    }
    placeSearchCache.set(cacheKey, { timestamp: Date.now(), results });
  }

  return results;
}

/**
 * Acquires the user's current device location via browser Geolocation API.
 * Attempts high-accuracy GPS first, then falls back to network/low-accuracy geolocation
 * if high-accuracy times out. Never fabricates a fake street address on failure.
 */
export async function getCurrentDeviceLocation(options?: {
  timeoutMs?: number;
  enableHighAccuracy?: boolean;
  onRefinedUpdate?: (refined: DeviceLocationResult) => void;
}): Promise<DeviceLocationResult> {
  const timeoutMs = options?.timeoutMs ?? 8000;

  const persistSessionGps = (res: DeviceLocationResult) => {
    if (typeof window === 'undefined' || !isValidCoordinates(res.lat, res.lng)) return;
    try {
      sessionStorage.setItem(
        'crave_last_gps_location',
        JSON.stringify({
          lat: res.lat,
          lng: res.lng,
          accuracy: res.accuracy,
          address: res.address,
          structured: res.structured,
          postalCode: res.postalCode,
          timestamp: Date.now(),
        })
      );
    } catch {
      // ignore sessionStorage quota errors
    }
  };

  const makeResult = async (
    lat: number,
    lng: number,
    accuracy: number,
    source: DeviceLocationResult['source']
  ): Promise<DeviceLocationResult> => {
    const cachedGeo = getCachedReverseGeocode(lat, lng);
    const geo = cachedGeo || await reverseGeocodeFast(lat, lng, 2800);
    const result: DeviceLocationResult = {
      lat,
      lng,
      accuracy,
      address: geo.address || `Lat ${lat.toFixed(5)}, Lng ${lng.toFixed(5)}`,
      structured: geo.structured,
      postalCode: geo.postalCode || '',
      source,
      failureReason: 'none',
      isProvisionalAddress: false,
    };
    persistSessionGps(result);
    return result;
  };

  // In the Expo WebView, request location through the native permission/API bridge.
  // Browser geolocation inside WKWebView is inconsistent and was bypassing the
  // permission flow that the app wrapper already owns.
  if (isNativeWebView()) {
    try {
      // Expo wrapper allows 15s for a fresh GPS fix before falling back to a recent
      // cached fix, so 22s leaves plenty of headroom without hanging for 35s.
      const location = await requestNativePosition(Math.min(Math.max(timeoutMs, 18000), 22000));
      return await makeResult(location.lat, location.lng, location.accuracy ?? 0, 'native');
    } catch (err: any) {
      const failureReason: GeolocationFailureReason = err?.code === 1
        ? 'permission_denied'
        : err?.code === 3
          ? 'timeout'
          : 'position_unavailable';
      return {
        ...DEFAULT_PRETORIA_LOCATION,
        accuracy: 9999,
        source: 'default',
        failureReason,
        errorMessage: failureReason === 'permission_denied'
          ? 'Location permission was denied. Allow location access in Settings or search your address below.'
          : (err?.message || 'Unable to get a fresh GPS fix. Check that Location Services are enabled, then try again or search your address.'),
      };
    }
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return {
      ...DEFAULT_PRETORIA_LOCATION,
      accuracy: 9999,
      source: 'default',
      failureReason: 'unsupported',
      errorMessage: 'Geolocation is not supported by this browser.',
    };
  }

  const acquirePosition = (
    highAccuracy: boolean,
    timeout: number,
    maximumAge: number
  ): Promise<GeolocationPosition> =>
    new Promise((resolve, reject) => {
      let done = false;
      const safetyTimer = setTimeout(() => {
        if (done) return;
        done = true;
        reject(Object.assign(new Error('GPS request timed out.'), { code: 3 }));
      }, timeout + 500);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (done) return;
          done = true;
          clearTimeout(safetyTimer);
          resolve(pos);
        },
        (err) => {
          if (done) return;
          done = true;
          clearTimeout(safetyTimer);
          reject(err);
        },
        {
          enableHighAccuracy: highAccuracy,
          timeout,
          maximumAge,
        }
      );
    });

  const acquireViaWatch = (timeout: number): Promise<GeolocationPosition> =>
    new Promise((resolve, reject) => {
      let done = false;
      let watchId: number | null = null;
      const cleanup = () => {
        if (watchId !== null) {
          try { navigator.geolocation.clearWatch(watchId); } catch {}
          watchId = null;
        }
      };
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        cleanup();
        reject(Object.assign(new Error('GPS watch timed out.'), { code: 3 }));
      }, timeout);
      try {
        watchId = navigator.geolocation.watchPosition(
          (pos) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            cleanup();
            resolve(pos);
          },
          (err) => {
            if (err?.code === 1 && !done) {
              done = true;
              clearTimeout(timer);
              cleanup();
              reject(err);
            }
          },
          {
            enableHighAccuracy: false,
            timeout,
            maximumAge: 600000,
          }
        );
      } catch (e) {
        if (!done) {
          done = true;
          clearTimeout(timer);
          cleanup();
          reject(e);
        }
      }
    });

  let pos: GeolocationPosition | null = null;
  let lastError: GeolocationPositionError | any = null;
  let usedCachedFix = false;

  try {
    pos = await acquirePosition(options?.enableHighAccuracy ?? true, Math.min(timeoutMs, 5000), 15000);
  } catch (err: any) {
    lastError = err;
    if (err?.code !== 1) {
      try {
        pos = await acquirePosition(false, 4500, 300000);
        usedCachedFix = true;
      } catch (err2: any) {
        lastError = err2;
        if (err2?.code !== 1) {
          try {
            pos = await acquireViaWatch(3500);
            usedCachedFix = true;
          } catch (err3: any) {
            lastError = err3;
          }
        }
      }
    }
  }

  if (!pos) {
    let failureReason: GeolocationFailureReason = 'position_unavailable';
    let errorMessage = 'Unable to detect your GPS location. Please search your address or tap on the map.';
    if (lastError?.code === 1) {
      failureReason = 'permission_denied';
      errorMessage = 'Location permission was denied. Please allow location access in your browser or search your address below.';
    } else if (lastError?.code === 2) {
      failureReason = 'position_unavailable';
      errorMessage = 'GPS signal is unavailable on this device. Please search your address or tap on the map.';
    } else if (lastError?.code === 3) {
      failureReason = 'timeout';
      errorMessage = 'GPS location request timed out. Please try again or tap your location on the map.';
    }

    return {
      ...DEFAULT_PRETORIA_LOCATION,
      accuracy: 9999,
      source: 'default',
      failureReason,
      errorMessage,
    };
  }

  const lat = pos.coords.latitude;
  const lng = pos.coords.longitude;
  const accuracy = pos.coords.accuracy ?? 0;
  return makeResult(lat, lng, accuracy, usedCachedFix ? 'gps-cached' : 'gps-fresh');
}

export const getResilientDeviceLocation = getCurrentDeviceLocation;

/**
 * Formats a location object into a human-friendly address string for UI display.
 */
export function formatDisplayAddress(
  location?: {
    address?: string;
    lat?: number;
    lng?: number;
    postalCode?: string;
    structured?: StructuredAddress;
  } | null
): string {
  if (!location) return 'Select delivery location';

  if (location.structured?.shortFormatted) {
    return location.structured.shortFormatted;
  }

  const address = location.address?.trim();
  if (!address) {
    if (isValidCoordinates(location.lat, location.lng)) {
      return getAreaNameFromCoords(location.lat, location.lng);
    }
    return 'Select delivery location';
  }

  return cleanAreaAddress(address, undefined, location.lat, location.lng);
}
