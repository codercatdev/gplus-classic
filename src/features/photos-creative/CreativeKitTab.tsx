import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  Crop,
  Download,
  FlipHorizontal2,
  FolderPlus,
  Globe,
  Image as ImageIcon,
  Lock,
  RotateCcw,
  RotateCw,
  Share2,
  Sliders,
  Sparkles,
  Sticker,
  Type,
  Trash2,
  Upload,
} from 'lucide-react';
import type { PhotoRecord } from '../../types/gplus';
import type { SavePhotoInput } from './AlbumGalleryTab';
import {
  CLASSIC_FILTERS,
  compressCanvasToDataUrl,
  DEMO_SCENES,
  downloadDataUrl,
  formatBytes,
  generateScenicDemoCanvas,
  loadImageElement,
  MAX_FIRESTORE_DATA_URL_BYTES,
  renderCreativeKitCanvas,
  STICKER_CATALOG,
  type CaptionFontStyle,
  type CaptionPosition,
  type ClassicFilterId,
  type CreativeKitSettings,
  type CropPreset,
  type DemoSceneId,
  type PlacedSticker,
  type StickerType,
} from './imageUtils';

interface CreativeKitTabProps {
  photos: PhotoRecord[];
  albumOptions: string[];
  incomingPhoto: PhotoRecord | null;
  onConsumeIncoming: () => void;
  onSavePhoto: (input: SavePhotoInput) => Promise<boolean>;
  onShareToStream: (dataUrl: string, caption: string) => void;
  showToast: (msg: string) => void;
  showError: (msg: string) => void;
}

type ToolSection = 'adjust' | 'filters' | 'text' | 'stickers';

const INITIAL_SETTINGS: CreativeKitSettings = {
  rotation: 0,
  flipH: false,
  crop: 'free',
  exposure: 0,
  contrast: 0,
  saturation: 0,
  warmth: 0,
  vignette: 0,
  filter: 'none',
  captionText: '',
  captionFont: 'sans',
  captionColor: '#ffffff',
  captionPosition: 'bottom',
  captionSize: 32,
  stickers: [],
};

const CAPTION_COLORS = ['#ffffff', '#212121', '#ffeb3b', '#dd4b39', '#4285f4', '#0f9d58'];

