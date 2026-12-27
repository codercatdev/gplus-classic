import { useState } from 'react';
import {
  BadgeCheck,
  ExternalLink,
  Flag,
  MapPin,
  MessageSquare,
  Pin,
  Repeat2,
  Share2,
} from 'lucide-react';
import { useGPlus } from '../../App';
import type { Post } from '../../types/gplus';
import {
  formatRelativeTime,
  isSafeHttpUrl,
  renderFormattedText,
  sanitizeImageUrl,
  togglePostPlusOne,
} from './utils';

interface MiniPostCardProps {
  post: Post;
  canModerate?: boolean;
  onTogglePin?: (post: Post) => void;
  showCategoryBadge?: boolean;
  accentColor?: string;
}

export function MiniPostCard({
  post,
  canModerate = false,
  onTogglePin,
  showCategoryBadge = true,
  accentColor,
}: MiniPostCardProps) {
  const ctx = useGPlus();
  const [busyPlusOne, setBusyPlusOne] = useState(false);
  const [bumped, setBumped] = useState(false);

  const uid = ctx.user?.uid ?? '';
  const hasPlusOne = Boolean(uid && Array.isArray(post.plusOneBy) && post.plusOneBy.includes(uid));
  const plusCount = Number.isFinite(post.plusOneCount)
    ? post.plusOneCount
    : Array.isArray(post.plusOneBy)
      ? post.plusOneBy.length
      : 0;

  const avatarSrc = sanitizeImageUrl(post.authorAvatar);
  const safeMedia = (post.mediaUrls || []).map(sanitizeImageUrl).filter(Boolean);
  const displayName = post.asPageName || post.authorName || 'Google+ User';
  const authorHref = post.asPageId ? `/pages/${post.asPageId}` : `/u/${post.authorId}`;

  const handleLink = (href: string, e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    ctx.navigate(href);
  };

  const handlePlusOne = async () => {
    if (busyPlusOne) return;
    setBusyPlusOne(true);
    try {
      const added = await togglePostPlusOne(post, ctx);
      if (added) {
        setBumped(false);
        window.requestAnimationFrame(() => setBumped(true));
      }
    } finally {
      setBusyPlusOne(false);
    }
  };

  const pollOptions = Array.isArray(post.poll?.options) ? post.poll.options : [];
  const totalPollVotes = pollOptions.reduce(
    (sum, o) => sum + (Array.isArray(o.votes) ? o.votes.length : 0),
    0
  );

  return (
    <article
      className={`gplus-card cc-post-card${accentColor ? ' cc-collection-post-wrap' : ''}`}
      style={
        accentColor
          ? ({ '--collection-accent': accentColor } as React.CSSProperties)
          : undefined
      }
    >
      <header className="cc-post-header">
        <div className="cc-post-author-row">
          <a href={authorHref} onClick={(e) => handleLink(authorHref, e)}>
            {avatarSrc ? (
              <img
                src={avatarSrc}
                alt=""
                width={38}
                height={38}
                className="gplus-avatar"
              />
            ) : (
              <span className="gplus-avatar" aria-hidden="true" />
            )}
          </a>
          <div style={{ minInlineSize: 0 }}>
            <div className="cc-post-author-name">
              <a
                href={authorHref}
                onClick={(e) => handleLink(authorHref, e)}
                style={{ color: 'inherit' }}
              >
                {displayName}
              </a>
              {post.authorVerified && (
                <BadgeCheck
                  size={15}
                  className="cc-verified-icon"
                  aria-label="Verified"
                />
              )}
              {post.asPageName && (
                <span className="gplus-pill" style={{ paddingBlock: 1, fontSize: '0.7rem' }}>
                  <Flag size={11} aria-hidden="true" />
                  Page
                </span>
              )}
            </div>
            <div className="gplus-card-meta">
              <time dateTime={post.createdAt}>{formatRelativeTime(post.createdAt)}</time>
              {post.visibility === 'public' ? ' · Public' : ` · ${post.visibility}`}
            </div>
          </div>
        </div>

        <div className="cc-post-badges">
          {post.isPinned && (
            <span className="gplus-pill cc-pinned-pill">
              <Pin size={12} aria-hidden="true" />
              Pinned
            </span>
          )}
          {showCategoryBadge && post.communityCategory && (
            <span className="gplus-pill">{post.communityCategory}</span>
          )}
        </div>
      </header>

      <div className="cc-post-content">
        {post.reshareNote && (
          <p className="cc-muted" style={{ margin: '0 0 6px', fontStyle: 'italic' }}>
            Reshared: {post.reshareNote}
          </p>
        )}
        <p style={{ margin: 0 }}>
          {renderFormattedText(post.content, ctx.navigate, ctx.publicUsers)}
        </p>
      </div>

      {safeMedia.length > 0 && (
        <div className="cc-post-media-grid">
          {safeMedia.slice(0, 4).map((url, idx) => (
            <img
              key={`${post.id}-media-${idx}`}
              src={url}
              alt={`Attachment ${idx + 1} from ${displayName}`}
              loading="lazy"
              className="cc-post-image"
            />
          ))}
        </div>
      )}

      {post.linkPreview && isSafeHttpUrl(post.linkPreview.url) && (
        <a
          href={post.linkPreview.url}
          target="_blank"
          rel="noopener noreferrer"
          className="cc-link-preview"
        >
          <span className="cc-link-preview-title">
            {post.linkPreview.title}
            <ExternalLink
              size={13}
              aria-hidden="true"
              style={{ display: 'inline', marginInlineStart: 5, verticalAlign: 'middle' }}
            />
          </span>
          {post.linkPreview.domain && (
            <span className="cc-muted">{post.linkPreview.domain}</span>
          )}
          {post.linkPreview.description && (
            <span className="cc-link-preview-desc">{post.linkPreview.description}</span>
          )}
        </a>
      )}

      {post.poll && post.poll.options.length > 0 && (
        <div className="cc-poll-preview" aria-label={post.poll.question || 'Poll'}>
          {post.poll.question && (
            <strong style={{ fontSize: '0.88rem' }}>{post.poll.question}</strong>
          )}
          {post.poll.options.map((opt) => {
            const votes = Array.isArray(opt.votes) ? opt.votes.length : 0;
            const pct = totalPollVotes > 0 ? Math.round((votes / totalPollVotes) * 100) : 0;
            return (
              <div key={opt.id}>
                <div className="cc-poll-option">
                  <span>{opt.label}</span>
                  <span className="cc-muted">{pct}% ({votes})</span>
                </div>
                <div className="cc-poll-bar-track" aria-hidden="true">
                  <div className="cc-poll-bar-fill" style={{ inlineSize: `${pct}%` }} />
                </div>
              </div>
            );
          })}
          <span className="cc-muted">{totalPollVotes} total votes</span>
        </div>
      )}

      {post.location && (
        <div>
          <a
            href="/local"
            className="gplus-pill"
            onClick={(e) => handleLink('/local', e)}
          >
            <MapPin size={12} aria-hidden="true" />
            {post.location.name}
          </a>
        </div>
      )}

      <footer className="gplus-card-footer">
        <button
          type="button"
          className={`gplus-plusone-btn${bumped ? ' cc-plusone-bump' : ''}`}
          aria-pressed={hasPlusOne}
          aria-label={`${hasPlusOne ? 'Remove +1 from' : '+1'} post by ${displayName} (${plusCount})`}
          disabled={busyPlusOne}
          onClick={() => void handlePlusOne()}
          onAnimationEnd={() => setBumped(false)}
        >
          <span>+1</span>
          <span>{plusCount}</span>
        </button>

        <span className="gplus-pill" aria-label={`${post.commentsCount || 0} comments`}>
          <MessageSquare size={13} aria-hidden="true" />
          {post.commentsCount || 0}
        </span>

        {!post.resharesDisabled && (
          <button
            type="button"
            className="gplus-btn gplus-btn--ghost"
            style={{ minBlockSize: 32, paddingInline: 8 }}
            aria-label={`Reshare post by ${displayName}`}
            onClick={() => ctx.openComposer({ resharePost: post })}
          >
            <Repeat2 size={15} aria-hidden="true" />
            <span>{post.reshareCount || 0}</span>
          </button>
        )}

        {post.visibility === 'public' && (
          <a
            href={`/ripples/${post.rootPostId || post.id}`}
            className="gplus-btn gplus-btn--ghost"
            style={{ minBlockSize: 32, paddingInline: 8, marginInlineStart: 'auto' }}
            onClick={(e) => handleLink(`/ripples/${post.rootPostId || post.id}`, e)}
          >
            <Share2 size={14} aria-hidden="true" />
            <span>View Ripples</span>
          </a>
        )}

        {canModerate && onTogglePin && (
          <button
            type="button"
            className="gplus-btn"
            style={{ minBlockSize: 30, paddingInline: 10, fontSize: '0.8rem' }}
            aria-label={`${post.isPinned ? 'Unpin' : 'Pin'} post by ${displayName}`}
            onClick={() => onTogglePin(post)}
          >
            <Pin size={13} aria-hidden="true" />
            <span>{post.isPinned ? 'Unpin' : 'Pin'}</span>
          </button>
        )}
      </footer>
    </article>
  );
}
