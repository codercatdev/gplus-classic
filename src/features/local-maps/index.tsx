import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { deleteDoc, doc, updateDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  BookOpen,
  Coffee,
  Crosshair,
  ExternalLink,
  Landmark,
  MapPin,
  Navigation,
  PenLine,
  RefreshCw,
  Search,
  Share2,
  Trees,
  Utensils,
  X,
} from 'lucide-react';
import { useGPlus } from '../../App';
import { db, formatActionError, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { ComposerOptions, LocalReview, PostLocation } from '../../types/gplus';
import {
  autocompletePlacesProxy,
  buildGoogleMapsPlaceUrl,
  computeRouteProxy,
  computeZagatStats,
  formatDistance,
  formatDuration,
  geocodeAddressProxy,
  getPlaceDetailsProxy,
  ProxyApiError,
  searchPlacesProxy,
} from './mapsApi';
import { MapPanel } from './MapPanel';
import { ZagatReviewDialog } from './ZagatReviewDialog';
import { ReviewCard, ZagatScoreBoard } from './ZagatScoreBoard';
import type {
  LatLngBoundsLiteral,
  LatLngLiteral,
  PlaceSuggestion,
  PlaceSummary,
  RouteResult,
  TravelMode,
  ZagatStats,
} from './types';
import './local-maps.css';

const DEFAULT_CENTER: LatLngLiteral = { lat: 37.7749, lng: -122.4194 };
const DEFAULT_AREA_LABEL = 'San Francisco, CA';

const CATEGORIES = [
  { id: 'Restaurants', label: 'Restaurants', query: 'Restaurants', icon: Utensils },
  { id: 'Cafes', label: 'Cafes', query: 'Coffee cafes', icon: Coffee },
  { id: 'Museums', label: 'Museums', query: 'Museums', icon: Landmark },
  { id: 'Parks', label: 'Parks', query: 'Parks', icon: Trees },
  { id: 'Bookstores', label: 'Bookstores', query: 'Bookstores', icon: BookOpen },
] as const;

const TRAVEL_MODE_OPTIONS: { value: TravelMode; label: string }[] = [
  { value: 'DRIVE', label: 'Drive' },
  { value: 'WALK', label: 'Walk' },
  { value: 'BICYCLE', label: 'Bike' },
  { value: 'TRANSIT', label: 'Transit' },
];

type ActiveTab = 'explore' | 'reviews';
type ReviewSort = 'recent' | 'food' | 'plusones';

function createSessionToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function isValidCoord(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
}

export function LocalMapsView() {
  const { localReviews, user, ensureSignedIn, openComposer, showToast } = useGPlus();

  const tabExploreId = useId();
  const tabReviewsId = useId();
  const panelExploreId = useId();
  const panelReviewsId = useId();
  const searchInputId = useId();
  const listboxId = useId();
  const areaInputId = useId();
  const routeOriginId = useId();
  const routeModeId = useId();
  const reviewSortId = useId();
  const reviewFilterId = useId();

  const tabExploreRef = useRef<HTMLButtonElement>(null);
  const tabReviewsRef = useRef<HTMLButtonElement>(null);
  const comboboxWrapRef = useRef<HTMLDivElement>(null);

  const sessionTokenRef = useRef<string | null>(null);
  const autocompleteAbortRef = useRef<AbortController | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const routeAbortRef = useRef<AbortController | null>(null);
  const geocodeAbortRef = useRef<AbortController | null>(null);

  // Request deduplication & non-retryable (400/403/429) error latches
  const failedAutocompleteKeyRef = useRef<string | null>(null);
  const failedSearchKeyRef = useRef<string | null>(null);
  const lastSearchKeyRef = useRef<string | null>(null);
  const failedRouteKeyRef = useRef<string | null>(null);
  const lastRouteKeyRef = useRef<string | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('explore');
  const [searchInput, setSearchInput] = useState('');
  const [areaInput, setAreaInput] = useState('');
  const [areaCenter, setAreaCenter] = useState<LatLngLiteral>(DEFAULT_CENTER);
  const [areaLabel, setAreaLabel] = useState(DEFAULT_AREA_LABEL);
  const [areaViewport, setAreaViewport] = useState<LatLngBoundsLiteral | null>(null);
  const [geocodingArea, setGeocodingArea] = useState(false);

  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(-1);

  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<PlaceSummary[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);

  const [selectedPlace, setSelectedPlace] = useState<PlaceSummary | null>(null);
  const [infoOpenPlaceId, setInfoOpenPlaceId] = useState<string | null>(null);
  const [viewportTrigger, setViewportTrigger] = useState('init');

  const [proxyError, setProxyError] = useState<string | null>(null);
  const [lastFailedAction, setLastFailedAction] = useState<(() => void) | null>(null);
  const [mapAuthError, setMapAuthError] = useState<string | null>(null);

  const [routeOpen, setRouteOpen] = useState(false);
  const [routeOriginInput, setRouteOriginInput] = useState('');
  const [routeMode, setRouteMode] = useState<TravelMode>('DRIVE');
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeResult, setRouteResult] = useState<RouteResult | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);

  const [reviewDialogOpen, setReviewDialogOpen] = useState(false);
  const [pendingPlusOneIds, setPendingPlusOneIds] = useState<Record<string, boolean>>({});
  const [reviewSort, setReviewSort] = useState<ReviewSort>('recent');
  const [reviewFilter, setReviewFilter] = useState('');

  // Group all Firestore local_reviews by placeId
  const reviewsByPlaceId = useMemo(() => {
    const map = new Map<string, LocalReview[]>();
    for (const r of localReviews) {
      if (!r.placeId) continue;
      const list = map.get(r.placeId);
      if (list) {
        list.push(r);
      } else {
        map.set(r.placeId, [r]);
      }
    }
    return map;
  }, [localReviews]);

  const statsByPlaceId = useMemo(() => {
    const map = new Map<string, ZagatStats>();
    reviewsByPlaceId.forEach((list, pid) => {
      const stats = computeZagatStats(list);
      if (stats) map.set(pid, stats);
    });
    return map;
  }, [reviewsByPlaceId]);

  // Unique real places extracted strictly from persisted Firestore local_reviews (no mocked places)
  const reviewedPlaces = useMemo<PlaceSummary[]>(() => {
    const seen = new Map<string, PlaceSummary>();
    for (const r of localReviews) {
      if (!r.placeId || seen.has(r.placeId)) continue;
      if (!isValidCoord(r.lat, r.lng)) continue;
      seen.set(r.placeId, {
        id: r.placeId,
        name: r.placeName || 'Reviewed Place',
        address: r.placeAddress || '',
        position: { lat: r.lat, lng: r.lng },
        source: 'reviewed',
      });
    }
    return Array.from(seen.values());
  }, [localReviews]);

  // Combined list rendered in left rail & on map
  const displayedPlaces = useMemo<PlaceSummary[]>(() => {
    const map = new Map<string, PlaceSummary>();
    for (const p of searchResults) {
      map.set(p.id, p);
    }
    if (selectedPlace && !map.has(selectedPlace.id)) {
      map.set(selectedPlace.id, selectedPlace);
    }
    if (!hasSearched) {
      for (const p of reviewedPlaces) {
        if (!map.has(p.id)) map.set(p.id, p);
      }
    }
    return Array.from(map.values());
  }, [hasSearched, reviewedPlaces, searchResults, selectedPlace]);

  // Auto-select first reviewed place on initial load if available
  useEffect(() => {
    if (!selectedPlace && !hasSearched && reviewedPlaces.length > 0) {
      setSelectedPlace(reviewedPlaces[0]);
      setViewportTrigger(`init-reviewed:${reviewedPlaces[0].id}`);
    }
  }, [hasSearched, reviewedPlaces, selectedPlace]);

  // Cancel inflight requests on unmount
  useEffect(() => {
    return () => {
      autocompleteAbortRef.current?.abort();
      searchAbortRef.current?.abort();
      routeAbortRef.current?.abort();
      geocodeAbortRef.current?.abort();
    };
  }, []);

  // Close autocomplete dropdown on outside pointer down
  useEffect(() => {
    const onOutsideClick = (e: PointerEvent) => {
      if (comboboxWrapRef.current && !comboboxWrapRef.current.contains(e.target as Node)) {
        setSuggestionsOpen(false);
        setActiveSuggestionIdx(-1);
      }
    };
    document.addEventListener('pointerdown', onOutsideClick);
    return () => document.removeEventListener('pointerdown', onOutsideClick);
  }, []);

  // Debounced Places (New) Autocomplete (300ms, reused sessionToken)
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed.length < 2 || !suggestionsOpen) {
      setSuggestions([]);
      setLoadingSuggestions(false);
      setActiveSuggestionIdx(-1);
      return;
    }

    const requestKey = trimmed.toLowerCase();
    if (failedAutocompleteKeyRef.current === requestKey) {
      setLoadingSuggestions(false);
      return;
    }

    const timer = window.setTimeout(() => {
      autocompleteAbortRef.current?.abort();
      const ctrl = new AbortController();
      autocompleteAbortRef.current = ctrl;

      if (!sessionTokenRef.current) {
        sessionTokenRef.current = createSessionToken();
      }
      const token = sessionTokenRef.current;

      setLoadingSuggestions(true);
      autocompletePlacesProxy(trimmed, token, ctrl.signal)
        .then((items) => {
          if (ctrl.signal.aborted) return;
          setSuggestions(items);
          setActiveSuggestionIdx(-1);
        })
        .catch((err: unknown) => {
          if (ctrl.signal.aborted) return;
          if (err instanceof ProxyApiError && err.isNonRetryable) {
            failedAutocompleteKeyRef.current = requestKey;
          }
          setSuggestions([]);
          setProxyError(err instanceof Error ? err.message : 'Autocomplete request failed.');
          setLastFailedAction(null);
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setLoadingSuggestions(false);
        });
    }, 300);

    return () => window.clearTimeout(timer);
  }, [searchInput, suggestionsOpen]);

  const runPlaceSearch = useCallback(
    async (queryText: string, options?: { category?: string | null; forceRetry?: boolean; centerOverride?: LatLngLiteral }) => {
      const trimmed = queryText.trim();
      if (!trimmed) return;
      const center = options?.centerOverride ?? areaCenter;
      const reqKey = `${trimmed.toLowerCase()}|${center.lat.toFixed(3)},${center.lng.toFixed(3)}`;

      if (!options?.forceRetry) {
        if (failedSearchKeyRef.current === reqKey) return;
        if (lastSearchKeyRef.current === reqKey && hasSearched && searchResults.length > 0) return;
      }

      searchAbortRef.current?.abort();
      const ctrl = new AbortController();
      searchAbortRef.current = ctrl;

      setSuggestionsOpen(false);
      setActiveSuggestionIdx(-1);
      setProxyError(null);
      setLastFailedAction(null);
      setSearchLoading(true);
      setRouteResult(null);
      setRouteError(null);
      setActiveTab('explore');
      if (options?.category !== undefined) {
        setActiveCategory(options.category);
      } else {
        setActiveCategory(null);
      }

      try {
        const results = await searchPlacesProxy(trimmed, center, 8000, ctrl.signal);
        if (ctrl.signal.aborted) return;
        failedSearchKeyRef.current = null;
        lastSearchKeyRef.current = reqKey;
        setHasSearched(true);
        setSearchResults(results);
        if (results.length > 0) {
          setSelectedPlace(results[0]);
          setInfoOpenPlaceId(results[0].id);
        } else {
          setSelectedPlace(null);
          setInfoOpenPlaceId(null);
        }
        setViewportTrigger(`search:${reqKey}:${Date.now()}`);
      } catch (err: unknown) {
        if (ctrl.signal.aborted) return;
        if (err instanceof ProxyApiError && err.isNonRetryable) {
          failedSearchKeyRef.current = reqKey;
        }
        setProxyError(err instanceof Error ? err.message : 'Unable to search places right now.');
        setLastFailedAction(() => () => {
          void runPlaceSearch(trimmed, { ...options, forceRetry: true });
        });
      } finally {
        if (!ctrl.signal.aborted) setSearchLoading(false);
      }
    },
    [areaCenter, hasSearched, searchResults.length]
  );

  const handleSelectSuggestion = useCallback(
    async (suggestion: PlaceSuggestion) => {
      setSuggestionsOpen(false);
      setActiveSuggestionIdx(-1);
      setSearchInput(suggestion.text);
      setProxyError(null);
      setLastFailedAction(null);
      setSearchLoading(true);
      setRouteResult(null);
      setRouteError(null);

      // Reuse sessionToken for Place Details, then reset to start a fresh session next time
      const token = sessionTokenRef.current;
      sessionTokenRef.current = null;

      try {
        const details = await getPlaceDetailsProxy(suggestion.placeId, token);
        setSelectedPlace(details);
        setInfoOpenPlaceId(details.id);
        setSearchResults((prev) => {
          const rest = prev.filter((p) => p.id !== details.id);
          return [details, ...rest];
        });
        setHasSearched(true);
        setActiveCategory(null);
        setActiveTab('explore');
        setViewportTrigger(`details:${details.id}:${Date.now()}`);
      } catch (err: unknown) {
        setProxyError(err instanceof Error ? err.message : 'Could not load place details.');
        setLastFailedAction(() => () => {
          void handleSelectSuggestion(suggestion);
        });
      } finally {
        setSearchLoading(false);
      }
    },
    []
  );

  const handleSetArea = useCallback(async () => {
    const trimmed = areaInput.trim();
    if (!trimmed) {
      setAreaCenter(DEFAULT_CENTER);
      setAreaLabel(DEFAULT_AREA_LABEL);
      setAreaViewport(null);
      setViewportTrigger(`area-default:${Date.now()}`);
      return;
    }

    geocodeAbortRef.current?.abort();
    const ctrl = new AbortController();
    geocodeAbortRef.current = ctrl;
    setGeocodingArea(true);
    setProxyError(null);
    setLastFailedAction(null);

    try {
      const results = await geocodeAddressProxy(trimmed, ctrl.signal);
      if (ctrl.signal.aborted) return;
      if (results.length === 0) {
        setProxyError(`No area found matching "${trimmed}". Try a city or full address.`);
        return;
      }
      const match = results[0];
      setAreaCenter(match.position);
      setAreaLabel(match.formattedAddress);
      setAreaViewport(match.viewport ?? null);
      setViewportTrigger(`area:${match.formattedAddress}:${Date.now()}`);
      showToast(`Search area set to ${match.formattedAddress}.`);

      if (activeCategory) {
        const cat = CATEGORIES.find((c) => c.id === activeCategory);
        if (cat) {
          void runPlaceSearch(cat.query, {
            category: cat.id,
            centerOverride: match.position,
            forceRetry: true,
          });
        }
      }
    } catch (err: unknown) {
      if (ctrl.signal.aborted) return;
      setProxyError(err instanceof Error ? err.message : 'Could not geocode that area.');
    } finally {
      if (!ctrl.signal.aborted) setGeocodingArea(false);
    }
  }, [activeCategory, areaInput, runPlaceSearch, showToast]);

  const handleSearchSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (activeSuggestionIdx >= 0 && suggestions[activeSuggestionIdx]) {
      void handleSelectSuggestion(suggestions[activeSuggestionIdx]);
      return;
    }
    const q = searchInput.trim();
    if (!q) {
      if (areaInput.trim()) void handleSetArea();
      return;
    }
    void runPlaceSearch(q, { category: null, forceRetry: true });
  };

  const handleSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (!suggestionsOpen || suggestions.length === 0) {
      if (e.key === 'Escape') {
        setSuggestionsOpen(false);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveSuggestionIdx((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveSuggestionIdx((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setSuggestionsOpen(false);
      setActiveSuggestionIdx(-1);
    } else if (e.key === 'Enter' && activeSuggestionIdx >= 0) {
      e.preventDefault();
      void handleSelectSuggestion(suggestions[activeSuggestionIdx]);
    }
  };

  const handleSelectPlace = useCallback((place: PlaceSummary) => {
    setSelectedPlace(place);
    setInfoOpenPlaceId(place.id);
    setRouteResult(null);
    setRouteError(null);
    setViewportTrigger(`select:${place.id}:${Date.now()}`);
  }, []);

  const handleFocusPlaceFromReview = useCallback((review: LocalReview) => {
    if (!isValidCoord(review.lat, review.lng)) return;
    const place: PlaceSummary = {
      id: review.placeId,
      name: review.placeName,
      address: review.placeAddress || '',
      position: { lat: review.lat, lng: review.lng },
      source: 'reviewed',
    };
    setSelectedPlace(place);
    setInfoOpenPlaceId(place.id);
    setRouteResult(null);
    setRouteError(null);
    setActiveTab('explore');
    setViewportTrigger(`review-focus:${place.id}:${Date.now()}`);
  }, []);

  const handleComputeRoute = useCallback(
    async (opts?: { originCoords?: LatLngLiteral; originLabel?: string; forceRetry?: boolean }) => {
      if (!selectedPlace) return;
      const originLabel = opts?.originLabel ?? (routeOriginInput.trim() || areaLabel);
      const originPayload = opts?.originCoords ?? originLabel;
      const reqKey = `${originLabel.toLowerCase()}|${selectedPlace.id}|${routeMode}`;

      if (!opts?.forceRetry) {
        if (failedRouteKeyRef.current === reqKey) return;
        if (lastRouteKeyRef.current === reqKey && routeResult) return;
      }

      routeAbortRef.current?.abort();
      const ctrl = new AbortController();
      routeAbortRef.current = ctrl;

      setRouteLoading(true);
      setRouteError(null);
      setProxyError(null);

      try {
        let originPosition = opts?.originCoords;
        if (!originPosition && typeof originPayload === 'string') {
          try {
            const geo = await geocodeAddressProxy(originPayload, ctrl.signal);
            if (geo[0]) originPosition = geo[0].position;
          } catch {
            // Proceed to /api/routes with string address even if optional origin pin geocode fails
          }
        }

        const result = await computeRouteProxy({
          origin: originPayload,
          originLabel,
          destination: selectedPlace,
          travelMode: routeMode,
          originPosition,
          signal: ctrl.signal,
        });
        if (ctrl.signal.aborted) return;
        failedRouteKeyRef.current = null;
        lastRouteKeyRef.current = reqKey;
        setRouteResult(result);
      } catch (err: unknown) {
        if (ctrl.signal.aborted) return;
        if (err instanceof ProxyApiError && err.isNonRetryable) {
          failedRouteKeyRef.current = reqKey;
        }
        const message = err instanceof Error ? err.message : 'Unable to compute route right now.';
        setRouteError(message);
        setProxyError(message);
      } finally {
        if (!ctrl.signal.aborted) setRouteLoading(false);
      }
    },
    [areaLabel, routeMode, routeOriginInput, routeResult, selectedPlace]
  );

  const handleUseMyLocationForRoute = () => {
    if (!selectedPlace) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setRouteError('Browser location is not available on this device. Enter a starting address instead.');
      return;
    }
    setRouteError(null);
    setRouteLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setRouteOriginInput('Current location');
        void handleComputeRoute({ originCoords: coords, originLabel: 'Current location', forceRetry: true });
      },
      () => {
        setRouteLoading(false);
        setRouteError('Location permission denied. Type a starting address or city to get directions.');
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
    );
  };

  const handleCheckInShare = () => {
    if (!selectedPlace) return;
    const stats = statsByPlaceId.get(selectedPlace.id);
    const zagatPart = stats
      ? ` (Zagat: Food ${stats.foodAvg} · Decor ${stats.decorAvg} · Service ${stats.serviceAvg} · ${stats.costLabel})`
      : '';
    const addrPart = selectedPlace.address ? ` — ${selectedPlace.address}` : '';
    const prefillText = `Checking in at **${selectedPlace.name}**${zagatPart}${addrPart} #GooglePlusLocal`;
    const location: PostLocation = {
      placeId: selectedPlace.id,
      name: selectedPlace.name,
      address: selectedPlace.address,
      lat: selectedPlace.position.lat,
      lng: selectedPlace.position.lng,
    };
    const payload = { prefillText, location } as ComposerOptions & { location: PostLocation };
    openComposer(payload);
  };

  const handleTogglePlusOne = async (review: LocalReview) => {
    if (pendingPlusOneIds[review.id]) return;
    setPendingPlusOneIds((prev) => ({ ...prev, [review.id]: true }));
    try {
      const signedIn = await ensureSignedIn();
      if (!signedIn) return;
      const uidSet = new Set<string>(Array.isArray(review.plusOneBy) ? review.plusOneBy : []);
      const wasActive = uidSet.has(signedIn.uid);
      if (wasActive) {
        uidSet.delete(signedIn.uid);
      } else {
        uidSet.add(signedIn.uid);
      }
      const nextBy = Array.from(uidSet);
      const nextCount = Math.max(0, (Number(review.plusOneCount) || 0) + (wasActive ? -1 : 1));
      try {
        await updateDoc(doc(db, 'local_reviews', review.id), {
          plusOneBy: nextBy,
          plusOneCount: nextCount,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `local_reviews/${review.id}`);
      }
    } catch (err) {
      setProxyError(formatActionError('Could not update +1 right now. Please try again.', err));
    } finally {
      setPendingPlusOneIds((prev) => ({ ...prev, [review.id]: false }));
    }
  };

  const handleDeleteReview = async (review: LocalReview) => {
    const signedIn = await ensureSignedIn();
    if (!signedIn || signedIn.uid !== review.authorId) return;
    try {
      await deleteDoc(doc(db, 'local_reviews', review.id));
      showToast('Review deleted.');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.DELETE, `local_reviews/${review.id}`);
      } catch {
        setProxyError(formatActionError('Could not delete that review right now.', err));
      }
    }
  };

  const handleTabKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const next: ActiveTab = activeTab === 'explore' ? 'reviews' : 'explore';
      setActiveTab(next);
      (next === 'explore' ? tabExploreRef.current : tabReviewsRef.current)?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActiveTab('explore');
      tabExploreRef.current?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      setActiveTab('reviews');
      tabReviewsRef.current?.focus();
    }
  };

  const selectedStats = selectedPlace ? (statsByPlaceId.get(selectedPlace.id) ?? null) : null;
  const selectedPlaceReviews = useMemo(() => {
    if (!selectedPlace) return [];
    const list = reviewsByPlaceId.get(selectedPlace.id) ?? [];
    return [...list].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }, [reviewsByPlaceId, selectedPlace]);

  const sortedCommunityReviews = useMemo(() => {
    const filter = reviewFilter.trim().toLowerCase();
    const base = filter
      ? localReviews.filter(
          (r) =>
            r.placeName.toLowerCase().includes(filter) ||
            r.placeAddress.toLowerCase().includes(filter) ||
            r.quoteSummary.toLowerCase().includes(filter) ||
            r.reviewText.toLowerCase().includes(filter) ||
            r.authorName.toLowerCase().includes(filter)
        )
      : localReviews;

    return [...base].sort((a, b) => {
      if (reviewSort === 'food') return (b.foodScore || 0) - (a.foodScore || 0);
      if (reviewSort === 'plusones') return (b.plusOneCount || 0) - (a.plusOneCount || 0);
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });
  }, [localReviews, reviewFilter, reviewSort]);

  const onAuthFailure = useCallback((msg: string) => {
    setMapAuthError(msg);
  }, []);

  const missingClientKey = !(import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '');

  return (
    <section className="gplus-local" aria-labelledby="main-heading">
      <div className="gplus-local-hero">
        <div className="gplus-local-title-group">
          <div className="gplus-local-heading-row">
            <h1 id="main-heading" tabIndex={-1} className="gplus-main-heading">
              Local Places &amp; Reviews
            </h1>
            <span className="gplus-local-zagat-wordmark" aria-label="Zagat 30-point rating scale">
              Zagat
            </span>
          </div>
          <p className="gplus-local-subtitle">
            Discover restaurants, cafes, museums, parks, and bookstores rated by your community on the classic 30-point Zagat scale.
          </p>
        </div>
      </div>

      {/* Mode Tabs */}
      <div
        className="gplus-tablist"
        aria-label="Local views"
        onKeyDown={handleTabKeyDown}
        {...({ focusgroup: 'tablist nomemory' } as Record<string, string>)}
      >
        <button
          ref={tabExploreRef}
          id={tabExploreId}
          type="button"
          role="tab"
          className="gplus-tab"
          aria-selected={activeTab === 'explore'}
          onClick={() => setActiveTab('explore')}
          {...(activeTab === 'explore' ? ({ focusgroupstart: '' } as Record<string, string>) : {})}
        >
          Explore Map
        </button>
        <button
          ref={tabReviewsRef}
          id={tabReviewsId}
          type="button"
          role="tab"
          className="gplus-tab"
          aria-selected={activeTab === 'reviews'}
          onClick={() => setActiveTab('reviews')}
          {...(activeTab === 'reviews' ? ({ focusgroupstart: '' } as Record<string, string>) : {})}
        >
          Community Reviews ({localReviews.length})
        </button>
      </div>

      {/* Unified Error Alert Banner (missing key / gm_authFailure / proxy errors) */}
      {(proxyError || mapAuthError || missingClientKey) && (
        <div className="gplus-local-alert" role="alert">
          <div className="gplus-local-alert-content">
            <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
            <span>
              {proxyError ||
                mapAuthError ||
                'Missing VITE_GOOGLE_MAPS_API_KEY. Map rendering requires a configured Google Maps Client Key.'}
            </span>
          </div>
          <div className="gplus-local-alert-actions">
            {proxyError && lastFailedAction && (
              <button
                type="button"
                className="gplus-btn"
                onClick={() => lastFailedAction()}
              >
                <RefreshCw size={14} aria-hidden="true" />
                Retry
              </button>
            )}
            {proxyError && (
              <button
                type="button"
                className="gplus-btn gplus-btn--ghost"
                aria-label="Dismiss error banner"
                onClick={() => {
                  setProxyError(null);
                  setLastFailedAction(null);
                }}
              >
                <X size={16} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Search & Category Chips */}
      <search className="gplus-local-search-card" aria-label="Search local places">
        <form className="gplus-local-search-controls" onSubmit={handleSearchSubmit}>
          <div ref={comboboxWrapRef} className="gplus-local-combobox-wrap">
            <label htmlFor={searchInputId} className="gplus-label">
              Find a place
            </label>
            <div className="gplus-local-input-row" style={{ marginBlockStart: 4 }}>
              <span className="gplus-local-input-icon" aria-hidden="true">
                <Search size={16} />
              </span>
              <input
                id={searchInputId}
                type="search"
                role="combobox"
                autoComplete="off"
                aria-autocomplete="list"
                aria-expanded={suggestionsOpen && (loadingSuggestions || suggestions.length > 0)}
                aria-controls={listboxId}
                aria-activedescendant={
                  activeSuggestionIdx >= 0 && suggestions[activeSuggestionIdx]
                    ? `${listboxId}-opt-${activeSuggestionIdx}`
                    : undefined
                }
                className="gplus-local-search-input"
                placeholder="Search espresso bars, ramen, museums, parks..."
                value={searchInput}
                onChange={(e) => {
                  setSearchInput(e.target.value);
                  setSuggestionsOpen(true);
                  setActiveSuggestionIdx(-1);
                }}
                onFocus={() => {
                  if (searchInput.trim().length >= 2) setSuggestionsOpen(true);
                }}
                onKeyDown={handleSearchKeyDown}
              />
              {searchInput && (
                <button
                  type="button"
                  className="gplus-local-clear-btn"
                  aria-label="Clear place search"
                  onClick={() => {
                    setSearchInput('');
                    setSuggestions([]);
                    setSuggestionsOpen(false);
                    setActiveSuggestionIdx(-1);
                    sessionTokenRef.current = null;
                  }}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              )}
            </div>

            {suggestionsOpen && searchInput.trim().length >= 2 && (loadingSuggestions || suggestions.length > 0) && (
              <ul id={listboxId} role="listbox" aria-label="Place suggestions" className="gplus-local-suggestions">
                {loadingSuggestions && (
                  <li className="gplus-local-suggestion-meta" role="presentation">
                    Searching places...
                  </li>
                )}
                {suggestions.map((s, idx) => (
                  <li
                    key={s.placeId}
                    id={`${listboxId}-opt-${idx}`}
                    role="option"
                    aria-selected={idx === activeSuggestionIdx}
                    className="gplus-local-suggestion"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      void handleSelectSuggestion(s);
                    }}
                    onMouseEnter={() => setActiveSuggestionIdx(idx)}
                  >
                    <MapPin size={14} aria-hidden="true" style={{ flexShrink: 0, color: '#dd4b39' }} />
                    <span>{s.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <label htmlFor={areaInputId} className="gplus-label">
              Near city or address
            </label>
            <div className="gplus-local-input-row" style={{ marginBlockStart: 4 }}>
              <span className="gplus-local-input-icon" aria-hidden="true">
                <MapPin size={16} />
              </span>
              <input
                id={areaInputId}
                type="text"
                className="gplus-local-search-input gplus-local-search-input--compact"
                placeholder={areaLabel}
                value={areaInput}
                onChange={(e) => setAreaInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === 'Enter' && !searchInput.trim()) {
                    e.preventDefault();
                    void handleSetArea();
                  }
                }}
              />
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="submit" className="gplus-btn gplus-btn--primary" disabled={searchLoading}>
              <Search size={15} aria-hidden="true" />
              {searchLoading ? 'Searching...' : 'Search'}
            </button>
            <button
              type="button"
              className="gplus-btn"
              disabled={geocodingArea}
              onClick={() => void handleSetArea()}
            >
              {geocodingArea ? 'Locating...' : 'Set Area'}
            </button>
          </div>
        </form>

        <div className="gplus-local-chips-row">
          <div role="group" aria-label="Quick category searches" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {CATEGORIES.map((cat) => {
              const Icon = cat.icon;
              return (
                <button
                  key={cat.id}
                  type="button"
                  className="gplus-local-chip"
                  aria-pressed={activeCategory === cat.id}
                  onClick={() => {
                    setSearchInput(cat.label);
                    void runPlaceSearch(cat.query, { category: cat.id, forceRetry: true });
                  }}
                >
                  <Icon size={14} aria-hidden="true" />
                  <span>{cat.label}</span>
                </button>
              );
            })}
          </div>
          <span className="gplus-local-bias-note">Area: {areaLabel}</span>
        </div>
      </search>

      {/* Explore Map Tab Panel */}
      <div id={panelExploreId} role="tabpanel" aria-labelledby={tabExploreId} hidden={activeTab !== 'explore'}>
        <div className="gplus-local-tabpanel-wrap">
          <div className="gplus-local-split">
            {/* Left Rail: Real Places List */}
            <aside className="gplus-local-list-panel" aria-label="Places list">
              <div className="gplus-local-list-header">
                <h2 className="gplus-local-list-title">
                  {hasSearched
                    ? `Results (${displayedPlaces.length})`
                    : `Community Rated Spots (${displayedPlaces.length})`}
                </h2>
                {hasSearched && (
                  <button
                    type="button"
                    className="gplus-btn gplus-btn--ghost"
                    style={{ minBlockSize: 28, paddingInline: 8, fontSize: '0.78rem' }}
                    onClick={() => {
                      setHasSearched(false);
                      setSearchResults([]);
                      setActiveCategory(null);
                      setSearchInput('');
                      setRouteResult(null);
                      lastSearchKeyRef.current = null;
                      setSelectedPlace(reviewedPlaces[0] ?? null);
                      setInfoOpenPlaceId(reviewedPlaces[0]?.id ?? null);
                      setViewportTrigger(`reset:${Date.now()}`);
                    }}
                  >
                    Show rated
                  </button>
                )}
              </div>

              <div className="gplus-local-list-scroll">
                {searchLoading && displayedPlaces.length === 0 && (
                  <div className="gplus-empty-state" style={{ padding: 18 }}>
                    Searching nearby places...
                  </div>
                )}

                {!searchLoading && displayedPlaces.length === 0 && (
                  <div className="gplus-empty-state" style={{ padding: 18 }}>
                    {hasSearched
                      ? 'No places matched that query. Try another search term or expand your area.'
                      : 'Search for a spot above or click a category chip (Restaurants, Cafes, Museums, Parks, Bookstores) to explore real places on the map.'}
                  </div>
                )}

                {displayedPlaces.map((place) => {
                  const stats = statsByPlaceId.get(place.id);
                  const isSelected = selectedPlace?.id === place.id;
                  return (
                    <button
                      key={place.id}
                      type="button"
                      className="gplus-local-place-btn"
                      aria-pressed={isSelected}
                      onClick={() => handleSelectPlace(place)}
                    >
                      <div className="gplus-local-place-row">
                        <span className="gplus-local-place-name">{place.name}</span>
                        {place.source === 'details' && (
                          <span className="gplus-local-source-tag">Selected</span>
                        )}
                      </div>
                      {place.address && <span className="gplus-local-place-addr">{place.address}</span>}
                      {stats ? (
                        <div className="gplus-local-mini-zagat">
                          <span className="gplus-local-mini-score">F {stats.foodAvg}</span>
                          <span>D {stats.decorAvg}</span>
                          <span>S {stats.serviceAvg}</span>
                          <span className="gplus-local-mini-cost">{stats.costLabel}</span>
                          <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>
                            ({stats.count})
                          </span>
                        </div>
                      ) : (
                        <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                          Not yet Zagat rated
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </aside>

            {/* Right Panel: Interactive Map + Selected Place Detail Card */}
            <div className="gplus-local-map-col">
              <MapPanel
                places={displayedPlaces}
                selectedPlaceId={selectedPlace?.id ?? null}
                onSelectPlace={handleSelectPlace}
                statsByPlaceId={statsByPlaceId}
                searchCenter={areaCenter}
                searchViewport={areaViewport}
                viewportTrigger={viewportTrigger}
                route={routeResult}
                infoOpenPlaceId={infoOpenPlaceId}
                onInfoOpenChange={setInfoOpenPlaceId}
                onAuthFailure={onAuthFailure}
                authError={mapAuthError}
              />

              {selectedPlace ? (
                <article className="gplus-local-detail-card" aria-label={`Details for ${selectedPlace.name}`}>
                  <div className="gplus-local-detail-head">
                    <div>
                      <h2 className="gplus-local-detail-title">{selectedPlace.name}</h2>
                      {selectedPlace.address && (
                        <p className="gplus-local-detail-address">
                          <MapPin size={15} aria-hidden="true" style={{ color: '#dd4b39', flexShrink: 0 }} />
                          <span>{selectedPlace.address}</span>
                        </p>
                      )}
                    </div>
                    <a
                      href={buildGoogleMapsPlaceUrl(selectedPlace)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="gplus-btn"
                    >
                      Google Maps
                      <ExternalLink size={14} aria-hidden="true" />
                    </a>
                  </div>

                  <ZagatScoreBoard
                    stats={selectedStats}
                    onWriteReview={() => setReviewDialogOpen(true)}
                  />

                  <div className="gplus-local-actions">
                    <button
                      type="button"
                      className="gplus-btn gplus-btn--primary"
                      onClick={() => setReviewDialogOpen(true)}
                    >
                      <PenLine size={15} aria-hidden="true" />
                      Write Zagat Review
                    </button>
                    <button
                      type="button"
                      className="gplus-btn gplus-btn--blue"
                      onClick={handleCheckInShare}
                    >
                      <Share2 size={15} aria-hidden="true" />
                      Check in &amp; Share to Stream
                    </button>
                    <button
                      type="button"
                      className="gplus-btn"
                      aria-expanded={routeOpen}
                      onClick={() => setRouteOpen((v) => !v)}
                    >
                      <Navigation size={15} aria-hidden="true" />
                      {routeOpen ? 'Hide Route' : 'Get Route'}
                    </button>
                  </div>

                  {routeOpen && (
                    <div className="gplus-local-route-box">
                      <h3 className="gplus-local-route-title">
                        <Navigation size={15} aria-hidden="true" />
                        Directions to {selectedPlace.name}
                      </h3>
                      <form
                        className="gplus-local-route-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleComputeRoute({ forceRetry: true });
                        }}
                      >
                        <div>
                          <label htmlFor={routeOriginId} className="visually-hidden">
                            Starting address or city
                          </label>
                          <input
                            id={routeOriginId}
                            type="text"
                            className="gplus-input"
                            placeholder={`Start from (${areaLabel})`}
                            value={routeOriginInput}
                            onChange={(e) => setRouteOriginInput(e.target.value)}
                          />
                        </div>
                        <div>
                          <label htmlFor={routeModeId} className="visually-hidden">
                            Travel mode
                          </label>
                          <select
                            id={routeModeId}
                            className="gplus-select"
                            value={routeMode}
                            onChange={(e) => setRouteMode(e.target.value as TravelMode)}
                          >
                            {TRAVEL_MODE_OPTIONS.map((m) => (
                              <option key={m.value} value={m.value}>
                                {m.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <button
                          type="button"
                          className="gplus-btn"
                          disabled={routeLoading}
                          onClick={handleUseMyLocationForRoute}
                        >
                          <Crosshair size={14} aria-hidden="true" />
                          My Location
                        </button>
                        <button
                          type="submit"
                          className="gplus-btn gplus-btn--blue"
                          disabled={routeLoading}
                        >
                          {routeLoading ? 'Routing...' : 'Show Route'}
                        </button>
                      </form>

                      {routeError && (
                        <div className="gplus-local-alert" role="alert">
                          <span>{routeError}</span>
                        </div>
                      )}

                      {routeResult && (
                        <div className="gplus-local-route-summary" role="status">
                          <div className="gplus-local-route-metrics">
                            <strong>{formatDuration(routeResult.durationSeconds)}</strong>
                            <span>{formatDistance(routeResult.distanceMeters)}</span>
                            <span>
                              {TRAVEL_MODE_OPTIONS.find((m) => m.value === routeResult.travelMode)?.label ?? routeResult.travelMode} from {routeResult.originLabel}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="gplus-btn"
                            onClick={() => {
                              setRouteResult(null);
                              lastRouteKeyRef.current = null;
                              setViewportTrigger(`clear-route:${selectedPlace.id}:${Date.now()}`);
                            }}
                          >
                            Clear Route
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {selectedPlaceReviews.length > 0 && (
                    <div style={{ borderBlockStart: '1px solid var(--border-subtle)', paddingBlockStart: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <h3 style={{ margin: 0, fontSize: '0.96rem', fontWeight: 700 }}>
                        Reviews for {selectedPlace.name} ({selectedPlaceReviews.length})
                      </h3>
                      <div className="gplus-local-reviews-grid">
                        {selectedPlaceReviews.map((r) => (
                          <ReviewCard
                            key={r.id}
                            review={r}
                            currentUid={user?.uid ?? null}
                            pendingPlusOne={Boolean(pendingPlusOneIds[r.id])}
                            onTogglePlusOne={(item) => void handleTogglePlusOne(item)}
                            onFocusPlace={handleFocusPlaceFromReview}
                            onDeleteReview={handleDeleteReview}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </article>
              ) : (
                <div className="gplus-empty-state">
                  Select a place from the list or click a pin on the map to see its Zagat summary, write a review, check in to the stream, or calculate a route.
                </div>
              )}
            </div>
          </div>

          {/* Community Zagat Reviews Preview Below Split Workspace */}
          {localReviews.length > 0 && (
            <section className="gplus-local-reviews-section" aria-label="Recent community Zagat reviews">
              <div className="gplus-local-reviews-header">
                <h2>Recent Community Zagat Reviews</h2>
                <button
                  type="button"
                  className="gplus-btn"
                  onClick={() => setActiveTab('reviews')}
                >
                  View all ({localReviews.length})
                </button>
              </div>
              <div className="gplus-local-reviews-grid">
                {[...localReviews]
                  .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
                  .slice(0, 6)
                  .map((r) => (
                    <ReviewCard
                      key={r.id}
                      review={r}
                      currentUid={user?.uid ?? null}
                      pendingPlusOne={Boolean(pendingPlusOneIds[r.id])}
                      onTogglePlusOne={(item) => void handleTogglePlusOne(item)}
                      onFocusPlace={handleFocusPlaceFromReview}
                      onDeleteReview={handleDeleteReview}
                    />
                  ))}
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Community Reviews Full Tab Panel */}
      <div id={panelReviewsId} role="tabpanel" aria-labelledby={tabReviewsId} hidden={activeTab !== 'reviews'}>
        <div className="gplus-local-tabpanel-wrap">
          <div className="gplus-local-reviews-header">
            <h2>All Community Zagat Reviews ({sortedCommunityReviews.length})</h2>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
              <div>
                <label htmlFor={reviewFilterId} className="visually-hidden">
                  Filter reviews
                </label>
                <input
                  id={reviewFilterId}
                  type="search"
                  className="gplus-input"
                  style={{ minBlockSize: 38, inlineSize: 220 }}
                  placeholder="Filter by place or quote..."
                  value={reviewFilter}
                  onChange={(e) => setReviewFilter(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor={reviewSortId} className="visually-hidden">
                  Sort reviews
                </label>
                <select
                  id={reviewSortId}
                  className="gplus-select"
                  style={{ minBlockSize: 38, inlineSize: 'auto' }}
                  value={reviewSort}
                  onChange={(e) => setReviewSort(e.target.value as ReviewSort)}
                >
                  <option value="recent">Most recent</option>
                  <option value="food">Highest Food score</option>
                  <option value="plusones">Most +1&apos;d</option>
                </select>
              </div>
            </div>
          </div>

          {sortedCommunityReviews.length === 0 ? (
            <div className="gplus-empty-state">
              {localReviews.length === 0
                ? 'No community Zagat reviews yet. Search for a real place on the Explore Map tab and publish the first review!'
                : 'No reviews matched your filter.'}
            </div>
          ) : (
            <div className="gplus-local-reviews-grid">
              {sortedCommunityReviews.map((r) => (
                <ReviewCard
                  key={r.id}
                  review={r}
                  currentUid={user?.uid ?? null}
                  pendingPlusOne={Boolean(pendingPlusOneIds[r.id])}
                  onTogglePlusOne={(item) => void handleTogglePlusOne(item)}
                  onFocusPlace={handleFocusPlaceFromReview}
                  onDeleteReview={handleDeleteReview}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Native <dialog> Write Zagat Review Modal */}
      <ZagatReviewDialog
        open={reviewDialogOpen}
        place={selectedPlace}
        onClose={() => setReviewDialogOpen(false)}
        onSaved={(placeId) => {
          setInfoOpenPlaceId(placeId);
          setViewportTrigger(`review-saved:${placeId}:${Date.now()}`);
        }}
      />
    </section>
  );
}
