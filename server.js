import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore, FieldValue, FieldPath } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile?.(path.join(__dirname, '.env'));
} catch (err) {
  if (err?.code !== 'ENOENT') throw err;
}

const configPath = path.join(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));

const adminApp = getApps().length
  ? getApps()[0]
  : initializeApp({ projectId: firebaseConfig.projectId });

const db = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);
const adminAuth = getAuth(adminApp);

const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.set('X-Frame-Options', 'SAMEORIGIN');
  next();
});
app.use(express.json({ limit: '64kb' }));

function sendJsonGzip(req, res, statusCode, payload) {
  const jsonBuf = Buffer.from(JSON.stringify(payload));
  res.status(statusCode);
  res.set('Content-Type', 'application/json; charset=utf-8');
  res.vary('Accept-Encoding');
  const acceptEnc = String(req.headers['accept-encoding'] || '');
  if (jsonBuf.length >= 1024 && /\bgzip\b/i.test(acceptEnc)) {
    zlib.gzip(jsonBuf, { level: 6 }, (err, compressed) => {
      if (err) {
        return res.send(jsonBuf);
      }
      res.set('Content-Encoding', 'gzip');
      res.set('Content-Length', String(compressed.length));
      return res.send(compressed);
    });
    return;
  }
  res.set('Content-Length', String(jsonBuf.length));
  return res.send(jsonBuf);
}

// Bounded in-memory cooldown / sliding-window maps for low-volume rate limiting.
const cooldownMap = new Map();
const uploadWindowMap = new Map();

function checkUploadRateLimit(uid, maxPerMinute = 20) {
  const now = Date.now();
  const windowStart = now - 60_000;
  let stamps = uploadWindowMap.get(uid) || [];
  stamps = stamps.filter((ts) => ts > windowStart);
  if (stamps.length >= maxPerMinute) {
    uploadWindowMap.set(uid, stamps);
    return false;
  }
  stamps.push(now);
  if (uploadWindowMap.size > 1000) {
    for (const [k, arr] of uploadWindowMap.entries()) {
      const kept = arr.filter((ts) => ts > windowStart);
      if (kept.length === 0) uploadWindowMap.delete(k);
      else uploadWindowMap.set(k, kept);
    }
    if (uploadWindowMap.size > 1000) {
      const firstKey = uploadWindowMap.keys().next().value;
      if (firstKey !== undefined) uploadWindowMap.delete(firstKey);
    }
  }
  uploadWindowMap.set(uid, stamps);
  return true;
}

const ALLOWED_MEDIA_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const MEDIA_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const MEDIA_CHUNK_BYTES = 700 * 1024;
const MEDIA_MAX_BYTES = Math.floor(4.5 * 1024 * 1024);

function detectImageMimeFromMagic(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  // GIF: GIF87a or GIF89a
  if (
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) &&
    buf[5] === 0x61
  ) {
    return 'image/gif';
  }
  // WebP: RIFF????WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

function checkCooldown(key, ttlMs, consume = true) {
  const now = Date.now();
  const expiresAt = cooldownMap.get(key);
  if (expiresAt && expiresAt > now) {
    return false;
  }
  if (consume) {
    if (cooldownMap.size > 2000) {
      for (const [k, exp] of cooldownMap.entries()) {
        if (exp <= now) cooldownMap.delete(k);
      }
      if (cooldownMap.size > 2000) {
        const firstKey = cooldownMap.keys().next().value;
        if (firstKey !== undefined) cooldownMap.delete(firstKey);
      }
    }
    cooldownMap.set(key, now + ttlMs);
  }
  return true;
}

// --- Utilities ---

function escapeXml(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function normalizeSvgDataUri(str) {
  if (typeof str !== 'string' || !str.startsWith('data:image/svg+xml;charset=utf-8,')) {
    return str;
  }
  try {
    let svg = decodeURIComponent(str.slice('data:image/svg+xml;charset=utf-8,'.length));
    // Strip redundant baked left-aligned label text from 800x320 cover banners so narrow cards never clip text
    if (svg.includes('viewBox="0 0 800 320"')) {
      svg = svg.replace(/<text\b[^>]*>[\s\S]*?<\/text>/g, '');
    }
    // Escape bare '&' inside SVG XML so covers like "Circles & Hangouts" never fail to decode
    svg = svg.replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;');
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  } catch {
    return str;
  }
}

function svgDataUri(svg) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.trim())}`;
}

function makeAvatar(initials, bg1, bg2) {
  return svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg1}"/><stop offset="100%" stop-color="${bg2}"/></linearGradient></defs><rect width="128" height="128" fill="url(#g)"/><text x="64" y="76" text-anchor="middle" fill="#fff" font-family="Roboto,Arial,sans-serif" font-weight="700" font-size="44">${escapeXml(initials)}</text></svg>`
  );
}

function makeCover(c1, c2, c3, _label = '') {
  return svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 320"><defs><linearGradient id="s" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="55%" stop-color="${c2}"/><stop offset="100%" stop-color="${c3}"/></linearGradient></defs><rect width="800" height="320" fill="url(#s)"/><circle cx="650" cy="84" r="54" fill="rgba(255,255,255,0.18)"/><path d="M0 245 Q190 150 380 225 T800 185 V320 H0 Z" fill="rgba(0,0,0,0.22)"/><path d="M0 280 Q240 215 470 270 T800 240 V320 H0 Z" fill="rgba(0,0,0,0.28)"/></svg>`
  );
}

function makeScenePhoto(c1, c2, accent, shape, title) {
  let art = '';
  if (shape === 'mountains') {
    art = `<polygon points="0,360 220,130 410,360" fill="rgba(0,0,0,0.26)"/><polygon points="240,360 470,95 720,360" fill="rgba(0,0,0,0.34)"/><polygon points="470,95 430,175 475,165 510,185" fill="rgba(255,255,255,0.6)"/><circle cx="145" cy="95" r="38" fill="${accent}"/>`;
  } else if (shape === 'arch') {
    art = `<rect x="80" y="90" width="210" height="270" fill="rgba(255,255,255,0.18)"/><rect x="330" y="50" width="160" height="310" fill="rgba(255,255,255,0.28)"/><rect x="530" y="130" width="190" height="230" fill="${accent}" opacity="0.65"/><line x1="0" y1="265" x2="800" y2="265" stroke="rgba(255,255,255,0.4)" stroke-width="3"/>`;
  } else if (shape === 'retro') {
    art = `<rect x="170" y="65" width="460" height="250" rx="18" fill="rgba(255,255,255,0.15)" stroke="rgba(255,255,255,0.45)" stroke-width="4"/><rect x="206" y="100" width="388" height="176" rx="8" fill="#182026"/><path d="M235 145 H360 M235 180 H500 M235 215 H420" stroke="${accent}" stroke-width="7" stroke-linecap="round"/>`;
  } else if (shape === 'space') {
    art = `<circle cx="480" cy="180" r="96" fill="${accent}" opacity="0.82"/><ellipse cx="480" cy="185" rx="190" ry="34" fill="none" stroke="rgba(255,255,255,0.7)" stroke-width="10" transform="rotate(-14 480 185)"/><circle cx="140" cy="90" r="4" fill="#fff"/><circle cx="230" cy="175" r="3" fill="#fff"/><circle cx="670" cy="70" r="4" fill="#fff"/><circle cx="710" cy="250" r="3" fill="#fff"/><circle cx="195" cy="285" r="5" fill="rgba(255,255,255,0.8)"/>`;
  } else {
    art = `<circle cx="260" cy="185" r="105" fill="${accent}" opacity="0.55"/><circle cx="385" cy="185" r="105" fill="rgba(255,255,255,0.28)"/><circle cx="510" cy="185" r="105" fill="rgba(0,0,0,0.2)"/>`;
  }
  return svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 420"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs><rect width="800" height="420" fill="url(#bg)"/>${art}<rect y="356" width="800" height="64" fill="rgba(0,0,0,0.34)"/><text x="28" y="396" fill="#fff" font-family="Roboto,Arial,sans-serif" font-weight="500" font-size="22">${escapeXml(title)}</text></svg>`
  );
}

function serializeValue(val) {
  if (val === null || val === undefined) return val;
  if (typeof val === 'string') return normalizeSvgDataUri(val);
  if (typeof val?.toDate === 'function') return val.toDate().toISOString();
  if (Array.isArray(val)) return val.map(serializeValue);
  if (typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = serializeValue(v);
    }
    return out;
  }
  return val;
}

function serializeDoc(doc) {
  return { id: doc.id, ...serializeValue(doc.data()) };
}

function stripId(obj) {
  const { id: _ignored, ...rest } = obj;
  return rest;
}

function hoursAgo(h) {
  return new Date(Date.now() - h * 3600 * 1000).toISOString();
}

// --- Seed Data ---

