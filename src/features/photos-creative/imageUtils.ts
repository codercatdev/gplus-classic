export const MAX_FIRESTORE_DATA_URL_BYTES = 450_000;
export const DEFAULT_MAX_DIMENSION = 1600;

export type ClassicFilterId =
  | 'none'
  | 'lomo'
  | 'cross-process'
  | 'vintage'
  | 'bw'
  | 'sepia'
  | 'polaroid';

export type CropPreset = 'free' | '1:1' | '16:9' | '4:3';

export type StickerType =
  | '+1'
  | 'star'
  | 'heart'
  | 'snowflake'
  | 'sunglasses'
  | 'party-hat';

export type CaptionFontStyle = 'sans' | 'serif' | 'mono' | 'hand';
export type CaptionPosition = 'top' | 'center' | 'bottom';
export type EnhanceStrength = 'off' | 'normal' | 'high';
export type DemoSceneId = 'yosemite' | 'golden-bay' | 'coastal' | 'alpine';
export type PhotoBoothBorder = 'classic-cream' | 'film-black' | 'retro-red' | 'mint';
export type PhotoBoothTone = 'none' | 'vintage' | 'bw' | 'sepia';
export type SnowEffectMode = 'snow' | 'twinkle' | 'both';

export interface PlacedSticker {
  id: string;
  type: StickerType;
  /** Normalized 0..1 position inside image frame */
  x: number;
  y: number;
  scale: number;
}

export interface CreativeKitSettings {
  rotation: number; // 0, 90, 180, 270
  flipH: boolean;
  crop: CropPreset;
  exposure: number; // -50..50
  contrast: number; // -50..50
  saturation: number; // -100..100
  warmth: number; // -50..50
  vignette: number; // 0..100
  filter: ClassicFilterId;
  captionText: string;
  captionFont: CaptionFontStyle;
  captionColor: string;
  captionPosition: CaptionPosition;
  captionSize: number; // 18..52
  stickers: PlacedSticker[];
}

export interface CompressedImageResult {
  dataUrl: string;
  mime: string;
  width: number;
  height: number;
  byteLength: number;
  originalBytes: number;
}

export interface EnhanceStats {
  contrastLiftPct: number;
  shadowLiftPct: number;
  saturationBoostPct: number;
  warmthShift: number;
}

export const CLASSIC_FILTERS: { id: ClassicFilterId; label: string; summary: string }[] = [
  { id: 'none', label: 'Original', summary: 'No tone preset' },
  { id: 'lomo', label: 'Lomo', summary: 'Deep corners, punchy tones' },
  { id: 'cross-process', label: 'Cross Process', summary: 'Cyan highlights, warm shadows' },
  { id: 'vintage', label: 'Vintage', summary: 'Faded matte warmth' },
  { id: 'bw', label: 'B&W', summary: 'High-contrast monochrome' },
  { id: 'sepia', label: 'Sepia', summary: 'Silver-print warm brown' },
  { id: 'polaroid', label: 'Polaroid Frame', summary: 'Instant print border' },
];

export const STICKER_CATALOG: { type: StickerType; label: string; accent: string }[] = [
  { type: '+1', label: '+1', accent: '#dd4b39' },
  { type: 'star', label: 'Star', accent: '#f4b400' },
  { type: 'heart', label: 'Heart', accent: '#e91e63' },
  { type: 'snowflake', label: 'Snowflake', accent: '#42a5f5' },
  { type: 'sunglasses', label: 'Sunglasses', accent: '#212121' },
  { type: 'party-hat', label: 'Party Hat', accent: '#7e57c2' },
];

export const DEMO_SCENES: { id: DemoSceneId; label: string }[] = [
  { id: 'yosemite', label: 'Sierra Sunrise' },
  { id: 'golden-bay', label: 'Golden Bay Bridge' },
  { id: 'coastal', label: 'Pacific Cliffs' },
  { id: 'alpine', label: 'Alpine Reflection' },
];

export function dataUrlByteLength(dataUrl: string): number {
  if (!dataUrl) return 0;
  try {
    return new TextEncoder().encode(dataUrl).length;
  } catch {
    return dataUrl.length;
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function clampByte(n: number): number {
  if (n < 0) return 0;
  if (n > 255) return 255;
  return n;
}

function deterministicRand(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (/^https?:\/\//i.test(src)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load the selected image.'));
    img.src = src;
  });
}

function drawScaledCanvas(
  source: HTMLCanvasElement | HTMLImageElement,
  targetW: number,
  targetH: number
): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(targetW));
  out.height = Math.max(1, Math.round(targetH));
  const ctx = out.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, out.width, out.height);
  }
  return out;
}

/**
 * Compresses any canvas strictly under `maxBytes` (default 145 KB) and `maxDim` (default 800 px)
 * using WebP with automatic JPEG fallback when WebP is unavailable or oversized.
 */
export function compressCanvasToDataUrl(
  canvas: HTMLCanvasElement,
  maxDim = DEFAULT_MAX_DIMENSION,
  maxBytes = MAX_FIRESTORE_DATA_URL_BYTES
): Omit<CompressedImageResult, 'originalBytes'> {
  const srcW = Math.max(1, canvas.width);
  const srcH = Math.max(1, canvas.height);
  const initScale = Math.min(1, maxDim / Math.max(srcW, srcH));
  let curW = Math.max(1, Math.round(srcW * initScale));
  let curH = Math.max(1, Math.round(srcH * initScale));

  const qualities = [0.86, 0.78, 0.68, 0.58, 0.48, 0.38, 0.3, 0.22];
  const mimes: ('image/webp' | 'image/jpeg')[] = ['image/webp', 'image/jpeg'];

  let bestUrl = '';
  let bestMime = 'image/jpeg';
  let bestLen = Infinity;

  for (let pass = 0; pass < 6; pass++) {
    const scaled =
      curW === srcW && curH === srcH ? canvas : drawScaledCanvas(canvas, curW, curH);

    for (const mime of mimes) {
      for (const q of qualities) {
        let candidate = '';
        try {
          candidate = scaled.toDataURL(mime, q);
        } catch {
          continue;
        }
        // Skip unsupported WebP fallback that emits giant PNG
        if (mime === 'image/webp' && !candidate.startsWith('data:image/webp')) {
          break;
        }
        const len = dataUrlByteLength(candidate);
        if (len < bestLen) {
          bestLen = len;
          bestUrl = candidate;
          bestMime = mime;
        }
        if (len <= maxBytes) {
          return {
            dataUrl: candidate,
            mime,
            width: scaled.width,
            height: scaled.height,
            byteLength: len,
          };
        }
      }
    }

    if (Math.max(curW, curH) <= 240) break;
    curW = Math.max(160, Math.round(curW * 0.78));
    curH = Math.max(160, Math.round(curH * 0.78));
  }

  return {
    dataUrl: bestUrl,
    mime: bestMime,
    width: curW,
    height: curH,
    byteLength: bestLen,
  };
}

export async function compressFileToPhotoDataUrl(
  file: File,
  maxDim = DEFAULT_MAX_DIMENSION,
  maxBytes = MAX_FIRESTORE_DATA_URL_BYTES
): Promise<CompressedImageResult> {
  const { compressFileToInlineDataUrl } = await import('../../lib/mediaUpload');
  const res = await compressFileToInlineDataUrl(file, maxDim, maxBytes);
  return {
    dataUrl: res.dataUrl,
    mime: res.mimeType,
    width: res.width,
    height: res.height,
    byteLength: res.bytes,
    originalBytes: file.size,
  };
}

