// Crash-safe canvas compression helper with 450 KB inline fallback

export const MAX_CHAT_PHOTO_BYTES = 450_000;

export async function compressChatPhoto(file: File): Promise<{ dataUrl: string; byteLength: number }> {
  const { compressFileToInlineDataUrl } = await import('../../lib/mediaUpload');
  const res = await compressFileToInlineDataUrl(file, 1280, MAX_CHAT_PHOTO_BYTES);
  return { dataUrl: res.dataUrl, byteLength: res.bytes };
}

export function getInitials(name: string): string {
  const parts = String(name || 'G+')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'G+';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const AVATAR_PALETTE = ['#dd4b39', '#4285f4', '#0f9d58', '#f4b400', '#5e35b1', '#00838f', '#d81b60'];

export function getColorForId(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

export function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString();
}
