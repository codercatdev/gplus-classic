import { useEffect, type RefObject } from 'react';
import type { Circle, UserProfile } from '../../types/gplus';

export const DEFAULT_CIRCLES: Circle[] = [
  {
    id: 'friends',
    name: 'Friends',
    color: '#4285f4',
    description: 'Close friends you share daily moments with',
    memberIds: [],
  },
  {
    id: 'family',
    name: 'Family',
    color: '#dd4b39',
    description: 'Relatives and household updates',
    memberIds: [],
  },
  {
    id: 'acquaintances',
    name: 'Acquaintances',
    color: '#f4b400',
    description: 'People you met along the way',
    memberIds: [],
  },
  {
    id: 'following',
    name: 'Following',
    color: '#0f9d58',
    description: 'Public voices and creators you follow',
    memberIds: [],
  },
];

export const CORE_CIRCLE_IDS = new Set([
  'friends',
  'family',
  'acquaintances',
  'following',
]);

export const CIRCLE_COLOR_SWATCHES = [
  '#4285f4',
  '#dd4b39',
  '#f4b400',
  '#0f9d58',
  '#7e57c2',
  '#00897b',
  '#e65100',
  '#d81b60',
  '#3949ab',
  '#546e7a',
];

export const PAGE_CATEGORIES = [
  'Product or Brand',
  'Company / Institution',
  'Local Business',
  'Arts / Entertainment',
  'Community Organization',
  'Sports & Recreation',
];

export const PAGE_COVER_PRESETS: { label: string; value: string }[] = [
  {
    label: 'Google+ Crimson',
    value: makeCoverSvg('#8e241b', '#dd4b39', '#ef9a9a', ''),
  },
  {
    label: 'Android Meadow',
    value: makeCoverSvg('#33691e', '#558b2f', '#9ccc65', ''),
  },
  {
    label: 'Cobalt Horizon',
    value: makeCoverSvg('#1a3b7a', '#3367d6', '#669df6', ''),
  },
  {
    label: 'Slate Studio',
    value: makeCoverSvg('#263238', '#455a64', '#90a4ae', ''),
  },
];