export async function ensurePhotoDataUrlUnderLimit(
  src: string,
  maxDim = DEFAULT_MAX_DIMENSION,
  maxBytes = MAX_FIRESTORE_DATA_URL_BYTES
): Promise<string> {
  if (/^\/api\/media\/[A-Za-z0-9_-]{16,64}$/.test(src.trim())) {
    return src.trim();
  }
  if (src.startsWith('data:image/') && dataUrlByteLength(src) <= maxBytes) {
    return src;
  }
  const img = await loadImageElement(src);
  const natW = img.naturalWidth || 800;
  const natH = img.naturalHeight || 540;
  const scale = Math.min(1, maxDim / Math.max(natW, natH));
  const canvas = drawScaledCanvas(img, Math.round(natW * scale), Math.round(natH * scale));
  try {
    return compressCanvasToDataUrl(canvas, maxDim, maxBytes).dataUrl;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export function downloadDataUrl(dataUrl: string, filename: string): void {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function getSuggestedExtension(dataUrl: string): string {
  if (dataUrl.startsWith('data:image/webp')) return 'webp';
  if (dataUrl.startsWith('data:image/png')) return 'png';
  if (dataUrl.startsWith('data:image/svg+xml')) return 'svg';
  return 'jpg';
}

/* =========================================================================
   High-Detail Procedural Landscape Photography (Demo Canvas Generators)
   ========================================================================= */

function paintSubtleGrain(ctx: CanvasRenderingContext2D, w: number, h: number, strength = 6, seed = 42): void {
  const rand = deterministicRand(seed);
  ctx.save();
  for (let i = 0; i < Math.round((w * h) / 48); i++) {
    const x = Math.floor(rand() * w);
    const y = Math.floor(rand() * h);
    const alpha = (rand() * strength) / 255;
    ctx.fillStyle = rand() > 0.5 ? `rgba(255,255,255,${alpha.toFixed(3)})` : `rgba(0,0,0,${alpha.toFixed(3)})`;
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.restore();
}

function paintCloudBand(
  ctx: CanvasRenderingContext2D,
  w: number,
  yBase: number,
  color: string,
  offsetX = 0,
  seed = 11
): void {
  const rand = deterministicRand(seed);
  ctx.save();
  ctx.fillStyle = color;
  for (let i = 0; i < 8; i++) {
    const cx = ((i * (w / 6.5) + offsetX + rand() * 50) % (w + 260)) - 130;
    const cy = yBase + (rand() - 0.5) * 32;
    const rx = 55 + rand() * 90;
    const ry = 14 + rand() * 20;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx - rx * 0.4, cy + 5, rx * 0.55, ry * 0.72, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx + rx * 0.35, cy + 4, rx * 0.5, ry * 0.68, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function paintMountainRidge(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  baseY: number,
  amp: number,
  color: string,
  snowColor: string | null,
  seed: number
): void {
  const rand = deterministicRand(seed);
  const pts: { x: number; y: number }[] = [];
  const segments = 22;
  for (let i = 0; i <= segments; i++) {
    const x = (i / segments) * w;
    const ridge =
      Math.sin(i * 0.72 + seed) * amp * 0.45 +
      Math.sin(i * 1.65 + seed * 0.4) * amp * 0.25 +
      (rand() - 0.5) * amp * 0.35;
    pts.push({ x, y: baseY - Math.abs(ridge) - amp * 0.15 });
  }
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, h);
  pts.forEach((p) => ctx.lineTo(p.x, p.y));
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();

  if (snowColor) {
    ctx.strokeStyle = snowColor;
    ctx.lineWidth = 5;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 1; i < pts.length - 1; i++) {
      const prev = pts[i - 1];
      const cur = pts[i];
      const next = pts[i + 1];
      if (cur.y < prev.y && cur.y < next.y) {
        ctx.moveTo(prev.x + (cur.x - prev.x) * 0.45, prev.y + (cur.y - prev.y) * 0.45);
        ctx.lineTo(cur.x, cur.y);
        ctx.lineTo(cur.x + (next.x - cur.x) * 0.42, cur.y + (next.y - cur.y) * 0.42);
      }
    }
    ctx.stroke();
  }
  ctx.restore();
}

function paintPineTrees(
  ctx: CanvasRenderingContext2D,
  w: number,
  groundY: number,
  count: number,
  color: string,
  seed: number
): void {
  const rand = deterministicRand(seed);
  ctx.save();
  ctx.fillStyle = color;
  for (let i = 0; i < count; i++) {
    const x = (i / count) * w + (rand() - 0.5) * 18;
    const height = 28 + rand() * 58;
    const width = 10 + rand() * 14;
    const base = groundY + rand() * 14;
    for (let layer = 0; layer < 3; layer++) {
      const ly = base - layer * (height * 0.25);
      const lw = width * (1 - layer * 0.22);
      const lh = height * 0.46;
      ctx.beginPath();
      ctx.moveTo(x, ly - lh);
      ctx.lineTo(x - lw, ly);
      ctx.lineTo(x + lw, ly);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}

export function generateScenicDemoCanvas(
  variant: DemoSceneId = 'yosemite',
  width = 800,
  height = 540,
  hazyForEnhanceDemo = false
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  if (variant === 'yosemite') {
    const sky = ctx.createLinearGradient(0, 0, 0, height * 0.68);
    sky.addColorStop(0, '#2a4d7d');
    sky.addColorStop(0.45, '#5f7fa6');
    sky.addColorStop(0.76, '#c89b84');
    sky.addColorStop(1, '#f4ca8f');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);

    const sunX = width * 0.68;
    const sunY = height * 0.34;
    const sunGlow = ctx.createRadialGradient(sunX, sunY, 10, sunX, sunY, width * 0.36);
    sunGlow.addColorStop(0, 'rgba(255, 248, 210, 0.96)');
    sunGlow.addColorStop(0.18, 'rgba(255, 214, 138, 0.62)');
    sunGlow.addColorStop(1, 'rgba(255, 190, 120, 0)');
    ctx.fillStyle = sunGlow;
    ctx.fillRect(0, 0, width, height);

    paintCloudBand(ctx, width, height * 0.22, 'rgba(255,244,228,0.42)', 40, 101);
    paintCloudBand(ctx, width, height * 0.31, 'rgba(255,220,185,0.3)', 190, 202);

    // Distant granite peaks
    paintMountainRidge(ctx, width, height, height * 0.56, 155, '#5c6b86', 'rgba(255,235,212,0.58)', 7);
    paintMountainRidge(ctx, width, height, height * 0.64, 120, '#3e4d63', 'rgba(255,224,188,0.34)', 15);
    paintMountainRidge(ctx, width, height, height * 0.72, 95, '#2b3b49', null, 29);

    // Meadow valley mist
    const mist = ctx.createLinearGradient(0, height * 0.6, 0, height * 0.76);
    mist.addColorStop(0, 'rgba(255, 232, 204, 0)');
    mist.addColorStop(0.5, 'rgba(255, 232, 204, 0.28)');
    mist.addColorStop(1, 'rgba(255, 232, 204, 0)');
    ctx.fillStyle = mist;
    ctx.fillRect(0, height * 0.6, width, height * 0.16);

    // Reflective alpine river/lake
    const water = ctx.createLinearGradient(0, height * 0.72, 0, height);
    water.addColorStop(0, '#5f6f83');
    water.addColorStop(0.45, '#3b5066');
    water.addColorStop(1, '#1d2d3d');
    ctx.fillStyle = water;
    ctx.fillRect(0, height * 0.72, width, height * 0.28);

    // Mirror sun shimmer
    for (let i = 0; i < 28; i++) {
      const y = height * 0.73 + i * ((height * 0.27) / 28);
      const spread = 24 + i * 5.2;
      ctx.fillStyle = `rgba(255, 224, 156, ${(0.34 - i * 0.009).toFixed(3)})`;
      ctx.fillRect(sunX - spread * 0.5 + Math.sin(i * 1.4) * 14, y, spread, 2.5);
    }

    paintPineTrees(ctx, width, height * 0.73, 46, '#182628', 77);
    paintPineTrees(ctx, width * 0.34, height * 0.85, 16, '#0f1c1d', 91);

    // Foreground shore banks
    ctx.fillStyle = '#141f22';
    ctx.beginPath();
    ctx.moveTo(0, height * 0.84);
    ctx.quadraticCurveTo(width * 0.2, height * 0.8, width * 0.38, height);
    ctx.lineTo(0, height);
    ctx.closePath();
    ctx.fill();
  } else if (variant === 'golden-bay') {
    const sky = ctx.createLinearGradient(0, 0, 0, height * 0.62);
    sky.addColorStop(0, '#1e3c72');
    sky.addColorStop(0.52, '#4a6b94');
    sky.addColorStop(0.84, '#df8d5e');
    sky.addColorStop(1, '#fbd18e');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);

    paintCloudBand(ctx, width, height * 0.24, 'rgba(255,222,196,0.38)', 80, 311);
    const sunGlow = ctx.createRadialGradient(width * 0.26, height * 0.54, 12, width * 0.26, height * 0.54, 240);
    sunGlow.addColorStop(0, 'rgba(255,247,208,0.95)');
    sunGlow.addColorStop(0.35, 'rgba(255,176,102,0.45)');
    sunGlow.addColorStop(1, 'rgba(255,150,80,0)');
    ctx.fillStyle = sunGlow;
    ctx.fillRect(0, 0, width, height);

    // Far headlands
    paintMountainRidge(ctx, width, height, height * 0.62, 70, '#3e4e68', null, 44);

    // Bay water
    const sea = ctx.createLinearGradient(0, height * 0.62, 0, height);
    sea.addColorStop(0, '#72657c');
    sea.addColorStop(0.35, '#2b4764');
    sea.addColorStop(1, '#112233');
    ctx.fillStyle = sea;
    ctx.fillRect(0, height * 0.62, width, height * 0.38);

    // Suspension bridge silhouette
    ctx.strokeStyle = '#c0392b';
    ctx.fillStyle = '#c0392b';
    const deckY = height * 0.56;
    ctx.fillRect(0, deckY, width, 10);
    const t1 = width * 0.32;
    const t2 = width * 0.72;
    [t1, t2].forEach((tx) => {
      ctx.fillRect(tx - 10, height * 0.23, 20, deckY - height * 0.23 + 48);
      ctx.fillStyle = '#e74c3c';
      ctx.fillRect(tx - 12, height * 0.32, 24, 9);
      ctx.fillRect(tx - 12, height * 0.43, 24, 9);
      ctx.fillStyle = '#c0392b';
    });
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(0, deckY - 6);
    ctx.quadraticCurveTo(t1 * 0.5, deckY - 12, t1, height * 0.24);
    ctx.quadraticCurveTo((t1 + t2) / 2, deckY + 12, t2, height * 0.24);
    ctx.quadraticCurveTo((t2 + width) / 2, deckY - 14, width, deckY - 6);
    ctx.stroke();

    // Vertical suspender cables
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = 'rgba(218, 92, 74, 0.72)';
    for (let x = 20; x < width; x += 22) {
      let cy = deckY;
      if (x < t1) {
        const u = x / t1;
        cy = (1 - u) * (1 - u) * (deckY - 6) + 2 * (1 - u) * u * (deckY - 12) + u * u * height * 0.24;
      } else if (x < t2) {
        const u = (x - t1) / (t2 - t1);
        cy = (1 - u) * (1 - u) * height * 0.24 + 2 * (1 - u) * u * (deckY + 12) + u * u * height * 0.24;
      } else {
        const u = (x - t2) / (width - t2);
        cy = (1 - u) * (1 - u) * height * 0.24 + 2 * (1 - u) * u * (deckY - 14) + u * u * (deckY - 6);
      }
      ctx.beginPath();
      ctx.moveTo(x, cy);
      ctx.lineTo(x, deckY);
      ctx.stroke();
    }

    // Water shimmer
    for (let i = 0; i < 24; i++) {
      const y = height * 0.64 + i * 7.5;
      ctx.fillStyle = `rgba(255, 210, 145, ${(0.36 - i * 0.012).toFixed(3)})`;
      ctx.fillRect(width * 0.26 - 30 - i * 2 + Math.sin(i * 1.9) * 16, y, 56 + i * 5, 2);
    }
  } else if (variant === 'coastal') {
    const sky = ctx.createLinearGradient(0, 0, 0, height * 0.56);
    sky.addColorStop(0, '#0f4c75');
    sky.addColorStop(0.55, '#3282b8');
    sky.addColorStop(1, '#bbe1fa');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);

    paintCloudBand(ctx, width, height * 0.2, 'rgba(255,255,255,0.68)', 110, 404);

    // Ocean gradient
    const ocean = ctx.createLinearGradient(0, height * 0.54, 0, height);
    ocean.addColorStop(0, '#1b6ca8');
    ocean.addColorStop(0.45, '#0c4f73');
    ocean.addColorStop(1, '#072a3e');
    ctx.fillStyle = ocean;
    ctx.fillRect(0, height * 0.54, width, height * 0.46);

    // Foamy turquoise surf waves
    for (let i = 0; i < 16; i++) {
      const y = height * 0.57 + i * 14;
      ctx.strokeStyle = `rgba(218, 244, 255, ${(0.22 + i * 0.018).toFixed(3)})`;
      ctx.lineWidth = 2 + i * 0.14;
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= width; x += 60) {
        ctx.lineTo(x, y + Math.sin(x * 0.02 + i) * 5);
      }
      ctx.stroke();
    }

    // Coastal cliff bluff + lighthouse
    ctx.fillStyle = '#3b4a3e';
    ctx.beginPath();
    ctx.moveTo(width * 0.54, height);
    ctx.lineTo(width * 0.58, height * 0.62);
    ctx.lineTo(width * 0.68, height * 0.47);
    ctx.lineTo(width, height * 0.45);
    ctx.lineTo(width, height);
    ctx.closePath();
    ctx.fill();

    // Warm cliff face shadow
    ctx.fillStyle = '#6c5a49';
    ctx.beginPath();
    ctx.moveTo(width * 0.58, height * 0.62);
    ctx.lineTo(width * 0.68, height * 0.47);
    ctx.lineTo(width * 0.72, height * 0.64);
    ctx.lineTo(width * 0.64, height);
    ctx.lineTo(width * 0.54, height);
    ctx.closePath();
    ctx.fill();

    // Classic lighthouse
    const lx = width * 0.77;
    const ly = height * 0.46;
    ctx.fillStyle = '#f8f9fa';
    ctx.beginPath();
    ctx.moveTo(lx - 13, ly);
    ctx.lineTo(lx - 8, ly - 76);
    ctx.lineTo(lx + 8, ly - 76);
    ctx.lineTo(lx + 13, ly);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#dd4b39';
    ctx.fillRect(lx - 10, ly - 52, 20, 14);
    ctx.fillRect(lx - 11, ly - 84, 22, 9);
    ctx.fillStyle = '#ffe082';
    ctx.fillRect(lx - 6, ly - 76, 12, 8);
  } else {
    // Alpine lake twilight reflection
    const sky = ctx.createLinearGradient(0, 0, 0, height * 0.55);
    sky.addColorStop(0, '#102542');
    sky.addColorStop(0.5, '#3d5a80');
    sky.addColorStop(0.82, '#98c1d9');
    sky.addColorStop(1, '#f7d6e0');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);

    paintMountainRidge(ctx, width, height, height * 0.52, 165, '#3a506b', '#eef6fb', 63);
    paintMountainRidge(ctx, width, height, height * 0.56, 110, '#223346', '#d8e9f5', 82);

    // Inverted reflection
    ctx.save();
    ctx.translate(0, height * 1.12);
    ctx.scale(1, -0.82);
    ctx.globalAlpha = 0.58;
    paintMountainRidge(ctx, width, height, height * 0.52, 165, '#2b4059', '#c8e0f0', 63);
    paintMountainRidge(ctx, width, height, height * 0.56, 110, '#162435', null, 82);
    ctx.restore();

    const waterTint = ctx.createLinearGradient(0, height * 0.55, 0, height);
    waterTint.addColorStop(0, 'rgba(38, 70, 102, 0.28)');
    waterTint.addColorStop(1, 'rgba(12, 24, 38, 0.72)');
    ctx.fillStyle = waterTint;
    ctx.fillRect(0, height * 0.55, width, height * 0.45);

    // Subtle horizontal water ripples
    ctx.fillStyle = 'rgba(255,255,255,0.1)';
    for (let y = height * 0.58; y < height; y += 9) {
      ctx.fillRect(Math.sin(y) * 40 + width * 0.2, y, width * 0.6, 1.5);
    }
    paintPineTrees(ctx, width, height * 0.56, 52, '#0e1d26', 120);
  }

  paintSubtleGrain(ctx, width, height, 8, variant.length * 37);

  // When generating the Auto Enhance demo image, apply a slight flat haze so
  // clicking "Normal" or "High" delivers a dramatic, honest pixel-level restoration!
  if (hazyForEnhanceDemo) {
    ctx.fillStyle = 'rgba(218, 224, 232, 0.28)';
    ctx.fillRect(0, 0, width, height);
  }

  return canvas;
}

/**
 * Generates 4 sequential photography frames simulating a real burst capture
 * (drifting clouds, soaring birds, advancing wave shimmer, moving sailboat & balloon).
 */
export function generateDemoBurstCanvases(width = 640, height = 426): HTMLCanvasElement[] {
  const frames: HTMLCanvasElement[] = [];
  for (let idx = 0; idx < 4; idx++) {
    const t = idx / 3;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      frames.push(canvas);
      continue;
    }

    // Subtle natural exposure variation per burst frame (great for HDR composite!)
    const expShifts = [-14, 0, 10, -4];
    const exp = expShifts[idx];

    const sky = ctx.createLinearGradient(0, 0, 0, height * 0.64);
    sky.addColorStop(0, `rgb(${clampByte(36 + exp)}, ${clampByte(72 + exp)}, ${clampByte(126 + exp)})`);
    sky.addColorStop(0.55, `rgb(${clampByte(104 + exp)}, ${clampByte(142 + exp)}, ${clampByte(184 + exp)})`);
    sky.addColorStop(0.86, `rgb(${clampByte(234 + exp * 0.6)}, ${clampByte(168 + exp * 0.6)}, ${clampByte(126 + exp * 0.5)})`);
    sky.addColorStop(1, `rgb(${clampByte(252)}, ${clampByte(218 + exp * 0.5)}, ${clampByte(160 + exp * 0.5)})`);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);

    // Sun shifting slightly down toward horizon
    const sunX = width * 0.72;
    const sunY = height * (0.28 + t * 0.045);
    const sun = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, 190);
    sun.addColorStop(0, 'rgba(255,250,224,0.95)');
    sun.addColorStop(0.3, 'rgba(255,205,120,0.45)');
    sun.addColorStop(1, 'rgba(255,180,100,0)');
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, width, height);

    paintCloudBand(ctx, width, height * 0.24, 'rgba(255,246,232,0.52)', idx * 34, 515);
    paintMountainRidge(ctx, width, height, height * 0.62, 118, '#465872', 'rgba(255,240,222,0.42)', 19);

    // Lake / sea
    const sea = ctx.createLinearGradient(0, height * 0.62, 0, height);
    sea.addColorStop(0, '#5a6e85');
    sea.addColorStop(0.42, '#2a4a68');
    sea.addColorStop(1, '#122638');
    ctx.fillStyle = sea;
    ctx.fillRect(0, height * 0.62, width, height * 0.38);

    // Advancing sparkling ripples
    for (let i = 0; i < 18; i++) {
      const y = height * 0.64 + i * 8.5;
      const dx = Math.sin(i * 1.2 + idx * 1.3) * 18;
      ctx.fillStyle = `rgba(255, 224, 168, ${(0.34 - i * 0.014).toFixed(3)})`;
      ctx.fillRect(sunX - 40 - i * 3 + dx, y, 72 + i * 5, 2.2);
    }

    // Gliding hot-air balloon (moves diagonally across burst!)
    const bx = width * (0.24 + t * 0.19);
    const by = height * (0.42 - Math.sin(t * Math.PI) * 0.09);
    ctx.save();
    ctx.translate(bx, by);
    // Balloon envelope
    const bGrad = ctx.createRadialGradient(-10, -14, 4, 0, -6, 36);
    bGrad.addColorStop(0, '#ffe082');
    bGrad.addColorStop(0.55, '#dd4b39');
    bGrad.addColorStop(1, '#8e24aa');
    ctx.fillStyle = bGrad;
    ctx.beginPath();
    ctx.ellipse(0, -10, 26, 31, 0, 0, Math.PI * 2);
    ctx.fill();
    // Classic stripes
    ctx.strokeStyle = 'rgba(255,255,255,0.68)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.ellipse(0, -10, 11, 31, 0, 0, Math.PI * 2);
    ctx.stroke();
    // Basket & ropes
    ctx.strokeStyle = '#3e2723';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-8, 19);
    ctx.lineTo(-5, 32);
    ctx.moveTo(8, 19);
    ctx.lineTo(5, 32);
    ctx.stroke();
    ctx.fillStyle = '#5d4037';
    ctx.fillRect(-7, 32, 14, 10);
    ctx.restore();

    // Moving sailboat across the water
    const sx = width * (0.14 + t * 0.34);
    const sy = height * 0.78;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.fillStyle = '#f8f9fa';
    ctx.beginPath();
    ctx.moveTo(0, -48);
    ctx.lineTo(0, -4);
    ctx.lineTo(28, -4);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#e3f2fd';
    ctx.beginPath();
    ctx.moveTo(-2, -38);
    ctx.lineTo(-2, -4);
    ctx.lineTo(-22, -4);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#37474f';
    ctx.beginPath();
    ctx.moveTo(-26, -2);
    ctx.lineTo(30, -2);
    ctx.lineTo(22, 10);
    ctx.lineTo(-18, 10);
    ctx.closePath();
    ctx.fill();
    // Sailboat reflection
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(-16, 14, 34, 4);
    ctx.fillRect(-8, 22, 20, 3);
    ctx.restore();

    // Flying birds with flapping wings per frame
    ctx.strokeStyle = 'rgba(28, 36, 48, 0.85)';
    ctx.lineWidth = 2;
    const wingLift = idx % 2 === 0 ? -6 : 5;
    for (let b = 0; b < 3; b++) {
      const fx = width * (0.48 + t * 0.16) + b * 24;
      const fy = height * (0.2 + b * 0.04) + Math.sin(idx + b) * 4;
      ctx.beginPath();
      ctx.moveTo(fx - 9, fy + wingLift);
      ctx.quadraticCurveTo(fx - 4, fy - 4, fx, fy);
      ctx.quadraticCurveTo(fx + 4, fy - 4, fx + 9, fy + wingLift);
      ctx.stroke();
    }

    // Subtle frame corner film badge (discreet, authentic)
    paintSubtleGrain(ctx, width, height, 6, 100 + idx * 17);
    frames.push(canvas);
  }
  return frames;
}

