import { useMemo, useState } from 'react';
import {
  Calendar,
  Camera,
  CheckSquare,
  CircleDot,
  Download,
  FileCode2,
  FileJson,
  Heart,
  Layers,
  MapPin,
  MessageSquare,
  ShieldCheck,
  User as UserIcon,
  Users,
} from 'lucide-react';
import { useGPlus } from '../../App';
import {
  downloadBlob,
  escapeHtml,
  normalizeCircles,
  utf8ByteLength,
} from './utils';

type CategoryKey =
  | 'profile'
  | 'circles'
  | 'posts'
  | 'photos'
  | 'communities'
  | 'collections'
  | 'events'
  | 'plusones'
  | 'localReviews';

interface CategorySpec {
  key: CategoryKey;
  label: string;
  description: string;
  icon: typeof UserIcon;
  color: string;
}

const CATEGORIES: CategorySpec[] = [
  {
    key: 'profile',
    label: 'Profile & About',
    description: 'Bio, tagline, work history, education, places lived, and authorship links.',
    icon: UserIcon,
    color: '#4285f4',
  },
  {
    key: 'circles',
    label: 'Circles',
    description: 'Your Circle definitions, colors, and member lists.',
    icon: CircleDot,
    color: '#0f9d58',
  },
  {
    key: 'posts',
    label: 'Posts & Polls',
    description: 'Your shared updates, polls, hashtags, and reshare lineage.',
    icon: MessageSquare,
    color: '#dd4b39',
  },
  {
    key: 'photos',
    label: 'Photos metadata & URLs',
    description: 'Albums, captions, Auto Awesome tags, and image references.',
    icon: Camera,
    color: '#f4b400',
  },
  {
    key: 'communities',
    label: 'Communities joined',
    description: 'Communities where you are listed as a member or moderator.',
    icon: Users,
    color: '#00897b',
  },
  {
    key: 'collections',
    label: 'Collections created / followed',
    description: 'Curated topic boards you own or follow.',
    icon: Layers,
    color: '#5e35b1',
  },
  {
    key: 'events',
    label: "Events RSVP'd",
    description: 'Upcoming and past Events you hosted or responded Going/Maybe/No to.',
    icon: Calendar,
    color: '#e65100',
  },
  {
    key: 'plusones',
    label: "+1'd posts",
    description: "Every post you gave a +1 endorsement to across the stream.",
    icon: Heart,
    color: '#d81b60',
  },
  {
    key: 'localReviews',
    label: 'Local Zagat Reviews',
    description: 'Your 0–30 Food, Decor, and Service ratings and review quotes.',
    icon: MapPin,
    color: '#3949ab',
  },
];

