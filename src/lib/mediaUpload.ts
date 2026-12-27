import { auth } from './firebase';

export const MAX_RAW_IMAGE_FILE_BYTES = 25 * 1024 * 1024; // 25 MB raw source photo
export const MAX_UPLOAD_BINARY_BYTES = 3.8 * 1024 * 1024; // 3.8 MB binary sent to /api/media/upload (server caps at 4.5 MB)
export const MAX_INLINE_DATA_URL_BYTES = 450_000; // Safe ceiling under firestore.rules 500,000 char cap
export const MAX_INLINE_BINARY_BYTES = 320 * 1024; // ~427 KB after base64 encoding
export const MAX_EXTERNAL_IMAGE_URL_LEN = 4096;
export const MEDIA_PATH_RE = /^\/api\/media\/[A-Za-z0-9_-]{16,64}$/;

const SUPPORTED_EXT_RE = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i;
const DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml)[;,]/i;

export interface PreparedImageResult {
  blob: Blob;
  mimeType: string;
  width: number;
  height: number;
  bytes: number;
  originalBytes: number;
  previewUrl: string;
}

export interface UploadedImageResult {
  url: string;
  bytes: number;
  mimeType: string;
  width?: number;
  height?: number;
  isInlineFallback: boolean;
}

export function isSupportedImageFile(file: File): boolean {
  if (!file) return false;
  if (file.type && file.type.startsWith('image/')) return true;
  if (!file.type && SUPPORTED_EXT_RE.test(file.name || '')) return true;
  return SUPPORTED_EXT_RE.test(file.name || '');
}

/**
 * Validates and normalizes an image URL so it satisfies both rendering safety
 * and firestore.rules `isValidImageUrl`.
 */
export function isFirestoreSafeImageUrl(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (MEDIA_PATH_RE.test(trimmed)) return trimmed;

  if (trimmed.startsWith('data:image/')) {
    if (trimmed.length <= 500_000 && DATA_IMAGE_RE.test(trimmed)) {
      return trimmed;
    }
    return null;
  }

  if (trimmed.startsWith('/')) {
    if (typeof window !== 'undefined' && !trimmed.startsWith('//')) {
      try {
        const abs = new URL(trimmed, window.location.origin).toString();
        if (abs.length <= MAX_EXTERNAL_IMAGE_URL_LEN) return abs;
      } catch {
        return null;
      }
    }
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      const normalized = parsed.toString();
      return normalized.length <= MAX_EXTERNAL_IMAGE_URL_LEN ? normalized : null;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Permissive display-time sanitizer (supports blob: previews, /api/media/*, data:image/*, and http(s)://).
 */
export function safeDisplayImageSrc(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (MEDIA_PATH_RE.test(trimmed)) return trimmed;
  if (trimmed.startsWith('blob:')) return trimmed;
  if (trimmed.startsWith('data:image/')) return trimmed;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mime, quality);
    } catch {
      resolve(null);
    }
  });
}

function releaseCanvas(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return;
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // Ignore cleanup errors
  }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not encode image data.'));
    };
    reader.onerror = () => reject(new Error('Could not read encoded image data.'));
    reader.readAsDataURL(blob);
  });
}

export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const resp = await fetch(dataUrl);
  return resp.blob();
}

/**
 * Decodes an image File or Blob with bounded dimensions so huge mobile camera
 * photos (12–48 MP) never allocate a giant full-resolution canvas or crash the tab.
 */