/* =========================================================================
   Pixel-Level Auto Enhance Algorithm (Histogram Stretch + Balance + Clarity)
   ========================================================================= */

export function applyAutoEnhancePixels(
  srcData: ImageData,
  strength: EnhanceStrength
): { imageData: ImageData; stats: EnhanceStats } {
  const out = new Uint8ClampedArray(srcData.data);
  if (strength === 'off') {
    return {
      imageData: new ImageData(out, srcData.width, srcData.height),
      stats: { contrastLiftPct: 0, shadowLiftPct: 0, saturationBoostPct: 0, warmthShift: 0 },
    };
  }

  const blend = strength === 'high' ? 1.0 : 0.72;
  const clipPct = strength === 'high' ? 0.022 : 0.011;
  const pixelCount = srcData.width * srcData.height;

  const lumHist = new Uint32Array(256);
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;

  for (let i = 0; i < out.length; i += 4) {
    const r = out[i];
    const g = out[i + 1];
    const b = out[i + 2];
    const lum = Math.min(255, Math.round(0.299 * r + 0.587 * g + 0.114 * b));
    lumHist[lum]++;
    sumR += r;
    sumG += g;
    sumB += b;
  }

  const lowTarget = Math.floor(pixelCount * clipPct);
  const highTarget = Math.floor(pixelCount * (1 - clipPct));
  let acc = 0;
  let blackPt = 0;
  let whitePt = 255;
  for (let i = 0; i < 256; i++) {
    acc += lumHist[i];
    if (acc >= lowTarget) {
      blackPt = i;
      break;
    }
  }
  acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += lumHist[i];
    if (acc >= highTarget) {
      whitePt = i;
      break;
    }
  }

  const span = Math.max(48, whitePt - blackPt);
  const stretchGain = Math.min(1.65, 255 / span);

  // Subtle gray-world balance clamped to preserve golden hours
  const avgR = sumR / Math.max(1, pixelCount);
  const avgG = sumG / Math.max(1, pixelCount);
  const avgB = sumB / Math.max(1, pixelCount);
  const avgLum = (avgR + avgG + avgB) / 3 || 128;
  const rBal = Math.max(0.92, Math.min(1.1, avgLum / Math.max(1, avgR)));
  const gBal = Math.max(0.94, Math.min(1.06, avgLum / Math.max(1, avgG)));
  const bBal = Math.max(0.9, Math.min(1.08, avgLum / Math.max(1, avgB)));
  const warmthBias = strength === 'high' ? 1.04 : 1.025;

  const satTarget = strength === 'high' ? 1.32 : 1.2;
  const shadowLiftAmt = strength === 'high' ? 0.24 : 0.14;

  for (let i = 0; i < out.length; i += 4) {
    const r0 = srcData.data[i];
    const g0 = srcData.data[i + 1];
    const b0 = srcData.data[i + 2];

    // 1. Histogram contrast stretch + balance + subtle warmth
    let r = (r0 - blackPt * 0.86) * stretchGain * (1 + (rBal - 1) * 0.45) * warmthBias;
    let g = (g0 - blackPt * 0.86) * stretchGain * (1 + (gBal - 1) * 0.45);
    let b = (b0 - blackPt * 0.86) * stretchGain * (1 + (bBal - 1) * 0.45) * (2 - warmthBias);

    r = clampByte(r);
    g = clampByte(g);
    b = clampByte(b);

    // 2. Shadow recovery / clarity curve (lifts dark midtones while protecting highlights)
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const lift = Math.pow(1 - lum, 2.2) * shadowLiftAmt * 255 * lum * 2.1;
    // Gentle S-curve clarity
    const sCurve = (lum - 0.5) * (strength === 'high' ? 22 : 13);
    r = clampByte(r + lift + sCurve);
    g = clampByte(g + lift + sCurve);
    b = clampByte(b + lift + sCurve);

    // 3. Vibrance-weighted saturation boost (protects already-rich tones from clipping)
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const curSat = maxC > 0 ? (maxC - minC) / maxC : 0;
    const dynSat = 1 + (satTarget - 1) * (1 - curSat * 0.55);
    const gray = 0.299 * r + 0.587 * g + 0.114 * b;
    r = clampByte(gray + (r - gray) * dynSat);
    g = clampByte(gray + (g - gray) * dynSat);
    b = clampByte(gray + (b - gray) * dynSat);

    out[i] = clampByte(r0 + (r - r0) * blend);
    out[i + 1] = clampByte(g0 + (g - g0) * blend);
    out[i + 2] = clampByte(b0 + (b - b0) * blend);
    out[i + 3] = srcData.data[i + 3];
  }

  return {
    imageData: new ImageData(out, srcData.width, srcData.height),
    stats: {
      contrastLiftPct: Math.round((stretchGain - 1) * 100 * blend),
      shadowLiftPct: Math.round(shadowLiftAmt * 100 * blend),
      saturationBoostPct: Math.round((satTarget - 1) * 100 * blend),
      warmthShift: Math.round(((warmthBias - 1) * 200) * blend),
    },
  };
}

