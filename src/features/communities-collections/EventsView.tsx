import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  query,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  ArrowLeft,
  Calendar,
  CalendarPlus,
  Camera,
  ChevronLeft,
  ChevronRight,
  Globe,
  Lock,
  MapPin,
  Pause,
  PenSquare,
  Play,
  Plus,
  Radio,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { useGPlus } from '../../App';
import { db, formatActionError, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { EventRecord, PartyPhoto } from '../../types/gplus';
import { MiniPostCard } from './MiniPostCard';
import {
  downloadIcsFile,
  EVENT_THEMES,
  formatEventRange,
  formatRelativeTime,
  handleTablistKeyDown,
  normalizeDoc,
  parseCommaList,
  resolveEventThemeClass,
  resolveMemberProfile,
  sanitizeImageUrl,
  useDialogLightDismiss,
} from './utils';

type EventFilter = 'all' | 'upcoming' | 'going' | 'party' | 'past';
type RsvpStatus = 'going' | 'maybe' | 'no';

function mergeEvents(publicList: EventRecord[], extraMaps: Map<string, EventRecord>[]): EventRecord[] {
  const merged = new Map<string, EventRecord>();
  publicList.forEach((ev) => merged.set(ev.id, ev));
  extraMaps.forEach((m) => m.forEach((v, k) => merged.set(k, v)));
  return Array.from(merged.values()).sort((a, b) =>
    String(a.startTime || '').localeCompare(String(b.startTime || ''))
  );
}

function toLocalDateTimeInput(offsetHours: number): string {
  const d = new Date(Date.now() + offsetHours * 3600 * 1000);
  d.setMinutes(0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
}

function getMonthDay(iso: string): { month: string; day: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { month: 'TBD', day: '—' };
  return {
    month: d.toLocaleDateString(undefined, { month: 'short' }),
    day: String(d.getDate()),
  };
}

export function EventsView() {
  const ctx = useGPlus();
  const [ownedMap, setOwnedMap] = useState<Map<string, EventRecord>>(() => new Map());
  const [goingMap, setGoingMap] = useState<Map<string, EventRecord>>(() => new Map());
  const [maybeMap, setMaybeMap] = useState<Map<string, EventRecord>>(() => new Map());
  const [filter, setFilter] = useState<EventFilter>('all');
  const [createOpen, setCreateOpen] = useState(false);

  // ACL-safe listeners for user's private/RSVP'd events
  useEffect(() => {
    if (!ctx.user) {
      setOwnedMap(new Map());
      setGoingMap(new Map());
      setMaybeMap(new Map());
      return;
    }
    const uid = ctx.user.uid;
    const unsubs: Unsubscribe[] = [];
    const onErr = (err: unknown, path: string) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch {
        // Structured error logged
      }
    };

    unsubs.push(
      onSnapshot(
        query(collection(db, 'events'), where('ownerId', '==', uid)),
        (snap) => {
          const next = new Map<string, EventRecord>();
          snap.docs.forEach((d) => next.set(d.id, normalizeDoc<EventRecord>(d.id, d.data())));
          setOwnedMap(next);
        },
        (err) => onErr(err, `events?ownerId=${uid}`)
      )
    );
    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'events'),
          where('goingIds', 'array-contains', uid),
          where('invitedEmails', '==', [])
        ),
        (snap) => {
          const next = new Map<string, EventRecord>();
          snap.docs.forEach((d) => next.set(d.id, normalizeDoc<EventRecord>(d.id, d.data())));
          setGoingMap(next);
        },
        (err) => onErr(err, `events?goingIds=${uid}`)
      )
    );
    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'events'),
          where('maybeIds', 'array-contains', uid),
          where('invitedEmails', '==', [])
        ),
        (snap) => {
          const next = new Map<string, EventRecord>();
          snap.docs.forEach((d) => next.set(d.id, normalizeDoc<EventRecord>(d.id, d.data())));
          setMaybeMap(next);
        },
        (err) => onErr(err, `events?maybeIds=${uid}`)
      )
    );

    return () => unsubs.forEach((u) => u());
  }, [ctx.user]);

  const allEvents = useMemo(
    () => mergeEvents(ctx.events, [ownedMap, goingMap, maybeMap]),
    [ctx.events, ownedMap, goingMap, maybeMap]
  );

  const activeEventId = ctx.route.param;
  const activeEvent = useMemo(
    () => (activeEventId ? allEvents.find((ev) => ev.id === activeEventId) ?? null : null),
    [allEvents, activeEventId]
  );

  const handleRsvp = async (ev: EventRecord, choice: RsvpStatus) => {
    const signedIn = await ctx.ensureSignedIn();
    if (!signedIn) return;
    const uid = signedIn.uid;

    const cleanGoing = (ev.goingIds || []).filter((id) => id !== uid);
    const cleanMaybe = (ev.maybeIds || []).filter((id) => id !== uid);
    const cleanNo = (ev.noIds || []).filter((id) => id !== uid);

    const alreadySelected =
      (choice === 'going' && (ev.goingIds || []).includes(uid)) ||
      (choice === 'maybe' && (ev.maybeIds || []).includes(uid)) ||
      (choice === 'no' && (ev.noIds || []).includes(uid));

    const nextGoing = choice === 'going' && !alreadySelected ? [...cleanGoing, uid] : cleanGoing;
    const nextMaybe = choice === 'maybe' && !alreadySelected ? [...cleanMaybe, uid] : cleanMaybe;
    const nextNo = choice === 'no' && !alreadySelected ? [...cleanNo, uid] : cleanNo;

    try {
      await updateDoc(doc(db, 'events', ev.id), {
        goingIds: nextGoing,
        maybeIds: nextMaybe,
        noIds: nextNo,
        updatedAt: new Date().toISOString(),
      });
      if (alreadySelected) {
        ctx.showToast(`Cleared your RSVP for ${ev.title}.`);
      } else {
        const label = choice === 'going' ? 'Going' : choice === 'maybe' ? 'Maybe' : 'No';
        ctx.showToast(`RSVP updated: ${label} for ${ev.title}.`);
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `events/${ev.id}`);
      } catch {
        ctx.showError(formatActionError('Could not update your RSVP right now.', err));
      }
    }
  };

  if (activeEventId) {
    return <EventDetail eventRecord={activeEvent} onRsvp={handleRsvp} />;
  }

  const nowMs = Date.now();
  const filtered = allEvents.filter((ev) => {
    const endMs = Date.parse(ev.endTime || ev.startTime);
    const isPast = !Number.isNaN(endMs) && endMs < nowMs;
    if (filter === 'upcoming' && isPast) return false;
    if (filter === 'past' && !isPast) return false;
    if (filter === 'party' && !ev.partyModeActive) return false;
    if (filter === 'going') {
      const uid = ctx.user?.uid ?? '';
      if (!uid || !(ev.goingIds || []).includes(uid)) return false;
    }
    return true;
  });

  const tabs: { id: EventFilter; label: string }[] = [
    { id: 'all', label: 'All Events' },
    { id: 'upcoming', label: 'Upcoming' },
    { id: 'going', label: 'Going' },
    { id: 'party', label: 'Party Mode Live' },
    { id: 'past', label: 'Past' },
  ];

  return (
    <section className="cc-page">
      <div className="cc-page-header">
        <div className="cc-page-header-copy">
          <h1 id="main-heading" tabIndex={-1} className="gplus-main-heading" style={{ marginBottom: 0 }}>
            Events
          </h1>
          <p className="cc-page-subtitle">
            Animated invitations, instant RSVPs, calendar invites, and real-time Party Mode photo rolls.
          </p>
        </div>
        <div className="cc-page-actions">
          <button
            type="button"
            className="gplus-btn gplus-btn--primary"
            onClick={async () => {
              const u = await ctx.ensureSignedIn();
              if (u) setCreateOpen(true);
            }}
          >
            <Plus size={16} aria-hidden="true" />
            <span>Create Event</span>
          </button>
        </div>
      </div>

      <div
        className="gplus-tablist"
        aria-label="Filter events"
        onKeyDown={handleTablistKeyDown}
        {...({ focusgroup: 'tablist nomemory' } as Record<string, string>)}
      >
        {tabs.map((tab) => {
          const active = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              className="gplus-tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              onClick={() => setFilter(tab.id)}
              {...(active ? ({ focusgroupstart: '' } as Record<string, string>) : {})}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {ctx.feedLoading && filtered.length === 0 ? (
        <div className="gplus-empty-state">Loading events...</div>
      ) : filtered.length === 0 ? (
        <div className="gplus-empty-state">
          {filter === 'going' && !ctx.user
            ? 'Sign in to see the events you are attending.'
            : 'No events match this filter right now.'}
        </div>
      ) : (
        <div className="cc-card-grid">
          {filtered.map((ev) => {
            const uid = ctx.user?.uid ?? '';
            const rsvp: RsvpStatus | null = uid
              ? (ev.goingIds || []).includes(uid)
                ? 'going'
                : (ev.maybeIds || []).includes(uid)
                  ? 'maybe'
                  : (ev.noIds || []).includes(uid)
                    ? 'no'
                    : null
              : null;
            const themeClass = resolveEventThemeClass(ev.theme);
            const coverSrc = sanitizeImageUrl(ev.coverURL);
            const { month, day } = getMonthDay(ev.startTime);
            const href = `/events/${ev.id}`;
            return (
              <article key={ev.id} className="cc-entity-card">
                <div className={`cc-event-banner cc-event-banner--card ${themeClass}`}>
                  {coverSrc && <img src={coverSrc} alt="" className="cc-event-banner-img" loading="lazy" />}
                  <div className="cc-event-scrim" aria-hidden="true" />
                  <div className="cc-event-date-badge" aria-hidden="true">
                    <span className="cc-event-date-month">{month}</span>
                    <span className="cc-event-date-day">{day}</span>
                  </div>
                  <div style={{ position: 'absolute', insetBlockStart: 10, insetInlineEnd: 10, display: 'flex', gap: 6 }}>
                    {ev.partyModeActive && (
                      <span className="gplus-pill gplus-pill--live">
                        <span className="cc-party-live-dot" aria-hidden="true" />
                        Party Mode
                      </span>
                    )}
                    {!ev.isPublic && (
                      <span className="gplus-pill" style={{ background: 'rgba(0,0,0,0.65)', color: '#fff', borderColor: 'transparent' }}>
                        <Lock size={11} aria-hidden="true" /> Private
                      </span>
                    )}
                  </div>
                  <h2 style={{ margin: 0, fontSize: '1.12rem', lineHeight: 1.25 }}>
                    <a
                      href={href}
                      className="cc-card-link"
                      style={{ color: '#ffffff' }}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                        e.preventDefault();
                        ctx.navigate(href);
                      }}
                    >
                      {ev.title}
                    </a>
                  </h2>
                </div>
                <div className="cc-card-body-pad">
                  <div className="cc-muted" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Calendar size={13} aria-hidden="true" />
                    <span>{formatEventRange(ev.startTime, ev.endTime)}</span>
                  </div>
                  {ev.locationName && (
                    <div className="cc-muted" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <MapPin size={13} aria-hidden="true" />
                      <span>{ev.locationName}</span>
                    </div>
                  )}
                  <p className="gplus-card-body gplus-clamp-3" style={{ fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
                    {ev.description}
                  </p>
                </div>
                <div className="cc-card-footer-pad">
                  <span className="cc-muted">
                    <Users size={13} aria-hidden="true" style={{ display: 'inline', verticalAlign: 'text-bottom', marginInlineEnd: 4 }} />
                    {(ev.goingIds || []).length} going · {(ev.partyPhotos || []).length} photos
                  </span>
                  <div className="cc-rsvp-group" role="group" aria-label={`RSVP for ${ev.title}`}>
                    <button
                      type="button"
                      className="gplus-btn cc-rsvp-btn"
                      data-rsvp="going"
                      aria-pressed={rsvp === 'going'}
                      style={{ minBlockSize: 30, paddingInline: 9, fontSize: '0.78rem' }}
                      onClick={() => void handleRsvp(ev, 'going')}
                    >
                      Going
                    </button>
                    <button
                      type="button"
                      className="gplus-btn cc-rsvp-btn"
                      data-rsvp="maybe"
                      aria-pressed={rsvp === 'maybe'}
                      style={{ minBlockSize: 30, paddingInline: 9, fontSize: '0.78rem' }}
                      onClick={() => void handleRsvp(ev, 'maybe')}
                    >
                      Maybe
                    </button>
                    <button
                      type="button"
                      className="gplus-btn cc-rsvp-btn"
                      data-rsvp="no"
                      aria-pressed={rsvp === 'no'}
                      style={{ minBlockSize: 30, paddingInline: 9, fontSize: '0.78rem' }}
                      onClick={() => void handleRsvp(ev, 'no')}
                    >
                      No
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <CreateEventDialog open={createOpen} onClose={() => setCreateOpen(false)} />
    </section>
  );
}

interface EventDetailProps {
  eventRecord: EventRecord | null;
  onRsvp: (ev: EventRecord, choice: RsvpStatus) => Promise<void>;
}

function EventDetail({ eventRecord, onRsvp }: EventDetailProps) {
  const ctx = useGPlus();
  const [caption, setCaption] = useState('');
  const [uploading, setUploading] = useState(false);
  const [slideshowOpen, setSlideshowOpen] = useState(false);
  const [slideIndex, setSlideIndex] = useState(0);
  const [quickText, setQuickText] = useState('');
  const [postingQuick, setPostingQuick] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!eventRecord) {
    return (
      <section className="cc-page">
        <a
          href="/events"
          className="cc-back-link"
          onClick={(e) => {
            e.preventDefault();
            ctx.navigate('/events');
          }}
        >
          <ArrowLeft size={16} aria-hidden="true" />
          Back to Events
        </a>
        <h1 id="main-heading" tabIndex={-1} className="gplus-main-heading">
          Event not found
        </h1>
        <div className="gplus-empty-state">
          {ctx.feedLoading ? 'Loading event...' : 'This event may be private or no longer available.'}
        </div>
      </section>
    );
  }

  const uid = ctx.user?.uid ?? '';
  const isOwner = Boolean(uid && eventRecord.ownerId === uid);
  const goingIds = Array.isArray(eventRecord.goingIds) ? eventRecord.goingIds : [];
  const maybeIds = Array.isArray(eventRecord.maybeIds) ? eventRecord.maybeIds : [];
  const noIds = Array.isArray(eventRecord.noIds) ? eventRecord.noIds : [];
  const partyPhotos = Array.isArray(eventRecord.partyPhotos) ? eventRecord.partyPhotos : [];
  const rsvp: RsvpStatus | null = uid
    ? goingIds.includes(uid)
      ? 'going'
      : maybeIds.includes(uid)
        ? 'maybe'
        : noIds.includes(uid)
          ? 'no'
          : null
    : null;

  const themeClass = resolveEventThemeClass(eventRecord.theme);
  const coverSrc = sanitizeImageUrl(eventRecord.coverURL);
  const eventPosts = ctx.posts
    .filter((p) => p.eventId === eventRecord.id)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  const handleTogglePartyMode = async () => {
    const signedIn = await ctx.ensureSignedIn();
    if (!signedIn) return;
    if (!isOwner) {
      ctx.showToast('Only the event host can toggle Party Mode.');
      return;
    }
    try {
      const next = !eventRecord.partyModeActive;
      await updateDoc(doc(db, 'events', eventRecord.id), {
        partyModeActive: next,
        updatedAt: new Date().toISOString(),
      });
      ctx.showToast(next ? 'Party Mode is now live!' : 'Party Mode paused.');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `events/${eventRecord.id}`);
      } catch {
        ctx.showError(formatActionError('Could not update Party Mode status.', err));
      }
    }
  };

  const handlePartyPhotoUpload = async (file: File | null) => {
    if (!file) return;
    if (!eventRecord.partyModeActive && !isOwner) {
      ctx.showError('Party Mode is currently paused for this event.');
      return;
    }
    if (partyPhotos.length >= 8) {
      ctx.showToast('Party Mode photo roll is full (8 photos max).');
      return;
    }
    const signedIn = await ctx.ensureSignedIn();
    if (!signedIn) return;

    setUploading(true);
    let dataUrl = '';
    try {
      const { uploadOrInlineImage } = await import('../../lib/mediaUpload');
      const uploaded = await uploadOrInlineImage(file, {
        maxEdge: 1600,
        maxInlineBytes: 110_000,
      });
      dataUrl = uploaded.url;
    } catch (err) {
      ctx.showError(err instanceof Error ? err.message : 'Could not process the selected photo.');
      setUploading(false);
      return;
    }

    const now = new Date().toISOString();
    const photoCaption = (caption.trim() || file.name.replace(/\.[^.]+$/, '')).slice(0, 240);
    const uploaderName = (signedIn.displayName || 'Guest').slice(0, 100);

    const newPhoto: PartyPhoto = {
      id: `pp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      url: dataUrl,
      caption: photoCaption,
      uploaderId: signedIn.uid,
      uploaderName,
      createdAt: now,
    };

    const nextPartyPhotos = [...partyPhotos, newPhoto];
    try {
      await updateDoc(doc(db, 'events', eventRecord.id), {
        partyPhotos: nextPartyPhotos,
        updatedAt: now,
      });
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `events/${eventRecord.id}`);
      } catch {
        ctx.showError(formatActionError('Could not save your photo to this event.', err));
      }
      setUploading(false);
      return;
    }

    try {
      await addDoc(collection(db, 'photos'), {
        ownerId: signedIn.uid,
        ownerName: uploaderName,
        albumName: eventRecord.title.slice(0, 120),
        caption: photoCaption,
        dataUrl,
        originalFilter: 'none',
        enhancements: { filter: 'none' },
        isAutoAwesome: false,
        eventId: eventRecord.id,
        isPublic: eventRecord.isPublic,
        plusOneBy: [],
        plusOneCount: 0,
        createdAt: now,
      });
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, 'photos');
      } catch {
        ctx.showError(formatActionError('Photo added to the event, though saving to your albums failed.', err));
      }
    }

    setCaption('');
    if (fileInputRef.current) fileInputRef.current.value = '';
    setSlideIndex(nextPartyPhotos.length - 1);
    ctx.showToast('Photo added to the Party Mode roll!');
    setUploading(false);
  };

  const handleQuickEventPost = async (e: FormEvent) => {
    e.preventDefault();
    const content = quickText.trim().slice(0, 10000);
    if (!content) return;
    const signedIn = await ctx.ensureSignedIn();
    if (!signedIn) return;
    setPostingQuick(true);
    try {
      const now = new Date().toISOString();
      const hashtags = Array.from(content.matchAll(/#([A-Za-z0-9_]+)/g))
        .map((m) => m[1].toLowerCase())
        .slice(0, 15);
      const locObj = eventRecord.locationName
        ? {
            name: eventRecord.locationName.slice(0, 200),
            ...(eventRecord.locationAddress ? { address: eventRecord.locationAddress.slice(0, 400) } : {}),
          }
        : null;
      await addDoc(collection(db, 'posts'), {
        authorId: signedIn.uid,
        authorName: (signedIn.displayName || 'Google+ User').trim().slice(0, 100) || 'Google+ User',
        authorAvatar: sanitizeImageUrl(signedIn.photoURL || '') || '',
        authorVerified: false,
        content,
        mediaUrls: [],
        mediaType: 'none',
        linkPreview: null,
        poll: null,
        location: locObj,
        hashtags,
        mentionedUserIds: [],
        visibility: eventRecord.isPublic ? 'public' : 'circles',
        circleIds: [],
        allowedUserIds: eventRecord.isPublic
          ? []
          : Array.from(new Set([eventRecord.ownerId, ...goingIds, ...maybeIds, signedIn.uid])).slice(0, 1000),
        eventId: eventRecord.id,
        plusOneBy: [],
        plusOneCount: 0,
        commentsCount: 0,
        reshareCount: 0,
        commentsLocked: false,
        resharesDisabled: false,
        isPinned: false,
        language: 'en',
        createdAt: now,
        updatedAt: now,
      });
      setQuickText('');
      ctx.showToast('Posted event update.');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, 'posts');
      } catch {
        ctx.showError(formatActionError('Could not publish event update.', err));
      }
    } finally {
      setPostingQuick(false);
    }
  };

  const openSlideshowAt = (idx: number) => {
    setSlideIndex(Math.max(0, Math.min(idx, Math.max(0, partyPhotos.length - 1))));
    setSlideshowOpen(true);
  };

  return (
    <section className="cc-page">
      <a
        href="/events"
        className="cc-back-link"
        onClick={(e) => {
          e.preventDefault();
          ctx.navigate('/events');
        }}
      >
        <ArrowLeft size={16} aria-hidden="true" />
        Back to Events
      </a>

      <div className="cc-hero">
        <div className={`cc-event-banner cc-event-banner--hero ${themeClass}`}>
          {coverSrc && <img src={coverSrc} alt="" className="cc-event-banner-img" fetchPriority="high" />}
          <div className="cc-event-scrim" aria-hidden="true" />
          <div className="gplus-pill-row" style={{ marginBlockEnd: 10 }}>
            <span className="gplus-pill" style={{ background: 'rgba(0,0,0,0.55)', color: '#fff', borderColor: 'rgba(255,255,255,0.28)' }}>
              {eventRecord.isPublic ? (
                <>
                  <Globe size={12} aria-hidden="true" /> Public Event
                </>
              ) : (
                <>
                  <Lock size={12} aria-hidden="true" /> Private Invite
                </>
              )}
            </span>
            {eventRecord.partyModeActive && (
              <span className="gplus-pill gplus-pill--live">
                <span className="cc-party-live-dot" aria-hidden="true" />
                Party Mode Live
              </span>
            )}
          </div>
          <h1 id="main-heading" tabIndex={-1} className="cc-hero-title">
            {eventRecord.title}
          </h1>
          <p className="cc-hero-tagline">
            Hosted by {eventRecord.ownerName} · {formatEventRange(eventRecord.startTime, eventRecord.endTime)}
          </p>
        </div>

        <div className="cc-hero-bar">
          <div className="cc-rsvp-group" role="group" aria-label="Your RSVP response">
            <span className="cc-muted" style={{ alignSelf: 'center', marginInlineEnd: 4 }}>
              Are you going?
            </span>
            <button
              type="button"
              className="gplus-btn cc-rsvp-btn"
              data-rsvp="going"
              aria-pressed={rsvp === 'going'}
              onClick={() => void onRsvp(eventRecord, 'going')}
            >
              Going ({goingIds.length})
            </button>
            <button
              type="button"
              className="gplus-btn cc-rsvp-btn"
              data-rsvp="maybe"
              aria-pressed={rsvp === 'maybe'}
              onClick={() => void onRsvp(eventRecord, 'maybe')}
            >
              Maybe ({maybeIds.length})
            </button>
            <button
              type="button"
              className="gplus-btn cc-rsvp-btn"
              data-rsvp="no"
              aria-pressed={rsvp === 'no'}
              onClick={() => void onRsvp(eventRecord, 'no')}
            >
              No ({noIds.length})
            </button>
          </div>

          <div className="cc-page-actions">
            <button
              type="button"
              className="gplus-btn"
              onClick={() => {
                downloadIcsFile(eventRecord, isOwner);
                ctx.showToast('Calendar invite (.ics) downloaded.');
              }}
            >
              <CalendarPlus size={15} aria-hidden="true" />
              <span>Download .ics Invite</span>
            </button>
            <button
              type="button"
              className="gplus-btn gplus-btn--primary"
              onClick={() =>
                ctx.openComposer({
                  defaultVisibility: eventRecord.isPublic ? 'public' : 'circles',
                  defaultEventId: eventRecord.id,
                  prefillText: `Looking forward to ${eventRecord.title}!`,
                })
              }
            >
              <PenSquare size={15} aria-hidden="true" />
              <span>Share Update</span>
            </button>
          </div>
        </div>
      </div>

      <div className="cc-event-detail-grid">
        <div className="cc-section" style={{ minInlineSize: 0 }}>
          {/* Real-Time Party Mode Roll */}
          <section className="cc-party-panel" aria-labelledby="party-mode-heading">
            <div className="cc-section-head">
              <h2 id="party-mode-heading" className="cc-section-title">
                <Camera size={18} aria-hidden="true" style={{ color: '#dd4b39' }} />
                Party Mode Photo Roll ({partyPhotos.length})
              </h2>
              <div className="cc-page-actions">
                {isOwner && (
                  <button
                    type="button"
                    className={`gplus-btn${eventRecord.partyModeActive ? ' gplus-btn--green' : ''}`}
                    aria-pressed={eventRecord.partyModeActive}
                    onClick={() => void handleTogglePartyMode()}
                  >
                    <Radio size={14} aria-hidden="true" />
                    <span>{eventRecord.partyModeActive ? 'Party Mode ON' : 'Turn On Party Mode'}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="gplus-btn gplus-btn--blue"
                  disabled={partyPhotos.length === 0}
                  onClick={() => openSlideshowAt(0)}
                >
                  <Play size={14} aria-hidden="true" />
                  <span>Fullscreen Slideshow</span>
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
              <div className="gplus-field" style={{ flex: '1 1 200px' }}>
                <label htmlFor="party-photo-caption" className="gplus-label">
                  Photo caption (optional)
                </label>
                <input
                  id="party-photo-caption"
                  type="text"
                  className="gplus-input"
                  maxLength={240}
                  placeholder="Moment from the event..."
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  style={{ minBlockSize: 38 }}
                />
              </div>
              <div>
                <input
                  ref={fileInputRef}
                  id="party-photo-file"
                  type="file"
                  accept="image/*"
                  tabIndex={-1}
                  aria-hidden="true"
                  className="visually-hidden"
                  onChange={(e) => void handlePartyPhotoUpload(e.target.files?.[0] ?? null)}
                />
                <button
                  type="button"
                  className="gplus-btn gplus-btn--primary"
                  disabled={uploading || partyPhotos.length >= 8 || (!eventRecord.partyModeActive && !isOwner)}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload size={15} aria-hidden="true" />
                  <span>
                    {uploading
                      ? 'Uploading...'
                      : partyPhotos.length >= 8
                        ? 'Roll Full (8/8)'
                        : !eventRecord.partyModeActive && !isOwner
                          ? 'Party Mode Paused'
                          : 'Upload Party Photo'}
                  </span>
                </button>
              </div>
            </div>

            {partyPhotos.length === 0 ? (
              <div className="gplus-empty-state">
                No Party Mode photos yet. Upload the first snapshot to kick off the live slideshow!
              </div>
            ) : (
              <div className="cc-party-ticker" aria-label="Instant photo ticker">
                {partyPhotos.map((ph, idx) => (
                  <button
                    key={ph.id}
                    type="button"
                    className="cc-ticker-btn"
                    aria-label={`Open photo ${idx + 1} by ${ph.uploaderName}: ${ph.caption}`}
                    onClick={() => openSlideshowAt(idx)}
                  >
                    <img src={sanitizeImageUrl(ph.url)} alt={ph.caption} loading="lazy" />
                    <span className="cc-ticker-caption">
                      {ph.caption || ph.uploaderName}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Event-scoped Posts */}
          <section className="cc-section" aria-labelledby="event-posts-heading">
            <h2 id="event-posts-heading" className="cc-section-title">
              Event Updates ({eventPosts.length})
            </h2>
            <form className="cc-quick-post" onSubmit={(e) => void handleQuickEventPost(e)}>
              <label htmlFor="event-quick-post" className="gplus-label">
                Say something about {eventRecord.title}
              </label>
              <textarea
                id="event-quick-post"
                className="gplus-textarea"
                placeholder="Share directions, carpool notes, or hype for the event..."
                value={quickText}
                onChange={(e) => setQuickText(e.target.value)}
                style={{ minBlockSize: 68 }}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button
                  type="submit"
                  className="gplus-btn gplus-btn--primary"
                  disabled={postingQuick || !quickText.trim()}
                >
                  {postingQuick ? 'Posting...' : 'Post Update'}
                </button>
              </div>
            </form>

            {eventPosts.length === 0 ? (
              <div className="gplus-empty-state">No event posts yet. Share an update above!</div>
            ) : (
              <div className="cc-feed-stack">
                {eventPosts.map((post) => (
                  <MiniPostCard key={post.id} post={post} />
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Details & Guest List Sidebar */}
        <aside className="cc-event-side-card" aria-label="Event details and guest list">
          <div>
            <h2 className="cc-section-title" style={{ fontSize: '0.98rem', marginBottom: 6 }}>
              Details
            </h2>
            <p className="cc-muted" style={{ margin: '0 0 10px', lineHeight: 1.5 }}>
              {eventRecord.description || 'No additional description provided.'}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: '0.86rem' }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                <Calendar size={15} aria-hidden="true" style={{ marginTop: 2, flexShrink: 0, color: 'var(--gplus-red)' }} />
                <span>{formatEventRange(eventRecord.startTime, eventRecord.endTime)}</span>
              </div>
              {eventRecord.locationName && (
                <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                  <MapPin size={15} aria-hidden="true" style={{ marginTop: 2, flexShrink: 0, color: 'var(--gplus-red)' }} />
                  <div>
                    <strong>{eventRecord.locationName}</strong>
                    {eventRecord.locationAddress && (
                      <div className="cc-muted">{eventRecord.locationAddress}</div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          <GuestGroup label="Going" uids={goingIds} />
          <GuestGroup label="Maybe" uids={maybeIds} />
          <GuestGroup label="Not Going" uids={noIds} />

          {Array.isArray(eventRecord.invitedEmails) && eventRecord.invitedEmails.length > 0 && (
            <div style={{ borderBlockStart: '1px solid var(--border-subtle)', paddingBlockStart: 10 }}>
              <h3 style={{ margin: '0 0 4px', fontSize: '0.86rem', color: 'var(--text-primary)' }}>
                Invited ({eventRecord.invitedEmails.length})
              </h3>
              {isOwner ? (
                <ul className="cc-muted" style={{ margin: 0, paddingInlineStart: 18 }}>
                  {eventRecord.invitedEmails.map((email) => (
                    <li key={email}>{email}</li>
                  ))}
                </ul>
              ) : (
                <p className="cc-muted" style={{ margin: 0 }}>
                  {eventRecord.invitedEmails.length} additional guest{eventRecord.invitedEmails.length === 1 ? '' : 's'} invited by email.
                </p>
              )}
            </div>
          )}
        </aside>
      </div>

      <PartySlideshowDialog
        open={slideshowOpen}
        eventTitle={eventRecord.title}
        photos={partyPhotos}
        initialIndex={slideIndex}
        onClose={() => setSlideshowOpen(false)}
      />
    </section>
  );
}

function GuestGroup({ label, uids }: { label: string; uids: string[] }) {
  const ctx = useGPlus();
  return (
    <div style={{ borderBlockStart: '1px solid var(--border-subtle)', paddingBlockStart: 10 }}>
      <h3 style={{ margin: '0 0 6px', fontSize: '0.86rem', color: 'var(--text-primary)' }}>
        {label} ({uids.length})
      </h3>
      {uids.length === 0 ? (
        <span className="cc-muted">None yet</span>
      ) : (
        <div className="cc-guest-chips">
          {uids.map((id) => {
            const p = resolveMemberProfile(id, ctx.publicUsers, ctx.user);
            const av = sanitizeImageUrl(p.photoURL);
            return (
              <a
                key={id}
                href={`/u/${id}`}
                className="cc-guest-chip"
                onClick={(e) => {
                  e.preventDefault();
                  ctx.navigate(`/u/${id}`);
                }}
              >
                {av ? (
                  <img src={av} alt="" width={22} height={22} className="gplus-avatar gplus-avatar--sm" style={{ inlineSize: 22, blockSize: 22 }} />
                ) : (
                  <span className="gplus-avatar gplus-avatar--sm" style={{ inlineSize: 22, blockSize: 22 }} aria-hidden="true" />
                )}
                <span>{p.displayName}</span>
              </a>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface PartySlideshowDialogProps {
  open: boolean;
  eventTitle: string;
  photos: PartyPhoto[];
  initialIndex: number;
  onClose: () => void;
}

function PartySlideshowDialog({
  open,
  eventTitle,
  photos,
  initialIndex,
  onClose,
}: PartySlideshowDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [index, setIndex] = useState(initialIndex);
  const [playing, setPlaying] = useState(() => {
    if (typeof window === 'undefined') return true;
    return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useDialogLightDismiss(dialogRef, open, onClose);

  useEffect(() => {
    setIndex(initialIndex);
  }, [initialIndex, open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    if (!open || !playing || photos.length <= 1) return;
    const timer = window.setInterval(() => {
      setIndex((prev) => (prev + 1) % photos.length);
    }, 4500);
    return () => window.clearInterval(timer);
  }, [open, playing, photos.length]);

  const safeIdx = photos.length > 0 ? ((index % photos.length) + photos.length) % photos.length : 0;
  const active = photos[safeIdx];

  const handlePrev = () => {
    if (photos.length === 0) return;
    setIndex((prev) => (prev - 1 + photos.length) % photos.length);
  };

  const handleNext = () => {
    if (photos.length === 0) return;
    setIndex((prev) => (prev + 1) % photos.length);
  };

  return (
    <dialog
      ref={dialogRef}
      className="cc-slideshow-dialog"
      aria-labelledby={titleId}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') handlePrev();
        else if (e.key === 'ArrowRight') handleNext();
        else if (e.key === ' ' && e.target === dialogRef.current) {
          e.preventDefault();
          setPlaying((p) => !p);
        }
      }}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="cc-slideshow-header">
        <div>
          <h1 id={titleId} style={{ margin: 0, fontSize: '1.05rem', color: '#ffffff' }}>
            {eventTitle} — Party Mode
          </h1>
          <span style={{ fontSize: '0.8rem', color: '#cccccc' }}>
            {photos.length > 0 ? `Photo ${safeIdx + 1} of ${photos.length}` : 'Waiting for photos'}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="gplus-btn"
            style={{ background: '#262626', color: '#ffffff', borderColor: '#555555' }}
            aria-pressed={playing}
            disabled={photos.length <= 1}
            onClick={() => setPlaying((p) => !p)}
          >
            {playing ? (
              <>
                <Pause size={15} aria-hidden="true" /> Pause
              </>
            ) : (
              <>
                <Play size={15} aria-hidden="true" /> Auto-Play
              </>
            )}
          </button>
          <button
            type="button"
            className="gplus-btn"
            style={{ background: '#262626', color: '#ffffff', borderColor: '#555555' }}
            aria-label="Close Party Mode slideshow"
            onClick={() => dialogRef.current?.close()}
          >
            <X size={16} aria-hidden="true" />
            <span>Close</span>
          </button>
        </div>
      </div>

      <div className="cc-slideshow-stage">
        {active ? (
          <>
            <img
              src={sanitizeImageUrl(active.url)}
              alt={active.caption || `Party photo by ${active.uploaderName}`}
              className="cc-slideshow-img"
            />
            {photos.length > 1 && (
              <>
                <button
                  type="button"
                  className="cc-slideshow-nav-btn cc-slideshow-nav-btn--prev"
                  aria-label="Previous photo"
                  onClick={handlePrev}
                >
                  <ChevronLeft size={22} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="cc-slideshow-nav-btn cc-slideshow-nav-btn--next"
                  aria-label="Next photo"
                  onClick={handleNext}
                >
                  <ChevronRight size={22} aria-hidden="true" />
                </button>
              </>
            )}
          </>
        ) : (
          <p style={{ color: '#bbbbbb' }}>No photos uploaded yet.</p>
        )}
      </div>

      {active && (
        <div className="cc-slideshow-meta">
          <div>
            <strong style={{ fontSize: '0.96rem' }}>{active.caption || 'Event snapshot'}</strong>
            <div style={{ fontSize: '0.8rem', color: '#bbbbbb' }}>
              Shared by {active.uploaderName} · {formatRelativeTime(active.createdAt)}
            </div>
          </div>
          <span className="gplus-pill gplus-pill--live">
            <span className="cc-party-live-dot" aria-hidden="true" />
            {playing && photos.length > 1 ? 'Auto-Advancing' : 'Paused'}
          </span>
        </div>
      )}

      {photos.length > 1 && (
        <div className="cc-slideshow-strip" aria-label="Photo roll thumbnails">
          {photos.map((ph, idx) => (
            <button
              key={ph.id}
              type="button"
              className="cc-strip-thumb"
              aria-current={idx === safeIdx ? 'true' : undefined}
              aria-label={`View photo ${idx + 1} by ${ph.uploaderName}`}
              onClick={() => setIndex(idx)}
            >
              <img src={sanitizeImageUrl(ph.url)} alt="" />
            </button>
          ))}
        </div>
      )}
    </dialog>
  );
}

interface CreateEventDialogProps {
  open: boolean;
  onClose: () => void;
}

function CreateEventDialog({ open, onClose }: CreateEventDialogProps) {
  const ctx = useGPlus();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const titleErrId = useId();
  const dateErrId = useId();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [theme, setTheme] = useState(EVENT_THEMES[0].id);
  const [startLocal, setStartLocal] = useState(() => toLocalDateTimeInput(24));
  const [endLocal, setEndLocal] = useState(() => toLocalDateTimeInput(26));
  const [locationName, setLocationName] = useState('');
  const [locationAddress, setLocationAddress] = useState('');
  const [invitedText, setInvitedText] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [titleError, setTitleError] = useState('');
  const [dateError, setDateError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useDialogLightDismiss(dialogRef, open, onClose);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    const startMs = Date.parse(startLocal);
    const endMs = Date.parse(endLocal);
    let hasErr = false;

    if (trimmedTitle.length < 2) {
      setTitleError('Enter an event title (at least 2 characters).');
      hasErr = true;
    } else {
      setTitleError('');
    }

    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) {
      setDateError('Choose a valid start time and an end time after it.');
      hasErr = true;
    } else {
      setDateError('');
    }
    if (hasErr) return;

    const signedIn = await ctx.ensureSignedIn();
    if (!signedIn) return;

    setSubmitting(true);
    try {
      const typedEmails = parseCommaList(invitedText).filter((em) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em));
      const now = new Date().toISOString();
      const created = await addDoc(collection(db, 'events'), {
        title: trimmedTitle.slice(0, 140),
        description: description.trim().slice(0, 4000),
        theme,
        coverURL: '',
        locationName: locationName.trim().slice(0, 200),
        locationAddress: locationAddress.trim().slice(0, 300),
        startTime: new Date(startMs).toISOString(),
        endTime: new Date(endMs).toISOString(),
        ownerId: signedIn.uid,
        ownerName: signedIn.displayName || 'Google+ User',
        goingIds: [signedIn.uid],
        maybeIds: [],
        noIds: [],
        invitedEmails: [],
        partyModeActive: false,
        partyPhotos: [],
        isPublic,
        createdAt: now,
        updatedAt: now,
      });

      setTitle('');
      setDescription('');
      setLocationName('');
      setLocationAddress('');
      setInvitedText('');
      setIsPublic(true);
      dialogRef.current?.close();
      ctx.showToast(
        typedEmails.length > 0
          ? `Created event "${trimmedTitle}". Email addresses are not stored; share the event link to invite guests.`
          : `Created event "${trimmedTitle}".`
      );
      ctx.navigate(`/events/${created.id}`);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, 'events');
      } catch {
        ctx.showError(formatActionError('Could not create event right now.', err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="cc-dialog"
      style={{ inlineSize: 'min(94dvw, 680px)' }}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="cc-dialog-header">
        <h1 id={titleId} className="cc-dialog-title">
          Create Event
        </h1>
        <button
          type="button"
          className="gplus-btn gplus-btn--ghost"
          aria-label="Close Create Event dialog"
          onClick={() => dialogRef.current?.close()}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <form onSubmit={(e) => void handleSubmit(e)} noValidate>
        <div className="cc-dialog-body">
          <div className="gplus-field">
            <label htmlFor="cc-evt-title" className="gplus-label">
              Event title
            </label>
            <input
              id="cc-evt-title"
              type="text"
              className="gplus-input"
              required
              maxLength={140}
              autoFocus
              aria-invalid={titleError ? 'true' : 'false'}
              aria-describedby={titleError ? titleErrId : undefined}
              placeholder="e.g. Friday Rooftop Photo Walk"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (titleError) setTitleError('');
              }}
            />
            <p id={titleErrId} className="cc-error-slot" data-empty={titleError ? 'false' : 'true'}>
              {titleError || ' '}
            </p>
          </div>

          <fieldset className="cc-fieldset">
            <legend className="cc-legend">Animated invitation theme</legend>
            <div className="cc-theme-grid">
              {EVENT_THEMES.map((opt) => (
                <label key={opt.id} className="cc-theme-choice">
                  <input
                    type="radio"
                    name="evt-theme"
                    className="visually-hidden"
                    checked={theme === opt.id}
                    onChange={() => setTheme(opt.id)}
                  />
                  <span className={`cc-event-banner cc-event-banner--preview ${opt.cssClass}`} aria-hidden="true" />
                  <span className="cc-theme-choice-label">{opt.label}</span>
                  <span className="cc-muted" style={{ fontSize: '0.68rem', textAlign: 'center' }}>
                    {opt.tagline}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="cc-form-row">
            <div className="gplus-field">
              <label htmlFor="cc-evt-start" className="gplus-label">
                Start date &amp; time
              </label>
              <input
                id="cc-evt-start"
                type="datetime-local"
                className="gplus-input"
                required
                aria-invalid={dateError ? 'true' : 'false'}
                aria-describedby={dateError ? dateErrId : undefined}
                value={startLocal}
                onChange={(e) => {
                  setStartLocal(e.target.value);
                  if (dateError) setDateError('');
                }}
              />
            </div>
            <div className="gplus-field">
              <label htmlFor="cc-evt-end" className="gplus-label">
                End date &amp; time
              </label>
              <input
                id="cc-evt-end"
                type="datetime-local"
                className="gplus-input"
                required
                aria-invalid={dateError ? 'true' : 'false'}
                aria-describedby={dateError ? dateErrId : undefined}
                value={endLocal}
                onChange={(e) => {
                  setEndLocal(e.target.value);
                  if (dateError) setDateError('');
                }}
              />
            </div>
          </div>
          <p id={dateErrId} className="cc-error-slot" data-empty={dateError ? 'false' : 'true'}>
            {dateError || ' '}
          </p>

          <div className="cc-form-row">
            <div className="gplus-field">
              <label htmlFor="cc-evt-venue" className="gplus-label">
                Venue name
              </label>
              <input
                id="cc-evt-venue"
                type="text"
                className="gplus-input"
                maxLength={200}
                placeholder="e.g. Shoreline Amphitheatre Overlook"
                value={locationName}
                onChange={(e) => setLocationName(e.target.value)}
              />
            </div>
            <div className="gplus-field">
              <label htmlFor="cc-evt-address" className="gplus-label">
                Address or link
              </label>
              <input
                id="cc-evt-address"
                type="text"
                className="gplus-input"
                maxLength={300}
                placeholder="Mountain View, CA"
                value={locationAddress}
                onChange={(e) => setLocationAddress(e.target.value)}
              />
            </div>
          </div>

          <div className="gplus-field">
            <label htmlFor="cc-evt-desc" className="gplus-label">
              Details &amp; notes
            </label>
            <textarea
              id="cc-evt-desc"
              className="gplus-textarea"
              maxLength={4000}
              placeholder="What should guests bring or know ahead of time?"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="gplus-field">
            <label htmlFor="cc-evt-invites" className="gplus-label">
              Invite by email (optional)
            </label>
            <span className="gplus-hint">Comma-separated email addresses. Only you can see the full list.</span>
            <input
              id="cc-evt-invites"
              type="text"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              className="gplus-input"
              placeholder="alex@example.com, sam@example.com"
              value={invitedText}
              onChange={(e) => setInvitedText(e.target.value)}
            />
          </div>

          <fieldset className="cc-fieldset">
            <legend className="cc-legend">Visibility</legend>
            <div className="cc-radio-row">
              <label className="cc-radio-label">
                <input
                  type="radio"
                  name="evt-visibility"
                  checked={isPublic}
                  onChange={() => setIsPublic(true)}
                />
                <Globe size={15} aria-hidden="true" />
                <span>Public — Anyone can RSVP</span>
              </label>
              <label className="cc-radio-label">
                <input
                  type="radio"
                  name="evt-visibility"
                  checked={!isPublic}
                  onChange={() => setIsPublic(false)}
                />
                <Lock size={15} aria-hidden="true" />
                <span>Private — Invite only</span>
              </label>
            </div>
          </fieldset>
        </div>

        <div className="cc-dialog-footer">
          <button type="button" className="gplus-btn" onClick={() => dialogRef.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="gplus-btn gplus-btn--primary" disabled={submitting}>
            {submitting ? 'Creating...' : 'Create Event'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
