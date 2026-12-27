import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  BadgeCheck,
  BellOff,
  BellRing,
  Check,
  ExternalLink,
  Flag,
  Globe,
  Layers,
  Lock,
  MapPin,
  MessageSquare,
  MoreVertical,
  Pin,
  PinOff,
  Repeat2,
  Share2,
  Trash2,
  Unlock,
  Users,
  Waypoints,
} from 'lucide-react';
import { useGPlus } from '../../App';
import { DEFAULT_CIRCLES } from '../circles-profile/utils';
import {
  db,
  formatActionError,
  handleFirestoreError,
  normalizeTimestamp,
  OperationType,
} from '../../lib/firebase';
import type { Post, PostComment } from '../../types/gplus';
import { FormattedText } from './FormattedText';
import {
  formatRelativeTime,
  getCirclesForUser,
  getInitials,
  safeFirestoreImageUrl,
  safeHref,
  safeImageSrc,
  toggleUidSet,
} from './utils';

interface PostCardProps {
  post: Post;
  onRequestReshare: (post: Post) => void;
  onRequestDelete: (post: Post) => void;
  defaultExpandedComments?: boolean;
  isMuted?: boolean;
}

export function PostCard({
  post,
  onRequestReshare,
  onRequestDelete,
  defaultExpandedComments = false,
  isMuted = false,
}: PostCardProps) {
  const {
    user,
    privateProfile,
    publicUsers,
    posts,
    comments: globalComments,
    communities,
    collections,
    navigate,
    ensureSignedIn,
    authedPost,
    showToast,
    showError,
  } = useGPlus();

  const uid = user?.uid ?? null;
  const isAuthor = Boolean(uid && post.authorId === uid);
  const plusOneBy = useMemo(() => (Array.isArray(post.plusOneBy) ? post.plusOneBy : []), [post.plusOneBy]);
  const hasPlusOne = Boolean(uid && plusOneBy.includes(uid));

  const [popAnim, setPopAnim] = useState(false);
  const [plusBusy, setPlusBusy] = useState(false);
  const [pollBusy, setPollBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(defaultExpandedComments);
  const [liveComments, setLiveComments] = useState<PostComment[]>([]);
  const [commentText, setCommentText] = useState('');
  const [commentSubmitting, setCommentSubmitting] = useState(false);
  const [commentPlusBusyId, setCommentPlusBusyId] = useState<string | null>(null);

  const reactId = useId();
  const menuTriggerId = `post-menu-btn-${reactId}`;
  const menuPopoverId = `post-menu-pop-${reactId}`;
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const menuPopoverRef = useRef<HTMLDivElement>(null);
  const menuListRef = useRef<HTMLDivElement>(null);

  const authorCircles = useMemo(
    () => getCirclesForUser(privateProfile, post.authorId),
    [privateProfile, post.authorId]
  );

  const parentPost = useMemo(
    () => (post.parentPostId ? posts.find((p) => p.id === post.parentPostId) ?? null : null),
    [post.parentPostId, posts]
  );

  const community = useMemo(
    () => (post.communityId ? communities.find((c) => c.id === post.communityId) ?? null : null),
    [post.communityId, communities]
  );
  const isCommunityMod = Boolean(
    uid &&
      community &&
      (community.ownerId === uid || (community.moderatorIds || []).includes(uid))
  );
  const canPinPost = Boolean(
    isAuthor ? !post.communityId || isCommunityMod : isCommunityMod
  );

  const collectionDoc = useMemo(
    () => (post.collectionId ? collections.find((c) => c.id === post.collectionId) ?? null : null),
    [post.collectionId, collections]
  );

  // Merge shared comments with live per-post comments when expanded
  const postComments = useMemo(() => {
    const map = new Map<string, PostComment>();
    for (const c of globalComments) {
      if (c.postId === post.id) map.set(c.id, c);
    }
    for (const c of liveComments) {
      map.set(c.id, c);
    }
    return Array.from(map.values()).sort((a, b) =>
      String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
    );
  }, [globalComments, liveComments, post.id]);

  // Attach real-time comment listener when expanded and signed in
  useEffect(() => {
    if (!commentsOpen || !uid) return;
    const q =
      post.visibility === 'public'
        ? query(
            collection(db, 'comments'),
            where('postId', '==', post.id),
            where('postVisibility', '==', 'public')
          )
        : post.authorId === uid
          ? query(
              collection(db, 'comments'),
              where('postId', '==', post.id),
              where('postAuthorId', '==', uid)
            )
          : query(
              collection(db, 'comments'),
              where('postId', '==', post.id),
              where('postAllowedUserIds', 'array-contains', uid)
            );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setLiveComments(
          snap.docs.map((d) => {
            const raw = d.data() as Record<string, unknown>;
            return {
              id: d.id,
              ...raw,
              createdAt: normalizeTimestamp(raw.createdAt),
            } as PostComment;
          })
        );
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, `comments?postId=${post.id}`);
        } catch {
          // Keep merged feed comments visible if real-time listener is rejected
        }
      }
    );
    return () => unsub();
  }, [commentsOpen, post.authorId, post.id, post.visibility, uid]);

  // Popover toggle event sync + legacy fallback positioning + focusgroup menu roles fallback
  useEffect(() => {
    const popEl = menuPopoverRef.current;
    const listEl = menuListRef.current;
    if (!popEl) return;

    const supportsAnchor =
      typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('position-area', 'block-end');

    const positionFallback = () => {
      if (supportsAnchor || !menuTriggerRef.current) return;
      const rect = menuTriggerRef.current.getBoundingClientRect();
      const menuWidth = 220;
      const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
      const top = Math.min(rect.bottom + 4, window.innerHeight - 240);
      popEl.style.setProperty('--gs-menu-left', `${left}px`);
      popEl.style.setProperty('--gs-menu-top', `${Math.max(8, top)}px`);
    };

    const onToggle = () => {
      const open = popEl.matches?.(':popover-open') ?? popEl.classList.contains(':popover-open');
      setMenuOpen(open);
      if (open) {
        positionFallback();
        const firstFocusable = popEl.querySelector<HTMLElement>('button:not(:disabled), a[href]');
        firstFocusable?.focus();
      }
    };

    popEl.addEventListener('toggle', onToggle);

    // Fallback ARIA menu roles & arrow-key nav when native focusgroup is unsupported
    const hasNativeFocusGroup =
      typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype;
    if (!hasNativeFocusGroup && listEl) {
      listEl.setAttribute('role', 'menu');
      listEl.querySelectorAll('button, a').forEach((node) => {
        if (!node.getAttribute('role')) {
          node.setAttribute('role', 'menuitem');
        }
      });
    }

    return () => {
      popEl.removeEventListener('toggle', onToggle);
    };
  }, [isAuthor, isMuted, post.commentsLocked, post.resharesDisabled, post.isPinned]);

  const closeMenu = useCallback(() => {
    const popEl = menuPopoverRef.current as (HTMLDivElement & { hidePopover?: () => void }) | null;
    try {
      if (popEl?.hidePopover && (popEl.matches?.(':popover-open') ?? false)) {
        popEl.hidePopover();
      }
    } catch {
      // Ignore if already closed
    }
    setMenuOpen(false);
  }, []);

  const handleMenuTriggerClick = () => {
    const supportsInvoker =
      typeof HTMLButtonElement !== 'undefined' && 'commandForElement' in HTMLButtonElement.prototype;
    if (supportsInvoker) return;
    const popEl = menuPopoverRef.current as (HTMLDivElement & { togglePopover?: () => void }) | null;
    try {
      popEl?.togglePopover?.();
    } catch {
      setMenuOpen((prev) => !prev);
    }
  };

  const handleMenuKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const hasNativeFocusGroup =
      typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype;
    if (hasNativeFocusGroup) return;
    const listEl = menuListRef.current;
    if (!listEl) return;
    const items = Array.from(listEl.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]'));
    if (items.length === 0) return;
    const currentIdx = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      items[(currentIdx + 1 + items.length) % items.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      items[(currentIdx - 1 + items.length) % items.length]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      items[items.length - 1]?.focus();
    }
  };

  const handleLinkNav = (href: string, e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    closeMenu();
    navigate(href);
  };

  const handlePlusOne = async () => {
    if (plusBusy) return;
    const signedUser = await ensureSignedIn();
    if (!signedUser) return;

    setPlusBusy(true);
    const { nextList, active } = toggleUidSet(post.plusOneBy, signedUser.uid);
    const count = Math.max(0, (Number(post.plusOneCount) || 0) + (active ? 1 : -1));

    if (active) {
      setPopAnim(false);
      requestAnimationFrame(() => setPopAnim(true));
    }

    try {
      await updateDoc(doc(db, 'posts', post.id), {
        plusOneBy: nextList,
        plusOneCount: count,
        updatedAt: new Date().toISOString(),
      });

      if (active && post.authorId !== signedUser.uid) {
        void authedPost('/api/notifications/emit', {
          recipientId: post.authorId,
          category: 'social',
          type: 'plus_one',
          postId: post.id,
        }).catch(() => {});
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `posts/${post.id}`);
      } catch {
        showError(formatActionError('Could not update +1 right now. Please try again.', err));
      }
    } finally {
      setPlusBusy(false);
    }
  };

  const handlePollVote = async (optionId: string) => {
    if (pollBusy || !post.poll) return;
    const signedUser = await ensureSignedIn();
    if (!signedUser) return;

    setPollBusy(true);
    try {
      const multi = Boolean(post.poll.multiSelect);
      const nextOptions = post.poll.options.map((opt) => {
        const currentVotes = Array.isArray(opt.votes) ? opt.votes : [];
        if (opt.id === optionId) {
          const set = new Set(currentVotes);
          if (set.has(signedUser.uid)) {
            set.delete(signedUser.uid);
          } else {
            set.add(signedUser.uid);
          }
          return { ...opt, votes: Array.from(set) };
        }
        if (!multi) {
          return { ...opt, votes: currentVotes.filter((v) => v !== signedUser.uid) };
        }
        return opt;
      });

      await updateDoc(doc(db, 'posts', post.id), {
        poll: {
          ...post.poll,
          options: nextOptions,
        },
        updatedAt: new Date().toISOString(),
      });
      showToast('Vote recorded.');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `posts/${post.id}`);
      } catch {
        showError(formatActionError('Could not save your poll vote.', err));
      }
    } finally {
      setPollBusy(false);
    }
  };

  const handleToggleCommentsLocked = async () => {
    closeMenu();
    const signedUser = await ensureSignedIn();
    if (!signedUser || signedUser.uid !== post.authorId) return;
    try {
      const next = !post.commentsLocked;
      await updateDoc(doc(db, 'posts', post.id), {
        commentsLocked: next,
        updatedAt: new Date().toISOString(),
      });
      showToast(next ? 'Comments locked.' : 'Comments unlocked.');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `posts/${post.id}`);
      } catch {
        showError(formatActionError('Could not update comment settings.', err));
      }
    }
  };

  const handleToggleResharesDisabled = async () => {
    closeMenu();
    const signedUser = await ensureSignedIn();
    if (!signedUser || signedUser.uid !== post.authorId) return;
    try {
      const next = !post.resharesDisabled;
      await updateDoc(doc(db, 'posts', post.id), {
        resharesDisabled: next,
        updatedAt: new Date().toISOString(),
      });
      showToast(next ? 'Reshares disabled.' : 'Reshares enabled.');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `posts/${post.id}`);
      } catch {
        showError(formatActionError('Could not update reshare settings.', err));
      }
    }
  };

  const handleTogglePin = async () => {
    closeMenu();
    const signedUser = await ensureSignedIn();
    if (!signedUser || signedUser.uid !== post.authorId) return;
    try {
      const next = !post.isPinned;
      await updateDoc(doc(db, 'posts', post.id), {
        isPinned: next,
        updatedAt: new Date().toISOString(),
      });
      showToast(next ? 'Post pinned to top of stream.' : 'Post unpinned.');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `posts/${post.id}`);
      } catch {
        showError(formatActionError('Could not update pin state.', err));
      }
    }
  };

  const handleToggleMute = async () => {
    closeMenu();
    const signedUser = await ensureSignedIn();
    if (!signedUser) return;
    try {
      const currentMuted = Array.isArray(privateProfile?.mutedPostIds)
        ? privateProfile.mutedPostIds
        : [];
      const set = new Set(currentMuted);
      const nextMuted = !set.has(post.id);
      if (nextMuted) {
        set.add(post.id);
      } else {
        set.delete(post.id);
      }
      const nextMutedList = Array.from(set).slice(0, 200);
      const nowIso = new Date().toISOString();
      const privRef = doc(db, 'users_private', signedUser.uid);
      if (privateProfile) {
        await updateDoc(privRef, {
          mutedPostIds: nextMutedList,
          updatedAt: nowIso,
        });
      } else {
        await setDoc(privRef, {
          uid: signedUser.uid,
          email: signedUser.email || '',
          circles: DEFAULT_CIRCLES,
          pinnedSparks: ['Photography', 'Retro Computing'],
          mutedPostIds: nextMutedList,
          profileVisitors: [],
          notificationsPrefs: { social: true, game: true, sounds: true },
          updatedAt: nowIso,
        });
      }
      showToast(nextMuted ? 'Post muted from your stream.' : 'Post unmuted.');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `users_private/${signedUser.uid}`);
      } catch {
        showError(formatActionError('Could not update muted posts.', err));
      }
    }
  };

  const handleCommentSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (commentSubmitting || post.commentsLocked) return;
    const trimmed = commentText.trim();
    if (!trimmed) return;

    const signedUser = await ensureSignedIn();
    if (!signedUser) return;

    setCommentSubmitting(true);
    try {
      const now = new Date().toISOString();
      const authorDoc = publicUsers.find((u) => u.uid === signedUser.uid);
      const safeAuthorName =
        (signedUser.displayName || authorDoc?.displayName || 'Google+ User').trim().slice(0, 100) ||
        'Google+ User';
      const safeAuthorAvatar =
        safeFirestoreImageUrl(signedUser.photoURL || authorDoc?.photoURL || '') || '';
      const payload = {
        postId: post.id,
        postVisibility: post.visibility,
        postAuthorId: post.authorId,
        postAllowedUserIds: Array.isArray(post.allowedUserIds) ? post.allowedUserIds : [],
        authorId: signedUser.uid,
        authorName: safeAuthorName,
        authorAvatar: safeAuthorAvatar,
        authorVerified: Boolean(authorDoc?.verified),
        text: trimmed.slice(0, 4000),
        plusOneBy: [],
        plusOneCount: 0,
        createdAt: now,
      };
      const docRef = await addDoc(collection(db, 'comments'), payload);
      setLiveComments((prev) => [
        ...prev.filter((c) => c.id !== docRef.id),
        { id: docRef.id, ...payload },
      ]);
      setCommentText('');

      void authedPost('/api/counters/sync', { type: 'comment', postId: post.id }).catch(() => {});

      if (post.authorId !== signedUser.uid) {
        void authedPost('/api/notifications/emit', {
          recipientId: post.authorId,
          category: 'social',
          type: 'comment',
          postId: post.id,
          commentId: docRef.id,
        }).catch(() => {});
      }

      showToast('Comment posted.');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, 'comments');
      } catch {
        showError(formatActionError('Could not post your comment. Please try again.', err));
      }
    } finally {
      setCommentSubmitting(false);
    }
  };

  const handleCommentPlusOne = async (comment: PostComment) => {
    if (commentPlusBusyId) return;
    const signedUser = await ensureSignedIn();
    if (!signedUser) return;

    setCommentPlusBusyId(comment.id);
    const { nextList, active } = toggleUidSet(comment.plusOneBy, signedUser.uid);
    const count = Math.max(0, (Number(comment.plusOneCount) || 0) + (active ? 1 : -1));
    try {
      await updateDoc(doc(db, 'comments', comment.id), {
        plusOneBy: nextList,
        plusOneCount: count,
      });
      setLiveComments((prev) =>
        prev.map((c) => (c.id === comment.id ? { ...c, plusOneBy: nextList, plusOneCount: count } : c))
      );
      if (active && comment.authorId !== signedUser.uid) {
        void authedPost('/api/notifications/emit', {
          recipientId: comment.authorId,
          category: 'social',
          type: 'plus_one_comment',
          commentId: comment.id,
        }).catch(() => {});
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `comments/${comment.id}`);
      } catch {
        showError(formatActionError('Could not update +1 on comment.', err));
      }
    } finally {
      setCommentPlusBusyId(null);
    }
  };

  const avatarSrc = safeImageSrc(post.authorAvatar);
  const validMedia = (Array.isArray(post.mediaUrls) ? post.mediaUrls : [])
    .map((u) => safeImageSrc(u))
    .filter((u): u is string => Boolean(u));

  const linkHref = safeHref(post.linkPreview?.url);
  const linkImg = safeImageSrc(post.linkPreview?.imageUrl);

  const totalPollVotes = useMemo(() => {
    if (!post.poll) return 0;
    return post.poll.options.reduce((sum, opt) => sum + (Array.isArray(opt.votes) ? opt.votes.length : 0), 0);
  }, [post.poll]);

  const ripplesTargetId = post.rootPostId || post.id;
  const displayedCommentCount = Math.max(Number(post.commentsCount) || 0, postComments.length);

  return (
    <article
      className={`gs-post${post.isPinned ? ' gs-post--pinned' : ''}${isMuted ? ' gs-post--muted' : ''}`}
      aria-label={`Post by ${post.asPageName || post.authorName}`}
    >
      {/* Direct child 1: Header */}
      <header className="gs-post-header">
        <a
          href={`/u/${encodeURIComponent(post.authorId)}`}
          onClick={(e) => handleLinkNav(`/u/${encodeURIComponent(post.authorId)}`, e)}
          aria-label={`View ${post.authorName}'s profile`}
        >
          {avatarSrc ? (
            <img
              src={avatarSrc}
              alt=""
              width={40}
              height={40}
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
                background: 'var(--gplus-red)',
                color: '#ffffff',
                fontWeight: 700,
                fontSize: '0.85rem',
              }}
            >
              {getInitials(post.authorName)}
            </span>
          )}
        </a>

        <div className="gs-post-meta-col">
          <div className="gs-post-author-line">
            <a
              href={`/u/${encodeURIComponent(post.authorId)}`}
              className="gs-post-author-link"
              onClick={(e) => handleLinkNav(`/u/${encodeURIComponent(post.authorId)}`, e)}
            >
              <span>{post.authorName}</span>
            </a>
            {post.authorVerified && (
              <span className="gs-verified-badge" role="img" aria-label="Verified profile">
                <BadgeCheck size={16} aria-hidden="true" />
              </span>
            )}
            {post.asPageName && (
              <a
                href={post.asPageId ? `/pages/${encodeURIComponent(post.asPageId)}` : '/pages'}
                className="gplus-pill gplus-pill--verified"
                onClick={(e) =>
                  handleLinkNav(post.asPageId ? `/pages/${encodeURIComponent(post.asPageId)}` : '/pages', e)
                }
              >
                <Flag size={12} aria-hidden="true" />
                <span>{post.asPageName} Page</span>
              </a>
            )}
            {post.isPinned && (
              <span className="gplus-pill">
                <Pin size={11} aria-hidden="true" />
                Pinned
              </span>
            )}
            {isMuted && <span className="gplus-pill">Muted</span>}
          </div>

          <div className="gs-post-subline">
            <time dateTime={post.createdAt}>{formatRelativeTime(post.createdAt)}</time>
            <span aria-hidden="true">·</span>
            {post.visibility === 'public' ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, flexWrap: 'wrap' }}>
                <Globe size={12} aria-hidden="true" />
                Public
                {community && (
                  <>
                    <span aria-hidden="true">·</span>
                    <a
                      href={`/communities/${encodeURIComponent(community.id)}`}
                      onClick={(e) => handleLinkNav(`/communities/${encodeURIComponent(community.id)}`, e)}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
                    >
                      <Users size={12} aria-hidden="true" />
                      {community.name}
                      {post.communityCategory ? ` · ${post.communityCategory}` : ''}
                    </a>
                  </>
                )}
                {!community && collectionDoc && (
                  <>
                    <span aria-hidden="true">·</span>
                    <a
                      href={`/collections/${encodeURIComponent(collectionDoc.id)}`}
                      onClick={(e) => handleLinkNav(`/collections/${encodeURIComponent(collectionDoc.id)}`, e)}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
                    >
                      <Layers size={12} aria-hidden="true" />
                      {collectionDoc.name}
                    </a>
                  </>
                )}
              </span>
            ) : post.visibility === 'circles' ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <Users size={12} aria-hidden="true" />
                Limited to Circles
              </span>
            ) : post.visibility === 'community' && community ? (
              <a
                href={`/communities/${encodeURIComponent(community.id)}`}
                onClick={(e) => handleLinkNav(`/communities/${encodeURIComponent(community.id)}`, e)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
              >
                <Users size={12} aria-hidden="true" />
                {community.name}
                {post.communityCategory ? ` · ${post.communityCategory}` : ''}
              </a>
            ) : post.visibility === 'collection' && collectionDoc ? (
              <a
                href={`/collections/${encodeURIComponent(collectionDoc.id)}`}
                onClick={(e) => handleLinkNav(`/collections/${encodeURIComponent(collectionDoc.id)}`, e)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
              >
                <Layers size={12} aria-hidden="true" />
                {collectionDoc.name}
              </a>
            ) : (
              <span>Shared</span>
            )}

            {authorCircles.length > 0 && (
              <span className="gs-personal-badge">
                {authorCircles[0].name}
              </span>
            )}
          </div>
        </div>

        <div className="gs-post-menu-wrap">
          <button
            ref={menuTriggerRef}
            id={menuTriggerId}
            type="button"
            className="gs-icon-action"
            aria-label={`More options for post by ${post.authorName}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={handleMenuTriggerClick}
            {...({
              commandfor: menuPopoverId,
              command: 'toggle-popover',
            } as Record<string, string>)}
          >
            <MoreVertical size={18} aria-hidden="true" />
          </button>
          <div
            ref={menuPopoverRef}
            id={menuPopoverId}
            className="gs-post-menu-popover"
            {...({ popover: 'auto' } as Record<string, string>)}
          >
            <div
              ref={menuListRef}
              className="gplus-menu-list"
              aria-labelledby={menuTriggerId}
              onKeyDown={handleMenuKeyDown}
              {...({ focusgroup: 'menu nomemory' } as Record<string, string>)}
            >
              {post.visibility === 'public' && (
                <a
                  href={`/ripples/${encodeURIComponent(ripplesTargetId)}`}
                  className="gplus-menu-item"
                  onClick={(e) => handleLinkNav(`/ripples/${encodeURIComponent(ripplesTargetId)}`, e)}
                >
                  <Waypoints size={16} aria-hidden="true" />
                  <span>View Ripples</span>
                </a>
              )}

              <button
                type="button"
                className="gplus-menu-item"
                onClick={() => void handleToggleMute()}
              >
                {isMuted ? (
                  <>
                    <BellRing size={16} aria-hidden="true" />
                    <span>Unmute post</span>
                  </>
                ) : (
                  <>
                    <BellOff size={16} aria-hidden="true" />
                    <span>Mute post</span>
                  </>
                )}
              </button>

              {isAuthor && (
                <>
                  <hr className="gplus-menu-sep" aria-hidden="true" />
                  <button
                    type="button"
                    className="gplus-menu-item"
                    onClick={() => void handleToggleCommentsLocked()}
                  >
                    {post.commentsLocked ? (
                      <>
                        <Unlock size={16} aria-hidden="true" />
                        <span>Unlock comments</span>
                      </>
                    ) : (
                      <>
                        <Lock size={16} aria-hidden="true" />
                        <span>Lock comments</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    className="gplus-menu-item"
                    onClick={() => void handleToggleResharesDisabled()}
                  >
                    <Repeat2 size={16} aria-hidden="true" />
                    <span>{post.resharesDisabled ? 'Enable reshares' : 'Disable reshares'}</span>
                  </button>
                  {canPinPost && (
                    <button
                      type="button"
                      className="gplus-menu-item"
                      onClick={() => void handleTogglePin()}
                    >
                      {post.isPinned ? (
                        <>
                          <PinOff size={16} aria-hidden="true" />
                          <span>Unpin post</span>
                        </>
                      ) : (
                        <>
                          <Pin size={16} aria-hidden="true" />
                          <span>Pin post</span>
                        </>
                      )}
                    </button>
                  )}
                  <hr className="gplus-menu-sep" aria-hidden="true" />
                  <button
                    type="button"
                    className="gplus-menu-item"
                    style={{ color: '#c5221f' }}
                    onClick={() => {
                      closeMenu();
                      onRequestDelete(post);
                    }}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                    <span>Delete post</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Direct child 2: Content */}
      <div className="gs-post-content-wrap">
        {post.reshareNote && (
          <p className="gs-post-text">
            <FormattedText text={post.reshareNote} users={publicUsers} onNavigate={navigate} />
          </p>
        )}

        {(post.parentPostId || post.rootPostId) && (
          <div className="gs-reshare-block">
            <div className="gs-reshare-header">
              <Repeat2 size={14} aria-hidden="true" />
              <span>
                Reshared via{' '}
                {parentPost ? (
                  <a
                    href={`/u/${encodeURIComponent(parentPost.authorId)}`}
                    onClick={(e) => handleLinkNav(`/u/${encodeURIComponent(parentPost.authorId)}`, e)}
                    style={{ fontWeight: 700 }}
                  >
                    {parentPost.authorName}
                  </a>
                ) : (
                  <strong>original post</strong>
                )}
              </span>
              {post.visibility === 'public' && (
                <>
                  <span aria-hidden="true">·</span>
                  <a
                    href={`/ripples/${encodeURIComponent(ripplesTargetId)}`}
                    onClick={(e) => handleLinkNav(`/ripples/${encodeURIComponent(ripplesTargetId)}`, e)}
                  >
                    See ripple path
                  </a>
                </>
              )}
            </div>
            {parentPost && parentPost.content !== post.content && (
              <p className="gs-reshare-excerpt gplus-clamp-3">{parentPost.content}</p>
            )}
          </div>
        )}

        <p className="gs-post-text">
          <FormattedText text={post.content} users={publicUsers} onNavigate={navigate} />
        </p>

        {/* Media Gallery */}
        {validMedia.length > 0 && (
          <div className={`gs-media-grid ${validMedia.length === 1 ? 'gs-media-grid--1' : 'gs-media-grid--multi'}`}>
            {validMedia.slice(0, 4).map((src, idx) => (
              <img
                key={`${post.id}-media-${idx}`}
                src={src}
                alt={`Attached media ${idx + 1} from ${post.authorName}`}
                className="gs-media-img"
                width={800}
                height={420}
                loading={idx === 0 && post.isPinned ? 'eager' : 'lazy'}
              />
            ))}
          </div>
        )}

        {/* Link Preview Card */}
        {post.linkPreview && linkHref && (
          <a
            href={linkHref}
            target="_blank"
            rel="noopener noreferrer"
            className="gs-link-card"
          >
            {linkImg && (
              <img src={linkImg} alt="" className="gs-link-card-img" width={640} height={280} loading="lazy" />
            )}
            <div className="gs-link-card-body">
              <span className="gs-link-card-domain">
                <ExternalLink size={12} aria-hidden="true" />
                {post.linkPreview.domain || linkHref}
              </span>
              <span className="gs-link-card-title">{post.linkPreview.title}</span>
              {post.linkPreview.description && (
                <p className="gs-link-card-desc gplus-clamp-3">{post.linkPreview.description}</p>
              )}
            </div>
          </a>
        )}

        {/* Interactive Poll */}
        {post.poll && Array.isArray(post.poll.options) && post.poll.options.length > 0 && (
          <div className="gs-poll" role="group" aria-label={post.poll.question || 'Poll'}>
            {post.poll.question && <p className="gs-poll-question">{post.poll.question}</p>}
            {post.poll.options.map((opt) => {
              const votes = Array.isArray(opt.votes) ? opt.votes : [];
              const voted = Boolean(uid && votes.includes(uid));
              const pct = totalPollVotes > 0 ? Math.round((votes.length / totalPollVotes) * 100) : 0;
              return (
                <button
                  key={opt.id}
                  type="button"
                  className="gs-poll-option"
                  aria-pressed={voted}
                  disabled={pollBusy}
                  onClick={() => void handlePollVote(opt.id)}
                >
                  <span
                    className="gs-poll-bar"
                    style={{ inlineSize: `${pct}%` }}
                    aria-hidden="true"
                  />
                  <span className="gs-poll-label">
                    {voted && <Check size={15} aria-hidden="true" />}
                    <span>{opt.label}</span>
                  </span>
                  <span className="gs-poll-pct">
                    {pct}% ({votes.length})
                  </span>
                </button>
              );
            })}
            <span className="gs-poll-footer">
              {totalPollVotes} {totalPollVotes === 1 ? 'vote' : 'votes'}
              {post.poll.multiSelect ? ' · Multiple choices allowed' : ' · Click an option to vote'}
            </span>
          </div>
        )}

        {/* Location Check-in Pill */}
        {post.location?.name && (
          <a
            href="/local"
            className="gs-location-pill"
            onClick={(e) => handleLinkNav('/local', e)}
          >
            <MapPin size={14} aria-hidden="true" />
            <span>
              Checked in at <strong>{post.location.name}</strong>
              {post.location.address ? ` — ${post.location.address}` : ''}
            </span>
          </a>
        )}
      </div>

      {/* Direct child 3: Footer Actions & Comments */}
      <footer className="gs-post-footer">
        <div className="gs-post-actions">
          <button
            type="button"
            className={`gplus-plusone-btn gs-plusone-anim${popAnim ? ' gs-plusone-anim--pop' : ''}`}
            aria-pressed={hasPlusOne}
            aria-label={`${hasPlusOne ? 'Remove +1 from' : '+1'} post by ${post.authorName} (${post.plusOneCount || 0})`}
            disabled={plusBusy}
            onClick={() => void handlePlusOne()}
          >
            <span>+1</span>
            <span>{post.plusOneCount || 0}</span>
          </button>

          <button
            type="button"
            className="gs-action-btn"
            aria-expanded={commentsOpen}
            aria-label={`${commentsOpen ? 'Hide' : 'Show'} comments on post by ${post.authorName} (${displayedCommentCount})`}
            onClick={() => setCommentsOpen((prev) => !prev)}
          >
            <MessageSquare size={15} aria-hidden="true" />
            <span>{displayedCommentCount}</span>
          </button>

          <button
            type="button"
            className="gs-action-btn"
            disabled={
              post.resharesDisabled ||
              post.visibility === 'community' ||
              post.visibility === 'collection'
            }
            aria-label={
              post.resharesDisabled
                ? `Reshares disabled for post by ${post.authorName}`
                : post.visibility === 'community' || post.visibility === 'collection'
                  ? 'Resharing unavailable for private group posts'
                  : `Reshare post by ${post.authorName} (${post.reshareCount || 0})`
            }
            onClick={() => onRequestReshare(post)}
          >
            <Share2 size={15} aria-hidden="true" />
            <span>{post.resharesDisabled ? 'Off' : post.reshareCount || 0}</span>
          </button>

          {post.visibility === 'public' && (
            <a
              href={`/ripples/${encodeURIComponent(ripplesTargetId)}`}
              className="gs-ripples-link"
              aria-label={`View Ripples for post by ${post.authorName}`}
              onClick={(e) => handleLinkNav(`/ripples/${encodeURIComponent(ripplesTargetId)}`, e)}
            >
              <Waypoints size={15} aria-hidden="true" />
              <span>View Ripples</span>
            </a>
          )}
        </div>

        {commentsOpen && (
          <div className="gs-comments">
            {postComments.length === 0 ? (
              <p className="gplus-card-meta" style={{ margin: 0 }}>
                No comments yet. Start the conversation below.
              </p>
            ) : (
              <ul className="gs-comment-list">
                {postComments.map((comment) => {
                  const cAvatar = safeImageSrc(comment.authorAvatar);
                  const cPlusList = Array.isArray(comment.plusOneBy) ? comment.plusOneBy : [];
                  const cHasPlus = Boolean(uid && cPlusList.includes(uid));
                  return (
                    <li key={comment.id} className="gs-comment">
                      <a
                        href={`/u/${encodeURIComponent(comment.authorId)}`}
                        onClick={(e) => handleLinkNav(`/u/${encodeURIComponent(comment.authorId)}`, e)}
                        aria-label={`View ${comment.authorName}'s profile`}
                      >
                        {cAvatar ? (
                          <img
                            src={cAvatar}
                            alt=""
                            width={24}
                            height={24}
                            className="gplus-avatar gplus-avatar--sm"
                          />
                        ) : (
                          <span
                            className="gplus-avatar gplus-avatar--sm"
                            aria-hidden="true"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              background: 'var(--gplus-blue)',
                              color: '#fff',
                              fontSize: '0.65rem',
                              fontWeight: 700,
                            }}
                          >
                            {getInitials(comment.authorName)}
                          </span>
                        )}
                      </a>
                      <div className="gs-comment-body">
                        <div className="gs-comment-head">
                          <a
                            href={`/u/${encodeURIComponent(comment.authorId)}`}
                            className="gs-comment-author"
                            onClick={(e) => handleLinkNav(`/u/${encodeURIComponent(comment.authorId)}`, e)}
                          >
                            {comment.authorName}
                          </a>
                          {comment.authorVerified && (
                            <span className="gs-verified-badge" role="img" aria-label="Verified">
                              <BadgeCheck size={13} aria-hidden="true" />
                            </span>
                          )}
                          <time dateTime={comment.createdAt} className="gs-comment-time">
                            {formatRelativeTime(comment.createdAt)}
                          </time>
                        </div>
                        <p className="gs-comment-text">
                          <FormattedText text={comment.text} users={publicUsers} onNavigate={navigate} />
                        </p>
                        <div className="gs-comment-actions">
                          <button
                            type="button"
                            className="gs-comment-plusone"
                            aria-pressed={cHasPlus}
                            aria-label={`${cHasPlus ? 'Remove +1 from' : '+1'} comment by ${comment.authorName}`}
                            disabled={commentPlusBusyId === comment.id}
                            onClick={() => void handleCommentPlusOne(comment)}
                          >
                            +1{comment.plusOneCount > 0 ? ` (${comment.plusOneCount})` : ''}
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {post.commentsLocked ? (
              <p className="gs-locked-note" style={{ margin: 0 }}>
                <Lock size={13} aria-hidden="true" />
                The author has locked comments on this post.
              </p>
            ) : (
              <form className="gs-comment-form" onSubmit={(e) => void handleCommentSubmit(e)}>
                <label htmlFor={`comment-input-${reactId}`} className="visually-hidden">
                  Add a comment on {post.authorName}&apos;s post
                </label>
                <input
                  id={`comment-input-${reactId}`}
                  type="text"
                  className="gs-comment-input"
                  placeholder="Add a comment..."
                  value={commentText}
                  maxLength={4000}
                  enterKeyHint="send"
                  onChange={(e) => setCommentText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && e.nativeEvent.isComposing) {
                      e.preventDefault();
                    }
                  }}
                />
                <button
                  type="submit"
                  className="gplus-btn gplus-btn--blue"
                  disabled={commentSubmitting || !commentText.trim()}
                >
                  {commentSubmitting ? 'Posting…' : 'Post'}
                </button>
              </form>
            )}
          </div>
        )}
      </footer>
    </article>
  );
}