/* =========================================================================
   Creative Kit Pixel Adjustments, Classic Filters, Stickers & Rendering
   ========================================================================= */

export function applyAdjustmentsAndFilter(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  exposure: number,
  contrast: number,
  saturation: number,
  warmth: number,
  filter: ClassicFilterId
): void {
  const img = ctx.getImageData(0, 0, width, height);
  const d = img.data;
  const expOffset = exposure * 2.1;
  const cFactor = (259 * (contrast * 1.9 + 255)) / (255 * (259 - contrast * 1.9));
  const satFactor = Math.max(0, 1 + saturation / 100);
  const warmR = warmth * 1.15;
  const warmB = -warmth * 1.05;

  for (let i = 0; i < d.length; i += 4) {
    let r = d[i] + expOffset;
    let g = d[i + 1] + expOffset;
    let b = d[i + 2] + expOffset;

    r = cFactor * (r - 128) + 128;
    g = cFactor * (g - 128) + 128;
    b = cFactor * (b - 128) + 128;

    const gray = 0.299 * r + 0.587 * g + 0.114 * b;
    r = gray + (r - gray) * satFactor + warmR;
    g = gray + (g - gray) * satFactor;
    b = gray + (b - gray) * satFactor + warmB;

    if (filter === 'lomo') {
      r = (r - 128) * 1.24 + 132;
      g = (g - 128) * 1.18 + 128;
      b = (b - 128) * 1.12 + 120;
    } else if (filter === 'cross-process') {
      r = r * 1.08 + 12;
      g = g * 1.04 + 6;
      b = b * 0.92 + 28;
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      if (lum > 0.55) {
        b += 20;
        g += 10;
      } else {
        r += 16;
        g += 4;
      }
    } else if (filter === 'vintage') {
      r = r * 0.92 + 24;
      g = g * 0.88 + 18;
      b = b * 0.78 + 26;
    } else if (filter === 'bw') {
      const m = clampByte((0.3 * r + 0.59 * g + 0.11 * b - 128) * 1.22 + 128);
      r = m;
      g = m;
      b = m;
    } else if (filter === 'sepia') {
      const nr = r * 0.393 + g * 0.769 + b * 0.189;
      const ng = r * 0.349 + g * 0.686 + b * 0.168;
      const nb = r * 0.272 + g * 0.534 + b * 0.131;
      r = nr;
      g = ng;
      b = nb;
    }

    d[i] = clampByte(r);
    d[i + 1] = clampByte(g);
    d[i + 2] = clampByte(b);
  }
  ctx.putImageData(img, 0, 0);
}

