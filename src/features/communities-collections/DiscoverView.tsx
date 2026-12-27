import { useMemo } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import {
  ArrowRight,
  Check,
  Compass,
  Flame,
  Hash,
  Layers,
  Sparkles,
  Users,
} from 'lucide-react';
import { useGPlus } from '../../App';
import { db, formatActionError, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { Collection as GPlusCollection, Community } from '../../types/gplus';
import { MiniPostCard } from './MiniPostCard';
import { formatCount, makeCoverGradientUri, sanitizeImageUrl } from './utils';

export function DiscoverView() {
  const ctx = useGPlus();

  const featuredCollections = useMemo(
    () =>
      [...ctx.collections]
        .sort((a, b) => (b.followerCount || 0) - (a.followerCount || 0))
        .slice(0, 6),
    [ctx.collections]
  );

  const activeCommunities = useMemo(
    () =>
      [...ctx.communities]
        .sort((a, b) => (b.memberCount || 0) - (a.memberCount || 0))
        .slice(0, 6),
    [ctx.communities]
  );

  const recommendedPosts = useMemo(() => {
    return ctx.posts
      .filter((p) => p.visibility === 'public')
      .map((p) => ({
        post: p,
        score: (p.plusOneCount || 0) + (p.reshareCount || 0) * 2 + (p.commentsCount || 0),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 9)
      .map((x) => x.post);
  }, [ctx.posts]);

  const handleLink = (href: string, e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    ctx.navigate(href);
  };

  const toggleFollowCollection = async (col: GPlusCollection) => {
    const signedIn = await ctx.ensureSignedIn();
    if (!signedIn) return;
    const uid = signedIn.uid;
    const followers = Array.isArray(col.followerIds) ? col.followerIds : [];
    const following = followers.includes(uid);
    const nextFollowers = following ? followers.filter((id) => id !== uid) : [...followers, uid];
    const base = Number.isFinite(col.followerCount) ? col.followerCount : 0;
    try {
      await updateDoc(doc(db, 'collections', col.id), {
        followerIds: nextFollowers,
        followerCount: Math.max(0, base + (following ? -1 : 1)),
        updatedAt: new Date().toISOString(),
      });
      ctx.showToast(following ? `Unfollowed ${col.name}.` : `Following ${col.name}.`);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `collections/${col.id}`);
      } catch {
        ctx.showError(formatActionError('Could not update follow status.', err));
      }
    }
  };

  const toggleJoinCommunity = async (comm: Community) => {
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
    const base = Number.isFinite(comm.memberCount) ? comm.memberCount : 0;
    try {
      await updateDoc(doc(db, 'communities', comm.id), {
        memberIds: nextMembers,
        moderatorIds: nextMods,
        memberCount: Math.max(0, base + (joined ? -1 : 1)),
        updatedAt: new Date().toISOString(),
      });
      ctx.showToast(joined ? `Left ${comm.name}.` : `Joined ${comm.name}.`);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `communities/${comm.id}`);
      } catch {
        ctx.showError(formatActionError('Could not update membership.', err));
      }
    }
  };

  return (
    <section className="cc-page">
      <div className="cc-page-header">
        <div className="cc-page-header-copy">
          <h1 id="main-heading" tabIndex={-1} className="gplus-main-heading" style={{ marginBottom: 0 }}>
            Discover
          </h1>
          <p className="cc-page-subtitle">
            Featured Collections, active Communities, trending topics, and standout public conversations.
          </p>
        </div>
        <div className="cc-page-actions">
          <a
            href="/sparks"
            className="gplus-btn"
            onClick={(e) => handleLink('/sparks', e)}
          >
            <Sparkles size={15} aria-hidden="true" />
            <span>Explore Sparks</span>
          </a>
          <a
            href="/events"
            className="gplus-btn"
            onClick={(e) => handleLink('/events', e)}
          >
            <Compass size={15} aria-hidden="true" />
            <span>Browse Events</span>
          </a>
        </div>
      </div>

      {/* Featured Collections */}
      <section className="cc-section" aria-labelledby="discover-collections-heading">
        <div className="cc-section-head">
          <h2 id="discover-collections-heading" className="cc-section-title">
            <Layers size={18} aria-hidden="true" style={{ color: '#5e35b1' }} />
            Featured Collections
          </h2>
          <a
            href="/collections"
            className="cc-section-link"
            onClick={(e) => handleLink('/collections', e)}
          >
            See all Collections
            <ArrowRight size={14} aria-hidden="true" />
          </a>
        </div>
        {featuredCollections.length === 0 ? (
          <div className="gplus-empty-state">Featured Collections will appear here shortly.</div>
        ) : (
          <div className="cc-discover-scroll-row">
            {featuredCollections.map((col) => {
              const uid = ctx.user?.uid ?? '';
              const isFollowing = Boolean(uid && col.followerIds?.includes(uid));
              const accent = /^#[0-9a-fA-F]{6}$/.test(col.accentColor) ? col.accentColor : '#3367d6';
              const coverSrc =
                sanitizeImageUrl(col.coverURL) ||
                makeCoverGradientUri(accent, '#263238', '#455a64', col.name);
              const href = `/collections/${col.id}`;
              return (
                <article
                  key={col.id}
                  className="cc-entity-card"
                  style={{ '--collection-accent': accent } as React.CSSProperties}
                >
                  <div className="cc-card-cover-wrap">
                    <img src={coverSrc} alt="" className="cc-card-cover" loading="lazy" />
                  </div>
                  <div
                    className="cc-collection-board-head"
                    style={{ backgroundImage: 'linear-gradient(rgba(0,0,0,0.14), rgba(0,0,0,0.14))' }}
                  >
                    <h2>
                      <a href={href} className="cc-card-link" onClick={(e) => handleLink(href, e)}>
                        {col.name}
                      </a>
                    </h2>
                    {col.tagline && (
                      <p className="cc-collection-board-tagline gplus-clamp-3">{col.tagline}</p>
                    )}
                  </div>
                  <div className="cc-card-footer-pad">
                    <span className="cc-muted">{formatCount(col.followerCount || 0)} followers</span>
                    <button
                      type="button"
                      className={`gplus-btn cc-follow-btn${isFollowing ? '' : ' gplus-btn--green'}`}
                      style={{ minBlockSize: 30, paddingInline: 10, fontSize: '0.8rem' }}
                      aria-pressed={isFollowing}
                      aria-label={`${isFollowing ? 'Unfollow' : 'Follow'} ${col.name}`}
                      onClick={() => void toggleFollowCollection(col)}
                    >
                      {isFollowing && <Check size={13} aria-hidden="true" />}
                      <span>{isFollowing ? 'Following' : 'Follow'}</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Active Communities */}
      <section className="cc-section" aria-labelledby="discover-communities-heading">
        <div className="cc-section-head">
          <h2 id="discover-communities-heading" className="cc-section-title">
            <Users size={18} aria-hidden="true" style={{ color: '#00897b' }} />
            Active Communities
          </h2>
          <a
            href="/communities"
            className="cc-section-link"
            onClick={(e) => handleLink('/communities', e)}
          >
            See all Communities
            <ArrowRight size={14} aria-hidden="true" />
          </a>
        </div>
        {activeCommunities.length === 0 ? (
          <div className="gplus-empty-state">Active Communities will appear here shortly.</div>
        ) : (
          <div className="cc-discover-scroll-row">
            {activeCommunities.map((comm) => {
              const uid = ctx.user?.uid ?? '';
              const isMember = Boolean(uid && comm.memberIds?.includes(uid));
              const coverSrc =
                sanitizeImageUrl(comm.coverURL) ||
                makeCoverGradientUri('#263238', '#455a64', '#90a4ae', comm.name);
              const href = `/communities/${comm.id}`;
              return (
                <article key={comm.id} className="cc-entity-card">
                  <div className="cc-card-cover-wrap">
                    <img src={coverSrc} alt="" className="cc-card-cover" loading="lazy" />
                  </div>
                  <div className="cc-card-body-pad">
                    <h3 className="gplus-card-title">
                      <a
                        href={href}
                        className="cc-card-link cc-card-title-link"
                        onClick={(e) => handleLink(href, e)}
                      >
                        {comm.name}
                      </a>
                    </h3>
                    <p className="gplus-card-body gplus-clamp-3" style={{ fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
                      {comm.tagline || comm.description}
                    </p>
                  </div>
                  <div className="cc-card-footer-pad">
                    <span className="cc-muted">{formatCount(comm.memberCount || 0)} members</span>
                    <button
                      type="button"
                      className={`gplus-btn${isMember ? '' : ' gplus-btn--green'}`}
                      style={{ minBlockSize: 30, paddingInline: 10, fontSize: '0.8rem' }}
                      aria-pressed={isMember}
                      aria-label={`${isMember ? 'Leave' : 'Join'} ${comm.name}`}
                      onClick={() => void toggleJoinCommunity(comm)}
                    >
                      {isMember ? 'Joined' : 'Join'}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Trending Hashtags */}
      <section className="cc-section" aria-labelledby="discover-hashtags-heading">
        <div className="cc-section-head">
          <h2 id="discover-hashtags-heading" className="cc-section-title">
            <Hash size={18} aria-hidden="true" style={{ color: '#dd4b39' }} />
            Trending Hashtags
          </h2>
        </div>
        {ctx.trendingHashtags.length === 0 ? (
          <div className="cc-muted">No trending tags yet.</div>
        ) : (
          <div className="cc-hashtag-cloud">
            {ctx.trendingHashtags.map((item) => {
              const target = `/search?q=${encodeURIComponent('#' + item.tag)}`;
              return (
                <a
                  key={item.tag}
                  href={target}
                  className="cc-hashtag-chip"
                  onClick={(e) => handleLink(target, e)}
                >
                  <span>#{item.tag}</span>
                  <span className="cc-hashtag-count">{item.count}</span>
                </a>
              );
            })}
          </div>
        )}
      </section>

      {/* Recommended Public Posts */}
      <section className="cc-section" aria-labelledby="discover-posts-heading">
        <div className="cc-section-head">
          <h2 id="discover-posts-heading" className="cc-section-title">
            <Flame size={18} aria-hidden="true" style={{ color: '#f57c00' }} />
            Recommended Public Posts
          </h2>
          <a
            href="/whats-hot"
            className="cc-section-link"
            onClick={(e) => handleLink('/whats-hot', e)}
          >
            More What&apos;s Hot
            <ArrowRight size={14} aria-hidden="true" />
          </a>
        </div>
        {ctx.feedLoading && recommendedPosts.length === 0 ? (
          <div className="gplus-empty-state">Loading recommended posts...</div>
        ) : recommendedPosts.length === 0 ? (
          <div className="gplus-empty-state">No public posts available yet.</div>
        ) : (
          <div className="cc-discover-posts-grid">
            {recommendedPosts.map((post) => (
              <MiniPostCard key={post.id} post={post} />
            ))}
          </div>
        )}
      </section>
    </section>
  );
}
