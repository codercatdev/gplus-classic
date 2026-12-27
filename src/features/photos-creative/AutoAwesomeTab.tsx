import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Download,
  Film,
  FolderPlus,
  Globe,
  Images,
  LayoutGrid,
  Lock,
  Pause,
  Play,
  Share2,
  Snowflake,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { PhotoRecord } from '../../types/gplus';
import type { SavePhotoInput } from './AlbumGalleryTab';
import {
  compressCanvasToDataUrl,
  downloadDataUrl,
  drawTwinkleSnowOverlay,
  formatBytes,
  generateDemoBurstCanvases,
  getCropRect,
  loadImageElement,
  MAX_FIRESTORE_DATA_URL_BYTES,
  recordCanvasWebM,
  renderHdrCompositeCanvas,
  renderMotionContactStrip,
  renderPhotoBoothCanvas,
  type PhotoBoothBorder,
  type PhotoBoothTone,
  type SnowEffectMode,
} from './imageUtils';

export type AutoAwesomeMode = 'motion' | 'photobooth' | 'hdr' | 'snow';

interface BurstFrame {
  id: string;
  label: string;
  thumbUrl: string;
  node: HTMLImageElement | HTMLCanvasElement;
}

interface AutoAwesomeTabProps {
  photos: PhotoRecord[];
  albumOptions: string[];
  onSavePhoto: (input: SavePhotoInput) => Promise<boolean>;
  onShareToStream: (dataUrl: string, caption: string) => void;
  showToast: (msg: string) => void;
  showError: (msg: string) => void;
}

const MODE_LABELS: { id: AutoAwesomeMode; label: string; desc: string; icon: typeof Film }[] = [
  { id: 'motion', label: 'Motion', desc: 'Looping burst animation', icon: Film },
  { id: 'photobooth', label: 'Photo Booth', desc: 'Classic 4-panel strip', icon: LayoutGrid },
  { id: 'hdr', label: 'HDR', desc: 'Exposure-fused tone map', icon: Sun },
  { id: 'snow', label: 'Twinkle & Snow', desc: 'Sparkle & snowfall overlay', icon: Snowflake },
];