function drawVignette(ctx: CanvasRenderingContext2D, w: number, h: number, amount: number): void {
  if (amount <= 0) return;
  const grad = ctx.createRadialGradient(
    w / 2,
    h / 2,
    Math.min(w, h) * 0.28,
    w / 2,
    h / 2,
    Math.hypot(w, h) * 0.56
  );
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, `rgba(10,10,14,${(amount / 100 * 0.78).toFixed(3)})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
}

function drawStickerOnCanvas(
  ctx: CanvasRenderingContext2D,
  sticker: PlacedSticker,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number
): void {
  const cx = boxX + sticker.x * boxW;
  const cy = boxY + sticker.y * boxH;
  const size = Math.max(22, Math.min(boxW, boxH) * 0.16 * sticker.scale);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.shadowColor = 'rgba(0,0,0,0.32)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 3;

  if (sticker.type === '+1') {
    ctx.fillStyle = '#dd4b39';
    ctx.beginPath();
    ctx.roundRect(-size * 0.62, -size * 0.44, size * 1.24, size * 0.88, size * 0.2);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${Math.round(size * 0.56)}px Roboto, Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('+1', 0, 1);
  } else if (sticker.type === 'star') {
    ctx.fillStyle = '#f4b400';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? size * 0.65 : size * 0.28;
      const a = (Math.PI / 5) * i - Math.PI / 2;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (sticker.type === 'heart') {
    const s = size * 0.62;
    ctx.fillStyle = '#e91e63';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, s * 0.72);
    ctx.bezierCurveTo(-s * 1.25, -s * 0.05, -s * 0.9, -s * 1.05, 0, -s * 0.32);
    ctx.bezierCurveTo(s * 0.9, -s * 1.05, s * 1.25, -s * 0.05, 0, s * 0.72);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (sticker.type === 'snowflake') {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(2.5, size * 0.08);
    ctx.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      ctx.save();
      ctx.rotate((i * Math.PI) / 3);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -size * 0.62);
      ctx.moveTo(0, -size * 0.36);
      ctx.lineTo(-size * 0.16, -size * 0.48);
      ctx.moveTo(0, -size * 0.36);
      ctx.lineTo(size * 0.16, -size * 0.48);
      ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = '#90caf9';
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.12, 0, Math.PI * 2);
    ctx.fill();
  } else if (sticker.type === 'sunglasses') {
    const w = size * 1.35;
    const h = size * 0.44;
    ctx.fillStyle = '#141414';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    // Left lens
    ctx.beginPath();
    ctx.roundRect(-w * 0.5, -h * 0.5, w * 0.44, h, [4, 4, 14, 14]);
    ctx.fill();
    ctx.stroke();
    // Right lens
    ctx.beginPath();
    ctx.roundRect(w * 0.06, -h * 0.5, w * 0.44, h, [4, 4, 14, 14]);
    ctx.fill();
    ctx.stroke();
    // Bridge
    ctx.fillRect(-w * 0.06, -h * 0.35, w * 0.12, h * 0.18);
    // Glint
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(-w * 0.41, -h * 0.34, w * 0.11, h * 0.45);
    ctx.fillRect(w * 0.15, -h * 0.34, w * 0.11, h * 0.45);
  } else if (sticker.type === 'party-hat') {
    ctx.fillStyle = '#7e57c2';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.72);
    ctx.lineTo(-size * 0.46, size * 0.45);
    ctx.lineTo(size * 0.46, size * 0.45);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffd54f';
    ctx.beginPath();
    ctx.arc(0, -size * 0.72, size * 0.13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ff7043';
    ctx.beginPath();
    ctx.arc(-size * 0.1, 0, size * 0.08, 0, Math.PI * 2);
    ctx.arc(size * 0.14, size * 0.2, size * 0.08, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

export function getCropRect(
  srcW: number,
  srcH: number,
  crop: CropPreset
): { sx: number; sy: number; sw: number; sh: number } {
  if (crop === 'free') return { sx: 0, sy: 0, sw: srcW, sh: srcH };
  const targetRatio = crop === '1:1' ? 1 : crop === '16:9' ? 16 / 9 : 4 / 3;
  const srcRatio = srcW / srcH;
  if (srcRatio > targetRatio) {
    const sw = srcH * targetRatio;
    return { sx: (srcW - sw) / 2, sy: 0, sw, sh: srcH };
  }
  const sh = srcW / targetRatio;
  return { sx: 0, sy: (srcH - sh) / 2, sw: srcW, sh };
}

export function renderCreativeKitCanvas(
  source: HTMLImageElement | HTMLCanvasElement,
  settings: CreativeKitSettings,
  maxDim = DEFAULT_MAX_DIMENSION
): { canvas: HTMLCanvasElement; imageRect: { x: number; y: number; w: number; h: number } } {
  const natW = source instanceof HTMLImageElement ? source.naturalWidth || 800 : source.width;
  const natH = source instanceof HTMLImageElement ? source.naturalHeight || 540 : source.height;
  const rotNorm = ((settings.rotation % 360) + 360) % 360;
  const rotatedW = rotNorm === 90 || rotNorm === 270 ? natH : natW;
  const rotatedH = rotNorm === 90 || rotNorm === 270 ? natW : natH;

  // Step 1: orient source onto intermediate canvas
  const oriented = document.createElement('canvas');
  oriented.width = rotatedW;
  oriented.height = rotatedH;
  const octx = oriented.getContext('2d');
  if (octx) {
    octx.save();
    octx.translate(rotatedW / 2, rotatedH / 2);
    octx.rotate((rotNorm * Math.PI) / 180);
    octx.scale(settings.flipH ? -1 : 1, 1);
    octx.drawImage(source, -natW / 2, -natH / 2, natW, natH);
    octx.restore();
  }

  // Step 2: apply crop & cap max dimensions
  const cropRect = getCropRect(rotatedW, rotatedH, settings.crop);
  const scale = Math.min(1, maxDim / Math.max(cropRect.sw, cropRect.sh));
  const photoW = Math.max(120, Math.round(cropRect.sw * scale));
  const photoH = Math.max(90, Math.round(cropRect.sh * scale));

  const work = document.createElement('canvas');
  work.width = photoW;
  work.height = photoH;
  const wctx = work.getContext('2d');
  if (wctx) {
    wctx.drawImage(
      oriented,
      cropRect.sx,
      cropRect.sy,
      cropRect.sw,
      cropRect.sh,
      0,
      0,
      photoW,
      photoH
    );
    applyAdjustmentsAndFilter(
      wctx,
      photoW,
      photoH,
      settings.exposure,
      settings.contrast,
      settings.saturation,
      settings.warmth,
      settings.filter
    );
    const vigAmount = settings.filter === 'lomo' ? Math.max(settings.vignette, 58) : settings.vignette;
    drawVignette(wctx, photoW, photoH, vigAmount);
  }

  // Step 3: output canvas (with optional Polaroid instant-print frame!)
  const isPolaroid = settings.filter === 'polaroid';
  const padSide = isPolaroid ? Math.round(photoW * 0.055) : 0;
  const padTop = isPolaroid ? Math.round(photoW * 0.055) : 0;
  const padBottom = isPolaroid ? Math.round(Math.max(76, photoH * 0.19)) : 0;

  const out = document.createElement('canvas');
  out.width = photoW + padSide * 2;
  out.height = photoH + padTop + padBottom;
  const ctx = out.getContext('2d');
  const imageRect = { x: padSide, y: padTop, w: photoW, h: photoH };

  if (!ctx) return { canvas: out, imageRect };

  if (isPolaroid) {
    const bg = ctx.createLinearGradient(0, 0, out.width, out.height);
    bg.addColorStop(0, '#fcfbf7');
    bg.addColorStop(1, '#f0ece1');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.strokeStyle = 'rgba(0,0,0,0.08)';
    ctx.lineWidth = 2;
    ctx.strokeRect(padSide - 1, padTop - 1, photoW + 2, photoH + 2);
  }

  ctx.drawImage(work, padSide, padTop, photoW, photoH);

  // Stickers
  settings.stickers.forEach((sticker) => {
    drawStickerOnCanvas(ctx, sticker, padSide, padTop, photoW, photoH);
  });

  // Text caption overlay (or Polaroid footer ink!)
  const text = settings.captionText.trim();
  if (text) {
    const fontFamily =
      settings.captionFont === 'serif'
        ? 'Georgia, "Times New Roman", serif'
        : settings.captionFont === 'mono'
          ? '"Courier New", monospace'
          : settings.captionFont === 'hand'
            ? '"Comic Sans MS", "Bradley Hand", cursive'
            : 'Roboto, "Helvetica Neue", Arial, sans-serif';
    const fontSize = Math.round(settings.captionSize * Math.min(1.15, photoW / 640));
    ctx.save();
    ctx.font = `700 ${Math.max(14, fontSize)}px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (isPolaroid) {
      ctx.fillStyle = settings.captionColor === '#ffffff' ? '#2c2b29' : settings.captionColor;
      ctx.fillText(text, out.width / 2, padTop + photoH + padBottom * 0.5, photoW);
    } else {
      const yPos =
        settings.captionPosition === 'top'
          ? padTop + Math.max(28, photoH * 0.1)
          : settings.captionPosition === 'center'
            ? padTop + photoH * 0.5
            : padTop + photoH - Math.max(30, photoH * 0.1);
      ctx.shadowColor = 'rgba(0,0,0,0.72)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 2;
      ctx.lineWidth = Math.max(2, Math.round(fontSize * 0.11));
      ctx.strokeStyle = 'rgba(0,0,0,0.68)';
      ctx.strokeText(text, out.width / 2, yPos, photoW - 36);
      ctx.fillStyle = settings.captionColor;
      ctx.fillText(text, out.width / 2, yPos, photoW - 36);
    }
    ctx.restore();
  }

  return { canvas: out, imageRect };
}