export async function drawImageBounded(
  source: File | Blob,
  maxEdge: number
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
  let bitmap: ImageBitmap | null = null;
  let objectUrl: string | null = null;

  try {
    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(source);
      } catch {
        bitmap = null;
      }
    }

    if (bitmap) {
      const natW = Math.max(1, bitmap.width);
      const natH = Math.max(1, bitmap.height);
      const scale = Math.min(1, maxEdge / Math.max(natW, natH));
      const targetW = Math.max(1, Math.round(natW * scale));
      const targetH = Math.max(1, Math.round(natH * scale));

      let drawSource: ImageBitmap = bitmap;
      if (scale < 1 && typeof createImageBitmap === 'function') {
        try {
          const resized = await createImageBitmap(source, {
            resizeWidth: targetW,
            resizeHeight: targetH,
            resizeQuality: 'high',
          });
          bitmap.close();
          bitmap = resized;
          drawSource = resized;
        } catch {
          // Fall back to drawing the decoded bitmap directly onto the bounded target canvas
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        releaseCanvas(canvas);
        throw new Error('Image processing is not available in this browser.');
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(drawSource, 0, 0, targetW, targetH);
      return { canvas, width: targetW, height: targetH };
    }

    // Fallback: HTMLImageElement directly onto bounded canvas (never full-size canvas)
    objectUrl = URL.createObjectURL(source);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image'));
      el.src = objectUrl!;
    });

    const natW = Math.max(1, img.naturalWidth || 800);
    const natH = Math.max(1, img.naturalHeight || 600);
    const scale = Math.min(1, maxEdge / Math.max(natW, natH));
    const targetW = Math.max(1, Math.round(natW * scale));
    const targetH = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      releaseCanvas(canvas);
      throw new Error('Image processing is not available in this browser.');
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetW, targetH);
    return { canvas, width: targetW, height: targetH };
  } catch (err) {
    const nameLower = (source instanceof File ? source.name : '').toLowerCase();
    const typeLower = (source.type || '').toLowerCase();
    if (
      typeLower.includes('heic') ||
      typeLower.includes('heif') ||
      nameLower.endsWith('.heic') ||
      nameLower.endsWith('.heif')
    ) {
      throw new Error(
        'HEIC/HEIF photos are not supported by this browser. Please export or select a JPEG, PNG, or WebP image.'
      );
    }
    if (err instanceof Error && err.message.includes('Image processing')) {
      throw err;
    }
    throw new Error('Could not decode the selected image. Try a JPEG, PNG, WebP, or GIF file.');
  } finally {
    if (bitmap) {
      try {
        bitmap.close();
      } catch {
        // Ignore close errors
      }
    }
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

async function encodeCanvasUnderBytes(
  sourceCanvas: HTMLCanvasElement,
  maxBinaryBytes: number
): Promise<{ blob: Blob; width: number; height: number }> {
  const mimes: ('image/webp' | 'image/jpeg')[] = ['image/webp', 'image/jpeg'];
  const qualities = [0.88, 0.8, 0.72, 0.62, 0.5, 0.38];

  let curW = Math.max(1, sourceCanvas.width);
  let curH = Math.max(1, sourceCanvas.height);
  let workCanvas: HTMLCanvasElement = sourceCanvas;
  let ownsWork = false;
  let smallestBlob: Blob | null = null;
  let smallestW = curW;
  let smallestH = curH;

  try {
    for (let pass = 0; pass < 6; pass++) {
      for (const mime of mimes) {
        for (const q of qualities) {
          const blob = await canvasToBlob(workCanvas, mime, q);
          if (!blob || blob.type !== mime) {
            // Browser fell back to PNG or unsupported format
            break;
          }
          if (!smallestBlob || blob.size < smallestBlob.size) {
            smallestBlob = blob;
            smallestW = curW;
            smallestH = curH;
          }
          if (blob.size <= maxBinaryBytes) {
            return { blob, width: curW, height: curH };
          }
        }
      }

      if (Math.max(curW, curH) <= 240) break;
      const nextW = Math.max(160, Math.round(curW * 0.78));
      const nextH = Math.max(160, Math.round(curH * 0.78));
      const scaled = document.createElement('canvas');
      scaled.width = nextW;
      scaled.height = nextH;
      const ctx = scaled.getContext('2d');
      if (!ctx) {
        releaseCanvas(scaled);
        break;
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(workCanvas, 0, 0, nextW, nextH);
      if (ownsWork) releaseCanvas(workCanvas);
      workCanvas = scaled;
      ownsWork = true;
      curW = nextW;
      curH = nextH;
    }

    if (smallestBlob && smallestBlob.size <= maxBinaryBytes) {
      return { blob: smallestBlob, width: smallestW, height: smallestH };
    }
    throw new Error('Could not optimize this image under the size limit. Try cropping or using a smaller photo.');
  } finally {
    if (ownsWork) releaseCanvas(workCanvas);
  }
}

export async function prepareImageBlob(
  file: File,
  options?: {
    maxEdge?: number;
    maxBinaryBytes?: number;
    preserveGif?: boolean;
  }
): Promise<PreparedImageResult> {
  if (!isSupportedImageFile(file)) {
    throw new Error('Please choose a valid image file (JPEG, PNG, WebP, or GIF).');
  }
  if (file.size > MAX_RAW_IMAGE_FILE_BYTES) {
    throw new Error(
      `This image is ${formatFileSize(file.size)}. Please choose a file under 25 MB.`
    );
  }

  const maxEdge = options?.maxEdge ?? 2048;
  const maxBinaryBytes = options?.maxBinaryBytes ?? MAX_UPLOAD_BINARY_BYTES;
  const preserveGif = options?.preserveGif ?? true;

  const isGif =
    file.type === 'image/gif' || (!file.type && (file.name || '').toLowerCase().endsWith('.gif'));

  // Preserve animated GIFs directly when they already fit under the binary limit
  if (preserveGif && isGif && file.size <= maxBinaryBytes) {
    return {
      blob: file,
      mimeType: 'image/gif',
      width: 0,
      height: 0,
      bytes: file.size,
      originalBytes: file.size,
      previewUrl: URL.createObjectURL(file),
    };
  }

  const { canvas } = await drawImageBounded(file, maxEdge);
  try {
    const encoded = await encodeCanvasUnderBytes(canvas, maxBinaryBytes);
    return {
      blob: encoded.blob,
      mimeType: encoded.blob.type || 'image/jpeg',
      width: encoded.width,
      height: encoded.height,
      bytes: encoded.blob.size,
      originalBytes: file.size,
      previewUrl: URL.createObjectURL(encoded.blob),
    };
  } finally {
    releaseCanvas(canvas);
  }
}

export async function compressFileToInlineDataUrl(
  file: File,
  maxEdge = 1280,
  maxDataUrlBytes = MAX_INLINE_DATA_URL_BYTES
): Promise<{ dataUrl: string; bytes: number; width: number; height: number; mimeType: string }> {
  // Base64 expands binary by ~4/3 + small header
  const maxBinary = Math.max(40_000, Math.floor((maxDataUrlBytes - 64) * 0.74));
  const { canvas } = await drawImageBounded(file, maxEdge);
  try {
    const encoded = await encodeCanvasUnderBytes(canvas, maxBinary);
    const dataUrl = await blobToDataUrl(encoded.blob);
    if (dataUrl.length > maxDataUrlBytes) {
      throw new Error('Image is still too large after optimization. Try a smaller photo.');
    }
    return {
      dataUrl,
      bytes: dataUrl.length,
      width: encoded.width,
      height: encoded.height,
      mimeType: encoded.blob.type || 'image/jpeg',
    };
  } finally {
    releaseCanvas(canvas);
  }
}

export async function uploadImageBlobToServer(blob: Blob): Promise<{
  url: string;
  bytes: number;
  mimeType: string;
}> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sign in with Google to upload images.');
  }
  const token = await user.getIdToken();
  const mime =
    blob.type === 'image/jpeg' ||
    blob.type === 'image/png' ||
    blob.type === 'image/webp' ||
    blob.type === 'image/gif'
      ? blob.type
      : 'image/jpeg';

  const resp = await fetch('/api/media/upload', {
    method: 'POST',
    headers: {
      'Content-Type': mime,
      Authorization: `Bearer ${token}`,
    },
    body: blob,
  });

  const data = (await resp.json().catch(() => null)) as
    | { ok?: boolean; url?: string; bytes?: number; mimeType?: string; error?: string }
    | null;

  if (!resp.ok || !data?.url) {
    throw new Error(data?.error || `Image upload failed (${resp.status}).`);
  }

  return {
    url: data.url,
    bytes: Number(data.bytes) || blob.size,
    mimeType: data.mimeType || mime,
  };
}

