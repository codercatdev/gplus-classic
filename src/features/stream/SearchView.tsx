import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  BadgeCheck,
  Flag,
  Globe,
  Hash,
  Layers,
  Lock,
  Search as SearchIcon,
  Users,
} from 'lucide-react';
import { useGPlus } from '../../App';
import type { Post } from '../../types/gplus';
import { DeletePostDialog } from './DeletePostDialog';
import { PostCard } from './PostCard';
import { ReshareDialog } from './ReshareDialog';
import {
  getAllCircleMemberIds,
  getCirclesForUser,
  getInitials,
  safeImageSrc,
} from './utils';

type SearchMode = 'personal' | 'public';
type CategoryFilter = 'all' | 'people' | 'posts' | 'communities' | 'collections' | 'pages' | 'hashtags';

export function SearchView() {
  const {
    user,
    privateProfile,
    publicUsers,
    posts,
    communities,
    collections,
    pages,
    trendingHashtags,
    searchQuery,
    setSearchQuery,
    navigate,
    ensureSignedIn,
  } = useGPlus();

  const [mode, setMode] = useState<SearchMode>('public');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [draftQuery, setDraftQuery] = useState(searchQuery);
  const [reshareTarget, setReshareTarget] = useState<Post | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Post | null>(null);

  useEffect(() => {
    setDraftQuery(searchQuery);
  }, [searchQuery]);

  const circleMemberSet = useMemo(() => getAllCircleMemberIds(privateProfile), [privateProfile]);
  const activeQuery = searchQuery.trim();
  const qLower = activeQuery.toLowerCase();
  const tagNeedle = qLower.startsWith('#') ? qLower.slice(1) : qLower;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = draftQuery.trim();
    setSearchQuery(cleaned);
    navigate(cleaned ? `/search?q=${encodeURIComponent(cleaned)}` : '/search');
  };

  const effectiveDraft = draftQuery;

  const matchedPeople = useMemo(() => {
    return publicUsers
      .filter((u) => {
        if (mode === 'personal' && !circleMemberSet.has(u.uid) && u.uid !== user?.uid) {
          return false;
        }
        if (!qLower) return true;
        return (
          u.displayName.toLowerCase().includes(qLower) ||
          (u.tagline || '').toLowerCase().includes(qLower) ||
          (u.vanityUrl || '').toLowerCase().includes(qLower) ||
          (u.interests || []).some((i) => i.toLowerCase().includes(qLower))
        );
      })
      .sort((a, b) => {
        const aIn = circleMemberSet.has(a.uid) ? 1 : 0;
        const bIn = circleMemberSet.has(b.uid) ? 1 : 0;
        return bIn - aIn || (b.followersCount || 0) - (a.followersCount || 0);
      });
  }, [circleMemberSet, mode, publicUsers, qLower, user?.uid]);

  const matchedPosts = useMemo(() => {
    return posts
      .filter((p) => {
        const isPersonal =
          circleMemberSet.has(p.authorId) ||
          p.visibility === 'circles' ||
          p.authorId === user?.uid;
        if (mode === 'personal' && !isPersonal) return false;
        if (!qLower) return true;
        return (
          p.content.toLowerCase().includes(qLower) ||
          (p.reshareNote || '').toLowerCase().includes(qLower) ||
          p.authorName.toLowerCase().includes(qLower) ||
          (p.asPageName || '').toLowerCase().includes(qLower) ||
          (p.hashtags || []).some((h) => h.toLowerCase().includes(tagNeedle)) ||
          (p.location?.name || '').toLowerCase().includes(qLower)
        );
      })
      .sort((a, b) => {
        const aIn = circleMemberSet.has(a.authorId) ? 1 : 0;
        const bIn = circleMemberSet.has(b.authorId) ? 1 : 0;
        return bIn - aIn || String(b.createdAt).localeCompare(String(a.createdAt));
      });
  }, [circleMemberSet, mode, posts, qLower, tagNeedle, user?.uid]);

  const matchedCommunities = useMemo(() => {
    return communities.filter((c) => {
      if (mode === 'personal' && user && !(c.memberIds || []).includes(user.uid)) return false;
      if (mode === 'personal' && !user) return false;
      if (!qLower) return true;
      return (
        (c.name || '').toLowerCase().includes(qLower) ||
        (c.tagline || '').toLowerCase().includes(qLower) ||
        (c.description || '').toLowerCase().includes(qLower)
      );
    });
  }, [communities, mode, qLower, user]);

  const matchedCollections = useMemo(() => {
    return collections.filter((col) => {
      if (mode === 'personal' && user && !(col.followerIds || []).includes(user.uid) && col.ownerId !== user.uid) {
        return false;
      }
      if (mode === 'personal' && !user) return false;
      if (!qLower) return true;
      return (
        (col.name || '').toLowerCase().includes(qLower) ||
        (col.tagline || '').toLowerCase().includes(qLower) ||
        (col.ownerName || '').toLowerCase().includes(qLower)
      );
    });
  }, [collections, mode, qLower, user]);

  const matchedPages = useMemo(() => {
    return pages.filter((pg) => {
      if (mode === 'personal' && user && !(pg.followerIds || []).includes(user.uid) && pg.ownerId !== user.uid) {
        return false;
      }
      if (mode === 'personal' && !user) return false;
      if (!qLower) return true;
      return (
        (pg.name || '').toLowerCase().includes(qLower) ||
        (pg.tagline || '').toLowerCase().includes(qLower) ||
        (pg.category || '').toLowerCase().includes(qLower)
      );
    });
  }, [mode, pages, qLower, user]);

  const matchedTags = useMemo(() => {
    return trendingHashtags.filter((t) => !tagNeedle || t.tag.toLowerCase().includes(tagNeedle));
  }, [tagNeedle, trendingHashtags]);

  const totalMatches =
    matchedPeople.length +
    matchedPosts.length +
    matchedCommunities.length +
    matchedCollections.length +
    matchedPages.length +
    matchedTags.length;

  const personalCountInPublic = useMemo(
    () =>
      matchedPosts.filter((p) => circleMemberSet.has(p.authorId)).length +
      matchedPeople.filter((u) => circleMemberSet.has(u.uid)).length,
    [circleMemberSet, matchedPeople, matchedPosts]
  );

  const handleLink = (href: string, e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    navigate(href);
  };

  return (
    <section className="gs-page" aria-labelledby="main-heading">
      <div className="gs-page-header">
        <div>
          <h1 id="main-heading" tabIndex={-1} className="gplus-main-heading">
            Search Plus Your World
          </h1>
          <p className="gs-page-subtitle">
            Find people, posts, #hashtags, communities, collections, and pages — with your Circles highlighted first.
          </p>
        </div>
      </div>

      {/* Unified Search + Personal Results Toggle */}
      <div className="gs-search-hero">
        <search aria-label="Search Plus Your World filters">
          <form className="gs-search-bar" onSubmit={handleSubmit}>
            <label htmlFor="spyw-query" className="visually-hidden">
              Search query
            </label>
            <input
              id="spyw-query"
              type="search"
              className="gplus-input"
              style={{ flex: '1 1 260px' }}
              placeholder="Search people, #hashtags, posts, communities, pages..."
              value={effectiveDraft}
              onChange={(e) => {
                setDraftQuery(e.target.value);
                setSearchQuery(e.target.value);
              }}
            />
            <button type="submit" className="gplus-btn gplus-btn--blue">
              <SearchIcon size={16} aria-hidden="true" />
              <span>Search</span>
            </button>
          </form>
        </search>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div className="gs-search-mode-group" role="group" aria-label="Search scope">
            <button
              type="button"
              className="gs-search-mode-btn"
              aria-pressed={mode === 'personal'}
              onClick={() => setMode('personal')}
            >
              <Lock size={14} aria-hidden="true" />
              <span>Personal Results (Your Circles)</span>
            </button>
            <button
              type="button"
              className="gs-search-mode-btn"
              aria-pressed={mode === 'public'}
              onClick={() => setMode('public')}
            >
              <Globe size={14} aria-hidden="true" />
              <span>All Public &amp; Web Topics</span>
            </button>
          </div>

          <span className="gplus-card-meta">
            {totalMatches} {totalMatches === 1 ? 'result' : 'results'}
            {activeQuery ? ` for "${activeQuery}"` : ''}
            {mode === 'public' && personalCountInPublic > 0
              ? ` · ${personalCountInPublic} from your Circles`
              : ''}
          </span>
        </div>

        {/* Category Filter Pills */}
        <div className="gplus-pill-row" role="group" aria-label="Result categories">
          {(
            [
              ['all', `All (${totalMatches})`],
              ['posts', `Posts (${matchedPosts.length})`],
              ['people', `People (${matchedPeople.length})`],
              ['hashtags', `#Hashtags (${matchedTags.length})`],
              ['communities', `Communities (${matchedCommunities.length})`],
              ['collections', `Collections (${matchedCollections.length})`],
              ['pages', `Pages (${matchedPages.length})`],
            ] as [CategoryFilter, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`gplus-btn${category === id ? ' gplus-btn--primary' : ''}`}
              aria-pressed={category === id}
              style={{ minBlockSize: 30, paddingInline: 10, fontSize: '0.8rem' }}
              onClick={() => setCategory(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {mode === 'personal' && !user && (
        <div className="gs-widget" style={{ alignItems: 'flex-start' }}>
          <h2 className="gs-widget-title">
            <Lock size={16} aria-hidden="true" style={{ color: 'var(--gplus-blue)' }} />
            <span>Sign in to unlock Personal Results</span>
          </h2>
          <p className="gs-widget-desc">
            Personal Results tailor search to people in your Circles, private Circle posts, and communities you join.
          </p>
          <button type="button" className="gplus-btn gplus-btn--blue" onClick={() => void ensureSignedIn()}>
            Sign in with Google
          </button>
        </div>
      )}

      {totalMatches === 0 && (
        <div className="gplus-empty-state">
          No {mode === 'personal' ? 'personal ' : ''}results matched {activeQuery ? `"${activeQuery}"` : 'your filters'}.
          {mode === 'personal' && (
            <>
              {' '}
              <button
                type="button"
                className="gplus-btn"
                style={{ marginInlineStart: 8 }}
                onClick={() => setMode('public')}
              >
                Search All Public &amp; Web Topics
              </button>
            </>
          )}
        </div>
      )}

      {/* Hashtags */}
      {(category === 'all' || category === 'hashtags') && matchedTags.length > 0 && (
        <div className="gs-search-section">
          <h2 className="gs-search-section-title">
            <Hash size={18} aria-hidden="true" style={{ color: 'var(--gplus-red)' }} />
            <span>Matching Hashtags</span>
          </h2>
          <div className="gplus-pill-row">
            {matchedTags.map((item) => (
              <button
                key={item.tag}
                type="button"
                className="gplus-btn"
                onClick={() => {
                  const next = `#${item.tag}`;
                  setDraftQuery(next);
                  setSearchQuery(next);
                  navigate(`/search?q=${encodeURIComponent(next)}`);
                }}
              >
                <span>#{item.tag}</span>
                <span className="gplus-pill" style={{ padding: '1px 6px', fontSize: '0.72rem' }}>
                  {item.count}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* People */}
      {(category === 'all' || category === 'people') && matchedPeople.length > 0 && (
        <div className="gs-search-section">
          <h2 className="gs-search-section-title">
            <Users size={18} aria-hidden="true" style={{ color: 'var(--gplus-blue)' }} />
            <span>People ({matchedPeople.length})</span>
          </h2>
          <div className="gplus-card-grid">
            {matchedPeople.map((person) => {
              const avatar = safeImageSrc(person.photoURL);
              const inCircles = getCirclesForUser(privateProfile, person.uid);
              return (
                <article key={person.uid} className="gplus-card">
                  <div className="gplus-card-header">
                    {avatar ? (
                      <img src={avatar} alt="" width={44} height={44} className="gplus-avatar" />
                    ) : (
                      <span
                        className="gplus-avatar"
                        aria-hidden="true"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          background: 'var(--gplus-blue)',
                          color: '#fff',
                          fontWeight: 700,
                        }}
                      >
                        {getInitials(person.displayName)}
                      </span>
                    )}
                    <div style={{ minInlineSize: 0 }}>
                      <h3 className="gplus-card-title" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <a
                          href={`/u/${encodeURIComponent(person.uid)}`}
                          className="gplus-card-link"
                          onClick={(e) => handleLink(`/u/${encodeURIComponent(person.uid)}`, e)}
                        >
                          {person.displayName}
                        </a>
                        {person.verified && (
                          <span className="gs-verified-badge" role="img" aria-label="Verified">
                            <BadgeCheck size={15} aria-hidden="true" />
                          </span>
                        )}
                      </h3>
                      <div className="gplus-card-meta">
                        {person.vanityUrl || `${(person.followersCount || 0).toLocaleString()} followers`}
                      </div>
                    </div>
                  </div>
                  {person.tagline && <p className="gplus-card-body gplus-clamp-3">{person.tagline}</p>}
                  {inCircles.length > 0 && (
                    <div className="gplus-pill-row">
                      <span className="gs-personal-badge">
                        In your Circles: {inCircles.map((c) => c.name).join(', ')}
                      </span>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* Communities */}
      {(category === 'all' || category === 'communities') && matchedCommunities.length > 0 && (
        <div className="gs-search-section">
          <h2 className="gs-search-section-title">
            <Users size={18} aria-hidden="true" style={{ color: '#00897b' }} />
            <span>Communities ({matchedCommunities.length})</span>
          </h2>
          <div className="gplus-card-grid">
            {matchedCommunities.map((comm) => (
              <article key={comm.id} className="gplus-card">
                <h3 className="gplus-card-title">
                  <a
                    href={`/communities/${encodeURIComponent(comm.id)}`}
                    className="gplus-card-link"
                    onClick={(e) => handleLink(`/communities/${encodeURIComponent(comm.id)}`, e)}
                  >
                    {comm.name}
                  </a>
                </h3>
                <p className="gplus-card-body gplus-clamp-3">{comm.tagline}</p>
                <div className="gplus-card-meta">{(Number(comm.memberCount) || 0).toLocaleString()} members</div>
              </article>
            ))}
          </div>
        </div>
      )}

      {/* Collections */}
      {(category === 'all' || category === 'collections') && matchedCollections.length > 0 && (
        <div className="gs-search-section">
          <h2 className="gs-search-section-title">
            <Layers size={18} aria-hidden="true" style={{ color: '#5e35b1' }} />
            <span>Collections ({matchedCollections.length})</span>
          </h2>
          <div className="gplus-card-grid">
            {matchedCollections.map((col) => {
              const safeAccent = /^#[0-9a-fA-F]{3,8}$/.test(col.accentColor || '')
                ? col.accentColor
                : '#5e35b1';
              return (
                <article key={col.id} className="gplus-card" style={{ borderBlockStart: `4px solid ${safeAccent}` }}>
                  <h3 className="gplus-card-title">
                    <a
                      href={`/collections/${encodeURIComponent(col.id)}`}
                      className="gplus-card-link"
                      onClick={(e) => handleLink(`/collections/${encodeURIComponent(col.id)}`, e)}
                    >
                      {col.name}
                    </a>
                  </h3>
                  <p className="gplus-card-body gplus-clamp-3">{col.tagline}</p>
                  <div className="gplus-card-meta">Curated by {col.ownerName || 'Google+ User'}</div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* Brand Pages */}
      {(category === 'all' || category === 'pages') && matchedPages.length > 0 && (
        <div className="gs-search-section">
          <h2 className="gs-search-section-title">
            <Flag size={18} aria-hidden="true" style={{ color: '#558b2f' }} />
            <span>Pages ({matchedPages.length})</span>
          </h2>
          <div className="gplus-card-grid">
            {matchedPages.map((pg) => (
              <article key={pg.id} className="gplus-card">
                <h3 className="gplus-card-title" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <a
                    href={`/pages/${encodeURIComponent(pg.id)}`}
                    className="gplus-card-link"
                    onClick={(e) => handleLink(`/pages/${encodeURIComponent(pg.id)}`, e)}
                  >
                    {pg.name}
                  </a>
                  {pg.verified && (
                    <span className="gs-verified-badge" role="img" aria-label="Verified Page">
                      <BadgeCheck size={15} aria-hidden="true" />
                    </span>
                  )}
                </h3>
                <p className="gplus-card-body gplus-clamp-3">{pg.tagline}</p>
                <div className="gplus-card-meta">
                  {pg.category} · {(Number(pg.followerCount) || 0).toLocaleString()} followers
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      {/* Posts */}
      {(category === 'all' || category === 'posts') && matchedPosts.length > 0 && (
        <div className="gs-search-section">
          <h2 className="gs-search-section-title">
            <span>Posts ({matchedPosts.length})</span>
          </h2>
          <div className="gs-stream-masonry gs-stream-masonry--two-col">
            {matchedPosts.map((post) => {
              const inPersonal = circleMemberSet.has(post.authorId);
              return (
                <div key={post.id} className="gs-masonry-item">
                  {inPersonal && (
                    <div style={{ marginBlockEnd: 6 }}>
                      <span className="gs-personal-badge">
                        <Lock size={11} aria-hidden="true" />
                        From your Circles
                      </span>
                    </div>
                  )}
                  <PostCard
                    post={post}
                    onRequestReshare={(p) => setReshareTarget(p)}
                    onRequestDelete={(p) => setDeleteTarget(p)}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}

      <ReshareDialog post={reshareTarget} onClose={() => setReshareTarget(null)} />
      <DeletePostDialog post={deleteTarget} onClose={() => setDeleteTarget(null)} />
    </section>
  );
}
