import type { User } from 'firebase/auth';

export type EraMode = '2012' | '2015';

export type PostVisibility = 'public' | 'circles' | 'community' | 'collection';

export type PostMediaType =
  | 'none'
  | 'photo'
  | 'album'
  | 'video'
  | 'link'
  | 'poll'
  | 'event'
  | 'location';

export type GameId = 'plus-birds' | 'circle-gems' | 'plus-invaders';

export type NotificationCategory = 'social' | 'game';

export type RouteName =
  | 'stream'
  | 'profile'
  | 'circles'
  | 'communities'
  | 'collections'
  | 'events'
  | 'local'
  | 'photos'
  | 'hangouts'
  | 'games'
  | 'sparks'
  | 'whats-hot'
  | 'discover'
  | 'mentions'
  | 'pages'
  | 'ripples'
  | 'takeout'
  | 'badge'
  | 'search';

export interface RouteState {
  name: RouteName;
  pathname: string;
  param?: string;
  query: Record<string, string>;
}

export interface ProfileLinkItem {
  label: string;
  url: string;
}

export interface WorkHistoryItem {
  role: string;
  company: string;
  period?: string;
}

export interface SchoolHistoryItem {
  school: string;
  major?: string;
  year?: string;
}

export interface PlaceLivedItem {
  city: string;
  current?: boolean;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  photoURL: string;
  coverURL: string;
  tagline: string;
  about: string;
  workHistory: WorkHistoryItem[];
  schoolHistory: SchoolHistoryItem[];
  placesLived: PlaceLivedItem[];
  interests: string[];
  contributorLinks: ProfileLinkItem[];
  otherProfiles: ProfileLinkItem[];
  vanityUrl: string;
  verified: boolean;
  isPage: boolean;
  pageCategory?: string;
  pageOwnerId?: string;
  followersCount: number;
  viewsCount: number;
  fieldVisibility: Record<string, 'public'>;
  createdAt: string;
  updatedAt: string;
  role: 'user' | 'admin' | 'page';
}

export interface Circle {
  id: string;
  name: string;
  color: string;
  description: string;
  memberIds: string[];
}

export interface ProfileVisitor {
  uid: string;
  displayName: string;
  photoURL: string;
  viewedAt: string;
}

export interface UserPrivate {
  uid: string;
  email: string;
  circles: Circle[];
  pinnedSparks: string[];
  mutedPostIds: string[];
  profileVisitors: ProfileVisitor[];
  notificationsPrefs: {
    social: boolean;
    game: boolean;
    sounds: boolean;
  };
  updatedAt: string;
}

export interface LinkPreview {
  url: string;
  title: string;
  description?: string;
  domain?: string;
  imageUrl?: string;
}

export interface PollOption {
  id: string;
  label: string;
  votes: string[];
}

export interface PostPoll {
  question?: string;
  options: PollOption[];
  multiSelect?: boolean;
  endsAt?: string;
}

export interface PostLocation {
  placeId?: string;
  name: string;
  address?: string;
  lat?: number;
  lng?: number;
}

export interface Post {
  id: string;
  authorId: string;
  authorName: string;
  authorAvatar: string;
  authorVerified: boolean;
  asPageId?: string;
  asPageName?: string;
  content: string;
  mediaUrls: string[];
  mediaType: PostMediaType;
  linkPreview?: LinkPreview | null;
  poll?: PostPoll | null;
  location?: PostLocation | null;
  hashtags: string[];
  mentionedUserIds: string[];
  visibility: PostVisibility;
  circleIds: string[];
  allowedUserIds: string[];
  communityId?: string;
  communityCategory?: string;
  collectionId?: string;
  eventId?: string;
  parentPostId?: string;
  rootPostId?: string;
  reshareNote?: string;
  plusOneBy: string[];
  plusOneCount: number;
  commentsCount: number;
  reshareCount: number;
  commentsLocked: boolean;
  resharesDisabled: boolean;
  isPinned: boolean;
  language: string;
  createdAt: string;
  updatedAt: string;
}

export interface PostComment {
  id: string;
  postId: string;
  postVisibility?: PostVisibility;
  postAuthorId?: string;
  postAllowedUserIds?: string[];
  authorId: string;
  authorName: string;
  authorAvatar: string;
  authorVerified: boolean;
  text: string;
  plusOneBy: string[];
  plusOneCount: number;
  createdAt: string;
}

