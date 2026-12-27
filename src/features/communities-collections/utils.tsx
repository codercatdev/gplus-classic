import { Fragment, type ReactNode, type RefObject, useEffect } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { db, formatActionError, handleFirestoreError, normalizeTimestamp, OperationType } from '../../lib/firebase';
import type { EventRecord, GPlusAppContext, Post, UserProfile } from '../../types/gplus';

export function normalizeDoc<T>(id: string, data: Record<string, unknown>): T {
  const out: Record<string, unknown> = { id, ...data };
  if ('createdAt' in out) out.createdAt = normalizeTimestamp(out.createdAt);
  if ('updatedAt' in out) out.updatedAt = normalizeTimestamp(out.updatedAt);
  if ('startTime' in out) out.startTime = normalizeTimestamp(out.startTime);
  if ('endTime' in out) out.endTime = normalizeTimestamp(out.endTime);
  return out as T;
}

export function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.round((ts - Date.now()) / 1000);
  const abs = Math.abs(diffSec);
  if (abs < 60) return diffSec <= 0 ? 'just now' : 'in a moment';
  if (abs < 3600) {
    const mins = Math.round(abs / 60);
    return diffSec <= 0 ? `${mins}m ago` : `in ${mins}m`;
  }
  if (abs < 86400) {
    const hrs = Math.round(abs / 3600);
    return diffSec <= 0 ? `${hrs}h ago` : `in ${hrs}h`;
  }
  const days = Math.round(abs / 86400);
  if (days < 30) {
    return diffSec <= 0 ? `${days}d ago` : `in ${days}d`;
  }
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatCount(n: number): string {
  const val = Number.isFinite(n) ? n : 0;
  if (val >= 1000000) return `${(val / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
  if (val >= 10000) return `${(val / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return val.toLocaleString();
}

export function formatEventRange(startIso: string, endIso?: string): string {
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) return 'Date to be announced';
  const dateFmt = new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  const startLabel = dateFmt.format(start);
  if (!endIso) return startLabel;
  const end = new Date(endIso);
  if (Number.isNaN(end.getTime())) return startLabel;
  const sameDay = start.toDateString() === end.toDateString();
  if (sameDay) {
    const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
    return `${startLabel} – ${timeFmt.format(end)}`;
  }
  return `${startLabel} – ${dateFmt.format(end)}`;
}

export function parseCommaList(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .forEach((item) => {
      const key = item.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(item);
      }
    });
  return out;
}

export function sanitizeImageUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (
    /^\/api\/media\/[A-Za-z0-9_-]{16,64}$/.test(trimmed) ||
    trimmed.startsWith('data:image/') ||
    (trimmed.startsWith('/') && !trimmed.startsWith('//'))
  ) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

export function isValidOptionalUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (/^\/api\/media\/[A-Za-z0-9_-]{16,64}$/.test(trimmed)) return trimmed.length <= 160;
  if (trimmed.startsWith('data:image/')) {
    return (
      trimmed.length <= 500_000 &&
      /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml)[;,]/i.test(trimmed)
    );
  }
  try {
    const parsed = new URL(trimmed);
    const normalized = parsed.toString();
    return (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      normalized.length <= 4096
    );
  } catch {
    return false;
  }
}

export function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function svgDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.trim())}`;
}

export function makeCoverGradientUri(c1: string, c2: string, c3: string, label: string): string {
  const safeLabel = label.replace(/[<>&"']/g, '');
  return svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 320"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="55%" stop-color="${c2}"/><stop offset="100%" stop-color="${c3}"/></linearGradient></defs><rect width="800" height="320" fill="url(#g)"/><circle cx="660" cy="88" r="56" fill="rgba(255,255,255,0.16)"/><path d="M0 240 Q200 150 400 220 T800 185 V320 H0 Z" fill="rgba(0,0,0,0.22)"/><path d="M0 282 Q240 218 480 272 T800 244 V320 H0 Z" fill="rgba(0,0,0,0.28)"/><text x="36" y="290" fill="rgba(255,255,255,0.88)" font-family="Roboto,Arial,sans-serif" font-weight="700" font-size="22">${safeLabel}</text></svg>`
  );
}

export interface GradientPreset {
  id: string;
  name: string;
  c1: string;
  c2: string;
  c3: string;
}