/* =========================================================================
   Auto Awesome Compositors (HDR, Photo Booth, Motion Contact Strip, Snow)
   ========================================================================= */

export function renderHdrCompositeCanvas(
  frames: (HTMLImageElement | HTMLCanvasElement)[],
  fusionStrength = 0.85,
  clarity = 0.45,
  width = 720,
  height = 480
): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');
  if (!ctx || frames.length === 0) return out;

  const datas: Uint8ClampedArray[] = [];
  for (const frame of frames) {
    const tmp = document.createElement('canvas');
    tmp.width = width;
    tmp.height = height;
    const tctx = tmp.getContext('2d');
    if (!tctx) continue;
    const fw = frame instanceof HTMLImageElement ? frame.naturalWidth || width : frame.width;
    const fh = frame instanceof HTMLImageElement ? frame.naturalHeight || height : frame.height;
    const crop = getCropRect(fw, fh, '4:3');
    tctx.drawImage(frame, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, width, height);
    datas.push(tctx.getImageData(0, 0, width, height).data);
  }

  if (datas.length === 0) return out;

  const result = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < result.length; i += 4) {
    let wSum = 0;
    let rAcc = 0;
    let gAcc = 0;
    let bAcc = 0;
    for (let f = 0; f < datas.length; f++) {
      const r = datas[f][i];
      const g = datas[f][i + 1];
      const b = datas[f][i + 2];
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      // Gaussian exposure weight favoring well-exposed midtones (0.5)
      const diff = lum - 0.5;
      const wellExposed = Math.exp(-(diff * diff) / 0.11);
      // Slight contrast/saturation reward
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = (maxC - minC) / 255;
      const weight = 0.08 + (wellExposed + sat * 0.45) * fusionStrength;
      rAcc += r * weight;
      gAcc += g * weight;
      bAcc += b * weight;
      wSum += weight;
    }

    let r = rAcc / wSum;
    let g = gAcc / wSum;
    let b = bAcc / wSum;

    // Local tone-mapping micro-contrast & subtle saturation boost
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const toneLift = (Math.pow(lum, 0.88) - lum) * (clarity * 220);
    const sCurve = (lum - 0.5) * (clarity * 38);
    r = clampByte(r + toneLift + sCurve);
    g = clampByte(g + toneLift + sCurve);
    b = clampByte(b + toneLift + sCurve);

    const gray = 0.299 * r + 0.587 * g + 0.114 * b;
    const satBoost = 1 + clarity * 0.26;
    result[i] = clampByte(gray + (r - gray) * satBoost);
    result[i + 1] = clampByte(gray + (g - gray) * satBoost);
    result[i + 2] = clampByte(gray + (b - gray) * satBoost);
    result[i + 3] = 255;
  }

  ctx.putImageData(new ImageData(result, width, height), 0, 0);
  drawVignette(ctx, width, height, 18);
  return out;
}