function buildSeedData() {
  const users = [
    {
      uid: 'u-vic',
      displayName: 'Vic Gundotra',
      photoURL: makeAvatar('VG', '#c53929', '#dd4b39'),
      coverURL: makeCover('#8e241b', '#c53929', '#e67c73', 'Google+ Engineering'),
      tagline: 'Building real-life sharing on the web.',
      about: 'Focused on bringing the nuance of real-world social circles, live video hangouts, and photography to everyday web tools.',
      workHistory: [{ role: 'VP of Social Engineering', company: 'Google+ Project', period: '2011 - Present' }],
      schoolHistory: [{ school: 'University of Waterloo', major: 'Computer Science' }],
      placesLived: [{ city: 'Mountain View, CA', current: true }, { city: 'Redmond, WA' }],
      interests: ['Photography', 'Social Architecture', 'Mobile Platforms'],
      contributorLinks: [{ label: 'Google+ Official Blog', url: 'https://plus.example/blog' }],
      otherProfiles: [],
      vanityUrl: '+VicGundotra',
      verified: true,
      isPage: false,
      followersCount: 4820,
      viewsCount: 18420,
      fieldVisibility: { workHistory: 'public', schoolHistory: 'public', placesLived: 'public', interests: 'public' },
      createdAt: hoursAgo(240),
      updatedAt: hoursAgo(6),
      role: 'user',
    },
    {
      uid: 'u-bradley',
      displayName: 'Bradley Horowitz',
      photoURL: makeAvatar('BH', '#3367d6', '#4285f4'),
      coverURL: makeCover('#1a3b7a', '#3367d6', '#669df6', 'Circles & Hangouts'),
      tagline: 'Circles, Hangouts, Photos, and Product Design.',
      about: 'Thinking about how small intentional groups create much better conversations than flat global feeds.',
      workHistory: [{ role: 'VP of Product', company: 'Google+ Project', period: '2011 - Present' }],
      schoolHistory: [{ school: 'University of Michigan', major: 'Computer Science' }],
      placesLived: [{ city: 'San Francisco, CA', current: true }, { city: 'Palo Alto, CA' }],
      interests: ['Design Systems', 'Photography', 'Coffee'],
      contributorLinks: [],
      otherProfiles: [],
      vanityUrl: '+BradleyHorowitz',
      verified: true,
      isPage: false,
      followersCount: 3190,
      viewsCount: 12910,
      fieldVisibility: { workHistory: 'public', schoolHistory: 'public', placesLived: 'public', interests: 'public' },
      createdAt: hoursAgo(238),
      updatedAt: hoursAgo(5),
      role: 'user',
    },
    {
      uid: 'u-linus',
      displayName: 'Linus Torvalds',
      photoURL: makeAvatar('LT', '#2e7d32', '#0f9d58'),
      coverURL: makeCover('#1b4332', '#2d6a4f', '#52b788', 'Kernel Logs & Diving'),
      tagline: 'Talk is cheap. Show me the code.',
      about: 'Posting kernel release notes, hardware thoughts, and occasional scuba diving photos from the Pacific Northwest.',
      workHistory: [{ role: 'Creator & Maintainer', company: 'Linux Kernel', period: '1991 - Present' }],
      schoolHistory: [{ school: 'University of Helsinki', major: 'Computer Science' }],
      placesLived: [{ city: 'Portland, OR', current: true }, { city: 'Helsinki, Finland' }],
      interests: ['Systems Programming', 'Retro Computing', 'Scuba Diving'],
      contributorLinks: [],
      otherProfiles: [],
      vanityUrl: '+LinusTorvalds',
      verified: true,
      isPage: false,
      followersCount: 8940,
      viewsCount: 44120,
      fieldVisibility: { workHistory: 'public', schoolHistory: 'public', placesLived: 'public', interests: 'public' },
      createdAt: hoursAgo(236),
      updatedAt: hoursAgo(4),
      role: 'user',
    },
    {
      uid: 'u-shatner',
      displayName: 'William Shatner',
      photoURL: makeAvatar('WS', '#6a1b9a', '#ab47bc'),
      coverURL: makeCover('#1f1638', '#4a235a', '#8e44ad', 'Hangouts From Orbit'),
      tagline: 'Actor, author, explorer, and Hangouts regular.',
      about: 'Dropping into Hangouts On Air, sharing stories from set, and chatting about space exploration.',
      workHistory: [{ role: 'Host & Author', company: 'Boldly Exploring', period: '1966 - Present' }],
      schoolHistory: [{ school: 'McGill University', major: 'Economics' }],
      placesLived: [{ city: 'Los Angeles, CA', current: true }, { city: 'Montreal, QC' }],
      interests: ['Space Exploration', 'Hangouts', 'Storytelling'],
      contributorLinks: [],
      otherProfiles: [],
      vanityUrl: '+WilliamShatner',
      verified: true,
      isPage: false,
      followersCount: 6410,
      viewsCount: 31200,
      fieldVisibility: { workHistory: 'public', schoolHistory: 'public', placesLived: 'public', interests: 'public' },
      createdAt: hoursAgo(230),
      updatedAt: hoursAgo(8),
      role: 'user',
    },
    {
      uid: 'u-leo',
      displayName: 'Leo Laporte',
      photoURL: makeAvatar('LL', '#ef6c00', '#f4b400'),
      coverURL: makeCover('#7a3e00', '#c66900', '#f4b400', 'Broadcast Studio'),
      tagline: 'Broadcaster, gadget tinkerer, and live show host.',
      about: 'Sharing studio setups, retro hardware discoveries, and open tech discussions every weekend.',
      workHistory: [{ role: 'Host', company: 'The Tech Studio', period: '2005 - Present' }],
      schoolHistory: [{ school: 'Yale University', major: 'Chinese History' }],
      placesLived: [{ city: 'Petaluma, CA', current: true }],
      interests: ['Retro Computing', 'Broadcast Audio', 'Classic Gadgets'],
      contributorLinks: [],
      otherProfiles: [],
      vanityUrl: '+LeoLaporte',
      verified: true,
      isPage: false,
      followersCount: 5230,
      viewsCount: 24980,
      fieldVisibility: { workHistory: 'public', schoolHistory: 'public', placesLived: 'public', interests: 'public' },
      createdAt: hoursAgo(220),
      updatedAt: hoursAgo(3),
      role: 'user',
    },
    {
      uid: 'u-larry',
      displayName: 'Larry Page',
      photoURL: makeAvatar('LP', '#00695c', '#26a69a'),
      coverURL: makeCover('#004d40', '#00796b', '#4db6ac', 'Moonshot Ideas'),
      tagline: 'Always working on things that feel slightly uncomfortable.',
      about: 'Interested in clean engineering, sustainable energy, and tools that make people smile.',
      workHistory: [{ role: 'Co-founder', company: 'Project X', period: '1998 - Present' }],
      schoolHistory: [{ school: 'Stanford University', major: 'Computer Science' }],
      placesLived: [{ city: 'Palo Alto, CA', current: true }],
      interests: ['Minimalist Architecture', 'Clean Energy', 'Space Exploration'],
      contributorLinks: [],
      otherProfiles: [],
      vanityUrl: '+LarryPage',
      verified: true,
      isPage: false,
      followersCount: 11200,
      viewsCount: 62500,
      fieldVisibility: { workHistory: 'public', schoolHistory: 'public', placesLived: 'public', interests: 'public' },
      createdAt: hoursAgo(215),
      updatedAt: hoursAgo(7),
      role: 'user',
    },
    {
      uid: 'u-sergey',
      displayName: 'Sergey Brin',
      photoURL: makeAvatar('SB', '#3949ab', '#5c6bc0'),
      coverURL: makeCover('#1a237e', '#303f9f', '#7986cb', 'Prototypes & Optics'),
      tagline: 'Testing wearable optics and lighter-than-air craft.',
      about: 'Sharing hands-on engineering prototypes, outdoor photography, and experimental hardware.',
      workHistory: [{ role: 'Co-founder', company: 'Advanced Prototypes Lab', period: '1998 - Present' }],
      schoolHistory: [{ school: 'Stanford University', major: 'Computer Science' }],
      placesLived: [{ city: 'Los Altos, CA', current: true }],
      interests: ['Optics', 'Photography', 'Space Exploration'],
      contributorLinks: [],
      otherProfiles: [],
      vanityUrl: '+SergeyBrin',
      verified: true,
      isPage: false,
      followersCount: 9810,
      viewsCount: 54300,
      fieldVisibility: { workHistory: 'public', schoolHistory: 'public', placesLived: 'public', interests: 'public' },
      createdAt: hoursAgo(212),
      updatedAt: hoursAgo(2),
      role: 'user',
    },
  ];

  const communities = [
    {
      id: 'comm-android',
      name: 'Android Developers',
      tagline: 'Material craft, NDK notes, and open handset engineering.',
      description: 'A welcoming community for Android builders sharing UI studies, profiling tricks, and hardware experiments.',
      coverURL: makeCover('#2e7d32', '#388e3c', '#81c784', 'Android Developers'),
      ownerId: 'u-vic',
      moderatorIds: ['u-vic', 'u-bradley'],
      memberIds: ['u-vic', 'u-bradley', 'u-leo', 'u-linus'],
      memberCount: 14280,
      categories: ['All posts', 'Architecture', 'Material Design', 'Showcase', 'Q&A'],
      isPublic: true,
      createdAt: hoursAgo(180),
      updatedAt: hoursAgo(3),
    },
    {
      id: 'comm-photo',
      name: 'Landscape Photography',
      tagline: 'Full-bleed vistas, golden-hour critiques, and Auto Awesome experiments.',
      description: 'Share high-resolution landscapes, camera settings, composition breakdowns, and darkroom workflows.',
      coverURL: makeCover('#263238', '#455a64', '#90a4ae', 'Landscape Photography'),
      ownerId: 'u-bradley',
      moderatorIds: ['u-bradley', 'u-sergey'],
      memberIds: ['u-bradley', 'u-sergey', 'u-vic', 'u-shatner'],
      memberCount: 28940,
      categories: ['All posts', 'Golden Hour', 'Mountains', 'Monochrome', 'Gear Talk'],
      isPublic: true,
      createdAt: hoursAgo(170),
      updatedAt: hoursAgo(2),
    },
    {
      id: 'comm-retro',
      name: 'Retro Computing',
      tagline: 'CRT glow, mechanical switches, and vintage microprocessor restoration.',
      description: 'Dedicated to restoring classic terminals, early UNIX workstations, 8-bit machines, and archival software.',
      coverURL: makeCover('#4e342e', '#6d4c41', '#a1887f', 'Retro Computing'),
      ownerId: 'u-linus',
      moderatorIds: ['u-linus', 'u-leo'],
      memberIds: ['u-linus', 'u-leo', 'u-larry'],
      memberCount: 9120,
      categories: ['All posts', 'Restorations', 'Terminals', '8-Bit', 'Schematics'],
      isPublic: true,
      createdAt: hoursAgo(160),
      updatedAt: hoursAgo(5),
    },
  ];

  const collections = [
    {
      id: 'col-arch',
      name: 'Minimalist Architecture',
      tagline: 'Light, concrete, proportion, and quiet civic spaces.',
      coverURL: makeScenePhoto('#37474f', '#607d8b', '#ffb74d', 'arch', 'Minimalist Architecture'),
      accentColor: '#455a64',
      ownerId: 'u-larry',
      ownerName: 'Larry Page',
      followerIds: ['u-larry', 'u-bradley', 'u-vic'],
      followerCount: 18420,
      isPublic: true,
      createdAt: hoursAgo(150),
      updatedAt: hoursAgo(4),
    },
    {
      id: 'col-gadgets',
      name: 'Classic Gadgets',
      tagline: 'Tactile dials, monochrome screens, and timeless industrial design.',
      coverURL: makeScenePhoto('#3e2723', '#6d4c41', '#69f0ae', 'retro', 'Classic Gadgets'),
      accentColor: '#ef6c00',
      ownerId: 'u-leo',
      ownerName: 'Leo Laporte',
      followerIds: ['u-leo', 'u-linus', 'u-sergey'],
      followerCount: 12650,
      isPublic: true,
      createdAt: hoursAgo(140),
      updatedAt: hoursAgo(3),
    },
    {
      id: 'col-space',
      name: 'Space Exploration',
      tagline: 'Telemetry snapshots, orbital photography, and planetary science.',
      coverURL: makeScenePhoto('#0d1b2a', '#1b263b', '#f4b400', 'space', 'Space Exploration'),
      accentColor: '#3367d6',
      ownerId: 'u-shatner',
      ownerName: 'William Shatner',
      followerIds: ['u-shatner', 'u-sergey', 'u-larry', 'u-vic'],
      followerCount: 34210,
      isPublic: true,
      createdAt: hoursAgo(135),
      updatedAt: hoursAgo(1),
    },
  ];

  const events = [
    {
      id: 'evt-photowalk',
      title: 'Mountain View Golden Hour Photo Walk',
      description: 'Bring your favorite prime lens or pocket camera for a relaxed 2-mile walk catching late afternoon shadows and Auto Awesome bursts.',
      theme: 'golden-hour',
      coverURL: makeScenePhoto('#b71c1c', '#f57c00', '#ffe082', 'mountains', 'Golden Hour Walk'),
      locationName: 'Shoreline Amphitheatre Overlook',
      locationAddress: 'Mountain View, CA',
      startTime: new Date(Date.now() + 2 * 24 * 3600 * 1000).toISOString(),
      endTime: new Date(Date.now() + 2 * 24 * 3600 * 1000 + 2 * 3600 * 1000).toISOString(),
      ownerId: 'u-bradley',
      ownerName: 'Bradley Horowitz',
      goingIds: ['u-bradley', 'u-vic', 'u-sergey'],
      maybeIds: ['u-leo'],
      noIds: [],
      invitedEmails: [],
      partyModeActive: true,
      partyPhotos: [
        {
          id: 'pp-1',
          url: makeScenePhoto('#4a148c', '#d81b60', '#ffd54f', 'mountains', 'First Light Test Shot'),
          caption: 'Scouting the ridge reflection before everyone arrives.',
          uploaderId: 'u-sergey',
          uploaderName: 'Sergey Brin',
          createdAt: hoursAgo(6),
        },
        {
          id: 'pp-2',
          url: makeScenePhoto('#1a237e', '#00838f', '#80deea', 'circles', 'Lens Flare Check'),
          caption: 'Testing tripod height near the lagoon.',
          uploaderId: 'u-bradley',
          uploaderName: 'Bradley Horowitz',
          createdAt: hoursAgo(4),
        },
      ],
      isPublic: true,
      createdAt: hoursAgo(120),
      updatedAt: hoursAgo(4),
    },
    {
      id: 'evt-hangout-night',
      title: 'Classic Web Hangout Night',
      description: 'An open multi-guest Hangout On Air celebrating crisp typography, instant Circles sharing, and retro arcade tournaments.',
      theme: 'midnight-studio',
      coverURL: makeCover('#1a237e', '#283593', '#dd4b39', 'Hangout Night'),
      locationName: 'Live On Air Studio',
      locationAddress: 'Online Hangout Room',
      startTime: new Date(Date.now() + 5 * 24 * 3600 * 1000).toISOString(),
      endTime: new Date(Date.now() + 5 * 24 * 3600 * 1000 + 90 * 60 * 1000).toISOString(),
      ownerId: 'u-leo',
      ownerName: 'Leo Laporte',
      goingIds: ['u-leo', 'u-shatner', 'u-vic'],
      maybeIds: ['u-linus'],
      noIds: [],
      invitedEmails: [],
      partyModeActive: false,
      partyPhotos: [
        {
          id: 'pp-3',
          url: makeScenePhoto('#212121', '#424242', '#dd4b39', 'retro', 'Broadcast Desk'),
          caption: 'Lower-third graphics dialed in for Friday.',
          uploaderId: 'u-leo',
          uploaderName: 'Leo Laporte',
          createdAt: hoursAgo(12),
        },
      ],
      isPublic: true,
      createdAt: hoursAgo(110),
      updatedAt: hoursAgo(12),
    },
  ];

  const pages = [
    {
      id: 'page-android',
      name: 'Android',
      category: 'Product or Brand',
      tagline: 'Open, customizable, built for makers everywhere.',
      about: 'Official updates, developer stories, and design showcases from the Android team.',
      avatarURL: makeAvatar('AN', '#558b2f', '#7cb342'),
      coverURL: makeCover('#33691e', '#558b2f', '#9ccc65', 'Android Official Page'),
      website: 'https://android.example',
      ownerId: 'u-vic',
      followerIds: ['u-vic', 'u-bradley', 'u-linus', 'u-leo'],
      followerCount: 241000,
      plusOneBy: ['u-vic', 'u-bradley', 'u-leo'],
      plusOneCount: 3,
      verified: true,
      isPublic: true,
      createdAt: hoursAgo(200),
      updatedAt: hoursAgo(4),
    },
    {
      id: 'page-gplus',
      name: 'Google+ Project',
      category: 'Company / Institution',
      tagline: 'Real-life sharing, rethought for the web.',
      about: 'Release highlights, Ripples studies, Auto Awesome notes, and Hangouts On Air programming.',
      avatarURL: makeAvatar('g+', '#c53929', '#e53935'),
      coverURL: makeCover('#8e241b', '#dd4b39', '#ef9a9a', 'Google+ Project'),
      website: 'https://plus.example',
      ownerId: 'u-bradley',
      followerIds: ['u-vic', 'u-bradley', 'u-larry', 'u-sergey', 'u-shatner'],
      followerCount: 412000,
      plusOneBy: ['u-vic', 'u-bradley', 'u-larry', 'u-sergey'],
      plusOneCount: 4,
      verified: true,
      isPublic: true,
      createdAt: hoursAgo(205),
      updatedAt: hoursAgo(1),
    },
  ];

  // Posts — including a rich 3-generation, multi-language Ripples reshare tree!
  const posts = [
    {
      id: 'post-ripples-root',
      authorId: 'u-vic',
      authorName: 'Vic Gundotra',
      authorAvatar: makeAvatar('VG', '#c53929', '#dd4b39'),
      authorVerified: true,
      content:
        'Today we are opening up **Ripples** so anyone can watch how a public idea travels across *Circles*, languages, and communities.\n\nShare something worth thinking about and trace every conversation branching outward. #GooglePlus #Ripples #SocialWeb',
      mediaUrls: [makeScenePhoto('#b71c1c', '#dd4b39', '#f4b400', 'circles', 'Google+ Ripples — Idea Propagation')],
      mediaType: 'photo',
      linkPreview: null,
      poll: null,
      location: null,
      hashtags: ['googleplus', 'ripples', 'socialweb'],
      mentionedUserIds: ['u-bradley'],
      visibility: 'public',
      circleIds: [],
      allowedUserIds: [],
      plusOneBy: ['u-bradley', 'u-leo', 'u-linus', 'u-sergey', 'u-larry', 'u-shatner'],
      plusOneCount: 6,
      commentsCount: 3,
      reshareCount: 6,
      commentsLocked: false,
      resharesDisabled: false,
      isPinned: true,
      language: 'en',
      createdAt: hoursAgo(30),
      updatedAt: hoursAgo(2),
    },
    {
      id: 'post-ripples-g1-bradley',
      authorId: 'u-bradley',
      authorName: 'Bradley Horowitz',
      authorAvatar: makeAvatar('BH', '#3367d6', '#4285f4'),
      authorVerified: true,
      content:
        'Seeing how a single sketch propagates through independent thinkers is why public + Circle conversations feel so different. Try zooming into the Ripples graph on this post! #Ripples #GooglePlus',
      mediaUrls: [],
      mediaType: 'none',
      linkPreview: null,
      poll: null,
      location: null,
      hashtags: ['ripples', 'googleplus'],
      mentionedUserIds: ['u-vic'],
      visibility: 'public',
      circleIds: [],
      allowedUserIds: [],
      parentPostId: 'post-ripples-root',
      rootPostId: 'post-ripples-root',
      reshareNote: 'Great framing from +Vic Gundotra on why social graphs deserve transparency.',
      plusOneBy: ['u-vic', 'u-sergey', 'u-larry'],
      plusOneCount: 3,
      commentsCount: 1,
      reshareCount: 1,
      commentsLocked: false,
      resharesDisabled: false,
      isPinned: false,
      language: 'en',
      createdAt: hoursAgo(26),
      updatedAt: hoursAgo(26),
    },
    {
      id: 'post-ripples-g1-leo',
      authorId: 'u-leo',
      authorName: 'Leo Laporte',
      authorAvatar: makeAvatar('LL', '#ef6c00', '#f4b400'),
      authorVerified: true,
      content:
        '¡Increíble ver las ondas en tiempo real! Compartiendo esta conversación con nuestra comunidad de radio y tecnología. #Ripples #GooglePlus',
      mediaUrls: [],
      mediaType: 'none',
      linkPreview: null,
      poll: null,
      location: null,
      hashtags: ['ripples', 'googleplus'],
      mentionedUserIds: ['u-vic'],
      visibility: 'public',
      circleIds: [],
      allowedUserIds: [],
      parentPostId: 'post-ripples-root',
      rootPostId: 'post-ripples-root',
      reshareNote: 'Discussing this live during Sunday studio prep.',
      plusOneBy: ['u-vic', 'u-shatner'],
      plusOneCount: 2,
      commentsCount: 1,
      reshareCount: 1,
      commentsLocked: false,
      resharesDisabled: false,
      isPinned: false,
      language: 'es',
      createdAt: hoursAgo(24),
      updatedAt: hoursAgo(24),
    },
    {
      id: 'post-ripples-g1-linus',
      authorId: 'u-linus',
      authorName: 'Linus Torvalds',
      authorAvatar: makeAvatar('LT', '#2e7d32', '#0f9d58'),
      authorVerified: true,
      content:
        'Une visualisation de graphe claire bat toujours un fil algorithmique opaque. Simple, direct, et lisible. #Ripples #Systems',
      mediaUrls: [],
      mediaType: 'none',
      linkPreview: null,
      poll: null,
      location: null,
      hashtags: ['ripples', 'systems'],
      mentionedUserIds: [],
      visibility: 'public',
      circleIds: [],
      allowedUserIds: [],
      parentPostId: 'post-ripples-root',
      rootPostId: 'post-ripples-root',
      reshareNote: 'Credit where due: this actually makes large comment trees comprehensible.',
      plusOneBy: ['u-vic', 'u-bradley', 'u-leo'],
      plusOneCount: 3,
      commentsCount: 1,
      reshareCount: 0,
      commentsLocked: false,
      resharesDisabled: false,
      isPinned: false,
      language: 'fr',
      createdAt: hoursAgo(22),
      updatedAt: hoursAgo(22),
    },
    {
      id: 'post-ripples-g2-sergey',
      authorId: 'u-sergey',
      authorName: 'Sergey Brin',
      authorAvatar: makeAvatar('SB', '#3949ab', '#5c6bc0'),
      authorVerified: true,
      content:
        'Faszinierend, wie sich Ideen über Zeitzonen hinweg vernetzen. So sollten Gespräche im Web aussehen! #Ripples #GooglePlus',
      mediaUrls: [],
      mediaType: 'none',
      linkPreview: null,
      poll: null,
      location: null,
      hashtags: ['ripples', 'googleplus'],
      mentionedUserIds: ['u-bradley'],
      visibility: 'public',
      circleIds: [],
      allowedUserIds: [],
      parentPostId: 'post-ripples-g1-bradley',
      rootPostId: 'post-ripples-root',
      reshareNote: 'Echoing +Bradley Horowitz — clean graph structure wins.',
      plusOneBy: ['u-larry', 'u-bradley'],
      plusOneCount: 2,
      commentsCount: 0,
      reshareCount: 1,
      commentsLocked: false,
      resharesDisabled: false,
      isPinned: false,
      language: 'de',
      createdAt: hoursAgo(18),
      updatedAt: hoursAgo(18),
    },
    {
      id: 'post-ripples-g2-shatner',
      authorId: 'u-shatner',
      authorName: 'William Shatner',
      authorAvatar: makeAvatar('WS', '#6a1b9a', '#ab47bc'),
      authorVerified: true,
      content:
        '宇宙から見ても、アイデアの波紋は本当に美しいですね！素晴らしいシェアをありがとう。 #Ripples #Space',
      mediaUrls: [],
      mediaType: 'none',
      linkPreview: null,
      poll: null,
      location: null,
      hashtags: ['ripples', 'space'],
      mentionedUserIds: ['u-leo'],
      visibility: 'public',
      circleIds: [],
      allowedUserIds: [],
      parentPostId: 'post-ripples-g1-leo',
      rootPostId: 'post-ripples-root',
      reshareNote: 'Amplifying from Los Angeles — love the multilingual reach!',
      plusOneBy: ['u-leo', 'u-vic'],
      plusOneCount: 2,
      commentsCount: 0,
      reshareCount: 0,
      commentsLocked: false,
      resharesDisabled: false,
      isPinned: false,
      language: 'ja',
      createdAt: hoursAgo(15),
      updatedAt: hoursAgo(15),
    },
    {
      id: 'post-ripples-g3-larry',
      authorId: 'u-larry',
      authorName: 'Larry Page',
      authorAvatar: makeAvatar('LP', '#00695c', '#26a69a'),
      authorVerified: true,
      content:
        'Third generation of this ripple and the signal is stronger than the noise. Let us keep building calm, expressive spaces on the web. #GooglePlus #Minimalism #Ripples',
      mediaUrls: [],
      mediaType: 'none',
      linkPreview: null,
      poll: null,
      location: null,
      hashtags: ['googleplus', 'minimalism', 'ripples'],
      mentionedUserIds: ['u-sergey', 'u-vic'],
      visibility: 'public',
      circleIds: [],
      allowedUserIds: [],
      parentPostId: 'post-ripples-g2-sergey',
      rootPostId: 'post-ripples-root',
      reshareNote: 'Passing this along after +Sergey Brin flagged the thread.',
      plusOneBy: ['u-vic', 'u-bradley', 'u-sergey'],
      plusOneCount: 3,
      commentsCount: 1,
      reshareCount: 0,
      commentsLocked: false,
      resharesDisabled: false,
      isPinned: false,
      language: 'en',
      createdAt: hoursAgo(11),
      updatedAt: hoursAgo(11),
    },
    {
      id: 'post-photo-sierras',
      authorId: 'u-sergey',
      authorName: 'Sergey Brin',
      authorAvatar: makeAvatar('SB', '#3949ab', '#5c6bc0'),
      authorVerified: true,
      content:
        'Early ridge mist before sunrise. Tried a gentle **Auto Awesome** HDR pass to hold both the snow highlight and valley shadows. #Photography #AutoAwesome #Landscape',
      mediaUrls: [makeScenePhoto('#1a237e', '#455a64', '#ffd54f', 'mountains', 'Sierra Dawn — Auto Awesome HDR')],
      mediaType: 'photo',
      linkPreview: null,
      poll: null,
      location: null,
      hashtags: ['photography', 'autoawesome', 'landscape'],
      mentionedUserIds: [],
      visibility: 'public',
      circleIds: [],
      allowedUserIds: [],
      communityId: 'comm-photo',
      communityCategory: 'Mountains',
      plusOneBy: ['u-bradley', 'u-vic', 'u-linus', 'u-shatner'],
      plusOneCount: 4,
      commentsCount: 2,
      reshareCount: 0,
      commentsLocked: false,
      resharesDisabled: false,
      isPinned: false,
      language: 'en',
      createdAt: hoursAgo(9),
      updatedAt: hoursAgo(9),
    },
    {
      id: 'post-poll-era',
      authorId: 'u-bradley',
      authorName: 'Bradley Horowitz',
      authorAvatar: makeAvatar('BH', '#3367d6', '#4285f4'),
      authorVerified: true,
      content:
        'Quick poll for the stream: which classic Google+ shell do you reach for first? Try toggling the **Era Switcher** in the header! #GooglePlus #Design',
      mediaUrls: [],
      mediaType: 'poll',
      linkPreview: null,
      poll: {
        question: 'Favorite Google+ layout era?',
        options: [
          { id: 'opt-2012', label: '2012 Classic (sandbar + left ribbon)', votes: ['u-vic', 'u-linus', 'u-leo'] },
          { id: 'opt-2015', label: '2015 Redesign (bold red + cards)', votes: ['u-bradley', 'u-larry'] },
        ],
        multiSelect: false,
      },
      location: null,
      hashtags: ['googleplus', 'design'],
      mentionedUserIds: [],
      visibility: 'public',
      circleIds: [],
      allowedUserIds: [],
      plusOneBy: ['u-vic', 'u-leo'],
      plusOneCount: 2,
      commentsCount: 1,
      reshareCount: 0,
      commentsLocked: false,
      resharesDisabled: false,
      isPinned: false,
      language: 'en',
      createdAt: hoursAgo(7),
      updatedAt: hoursAgo(7),
    },
    {
      id: 'post-retro-terminal',
      authorId: 'u-linus',
      authorName: 'Linus Torvalds',
      authorAvatar: makeAvatar('LT', '#2e7d32', '#0f9d58'),
      authorVerified: true,
      content:
        'Finally replaced the capacitors on a 1989 monochrome terminal. Phosphor crispness still puts half of modern anti-aliasing to shame. #RetroComputing #ClassicGadgets',
      mediaUrls: [makeScenePhoto('#263238', '#37474f', '#00e676', 'retro', '1989 Phosphor Terminal')],
      mediaType: 'photo',
      linkPreview: null,
      poll: null,
      location: null,
      hashtags: ['retrocomputing', 'classicgadgets'],
      mentionedUserIds: ['u-leo'],
      visibility: 'public',
      circleIds: [],
      allowedUserIds: [],
      communityId: 'comm-retro',
      communityCategory: 'Restorations',
      collectionId: 'col-gadgets',
      plusOneBy: ['u-leo', 'u-sergey', 'u-vic'],
      plusOneCount: 3,
      commentsCount: 1,
      reshareCount: 0,
      commentsLocked: false,
      resharesDisabled: false,
      isPinned: false,
      language: 'en',
      createdAt: hoursAgo(5),
      updatedAt: hoursAgo(5),
    },
    {
      id: 'post-arch-collection',
      authorId: 'u-larry',
      authorName: 'Larry Page',
      authorAvatar: makeAvatar('LP', '#00695c', '#26a69a'),
      authorVerified: true,
      content:
        'Daylight wells and calm concrete spans — curating a few favorite civic geometry studies in **Minimalist Architecture**. #Minimalism #Architecture',
      mediaUrls: [makeScenePhoto('#37474f', '#546e7a', '#ffca28', 'arch', 'Quiet Courtyard Geometry')],
      mediaType: 'photo',
      linkPreview: null,
      poll: null,
      location: null,
      hashtags: ['minimalism', 'architecture'],
      mentionedUserIds: [],
      visibility: 'public',
      circleIds: [],
      allowedUserIds: [],
      collectionId: 'col-arch',
      plusOneBy: ['u-bradley', 'u-vic'],
      plusOneCount: 2,
      commentsCount: 0,
      reshareCount: 0,
      commentsLocked: false,
      resharesDisabled: false,
      isPinned: false,
      language: 'en',
      createdAt: hoursAgo(4),
      updatedAt: hoursAgo(4),
    },
    {
      id: 'post-space-page',
      authorId: 'u-shatner',
      authorName: 'William Shatner',
      authorAvatar: makeAvatar('WS', '#6a1b9a', '#ab47bc'),
      authorVerified: true,
      content:
        'Join us live in **Hangouts On Air** this week to swap astronomy shots and Q&A from the studio. Drop your questions right into the Spectator Q&A queue! #Space #Hangouts #Android',
      mediaUrls: [makeScenePhoto('#0d1b2a', '#240046', '#ffd166', 'space', 'Orbital Perspective')],
      mediaType: 'photo',
      linkPreview: null,
      poll: null,
      location: null,
      hashtags: ['space', 'hangouts', 'android'],
      mentionedUserIds: [],
      visibility: 'public',
      circleIds: [],
      allowedUserIds: [],
      collectionId: 'col-space',
      eventId: 'evt-hangout-night',
      plusOneBy: ['u-vic', 'u-leo', 'u-sergey', 'u-larry'],
      plusOneCount: 4,
      commentsCount: 1,
      reshareCount: 0,
      commentsLocked: false,
      resharesDisabled: false,
      isPinned: false,
      language: 'en',
      createdAt: hoursAgo(2),
      updatedAt: hoursAgo(2),
    },
    {
      id: 'post-android-page',
      authorId: 'u-vic',
      authorName: 'Vic Gundotra',
      authorAvatar: makeAvatar('VG', '#c53929', '#dd4b39'),
      authorVerified: true,
      asPageId: 'page-android',
      asPageName: 'Android',
      content:
        'Posting directly as the **Android** Brand Page: snappy 60fps card layouts and clean tactile controls make mobile streams feel effortless. #Android #Design',
      mediaUrls: [],
      mediaType: 'link',
      linkPreview: {
        url: 'https://android.example/design-principles',
        title: 'Android Design Principles',
        description: 'Enchant me, simplify my life, and make me amazing.',
        domain: 'android.example',
      },
      poll: null,
      location: null,
      hashtags: ['android', 'design'],
      mentionedUserIds: [],
      visibility: 'public',
      circleIds: [],
      allowedUserIds: [],
      communityId: 'comm-android',
      communityCategory: 'Material Design',
      plusOneBy: ['u-bradley', 'u-leo'],
      plusOneCount: 2,
      commentsCount: 0,
      reshareCount: 0,
      commentsLocked: false,
      resharesDisabled: false,
      isPinned: false,
      language: 'en',
      createdAt: hoursAgo(1),
      updatedAt: hoursAgo(1),
    },
  ];

  const comments = [
    { id: 'c-1', postId: 'post-ripples-root', postVisibility: 'public', postAuthorId: 'u-vic', postAllowedUserIds: [], authorId: 'u-bradley', authorName: 'Bradley Horowitz', authorAvatar: makeAvatar('BH', '#3367d6', '#4285f4'), authorVerified: true, text: 'The multi-language breakdown makes global discussions come alive.', plusOneBy: ['u-vic'], plusOneCount: 1, createdAt: hoursAgo(28) },
    { id: 'c-2', postId: 'post-ripples-root', postVisibility: 'public', postAuthorId: 'u-vic', postAllowedUserIds: [], authorId: 'u-leo', authorName: 'Leo Laporte', authorAvatar: makeAvatar('LL', '#ef6c00', '#f4b400'), authorVerified: true, text: 'We are definitely showing this on the big monitor during the live stream.', plusOneBy: ['u-vic', 'u-bradley'], plusOneCount: 2, createdAt: hoursAgo(25) },
    { id: 'c-3', postId: 'post-ripples-root', postVisibility: 'public', postAuthorId: 'u-vic', postAllowedUserIds: [], authorId: 'u-sergey', authorName: 'Sergey Brin', authorAvatar: makeAvatar('SB', '#3949ab', '#5c6bc0'), authorVerified: true, text: 'Love how fast the timeline scrubber replays the burst.', plusOneBy: [], plusOneCount: 0, createdAt: hoursAgo(20) },
    { id: 'c-4', postId: 'post-ripples-g1-bradley', postVisibility: 'public', postAuthorId: 'u-bradley', postAllowedUserIds: [], authorId: 'u-vic', authorName: 'Vic Gundotra', authorAvatar: makeAvatar('VG', '#c53929', '#dd4b39'), authorVerified: true, text: 'Thanks Bradley! Wait until you see the third-generation branch.', plusOneBy: [], plusOneCount: 0, createdAt: hoursAgo(23) },
    { id: 'c-5', postId: 'post-ripples-g1-leo', postVisibility: 'public', postAuthorId: 'u-leo', postAllowedUserIds: [], authorId: 'u-shatner', authorName: 'William Shatner', authorAvatar: makeAvatar('WS', '#6a1b9a', '#ab47bc'), authorVerified: true, text: '¡Fantástico!', plusOneBy: ['u-leo'], plusOneCount: 1, createdAt: hoursAgo(21) },
    { id: 'c-6', postId: 'post-ripples-g1-linus', postVisibility: 'public', postAuthorId: 'u-linus', postAllowedUserIds: [], authorId: 'u-leo', authorName: 'Leo Laporte', authorAvatar: makeAvatar('LL', '#ef6c00', '#f4b400'), authorVerified: true, text: 'Hear, hear.', plusOneBy: [], plusOneCount: 0, createdAt: hoursAgo(19) },
    { id: 'c-7', postId: 'post-ripples-g3-larry', postVisibility: 'public', postAuthorId: 'u-larry', postAllowedUserIds: [], authorId: 'u-vic', authorName: 'Vic Gundotra', authorAvatar: makeAvatar('VG', '#c53929', '#dd4b39'), authorVerified: true, text: 'Full circle — three generations deep.', plusOneBy: ['u-larry'], plusOneCount: 1, createdAt: hoursAgo(10) },
    { id: 'c-8', postId: 'post-photo-sierras', postVisibility: 'public', postAuthorId: 'u-sergey', postAllowedUserIds: [], authorId: 'u-bradley', authorName: 'Bradley Horowitz', authorAvatar: makeAvatar('BH', '#3367d6', '#4285f4'), authorVerified: true, text: 'Those snow highlights held up cleanly.', plusOneBy: ['u-sergey'], plusOneCount: 1, createdAt: hoursAgo(8) },
    { id: 'c-9', postId: 'post-photo-sierras', postVisibility: 'public', postAuthorId: 'u-sergey', postAllowedUserIds: [], authorId: 'u-linus', authorName: 'Linus Torvalds', authorAvatar: makeAvatar('LT', '#2e7d32', '#0f9d58'), authorVerified: true, text: 'Nice restraint on the saturation slider.', plusOneBy: [], plusOneCount: 0, createdAt: hoursAgo(7) },
    { id: 'c-10', postId: 'post-poll-era', postVisibility: 'public', postAuthorId: 'u-bradley', postAllowedUserIds: [], authorId: 'u-leo', authorName: 'Leo Laporte', authorAvatar: makeAvatar('LL', '#ef6c00', '#f4b400'), authorVerified: true, text: '2012 sandbar forever, though the 2015 red top bar looks sharp too!', plusOneBy: ['u-bradley'], plusOneCount: 1, createdAt: hoursAgo(6) },
    { id: 'c-11', postId: 'post-retro-terminal', postVisibility: 'public', postAuthorId: 'u-linus', postAllowedUserIds: [], authorId: 'u-leo', authorName: 'Leo Laporte', authorAvatar: makeAvatar('LL', '#ef6c00', '#f4b400'), authorVerified: true, text: 'Green phosphor or amber?', plusOneBy: ['u-linus'], plusOneCount: 1, createdAt: hoursAgo(4) },
    { id: 'c-12', postId: 'post-space-page', postVisibility: 'public', postAuthorId: 'u-shatner', postAllowedUserIds: [], authorId: 'u-sergey', authorName: 'Sergey Brin', authorAvatar: makeAvatar('SB', '#3949ab', '#5c6bc0'), authorVerified: true, text: 'Count me in for the Q&A segment!', plusOneBy: ['u-shatner'], plusOneCount: 1, createdAt: hoursAgo(1) },
  ];

  const photos = [
    {
      id: 'photo-1',
      ownerId: 'u-sergey',
      ownerName: 'Sergey Brin',
      albumName: 'Sierra Dawn',
      caption: 'First ridge glow enhanced with Auto Awesome HDR.',
      dataUrl: makeScenePhoto('#1a237e', '#455a64', '#ffd54f', 'mountains', 'Sierra Dawn'),
      originalFilter: 'none',
      enhancements: { brightness: 108, contrast: 112, saturation: 110, warmth: 12, filter: 'auto-awesome' },
      isAutoAwesome: true,
      autoAwesomeType: 'HDR',
      eventId: 'evt-photowalk',
      isPublic: true,
      plusOneBy: ['u-bradley', 'u-vic'],
      plusOneCount: 2,
      createdAt: hoursAgo(9),
    },
    {
      id: 'photo-2',
      ownerId: 'u-larry',
      ownerName: 'Larry Page',
      albumName: 'Architectural Geometry',
      caption: 'Afternoon shadow line across brushed concrete.',
      dataUrl: makeScenePhoto('#37474f', '#546e7a', '#ffca28', 'arch', 'Shadow Span'),
      originalFilter: 'none',
      enhancements: { brightness: 102, contrast: 118, saturation: 92, filter: 'crisp' },
      isAutoAwesome: false,
      isPublic: true,
      plusOneBy: ['u-vic'],
      plusOneCount: 1,
      createdAt: hoursAgo(8),
    },
    {
      id: 'photo-3',
      ownerId: 'u-linus',
      ownerName: 'Linus Torvalds',
      albumName: 'Retro Hardware',
      caption: 'Post-recap phosphor glow test.',
      dataUrl: makeScenePhoto('#263238', '#37474f', '#00e676', 'retro', 'CRT Glow'),
      originalFilter: 'none',
      enhancements: { brightness: 105, contrast: 125, saturation: 115, filter: 'studio' },
      isAutoAwesome: false,
      isPublic: true,
      plusOneBy: ['u-leo', 'u-sergey'],
      plusOneCount: 2,
      createdAt: hoursAgo(6),
    },
    {
      id: 'photo-4',
      ownerId: 'u-shatner',
      ownerName: 'William Shatner',
      albumName: 'Orbital Studies',
      caption: 'Ring system stylized for Friday Hangout On Air.',
      dataUrl: makeScenePhoto('#0d1b2a', '#240046', '#ffd166', 'space', 'Ring Horizon'),
      originalFilter: 'none',
      enhancements: { brightness: 104, contrast: 110, saturation: 120, filter: 'drama' },
      isAutoAwesome: true,
      autoAwesomeType: 'Enhance',
      eventId: 'evt-hangout-night',
      isPublic: true,
      plusOneBy: ['u-vic', 'u-larry'],
      plusOneCount: 2,
      createdAt: hoursAgo(5),
    },
    {
      id: 'photo-5',
      ownerId: 'u-bradley',
      ownerName: 'Bradley Horowitz',
      albumName: 'Mountain View Walk',
      caption: 'Soft golden light over the bay trails.',
      dataUrl: makeScenePhoto('#b71c1c', '#f57c00', '#ffe082', 'mountains', 'Golden Ridge'),
      originalFilter: 'none',
      enhancements: { brightness: 106, contrast: 104, saturation: 114, warmth: 18, filter: 'warm' },
      isAutoAwesome: true,
      autoAwesomeType: 'Pano',
      eventId: 'evt-photowalk',
      isPublic: true,
      plusOneBy: ['u-sergey'],
      plusOneCount: 1,
      createdAt: hoursAgo(4),
    },
    {
      id: 'photo-6',
      ownerId: 'u-vic',
      ownerName: 'Vic Gundotra',
      albumName: 'Google+ Launch',
      caption: 'Circle rings study for the classic stream.',
      dataUrl: makeScenePhoto('#b71c1c', '#dd4b39', '#f4b400', 'circles', 'Circles Study'),
      originalFilter: 'none',
      enhancements: { brightness: 100, contrast: 108, saturation: 105, filter: 'none' },
      isAutoAwesome: false,
      isPublic: true,
      plusOneBy: ['u-bradley', 'u-leo', 'u-larry'],
      plusOneCount: 3,
      createdAt: hoursAgo(3),
    },
  ];

  const hangoutRooms = [
    {
      id: 'hangout-live-1',
      title: 'Classic Web Design & Social Architecture — Live On Air',
      hostId: 'u-bradley',
      hostName: 'Bradley Horowitz',
      hostAvatar: makeAvatar('BH', '#3367d6', '#4285f4'),
      isOnAir: true,
      status: 'live',
      participantIds: ['u-bradley', 'u-vic', 'u-leo'],
      lowerThirdText: 'Bradley Horowitz — Circles & Hangouts On Air',
      activeProp: 'none',
      spectatorQA: [
        {
          id: 'qa-1',
          authorId: 'u-leo',
          authorName: 'Leo Laporte',
          question: 'How do you keep small Circle discussions cozy as communities grow?',
          answered: false,
          votes: 14,
          createdAt: hoursAgo(1),
        },
        {
          id: 'qa-2',
          authorId: 'u-shatner',
          authorName: 'William Shatner',
          question: 'Can we get more playful Hangout hats next release?',
          answered: true,
          votes: 22,
          createdAt: hoursAgo(2),
        },
      ],
      applauseCount: 48,
      isPublic: true,
      createdAt: hoursAgo(3),
      updatedAt: hoursAgo(1),
    },
    {
      id: 'hangout-lounge-2',
      title: 'Weekend Photo Critique Hangout',
      hostId: 'u-sergey',
      hostName: 'Sergey Brin',
      hostAvatar: makeAvatar('SB', '#3949ab', '#5c6bc0'),
      isOnAir: false,
      status: 'open',
      participantIds: ['u-sergey', 'u-vic'],
      lowerThirdText: 'Sergey Brin — Optics & Golden Hour Critique',
      activeProp: 'none',
      spectatorQA: [],
      applauseCount: 11,
      isPublic: true,
      createdAt: hoursAgo(6),
      updatedAt: hoursAgo(2),
    },
  ];

  const hangoutMessages = {
    'hangout-live-1': [
      { id: 'hm-1', senderId: 'u-bradley', senderName: 'Bradley Horowitz', senderAvatar: makeAvatar('BH', '#3367d6', '#4285f4'), text: 'Welcome everyone to our Live On Air broadcast! Drop Q&A questions anytime.', createdAt: hoursAgo(2) },
      { id: 'hm-2', senderId: 'u-vic', senderName: 'Vic Gundotra', senderAvatar: makeAvatar('VG', '#c53929', '#dd4b39'), text: 'Checking audio levels — lower-third looks crisp from Mountain View.', createdAt: hoursAgo(1.5) },
      { id: 'hm-3', senderId: 'u-leo', senderName: 'Leo Laporte', senderAvatar: makeAvatar('LL', '#ef6c00', '#f4b400'), text: 'Applause button works great — loving the Huddle chat!', createdAt: hoursAgo(1) },
    ],
    'hangout-lounge-2': [
      { id: 'hm-4', senderId: 'u-sergey', senderName: 'Sergey Brin', senderAvatar: makeAvatar('SB', '#3949ab', '#5c6bc0'), text: 'Share a shot from this weekend and we will walk through exposure together.', createdAt: hoursAgo(2) },
    ],
  };

  const gameScores = [
    { id: 'gs-1', gameId: 'plus-birds', userId: 'u-leo', userName: 'Leo Laporte', userAvatar: makeAvatar('LL', '#ef6c00', '#f4b400'), score: 4200, createdAt: hoursAgo(10) },
    { id: 'gs-2', gameId: 'plus-birds', userId: 'u-shatner', userName: 'William Shatner', userAvatar: makeAvatar('WS', '#6a1b9a', '#ab47bc'), score: 3850, createdAt: hoursAgo(8) },
    { id: 'gs-3', gameId: 'circle-gems', userId: 'u-bradley', userName: 'Bradley Horowitz', userAvatar: makeAvatar('BH', '#3367d6', '#4285f4'), score: 6100, createdAt: hoursAgo(12) },
    { id: 'gs-4', gameId: 'circle-gems', userId: 'u-vic', userName: 'Vic Gundotra', userAvatar: makeAvatar('VG', '#c53929', '#dd4b39'), score: 5400, createdAt: hoursAgo(7) },
    { id: 'gs-5', gameId: 'plus-invaders', userId: 'u-linus', userName: 'Linus Torvalds', userAvatar: makeAvatar('LT', '#2e7d32', '#0f9d58'), score: 7900, createdAt: hoursAgo(15) },
    { id: 'gs-6', gameId: 'plus-invaders', userId: 'u-sergey', userName: 'Sergey Brin', userAvatar: makeAvatar('SB', '#3949ab', '#5c6bc0'), score: 6450, createdAt: hoursAgo(6) },
  ];

  return { users, communities, collections, events, pages, posts, comments, photos, hangoutRooms, hangoutMessages, gameScores };
}