export function CreativeKitTab({
  photos,
  albumOptions,
  incomingPhoto,
  onConsumeIncoming,
  onSavePhoto,
  onShareToStream,
  showToast,
  showError,
}: CreativeKitTabProps) {
  const [sourceNode, setSourceNode] = useState<HTMLImageElement | HTMLCanvasElement | null>(null);
  const [sourceLabel, setSourceLabel] = useState<string>('Sierra Sunrise');
  const [demoVariant, setDemoVariant] = useState<DemoSceneId>('yosemite');
  const [settings, setSettings] = useState<CreativeKitSettings>(INITIAL_SETTINGS);
  const [activeTool, setActiveTool] = useState<ToolSection>('adjust');
  const [selectedStickerId, setSelectedStickerId] = useState<string | null>(null);

  const [saveAlbum, setSaveAlbum] = useState<string>('Creative Kit Edits');
  const [saveCaption, setSaveCaption] = useState<string>('Sierra Sunrise — edited');
  const [saveVisibility, setSaveVisibility] = useState<'public' | 'private'>('public');
  const [saving, setSaving] = useState<boolean>(false);
  const [estimatedBytes, setEstimatedBytes] = useState<number>(0);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageRectRef = useRef<{ x: number; y: number; w: number; h: number }>({
    x: 0,
    y: 0,
    w: 1,
    h: 1,
  });
  const draggingStickerRef = useRef<string | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const sourceSelectId = useId();
  const albumSelectId = useId();
  const captionSaveId = useId();
  const overlayTextId = useId();

  // Initialize with a scenic demo image immediately so the darkroom is ready right away
  useEffect(() => {
    if (!sourceNode && !incomingPhoto) {
      const demo = generateScenicDemoCanvas('yosemite');
      setSourceNode(demo);
      setSourceLabel('Sierra Sunrise');
      setSaveCaption('Sierra Sunrise — edited');
    }
  }, [incomingPhoto, sourceNode]);

  // Load photo handed off from Album Lightbox
  useEffect(() => {
    if (!incomingPhoto) return;
    let cancelled = false;
    void (async () => {
      try {
        const img = await loadImageElement(incomingPhoto.dataUrl);
        if (cancelled) return;
        setSourceNode(img);
        setSourceLabel(incomingPhoto.caption || incomingPhoto.albumName);
        setSaveCaption(`${incomingPhoto.caption || incomingPhoto.albumName} — edited`.slice(0, 120));
        setSettings(INITIAL_SETTINGS);
        setSelectedStickerId(null);
        showToast(`Loaded "${incomingPhoto.caption || incomingPhoto.albumName}" into Creative Kit.`);
      } catch {
        showError('Unable to open that photo in Creative Kit.');
      } finally {
        onConsumeIncoming();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [incomingPhoto, onConsumeIncoming, showError, showToast]);

  // Re-render live preview canvas whenever source or settings change
  useEffect(() => {
    if (!sourceNode || !previewCanvasRef.current) return;
    try {
      const { canvas: rendered, imageRect } = renderCreativeKitCanvas(sourceNode, settings, 760);
      imageRectRef.current = imageRect;
      const target = previewCanvasRef.current;
      target.width = rendered.width;
      target.height = rendered.height;
      const ctx = target.getContext('2d');
      if (ctx) {
        ctx.drawImage(rendered, 0, 0);
      }
      const timer = window.setTimeout(() => {
        try {
          const compact = compressCanvasToDataUrl(rendered, 800, MAX_FIRESTORE_DATA_URL_BYTES);
          setEstimatedBytes(compact.byteLength);
        } catch {
          // Ignore estimation errors
        }
      }, 180);
      return () => window.clearTimeout(timer);
    } catch {
      showError('Could not apply edits to this image due to browser security restrictions.');
    }
  }, [settings, showError, sourceNode]);

  const handleLoadDemo = useCallback(
    (variant: DemoSceneId) => {
      const meta = DEMO_SCENES.find((d) => d.id === variant) ?? DEMO_SCENES[0];
      setDemoVariant(variant);
      setSourceNode(generateScenicDemoCanvas(variant));
      setSourceLabel(meta.label);
      setSaveCaption(`${meta.label} — edited`);
      setSettings(INITIAL_SETTINGS);
      setSelectedStickerId(null);
      showToast(`Loaded scenic demo: ${meta.label}.`);
    },
    [showToast]
  );

  const handlePickAlbumPhoto = useCallback(
    async (photoId: string) => {
      const photo = photos.find((p) => p.id === photoId);
      if (!photo) return;
      try {
        const img = await loadImageElement(photo.dataUrl);
        setSourceNode(img);
        setSourceLabel(photo.caption || photo.albumName);
        setSaveCaption(`${photo.caption || photo.albumName} — edited`.slice(0, 120));
        setSettings(INITIAL_SETTINGS);
        setSelectedStickerId(null);
      } catch {
        showError('Could not load that album photo.');
      }
    },
    [photos, showError]
  );

  const handleUploadLocal = useCallback(
    async (file: File) => {
      if (!file.type.startsWith('image/')) {
        showError('Please choose an image file.');
        return;
      }
      const objectUrl = URL.createObjectURL(file);
      try {
        const img = await loadImageElement(objectUrl);
        setSourceNode(img);
        const cleanTitle = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
        setSourceLabel(cleanTitle || 'Uploaded photo');
        setSaveCaption(cleanTitle ? `${cleanTitle} — edited` : 'Creative Kit creation');
        setSettings(INITIAL_SETTINGS);
        setSelectedStickerId(null);
        showToast('Photo loaded into darkroom.');
      } catch {
        showError('Unable to read that image file.');
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    },
    [showError, showToast]
  );

  const handleAddSticker = (type: StickerType) => {
    const id = `stk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const nextSticker: PlacedSticker = {
      id,
      type,
      x: 0.5 + (Math.random() - 0.5) * 0.24,
      y: 0.45 + (Math.random() - 0.5) * 0.2,
      scale: 1,
    };
    setSettings((prev) => ({ ...prev, stickers: [...prev.stickers, nextSticker] }));
    setSelectedStickerId(id);
    setActiveTool('stickers');
  };

  const getNormalizedCanvasPos = (ev: ReactPointerEvent<HTMLCanvasElement>): { nx: number; ny: number } | null => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    const cx = (ev.clientX - rect.left) * scaleX;
    const cy = (ev.clientY - rect.top) * scaleY;
    const ir = imageRectRef.current;
    return {
      nx: Math.max(0.05, Math.min(0.95, (cx - ir.x) / Math.max(1, ir.w))),
      ny: Math.max(0.05, Math.min(0.95, (cy - ir.y) / Math.max(1, ir.h))),
    };
  };

  const handleCanvasPointerDown = (ev: ReactPointerEvent<HTMLCanvasElement>) => {
    if (settings.stickers.length === 0) return;
    const pos = getNormalizedCanvasPos(ev);
    if (!pos) return;
    // Find nearest sticker within generous hit radius
    let bestId: string | null = null;
    let bestDist = 0.14;
    for (let i = settings.stickers.length - 1; i >= 0; i--) {
      const s = settings.stickers[i];
      const d = Math.hypot(s.x - pos.nx, s.y - pos.ny);
      if (d < bestDist) {
        bestDist = d;
        bestId = s.id;
      }
    }
    if (bestId) {
      draggingStickerRef.current = bestId;
      setSelectedStickerId(bestId);
      ev.currentTarget.setPointerCapture(ev.pointerId);
    }
  };

  const handleCanvasPointerMove = (ev: ReactPointerEvent<HTMLCanvasElement>) => {
    const activeId = draggingStickerRef.current;
    if (!activeId) return;
    const pos = getNormalizedCanvasPos(ev);
    if (!pos) return;
    setSettings((prev) => ({
      ...prev,
      stickers: prev.stickers.map((s) =>
        s.id === activeId ? { ...s, x: pos.nx, y: pos.ny } : s
      ),
    }));
  };

  const handleCanvasPointerUp = () => {
    draggingStickerRef.current = null;
  };

  const buildOutputCanvas = useCallback((): HTMLCanvasElement | null => {
    if (!sourceNode) return null;
    return renderCreativeKitCanvas(sourceNode, settings, 800).canvas;
  }, [settings, sourceNode]);

  const handleDownload = (format: 'png' | 'webp') => {
    const canvas = buildOutputCanvas();
    if (!canvas) return;
    let out = canvas.toDataURL(
      format === 'png' ? 'image/png' : 'image/webp',
      format === 'webp' ? 0.92 : undefined
    );
    let ext: string = format;
    if (format === 'webp' && !out.startsWith('data:image/webp')) {
      out = canvas.toDataURL('image/png');
      ext = 'png';
    }
    const slug = (saveCaption || sourceLabel || 'creative-kit')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);
    downloadDataUrl(out, `${slug || 'edited-photo'}.${ext}`);
    showToast(`Downloaded ${ext.toUpperCase()} copy.`);
  };

  const handleSaveToAlbums = async () => {
    const canvas = buildOutputCanvas();
    if (!canvas) return;
    setSaving(true);
    try {
      const compressed = compressCanvasToDataUrl(canvas, 800, MAX_FIRESTORE_DATA_URL_BYTES);
      const ok = await onSavePhoto({
        albumName: saveAlbum || 'Creative Kit Edits',
        caption: saveCaption.trim() || `${sourceLabel} — edited`,
        dataUrl: compressed.dataUrl,
        originalFilter: settings.filter,
        enhancements: {
          brightness: 100 + settings.exposure,
          contrast: 100 + settings.contrast,
          saturation: 100 + settings.saturation,
          warmth: settings.warmth,
          vignette: settings.vignette,
          filter: settings.filter,
          crop: settings.crop,
        },
        isAutoAwesome: false,
        isPublic: saveVisibility === 'public',
      });
      if (ok) {
        showToast(`Saved "${saveCaption.trim() || sourceLabel}" to ${saveAlbum}.`);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleShare = () => {
    const canvas = buildOutputCanvas();
    if (!canvas) return;
    const compressed = compressCanvasToDataUrl(canvas, 800, MAX_FIRESTORE_DATA_URL_BYTES);
    onShareToStream(
      compressed.dataUrl,
      saveCaption.trim() || `Edited "${sourceLabel}" in Creative Kit`
    );
  };

  const mergedAlbums = useMemo(() => {
    const set = new Set<string>(['Creative Kit Edits', ...albumOptions]);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [albumOptions]);

  const selectedSticker = settings.stickers.find((s) => s.id === selectedStickerId) ?? null;

  return (
    <div className="photos-stack">
      {/* Source Loader Header */}
      <div className="photos-toolbar-card photos-kit-source-bar">
        <div className="photos-kit-source-left">
          <div className="photos-inline-field">
            <label htmlFor={sourceSelectId} className="gplus-label">
              From Albums
            </label>
            <select
              id={sourceSelectId}
              className="gplus-select"
              defaultValue=""
              onChange={(ev) => {
                if (ev.target.value) {
                  void handlePickAlbumPhoto(ev.target.value);
                  ev.target.value = '';
                }
              }}
            >
              <option value="" disabled>
                Choose a saved photo…
              </option>
              {photos.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.caption || p.albumName} ({p.albumName})
                </option>
              ))}
            </select>
          </div>

          <input
            ref={uploadInputRef}
            type="file"
            accept="image/*"
            className="visually-hidden"
            onChange={(ev) => {
              const f = ev.target.files?.[0];
              if (f) {
                void handleUploadLocal(f);
                ev.target.value = '';
              }
            }}
          />
          <button
            type="button"
            className="gplus-btn"
            onClick={() => uploadInputRef.current?.click()}
          >
            <Upload size={15} aria-hidden="true" />
            Upload Photo
          </button>
        </div>

        <div className="photos-kit-demo-group">
          <span className="photos-mini-label">Scenic Demo:</span>
          {DEMO_SCENES.map((scene) => (
            <button
              key={scene.id}
              type="button"
              className="photos-album-chip"
              aria-pressed={sourceLabel === scene.label || (demoVariant === scene.id && sourceLabel.includes(scene.label))}
              onClick={() => handleLoadDemo(scene.id)}
            >
              <ImageIcon size={13} aria-hidden="true" />
              {scene.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Darkroom Grid */}
      <div className="photos-kit-workspace">
        {/* Left: Darkroom Preview Stage */}
        <div className="photos-darkroom-stage">
          <div className="photos-darkroom-topbar">
            <span className="photos-darkroom-title">
              Creative Kit Darkroom · <strong>{sourceLabel}</strong>
            </span>
            <div className="photos-transform-bar">
              <button
                type="button"
                className="photos-dark-btn"
                aria-label="Rotate 90 degrees counter-clockwise"
                onClick={() =>
                  setSettings((prev) => ({ ...prev, rotation: (prev.rotation + 270) % 360 }))
                }
              >
                <RotateCcw size={15} aria-hidden="true" />
                Rotate Left
              </button>
              <button
                type="button"
                className="photos-dark-btn"
                aria-label="Rotate 90 degrees clockwise"
                onClick={() =>
                  setSettings((prev) => ({ ...prev, rotation: (prev.rotation + 90) % 360 }))
                }
              >
                <RotateCw size={15} aria-hidden="true" />
                Rotate Right
              </button>
              <button
                type="button"
                className="photos-dark-btn"
                aria-pressed={settings.flipH}
                onClick={() => setSettings((prev) => ({ ...prev, flipH: !prev.flipH }))}
              >
                <FlipHorizontal2 size={15} aria-hidden="true" />
                Flip H
              </button>
            </div>
          </div>

          <div className="photos-canvas-viewport">
            <canvas
              ref={previewCanvasRef}
              className={`photos-kit-canvas ${settings.stickers.length > 0 ? 'photos-kit-canvas--draggable' : ''}`}
              aria-label={`Live Creative Kit preview of ${sourceLabel}`}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={handleCanvasPointerUp}
              onPointerCancel={handleCanvasPointerUp}
            />
          </div>

          <div className="photos-darkroom-bottombar">
            <fieldset className="photos-crop-fieldset">
              <legend className="visually-hidden">Crop aspect ratio preset</legend>
              <span className="photos-mini-label-dark">
                <Crop size={14} aria-hidden="true" />
                Crop:
              </span>
              {(['free', '1:1', '16:9', '4:3'] as CropPreset[]).map((preset) => (
                <label key={preset} className="photos-dark-radio">
                  <input
                    type="radio"
                    name="kit-crop"
                    value={preset}
                    checked={settings.crop === preset}
                    onChange={() => setSettings((prev) => ({ ...prev, crop: preset }))}
                  />
                  {preset === 'free' ? 'Free' : preset}
                </label>
              ))}
            </fieldset>
            <span className="photos-size-estimate">
              Est. saved size: <strong>{estimatedBytes > 0 ? formatBytes(estimatedBytes) : '—'}</strong>
            </span>
          </div>
        </div>

        {/* Right: Classic Picnik-style Tool Panel */}
        <aside className="photos-kit-panel" aria-label="Editing controls">
          <div className="photos-subtabs" role="group" aria-label="Creative Kit tool categories">
            {(
              [
                { id: 'adjust', label: 'Tune', icon: Sliders },
                { id: 'filters', label: 'Effects', icon: Sparkles },
                { id: 'text', label: 'Text', icon: Type },
                { id: 'stickers', label: 'Stickers', icon: Sticker },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className="photos-subtab-btn"
                aria-pressed={activeTool === id}
                onClick={() => setActiveTool(id)}
              >
                <Icon size={15} aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>

          <div className="photos-tool-body">
            {activeTool === 'adjust' && (
              <div className="photos-sliders-stack">
                {(
                  [
                    { key: 'exposure', label: 'Exposure', min: -50, max: 50 },
                    { key: 'contrast', label: 'Contrast', min: -50, max: 50 },
                    { key: 'saturation', label: 'Saturation', min: -100, max: 100 },
                    { key: 'warmth', label: 'Warmth', min: -50, max: 50 },
                    { key: 'vignette', label: 'Vignette', min: 0, max: 100 },
                  ] as const
                ).map(({ key, label, min, max }) => {
                  const id = `kit-${key}`;
                  const val = settings[key];
                  return (
                    <div key={key} className="photos-slider-row">
                      <div className="photos-slider-head">
                        <label htmlFor={id} className="gplus-label">
                          {label}
                        </label>
                        <output htmlFor={id} className="photos-slider-val">
                          {val > 0 && key !== 'vignette' ? `+${val}` : val}
                        </output>
                      </div>
                      <input
                        id={id}
                        type="range"
                        min={min}
                        max={max}
                        value={val}
                        className="photos-range"
                        onChange={(ev) =>
                          setSettings((prev) => ({
                            ...prev,
                            [key]: Number(ev.target.value),
                          }))
                        }
                      />
                    </div>
                  );
                })}
                <button
                  type="button"
                  className="gplus-btn"
                  onClick={() =>
                    setSettings((prev) => ({
                      ...prev,
                      exposure: 0,
                      contrast: 0,
                      saturation: 0,
                      warmth: 0,
                      vignette: 0,
                    }))
                  }
                >
                  Reset Light &amp; Color
                </button>
              </div>
            )}

            {activeTool === 'filters' && (
              <fieldset className="photos-filter-fieldset">
                <legend className="gplus-label">Classic Darkroom Filters</legend>
                <div className="photos-filter-grid">
                  {CLASSIC_FILTERS.map((f) => (
                    <label
                      key={f.id}
                      className={`photos-filter-card ${settings.filter === f.id ? 'photos-filter-card--active' : ''}`}
                    >
                      <input
                        type="radio"
                        name="kit-filter"
                        value={f.id}
                        className="visually-hidden"
                        checked={settings.filter === f.id}
                        onChange={() =>
                          setSettings((prev) => ({ ...prev, filter: f.id as ClassicFilterId }))
                        }
                      />
                      <strong>{f.label}</strong>
                      <span>{f.summary}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            {activeTool === 'text' && (
              <div className="photos-sliders-stack">
                <div className="gplus-field">
                  <label htmlFor={overlayTextId} className="gplus-label">
                    Caption Overlay
                  </label>
                  <input
                    id={overlayTextId}
                    type="text"
                    className="gplus-input"
                    value={settings.captionText}
                    maxLength={80}
                    placeholder="Add a phrase on the photo…"
                    onChange={(ev) =>
                      setSettings((prev) => ({ ...prev, captionText: ev.target.value }))
                    }
                  />
                </div>

                <fieldset className="photos-radio-fieldset">
                  <legend className="gplus-label">Font Style</legend>
                  <div className="photos-chip-radio-grid">
                    {(
                      [
                        { id: 'sans', label: 'Classic Sans' },
                        { id: 'serif', label: 'Serif' },
                        { id: 'mono', label: 'Typewriter' },
                        { id: 'hand', label: 'Handwritten' },
                      ] as { id: CaptionFontStyle; label: string }[]
                    ).map((opt) => (
                      <label key={opt.id} className="photos-radio-pill">
                        <input
                          type="radio"
                          name="kit-font"
                          checked={settings.captionFont === opt.id}
                          onChange={() =>
                            setSettings((prev) => ({ ...prev, captionFont: opt.id }))
                          }
                        />
                        {opt.label}
                      </label>
                    ))}
                  </div>
                </fieldset>

                <fieldset className="photos-radio-fieldset">
                  <legend className="gplus-label">Position</legend>
                  <div className="photos-radio-row">
                    {(['top', 'center', 'bottom'] as CaptionPosition[]).map((pos) => (
                      <label key={pos} className="photos-radio-pill">
                        <input
                          type="radio"
                          name="kit-caption-pos"
                          checked={settings.captionPosition === pos}
                          onChange={() =>
                            setSettings((prev) => ({ ...prev, captionPosition: pos }))
                          }
                        />
                        {pos.charAt(0).toUpperCase() + pos.slice(1)}
                      </label>
                    ))}
                  </div>
                </fieldset>

                <div className="gplus-field">
                  <span className="gplus-label">Color</span>
                  <div className="photos-swatch-row">
                    {CAPTION_COLORS.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        className="photos-swatch"
                        style={{ backgroundColor: hex }}
                        aria-label={`Set caption color ${hex}`}
                        aria-pressed={settings.captionColor.toLowerCase() === hex}
                        onClick={() => setSettings((prev) => ({ ...prev, captionColor: hex }))}
                      />
                    ))}
                    <label className="photos-color-picker-wrap">
                      <span className="visually-hidden">Custom caption color</span>
                      <input
                        type="color"
                        value={settings.captionColor}
                        onChange={(ev) =>
                          setSettings((prev) => ({ ...prev, captionColor: ev.target.value }))
                        }
                      />
                    </label>
                  </div>
                </div>

                <div className="photos-slider-row">
                  <div className="photos-slider-head">
                    <label htmlFor="kit-text-size" className="gplus-label">
                      Text Size
                    </label>
                    <output htmlFor="kit-text-size" className="photos-slider-val">
                      {settings.captionSize}px
                    </output>
                  </div>
                  <input
                    id="kit-text-size"
                    type="range"
                    min={18}
                    max={52}
                    value={settings.captionSize}
                    className="photos-range"
                    onChange={(ev) =>
                      setSettings((prev) => ({ ...prev, captionSize: Number(ev.target.value) }))
                    }
                  />
                </div>
              </div>
            )}

            {activeTool === 'stickers' && (
              <div className="photos-sliders-stack">
                <p className="photos-section-sub">
                  Click a sticker to place it on the canvas, then drag it directly or adjust scale below.
                </p>
                <div className="photos-sticker-grid">
                  {STICKER_CATALOG.map((item) => (
                    <button
                      key={item.type}
                      type="button"
                      className="photos-sticker-btn"
                      onClick={() => handleAddSticker(item.type)}
                    >
                      <span
                        className="photos-sticker-dot"
                        style={{ backgroundColor: item.accent }}
                        aria-hidden="true"
                      />
                      {item.label}
                    </button>
                  ))}
                </div>

                {settings.stickers.length > 0 && (
                  <div className="photos-placed-stickers">
                    <span className="gplus-label">Placed Stickers ({settings.stickers.length})</span>
                    <ul className="photos-sticker-list">
                      {settings.stickers.map((s) => (
                        <li
                          key={s.id}
                          className={`photos-sticker-item ${selectedStickerId === s.id ? 'photos-sticker-item--selected' : ''}`}
                        >
                          <button
                            type="button"
                            className="photos-sticker-select"
                            onClick={() => setSelectedStickerId(s.id)}
                          >
                            {STICKER_CATALOG.find((c) => c.type === s.type)?.label || s.type}
                          </button>
                          <button
                            type="button"
                            className="gplus-btn gplus-btn--ghost photos-icon-btn"
                            aria-label={`Remove ${s.type} sticker`}
                            onClick={() => {
                              setSettings((prev) => ({
                                ...prev,
                                stickers: prev.stickers.filter((item) => item.id !== s.id),
                              }));
                              if (selectedStickerId === s.id) setSelectedStickerId(null);
                            }}
                          >
                            <Trash2 size={14} aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>

                    {selectedSticker && (
                      <div className="photos-sticker-controls">
                        <div className="photos-slider-row">
                          <div className="photos-slider-head">
                            <label htmlFor="kit-sticker-scale" className="gplus-label">
                              Selected Scale
                            </label>
                            <output htmlFor="kit-sticker-scale" className="photos-slider-val">
                              {Math.round(selectedSticker.scale * 100)}%
                            </output>
                          </div>
                          <input
                            id="kit-sticker-scale"
                            type="range"
                            min={0.5}
                            max={2.0}
                            step={0.05}
                            value={selectedSticker.scale}
                            className="photos-range"
                            onChange={(ev) => {
                              const nextScale = Number(ev.target.value);
                              setSettings((prev) => ({
                                ...prev,
                                stickers: prev.stickers.map((st) =>
                                  st.id === selectedSticker.id ? { ...st, scale: nextScale } : st
                                ),
                              }));
                            }}
                          />
                        </div>
                        <div className="photos-slider-row">
                          <div className="photos-slider-head">
                            <label htmlFor="kit-sticker-x" className="gplus-label">
                              Horizontal Position
                            </label>
                            <output htmlFor="kit-sticker-x" className="photos-slider-val">
                              {Math.round(selectedSticker.x * 100)}%
                            </output>
                          </div>
                          <input
                            id="kit-sticker-x"
                            type="range"
                            min={0.05}
                            max={0.95}
                            step={0.01}
                            value={selectedSticker.x}
                            className="photos-range"
                            onChange={(ev) => {
                              const nx = Number(ev.target.value);
                              setSettings((prev) => ({
                                ...prev,
                                stickers: prev.stickers.map((st) =>
                                  st.id === selectedSticker.id ? { ...st, x: nx } : st
                                ),
                              }));
                            }}
                          />
                        </div>
                        <div className="photos-slider-row">
                          <div className="photos-slider-head">
                            <label htmlFor="kit-sticker-y" className="gplus-label">
                              Vertical Position
                            </label>
                            <output htmlFor="kit-sticker-y" className="photos-slider-val">
                              {Math.round(selectedSticker.y * 100)}%
                            </output>
                          </div>
                          <input
                            id="kit-sticker-y"
                            type="range"
                            min={0.05}
                            max={0.95}
                            step={0.01}
                            value={selectedSticker.y}
                            className="photos-range"
                            onChange={(ev) => {
                              const ny = Number(ev.target.value);
                              setSettings((prev) => ({
                                ...prev,
                                stickers: prev.stickers.map((st) =>
                                  st.id === selectedSticker.id ? { ...st, y: ny } : st
                                ),
                              }));
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Save / Export / Share Footer Bar */}
      <div className="photos-save-bar">
        <div className="photos-save-fields">
          <div className="gplus-field">
            <label htmlFor={albumSelectId} className="gplus-label">
              Save to Album
            </label>
            <select
              id={albumSelectId}
              className="gplus-select"
              value={saveAlbum}
              onChange={(ev) => setSaveAlbum(ev.target.value)}
            >
              {mergedAlbums.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>
          <div className="gplus-field">
            <label htmlFor={captionSaveId} className="gplus-label">
              Caption
            </label>
            <input
              id={captionSaveId}
              type="text"
              className="gplus-input"
              maxLength={140}
              value={saveCaption}
              onChange={(ev) => setSaveCaption(ev.target.value)}
            />
          </div>
          <fieldset className="photos-radio-fieldset">
            <legend className="gplus-label">Visibility</legend>
            <div className="photos-radio-row">
              <label className="photos-radio-pill">
                <input
                  type="radio"
                  name="kit-visibility"
                  checked={saveVisibility === 'public'}
                  onChange={() => setSaveVisibility('public')}
                />
                <Globe size={14} aria-hidden="true" />
                Public
              </label>
              <label className="photos-radio-pill">
                <input
                  type="radio"
                  name="kit-visibility"
                  checked={saveVisibility === 'private'}
                  onChange={() => setSaveVisibility('private')}
                />
                <Lock size={14} aria-hidden="true" />
                Private
              </label>
            </div>
          </fieldset>
        </div>

        <div className="photos-save-actions">
          <button
            type="button"
            className="gplus-btn gplus-btn--ghost"
            onClick={() => {
              setSettings(INITIAL_SETTINGS);
              setSelectedStickerId(null);
            }}
          >
            Reset All
          </button>
          <button type="button" className="gplus-btn" onClick={() => handleDownload('png')}>
            <Download size={15} aria-hidden="true" />
            PNG
          </button>
          <button type="button" className="gplus-btn" onClick={() => handleDownload('webp')}>
            <Download size={15} aria-hidden="true" />
            WebP
          </button>
          <button type="button" className="gplus-btn" onClick={handleShare}>
            <Share2 size={15} aria-hidden="true" />
            Share to Stream
          </button>
          <button
            type="button"
            className="gplus-btn gplus-btn--primary"
            disabled={saving || !sourceNode}
            onClick={() => void handleSaveToAlbums()}
          >
            <FolderPlus size={15} aria-hidden="true" />
            {saving ? 'Saving…' : 'Save Copy to Albums'}
          </button>
        </div>
      </div>
    </div>
  );
}