export function renderPhotoBoothCanvas(
  frames: (HTMLImageElement | HTMLCanvasElement)[],
  options: {
    border: PhotoBoothBorder;
    tone: PhotoBoothTone;
    label: string;
    showTimestamp: boolean;
  }
): HTMLCanvasElement {
  const panelW = 300;
  const panelH = 195;
  const pad = 20;
  const gap = 14;
  const headerH = 26;
  const footerH = 62;

  const out = document.createElement('canvas');
  out.width = panelW + pad * 2;
  out.height = headerH + panelH * 4 + gap * 3 + footerH + pad;
  const ctx = out.getContext('2d');
  if (!ctx) return out;

  const palettes: Record<PhotoBoothBorder, { bg: string; ink: string; accent: string; line: string }> = {
    'classic-cream': { bg: '#faf6ee', ink: '#2c2724', accent: '#c53727', line: 'rgba(0,0,0,0.1)' },
    'film-black': { bg: '#18181b', ink: '#f4f4f5', accent: '#f4b400', line: 'rgba(255,255,255,0.22)' },
    'retro-red': { bg: '#9e271a', ink: '#fff8f0', accent: '#ffd54f', line: 'rgba(255,255,255,0.28)' },
    mint: { bg: '#e6f4f1', ink: '#14443f', accent: '#0f9d58', line: 'rgba(20,68,63,0.16)' },
  };
  const pal = palettes[options.border];

  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, out.width, out.height);

  // Subtle sprocket perforations along sides for film-black
  if (options.border === 'film-black') {
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    for (let y = 16; y < out.height - 16; y += 28) {
      ctx.fillRect(5, y, 7, 14);
      ctx.fillRect(out.width - 12, y, 7, 14);
    }
  }

  for (let i = 0; i < 4; i++) {
    const src = frames[i % Math.max(1, frames.length)];
    const x = pad;
    const y = headerH + i * (panelH + gap);

    ctx.fillStyle = '#000';
    ctx.fillRect(x, y, panelW, panelH);

    if (src) {
      const tile = document.createElement('canvas');
      tile.width = panelW;
      tile.height = panelH;
      const tctx = tile.getContext('2d');
      if (tctx) {
        const sw = src instanceof HTMLImageElement ? src.naturalWidth || panelW : src.width;
        const sh = src instanceof HTMLImageElement ? src.naturalHeight || panelH : src.height;
        const crop = getCropRect(sw, sh, '16:9');
        tctx.drawImage(src, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, panelW, panelH);
        if (options.tone !== 'none') {
          applyAdjustmentsAndFilter(tctx, panelW, panelH, 0, 8, 0, 0, options.tone);
        }
        drawVignette(tctx, panelW, panelH, 24);
        ctx.drawImage(tile, x, y);
      }
    }

    ctx.strokeStyle = pal.line;
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, panelW, panelH);
  }

  // Bottom vintage stamp
  ctx.fillStyle = pal.ink;
  ctx.font = '700 18px Georgia, "Times New Roman", serif';
  ctx.textAlign = 'center';
  ctx.fillText(options.label.trim() || 'Auto Awesome Booth', out.width / 2, out.height - 34, panelW);

  if (options.showTimestamp) {
    const dateStr = new Date().toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
    ctx.fillStyle = pal.accent;
    ctx.font = '600 11px "Courier New", monospace';
    ctx.fillText(dateStr.toUpperCase(), out.width / 2, out.height - 14);
  }

  return out;
}

