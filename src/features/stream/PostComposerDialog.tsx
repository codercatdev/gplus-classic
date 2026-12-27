import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { addDoc, collection } from 'firebase/firestore';
import {
  AlertCircle,
  BarChart3,
  Bold,
  Flag,
  Globe,
  Hash,
  Image as ImageIcon,
  Italic,
  Layers,
  Link2,
  MapPin,
  Plus,
  Strikethrough,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useGPlus } from '../../App';
import { db, formatActionError, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  formatFileSize,
  isFirestoreSafeImageUrl,
  isSupportedImageFile,
  prepareImageBlob,
  uploadBlobOrFallbackInline,
  uploadDataUrlIfLarge,
} from '../../lib/mediaUpload';
import type { PostMediaType, PostVisibility } from '../../types/gplus';
import {
  extractDomain,
  extractHashtags,
  extractMentionedUserIds,
  safeImageSrc,
  truncateText,
} from './utils';

type AttachMode = 'none' | 'photo' | 'link' | 'poll' | 'location';

const MAX_POST_PHOTOS = 4;

interface AttachedPhoto {
  id: string;
  previewUrl: string;
  remoteUrl?: string;
  blob?: Blob;
  name: string;
  bytes: number;
  width?: number;
  height?: number;
  isObjectUrl: boolean;
  uploading?: boolean;
  statusNote?: string;
}

interface AutocompleteMatch {
  type: 'hashtag' | 'mention';
  query: string;
  startIndex: number;
  endIndex: number;
}

