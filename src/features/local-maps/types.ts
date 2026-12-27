export type TravelMode = 'DRIVE' | 'WALK' | 'BICYCLE' | 'TRANSIT';

export interface LatLngLiteral {
  lat: number;
  lng: number;
}

export interface LatLngBoundsLiteral {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface PlaceSummary {
  id: string;
  name: string;
  address: string;
  position: LatLngLiteral;
  viewport?: LatLngBoundsLiteral | null;
  source: 'search' | 'details' | 'reviewed';
}

export interface PlaceSuggestion {
  placeId: string;
  text: string;
}

export interface GeocodeResult {
  placeId: string;
  formattedAddress: string;
  position: LatLngLiteral;
  viewport?: LatLngBoundsLiteral | null;
}

export interface RouteResult {
  originLabel: string;
  destinationId: string;
  destinationName: string;
  travelMode: TravelMode;
  distanceMeters: number;
  durationSeconds: number;
  encodedPolyline: string;
  originPosition?: LatLngLiteral;
  destinationPosition: LatLngLiteral;
}

export interface ZagatStats {
  count: number;
  foodAvg: number;
  decorAvg: number;
  serviceAvg: number;
  costAvg: number;
  costLabel: string;
  quotes: string[];
  overallScore: number;
  plusOneTotal: number;
}