async function fetchSeedLocalReviews() {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) return [];
  try {
    const resp = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.location',
      },
      body: JSON.stringify({
        textQuery: 'San Francisco coffee cafe',
        pageSize: 3,
      }),
    });
    if (!resp.ok) {
      console.warn(`Skipping local_reviews seed: Places API returned ${resp.status}`);
      return [];
    }
    const data = await resp.json();
    const places = (data?.places ?? []).filter((p) => p?.id && p?.location && p?.displayName?.text);
    const authors = [
      { id: 'u-bradley', name: 'Bradley Horowitz', avatar: makeAvatar('BH', '#3367d6', '#4285f4'), food: 27, decor: 25, service: 26, cost: 2, quote: 'Bright corner espresso bar with calm acoustics.', text: 'A favorite stop before morning product reviews — balanced pour-over and roomy tables.' },
      { id: 'u-leo', name: 'Leo Laporte', avatar: makeAvatar('LL', '#ef6c00', '#f4b400'), food: 25, decor: 24, service: 27, cost: 2, quote: 'Friendly baristas and reliable espresso.', text: 'Solid spot to edit show notes over a cappuccino. Quick counter service even during peak hours.' },
      { id: 'u-vic', name: 'Vic Gundotra', avatar: makeAvatar('VG', '#c53929', '#dd4b39'), food: 26, decor: 26, service: 24, cost: 3, quote: 'Great natural light for sketching ideas.', text: 'Excellent morning pastries and a crisp courtyard layout that photographs nicely.' },
    ];
    return places.slice(0, 3).map((p, idx) => {
      const a = authors[idx % authors.length];
      return {
        id: `lr-seed-${idx + 1}`,
        placeId: p.id,
        placeName: p.displayName.text,
        placeAddress: p.formattedAddress || '',
        lat: p.location.latitude,
        lng: p.location.longitude,
        authorId: a.id,
        authorName: a.name,
        authorAvatar: a.avatar,
        foodScore: a.food,
        decorScore: a.decor,
        serviceScore: a.service,
        costTier: a.cost,
        quoteSummary: a.quote,
        reviewText: a.text,
        isPublic: true,
        plusOneBy: ['u-vic'],
        plusOneCount: 1,
        createdAt: hoursAgo(14 - idx * 3),
      };
    });
  } catch (err) {
    console.warn('Skipping local_reviews seed (Places lookup failed):', err?.message || err);
    return [];
  }
}

