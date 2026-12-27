import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  Download,
  FolderPlus,
  Globe,
  Image as ImageIcon,
  Lock,
  MoveHorizontal,
  Share2,
  SlidersHorizontal,
  Upload,
  Wand2,
} from 'lucide-react';
import type { PhotoRecord } from '../../types/gplus';
import type { SavePhotoInput } from './AlbumGalleryTab';
import {
  applyAutoEnhancePixels,
  compressCanvasToDataUrl,
  DEMO_SCENES,
  downloadDataUrl,
  formatBytes,
  generateScenicDemoCanvas,
  loadImageElement,
  MAX_FIRESTORE_DATA_URL_BYTES,
  type DemoSceneId,
  type EnhanceStats,
  type EnhanceStrength,
} from './imageUtils';

interface AutoEnhanceTabProps {
  photos: PhotoRecord[];
  albumOptions: string[];
  incomingPhoto: PhotoRecord | null;
  onConsumeIncoming: () => void;
  onSavePhoto: (input: SavePhotoInput) => Promise<boolean>;
  onOpenCreativeKitDataUrl: (dataUrl: string, label: string) => void;
  onShareToStream: (dataUrl: string, caption: string) => void;
  showToast: (msg: string) => void;
  showError: (msg: string) => void;
}

export function AutoEnhanceTab({
  photos,
  albumOptions,
  incomingPhoto,
  onConsumeIncoming,
  onSavePhoto,
  onOpenCreativeKitDataUrl,
  onShareToStream,
  showToast,
  showError,
}: AutoEnhanceTabProps) {
  const [sourceNode, setSourceNode] = useState<HTMLImageElement | HTMLCanvasElement | null>(null);
  const [sourceLabel, setSourceLabel] = useState<string>('Sierra Sunrise (Hazy Original)');
  const [demoId, setDemoId] = useState<DemoSceneId>('yosemite');
  const [strength, setStrength] = useState<EnhanceStrength>('normal');
  const [splitPct, setSplitPct] = useState<number>(50);
  const [stats, setStats] = useState<EnhanceStats>({
    contrastLiftPct: 0,
    shadowLiftPct: 0,
    saturationBoostPct: 0,
    warmthShift: 0,
  });
  const [estimatedBytes, setEstimatedBytes] = useState<number>(0);

  const [saveAlbum, setSaveAlbum] = useState<string>('Auto Awesome');
  const [saveCaption, setSaveCaption] = useState<string>('Sierra Sunrise — Auto Enhanced');
  const [saveVisibility, setSaveVisibility] = useState<'public' | 'private'>('public');
  const [saving, setSaving] = useState<boolean>(false);

  const originalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const enhancedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const draggingSplitRef = useRef<boolean>(false);

  const sourceSelectId = useId();
  const splitSliderId = useId();
  const albumSelectId = useId();
  const captionInputId = useId();

  // Default to a slightly hazy landscape so the Auto Enhance transformation pops clearly
  useEffect(() => {
    if (!sourceNode && !incomingPhoto) {
      const demo = generateScenicDemoCanvas('yosemite', 800, 540, true);
      setSourceNode(demo);
      setSourceLabel('Sierra Sunrise');
      setSaveCaption('Sierra Sunrise — Auto Enhanced');
    }
  }, [incomingPhoto, sourceNode]);

  useEffect(() => {
    if (!incomingPhoto) return;
    let cancelled = false;
    void (async () => {
      try {
        const img = await loadImageElement(incomingPhoto.dataUrl);
        if (cancelled) return;
        setSourceNode(img);
        setSourceLabel(incomingPhoto.caption || incomingPhoto.albumName);
        setSaveCaption(`${incomingPhoto.caption || incomingPhoto.albumName} — Auto Enhanced`.slice(0, 120));
        setStrength('normal');
        setSplitPct(50);
        showToast(`Loaded "${incomingPhoto.caption || incomingPhoto.albumName}" into Auto Enhance.`);
      } catch {
        showError('Unable to load that photo in Auto Enhance.');
      } finally {
        onConsumeIncoming();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [incomingPhoto, onConsumeIncoming, showError, showToast]);

  // Run adaptive histogram contrast stretch + shadow recovery + vibrance on canvas
  useEffect(() => {
    if (!sourceNode || !originalCanvasRef.current || !enhancedCanvasRef.current) return;
    try {
      const sw = sourceNode instanceof HTMLImageElement ? sourceNode.naturalWidth || 800 : sourceNode.width;
      const sh = sourceNode instanceof HTMLImageElement ? sourceNode.naturalHeight || 540 : sourceNode.height;
      const scale = Math.min(1, 800 / Math.max(sw, sh));
      const w = Math.max(120, Math.round(sw * scale));
      const h = Math.max(90, Math.round(sh * scale));

      const origCanvas = originalCanvasRef.current;
      const enhCanvas = enhancedCanvasRef.current;
      origCanvas.width = w;
      origCanvas.height = h;
      enhCanvas.width = w;
      enhCanvas.height = h;

      const octx = origCanvas.getContext('2d');
      const ectx = enhCanvas.getContext('2d');
      if (!octx || !ectx) return;

      octx.drawImage(sourceNode, 0, 0, w, h);
      const origPixels = octx.getImageData(0, 0, w, h);
      const { imageData, stats: nextStats } = applyAutoEnhancePixels(origPixels, strength);
      ectx.putImageData(imageData, 0, 0);
      setStats(nextStats);

      const compact = compressCanvasToDataUrl(enhCanvas, 800, MAX_FIRESTORE_DATA_URL_BYTES);
      setEstimatedBytes(compact.byteLength);
    } catch {
      showError('Could not process pixels for this image.');
    }
  }, [showError, sourceNode, strength]);

  const updateSplitFromPointer = (ev: ReactPointerEvent<HTMLDivElement>) => {
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const pct = Math.max(0, Math.min(100, ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 100));
    setSplitPct(Math.round(pct));
  };

  const handleLoadDemo = (variant: DemoSceneId) => {
    const meta = DEMO_SCENES.find((d) => d.id === variant) ?? DEMO_SCENES[0];
    setDemoId(variant);
    setSourceNode(generateScenicDemoCanvas(variant, 800, 540, true));
    setSourceLabel(meta.label);
    setSaveCaption(`${meta.label} — Auto Enhanced`);
    setStrength('normal');
    setSplitPct(50);
  };

  const handlePickAlbumPhoto = async (photoId: string) => {
    const p = photos.find((item) => item.id === photoId);
    if (!p) return;
    try {
      const img = await loadImageElement(p.dataUrl);
      setSourceNode(img);
      setSourceLabel(p.caption || p.albumName);
      setSaveCaption(`${p.caption || p.albumName} — Auto Enhanced`.slice(0, 120));
      setStrength('normal');
      setSplitPct(50);
    } catch {
      showError('Could not load that photo.');
    }
  };

  const handleUploadLocal = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      showError('Please select an image file.');
      return;
    }
    const url = URL.createObjectURL(file);
    try {
      const img = await loadImageElement(url);
      const name = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
      setSourceNode(img);
      setSourceLabel(name || 'Uploaded photo');
      setSaveCaption(name ? `${name} — Auto Enhanced` : 'Auto Enhanced photo');
      setStrength('normal');
      setSplitPct(50);
    } catch {
      showError('Unable to read that image.');
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const handleSave = async () => {
    const canvas = enhancedCanvasRef.current;
    if (!canvas) return;
    setSaving(true);
    try {
      const compressed = compressCanvasToDataUrl(canvas, 800, MAX_FIRESTORE_DATA_URL_BYTES);
      const ok = await onSavePhoto({
        albumName: saveAlbum || 'Auto Awesome',
        caption: saveCaption.trim() || `${sourceLabel} — Auto Enhanced`,
        dataUrl: compressed.dataUrl,
        originalFilter: 'auto-enhance',
        enhancements: {
          contrast: 100 + stats.contrastLiftPct,
          brightness: 100 + stats.shadowLiftPct,
          saturation: 100 + stats.saturationBoostPct,
          warmth: stats.warmthShift,
          filter: strength === 'off' ? 'none' : `auto-enhance-${strength}`,
        },
        isAutoAwesome: strength !== 'off',
        autoAwesomeType: strength === 'off' ? undefined : 'Enhance',
        isPublic: saveVisibility === 'public',
      });
      if (ok) {
        showToast(`Saved Auto Enhanced photo to "${saveAlbum}".`);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDownload = () => {
    const canvas = enhancedCanvasRef.current;
    if (!canvas) return;
    let out = canvas.toDataURL('image/webp', 0.92);
    let ext = 'webp';
    if (!out.startsWith('data:image/webp')) {
      out = canvas.toDataURL('image/png');
      ext = 'png';
    }
    const slug = (saveCaption || sourceLabel)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);
    downloadDataUrl(out, `${slug || 'enhanced'}.${ext}`);
    showToast(`Downloaded enhanced ${ext.toUpperCase()}.`);
  };

  const handleShare = () => {
    const canvas = enhancedCanvasRef.current;
    if (!canvas) return;
    const compressed = compressCanvasToDataUrl(canvas, 800, MAX_FIRESTORE_DATA_URL_BYTES);
    onShareToStream(
      compressed.dataUrl,
      saveCaption.trim() || `${sourceLabel} — Auto Enhanced`
    );
  };

  const handleSendToCreativeKit = () => {
    const canvas = enhancedCanvasRef.current;
    if (!canvas) return;
    const compressed = compressCanvasToDataUrl(canvas, 800, MAX_FIRESTORE_DATA_URL_BYTES);
    onOpenCreativeKitDataUrl(compressed.dataUrl, `${sourceLabel} (Enhanced)`);
  };

  const mergedAlbums = useMemo(() => {
    const set = new Set<string>(['Auto Awesome', ...albumOptions]);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [albumOptions]);

  const stageStyle = useMemo(
    () => ({ '--split': `${splitPct}%` }) as CSSProperties,
    [splitPct]
  );

  const handleResetDemo = useCallback(() => {
    setStrength('normal');
    setSplitPct(50);
  }, []);

  return (
    <div className="photos-stack">
      {/* Source Picker */}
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
                  {p.caption || p.albumName}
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
          <span className="photos-mini-label">Demo Scene:</span>
          {DEMO_SCENES.map((scene) => (
            <button
              key={scene.id}
              type="button"
              className="photos-album-chip"
              aria-pressed={demoId === scene.id && sourceLabel === scene.label}
              onClick={() => handleLoadDemo(scene.id)}
            >
              <ImageIcon size={13} aria-hidden="true" />
              {scene.label}
            </button>
          ))}
        </div>
      </div>

      {/* Strength Control Bar */}
      <div className="photos-enhance-bar">
        <div>
          <h2 className="photos-section-title">
            <Wand2 size={18} aria-hidden="true" />
            One-Click Auto Enhance
          </h2>
          <p className="photos-section-sub">
            Adaptive tone stretch, shadow recovery, gentle white balance, and vibrance — drag the divider to compare.
          </p>
        </div>

        <fieldset className="photos-radio-fieldset">
          <legend className="gplus-label">Enhancement Strength</legend>
          <div className="photos-radio-row">
            {(
              [
                { id: 'off', label: 'Off' },
                { id: 'normal', label: 'Normal' },
                { id: 'high', label: 'High' },
              ] as { id: EnhanceStrength; label: string }[]
            ).map((opt) => (
              <label key={opt.id} className="photos-radio-pill">
                <input
                  type="radio"
                  name="enhance-strength"
                  value={opt.id}
                  checked={strength === opt.id}
                  onChange={() => setStrength(opt.id)}
                />
                {opt.label}
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      {/* Interactive Before / After Split Slider */}
      <div className="photos-compare-card">
        <div
          ref={stageRef}
          className="photos-compare-stage"
          style={stageStyle}
          onPointerDown={(ev) => {
            draggingSplitRef.current = true;
            ev.currentTarget.setPointerCapture(ev.pointerId);
            updateSplitFromPointer(ev);
          }}
          onPointerMove={(ev) => {
            if (!draggingSplitRef.current) return;
            updateSplitFromPointer(ev);
          }}
          onPointerUp={() => {
            draggingSplitRef.current = false;
          }}
          onPointerCancel={() => {
            draggingSplitRef.current = false;
          }}
        >
          {/* Base: Auto Enhanced (visible on right side of split) */}
          <canvas
            ref={enhancedCanvasRef}
            className="photos-compare-canvas"
            aria-label={`Auto enhanced version of ${sourceLabel}`}
          />

          {/* Overlay: Original (clipped to left side of split) */}
          <div className="photos-compare-overlay">
            <canvas
              ref={originalCanvasRef}
              className="photos-compare-canvas"
              aria-label={`Original version of ${sourceLabel}`}
            />
          </div>

          <span className="photos-compare-badge photos-compare-badge--left" aria-hidden="true">
            Original
          </span>
          <span className="photos-compare-badge photos-compare-badge--right" aria-hidden="true">
            {strength === 'off' ? 'Original (Off)' : `Auto Enhanced (${strength === 'high' ? 'High' : 'Normal'})`}
          </span>

          <div className="photos-compare-divider" aria-hidden="true">
            <span className="photos-compare-handle">
              <MoveHorizontal size={18} aria-hidden="true" />
            </span>
          </div>
        </div>

        {/* Accessible keyboard range synced with divider */}
        <div className="photos-compare-scrubber">
          <label htmlFor={splitSliderId} className="gplus-label">
            Comparison Split
          </label>
          <input
            id={splitSliderId}
            type="range"
            min={0}
            max={100}
            value={splitPct}
            aria-label="Before and after comparison position"
            className="photos-range"
            onChange={(ev) => setSplitPct(Number(ev.target.value))}
          />
          <output htmlFor={splitSliderId} className="photos-slider-val">
            {splitPct}% Original
          </output>
          <button type="button" className="gplus-btn gplus-btn--ghost" onClick={handleResetDemo}>
            Center Split
          </button>
        </div>

        {/* Computed Enhancement Telemetry */}
        <dl className="photos-stats-grid" aria-label="Enhancement adjustments applied">
          <div className="photos-stat-tile">
            <dt>Contrast Stretch</dt>
            <dd>+{stats.contrastLiftPct}%</dd>
          </div>
          <div className="photos-stat-tile">
            <dt>Shadow Recovery</dt>
            <dd>+{stats.shadowLiftPct}%</dd>
          </div>
          <div className="photos-stat-tile">
            <dt>Vibrance Lift</dt>
            <dd>+{stats.saturationBoostPct}%</dd>
          </div>
          <div className="photos-stat-tile">
            <dt>Warmth Balance</dt>
            <dd>{stats.warmthShift >= 0 ? `+${stats.warmthShift}` : stats.warmthShift}</dd>
          </div>
        </dl>
      </div>

      {/* Save / Share Bar */}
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
            <label htmlFor={captionInputId} className="gplus-label">
              Caption
            </label>
            <input
              id={captionInputId}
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
                  name="enhance-visibility"
                  checked={saveVisibility === 'public'}
                  onChange={() => setSaveVisibility('public')}
                />
                <Globe size={14} aria-hidden="true" />
                Public
              </label>
              <label className="photos-radio-pill">
                <input
                  type="radio"
                  name="enhance-visibility"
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
          <span className="photos-mini-label">
            Est. {estimatedBytes > 0 ? formatBytes(estimatedBytes) : '—'}
          </span>
          <button type="button" className="gplus-btn" onClick={handleSendToCreativeKit}>
            <SlidersHorizontal size={15} aria-hidden="true" />
            Fine-Tune in Creative Kit
          </button>
          <button type="button" className="gplus-btn" onClick={handleDownload}>
            <Download size={15} aria-hidden="true" />
            Download
          </button>
          <button type="button" className="gplus-btn" onClick={handleShare}>
            <Share2 size={15} aria-hidden="true" />
            Share to Stream
          </button>
          <button
            type="button"
            className="gplus-btn gplus-btn--primary"
            disabled={saving || !sourceNode}
            onClick={() => void handleSave()}
          >
            <FolderPlus size={15} aria-hidden="true" />
            {saving ? 'Saving…' : 'Save Enhanced Version'}
          </button>
        </div>
      </div>
    </div>
  );
}
