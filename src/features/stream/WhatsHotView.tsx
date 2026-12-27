import { useMemo, useState } from 'react';
import { Flame, Sparkles } from 'lucide-react';
import { useGPlus } from '../../App';
import type { Post } from '../../types/gplus';
import { DeletePostDialog } from './DeletePostDialog';
import { PostCard } from './PostCard';
import { ReshareDialog } from './ReshareDialog';
import { computeHeatScore } from './utils';

export function WhatsHotView() {
  const { posts, trendingHashtags, feedLoading, navigate } = useGPlus();
  const [selectedTag, setSelectedTag] = useState<string>('all');
  const [reshareTarget, setReshareTarget] = useState<Post | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Post | null>(null);

  const rankedPosts = useMemo(() => {
    const publicOnly = posts.filter((p) => p.visibility === 'public');
    const filtered =
      selectedTag === 'all'
        ? publicOnly
        : publicOnly.filter((p) =>
            (p.hashtags || []).some((h) => h.toLowerCase().replace(/^#/, '') === selectedTag)
          );
    return [...filtered]
      .map((post) => ({ post, score: computeHeatScore(post) }))
      .sort((a, b) => b.score - a.score || String(b.post.createdAt).localeCompare(String(a.post.createdAt)));
  }, [posts, selectedTag]);

  return (
    <section className="gs-page" aria-labelledby="main-heading">
      <div className="gs-page-header">
        <div>
          <h1 id="main-heading" tabIndex={-1} className="gplus-main-heading" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Flame size={26} aria-hidden="true" style={{ color: 'var(--gplus-red)' }} />
            <span>What&apos;s Hot</span>
          </h1>
          <p className="gs-page-subtitle">
            Popular public posts ranked by +1s, comments, and reshare momentum.
          </p>
        </div>
        <button
          type="button"
          className="gplus-btn"
          onClick={() => navigate('/sparks')}
        >
          <Sparkles size={15} aria-hidden="true" style={{ color: '#f57c00' }} />
          Explore Sparks
        </button>
      </div>

      {/* Trending Hashtags Bar */}
      <div className="gs-widget" role="region" aria-label="Trending hashtags">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className="gs-hot-chip gs-hot-chip--pulse">
            <Sparkles size={13} aria-hidden="true" />
            <span>Hot Topics</span>
          </span>
          <button
            type="button"
            className={`gplus-btn${selectedTag === 'all' ? ' gplus-btn--primary' : ''}`}
            aria-pressed={selectedTag === 'all'}
            onClick={() => setSelectedTag('all')}
          >
            All trending
          </button>
          {trendingHashtags.map((item) => {
            const active = selectedTag === item.tag;
            return (
              <button
                key={item.tag}
                type="button"
                className={`gplus-btn${active ? ' gplus-btn--blue' : ''}`}
                aria-pressed={active}
                onClick={() => setSelectedTag(active ? 'all' : item.tag)}
              >
                <span>#{item.tag}</span>
                <span className="gplus-pill" style={{ padding: '1px 6px', fontSize: '0.72rem' }}>
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {feedLoading && rankedPosts.length === 0 ? (
        <div className="gplus-empty-state">Finding what&apos;s hot right now...</div>
      ) : rankedPosts.length === 0 ? (
        <div className="gplus-empty-state">
          No public posts match #{selectedTag}. Try another trending topic!
        </div>
      ) : (
        <div className="gs-stream-masonry gs-stream-masonry--two-col">
          {rankedPosts.map(({ post, score }, idx) => (
            <div key={post.id} className="gs-masonry-item">
              <div className="gs-rank-strip">
                <span className={`gs-hot-chip${idx < 3 ? ' gs-hot-chip--pulse' : ''}`}>
                  <Flame size={12} aria-hidden="true" />
                  <span>#{idx + 1} Trending</span>
                </span>
                <span className="gs-heat-score">
                  Score {score} · {post.plusOneCount || 0} +1s · {post.reshareCount || 0} reshares · {post.commentsCount || 0} comments
                </span>
              </div>
              <PostCard
                post={post}
                onRequestReshare={(p) => setReshareTarget(p)}
                onRequestDelete={(p) => setDeleteTarget(p)}
              />
            </div>
          ))}
        </div>
      )}

      <ReshareDialog post={reshareTarget} onClose={() => setReshareTarget(null)} />
      <DeletePostDialog post={deleteTarget} onClose={() => setDeleteTarget(null)} />
    </section>
  );
}