let seedPromise = null;
let seededVerified = false;

async function fetchAllDocs(collectionRef) {
  const all = [];
  let lastDoc = null;
  while (true) {
    let q = collectionRef.orderBy(FieldPath.documentId()).limit(500);
    if (lastDoc) q = q.startAfter(lastDoc);
    const snap = await q.get();
    if (snap.empty) break;
    all.push(...snap.docs);
    if (snap.size < 500) break;
    lastDoc = snap.docs[snap.docs.length - 1];
  }
  return all;
}

const SEEDED_FOLLOWER_BASELINES = new Map([
  ['u-vic', 4820],
  ['u-bradley', 3190],
  ['u-linus', 8940],
  ['u-leo', 6410],
  ['u-shatner', 5230],
  ['u-larry', 11200],
  ['u-sergey', 9810],
]);

async function reconcileFollowersCounts(targetUids = null) {
  let targetSet = null;
  if (Array.isArray(targetUids)) {
    const cleaned = Array.from(
      new Set(
        targetUids
          .map((id) => (typeof id === 'string' ? id.trim() : ''))
          .filter((id) => id.length > 0 && id.length <= 128 && !id.includes('/'))
      )
    );
    if (cleaned.length === 0) return {};
    targetSet = new Set(cleaned);
  }

  const privDocs = await fetchAllDocs(db.collection('users_private'));
  const realCounts = new Map();

  for (const privDoc of privDocs) {
    const ownerUid = privDoc.id;
    const circles = Array.isArray(privDoc.data()?.circles) ? privDoc.data().circles : [];
    const followedByOwner = new Set();
    for (const circle of circles) {
      if (!circle || !Array.isArray(circle.memberIds)) continue;
      for (const memberId of circle.memberIds) {
        if (typeof memberId === 'string' && memberId && memberId !== ownerUid) {
          followedByOwner.add(memberId);
        }
      }
    }
    for (const memberUid of followedByOwner) {
      if (!targetSet || targetSet.has(memberUid)) {
        realCounts.set(memberUid, (realCounts.get(memberUid) || 0) + 1);
      }
    }
  }

  const userSnaps = targetSet
    ? (await Promise.all(Array.from(targetSet).map((uid) => db.collection('users').doc(uid).get()))).filter(
        (snap) => snap.exists
      )
    : await fetchAllDocs(db.collection('users'));

  const now = new Date().toISOString();
  const pendingUpdates = [];
  const counts = {};

  for (const userSnap of userSnaps) {
    const uid = userSnap.id;
    const baseCount = SEEDED_FOLLOWER_BASELINES.get(uid) || 0;
    const nextCount = baseCount + (realCounts.get(uid) || 0);
    const currentCount =
      typeof userSnap.data()?.followersCount === 'number' ? userSnap.data().followersCount : 0;
    counts[uid] = nextCount;
    if (currentCount !== nextCount) {
      pendingUpdates.push({
        ref: userSnap.ref,
        patch: { followersCount: nextCount, updatedAt: now },
      });
    }
  }

  for (let i = 0; i < pendingUpdates.length; i += 400) {
    const chunk = pendingUpdates.slice(i, i + 400);
    const batch = db.batch();
    for (const item of chunk) {
      batch.update(item.ref, item.patch);
    }
    await batch.commit();
  }

  return counts;
}