function buildOfflineHtmlArchive(
  title: string,
  scopeLabel: string,
  exportedAt: string,
  selectedKeys: CategoryKey[],
  payload: Record<string, unknown>
): string {
  const navLinks = selectedKeys
    .map((key) => {
      const spec = CATEGORIES.find((c) => c.key === key);
      return `<a href="#sec-${escapeHtml(key)}">${escapeHtml(spec?.label || key)}</a>`;
    })
    .join('\n');

  const sectionsHtml = selectedKeys
    .map((key) => {
      const spec = CATEGORIES.find((c) => c.key === key);
      const data = payload[key];
      const count = Array.isArray(data) ? data.length : data ? 1 : 0;

      let bodyHtml = '';
      if (key === 'profile' && data && typeof data === 'object' && !Array.isArray(data)) {
        const p = data as Record<string, unknown>;
        bodyHtml = `<div class="card">
          <h3>${escapeHtml(String(p.displayName || 'Profile'))}</h3>
          <p class="meta">${escapeHtml(String(p.tagline || ''))}</p>
          <p>${escapeHtml(String(p.about || 'No introduction recorded.'))}</p>
          <p class="meta">Vanity URL: ${escapeHtml(String(p.vanityUrl || '—'))} · Followers: ${escapeHtml(String(p.followersCount ?? 0))} · Views: ${escapeHtml(String(p.viewsCount ?? 0))}</p>
        </div>`;
      } else if (Array.isArray(data) && data.length === 0) {
        bodyHtml = `<p class="empty">No items included in this category.</p>`;
      } else if (key === 'circles' && Array.isArray(data)) {
        bodyHtml = data
          .map((item) => {
            const c = item as Record<string, unknown>;
            const members = Array.isArray(c.memberIds) ? c.memberIds : [];
            return `<div class="card" style="border-left:5px solid ${escapeHtml(String(c.color || '#4285f4'))}">
              <h3>${escapeHtml(String(c.name || 'Circle'))} <span class="pill">${members.length} members</span></h3>
              <p class="meta">${escapeHtml(String(c.description || ''))}</p>
              <p class="small">${escapeHtml(members.join(', ') || 'Empty circle')}</p>
            </div>`;
          })
          .join('');
      } else if ((key === 'posts' || key === 'plusones') && Array.isArray(data)) {
        bodyHtml = data
          .map((item) => {
            const p = item as Record<string, unknown>;
            return `<div class="card">
              <h3>${escapeHtml(String(p.authorName || 'Author'))} <span class="meta">${escapeHtml(String(p.createdAt || ''))}</span></h3>
              <p>${escapeHtml(String(p.content || ''))}</p>
              <p class="small">+1: ${escapeHtml(String(p.plusOneCount ?? 0))} · Comments: ${escapeHtml(String(p.commentsCount ?? 0))} · Reshares: ${escapeHtml(String(p.reshareCount ?? 0))}</p>
            </div>`;
          })
          .join('');
      } else if (Array.isArray(data)) {
        bodyHtml = data
          .map((item) => {
            const rec = item as Record<string, unknown>;
            const heading = String(
              rec.name || rec.title || rec.placeName || rec.albumName || rec.id || 'Item'
            );
            const summary = String(
              rec.tagline || rec.description || rec.caption || rec.reviewText || ''
            );
            return `<div class="card">
              <h3>${escapeHtml(heading)}</h3>
              ${summary ? `<p>${escapeHtml(summary)}</p>` : ''}
              <pre class="json">${escapeHtml(JSON.stringify(rec, null, 2))}</pre>
            </div>`;
          })
          .join('');
      } else {
        bodyHtml = `<pre class="json">${escapeHtml(JSON.stringify(data, null, 2))}</pre>`;
      }

      return `<section id="sec-${escapeHtml(key)}">
        <h2>${escapeHtml(spec?.label || key)} <span class="pill">${count}</span></h2>
        ${bodyHtml}
      </section>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  body{margin:0;font-family:Roboto,'Helvetica Neue',Arial,sans-serif;background:#f1f1f1;color:#212121;line-height:1.45}
  header{background:#2d2d2d;color:#fff;padding:18px 24px;border-bottom:4px solid #f4b400}
  header h1{margin:0 0 4px;font-size:1.4rem}
  header p{margin:0;font-size:0.88rem;opacity:.88}
  .layout{display:grid;grid-template-columns:220px minmax(0,1fr);gap:20px;max-width:1180px;margin:0 auto;padding:20px}
  nav{position:sticky;top:16px;align-self:start;background:#fff;border:1px solid #e0e0e0;border-radius:6px;padding:10px;display:flex;flex-direction:column;gap:4px}
  nav a{color:#15c;text-decoration:none;padding:6px 10px;border-radius:4px;font-size:0.9rem}
  nav a:hover{background:#f2f2f2}
  section{margin-bottom:24px}
  h2{font-size:1.15rem;margin:0 0 10px;display:flex;align-items:center;gap:8px;border-bottom:1px solid #d5d5d5;padding-bottom:6px}
  .card{background:#fff;border:1px solid #e0e0e0;border-radius:6px;padding:14px 16px;margin-bottom:10px;box-shadow:0 1px 2px rgba(0,0,0,.06)}
  .card h3{margin:0 0 6px;font-size:1rem}
  .meta{color:#616161;font-size:0.84rem;margin:0 0 6px}
  .small{color:#6e6e6e;font-size:0.8rem;margin:6px 0 0}
  .pill{display:inline-block;background:#e8f0fe;color:#174ea6;border-radius:999px;padding:1px 8px;font-size:0.75rem;font-weight:700}
  .empty{color:#6e6e6e;font-style:italic}
  pre.json{background:#202124;color:#e8eaed;padding:10px;border-radius:4px;overflow-x:auto;font-size:0.76rem;margin:8px 0 0}
  @media (max-width:780px){.layout{grid-template-columns:1fr}nav{position:static}}
</style>
</head>
<body>
<header>
  <h1>${escapeHtml(title)}</h1>
  <p>Data Liberation Front Archive · ${escapeHtml(scopeLabel)} · Exported ${escapeHtml(exportedAt)}</p>
</header>
<div class="layout">
  <nav aria-label="Archive sections">${navLinks}</nav>
  <main>${sectionsHtml}</main>
</div>
</body>
</html>`;
}

export function TakeoutView() {
  const {
    user,
    privateProfile,
    publicUsers,
    posts,
    photos,
    communities,
    collections,
    events,
    localReviews,
    ensureSignedIn,
    showToast,
  } = useGPlus();

  const [selected, setSelected] = useState<Set<CategoryKey>>(
    () => new Set(CATEGORIES.map((c) => c.key))
  );
  const [lastExportNote, setLastExportNote] = useState<string | null>(null);

  const isSignedIn = Boolean(user);

  const dataset = useMemo(() => {
    const uid = user?.uid || '';
    const myProfile = isSignedIn
      ? publicUsers.find((u) => u.uid === uid) || {
          uid,
          displayName: user?.displayName || 'Google+ User',
          photoURL: user?.photoURL || '',
          tagline: '',
          about: '',
          workHistory: [],
          schoolHistory: [],
          placesLived: [],
          interests: [],
          contributorLinks: [],
          otherProfiles: [],
          vanityUrl: '',
          followersCount: 0,
          viewsCount: 0,
        }
      : publicUsers[0] || null;

    const myCircles = isSignedIn ? normalizeCircles(privateProfile?.circles) : [];
    const myPosts = isSignedIn
      ? posts.filter((p) => p.authorId === uid)
      : posts.filter((p) => p.visibility === 'public');
    const myPhotos = isSignedIn
      ? photos
          .filter((ph) => ph.ownerId === uid)
          .map(({ dataUrl, ...rest }) => ({
            ...rest,
            mediaRef: typeof dataUrl === 'string' && dataUrl.startsWith('data:') ? '[embedded image data]' : dataUrl || '',
          }))
      : photos
          .filter((ph) => ph.isPublic)
          .map(({ dataUrl, ...rest }) => ({
            ...rest,
            mediaRef: typeof dataUrl === 'string' && dataUrl.startsWith('data:') ? '[embedded image data]' : dataUrl || '',
          }));
    const myCommunities = isSignedIn
      ? communities.filter(
          (c) => (c.memberIds || []).includes(uid) || c.ownerId === uid
        )
      : communities.filter((c) => c.isPublic);
    const myCollections = isSignedIn
      ? collections.filter(
          (c) => (c.followerIds || []).includes(uid) || c.ownerId === uid
        )
      : collections.filter((c) => c.isPublic);
    const myEvents = isSignedIn
      ? events.filter(
          (ev) =>
            ev.ownerId === uid ||
            (ev.goingIds || []).includes(uid) ||
            (ev.maybeIds || []).includes(uid) ||
            (ev.noIds || []).includes(uid)
        )
      : events.filter((ev) => ev.isPublic);
    const myPlusOnes = isSignedIn
      ? posts.filter((p) => (p.plusOneBy || []).includes(uid))
      : [];
    const myReviews = isSignedIn
      ? localReviews.filter((r) => r.authorId === uid)
      : localReviews.filter((r) => r.isPublic);

    return {
      profile: myProfile,
      circles: myCircles,
      posts: myPosts,
      photos: myPhotos,
      communities: myCommunities,
      collections: myCollections,
      events: myEvents,
      plusones: myPlusOnes,
      localReviews: myReviews,
    };
  }, [
    collections,
    communities,
    events,
    isSignedIn,
    localReviews,
    photos,
    posts,
    privateProfile?.circles,
    publicUsers,
    user,
  ]);

  const counts = useMemo<Record<CategoryKey, number>>(
    () => ({
      profile: dataset.profile ? 1 : 0,
      circles: dataset.circles.length,
      posts: dataset.posts.length,
      photos: dataset.photos.length,
      communities: dataset.communities.length,
      collections: dataset.collections.length,
      events: dataset.events.length,
      plusones: dataset.plusones.length,
      localReviews: dataset.localReviews.length,
    }),
    [dataset]
  );

  const selectedKeys = useMemo(
    () => CATEGORIES.map((c) => c.key).filter((k) => selected.has(k)),
    [selected]
  );

  const totalSelectedItems = useMemo(
    () => selectedKeys.reduce((sum, key) => sum + counts[key], 0),
    [counts, selectedKeys]
  );

  const estimatedPayload = useMemo(() => {
    const out: Record<string, unknown> = {};
    selectedKeys.forEach((k) => {
      out[k] = dataset[k];
    });
    return out;
  }, [dataset, selectedKeys]);

  const estimatedKb = useMemo(
    () => Math.max(1, Math.round(utf8ByteLength(JSON.stringify(estimatedPayload)) / 1024)),
    [estimatedPayload]
  );

  const toggleCategory = (key: CategoryKey) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleDownloadJson = () => {
    if (selectedKeys.length === 0) return;
    const exportedAt = new Date().toISOString();
    const scope = isSignedIn ? 'personal_account' : 'public_preview';
    const archive = {
      manifest: {
        product: 'Google+ Takeout (Data Liberation Front)',
        scope,
        exportedAt,
        categories: selectedKeys,
        totalItems: totalSelectedItems,
      },
      data: estimatedPayload,
    };
    const stamp = exportedAt.slice(0, 10);
    const filename = `google-plus-takeout-${scope}-${stamp}.json`;
    downloadBlob(JSON.stringify(archive, null, 2), filename, 'application/json;charset=utf-8');
    const note = `Downloaded ${filename} (${totalSelectedItems} item${totalSelectedItems === 1 ? '' : 's'}).`;
    setLastExportNote(note);
    showToast(note);
  };

  const handleDownloadHtml = () => {
    if (selectedKeys.length === 0) return;
    const exportedAt = new Date().toISOString();
    const scope = isSignedIn ? 'personal_account' : 'public_preview';
    const scopeLabel = isSignedIn
      ? `Personal archive for ${user?.displayName || user?.email || 'your account'}`
      : 'Public preview export (sign in to include private Circles and personal records)';
    const html = buildOfflineHtmlArchive(
      'Google+ Takeout Offline Archive',
      scopeLabel,
      exportedAt.replace('T', ' ').slice(0, 19) + ' UTC',
      selectedKeys,
      estimatedPayload
    );
    const stamp = exportedAt.slice(0, 10);
    const filename = `google-plus-takeout-${scope}-${stamp}.html`;
    downloadBlob(html, filename, 'text/html;charset=utf-8');
    const note = `Downloaded ${filename} (${totalSelectedItems} item${totalSelectedItems === 1 ? '' : 's'}).`;
    setLastExportNote(note);
    showToast(note);
  };

  return (
    <section className="cp-section" aria-labelledby="main-heading">
      {/* Retro Data Liberation Front Hero */}
      <header className="cp-dlf-hero">
        <div>
          <span className="cp-dlf-badge">
            <ShieldCheck size={14} aria-hidden="true" />
            Data Liberation Front
          </span>
          <h1 id="main-heading" tabIndex={-1} className="cp-dlf-title">
            Google+ Takeout — Export your data, it&apos;s yours!
          </h1>
          <p className="cp-dlf-quote">
            Users should always be able to take their profile, Circles, posts, photos, communities, events, and reviews with them in open, portable formats.
          </p>
        </div>
        <Download size={56} aria-hidden="true" style={{ opacity: 0.9 }} />
      </header>

      {!isSignedIn && (
        <div className="gplus-banner gplus-banner--auth" role="status">
          <span>
            You&apos;re browsing a <strong>public preview export</strong>. Sign in with Google to export your personal profile, private Circles, +1 history, and RSVPs.
          </span>
          <button
            type="button"
            className="gplus-btn gplus-btn--blue"
            onClick={() => void ensureSignedIn()}
          >
            Sign in with Google
          </button>
        </div>
      )}

      <div className="cp-toolbar" style={{ justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <CheckSquare size={17} style={{ color: 'var(--gplus-blue)' }} aria-hidden="true" />
          <strong>
            {isSignedIn ? 'Select your data to include' : 'Select public preview categories'}
          </strong>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className="cp-tiny-btn"
            onClick={() => setSelected(new Set(CATEGORIES.map((c) => c.key)))}
          >
            Select all
          </button>
          <button
            type="button"
            className="cp-tiny-btn"
            onClick={() => setSelected(new Set())}
          >
            Clear all
          </button>
        </div>
      </div>

      {/* Category Choice Cards */}
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="visually-hidden">Takeout export categories</legend>
        <div className="cp-takeout-grid">
          {CATEGORIES.map((cat) => {
            const Icon = cat.icon;
            const checked = selected.has(cat.key);
            const count = counts[cat.key];
            return (
              <label key={cat.key} className="cp-takeout-card">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleCategory(cat.key)}
                  style={{ marginBlockStart: 3, inlineSize: 18, blockSize: 18, flexShrink: 0 }}
                />
                <div style={{ flex: 1, minInlineSize: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBlockEnd: 4 }}>
                    <span style={{ fontWeight: 700, fontSize: '0.94rem', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <Icon size={15} style={{ color: cat.color }} aria-hidden="true" />
                      {cat.label}
                    </span>
                    <span className="gplus-pill">{count}</span>
                  </div>
                  <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                    {cat.description}
                  </p>
                </div>
              </label>
            );
          })}
        </div>
      </fieldset>

      {/* Export Actions Bar */}
      <div className="cp-takeout-summary">
        <div>
          <div style={{ fontWeight: 700, fontSize: '1.05rem' }}>
            {selectedKeys.length} of {CATEGORIES.length} categories selected · {totalSelectedItems} item
            {totalSelectedItems === 1 ? '' : 's'}
          </div>
          <div className="gplus-card-meta">
            Estimated size: ~{estimatedKb} KB · Scope:{' '}
            <strong>{isSignedIn ? 'Personal account' : 'Public preview only'}</strong>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <button
            type="button"
            className="gplus-btn gplus-btn--primary"
            disabled={selectedKeys.length === 0}
            onClick={handleDownloadJson}
          >
            <FileJson size={16} aria-hidden="true" />
            Download .json archive
          </button>
          <button
            type="button"
            className="gplus-btn gplus-btn--blue"
            disabled={selectedKeys.length === 0}
            onClick={handleDownloadHtml}
          >
            <FileCode2 size={16} aria-hidden="true" />
            Download .html viewer
          </button>
        </div>
      </div>

      {lastExportNote && (
        <div className="gplus-banner" style={{ background: '#e6f4ea', color: '#137333', borderRadius: 4, border: '1px solid #ceead6' }} role="status">
          <span>{lastExportNote}</span>
        </div>
      )}
    </section>
  );
}