export function AutoAwesomeTab({
  photos,
  albumOptions,
  onSavePhoto,
  onShareToStream,
  showToast,
  showError,
}: AutoAwesomeTabProps) {
  const [frames, setFrames] = useState<BurstFrame[]>([]);
  const [mode, setMode] = useState<AutoAwesomeMode>('motion');
  const [pickerOpen, setPickerOpen] = useState<boolean>(false);

  // Motion state
  const [motionPlaying, setMotionPlaying] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : true
  );
  const [motionFps, setMotionFps] = useState<number>(3);
  const [motionPingPong, setMotionPingPong] = useState<boolean>(true);
  const [motionFrameIdx, setMotionFrameIdx] = useState<number>(0);

  // Photo Booth state
  const [boothBorder, setBoothBorder] = useState<PhotoBoothBorder>('classic-cream');
  const [boothTone, setBoothTone] = useState<PhotoBoothTone>('vintage');
  const [boothLabel, setBoothLabel] = useState<string>('Auto Awesome Booth');
  const [boothTimestamp, setBoothTimestamp] = useState<boolean>(true);

  // HDR state
  const [hdrFusion, setHdrFusion] = useState<number>(85);
  const [hdrClarity, setHdrClarity] = useState<number>(48);
  const [hdrShowSingle, setHdrShowSingle] = useState<boolean>(false);

  // Snow / Twinkle state
  const [snowMode, setSnowMode] = useState<SnowEffectMode>('both');
  const [snowIntensity, setSnowIntensity] = useState<number>(65);
  const [snowHeroIdx, setSnowHeroIdx] = useState<number>(0);
  const [snowPlaying, setSnowPlaying] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : true
  );

  // Save state
  const [saveAlbum, setSaveAlbum] = useState<string>('Auto Awesome');
  const [saveCaption, setSaveCaption] = useState<string>('Golden Bay Burst — Auto Awesome Motion');
  const [saveVisibility, setSaveVisibility] = useState<'public' | 'private'>('public');
  const [saving, setSaving] = useState<boolean>(false);
  const [recording, setRecording] = useState<boolean>(false);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const snowTimeRef = useRef<number>(1.2);
  const motionDirRef = useRef<1 | -1>(1);

  const albumSelectId = useId();
  const captionInputId = useId();
  const boothLabelId = useId();

  const loadDemoBurst = useCallback(() => {
    const canvases = generateDemoBurstCanvases(640, 426);
    const nextFrames: BurstFrame[] = canvases.map((canvas, idx) => ({
      id: `demo-${Date.now()}-${idx}`,
      label: `Burst Frame ${idx + 1}`,
      thumbUrl: canvas.toDataURL('image/jpeg', 0.72),
      node: canvas,
    }));
    setFrames(nextFrames);
    setMotionFrameIdx(0);
    setSnowHeroIdx(0);
    showToast('Loaded 4-frame demo photography burst.');
  }, [showToast]);

  // Populate demo burst immediately on first mount so Auto Awesome feels alive
  useEffect(() => {
    if (frames.length === 0) {
      const canvases = generateDemoBurstCanvases(640, 426);
      setFrames(
        canvases.map((canvas, idx) => ({
          id: `demo-init-${idx}`,
          label: `Burst Frame ${idx + 1}`,
          thumbUrl: canvas.toDataURL('image/jpeg', 0.72),
          node: canvas,
        }))
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update suggested caption when mode changes
  useEffect(() => {
    const names: Record<AutoAwesomeMode, string> = {
      motion: 'Auto Awesome Motion',
      photobooth: 'Auto Awesome Photo Booth Strip',
      hdr: 'Auto Awesome HDR Composite',
      snow: snowMode === 'twinkle' ? 'Auto Awesome Twinkle' : 'Auto Awesome Holiday Snow',
    };
    setSaveCaption(names[mode]);
  }, [mode, snowMode]);

  // Motion playback loop
  useEffect(() => {
    if (mode !== 'motion' || !motionPlaying || frames.length < 2) return;
    const ms = Math.max(90, Math.round(1000 / Math.max(1, motionFps)));
    const timer = window.setInterval(() => {
      setMotionFrameIdx((prev) => {
        if (motionPingPong) {
          let next = prev + motionDirRef.current;
          if (next >= frames.length) {
            motionDirRef.current = -1;
            next = Math.max(0, frames.length - 2);
          } else if (next < 0) {
            motionDirRef.current = 1;
            next = Math.min(frames.length - 1, 1);
          }
          return next;
        }
        return (prev + 1) % frames.length;
      });
    }, ms);
    return () => window.clearInterval(timer);
  }, [frames.length, mode, motionFps, motionPingPong, motionPlaying]);

  // Draw Motion frame
  useEffect(() => {
    if (mode !== 'motion' || !previewCanvasRef.current || frames.length === 0) return;
    const frame = frames[Math.min(motionFrameIdx, frames.length - 1)];
    if (!frame) return;
    const canvas = previewCanvasRef.current;
    canvas.width = 640;
    canvas.height = 426;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const sw = frame.node instanceof HTMLImageElement ? frame.node.naturalWidth || 640 : frame.node.width;
    const sh = frame.node instanceof HTMLImageElement ? frame.node.naturalHeight || 426 : frame.node.height;
    const crop = getCropRect(sw, sh, '4:3');
    ctx.drawImage(frame.node, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, canvas.width, canvas.height);
  }, [frames, mode, motionFrameIdx]);

  // Draw Photo Booth vertical strip
  useEffect(() => {
    if (mode !== 'photobooth' || !previewCanvasRef.current || frames.length === 0) return;
    const out = renderPhotoBoothCanvas(
      frames.map((f) => f.node),
      { border: boothBorder, tone: boothTone, label: boothLabel, showTimestamp: boothTimestamp }
    );
    const canvas = previewCanvasRef.current;
    canvas.width = out.width;
    canvas.height = out.height;
    const ctx = canvas.getContext('2d');
    ctx?.drawImage(out, 0, 0);
  }, [boothBorder, boothLabel, boothTimestamp, boothTone, frames, mode]);

  // Draw HDR Composite
  useEffect(() => {
    if (mode !== 'hdr' || !previewCanvasRef.current || frames.length === 0) return;
    const canvas = previewCanvasRef.current;
    if (hdrShowSingle) {
      const f = frames[0];
      canvas.width = 720;
      canvas.height = 480;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const sw = f.node instanceof HTMLImageElement ? f.node.naturalWidth || 720 : f.node.width;
        const sh = f.node instanceof HTMLImageElement ? f.node.naturalHeight || 480 : f.node.height;
        const crop = getCropRect(sw, sh, '4:3');
        ctx.drawImage(f.node, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, canvas.width, canvas.height);
      }
    } else {
      const out = renderHdrCompositeCanvas(
        frames.map((f) => f.node),
        hdrFusion / 100,
        hdrClarity / 100,
        720,
        480
      );
      canvas.width = out.width;
      canvas.height = out.height;
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(out, 0, 0);
    }
  }, [frames, hdrClarity, hdrFusion, hdrShowSingle, mode]);

  // Draw & animate Twinkle / Holiday Snow
  useEffect(() => {
    if (mode !== 'snow' || !previewCanvasRef.current || frames.length === 0) return;
    const hero = frames[Math.min(snowHeroIdx, frames.length - 1)];
    if (!hero) return;
    const canvas = previewCanvasRef.current;
    canvas.width = 640;
    canvas.height = 426;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const renderSnowFrame = (timeSec: number) => {
      const sw = hero.node instanceof HTMLImageElement ? hero.node.naturalWidth || 640 : hero.node.width;
      const sh = hero.node instanceof HTMLImageElement ? hero.node.naturalHeight || 426 : hero.node.height;
      const crop = getCropRect(sw, sh, '4:3');
      ctx.drawImage(hero.node, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, canvas.width, canvas.height);
      drawTwinkleSnowOverlay(ctx, canvas.width, canvas.height, timeSec, snowMode, snowIntensity);
    };

    renderSnowFrame(snowTimeRef.current);
    if (!snowPlaying) return;

    let rafId = 0;
    let lastTs = performance.now();
    const tick = (ts: number) => {
      const dt = Math.min(0.1, (ts - lastTs) / 1000);
      lastTs = ts;
      snowTimeRef.current += dt;
      renderSnowFrame(snowTimeRef.current);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [frames, mode, snowHeroIdx, snowIntensity, snowMode, snowPlaying]);

  const handleUploadFrames = async (fileList: File[] | FileList) => {
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) return;
    const room = Math.max(0, 6 - frames.length);
    const chosen = files.slice(0, room || 6);
    const loaded: BurstFrame[] = [];

    for (let i = 0; i < chosen.length; i++) {
      const f = chosen[i];
      const url = URL.createObjectURL(f);
      try {
        const img = await loadImageElement(url);
        const tmp = document.createElement('canvas');
        tmp.width = 160;
        tmp.height = 106;
        const tctx = tmp.getContext('2d');
        const crop = getCropRect(img.naturalWidth || 160, img.naturalHeight || 106, '4:3');
        tctx?.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, 160, 106);
        const thumbUrl = tmp.toDataURL('image/jpeg', 0.72);
        tmp.width = 0;
        tmp.height = 0;
        loaded.push({
          id: `up-${Date.now()}-${i}`,
          label: f.name.replace(/\.[^.]+$/, '').slice(0, 28) || `Frame ${i + 1}`,
          thumbUrl,
          node: img,
        });
      } catch {
        // Skip unreadable image
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    if (loaded.length === 0) {
      showError('Could not load those image files.');
      return;
    }
    setFrames((prev) => {
      const merged = prev.length >= 6 ? loaded : [...prev, ...loaded].slice(0, 6);
      return merged;
    });
    showToast(`Added ${loaded.length} frame${loaded.length === 1 ? '' : 's'} to the burst tray.`);
  };

  const handleAddAlbumPhoto = async (photo: PhotoRecord) => {
    if (frames.length >= 6) {
      showError('Maximum 6 frames in Auto Awesome tray. Remove one to add another.');
      return;
    }
    try {
      const img = await loadImageElement(photo.dataUrl);
      setFrames((prev) => [
        ...prev,
        {
          id: `alb-${photo.id}-${Date.now()}`,
          label: photo.caption || photo.albumName,
          thumbUrl: photo.dataUrl,
          node: img,
        },
      ]);
      showToast(`Added "${photo.caption || photo.albumName}" to tray.`);
    } catch {
      showError('Unable to load that album photo.');
    }
  };

  const moveFrame = (index: number, delta: -1 | 1) => {
    setFrames((prev) => {
      const next = [...prev];
      const target = index + delta;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const removeFrame = (id: string) => {
    setFrames((prev) => {
      if (prev.length <= 2) {
        showError('Keep at least 2 frames for multi-frame creations.');
        return prev;
      }
      return prev.filter((f) => f.id !== id);
    });
  };

  const getExportCanvas = useCallback((): HTMLCanvasElement | null => {
    if (frames.length === 0) return null;
    if (mode === 'motion') {
      return renderMotionContactStrip(frames.map((f) => f.node));
    }
    if (mode === 'photobooth') {
      return renderPhotoBoothCanvas(
        frames.map((f) => f.node),
        { border: boothBorder, tone: boothTone, label: boothLabel, showTimestamp: boothTimestamp }
      );
    }
    if (mode === 'hdr') {
      return renderHdrCompositeCanvas(
        frames.map((f) => f.node),
        hdrFusion / 100,
        hdrClarity / 100,
        720,
        480
      );
    }
    // Snow / Twinkle snapshot
    const hero = frames[Math.min(snowHeroIdx, frames.length - 1)];
    const snap = document.createElement('canvas');
    snap.width = 640;
    snap.height = 426;
    const sctx = snap.getContext('2d');
    if (sctx && hero) {
      const sw = hero.node instanceof HTMLImageElement ? hero.node.naturalWidth || 640 : hero.node.width;
      const sh = hero.node instanceof HTMLImageElement ? hero.node.naturalHeight || 426 : hero.node.height;
      const crop = getCropRect(sw, sh, '4:3');
      sctx.drawImage(hero.node, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, snap.width, snap.height);
      drawTwinkleSnowOverlay(sctx, snap.width, snap.height, snowTimeRef.current, snowMode, snowIntensity);
    }
    return snap;
  }, [boothBorder, boothLabel, boothTimestamp, boothTone, frames, hdrClarity, hdrFusion, mode, snowHeroIdx, snowIntensity, snowMode]);

  const handleDownloadPng = () => {
    const out = getExportCanvas();
    if (!out) return;
    downloadDataUrl(out.toDataURL('image/png'), `auto-awesome-${mode}.png`);
    showToast(
      mode === 'motion'
        ? 'Downloaded Motion frame contact strip as PNG.'
        : `Downloaded Auto Awesome ${mode} image.`
    );
  };

  const handleDownloadWebM = async () => {
    if (frames.length === 0) return;
    setRecording(true);
    try {
      const durationMs = mode === 'motion' ? Math.max(2200, frames.length * 700) : 2800;
      const blob = await recordCanvasWebM(durationMs, 640, 426, (ctx, elapsedMs) => {
        if (mode === 'motion') {
          const step = Math.floor((elapsedMs / 1000) * Math.max(1, motionFps));
          const len = frames.length;
          let idx = step % len;
          if (motionPingPong && len > 1) {
            const cycle = (len - 1) * 2;
            const pos = step % cycle;
            idx = pos < len ? pos : cycle - pos;
          }
          const f = frames[Math.min(idx, len - 1)];
          const sw = f.node instanceof HTMLImageElement ? f.node.naturalWidth || 640 : f.node.width;
          const sh = f.node instanceof HTMLImageElement ? f.node.naturalHeight || 426 : f.node.height;
          const crop = getCropRect(sw, sh, '4:3');
          ctx.drawImage(f.node, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, 640, 426);
        } else {
          const hero = frames[Math.min(snowHeroIdx, frames.length - 1)];
          const sw = hero.node instanceof HTMLImageElement ? hero.node.naturalWidth || 640 : hero.node.width;
          const sh = hero.node instanceof HTMLImageElement ? hero.node.naturalHeight || 426 : hero.node.height;
          const crop = getCropRect(sw, sh, '4:3');
          ctx.drawImage(hero.node, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, 640, 426);
          drawTwinkleSnowOverlay(ctx, 640, 426, elapsedMs / 1000 + 1, snowMode, snowIntensity);
        }
      });
      if (!blob) {
        handleDownloadPng();
        return;
      }
      const url = URL.createObjectURL(blob);
      downloadDataUrl(url, `auto-awesome-${mode}.webm`);
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      showToast(`Downloaded animated ${mode} clip (WebM).`);
    } finally {
      setRecording(false);
    }
  };

  const handleSaveCreation = async () => {
    const out = getExportCanvas();
    if (!out) return;
    setSaving(true);
    try {
      const compressed = compressCanvasToDataUrl(out, 800, MAX_FIRESTORE_DATA_URL_BYTES);
      const ok = await onSavePhoto({
        albumName: saveAlbum || 'Auto Awesome',
        caption: saveCaption.trim() || `Auto Awesome ${mode}`,
        dataUrl: compressed.dataUrl,
        originalFilter: `auto-awesome-${mode}`,
        enhancements: {
          filter: mode,
          contrast: mode === 'hdr' ? 100 + hdrClarity : undefined,
        },
        isAutoAwesome: true,
        autoAwesomeType: mode,
        isPublic: saveVisibility === 'public',
      });
      if (ok) {
        showToast(`Saved Auto Awesome (${mode}) to "${saveAlbum}" (${formatBytes(compressed.byteLength)}).`);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleShare = () => {
    const out = getExportCanvas();
    if (!out) return;
    const compressed = compressCanvasToDataUrl(out, 800, MAX_FIRESTORE_DATA_URL_BYTES);
    onShareToStream(compressed.dataUrl, saveCaption.trim() || `Created with Auto Awesome (${mode})`);
  };

  const mergedAlbums = useMemo(() => {
    const set = new Set<string>(['Auto Awesome', ...albumOptions]);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [albumOptions]);

  return (
    <div className="photos-stack">
      {/* Frame Tray */}
      <section className="photos-toolbar-card" aria-labelledby="awesome-tray-heading">
        <div className="photos-toolbar-top">
          <div>
            <h2 id="awesome-tray-heading" className="photos-section-title">
              <Sparkles size={18} aria-hidden="true" />
              Auto Awesome Frame Tray ({frames.length}/6)
            </h2>
            <p className="photos-section-sub">
              Load 2–6 sequential photos or use the 1-click synthetic burst to create Motion, Photo Booth, HDR, or Twinkle &amp; Snow.
            </p>
          </div>
          <div className="photos-toolbar-actions">
            <button type="button" className="gplus-btn gplus-btn--blue" onClick={loadDemoBurst}>
              <Sparkles size={15} aria-hidden="true" />
              Load Demo Burst
            </button>
            <input
              ref={uploadInputRef}
              type="file"
              multiple
              accept="image/*"
              className="visually-hidden"
              onChange={(ev) => {
                if (ev.target.files?.length) {
                  const snapshot = Array.from(ev.target.files);
                  ev.target.value = '';
                  void handleUploadFrames(snapshot);
                }
              }}
            />
            <button
              type="button"
              className="gplus-btn"
              onClick={() => uploadInputRef.current?.click()}
            >
              <Upload size={15} aria-hidden="true" />
              Upload Frames
            </button>
            <button
              type="button"
              className="gplus-btn"
              aria-expanded={pickerOpen}
              onClick={() => setPickerOpen((prev) => !prev)}
            >
              <Images size={15} aria-hidden="true" />
              Add from Albums
            </button>
          </div>
        </div>

        <ol className="photos-tray-list" aria-label="Selected Auto Awesome frames">
          {frames.map((frame, idx) => (
            <li
              key={frame.id}
              className={`photos-tray-item ${mode === 'snow' && snowHeroIdx === idx ? 'photos-tray-item--hero' : ''}`}
            >
              <button
                type="button"
                className="photos-tray-thumb-btn"
                aria-label={`Frame ${idx + 1}: ${frame.label}${mode === 'snow' ? ' (click to use as backdrop)' : ''}`}
                onClick={() => {
                  setMotionFrameIdx(idx);
                  setSnowHeroIdx(idx);
                }}
              >
                <img
                  src={frame.thumbUrl}
                  alt=""
                  width={120}
                  height={80}
                  className="photos-tray-thumb"
                />
                <span className="photos-tray-num">{idx + 1}</span>
              </button>
              <div className="photos-tray-controls">
                <button
                  type="button"
                  className="photos-tiny-btn"
                  aria-label={`Move frame ${idx + 1} left`}
                  disabled={idx === 0}
                  onClick={() => moveFrame(idx, -1)}
                >
                  <ArrowLeft size={13} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="photos-tiny-btn"
                  aria-label={`Move frame ${idx + 1} right`}
                  disabled={idx === frames.length - 1}
                  onClick={() => moveFrame(idx, 1)}
                >
                  <ArrowRight size={13} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="photos-tiny-btn"
                  aria-label={`Remove frame ${idx + 1}`}
                  onClick={() => removeFrame(frame.id)}
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ol>

        {pickerOpen && (
          <div className="photos-album-picker">
            <div className="photos-album-picker-head">
              <strong>Choose photos from Cloud Albums</strong>
              <button
                type="button"
                className="gplus-btn gplus-btn--ghost photos-icon-btn"
                aria-label="Close album photo picker"
                onClick={() => setPickerOpen(false)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <div className="photos-album-picker-grid">
              {photos.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="photos-picker-tile"
                  onClick={() => void handleAddAlbumPhoto(p)}
                >
                  <img src={p.dataUrl} alt="" width={100} height={75} className="photos-picker-img" />
                  <span>{p.caption || p.albumName}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Mode Switcher Cards */}
      <fieldset className="photos-mode-fieldset">
        <legend className="visually-hidden">Choose Auto Awesome creation type</legend>
        <div className="photos-mode-grid">
          {MODE_LABELS.map(({ id, label, desc, icon: Icon }) => (
            <label
              key={id}
              className={`photos-mode-card ${mode === id ? 'photos-mode-card--active' : ''}`}
            >
              <input
                type="radio"
                name="auto-awesome-mode"
                value={id}
                className="visually-hidden"
                checked={mode === id}
                onChange={() => setMode(id)}
              />
              <Icon size={20} aria-hidden="true" className="photos-mode-icon" />
              <strong>{label}</strong>
              <span>{desc}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {/* Output Stage & Mode Controls */}
      <div className="photos-kit-workspace">
        <div className="photos-darkroom-stage">
          <div className="photos-darkroom-topbar">
            <span className="photos-darkroom-title">
              <Sparkles size={15} aria-hidden="true" />{' '}
              Auto Awesome Preview · <strong>{MODE_LABELS.find((m) => m.id === mode)?.label}</strong>
            </span>
            {mode === 'motion' && (
              <div className="photos-frame-dots" aria-label="Animation frame indicator">
                {frames.map((f, i) => (
                  <button
                    key={f.id}
                    type="button"
                    className={`photos-dot-btn ${motionFrameIdx === i ? 'photos-dot-btn--active' : ''}`}
                    aria-label={`Show frame ${i + 1}`}
                    onClick={() => {
                      setMotionPlaying(false);
                      setMotionFrameIdx(i);
                    }}
                  />
                ))}
              </div>
            )}
          </div>

          <div className="photos-canvas-viewport">
            <canvas
              ref={previewCanvasRef}
              className={`photos-kit-canvas ${mode === 'photobooth' ? 'photos-booth-canvas' : ''}`}
              aria-label={`Auto Awesome ${mode} preview`}
            />
          </div>
        </div>

        {/* Mode-Specific Controls Sidebar */}
        <aside className="photos-kit-panel" aria-label="Auto Awesome settings">
          <div className="photos-tool-body">
            {mode === 'motion' && (
              <div className="photos-sliders-stack">
                <h3 className="photos-panel-heading">Motion Loop Settings</h3>
                <div className="photos-btn-row">
                  <button
                    type="button"
                    className="gplus-btn gplus-btn--primary"
                    onClick={() => setMotionPlaying((prev) => !prev)}
                  >
                    {motionPlaying ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
                    {motionPlaying ? 'Pause' : 'Play'}
                  </button>
                  <label className="photos-checkbox-pill">
                    <input
                      type="checkbox"
                      checked={motionPingPong}
                      onChange={(ev) => setMotionPingPong(ev.target.checked)}
                    />
                    Bounce (Ping-Pong)
                  </label>
                </div>

                <div className="photos-slider-row">
                  <div className="photos-slider-head">
                    <label htmlFor="awesome-motion-fps" className="gplus-label">
                      Frame Speed
                    </label>
                    <output htmlFor="awesome-motion-fps" className="photos-slider-val">
                      {motionFps} fps
                    </output>
                  </div>
                  <input
                    id="awesome-motion-fps"
                    type="range"
                    min={1}
                    max={8}
                    value={motionFps}
                    className="photos-range"
                    onChange={(ev) => setMotionFps(Number(ev.target.value))}
                  />
                </div>

                <p className="photos-section-sub">
                  Export as an animated WebM video clip or save a multi-frame filmstrip snapshot directly to your album.
                </p>
                <button
                  type="button"
                  className="gplus-btn"
                  disabled={recording}
                  onClick={() => void handleDownloadWebM()}
                >
                  <Film size={15} aria-hidden="true" />
                  {recording ? 'Recording clip…' : 'Download Animated Clip'}
                </button>
              </div>
            )}

            {mode === 'photobooth' && (
              <div className="photos-sliders-stack">
                <h3 className="photos-panel-heading">Vintage Booth Strip</h3>
                <fieldset className="photos-radio-fieldset">
                  <legend className="gplus-label">Strip Border</legend>
                  <div className="photos-chip-radio-grid">
                    {(
                      [
                        { id: 'classic-cream', label: 'Classic Cream' },
                        { id: 'film-black', label: 'Film Black' },
                        { id: 'retro-red', label: 'Retro Red' },
                        { id: 'mint', label: 'Studio Mint' },
                      ] as { id: PhotoBoothBorder; label: string }[]
                    ).map((opt) => (
                      <label key={opt.id} className="photos-radio-pill">
                        <input
                          type="radio"
                          name="booth-border"
                          checked={boothBorder === opt.id}
                          onChange={() => setBoothBorder(opt.id)}
                        />
                        {opt.label}
                      </label>
                    ))}
                  </div>
                </fieldset>

                <fieldset className="photos-radio-fieldset">
                  <legend className="gplus-label">Photo Tone</legend>
                  <div className="photos-chip-radio-grid">
                    {(
                      [
                        { id: 'none', label: 'Natural' },
                        { id: 'vintage', label: 'Vintage' },
                        { id: 'bw', label: 'B&W' },
                        { id: 'sepia', label: 'Sepia' },
                      ] as { id: PhotoBoothTone; label: string }[]
                    ).map((opt) => (
                      <label key={opt.id} className="photos-radio-pill">
                        <input
                          type="radio"
                          name="booth-tone"
                          checked={boothTone === opt.id}
                          onChange={() => setBoothTone(opt.id)}
                        />
                        {opt.label}
                      </label>
                    ))}
                  </div>
                </fieldset>

                <div className="gplus-field">
                  <label htmlFor={boothLabelId} className="gplus-label">
                    Strip Stamp Title
                  </label>
                  <input
                    id={boothLabelId}
                    type="text"
                    className="gplus-input"
                    maxLength={40}
                    value={boothLabel}
                    onChange={(ev) => setBoothLabel(ev.target.value)}
                  />
                </div>

                <label className="photos-checkbox-pill">
                  <input
                    type="checkbox"
                    checked={boothTimestamp}
                    onChange={(ev) => setBoothTimestamp(ev.target.checked)}
                  />
                  Print Date Stamp
                </label>
              </div>
            )}

            {mode === 'hdr' && (
              <div className="photos-sliders-stack">
                <h3 className="photos-panel-heading">Multi-Frame HDR Fusion</h3>
                <p className="photos-section-sub">
                  Blends exposure weights across all tray frames to balance highlights, rescue deep shadows, and lift crisp micro-contrast.
                </p>

                <label className="photos-checkbox-pill">
                  <input
                    type="checkbox"
                    checked={hdrShowSingle}
                    onChange={(ev) => setHdrShowSingle(ev.target.checked)}
                  />
                  Peek Single Base Frame
                </label>

                <div className="photos-slider-row">
                  <div className="photos-slider-head">
                    <label htmlFor="awesome-hdr-fusion" className="gplus-label">
                      Exposure Fusion
                    </label>
                    <output htmlFor="awesome-hdr-fusion" className="photos-slider-val">
                      {hdrFusion}%
                    </output>
                  </div>
                  <input
                    id="awesome-hdr-fusion"
                    type="range"
                    min={20}
                    max={140}
                    value={hdrFusion}
                    className="photos-range"
                    onChange={(ev) => setHdrFusion(Number(ev.target.value))}
                  />
                </div>

                <div className="photos-slider-row">
                  <div className="photos-slider-head">
                    <label htmlFor="awesome-hdr-clarity" className="gplus-label">
                      Local Tone Clarity
                    </label>
                    <output htmlFor="awesome-hdr-clarity" className="photos-slider-val">
                      {hdrClarity}%
                    </output>
                  </div>
                  <input
                    id="awesome-hdr-clarity"
                    type="range"
                    min={0}
                    max={90}
                    value={hdrClarity}
                    className="photos-range"
                    onChange={(ev) => setHdrClarity(Number(ev.target.value))}
                  />
                </div>
              </div>
            )}

            {mode === 'snow' && (
              <div className="photos-sliders-stack">
                <h3 className="photos-panel-heading">Twinkle &amp; Holiday Snow</h3>
                <p className="photos-section-sub">
                  Click any thumbnail in the frame tray above to switch the backdrop photo.
                </p>

                <fieldset className="photos-radio-fieldset">
                  <legend className="gplus-label">Particle Effect</legend>
                  <div className="photos-radio-row">
                    {(
                      [
                        { id: 'both', label: 'Both' },
                        { id: 'snow', label: 'Snow' },
                        { id: 'twinkle', label: 'Twinkle' },
                      ] as { id: SnowEffectMode; label: string }[]
                    ).map((opt) => (
                      <label key={opt.id} className="photos-radio-pill">
                        <input
                          type="radio"
                          name="snow-mode"
                          checked={snowMode === opt.id}
                          onChange={() => setSnowMode(opt.id)}
                        />
                        {opt.label}
                      </label>
                    ))}
                  </div>
                </fieldset>

                <div className="photos-slider-row">
                  <div className="photos-slider-head">
                    <label htmlFor="awesome-snow-intensity" className="gplus-label">
                      Density &amp; Sparkle
                    </label>
                    <output htmlFor="awesome-snow-intensity" className="photos-slider-val">
                      {snowIntensity}%
                    </output>
                  </div>
                  <input
                    id="awesome-snow-intensity"
                    type="range"
                    min={20}
                    max={100}
                    value={snowIntensity}
                    className="photos-range"
                    onChange={(ev) => setSnowIntensity(Number(ev.target.value))}
                  />
                </div>

                <div className="photos-btn-row">
                  <button
                    type="button"
                    className="gplus-btn gplus-btn--primary"
                    onClick={() => setSnowPlaying((prev) => !prev)}
                  >
                    {snowPlaying ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
                    {snowPlaying ? 'Pause' : 'Animate'}
                  </button>
                  <button
                    type="button"
                    className="gplus-btn"
                    disabled={recording}
                    onClick={() => void handleDownloadWebM()}
                  >
                    <Film size={15} aria-hidden="true" />
                    {recording ? 'Recording…' : 'Export Clip'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </aside>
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
                  name="awesome-visibility"
                  checked={saveVisibility === 'public'}
                  onChange={() => setSaveVisibility('public')}
                />
                <Globe size={14} aria-hidden="true" />
                Public
              </label>
              <label className="photos-radio-pill">
                <input
                  type="radio"
                  name="awesome-visibility"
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
          <button type="button" className="gplus-btn" onClick={handleDownloadPng}>
            <Download size={15} aria-hidden="true" />
            {mode === 'motion' ? 'Download Strip PNG' : 'Download PNG'}
          </button>
          <button type="button" className="gplus-btn" onClick={handleShare}>
            <Share2 size={15} aria-hidden="true" />
            Share to Stream
          </button>
          <button
            type="button"
            className="gplus-btn gplus-btn--primary"
            disabled={saving || frames.length === 0}
            onClick={() => void handleSaveCreation()}
          >
            <FolderPlus size={15} aria-hidden="true" />
            {saving ? 'Saving…' : 'Save to Cloud Albums'}
          </button>
        </div>
      </div>
    </div>
  );
}