async function migrateExistingSeedDocs() {
  const sentinelRef = db.collection('_meta').doc('migrations');
  const sentinelSnap = await sentinelRef.get();
  const sentinelData = sentinelSnap.exists ? sentinelSnap.data() || {} : {};
  if (sentinelData.seedAclV2Done === true && sentinelData.followersSyncV1Done === true) {
    return;
  }

  if (sentinelData.seedAclV2Done !== true) {
    const collectionsToClean = [
      'posts',
      'comments',
      'communities',
      'collections',
      'events',
      'pages',
      'photos',
      'local_reviews',
      'hangout_rooms',
    ];

    const pendingUpdates = [];
    const postAclMap = new Map();

    for (const colName of collectionsToClean) {
      const docs = await fetchAllDocs(db.collection(colName));
      if (colName === 'posts') {
        for (const docSnap of docs) {
          const d = docSnap.data() || {};
          postAclMap.set(docSnap.id, {
            visibility: typeof d.visibility === 'string' ? d.visibility : 'circles',
            authorId: typeof d.authorId === 'string' ? d.authorId : '',
            allowedUserIds: Array.isArray(d.allowedUserIds) ? d.allowedUserIds : [],
          });
        }
      }

      for (const docSnap of docs) {
        const d = docSnap.data() || {};
        const patch = {};
        let needsUpdate = false;

        if (Object.prototype.hasOwnProperty.call(d, 'id')) {
          patch.id = FieldValue.delete();
          needsUpdate = true;
        }

        if (colName === 'posts') {
          if (!Array.isArray(d.allowedUserIds)) {
            patch.allowedUserIds = [];
            needsUpdate = true;
          }
        }

        if (colName === 'events') {
          for (const listField of ['goingIds', 'maybeIds', 'noIds', 'invitedEmails', 'partyPhotos']) {
            if (!Array.isArray(d[listField])) {
              patch[listField] = [];
              needsUpdate = true;
            }
          }
        }

        if (colName === 'hangout_rooms') {
          if (!Array.isArray(d.participantIds)) {
            patch.participantIds = [];
            needsUpdate = true;
          }
        }

        if (colName === 'comments') {
          let parent = d.postId ? postAclMap.get(d.postId) : undefined;
          if (!parent && typeof d.postId === 'string' && d.postId && !d.postId.includes('/')) {
            const parentSnap = await db.collection('posts').doc(d.postId).get();
            if (parentSnap.exists) {
              const pd = parentSnap.data() || {};
              parent = {
                visibility: typeof pd.visibility === 'string' ? pd.visibility : 'circles',
                authorId: typeof pd.authorId === 'string' ? pd.authorId : '',
                allowedUserIds: Array.isArray(pd.allowedUserIds) ? pd.allowedUserIds : [],
              };
            } else {
              parent = null;
            }
            postAclMap.set(d.postId, parent);
          }

          if (!('postVisibility' in d) || typeof d.postVisibility !== 'string') {
            patch.postVisibility = parent?.visibility || 'circles';
            needsUpdate = true;
          }
          if (!('postAuthorId' in d) || typeof d.postAuthorId !== 'string' || !d.postAuthorId) {
            patch.postAuthorId = parent?.authorId || d.authorId || '';
            needsUpdate = true;
          }
          if (!('postAllowedUserIds' in d) || !Array.isArray(d.postAllowedUserIds)) {
            patch.postAllowedUserIds = parent?.allowedUserIds || [];
            needsUpdate = true;
          }
        }

        if (needsUpdate) {
          pendingUpdates.push({ ref: docSnap.ref, patch });
        }
      }

      if (colName === 'hangout_rooms') {
        for (const roomSnap of docs) {
          const msgDocs = await fetchAllDocs(roomSnap.ref.collection('messages'));
          for (const mDoc of msgDocs) {
            const md = mDoc.data() || {};
            if (Object.prototype.hasOwnProperty.call(md, 'id')) {
              pendingUpdates.push({ ref: mDoc.ref, patch: { id: FieldValue.delete() } });
            }
          }
        }
      }
    }

    for (let i = 0; i < pendingUpdates.length; i += 400) {
      const chunk = pendingUpdates.slice(i, i + 400);
      const batch = db.batch();
      for (const item of chunk) {
        batch.update(item.ref, item.patch);
      }
      await batch.commit();
    }

    await sentinelRef.set({ seedAclV2Done: true, updatedAt: new Date().toISOString() }, { merge: true });

    if (pendingUpdates.length > 0) {
      console.log(`Migrated ${pendingUpdates.length} documents (stripped stray id / backfilled ACL & list fields).`);
    }
  }

  if (sentinelData.followersSyncV1Done !== true) {
    const counts = await reconcileFollowersCounts(null);
    await sentinelRef.set({ followersSyncV1Done: true, updatedAt: new Date().toISOString() }, { merge: true });
    console.log(`Reconciled followersCount for ${Object.keys(counts).length} user profiles.`);
  }
}

