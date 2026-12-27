import { useMemo, useState } from 'react';
import { AtSign, LogIn } from 'lucide-react';
import { useGPlus } from '../../App';
import type { Post } from '../../types/gplus';
import { DeletePostDialog } from './DeletePostDialog';
import { PostCard } from './PostCard';
import { ReshareDialog } from './ReshareDialog';

export function MentionsView() {
  const { user, posts, ensureSignedIn, openComposer } = useGPlus();
  const [reshareTarget, setReshareTarget] = useState<Post | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Post | null>(null);

  const myMentions = useMemo(() => {
    if (!user) return [];
    const displayLower = (user.displayName || '').trim().toLowerCase();
    return posts.filter((p) => {
      if (Array.isArray(p.mentionedUserIds) && p.mentionedUserIds.includes(user.uid)) {
        return true;
      }
      if (displayLower && p.content.toLowerCase().includes(`+${displayLower}`)) {
        return true;
      }
      if (displayLower && (p.reshareNote || '').toLowerCase().includes(`+${displayLower}`)) {
        return true;
      }
      return false;
    });
  }, [posts, user]);

  const publicMentionSamples = useMemo(
    () =>
      posts.filter(
        (p) =>
          p.visibility === 'public' &&
          Array.isArray(p.mentionedUserIds) &&
          p.mentionedUserIds.length > 0
      ),
    [posts]
  );

  return (
    <section className="gs-page" aria-labelledby="main-heading">
      <div className="gs-page-header">
        <div>
          <h1 id="main-heading" tabIndex={-1} className="gplus-main-heading" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <AtSign size={25} aria-hidden="true" style={{ color: 'var(--gplus-blue)' }} />
            <span>Mentions</span>
          </h1>
          <p className="gs-page-subtitle">
            Conversations where someone tagged you with +Name.
          </p>
        </div>
        <button type="button" className="gplus-btn gplus-btn--primary" onClick={() => openComposer()}>
          Mention someone
        </button>
      </div>

      {!user ? (
        <>
          <div className="gs-widget" style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}>
            <h2 className="gs-widget-title">See posts mentioning you</h2>
            <p className="gs-widget-desc">
              Sign in with Google to view your personal +Mentions stream. Below is a preview of recent public mentions across Google+.
            </p>
            <button
              type="button"
              className="gplus-btn gplus-btn--blue"
              onClick={() => void ensureSignedIn()}
            >
              <LogIn size={16} aria-hidden="true" />
              <span>Sign in with Google</span>
            </button>
          </div>

          <h2 className="gs-search-section-title" style={{ marginTop: 8 }}>
            Public +Mentions preview ({publicMentionSamples.length})
          </h2>
          {publicMentionSamples.length === 0 ? (
            <div className="gplus-empty-state">No public mentions found yet.</div>
          ) : (
            <div className="gs-stream-masonry gs-stream-masonry--two-col">
              {publicMentionSamples.map((post) => (
                <div key={post.id} className="gs-masonry-item">
                  <PostCard
                    post={post}
                    onRequestReshare={(p) => setReshareTarget(p)}
                    onRequestDelete={(p) => setDeleteTarget(p)}
                  />
                </div>
              ))}
            </div>
          )}
        </>
      ) : myMentions.length === 0 ? (
        <>
          <div className="gplus-empty-state" style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start' }}>
            <p style={{ margin: 0 }}>
              Nobody has mentioned <strong>+{user.displayName || 'you'}</strong> yet. Share a post using <code>+Name</code> to start a conversation!
            </p>
            <button type="button" className="gplus-btn gplus-btn--primary" onClick={() => openComposer()}>
              Create a post
            </button>
          </div>

          {publicMentionSamples.length > 0 && (
            <>
              <h2 className="gs-search-section-title" style={{ marginTop: 8 }}>
                Recent public +Mentions
              </h2>
              <div className="gs-stream-masonry gs-stream-masonry--two-col">
                {publicMentionSamples.slice(0, 6).map((post) => (
                  <div key={post.id} className="gs-masonry-item">
                    <PostCard
                      post={post}
                      onRequestReshare={(p) => setReshareTarget(p)}
                      onRequestDelete={(p) => setDeleteTarget(p)}
                    />
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      ) : (
        <div className="gs-stream-masonry gs-stream-masonry--two-col">
          {myMentions.map((post) => (
            <div key={post.id} className="gs-masonry-item">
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
