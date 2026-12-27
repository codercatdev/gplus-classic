import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
} from 'react';
import {
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  Download,
  FolderPlus,
  ImagePlus,
  Lock,
  Globe,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Wand2,
  X,
  CheckCircle2,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import type { PhotoEnhancements, PhotoRecord } from '../../types/gplus';
import {
  downloadDataUrl,
  ensurePhotoDataUrlUnderLimit,
  formatBytes,
  loadImageElement,
  MAX_FIRESTORE_DATA_URL_BYTES,
} from './imageUtils';

export interface SavePhotoInput {
  albumName: string;
  caption: string;
  dataUrl: string;
  originalFilter: string;
  enhancements: PhotoEnhancements;
  isAutoAwesome: boolean;
  autoAwesomeType?: string;
  isPublic: boolean;
}

interface BackupQueueItem {
  id: string;
  fileName: string;
  originalBytes: number;
  compressedBytes: number;
  width: number;
  height: number;
  dataUrl: string;
  status: 'compressing' | 'ready' | 'uploading' | 'done' | 'error';
  errorMsg?: string;
}

interface AlbumGalleryTabProps {
  photos: PhotoRecord[];
  currentUid: string | null;
  allAlbumNames: string[];
  customAlbums: string[];
  onAddAlbum: (name: string) => void;
  onSavePhoto: (input: SavePhotoInput) => Promise<boolean>;
  onTogglePlusOne: (photo: PhotoRecord) => Promise<void>;
  onDeletePhoto: (photo: PhotoRecord) => Promise<boolean>;
  onOpenCreativeKit: (photo: PhotoRecord) => void;
  onOpenAutoEnhance: (photo: PhotoRecord) => void;
  onShareToStream: (dataUrl: string, caption: string) => void;
  showToast: (msg: string) => void;
  showError: (msg: string) => void;
  ensureSignedIn: () => Promise<{ uid: string } | null>;
}

const ALL_FILTER = '__all__';
const AUTO_AWESOME_FILTER = '__auto_awesome__';

function attachDialogLightDismiss(dialog: HTMLDialogElement | null): () => void {
  if (!dialog) return () => {};
  const supportsClosedBy = 'closedBy' in HTMLDialogElement.prototype;
  if (supportsClosedBy) return () => {};

  let startedOutside = false;
  const isOutside = (ev: PointerEvent): boolean => {
    const r = dialog.getBoundingClientRect();
    return (
      ev.clientX < r.left ||
      ev.clientX > r.right ||
      ev.clientY < r.top ||
      ev.clientY > r.bottom
    );
  };
  const onDown = (ev: PointerEvent) => {
    startedOutside = dialog.open && isOutside(ev);
  };
  const onUp = (ev: PointerEvent) => {
    if (startedOutside && dialog.open && isOutside(ev)) {
      dialog.close();
    }
    startedOutside = false;
  };
  dialog.addEventListener('pointerdown', onDown);
  dialog.addEventListener('pointerup', onUp);
  return () => {
    dialog.removeEventListener('pointerdown', onDown);
    dialog.removeEventListener('pointerup', onUp);
  };
}

export function AlbumGalleryTab({
  photos,
  currentUid,
  allAlbumNames,
  customAlbums,
  onAddAlbum,
  onSavePhoto,
  onTogglePlusOne,
  onDeletePhoto,
  onOpenCreativeKit,
  onOpenAutoEnhance,
  onShareToStream,
  showToast,
  showError,
  ensureSignedIn,
}: AlbumGalleryTabProps) {
  const [selectedFilter, setSelectedFilter] = useState<string>(ALL_FILTER);
  const [backupOpen, setBackupOpen] = useState<boolean>(true);
  const [dragActive, setDragActive] = useState<boolean>(false);
  const [queue, setQueue] = useState<BackupQueueItem[]>([]);
  const [backupAlbum, setBackupAlbum] = useState<string>('Auto Backup');
  const [backupVisibility, setBackupVisibility] = useState<'public' | 'private'>('public');
  const [backupCaptionPrefix, setBackupCaptionPrefix] = useState<string>('');
  const [uploadingBatch, setUploadingBatch] = useState<boolean>(false);

  // Lightbox state
  const [lightboxPhotoId, setLightboxPhotoId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);
  const lightboxRef = useRef<HTMLDialogElement | null>(null);
  const lightboxTitleId = useId();

  // New Album modal state
  const newAlbumDialogRef = useRef<HTMLDialogElement | null>(null);
  const newAlbumTitleId = useId();
  const newAlbumInputId = useId();
  const newAlbumErrorId = useId();
  const [newAlbumName, setNewAlbumName] = useState<string>('');
  const [newAlbumError, setNewAlbumError] = useState<string>('');
  const [newAlbumTouched, setNewAlbumTouched] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const backupAlbumSelectId = useId();
  const backupPrefixId = useId();

  // Distinct albums list combining photos + custom session albums
  const albumOptions = useMemo(() => {
    const set = new Set<string>(['Auto Backup', 'Auto Awesome', 'Creative Kit Edits', ...allAlbumNames, ...customAlbums]);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allAlbumNames, customAlbums]);

  const filterAlbums = useMemo(() => {
    const set = new Set<string>([...allAlbumNames, ...customAlbums]);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allAlbumNames, customAlbums]);

  const autoAwesomeCount = useMemo(
    () => photos.filter((p) => p.isAutoAwesome).length,
    [photos]
  );

  const visiblePhotos = useMemo(() => {
    if (selectedFilter === ALL_FILTER) return photos;
    if (selectedFilter === AUTO_AWESOME_FILTER) {
      return photos.filter((p) => p.isAutoAwesome);
    }
    return photos.filter((p) => p.albumName === selectedFilter);
  }, [photos, selectedFilter]);

  const activePhotoIndex = useMemo(() => {
    if (!lightboxPhotoId) return -1;
    return visiblePhotos.findIndex((p) => p.id === lightboxPhotoId);
  }, [lightboxPhotoId, visiblePhotos]);

  const activePhoto = activePhotoIndex >= 0 ? visiblePhotos[activePhotoIndex] : null;

  // Keep native dialog open/close synced with state
  useEffect(() => {
    const dialog = lightboxRef.current;
    if (!dialog) return;
    if (activePhoto && !dialog.open) {
      dialog.showModal();
    } else if (!activePhoto && dialog.open) {
      dialog.close();
    }
  }, [activePhoto]);

  useEffect(() => {
    const cleanupLightbox = attachDialogLightDismiss(lightboxRef.current);
    const cleanupNewAlbum = attachDialogLightDismiss(newAlbumDialogRef.current);
    return () => {
      cleanupLightbox();
      cleanupNewAlbum();
    };
  }, []);

  // Keyboard arrow nav inside open lightbox
  useEffect(() => {
    if (!activePhoto) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement) return;
      if (ev.key === 'ArrowLeft' && visiblePhotos.length > 1) {
        const nextIdx = (activePhotoIndex - 1 + visiblePhotos.length) % visiblePhotos.length;
        setLightboxPhotoId(visiblePhotos[nextIdx].id);
        setConfirmDeleteId(null);
      } else if (ev.key === 'ArrowRight' && visiblePhotos.length > 1) {
        const nextIdx = (activePhotoIndex + 1) % visiblePhotos.length;
        setLightboxPhotoId(visiblePhotos[nextIdx].id);
        setConfirmDeleteId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activePhoto, activePhotoIndex, visiblePhotos]);

  const handleCloseLightbox = useCallback(() => {
    const dialog = lightboxRef.current;
    if (dialog?.open) dialog.close();
    setLightboxPhotoId(null);
    setConfirmDeleteId(null);
  }, []);

  const handleQueueFiles = useCallback(async (files: FileList | File[]) => {
    const { isSupportedImageFile, prepareImageBlob, uploadBlobOrFallbackInline } =
      await import('../../lib/mediaUpload');
    const list = Array.from(files).filter((f) => isSupportedImageFile(f));
    if (list.length === 0) {
      showError('Please choose one or more image files (JPEG, PNG, WebP, or GIF).');
      return;
    }

    const pendingItems: BackupQueueItem[] = list.map((f, idx) => ({
      id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
      fileName: f.name,
      originalBytes: f.size,
      compressedBytes: 0,
      width: 0,
      height: 0,
      dataUrl: '',
      status: 'compressing',
    }));

    setBackupOpen(true);
    setQueue((prev) => [...pendingItems, ...prev]);

    for (let i = 0; i < list.length; i++) {
      const file = list[i];
      const itemId = pendingItems[i].id;
      try {
        const prepared = await prepareImageBlob(file, {
          maxEdge: 2048,
          preserveGif: true,
        });
        let storedUrl = '';
        let storedBytes = prepared.bytes;
        try {
          const uploaded = await uploadBlobOrFallbackInline(prepared.blob, MAX_FIRESTORE_DATA_URL_BYTES);
          storedUrl = uploaded.url;
          storedBytes = uploaded.bytes;
        } finally {
          URL.revokeObjectURL(prepared.previewUrl);
        }
        setQueue((prev) =>
          prev.map((q) =>
            q.id === itemId
              ? {
                  ...q,
                  compressedBytes: storedBytes,
                  width: prepared.width || 0,
                  height: prepared.height || 0,
                  dataUrl: storedUrl,
                  status: 'ready',
                }
              : q
          )
        );
      } catch (err) {
        setQueue((prev) =>
          prev.map((q) =>
            q.id === itemId
              ? {
                  ...q,
                  status: 'error',
                  errorMsg: err instanceof Error ? err.message : 'Unable to process image.',
                }
              : q
          )
        );
      }
    }
  }, [showError]);

  const handleDrop = useCallback(
    (ev: DragEvent<HTMLDivElement>) => {
      ev.preventDefault();
      setDragActive(false);
      if (ev.dataTransfer.files && ev.dataTransfer.files.length > 0) {
        const snapshot = Array.from(ev.dataTransfer.files);
        void handleQueueFiles(snapshot);
      }
    },
    [handleQueueFiles]
  );

  const handleBackupAll = useCallback(async () => {
    const readyItems = queue.filter((q) => q.status === 'ready');
    if (readyItems.length === 0) return;

    const authed = await ensureSignedIn();
    if (!authed) return;

    setUploadingBatch(true);
    let savedCount = 0;
    const prefix = backupCaptionPrefix.trim();

    for (const item of readyItems) {
      setQueue((prev) =>
        prev.map((q) => (q.id === item.id ? { ...q, status: 'uploading' } : q))
      );
      const baseTitle = item.fileName.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
      const caption = prefix ? `${prefix} — ${baseTitle}` : baseTitle || 'Auto Backup photo';
      const ok = await onSavePhoto({
        albumName: backupAlbum || 'Auto Backup',
        caption,
        dataUrl: item.dataUrl,
        originalFilter: 'auto-backup',
        enhancements: { filter: 'none' },
        isAutoAwesome: false,
        isPublic: backupVisibility === 'public',
      });
      if (ok) {
        savedCount++;
        setQueue((prev) =>
          prev.map((q) => (q.id === item.id ? { ...q, status: 'done' } : q))
        );
      } else {
        setQueue((prev) =>
          prev.map((q) =>
            q.id === item.id ? { ...q, status: 'error', errorMsg: 'Backup failed. Retry.' } : q
          )
        );
      }
    }
    setUploadingBatch(false);
    if (savedCount > 0) {
      showToast(`Backed up ${savedCount} photo${savedCount === 1 ? '' : 's'} to "${backupAlbum}".`);
    }
  }, [backupAlbum, backupCaptionPrefix, backupVisibility, ensureSignedIn, onSavePhoto, queue, showToast]);

  const handleDownloadFormatted = useCallback(
    async (photo: PhotoRecord, format: 'png' | 'webp') => {
      try {
        const img = await loadImageElement(photo.dataUrl);
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || 800;
        canvas.height = img.naturalHeight || 540;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const mime = format === 'png' ? 'image/png' : 'image/webp';
        let out = canvas.toDataURL(mime, format === 'webp' ? 0.92 : undefined);
        let ext: string = format;
        if (format === 'webp' && !out.startsWith('data:image/webp')) {
          out = canvas.toDataURL('image/png');
          ext = 'png';
        }
        const slug = (photo.caption || photo.albumName || 'google-plus-photo')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 48);
        downloadDataUrl(out, `${slug || 'photo'}.${ext}`);
        showToast(`Downloaded as ${ext.toUpperCase()}.`);
      } catch {
        downloadDataUrl(photo.dataUrl, 'google-plus-photo.png');
      }
    },
    [showToast]
  );

  const handleShareFromLightbox = useCallback(
    async (photo: PhotoRecord) => {
      try {
        const safeUrl = await ensurePhotoDataUrlUnderLimit(photo.dataUrl, 800, MAX_FIRESTORE_DATA_URL_BYTES);
        handleCloseLightbox();
        onShareToStream(
          safeUrl,
          photo.caption
            ? `${photo.caption} (${photo.albumName})`
            : `Shared from ${photo.albumName}`
        );
      } catch {
        handleCloseLightbox();
        onShareToStream(photo.dataUrl, photo.caption || `Shared from ${photo.albumName}`);
      }
    },
    [handleCloseLightbox, onShareToStream]
  );

  const handleCreateAlbumSubmit = (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    setNewAlbumTouched(true);
    const trimmed = newAlbumName.trim();
    if (!trimmed) {
      setNewAlbumError('Enter an album name to continue.');
      return;
    }
    if (trimmed.length > 80) {
      setNewAlbumError('Album name must be 80 characters or fewer.');
      return;
    }
    onAddAlbum(trimmed);
    setSelectedFilter(trimmed);
    setBackupAlbum(trimmed);
    setNewAlbumName('');
    setNewAlbumError('');
    setNewAlbumTouched(false);
    newAlbumDialogRef.current?.close();
    showToast(`Created album "${trimmed}".`);
  };

  const readyQueueCount = queue.filter((q) => q.status === 'ready').length;
  const completedQueueCount = queue.filter((q) => q.status === 'done').length;

  return (
    <div className="photos-stack">
      {/* Album Filter Bar & Quick Summary */}
      <div className="photos-toolbar-card">
        <div className="photos-toolbar-top">
          <div className="photos-summary-stats" aria-label="Library overview">
            <span>
              <strong>{photos.length}</strong> photos
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong>{filterAlbums.length}</strong> albums
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong>{autoAwesomeCount}</strong> Auto Awesome
            </span>
          </div>
          <div className="photos-toolbar-actions">
            <button
              type="button"
              className="gplus-btn"
              onClick={() => setBackupOpen((prev) => !prev)}
              aria-expanded={backupOpen}
            >
              <CloudUpload size={16} aria-hidden="true" />
              Auto-Backup Utility
            </button>
            <button
              type="button"
              className="gplus-btn gplus-btn--primary"
              onClick={() => {
                setNewAlbumError('');
                setNewAlbumTouched(false);
                newAlbumDialogRef.current?.showModal();
              }}
            >
              <FolderPlus size={16} aria-hidden="true" />
              New Album
            </button>
          </div>
        </div>

        <div role="group" className="photos-album-bar" aria-label="Filter photos by album">
          <button
            type="button"
            className="photos-album-chip"
            aria-pressed={selectedFilter === ALL_FILTER}
            onClick={() => setSelectedFilter(ALL_FILTER)}
          >
            All Photos
            <span className="photos-chip-count">{photos.length}</span>
          </button>
          <button
            type="button"
            className="photos-album-chip photos-album-chip--sparkle"
            aria-pressed={selectedFilter === AUTO_AWESOME_FILTER}
            onClick={() => setSelectedFilter(AUTO_AWESOME_FILTER)}
          >
            <Sparkles size={14} aria-hidden="true" />
            Auto Awesome
            <span className="photos-chip-count">{autoAwesomeCount}</span>
          </button>
          {filterAlbums.map((album) => {
            const count = photos.filter((p) => p.albumName === album).length;
            return (
              <button
                key={album}
                type="button"
                className="photos-album-chip"
                aria-pressed={selectedFilter === album}
                onClick={() => setSelectedFilter(album)}
              >
                {album}
                <span className="photos-chip-count">{count}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Auto-Backup Batch Importer */}
      {backupOpen && (
        <section className="photos-backup-panel" aria-labelledby="auto-backup-heading">
          <div className="photos-backup-head">
            <div>
              <h2 id="auto-backup-heading" className="photos-section-title">
                <CloudUpload size={18} aria-hidden="true" />
                Auto-Backup Batch Importer
              </h2>
              <p className="photos-section-sub">
                Drop photos to automatically resize, optimize, and back them up to your private or public albums.
              </p>
            </div>
            <button
              type="button"
              className="gplus-btn gplus-btn--ghost"
              aria-label="Hide Auto-Backup panel"
              onClick={() => setBackupOpen(false)}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          <div
            className={`photos-dropzone ${dragActive ? 'photos-dropzone--active' : ''}`}
            onDragOver={(ev) => {
              ev.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
          >
            <ImagePlus size={28} aria-hidden="true" className="photos-dropzone-icon" />
            <p className="photos-dropzone-title">Drag &amp; drop photos here</p>
            <p className="photos-dropzone-hint">
              Select multiple JPEG, PNG, WebP, or GIF files (up to 25 MB each) — preserved in crisp HD.
            </p>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*"
              className="visually-hidden"
              id="photos-backup-file-input"
              onChange={(ev) => {
                if (ev.target.files && ev.target.files.length > 0) {
                  const snapshot = Array.from(ev.target.files);
                  ev.target.value = '';
                  void handleQueueFiles(snapshot);
                }
              }}
            />
            <button
              type="button"
              className="gplus-btn gplus-btn--blue"
              onClick={() => fileInputRef.current?.click()}
            >
              Choose Photos from Device
            </button>
          </div>

          <div className="photos-backup-options">
            <div className="gplus-field">
              <label htmlFor={backupAlbumSelectId} className="gplus-label">
                Destination Album
              </label>
              <select
                id={backupAlbumSelectId}
                className="gplus-select"
                value={backupAlbum}
                onChange={(ev) => setBackupAlbum(ev.target.value)}
              >
                {albumOptions.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </div>

            <div className="gplus-field">
              <label htmlFor={backupPrefixId} className="gplus-label">
                Caption Prefix (optional)
              </label>
              <input
                id={backupPrefixId}
                type="text"
                className="gplus-input"
                value={backupCaptionPrefix}
                onChange={(ev) => setBackupCaptionPrefix(ev.target.value)}
                placeholder="e.g. Weekend Trip"
                maxLength={80}
              />
            </div>

            <fieldset className="photos-radio-fieldset">
              <legend className="gplus-label">Visibility</legend>
              <div className="photos-radio-row">
                <label className="photos-radio-pill">
                  <input
                    type="radio"
                    name="backup-visibility"
                    value="public"
                    checked={backupVisibility === 'public'}
                    onChange={() => setBackupVisibility('public')}
                  />
                  <Globe size={14} aria-hidden="true" />
                  Public
                </label>
                <label className="photos-radio-pill">
                  <input
                    type="radio"
                    name="backup-visibility"
                    value="private"
                    checked={backupVisibility === 'private'}
                    onChange={() => setBackupVisibility('private')}
                  />
                  <Lock size={14} aria-hidden="true" />
                  Private
                </label>
              </div>
            </fieldset>
          </div>

          {queue.length > 0 && (
            <div className="photos-queue">
              <div className="photos-queue-head">
                <span className="photos-queue-label">
                  Backup Queue ({queue.length} file{queue.length === 1 ? '' : 's'}
                  {completedQueueCount > 0 ? ` · ${completedQueueCount} saved` : ''})
                </span>
                <div className="photos-queue-btns">
                  <button
                    type="button"
                    className="gplus-btn gplus-btn--ghost"
                    onClick={() => setQueue([])}
                    disabled={uploadingBatch}
                  >
                    Clear Queue
                  </button>
                  <button
                    type="button"
                    className="gplus-btn gplus-btn--primary"
                    disabled={readyQueueCount === 0 || uploadingBatch}
                    onClick={() => void handleBackupAll()}
                  >
                    <CloudUpload size={15} aria-hidden="true" />
                    {uploadingBatch
                      ? 'Backing up…'
                      : `Back Up ${readyQueueCount} Photo${readyQueueCount === 1 ? '' : 's'}`}
                  </button>
                </div>
              </div>

              <ul className="photos-queue-list">
                {queue.map((item) => {
                  const savings =
                    item.originalBytes > 0 && item.compressedBytes > 0
                      ? Math.max(0, Math.round((1 - item.compressedBytes / item.originalBytes) * 100))
                      : 0;
                  return (
                    <li key={item.id} className="photos-queue-item">
                      {item.dataUrl ? (
                        <img
                          src={item.dataUrl}
                          alt=""
                          width={56}
                          height={42}
                          className="photos-queue-thumb"
                        />
                      ) : (
                        <div className="photos-queue-thumb photos-queue-thumb--empty" aria-hidden="true" />
                      )}
                      <div className="photos-queue-meta">
                        <strong className="photos-queue-name">{item.fileName}</strong>
                        <span className="photos-queue-sizes">
                          {item.status === 'compressing' && 'Optimizing…'}
                          {item.status !== 'compressing' && item.compressedBytes > 0 && (
                            <>
                              {formatBytes(item.originalBytes)} → <strong>{formatBytes(item.compressedBytes)}</strong>
                              {savings > 0 ? ` (${savings}% smaller)` : ''}
                              {` · ${item.width}×${item.height}`}
                            </>
                          )}
                          {item.errorMsg && <span className="gplus-error-text"> {item.errorMsg}</span>}
                        </span>
                      </div>
                      <span className={`photos-queue-status photos-queue-status--${item.status}`}>
                        {(item.status === 'compressing' || item.status === 'uploading') && (
                          <Loader2 size={14} aria-hidden="true" className="photos-spin" />
                        )}
                        {item.status === 'done' && <CheckCircle2 size={14} aria-hidden="true" />}
                        {item.status === 'error' && <AlertCircle size={14} aria-hidden="true" />}
                        {item.status === 'compressing' && 'Optimizing'}
                        {item.status === 'ready' && 'Ready'}
                        {item.status === 'uploading' && 'Saving'}
                        {item.status === 'done' && 'Backed up'}
                        {item.status === 'error' && 'Error'}
                      </span>
                      <button
                        type="button"
                        className="gplus-btn gplus-btn--ghost photos-icon-btn"
                        aria-label={`Remove ${item.fileName} from queue`}
                        disabled={item.status === 'uploading'}
                        onClick={() => setQueue((prev) => prev.filter((q) => q.id !== item.id))}
                      >
                        <X size={14} aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* Photo Grid */}
      {visiblePhotos.length === 0 ? (
        <div className="gplus-empty-state">
          <p className="photos-empty-title">No photos in this album yet.</p>
          <p className="photos-empty-sub">
            Drop images into the Auto-Backup Utility above, or create a scenic photo inside Creative Kit or Auto Awesome.
          </p>
        </div>
      ) : (
        <div className="photos-grid" role="list" aria-label="Photo gallery">
          {visiblePhotos.map((photo) => {
            const liked = Boolean(currentUid && photo.plusOneBy?.includes(currentUid));
            const label = photo.caption || photo.albumName || 'Photo';
            return (
              <article key={photo.id} className="photos-card" role="listitem">
                <button
                  type="button"
                  className="photos-card-media-btn"
                  aria-label={`Open photo ${label} in lightbox`}
                  onClick={() => {
                    setLightboxPhotoId(photo.id);
                    setConfirmDeleteId(null);
                  }}
                >
                  <img
                    src={photo.dataUrl}
                    alt={label}
                    width={400}
                    height={300}
                    loading="lazy"
                    className="photos-card-img"
                  />
                  {photo.isAutoAwesome && (
                    <span className="photos-awesome-badge">
                      <Sparkles size={12} aria-hidden="true" />
                      {photo.autoAwesomeType || 'Auto Awesome'}
                    </span>
                  )}
                  {!photo.isPublic && (
                    <span className="photos-private-badge" aria-label="Private photo">
                      <Lock size={12} aria-hidden="true" />
                      Private
                    </span>
                  )}
                </button>

                <header className="photos-card-info">
                  <h3 className="photos-card-title">{photo.caption || 'Untitled photo'}</h3>
                  <p className="photos-card-meta">
                    {photo.albumName} · {photo.ownerName}
                  </p>
                </header>

                <footer className="photos-card-footer">
                  <button
                    type="button"
                    className="gplus-plusone-btn"
                    aria-pressed={liked}
                    aria-label={`${liked ? 'Remove +1 from' : '+1'} ${label}`}
                    onClick={() => void onTogglePlusOne(photo)}
                  >
                    +1 <span>{photo.plusOneCount ?? photo.plusOneBy?.length ?? 0}</span>
                  </button>
                  <div className="photos-card-quick-actions">
                    <button
                      type="button"
                      className="gplus-btn gplus-btn--ghost photos-icon-btn"
                      aria-label={`Edit ${label} in Creative Kit`}
                      onClick={() => onOpenCreativeKit(photo)}
                    >
                      <SlidersHorizontal size={15} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="gplus-btn gplus-btn--ghost photos-icon-btn"
                      aria-label={`Share ${label} to stream`}
                      onClick={() => void handleShareFromLightbox(photo)}
                    >
                      <Share2 size={15} aria-hidden="true" />
                    </button>
                  </div>
                </footer>
              </article>
            );
          })}
        </div>
      )}

      {/* Native <dialog> Lightbox */}
      <dialog
        ref={lightboxRef}
        className="photos-lightbox-dialog"
        aria-labelledby={lightboxTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          setLightboxPhotoId(null);
          setConfirmDeleteId(null);
        }}
      >
        {activePhoto && (
          <div className="photos-lightbox-inner">
            <header className="photos-lightbox-header">
              <div className="photos-lightbox-title-group">
                <h1 id={lightboxTitleId} className="photos-lightbox-title">
                  {activePhoto.caption || activePhoto.albumName}
                </h1>
                <p className="photos-lightbox-meta">
                  {activePhoto.ownerName} · Album: <strong>{activePhoto.albumName}</strong>
                  {' · '}
                  {(() => {
                    const dt = new Date(activePhoto.createdAt);
                    return Number.isNaN(dt.getTime())
                      ? ''
                      : dt.toLocaleDateString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                        });
                  })()}
                  {!activePhoto.isPublic && ' · Private'}
                </p>
              </div>
              <button
                type="button"
                className="gplus-btn gplus-btn--ghost photos-icon-btn"
                aria-label="Close photo lightbox"
                autoFocus
                onClick={handleCloseLightbox}
              >
                <X size={20} aria-hidden="true" />
              </button>
            </header>

            <div className="photos-lightbox-stage">
              {visiblePhotos.length > 1 && (
                <button
                  type="button"
                  className="photos-lightbox-nav photos-lightbox-nav--prev"
                  aria-label="Previous photo"
                  onClick={() => {
                    const prevIdx =
                      (activePhotoIndex - 1 + visiblePhotos.length) % visiblePhotos.length;
                    setLightboxPhotoId(visiblePhotos[prevIdx].id);
                    setConfirmDeleteId(null);
                  }}
                >
                  <ChevronLeft size={24} aria-hidden="true" />
                </button>
              )}

              <img
                src={activePhoto.dataUrl}
                alt={activePhoto.caption || activePhoto.albumName}
                className="photos-lightbox-img"
              />

              {visiblePhotos.length > 1 && (
                <button
                  type="button"
                  className="photos-lightbox-nav photos-lightbox-nav--next"
                  aria-label="Next photo"
                  onClick={() => {
                    const nextIdx = (activePhotoIndex + 1) % visiblePhotos.length;
                    setLightboxPhotoId(visiblePhotos[nextIdx].id);
                    setConfirmDeleteId(null);
                  }}
                >
                  <ChevronRight size={24} aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="photos-lightbox-badges">
              {activePhoto.isAutoAwesome && (
                <span className="gplus-pill photos-pill-sparkle">
                  <Sparkles size={13} aria-hidden="true" />
                  Auto Awesome{activePhoto.autoAwesomeType ? `: ${activePhoto.autoAwesomeType}` : ''}
                </span>
              )}
              {activePhoto.enhancements?.filter && activePhoto.enhancements.filter !== 'none' && (
                <span className="gplus-pill">Filter: {activePhoto.enhancements.filter}</span>
              )}
              {activePhoto.enhancements?.crop && activePhoto.enhancements.crop !== 'free' && (
                <span className="gplus-pill">Crop: {activePhoto.enhancements.crop}</span>
              )}
            </div>

            <footer className="photos-lightbox-actions">
              <button
                type="button"
                className="gplus-plusone-btn"
                aria-pressed={Boolean(currentUid && activePhoto.plusOneBy?.includes(currentUid))}
                onClick={() => void onTogglePlusOne(activePhoto)}
              >
                +1 <span>{activePhoto.plusOneCount ?? activePhoto.plusOneBy?.length ?? 0}</span>
              </button>

              <button
                type="button"
                className="gplus-btn"
                onClick={() => void handleDownloadFormatted(activePhoto, 'png')}
              >
                <Download size={15} aria-hidden="true" />
                PNG
              </button>
              <button
                type="button"
                className="gplus-btn"
                onClick={() => void handleDownloadFormatted(activePhoto, 'webp')}
              >
                <Download size={15} aria-hidden="true" />
                WebP
              </button>
              <button
                type="button"
                className="gplus-btn"
                onClick={() => {
                  const chosen = activePhoto;
                  handleCloseLightbox();
                  onOpenCreativeKit(chosen);
                }}
              >
                <SlidersHorizontal size={15} aria-hidden="true" />
                Open in Creative Kit
              </button>
              <button
                type="button"
                className="gplus-btn"
                onClick={() => {
                  const chosen = activePhoto;
                  handleCloseLightbox();
                  onOpenAutoEnhance(chosen);
                }}
              >
                <Wand2 size={15} aria-hidden="true" />
                Auto Enhance
              </button>
              <button
                type="button"
                className="gplus-btn gplus-btn--primary"
                onClick={() => void handleShareFromLightbox(activePhoto)}
              >
                <Share2 size={15} aria-hidden="true" />
                Share to Stream
              </button>

              {currentUid && activePhoto.ownerId === currentUid && (
                confirmDeleteId === activePhoto.id ? (
                  <div className="photos-confirm-inline">
                    <span>Delete photo?</span>
                    <button
                      type="button"
                      className="gplus-btn"
                      onClick={() => setConfirmDeleteId(null)}
                      disabled={deleting}
                    >
                      Keep
                    </button>
                    <button
                      type="button"
                      className="gplus-btn gplus-btn--primary"
                      disabled={deleting}
                      onClick={async () => {
                        setDeleting(true);
                        const ok = await onDeletePhoto(activePhoto);
                        setDeleting(false);
                        if (ok) {
                          handleCloseLightbox();
                        }
                      }}
                    >
                      {deleting ? 'Deleting…' : 'Confirm Delete'}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="gplus-btn gplus-btn--ghost"
                    onClick={() => setConfirmDeleteId(activePhoto.id)}
                    aria-label="Delete this photo"
                  >
                    <Trash2 size={15} aria-hidden="true" />
                    Delete
                  </button>
                )
              )}
            </footer>
          </div>
        )}
      </dialog>

      {/* Native <dialog> Create New Album */}
      <dialog
        ref={newAlbumDialogRef}
        className="photos-small-dialog"
        aria-labelledby={newAlbumTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
      >
        <form onSubmit={handleCreateAlbumSubmit} className="photos-dialog-form" noValidate>
          <header className="photos-dialog-header">
            <h1 id={newAlbumTitleId} className="photos-lightbox-title">
              Create New Album
            </h1>
            <button
              type="button"
              className="gplus-btn gplus-btn--ghost photos-icon-btn"
              aria-label="Close new album dialog"
              onClick={() => newAlbumDialogRef.current?.close()}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </header>

          <div className="gplus-field">
            <label htmlFor={newAlbumInputId} className="gplus-label">
              Album Name
            </label>
            <span className="gplus-hint">
              Your album stays ready in the studio and saves permanently once you upload or save a photo into it.
            </span>
            <input
              id={newAlbumInputId}
              type="text"
              className="gplus-input"
              autoFocus
              required
              maxLength={80}
              value={newAlbumName}
              aria-invalid={newAlbumTouched && Boolean(newAlbumError) ? 'true' : 'false'}
              aria-describedby={newAlbumTouched && newAlbumError ? newAlbumErrorId : undefined}
              placeholder="e.g. Summer Road Trip 2013"
              onChange={(ev) => {
                setNewAlbumName(ev.target.value);
                if (newAlbumError) setNewAlbumError('');
              }}
              onBlur={() => {
                setNewAlbumTouched(true);
                if (!newAlbumName.trim()) setNewAlbumError('Enter an album name to continue.');
              }}
            />
            {newAlbumTouched && newAlbumError && (
              <p id={newAlbumErrorId} className="gplus-error-text" role="alert">
                {newAlbumError}
              </p>
            )}
          </div>

          <footer className="photos-dialog-footer">
            <button
              type="button"
              className="gplus-btn"
              onClick={() => newAlbumDialogRef.current?.close()}
            >
              Cancel
            </button>
            <button type="submit" className="gplus-btn gplus-btn--primary">
              Create Album
            </button>
          </footer>
        </form>
      </dialog>
    </div>
  );
}