export const COVER_GRADIENT_PRESETS: GradientPreset[] = [
  { id: 'emerald', name: 'Forest', c1: '#1b5e20', c2: '#2e7d32', c3: '#81c784' },
  { id: 'slate', name: 'Slate', c1: '#263238', c2: '#455a64', c3: '#90a4ae' },
  { id: 'cobalt', name: 'Cobalt', c1: '#1a237e', c2: '#3367d6', c3: '#64b5f6' },
  { id: 'crimson', name: 'Crimson', c1: '#8e241b', c2: '#dd4b39', c3: '#ff8a65' },
  { id: 'amber', name: 'Sunset', c1: '#bf360c', c2: '#ef6c00', c3: '#ffd54f' },
  { id: 'plum', name: 'Orchid', c1: '#4a148c', c2: '#7b1fa2', c3: '#ce93d8' },
];

export interface AccentSwatch {
  hex: string;
  label: string;
}

export const COLLECTION_ACCENT_SWATCHES: AccentSwatch[] = [
  { hex: '#dd4b39', label: 'Google Red' },
  { hex: '#3367d6', label: 'Cobalt Blue' },
  { hex: '#0f9d58', label: 'Emerald' },
  { hex: '#ef6c00', label: 'Amber' },
  { hex: '#5e35b1', label: 'Deep Violet' },
  { hex: '#00838f', label: 'Teal' },
  { hex: '#455a64', label: 'Blue Slate' },
  { hex: '#c2185b', label: 'Magenta' },
];

export interface EventThemeOption {
  id: string;
  label: string;
  tagline: string;
  cssClass: string;
}

export const EVENT_THEMES: EventThemeOption[] = [
  {
    id: 'holiday-lights',
    label: 'Holiday Lights',
    tagline: 'Twinkling festive glow',
    cssClass: 'cc-theme-holiday-lights',
  },
  {
    id: 'mountain-dusk',
    label: 'Mountain Dusk',
    tagline: 'Shifting alpine sunset',
    cssClass: 'cc-theme-mountain-dusk',
  },
  {
    id: 'neon-synth',
    label: 'Neon Synth',
    tagline: 'Retro horizon pulse',
    cssClass: 'cc-theme-neon-synth',
  },
  {
    id: 'confetti-party',
    label: 'Confetti Party',
    tagline: 'Drifting celebration sparks',
    cssClass: 'cc-theme-confetti-party',
  },
  {
    id: 'minimalist-ink',
    label: 'Minimalist Ink',
    tagline: 'Calm editorial wash',
    cssClass: 'cc-theme-minimalist-ink',
  },
];

export function resolveEventThemeClass(theme: string): string {
  const known: Record<string, string> = {
    'holiday-lights': 'cc-theme-holiday-lights',
    'mountain-dusk': 'cc-theme-mountain-dusk',
    'golden-hour': 'cc-theme-golden-hour',
    'neon-synth': 'cc-theme-neon-synth',
    'midnight-studio': 'cc-theme-midnight-studio',
    'confetti-party': 'cc-theme-confetti-party',
    'minimalist-ink': 'cc-theme-minimalist-ink',
  };
  return known[theme] ?? 'cc-theme-mountain-dusk';
}

export interface SparkInterest {
  id: string;
  label: string;
  color: string;
  description: string;
  keywords: string[];
  hashtags: string[];
  summaries: { title: string; body: string; tag: string }[];
}

