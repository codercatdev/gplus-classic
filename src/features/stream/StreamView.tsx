import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  Columns2,
  Eye,
  EyeOff,
  Flame,
  Image as ImageIcon,
  Link2,
  MapPin,
  BarChart3,
  Rows3,
  Waypoints,
} from 'lucide-react';
import { useGPlus } from '../../App';
import type { Circle, Post } from '../../types/gplus';
import { DeletePostDialog } from './DeletePostDialog';
import { ExternalPlusOneWidget } from './ExternalPlusOneWidget';
import { PostCard } from './PostCard';
import { ReshareDialog } from './ReshareDialog';
import { getInitials, safeImageSrc } from './utils';

const BASE_CIRCLES: Pick<Circle, 'id' | 'name' | 'color'>[] = [
  { id: 'friends', name: 'Friends', color: '#4285f4' },
  { id: 'family', name: 'Family', color: '#dd4b39' },
  { id: 'acquaintances', name: 'Acquaintances', color: '#f4b400' },
  { id: 'following', name: 'Following', color: '#0f9d58' },
];

export function StreamView() {
  const {
    user,
    privateProfile,
    posts,
    era,
    feedLoading,
    trendingHashtags,
    openComposer,
    navigate,
  } = useGPlus();

  const [selectedTab, setSelectedTab] = useState<string>('all');
  const [twoCol2012, setTwoCol2012] = useState(false);
  const [showMuted, setShowMuted] = useState(false);
  const [reshareTarget, setReshareTarget] = useState<Post | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Post | null>(null);

  const tablistRef = useRef<HTMLDivElement>(null);

  // Merge standard default Circles with any custom Circles owned by the user
  const circleTabs = useMemo(() => {
    const userCircles = privateProfile?.circles ?? [];
    const seen = new Set<string>();
    const out: { id: string; name: string; color: string; memberIds: string[] }[] = [];

    for (const uc of userCircles) {
      if (!uc?.id || seen.has(uc.id)) continue;
      seen.add(uc.id);
      out.push({
        id: uc.id,
        name: uc.name,
        color: uc.color || '#4285f4',
        memberIds: Array.isArray(uc.memberIds) ? uc.memberIds : [],
      });
    }
    for (const base of BASE_CIRCLES) {
      if (!seen.has(base.id)) {
        seen.add(base.id);
        out.push({ ...base, memberIds: [] });
      }
    }
    return out;
  }, [privateProfile?.circles]);

  const allTabs = useMemo(
    () => [
      { id: 'all', name: 'All', color: '', memberIds: [] as string[] },
      { id: 'public', name: 'Public', color: '', memberIds: [] as string[] },
      ...circleTabs,
    ],
    [circleTabs]
  );

  const mutedSet = useMemo(
    () => new Set(privateProfile?.mutedPostIds ?? []),
    [privateProfile?.mutedPostIds]
  );

  const filteredPosts = useMemo(() => {
    let list = posts;
    if (selectedTab === 'public') {
      list = list.filter((p) => p.visibility === 'public');
    } else if (selectedTab !== 'all') {
      const circle = circleTabs.find((c) => c.id === selectedTab);
      const memberSet = new Set(circle?.memberIds ?? []);
      list = list.filter(
        (p) =>
          (Array.isArray(p.circleIds) && p.circleIds.includes(selectedTab)) ||
          memberSet.has(p.authorId)
      );
    }

    if (!showMuted) {
      list = list.filter((p) => !mutedSet.has(p.id));
    }

    return [...list].sort((a, b) => {
      if (Boolean(a.isPinned) !== Boolean(b.isPinned)) {
        return a.isPinned ? -1 : 1;
      }
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });
  }, [circleTabs, mutedSet, posts, selectedTab, showMuted]);

  const mutedCount = useMemo(
    () => posts.filter((p) => mutedSet.has(p.id)).length,
    [mutedSet, posts]
  );

  const ripplesSpotlightPost = useMemo(
    () =>
      posts.find((p) => p.id === 'post-ripples-root') ??
      posts.find((p) => (p.reshareCount || 0) > 0 && p.visibility === 'public') ??
      posts[0] ??
      null,
    [posts]
  );

  const handleTablistKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const hasNativeFocusGroup =
      typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype;
    if (hasNativeFocusGroup) return;
    const container = tablistRef.current;
    if (!container) return;
    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('button.gplus-tab'));
    if (buttons.length === 0) return;
    const currentIdx = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = buttons[(currentIdx + 1 + buttons.length) % buttons.length];
      next?.focus();
      next?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const prev = buttons[(currentIdx - 1 + buttons.length) % buttons.length];
      prev?.focus();
      prev?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } else if (e.key === 'Home') {
      e.preventDefault();
      buttons[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      buttons[buttons.length - 1]?.focus();
    }
  };

  const handleSelectTab = (tabId: string, el?: HTMLButtonElement | null) => {
    setSelectedTab(tabId);
    el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };

  const userAvatarSrc = safeImageSrc(user?.photoURL);
  const activeTabLabel = allTabs.find((t) => t.id === selectedTab)?.name || 'All';

  return (
    <section className="gs-page" aria-labelledby="main-heading">
      <div className="gs-page-header">
        <div>
          <h1 id="main-heading" tabIndex={-1} className="gplus-main-heading">
            Home Stream
          </h1>
          <p className="gs-page-subtitle">
            {era === '2015'
              ? 'Cards arranged across your Circles, Communities, and Collections.'
              : 'Updates from the people and Circles you care about.'}
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {mutedCount > 0 && (
            <button
              type="button"
              className="gplus-btn"
              aria-pressed={showMuted}
              onClick={() => setShowMuted((v) => !v)}
            >
              {showMuted ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
              <span>{showMuted ? 'Hide' : 'Show'} {mutedCount} muted</span>
            </button>
          )}

          {era === '2012' && (
            <div style={{ display: 'inline-flex', gap: 4 }} role="group" aria-label="Stream column layout">
              <button
                type="button"
                className={`gplus-btn${!twoCol2012 ? ' gplus-btn--blue' : ''}`}
                aria-pressed={!twoCol2012}
                aria-label="Single column layout"
                onClick={() => setTwoCol2012(false)}
              >
                <Rows3 size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={`gplus-btn${twoCol2012 ? ' gplus-btn--blue' : ''}`}
                aria-pressed={twoCol2012}
                aria-label="Two column layout"
                onClick={() => setTwoCol2012(true)}
              >
                <Columns2 size={15} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Circle Filter Tabs (focusgroup tablist) */}
      <div className="gs-filter-bar">
        <div
          ref={tablistRef}
          className="gplus-tablist"
          aria-label="Filter stream by Circle"
          onKeyDown={handleTablistKeyDown}
          {...({ focusgroup: 'tablist nomemory' } as Record<string, string>)}
        >
          {allTabs.map((tab) => {
            const isSelected = selectedTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                id={`stream-tab-${tab.id}`}
                className="gplus-tab gs-filter-tab"
                aria-selected={isSelected}
                onClick={(e) => handleSelectTab(tab.id, e.currentTarget)}
                {...(isSelected ? ({ focusgroupstart: '' } as Record<string, string>) : {})}
              >
                {tab.color && (
                  <span
                    className="gs-circle-dot"
                    style={{ background: tab.color }}
                    aria-hidden="true"
                  />
                )}
                <span>{tab.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="gs-stream-layout">
        <div
          className="gs-stream-main"
          role="tabpanel"
          aria-labelledby={`stream-tab-${selectedTab}`}
        >
          {/* Quick inline share launcher */}
          <div className="gs-share-box">
            {userAvatarSrc ? (
              <img src={userAvatarSrc} alt="" width={40} height={40} className="gplus-avatar" />
            ) : (
              <span
                className="gplus-avatar"
                aria-hidden="true"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: 'var(--gplus-red)',
                  color: '#fff',
                  fontWeight: 700,
                }}
              >
                {getInitials(user?.displayName || 'G+')}
              </span>
            )}
            <button
              type="button"
              className="gs-share-box-trigger"
              onClick={() => openComposer()}
            >
              <span>Share what&apos;s new...</span>
              <span className="gplus-pill" style={{ pointerEvents: 'none' }}>
                {activeTabLabel === 'All' ? 'Public / Circles' : activeTabLabel}
              </span>
            </button>
            <div className="gs-share-quick-actions">
              <button
                type="button"
                className="gs-icon-action"
                aria-label="Share a photo"
                onClick={() => openComposer({ initialAttachMode: 'photo' })}
              >
                <ImageIcon size={18} aria-hidden="true" style={{ color: '#0f9d58' }} />
              </button>
              <button
                type="button"
                className="gs-icon-action"
                aria-label="Share a link"
                onClick={() => openComposer({ initialAttachMode: 'link' })}
              >
                <Link2 size={18} aria-hidden="true" style={{ color: '#4285f4' }} />
              </button>
              <button
                type="button"
                className="gs-icon-action"
                aria-label="Create a poll"
                onClick={() => openComposer({ initialAttachMode: 'poll' })}
              >
                <BarChart3 size={18} aria-hidden="true" style={{ color: '#f4b400' }} />
              </button>
              <button
                type="button"
                className="gs-icon-action"
                aria-label="Check in at a location"
                onClick={() => openComposer({ initialAttachMode: 'location' })}
              >
                <MapPin size={18} aria-hidden="true" style={{ color: '#dd4b39' }} />
              </button>
            </div>
          </div>

          <div className="gs-stream-toolbar">
            <span>
              Showing <strong>{filteredPosts.length}</strong>{' '}
              {filteredPosts.length === 1 ? 'post' : 'posts'} in <strong>{activeTabLabel}</strong>
            </span>
          </div>

          {feedLoading && posts.length === 0 ? (
            <div className="gplus-empty-state">Loading your stream...</div>
          ) : filteredPosts.length === 0 ? (
            <div className="gplus-empty-state" style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}>
              <p style={{ margin: 0 }}>
                {selectedTab === 'all' || selectedTab === 'public'
                  ? 'No posts in this stream yet. Share something new to start the conversation!'
                  : `No posts from your ${activeTabLabel} Circle yet. Add people in People & Circles or share a post with this Circle.`}
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="gplus-btn gplus-btn--primary" onClick={() => openComposer()}>
                  Share a post
                </button>
                {selectedTab !== 'all' && selectedTab !== 'public' && (
                  <button
                    type="button"
                    className="gplus-btn"
                    onClick={() => navigate('/circles')}
                  >
                    Manage Circles
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className={`gs-stream-masonry${era === '2012' && twoCol2012 ? ' gs-stream-masonry--two-col' : ''}`}>
              {filteredPosts.map((post) => (
                <div key={post.id} className="gs-masonry-item">
                  <PostCard
                    post={post}
                    isMuted={mutedSet.has(post.id)}
                    onRequestReshare={(p) => setReshareTarget(p)}
                    onRequestDelete={(p) => setDeleteTarget(p)}
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        <aside className="gs-stream-rail" aria-label="Stream highlights">
          <ExternalPlusOneWidget />

          {ripplesSpotlightPost && (
            <section className="gs-widget" aria-labelledby="ripples-spotlight-title">
              <h2 id="ripples-spotlight-title" className="gs-widget-title">
                <Waypoints size={17} aria-hidden="true" style={{ color: 'var(--gplus-red)' }} />
                <span>Ripples Spotlight</span>
              </h2>
              <p className="gs-widget-desc">
                Watch how <strong>{ripplesSpotlightPost.authorName}&apos;s</strong> public post spreads across generations and languages.
              </p>
              <a
                href={`/ripples/${encodeURIComponent(ripplesSpotlightPost.rootPostId || ripplesSpotlightPost.id)}`}
                className="gplus-btn gplus-btn--blue"
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  navigate(`/ripples/${encodeURIComponent(ripplesSpotlightPost.rootPostId || ripplesSpotlightPost.id)}`);
                }}
              >
                <Waypoints size={15} aria-hidden="true" />
                <span>Explore Ripples</span>
              </a>
            </section>
          )}

          <section className="gs-widget" aria-labelledby="rail-hot-title">
            <h2 id="rail-hot-title" className="gs-widget-title">
              <Flame size={17} aria-hidden="true" style={{ color: '#f57c00' }} />
              <span>Trending on Google+</span>
            </h2>
            <div className="gplus-pill-row">
              {trendingHashtags.length === 0 ? (
                <span className="gplus-hint">Trending topics appear as posts arrive.</span>
              ) : (
                trendingHashtags.map((item) => (
                  <a
                    key={item.tag}
                    href={`/search?q=${encodeURIComponent('#' + item.tag)}`}
                    className="gplus-pill"
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                      e.preventDefault();
                      navigate(`/search?q=${encodeURIComponent('#' + item.tag)}`);
                    }}
                  >
                    <span>#{item.tag}</span>
                    <strong style={{ color: 'var(--gplus-red)' }}>{item.count}</strong>
                  </a>
                ))
              )}
            </div>
            <a
              href="/whats-hot"
              className="gplus-btn"
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                navigate('/whats-hot');
              }}
            >
              See What&apos;s Hot
            </a>
          </section>
        </aside>
      </div>

      <ReshareDialog post={reshareTarget} onClose={() => setReshareTarget(null)} />
      <DeletePostDialog post={deleteTarget} onClose={() => setDeleteTarget(null)} />
    </section>
  );
}
