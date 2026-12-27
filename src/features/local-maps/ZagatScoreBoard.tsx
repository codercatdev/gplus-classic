import { useState } from 'react';
import { MapPin, Plus, Trash2 } from 'lucide-react';
import type { LocalReview } from '../../types/gplus';
import { costTierToDollars, getZagatDescriptor } from './mapsApi';
import type { ZagatStats } from './types';

function formatReviewDate(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts) || ts <= 0) return '';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(ts));
}

export function ZagatScoreBoard({
  stats,
  onWriteReview,
}: {
  stats: ZagatStats | null;
  onWriteReview: () => void;
}) {
  if (!stats) {
    return (
      <div className="gplus-local-zagat-empty">
        <span>No community Zagat ratings yet for this place.</span>
        <button type="button" className="gplus-btn gplus-btn--primary" onClick={onWriteReview}>
          <Plus size={15} aria-hidden="true" />
          Be the first to rate
        </button>
      </div>
    );
  }

  return (
    <div className="gplus-local-zagat-board" aria-label="Zagat 30-point rating summary">
      <div className="gplus-local-zagat-grid">
        <div className="gplus-local-zagat-cell gplus-local-zagat-cell--primary">
          <span className="gplus-local-zagat-num">{stats.foodAvg}</span>
          <span className="gplus-local-zagat-label">Food</span>
        </div>
        <div className="gplus-local-zagat-cell">
          <span className="gplus-local-zagat-num">{stats.decorAvg}</span>
          <span className="gplus-local-zagat-label">Decor</span>
        </div>
        <div className="gplus-local-zagat-cell">
          <span className="gplus-local-zagat-num">{stats.serviceAvg}</span>
          <span className="gplus-local-zagat-label">Service</span>
        </div>
        <div className="gplus-local-zagat-cell">
          <span className="gplus-local-zagat-num">{stats.costLabel}</span>
          <span className="gplus-local-zagat-label">Cost</span>
        </div>
      </div>

      {stats.quotes.length > 0 && (
        <p className="gplus-local-zagat-quotes">
          {stats.quotes.map((q) => `“${q}”`).join(' · ')}
        </p>
      )}

      <div className="gplus-local-zagat-caption">
        <span>
          Zagat 0–30 scale · {getZagatDescriptor(stats.overallScore)} ({stats.overallScore}/30 avg)
        </span>
        <span>
          {stats.count} community {stats.count === 1 ? 'review' : 'reviews'}
        </span>
      </div>
    </div>
  );
}

export function ReviewCard({
  review,
  currentUid,
  pendingPlusOne,
  onTogglePlusOne,
  onFocusPlace,
  onDeleteReview,
}: {
  review: LocalReview;
  currentUid: string | null;
  pendingPlusOne: boolean;
  onTogglePlusOne: (review: LocalReview) => void;
  onFocusPlace: (review: LocalReview) => void;
  onDeleteReview?: (review: LocalReview) => Promise<void>;
}) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const hasPlusOne = Boolean(currentUid && Array.isArray(review.plusOneBy) && review.plusOneBy.includes(currentUid));
  const isOwner = Boolean(currentUid && review.authorId === currentUid);
  const quote = (review.quoteSummary || '').trim().replace(/^["'“”]+|["'“”]+$/g, '');

  const handleConfirmDelete = async () => {
    if (!onDeleteReview) return;
    setDeleting(true);
    try {
      await onDeleteReview(review);
    } finally {
      setDeleting(false);
      setConfirmingDelete(false);
    }
  };

  return (
    <article className="gplus-local-review-card">
      <div className="gplus-local-review-top">
        <div className="gplus-local-review-author">
          {review.authorAvatar ? (
            <img
              src={review.authorAvatar}
              alt=""
              width={36}
              height={36}
              className="gplus-avatar"
            />
          ) : (
            <span
              className="gplus-avatar"
              aria-hidden="true"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: '#dd4b39',
                color: '#ffffff',
                fontWeight: 700,
                fontSize: '0.88rem',
              }}
            >
              {(review.authorName || 'G').slice(0, 1).toUpperCase()}
            </span>
          )}
          <div className="gplus-local-review-author-text">
            <span className="gplus-local-review-name">{review.authorName}</span>
            <span className="gplus-local-review-date">{formatReviewDate(review.createdAt)}</span>
          </div>
        </div>
        <div className="gplus-local-review-scores" aria-label="Zagat scores">
          <span className="gplus-local-score-pill gplus-local-score-pill--food">F {review.foodScore}</span>
          <span className="gplus-local-score-pill">D {review.decorScore}</span>
          <span className="gplus-local-score-pill">S {review.serviceScore}</span>
          <span className="gplus-local-score-pill">{costTierToDollars(review.costTier)}</span>
        </div>
      </div>

      <div>
        <button
          type="button"
          className="gplus-local-review-place-btn"
          onClick={() => onFocusPlace(review)}
        >
          <MapPin size={13} aria-hidden="true" style={{ display: 'inline', verticalAlign: '-2px', marginInlineEnd: 4 }} />
          {review.placeName}
        </button>
        {review.placeAddress && (
          <div className="gplus-local-place-addr">{review.placeAddress}</div>
        )}
      </div>

      {quote && <p className="gplus-local-review-quote">“{quote}”</p>}

      {review.photoUrl && (
        <img
          src={review.photoUrl}
          alt={`Photo at ${review.placeName}`}
          className="gplus-local-review-photo"
          loading="lazy"
        />
      )}

      <p className="gplus-card-body">{review.reviewText}</p>

      <footer className="gplus-local-review-footer">
        <button
          type="button"
          className="gplus-plusone-btn"
          aria-pressed={hasPlusOne}
          disabled={pendingPlusOne}
          aria-label={`${hasPlusOne ? 'Remove +1 from' : '+1'} ${review.authorName}'s review of ${review.placeName} (${review.plusOneCount || 0})`}
          onClick={() => onTogglePlusOne(review)}
        >
          +1
          <span aria-hidden="true">{review.plusOneCount || 0}</span>
        </button>

        {isOwner && onDeleteReview && (
          confirmingDelete ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="gplus-btn gplus-btn--primary"
                style={{ minBlockSize: 30, paddingInline: 10, fontSize: '0.78rem' }}
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
              >
                {deleting ? 'Deleting...' : 'Confirm delete'}
              </button>
              <button
                type="button"
                className="gplus-btn"
                style={{ minBlockSize: 30, paddingInline: 10, fontSize: '0.78rem' }}
                disabled={deleting}
                onClick={() => setConfirmingDelete(false)}
              >
                Keep
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="gplus-btn gplus-btn--ghost"
              aria-label={`Delete your review of ${review.placeName}`}
              onClick={() => setConfirmingDelete(true)}
            >
              <Trash2 size={14} aria-hidden="true" />
              Delete
            </button>
          )
        )}
      </footer>
    </article>
  );
}
