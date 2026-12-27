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
  BadgeCheck,
  Crown,
  Globe,
  Lock,
  PenSquare,
  Plus,
  Search,
  Shield,
  ShieldCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useGPlus } from '../../App';
import { db, formatActionError, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { Community, Post } from '../../types/gplus';
import { MiniPostCard } from './MiniPostCard';
import {
  COVER_GRADIENT_PRESETS,
  formatCount,
  handleTablistKeyDown,
  isValidOptionalUrl,
  makeCoverGradientUri,
  normalizeDoc,
  parseCommaList,
  resolveMemberProfile,
  sanitizeImageUrl,
  useDialogLightDismiss,
} from './utils';

type CommunityFilter = 'all' | 'public' | 'private' | 'joined';
type DetailTab = 'posts' | 'members';

function mergeCommunities(publicList: Community[], extraMaps: Map<string, Community>[]): Community[] {
  const merged = new Map<string, Community>();
  publicList.forEach((c) => merged.set(c.id, c));
  extraMaps.forEach((m) => m.forEach((v, k) => merged.set(k, v)));
  return Array.from(merged.values()).sort((a, b) =>
    String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''))
  );
}

export function CommunitiesView() {
  const ctx = useGPlus();
  const [ownedMap, setOwnedMap] = useState<Map<string, Community>>(() => new Map());
  const [memberMap, setMemberMap] = useState<Map<string, Community>>(() => new Map());
  const [filter, setFilter] = useState<CommunityFilter>('all');
  const [queryText, setQueryText] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  // ACL-safe listeners for user's private/joined communities
  useEffect(() => {
    if (!ctx.user) {
      setOwnedMap(new Map());
      setMemberMap(new Map());
      return;
    }
    const uid = ctx.user.uid;
    const unsubs: Unsubscribe[] = [];

    const onErr = (err: unknown, path: string) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch {
        // Logged structurally
      }
    };

    unsubs.push(
      onSnapshot(
        query(collection(db, 'communities'), where('ownerId', '==', uid)),
        (snap) => {
          const next = new Map<string, Community>();
          snap.docs.forEach((d) => next.set(d.id, normalizeDoc<Community>(d.id, d.data())));
          setOwnedMap(next);
        },
        (err) => onErr(err, `communities?ownerId=${uid}`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'communities'), where('memberIds', 'array-contains', uid)),
        (snap) => {
          const next = new Map<string, Community>();
          snap.docs.forEach((d) => next.set(d.id, normalizeDoc<Community>(d.id, d.data())));
          setMemberMap(next);
        },
        (err) => onErr(err, `communities?memberIds=${uid}`)
      )
    );

    return () => unsubs.forEach((u) => u());
  }, [ctx.user]);

  const allCommunities = useMemo(
    () => mergeCommunities(ctx.communities, [ownedMap, memberMap]),
    [ctx.communities, ownedMap, memberMap]
  );

  const activeCommunityId = ctx.route.param;
  const activeCommunity = useMemo(
    () => (activeCommunityId ? allCommunities.find((c) => c.id === activeCommunityId) ?? null : null),
    [allCommunities, activeCommunityId]
  );

  const handleToggleMembership = async (comm: Community) => {
    const signedIn = await ctx.ensureSignedIn();
    if (!signedIn) return;
    const uid = signedIn.uid;
    const members = Array.isArray(comm.memberIds) ? comm.memberIds : [];
    const mods = Array.isArray(comm.moderatorIds) ? comm.moderatorIds : [];
    if (comm.ownerId === uid && members.includes(uid)) {
      ctx.showToast('As the owner, you remain a member of this community.');
      return;
    }
    const joined = members.includes(uid);
    const nextMembers = joined ? members.filter((id) => id !== uid) : [...members, uid];
    const nextMods = joined ? mods.filter((id) => id !== uid) : mods;
    const baseCount = Number.isFinite(comm.memberCount) ? comm.memberCount : 0;
    const nextCount = Math.max(0, baseCount + (joined ? -1 : 1));

    try {
      await updateDoc(doc(db, 'communities', comm.id), {
        memberIds: nextMembers,
        moderatorIds: nextMods,
        memberCount: nextCount,
        updatedAt: new Date().toISOString(),
      });
      ctx.showToast(joined ? `Left ${comm.name}.` : `Joined ${comm.name}.`);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `communities/${comm.id}`);
      } catch {
        ctx.showError(formatActionError('Could not update community membership. Please try again.', err));
      }
    }
  };

  if (activeCommunityId) {
    return (
      <CommunityDetail
        community={activeCommunity}
        communityId={activeCommunityId}
        onToggleMembership={handleToggleMembership}
      />
    );
  }

  const filtered = allCommunities.filter((c) => {
    if (filter === 'public' && !c.isPublic) return false;
    if (filter === 'private' && c.isPublic) return false;
    if (filter === 'joined' && (!ctx.user || !c.memberIds?.includes(ctx.user.uid))) return false;
    const q = queryText.trim().toLowerCase();
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      (c.tagline || '').toLowerCase().includes(q) ||
      (c.description || '').toLowerCase().includes(q) ||
      (c.categories || []).some((cat) => cat.toLowerCase().includes(q))
    );
  });

  const tabs: { id: CommunityFilter; label: string }[] = [
    { id: 'all', label: 'All Communities' },
    { id: 'public', label: 'Public' },
    { id: 'private', label: 'Private' },
    { id: 'joined', label: 'Your Communities' },
  ];

  return (
    <section className="cc-page">
      <div className="cc-page-header">
        <div className="cc-page-header-copy">
          <h1 id="main-heading" tabIndex={-1} className="gplus-main-heading" style={{ marginBottom: 0 }}>
            Communities
          </h1>
          <p className="cc-page-subtitle">
            Find people who share your passions, swap tips by category, and moderate discussions together.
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
            <span>Create Community</span>
          </button>
        </div>
      </div>

      <div className="cc-toolbar">
        <div
          className="gplus-tablist"
          aria-label="Filter communities"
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

        <search className="cc-search-box" aria-label="Filter communities by keyword">
          <label htmlFor="community-filter-search" className="visually-hidden">
            Search communities
          </label>
          <input
            id="community-filter-search"
            type="search"
            className="gplus-input"
            placeholder="Filter communities..."
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            style={{ minBlockSize: 38 }}
          />
          <Search size={17} aria-hidden="true" className="cc-muted" />
        </search>
      </div>

      {ctx.feedLoading && filtered.length === 0 ? (
        <div className="gplus-empty-state">Loading communities...</div>
      ) : filtered.length === 0 ? (
        <div className="gplus-empty-state">
          {filter === 'joined' && !ctx.user
            ? 'Sign in to see the communities you have joined.'
            : filter === 'private' && !ctx.user
              ? 'Sign in to view your private communities or create a new one.'
              : 'No communities match this filter yet.'}
        </div>
      ) : (
        <div className="cc-card-grid">
          {filtered.map((comm) => {
            const uid = ctx.user?.uid ?? '';
            const isMember = Boolean(uid && Array.isArray(comm.memberIds) && comm.memberIds.includes(uid));
            const coverSrc =
              sanitizeImageUrl(comm.coverURL) ||
              makeCoverGradientUri('#263238', '#455a64', '#90a4ae', comm.name);
            const cats = (comm.categories || []).filter((c) => c.toLowerCase() !== 'all posts');
            const href = `/communities/${comm.id}`;
            return (
              <article key={comm.id} className="cc-entity-card">
                <div className="cc-card-cover-wrap">
                  <img src={coverSrc} alt="" className="cc-card-cover" loading="lazy" />
                  <span className="cc-card-cover-badge">
                    {comm.isPublic ? (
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
                <div className="cc-card-body-pad">
                  <h2 className="gplus-card-title">
                    <a
                      href={href}
                      className="cc-card-link cc-card-title-link"
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                        e.preventDefault();
                        ctx.navigate(href);
                      }}
                    >
                      {comm.name}
                    </a>
                  </h2>
                  <p className="gplus-card-body gplus-clamp-3" style={{ color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                    {comm.tagline || comm.description}
                  </p>
                  {cats.length > 0 && (
                    <div className="gplus-pill-row">
                      {cats.slice(0, 3).map((cat) => (
                        <span key={cat} className="gplus-pill">
                          {cat}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="cc-card-footer-pad">
                  <span className="cc-muted">
                    <Users size={13} aria-hidden="true" style={{ display: 'inline', verticalAlign: 'text-bottom', marginInlineEnd: 4 }} />
                    {formatCount(comm.memberCount || comm.memberIds?.length || 0)} members
                  </span>
                  <button
                    type="button"
                    className={`gplus-btn${isMember ? '' : ' gplus-btn--green'}`}
                    aria-pressed={isMember}
                    aria-label={`${isMember ? 'Leave' : 'Join'} ${comm.name}`}
                    onClick={() => void handleToggleMembership(comm)}
                  >
                    {isMember ? 'Joined' : 'Join'}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <CreateCommunityDialog open={createOpen} onClose={() => setCreateOpen(false)} />
    </section>
  );
}

interface CommunityDetailProps {
  community: Community | null;
  communityId: string;
  onToggleMembership: (comm: Community) => Promise<void>;
}

function CommunityDetail({ community, communityId, onToggleMembership }: CommunityDetailProps) {
  const ctx = useGPlus();
  const [selectedCategory, setSelectedCategory] = useState<string>('All posts');
  const [activeTab, setActiveTab] = useState<DetailTab>('posts');
  const [confirmRemoveUid, setConfirmRemoveUid] = useState<string | null>(null);
  const [quickText, setQuickText] = useState('');
  const [quickCategory, setQuickCategory] = useState('');
  const [postingQuick, setPostingQuick] = useState(false);

  const customCategories = useMemo(() => {
    if (!community) return [];
    return (community.categories || []).filter((c) => c.toLowerCase() !== 'all posts');
  }, [community]);

  useEffect(() => {
    setSelectedCategory('All posts');
    setQuickCategory(customCategories[0] || 'General');
  }, [communityId, customCategories]);

  if (!community) {
    return (
      <section className="cc-page">
        <a
          href="/communities"
          className="cc-back-link"
          onClick={(e) => {
            e.preventDefault();
            ctx.navigate('/communities');
          }}
        >
          <ArrowLeft size={16} aria-hidden="true" />
          Back to Communities
        </a>
        <h1 id="main-heading" tabIndex={-1} className="gplus-main-heading">
          Community not found
        </h1>
        <div className="gplus-empty-state">
          {ctx.feedLoading
            ? 'Loading community details...'
            : 'This community may be private or no longer available.'}
        </div>
      </section>
    );
  }

  const uid = ctx.user?.uid ?? '';
  const members = Array.isArray(community.memberIds) ? community.memberIds : [];
  const mods = Array.isArray(community.moderatorIds) ? community.moderatorIds : [];
  const isMember = Boolean(uid && members.includes(uid));
  const isOwner = Boolean(uid && community.ownerId === uid);
  const isMod = Boolean(uid && (isOwner || mods.includes(uid)));

  const communityPosts = ctx.posts
    .filter((p) => p.communityId === community.id)
    .sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });

  const visiblePosts =
    selectedCategory === 'All posts'
      ? communityPosts
      : communityPosts.filter(
          (p) => (p.communityCategory || '').toLowerCase() === selectedCategory.toLowerCase()
        );

  const coverSrc =
    sanitizeImageUrl(community.coverURL) ||
    makeCoverGradientUri('#263238', '#455a64', '#90a4ae', community.name);

  const handleTogglePin = async (post: Post) => {
    const signedIn = await ctx.ensureSignedIn();
    if (!signedIn || !isMod) return;
    try {
      await updateDoc(doc(db, 'posts', post.id), {
        isPinned: !post.isPinned,
        updatedAt: new Date().toISOString(),
      });
      ctx.showToast(post.isPinned ? 'Post unpinned.' : 'Post pinned to top.');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `posts/${post.id}`);
      } catch {
        ctx.showError(formatActionError('Could not update pin state.', err));
      }
    }
  };

  const handleToggleModerator = async (targetUid: string) => {
    const signedIn = await ctx.ensureSignedIn();
    if (!signedIn || !isOwner || targetUid === community.ownerId) return;
    const isTargetMod = mods.includes(targetUid);
    const nextMods = isTargetMod ? mods.filter((id) => id !== targetUid) : [...mods, targetUid];
    try {
      await updateDoc(doc(db, 'communities', community.id), {
        moderatorIds: nextMods,
        updatedAt: new Date().toISOString(),
      });
      ctx.showToast(isTargetMod ? 'Moderator role removed.' : 'Member promoted to moderator.');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `communities/${community.id}`);
      } catch {
        ctx.showError(formatActionError('Could not update moderator permissions.', err));
      }
    }
  };

  const handleRemoveMember = async (targetUid: string) => {
    const signedIn = await ctx.ensureSignedIn();
    if (!signedIn || !isMod || targetUid === community.ownerId) return;
    if (!members.includes(targetUid)) return;
    const nextMembers = members.filter((id) => id !== targetUid);
    const nextMods = mods.filter((id) => id !== targetUid);
    const baseCount = Number.isFinite(community.memberCount) ? community.memberCount : members.length;
    const nextCount = Math.max(0, baseCount - 1);
    try {
      await updateDoc(doc(db, 'communities', community.id), {
        memberIds: nextMembers,
        moderatorIds: nextMods,
        memberCount: nextCount,
        updatedAt: new Date().toISOString(),
      });
      setConfirmRemoveUid(null);
      ctx.showToast('Member removed from community.');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `communities/${community.id}`);
      } catch {
        ctx.showError(formatActionError('Could not remove member.', err));
      }
    }
  };

  const handleQuickPost = async (e: FormEvent) => {
    e.preventDefault();
    if (!isMember) {
      ctx.showToast('Join this community first to post.');
      return;
    }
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
        visibility: community.isPublic ? 'public' : 'community',
        circleIds: [],
        allowedUserIds: community.isPublic
          ? []
          : Array.from(new Set([community.ownerId, ...members, signedIn.uid])).slice(0, 1000),
        communityId: community.id,
        communityCategory: (quickCategory || customCategories[0] || 'General').slice(0, 80),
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
      ctx.showToast(`Shared to ${community.name}.`);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, 'posts');
      } catch {
        ctx.showError(formatActionError('Could not publish post to this community.', err));
      }
    } finally {
      setPostingQuick(false);
    }
  };

  const openFullComposer = () => {
    ctx.openComposer({
      defaultVisibility: 'community',
      defaultCommunityId: community.id,
      prefillText: selectedCategory !== 'All posts' ? `[${selectedCategory}] ` : undefined,
    });
  };

  const allMemberIds = Array.from(new Set([community.ownerId, ...mods, ...members])).filter(Boolean);

  return (
    <section className="cc-page">
      <a
        href="/communities"
        className="cc-back-link"
        onClick={(e) => {
          e.preventDefault();
          ctx.navigate('/communities');
        }}
      >
        <ArrowLeft size={16} aria-hidden="true" />
        Back to Communities
      </a>

      <div className="cc-hero">
        <div className="cc-hero-banner">
          <img src={coverSrc} alt="" fetchPriority="high" />
          <div className="cc-hero-scrim">
            <h1 id="main-heading" tabIndex={-1} className="cc-hero-title">
              {community.name}
            </h1>
            {community.tagline && <p className="cc-hero-tagline">{community.tagline}</p>}
          </div>
        </div>
        <div className="cc-hero-bar">
          <div className="cc-hero-meta">
            <span className="gplus-pill">
              {community.isPublic ? (
                <>
                  <Globe size={12} aria-hidden="true" /> Public community
                </>
              ) : (
                <>
                  <Lock size={12} aria-hidden="true" /> Private community
                </>
              )}
            </span>
            <span>
              <strong style={{ color: 'var(--text-primary)' }}>
                {formatCount(community.memberCount || members.length)}
              </strong>{' '}
              members
            </span>
            <span>
              <strong style={{ color: 'var(--text-primary)' }}>{communityPosts.length}</strong> posts
            </span>
            {isMod && (
              <span className="gplus-pill gplus-pill--verified">
                <ShieldCheck size={12} aria-hidden="true" />
                {isOwner ? 'Owner' : 'Moderator'}
              </span>
            )}
          </div>
          <div className="cc-page-actions">
            <button
              type="button"
              className={`gplus-btn${isMember ? '' : ' gplus-btn--green'}`}
              aria-pressed={isMember}
              onClick={() => void onToggleMembership(community)}
            >
              <UserPlus size={15} aria-hidden="true" />
              <span>{isMember ? 'Leave Community' : 'Join Community'}</span>
            </button>
            {isMember && (
              <button
                type="button"
                className="gplus-btn gplus-btn--primary"
                onClick={openFullComposer}
              >
                <PenSquare size={15} aria-hidden="true" />
                <span>Share to Community</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="cc-community-layout">
        <aside className="cc-cat-sidebar" aria-label="Community categories and info">
          <h2 className="cc-section-title" style={{ fontSize: '0.95rem' }}>
            Categories
          </h2>
          <ul className="cc-cat-list">
            <li>
              <button
                type="button"
                className="cc-cat-btn"
                aria-pressed={selectedCategory === 'All posts'}
                onClick={() => {
                  setSelectedCategory('All posts');
                  setActiveTab('posts');
                }}
              >
                <span>All Posts</span>
                <span className="cc-muted">{communityPosts.length}</span>
              </button>
            </li>
            {customCategories.map((cat) => {
              const count = communityPosts.filter(
                (p) => (p.communityCategory || '').toLowerCase() === cat.toLowerCase()
              ).length;
              return (
                <li key={cat}>
                  <button
                    type="button"
                    className="cc-cat-btn"
                    aria-pressed={selectedCategory === cat}
                    onClick={() => {
                      setSelectedCategory(cat);
                      setActiveTab('posts');
                    }}
                  >
                    <span>{cat}</span>
                    <span className="cc-muted">{count}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {community.description && (
            <div style={{ borderBlockStart: '1px solid var(--border-subtle)', paddingBlockStart: 10 }}>
              <h2 className="cc-section-title" style={{ fontSize: '0.9rem', marginBottom: 4 }}>
                About
              </h2>
              <p className="cc-muted" style={{ margin: 0, lineHeight: 1.45 }}>
                {community.description}
              </p>
            </div>
          )}
        </aside>

        <div className="cc-section" style={{ minInlineSize: 0 }}>
          <div
            className="gplus-tablist"
            aria-label="Community sections"
            onKeyDown={handleTablistKeyDown}
            {...({ focusgroup: 'tablist nomemory' } as Record<string, string>)}
          >
            <button
              type="button"
              role="tab"
              id="comm-tab-posts"
              className="gplus-tab"
              aria-selected={activeTab === 'posts'}
              tabIndex={activeTab === 'posts' ? 0 : -1}
              onClick={() => setActiveTab('posts')}
              {...(activeTab === 'posts' ? ({ focusgroupstart: '' } as Record<string, string>) : {})}
            >
              Posts ({visiblePosts.length})
            </button>
            <button
              type="button"
              role="tab"
              id="comm-tab-members"
              className="gplus-tab"
              aria-selected={activeTab === 'members'}
              tabIndex={activeTab === 'members' ? 0 : -1}
              onClick={() => setActiveTab('members')}
              {...(activeTab === 'members' ? ({ focusgroupstart: '' } as Record<string, string>) : {})}
            >
              Members Directory ({allMemberIds.length})
            </button>
          </div>

          <div role="tabpanel" aria-labelledby="comm-tab-posts" hidden={activeTab !== 'posts'}>
            <div className="cc-feed-stack">
              {isMember ? (
                <form className="cc-quick-post" onSubmit={(e) => void handleQuickPost(e)}>
                  <label htmlFor="community-quick-post" className="gplus-label">
                    Start a discussion in {community.name}
                  </label>
                  <textarea
                    id="community-quick-post"
                    className="gplus-textarea"
                    placeholder="Share notes, links, or questions with members..."
                    value={quickText}
                    onChange={(e) => setQuickText(e.target.value)}
                    style={{ minBlockSize: 72 }}
                  />
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <label htmlFor="community-quick-cat" className="cc-muted">
                        Category:
                      </label>
                      <select
                        id="community-quick-cat"
                        className="gplus-select"
                        value={quickCategory}
                        onChange={(e) => setQuickCategory(e.target.value)}
                        style={{ inlineSize: 'auto', minBlockSize: 36, paddingBlock: 4 }}
                      >
                        {(customCategories.length > 0 ? customCategories : ['General']).map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="gplus-btn"
                        onClick={openFullComposer}
                      >
                        Add Media / Poll
                      </button>
                      <button
                        type="submit"
                        className="gplus-btn gplus-btn--primary"
                        disabled={postingQuick || !quickText.trim()}
                      >
                        {postingQuick ? 'Sharing...' : 'Post'}
                      </button>
                    </div>
                  </div>
                </form>
              ) : (
                <div className="gplus-empty-state">
                  Join <strong>{community.name}</strong> to start a discussion or share posts here.
                </div>
              )}

              {visiblePosts.length === 0 ? (
                <div className="gplus-empty-state">
                  No posts in <strong>{selectedCategory}</strong> yet. Share the first discussion above!
                </div>
              ) : (
                visiblePosts.map((post) => (
                  <MiniPostCard
                    key={post.id}
                    post={post}
                    canModerate={isMod}
                    onTogglePin={(p) => void handleTogglePin(p)}
                  />
                ))
              )}
            </div>
          </div>

          <div role="tabpanel" aria-labelledby="comm-tab-members" hidden={activeTab !== 'members'}>
            <div className="cc-members-list">
              {allMemberIds.map((mUid) => {
                const profile = resolveMemberProfile(mUid, ctx.publicUsers, ctx.user);
                const memberIsOwner = mUid === community.ownerId;
                const memberIsMod = mods.includes(mUid);
                const avatar = sanitizeImageUrl(profile.photoURL);
                const confirming = confirmRemoveUid === mUid;
                return (
                  <article key={mUid} className="cc-member-card">
                    <div className="cc-member-top">
                      <a
                        href={`/u/${mUid}`}
                        onClick={(e) => {
                          e.preventDefault();
                          ctx.navigate(`/u/${mUid}`);
                        }}
                      >
                        {avatar ? (
                          <img src={avatar} alt="" width={40} height={40} className="gplus-avatar" />
                        ) : (
                          <span className="gplus-avatar" aria-hidden="true" />
                        )}
                      </a>
                      <div style={{ minInlineSize: 0 }}>
                        <div className="cc-post-author-name">
                          <a
                            href={`/u/${mUid}`}
                            style={{ color: 'inherit' }}
                            onClick={(e) => {
                              e.preventDefault();
                              ctx.navigate(`/u/${mUid}`);
                            }}
                          >
                            {profile.displayName}
                          </a>
                          {profile.verified && (
                            <BadgeCheck size={14} className="cc-verified-icon" aria-label="Verified" />
                          )}
                        </div>
                        <div className="gplus-pill-row" style={{ marginBlockStart: 2 }}>
                          {memberIsOwner ? (
                            <span className="gplus-pill cc-pinned-pill">
                              <Crown size={11} aria-hidden="true" /> Owner
                            </span>
                          ) : memberIsMod ? (
                            <span className="gplus-pill gplus-pill--verified">
                              <ShieldCheck size={11} aria-hidden="true" /> Moderator
                            </span>
                          ) : (
                            <span className="gplus-pill">Member</span>
                          )}
                        </div>
                      </div>
                    </div>

                    {isMod && !memberIsOwner && (
                      <div className="cc-member-actions">
                        {isOwner && (
                          <button
                            type="button"
                            className="gplus-btn"
                            style={{ minBlockSize: 30, paddingInline: 10, fontSize: '0.78rem' }}
                            aria-label={`${memberIsMod ? 'Demote' : 'Make moderator'} ${profile.displayName}`}
                            onClick={() => void handleToggleModerator(mUid)}
                          >
                            <Shield size={13} aria-hidden="true" />
                            <span>{memberIsMod ? 'Remove Mod' : 'Make Mod'}</span>
                          </button>
                        )}
                        {confirming ? (
                          <>
                            <button
                              type="button"
                              className="gplus-btn gplus-btn--primary"
                              style={{ minBlockSize: 30, paddingInline: 10, fontSize: '0.78rem' }}
                              onClick={() => void handleRemoveMember(mUid)}
                            >
                              Confirm Remove
                            </button>
                            <button
                              type="button"
                              className="gplus-btn gplus-btn--ghost"
                              style={{ minBlockSize: 30, paddingInline: 8, fontSize: '0.78rem' }}
                              onClick={() => setConfirmRemoveUid(null)}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="gplus-btn gplus-btn--ghost"
                            style={{ minBlockSize: 30, paddingInline: 10, fontSize: '0.78rem', color: '#c5221f' }}
                            aria-label={`Remove ${profile.displayName} from community`}
                            onClick={() => setConfirmRemoveUid(mUid)}
                          >
                            <UserMinus size={13} aria-hidden="true" />
                            <span>Remove</span>
                          </button>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

interface CreateCommunityDialogProps {
  open: boolean;
  onClose: () => void;
}

function CreateCommunityDialog({ open, onClose }: CreateCommunityDialogProps) {
  const ctx = useGPlus();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const nameErrId = useId();
  const urlErrId = useId();

  const [name, setName] = useState('');
  const [tagline, setTagline] = useState('');
  const [description, setDescription] = useState('');
  const [coverPreset, setCoverPreset] = useState(COVER_GRADIENT_PRESETS[0].id);
  const [coverUrl, setCoverUrl] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [categoriesText, setCategoriesText] = useState('Discussion, Showcase, Q&A');
  const [nameError, setNameError] = useState('');
  const [urlError, setUrlError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useDialogLightDismiss(dialogRef, open, onClose);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const resetForm = () => {
    setName('');
    setTagline('');
    setDescription('');
    setCoverPreset(COVER_GRADIENT_PRESETS[0].id);
    setCoverUrl('');
    setIsPublic(true);
    setCategoriesText('Discussion, Showcase, Q&A');
    setNameError('');
    setUrlError('');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    let hasError = false;
    if (trimmedName.length < 2) {
      setNameError('Enter a community name (at least 2 characters).');
      hasError = true;
    } else {
      setNameError('');
    }
    if (!isValidOptionalUrl(coverUrl)) {
      setUrlError('Enter a valid http(s) image URL or leave blank.');
      hasError = true;
    } else {
      setUrlError('');
    }
    if (hasError) return;

    const signedIn = await ctx.ensureSignedIn();
    if (!signedIn) return;

    setSubmitting(true);
    try {
      const preset = COVER_GRADIENT_PRESETS.find((g) => g.id === coverPreset) ?? COVER_GRADIENT_PRESETS[0];
      const finalCover =
        sanitizeImageUrl(coverUrl) ||
        makeCoverGradientUri(preset.c1, preset.c2, preset.c3, trimmedName);
      const customCats = parseCommaList(categoriesText)
        .map((c) => c.trim().slice(0, 60))
        .filter((c) => c.length > 0 && c.toLowerCase() !== 'all posts')
        .slice(0, 14);
      const categories = ['All posts', ...customCats];
      const now = new Date().toISOString();

      const created = await addDoc(collection(db, 'communities'), {
        name: trimmedName.slice(0, 100),
        tagline: tagline.trim().slice(0, 200),
        description: description.trim().slice(0, 4000),
        coverURL: finalCover,
        ownerId: signedIn.uid,
        moderatorIds: [signedIn.uid],
        memberIds: [signedIn.uid],
        memberCount: 1,
        categories: categories.length > 1 ? categories : ['All posts', 'General'],
        isPublic,
        createdAt: now,
        updatedAt: now,
      });

      resetForm();
      dialogRef.current?.close();
      ctx.showToast(`Created community "${trimmedName}".`);
      ctx.navigate(`/communities/${created.id}`);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, 'communities');
      } catch {
        ctx.showError(formatActionError('Could not create community right now.', err));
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
          Create Community
        </h1>
        <button
          type="button"
          className="gplus-btn gplus-btn--ghost"
          aria-label="Close Create Community dialog"
          onClick={() => dialogRef.current?.close()}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <form onSubmit={(e) => void handleSubmit(e)} noValidate>
        <div className="cc-dialog-body">
          <div className="gplus-field">
            <label htmlFor="cc-comm-name" className="gplus-label">
              Community name
            </label>
            <input
              id="cc-comm-name"
              type="text"
              className="gplus-input"
              required
              maxLength={100}
              autoFocus
              aria-invalid={nameError ? 'true' : 'false'}
              aria-describedby={nameError ? nameErrId : undefined}
              placeholder="e.g. Vintage Synth Builders"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (nameError) setNameError('');
              }}
              onBlur={() => {
                if (name.trim().length > 0 && name.trim().length < 2) {
                  setNameError('Enter a community name (at least 2 characters).');
                }
              }}
            />
            <p id={nameErrId} className="cc-error-slot" data-empty={nameError ? 'false' : 'true'}>
              {nameError || ' '}
            </p>
          </div>

          <div className="gplus-field">
            <label htmlFor="cc-comm-tagline" className="gplus-label">
              Tagline
            </label>
            <input
              id="cc-comm-tagline"
              type="text"
              className="gplus-input"
              maxLength={200}
              placeholder="Short pitch shown on community cards"
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
            />
          </div>

          <div className="gplus-field">
            <label htmlFor="cc-comm-desc" className="gplus-label">
              Description
            </label>
            <textarea
              id="cc-comm-desc"
              className="gplus-textarea"
              maxLength={4000}
              placeholder="What should members share and keep in mind?"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <fieldset className="cc-fieldset">
            <legend className="cc-legend">Visibility</legend>
            <div className="cc-radio-row">
              <label className="cc-radio-label">
                <input
                  type="radio"
                  name="comm-visibility"
                  checked={isPublic}
                  onChange={() => setIsPublic(true)}
                />
                <Globe size={15} aria-hidden="true" />
                <span>Public — Anyone can discover &amp; join</span>
              </label>
              <label className="cc-radio-label">
                <input
                  type="radio"
                  name="comm-visibility"
                  checked={!isPublic}
                  onChange={() => setIsPublic(false)}
                />
                <Lock size={15} aria-hidden="true" />
                <span>Private — Only you &amp; invited members</span>
              </label>
            </div>
          </fieldset>

          <fieldset className="cc-fieldset">
            <legend className="cc-legend">Cover banner style</legend>
            <div className="cc-gradient-grid">
              {COVER_GRADIENT_PRESETS.map((preset) => (
                <label key={preset.id} className="cc-gradient-choice">
                  <input
                    type="radio"
                    name="comm-cover-preset"
                    className="visually-hidden"
                    checked={coverPreset === preset.id}
                    onChange={() => setCoverPreset(preset.id)}
                  />
                  <span
                    className="cc-gradient-swatch"
                    style={{
                      background: `linear-gradient(135deg, ${preset.c1}, ${preset.c2}, ${preset.c3})`,
                    }}
                  />
                  <span className="cc-gradient-name">{preset.name}</span>
                </label>
              ))}
            </div>
            <div className="gplus-field">
              <label htmlFor="cc-comm-cover-url" className="gplus-label">
                Or custom cover image URL (optional)
              </label>
              <span className="gplus-hint">Leave blank to use the selected gradient banner.</span>
              <input
                id="cc-comm-cover-url"
                type="url"
                inputMode="url"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                className="gplus-input"
                aria-invalid={urlError ? 'true' : 'false'}
                aria-describedby={urlError ? urlErrId : undefined}
                placeholder="https://example.com/banner.jpg"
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
          </fieldset>

          <div className="gplus-field">
            <label htmlFor="cc-comm-cats" className="gplus-label">
              Discussion categories
            </label>
            <span className="gplus-hint">Comma-separated list (e.g. News, Showcase, Help)</span>
            <input
              id="cc-comm-cats"
              type="text"
              className="gplus-input"
              value={categoriesText}
              onChange={(e) => setCategoriesText(e.target.value)}
            />
          </div>
        </div>

        <div className="cc-dialog-footer">
          <button
            type="button"
            className="gplus-btn"
            onClick={() => dialogRef.current?.close()}
          >
            Cancel
          </button>
          <button type="submit" className="gplus-btn gplus-btn--primary" disabled={submitting}>
            {submitting ? 'Creating...' : 'Create Community'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
