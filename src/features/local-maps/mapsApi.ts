import type { LocalReview } from '../../types/gplus';
import type {
  GeocodeResult,
  LatLngBoundsLiteral,
  LatLngLiteral,
  PlaceSuggestion,
  PlaceSummary,
  RouteResult,
  TravelMode,
  ZagatStats,
} from './types';

export class ProxyApiError extends Error {
  readonly status: number;
  readonly isNonRetryable: boolean;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ProxyApiError';
    this.status = status;
    this.isNonRetryable = status === 400 || status === 403 || status === 429;
  }
}

interface RawLatLng {
  latitude?: number;
  longitude?: number;
  lat?: number;
  lng?: number;
}

interface RawViewport {
  low?: RawLatLng;
  high?: RawLatLng;
}

interface RawPlace {
  id?: string;
  name?: string;
  displayName?: { text?: string } | string;
  formattedAddress?: string;
  location?: RawLatLng;
  viewport?: RawViewport;
}

interface RawSuggestion {
  placePrediction?: {
    placeId?: string;
    text?: { text?: string };
  };
}

interface RawGeocodeResult {
  placeId?: string;
  formattedAddress?: string;
  location?: RawLatLng;
  viewport?: RawViewport;
}

interface RawRoute {
  distanceMeters?: number;
  duration?: string;
  polyline?: { encodedPolyline?: string };
}

function parseLatLng(raw?: RawLatLng | null): LatLngLiteral | null {
  if (!raw) return null;
  const lat = typeof raw.latitude === 'number' ? raw.latitude : raw.lat;
  const lng = typeof raw.longitude === 'number' ? raw.longitude : raw.lng;
  if (
    typeof lat !== 'number' ||
    typeof lng !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180
  ) {
    return null;
  }
  return { lat, lng };
}

function parseViewport(raw?: RawViewport | null): LatLngBoundsLiteral | null {
  const low = parseLatLng(raw?.low);
  const high = parseLatLng(raw?.high);
  if (!low || !high) return null;
  return {
    south: low.lat,
    west: low.lng,
    north: high.lat,
    east: high.lng,
  };
}

function extractPlaceName(raw: RawPlace): string {
  if (typeof raw.displayName === 'object' && raw.displayName !== null && typeof raw.displayName.text === 'string') {
    return raw.displayName.text;
  }
  if (typeof raw.displayName === 'string' && raw.displayName.trim()) {
    return raw.displayName.trim();
  }
  return 'Unnamed Place';
}

function formatProxyErrorMessage(status: number, serverMessage?: string): string {
  const base = (serverMessage || '').trim();
  if (status === 403) {
    return base
      ? `Places & Maps service denied (403): ${base}. Check API key IP/API restrictions or quota.`
      : 'Places & Maps service denied (403). Check server API key IP/API restrictions.';
  }
  if (status === 429) {
    return base
      ? `Daily quota or rate limit reached (429): ${base}. Please wait before searching again.`
      : 'Daily quota or rate limit reached (429). Please wait before searching again.';
  }
  if (status === 500 && /GOOGLE_MAPS_API_KEY/i.test(base)) {
    return 'Place search is unavailable right now because the location service key is not configured.';
  }
  if (base) {
    return `${base} (${status})`;
  }
  return `Location request failed (${status}). Please try again.`;
}

async function readJsonOrThrow<T>(resp: Response): Promise<T> {
  const data = (await resp.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!resp.ok) {
    throw new ProxyApiError(formatProxyErrorMessage(resp.status, data?.error), resp.status);
  }
  if (!data) {
    throw new ProxyApiError(`Unexpected empty response (${resp.status}).`, resp.status);
  }
  return data;
}