function detectAutocomplete(value: string, cursor: number): AutocompleteMatch | null {
  const before = value.slice(0, cursor);
  const hashMatch = /(?:^|[\s([{"'])#([a-zA-Z0-9_]*)$/.exec(before);
  if (hashMatch) {
    const query = hashMatch[1];
    return {
      type: 'hashtag',
      query,
      startIndex: cursor - query.length - 1,
      endIndex: cursor,
    };
  }
  const mentionMatch = /(?:^|[\s([{"'])\+([a-zA-Z0-9_ ]{0,24})$/.exec(before);
  if (mentionMatch) {
    const query = mentionMatch[1];
    // Avoid triggering on "+1 " or plain "+" followed by space
    if (query.startsWith('1') || query.startsWith(' ')) return null;
    return {
      type: 'mention',
      query,
      startIndex: cursor - query.length - 1,
      endIndex: cursor,
    };
  }
  return null;
}

export function PostComposerDialog() {
  const {
    user,
    privateProfile,
    publicUsers,
    communities,
    collections,
    trendingHashtags,
    activeIdentity,
    composerOpen,
    composerOptions,
    closeComposer,
    ensureSignedIn,
    authedPost,
    refreshPublicFeed,
    showToast,
  } = useGPlus();

  const dialogRef = useRef<HTMLDialogElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const composerSessionRef = useRef(0);
  const submitErrorRef = useRef<HTMLDivElement>(null);

  const titleId = useId();
  const contentId = useId();
  const contentErrId = useId();

  const [content, setContent] = useState('');
  const [contentError, setContentError] = useState<string | null>(null);
  const [contentTouched, setContentTouched] = useState(false);

  const [attachMode, setAttachMode] = useState<AttachMode>('none');
  const [attachedPhotos, setAttachedPhotos] = useState<AttachedPhoto[]>([]);
  const [photoUrlDraft, setPhotoUrlDraft] = useState('');
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);

  const [linkUrl, setLinkUrl] = useState('');
  const [linkTitle, setLinkTitle] = useState('');
  const [linkDesc, setLinkDesc] = useState('');

  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);
  const [pollMulti, setPollMulti] = useState(false);

  const [locName, setLocName] = useState('');
  const [locAddress, setLocAddress] = useState('');

  const [visibility, setVisibility] = useState<PostVisibility>('public');
  const [selectedCircleIds, setSelectedCircleIds] = useState<string[]>([]);
  const [selectedCommunityId, setSelectedCommunityId] = useState('');
  const [selectedCommunityCat, setSelectedCommunityCat] = useState('');
  const [selectedCollectionId, setSelectedCollectionId] = useState('');

  const [explicitMentions, setExplicitMentions] = useState<Set<string>>(new Set());
  const [autocomplete, setAutocomplete] = useState<AutocompleteMatch | null>(null);
  const [acIndex, setAcIndex] = useState(0);

  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);

  const revokeAllObjectUrls = useCallback(() => {
    objectUrlsRef.current.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore cleanup failures
      }
    });
    objectUrlsRef.current.clear();
  }, []);

  useEffect(() => () => revokeAllObjectUrls(), [revokeAllObjectUrls]);

  useEffect(() => {
    if (submitError) {
      submitErrorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [submitError]);

  const circles = useMemo(() => privateProfile?.circles ?? [], [privateProfile?.circles]);
  const joinedCommunities = useMemo(
    () =>
      communities.filter(
        (c) => Boolean(user && (c.ownerId === user.uid || (c.memberIds || []).includes(user.uid)))
      ),
    [communities, user]
  );
  const ownedCollections = useMemo(
    () => collections.filter((col) => Boolean(user && col.ownerId === user.uid)),
    [collections, user]
  );
  const activeCommunity = useMemo(
    () => communities.find((c) => c.id === selectedCommunityId) ?? null,
    [communities, selectedCommunityId]
  );

  const isDirty = useMemo(() => {
    return Boolean(
      content.trim() ||
        attachedPhotos.length > 0 ||
        photoUrlDraft.trim() ||
        linkUrl.trim() ||
        pollQuestion.trim() ||
        pollOptions.some((o) => o.trim()) ||
        locName.trim()
    );
  }, [content, attachedPhotos.length, photoUrlDraft, linkUrl, pollQuestion, pollOptions, locName]);

  const resetForm = useCallback(() => {
    composerSessionRef.current += 1;
    revokeAllObjectUrls();
    setContent('');
    setContentError(null);
    setContentTouched(false);
    setAttachMode('none');
    setAttachedPhotos([]);
    setPhotoUrlDraft('');
    setPhotoError(null);
    setSubmitError(null);
    setLinkUrl('');
    setLinkTitle('');
    setLinkDesc('');
    setPollQuestion('');
    setPollOptions(['', '']);
    setPollMulti(false);
    setLocName('');
    setLocAddress('');
    setVisibility('public');
    setSelectedCircleIds([]);
    setSelectedCommunityId('');
    setSelectedCommunityCat('');
    setSelectedCollectionId('');
    setExplicitMentions(new Set());
    setAutocomplete(null);
    setAcIndex(0);
    setShowDiscardConfirm(false);
  }, [revokeAllObjectUrls]);

  // Open/close native <dialog> synchronized with composerOpen
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;

    if (composerOpen) {
      resetForm();
      if (composerOptions.prefillText) {
        setContent(composerOptions.prefillText);
      }
      if (composerOptions.prefillMediaUrl) {
        const preview = safeImageSrc(composerOptions.prefillMediaUrl);
        if (preview) {
          setAttachedPhotos([
            {
              id: `prefill-${Date.now()}`,
              previewUrl: preview,
              remoteUrl: isFirestoreSafeImageUrl(composerOptions.prefillMediaUrl) ?? undefined,
              name: 'Attached photo',
              bytes: composerOptions.prefillMediaUrl.length,
              isObjectUrl: false,
            },
          ]);
        }
        setAttachMode('photo');
      } else if (composerOptions.prefillLink?.url) {
        setLinkUrl(composerOptions.prefillLink.url);
        setLinkTitle(composerOptions.prefillLink.title || '');
        setLinkDesc(composerOptions.prefillLink.description || '');
        setAttachMode('link');
      } else if (composerOptions.initialAttachMode) {
        setAttachMode(composerOptions.initialAttachMode);
      }

      if (composerOptions.defaultCommunityId) {
        setVisibility('community');
        setSelectedCommunityId(composerOptions.defaultCommunityId);
      } else if (composerOptions.defaultCollectionId) {
        setVisibility('collection');
        setSelectedCollectionId(composerOptions.defaultCollectionId);
      } else if (composerOptions.defaultVisibility) {
        setVisibility(composerOptions.defaultVisibility);
      }

      if (!dlg.open) {
        dlg.showModal();
      }
    } else if (dlg.open) {
      dlg.close();
    }
  }, [composerOpen, composerOptions, resetForm]);

  // Cancel guard for dirty forms + close state cleanup
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;

    const onCancel = (e: Event) => {
      if (isDirty && !submitting) {
        e.preventDefault();
        setShowDiscardConfirm(true);
      }
    };

    const onCloseEvt = () => {
      dlg.returnValue = '';
      setShowDiscardConfirm(false);
      setAutocomplete(null);
      if (composerOpen) closeComposer();
    };

    dlg.addEventListener('cancel', onCancel);
    dlg.addEventListener('close', onCloseEvt);
    return () => {
      dlg.removeEventListener('cancel', onCancel);
      dlg.removeEventListener('close', onCloseEvt);
    };
  }, [closeComposer, composerOpen, isDirty, submitting]);

  const requestClose = () => {
    if (isDirty && !submitting) {
      setShowDiscardConfirm(true);
      return;
    }
    dialogRef.current?.close();
  };

  // Autocomplete candidates
  const acCandidates = useMemo(() => {
    if (!autocomplete) return [];
    const q = autocomplete.query.toLowerCase();
    if (autocomplete.type === 'hashtag') {
      const defaults = ['googleplus', 'ripples', 'photography', 'design', 'retrocomputing', 'hangouts', 'android', 'space'];
      const merged = new Map<string, number>();
      for (const h of trendingHashtags) merged.set(h.tag.toLowerCase(), h.count);
      for (const d of defaults) if (!merged.has(d)) merged.set(d, 0);
      return Array.from(merged.entries())
        .filter(([tag]) => !q || tag.includes(q))
        .slice(0, 6)
        .map(([tag, count]) => ({
          id: `tag-${tag}`,
          label: `#${tag}`,
          meta: count > 0 ? `${count} posts` : 'Suggested',
          insertText: `#${tag} `,
          uid: undefined as string | undefined,
        }));
    }
    return publicUsers
      .filter((u) => {
        if (!q) return true;
        return (
          u.displayName.toLowerCase().includes(q) ||
          (u.vanityUrl || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 6)
      .map((u) => ({
        id: `usr-${u.uid}`,
        label: `+${u.displayName}`,
        meta: u.vanityUrl || (u.verified ? 'Verified' : ''),
        insertText: `+${u.displayName} `,
        uid: u.uid,
      }));
  }, [autocomplete, publicUsers, trendingHashtags]);

  const applyAutocomplete = (candidate: (typeof acCandidates)[number]) => {
    if (!autocomplete) return;
    const before = content.slice(0, autocomplete.startIndex);
    const after = content.slice(autocomplete.endIndex);
    const next = `${before}${candidate.insertText}${after}`;
    setContent(next);
    if (candidate.uid) {
      setExplicitMentions((prev) => new Set(prev).add(candidate.uid!));
    }
    setAutocomplete(null);
    setAcIndex(0);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      const pos = before.length + candidate.insertText.length;
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  };

  const applyWrapFormat = (marker: string) => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart ?? content.length;
    const end = el.selectionEnd ?? content.length;
    const selected = content.slice(start, end) || 'text';
    const next = `${content.slice(0, start)}${marker}${selected}${marker}${content.slice(end)}`;
    setContent(next);
    setContentError(null);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + marker.length, start + marker.length + selected.length);
    });
  };

  const handleTextareaChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setContent(val);
    if (contentError) setContentError(null);
    const cursor = e.target.selectionStart ?? val.length;
    const match = detectAutocomplete(val, cursor);
    setAutocomplete(match);
    setAcIndex(0);
  };

  const handleTextareaKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (autocomplete && acCandidates.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setAcIndex((prev) => (prev + 1) % acCandidates.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setAcIndex((prev) => (prev - 1 + acCandidates.length) % acCandidates.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        applyAutocomplete(acCandidates[acIndex] ?? acCandidates[0]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setAutocomplete(null);
        return;
      }
    }
  };

  const processIncomingFiles = async (files: File[]) => {
    const remaining = MAX_POST_PHOTOS - attachedPhotos.length;
    if (remaining <= 0) {
      setPhotoError(`You can attach up to ${MAX_POST_PHOTOS} photos per post.`);
      return;
    }

    const validFiles = files.filter((f) => isSupportedImageFile(f));
    if (validFiles.length === 0) {
      setPhotoError('Please choose valid image files (JPEG, PNG, WebP, or GIF).');
      return;
    }

    const batch = validFiles.slice(0, remaining);
    if (validFiles.length > remaining) {
      setPhotoError(`Only the first ${remaining} photo${remaining === 1 ? '' : 's'} were added (max ${MAX_POST_PHOTOS} per post).`);
    } else {
      setPhotoError(null);
    }
    setSubmitError(null);
    setAttachMode('photo');
    setPhotoUploading(true);

    const sessionId = composerSessionRef.current;
    try {
      for (const file of batch) {
        try {
          const prepared = await prepareImageBlob(file, {
            maxEdge: 2048,
            preserveGif: true,
          });
          if (composerSessionRef.current !== sessionId) {
            URL.revokeObjectURL(prepared.previewUrl);
            return;
          }
          objectUrlsRef.current.add(prepared.previewUrl);
          const photoId = `ph-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

          const entry: AttachedPhoto = {
            id: photoId,
            previewUrl: prepared.previewUrl,
            blob: prepared.blob,
            name: file.name || 'Photo',
            bytes: prepared.bytes,
            width: prepared.width || undefined,
            height: prepared.height || undefined,
            isObjectUrl: true,
            uploading: Boolean(user),
            statusNote: user ? 'Uploading…' : 'Ready — uploads when you share',
          };

          setAttachedPhotos((prev) => (prev.length >= MAX_POST_PHOTOS ? prev : [...prev, entry]));

          if (user) {
            try {
              const totalPhotos = Math.min(MAX_POST_PHOTOS, attachedPhotos.length + batch.length);
              const perPhotoInlineMax = Math.floor(450_000 / Math.max(1, totalPhotos));
              const uploaded = await uploadBlobOrFallbackInline(prepared.blob, perPhotoInlineMax);
              if (composerSessionRef.current !== sessionId) return;
              setAttachedPhotos((prev) =>
                prev.map((item) =>
                  item.id === photoId
                    ? {
                        ...item,
                        remoteUrl: uploaded.url,
                        bytes: uploaded.bytes,
                        uploading: false,
                        statusNote: uploaded.isInlineFallback ? 'Ready (compact)' : 'HD ready',
                      }
                    : item
                )
              );
            } catch (uploadErr) {
              if (composerSessionRef.current !== sessionId) return;
              setAttachedPhotos((prev) =>
                prev.map((item) =>
                  item.id === photoId
                    ? {
                        ...item,
                        uploading: false,
                        statusNote: 'Will retry on Share',
                      }
                    : item
                )
              );
              setPhotoError(uploadErr instanceof Error ? uploadErr.message : 'Could not finish uploading photo.');
            }
          }
        } catch (err) {
          if (composerSessionRef.current !== sessionId) return;
          setPhotoError(err instanceof Error ? err.message : 'Could not process image.');
        }
      }
      if (batch.length > 0 && user && composerSessionRef.current === sessionId) {
        showToast(`${batch.length} photo${batch.length === 1 ? '' : 's'} attached.`);
      }
    } finally {
      if (composerSessionRef.current === sessionId) setPhotoUploading(false);
    }
  };

  const handlePhotoUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length === 0) return;
    await processIncomingFiles(files);
  };

  const handlePaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const pastedFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) pastedFiles.push(f);
      }
    }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      void processIncomingFiles(pastedFiles);
    }
  };

  const handleAddPhotoUrl = () => {
    setPhotoError(null);
    const raw = photoUrlDraft.trim();
    if (!raw) return;
    if (attachedPhotos.length >= MAX_POST_PHOTOS) {
      setPhotoError(`You can attach up to ${MAX_POST_PHOTOS} photos per post.`);
      return;
    }
    const safeUrl = isFirestoreSafeImageUrl(raw);
    if (!safeUrl || safeUrl.startsWith('data:')) {
      setPhotoError('Enter a valid http:// or https:// image URL (max 4,096 chars).');
      return;
    }
    setAttachedPhotos((prev) => [
      ...prev,
      {
        id: `url-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        previewUrl: safeUrl,
        remoteUrl: safeUrl,
        name: extractDomain(safeUrl),
        bytes: 0,
        isObjectUrl: false,
        statusNote: 'Linked URL',
      },
    ]);
    setPhotoUrlDraft('');
    setAttachMode('photo');
  };

  const handleRemovePhoto = (photoId: string) => {
    setAttachedPhotos((prev) => {
      const target = prev.find((p) => p.id === photoId);
      if (target?.isObjectUrl) {
        objectUrlsRef.current.delete(target.previewUrl);
        try {
          URL.revokeObjectURL(target.previewUrl);
        } catch {
          // Ignore cleanup errors
        }
      }
      return prev.filter((p) => p.id !== photoId);
    });
    setPhotoError(null);
  };

  const toggleCircle = (circleId: string) => {
    setSelectedCircleIds((prev) =>
      prev.includes(circleId) ? prev.filter((id) => id !== circleId) : [...prev, circleId]
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || photoUploading) return;

    setSubmitError(null);
    setContentTouched(true);
    const trimmedContent = content.trim();
    const reshareTarget = composerOptions.resharePost ?? null;

    // Allow users who typed a URL into the Photo URL input without pressing "Add"
    let pendingDraftUrl: string | null = null;
    if (attachMode === 'photo' && photoUrlDraft.trim()) {
      const safeDraft = isFirestoreSafeImageUrl(photoUrlDraft.trim());
      if (!safeDraft || safeDraft.startsWith('data:')) {
        setPhotoError('Enter a valid http:// or https:// image URL (max 4,096 chars).');
        setSubmitError('Fix the photo URL before sharing.');
        return;
      }
      pendingDraftUrl = safeDraft;
    }

    const hasMedia =
      attachMode === 'photo' && (attachedPhotos.length > 0 || Boolean(pendingDraftUrl));
    const hasLink = attachMode === 'link' && Boolean(linkUrl.trim());
    const validPollOpts = pollOptions.map((o) => o.trim()).filter(Boolean);
    const hasPoll = attachMode === 'poll' && validPollOpts.length >= 2;
    const hasLoc = attachMode === 'location' && Boolean(locName.trim());

    if (attachMode === 'poll' && validPollOpts.length < 2) {
      setSubmitError('Add at least 2 poll options.');
      return;
    }

    if (!trimmedContent && !reshareTarget && !hasMedia && !hasLink && !hasPoll && !hasLoc) {
      setContentError('Write a message or attach a photo, link, poll, or location before sharing.');
      textareaRef.current?.focus();
      return;
    }

    if (visibility === 'circles' && selectedCircleIds.length === 0) {
      setSubmitError('Select at least one Circle to share privately.');
      return;
    }
    if (visibility === 'community' && !selectedCommunityId) {
      setSubmitError('Select a Community to post in.');
      return;
    }
    if (visibility === 'collection' && !selectedCollectionId) {
      setSubmitError('Select a Collection to post in.');
      return;
    }

    const signedUser = await ensureSignedIn();
    if (!signedUser) {
      setSubmitError('Sign in with Google to publish your post.');
      return;
    }

    const targetCommunity =
      visibility === 'community' && selectedCommunityId
        ? communities.find((c) => c.id === selectedCommunityId) ?? null
        : null;
    const targetCollection =
      visibility === 'collection' && selectedCollectionId
        ? collections.find((col) => col.id === selectedCollectionId) ?? null
        : null;

    if (visibility === 'community') {
      if (
        !targetCommunity ||
        (targetCommunity.ownerId !== signedUser.uid &&
          !(targetCommunity.memberIds || []).includes(signedUser.uid))
      ) {
        setSubmitError('Join this community first to share posts there.');
        return;
      }
    }
    if (visibility === 'collection') {
      if (!targetCollection || targetCollection.ownerId !== signedUser.uid) {
        setSubmitError('Only the collection owner can add posts to this collection.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const now = new Date().toISOString();
      const authorDoc = publicUsers.find((u) => u.uid === signedUser.uid);

      let effectiveVisibility: PostVisibility = visibility;
      const allowedSet = new Set<string>();
      if (visibility === 'circles') {
        for (const cid of selectedCircleIds.slice(0, 20)) {
          const found = circles.find((c) => c.id === cid);
          for (const mid of found?.memberIds ?? []) allowedSet.add(mid);
        }
      } else if (visibility === 'community' && targetCommunity) {
        if (targetCommunity.isPublic) {
          effectiveVisibility = 'public';
        } else {
          effectiveVisibility = 'community';
          allowedSet.add(targetCommunity.ownerId);
          for (const mid of targetCommunity.memberIds || []) allowedSet.add(mid);
          allowedSet.add(signedUser.uid);
        }
      } else if (visibility === 'collection' && targetCollection) {
        if (targetCollection.isPublic) {
          effectiveVisibility = 'public';
        } else {
          effectiveVisibility = 'collection';
          allowedSet.add(signedUser.uid);
        }
      }

      if (reshareTarget && reshareTarget.visibility !== 'public') {
        effectiveVisibility = reshareTarget.visibility;
        const parentAllowed = new Set([...(reshareTarget.allowedUserIds || []), reshareTarget.authorId]);
        if (allowedSet.size === 0) {
          for (const id of parentAllowed) allowedSet.add(id);
        } else {
          for (const id of Array.from(allowedSet)) {
            if (!parentAllowed.has(id)) allowedSet.delete(id);
          }
          if (allowedSet.size === 0 && reshareTarget.visibility === 'circles') {
            setSubmitError('Selected Circles share no recipients with the original private post.');
            setSubmitting(false);
            return;
          }
        }
      }

      let mediaType: PostMediaType = 'none';
      const mediaUrls: string[] = [];
      let linkPreview: Record<string, unknown> | null = null;
      let poll: Record<string, unknown> | null = null;
      let location: Record<string, unknown> | null = null;

      if (hasMedia) {
        const totalPhotos = Math.min(MAX_POST_PHOTOS, attachedPhotos.length);
        const perPhotoInlineMax = Math.floor(450_000 / Math.max(1, totalPhotos));
        for (const item of attachedPhotos.slice(0, MAX_POST_PHOTOS)) {
          let resolved = item.remoteUrl ? isFirestoreSafeImageUrl(item.remoteUrl) : null;
          if (resolved && resolved.startsWith('data:')) {
            resolved = isFirestoreSafeImageUrl(await uploadDataUrlIfLarge(resolved, perPhotoInlineMax));
          }
          if (!resolved && item.blob) {
            const uploaded = await uploadBlobOrFallbackInline(item.blob, perPhotoInlineMax);
            resolved = isFirestoreSafeImageUrl(uploaded.url);
          }
          if (!resolved && item.previewUrl.startsWith('data:')) {
            resolved = isFirestoreSafeImageUrl(await uploadDataUrlIfLarge(item.previewUrl, perPhotoInlineMax));
          }
          if (!resolved) {
            throw new Error(`Could not prepare "${item.name}" for sharing.`);
          }
          mediaUrls.push(resolved);
        }
        if (pendingDraftUrl && mediaUrls.length < MAX_POST_PHOTOS) {
          mediaUrls.push(pendingDraftUrl);
        }
        if (mediaUrls.length > 0) {
          mediaType = mediaUrls.length > 1 ? 'album' : 'photo';
        }
      } else if (hasLink) {
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(linkUrl.trim());
          if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') throw new Error('Invalid protocol');
        } catch {
          setSubmitError('Link URL must start with https:// or http://.');
          setSubmitting(false);
          return;
        }
        mediaType = 'link';
        linkPreview = {
          url: parsedUrl.toString().slice(0, 2048),
          title: (linkTitle.trim() || parsedUrl.hostname).slice(0, 140),
          domain: extractDomain(parsedUrl.toString()).slice(0, 200),
          ...(linkDesc.trim() ? { description: linkDesc.trim().slice(0, 320) } : {}),
        };
      } else if (hasPoll) {
        mediaType = 'poll';
        poll = {
          question: pollQuestion.trim().slice(0, 200) || undefined,
          options: validPollOpts.slice(0, 5).map((label, i) => ({
            id: `opt-${i + 1}-${Date.now()}`,
            label: label.slice(0, 120),
            votes: [],
          })),
          multiSelect: pollMulti,
        };
        if (!poll.question) delete poll.question;
      } else if (hasLoc) {
        mediaType = 'location';
        location = {
          name: locName.trim().slice(0, 120),
          ...(locAddress.trim() ? { address: locAddress.trim().slice(0, 220) } : {}),
        };
      }

      const finalContent = reshareTarget ? reshareTarget.content : trimmedContent.slice(0, 10000);
      const allTextForTokens = `${trimmedContent}\n${finalContent}`;
      const hashtags = extractHashtags(allTextForTokens).slice(0, 15);
      const mentionSet = new Set([
        ...Array.from(explicitMentions),
        ...extractMentionedUserIds(allTextForTokens, publicUsers),
      ]);
      mentionSet.delete(signedUser.uid);
      const mentionedUserIds = Array.from(mentionSet).slice(0, 50);

      const safeAuthorName =
        (signedUser.displayName || authorDoc?.displayName || 'Google+ User').trim().slice(0, 100) ||
        'Google+ User';
      const safeAuthorAvatar =
        isFirestoreSafeImageUrl(signedUser.photoURL || authorDoc?.photoURL || '') || '';

      const newPost: Record<string, unknown> = {
        authorId: signedUser.uid,
        authorName: safeAuthorName,
        authorAvatar: safeAuthorAvatar,
        authorVerified: Boolean(authorDoc?.verified),
        content: finalContent,
        mediaUrls,
        mediaType,
        linkPreview,
        poll,
        location,
        hashtags,
        mentionedUserIds,
        visibility: effectiveVisibility,
        circleIds: effectiveVisibility === 'circles' ? selectedCircleIds.slice(0, 20) : [],
        allowedUserIds: Array.from(allowedSet).slice(0, 1000),
        plusOneBy: [],
        plusOneCount: 0,
        commentsCount: 0,
        reshareCount: 0,
        commentsLocked: false,
        resharesDisabled: false,
        isPinned: false,
        language: 'en',
        createdAt: now,
        updatedAt: now,
      };

      if (activeIdentity?.type === 'page' && activeIdentity.pageId) {
        newPost.asPageId = activeIdentity.pageId;
        newPost.asPageName = activeIdentity.displayName.slice(0, 100);
      }
      if (visibility === 'community' && selectedCommunityId) {
        newPost.communityId = selectedCommunityId;
        if (selectedCommunityCat) newPost.communityCategory = selectedCommunityCat.slice(0, 80);
      } else if (reshareTarget?.visibility === 'community' && reshareTarget.communityId) {
        newPost.communityId = reshareTarget.communityId;
      }
      if (visibility === 'collection' && selectedCollectionId) {
        newPost.collectionId = selectedCollectionId;
      } else if (reshareTarget?.visibility === 'collection' && reshareTarget.collectionId) {
        newPost.collectionId = reshareTarget.collectionId;
      }
      if (composerOptions.defaultEventId) {
        newPost.eventId = composerOptions.defaultEventId;
      }
      if (reshareTarget) {
        const rootId = reshareTarget.rootPostId || reshareTarget.id;
        newPost.parentPostId = reshareTarget.id;
        newPost.rootPostId = rootId;
        if (trimmedContent) newPost.reshareNote = trimmedContent.slice(0, 2000);
        if (reshareTarget.mediaUrls?.length && mediaUrls.length === 0) {
          newPost.mediaUrls = reshareTarget.mediaUrls
            .map((u) => isFirestoreSafeImageUrl(u))
            .filter((u): u is string => Boolean(u))
            .slice(0, 4);
          newPost.mediaType = reshareTarget.mediaType;
        }
      }

      const createdRef = await addDoc(collection(db, 'posts'), newPost);

      // Sync reshare counters if resharing via composer
      if (reshareTarget) {
        const rootId = reshareTarget.rootPostId || reshareTarget.id;
        void authedPost('/api/counters/sync', { type: 'reshare', postId: reshareTarget.id }).catch(() => {});
        if (rootId !== reshareTarget.id) {
          void authedPost('/api/counters/sync', { type: 'reshare', postId: rootId }).catch(() => {});
        }
        if (reshareTarget.authorId !== signedUser.uid) {
          void authedPost('/api/notifications/emit', {
            recipientId: reshareTarget.authorId,
            category: 'social',
            type: 'reshare',
            postId: createdRef.id,
          }).catch(() => {});
        }
      }

      // Emit +mention notifications
      for (const mentionedUid of mentionedUserIds) {
        void authedPost('/api/notifications/emit', {
          recipientId: mentionedUid,
          category: 'social',
          type: 'mention',
          postId: createdRef.id,
        }).catch(() => {});
      }

      if (effectiveVisibility === 'public' || createdRef.id) {
        void refreshPublicFeed();
      }

      resetForm();
      showToast('Post shared!');
      dialogRef.current?.close();
    } catch (err) {
      let friendly = err instanceof Error ? err.message : 'Could not publish your post. Please try again.';
      try {
        handleFirestoreError(err, OperationType.CREATE, 'posts');
      } catch {
        friendly = formatActionError('Could not publish your post. Please try again.', err);
      }
      setSubmitError(friendly);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="gs-dialog"
      aria-labelledby={titleId}
      {...({ closedby: isDirty ? 'none' : 'any' } as Record<string, string>)}
    >
      <div className="gs-dialog-header">
        <h1 id={titleId} className="gs-dialog-title">
          {composerOptions.resharePost ? 'Reshare what\'s new' : 'Share what\'s new'}
        </h1>
        <button
          type="button"
          className="gs-icon-action"
          aria-label="Close post composer"
          onClick={requestClose}
        >
          <X size={20} aria-hidden="true" />
        </button>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} noValidate>
        <div className="gs-dialog-body" onPaste={handlePaste}>
          {submitError && (
            <div ref={submitErrorRef} className="gs-inline-alert" role="alert">
              <AlertCircle size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
              <span>{submitError}</span>
              <button
                type="button"
                className="gs-icon-action"
                aria-label="Dismiss error"
                onClick={() => setSubmitError(null)}
                style={{ marginInlineStart: 'auto', minInlineSize: 32, minBlockSize: 32 }}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
          )}
          {/* Active identity indicator */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
            {activeIdentity?.type === 'page' ? (
              <span className="gplus-pill gplus-pill--verified">
                <Flag size={12} aria-hidden="true" />
                Posting as Page: <strong>{activeIdentity.displayName}</strong>
              </span>
            ) : (
              <span>
                Posting as{' '}
                <strong>{user?.displayName || 'Google+ User (sign in to publish)'}</strong>
              </span>
            )}
          </div>

          {composerOptions.resharePost && (
            <div className="gs-reshare-block">
              <div className="gs-reshare-header">
                <strong>Resharing {composerOptions.resharePost.authorName}</strong>
              </div>
              <p className="gs-reshare-excerpt gplus-clamp-3">
                {truncateText(composerOptions.resharePost.content, 180)}
              </p>
            </div>
          )}

          {/* Main Textarea + Classic Formatting Toolbar + Autocomplete */}
          <div className="gplus-field">
            <label htmlFor={contentId} className="gplus-label">
              {composerOptions.resharePost ? 'Add your note (optional)' : 'Message'}
            </label>
            <span className="gplus-hint">
              Use *bold*, _italic_, -strikethrough-, #hashtags, or +name to mention someone.
            </span>

            <div className="gs-autocomplete-wrap">
              <div className="gs-composer-toolbar" role="toolbar" aria-label="Text formatting">
                <button
                  type="button"
                  className="gs-icon-action"
                  aria-label="Bold (*text*)"
                  onClick={() => applyWrapFormat('*')}
                >
                  <Bold size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="gs-icon-action"
                  aria-label="Italic (_text_)"
                  onClick={() => applyWrapFormat('_')}
                >
                  <Italic size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="gs-icon-action"
                  aria-label="Strikethrough (-text-)"
                  onClick={() => applyWrapFormat('-')}
                >
                  <Strikethrough size={16} aria-hidden="true" />
                </button>
                <span aria-hidden="true" style={{ inlineSize: 1, blockSize: 20, background: 'var(--border-subtle)', marginInline: 4 }} />
                <button
                  type="button"
                  className="gs-icon-action"
                  aria-label="Insert hashtag"
                  onClick={() => {
                    const next = `${content}${content.endsWith(' ') || !content ? '' : ' '}#`;
                    setContent(next);
                    const cursor = next.length;
                    setAutocomplete(detectAutocomplete(next, cursor));
                    textareaRef.current?.focus();
                  }}
                >
                  <Hash size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="gs-icon-action"
                  aria-label="Mention a person"
                  onClick={() => {
                    const next = `${content}${content.endsWith(' ') || !content ? '' : ' '}+`;
                    setContent(next);
                    const cursor = next.length;
                    setAutocomplete(detectAutocomplete(next, cursor));
                    textareaRef.current?.focus();
                  }}
                >
                  <UserPlus size={16} aria-hidden="true" />
                </button>
              </div>

              <textarea
                ref={textareaRef}
                id={contentId}
                autoFocus
                className="gplus-textarea gs-composer-textarea"
                maxLength={10000}
                placeholder={
                  composerOptions.resharePost
                    ? 'Add a comment about this reshare...'
                    : 'Share what is new with your Circles...'
                }
                value={content}
                aria-invalid={contentTouched && Boolean(contentError)}
                aria-describedby={contentTouched && contentError ? contentErrId : undefined}
                data-error={contentErrId}
                onChange={handleTextareaChange}
                onKeyDown={handleTextareaKeyDown}
                onBlur={() => setContentTouched(true)}
              />

              {autocomplete && acCandidates.length > 0 && (
                <div className="gs-autocomplete-list" role="listbox" aria-label="Suggestions">
                  {acCandidates.map((cand, idx) => (
                    <button
                      key={cand.id}
                      type="button"
                      role="option"
                      aria-selected={idx === acIndex}
                      className="gs-autocomplete-btn"
                      onMouseDown={(ev) => {
                        ev.preventDefault();
                        applyAutocomplete(cand);
                      }}
                    >
                      <strong style={{ flex: 1 }}>{cand.label}</strong>
                      <span className="gplus-card-meta">{cand.meta}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {contentTouched && contentError && (
              <span id={contentErrId} className="gplus-error-text">
                Error: {contentError}
              </span>
            )}
          </div>

          {/* Attachment Mode Buttons */}
          {!composerOptions.resharePost && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                <span className="gplus-label" style={{ marginInlineEnd: 4 }}>
                  Attach:
                </span>
                <button
                  type="button"
                  className={`gplus-btn${attachMode === 'photo' ? ' gplus-btn--blue' : ''}`}
                  aria-pressed={attachMode === 'photo'}
                  onClick={() => setAttachMode((m) => (m === 'photo' ? 'none' : 'photo'))}
                >
                  <ImageIcon size={15} aria-hidden="true" />
                  Photo
                </button>
                <button
                  type="button"
                  className={`gplus-btn${attachMode === 'link' ? ' gplus-btn--blue' : ''}`}
                  aria-pressed={attachMode === 'link'}
                  onClick={() => setAttachMode((m) => (m === 'link' ? 'none' : 'link'))}
                >
                  <Link2 size={15} aria-hidden="true" />
                  Link
                </button>
                <button
                  type="button"
                  className={`gplus-btn${attachMode === 'poll' ? ' gplus-btn--blue' : ''}`}
                  aria-pressed={attachMode === 'poll'}
                  onClick={() => setAttachMode((m) => (m === 'poll' ? 'none' : 'poll'))}
                >
                  <BarChart3 size={15} aria-hidden="true" />
                  Poll
                </button>
                <button
                  type="button"
                  className={`gplus-btn${attachMode === 'location' ? ' gplus-btn--blue' : ''}`}
                  aria-pressed={attachMode === 'location'}
                  onClick={() => setAttachMode((m) => (m === 'location' ? 'none' : 'location'))}
                >
                  <MapPin size={15} aria-hidden="true" />
                  Location
                </button>
              </div>

              {attachMode === 'photo' && (
                <div className="gs-attach-panel">
                  <div className="gplus-field">
                    <label htmlFor="composer-photo-url" className="gplus-label">
                      Add photo by URL (optional)
                    </label>
                    <div className="gs-url-add-row">
                      <input
                        id="composer-photo-url"
                        type="url"
                        className="gplus-input"
                        placeholder="https://example.com/photo.jpg"
                        autoCapitalize="none"
                        spellCheck={false}
                        value={photoUrlDraft}
                        onChange={(e) => {
                          setPhotoUrlDraft(e.target.value);
                          setPhotoError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddPhotoUrl();
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="gplus-btn"
                        disabled={!photoUrlDraft.trim() || attachedPhotos.length >= MAX_POST_PHOTOS}
                        onClick={handleAddPhotoUrl}
                      >
                        Add URL
                      </button>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      multiple
                      className="visually-hidden"
                      aria-label="Upload photo files"
                      onChange={(e) => void handlePhotoUpload(e)}
                    />
                    <button
                      type="button"
                      className="gplus-btn gplus-btn--blue"
                      disabled={photoUploading || attachedPhotos.length >= MAX_POST_PHOTOS}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload size={15} aria-hidden="true" />
                      {photoUploading
                        ? 'Preparing HD photo…'
                        : attachedPhotos.length >= MAX_POST_PHOTOS
                          ? `Max ${MAX_POST_PHOTOS} photos attached`
                          : `Add photos (${attachedPhotos.length}/${MAX_POST_PHOTOS} · up to 25 MB each)`}
                    </button>
                    <span className="gplus-hint">
                      Or paste an image directly into the composer. Animated GIFs stay animated.
                    </span>
                  </div>
                  {photoError && (
                    <span className="gplus-error-text" role="alert">
                      Error: {photoError}
                    </span>
                  )}
                  {attachedPhotos.length > 0 && (
                    <div
                      className={`gs-composer-media-grid${attachedPhotos.length > 1 ? ' gs-composer-media-grid--multi' : ''}`}
                    >
                      {attachedPhotos.map((ph) => (
                        <figure key={ph.id} className="gs-composer-thumb-card">
                          <img
                            src={ph.previewUrl}
                            alt={ph.name || 'Selected post photo preview'}
                            className="gs-composer-thumb-img"
                          />
                          <button
                            type="button"
                            className="gs-composer-thumb-remove"
                            aria-label={`Remove ${ph.name || 'photo'}`}
                            onClick={() => handleRemovePhoto(ph.id)}
                          >
                            <X size={15} aria-hidden="true" />
                          </button>
                          <figcaption className="gs-composer-thumb-meta">
                            <span>
                              {ph.uploading
                                ? 'Uploading…'
                                : ph.statusNote || (ph.width && ph.height ? `${ph.width}×${ph.height}` : 'Ready')}
                            </span>
                            {ph.bytes > 0 && <span>{formatFileSize(ph.bytes)}</span>}
                          </figcaption>
                        </figure>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {attachMode === 'link' && (
                <div className="gs-attach-panel">
                  <div className="gplus-field">
                    <label htmlFor="composer-link-url" className="gplus-label">
                      Link URL
                    </label>
                    <input
                      id="composer-link-url"
                      type="url"
                      className="gplus-input"
                      placeholder="https://example.com/story"
                      autoCapitalize="none"
                      spellCheck={false}
                      value={linkUrl}
                      onChange={(e) => setLinkUrl(e.target.value)}
                    />
                  </div>
                  <div className="gplus-field">
                    <label htmlFor="composer-link-title" className="gplus-label">
                      Preview title
                    </label>
                    <input
                      id="composer-link-title"
                      type="text"
                      className="gplus-input"
                      maxLength={140}
                      placeholder="Headline shown on the card"
                      value={linkTitle}
                      onChange={(e) => setLinkTitle(e.target.value)}
                    />
                  </div>
                  <div className="gplus-field">
                    <label htmlFor="composer-link-desc" className="gplus-label">
                      Short description (optional)
                    </label>
                    <input
                      id="composer-link-desc"
                      type="text"
                      className="gplus-input"
                      maxLength={320}
                      placeholder="Brief summary"
                      value={linkDesc}
                      onChange={(e) => setLinkDesc(e.target.value)}
                    />
                  </div>
                </div>
              )}

              {attachMode === 'poll' && (
                <div className="gs-attach-panel">
                  <div className="gplus-field">
                    <label htmlFor="composer-poll-q" className="gplus-label">
                      Poll question
                    </label>
                    <input
                      id="composer-poll-q"
                      type="text"
                      className="gplus-input"
                      maxLength={200}
                      placeholder="Ask a question..."
                      value={pollQuestion}
                      onChange={(e) => setPollQuestion(e.target.value)}
                    />
                  </div>
                  {pollOptions.map((opt, idx) => (
                    <div key={idx} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <label htmlFor={`composer-poll-opt-${idx}`} className="visually-hidden">
                        Option {idx + 1}
                      </label>
                      <input
                        id={`composer-poll-opt-${idx}`}
                        type="text"
                        className="gplus-input"
                        maxLength={120}
                        placeholder={`Option ${idx + 1}`}
                        value={opt}
                        onChange={(e) =>
                          setPollOptions((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                        }
                      />
                      {pollOptions.length > 2 && (
                        <button
                          type="button"
                          className="gs-icon-action"
                          aria-label={`Remove option ${idx + 1}`}
                          onClick={() => setPollOptions((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          <Trash2 size={16} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  ))}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                    {pollOptions.length < 5 ? (
                      <button
                        type="button"
                        className="gplus-btn"
                        onClick={() => setPollOptions((prev) => [...prev, ''])}
                      >
                        <Plus size={14} aria-hidden="true" />
                        Add option
                      </button>
                    ) : (
                      <span className="gplus-hint">Max 5 options</span>
                    )}
                    <label className="gs-circle-check">
                      <input
                        type="checkbox"
                        checked={pollMulti}
                        onChange={(e) => setPollMulti(e.target.checked)}
                      />
                      <span>Allow multiple choices</span>
                    </label>
                  </div>
                </div>
              )}

              {attachMode === 'location' && (
                <div className="gs-attach-panel">
                  <div className="gplus-field">
                    <label htmlFor="composer-loc-name" className="gplus-label">
                      Place name
                    </label>
                    <input
                      id="composer-loc-name"
                      type="text"
                      className="gplus-input"
                      maxLength={120}
                      placeholder="e.g., Ferry Building Marketplace"
                      value={locName}
                      onChange={(e) => setLocName(e.target.value)}
                    />
                  </div>
                  <div className="gplus-field">
                    <label htmlFor="composer-loc-addr" className="gplus-label">
                      Neighborhood or address (optional)
                    </label>
                    <input
                      id="composer-loc-addr"
                      type="text"
                      className="gplus-input"
                      maxLength={220}
                      placeholder="San Francisco, CA"
                      value={locAddress}
                      onChange={(e) => setLocAddress(e.target.value)}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Audience Selector */}
          <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <legend className="gplus-label" style={{ marginBlockEnd: 4 }}>
              To: Choose audience
            </legend>
            <div className="gs-audience-chips">
              <label className="gs-circle-check">
                <input
                  type="radio"
                  name="composer-visibility"
                  checked={visibility === 'public'}
                  onChange={() => setVisibility('public')}
                />
                <Globe size={14} aria-hidden="true" />
                <span>Public</span>
              </label>
              <label className="gs-circle-check">
                <input
                  type="radio"
                  name="composer-visibility"
                  checked={visibility === 'circles'}
                  onChange={() => setVisibility('circles')}
                />
                <Users size={14} aria-hidden="true" />
                <span>Circles</span>
              </label>
              <label className="gs-circle-check">
                <input
                  type="radio"
                  name="composer-visibility"
                  checked={visibility === 'community'}
                  onChange={() => setVisibility('community')}
                />
                <Users size={14} aria-hidden="true" />
                <span>Community</span>
              </label>
              <label className="gs-circle-check">
                <input
                  type="radio"
                  name="composer-visibility"
                  checked={visibility === 'collection'}
                  onChange={() => setVisibility('collection')}
                />
                <Layers size={14} aria-hidden="true" />
                <span>Collection</span>
              </label>
            </div>

            {visibility === 'circles' && (
              <div className="gs-attach-panel">
                {!user ? (
                  <span className="gplus-hint">Sign in with Google to share with specific Circles.</span>
                ) : circles.length === 0 ? (
                  <span className="gplus-hint">No Circles available yet. Visit People &amp; Circles to organize.</span>
                ) : (
                  <div className="gs-audience-chips">
                    {circles.map((c) => (
                      <label key={c.id} className="gs-circle-check">
                        <input
                          type="checkbox"
                          checked={selectedCircleIds.includes(c.id)}
                          onChange={() => toggleCircle(c.id)}
                        />
                        <span className="gs-circle-dot" style={{ background: c.color }} aria-hidden="true" />
                        <span>
                          {c.name} ({c.memberIds?.length || 0})
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}

            {visibility === 'community' && (
              <div className="gs-attach-panel">
                <div className="gplus-field">
                  <label htmlFor="composer-community" className="gplus-label">
                    Community
                  </label>
                  <select
                    id="composer-community"
                    className="gplus-select"
                    value={selectedCommunityId}
                    onChange={(e) => {
                      setSelectedCommunityId(e.target.value);
                      setSelectedCommunityCat('');
                    }}
                  >
                    <option value="">Choose a community...</option>
                    {joinedCommunities.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  {joinedCommunities.length === 0 && (
                    <span className="gplus-hint">Join a community first to share posts there.</span>
                  )}
                </div>
                {activeCommunity?.categories && activeCommunity.categories.length > 0 && (
                  <div className="gplus-field">
                    <label htmlFor="composer-community-cat" className="gplus-label">
                      Category
                    </label>
                    <select
                      id="composer-community-cat"
                      className="gplus-select"
                      value={selectedCommunityCat}
                      onChange={(e) => setSelectedCommunityCat(e.target.value)}
                    >
                      <option value="">All posts</option>
                      {activeCommunity.categories
                        .filter((cat) => cat.toLowerCase() !== 'all posts')
                        .map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                    </select>
                  </div>
                )}
              </div>
            )}

            {visibility === 'collection' && (
              <div className="gs-attach-panel">
                <div className="gplus-field">
                  <label htmlFor="composer-collection" className="gplus-label">
                    Collection
                  </label>
                  <select
                    id="composer-collection"
                    className="gplus-select"
                    value={selectedCollectionId}
                    onChange={(e) => setSelectedCollectionId(e.target.value)}
                  >
                    <option value="">Choose a collection...</option>
                    {ownedCollections.map((col) => (
                      <option key={col.id} value={col.id}>
                        {col.name}
                      </option>
                    ))}
                  </select>
                  {ownedCollections.length === 0 && (
                    <span className="gplus-hint">Create a collection first to curate posts in it.</span>
                  )}
                </div>
              </div>
            )}
          </fieldset>
        </div>

        <div className="gs-dialog-footer gs-dialog-footer--composer">
          {showDiscardConfirm && (
            <div className="gs-discard-confirm" role="alert">
              <span>Discard draft?</span>
              <button
                type="button"
                className="gplus-btn gplus-btn--primary"
                onClick={() => {
                  resetForm();
                  dialogRef.current?.close();
                }}
              >
                Discard
              </button>
              <button
                type="button"
                className="gplus-btn"
                onClick={() => setShowDiscardConfirm(false)}
              >
                Keep editing
              </button>
            </div>
          )}

          <div className="gs-dialog-footer-actions">
            <button type="button" className="gplus-btn" onClick={requestClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="gplus-btn gplus-btn--green"
              disabled={submitting || photoUploading}
            >
              {submitting ? 'Sharing…' : photoUploading ? 'Uploading…' : 'Share'}
            </button>
          </div>
        </div>
      </form>
    </dialog>
  );
}
