import { useEffect, useMemo, useState } from 'react';
import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { ArrowLeft, BadgeCheck, Plus, UserCheck } from 'lucide-react';
import { useGPlus } from '../../App';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { BrandPage } from '../../types/gplus';
import { formatCount, safeAvatar, safeCover } from './utils';

export function BadgeEmbedView() {
  const { user, pages, feedLoading, route, navigate, ensureSignedIn, showToast, showError } = useGPlus();
  const [fallbackPage, setFallbackPage] = useState<BrandPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const pageId = route.param || '';
  const theme = route.query.theme === 'dark' ? 'dark' : 'light';
  const layout = route.query.layout === 'landscape' ? 'landscape' : 'portrait';
  const showCover = route.query.cover !== '0';
  const showTagline = route.query.tagline !== '0';

  const matchedPage = useMemo(
    () => pages.find((p) => p.id === pageId) || null,
    [pageId, pages]
  );

  useEffect(() => {
    if (matchedPage || !pageId || feedLoading) {
      setFallbackPage(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const snap = await getDoc(doc(db, 'pages', pageId));
        if (!cancelled && snap.exists()) {
          setFallbackPage({ id: snap.id, ...(snap.data() as Omit<BrandPage, 'id'>) });
        }
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.GET, `pages/${pageId}`);
        } catch {
          // Display not-found cleanly
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [feedLoading, matchedPage, pageId]);

  const page = matchedPage || fallbackPage;
  const isFollowing = Boolean(user && page && (page.followerIds || []).includes(user.uid));
  const isPlusOned = Boolean(user && page && (page.plusOneBy || []).includes(user.uid));

  const handleToggleFollow = async () => {
    if (!page) return;
    const signedUser = await ensureSignedIn();
    if (!signedUser) return;
    setBusy(true);
    try {
      const set = new Set(Array.isArray(page.followerIds) ? page.followerIds : []);
      const was = set.has(signedUser.uid);
      if (was) set.delete(signedUser.uid);
      else set.add(signedUser.uid);
      const nextCount = Math.max(0, (Number(page.followerCount) || 0) + (was ? -1 : 1));
      await updateDoc(doc(db, 'pages', page.id), {
        followerIds: Array.from(set),
        followerCount: nextCount,
        updatedAt: new Date().toISOString(),
      });
      if (!matchedPage) {
        setFallbackPage({ ...page, followerIds: Array.from(set), followerCount: nextCount });
      }
      showToast(was ? `Unfollowed ${page.name}.` : `Added ${page.name} to your Circles.`);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `pages/${page.id}`);
      } catch {
        showError('Could not update follow state right now.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePlusOne = async () => {
    if (!page) return;
    const signedUser = await ensureSignedIn();
    if (!signedUser) return;
    setBusy(true);
    try {
      const set = new Set(Array.isArray(page.plusOneBy) ? page.plusOneBy : []);
      const was = set.has(signedUser.uid);
      if (was) set.delete(signedUser.uid);
      else set.add(signedUser.uid);
      const arr = Array.from(set);
      const nextCount = Math.max(0, (Number(page.plusOneCount) || 0) + (was ? -1 : 1));
      await updateDoc(doc(db, 'pages', page.id), {
        plusOneBy: arr,
        plusOneCount: nextCount,
        updatedAt: new Date().toISOString(),
      });
      if (!matchedPage) {
        setFallbackPage({ ...page, plusOneBy: arr, plusOneCount: nextCount });
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `pages/${page.id}`);
      } catch {
        showError('Could not update +1 right now.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="cp-badge-standalone-wrap" aria-labelledby="main-heading">
      <div style={{ textAlign: 'center' }}>
        <h1 id="main-heading" tabIndex={-1} className="gplus-main-heading" style={{ fontSize: '1.2rem' }}>
          Embeddable Page Badge
        </h1>
        <p className="cp-page-subtitle">
          Standalone {layout} · {theme} theme widget for external sites
        </p>
      </div>

      {loading && !page ? (
        <div className="gplus-empty-state">Loading Page badge…</div>
      ) : !page ? (
        <div className="gplus-empty-state">
          Page badge <strong>{pageId || 'unknown'}</strong> was not found.
        </div>
      ) : (
        <article
          className={`cp-badge-widget cp-badge-widget--${layout}${
            theme === 'dark' ? ' cp-badge-widget--dark' : ''
          }`}
          aria-label={`${page.name} Google+ Page badge`}
        >
          {showCover && (
            <img
              src={safeCover(page.coverURL, page.name)}
              alt=""
              className="cp-badge-widget-cover"
              width={layout === 'portrait' ? 280 : 136}
              height={92}
            />
          )}
          <div className="cp-badge-widget-inner">
            <div className="cp-badge-widget-head">
              <img
                src={safeAvatar(page.avatarURL, page.name)}
                alt=""
                width={48}
                height={48}
                style={{ borderRadius: 4, objectFit: 'cover', flexShrink: 0 }}
              />
              <div style={{ minInlineSize: 0 }}>
                <div style={{ fontWeight: 700, fontSize: '1.02rem', display: 'flex', alignItems: 'center', gap: 5 }}>
                  <span>{page.name}</span>
                  {page.verified && (
                    <BadgeCheck size={15} style={{ color: 'var(--gplus-blue)' }} aria-label="Verified Page" />
                  )}
                </div>
                <div style={{ fontSize: '0.8rem', opacity: 0.78 }}>
                  {page.category} · {formatCount(page.followerCount)} in Circles
                </div>
              </div>
            </div>

            {showTagline && page.tagline && (
              <p style={{ margin: 0, fontSize: '0.86rem', opacity: 0.9 }}>
                {page.tagline}
              </p>
            )}

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`gplus-btn${isFollowing ? ' gplus-btn--green' : ' gplus-btn--primary'}`}
                disabled={busy}
                aria-pressed={isFollowing}
                onClick={() => void handleToggleFollow()}
              >
                {isFollowing ? <UserCheck size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}
                {isFollowing ? 'Following' : 'Follow'}
              </button>
              <button
                type="button"
                className="gplus-plusone-btn"
                disabled={busy}
                aria-pressed={isPlusOned}
                onClick={() => void handleTogglePlusOne()}
              >
                +1 {page.plusOneCount || 0}
              </button>
            </div>

            <div className="cp-badge-widget-brand">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, opacity: 0.85 }}>
                <span className="cp-badge-widget-gmark" aria-hidden="true">g+</span>
                Google+
              </span>
              <span style={{ opacity: 0.7 }}>Verified badge widget</span>
            </div>
          </div>
        </article>
      )}

      <a
        href="/pages"
        className="gplus-btn"
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
          e.preventDefault();
          navigate('/pages');
        }}
      >
        <ArrowLeft size={15} aria-hidden="true" />
        Back to Google+ Pages &amp; Builder
      </a>
    </section>
  );
}