export function makeAvatarSvg(initials: string, bg1 = '#4285f4', bg2 = '#1a73e8'): string {
  const safeInitials = (initials || 'G+').slice(0, 2).toUpperCase().replace(/[^A-Z0-9+]/g, '') || 'G+';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg1}"/><stop offset="100%" stop-color="${bg2}"/></linearGradient></defs><rect width="128" height="128" fill="url(#g)"/><text x="64" y="76" text-anchor="middle" fill="#fff" font-family="Roboto,Arial,sans-serif" font-weight="700" font-size="44">${safeInitials}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function makeCoverSvg(c1: string, c2: string, c3: string, label: string): string {
  const safeLabel = escapeHtml(label).slice(0, 32);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 320"><defs><linearGradient id="s" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="55%" stop-color="${c2}"/><stop offset="100%" stop-color="${c3}"/></linearGradient></defs><rect width="800" height="320" fill="url(#s)"/><circle cx="650" cy="84" r="54" fill="rgba(255,255,255,0.18)"/><path d="M0 245 Q190 150 380 225 T800 185 V320 H0 Z" fill="rgba(0,0,0,0.22)"/><path d="M0 280 Q240 215 470 270 T800 240 V320 H0 Z" fill="rgba(0,0,0,0.28)"/>${
    safeLabel
      ? `<text x="36" y="290" fill="rgba(255,255,255,0.88)" font-family="Roboto,Arial,sans-serif" font-weight="700" font-size="22">${safeLabel}</text>`
      : ''
  }</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'G+';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function safeAvatar(url: string | undefined | null, name: string): string {
  const trimmed = (url || '').trim();
  if (
    /^\/api\/media\/[A-Za-z0-9_-]{16,64}$/.test(trimmed) ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('data:image/')
  ) {
    return trimmed;
  }
  return makeAvatarSvg(getInitials(name));
}

export function safeCover(url: string | undefined | null, name: string): string {
  const trimmed = (url || '').trim();
  if (
    /^\/api\/media\/[A-Za-z0-9_-]{16,64}$/.test(trimmed) ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('data:image/')
  ) {
    return trimmed;
  }
  return makeCoverSvg('#8e241b', '#c53929', '#e67c73', name);
}

export function safeHref(raw: string | undefined | null): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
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

export function formatCount(n: number | undefined | null): string {
  const num = Number(n) || 0;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (num >= 10_000) return `${(num / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return num.toLocaleString();
}

export function formatRelativeTime(iso: string | undefined | null): string {
  if (!iso) return 'recently';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime()) || date.getTime() === 0) return 'recently';
  const diffSec = Math.round((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function escapeHtml(input: string): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function downloadBlob(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function normalizeCircles(raw: Circle[] | undefined | null): Circle[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_CIRCLES.map((c) => ({ ...c, memberIds: [...c.memberIds] }));
  }
  return raw.map((c) => ({
    ...c,
    memberIds: Array.isArray(c.memberIds) ? Array.from(new Set(c.memberIds)) : [],
  }));
}

export function slugifyCircleId(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  return `c-${base || 'circle'}-${Date.now().toString(36).slice(-4)}`;
}

export function normalizeVanitySlug(input: string): string {
  return input
    .trim()
    .replace(/^\/?\+?/, '')
    .replace(/[^A-Za-z0-9_.-]/g, '')
    .slice(0, 48);
}

export function getProfilePath(profile: Pick<UserProfile, 'uid' | 'vanityUrl'>): string {
  if (profile.vanityUrl && profile.vanityUrl.trim()) {
    const clean = profile.vanityUrl.trim().replace(/^\//, '');
    return clean.startsWith('+') ? `/${clean}` : `/+${clean}`;
  }
  return `/u/${encodeURIComponent(profile.uid)}`;
}

export function readFieldVisibility(
  visMap: Record<string, string> | undefined,
  key: string
): 'public' | 'circles' | 'private' {
  const val = visMap?.[key];
  if (val === 'circles') return 'circles';
  if (val === 'private' || val === 'only_me') return 'private';
  return 'public';
}

export function utf8ByteLength(str: string): number {
  return new TextEncoder().encode(str).length;
}

export async function compressImageToDataUrl(
  file: File,
  maxDimension: number,
  maxBytes = 450000
): Promise<{ dataUrl: string; bytes: number }> {
  const { compressFileToInlineDataUrl } = await import('../../lib/mediaUpload');
  const res = await compressFileToInlineDataUrl(file, maxDimension, maxBytes);
  return { dataUrl: res.dataUrl, bytes: res.bytes };
}

/**
 * Fallback light-dismiss for native <dialog closedby="any"> in browsers
 * without `closedBy` support (requires both pointerdown and pointerup outside).
 */
export function useDialogLightDismiss(
  dialogRef: RefObject<HTMLDialogElement | null>,
  onDismiss: () => void,
  enabled = true
): void {
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !enabled) return;
    if (typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype) {
      return;
    }

    let downOutside = false;
    const isOutside = (e: PointerEvent): boolean => {
      const rect = dialog.getBoundingClientRect();
      return (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      );
    };

    const handleDown = (e: PointerEvent) => {
      downOutside = dialog.open && isOutside(e);
    };

    const handleUp = (e: PointerEvent) => {
      if (downOutside && dialog.open && isOutside(e)) {
        dialog.close();
        onDismiss();
      }
      downOutside = false;
    };

    dialog.addEventListener('pointerdown', handleDown);
    dialog.addEventListener('pointerup', handleUp);
    return () => {
      dialog.removeEventListener('pointerdown', handleDown);
      dialog.removeEventListener('pointerup', handleUp);
    };
  }, [dialogRef, onDismiss, enabled]);
}

/**
 * Position a popover trigger's panel cleanly on browsers without CSS anchor
 * positioning (`position-area: block-end`).
 */
export function positionPopoverFallback(
  triggerEl: HTMLElement | null,
  popoverEl: HTMLElement | null
): void {
  if (!triggerEl || !popoverEl) return;
  if (typeof CSS !== 'undefined' && CSS.supports?.('position-area: block-end')) {
    popoverEl.style.left = '';
    popoverEl.style.top = '';
    popoverEl.style.position = '';
    return;
  }
  const rect = triggerEl.getBoundingClientRect();
  const popWidth = Math.max(220, popoverEl.offsetWidth || 220);
  const maxLeft = Math.max(8, window.innerWidth - popWidth - 8);
  const left = Math.min(Math.max(8, rect.left), maxLeft);
  const estimatedHeight = popoverEl.offsetHeight || 220;
  const fitsBelow = rect.bottom + 6 + estimatedHeight <= window.innerHeight - 8;
  const top = fitsBelow
    ? rect.bottom + 6
    : Math.max(8, rect.top - estimatedHeight - 6);

  popoverEl.style.position = 'fixed';
  popoverEl.style.left = `${Math.round(left)}px`;
  popoverEl.style.top = `${Math.round(top)}px`;
  popoverEl.style.right = 'auto';
  popoverEl.style.bottom = 'auto';
}
