import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { addDoc, collection, deleteDoc, doc, updateDoc } from 'firebase/firestore';
import { Camera, Images, SlidersHorizontal, Sparkles, Wand2 } from 'lucide-react';
import { useGPlus } from '../../App';
import { db, formatActionError, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { PhotoRecord } from '../../types/gplus';
import { AlbumGalleryTab, type SavePhotoInput } from './AlbumGalleryTab';
import { AutoAwesomeTab } from './AutoAwesomeTab';
import { AutoEnhanceTab } from './AutoEnhanceTab';
import { CreativeKitTab } from './CreativeKitTab';
import {
  ensurePhotoDataUrlUnderLimit,
  MAX_FIRESTORE_DATA_URL_BYTES,
} from './imageUtils';
import { isFirestoreSafeImageUrl, uploadDataUrlIfLarge } from '../../lib/mediaUpload';
import './photos-creative.css';

type StudioTab = 'albums' | 'creative' | 'enhance' | 'awesome';

const TABS: { id: StudioTab; label: string; icon: typeof Images }[] = [
  { id: 'albums', label: 'Cloud Albums', icon: Images },
  { id: 'creative', label: 'Creative Kit', icon: SlidersHorizontal },
  { id: 'enhance', label: 'Auto Enhance', icon: Wand2 },
  { id: 'awesome', label: 'Auto Awesome', icon: Sparkles },
];

export function PhotosView() {
  const {
    user,
    activeIdentity,
    photos,
    route,
    ensureSignedIn,
    openComposer,
    showToast,
    showError,
    authedPost,
  } = useGPlus();

  const initialTab = useMemo<StudioTab>(() => {
    const q = route.query?.tab;
    if (q === 'creative' || q === 'enhance' || q === 'awesome' || q === 'albums') {
      return q;
    }
    return 'albums';
  }, [route.query]);

  const [activeTab, setActiveTab] = useState<StudioTab>(initialTab);
  const [customAlbums, setCustomAlbums] = useState<string[]>([]);
  const [creativeIncoming, setCreativeIncoming] = useState<PhotoRecord | null>(null);
  const [enhanceIncoming, setEnhanceIncoming] = useState<PhotoRecord | null>(null);
  const [optimisticPlusOnes, setOptimisticPlusOnes] = useState<
    Record<string, { plusOneBy: string[]; plusOneCount: number }>
  >({});

  const tabRefs = useRef<Record<StudioTab, HTMLButtonElement | null>>({
    albums: null,
    creative: null,
    enhance: null,
    awesome: null,
  });
  const tabBaseId = useId();
  const [supportsFocusGroup, setSupportsFocusGroup] = useState<boolean>(false);

  useEffect(() => {
    setSupportsFocusGroup(typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype);
  }, []);

  useEffect(() => {
    const q = route.query?.tab;
    if (q === 'creative' || q === 'enhance' || q === 'awesome' || q === 'albums') {
      setActiveTab(q);
    }
  }, [route.query]);

  // Clear optimistic overrides whenever snapshot updates photos
  useEffect(() => {
    setOptimisticPlusOnes({});
  }, [photos]);

  const mergedPhotos = useMemo(() => {
    if (Object.keys(optimisticPlusOnes).length === 0) return photos;
    return photos.map((p) => {
      const ov = optimisticPlusOnes[p.id];
      return ov ? { ...p, plusOneBy: ov.plusOneBy, plusOneCount: ov.plusOneCount } : p;
    });
  }, [optimisticPlusOnes, photos]);

  const allAlbumNames = useMemo(() => {
    const set = new Set<string>();
    mergedPhotos.forEach((p) => {
      if (p.albumName) set.add(p.albumName);
    });
    customAlbums.forEach((a) => set.add(a));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [customAlbums, mergedPhotos]);

  const handleAddAlbum = useCallback((name: string) => {
    const clean = name.trim();
    if (!clean) return;
    setCustomAlbums((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
  }, []);

  const handleSavePhoto = useCallback(
    async (input: SavePhotoInput): Promise<boolean> => {
      const authed = await ensureSignedIn();
      if (!authed) return false;

      let safeDataUrl = input.dataUrl;
      try {
        safeDataUrl = await uploadDataUrlIfLarge(safeDataUrl, MAX_FIRESTORE_DATA_URL_BYTES);
        const normalized = isFirestoreSafeImageUrl(safeDataUrl);
        if (!normalized) {
          safeDataUrl = await ensurePhotoDataUrlUnderLimit(
            input.dataUrl,
            1280,
            MAX_FIRESTORE_DATA_URL_BYTES
          );
        } else {
          safeDataUrl = normalized;
        }
        if (!isFirestoreSafeImageUrl(safeDataUrl)) {
          showError('This image is too large to save. Try cropping or using a smaller photo.');
          return false;
        }
      } catch {
        showError('Unable to prepare image for saving.');
        return false;
      }

      const payload: Record<string, unknown> = {
        ownerId: authed.uid,
        ownerName: activeIdentity?.displayName || authed.displayName || 'Google+ User',
        albumName: input.albumName.trim() || 'Auto Backup',
        caption: input.caption.trim().slice(0, 500),
        dataUrl: safeDataUrl,
        originalFilter: input.originalFilter.slice(0, 80),
        enhancements: input.enhancements ?? {},
        isAutoAwesome: Boolean(input.isAutoAwesome),
        isPublic: Boolean(input.isPublic),
        plusOneBy: [],
        plusOneCount: 0,
        createdAt: new Date().toISOString(),
      };
      if (input.autoAwesomeType) {
        payload.autoAwesomeType = input.autoAwesomeType.slice(0, 40);
      }

      try {
        await addDoc(collection(db, 'photos'), payload);
        handleAddAlbum(input.albumName);
        return true;
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.CREATE, 'photos');
        } catch {
          showError(formatActionError('Unable to save photo right now. Please sign in and try again.', err));
        }
        return false;
      }
    },
    [activeIdentity?.displayName, ensureSignedIn, handleAddAlbum, showError]
  );

  const handleTogglePlusOne = useCallback(
    async (photo: PhotoRecord) => {
      const authed = await ensureSignedIn();
      if (!authed) return;

      const currentBy = Array.isArray(photo.plusOneBy) ? photo.plusOneBy : [];
      const currentCount =
        typeof photo.plusOneCount === 'number' ? photo.plusOneCount : currentBy.length;
      const already = currentBy.includes(authed.uid);
      const nextBy = already
        ? currentBy.filter((uid) => uid !== authed.uid)
        : [...currentBy, authed.uid];
      const nextCount = already ? Math.max(0, currentCount - 1) : currentCount + 1;

      setOptimisticPlusOnes((prev) => ({
        ...prev,
        [photo.id]: { plusOneBy: nextBy, plusOneCount: nextCount },
      }));

      try {
        await updateDoc(doc(db, 'photos', photo.id), {
          plusOneBy: nextBy,
          plusOneCount: nextCount,
        });
        if (!already && photo.ownerId && photo.ownerId !== authed.uid) {
          void authedPost('/api/notifications/emit', {
            recipientId: photo.ownerId,
            category: 'social',
            type: 'photo_plus_one',
            photoId: photo.id,
          }).catch(() => {
            // Non-blocking notification
          });
        }
      } catch (err) {
        setOptimisticPlusOnes((prev) => {
          const next = { ...prev };
          delete next[photo.id];
          return next;
        });
        try {
          handleFirestoreError(err, OperationType.UPDATE, `photos/${photo.id}`);
        } catch {
          showError(formatActionError('Could not update +1 for this photo.', err));
        }
      }
    },
    [activeIdentity?.displayName, authedPost, ensureSignedIn, showError]
  );

  const handleDeletePhoto = useCallback(
    async (photo: PhotoRecord): Promise<boolean> => {
      const authed = await ensureSignedIn();
      if (!authed) return false;
      if (photo.ownerId !== authed.uid) {
        showError('You can only delete photos you added.');
        return false;
      }

      try {
        await deleteDoc(doc(db, 'photos', photo.id));
        showToast('Photo removed from album.');
        return true;
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.DELETE, `photos/${photo.id}`);
        } catch {
          showError(formatActionError('Unable to delete that photo right now.', err));
        }
        return false;
      }
    },
    [ensureSignedIn, showError, showToast]
  );

  const handleShareToStream = useCallback(
    (dataUrl: string, caption: string) => {
      openComposer({
        prefillMediaUrl: dataUrl,
        prefillText: caption,
      });
    },
    [openComposer]
  );

  const handleOpenCreativeKit = useCallback((photo: PhotoRecord) => {
    setCreativeIncoming(photo);
    setActiveTab('creative');
  }, []);

  const handleOpenAutoEnhance = useCallback((photo: PhotoRecord) => {
    setEnhanceIncoming(photo);
    setActiveTab('enhance');
  }, []);

  const handleOpenCreativeKitDataUrl = useCallback(
    (dataUrl: string, label: string) => {
      const synthetic: PhotoRecord = {
        id: `temp-${Date.now()}`,
        ownerId: user?.uid || '',
        ownerName: activeIdentity?.displayName || user?.displayName || 'You',
        albumName: 'Auto Awesome',
        caption: label,
        dataUrl,
        originalFilter: 'auto-enhance',
        enhancements: {},
        isAutoAwesome: false,
        isPublic: true,
        plusOneBy: [],
        plusOneCount: 0,
        createdAt: new Date().toISOString(),
      };
      setCreativeIncoming(synthetic);
      setActiveTab('creative');
    },
    [activeIdentity?.displayName, user?.displayName, user?.uid]
  );

  // Fallback arrow-key handler for browsers lacking native focusgroup
  const handleTabKeyDown = (ev: KeyboardEvent<HTMLDivElement>) => {
    if (supportsFocusGroup) return;
    const ids = TABS.map((t) => t.id);
    const curIdx = ids.indexOf(activeTab);
    let nextIdx = -1;
    if (ev.key === 'ArrowRight') nextIdx = (curIdx + 1) % ids.length;
    else if (ev.key === 'ArrowLeft') nextIdx = (curIdx - 1 + ids.length) % ids.length;
    else if (ev.key === 'Home') nextIdx = 0;
    else if (ev.key === 'End') nextIdx = ids.length - 1;
    if (nextIdx >= 0) {
      ev.preventDefault();
      const targetId = ids[nextIdx];
      setActiveTab(targetId);
      tabRefs.current[targetId]?.focus();
    }
  };

  return (
    <section className="photos-studio" aria-labelledby="main-heading">
      <header className="photos-hero">
        <div className="photos-hero-title-group">
          <div className="photos-hero-icon" aria-hidden="true">
            <Camera size={22} />
          </div>
          <div>
            <h1 id="main-heading" tabIndex={-1} className="gplus-main-heading photos-main-title">
              Photos &amp; Auto Awesome
            </h1>
            <p className="photos-hero-sub">
              Cloud albums, Auto-Backup batch import, Creative Kit darkroom, Auto Enhance comparison, and Auto Awesome multi-frame studio.
            </p>
          </div>
        </div>
      </header>

      {/* Primary Studio Tablist using focusgroup + animated underline */}
      <div
        className="gplus-tablist photos-tablist"
        aria-label="Photo studio tools"
        role={supportsFocusGroup ? undefined : 'tablist'}
        onKeyDown={handleTabKeyDown}
        {...({ focusgroup: 'tablist nomemory' } as Record<string, string>)}
      >
        {TABS.map(({ id, label, icon: Icon }) => {
          const isSelected = activeTab === id;
          const tabId = `${tabBaseId}-tab-${id}`;
          return (
            <button
              key={id}
              ref={(el) => {
                tabRefs.current[id] = el;
              }}
              id={tabId}
              type="button"
              role={supportsFocusGroup ? undefined : 'tab'}
              aria-selected={isSelected}
              tabIndex={supportsFocusGroup ? undefined : isSelected ? 0 : -1}
              className="gplus-tab photos-tab-btn"
              onClick={(ev) => {
                setActiveTab(id);
                ev.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
              }}
              {...(isSelected ? ({ focusgroupstart: '' } as Record<string, string>) : {})}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab Panels (no padding/border/gap directly on hidden panels per #4) */}
      <div
        role="tabpanel"
        aria-labelledby={`${tabBaseId}-tab-albums`}
        hidden={activeTab !== 'albums'}
      >
        <div className="photos-panel-inner">
          <AlbumGalleryTab
            photos={mergedPhotos}
            currentUid={user?.uid ?? null}
            allAlbumNames={allAlbumNames}
            customAlbums={customAlbums}
            onAddAlbum={handleAddAlbum}
            onSavePhoto={handleSavePhoto}
            onTogglePlusOne={handleTogglePlusOne}
            onDeletePhoto={handleDeletePhoto}
            onOpenCreativeKit={handleOpenCreativeKit}
            onOpenAutoEnhance={handleOpenAutoEnhance}
            onShareToStream={handleShareToStream}
            showToast={showToast}
            showError={showError}
            ensureSignedIn={ensureSignedIn}
          />
        </div>
      </div>

      <div
        role="tabpanel"
        aria-labelledby={`${tabBaseId}-tab-creative`}
        hidden={activeTab !== 'creative'}
      >
        <div className="photos-panel-inner">
          <CreativeKitTab
            photos={mergedPhotos}
            albumOptions={allAlbumNames}
            incomingPhoto={creativeIncoming}
            onConsumeIncoming={() => setCreativeIncoming(null)}
            onSavePhoto={handleSavePhoto}
            onShareToStream={handleShareToStream}
            showToast={showToast}
            showError={showError}
          />
        </div>
      </div>

      <div
        role="tabpanel"
        aria-labelledby={`${tabBaseId}-tab-enhance`}
        hidden={activeTab !== 'enhance'}
      >
        <div className="photos-panel-inner">
          <AutoEnhanceTab
            photos={mergedPhotos}
            albumOptions={allAlbumNames}
            incomingPhoto={enhanceIncoming}
            onConsumeIncoming={() => setEnhanceIncoming(null)}
            onSavePhoto={handleSavePhoto}
            onOpenCreativeKitDataUrl={handleOpenCreativeKitDataUrl}
            onShareToStream={handleShareToStream}
            showToast={showToast}
            showError={showError}
          />
        </div>
      </div>

      <div
        role="tabpanel"
        aria-labelledby={`${tabBaseId}-tab-awesome`}
        hidden={activeTab !== 'awesome'}
      >
        <div className="photos-panel-inner">
          <AutoAwesomeTab
            photos={mergedPhotos}
            albumOptions={allAlbumNames}
            onSavePhoto={handleSavePhoto}
            onShareToStream={handleShareToStream}
            showToast={showToast}
            showError={showError}
          />
        </div>
      </div>
    </section>
  );
}