export const SPARK_INTERESTS: SparkInterest[] = [
  {
    id: 'technology',
    label: 'Technology',
    color: '#4285f4',
    description: 'Platform engineering, mobile architecture, audio studios, and open web tools.',
    keywords: ['technology', 'android', 'web', 'gadget', 'hardware', 'googleplus', 'socialweb'],
    hashtags: ['Technology', 'Android', 'SocialWeb'],
    summaries: [
      {
        title: 'Material Craft on Mobile & Web',
        body: 'Crisp typography, smooth 60fps card grids, and intentional motion patterns shaping modern interfaces.',
        tag: 'Design',
      },
      {
        title: 'Open Standards & Indie Broadcasts',
        body: 'Creators pairing live video rooms with crisp studio audio and open web publishing workflows.',
        tag: 'Hangouts',
      },
    ],
  },
  {
    id: 'space-science',
    label: 'Space & Science',
    color: '#3949ab',
    description: 'Orbital photography, deep-sky telemetry, and live astronomy Q&As.',
    keywords: ['space', 'orbit', 'science', 'astronomy', 'telemetry', 'planetary', 'ring'],
    hashtags: ['Space', 'Science', 'Astronomy'],
    summaries: [
      {
        title: 'Orbital Imagery & Planetary Rings',
        body: 'High-contrast telescopic studies and mission snapshots inspiring late-night observatory hangouts.',
        tag: 'Space',
      },
      {
        title: 'Citizen Astronomy Sessions',
        body: 'Amateur stargazers swapping lens notes, stacked exposures, and skywatching forecasts.',
        tag: 'Photography',
      },
    ],
  },
  {
    id: 'photography',
    label: 'Photography',
    color: '#0f9d58',
    description: 'Landscape composition, golden-hour walks, HDR tones, and monochrome darkroom craft.',
    keywords: ['photo', 'photography', 'landscape', 'camera', 'lens', 'autoawesome', 'sierra', 'ridge', 'golden'],
    hashtags: ['Photography', 'Landscape', 'AutoAwesome'],
    summaries: [
      {
        title: 'Golden Hour Dynamic Range',
        body: 'Balancing sunlit mountain ridges with cool valley shadows while keeping highlights natural.',
        tag: 'Photography',
      },
      {
        title: 'Local Photo Walks',
        body: 'Small groups gathering at overlooks and historic districts to compare primes and pocket cameras.',
        tag: 'AutoAwesome',
      },
    ],
  },
  {
    id: 'open-source',
    label: 'Open Source',
    color: '#2e7d32',
    description: 'Kernel logs, clean system graphs, collaborative debugging, and durable software.',
    keywords: ['open source', 'kernel', 'linux', 'systems', 'terminal', 'unix', 'code', 'developer', 'android'],
    hashtags: ['OpenSource', 'Systems', 'Linux'],
    summaries: [
      {
        title: 'Readable Systems Over Opaque Feeds',
        body: 'Why transparent social graphs, crisp diffs, and simple protocols earn lasting contributor trust.',
        tag: 'Systems',
      },
      {
        title: 'Long-Lived Developer Toolchains',
        body: 'Keeping maintenance predictable across hardware generations and open operating systems.',
        tag: 'Android',
      },
    ],
  },
  {
    id: 'design-architecture',
    label: 'Design & Architecture',
    color: '#455a64',
    description: 'Daylight wells, minimalist concrete spans, tactile dials, and spatial typography.',
    keywords: ['design', 'architecture', 'minimal', 'minimalism', 'concrete', 'courtyard', 'typography', 'layout'],
    hashtags: ['Design', 'Architecture', 'Minimalism'],
    summaries: [
      {
        title: 'Calm Civic Geometry',
        body: 'Using natural light, honest materials, and generous spacing to create welcoming public rooms.',
        tag: 'Architecture',
      },
      {
        title: 'Tactile Industrial Interfaces',
        body: 'Lessons from classic dials, physical switches, and high-contrast monochrome indicators.',
        tag: 'Design',
      },
    ],
  },
  {
    id: 'retro-gaming',
    label: 'Retro Gaming',
    color: '#ef6c00',
    description: 'CRT phosphor restoration, 8-bit classics, arcade cabinets, and high-score chases.',
    keywords: ['retro', 'gaming', 'arcade', 'crt', 'phosphor', 'terminal', '8-bit', 'capacitor', 'game'],
    hashtags: ['RetroGaming', 'RetroComputing', 'ClassicGadgets'],
    summaries: [
      {
        title: 'CRT Phosphor & Capacitor Restorations',
        body: 'Bringing classic 1989 displays and 8-bit hardware back to razor-sharp life on the workbench.',
        tag: 'RetroComputing',
      },
      {
        title: 'Weekend Arcade Scoreboards',
        body: 'Friendly Circle rivalries across slingshot physics, jewel cascades, and retro wave shooters.',
        tag: 'ClassicGadgets',
      },
    ],
  },
  {
    id: 'travel',
    label: 'Travel',
    color: '#00838f',
    description: 'Mountain ridges, coastal roads, architectural cities, and field journals.',
    keywords: ['travel', 'mountain', 'sierra', 'walk', 'city', 'overlook', 'trail', 'shoreline'],
    hashtags: ['Travel', 'Landscape', 'Explore'],
    summaries: [
      {
        title: 'Weekend Trail Dispatches',
        body: 'Early-morning itineraries, viewpoint notes, and light-packing tips for regional photo trips.',
        tag: 'Landscape',
      },
      {
        title: 'Neighborhood Architecture Walks',
        body: 'Mapping quiet courtyards, transit hubs, and classic bookshops worth exploring on foot.',
        tag: 'Architecture',
      },
    ],
  },
  {
    id: 'culinary',
    label: 'Culinary',
    color: '#c2185b',
    description: 'Neighborhood espresso bars, morning pastries, seasonal kitchens, and local tasting notes.',
    keywords: ['culinary', 'food', 'coffee', 'espresso', 'cafe', 'pastry', 'restaurant', 'cooking'],
    hashtags: ['Culinary', 'Coffee', 'Local'],
    summaries: [
      {
        title: 'Morning Pour-Over & Pastry Notes',
        body: 'Comparing roast balance, cafe acoustics, and sunlit corner tables around the neighborhood.',
        tag: 'Coffee',
      },
      {
        title: 'Home Kitchen Craft',
        body: 'Simple weekend sourdough schedules, pantry staples, and shared dinner menus for friends.',
        tag: 'Culinary',
      },
    ],
  },
];

