import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import {
  AtSign,
  BadgeCheck,
  BarChart3,
  Briefcase,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  Globe,
  GraduationCap,
  Heart,
  Layers,
  Link2,
  MapPin,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { DEFAULT_CIRCLES, useGPlus } from '../../App';
import { db, formatActionError, handleFirestoreError, OperationType } from '../../lib/firebase';
import type {
  Circle,
  PhotoRecord,
  PlaceLivedItem,
  ProfileLinkItem,
  SchoolHistoryItem,
  UserProfile,
  WorkHistoryItem,
} from '../../types/gplus';
import { CircleChecklistMenu } from './CircleChecklistMenu';
import {
  formatCount,
  formatRelativeTime,
  getProfilePath,
  normalizeCircles,
  normalizeVanitySlug,
  safeAvatar,
  safeCover,
  safeHref,
  useDialogLightDismiss,
} from './utils';

type ProfileTabId =
  | 'posts'
  | 'about'
  | 'collections'
  | 'photos'
  | 'plusones'
  | 'events'
  | 'visitors';

type FieldVisKey =
  | 'about'
  | 'workHistory'
  | 'schoolHistory'
  | 'placesLived'
  | 'interests'
  | 'otherProfiles';

// Profile discovery sections are public on /users; Circles, email, and visitors stay in /users_private.

export function ProfileView() {
  const {
    user,
    privateProfile,
    publicUsers,
    posts,
    collections,
    photos,
    events,
    route,
    navigate,
    ensureSignedIn,
    openComposer,
    showToast,
    showError,
    authedPost,
  } = useGPlus();

  const tabIdPrefix = useId();
  const [fetchedProfile, setFetchedProfile] = useState<UserProfile | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<ProfileTabId>('posts');
  const [saving, setSaving] = useState(false);

  // Dedupe /api/profile-view calls per (viewer, target) in current session mount
  const recordedViewsRef = useRef<Set<string>>(new Set());

  // Dialog refs
  const insightsDialogRef = useRef<HTMLDialogElement>(null);
  const vanityDialogRef = useRef<HTMLDialogElement>(null);
  const editDialogRef = useRef<HTMLDialogElement>(null);
  const photoDialogRef = useRef<HTMLDialogElement>(null);
  const [lightboxPhoto, setLightboxPhoto] = useState<PhotoRecord | null>(null);

  // Vanity URL form state
  const [vanityDraft, setVanityDraft] = useState('');
  const [vanityError, setVanityError] = useState<string | null>(null);

  // Edit profile form state
  const [editTagline, setEditTagline] = useState('');
  const [editAbout, setEditAbout] = useState('');
  const [editPhotoURL, setEditPhotoURL] = useState('');
  const [editCoverURL, setEditCoverURL] = useState('');
  const [editWork, setEditWork] = useState<WorkHistoryItem[]>([]);
  const [editSchool, setEditSchool] = useState<SchoolHistoryItem[]>([]);
  const [editPlaces, setEditPlaces] = useState<PlaceLivedItem[]>([]);
  const [editInterestsText, setEditInterestsText] = useState('');
  const [editContributor, setEditContributor] = useState<ProfileLinkItem[]>([]);
  const [editOtherProfiles, setEditOtherProfiles] = useState<ProfileLinkItem[]>([]);
  const [uploadingField, setUploadingField] = useState<'avatar' | 'cover' | null>(null);

  const noop = useCallback(() => {}, []);
  useDialogLightDismiss(insightsDialogRef, noop);
  useDialogLightDismiss(vanityDialogRef, noop);
  useDialogLightDismiss(editDialogRef, noop);
  useDialogLightDismiss(photoDialogRef, () => setLightboxPhoto(null));

  const param = route.param || '';

  // Resolve target profile from publicUsers by uid or vanity URL
  const matchedProfile = useMemo(() => {
    if (!param) {
      return (
        (user ? publicUsers.find((u) => u.uid === user.uid) : null) ||
        publicUsers[0] ||
        null
      );
    }
    if (param === 'me' && user) {
      return publicUsers.find((u) => u.uid === user.uid) || null;
    }
    if (param.startsWith('+')) {
      const targetSlug = normalizeVanitySlug(param).toLowerCase();
      return (
        publicUsers.find(
          (u) => normalizeVanitySlug(u.vanityUrl || '').toLowerCase() === targetSlug
        ) || null
      );
    }
    return publicUsers.find((u) => u.uid === param) || null;
  }, [param, publicUsers, user]);

  // Direct Firestore lookup fallback if UID isn't in publicUsers snapshot yet
  useEffect(() => {
    if (matchedProfile || !param || param.startsWith('+') || param === 'me') {
      setFetchedProfile(null);
      return;
    }
    let cancelled = false;
    setLookupLoading(true);
    void (async () => {
      try {
        const snap = await getDoc(doc(db, 'users', param));
        if (!cancelled && snap.exists()) {
          setFetchedProfile({ uid: snap.id, ...(snap.data() as Omit<UserProfile, 'uid'>) });
        } else if (!cancelled) {
          setFetchedProfile(null);
        }
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.GET, `users/${param}`);
        } catch {
          if (!cancelled) setFetchedProfile(null);
        }
      } finally {
        if (!cancelled) setLookupLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [matchedProfile, param]);

  const fallbackOwnProfile = useMemo<UserProfile | null>(() => {
    if (!user) return null;
    if (param !== 'me' && param !== user.uid && param !== '') return null;
    const now = new Date().toISOString();
    return {
      uid: user.uid,
      displayName: user.displayName || 'Google+ User',
      photoURL: user.photoURL || '',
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
        about: 'public',
        workHistory: 'public',
        schoolHistory: 'public',
        placesLived: 'public',
        interests: 'public',
        otherProfiles: 'public',
      },
      createdAt: now,
      updatedAt: now,
      role: 'user',
    };
  }, [param, user]);

  const profile = matchedProfile || fetchedProfile || fallbackOwnProfile;
  const isOwner = Boolean(user && profile && user.uid === profile.uid);

  // Record profile view once per viewer->target when viewing another user's profile
  useEffect(() => {
    if (!user || !profile || user.uid === profile.uid) return;
    const key = `${user.uid}->${profile.uid}`;
    if (recordedViewsRef.current.has(key)) return;
    recordedViewsRef.current.add(key);
    void authedPost('/api/profile-view', { targetUid: profile.uid }).catch(() => {
      // Allow graceful failure without disturbing reading
    });
  }, [authedPost, profile, user]);

  // Reset tab if switching away from owner profile while on Visitors tab
  useEffect(() => {
    if (!isOwner && activeTab === 'visitors') {
      setActiveTab('posts');
    }
  }, [activeTab, isOwner]);

  // Lightbox sync
  useEffect(() => {
    const dlg = photoDialogRef.current;
    if (!dlg) return;
    if (lightboxPhoto && !dlg.open) dlg.showModal();
    else if (!lightboxPhoto && dlg.open) dlg.close();
  }, [lightboxPhoto]);

  // Register beforematch listeners on tabpanels for hidden="until-found"
  const panelRefs = useRef<Partial<Record<ProfileTabId, HTMLDivElement | null>>>({});
  useEffect(() => {
    const cleanups: (() => void)[] = [];
    (Object.keys(panelRefs.current) as ProfileTabId[]).forEach((tabKey) => {
      const el = panelRefs.current[tabKey];
      if (!el) return;
      const onMatch = () => setActiveTab(tabKey);
      el.addEventListener('beforematch', onMatch);
      cleanups.push(() => el.removeEventListener('beforematch', onMatch));
    });
    return () => cleanups.forEach((fn) => fn());
  }, [isOwner, profile?.uid]);

  const circles = useMemo(
    () => normalizeCircles(privateProfile?.circles),
    [privateProfile?.circles]
  );

  const profilePosts = useMemo(
    () => (profile ? posts.filter((p) => p.authorId === profile.uid) : []),
    [posts, profile]
  );

  const profileCollections = useMemo(
    () => (profile ? collections.filter((c) => c.ownerId === profile.uid) : []),
    [collections, profile]
  );

  const profilePhotos = useMemo(
    () => (profile ? photos.filter((ph) => ph.ownerId === profile.uid) : []),
    [photos, profile]
  );

  const plusOnedPosts = useMemo(
    () =>
      profile
        ? posts.filter((p) => Array.isArray(p.plusOneBy) && p.plusOneBy.includes(profile.uid))
        : [],
    [posts, profile]
  );

  const profileEvents = useMemo(
    () =>
      profile
        ? events.filter(
            (ev) => ev.ownerId === profile.uid || (ev.goingIds || []).includes(profile.uid)
          )
        : [],
    [events, profile]
  );

  // Insights chart metrics derived from real profile/post/photo data
  const insights = useMemo(() => {
    const recordedProfileViews = Math.max(0, profile?.viewsCount ?? 0);
    const postEngagement = profilePosts.reduce(
      (sum, p) => sum + (p.plusOneCount || 0) * 18 + (p.commentsCount || 0) * 24 + (p.reshareCount || 0) * 42,
      0
    );
    const photoEngagement = profilePhotos.reduce(
      (sum, ph) => sum + (ph.plusOneCount || 0) * 22 + 35,
      0
    );
    const totalViews = recordedProfileViews + postEngagement + photoEngagement;
    const maxBar = Math.max(1, recordedProfileViews, postEngagement, photoEngagement);
    const topPosts = [...profilePosts]
      .sort(
        (a, b) =>
          (b.plusOneCount + b.commentsCount * 2 + b.reshareCount * 3) -
          (a.plusOneCount + a.commentsCount * 2 + a.reshareCount * 3)
      )
      .slice(0, 4);

    return {
      recordedProfileViews,
      postEngagement,
      photoEngagement,
      totalViews,
      maxBar,
      topPosts,
    };
  }, [profile?.viewsCount, profilePhotos, profilePosts]);

  const writeUserFields = useCallback(
    async (signedUser: { uid: string; displayName: string | null; photoURL: string | null }, partialFields: Record<string, unknown>) => {
      const now = new Date().toISOString();
      const userRef = doc(db, 'users', signedUser.uid);
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        await updateDoc(userRef, { ...partialFields, updatedAt: now });
      } else {
        await setDoc(userRef, {
          uid: signedUser.uid,
          displayName: signedUser.displayName || 'Google+ User',
          photoURL: signedUser.photoURL || '',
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
          ...partialFields,
        });
      }
    },
    []
  );

  const handleToggleCircleMember = useCallback(
    async (circleId: string, memberId: string) => {
      const signedUser = await ensureSignedIn();
      if (!signedUser) return;
      if (memberId === signedUser.uid) return;
      const target = circles.find((c) => c.id === circleId);
      if (!target) return;
      const alreadyIn = target.memberIds.includes(memberId);
      const nextCircles: Circle[] = circles.map((c) => {
        if (c.id !== circleId) return c;
        const set = new Set(c.memberIds);
        if (alreadyIn) set.delete(memberId);
        else set.add(memberId);
        return { ...c, memberIds: Array.from(set) };
      });
      try {
        const now = new Date().toISOString();
        const privRef = doc(db, 'users_private', signedUser.uid);
        if (privateProfile) {
          await updateDoc(privRef, {
            circles: nextCircles,
            updatedAt: now,
          });
        } else {
          const snap = await getDoc(privRef);
          if (snap.exists()) {
            await updateDoc(privRef, {
              circles: nextCircles,
              updatedAt: now,
            });
          } else {
            await setDoc(privRef, {
              uid: signedUser.uid,
              email: signedUser.email || '',
              circles: nextCircles.length > 0 ? nextCircles : DEFAULT_CIRCLES,
              pinnedSparks: ['Photography', 'Retro Computing'],
              mutedPostIds: [],
              profileVisitors: [],
              notificationsPrefs: { social: true, game: true, sounds: true },
              updatedAt: now,
            });
          }
        }
        showToast(
          alreadyIn
            ? `Removed ${profile?.displayName || 'person'} from ${target.name}.`
            : `Added ${profile?.displayName || 'person'} to ${target.name}.`
        );
        void authedPost('/api/circles/sync-followers', { targetUids: [memberId] })
          .then((res: unknown) => {
            const counts = (res as { counts?: Record<string, number> } | null)?.counts;
            if (counts && typeof counts[memberId] === 'number') {
              setFetchedProfile((prev) =>
                prev && prev.uid === memberId ? { ...prev, followersCount: counts[memberId] } : prev
              );
            }
          })
          .catch(() => {});
        if (!alreadyIn && memberId !== signedUser.uid) {
          void authedPost('/api/notifications/emit', {
            recipientId: memberId,
            category: 'social',
            type: 'circle_add',
            circleId,
          }).catch(() => {});
        }
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.WRITE, `users_private/${signedUser.uid}`);
        } catch {
          showError(formatActionError('Could not update Circles right now.', err));
        }
      }
    },
    [authedPost, circles, ensureSignedIn, privateProfile, profile?.displayName, showError, showToast]
  );

  const openVanityDialog = () => {
    setVanityDraft(normalizeVanitySlug(profile?.vanityUrl || profile?.displayName || ''));
    setVanityError(null);
    vanityDialogRef.current?.showModal();
  };

  const handleVanitySubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeVanitySlug(vanityDraft);
    if (cleaned.length < 3) {
      setVanityError('Choose at least 3 letters or numbers for your custom URL.');
      return;
    }
    const taken = publicUsers.some(
      (u) =>
        u.uid !== profile?.uid &&
        normalizeVanitySlug(u.vanityUrl || '').toLowerCase() === cleaned.toLowerCase()
    );
    if (taken) {
      setVanityError('That custom URL is already claimed by another profile.');
      return;
    }
    const signedUser = await ensureSignedIn();
    if (!signedUser) return;
    setSaving(true);
    try {
      const vanityUrl = `+${cleaned}`;
      await writeUserFields(signedUser, { vanityUrl });
      showToast(`Custom URL saved: /${vanityUrl}`);
      vanityDialogRef.current?.close();
      navigate(`/${vanityUrl}`);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `users/${signedUser.uid}`);
      } catch {
        showError(formatActionError('Could not save your custom URL right now.', err));
      }
    } finally {
      setSaving(false);
    }
  };

  const openEditDialog = () => {
    if (!profile) return;
    setEditTagline(profile.tagline || '');
    setEditAbout(profile.about || '');
    setEditPhotoURL(profile.photoURL || '');
    setEditCoverURL(profile.coverURL || '');
    setEditWork(profile.workHistory?.map((w) => ({ ...w })) || []);
    setEditSchool(profile.schoolHistory?.map((s) => ({ ...s })) || []);
    setEditPlaces(profile.placesLived?.map((p) => ({ ...p })) || []);
    setEditInterestsText((profile.interests || []).join(', '));
    setEditContributor(profile.contributorLinks?.map((l) => ({ ...l })) || []);
    setEditOtherProfiles(profile.otherProfiles?.map((l) => ({ ...l })) || []);
    editDialogRef.current?.showModal();
  };

  const handleImageFileUpload = async (
    file: File | undefined,
    target: 'avatar' | 'cover'
  ) => {
    if (!file) return;
    setUploadingField(target);
    try {
      const { uploadOrInlineImage } = await import('../../lib/mediaUpload');
      const maxDim = target === 'avatar' ? 600 : 1920;
      const result = await uploadOrInlineImage(file, {
        maxEdge: maxDim,
        preserveGif: false,
      });
      if (target === 'avatar') setEditPhotoURL(result.url);
      else setEditCoverURL(result.url);
      showToast(`Image ready (${Math.round(result.bytes / 1024)} KB). Save profile to apply.`);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to process image.');
    } finally {
      setUploadingField(null);
    }
  };

  const handleEditSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const signedUser = await ensureSignedIn();
    if (!signedUser || !profile) return;
    setSaving(true);
    try {
      const interests = editInterestsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 20);
      const cleanLinks = (arr: ProfileLinkItem[]) =>
        arr
          .map((l) => ({
            label: (l.label || '').trim().slice(0, 100),
            url: (l.url || '').trim(),
          }))
          .filter(
            (l) =>
              l.label &&
              l.url.length <= 2048 &&
              /^https?:\/\//i.test(l.url)
          );
      const cleanImage = (raw: string): string => {
        const trimmed = (raw || '').trim();
        if (!trimmed) return '';
        if (/^\/api\/media\/[A-Za-z0-9_-]{16,64}$/.test(trimmed)) return trimmed;
        if (
          trimmed.startsWith('data:image/') &&
          trimmed.length <= 500_000 &&
          /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml)[;,]/i.test(trimmed)
        ) {
          return trimmed;
        }
        try {
          const u = new URL(trimmed);
          const s = u.toString();
          if ((u.protocol === 'https:' || u.protocol === 'http:') && s.length <= 4096) return s;
        } catch {
          return '';
        }
        return '';
      };
      const payload = {
        displayName: (profile.displayName || signedUser.displayName || 'Google+ User').slice(0, 100),
        tagline: editTagline.trim().slice(0, 200),
        about: editAbout.trim().slice(0, 4000),
        photoURL: cleanImage(editPhotoURL),
        coverURL: cleanImage(editCoverURL),
        workHistory: editWork.filter((w) => (w.role || '').trim() || (w.company || '').trim()).slice(0, 10),
        schoolHistory: editSchool.filter((s) => (s.school || '').trim()).slice(0, 10),
        placesLived: editPlaces.filter((p) => (p.city || '').trim()).slice(0, 10),
        interests,
        contributorLinks: cleanLinks(editContributor).slice(0, 6),
        otherProfiles: cleanLinks(editOtherProfiles).slice(0, 6),
      };
      await writeUserFields(signedUser, payload);
      showToast('Profile updated.');
      editDialogRef.current?.close();
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `users/${signedUser.uid}`);
      } catch {
        showError(formatActionError('Could not save profile changes. Check image sizes or link URLs.', err));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleCopyAuthorshipSnippet = async () => {
    if (!profile) return;
    const url = `${window.location.origin}${getProfilePath(profile)}`;
    const snippet = `<link rel="author" href="${url}" />\n<a href="${url}?rel=author">${profile.displayName}</a>`;
    try {
      await navigator.clipboard.writeText(snippet);
      showToast('Authorship link snippet copied.');
    } catch {
      showToast('Copy the snippet manually from the box below.');
    }
  };

  const handleLinkClick = (path: string, e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    navigate(path);
  };

  const canViewField = (_key: FieldVisKey): boolean => true;

  const renderFieldVisibilityControl = (_field: FieldVisKey, label: string) => {
    if (!isOwner || !profile) return null;
    return (
      <span
        className="gplus-pill"
        aria-label={`${label} is public`}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.75rem' }}
      >
        <Globe size={12} aria-hidden="true" />
        Public
      </span>
    );
  };

  const renderRestrictedNote = (_key: FieldVisKey) => null;

  if (lookupLoading && !profile) {
    return (
      <section className="cp-section">
        <h1 id="main-heading" tabIndex={-1} className="gplus-main-heading">
          Loading profile…
        </h1>
        <div className="gplus-empty-state">Fetching profile details…</div>
      </section>
    );
  }

  if (!profile) {
    return (
      <section className="cp-section">
        <h1 id="main-heading" tabIndex={-1} className="gplus-main-heading">
          Profile not found
        </h1>
        <div className="gplus-empty-state">
          <p style={{ marginBlockStart: 0 }}>
            We couldn&apos;t find a Google+ profile matching <strong>{param || 'this address'}</strong>.
          </p>
          <a
            href="/u/u-vic"
            className="gplus-btn gplus-btn--primary"
            onClick={(e) => handleLinkClick('/u/u-vic', e)}
          >
            Browse featured profile
          </a>
        </div>
      </section>
    );
  }

  const profileTabs: { id: ProfileTabId; label: string; count?: number }[] = [
    { id: 'posts', label: 'Posts', count: profilePosts.length },
    { id: 'about', label: 'About & Authorship' },
    { id: 'collections', label: 'Collections', count: profileCollections.length },
    { id: 'photos', label: 'Photos', count: profilePhotos.length },
    { id: 'plusones', label: "+1's", count: plusOnedPosts.length },
    { id: 'events', label: 'Events', count: profileEvents.length },
  ];
  if (isOwner) {
    profileTabs.push({
      id: 'visitors',
      label: 'Visitors',
      count: privateProfile?.profileVisitors?.length || 0,
    });
  }

  const vanityEligible = {
    hasPhoto: Boolean(profile.photoURL),
    hasFollowers: (profile.followersCount || 0) >= 10 || Boolean(profile.vanityUrl),
    goodStanding: Boolean(user?.email || profile.verified),
  };

  const fullProfileUrl = `${typeof window !== 'undefined' ? window.location.origin : ''}${getProfilePath(profile)}`;
  const primaryContributor = profile.contributorLinks?.[0];

  return (
    <section className="cp-section" aria-labelledby="main-heading">
      {/* Cover Banner + Identity Card */}
      <article className="cp-profile-hero">
        <div className="cp-cover-wrap">
          <img
            src={safeCover(profile.coverURL, profile.displayName)}
            alt=""
            className="cp-cover-img"
            width={1000}
            height={312}
            fetchPriority="high"
          />
          <div className="cp-cover-scrim" aria-hidden="true" />
          <button
            type="button"
            className="cp-views-badge"
            aria-label={`${formatCount(insights.totalViews)} total Google+ views. Open Insights breakdown.`}
            onClick={() => insightsDialogRef.current?.showModal()}
          >
            <Eye size={15} aria-hidden="true" />
            <span>{formatCount(insights.totalViews)} views</span>
            <BarChart3 size={14} aria-hidden="true" />
          </button>
        </div>

        <div className="cp-profile-identity-bar">
          <div className="cp-profile-identity-left">
            <img
              src={safeAvatar(profile.photoURL, profile.displayName)}
              alt={`${profile.displayName} avatar`}
              width={96}
              height={96}
              className="gplus-avatar gplus-avatar--xl"
            />
            <div className="cp-profile-text">
              <h1 id="main-heading" tabIndex={-1} className="cp-profile-name">
                <span>{profile.displayName}</span>
                {profile.verified && (
                  <span className="gplus-pill gplus-pill--verified">
                    <BadgeCheck size={14} aria-hidden="true" />
                    Verified
                  </span>
                )}
              </h1>
              <p className="cp-profile-tagline">
                {profile.tagline || 'Sharing moments with Google+ Circles.'}
              </p>
              <div className="cp-profile-meta-row">
                <span>
                  <strong>{formatCount(profile.followersCount)}</strong>{' '}
                  {profile.followersCount === 1 ? 'follower' : 'followers'}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  <strong>{formatCount(profile.viewsCount)}</strong>{' '}
                  {profile.viewsCount === 1 ? 'profile view' : 'profile views'}
                </span>
                {profile.vanityUrl && (
                  <>
                    <span aria-hidden="true">·</span>
                    <a
                      href={getProfilePath(profile)}
                      onClick={(e) => handleLinkClick(getProfilePath(profile), e)}
                    >
                      /{profile.vanityUrl.replace(/^\//, '')}
                    </a>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="cp-profile-actions">
            {isOwner ? (
              <>
                <button
                  type="button"
                  className="gplus-btn"
                  onClick={openVanityDialog}
                >
                  <AtSign size={15} aria-hidden="true" />
                  {profile.vanityUrl ? 'Custom URL' : 'Claim /+ URL'}
                </button>
                <button
                  type="button"
                  className="gplus-btn gplus-btn--primary"
                  onClick={openEditDialog}
                >
                  <Edit3 size={15} aria-hidden="true" />
                  Edit profile
                </button>
              </>
            ) : (
              <>
                <CircleChecklistMenu
                  personName={profile.displayName}
                  memberId={profile.uid}
                  circles={circles}
                  onToggle={handleToggleCircleMember}
                  buttonClassName="gplus-btn gplus-btn--primary"
                />
                <button
                  type="button"
                  className="gplus-btn"
                  onClick={() =>
                    openComposer({
                      prefillText: `+${profile.displayName} `,
                    })
                  }
                >
                  <Plus size={15} aria-hidden="true" />
                  Mention
                </button>
              </>
            )}
          </div>
        </div>

        {/* Modern Web Guidance focusgroup Tablist */}
        <div className="cp-tab-strip-wrap">
          <div
            className="gplus-tablist"
            aria-label="Profile sections"
            {...({ focusgroup: 'tablist nomemory' } as Record<string, string>)}
          >
            {profileTabs.map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  id={`${tabIdPrefix}-tab-${tab.id}`}
                  type="button"
                  className="gplus-tab"
                  aria-selected={selected}
                  {...(selected ? ({ focusgroupstart: '' } as Record<string, string>) : {})}
                  onClick={() => setActiveTab(tab.id)}
                >
                  {tab.label}
                  {typeof tab.count === 'number' ? ` (${tab.count})` : ''}
                </button>
              );
            })}
          </div>
        </div>
      </article>

      {/* Stacked Tabpanels with hidden="until-found" */}
      <div className="cp-tabpanel-stack">
        {/* Posts Panel */}
        <div
          ref={(el) => {
            panelRefs.current.posts = el;
          }}
          role="tabpanel"
          className="cp-tabpanel"
          aria-labelledby={`${tabIdPrefix}-tab-posts`}
          hidden={activeTab === 'posts' ? undefined : ('until-found' as unknown as boolean)}
        >
          <div className="cp-tabpanel-inner">
            {profilePosts.length === 0 ? (
              <div className="gplus-empty-state">
                {isOwner
                  ? 'You have not shared any posts yet.'
                  : `${profile.displayName} has not shared any public posts yet.`}
                {isOwner && (
                  <div style={{ marginBlockStart: 12 }}>
                    <button
                      type="button"
                      className="gplus-btn gplus-btn--primary"
                      onClick={() => openComposer()}
                    >
                      Share your first post
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="gplus-card-grid">
                {profilePosts.map((post) => (
                  <article key={post.id} className="gplus-card">
                    {post.mediaUrls?.[0] && (
                      <img
                        src={post.mediaUrls[0]}
                        alt=""
                        className="gplus-card-media"
                        width={480}
                        height={270}
                      />
                    )}
                    <header className="gplus-card-header">
                      <img
                        src={safeAvatar(post.authorAvatar, post.authorName)}
                        alt=""
                        width={32}
                        height={32}
                        className="gplus-avatar"
                      />
                      <div style={{ minInlineSize: 0 }}>
                        <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                          {post.asPageName ? `${post.asPageName} (Page)` : post.authorName}
                        </div>
                        <div className="gplus-card-meta">
                          {formatRelativeTime(post.createdAt)} · {post.visibility}
                        </div>
                      </div>
                    </header>
                    <p className="gplus-card-body gplus-clamp-3">{post.content}</p>
                    <footer className="gplus-card-footer">
                      <span className="gplus-pill">+{post.plusOneCount} +1</span>
                      <span className="gplus-pill">{post.commentsCount} comments</span>
                      {post.reshareCount > 0 && (
                        <a
                          href={`/ripples/${encodeURIComponent(post.rootPostId || post.id)}`}
                          className="gplus-pill"
                          onClick={(e) =>
                            handleLinkClick(
                              `/ripples/${encodeURIComponent(post.rootPostId || post.id)}`,
                              e
                            )
                          }
                        >
                          Ripples ({post.reshareCount})
                        </a>
                      )}
                    </footer>
                  </article>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* About & Google Authorship Panel */}
        <div
          ref={(el) => {
            panelRefs.current.about = el;
          }}
          role="tabpanel"
          className="cp-tabpanel"
          aria-labelledby={`${tabIdPrefix}-tab-about`}
          hidden={activeTab === 'about' ? undefined : ('until-found' as unknown as boolean)}
        >
          <div className="cp-tabpanel-inner">
            <p className="gplus-hint" style={{ marginBlockStart: 0, marginBlockEnd: 12 }}>
              Profile discovery details below are public to signed-in viewers. Your Circles, email address, and recent profile visitors remain private to you.
            </p>
            <div className="cp-about-grid">
              {/* Story / About */}
              <article className="gplus-card">
                <header className="cp-about-card-head">
                  <h2 className="cp-about-card-title">
                    <Sparkles size={16} aria-hidden="true" style={{ color: 'var(--gplus-red)' }} />
                    Story
                  </h2>
                  {renderFieldVisibilityControl('about', 'About')}
                </header>
                {canViewField('about') ? (
                  <p className="gplus-card-body">
                    {profile.about || 'No introduction added yet.'}
                  </p>
                ) : (
                  renderRestrictedNote('about')
                )}
              </article>

              {/* Work History */}
              <article className="gplus-card">
                <header className="cp-about-card-head">
                  <h2 className="cp-about-card-title">
                    <Briefcase size={16} aria-hidden="true" style={{ color: 'var(--gplus-blue)' }} />
                    Work
                  </h2>
                  {renderFieldVisibilityControl('workHistory', 'Work history')}
                </header>
                {canViewField('workHistory') ? (
                  profile.workHistory?.length ? (
                    <ul className="cp-history-list">
                      {profile.workHistory.map((w, idx) => (
                        <li key={idx} className="cp-history-item">
                          <strong>{w.role || w.company}</strong>
                          <span className="gplus-card-meta">
                            {[w.company, w.period].filter(Boolean).join(' · ')}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="gplus-card-meta" style={{ margin: 0 }}>
                      No work history listed.
                    </p>
                  )
                ) : (
                  renderRestrictedNote('workHistory')
                )}
              </article>

              {/* Education */}
              <article className="gplus-card">
                <header className="cp-about-card-head">
                  <h2 className="cp-about-card-title">
                    <GraduationCap size={16} aria-hidden="true" style={{ color: 'var(--gplus-green)' }} />
                    Education
                  </h2>
                  {renderFieldVisibilityControl('schoolHistory', 'Education')}
                </header>
                {canViewField('schoolHistory') ? (
                  profile.schoolHistory?.length ? (
                    <ul className="cp-history-list">
                      {profile.schoolHistory.map((s, idx) => (
                        <li key={idx} className="cp-history-item">
                          <strong>{s.school}</strong>
                          <span className="gplus-card-meta">
                            {[s.major, s.year].filter(Boolean).join(' · ')}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="gplus-card-meta" style={{ margin: 0 }}>
                      No education entries listed.
                    </p>
                  )
                ) : (
                  renderRestrictedNote('schoolHistory')
                )}
              </article>

              {/* Places Lived */}
              <article className="gplus-card">
                <header className="cp-about-card-head">
                  <h2 className="cp-about-card-title">
                    <MapPin size={16} aria-hidden="true" style={{ color: '#d81b60' }} />
                    Places
                  </h2>
                  {renderFieldVisibilityControl('placesLived', 'Places lived')}
                </header>
                {canViewField('placesLived') ? (
                  profile.placesLived?.length ? (
                    <ul className="cp-history-list">
                      {profile.placesLived.map((p, idx) => (
                        <li key={idx} className="cp-history-item">
                          <strong>
                            {p.city}{' '}
                            {p.current && <span className="gplus-pill">Current</span>}
                          </strong>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="gplus-card-meta" style={{ margin: 0 }}>
                      No places listed.
                    </p>
                  )
                ) : (
                  renderRestrictedNote('placesLived')
                )}
              </article>

              {/* Interests */}
              <article className="gplus-card">
                <header className="cp-about-card-head">
                  <h2 className="cp-about-card-title">
                    <Heart size={16} aria-hidden="true" style={{ color: 'var(--gplus-red)' }} />
                    Interests
                  </h2>
                  {renderFieldVisibilityControl('interests', 'Interests')}
                </header>
                {canViewField('interests') ? (
                  profile.interests?.length ? (
                    <div className="gplus-pill-row">
                      {profile.interests.map((item) => (
                        <a
                          key={item}
                          href={`/search?q=${encodeURIComponent(item)}`}
                          className="gplus-pill"
                          onClick={(e) =>
                            handleLinkClick(`/search?q=${encodeURIComponent(item)}`, e)
                          }
                        >
                          {item}
                        </a>
                      ))}
                    </div>
                  ) : (
                    <p className="gplus-card-meta" style={{ margin: 0 }}>
                      No interests added yet.
                    </p>
                  )
                ) : (
                  renderRestrictedNote('interests')
                )}
              </article>

              {/* Contributor To & Other Profiles */}
              <article className="gplus-card">
                <header className="cp-about-card-head">
                  <h2 className="cp-about-card-title">
                    <Link2 size={16} aria-hidden="true" style={{ color: 'var(--gplus-blue)' }} />
                    Links &amp; Contributor To
                  </h2>
                  {renderFieldVisibilityControl('otherProfiles', 'Other profiles')}
                </header>
                <div>
                  <div className="gplus-card-meta" style={{ fontWeight: 700, marginBlockEnd: 6 }}>
                    Contributor To
                  </div>
                  {profile.contributorLinks?.length ? (
                    <ul className="cp-history-list" style={{ marginBlockEnd: 12 }}>
                      {profile.contributorLinks.map((lnk, idx) => {
                        const href = safeHref(lnk.url);
                        return (
                          <li key={idx}>
                            {href ? (
                              <a href={href} target="_blank" rel="noopener noreferrer author">
                                {lnk.label} <ExternalLink size={12} aria-hidden="true" style={{ display: 'inline' }} />
                              </a>
                            ) : (
                              <span>{lnk.label}</span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="gplus-card-meta" style={{ marginBlock: '0 10px' }}>
                      No contributor sites linked yet.
                    </p>
                  )}

                  <div className="gplus-card-meta" style={{ fontWeight: 700, marginBlockEnd: 6 }}>
                    Other Profiles
                  </div>
                  {canViewField('otherProfiles') ? (
                    profile.otherProfiles?.length ? (
                      <ul className="cp-history-list">
                        {profile.otherProfiles.map((lnk, idx) => {
                          const href = safeHref(lnk.url);
                          return (
                            <li key={idx}>
                              {href ? (
                                <a href={href} target="_blank" rel="noopener noreferrer me">
                                  {lnk.label} <ExternalLink size={12} aria-hidden="true" style={{ display: 'inline' }} />
                                </a>
                              ) : (
                                <span>{lnk.label}</span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <p className="gplus-card-meta" style={{ margin: 0 }}>
                        No external profiles linked.
                      </p>
                    )
                  ) : (
                    renderRestrictedNote('otherProfiles')
                  )}
                </div>
              </article>
            </div>

            {/* 2012 Google Authorship Rich Snippet Preview (§3.1) */}
            <article className="cp-serp-card" aria-label="Google Authorship search snippet preview">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <span className="cp-serp-badge">
                  <Search size={12} aria-hidden="true" style={{ display: 'inline', marginInlineEnd: 4 }} />
                  2012 Authorship Search Snippet Preview
                </span>
                <button
                  type="button"
                  className="cp-tiny-btn"
                  onClick={() => void handleCopyAuthorshipSnippet()}
                >
                  <Copy size={13} aria-hidden="true" />
                  Copy rel=&quot;author&quot; link
                </button>
              </div>
              <div className="cp-serp-body">
                <img
                  src={safeAvatar(profile.photoURL, profile.displayName)}
                  alt=""
                  width={56}
                  height={56}
                  className="cp-serp-avatar"
                />
                <div style={{ minInlineSize: 0 }}>
                  <h3 className="cp-serp-title">
                    <a
                      href={getProfilePath(profile)}
                      rel="author"
                      onClick={(e) => handleLinkClick(getProfilePath(profile), e)}
                    >
                      {primaryContributor
                        ? `${primaryContributor.label} — Articles by ${profile.displayName}`
                        : `${profile.displayName} on Google+`}
                    </a>
                  </h3>
                  <div className="cp-serp-url">
                    {primaryContributor?.url || fullProfileUrl}
                  </div>
                  <div className="cp-serp-author">
                    by <strong>{profile.displayName}</strong>
                    {profile.verified ? ' · Verified author' : ''} · In {formatCount(profile.followersCount)} Circles
                  </div>
                  <p className="cp-serp-desc">
                    {profile.tagline || profile.about || 'Verified contributor sharing essays, photography, and discussions across the web.'}
                  </p>
                  {profile.contributorLinks?.length > 0 && (
                    <div className="gplus-pill-row" style={{ marginBlockStart: 8 }}>
                      {profile.contributorLinks.map((lnk, idx) => (
                        <span key={idx} className="gplus-pill">
                          rel=&quot;author&quot;: {lnk.label}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </article>
          </div>
        </div>

        {/* Collections Panel */}
        <div
          ref={(el) => {
            panelRefs.current.collections = el;
          }}
          role="tabpanel"
          className="cp-tabpanel"
          aria-labelledby={`${tabIdPrefix}-tab-collections`}
          hidden={activeTab === 'collections' ? undefined : ('until-found' as unknown as boolean)}
        >
          <div className="cp-tabpanel-inner">
            {profileCollections.length === 0 ? (
              <div className="gplus-empty-state">
                No Collections curated by {profile.displayName} yet.
              </div>
            ) : (
              <div className="gplus-card-grid">
                {profileCollections.map((col) => (
                  <article key={col.id} className="gplus-card">
                    {col.coverURL && (
                      <img
                        src={col.coverURL}
                        alt=""
                        className="gplus-card-media"
                        width={480}
                        height={270}
                      />
                    )}
                    <h3 className="gplus-card-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Layers size={16} style={{ color: col.accentColor }} aria-hidden="true" />
                      <a
                        href={`/collections/${encodeURIComponent(col.id)}`}
                        className="gplus-card-link"
                        onClick={(e) =>
                          handleLinkClick(`/collections/${encodeURIComponent(col.id)}`, e)
                        }
                      >
                        {col.name}
                      </a>
                    </h3>
                    <p className="gplus-card-body">{col.tagline}</p>
                    <footer className="gplus-card-footer">
                      <span className="gplus-card-meta">
                        {formatCount(col.followerCount)} followers
                      </span>
                    </footer>
                  </article>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Photos Panel */}
        <div
          ref={(el) => {
            panelRefs.current.photos = el;
          }}
          role="tabpanel"
          className="cp-tabpanel"
          aria-labelledby={`${tabIdPrefix}-tab-photos`}
          hidden={activeTab === 'photos' ? undefined : ('until-found' as unknown as boolean)}
        >
          <div className="cp-tabpanel-inner">
            {profilePhotos.length === 0 ? (
              <div className="gplus-empty-state">
                No photos uploaded by {profile.displayName} yet.
              </div>
            ) : (
              <div className="cp-photo-grid">
                {profilePhotos.map((ph) => (
                  <figure key={ph.id} className="cp-photo-tile" style={{ margin: 0 }}>
                    <button
                      type="button"
                      style={{ border: 0, padding: 0, background: 'transparent', cursor: 'pointer' }}
                      aria-label={`Open photo: ${ph.caption || ph.albumName}`}
                      onClick={() => setLightboxPhoto(ph)}
                    >
                      <img src={ph.dataUrl} alt={ph.caption || ph.albumName} width={400} height={300} />
                    </button>
                    <figcaption className="cp-photo-tile-caption">
                      <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                        {ph.albumName}
                      </div>
                      <div>{ph.caption || 'Untitled shot'}</div>
                      <div style={{ marginBlockStart: 4, display: 'flex', gap: 6, alignItems: 'center' }}>
                        <Camera size={12} aria-hidden="true" /> +{ph.plusOneCount}
                        {ph.isAutoAwesome && (
                          <span className="gplus-pill" style={{ paddingBlock: 1, fontSize: '0.7rem' }}>
                            Auto Awesome
                          </span>
                        )}
                      </div>
                    </figcaption>
                  </figure>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* +1's Panel */}
        <div
          ref={(el) => {
            panelRefs.current.plusones = el;
          }}
          role="tabpanel"
          className="cp-tabpanel"
          aria-labelledby={`${tabIdPrefix}-tab-plusones`}
          hidden={activeTab === 'plusones' ? undefined : ('until-found' as unknown as boolean)}
        >
          <div className="cp-tabpanel-inner">
            {plusOnedPosts.length === 0 ? (
              <div className="gplus-empty-state">
                No public posts +1&apos;d by {profile.displayName} yet.
              </div>
            ) : (
              <div className="gplus-card-grid">
                {plusOnedPosts.map((post) => (
                  <article key={post.id} className="gplus-card">
                    <header className="gplus-card-header">
                      <img
                        src={safeAvatar(post.authorAvatar, post.authorName)}
                        alt=""
                        width={32}
                        height={32}
                        className="gplus-avatar"
                      />
                      <div>
                        <a
                          href={`/u/${encodeURIComponent(post.authorId)}`}
                          style={{ fontWeight: 700, fontSize: '0.9rem' }}
                          onClick={(e) =>
                            handleLinkClick(`/u/${encodeURIComponent(post.authorId)}`, e)
                          }
                        >
                          {post.authorName}
                        </a>
                        <div className="gplus-card-meta">
                          {formatRelativeTime(post.createdAt)}
                        </div>
                      </div>
                    </header>
                    <p className="gplus-card-body gplus-clamp-3">{post.content}</p>
                    <footer className="gplus-card-footer">
                      <span className="gplus-pill">+{post.plusOneCount}</span>
                      <span className="gplus-pill">{post.commentsCount} comments</span>
                    </footer>
                  </article>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Events Panel */}
        <div
          ref={(el) => {
            panelRefs.current.events = el;
          }}
          role="tabpanel"
          className="cp-tabpanel"
          aria-labelledby={`${tabIdPrefix}-tab-events`}
          hidden={activeTab === 'events' ? undefined : ('until-found' as unknown as boolean)}
        >
          <div className="cp-tabpanel-inner">
            {profileEvents.length === 0 ? (
              <div className="gplus-empty-state">
                No Events hosted or attended by {profile.displayName} yet.
              </div>
            ) : (
              <div className="gplus-card-grid">
                {profileEvents.map((ev) => (
                  <article key={ev.id} className="gplus-card">
                    {ev.coverURL && (
                      <img src={ev.coverURL} alt="" className="gplus-card-media" width={480} height={270} />
                    )}
                    <h3 className="gplus-card-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Calendar size={16} style={{ color: '#e65100' }} aria-hidden="true" />
                      <a
                        href={`/events/${encodeURIComponent(ev.id)}`}
                        className="gplus-card-link"
                        onClick={(e) =>
                          handleLinkClick(`/events/${encodeURIComponent(ev.id)}`, e)
                        }
                      >
                        {ev.title}
                      </a>
                    </h3>
                    <p className="gplus-card-meta" style={{ margin: 0 }}>
                      {ev.locationName} · {ev.goingIds?.length || 0} going
                    </p>
                    <p className="gplus-card-body gplus-clamp-3">{ev.description}</p>
                  </article>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Profile Visitors Panel (Owner only) */}
        {isOwner && (
          <div
            ref={(el) => {
              panelRefs.current.visitors = el;
            }}
            role="tabpanel"
            className="cp-tabpanel"
            aria-labelledby={`${tabIdPrefix}-tab-visitors`}
            hidden={activeTab === 'visitors' ? undefined : ('until-found' as unknown as boolean)}
          >
            <div className="cp-tabpanel-inner">
              <article className="gplus-card">
                <header className="cp-about-card-head">
                  <h2 className="cp-about-card-title">
                    <Users size={16} aria-hidden="true" style={{ color: 'var(--gplus-blue)' }} />
                    Recent Profile Visitors (Only visible to you)
                  </h2>
                </header>
                {privateProfile?.profileVisitors && privateProfile.profileVisitors.length > 0 ? (
                  <ul className="cp-member-list">
                    {privateProfile.profileVisitors.map((v, idx) => (
                      <li key={`${v.uid}-${idx}`} className="cp-member-row">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <img
                            src={safeAvatar(v.photoURL, v.displayName)}
                            alt=""
                            width={38}
                            height={38}
                            className="gplus-avatar"
                          />
                          <div>
                            <a
                              href={`/u/${encodeURIComponent(v.uid)}`}
                              className="cp-person-name"
                              onClick={(e) =>
                                handleLinkClick(`/u/${encodeURIComponent(v.uid)}`, e)
                              }
                            >
                              {v.displayName}
                            </a>
                            <div className="cp-person-sub">
                              Viewed {formatRelativeTime(v.viewedAt)}
                            </div>
                          </div>
                        </div>
                        <a
                          href={`/u/${encodeURIComponent(v.uid)}`}
                          className="cp-tiny-btn"
                          onClick={(e) =>
                            handleLinkClick(`/u/${encodeURIComponent(v.uid)}`, e)
                          }
                        >
                          View profile
                        </a>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="gplus-card-meta" style={{ margin: 0 }}>
                    No recent visitors recorded yet. When signed-in members view your profile, they appear here privately.
                  </p>
                )}
              </article>
            </div>
          </div>
        )}
      </div>

      {/* Google+ Views Insights Modal */}
      <dialog
        ref={insightsDialogRef}
        className="cp-dialog cp-dialog--wide"
        aria-labelledby="insights-dialog-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          if (insightsDialogRef.current) insightsDialogRef.current.returnValue = '';
        }}
      >
        <header className="cp-dialog-header">
          <h1 id="insights-dialog-title" className="cp-dialog-title">
            <BarChart3 size={20} style={{ color: 'var(--gplus-blue)' }} aria-hidden="true" />
            Google+ Views Insights — {profile.displayName}
          </h1>
          <button
            type="button"
            className="cp-dialog-close"
            aria-label="Close insights dialog"
            onClick={() => insightsDialogRef.current?.close()}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </header>

        <div className="cp-dialog-body">
          <div className="cp-circles-stats">
            <div className="cp-stat-card">
              <div>
                <div className="cp-stat-value">{formatCount(insights.totalViews)}</div>
                <div className="cp-stat-label">Total combined reach</div>
              </div>
            </div>
            <div className="cp-stat-card">
              <div>
                <div className="cp-stat-value">{formatCount(insights.recordedProfileViews)}</div>
                <div className="cp-stat-label">Recorded profile views</div>
              </div>
            </div>
            <div className="cp-stat-card">
              <div>
                <div className="cp-stat-value">{formatCount(insights.postEngagement)}</div>
                <div className="cp-stat-label">Post views (est.)</div>
              </div>
            </div>
            <div className="cp-stat-card">
              <div>
                <div className="cp-stat-value">{formatCount(insights.photoEngagement)}</div>
                <div className="cp-stat-label">Photo views (est.)</div>
              </div>
            </div>
          </div>

          <figure style={{ margin: 0 }}>
            <figcaption className="gplus-label" style={{ marginBlockEnd: 8 }}>
              Views breakdown chart
            </figcaption>
            <svg
              viewBox="0 0 560 164"
              className="cp-chart-svg"
              role="img"
              aria-labelledby="views-chart-title"
            >
              <title id="views-chart-title">
                Profile views {insights.recordedProfileViews}, estimated post views {insights.postEngagement}, estimated photo views {insights.photoEngagement}.
              </title>
              {[
                { label: 'Profile Views', value: insights.recordedProfileViews, color: '#4285f4', y: 20 },
                { label: 'Post Reach (est.)', value: insights.postEngagement, color: '#dd4b39', y: 70 },
                { label: 'Photo Views (est.)', value: insights.photoEngagement, color: '#0f9d58', y: 120 },
              ].map((bar) => {
                const width = Math.max(8, Math.round((bar.value / insights.maxBar) * 330));
                return (
                  <g key={bar.label}>
                    <text x="0" y={bar.y + 18} fontSize="13" fill="currentColor">
                      {bar.label}
                    </text>
                    <rect
                      x="148"
                      y={bar.y}
                      width={width}
                      height="26"
                      rx="4"
                      fill={bar.color}
                    />
                    <text
                      x={156 + width}
                      y={bar.y + 18}
                      fontSize="13"
                      fontWeight="700"
                      fill="currentColor"
                    >
                      {formatCount(bar.value)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </figure>

          <div>
            <h2 style={{ margin: '0 0 8px', fontSize: '0.96rem', fontWeight: 700 }}>
              Top Performing Posts
            </h2>
            {insights.topPosts.length === 0 ? (
              <p className="gplus-card-meta" style={{ margin: 0 }}>
                No public posts yet to rank.
              </p>
            ) : (
              <ul className="cp-member-list">
                {insights.topPosts.map((p) => (
                  <li key={p.id} className="cp-member-row">
                    <span className="gplus-clamp-3" style={{ fontSize: '0.88rem', flex: 1, minInlineSize: 0 }}>
                      {p.content.slice(0, 120)}
                    </span>
                    <span className="gplus-pill">
                      +{p.plusOneCount} · {p.commentsCount} cmt · {p.reshareCount} reshare
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <footer className="cp-dialog-footer">
          <button
            type="button"
            className="gplus-btn gplus-btn--primary"
            onClick={() => insightsDialogRef.current?.close()}
          >
            Close
          </button>
        </footer>
      </dialog>

      {/* Custom Vanity URL Claim Dialog */}
      <dialog
        ref={vanityDialogRef}
        className="cp-dialog"
        aria-labelledby="vanity-dialog-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          if (vanityDialogRef.current) vanityDialogRef.current.returnValue = '';
        }}
      >
        <form onSubmit={(e) => void handleVanitySubmit(e)} noValidate>
          <header className="cp-dialog-header">
            <h1 id="vanity-dialog-title" className="cp-dialog-title">
              <AtSign size={18} style={{ color: 'var(--gplus-blue)' }} aria-hidden="true" />
              Claim your Custom URL
            </h1>
            <button
              type="button"
              className="cp-dialog-close"
              aria-label="Close custom URL dialog"
              onClick={() => vanityDialogRef.current?.close()}
            >
              <X size={20} aria-hidden="true" />
            </button>
          </header>

          <div className="cp-dialog-body">
            <div>
              <div className="gplus-label" style={{ marginBlockEnd: 8 }}>
                Classic Google+ Eligibility Checklist
              </div>
              <ul className="cp-checklist">
                <li className="cp-checklist-item">
                  <CheckCircle2
                    size={16}
                    style={{ color: vanityEligible.hasPhoto ? 'var(--gplus-green)' : 'var(--text-muted)' }}
                    aria-hidden="true"
                  />
                  <span>Has a profile photo uploaded {vanityEligible.hasPhoto ? '(Ready)' : '(Add one in Edit profile)'}</span>
                </li>
                <li className="cp-checklist-item">
                  <CheckCircle2
                    size={16}
                    style={{ color: vanityEligible.hasFollowers ? 'var(--gplus-green)' : 'var(--text-muted)' }}
                    aria-hidden="true"
                  />
                  <span>10 or more followers {vanityEligible.hasFollowers ? '(Ready)' : '(Optional for preview)'}</span>
                </li>
                <li className="cp-checklist-item">
                  <CheckCircle2
                    size={16}
                    style={{ color: vanityEligible.goodStanding ? 'var(--gplus-green)' : 'var(--text-muted)' }}
                    aria-hidden="true"
                  />
                  <span>Signed-in account in good standing {vanityEligible.goodStanding ? '(Ready)' : '(Sign in to save)'}</span>
                </li>
              </ul>
            </div>

            <div className="gplus-field">
              <label htmlFor="vanity-slug-input" className="gplus-label">
                Custom URL slug
              </label>
              <span id="vanity-slug-hint" className="gplus-hint">
                Letters, numbers, dots, underscores, or hyphens (3–48 characters).
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontWeight: 700, color: 'var(--text-secondary)', fontSize: '1rem' }}>/+</span>
                <input
                  id="vanity-slug-input"
                  type="text"
                  className="gplus-input"
                  autoFocus
                  required
                  minLength={3}
                  maxLength={48}
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  aria-invalid={vanityError ? 'true' : 'false'}
                  aria-describedby={vanityError ? 'vanity-slug-hint vanity-slug-error' : 'vanity-slug-hint'}
                  data-error="vanity-slug-error"
                  value={vanityDraft}
                  onChange={(e) => {
                    setVanityDraft(e.target.value);
                    if (vanityError) setVanityError(null);
                  }}
                />
              </div>
              {vanityError && (
                <span id="vanity-slug-error" className="gplus-error-text" role="alert">
                  {vanityError}
                </span>
              )}
              <div className="gplus-card-meta">
                Preview: <strong>{typeof window !== 'undefined' ? window.location.origin : ''}/+{normalizeVanitySlug(vanityDraft) || 'YourName'}</strong>
              </div>
            </div>
          </div>

          <footer className="cp-dialog-footer">
            <button
              type="button"
              className="gplus-btn"
              onClick={() => vanityDialogRef.current?.close()}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="gplus-btn gplus-btn--primary"
              disabled={saving}
            >
              <Check size={15} aria-hidden="true" />
              Save Custom URL
            </button>
          </footer>
        </form>
      </dialog>

      {/* Edit Profile Native <dialog> */}
      <dialog
        ref={editDialogRef}
        className="cp-dialog cp-dialog--wide"
        aria-labelledby="edit-profile-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          if (editDialogRef.current) editDialogRef.current.returnValue = '';
        }}
      >
        <form onSubmit={(e) => void handleEditSubmit(e)}>
          <header className="cp-dialog-header">
            <h1 id="edit-profile-title" className="cp-dialog-title">
              Edit Profile
            </h1>
            <button
              type="button"
              className="cp-dialog-close"
              aria-label="Close edit profile dialog"
              onClick={() => editDialogRef.current?.close()}
            >
              <X size={20} aria-hidden="true" />
            </button>
          </header>

          <div className="cp-dialog-body">
            <div className="gplus-field">
              <label htmlFor="edit-tagline" className="gplus-label">
                Tagline
              </label>
              <input
                id="edit-tagline"
                type="text"
                className="gplus-input"
                maxLength={200}
                value={editTagline}
                onChange={(e) => setEditTagline(e.target.value)}
              />
            </div>

            <div className="gplus-field">
              <label htmlFor="edit-about" className="gplus-label">
                Introduction / About
              </label>
              <textarea
                id="edit-about"
                className="gplus-textarea"
                maxLength={4000}
                rows={3}
                value={editAbout}
                onChange={(e) => setEditAbout(e.target.value)}
              />
            </div>

            {/* Avatar URL + Downscaled Upload */}
            <div className="cp-dynamic-row" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto' }}>
              <div className="gplus-field">
                <label htmlFor="edit-avatar-url" className="gplus-label">
                  Profile photo URL or upload (HD, up to 25 MB source)
                </label>
                <input
                  id="edit-avatar-url"
                  type="text"
                  className="gplus-input"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={editPhotoURL}
                  onChange={(e) => setEditPhotoURL(e.target.value)}
                />
              </div>
              <label className="gplus-btn" style={{ cursor: 'pointer' }}>
                <Upload size={15} aria-hidden="true" />
                {uploadingField === 'avatar' ? 'Uploading…' : 'Upload'}
                <input
                  type="file"
                  accept="image/*"
                  className="visually-hidden"
                  onChange={(e) => void handleImageFileUpload(e.target.files?.[0], 'avatar')}
                />
              </label>
            </div>

            {/* Cover URL + Downscaled Upload */}
            <div className="cp-dynamic-row" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto' }}>
              <div className="gplus-field">
                <label htmlFor="edit-cover-url" className="gplus-label">
                  Cover photo URL or upload (HD, up to 25 MB source)
                </label>
                <input
                  id="edit-cover-url"
                  type="text"
                  className="gplus-input"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={editCoverURL}
                  onChange={(e) => setEditCoverURL(e.target.value)}
                />
              </div>
              <label className="gplus-btn" style={{ cursor: 'pointer' }}>
                <Upload size={15} aria-hidden="true" />
                {uploadingField === 'cover' ? 'Optimizing…' : 'Upload'}
                <input
                  type="file"
                  accept="image/*"
                  className="visually-hidden"
                  onChange={(e) => void handleImageFileUpload(e.target.files?.[0], 'cover')}
                />
              </label>
            </div>

            {/* Interests */}
            <div className="gplus-field">
              <label htmlFor="edit-interests" className="gplus-label">
                Interests
              </label>
              <span id="edit-interests-hint" className="gplus-hint">
                Separate topics with commas (e.g., Photography, Open Source, Coffee).
              </span>
              <input
                id="edit-interests"
                type="text"
                className="gplus-input"
                aria-describedby="edit-interests-hint"
                value={editInterestsText}
                onChange={(e) => setEditInterestsText(e.target.value)}
              />
            </div>

            {/* Work History */}
            <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="cp-about-card-head">
                <legend className="gplus-label">Work History</legend>
                <button
                  type="button"
                  className="cp-tiny-btn"
                  onClick={() => setEditWork((prev) => [...prev, { role: '', company: '', period: '' }])}
                >
                  <Plus size={13} aria-hidden="true" /> Add role
                </button>
              </div>
              {editWork.map((w, idx) => (
                <div key={idx} className="cp-dynamic-row">
                  <div className="gplus-field">
                    <label htmlFor={`work-role-${idx}`} className="gplus-hint">Role</label>
                    <input
                      id={`work-role-${idx}`}
                      type="text"
                      className="gplus-input"
                      value={w.role}
                      onChange={(e) =>
                        setEditWork((prev) => prev.map((item, i) => (i === idx ? { ...item, role: e.target.value } : item)))
                      }
                    />
                  </div>
                  <div className="gplus-field">
                    <label htmlFor={`work-company-${idx}`} className="gplus-hint">Company</label>
                    <input
                      id={`work-company-${idx}`}
                      type="text"
                      className="gplus-input"
                      value={w.company}
                      onChange={(e) =>
                        setEditWork((prev) => prev.map((item, i) => (i === idx ? { ...item, company: e.target.value } : item)))
                      }
                    />
                  </div>
                  <div className="gplus-field">
                    <label htmlFor={`work-period-${idx}`} className="gplus-hint">Period</label>
                    <input
                      id={`work-period-${idx}`}
                      type="text"
                      className="gplus-input"
                      value={w.period || ''}
                      onChange={(e) =>
                        setEditWork((prev) => prev.map((item, i) => (i === idx ? { ...item, period: e.target.value } : item)))
                      }
                    />
                  </div>
                  <button
                    type="button"
                    className="gplus-btn gplus-btn--ghost"
                    aria-label={`Remove work entry ${idx + 1}`}
                    onClick={() => setEditWork((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </fieldset>

            {/* School History */}
            <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="cp-about-card-head">
                <legend className="gplus-label">Education</legend>
                <button
                  type="button"
                  className="cp-tiny-btn"
                  onClick={() => setEditSchool((prev) => [...prev, { school: '', major: '', year: '' }])}
                >
                  <Plus size={13} aria-hidden="true" /> Add school
                </button>
              </div>
              {editSchool.map((s, idx) => (
                <div key={idx} className="cp-dynamic-row">
                  <div className="gplus-field">
                    <label htmlFor={`school-name-${idx}`} className="gplus-hint">School</label>
                    <input
                      id={`school-name-${idx}`}
                      type="text"
                      className="gplus-input"
                      value={s.school}
                      onChange={(e) =>
                        setEditSchool((prev) => prev.map((item, i) => (i === idx ? { ...item, school: e.target.value } : item)))
                      }
                    />
                  </div>
                  <div className="gplus-field">
                    <label htmlFor={`school-major-${idx}`} className="gplus-hint">Major</label>
                    <input
                      id={`school-major-${idx}`}
                      type="text"
                      className="gplus-input"
                      value={s.major || ''}
                      onChange={(e) =>
                        setEditSchool((prev) => prev.map((item, i) => (i === idx ? { ...item, major: e.target.value } : item)))
                      }
                    />
                  </div>
                  <div className="gplus-field">
                    <label htmlFor={`school-year-${idx}`} className="gplus-hint">Year</label>
                    <input
                      id={`school-year-${idx}`}
                      type="text"
                      className="gplus-input"
                      value={s.year || ''}
                      onChange={(e) =>
                        setEditSchool((prev) => prev.map((item, i) => (i === idx ? { ...item, year: e.target.value } : item)))
                      }
                    />
                  </div>
                  <button
                    type="button"
                    className="gplus-btn gplus-btn--ghost"
                    aria-label={`Remove education entry ${idx + 1}`}
                    onClick={() => setEditSchool((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </fieldset>

            {/* Places Lived */}
            <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="cp-about-card-head">
                <legend className="gplus-label">Places Lived</legend>
                <button
                  type="button"
                  className="cp-tiny-btn"
                  onClick={() => setEditPlaces((prev) => [...prev, { city: '', current: false }])}
                >
                  <Plus size={13} aria-hidden="true" /> Add city
                </button>
              </div>
              {editPlaces.map((p, idx) => (
                <div key={idx} className="cp-dynamic-row" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto auto' }}>
                  <div className="gplus-field">
                    <label htmlFor={`place-city-${idx}`} className="gplus-hint">City</label>
                    <input
                      id={`place-city-${idx}`}
                      type="text"
                      className="gplus-input"
                      value={p.city}
                      onChange={(e) =>
                        setEditPlaces((prev) => prev.map((item, i) => (i === idx ? { ...item, city: e.target.value } : item)))
                      }
                    />
                  </div>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minBlockSize: 42 }}>
                    <input
                      type="checkbox"
                      checked={Boolean(p.current)}
                      onChange={(e) =>
                        setEditPlaces((prev) => prev.map((item, i) => (i === idx ? { ...item, current: e.target.checked } : item)))
                      }
                    />
                    Current
                  </label>
                  <button
                    type="button"
                    className="gplus-btn gplus-btn--ghost"
                    aria-label={`Remove place entry ${idx + 1}`}
                    onClick={() => setEditPlaces((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </fieldset>

            {/* Contributor To */}
            <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="cp-about-card-head">
                <legend className="gplus-label">Contributor To (Google Authorship)</legend>
                <button
                  type="button"
                  className="cp-tiny-btn"
                  onClick={() => setEditContributor((prev) => [...prev, { label: '', url: '' }])}
                >
                  <Plus size={13} aria-hidden="true" /> Add site
                </button>
              </div>
              {editContributor.map((l, idx) => (
                <div key={idx} className="cp-dynamic-row" style={{ gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.3fr) auto' }}>
                  <div className="gplus-field">
                    <label htmlFor={`contrib-label-${idx}`} className="gplus-hint">Site label</label>
                    <input
                      id={`contrib-label-${idx}`}
                      type="text"
                      className="gplus-input"
                      value={l.label}
                      onChange={(e) =>
                        setEditContributor((prev) => prev.map((item, i) => (i === idx ? { ...item, label: e.target.value } : item)))
                      }
                    />
                  </div>
                  <div className="gplus-field">
                    <label htmlFor={`contrib-url-${idx}`} className="gplus-hint">URL</label>
                    <input
                      id={`contrib-url-${idx}`}
                      type="url"
                      className="gplus-input"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      value={l.url}
                      onChange={(e) =>
                        setEditContributor((prev) => prev.map((item, i) => (i === idx ? { ...item, url: e.target.value } : item)))
                      }
                    />
                  </div>
                  <button
                    type="button"
                    className="gplus-btn gplus-btn--ghost"
                    aria-label={`Remove contributor link ${idx + 1}`}
                    onClick={() => setEditContributor((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </fieldset>

            {/* Other Profiles */}
            <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="cp-about-card-head">
                <legend className="gplus-label">Other Profiles</legend>
                <button
                  type="button"
                  className="cp-tiny-btn"
                  onClick={() => setEditOtherProfiles((prev) => [...prev, { label: '', url: '' }])}
                >
                  <Plus size={13} aria-hidden="true" /> Add link
                </button>
              </div>
              {editOtherProfiles.map((l, idx) => (
                <div key={idx} className="cp-dynamic-row" style={{ gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.3fr) auto' }}>
                  <div className="gplus-field">
                    <label htmlFor={`other-label-${idx}`} className="gplus-hint">Profile label</label>
                    <input
                      id={`other-label-${idx}`}
                      type="text"
                      className="gplus-input"
                      value={l.label}
                      onChange={(e) =>
                        setEditOtherProfiles((prev) => prev.map((item, i) => (i === idx ? { ...item, label: e.target.value } : item)))
                      }
                    />
                  </div>
                  <div className="gplus-field">
                    <label htmlFor={`other-url-${idx}`} className="gplus-hint">URL</label>
                    <input
                      id={`other-url-${idx}`}
                      type="url"
                      className="gplus-input"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      value={l.url}
                      onChange={(e) =>
                        setEditOtherProfiles((prev) => prev.map((item, i) => (i === idx ? { ...item, url: e.target.value } : item)))
                      }
                    />
                  </div>
                  <button
                    type="button"
                    className="gplus-btn gplus-btn--ghost"
                    aria-label={`Remove other profile link ${idx + 1}`}
                    onClick={() => setEditOtherProfiles((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </fieldset>
          </div>

          <footer className="cp-dialog-footer">
            <button
              type="button"
              className="gplus-btn"
              onClick={() => editDialogRef.current?.close()}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="gplus-btn gplus-btn--primary"
              disabled={saving || uploadingField !== null}
            >
              {saving ? 'Saving…' : 'Save profile'}
            </button>
          </footer>
        </form>
      </dialog>

      {/* Photo Lightbox Dialog */}
      <dialog
        ref={photoDialogRef}
        className="cp-dialog cp-dialog--wide"
        aria-labelledby="profile-photo-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          if (photoDialogRef.current) photoDialogRef.current.returnValue = '';
          setLightboxPhoto(null);
        }}
      >
        {lightboxPhoto && (
          <>
            <header className="cp-dialog-header">
              <h1 id="profile-photo-title" className="cp-dialog-title">
                {lightboxPhoto.albumName}
              </h1>
              <button
                type="button"
                className="cp-dialog-close"
                aria-label="Close photo preview"
                onClick={() => photoDialogRef.current?.close()}
              >
                <X size={20} aria-hidden="true" />
              </button>
            </header>
            <div className="cp-dialog-body">
              <img
                src={lightboxPhoto.dataUrl}
                alt={lightboxPhoto.caption || lightboxPhoto.albumName}
                style={{ inlineSize: '100%', maxBlockSize: '60dvh', objectFit: 'contain', borderRadius: 4, background: '#111' }}
              />
              <p style={{ margin: 0 }}>{lightboxPhoto.caption || 'No caption'}</p>
            </div>
            <footer className="cp-dialog-footer">
              <button
                type="button"
                className="gplus-btn gplus-btn--primary"
                onClick={() => photoDialogRef.current?.close()}
              >
                Close
              </button>
            </footer>
          </>
        )}
      </dialog>
    </section>
  );
}