async function ensureSeeded() {
  if (seededVerified) return;
  if (seedPromise) return seedPromise;

  seedPromise = (async () => {
    const existing = await db.collection('posts').limit(1).get();
    if (!existing.empty) {
      await migrateExistingSeedDocs();
      seededVerified = true;
      return;
    }

    const seed = buildSeedData();
    const localReviews = await fetchSeedLocalReviews();

    const batch = db.batch();
    for (const u of seed.users) batch.set(db.collection('users').doc(u.uid), u);
    for (const c of seed.communities) batch.set(db.collection('communities').doc(c.id), stripId(c));
    for (const col of seed.collections) batch.set(db.collection('collections').doc(col.id), stripId(col));
    for (const evt of seed.events) batch.set(db.collection('events').doc(evt.id), stripId(evt));
    for (const pg of seed.pages) batch.set(db.collection('pages').doc(pg.id), stripId(pg));
    for (const p of seed.posts) batch.set(db.collection('posts').doc(p.id), stripId(p));
    for (const cm of seed.comments) batch.set(db.collection('comments').doc(cm.id), stripId(cm));
    for (const ph of seed.photos) batch.set(db.collection('photos').doc(ph.id), stripId(ph));
    for (const hr of seed.hangoutRooms) batch.set(db.collection('hangout_rooms').doc(hr.id), stripId(hr));
    for (const [roomId, msgs] of Object.entries(seed.hangoutMessages)) {
      for (const m of msgs) {
        batch.set(db.collection('hangout_rooms').doc(roomId).collection('messages').doc(m.id), stripId(m));
      }
    }
    for (const gs of seed.gameScores) batch.set(db.collection('game_scores').doc(gs.id), stripId(gs));
    for (const lr of localReviews) batch.set(db.collection('local_reviews').doc(lr.id), stripId(lr));
    batch.set(db.collection('_meta').doc('migrations'), {
      seedAclV2Done: true,
      followersSyncV1Done: true,
      updatedAt: new Date().toISOString(),
    });

    await batch.commit();
    seededVerified = true;
    console.log(`Seeded Firestore (${firebaseConfig.firestoreDatabaseId}) with classic Google+ content.`);
  })().finally(() => {
    seedPromise = null;
  });

  return seedPromise;
}

// --- Auth Middleware ---

async function requireAuth(req, res) {
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/.exec(header);
  if (!match) {
    res.status(401).json({ error: 'Authentication required.' });
    return null;
  }
  try {
    return await adminAuth.verifyIdToken(match[1]);
  } catch (err) {
    console.warn('verifyIdToken failed:', err?.message || err);
    res.status(401).json({ error: 'Invalid or expired authentication token.' });
    return null;
  }
}

// --- Public Feed Route ---

const PUBLIC_VIS_FIELDS = [
  'about',
  'workHistory',
  'schoolHistory',
  'placesLived',
  'interests',
  'otherProfiles',
  'contributorLinks',
  'tagline',
];

function sanitizePublicUser(docSnap) {
  const userObj = serializeDoc(docSnap);
  userObj.uid = userObj.uid || docSnap.id;
  const vis = userObj && typeof userObj.fieldVisibility === 'object' && userObj.fieldVisibility !== null
    ? userObj.fieldVisibility
    : null;
  if (vis) {
    for (const field of PUBLIC_VIS_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(vis, field) && vis[field] !== 'public') {
        userObj[field] = Array.isArray(userObj[field]) ? [] : '';
      }
    }
  }
  return userObj;
}

app.get('/api/public-feed', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    await ensureSeeded();

    const [
      usersSnap,
      postsSnap,
      commentsSnap,
      communitiesSnap,
      collectionsSnap,
      eventsSnap,
      pagesSnap,
      photosSnap,
      reviewsSnap,
      scoresSnap,
      hangoutsSnap,
    ] = await Promise.all([
      db.collection('users').limit(100).get(),
      db.collection('posts').where('visibility', '==', 'public').limit(150).get(),
      db.collection('comments').where('postVisibility', '==', 'public').limit(300).get(),
      db.collection('communities').where('isPublic', '==', true).limit(50).get(),
      db.collection('collections').where('isPublic', '==', true).limit(50).get(),
      db.collection('events').where('isPublic', '==', true).limit(50).get(),
      db.collection('pages').where('isPublic', '==', true).limit(50).get(),
      db.collection('photos').where('isPublic', '==', true).limit(100).get(),
      db.collection('local_reviews').where('isPublic', '==', true).limit(100).get(),
      db.collection('game_scores').limit(100).get(),
      db.collection('hangout_rooms').where('isPublic', '==', true).limit(50).get(),
    ]);

    const posts = postsSnap.docs
      .map(serializeDoc)
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

    const publicPostIds = new Set(posts.map((p) => p.id));
    const comments = commentsSnap.docs
      .map(serializeDoc)
      .filter((c) => publicPostIds.has(c.postId))
      .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));

    const gameScores = scoresSnap.docs
      .map(serializeDoc)
      .sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0));

    return sendJsonGzip(req, res, 200, {
      publicUsers: usersSnap.docs.map(sanitizePublicUser),
      posts,
      comments,
      communities: communitiesSnap.docs.map(serializeDoc),
      collections: collectionsSnap.docs.map(serializeDoc),
      events: eventsSnap.docs.map((d) => ({ ...serializeDoc(d), invitedEmails: [] })),
      pages: pagesSnap.docs.map(serializeDoc),
      photos: photosSnap.docs.map(serializeDoc),
      localReviews: reviewsSnap.docs.map(serializeDoc),
      gameScores,
      hangoutRooms: hangoutsSnap.docs.map(serializeDoc),
    });
  } catch (err) {
    console.error('GET /api/public-feed failed:', err);
    return res.status(503).json({
      error: 'Unable to load public feed from database.',
      detail: err instanceof Error ? err.message : String(err),
    });
  }
});

// --- Chunked HD Media Storage Routes ---

app.post(
  '/api/media/upload',
  express.raw({
    type: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
    limit: '5mb',
  }),
  async (req, res) => {
    const caller = await requireAuth(req, res);
    if (!caller) return;

    if (!checkUploadRateLimit(caller.uid, 20)) {
      return res.status(429).json({ error: 'Too many uploads right now. Please wait a minute and try again.' });
    }

    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
      return res.status(400).json({ error: 'Empty or unsupported image payload. Upload JPEG, PNG, WebP, or GIF.' });
    }
    if (buf.length > MEDIA_MAX_BYTES) {
      return res.status(413).json({ error: 'Optimized image exceeds the 4.5 MB upload limit.' });
    }

    const detectedMime = detectImageMimeFromMagic(buf);
    if (!detectedMime || !ALLOWED_MEDIA_MIMES.has(detectedMime)) {
      return res.status(415).json({ error: 'Unsupported image format. Only JPEG, PNG, WebP, and GIF images are allowed.' });
    }

    const mediaId = crypto.randomBytes(18).toString('base64url');
    const now = new Date().toISOString();
    const mediaRef = db.collection('media').doc(mediaId);

    try {
      if (buf.length <= MEDIA_CHUNK_BYTES) {
        await mediaRef.set({
          ownerId: caller.uid,
          mimeType: detectedMime,
          sizeBytes: buf.length,
          chunkCount: 0,
          data: buf,
          createdAt: now,
        });
      } else {
        const chunkCount = Math.ceil(buf.length / MEDIA_CHUNK_BYTES);
        const batch = db.batch();
        batch.set(mediaRef, {
          ownerId: caller.uid,
          mimeType: detectedMime,
          sizeBytes: buf.length,
          chunkCount,
          createdAt: now,
        });
        for (let i = 0; i < chunkCount; i++) {
          const start = i * MEDIA_CHUNK_BYTES;
          const end = Math.min(buf.length, start + MEDIA_CHUNK_BYTES);
          batch.set(mediaRef.collection('chunks').doc(String(i)), {
            index: i,
            data: buf.subarray(start, end),
          });
        }
        await batch.commit();
      }

      return res.status(201).json({
        ok: true,
        id: mediaId,
        url: `/api/media/${mediaId}`,
        mimeType: detectedMime,
        bytes: buf.length,
      });
    } catch (err) {
      console.error('POST /api/media/upload failed:', err);
      return res.status(500).json({ error: 'Could not save image right now. Please try again.' });
    }
  }
);

app.get('/api/media/:mediaId', async (req, res) => {
  const mediaId = String(req.params.mediaId || '').trim();
  if (!MEDIA_ID_RE.test(mediaId)) {
    return res.status(400).json({ error: 'Invalid media ID.' });
  }

  try {
    const mediaRef = db.collection('media').doc(mediaId);
    const snap = await mediaRef.get();
    if (!snap.exists) {
      return res.status(404).json({ error: 'Image not found.' });
    }

    const meta = snap.data() || {};
    const mimeType = typeof meta.mimeType === 'string' ? meta.mimeType : '';
    if (!ALLOWED_MEDIA_MIMES.has(mimeType)) {
      return res.status(404).json({ error: 'Image not available.' });
    }

    let outBuf = null;
    const chunkCount = Number(meta.chunkCount) || 0;
    if (chunkCount < 0 || chunkCount > 10) {
      return res.status(404).json({ error: 'Image metadata invalid.' });
    }
    if (chunkCount === 0) {
      const raw = meta.data;
      if (Buffer.isBuffer(raw)) {
        outBuf = raw;
      } else if (raw instanceof Uint8Array) {
        outBuf = Buffer.from(raw);
      }
    } else {
      const chunkRefs = Array.from({ length: chunkCount }, (_, i) =>
        mediaRef.collection('chunks').doc(String(i))
      );
      const chunkDocs = await db.getAll(...chunkRefs);
      if (chunkDocs.length !== chunkCount || chunkDocs.some((d) => !d.exists)) {
        return res.status(404).json({ error: 'Image data incomplete.' });
      }
      const parts = [];
      for (const docSnap of chunkDocs) {
        const raw = docSnap.data()?.data;
        if (Buffer.isBuffer(raw)) {
          parts.push(raw);
        } else if (raw instanceof Uint8Array) {
          parts.push(Buffer.from(raw));
        } else {
          return res.status(404).json({ error: 'Image chunk unreadable.' });
        }
      }
      outBuf = Buffer.concat(parts);
    }

    if (!outBuf || outBuf.length === 0) {
      return res.status(404).json({ error: 'Image not found.' });
    }

    res.set('Content-Type', mimeType);
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Security-Policy', "default-src 'none'; sandbox");
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.set('Content-Length', String(outBuf.length));
    return res.status(200).send(outBuf);
  } catch (err) {
    console.error('GET /api/media/:mediaId failed:', err);
    return res.status(500).json({ error: 'Failed to load image.' });
  }
});

// --- Authenticated Backend Routes ---

app.post('/api/counters/sync', async (req, res) => {
  const caller = await requireAuth(req, res);
  if (!caller) return;

  const type = req.body?.type;
  const postId = typeof req.body?.postId === 'string' ? req.body.postId.trim() : '';
  if ((type !== 'comment' && type !== 'reshare') || !postId || postId.length > 128 || postId.includes('/')) {
    return res.status(400).json({ error: 'Valid type (comment|reshare) and postId required.' });
  }

  try {
    const postRef = db.collection('posts').doc(postId);
    const postSnap = await postRef.get();
    if (!postSnap.exists) return res.status(404).json({ error: 'Post not found.' });

    const postData = postSnap.data() || {};
    const allowedUsers = Array.isArray(postData.allowedUserIds) ? postData.allowedUserIds : [];
    const canRead =
      postData.visibility === 'public' ||
      postData.authorId === caller.uid ||
      allowedUsers.includes(caller.uid);
    if (!canRead) {
      return res.status(403).json({ error: 'You do not have access to this post.' });
    }

    if (type === 'comment') {
      const snap = await db.collection('comments').where('postId', '==', postId).get();
      await postRef.update({ commentsCount: snap.size, updatedAt: new Date().toISOString() });
      return res.status(200).json({ ok: true, commentsCount: snap.size });
    }

    const [directSnap, rootSnap] = await Promise.all([
      db.collection('posts').where('parentPostId', '==', postId).get(),
      db.collection('posts').where('rootPostId', '==', postId).get(),
    ]);
    const uniqueIds = new Set();
    directSnap.docs.forEach((d) => uniqueIds.add(d.id));
    rootSnap.docs.forEach((d) => uniqueIds.add(d.id));
    await postRef.update({ reshareCount: uniqueIds.size, updatedAt: new Date().toISOString() });
    return res.status(200).json({ ok: true, reshareCount: uniqueIds.size });
  } catch (err) {
    console.error('POST /api/counters/sync failed:', err);
    return res.status(500).json({ error: 'Failed to sync counter.' });
  }
});

app.post('/api/circles/sync-followers', async (req, res) => {
  const caller = await requireAuth(req, res);
  if (!caller) return;

  const rawList = Array.isArray(req.body?.targetUids)
    ? req.body.targetUids
    : typeof req.body?.targetUid === 'string'
      ? [req.body.targetUid]
      : [];

  const targetUids = Array.from(
    new Set(
      rawList
        .map((id) => (typeof id === 'string' ? id.trim() : ''))
        .filter((id) => id.length > 0 && id.length <= 128 && !id.includes('/'))
    )
  ).slice(0, 100);

  if (targetUids.length === 0) {
    return res.status(400).json({ error: 'At least one valid targetUid is required.' });
  }

  try {
    const counts = await reconcileFollowersCounts(targetUids);
    return res.status(200).json({ ok: true, counts });
  } catch (err) {
    console.error('POST /api/circles/sync-followers failed:', err);
    return res.status(500).json({ error: 'Failed to sync followers count.' });
  }
});

