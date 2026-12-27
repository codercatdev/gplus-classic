import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  setDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  Bell,
  Calendar,
  Camera,
  ChevronDown,
  CircleDot,
  Compass,
  Download,
  ExternalLink,
  Flag,
  Flame,
  Gamepad2,
  Home,
  Layers,
  LogOut,
  MapPin,
  Menu,
  MessageSquare,
  PenSquare,
  Plus,
  Search,
  Sparkles,
  User as UserIcon,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  auth,
  authedPost,
  db,
  ensureSignedIn,
  formatActionError,
  getStandaloneUrl,
  handleFirestoreError,
  normalizeTimestamp,
  onAuthFallbackChange,
  OperationType,
  signOutUser,
} from './lib/firebase';
import type {
  ActiveIdentity,
  AppNotification,
  BrandPage,
  Circle,
  Collection,
  Community,
  ComposerOptions,
  EraMode,
  EventRecord,
  GameScore,
  GPlusAppContext,
  HangoutRoom,
  LocalReview,
  PhotoRecord,
  Post,
  PostComment,
  RouteState,
  TrendingHashtag,
  UserPrivate,
  UserProfile,
} from './types/gplus';
import {
  MentionsView,
  PostComposerDialog,
  RipplesView,
  SearchView,
  StreamView,
  WhatsHotView,
} from './features/stream';
import {
  BadgeEmbedView,
  CirclesView,
  PagesView,
  ProfileView,
  TakeoutView,
} from './features/circles-profile';
import {
  CollectionsView,
  CommunitiesView,
  DiscoverView,
  EventsView,
  SparksView,
} from './features/communities-collections';
import { PhotosView } from './features/photos-creative';
import { LocalMapsView } from './features/local-maps';
import {
  GamesView,
  HangoutsView,
  HuddleDock,
  NotificationsPopover,
} from './features/hangouts-arcade';

export const DEFAULT_CIRCLES: Circle[] = [
  { id: 'friends', name: 'Friends', color: '#4285f4', description: 'Close friends you share daily moments with', memberIds: [] },
  { id: 'family', name: 'Family', color: '#dd4b39', description: 'Relatives and household updates', memberIds: [] },
  { id: 'acquaintances', name: 'Acquaintances', color: '#f4b400', description: 'People you met along the way', memberIds: [] },
  { id: 'following', name: 'Following', color: '#0f9d58', description: 'Public voices and creators you follow', memberIds: [] },
];

const GPlusContext = createContext<GPlusAppContext | null>(null);

export function useGPlus(): GPlusAppContext {
  const ctx = useContext(GPlusContext);
  if (!ctx) throw new Error('useGPlus must be used inside GPlusProvider.');
  return ctx;
}

function parseRoute(rawHref?: string): RouteState {
  const url = new URL(rawHref || window.location.href, window.location.origin);
  const pathname = url.pathname || '/';
  const query: Record<string, string> = {};
  url.searchParams.forEach((v, k) => {
    query[k] = v;
  });

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

  if (pathname === '/' || pathname === '/stream') {
    return { name: 'stream', pathname, query };
  }
  if (pathname.startsWith('/+')) {
    return { name: 'profile', pathname, param: safeDecode(pathname.slice(1)), query };
  }
  if (pathname.startsWith('/u/')) {
    return { name: 'profile', pathname, param: safeDecode(pathname.slice(3)), query };
  }
  if (pathname === '/circles') return { name: 'circles', pathname, query };
  if (pathname === '/communities' || pathname.startsWith('/communities/')) {
    return { name: 'communities', pathname, param: pathname.split('/')[2] || undefined, query };
  }
  if (pathname === '/collections' || pathname.startsWith('/collections/')) {
    return { name: 'collections', pathname, param: pathname.split('/')[2] || undefined, query };
  }
  if (pathname === '/events' || pathname.startsWith('/events/')) {
    return { name: 'events', pathname, param: pathname.split('/')[2] || undefined, query };
  }
  if (pathname === '/local') return { name: 'local', pathname, query };
  if (pathname === '/photos') return { name: 'photos', pathname, query };
  if (pathname === '/hangouts' || pathname.startsWith('/hangouts/')) {
    return { name: 'hangouts', pathname, param: pathname.split('/')[2] || undefined, query };
  }
  if (pathname === '/games') return { name: 'games', pathname, query };
  if (pathname === '/sparks') return { name: 'sparks', pathname, query };
  if (pathname === '/whats-hot') return { name: 'whats-hot', pathname, query };
  if (pathname === '/discover') return { name: 'discover', pathname, query };
  if (pathname === '/mentions') return { name: 'mentions', pathname, query };
  if (pathname === '/pages' || pathname.startsWith('/pages/')) {
    return { name: 'pages', pathname, param: pathname.split('/')[2] || undefined, query };
  }
  if (pathname.startsWith('/ripples/')) {
    return { name: 'ripples', pathname, param: safeDecode(pathname.slice(9)), query };
  }
  if (pathname === '/takeout') return { name: 'takeout', pathname, query };
  if (pathname.startsWith('/badge/')) {
    return { name: 'badge', pathname, param: safeDecode(pathname.slice(7)), query };
  }
  if (pathname === '/search') return { name: 'search', pathname, query };
  return { name: 'stream', pathname: '/', query };
}

function normalizeDocDates<T>(id: string, data: Record<string, unknown>): T {
  const out: Record<string, unknown> = { id, ...data };
  if ('createdAt' in out) out.createdAt = normalizeTimestamp(out.createdAt);
  if ('updatedAt' in out) out.updatedAt = normalizeTimestamp(out.updatedAt);
  if ('startTime' in out) out.startTime = normalizeTimestamp(out.startTime);
  if ('endTime' in out) out.endTime = normalizeTimestamp(out.endTime);
  return out as T;
}