export interface Community {
  id: string;
  name: string;
  tagline: string;
  description: string;
  coverURL: string;
  ownerId: string;
  moderatorIds: string[];
  memberIds: string[];
  memberCount: number;
  categories: string[];
  isPublic: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Collection {
  id: string;
  name: string;
  tagline: string;
  coverURL: string;
  accentColor: string;
  ownerId: string;
  ownerName: string;
  followerIds: string[];
  followerCount: number;
  isPublic: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PartyPhoto {
  id: string;
  url: string;
  caption: string;
  uploaderId: string;
  uploaderName: string;
  createdAt: string;
}

export interface EventRecord {
  id: string;
  title: string;
  description: string;
  theme: string;
  coverURL: string;
  locationName: string;
  locationAddress: string;
  startTime: string;
  endTime: string;
  ownerId: string;
  ownerName: string;
  goingIds: string[];
  maybeIds: string[];
  noIds: string[];
  invitedEmails: string[];
  partyModeActive: boolean;
  partyPhotos: PartyPhoto[];
  isPublic: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BrandPage {
  id: string;
  name: string;
  category: string;
  tagline: string;
  about: string;
  avatarURL: string;
  coverURL: string;
  website: string;
  ownerId: string;
  followerIds: string[];
  followerCount: number;
  plusOneBy: string[];
  plusOneCount: number;
  verified: boolean;
  isPublic: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PhotoEnhancements {
  brightness?: number;
  contrast?: number;
  saturation?: number;
  warmth?: number;
  vignette?: number;
  filter?: string;
  crop?: string;
}

export interface PhotoRecord {
  id: string;
  ownerId: string;
  ownerName: string;
  albumName: string;
  caption: string;
  dataUrl: string;
  originalFilter: string;
  enhancements: PhotoEnhancements;
  isAutoAwesome: boolean;
  autoAwesomeType?: string;
  eventId?: string;
  isPublic: boolean;
  plusOneBy: string[];
  plusOneCount: number;
  createdAt: string;
}

export interface LocalReview {
  id: string;
  placeId: string;
  placeName: string;
  placeAddress: string;
  lat: number;
  lng: number;
  authorId: string;
  authorName: string;
  authorAvatar: string;
  foodScore: number;
  decorScore: number;
  serviceScore: number;
  costTier: number;
  quoteSummary: string;
  reviewText: string;
  photoUrl?: string;
  isPublic: boolean;
  plusOneBy: string[];
  plusOneCount: number;
  createdAt: string;
}

export interface SpectatorQAItem {
  id: string;
  authorId: string;
  authorName: string;
  question: string;
  answered: boolean;
  votes: number;
  createdAt: string;
}

export interface HangoutRoom {
  id: string;
  title: string;
  hostId: string;
  hostName: string;
  hostAvatar: string;
  isOnAir: boolean;
  status: 'live' | 'open' | 'scheduled' | 'ended';
  participantIds: string[];
  lowerThirdText: string;
  activeProp: string;
  spectatorQA: SpectatorQAItem[];
  applauseCount: number;
  isPublic: boolean;
  circleId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface HangoutMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderAvatar: string;
  text: string;
  photoUrl?: string;
  createdAt: string;
}

export interface HangoutSignal {
  id: string;
  fromUid: string;
  toUid: string;
  type: 'offer' | 'answer' | 'candidate' | 'join' | 'leave';
  payload: string;
  createdAt: string;
}

export interface GameScore {
  id: string;
  gameId: GameId;
  userId: string;
  userName: string;
  userAvatar: string;
  score: number;
  createdAt: string;
}

export interface AppNotification {
  id: string;
  recipientId: string;
  actorId: string;
  actorName: string;
  actorAvatar: string;
  category: NotificationCategory;
  type: string;
  message: string;
  targetPath: string;
  read: boolean;
  createdAt: string;
}

export interface ActiveIdentity {
  type: 'user' | 'page';
  id: string;
  displayName: string;
  photoURL: string;
  verified: boolean;
  pageId?: string;
}

export interface ComposerOptions {
  resharePost?: Post | null;
  defaultVisibility?: PostVisibility;
  defaultCommunityId?: string;
  defaultCollectionId?: string;
  defaultEventId?: string;
  prefillText?: string;
  prefillMediaUrl?: string;
  prefillLink?: LinkPreview | null;
  initialAttachMode?: 'photo' | 'link' | 'poll' | 'location';
}

export interface TrendingHashtag {
  tag: string;
  count: number;
}

export interface GPlusAppContext {
  user: User | null;
  authReady: boolean;
  privateProfile: UserPrivate | null;
  publicUsers: UserProfile[];
  posts: Post[];
  comments: PostComment[];
  communities: Community[];
  collections: Collection[];
  events: EventRecord[];
  pages: BrandPage[];
  photos: PhotoRecord[];
  localReviews: LocalReview[];
  hangoutRooms: HangoutRoom[];
  gameScores: GameScore[];
  notifications: AppNotification[];
  era: EraMode;
  setEra: (era: EraMode) => void;
  activeIdentity: ActiveIdentity | null;
  setActiveIdentity: (identity: ActiveIdentity | null) => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  navigate: (path: string) => void;
  route: RouteState;
  ensureSignedIn: () => Promise<User | null>;
  signOut: () => Promise<void>;
  authFallbackUrl: string | null;
  dismissAuthFallback: () => void;
  feedLoading: boolean;
  feedError: string | null;
  refreshPublicFeed: () => Promise<void>;
  openComposer: (options?: ComposerOptions) => void;
  closeComposer: () => void;
  composerOpen: boolean;
  composerOptions: ComposerOptions;
  openNotifications: (triggerEl?: HTMLElement | null) => void;
  notificationsOpen: boolean;
  setNotificationsOpen: (open: boolean) => void;
  openHuddle: () => void;
  huddleOpen: boolean;
  setHuddleOpen: (open: boolean) => void;
  showToast: (message: string) => void;
  showError: (message: string) => void;
  trendingHashtags: TrendingHashtag[];
  authedPost: <T = Record<string, unknown>>(url: string, body: Record<string, unknown>) => Promise<T>;
}