export function matchSparkInterest(topic: string): SparkInterest | undefined {
  const norm = topic.trim().toLowerCase();
  return SPARK_INTERESTS.find(
    (s) => s.label.toLowerCase() === norm || s.id === norm
  );
}

/** Compresses an uploaded image via crash-safe bounded canvas decoding down to <= maxBytes (default 450KB). */
export async function compressImageToDataUrl(
  file: File,
  maxDimension = 1280,
  maxBytes = 450000
): Promise<string> {
  const { compressFileToInlineDataUrl } = await import('../../lib/mediaUpload');
  const res = await compressFileToInlineDataUrl(file, maxDimension, maxBytes);
  return res.dataUrl;
}

function escapeIcsText(val: string): string {
  return String(val || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function toIcsUtc(iso: string, fallbackOffsetMs = 0): string {
  const ts = Date.parse(iso);
  const d = Number.isNaN(ts) ? new Date(Date.now() + fallbackOffsetMs) : new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

export function generateIcsContent(event: EventRecord, showEmails: boolean): string {
  const location = [event.locationName, event.locationAddress].filter(Boolean).join(', ');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Google+//Events//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${event.id}@plus.local`,
    `DTSTAMP:${toIcsUtc(new Date().toISOString())}`,
    `DTSTART:${toIcsUtc(event.startTime)}`,
    `DTEND:${toIcsUtc(event.endTime || event.startTime, 2 * 3600 * 1000)}`,
    `SUMMARY:${escapeIcsText(event.title)}`,
    `DESCRIPTION:${escapeIcsText(event.description || '')}`,
    `LOCATION:${escapeIcsText(location)}`,
  ];
  if (showEmails && Array.isArray(event.invitedEmails)) {
    event.invitedEmails.forEach((email) => {
      if (email.includes('@')) {
        lines.push(`ATTENDEE;RSVP=TRUE:mailto:${email.trim()}`);
      }
    });
  }
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

export function downloadIcsFile(event: EventRecord, includeEmails: boolean): void {
  const content = generateIcsContent(event, includeEmails);
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const slug = event.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'event';
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slug}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Toggle +1 using exact UID-set delta on posts/{id}. */
export async function togglePostPlusOne(post: Post, ctx: GPlusAppContext): Promise<boolean> {
  const signedIn = await ctx.ensureSignedIn();
  if (!signedIn) return false;
  const uid = signedIn.uid;
  const existing = Array.isArray(post.plusOneBy) ? post.plusOneBy : [];
  const hasPlusOne = existing.includes(uid);
  const nextBy = hasPlusOne ? existing.filter((id) => id !== uid) : [...existing, uid];
  const baseCount = Number.isFinite(post.plusOneCount) ? post.plusOneCount : existing.length;
  const nextCount = Math.max(0, baseCount + (hasPlusOne ? -1 : 1));

  try {
    await updateDoc(doc(db, 'posts', post.id), {
      plusOneBy: nextBy,
      plusOneCount: nextCount,
      updatedAt: new Date().toISOString(),
    });
    if (!hasPlusOne && post.authorId && post.authorId !== uid) {
      void ctx
        .authedPost('/api/notifications/emit', {
          recipientId: post.authorId,
          category: 'social',
          type: 'plus_one',
          postId: post.id,
        })
        .catch(() => {
          // Non-blocking social notification
        });
    }
    return !hasPlusOne;
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.UPDATE, `posts/${post.id}`);
    } catch {
      ctx.showError(formatActionError('Could not update +1 right now. Please try again.', err));
    }
    return hasPlusOne;
  }
}

/** Lightweight Google+ inline formatter (*bold*, _italic_, -strike-, #hashtags, +mentions) without innerHTML. */
export function renderFormattedText(
  text: string,
  navigate: (path: string) => void,
  publicUsers: UserProfile[]
): ReactNode[] {
  const userByName = new Map<string, UserProfile>();
  publicUsers.forEach((u) => {
    userByName.set(u.displayName.toLowerCase(), u);
    if (u.vanityUrl) userByName.set(u.vanityUrl.replace(/^\+/, '').toLowerCase(), u);
  });

  const tokenRe = /(\*\*[^*]+\*\*|\*[^*\n]+\*|_[^_\n]+_|(?<!\w)-[A-Za-z0-9][^-\n]*-(?!\w)|#[A-Za-z0-9_]+)/g;
  const parts = String(text || '').split(tokenRe);
  return parts.map((part, idx) => {
    if (!part) return <Fragment key={idx} />;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <strong key={idx}>{part.slice(1, -1)}</strong>;
    }
    if (part.startsWith('_') && part.endsWith('_') && part.length > 2) {
      return <em key={idx}>{part.slice(1, -1)}</em>;
    }
    if (part.startsWith('-') && part.endsWith('-') && part.length > 2) {
      return <s key={idx}>{part.slice(1, -1)}</s>;
    }
    if (part.startsWith('#') && part.length > 1) {
      const target = `/search?q=${encodeURIComponent(part)}`;
      return (
        <a
          key={idx}
          href={target}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            navigate(target);
          }}
        >
          {part}
        </a>
      );
    }
    // Check for inline +First Last mention
    if (part.includes('+')) {
      const subParts = part.split(/(\+[A-Za-z][A-Za-z0-9]+(?:\s+[A-Z][a-z]+)?)/g);
      return (
        <Fragment key={idx}>
          {subParts.map((sp, sIdx) => {
            if (sp.startsWith('+') && sp.length > 2) {
              const lookup = userByName.get(sp.slice(1).toLowerCase());
              if (lookup) {
                const href = `/u/${lookup.uid}`;
                return (
                  <a
                    key={sIdx}
                    href={href}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                      e.preventDefault();
                      navigate(href);
                    }}
                  >
                    {sp}
                  </a>
                );
              }
            }
            return <Fragment key={sIdx}>{sp}</Fragment>;
          })}
        </Fragment>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

/** Light-dismiss fallback for browsers without native <dialog closedby="any"> (Safari). */
export function useDialogLightDismiss(
  dialogRef: RefObject<HTMLDialogElement | null>,
  open: boolean,
  onClose: () => void
): void {
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !open) return;

    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', handleClose);

    const supportsClosedBy = 'closedBy' in HTMLDialogElement.prototype;
    let pointerDownOutside = false;

    const isOutside = (e: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      );
    };

    const handlePointerDown = (e: PointerEvent) => {
      pointerDownOutside = isOutside(e);
    };
    const handlePointerUp = (e: PointerEvent) => {
      if (pointerDownOutside && isOutside(e)) {
        dialog.close();
      }
      pointerDownOutside = false;
    };

    if (!supportsClosedBy) {
      dialog.addEventListener('pointerdown', handlePointerDown);
      dialog.addEventListener('pointerup', handlePointerUp);
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      if (!supportsClosedBy) {
        dialog.removeEventListener('pointerdown', handlePointerDown);
        dialog.removeEventListener('pointerup', handlePointerUp);
      }
    };
  }, [dialogRef, open, onClose]);
}

