import { useMemo, useState, type FormEvent } from 'react';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import {
  ArrowRight,
  Layers,
  Pin,
  PinOff,
  Search,
  Share2,
  Sparkles,
  Users,
} from 'lucide-react';
import { DEFAULT_CIRCLES, useGPlus } from '../../App';
import { db, formatActionError, handleFirestoreError, OperationType } from '../../lib/firebase';
import { MiniPostCard } from './MiniPostCard';
import {
  formatCount,
  matchSparkInterest,
  SPARK_INTERESTS,
} from './utils';

export function SparksView() {
  const ctx = useGPlus();
  const [selectedTopic, setSelectedTopic] = useState<string>(SPARK_INTERESTS[0].label);
  const [customQuery, setCustomQuery] = useState('');
  const [pinBusy, setPinBusy] = useState<string | null>(null);

  const pinnedSparks = useMemo(
    () => (Array.isArray(ctx.privateProfile?.pinnedSparks) ? ctx.privateProfile!.pinnedSparks : []),
    [ctx.privateProfile]
  );

  const activeInterest = useMemo(() => matchSparkInterest(selectedTopic), [selectedTopic]);
  const activeColor = activeInterest?.color ?? '#f57c00';

  const keywords = useMemo(() => {
    if (activeInterest) return activeInterest.keywords;
    return selectedTopic
      .toLowerCase()
      .split(/\s+/)
      .map((w) => w.replace(/[^a-z0-9]/g, ''))
      .filter((w) => w.length >= 2);
  }, [activeInterest, selectedTopic]);

  const matchingPosts = useMemo(() => {
    if (keywords.length === 0) return [];
    return ctx.posts.filter((p) => {
      const hay = [
        p.content,
        p.authorName,
        ...(p.hashtags || []),
        p.communityCategory || '',
      ]
        .join(' ')
        .toLowerCase();
      return keywords.some((kw) => hay.includes(kw));
    });
  }, [ctx.posts, keywords]);

  const matchingCommunities = useMemo(() => {
    if (keywords.length === 0) return [];
    return ctx.communities.filter((c) => {
      const hay = [c.name, c.tagline, c.description, ...(c.categories || [])].join(' ').toLowerCase();
      return keywords.some((kw) => hay.includes(kw));
    });
  }, [ctx.communities, keywords]);

  const matchingCollections = useMemo(() => {
    if (keywords.length === 0) return [];
    return ctx.collections.filter((col) => {
      const hay = [col.name, col.tagline, col.ownerName].join(' ').toLowerCase();
      return keywords.some((kw) => hay.includes(kw));
    });
  }, [ctx.collections, keywords]);

  const isPinned = (topic: string) =>
    pinnedSparks.some((t) => t.toLowerCase() === topic.toLowerCase());

  const handleTogglePin = async (topic: string) => {
    const clean = topic.trim();
    if (!clean) return;
    const signedIn = await ctx.ensureSignedIn();
    if (!signedIn) return;

    setPinBusy(clean);
    try {
      const privRef = doc(db, 'users_private', signedIn.uid);
      const already = isPinned(clean);
      if (!already && pinnedSparks.length >= 20) {
        ctx.showToast('You can pin up to 20 Sparks. Unpin one first.');
        setPinBusy(null);
        return;
      }
      const next = already
        ? pinnedSparks.filter((t) => t.toLowerCase() !== clean.toLowerCase())
        : Array.from(new Set([...pinnedSparks, clean.slice(0, 60)])).slice(0, 20);
      const now = new Date().toISOString();

      if (ctx.privateProfile) {
        await updateDoc(privRef, {
          pinnedSparks: next,
          updatedAt: now,
        });
      } else {
        const snap = await getDoc(privRef);
        if (snap.exists()) {
          await updateDoc(privRef, {
            pinnedSparks: next,
            updatedAt: now,
          });
        } else {
          await setDoc(
            privRef,
            {
              uid: signedIn.uid,
              email: signedIn.email || '',
              circles: DEFAULT_CIRCLES,
              pinnedSparks: next,
              mutedPostIds: [],
              profileVisitors: [],
              notificationsPrefs: { social: true, game: true, sounds: true },
              updatedAt: now,
            },
            { merge: true }
          );
        }
      }
      ctx.showToast(already ? `Unpinned "${clean}" Spark.` : `Pinned "${clean}" to your Sparks.`);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `users_private/${signedIn.uid}`);
      } catch {
        ctx.showError(formatActionError('Could not update pinned Sparks right now.', err));
      }
    } finally {
      setPinBusy(null);
    }
  };

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = customQuery.trim();
    if (!trimmed) return;
    setSelectedTopic(trimmed);
  };

  const shareSparkToStream = (text: string, tags: string[]) => {
    const formattedTags = tags
      .map((t) => `#${t.replace(/^#/, '').replace(/\s+/g, '')}`)
      .join(' ');
    ctx.openComposer({
      prefillText: `${text}${formattedTags ? ` ${formattedTags}` : ''}`,
    });
  };

  const activePinned = isPinned(selectedTopic);
  const activeTags = activeInterest
    ? activeInterest.hashtags
    : [selectedTopic.replace(/[^A-Za-z0-9]/g, '') || 'Sparks'];

  const summaryCards = activeInterest
    ? activeInterest.summaries
    : [
        {
          title: `Live Pulse: ${selectedTopic}`,
          body: `Explore ${matchingPosts.length} stream posts, ${matchingCommunities.length} communities, and ${matchingCollections.length} curated collections related to "${selectedTopic}".`,
          tag: selectedTopic.replace(/\s+/g, ''),
        },
        {
          title: `Start a Conversation on ${selectedTopic}`,
          body: `Pin this topic to revisit it anytime, or share your take with your Circles to spark a discussion.`,
          tag: 'Sparks',
        },
      ];

  return (
    <section className="cc-page">
      <div className="cc-page-header">
        <div className="cc-page-header-copy">
          <h1 id="main-heading" tabIndex={-1} className="gplus-main-heading" style={{ marginBottom: 0 }}>
            Sparks
          </h1>
          <p className="cc-page-subtitle">
            Your classic interest feed — pick a featured topic or search anything to follow and share right into your stream.
          </p>
        </div>
        <search aria-label="Search custom Spark topic" style={{ flex: '0 1 360px', inlineSize: '100%' }}>
          <form onSubmit={handleSearchSubmit} style={{ display: 'flex', gap: 6 }}>
            <label htmlFor="sparks-custom-search" className="visually-hidden">
              Search a custom Spark topic
            </label>
            <input
              id="sparks-custom-search"
              type="search"
              className="gplus-input"
              placeholder="Search any topic (e.g. Astronomy)..."
              value={customQuery}
              onChange={(e) => setCustomQuery(e.target.value)}
              style={{ minBlockSize: 38 }}
            />
            <button type="submit" className="gplus-btn gplus-btn--primary" aria-label="Explore topic">
              <Search size={16} aria-hidden="true" />
              <span>Spark</span>
            </button>
          </form>
        </search>
      </div>

      <div className="cc-sparks-layout">
        <aside className="cc-sparks-rail" aria-label="Sparks navigation">
          <div>
            <h2 className="cc-section-title" style={{ fontSize: '0.9rem', marginBottom: 6 }}>
              <Pin size={14} aria-hidden="true" style={{ color: '#f57c00' }} />
              Pinned Sparks
            </h2>
            {pinnedSparks.length === 0 ? (
              <p className="cc-muted" style={{ margin: 0 }}>
                {ctx.user
                  ? 'Pin any topic below to keep it handy here.'
                  : 'Sign in to pin your favorite Sparks.'}
              </p>
            ) : (
              <ul className="cc-sparks-list">
                {pinnedSparks.map((topic) => {
                  const selected = selectedTopic.toLowerCase() === topic.toLowerCase();
                  const interest = matchSparkInterest(topic);
                  return (
                    <li key={topic} className="cc-spark-nav-row">
                      <button
                        type="button"
                        className="cc-spark-nav-btn"
                        aria-pressed={selected}
                        onClick={() => setSelectedTopic(topic)}
                      >
                        <span
                          className="cc-spark-dot"
                          style={{ background: interest?.color ?? '#f57c00' }}
                          aria-hidden="true"
                        />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {topic}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="gplus-btn gplus-btn--ghost"
                        style={{ minBlockSize: 30, paddingInline: 6 }}
                        aria-label={`Unpin ${topic}`}
                        disabled={pinBusy === topic}
                        onClick={() => void handleTogglePin(topic)}
                      >
                        <PinOff size={13} aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div style={{ borderBlockStart: '1px solid var(--border-subtle)', paddingBlockStart: 12 }}>
            <h2 className="cc-section-title" style={{ fontSize: '0.9rem', marginBottom: 6 }}>
              <Sparkles size={14} aria-hidden="true" style={{ color: '#dd4b39' }} />
              Featured Interests
            </h2>
            <ul className="cc-sparks-list">
              {SPARK_INTERESTS.map((interest) => {
                const selected = selectedTopic.toLowerCase() === interest.label.toLowerCase();
                return (
                  <li key={interest.id}>
                    <button
                      type="button"
                      className="cc-spark-nav-btn"
                      aria-pressed={selected}
                      onClick={() => setSelectedTopic(interest.label)}
                      style={{ inlineSize: '100%' }}
                    >
                      <span
                        className="cc-spark-dot"
                        style={{ background: interest.color }}
                        aria-hidden="true"
                      />
                      <span>{interest.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </aside>

        <div className="cc-section" style={{ minInlineSize: 0 }}>
          <div
            className="cc-spark-hero"
            style={{ '--spark-accent': activeColor } as React.CSSProperties}
          >
            <div style={{ minInlineSize: 0, flex: '1 1 260px' }}>
              <h2 style={{ margin: 0, fontSize: '1.35rem', color: 'var(--text-primary)' }}>
                {selectedTopic}
              </h2>
              <p className="cc-page-subtitle">
                {activeInterest
                  ? activeInterest.description
                  : `Showing live posts, communities, and collections matching "${selectedTopic}".`}
              </p>
            </div>
            <div className="cc-page-actions">
              <button
                type="button"
                className="gplus-btn"
                aria-pressed={activePinned}
                disabled={pinBusy === selectedTopic}
                onClick={() => void handleTogglePin(selectedTopic)}
              >
                {activePinned ? (
                  <>
                    <PinOff size={15} aria-hidden="true" />
                    <span>Unpin Spark</span>
                  </>
                ) : (
                  <>
                    <Pin size={15} aria-hidden="true" />
                    <span>Pin Spark</span>
                  </>
                )}
              </button>
              <button
                type="button"
                className="gplus-btn gplus-btn--primary"
                onClick={() =>
                  shareSparkToStream(
                    activeInterest
                      ? `Exploring ${activeInterest.label} on Sparks — ${activeInterest.description}`
                      : `Checking out the "${selectedTopic}" Spark today!`,
                    activeTags
                  )
                }
              >
                <Share2 size={15} aria-hidden="true" />
                <span>Share Spark to Stream</span>
              </button>
            </div>
          </div>

          {/* Curated Topic Summary Cards */}
          <div className="cc-spark-summary-grid">
            {summaryCards.map((card) => (
              <article key={card.title} className="cc-spark-summary-card">
                <h3 style={{ margin: 0, fontSize: '1rem', color: 'var(--text-primary)' }}>
                  {card.title}
                </h3>
                <p className="cc-muted" style={{ margin: 0, lineHeight: 1.48 }}>
                  {card.body}
                </p>
                <div style={{ marginBlockStart: 'auto', paddingBlockStart: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span className="gplus-pill">#{card.tag}</span>
                  <button
                    type="button"
                    className="gplus-btn gplus-btn--ghost"
                    style={{ minBlockSize: 30, paddingInline: 8, fontSize: '0.8rem' }}
                    onClick={() => shareSparkToStream(`${card.title} — ${card.body}`, [card.tag, ...activeTags.slice(0, 1)])}
                  >
                    <Share2 size={13} aria-hidden="true" />
                    <span>Share</span>
                  </button>
                </div>
              </article>
            ))}
          </div>

          {/* Matching Communities & Collections */}
          {(matchingCommunities.length > 0 || matchingCollections.length > 0) && (
            <div className="cc-spark-summary-grid">
              {matchingCommunities.map((comm) => (
                <article key={comm.id} className="cc-spark-summary-card">
                  <span className="cc-muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Users size={13} aria-hidden="true" /> Community
                  </span>
                  <h3 style={{ margin: 0, fontSize: '1rem' }}>
                    <a
                      href={`/communities/${comm.id}`}
                      onClick={(e) => {
                        e.preventDefault();
                        ctx.navigate(`/communities/${comm.id}`);
                      }}
                    >
                      {comm.name}
                    </a>
                  </h3>
                  <p className="cc-muted" style={{ margin: 0 }}>{comm.tagline}</p>
                  <div style={{ marginBlockStart: 'auto', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="cc-muted">{formatCount(comm.memberCount || 0)} members</span>
                    <a
                      href={`/communities/${comm.id}`}
                      className="cc-section-link"
                      onClick={(e) => {
                        e.preventDefault();
                        ctx.navigate(`/communities/${comm.id}`);
                      }}
                    >
                      Open <ArrowRight size={13} aria-hidden="true" />
                    </a>
                  </div>
                </article>
              ))}

              {matchingCollections.map((col) => (
                <article
                  key={col.id}
                  className="cc-spark-summary-card"
                  style={{ borderBlockStart: `4px solid ${col.accentColor || '#3367d6'}` }}
                >
                  <span className="cc-muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Layers size={13} aria-hidden="true" /> Collection
                  </span>
                  <h3 style={{ margin: 0, fontSize: '1rem' }}>
                    <a
                      href={`/collections/${col.id}`}
                      onClick={(e) => {
                        e.preventDefault();
                        ctx.navigate(`/collections/${col.id}`);
                      }}
                    >
                      {col.name}
                    </a>
                  </h3>
                  <p className="cc-muted" style={{ margin: 0 }}>{col.tagline}</p>
                  <div style={{ marginBlockStart: 'auto', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="cc-muted">{formatCount(col.followerCount || 0)} followers</span>
                    <a
                      href={`/collections/${col.id}`}
                      className="cc-section-link"
                      onClick={(e) => {
                        e.preventDefault();
                        ctx.navigate(`/collections/${col.id}`);
                      }}
                    >
                      View Board <ArrowRight size={13} aria-hidden="true" />
                    </a>
                  </div>
                </article>
              ))}
            </div>
          )}

          {/* Matching Live Posts */}
          <div className="cc-section">
            <h3 className="cc-section-title" style={{ fontSize: '1.05rem' }}>
              Related Stream Posts ({matchingPosts.length})
            </h3>
            {matchingPosts.length === 0 ? (
              <div className="gplus-empty-state">
                No stream posts match <strong>{selectedTopic}</strong> yet. Share the first Spark to start the conversation!
              </div>
            ) : (
              <div className="cc-feed-stack">
                {matchingPosts.map((post) => (
                  <MiniPostCard key={post.id} post={post} />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
