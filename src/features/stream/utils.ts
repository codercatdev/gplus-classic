import type { Circle, Post, UserPrivate, UserProfile } from '../../types/gplus';
import {
  compressFileToInlineDataUrl,
  isFirestoreSafeImageUrl,
  MAX_INLINE_DATA_URL_BYTES,
  safeDisplayImageSrc,
} from '../../lib/mediaUpload';

export function formatRelativeTime(iso?: string): string {
  if (!iso) return 'Just now';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'Just now';
  const diffSec = Math.round((Date.now() - ts) / 1000);
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 14) return `${diffDay}d ago`;
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
    }).format(new Date(ts));
  } catch {
    return iso.slice(0, 10);
  }
}

export function formatShortTimestamp(iso?: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return iso.slice(0, 16);
  }
}

export function safeHref(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
    return null;
  } catch {
    return null;
  }
}

export function safeImageSrc(raw?: string | null): string | null {
  return safeDisplayImageSrc(raw);
}

export function safeFirestoreImageUrl(raw?: string | null): string | null {
  return isFirestoreSafeImageUrl(raw);
}

export function extractHashtags(text: string): string[] {
  const tags = new Set<string>();
  const re = /(?:^|[\s([{"'])#([a-zA-Z0-9_]{2,40})/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    tags.add(match[1].toLowerCase());
  }
  return Array.from(tags);
}

export function extractMentionedUserIds(text: string, users: UserProfile[]): string[] {
  const lower = text.toLowerCase();
  const ids = new Set<string>();
  for (const u of users) {
    const fullName = u.displayName?.trim().toLowerCase();
    const vanity = u.vanityUrl?.trim().toLowerCase().replace(/^\+/, '');
    const first = fullName?.split(/\s+/)[0] || '';
    if (fullName && lower.includes(`+${fullName}`)) {
      ids.add(u.uid);
      continue;
    }
    if (vanity && new RegExp(`\\+${escapeRegex(vanity)}(?![a-z0-9_])`, 'i').test(text)) {
      ids.add(u.uid);
      continue;
    }
    if (first && first.length >= 3 && new RegExp(`\\+${escapeRegex(first)}(?![a-z0-9_])`, 'i').test(text)) {
      ids.add(u.uid);
    }
  }
  return Array.from(ids);
}

export function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function toggleUidSet(current: string[] | undefined, uid: string): {
  nextList: string[];
  active: boolean;
  count: number;
} {
  const set = new Set((Array.isArray(current) ? current : []).filter(Boolean));
  let active = false;
  if (set.has(uid)) {
    set.delete(uid);
    active = false;
  } else {
    set.add(uid);
    active = true;
  }
  const nextList = Array.from(set);
  return { nextList, active, count: nextList.length };
}

export function computeHeatScore(post: Post): number {
  return (Number(post.plusOneCount) || 0) + (Number(post.reshareCount) || 0) * 2 + (Number(post.commentsCount) || 0);
}

export function getCirclesForUser(privateProfile: UserPrivate | null, targetUid: string): Circle[] {
  if (!privateProfile?.circles || !targetUid) return [];
  return privateProfile.circles.filter((c) => Array.isArray(c.memberIds) && c.memberIds.includes(targetUid));
}

export function getAllCircleMemberIds(privateProfile: UserPrivate | null): Set<string> {
  const set = new Set<string>();
  if (!privateProfile?.circles) return set;
  for (const c of privateProfile.circles) {
    for (const id of c.memberIds || []) {
      set.add(id);
    }
  }
  return set;
}

const LANGUAGE_META: Record<string, { label: string; color: string }> = {
  en: { label: 'English', color: '#4285f4' },
  es: { label: 'Español', color: '#dd4b39' },
  fr: { label: 'Français', color: '#0f9d58' },
  de: { label: 'Deutsch', color: '#f4b400' },
  ja: { label: '日本語', color: '#8e24aa' },
  pt: { label: 'Português', color: '#00897b' },
  it: { label: 'Italiano', color: '#e65100' },
  zh: { label: '中文', color: '#3949ab' },
};

export function getLanguageLabel(code?: string): string {
  const key = (code || 'en').toLowerCase().slice(0, 2);
  return LANGUAGE_META[key]?.label || key.toUpperCase();
}

export function getLanguageColor(code?: string): string {
  const key = (code || 'en').toLowerCase().slice(0, 2);
  return LANGUAGE_META[key]?.color || '#607d8b';
}

export function getGenerationColor(gen: number): string {
  const palette = ['#dd4b39', '#4285f4', '#0f9d58', '#f4b400', '#8e24aa', '#00897b'];
  return palette[Math.min(Math.max(gen, 0), palette.length - 1)];
}

export function getInitials(name?: string): string {
  const parts = (name || 'G+').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'G+';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function truncateText(text: string, maxLen = 140): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

/**
 * Downscales an image File via bounded decoding into a WebP/JPEG data URL <= 450 KB.
 */
export async function downscaleImageToWebP(
  file: File,
  maxBytes = MAX_INLINE_DATA_URL_BYTES
): Promise<string> {
  const res = await compressFileToInlineDataUrl(file, 1600, maxBytes);
  return res.dataUrl;
}

export function extractDomain(urlStr: string): string {
  try {
    return new URL(urlStr).hostname.replace(/^www\./, '');
  } catch {
    return urlStr;
  }
}

/**
 * Computes deterministic, non-overlapping concentric circle packing layout for Ripples.
 */
export function buildEmptySet<T>(): Set<T> {
  return new Set<T>();
}