export async function searchPlacesProxy(
  query: string,
  center?: LatLngLiteral | null,
  radiusMeters = 8000,
  signal?: AbortSignal
): Promise<PlaceSummary[]> {
  const resp = await fetch('/api/places/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query,
      radiusMeters: Math.min(Math.max(radiusMeters, 1), 50000),
      ...(center ? { center } : {}),
    }),
    signal,
  });
  const data = await readJsonOrThrow<{ places?: RawPlace[] }>(resp);
  const items = Array.isArray(data.places) ? data.places : [];
  const results: PlaceSummary[] = [];
  for (const p of items) {
    const position = parseLatLng(p.location);
    const id = typeof p.id === 'string' ? p.id.replace(/^places\//, '') : '';
    if (!id || !position) continue;
    results.push({
      id,
      name: extractPlaceName(p),
      address: typeof p.formattedAddress === 'string' ? p.formattedAddress : '',
      position,
      viewport: parseViewport(p.viewport),
      source: 'search',
    });
  }
  return results;
}

export async function autocompletePlacesProxy(
  input: string,
  sessionToken: string,
  signal?: AbortSignal
): Promise<PlaceSuggestion[]> {
  const resp = await fetch('/api/places/autocomplete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ input, sessionToken }),
    signal,
  });
  const data = await readJsonOrThrow<{ suggestions?: RawSuggestion[] }>(resp);
  const rawList = Array.isArray(data.suggestions) ? data.suggestions : [];
  const suggestions: PlaceSuggestion[] = [];
  for (const entry of rawList) {
    const pred = entry.placePrediction;
    const placeId = typeof pred?.placeId === 'string' ? pred.placeId.replace(/^places\//, '') : '';
    const text = typeof pred?.text?.text === 'string' ? pred.text.text.trim() : '';
    if (placeId && text) {
      suggestions.push({ placeId, text });
    }
  }
  return suggestions;
}

export async function getPlaceDetailsProxy(
  placeId: string,
  sessionToken?: string | null,
  signal?: AbortSignal
): Promise<PlaceSummary> {
  const cleanId = placeId.replace(/^places\//, '');
  const qs = sessionToken ? `?sessionToken=${encodeURIComponent(sessionToken)}` : '';
  const resp = await fetch(`/api/places/${encodeURIComponent(cleanId)}${qs}`, {
    method: 'GET',
    signal,
  });
  const data = await readJsonOrThrow<RawPlace>(resp);
  const position = parseLatLng(data.location);
  if (!position) {
    throw new ProxyApiError('Selected place is missing coordinates.', 502);
  }
  return {
    id: typeof data.id === 'string' ? data.id.replace(/^places\//, '') : cleanId,
    name: extractPlaceName(data),
    address: typeof data.formattedAddress === 'string' ? data.formattedAddress : '',
    position,
    viewport: parseViewport(data.viewport),
    source: 'details',
  };
}

export async function geocodeAddressProxy(
  address: string,
  signal?: AbortSignal
): Promise<GeocodeResult[]> {
  const resp = await fetch(`/api/geocode?address=${encodeURIComponent(address)}`, {
    method: 'GET',
    signal,
  });
  const data = await readJsonOrThrow<{ results?: RawGeocodeResult[] }>(resp);
  const rawResults = Array.isArray(data.results) ? data.results : [];
  const out: GeocodeResult[] = [];
  for (const item of rawResults) {
    const position = parseLatLng(item.location);
    if (!position) continue;
    out.push({
      placeId: typeof item.placeId === 'string' ? item.placeId : '',
      formattedAddress: typeof item.formattedAddress === 'string' ? item.formattedAddress : address,
      position,
      viewport: parseViewport(item.viewport),
    });
  }
  return out;
}

export async function computeRouteProxy(params: {
  origin: string | LatLngLiteral | { placeId: string };
  originLabel: string;
  destination: PlaceSummary;
  travelMode: TravelMode;
  originPosition?: LatLngLiteral;
  signal?: AbortSignal;
}): Promise<RouteResult> {
  const resp = await fetch('/api/routes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      origin: params.origin,
      destination: { placeId: params.destination.id },
      travelMode: params.travelMode,
    }),
    signal: params.signal,
  });
  const data = await readJsonOrThrow<{ routes?: RawRoute[] }>(resp);
  const first = Array.isArray(data.routes) ? data.routes[0] : undefined;
  const encodedPolyline = first?.polyline?.encodedPolyline ?? '';
  if (!first || !encodedPolyline) {
    throw new ProxyApiError('No route found between those locations for that travel mode.', 404);
  }
  const durationMatch = /^(\d+(?:\.\d+)?)s$/.exec(String(first.duration || ''));
  const durationSeconds = durationMatch ? Math.round(Number(durationMatch[1])) : 0;
  return {
    originLabel: params.originLabel,
    destinationId: params.destination.id,
    destinationName: params.destination.name,
    travelMode: params.travelMode,
    distanceMeters: Number.isFinite(first.distanceMeters) ? Number(first.distanceMeters) : 0,
    durationSeconds,
    encodedPolyline,
    originPosition: params.originPosition,
    destinationPosition: params.destination.position,
  };
}