/**
 * Uploads a prepared Blob via /api/media/upload when signed in; falls back
 * transparently to a compact inline data URL (<= 450 KB) on transient server errors.
 */
export async function uploadBlobOrFallbackInline(
  blob: Blob,
  maxInlineBytes = MAX_INLINE_DATA_URL_BYTES
): Promise<UploadedImageResult> {
  if (auth.currentUser) {
    try {
      const uploaded = await uploadImageBlobToServer(blob);
      return {
        url: uploaded.url,
        bytes: uploaded.bytes,
        mimeType: uploaded.mimeType,
        isInlineFallback: false,
      };
    } catch (err) {
      console.warn('Server media upload failed, attempting inline fallback:', err);
    }
  }

  // Inline fallback: re-encode down to <= maxInlineBytes if needed
  const directDataUrl = blob.size <= Math.floor(maxInlineBytes * 0.74) ? await blobToDataUrl(blob) : null;
  if (directDataUrl && directDataUrl.length <= maxInlineBytes) {
    return {
      url: directDataUrl,
      bytes: directDataUrl.length,
      mimeType: blob.type || 'image/jpeg',
      isInlineFallback: true,
    };
  }

  const maxBinary = Math.max(40_000, Math.floor((maxInlineBytes - 64) * 0.74));
  const { canvas, width, height } = await drawImageBounded(blob, 1280);
  try {
    const encoded = await encodeCanvasUnderBytes(canvas, maxBinary);
    const dataUrl = await blobToDataUrl(encoded.blob);
    if (dataUrl.length > maxInlineBytes) {
      throw new Error('Image is too large to embed inline. Please try again while signed in.');
    }
    return {
      url: dataUrl,
      bytes: dataUrl.length,
      mimeType: encoded.blob.type || 'image/jpeg',
      width,
      height,
      isInlineFallback: true,
    };
  } finally {
    releaseCanvas(canvas);
  }
}

