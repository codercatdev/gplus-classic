import { useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { AlertTriangle, ExternalLink, MapPin, Navigation } from 'lucide-react';
import { buildGoogleMapsPlaceUrl } from './mapsApi';
import type { LatLngBoundsLiteral, LatLngLiteral, PlaceSummary, RouteResult, ZagatStats } from './types';

interface MapPanelProps {
  places: PlaceSummary[];
  selectedPlaceId: string | null;
  onSelectPlace: (place: PlaceSummary) => void;
  statsByPlaceId: Map<string, ZagatStats>;
  searchCenter: LatLngLiteral;
  viewportTrigger: string;
  searchViewport?: LatLngBoundsLiteral | null;
  route: RouteResult | null;
  infoOpenPlaceId: string | null;
  onInfoOpenChange: (placeId: string | null) => void;
  onAuthFailure: (message: string) => void;
  authError: string | null;
}

const DEFAULT_FALLBACK_CENTER: LatLngLiteral = { lat: 37.7749, lng: -122.4194 };

function computeBoundsFromPoints(points: LatLngLiteral[]): LatLngBoundsLiteral | null {
  if (points.length === 0) return null;
  let south = points[0].lat;
  let north = points[0].lat;
  let west = points[0].lng;
  let east = points[0].lng;
  for (const pt of points) {
    if (pt.lat < south) south = pt.lat;
    if (pt.lat > north) north = pt.lat;
    if (pt.lng < west) west = pt.lng;
    if (pt.lng > east) east = pt.lng;
  }
  return { south, west, north, east };
}

function PlaceMarker({
  place,
  selected,
  stats,
  infoOpen,
  onSelect,
  onCloseInfo,
}: {
  place: PlaceSummary;
  selected: boolean;
  stats?: ZagatStats;
  infoOpen: boolean;
  onSelect: (place: PlaceSummary) => void;
  onCloseInfo: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();

  const pinColors = selected
    ? { background: '#a50e0e', borderColor: '#f4b400', glyphColor: '#ffffff', scale: 1.25 }
    : place.source === 'reviewed'
      ? { background: '#dd4b39', borderColor: '#8c0c0c', glyphColor: '#ffffff', scale: 1.05 }
      : { background: '#c53929', borderColor: '#7a1c16', glyphColor: '#ffffff', scale: 1.0 };

  const glyphText = selected
    ? '★'
    : stats
      ? String(stats.foodAvg)
      : place.source === 'details'
        ? '●'
        : undefined;

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={place.position}
        title={place.name}
        zIndex={selected ? 50 : stats ? 20 : 10}
        onClick={() => onSelect(place)}
      >
        <Pin
          background={pinColors.background}
          borderColor={pinColors.borderColor}
          glyphColor={pinColors.glyphColor}
          glyphText={glyphText}
          scale={pinColors.scale}
        />
      </AdvancedMarker>
      {infoOpen && marker && (
        <InfoWindow anchor={marker} maxWidth={250} onCloseClick={onCloseInfo}>
          <div className="gplus-local-infowindow">
            <h3>{place.name}</h3>
            {place.address && <p>{place.address}</p>}
            {stats ? (
              <div className="gplus-local-infowindow-scores">
                <span>Food {stats.foodAvg}</span>
                <span>Decor {stats.decorAvg}</span>
                <span>Service {stats.serviceAvg}</span>
                <span>{stats.costLabel}</span>
              </div>
            ) : (
              <p>No Zagat reviews yet. Be the first to rate this spot.</p>
            )}
            <a
              href={buildGoogleMapsPlaceUrl(place)}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: '0.78rem',
                color: '#1a73e8',
                fontWeight: 500,
              }}
            >
              Open in Google Maps
              <ExternalLink size={12} aria-hidden="true" />
            </a>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function RoutePolylineOverlay({ route }: { route: RouteResult | null }) {
  const map = useMap();
  const geometryLib = useMapsLibrary('geometry');
  const mapsLib = useMapsLibrary('maps');

  useEffect(() => {
    if (!map || !geometryLib || !mapsLib || !route?.encodedPolyline) return;

    const decodedPath = geometryLib.encoding.decodePath(route.encodedPolyline);
    if (decodedPath.length === 0) return;

    const polyline = new mapsLib.Polyline({
      path: decodedPath,
      map,
      strokeColor: '#1a73e8',
      strokeOpacity: 0.9,
      strokeWeight: 5,
    });

    const pts: LatLngLiteral[] = decodedPath.map((p: { lat: () => number; lng: () => number }) => ({
      lat: p.lat(),
      lng: p.lng(),
    }));
    const bounds = computeBoundsFromPoints(pts);
    if (bounds) {
      map.fitBounds(bounds, 56);
    }

    return () => {
      polyline.setMap(null);
    };
  }, [map, geometryLib, mapsLib, route]);

  return null;
}

function MapViewportSync({
  places,
  selectedPlace,
  searchCenter,
  searchViewport,
  viewportTrigger,
  hasActiveRoute,
}: {
  places: PlaceSummary[];
  selectedPlace: PlaceSummary | null;
  searchCenter: LatLngLiteral;
  searchViewport?: LatLngBoundsLiteral | null;
  viewportTrigger: string;
  hasActiveRoute: boolean;
}) {
  const map = useMap();
  const lastTriggerRef = useRef<string>('');

  useEffect(() => {
    if (!map || hasActiveRoute) return;
    if (lastTriggerRef.current === viewportTrigger) return;
    lastTriggerRef.current = viewportTrigger;

    if (selectedPlace) {
      if (selectedPlace.viewport) {
        map.fitBounds(selectedPlace.viewport, 60);
      } else {
        map.panTo(selectedPlace.position);
        const currentZoom = map.getZoom() ?? 12;
        if (currentZoom < 14) map.setZoom(15);
      }
      return;
    }

    if (searchViewport) {
      map.fitBounds(searchViewport, 48);
      return;
    }

    if (places.length >= 2) {
      const bounds = computeBoundsFromPoints(places.map((p) => p.position));
      if (bounds) {
        map.fitBounds(bounds, 52);
      }
      return;
    }

    if (places.length === 1) {
      map.panTo(places[0].position);
      map.setZoom(14);
      return;
    }

    map.panTo(searchCenter);
    map.setZoom(12);
  }, [map, places, selectedPlace, searchCenter, searchViewport, viewportTrigger, hasActiveRoute]);

  return null;
}

export function MapPanel({
  places,
  selectedPlaceId,
  onSelectPlace,
  statsByPlaceId,
  searchCenter,
  viewportTrigger,
  searchViewport,
  route,
  infoOpenPlaceId,
  onInfoOpenChange,
  onAuthFailure,
  authError,
}: MapPanelProps) {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';
  const mapId = import.meta.env.VITE_GOOGLE_MAPS_MAP_ID || 'DEMO_MAP_ID';
  const [mapLoadError, setMapLoadError] = useState<string | null>(null);

  useEffect(() => {
    const win = window as unknown as { gm_authFailure?: () => void };
    const previous = win.gm_authFailure;
    win.gm_authFailure = () => {
      const msg =
        'Google Maps authentication failed (gm_authFailure). Verify the Maps Client Key HTTP referrer restrictions, API targets, and daily load limit.';
      setMapLoadError(msg);
      onAuthFailure(msg);
    };
    return () => {
      win.gm_authFailure = previous;
    };
  }, [onAuthFailure]);

  const selectedPlace = useMemo(
    () => places.find((p) => p.id === selectedPlaceId) ?? null,
    [places, selectedPlaceId]
  );

  const initialCenter = selectedPlace?.position ?? places[0]?.position ?? searchCenter ?? DEFAULT_FALLBACK_CENTER;
  const activeError = authError || mapLoadError;

  return (
    <div className="gplus-local-map-card">
      <div className="gplus-local-map-canvas">
        {!apiKey ? (
          <div className="gplus-local-map-fallback" role="alert">
            <AlertTriangle size={28} aria-hidden="true" />
            <strong>Interactive map unavailable</strong>
            <p style={{ margin: 0, maxInlineSize: 420 }}>
              Missing <code>VITE_GOOGLE_MAPS_API_KEY</code>. Configure a referrer-restricted Google Maps Client Key to render the map.
            </p>
          </div>
        ) : activeError ? (
          <div className="gplus-local-map-fallback" role="alert">
            <AlertTriangle size={28} aria-hidden="true" />
            <strong>Google Maps authentication error</strong>
            <p style={{ margin: 0, maxInlineSize: 440 }}>{activeError}</p>
          </div>
        ) : (
          <APIProvider
            apiKey={apiKey}
            language="en"
            region="US"
            onError={() => {
              const msg =
                'Failed to load Google Maps JavaScript SDK. Check network connectivity and Client Key restrictions.';
              setMapLoadError(msg);
              onAuthFailure(msg);
            }}
          >
            <GoogleMap
              defaultCenter={initialCenter}
              defaultZoom={12}
              mapId={mapId}
              internalUsageAttributionIds={['gmp_git_agentskills_v1']}
              gestureHandling="greedy"
              mapTypeControl={false}
              streetViewControl={false}
              style={{ width: '100%', height: '100%' }}
            >
              {places.map((place) => (
                <PlaceMarker
                  key={place.id}
                  place={place}
                  selected={place.id === selectedPlaceId}
                  stats={statsByPlaceId.get(place.id)}
                  infoOpen={infoOpenPlaceId === place.id}
                  onSelect={onSelectPlace}
                  onCloseInfo={() => onInfoOpenChange(null)}
                />
              ))}

              {route?.originPosition && (
                <AdvancedMarker position={route.originPosition} title={`Route origin: ${route.originLabel}`} zIndex={35}>
                  <Pin background="#0f9d58" borderColor="#0b8043" glyphColor="#ffffff" glyphText="A" scale={1.05} />
                </AdvancedMarker>
              )}

              <RoutePolylineOverlay route={route} />

              <MapViewportSync
                places={places}
                selectedPlace={selectedPlace}
                searchCenter={searchCenter}
                searchViewport={searchViewport}
                viewportTrigger={viewportTrigger}
                hasActiveRoute={Boolean(route)}
              />
            </GoogleMap>
          </APIProvider>
        )}
      </div>

      <div className="gplus-local-map-legend">
        <div className="gplus-local-legend-items">
          <span>
            <span className="gplus-local-legend-dot" style={{ background: '#a50e0e', border: '2px solid #f4b400' }} aria-hidden="true" />
            Selected
          </span>
          <span>
            <span className="gplus-local-legend-dot" style={{ background: '#dd4b39' }} aria-hidden="true" />
            <MapPin size={12} aria-hidden="true" style={{ display: 'inline', verticalAlign: '-2px', marginInlineEnd: 2 }} />
            Local / Zagat rated
          </span>
          {route && (
            <span>
              <span className="gplus-local-legend-dot" style={{ background: '#0f9d58' }} aria-hidden="true" />
              <Navigation size={12} aria-hidden="true" style={{ display: 'inline', verticalAlign: '-2px', marginInlineEnd: 2 }} />
              Route origin
            </span>
          )}
        </div>
        <div className="gplus-local-legal-links">
          <a
            href="https://maps.google.com/help/terms_maps/?utm_campaign=gmp_git_agentskills_v1"
            target="_blank"
            rel="noopener noreferrer"
          >
            Google Maps Terms
          </a>
          <a
            href="https://policies.google.com/privacy?utm_campaign=gmp_git_agentskills_v1"
            target="_blank"
            rel="noopener noreferrer"
          >
            Privacy
          </a>
        </div>
      </div>
    </div>
  );
}