app.post('/api/profile-view', async (req, res) => {
  const caller = await requireAuth(req, res);
  if (!caller) return;

  const targetUid = typeof req.body?.targetUid === 'string' ? req.body.targetUid.trim() : '';
  if (!targetUid || targetUid.length > 128 || targetUid.includes('/')) {
    return res.status(400).json({ error: 'Valid targetUid required.' });
  }

  if (!checkCooldown(`profile_view:${caller.uid}:${targetUid}`, 5 * 60 * 1000)) {
    return res.status(200).json({ ok: true, deduped: true });
  }

  try {
    const targetRef = db.collection('users').doc(targetUid);
    const targetSnap = await targetRef.get();
    if (!targetSnap.exists) return res.status(404).json({ error: 'Profile not found.' });

    await targetRef.update({
      viewsCount: FieldValue.increment(1),
      updatedAt: new Date().toISOString(),
    });

    if (caller.uid !== targetUid) {
      const callerSnap = await db.collection('users').doc(caller.uid).get();
      const callerData = callerSnap.exists ? callerSnap.data() : {};
      const entry = {
        uid: caller.uid,
        displayName: callerData?.displayName || caller.name || 'Google+ User',
        photoURL: callerData?.photoURL || caller.picture || '',
        viewedAt: new Date().toISOString(),
      };
      const privRef = db.collection('users_private').doc(targetUid);
      const privSnap = await privRef.get();
      if (privSnap.exists) {
        const existingVisitors = Array.isArray(privSnap.data()?.profileVisitors)
          ? privSnap.data().profileVisitors
          : [];
        const nextVisitors = [
          entry,
          ...existingVisitors.filter((v) => v && v.uid !== caller.uid),
        ].slice(0, 30);

        await privRef.update({
          profileVisitors: nextVisitors,
          updatedAt: new Date().toISOString(),
        });
      }
    }

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('POST /api/profile-view failed:', err);
    return res.status(500).json({ error: 'Failed to record profile view.' });
  }
});

const VALID_GAMES = new Set(['plus-birds', 'circle-gems', 'plus-invaders']);
const GAME_LABELS = {
  'plus-birds': 'Plus Birds',
  'circle-gems': 'Circle Gems',
  'plus-invaders': 'Plus Invaders',
};
const GAME_MAX_SCORES = {
  'plus-birds': 50000,
  'circle-gems': 100000,
  'plus-invaders': 100000,
};

app.post('/api/games/score', async (req, res) => {
  const caller = await requireAuth(req, res);
  if (!caller) return;

  const gameId = typeof req.body?.gameId === 'string' ? req.body.gameId.trim() : '';
  const rawScore = Number(req.body?.score);
  const maxScore = GAME_MAX_SCORES[gameId] || 0;
  if (!VALID_GAMES.has(gameId) || !Number.isFinite(rawScore) || !Number.isInteger(rawScore) || rawScore < 0 || rawScore > maxScore) {
    return res.status(400).json({ error: `Valid gameId and integer score (0-${maxScore || 50000}) required.` });
  }

  if (!checkCooldown(`game_score:${caller.uid}:${gameId}`, 5000)) {
    return res.status(429).json({ error: 'Please wait a moment before submitting another score.' });
  }

  try {
    const [callerSnap, priorSnap] = await Promise.all([
      db.collection('users').doc(caller.uid).get(),
      db.collection('game_scores').where('gameId', '==', gameId).where('userId', '==', caller.uid).get(),
    ]);
    const callerData = callerSnap.exists ? callerSnap.data() : {};
    const userName = callerData?.displayName || caller.name || 'Google+ Player';
    const userAvatar = callerData?.photoURL || caller.picture || '';

    const priorBest = priorSnap.docs.reduce((max, d) => Math.max(max, Number(d.data()?.score) || 0), 0);
    const now = new Date().toISOString();

    const docRef = await db.collection('game_scores').add({
      gameId,
      userId: caller.uid,
      userName,
      userAvatar,
      score: rawScore,
      createdAt: now,
    });

    const newBest = rawScore > priorBest;
    if (newBest) {
      await db.collection('notifications').add({
        recipientId: caller.uid,
        actorId: caller.uid,
        actorName: userName,
        actorAvatar: userAvatar,
        category: 'game',
        type: 'high_score',
        message: `New personal best in ${GAME_LABELS[gameId]}: ${rawScore.toLocaleString()} pts!`,
        targetPath: '/games',
        read: false,
        createdAt: now,
      });
    }

    return res.status(200).json({
      ok: true,
      id: docRef.id,
      newBest,
      bestScore: Math.max(priorBest, rawScore),
    });
  } catch (err) {
    console.error('POST /api/games/score failed:', err);
    return res.status(500).json({ error: 'Failed to save score.' });
  }
});

app.post('/api/games/challenge', async (req, res) => {
  const caller = await requireAuth(req, res);
  if (!caller) return;

  const gameId = typeof req.body?.gameId === 'string' ? req.body.gameId.trim() : '';
  const recipientId = typeof req.body?.recipientId === 'string' ? req.body.recipientId.trim() : '';
  if (!VALID_GAMES.has(gameId) || !recipientId || recipientId.length > 128 || recipientId.includes('/') || recipientId === caller.uid) {
    return res.status(400).json({ error: 'Valid gameId and recipientId required.' });
  }

  if (!checkCooldown(`game_challenge:${caller.uid}:${recipientId}:${gameId}`, 5 * 60 * 1000)) {
    return res.status(429).json({ error: 'Challenge already sent recently. Try again in a few minutes.' });
  }

  try {
    const [recipientSnap, callerSnap, scoresSnap] = await Promise.all([
      db.collection('users').doc(recipientId).get(),
      db.collection('users').doc(caller.uid).get(),
      db.collection('game_scores').where('gameId', '==', gameId).where('userId', '==', caller.uid).get(),
    ]);
    if (!recipientSnap.exists) {
      return res.status(404).json({ error: 'Recipient not found.' });
    }
    const callerData = callerSnap.exists ? callerSnap.data() : {};
    const actorName = String(callerData?.displayName || caller.name || 'Google+ Player').slice(0, 100);
    const actorAvatar = String(callerData?.photoURL || caller.picture || '');
    const bestScore = scoresSnap.docs.reduce((max, d) => Math.max(max, Number(d.data()?.score) || 0), 0);
    const now = new Date().toISOString();

    const docRef = await db.collection('notifications').add({
      recipientId,
      actorId: caller.uid,
      actorName,
      actorAvatar,
      category: 'game',
      type: 'game_invite',
      message:
        bestScore > 0
          ? `${actorName} challenged you to ${GAME_LABELS[gameId]} — beat ${bestScore.toLocaleString()} pts!`
          : `${actorName} challenged you to ${GAME_LABELS[gameId]}!`,
      targetPath: '/games',
      read: false,
      createdAt: now,
    });
    return res.status(200).json({ ok: true, id: docRef.id });
  } catch (err) {
    console.error('POST /api/games/challenge failed:', err);
    return res.status(500).json({ error: 'Failed to send game challenge.' });
  }
});

app.post('/api/notifications/emit', async (req, res) => {
  const caller = await requireAuth(req, res);
  if (!caller) return;

  const recipientId = typeof req.body?.recipientId === 'string' ? req.body.recipientId.trim() : '';
  const category = req.body?.category;
  const type = typeof req.body?.type === 'string' ? req.body.type.trim() : '';
  const postId = typeof req.body?.postId === 'string' ? req.body.postId.trim() : '';
  const commentId = typeof req.body?.commentId === 'string' ? req.body.commentId.trim() : '';
  const photoId = typeof req.body?.photoId === 'string' ? req.body.photoId.trim() : '';
  const circleId = typeof req.body?.circleId === 'string' ? req.body.circleId.trim() : '';

  if (category !== 'social') {
    return res.status(400).json({ error: 'Only verified social notifications are supported here.' });
  }
  if (!recipientId || recipientId.length > 128 || recipientId.includes('/') || !type) {
    return res.status(400).json({ error: 'Invalid notification payload.' });
  }
  if (recipientId === caller.uid) {
    return res.status(200).json({ ok: true, skipped: true });
  }

  const targetRefKey = postId || commentId || photoId || circleId || '';
  if (!checkCooldown(`notif:${type}:${caller.uid}:${recipientId}:${targetRefKey}`, 60 * 1000)) {
    return res.status(200).json({ ok: true, deduped: true });
  }

  const isSafeId = (v) => Boolean(v && v.length <= 128 && !v.includes('/'));

  try {
    const callerSnap = await db.collection('users').doc(caller.uid).get();
    const callerData = callerSnap.exists ? callerSnap.data() : {};
    const actorName = String(callerData?.displayName || caller.name || 'Google+ User').slice(0, 100);
    const actorAvatar = String(callerData?.photoURL || caller.picture || '');

    let message = '';
    let targetPath = '/';

    if (type === 'plus_one') {
      if (!isSafeId(postId)) return res.status(400).json({ error: 'Valid postId required.' });
      const postSnap = await db.collection('posts').doc(postId).get();
      if (!postSnap.exists) return res.status(404).json({ error: 'Post not found.' });
      const post = postSnap.data() || {};
      const plusBy = Array.isArray(post.plusOneBy) ? post.plusOneBy : [];
      if (post.authorId !== recipientId || !plusBy.includes(caller.uid)) {
        return res.status(403).json({ error: 'Notification does not match a verified +1 action.' });
      }
      message = `${actorName} +1'd your post.`;
      targetPath = post.visibility === 'public' ? `/ripples/${encodeURIComponent(post.rootPostId || postId)}` : '/';
    } else if (type === 'comment') {
      if (!isSafeId(postId) || !isSafeId(commentId)) {
        return res.status(400).json({ error: 'Valid postId and commentId required.' });
      }
      const [postSnap, commentSnap] = await Promise.all([
        db.collection('posts').doc(postId).get(),
        db.collection('comments').doc(commentId).get(),
      ]);
      if (!postSnap.exists || !commentSnap.exists) return res.status(404).json({ error: 'Post or comment not found.' });
      const post = postSnap.data() || {};
      const comment = commentSnap.data() || {};
      if (comment.authorId !== caller.uid || comment.postId !== postId || post.authorId !== recipientId) {
        return res.status(403).json({ error: 'Notification does not match a verified comment.' });
      }
      message = `${actorName} commented on your post.`;
      targetPath = post.visibility === 'public' ? `/ripples/${encodeURIComponent(post.rootPostId || postId)}` : '/';
    } else if (type === 'plus_one_comment') {
      if (!isSafeId(commentId)) return res.status(400).json({ error: 'Valid commentId required.' });
      const commentSnap = await db.collection('comments').doc(commentId).get();
      if (!commentSnap.exists) return res.status(404).json({ error: 'Comment not found.' });
      const comment = commentSnap.data() || {};
      const plusBy = Array.isArray(comment.plusOneBy) ? comment.plusOneBy : [];
      if (comment.authorId !== recipientId || !plusBy.includes(caller.uid)) {
        return res.status(403).json({ error: 'Notification does not match a verified comment +1.' });
      }
      message = `${actorName} +1'd your comment.`;
      targetPath = comment.postVisibility === 'public' ? `/ripples/${encodeURIComponent(comment.postId)}` : '/';
    } else if (type === 'reshare') {
      if (!isSafeId(postId)) return res.status(400).json({ error: 'Valid postId required.' });
      const postSnap = await db.collection('posts').doc(postId).get();
      if (!postSnap.exists) return res.status(404).json({ error: 'Reshare post not found.' });
      const post = postSnap.data() || {};
      if (post.authorId !== caller.uid || !isSafeId(post.parentPostId)) {
        return res.status(403).json({ error: 'Notification does not match a verified reshare.' });
      }
      const parentSnap = await db.collection('posts').doc(post.parentPostId).get();
      if (!parentSnap.exists || parentSnap.data()?.authorId !== recipientId) {
        return res.status(403).json({ error: 'Reshare parent author mismatch.' });
      }
      message = `${actorName} reshared your post.`;
      targetPath = post.visibility === 'public' ? `/ripples/${encodeURIComponent(post.rootPostId || post.parentPostId)}` : '/';
    } else if (type === 'mention') {
      if (!isSafeId(postId)) return res.status(400).json({ error: 'Valid postId required.' });
      const postSnap = await db.collection('posts').doc(postId).get();
      if (!postSnap.exists) return res.status(404).json({ error: 'Post not found.' });
      const post = postSnap.data() || {};
      const mentioned = Array.isArray(post.mentionedUserIds) ? post.mentionedUserIds : [];
      const allowed = Array.isArray(post.allowedUserIds) ? post.allowedUserIds : [];
      const recipientCanRead = post.visibility === 'public' || allowed.includes(recipientId);
      if (post.authorId !== caller.uid || !mentioned.includes(recipientId) || !recipientCanRead) {
        return res.status(403).json({ error: 'Notification does not match a verified mention.' });
      }
      message = `${actorName} mentioned you in a post.`;
      targetPath = '/mentions';
    } else if (type === 'photo_plus_one') {
      if (!isSafeId(photoId)) return res.status(400).json({ error: 'Valid photoId required.' });
      const photoSnap = await db.collection('photos').doc(photoId).get();
      if (!photoSnap.exists) return res.status(404).json({ error: 'Photo not found.' });
      const photo = photoSnap.data() || {};
      const plusBy = Array.isArray(photo.plusOneBy) ? photo.plusOneBy : [];
      if (photo.ownerId !== recipientId || !plusBy.includes(caller.uid)) {
        return res.status(403).json({ error: 'Notification does not match a verified photo +1.' });
      }
      message = `${actorName} +1'd your photo.`;
      targetPath = '/photos';
    } else if (type === 'circle_add') {
      const [privSnap, recipientSnap] = await Promise.all([
        db.collection('users_private').doc(caller.uid).get(),
        db.collection('users').doc(recipientId).get(),
      ]);
      if (!privSnap.exists || !recipientSnap.exists) {
        return res.status(404).json({ error: 'User or circles profile not found.' });
      }
      const circles = Array.isArray(privSnap.data()?.circles) ? privSnap.data().circles : [];
      const matched = circles.find(
        (c) =>
          c &&
          (!circleId || c.id === circleId) &&
          Array.isArray(c.memberIds) &&
          c.memberIds.includes(recipientId)
      );
      if (!matched) {
        return res.status(403).json({ error: 'Recipient is not in the specified Circle.' });
      }
      const circleName = String(matched.name || 'Circle').slice(0, 60);
      message = `${actorName} added you to their ${circleName} circle.`;
      targetPath = '/circles';
    } else {
      return res.status(400).json({ error: 'Unsupported notification type.' });
    }

    const docRef = await db.collection('notifications').add({
      recipientId,
      actorId: caller.uid,
      actorName,
      actorAvatar,
      category: 'social',
      type,
      message: message.slice(0, 500),
      targetPath: targetPath.slice(0, 240),
      read: false,
      createdAt: new Date().toISOString(),
    });
    return res.status(200).json({ ok: true, id: docRef.id });
  } catch (err) {
    console.error('POST /api/notifications/emit failed:', err);
    return res.status(500).json({ error: 'Failed to emit notification.' });
  }
});