function sortByCreatedDesc<T extends { createdAt?: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

function sortByCreatedAsc<T extends { createdAt?: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
}

function GPlusProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [privateProfile, setPrivateProfile] = useState<UserPrivate | null>(null);
  const [publicUsers, setPublicUsers] = useState<UserProfile[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [comments, setComments] = useState<PostComment[]>([]);
  const [communities, setCommunities] = useState<Community[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [events, setEvents] = useState<EventRecord[]>([]);
  const [pages, setPages] = useState<BrandPage[]>([]);
  const [photos, setPhotos] = useState<PhotoRecord[]>([]);
  const [localReviews, setLocalReviews] = useState<LocalReview[]>([]);
  const [hangoutRooms, setHangoutRooms] = useState<HangoutRoom[]>([]);
  const [gameScores, setGameScores] = useState<GameScore[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);

  const [era, setEraState] = useState<EraMode>(() => {
    try {
      const saved = window.localStorage.getItem('gplus_era');
      return saved === '2015' ? '2015' : '2012';
    } catch {
      return '2012';
    }
  });

  const [activeIdentity, setActiveIdentity] = useState<ActiveIdentity | null>(null);
  const [route, setRoute] = useState<RouteState>(() => parseRoute());
  const [searchQuery, setSearchQuery] = useState(() => parseRoute().query.q || '');

  const [authFallbackUrl, setAuthFallbackUrl] = useState<string | null>(null);
  const [feedLoading, setFeedLoading] = useState(true);
  const [feedError, setFeedError] = useState<string | null>(null);

  const [composerOpen, setComposerOpen] = useState(false);
  const [composerOptions, setComposerOptions] = useState<ComposerOptions>({});
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [huddleOpen, setHuddleOpen] = useState(false);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Store merged snapshot slices so concurrent queries never overwrite each other
  const postBucketsRef = useRef<{
    public: Map<string, Post>;
    mine: Map<string, Post>;
    shared: Map<string, Post>;
  }>({ public: new Map(), mine: new Map(), shared: new Map() });

  const photoBucketsRef = useRef<{
    public: Map<string, PhotoRecord>;
    mine: Map<string, PhotoRecord>;
  }>({ public: new Map(), mine: new Map() });

  const commentBucketsRef = useRef<{
    feed: Map<string, PostComment>;
    mine: Map<string, PostComment>;
  }>({ feed: new Map(), mine: new Map() });

  const communityBucketsRef = useRef<{
    public: Map<string, Community>;
    owned: Map<string, Community>;
    member: Map<string, Community>;
  }>({ public: new Map(), owned: new Map(), member: new Map() });

  const collectionBucketsRef = useRef<{
    public: Map<string, Collection>;
    owned: Map<string, Collection>;
  }>({ public: new Map(), owned: new Map() });

  const eventBucketsRef = useRef<{
    public: Map<string, EventRecord>;
    owned: Map<string, EventRecord>;
  }>({ public: new Map(), owned: new Map() });

  const hangoutBucketsRef = useRef<{
    public: Map<string, HangoutRoom>;
    hosted: Map<string, HangoutRoom>;
    joined: Map<string, HangoutRoom>;
  }>({ public: new Map(), hosted: new Map(), joined: new Map() });

  const syncMergedPosts = useCallback(() => {
    const merged = new Map<string, Post>();
    postBucketsRef.current.public.forEach((v, k) => merged.set(k, v));
    postBucketsRef.current.shared.forEach((v, k) => merged.set(k, v));
    postBucketsRef.current.mine.forEach((v, k) => merged.set(k, v));
    setPosts(sortByCreatedDesc(Array.from(merged.values())));
  }, []);

  const syncMergedPhotos = useCallback(() => {
    const merged = new Map<string, PhotoRecord>();
    photoBucketsRef.current.public.forEach((v, k) => merged.set(k, v));
    photoBucketsRef.current.mine.forEach((v, k) => merged.set(k, v));
    setPhotos(sortByCreatedDesc(Array.from(merged.values())));
  }, []);

  const syncMergedComments = useCallback(() => {
    const merged = new Map<string, PostComment>();
    commentBucketsRef.current.feed.forEach((v, k) => merged.set(k, v));
    commentBucketsRef.current.mine.forEach((v, k) => merged.set(k, v));
    setComments(sortByCreatedAsc(Array.from(merged.values())));
  }, []);

  const syncMergedCommunities = useCallback(() => {
    const merged = new Map<string, Community>();
    communityBucketsRef.current.public.forEach((v, k) => merged.set(k, v));
    communityBucketsRef.current.member.forEach((v, k) => merged.set(k, v));
    communityBucketsRef.current.owned.forEach((v, k) => merged.set(k, v));
    setCommunities(Array.from(merged.values()));
  }, []);

  const syncMergedCollections = useCallback(() => {
    const merged = new Map<string, Collection>();
    collectionBucketsRef.current.public.forEach((v, k) => merged.set(k, v));
    collectionBucketsRef.current.owned.forEach((v, k) => merged.set(k, v));
    setCollections(Array.from(merged.values()));
  }, []);

  const syncMergedEvents = useCallback(() => {
    const merged = new Map<string, EventRecord>();
    eventBucketsRef.current.public.forEach((v, k) => merged.set(k, v));
    eventBucketsRef.current.owned.forEach((v, k) => merged.set(k, v));
    setEvents(Array.from(merged.values()));
  }, []);

  const syncMergedHangouts = useCallback(() => {
    const merged = new Map<string, HangoutRoom>();
    hangoutBucketsRef.current.public.forEach((v, k) => merged.set(k, v));
    hangoutBucketsRef.current.joined.forEach((v, k) => merged.set(k, v));
    hangoutBucketsRef.current.hosted.forEach((v, k) => merged.set(k, v));
    setHangoutRooms(Array.from(merged.values()));
  }, []);

  const setEra = useCallback((next: EraMode) => {
    setEraState(next);
    document.documentElement.setAttribute('data-era', next);
    try {
      window.localStorage.setItem('gplus_era', next);
    } catch {
      // Ignore storage access issues
    }
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-era', era);
  }, [era]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMessage(null), 3600);
  }, []);

  const showError = useCallback((msg: string) => {
    setErrorMessage(msg);
  }, []);

  useEffect(() => onAuthFallbackChange((url) => setAuthFallbackUrl(url)), []);

  const navigate = useCallback((path: string) => {
    const nextUrl = new URL(path, window.location.origin);
    if (nextUrl.pathname + nextUrl.search !== window.location.pathname + window.location.search) {
      window.history.pushState({}, '', nextUrl.pathname + nextUrl.search);
    }
    const parsed = parseRoute(nextUrl.toString());
    setRoute(parsed);
    if (parsed.name === 'search' && typeof parsed.query.q === 'string') {
      setSearchQuery(parsed.query.q);
    }
    const heading = document.getElementById('main-heading');
    if (heading) heading.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    const onPop = () => {
      const parsed = parseRoute();
      setRoute(parsed);
      if (parsed.name === 'search') setSearchQuery(parsed.query.q || '');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const refreshPublicFeed = useCallback(async () => {
    setFeedLoading(true);
    setFeedError(null);
    try {
      const resp = await fetch('/api/public-feed');
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data) {
        throw new Error(data?.error || `Failed to load feed (${resp.status}).`);
      }

      setPublicUsers(
        Array.isArray(data.publicUsers)
          ? data.publicUsers.map((u: UserProfile & { id?: string }) => ({
              ...u,
              uid: u.uid || u.id || '',
            }))
          : []
      );
      const feedPosts: Post[] = Array.isArray(data.posts) ? data.posts : [];
      postBucketsRef.current.public = new Map(feedPosts.map((p) => [p.id, p]));
      syncMergedPosts();

      const feedComments: PostComment[] = Array.isArray(data.comments) ? data.comments : [];
      commentBucketsRef.current.feed = new Map(feedComments.map((c) => [c.id, c]));
      syncMergedComments();

      const feedCommunities: Community[] = Array.isArray(data.communities) ? data.communities : [];
      communityBucketsRef.current.public = new Map(feedCommunities.map((c) => [c.id, c]));
      syncMergedCommunities();

      const feedCollections: Collection[] = Array.isArray(data.collections) ? data.collections : [];
      collectionBucketsRef.current.public = new Map(feedCollections.map((c) => [c.id, c]));
      syncMergedCollections();

      const feedEvents: EventRecord[] = Array.isArray(data.events) ? data.events : [];
      eventBucketsRef.current.public = new Map(feedEvents.map((ev) => [ev.id, ev]));
      syncMergedEvents();

      setPages(Array.isArray(data.pages) ? data.pages : []);

      const feedPhotos: PhotoRecord[] = Array.isArray(data.photos) ? data.photos : [];
      photoBucketsRef.current.public = new Map(feedPhotos.map((ph) => [ph.id, ph]));
      syncMergedPhotos();

      setLocalReviews(Array.isArray(data.localReviews) ? data.localReviews : []);

      const feedHangouts: HangoutRoom[] = Array.isArray(data.hangoutRooms) ? data.hangoutRooms : [];
      hangoutBucketsRef.current.public = new Map(feedHangouts.map((r) => [r.id, r]));
      syncMergedHangouts();

      setGameScores(Array.isArray(data.gameScores) ? data.gameScores : []);
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : 'Unable to load the stream.');
    } finally {
      setFeedLoading(false);
    }
  }, [
    syncMergedCollections,
    syncMergedComments,
    syncMergedCommunities,
    syncMergedEvents,
    syncMergedHangouts,
    syncMergedPhotos,
    syncMergedPosts,
  ]);

  useEffect(() => {
    void refreshPublicFeed();
  }, [refreshPublicFeed]);

  const shownListenErrRef = useRef(false);

  const wrappedEnsureSignedIn = useCallback(async () => {
    try {
      return await ensureSignedIn();
    } catch (err) {
      console.error('Sign-in error:', err);
      showError(formatActionError('Sign-in failed. Please try again.', err));
      return null;
    }
  }, [showError]);

  // Provision initial user docs & attach ACL-safe onSnapshot listeners ONLY when signed in
  useEffect(() => {
    const unsubs: Unsubscribe[] = [];
    const clearSubs = () => {
      while (unsubs.length > 0) {
        const u = unsubs.pop();
        u?.();
      }
    };

    const unsubAuth = onAuthStateChanged(auth, (currentUser) => {
      clearSubs();
      shownListenErrRef.current = false;
      setUser(currentUser);
      setAuthReady(true);

      if (!currentUser) {
        setPrivateProfile(null);
        setNotifications([]);
        setActiveIdentity(null);
        postBucketsRef.current.mine.clear();
        postBucketsRef.current.shared.clear();
        photoBucketsRef.current.mine.clear();
        commentBucketsRef.current.mine.clear();
        communityBucketsRef.current.owned.clear();
        communityBucketsRef.current.member.clear();
        collectionBucketsRef.current.owned.clear();
        eventBucketsRef.current.owned.clear();
        hangoutBucketsRef.current.hosted.clear();
        hangoutBucketsRef.current.joined.clear();
        syncMergedPosts();
        syncMergedPhotos();
        syncMergedComments();
        syncMergedCommunities();
        syncMergedCollections();
        syncMergedEvents();
        syncMergedHangouts();
        return;
      }

      setActiveIdentity((prev) =>
        prev?.type === 'page'
          ? prev
          : {
              type: 'user',
              id: currentUser.uid,
              displayName: currentUser.displayName || 'Google+ User',
              photoURL: currentUser.photoURL || '',
              verified: false,
            }
      );

      // Ensure user profile + private Circles docs exist once signed in
      void (async () => {
        const now = new Date().toISOString();
        try {
          const userRef = doc(db, 'users', currentUser.uid);
          const userSnap = await getDoc(userRef);
          if (!userSnap.exists()) {
            const newProfile: UserProfile = {
              uid: currentUser.uid,
              displayName: currentUser.displayName || 'Google+ User',
              photoURL: currentUser.photoURL || '',
              coverURL: '',
              tagline: 'New to Google+',
              about: '',
              workHistory: [],
              schoolHistory: [],
              placesLived: [],
              interests: [],
              contributorLinks: [],
              otherProfiles: [],
              vanityUrl: '',
              verified: false,
              isPage: false,
              followersCount: 0,
              viewsCount: 0,
              fieldVisibility: {
                workHistory: 'public',
                schoolHistory: 'public',
                placesLived: 'public',
                interests: 'public',
              },
              createdAt: now,
              updatedAt: now,
              role: 'user',
            };
            await setDoc(userRef, newProfile);
          }
        } catch (err) {
          try {
            handleFirestoreError(err, OperationType.WRITE, `users/${currentUser.uid}`);
          } catch {
            showError(formatActionError('Could not initialize your profile.', err));
          }
        }

        try {
          const privRef = doc(db, 'users_private', currentUser.uid);
          const privSnap = await getDoc(privRef);
          if (!privSnap.exists()) {
            const newPriv: UserPrivate = {
              uid: currentUser.uid,
              email: currentUser.email || '',
              circles: DEFAULT_CIRCLES,
              pinnedSparks: ['Photography', 'Retro Computing'],
              mutedPostIds: [],
              profileVisitors: [],
              notificationsPrefs: { social: true, game: true, sounds: true },
              updatedAt: now,
            };
            await setDoc(privRef, newPriv);
          }
        } catch (err) {
          try {
            handleFirestoreError(err, OperationType.WRITE, `users_private/${currentUser.uid}`);
          } catch {
            showError(formatActionError('Could not initialize your Circles and private settings.', err));
          }
        }
      })();

      const handleListenErr = (err: unknown, op: OperationType, path: string) => {
        try {
          handleFirestoreError(err, op, path);
        } catch {
          if (!shownListenErrRef.current) {
            shownListenErrRef.current = true;
            showError(formatActionError(`Could not sync live updates (${path}).`, err));
          }
        }
      };

      unsubs.push(
        onSnapshot(
          doc(db, 'users_private', currentUser.uid),
          (snap) => {
            if (snap.exists()) {
              setPrivateProfile(normalizeDocDates<UserPrivate>(snap.id, snap.data()));
            }
          },
          (err) => handleListenErr(err, OperationType.GET, `users_private/${currentUser.uid}`)
        )
      );

      unsubs.push(
        onSnapshot(
          collection(db, 'users'),
          (snap) => {
            setPublicUsers(snap.docs.map((d) => normalizeDocDates<UserProfile>(d.id, d.data())));
          },
          (err) => handleListenErr(err, OperationType.LIST, 'users')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'posts'), where('visibility', '==', 'public')),
          (snap) => {
            postBucketsRef.current.public = new Map(
              snap.docs.map((d) => [d.id, normalizeDocDates<Post>(d.id, d.data())])
            );
            syncMergedPosts();
          },
          (err) => handleListenErr(err, OperationType.LIST, 'posts?visibility=public')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'posts'), where('authorId', '==', currentUser.uid)),
          (snap) => {
            postBucketsRef.current.mine = new Map(
              snap.docs.map((d) => [d.id, normalizeDocDates<Post>(d.id, d.data())])
            );
            syncMergedPosts();
          },
          (err) => handleListenErr(err, OperationType.LIST, `posts?authorId=${currentUser.uid}`)
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'posts'), where('allowedUserIds', 'array-contains', currentUser.uid)),
          (snap) => {
            postBucketsRef.current.shared = new Map(
              snap.docs.map((d) => [d.id, normalizeDocDates<Post>(d.id, d.data())])
            );
            syncMergedPosts();
          },
          (err) => handleListenErr(err, OperationType.LIST, 'posts?allowedUserIds')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'comments'), where('authorId', '==', currentUser.uid)),
          (snap) => {
            commentBucketsRef.current.mine = new Map(
              snap.docs.map((d) => [d.id, normalizeDocDates<PostComment>(d.id, d.data())])
            );
            syncMergedComments();
          },
          (err) => handleListenErr(err, OperationType.LIST, `comments?authorId=${currentUser.uid}`)
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'communities'), where('isPublic', '==', true)),
          (snap) => {
            communityBucketsRef.current.public = new Map(
              snap.docs.map((d) => [d.id, normalizeDocDates<Community>(d.id, d.data())])
            );
            syncMergedCommunities();
          },
          (err) => handleListenErr(err, OperationType.LIST, 'communities?isPublic=true')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'communities'), where('ownerId', '==', currentUser.uid)),
          (snap) => {
            communityBucketsRef.current.owned = new Map(
              snap.docs.map((d) => [d.id, normalizeDocDates<Community>(d.id, d.data())])
            );
            syncMergedCommunities();
          },
          (err) => handleListenErr(err, OperationType.LIST, 'communities?ownerId')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'communities'), where('memberIds', 'array-contains', currentUser.uid)),
          (snap) => {
            communityBucketsRef.current.member = new Map(
              snap.docs.map((d) => [d.id, normalizeDocDates<Community>(d.id, d.data())])
            );
            syncMergedCommunities();
          },
          (err) => handleListenErr(err, OperationType.LIST, 'communities?memberIds')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'collections'), where('isPublic', '==', true)),
          (snap) => {
            collectionBucketsRef.current.public = new Map(
              snap.docs.map((d) => [d.id, normalizeDocDates<Collection>(d.id, d.data())])
            );
            syncMergedCollections();
          },
          (err) => handleListenErr(err, OperationType.LIST, 'collections?isPublic=true')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'collections'), where('ownerId', '==', currentUser.uid)),
          (snap) => {
            collectionBucketsRef.current.owned = new Map(
              snap.docs.map((d) => [d.id, normalizeDocDates<Collection>(d.id, d.data())])
            );
            syncMergedCollections();
          },
          (err) => handleListenErr(err, OperationType.LIST, 'collections?ownerId')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'events'), where('isPublic', '==', true), where('invitedEmails', '==', [])),
          (snap) => {
            eventBucketsRef.current.public = new Map(
              snap.docs.map((d) => [d.id, normalizeDocDates<EventRecord>(d.id, d.data())])
            );
            syncMergedEvents();
          },
          (err) => handleListenErr(err, OperationType.LIST, 'events?isPublic=true')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'events'), where('ownerId', '==', currentUser.uid)),
          (snap) => {
            eventBucketsRef.current.owned = new Map(
              snap.docs.map((d) => [d.id, normalizeDocDates<EventRecord>(d.id, d.data())])
            );
            syncMergedEvents();
          },
          (err) => handleListenErr(err, OperationType.LIST, 'events?ownerId')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'pages'), where('isPublic', '==', true)),
          (snap) => setPages(snap.docs.map((d) => normalizeDocDates<BrandPage>(d.id, d.data()))),
          (err) => handleListenErr(err, OperationType.LIST, 'pages')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'photos'), where('isPublic', '==', true)),
          (snap) => {
            photoBucketsRef.current.public = new Map(
              snap.docs.map((d) => [d.id, normalizeDocDates<PhotoRecord>(d.id, d.data())])
            );
            syncMergedPhotos();
          },
          (err) => handleListenErr(err, OperationType.LIST, 'photos?isPublic=true')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'photos'), where('ownerId', '==', currentUser.uid)),
          (snap) => {
            photoBucketsRef.current.mine = new Map(
              snap.docs.map((d) => [d.id, normalizeDocDates<PhotoRecord>(d.id, d.data())])
            );
            syncMergedPhotos();
          },
          (err) => handleListenErr(err, OperationType.LIST, `photos?ownerId=${currentUser.uid}`)
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'local_reviews'), where('isPublic', '==', true)),
          (snap) => setLocalReviews(snap.docs.map((d) => normalizeDocDates<LocalReview>(d.id, d.data()))),
          (err) => handleListenErr(err, OperationType.LIST, 'local_reviews')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'hangout_rooms'), where('isPublic', '==', true)),
          (snap) => {
            hangoutBucketsRef.current.public = new Map(
              snap.docs.map((d) => [d.id, normalizeDocDates<HangoutRoom>(d.id, d.data())])
            );
            syncMergedHangouts();
          },
          (err) => handleListenErr(err, OperationType.LIST, 'hangout_rooms?isPublic=true')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'hangout_rooms'), where('hostId', '==', currentUser.uid)),
          (snap) => {
            hangoutBucketsRef.current.hosted = new Map(
              snap.docs.map((d) => [d.id, normalizeDocDates<HangoutRoom>(d.id, d.data())])
            );
            syncMergedHangouts();
          },
          (err) => handleListenErr(err, OperationType.LIST, 'hangout_rooms?hostId')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'hangout_rooms'), where('participantIds', 'array-contains', currentUser.uid)),
          (snap) => {
            hangoutBucketsRef.current.joined = new Map(
              snap.docs.map((d) => [d.id, normalizeDocDates<HangoutRoom>(d.id, d.data())])
            );
            syncMergedHangouts();
          },
          (err) => handleListenErr(err, OperationType.LIST, 'hangout_rooms?participantIds')
        )
      );

      unsubs.push(
        onSnapshot(
          collection(db, 'game_scores'),
          (snap) => {
            const list = snap.docs
              .map((d) => normalizeDocDates<GameScore>(d.id, d.data()))
              .sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0));
            setGameScores(list);
          },
          (err) => handleListenErr(err, OperationType.LIST, 'game_scores')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'notifications'), where('recipientId', '==', currentUser.uid)),
          (snap) => {
            setNotifications(
              sortByCreatedDesc(
                snap.docs.map((d) => normalizeDocDates<AppNotification>(d.id, d.data()))
              )
            );
          },
          (err) => handleListenErr(err, OperationType.LIST, 'notifications')
        )
      );
    });

    return () => {
      unsubAuth();
      clearSubs();
    };
  }, [
    syncMergedCollections,
    syncMergedComments,
    syncMergedCommunities,
    syncMergedEvents,
    syncMergedHangouts,
    syncMergedPhotos,
    syncMergedPosts,
  ]);

  const trendingHashtags = useMemo<TrendingHashtag[]>(() => {
    const counts = new Map<string, number>();
    posts.forEach((p) => {
      (p.hashtags || []).forEach((raw) => {
        const tag = String(raw || '').toLowerCase().replace(/^#/, '');
        if (tag) counts.set(tag, (counts.get(tag) || 0) + 1);
      });
    });
    return Array.from(counts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
      .slice(0, 10);
  }, [posts]);

  const openComposer = useCallback((options?: ComposerOptions) => {
    setComposerOptions(options ?? {});
    setComposerOpen(true);
  }, []);

  const closeComposer = useCallback(() => {
    setComposerOpen(false);
    setComposerOptions({});
  }, []);

  const openNotifications = useCallback(() => {
    setNotificationsOpen((prev) => !prev);
  }, []);

  const openHuddle = useCallback(() => {
    setHuddleOpen(true);
  }, []);

  const signOut = useCallback(async () => {
    await signOutUser();
    setActiveIdentity(null);
    showToast('Signed out.');
  }, [showToast]);

  const value: GPlusAppContext = {
    user,
    authReady,
    privateProfile,
    publicUsers,
    posts,
    comments,
    communities,
    collections,
    events,
    pages,
    photos,
    localReviews,
    hangoutRooms,
    gameScores,
    notifications,
    era,
    setEra,
    activeIdentity,
    setActiveIdentity,
    searchQuery,
    setSearchQuery,
    navigate,
    route,
    ensureSignedIn: wrappedEnsureSignedIn,
    signOut,
    authFallbackUrl,
    dismissAuthFallback: () => setAuthFallbackUrl(null),
    feedLoading,
    feedError,
    refreshPublicFeed,
    openComposer,
    closeComposer,
    composerOpen,
    composerOptions,
    openNotifications,
    notificationsOpen,
    setNotificationsOpen,
    openHuddle,
    huddleOpen,
    setHuddleOpen,
    showToast,
    showError,
    trendingHashtags,
    authedPost,
  };

  return (
    <GPlusContext.Provider value={value}>
      {children}
      <div className="visually-hidden" aria-live="polite" role="status">
        {toastMessage ?? ''}
      </div>
      {toastMessage && (
        <div className="gplus-toast" aria-hidden="true">
          {toastMessage}
        </div>
      )}
      {errorMessage && (
        <div
          className="gplus-banner gplus-banner--error gplus-global-error"
          role="alert"
        >
          <span>{errorMessage}</span>
          <button
            type="button"
            className="gplus-btn gplus-btn--ghost"
            onClick={() => setErrorMessage(null)}
            aria-label="Dismiss error"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}
    </GPlusContext.Provider>
  );
}

interface NavItem {
  label: string;
  href: string;
  routeName: RouteState['name'];
  icon: typeof Home;
  color: string;
}

const PRIMARY_NAV: NavItem[] = [
  { label: 'Home', href: '/', routeName: 'stream', icon: Home, color: '#dd4b39' },
  { label: 'Profile', href: '/u/me', routeName: 'profile', icon: UserIcon, color: '#4285f4' },
  { label: 'People & Circles', href: '/circles', routeName: 'circles', icon: CircleDot, color: '#0f9d58' },
  { label: 'Photos', href: '/photos', routeName: 'photos', icon: Camera, color: '#f4b400' },
  { label: 'Communities', href: '/communities', routeName: 'communities', icon: Users, color: '#00897b' },
  { label: 'Collections', href: '/collections', routeName: 'collections', icon: Layers, color: '#5e35b1' },
  { label: 'Events', href: '/events', routeName: 'events', icon: Calendar, color: '#e65100' },
  { label: 'Hangouts', href: '/hangouts', routeName: 'hangouts', icon: Video, color: '#0f9d58' },
  { label: 'Local', href: '/local', routeName: 'local', icon: MapPin, color: '#d81b60' },
];

const SECONDARY_NAV: NavItem[] = [
  { label: "What's Hot", href: '/whats-hot', routeName: 'whats-hot', icon: Flame, color: '#dd4b39' },
  { label: 'Discover', href: '/discover', routeName: 'discover', icon: Compass, color: '#3949ab' },
  { label: 'Sparks', href: '/sparks', routeName: 'sparks', icon: Sparkles, color: '#f57c00' },
  { label: 'Mentions', href: '/mentions', routeName: 'mentions', icon: MessageSquare, color: '#4285f4' },
  { label: 'Games', href: '/games', routeName: 'games', icon: Gamepad2, color: '#00838f' },
  { label: 'Pages', href: '/pages', routeName: 'pages', icon: Flag, color: '#558b2f' },
  { label: 'Takeout', href: '/takeout', routeName: 'takeout', icon: Download, color: '#546e7a' },
];

function GPlusShell() {
  const ctx = useGPlus();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const identityMenuRef = useRef<HTMLDivElement>(null);

  const unreadSocial = useMemo(
    () => ctx.notifications.filter((n) => !n.read && n.category === 'social').length,
    [ctx.notifications]
  );
  const unreadGame = useMemo(
    () => ctx.notifications.filter((n) => !n.read && n.category === 'game').length,
    [ctx.notifications]
  );

  const ownedPages = useMemo(
    () => (ctx.user ? ctx.pages.filter((p) => p.ownerId === ctx.user!.uid) : []),
    [ctx.pages, ctx.user]
  );

  const handleNavClick = (href: string, e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    setDrawerOpen(false);
    const resolved = href === '/u/me' ? (ctx.user ? `/u/${ctx.user.uid}` : '/u/u-vic') : href;
    ctx.navigate(resolved);
  };

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    const q = ctx.searchQuery.trim();
    ctx.navigate(q ? `/search?q=${encodeURIComponent(q)}` : '/search');
  };

  const handleCloseIdentityMenu = () => {
    try {
      identityMenuRef.current?.hidePopover?.();
    } catch {
      // Ignore if already closed
    }
  };

  const renderRouteView = () => {
    switch (ctx.route.name) {
      case 'stream':
        return <StreamView />;
      case 'profile':
        return <ProfileView />;
      case 'circles':
        return <CirclesView />;
      case 'communities':
        return <CommunitiesView />;
      case 'collections':
        return <CollectionsView />;
      case 'events':
        return <EventsView />;
      case 'local':
        return <LocalMapsView />;
      case 'photos':
        return <PhotosView />;
      case 'hangouts':
        return <HangoutsView />;
      case 'games':
        return <GamesView />;
      case 'sparks':
        return <SparksView />;
      case 'whats-hot':
        return <WhatsHotView />;
      case 'discover':
        return <DiscoverView />;
      case 'mentions':
        return <MentionsView />;
      case 'pages':
        return <PagesView />;
      case 'ripples':
        return <RipplesView />;
      case 'takeout':
        return <TakeoutView />;
      case 'badge':
        return <BadgeEmbedView />;
      case 'search':
        return <SearchView />;
      default:
        return <StreamView />;
    }
  };

  return (
    <div className="gplus-shell">
      <a href="#main-heading" className="skip-link">
        Skip to main content
      </a>

      <header className="gplus-topbar">
        <div className="gplus-brand-group">
          <button
            type="button"
            className="gplus-mobile-menu-btn"
            aria-label={drawerOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen((v) => !v)}
          >
            {drawerOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
          </button>
          <a
            href="/"
            className="gplus-brand"
            onClick={(e) => handleNavClick('/', e)}
          >
            <span className="gplus-brand-mark" aria-hidden="true">g+</span>
            <span>Google+</span>
          </a>
        </div>

        <search className="gplus-search-wrap" aria-label="Search Plus Your World">
          <form className="gplus-search-form" onSubmit={handleSearchSubmit}>
            <label htmlFor="gplus-global-search" className="visually-hidden">
              Search people, posts, communities, hashtags, and places
            </label>
            <input
              ref={searchInputRef}
              id="gplus-global-search"
              type="search"
              className="gplus-search-input"
              placeholder="Search Plus Your World..."
              value={ctx.searchQuery}
              onChange={(e) => ctx.setSearchQuery(e.target.value)}
            />
            <button type="submit" className="gplus-search-submit" aria-label="Submit search">
              <Search size={18} aria-hidden="true" />
            </button>
          </form>
        </search>

        <div className="gplus-topbar-actions">
          <div className="gplus-era-toggle" role="group" aria-label="Interface era">
            <button
              type="button"
              className="gplus-era-btn"
              aria-pressed={ctx.era === '2012'}
              onClick={() => ctx.setEra('2012')}
            >
              2012 Classic
            </button>
            <button
              type="button"
              className="gplus-era-btn"
              aria-pressed={ctx.era === '2015'}
              onClick={() => ctx.setEra('2015')}
            >
              2015 Redesign
            </button>
          </div>

          <button
            type="button"
            className="gplus-topbar-btn gplus-topbar-btn--share"
            onClick={() => ctx.openComposer()}
          >
            <Plus size={16} aria-hidden="true" />
            <span className="gplus-topbar-label">Share</span>
          </button>

          <button
            type="button"
            className="gplus-bell-btn"
            aria-label={`Notifications (${unreadSocial} social, ${unreadGame} game unread)`}
            aria-expanded={ctx.notificationsOpen}
            onClick={(e) => ctx.openNotifications(e.currentTarget)}
          >
            <Bell size={18} aria-hidden="true" />
            {unreadSocial > 0 && (
              <span className="gplus-badge-count" aria-hidden="true">
                {unreadSocial}
              </span>
            )}
            {unreadGame > 0 && (
              <span className="gplus-badge-count gplus-badge-count--game" aria-hidden="true">
                {unreadGame}
              </span>
            )}
          </button>

          {ctx.user ? (
            <>
              <button
                type="button"
                id="identity-menu-trigger"
                className="gplus-avatar-btn"
                aria-label="Account and identity switcher"
                {...({ popovertarget: 'identity-menu-popover' } as Record<string, string>)}
              >
                {ctx.activeIdentity?.photoURL || ctx.user.photoURL ? (
                  <img
                    src={ctx.activeIdentity?.photoURL || ctx.user.photoURL || ''}
                    alt=""
                    width={28}
                    height={28}
                    className="gplus-avatar gplus-avatar--sm"
                  />
                ) : (
                  <UserIcon size={18} aria-hidden="true" />
                )}
                <span className="gplus-topbar-label">
                  {ctx.activeIdentity?.displayName?.split(' ')[0] || 'Account'}
                </span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
              <div
                ref={identityMenuRef}
                id="identity-menu-popover"
                className="gplus-anchored-popover"
                {...({ popover: 'auto' } as Record<string, string>)}
              >
                <div className="gplus-menu-list">
                  <div style={{ padding: '6px 10px', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                    Posting as <strong>{ctx.activeIdentity?.displayName || ctx.user.displayName}</strong>
                  </div>
                  <button
                    type="button"
                    className="gplus-menu-item"
                    onClick={() => {
                      ctx.setActiveIdentity({
                        type: 'user',
                        id: ctx.user!.uid,
                        displayName: ctx.user!.displayName || 'Google+ User',
                        photoURL: ctx.user!.photoURL || '',
                        verified: false,
                      });
                      handleCloseIdentityMenu();
                      ctx.showToast('Switched to your personal profile.');
                    }}
                  >
                    <UserIcon size={16} aria-hidden="true" />
                    <span>{ctx.user.displayName || 'Personal Profile'}</span>
                  </button>
                  {ownedPages.map((pg) => (
                    <button
                      key={pg.id}
                      type="button"
                      className="gplus-menu-item"
                      onClick={() => {
                        ctx.setActiveIdentity({
                          type: 'page',
                          id: pg.id,
                          displayName: pg.name,
                          photoURL: pg.avatarURL,
                          verified: pg.verified,
                          pageId: pg.id,
                        });
                        handleCloseIdentityMenu();
                        ctx.showToast(`Now posting as Page: ${pg.name}`);
                      }}
                    >
                      <Flag size={16} aria-hidden="true" />
                      <span>Page: {pg.name}</span>
                    </button>
                  ))}
                  <hr className="gplus-menu-sep" aria-hidden="true" />
                  <a
                    href={`/u/${ctx.user.uid}`}
                    className="gplus-menu-item"
                    onClick={(e) => {
                      handleCloseIdentityMenu();
                      handleNavClick(`/u/${ctx.user!.uid}`, e);
                    }}
                  >
                    <UserIcon size={16} aria-hidden="true" />
                    <span>View Profile</span>
                  </a>
                  <button
                    type="button"
                    className="gplus-menu-item"
                    onClick={() => {
                      handleCloseIdentityMenu();
                      ctx.openHuddle();
                    }}
                  >
                    <MessageSquare size={16} aria-hidden="true" />
                    <span>Open Huddle Messenger</span>
                  </button>
                  <hr className="gplus-menu-sep" aria-hidden="true" />
                  <button
                    type="button"
                    className="gplus-menu-item"
                    onClick={() => {
                      handleCloseIdentityMenu();
                      void ctx.signOut();
                    }}
                  >
                    <LogOut size={16} aria-hidden="true" />
                    <span>Sign out</span>
                  </button>
                </div>
              </div>
            </>
          ) : (
            <button
              type="button"
              className="gplus-topbar-btn"
              onClick={() => void ctx.ensureSignedIn()}
            >
              Sign in with Google
            </button>
          )}
        </div>
      </header>

      <div className="gplus-sandbar">
        <strong style={{ color: 'var(--text-primary)' }}>
          {ctx.route.name === 'stream' ? 'Home' : ctx.route.name.replace('-', ' ')}
        </strong>
        <span aria-hidden="true">·</span>
        <span>Share what is new with the right Circles</span>
        <button
          type="button"
          className="gplus-btn gplus-btn--ghost"
          style={{ marginInlineStart: 'auto', minBlockSize: 28, paddingBlock: 2 }}
          onClick={ctx.openHuddle}
        >
          <MessageSquare size={14} aria-hidden="true" />
          Huddle
        </button>
      </div>

      {ctx.authFallbackUrl && (
        <div className="gplus-banner gplus-banner--auth" role="status">
          <span>
            Popup sign-in is restricted in this preview window. Open in a full browser tab to complete Google sign-in.
          </span>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <a
              href={ctx.authFallbackUrl || getStandaloneUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="gplus-btn gplus-btn--blue"
            >
              Open in Browser to Sign In
              <ExternalLink size={14} aria-hidden="true" />
            </a>
            <button
              type="button"
              className="gplus-btn gplus-btn--ghost"
              onClick={ctx.dismissAuthFallback}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {ctx.feedError && (
        <div className="gplus-banner gplus-banner--error" role="alert">
          <span>{ctx.feedError}</span>
          <button type="button" className="gplus-btn" onClick={() => void ctx.refreshPublicFeed()}>
            Retry
          </button>
        </div>
      )}

      <div className="gplus-workspace">
        {drawerOpen && (
          <div
            className="gplus-drawer-backdrop"
            aria-hidden="true"
            onClick={() => setDrawerOpen(false)}
          />
        )}
        <aside className={`gplus-ribbon${drawerOpen ? ' gplus-ribbon--open' : ''}`}>
          <div className="gplus-drawer-header">
            <span className="gplus-brand" style={{ color: 'var(--text-primary)' }}>
              <span className="gplus-brand-mark" aria-hidden="true">g+</span>
              <span>Google+</span>
            </span>
            <button
              type="button"
              className="gplus-btn gplus-btn--ghost"
              aria-label="Close navigation menu"
              onClick={() => setDrawerOpen(false)}
            >
              <X size={20} aria-hidden="true" />
            </button>
          </div>
          <div className="gplus-drawer-era" role="group" aria-label="Interface era">
            <button
              type="button"
              className={`gplus-btn${ctx.era === '2012' ? ' gplus-btn--primary' : ''}`}
              aria-pressed={ctx.era === '2012'}
              onClick={() => ctx.setEra('2012')}
            >
              2012 Classic
            </button>
            <button
              type="button"
              className={`gplus-btn${ctx.era === '2015' ? ' gplus-btn--primary' : ''}`}
              aria-pressed={ctx.era === '2015'}
              onClick={() => ctx.setEra('2015')}
            >
              2015 Redesign
            </button>
          </div>
          <nav aria-label="Primary">
            <ul className="gplus-nav-list">
              {PRIMARY_NAV.map((item) => {
                const Icon = item.icon;
                const active = ctx.route.name === item.routeName;
                const targetHref =
                  item.href === '/u/me'
                    ? ctx.user
                      ? `/u/${ctx.user.uid}`
                      : '/u/u-vic'
                    : item.href;
                return (
                  <li key={item.href}>
                    <a
                      href={targetHref}
                      className="gplus-nav-link"
                      aria-current={active ? 'page' : undefined}
                      onClick={(e) => handleNavClick(item.href, e)}
                    >
                      <span
                        className="gplus-nav-icon-badge"
                        style={active ? { background: item.color, color: '#ffffff' } : { color: item.color }}
                      >
                        <Icon size={17} aria-hidden="true" />
                      </span>
                      <span>{item.label}</span>
                    </a>
                  </li>
                );
              })}
            </ul>

            <hr className="gplus-nav-divider" aria-hidden="true" />
            <div className="gplus-nav-section-label">Explore</div>
            <ul className="gplus-nav-list">
              {SECONDARY_NAV.map((item) => {
                const Icon = item.icon;
                const active = ctx.route.name === item.routeName;
                return (
                  <li key={item.href}>
                    <a
                      href={item.href}
                      className="gplus-nav-link"
                      aria-current={active ? 'page' : undefined}
                      onClick={(e) => handleNavClick(item.href, e)}
                    >
                      <span
                        className="gplus-nav-icon-badge"
                        style={active ? { background: item.color, color: '#ffffff' } : { color: item.color }}
                      >
                        <Icon size={17} aria-hidden="true" />
                      </span>
                      <span>{item.label}</span>
                    </a>
                  </li>
                );
              })}
            </ul>

            <hr className="gplus-nav-divider" aria-hidden="true" />
            <div className="gplus-nav-section-label">Trending</div>
            <div className="gplus-pill-row" style={{ paddingInline: 10 }}>
              {ctx.trendingHashtags.slice(0, 6).map((t) => (
                <a
                  key={t.tag}
                  href={`/search?q=${encodeURIComponent('#' + t.tag)}`}
                  className="gplus-pill"
                  onClick={(e) =>
                    handleNavClick(`/search?q=${encodeURIComponent('#' + t.tag)}`, e)
                  }
                >
                  #{t.tag}
                </a>
              ))}
            </div>
          </nav>
        </aside>

        <main className="gplus-main">
          {renderRouteView()}
        </main>
      </div>

      <button
        type="button"
        className="gplus-fab"
        aria-label="Share a new post"
        onClick={() => ctx.openComposer()}
      >
        <PenSquare size={22} aria-hidden="true" />
      </button>

      <PostComposerDialog />
      <NotificationsPopover />
      <HuddleDock />
    </div>
  );
}

export function App() {
  return (
    <GPlusProvider>
      <GPlusShell />
    </GPlusProvider>
  );
}
