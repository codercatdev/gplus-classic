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
  Check,
  Globe,
  Layers,
  Lock,
  PenSquare,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { useGPlus } from '../../App';
import { db, formatActionError, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { Collection as GPlusCollection } from '../../types/gplus';
import { MiniPostCard } from './MiniPostCard';
import {
  COLLECTION_ACCENT_SWATCHES,
  COVER_GRADIENT_PRESETS,
  formatCount,
  handleTablistKeyDown,
  isValidOptionalUrl,
  makeCoverGradientUri,
  normalizeDoc,
  sanitizeImageUrl,
  useDialogLightDismiss,
} from './utils';

type CollectionFilter = 'all' | 'following' | 'public' | 'private' | 'mine';

function mergeCollections(
  publicList: GPlusCollection[],
  ownedMap: Map<string, GPlusCollection>
): GPlusCollection[] {
  const merged = new Map<string, GPlusCollection>();
  publicList.forEach((c) => merged.set(c.id, c));
  ownedMap.forEach((v, k) => merged.set(k, v));
  return Array.from(merged.values()).sort((a, b) =>
    String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''))
  );
}

export function CollectionsView() {
  const ctx = useGPlus();
  const [ownedMap, setOwnedMap] = useState<Map<string, GPlusCollection>>(() => new Map());
  const [filter, setFilter] = useState<CollectionFilter>('all');
  const [queryText, setQueryText] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  // ACL-safe listener for signed-in user's own (including private) collections
  useEffect(() => {
    if (!ctx.user) {
      setOwnedMap(new Map());
      return;
    }
    const uid = ctx.user.uid;
    const unsub: Unsubscribe = onSnapshot(
      query(collection(db, 'collections'), where('ownerId', '==', uid)),
      (snap) => {
        const next = new Map<string, GPlusCollection>();
        snap.docs.forEach((d) =>
          next.set(d.id, normalizeDoc<GPlusCollection>(d.id, d.data()))
        );
        setOwnedMap(next);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, `collections?ownerId=${uid}`);
        } catch {
          // Structured error logged
        }
      }
    );
    return () => unsub();
  }, [ctx.user]);

  const allCollections = useMemo(
    () => mergeCollections(ctx.collections, ownedMap),
    [ctx.collections, ownedMap]
  );

  const activeCollectionId = ctx.route.param;
  const activeCollection = useMemo(
    () => (activeCollectionId ? allCollections.find((c) => c.id === activeCollectionId) ?? null : null),
    [allCollections, activeCollectionId]
  );

  const handleToggleFollow = async (col: GPlusCollection) => {
    const signedIn = await ctx.ensureSignedIn();
    if (!signedIn) return;
    const uid = signedIn.uid;
    const followers = Array.isArray(col.followerIds) ? col.followerIds : [];
    const following = followers.includes(uid);
    const nextFollowers = following ? followers.filter((id) => id !== uid) : [...followers, uid];
    const baseCount = Number.isFinite(col.followerCount) ? col.followerCount : 0;
    const nextCount = Math.max(0, baseCount + (following ? -1 : 1));

    try {
      await updateDoc(doc(db, 'collections', col.id), {
        followerIds: nextFollowers,
        followerCount: nextCount,
        updatedAt: new Date().toISOString(),
      });
      ctx.showToast(following ? `Unfollowed ${col.name}.` : `Following ${col.name}.`);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `collections/${col.id}`);
      } catch {
        ctx.showError(formatActionError('Could not update follow status. Please try again.', err));
      }
    }
  };

  if (activeCollectionId) {
    return (
      <CollectionDetail
        collectionRecord={activeCollection}
        onToggleFollow={handleToggleFollow}
      />
    );
  }

  const filtered = allCollections.filter((col) => {
    const uid = ctx.user?.uid ?? '';
    if (filter === 'following' && (!uid || !col.followerIds?.includes(uid))) return false;
    if (filter === 'public' && !col.isPublic) return false;
    if (filter === 'private' && col.isPublic) return false;
    if (filter === 'mine' && (!uid || col.ownerId !== uid)) return false;
    const q = queryText.trim().toLowerCase();
    if (!q) return true;
    return (
      col.name.toLowerCase().includes(q) ||
      (col.tagline || '').toLowerCase().includes(q) ||
      (col.ownerName || '').toLowerCase().includes(q)
    );
  });

  const tabs: { id: CollectionFilter; label: string }[] = [
    { id: 'all', label: 'Featured' },
    { id: 'following', label: 'Following' },
    { id: 'public', label: 'Public' },
    { id: 'private', label: 'Private' },
    { id: 'mine', label: 'Yours' },
  ];

  return (
    <section className="cc-page">
      <div className="cc-page-header">
        <div className="cc-page-header-copy">
          <h1 id="main-heading" tabIndex={-1} className="gplus-main-heading" style={{ marginBottom: 0 }}>
            Collections
          </h1>
          <p className="cc-page-subtitle">
            Curated topic boards tinted to match your taste. Follow only the boards you want in your stream.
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
            <span>Create Collection</span>
          </button>
        </div>
      </div>

      <div className="cc-toolbar">
        <div
          className="gplus-tablist"
          aria-label="Filter collections"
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

        <search className="cc-search-box" aria-label="Filter collections by keyword">
          <label htmlFor="collection-filter-search" className="visually-hidden">
            Search collections
          </label>
          <input
            id="collection-filter-search"
            type="search"
            className="gplus-input"
            placeholder="Filter collections..."
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            style={{ minBlockSize: 38 }}
          />
          <Search size={17} aria-hidden="true" className="cc-muted" />
        </search>
      </div>

      {ctx.feedLoading && filtered.length === 0 ? (
        <div className="gplus-empty-state">Loading collections...</div>
      ) : filtered.length === 0 ? (
        <div className="gplus-empty-state">
          {(filter === 'following' || filter === 'mine' || filter === 'private') && !ctx.user
            ? 'Sign in to manage and follow personal Collections.'
            : 'No collections match this filter yet.'}
        </div>
      ) : (
        <div className="cc-card-grid">
          {filtered.map((col) => {
            const uid = ctx.user?.uid ?? '';
            const isFollowing = Boolean(uid && Array.isArray(col.followerIds) && col.followerIds.includes(uid));
            const accent = /^#[0-9a-fA-F]{6}$/.test(col.accentColor) ? col.accentColor : '#3367d6';
            const coverSrc =
              sanitizeImageUrl(col.coverURL) ||
              makeCoverGradientUri(accent, '#263238', '#455a64', col.name);
            const postCount = ctx.posts.filter((p) => p.collectionId === col.id).length;
            const href = `/collections/${col.id}`;
            return (
              <article
                key={col.id}
                className="cc-entity-card"
                style={{ '--collection-accent': accent } as React.CSSProperties}
              >
                <div className="cc-card-cover-wrap">
                  <img src={coverSrc} alt="" className="cc-card-cover" loading="lazy" />
                  <span className="cc-card-cover-badge">
                    {col.isPublic ? (
                      <>
                        <Globe size={11} aria-hidden="true" /> Public
                      </>
                    ) : (
                      <>
                        <Lock size={11} aria-hidden="true" /> Private
                      </>
                    )}
                  </span>
                </div>
                <div
                  className="cc-collection-board-head"
                  style={{
                    backgroundImage: 'linear-gradient(rgba(0,0,0,0.14), rgba(0,0,0,0.14))',
                  }}
                >
                  <h2>
                    <a
                      href={href}
                      className="cc-card-link"
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                        e.preventDefault();
                        ctx.navigate(href);
                      }}
                    >
                      {col.name}
                    </a>
                  </h2>
                  {col.tagline && (
                    <p className="cc-collection-board-tagline gplus-clamp-3">{col.tagline}</p>
                  )}
                </div>
                <div className="cc-card-footer-pad">
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minInlineSize: 0 }}>
                    <a
                      href={`/u/${col.ownerId}`}
                      style={{ fontSize: '0.84rem', fontWeight: 500 }}
                      onClick={(e) => {
                        e.preventDefault();
                        ctx.navigate(`/u/${col.ownerId}`);
                      }}
                    >
                      {col.ownerName || 'Curator'}
                    </a>
                    <span className="cc-muted">
                      {formatCount(col.followerCount || col.followerIds?.length || 0)} followers · {postCount} posts
                    </span>
                  </div>
                  <button
                    type="button"
                    className={`gplus-btn cc-follow-btn${isFollowing ? '' : ' gplus-btn--green'}`}
                    aria-pressed={isFollowing}
                    aria-label={`${isFollowing ? 'Unfollow' : 'Follow'} ${col.name}`}
                    onClick={() => void handleToggleFollow(col)}
                  >
                    {isFollowing && <Check size={14} aria-hidden="true" />}
                    <span>{isFollowing ? 'Following' : 'Follow'}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <CreateCollectionDialog open={createOpen} onClose={() => setCreateOpen(false)} />
    </section>
  );
}

interface CollectionDetailProps {
  collectionRecord: GPlusCollection | null;
  onToggleFollow: (col: GPlusCollection) => Promise<void>;
}

function CollectionDetail({ collectionRecord, onToggleFollow }: CollectionDetailProps) {
  const ctx = useGPlus();
  const [quickText, setQuickText] = useState('');
  const [postingQuick, setPostingQuick] = useState(false);

  if (!collectionRecord) {
    return (
      <section className="cc-page">
        <a
          href="/collections"
          className="cc-back-link"
          onClick={(e) => {
            e.preventDefault();
            ctx.navigate('/collections');
          }}
        >
          <ArrowLeft size={16} aria-hidden="true" />
          Back to Collections
        </a>
        <h1 id="main-heading" tabIndex={-1} className="gplus-main-heading">
          Collection not found
        </h1>
        <div className="gplus-empty-state">
          {ctx.feedLoading
            ? 'Loading collection...'
            : 'This collection may be private or no longer available.'}
        </div>
      </section>
    );
  }

  const uid = ctx.user?.uid ?? '';
  const isOwner = Boolean(uid && uid === collectionRecord.ownerId);
  const followers = Array.isArray(collectionRecord.followerIds) ? collectionRecord.followerIds : [];
  const isFollowing = Boolean(uid && followers.includes(uid));
  const accent = /^#[0-9a-fA-F]{6}$/.test(collectionRecord.accentColor)
    ? collectionRecord.accentColor
    : '#3367d6';
  const coverSrc =
    sanitizeImageUrl(collectionRecord.coverURL) ||
    makeCoverGradientUri(accent, '#263238', '#455a64', collectionRecord.name);

  const items = ctx.posts
    .filter((p) => p.collectionId === collectionRecord.id)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  const handleQuickAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    const content = quickText.trim();
    if (!content) return;
    const signedIn = await ctx.ensureSignedIn();
    if (!signedIn) return;
    setPostingQuick(true);
    try {
      const now = new Date().toISOString();
      const safeContent = content.slice(0, 10000);
      const hashtags = Array.from(safeContent.matchAll(/#([A-Za-z0-9_]+)/g))
        .map((m) => m[1].toLowerCase())
        .slice(0, 15);
      const identity = ctx.activeIdentity;
      await addDoc(collection(db, 'posts'), {
        authorId: signedIn.uid,
        authorName: (signedIn.displayName || 'Google+ User').trim().slice(0, 100) || 'Google+ User',
        authorAvatar: sanitizeImageUrl(signedIn.photoURL || '') || '',
        authorVerified: false,
        ...(identity?.type === 'page' && identity.pageId
          ? { asPageId: identity.pageId, asPageName: identity.displayName.slice(0, 100) }
          : {}),
        content: safeContent,
        mediaUrls: [],
        mediaType: 'none',
        linkPreview: null,
        poll: null,
        location: null,
        hashtags,
        mentionedUserIds: [],
        visibility: collectionRecord.isPublic ? 'public' : 'collection',
        circleIds: [],
        allowedUserIds: collectionRecord.isPublic ? [] : [signedIn.uid],
        collectionId: collectionRecord.id,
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
      ctx.showToast(`Added post to ${collectionRecord.name}.`);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, 'posts');
      } catch {
        ctx.showError(formatActionError('Could not add post to this collection.', err));
      }
    } finally {
      setPostingQuick(false);
    }
  };

  return (
    <section
      className="cc-page"
      style={{ '--collection-accent': accent } as React.CSSProperties}
    >
      <a
        href="/collections"
        className="cc-back-link"
        onClick={(e) => {
          e.preventDefault();
          ctx.navigate('/collections');
        }}
      >
        <ArrowLeft size={16} aria-hidden="true" />
        Back to Collections
      </a>

      <div className="cc-hero">
        <div className="cc-hero-banner" style={{ blockSize: 'clamp(140px, 20dvh, 210px)' }}>
          <img src={coverSrc} alt="" fetchPriority="high" />
        </div>
        <div
          className="cc-collection-hero-head"
          style={{
            backgroundImage: 'linear-gradient(rgba(0,0,0,0.16), rgba(0,0,0,0.16))',
          }}
        >
          <div style={{ minInlineSize: 0 }}>
            <h1 id="main-heading" tabIndex={-1} className="cc-hero-title">
              {collectionRecord.name}
            </h1>
            {collectionRecord.tagline && (
              <p className="cc-hero-tagline">{collectionRecord.tagline}</p>
            )}
            <div style={{ marginBlockStart: 10, display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: '0.88rem', opacity: 0.94 }}>
              <span>
                Curated by{' '}
                <a
                  href={`/u/${collectionRecord.ownerId}`}
                  style={{ color: '#ffffff', textDecoration: 'underline' }}
                  onClick={(e) => {
                    e.preventDefault();
                    ctx.navigate(`/u/${collectionRecord.ownerId}`);
                  }}
                >
                  {collectionRecord.ownerName}
                </a>
              </span>
              <span aria-hidden="true">·</span>
              <span>{formatCount(collectionRecord.followerCount || followers.length)} followers</span>
              <span aria-hidden="true">·</span>
              <span>{collectionRecord.isPublic ? 'Public' : 'Private'}</span>
            </div>
          </div>

          <div className="cc-page-actions">
            <button
              type="button"
              className="gplus-btn"
              style={{
                background: isFollowing ? '#ffffff' : 'rgba(0,0,0,0.28)',
                color: isFollowing ? '#212121' : '#ffffff',
                borderColor: '#ffffff',
              }}
              aria-pressed={isFollowing}
              onClick={() => void onToggleFollow(collectionRecord)}
            >
              {isFollowing && <Check size={15} aria-hidden="true" />}
              <span>{isFollowing ? 'Following Collection' : 'Follow Collection'}</span>
            </button>
            {isOwner && (
              <button
                type="button"
                className="gplus-btn"
                style={{ background: '#ffffff', color: '#212121', borderColor: '#ffffff' }}
                onClick={() =>
                  ctx.openComposer({
                    defaultVisibility: 'collection',
                    defaultCollectionId: collectionRecord.id,
                  })
                }
              >
                <PenSquare size={15} aria-hidden="true" />
                <span>Add Post to Collection</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {isOwner && (
        <form className="cc-quick-post" onSubmit={(e) => void handleQuickAdd(e)}>
          <label htmlFor="collection-quick-note" className="gplus-label">
            <Layers size={15} aria-hidden="true" style={{ display: 'inline', verticalAlign: 'text-bottom', marginInlineEnd: 6 }} />
            Pin a new note to {collectionRecord.name}
          </label>
          <textarea
            id="collection-quick-note"
            className="gplus-textarea"
            placeholder="Add an observation, link, or #hashtag to this board..."
            value={quickText}
            onChange={(e) => setQuickText(e.target.value)}
            style={{ minBlockSize: 68 }}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button
              type="button"
              className="gplus-btn"
              onClick={() =>
                ctx.openComposer({
                  defaultVisibility: 'collection',
                  defaultCollectionId: collectionRecord.id,
                })
              }
            >
              Add Media / Link
            </button>
            <button
              type="submit"
              className="gplus-btn gplus-btn--primary"
              disabled={postingQuick || !quickText.trim()}
            >
              {postingQuick ? 'Adding...' : 'Add to Board'}
            </button>
          </div>
        </form>
      )}

      {items.length === 0 ? (
        <div className="gplus-empty-state">
          No curated posts in this Collection yet. Add the first one above!
        </div>
      ) : (
        <div className="cc-collection-grid-feed">
          {items.map((post) => (
            <MiniPostCard key={post.id} post={post} accentColor={accent} />
          ))}
        </div>
      )}
    </section>
  );
}

interface CreateCollectionDialogProps {
  open: boolean;
  onClose: () => void;
}

function CreateCollectionDialog({ open, onClose }: CreateCollectionDialogProps) {
  const ctx = useGPlus();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const nameErrId = useId();
  const urlErrId = useId();

  const [name, setName] = useState('');
  const [tagline, setTagline] = useState('');
  const [accentColor, setAccentColor] = useState(COLLECTION_ACCENT_SWATCHES[1].hex);
  const [coverUrl, setCoverUrl] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [nameError, setNameError] = useState('');
  const [urlError, setUrlError] = useState('');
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
    const trimmedName = name.trim();
    let hasErr = false;
    if (trimmedName.length < 2) {
      setNameError('Enter a collection name (at least 2 characters).');
      hasErr = true;
    } else {
      setNameError('');
    }
    if (!isValidOptionalUrl(coverUrl)) {
      setUrlError('Enter a valid http(s) image URL or leave blank.');
      hasErr = true;
    } else {
      setUrlError('');
    }
    if (hasErr) return;

    const signedIn = await ctx.ensureSignedIn();
    if (!signedIn) return;

    setSubmitting(true);
    try {
      const preset = COVER_GRADIENT_PRESETS.find((g) => g.c2.toLowerCase() === accentColor.toLowerCase());
      const finalCover =
        sanitizeImageUrl(coverUrl) ||
        makeCoverGradientUri(
          accentColor,
          preset?.c1 || '#263238',
          preset?.c3 || '#90a4ae',
          trimmedName
        );
      const now = new Date().toISOString();
      const created = await addDoc(collection(db, 'collections'), {
        name: trimmedName.slice(0, 100),
        tagline: tagline.trim().slice(0, 200),
        coverURL: finalCover,
        accentColor,
        ownerId: signedIn.uid,
        ownerName: signedIn.displayName || 'Google+ User',
        followerIds: [signedIn.uid],
        followerCount: 1,
        isPublic,
        createdAt: now,
        updatedAt: now,
      });
      setName('');
      setTagline('');
      setCoverUrl('');
      setIsPublic(true);
      dialogRef.current?.close();
      ctx.showToast(`Created collection "${trimmedName}".`);
      ctx.navigate(`/collections/${created.id}`);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, 'collections');
      } catch {
        ctx.showError(formatActionError('Could not create collection right now.', err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="cc-dialog"
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="cc-dialog-header">
        <h1 id={titleId} className="cc-dialog-title">
          Create Collection
        </h1>
        <button
          type="button"
          className="gplus-btn gplus-btn--ghost"
          aria-label="Close Create Collection dialog"
          onClick={() => dialogRef.current?.close()}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <form onSubmit={(e) => void handleSubmit(e)} noValidate>
        <div className="cc-dialog-body">
          <div className="gplus-field">
            <label htmlFor="cc-col-name" className="gplus-label">
              Collection name
            </label>
            <input
              id="cc-col-name"
              type="text"
              className="gplus-input"
              required
              maxLength={100}
              autoFocus
              aria-invalid={nameError ? 'true' : 'false'}
              aria-describedby={nameError ? nameErrId : undefined}
              placeholder="e.g. Brutalist Bookshops"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (nameError) setNameError('');
              }}
            />
            <p id={nameErrId} className="cc-error-slot" data-empty={nameError ? 'false' : 'true'}>
              {nameError || ' '}
            </p>
          </div>

          <div className="gplus-field">
            <label htmlFor="cc-col-tagline" className="gplus-label">
              Tagline
            </label>
            <input
              id="cc-col-tagline"
              type="text"
              className="gplus-input"
              maxLength={200}
              placeholder="What brings these posts together?"
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
            />
          </div>

          <fieldset className="cc-fieldset">
            <legend className="cc-legend">Accent header color</legend>
            <div className="cc-color-grid">
              {COLLECTION_ACCENT_SWATCHES.map((swatch) => {
                const selected = accentColor === swatch.hex;
                return (
                  <label key={swatch.hex} className="cc-color-choice">
                    <input
                      type="radio"
                      name="col-accent"
                      className="visually-hidden"
                      checked={selected}
                      onChange={() => setAccentColor(swatch.hex)}
                    />
                    <span className="cc-color-dot" style={{ background: swatch.hex }} aria-hidden="true">
                      {selected ? '✓' : ''}
                    </span>
                    <span>{swatch.label}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div className="gplus-field">
            <label htmlFor="cc-col-cover-url" className="gplus-label">
              Cover photo URL (optional)
            </label>
            <span className="gplus-hint">Leave blank to generate a matching themed banner.</span>
            <input
              id="cc-col-cover-url"
              type="url"
              inputMode="url"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              className="gplus-input"
              aria-invalid={urlError ? 'true' : 'false'}
              aria-describedby={urlError ? urlErrId : undefined}
              placeholder="https://example.com/cover.jpg"
              value={coverUrl}
              onChange={(e) => {
                setCoverUrl(e.target.value);
                if (urlError) setUrlError('');
              }}
            />
            <p id={urlErrId} className="cc-error-slot" data-empty={urlError ? 'false' : 'true'}>
              {urlError || ' '}
            </p>
          </div>

          <fieldset className="cc-fieldset">
            <legend className="cc-legend">Who can see this Collection?</legend>
            <div className="cc-radio-row">
              <label className="cc-radio-label">
                <input
                  type="radio"
                  name="col-visibility"
                  checked={isPublic}
                  onChange={() => setIsPublic(true)}
                />
                <Globe size={15} aria-hidden="true" />
                <span>Public</span>
              </label>
              <label className="cc-radio-label">
                <input
                  type="radio"
                  name="col-visibility"
                  checked={!isPublic}
                  onChange={() => setIsPublic(false)}
                />
                <Lock size={15} aria-hidden="true" />
                <span>Private (Only you)</span>
              </label>
            </div>
          </fieldset>
        </div>

        <div className="cc-dialog-footer">
          <button type="button" className="gplus-btn" onClick={() => dialogRef.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="gplus-btn gplus-btn--primary" disabled={submitting}>
            {submitting ? 'Creating...' : 'Create Collection'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