/** Keyboard fallback for focusgroup="tablist nomemory" in browsers without native focusGroup. */
export function handleTablistKeyDown(e: React.KeyboardEvent<HTMLElement>): void {
  if ('focusGroup' in HTMLElement.prototype) return;
  const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
  if (!keys.includes(e.key)) return;
  const tabs = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="tab"]'));
  const currentIdx = tabs.indexOf(document.activeElement as HTMLButtonElement);
  if (currentIdx === -1 || tabs.length === 0) return;
  e.preventDefault();
  let nextIdx = currentIdx;
  if (e.key === 'ArrowRight') nextIdx = (currentIdx + 1) % tabs.length;
  else if (e.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + tabs.length) % tabs.length;
  else if (e.key === 'Home') nextIdx = 0;
  else if (e.key === 'End') nextIdx = tabs.length - 1;
  tabs[nextIdx]?.focus();
  tabs[nextIdx]?.click();
}

export function resolveMemberProfile(
  uid: string,
  publicUsers: UserProfile[],
  currentUser: { uid: string; displayName: string | null; photoURL: string | null } | null
): { uid: string; displayName: string; photoURL: string; verified: boolean } {
  const found = publicUsers.find((u) => u.uid === uid);
  if (found) {
    return {
      uid: found.uid,
      displayName: found.displayName,
      photoURL: found.photoURL,
      verified: found.verified,
    };
  }
  if (currentUser && currentUser.uid === uid) {
    return {
      uid: currentUser.uid,
      displayName: currentUser.displayName || 'You',
      photoURL: currentUser.photoURL || '',
      verified: false,
    };
  }
  return {
    uid,
    displayName: `Member ${uid.slice(0, 6)}`,
    photoURL: '',
    verified: false,
  };
}
