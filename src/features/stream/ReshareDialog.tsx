import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { addDoc, collection } from 'firebase/firestore';
import { Globe, Repeat2, Users, X } from 'lucide-react';
import { useGPlus } from '../../App';
import { db, formatActionError, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { Post, PostVisibility } from '../../types/gplus';
import { extractHashtags, extractMentionedUserIds, safeFirestoreImageUrl, truncateText } from './utils';

interface ReshareDialogProps {
  post: Post | null;
  onClose: () => void;
}

export function ReshareDialog({ post, onClose }: ReshareDialogProps) {
  const {
    user,
    privateProfile,
    publicUsers,
    activeIdentity,
    ensureSignedIn,
    authedPost,
    refreshPublicFeed,
    showToast,
  } = useGPlus();

  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const noteId = useId();
  const [note, setNote] = useState('');
  const [audience, setAudience] = useState<'public' | 'circles'>('public');
  const [selectedCircleIds, setSelectedCircleIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const circles = useMemo(() => privateProfile?.circles ?? [], [privateProfile?.circles]);
  const isPrivateGroupPost = Boolean(
    post && (post.visibility === 'community' || post.visibility === 'collection')
  );
  const isCirclesOnlyPost = Boolean(post && post.visibility === 'circles');

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;

    if (post) {
      setNote('');
      setSubmitError(null);
      setAudience(post.visibility === 'circles' ? 'circles' : 'public');
      setSelectedCircleIds([]);
      if (!dlg.open) {
        dlg.showModal();
      }
    } else if (dlg.open) {
      dlg.close();
    }
  }, [post]);

  // Native closedby fallback for Safari pointerdown+pointerup outside rect
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;

    const supportsClosedBy =
      typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype;

    let startedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const rect = dlg.getBoundingClientRect();
      return (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      );
    };

    const onDown = (e: PointerEvent) => {
      startedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (startedOutside && isOutside(e) && !submitting) {
        dlg.close();
      }
      startedOutside = false;
    };

    const onCloseEvent = () => {
      dlg.returnValue = '';
      onClose();
    };

    dlg.addEventListener('close', onCloseEvent);
    if (!supportsClosedBy) {
      dlg.addEventListener('pointerdown', onDown);
      dlg.addEventListener('pointerup', onUp);
    }

    return () => {
      dlg.removeEventListener('close', onCloseEvent);
      if (!supportsClosedBy) {
        dlg.removeEventListener('pointerdown', onDown);
        dlg.removeEventListener('pointerup', onUp);
      }
    };
  }, [onClose, submitting]);

  const toggleCircle = (circleId: string) => {
    setSelectedCircleIds((prev) =>
      prev.includes(circleId) ? prev.filter((id) => id !== circleId) : [...prev, circleId]
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!post || submitting) return;
    setSubmitError(null);

    if (post.visibility === 'community' || post.visibility === 'collection') {
      setSubmitError('Private community or collection posts cannot be reshared outside their group.');
      return;
    }

    const signedUser = await ensureSignedIn();
    if (!signedUser) {
      setSubmitError('Sign in with Google to reshare posts.');
      return;
    }

    const effectiveAudience: 'public' | 'circles' =
      post.visibility === 'circles' ? 'circles' : audience;

    if (effectiveAudience === 'circles' && selectedCircleIds.length === 0) {
      setSubmitError('Select at least one Circle to reshare.');
      return;
    }

    setSubmitting(true);
    try {
      const now = new Date().toISOString();
      const authorDoc = publicUsers.find((u) => u.uid === signedUser.uid);
      const allowedSet = new Set<string>();
      if (effectiveAudience === 'circles') {
        for (const cid of selectedCircleIds.slice(0, 20)) {
          const found = circles.find((c) => c.id === cid);
          for (const memberId of found?.memberIds ?? []) {
            allowedSet.add(memberId);
          }
        }
        if (post.visibility === 'circles') {
          const parentAllowed = new Set([...(post.allowedUserIds || []), post.authorId]);
          for (const memberId of Array.from(allowedSet)) {
            if (!parentAllowed.has(memberId)) allowedSet.delete(memberId);
          }
        }
      }

      const trimmedNote = note.trim().slice(0, 2000);
      const rootPostId = post.rootPostId || post.id;
      const visibility: PostVisibility = effectiveAudience === 'circles' ? 'circles' : 'public';
      const combinedText = `${trimmedNote}\n${post.content}`;
      const hashtags = extractHashtags(combinedText).slice(0, 15);
      const mentionedUserIds = extractMentionedUserIds(trimmedNote, publicUsers).slice(0, 50);

      const safeMedia = (Array.isArray(post.mediaUrls) ? post.mediaUrls : [])
        .map((u) => safeFirestoreImageUrl(u))
        .filter((u): u is string => Boolean(u))
        .slice(0, 4);

      const newPost: Record<string, unknown> = {
        authorId: signedUser.uid,
        authorName:
          (signedUser.displayName || authorDoc?.displayName || 'Google+ User').trim().slice(0, 100) ||
          'Google+ User',
        authorAvatar: safeFirestoreImageUrl(signedUser.photoURL || authorDoc?.photoURL || '') || '',
        authorVerified: Boolean(authorDoc?.verified),
        content: post.content.slice(0, 10000),
        mediaUrls: safeMedia,
        mediaType: safeMedia.length > 0 ? (safeMedia.length > 1 ? 'album' : 'photo') : post.mediaType || 'none',
        linkPreview: post.linkPreview ?? null,
        poll: null,
        location: post.location ?? null,
        hashtags,
        mentionedUserIds,
        visibility,
        circleIds: effectiveAudience === 'circles' ? selectedCircleIds.slice(0, 20) : [],
        allowedUserIds: Array.from(allowedSet).slice(0, 1000),
        parentPostId: post.id,
        rootPostId,
        plusOneBy: [],
        plusOneCount: 0,
        commentsCount: 0,
        reshareCount: 0,
        commentsLocked: false,
        resharesDisabled: false,
        isPinned: false,
        language: post.language || 'en',
        createdAt: now,
        updatedAt: now,
      };

      if (trimmedNote) newPost.reshareNote = trimmedNote;
      if (activeIdentity?.type === 'page' && activeIdentity.pageId) {
        newPost.asPageId = activeIdentity.pageId;
        newPost.asPageName = activeIdentity.displayName.slice(0, 100);
      }

      const createdRef = await addDoc(collection(db, 'posts'), newPost);

      // Sync parent and root reshare counters on the server
      void authedPost('/api/counters/sync', { type: 'reshare', postId: post.id }).catch(() => {});
      if (rootPostId !== post.id) {
        void authedPost('/api/counters/sync', { type: 'reshare', postId: rootPostId }).catch(() => {});
      }

      // Emit social notification to parent author
      if (post.authorId !== signedUser.uid) {
        void authedPost('/api/notifications/emit', {
          recipientId: post.authorId,
          category: 'social',
          type: 'reshare',
          postId: createdRef.id,
        }).catch(() => {});
      }

      if (visibility === 'public') {
        void refreshPublicFeed();
      }
      showToast('Post reshared!');
      dialogRef.current?.close();
    } catch (err) {
      let friendly = 'Could not reshare this post right now.';
      try {
        handleFirestoreError(err, OperationType.CREATE, 'posts');
      } catch {
        friendly = formatActionError('Could not reshare this post right now.', err);
      }
      setSubmitError(friendly);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="gs-dialog gs-dialog--narrow"
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="gs-dialog-header">
        <h1 id={titleId} className="gs-dialog-title">
          <Repeat2 size={20} aria-hidden="true" />
          Reshare post
        </h1>
        <button
          type="button"
          className="gs-icon-action"
          aria-label="Close reshare dialog"
          onClick={() => dialogRef.current?.close()}
        >
          <X size={20} aria-hidden="true" />
        </button>
      </div>

      {post && (
        <form onSubmit={(e) => void handleSubmit(e)}>
          <div className="gs-dialog-body">
            {submitError && (
              <div className="gs-inline-alert" role="alert">
                <span>{submitError}</span>
              </div>
            )}
            <div className="gplus-field">
              <label htmlFor={noteId} className="gplus-label">
                Add a comment (optional)
              </label>
              <textarea
                id={noteId}
                className="gplus-textarea"
                autoFocus
                maxLength={2000}
                placeholder="Say why you are sharing this..."
                value={note}
                onChange={(e) => setNote(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && e.nativeEvent.isComposing) {
                    e.preventDefault();
                  }
                }}
              />
            </div>

            <div className="gs-reshare-block">
              <div className="gs-reshare-header">
                <strong>{post.authorName}</strong>
                <span>· original post</span>
              </div>
              <p className="gs-reshare-excerpt gplus-clamp-3">{truncateText(post.content, 200)}</p>
            </div>

            {isPrivateGroupPost ? (
              <p className="gplus-hint" role="alert">
                Private community or collection posts cannot be reshared outside their group.
              </p>
            ) : (
            <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <legend className="gplus-label" style={{ marginBlockEnd: 6 }}>
                Share to
              </legend>
              {isCirclesOnlyPost && (
                <p className="gplus-hint" style={{ margin: 0 }}>
                  Private Circle posts can only be reshared within the original audience.
                </p>
              )}
              <div className="gs-audience-chips">
                {!isCirclesOnlyPost && (
                  <label className="gs-circle-check">
                    <input
                      type="radio"
                      name="reshare-audience"
                      checked={audience === 'public'}
                      onChange={() => setAudience('public')}
                    />
                    <Globe size={14} aria-hidden="true" />
                    <span>Public</span>
                  </label>
                )}
                <label className="gs-circle-check">
                  <input
                    type="radio"
                    name="reshare-audience"
                    checked={isCirclesOnlyPost || audience === 'circles'}
                    onChange={() => setAudience('circles')}
                  />
                  <Users size={14} aria-hidden="true" />
                  <span>Your Circles</span>
                </label>
              </div>

              {audience === 'circles' && (
                <div className="gs-audience-chips">
                  {!user ? (
                    <span className="gplus-hint">Sign in to choose your Circles.</span>
                  ) : circles.length === 0 ? (
                    <span className="gplus-hint">No Circles found yet.</span>
                  ) : (
                    circles.map((c) => (
                      <label key={c.id} className="gs-circle-check">
                        <input
                          type="checkbox"
                          checked={selectedCircleIds.includes(c.id)}
                          onChange={() => toggleCircle(c.id)}
                        />
                        <span
                          className="gs-circle-dot"
                          style={{ background: c.color }}
                          aria-hidden="true"
                        />
                        <span>
                          {c.name} ({c.memberIds?.length || 0})
                        </span>
                      </label>
                    ))
                  )}
                </div>
              )}
            </fieldset>
            )}
          </div>

          <div className="gs-dialog-footer">
            <button
              type="button"
              className="gplus-btn"
              disabled={submitting}
              onClick={() => dialogRef.current?.close()}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="gplus-btn gplus-btn--green"
              disabled={submitting || isPrivateGroupPost}
            >
              {submitting ? 'Sharing…' : 'Reshare'}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