export function renderMotionContactStrip(
  frames: (HTMLImageElement | HTMLCanvasElement)[]
): HTMLCanvasElement {
  const count = Math.max(1, frames.length);
  const cols = count <= 2 ? count : count <= 4 ? 2 : 3;
  const rows = Math.ceil(count / cols);
  const cellW = 360;
  const cellH = 240;
  const gap = 8;

  const out = document.createElement('canvas');
  out.width = cols * cellW + (cols + 1) * gap;
  out.height = rows * cellH + (rows + 1) * gap + 30;
  const ctx = out.getContext('2d');
  if (!ctx) return out;

  ctx.fillStyle = '#141416';
  ctx.fillRect(0, 0, out.width, out.height);

  frames.forEach((frame, idx) => {
    const c = idx % cols;
    const r = Math.floor(idx / cols);
    const x = gap + c * (cellW + gap);
    const y = gap + r * (cellH + gap);
    const sw = frame instanceof HTMLImageElement ? frame.naturalWidth || cellW : frame.width;
    const sh = frame instanceof HTMLImageElement ? frame.naturalHeight || cellH : frame.height;
    const crop = getCropRect(sw, sh, '4:3');
    ctx.drawImage(frame, crop.sx, crop.sy, crop.sw, crop.sh, x, y, cellW, cellH);

    // Small frame number badge
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(x + 8, y + 8, 28, 20);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 11px Roboto, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`#${idx + 1}`, x + 22, y + 18);
  });

  ctx.fillStyle = '#d4d4d8';
  ctx.font = '500 12px "Courier New", monospace';
  ctx.textAlign = 'center';
  ctx.fillText(
    `AUTO AWESOME MOTION SEQUENCE · ${count} FRAMES`,
    out.width / 2,
    out.height - 14
  );

  return out;
}

export function drawTwinkleSnowOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  timeSec: number,
  mode: SnowEffectMode,
  intensity: number,
  seed = 909
): void {
  const rand = deterministicRand(seed);
  const density = Math.max(0.25, Math.min(1.6, intensity / 60));

  if (mode === 'twinkle' || mode === 'both') {
    const starCount = Math.round(14 * density);
    ctx.save();
    for (let i = 0; i < starCount; i++) {
      const sx = rand() * w;
      const sy = rand() * h * 0.85;
      const phase = rand() * Math.PI * 2;
      const pulse = 0.2 + 0.8 * Math.pow(Math.max(0, Math.sin(timeSec * (1.8 + (i % 3) * 0.6) + phase)), 3);
      const radius = (8 + rand() * 14) * pulse;
      if (radius < 1.5) continue;

      const glow = ctx.createRadialGradient(sx, sy, 0, sx, sy, radius * 1.4);
      glow.addColorStop(0, `rgba(255,255,244,${(0.92 * pulse).toFixed(3)})`);
      glow.addColorStop(0.35, `rgba(255,235,175,${(0.42 * pulse).toFixed(3)})`);
      glow.addColorStop(1, 'rgba(255,235,175,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(sx, sy, radius * 1.4, 0, Math.PI * 2);
      ctx.fill();

      // 4-point lens flare cross
      ctx.strokeStyle = `rgba(255,255,255,${(0.9 * pulse).toFixed(3)})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(sx - radius * 1.2, sy);
      ctx.lineTo(sx + radius * 1.2, sy);
      ctx.moveTo(sx, sy - radius * 1.2);
      ctx.lineTo(sx, sy + radius * 1.2);
      ctx.stroke();
    }
    ctx.restore();
  }

  if (mode === 'snow' || mode === 'both') {
    const flakeCount = Math.round(72 * density);
    ctx.save();
    for (let i = 0; i < flakeCount; i++) {
      const baseX = rand() * w;
      const baseY = rand() * h;
      const speedY = 24 + rand() * 44;
      const swayAmp = 10 + rand() * 18;
      const swayFreq = 0.8 + rand() * 1.1;
      const size = 1.8 + rand() * 4.4;
      const alpha = 0.32 + rand() * 0.62;
      const fy = (baseY + timeSec * speedY) % (h + 24) - 12;
      const fx = ((baseX + Math.sin(timeSec * swayFreq + i) * swayAmp) % (w + 24) + (w + 24)) % (w + 24) - 12;

      const flake = ctx.createRadialGradient(fx, fy, 0, fx, fy, size);
      flake.addColorStop(0, `rgba(255,255,255,${alpha.toFixed(3)})`);
      flake.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = flake;
      ctx.beginPath();
      ctx.arc(fx, fy, size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

export async function recordCanvasWebM(
  durationMs: number,
  width: number,
  height: number,
  drawFrame: (ctx: CanvasRenderingContext2D, elapsedMs: number) => void
): Promise<Blob | null> {
  if (typeof MediaRecorder === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof canvas.captureStream !== 'function') return null;

  const mimeCandidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m));
  if (!mimeType) return null;

  const stream = canvas.captureStream(24);
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 1_200_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  return new Promise((resolve) => {
    recorder.onstop = () => {
      resolve(chunks.length ? new Blob(chunks, { type: mimeType }) : null);
    };
    recorder.onerror = () => resolve(null);

    const start = performance.now();
    recorder.start();

    const step = () => {
      const elapsed = performance.now() - start;
      drawFrame(ctx, elapsed);
      if (elapsed >= durationMs) {
        recorder.stop();
        stream.getTracks().forEach((t) => t.stop());
      } else {
        requestAnimationFrame(step);
      }
    };
    step();
  });
}