export async function uploadOrInlineImage(
  file: File,
  options?: { maxEdge?: number; maxBinaryBytes?: number; preserveGif?: boolean; maxInlineBytes?: number }
): Promise<UploadedImageResult> {
  const prepared = await prepareImageBlob(file, options);
  try {
    const result = await uploadBlobOrFallbackInline(
      prepared.blob,
      options?.maxInlineBytes ?? MAX_INLINE_DATA_URL_BYTES
    );
    return {
      ...result,
      width: result.width ?? (prepared.width || undefined),
      height: result.height ?? (prepared.height || undefined),
    };
  } finally {
    URL.revokeObjectURL(prepared.previewUrl);
  }
}

export async function uploadDataUrlIfLarge(
  dataUrl: string,
  maxInlineBytes = MAX_INLINE_DATA_URL_BYTES
): Promise<string> {
  const trimmed = dataUrl.trim();
  if (MEDIA_PATH_RE.test(trimmed)) return trimmed;
  if (/^https?:\/\//i.test(trimmed) && trimmed.length <= MAX_EXTERNAL_IMAGE_URL_LEN) {
    return trimmed;
  }
  if (!trimmed.startsWith('data:image/')) {
    return trimmed;
  }
  // If signed in and larger than a tiny thumbnail/SVG, store via /api/media/upload for crisp HD & light Firestore docs
  if (auth.currentUser && !trimmed.startsWith('data:image/svg+xml') && trimmed.length > 80_000) {
    try {
      const blob = await dataUrlToBlob(trimmed);
      if (blob.size <= MAX_UPLOAD_BINARY_BYTES) {
        const uploaded = await uploadImageBlobToServer(blob);
        return uploaded.url;
      }
    } catch (err) {
      console.warn('Could not offload data URL to media server, falling back inline:', err);
    }
  }
  if (trimmed.length <= maxInlineBytes && DATA_IMAGE_RE.test(trimmed)) {
    return trimmed;
  }
  const blob = await dataUrlToBlob(trimmed);
  const res = await uploadBlobOrFallbackInline(blob, maxInlineBytes);
  return res.url;
}