app.post('/api/posts/external-plus-one', async (req, res) => {
  const caller = await requireAuth(req, res);
  if (!caller) return;

  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  const rawTitle = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  if (!rawUrl || rawUrl.length > 2048) {
    return res.status(400).json({ error: 'Valid http or https URL (max 2048 chars) required.' });
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('bad protocol');
  } catch {
    return res.status(400).json({ error: 'Valid http or https URL required.' });
  }
  if (!checkCooldown(`ext_plus_one:${caller.uid}`, 3000)) {
    return res.status(429).json({ error: 'Please wait a moment before sharing another +1 bookmark.' });
  }
  const title = (rawTitle || parsed.hostname).slice(0, 140);

  try {
    const callerSnap = await db.collection('users').doc(caller.uid).get();
    const callerData = callerSnap.exists ? callerSnap.data() : {};
    const now = new Date().toISOString();
    const postRef = await db.collection('posts').add({
      authorId: caller.uid,
      authorName: callerData?.displayName || caller.name || 'Google+ User',
      authorAvatar: callerData?.photoURL || caller.picture || '',
      authorVerified: Boolean(callerData?.verified),
      content: `+1'd across the web: **${title}**`,
      mediaUrls: [],
      mediaType: 'link',
      linkPreview: {
        url: parsed.toString(),
        title,
        domain: parsed.hostname,
      },
      poll: null,
      location: null,
      hashtags: ['plusone', 'web'],
      mentionedUserIds: [],
      visibility: 'public',
      circleIds: [],
      allowedUserIds: [],
      plusOneBy: [caller.uid],
      plusOneCount: 1,
      commentsCount: 0,
      reshareCount: 0,
      commentsLocked: false,
      resharesDisabled: false,
      isPinned: false,
      language: 'en',
      createdAt: now,
      updatedAt: now,
    });
    return res.status(200).json({ ok: true, id: postRef.id });
  } catch (err) {
    console.error('POST /api/posts/external-plus-one failed:', err);
    return res.status(500).json({ error: 'Failed to create +1 bookmark post.' });
  }
});

app.post('/api/hangouts/applause', async (req, res) => {
  const caller = await requireAuth(req, res);
  if (!caller) return;

  const roomId = typeof req.body?.roomId === 'string' ? req.body.roomId.trim() : '';
  if (!roomId || roomId.length > 160 || roomId.includes('/')) {
    return res.status(400).json({ error: 'Valid roomId required.' });
  }
  if (!checkCooldown(`applause:${caller.uid}:${roomId}`, 1500)) {
    return res.status(200).json({ ok: true, deduped: true });
  }

  try {
    const roomRef = db.collection('hangout_rooms').doc(roomId);
    const roomSnap = await roomRef.get();
    if (!roomSnap.exists) return res.status(404).json({ error: 'Hangout room not found.' });

    const roomData = roomSnap.data() || {};
    const participantIds = Array.isArray(roomData.participantIds) ? roomData.participantIds : [];
    const canRead =
      roomData.isPublic === true ||
      roomData.hostId === caller.uid ||
      participantIds.includes(caller.uid);
    if (!canRead) {
      return res.status(403).json({ error: 'You do not have access to this hangout room.' });
    }
    if (roomData.status === 'ended') {
      return res.status(400).json({ error: 'This hangout has ended.' });
    }

    await roomRef.update({
      applauseCount: FieldValue.increment(1),
      updatedAt: new Date().toISOString(),
    });
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('POST /api/hangouts/applause failed:', err);
    return res.status(500).json({ error: 'Failed to record applause.' });
  }
});

app.post('/api/hangouts/qa', async (req, res) => {
  const caller = await requireAuth(req, res);
  if (!caller) return;

  const roomId = typeof req.body?.roomId === 'string' ? req.body.roomId.trim() : '';
  const qaId = typeof req.body?.qaId === 'string' ? req.body.qaId.trim() : '';
  const action = req.body?.action;

  if (!roomId || roomId.length > 160 || roomId.includes('/') || !qaId || qaId.length > 128 || (action !== 'vote' && action !== 'toggle_answered')) {
    return res.status(400).json({ error: 'Valid roomId, qaId, and action (vote|toggle_answered) required.' });
  }

  try {
    const roomRef = db.collection('hangout_rooms').doc(roomId);
    const voteKey = `qa_vote:${caller.uid}:${roomId}:${qaId}`;
    if (action === 'vote' && !checkCooldown(voteKey, 24 * 60 * 60 * 1000, false)) {
      return res.status(200).json({ ok: true, alreadyVoted: true });
    }

    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(roomRef);
      if (!snap.exists) return { status: 404, body: { error: 'Hangout room not found.' } };

      const roomData = snap.data() || {};
      const participantIds = Array.isArray(roomData.participantIds) ? roomData.participantIds : [];
      const canRead =
        roomData.isPublic === true ||
        roomData.hostId === caller.uid ||
        participantIds.includes(caller.uid);
      if (!canRead) {
        return { status: 403, body: { error: 'You do not have access to this hangout room.' } };
      }
      if (roomData.status === 'ended') {
        return { status: 400, body: { error: 'This hangout has ended.' } };
      }

      const qaList = Array.isArray(roomData.spectatorQA) ? roomData.spectatorQA : [];
      const idx = qaList.findIndex((item) => item && item.id === qaId);
      if (idx === -1) {
        return { status: 404, body: { error: 'Question not found.' } };
      }

      if (action === 'toggle_answered' && roomData.hostId !== caller.uid) {
        return { status: 403, body: { error: 'Only the host can mark questions answered.' } };
      }

      const nextQA = qaList.map((item, i) => {
        if (i !== idx) return item;
        if (action === 'toggle_answered') {
          return { ...item, answered: !Boolean(item.answered) };
        }
        return { ...item, votes: (Number(item.votes) || 0) + 1 };
      });

      tx.update(roomRef, {
        spectatorQA: nextQA,
        updatedAt: new Date().toISOString(),
      });
      return { status: 200, body: { ok: true } };
    });

    if (result.status === 200 && action === 'vote') {
      checkCooldown(voteKey, 24 * 60 * 60 * 1000, true);
    }
    return res.status(result.status).json(result.body);
  } catch (err) {
    console.error('POST /api/hangouts/qa failed:', err);
    return res.status(500).json({ error: 'Failed to update Q&A question.' });
  }
});

// --- Narrow Google Maps Web Service Proxies ---

const TRAVEL_MODES = new Set(['DRIVE', 'WALK', 'BICYCLE', 'TRANSIT', 'TWO_WHEELER']);
const MODE_ALIAS = { DRIVING: 'DRIVE', WALKING: 'WALK', BICYCLING: 'BICYCLE' };
const PLACE_ID_RE = /^[A-Za-z0-9_-]{1,256}$/;
const LEGACY_STATUS = {
  INVALID_REQUEST: 400,
  REQUEST_DENIED: 403,
  NOT_FOUND: 404,
  DATA_NOT_AVAILABLE: 404,
  OVER_DAILY_LIMIT: 429,
  OVER_QUERY_LIMIT: 429,
};

const toLatLng = (c) => {
  const latitude = c?.latitude ?? c?.lat;
  const longitude = c?.longitude ?? c?.lng;
  return Number.isFinite(latitude) && Math.abs(latitude) <= 90 && Number.isFinite(longitude) && Math.abs(longitude) <= 180
    ? { latitude, longitude }
    : null;
};

const toWaypoint = (w) => {
  if (typeof w === 'string' && w.trim() && w.length <= 300) return { address: w.trim() };
  const placeId = typeof w?.placeId === 'string' ? w.placeId.replace(/^places\//, '') : '';
  if (PLACE_ID_RE.test(placeId)) return { placeId };
  const latLng = toLatLng(w);
  return latLng ? { location: { latLng } } : null;
};

async function forwardMaps(res, { url, fieldMask, body }) {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) return res.status(500).json({ error: 'Missing GOOGLE_MAPS_API_KEY on server.' });
  try {
    const u = new URL(url);
    const isLegacy = u.hostname === 'maps.googleapis.com' && u.pathname.startsWith('/maps/api/');
    if (isLegacy) u.searchParams.set('key', apiKey);
    const resp = await fetch(u, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...(!isLegacy
          ? {
              'X-Goog-Api-Key': apiKey,
              'X-Goog-Maps-Solution-ID': 'gmp_git_agentskills_v1',
            }
          : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(fieldMask ? { 'X-Goog-FieldMask': fieldMask } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      return res.status(resp.status).json({ error: data?.error?.message ?? data?.error_message ?? 'Maps API error.' });
    }
    if (isLegacy && typeof data?.status === 'string' && data.status !== 'OK' && data.status !== 'ZERO_RESULTS') {
      return res.status(LEGACY_STATUS[data.status] ?? 502).json({ error: data.error_message || `Maps API error (${data.status}).` });
    }
    return res.status(200).json(data);
  } catch {
    return res.status(502).json({ error: 'Failed to reach Google Maps API.' });
  }
}

app.get('/api/geocode', (req, res) => {
  const address = typeof req.query?.address === 'string' ? req.query.address.trim() : '';
  if (!address || address.length > 300) return res.status(400).json({ error: 'address (1-300 chars) required.' });
  const u = new URL('https://geocode.googleapis.com/v4/geocode/address');
  u.searchParams.set('address.addressLines', address);
  return forwardMaps(res, {
    url: u.toString(),
    fieldMask: 'results.placeId,results.formattedAddress,results.location,results.viewport',
  });
});

app.post('/api/places/search', (req, res) => {
  const textQuery = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
  if (!textQuery || textQuery.length > 200) return res.status(400).json({ error: 'query (1-200 chars) required.' });
  const radius = Math.min(Math.max(Number(req.body?.radiusMeters) || 5000, 1), 50000);
  const center = toLatLng(req.body?.center);
  return forwardMaps(res, {
    url: 'https://places.googleapis.com/v1/places:searchText',
    fieldMask: 'places.id,places.displayName,places.formattedAddress,places.location',
    body: { textQuery, pageSize: 10, ...(center ? { locationBias: { circle: { center, radius } } } : {}) },
  });
});

app.post('/api/places/autocomplete', (req, res) => {
  const input = typeof req.body?.input === 'string' ? req.body.input.trim() : '';
  if (input.length < 2 || input.length > 200) return res.status(400).json({ error: 'input (2-200 chars) required.' });
  const sessionToken = typeof req.body?.sessionToken === 'string' && req.body.sessionToken.length <= 128 ? req.body.sessionToken : undefined;
  return forwardMaps(res, {
    url: 'https://places.googleapis.com/v1/places:autocomplete',
    fieldMask: 'suggestions.placePrediction.placeId,suggestions.placePrediction.text.text',
    body: { input, ...(sessionToken ? { sessionToken } : {}) },
  });
});

app.get('/api/places/:placeId', (req, res) => {
  const placeId = String(req.params.placeId).replace(/^places\//, '');
  if (!PLACE_ID_RE.test(placeId)) return res.status(400).json({ error: 'Invalid placeId.' });
  const u = new URL(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`);
  if (typeof req.query.sessionToken === 'string' && req.query.sessionToken.length <= 128) {
    u.searchParams.set('sessionToken', req.query.sessionToken);
  }
  return forwardMaps(res, {
    url: u.toString(),
    fieldMask: 'id,displayName,formattedAddress,location,viewport',
  });
});

app.post('/api/routes', (req, res) => {
  const origin = toWaypoint(req.body?.origin);
  const destination = toWaypoint(req.body?.destination);
  const raw = req.body?.travelMode === undefined ? 'DRIVE' : typeof req.body.travelMode === 'string' ? req.body.travelMode.toUpperCase() : '';
  const travelMode = MODE_ALIAS[raw] ?? raw;
  if (!origin || !destination || !TRAVEL_MODES.has(travelMode)) {
    return res.status(400).json({ error: 'Valid origin, destination, and travelMode required.' });
  }
  return forwardMaps(res, {
    url: 'https://routes.googleapis.com/directions/v2:computeRoutes',
    fieldMask: 'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline',
    body: { origin, destination, travelMode },
  });
});

// --- Static & SPA Fallback ---

const distDir = path.join(__dirname, 'dist');
app.use(express.static(distDir));
app.use((req, res, next) =>
  req.method !== 'GET' || req.path.startsWith('/api/')
    ? next()
    : res.sendFile(path.join(distDir, 'index.html'), (err) => err && next())
);

// --- JSON Error Middleware ---
app.use((err, _req, res, _next) => {
  if (err?.type === 'entity.too.large' || err?.status === 413) {
    return res.status(413).json({ error: 'Uploaded payload is too large.' });
  }
  if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && err?.status === 400)) {
    return res.status(400).json({ error: 'Invalid JSON request body.' });
  }
  console.error('Unhandled Express error:', err?.message || err);
  return res.status(500).json({ error: 'Internal server error.' });
});

const portArg = process.argv.find((a) => a.startsWith('--port='))?.split('=')[1];
const port = Number(process.env.PORT || portArg) || 8080;
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
const server = app.listen(port, host, () => {
  console.log(`Server listening on http://localhost:${port}`);
  void ensureSeeded().catch((err) => {
    console.error('Startup seed/migration failed:', err);
  });
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason);
});

process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully...');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
});
