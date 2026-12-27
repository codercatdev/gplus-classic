import { useEffect, useId, useRef, useState } from 'react';
import { deleteDoc, doc } from 'firebase/firestore';
import { Trash2, X } from 'lucide-react';
import { useGPlus } from '../../App';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { Post } from '../../types/gplus';
import { truncateText } from './utils';

interface DeletePostDialogProps {
  post: Post | null;
  onClose: () => void;
}

export function DeletePostDialog({ post, onClose }: DeletePostDialogProps) {
  const { ensureSignedIn, authedPost, refreshPublicFeed, showToast } = useGPlus();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [deleting, setDeleting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (post) {
      setSubmitError(null);
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [post]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    const onCloseEvt = () => {
      dlg.returnValue = '';
      onClose();
    };
    dlg.addEventListener('close', onCloseEvt);
    return () => dlg.removeEventListener('close', onCloseEvt);
  }, [onClose]);

  const handleConfirm = async () => {
    if (!post || deleting) return;
    setSubmitError(null);
    const signedUser = await ensureSignedIn();
    if (!signedUser || signedUser.uid !== post.authorId) {
      setSubmitError('Sign in as the post author to delete this post.');
      return;
    }

    setDeleting(true);
    try {
      await deleteDoc(doc(db, 'posts', post.id));
      if (post.parentPostId) {
        void authedPost('/api/counters/sync', { type: 'reshare', postId: post.parentPostId }).catch(() => {});
      }
      if (post.rootPostId && post.rootPostId !== post.parentPostId) {
        void authedPost('/api/counters/sync', { type: 'reshare', postId: post.rootPostId }).catch(() => {});
      }
      if (post.visibility === 'public') {
        void refreshPublicFeed();
      }
      showToast('Post deleted.');
      dialogRef.current?.close();
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.DELETE, `posts/${post.id}`);
      } catch {
        setSubmitError('Could not delete this post.');
      }
    } finally {
      setDeleting(false);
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
          <Trash2 size={18} aria-hidden="true" style={{ color: '#c5221f' }} />
          Delete post?
        </h1>
        <button
          type="button"
          className="gs-icon-action"
          aria-label="Close delete confirmation"
          onClick={() => dialogRef.current?.close()}
        >
          <X size={20} aria-hidden="true" />
        </button>
      </div>

      <div className="gs-dialog-body">
        {submitError && (
          <div className="gs-inline-alert" role="alert">
            <span>{submitError}</span>
          </div>
        )}
        <p style={{ margin: 0, color: 'var(--text-primary)' }}>
          This permanently removes your post from the stream. This action cannot be undone.
        </p>
        {post && (
          <div className="gs-reshare-block">
            <p className="gs-reshare-excerpt gplus-clamp-3">{truncateText(post.content, 160)}</p>
          </div>
        )}
      </div>

      <div className="gs-dialog-footer">
        <button
          type="button"
          className="gplus-btn"
          autoFocus
          onClick={() => dialogRef.current?.close()}
        >
          Keep post
        </button>
        <button
          type="button"
          className="gplus-btn gplus-btn--primary"
          disabled={deleting}
          onClick={() => void handleConfirm()}
        >
          {deleting ? 'Deleting…' : 'Delete permanently'}
        </button>
      </div>
    </dialog>
  );
}