export function costTierToDollars(tier: number): string {
  const clamped = Math.min(Math.max(Math.round(tier || 2), 1), 4);
  return '$'.repeat(clamped);
}

export function getZagatDescriptor(score: number): string {
  if (score >= 26) return 'Extraordinary to perfection';
  if (score >= 21) return 'Very good to excellent';
  if (score >= 16) return 'Good to very good';
  if (score >= 10) return 'Fair to good';
  return 'Poor to fair';
}

export function computeZagatStats(reviews: LocalReview[]): ZagatStats | null {
  if (reviews.length === 0) return null;
  let foodSum = 0;
  let decorSum = 0;
  let serviceSum = 0;
  let costSum = 0;
  let plusOneTotal = 0;
  const quoteSet = new Set<string>();

  for (const r of reviews) {
    foodSum += Number.isFinite(r.foodScore) ? r.foodScore : 0;
    decorSum += Number.isFinite(r.decorScore) ? r.decorScore : 0;
    serviceSum += Number.isFinite(r.serviceScore) ? r.serviceScore : 0;
    costSum += Number.isFinite(r.costTier) && r.costTier >= 1 ? r.costTier : 2;
    plusOneTotal += Number.isFinite(r.plusOneCount) ? r.plusOneCount : 0;
    const cleanQuote = String(r.quoteSummary || '')
      .trim()
      .replace(/^["'“”]+|["'“”]+$/g, '');
    if (cleanQuote) {
      quoteSet.add(cleanQuote);
    }
  }

  const count = reviews.length;
  const foodAvg = Math.round(foodSum / count);
  const decorAvg = Math.round(decorSum / count);
  const serviceAvg = Math.round(serviceSum / count);
  const costAvg = Math.min(Math.max(Math.round(costSum / count), 1), 4);
  const overallScore = Math.round((foodAvg + decorAvg + serviceAvg) / 3);

  return {
    count,
    foodAvg,
    decorAvg,
    serviceAvg,
    costAvg,
    costLabel: costTierToDollars(costAvg),
    quotes: Array.from(quoteSet).slice(0, 4),
    overallScore,
    plusOneTotal,
  };
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return '—';
  const miles = meters / 1609.344;
  const km = meters / 1000;
  if (miles < 0.1) {
    return `${Math.round(meters)} m`;
  }
  return `${miles.toFixed(1)} mi (${km.toFixed(1)} km)`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs} hr ${rem} min` : `${hrs} hr`;
}

export function isValidHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const u = new URL(trimmed);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function buildGoogleMapsPlaceUrl(place: PlaceSummary): string {
  const u = new URL('https://www.google.com/maps/search/');
  u.searchParams.set('api', '1');
  u.searchParams.set('query', `${place.name} ${place.address}`.trim());
  if (place.id) {
    u.searchParams.set('query_place_id', place.id);
  }
  return u.toString();
}
