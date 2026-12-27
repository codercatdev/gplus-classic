import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { addDoc, collection, doc, updateDoc } from 'firebase/firestore';
import {
  BadgeCheck,
  Check,
  Code2,
  Copy,
  ExternalLink,
  Flag,
  Plus,
  Search,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import { useGPlus } from '../../App';
import { db, formatActionError, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { BrandPage } from '../../types/gplus';
import {
  escapeHtml,
  formatCount,
  getInitials,
  makeAvatarSvg,
  PAGE_CATEGORIES,
  PAGE_COVER_PRESETS,
  safeAvatar,
  safeCover,
  safeHref,
  useDialogLightDismiss,
} from './utils';

export function PagesView() {
  const {
    user,
    pages,
    activeIdentity,
    setActiveIdentity,
    ensureSignedIn,
    openComposer,
    navigate,
    showToast,
    showError,
  } = useGPlus();

  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [searchText, setSearchText] = useState('');
  const [busyPageId, setBusyPageId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Create Page modal state
  const createDialogRef = useRef<HTMLDialogElement>(null);
  const [draftName, setDraftName] = useState('');
  const [draftCategory, setDraftCategory] = useState(PAGE_CATEGORIES[0]);
  const [draftTagline, setDraftTagline] = useState('');
  const [draftAbout, setDraftAbout] = useState('');
  const [draftWebsite, setDraftWebsite] = useState('');
  const [draftAvatarURL, setDraftAvatarURL] = useState('');
  const [draftCoverURL, setDraftCoverURL] = useState(PAGE_COVER_PRESETS[0].value);
  const [nameError, setNameError] = useState<string | null>(null);

  // Badge Widget Builder state
  const [builderPageId, setBuilderPageId] = useState<string>('');
  const [builderTheme, setBuilderTheme] = useState<'light' | 'dark'>('light');
  const [builderLayout, setBuilderLayout] = useState<'portrait' | 'landscape'>('portrait');
  const [builderShowCover, setBuilderShowCover] = useState(true);
  const [builderShowTagline, setBuilderShowTagline] = useState(true);

  useDialogLightDismiss(createDialogRef, () => {});

  const filteredPages = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return pages.filter((pg) => {
      if (categoryFilter !== 'All' && pg.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        pg.name.toLowerCase().includes(q) ||
        pg.tagline.toLowerCase().includes(q) ||
        pg.category.toLowerCase().includes(q)
      );
    });
  }, [categoryFilter, pages, searchText]);

  const selectedBuilderPage = useMemo<BrandPage | null>(() => {
    if (builderPageId) {
      const found = pages.find((p) => p.id === builderPageId);
      if (found) return found;
    }
    return pages[0] || null;
  }, [builderPageId, pages]);

  const badgePath = useMemo(() => {
    if (!selectedBuilderPage) return '/badge/page-gplus';
    const qs = new URLSearchParams({
      theme: builderTheme,
      layout: builderLayout,
      cover: builderShowCover ? '1' : '0',
      tagline: builderShowTagline ? '1' : '0',
    });
    return `/badge/${encodeURIComponent(selectedBuilderPage.id)}?${qs.toString()}`;
  }, [builderLayout, builderShowCover, builderShowTagline, builderTheme, selectedBuilderPage]);

  const badgeFullUrl = `${typeof window !== 'undefined' ? window.location.origin : ''}${badgePath}`;
  const iframeSnippet = `<iframe src="${badgeFullUrl}" width="${builderLayout === 'portrait' ? 290 : 450}" height="${builderLayout === 'portrait' ? (builderShowCover ? 270 : 185) : 168}" style="border:0;overflow:hidden;" loading="lazy" title="${escapeHtml(selectedBuilderPage?.name || 'Google+ Page')} badge"></iframe>`;
  const scriptSnippet = `<div class="g-page" data-width="${builderLayout === 'portrait' ? 280 : 440}" data-layout="${builderLayout}" data-theme="${builderTheme}" data-showcoverphoto="${builderShowCover}" data-showtagline="${builderShowTagline}" data-href="${badgeFullUrl}"></div>\n<script src="${typeof window !== 'undefined' ? window.location.origin : ''}/badge/embed.js" async defer></script>`;

  const handleToggleFollow = useCallback(
    async (pg: BrandPage) => {
      const signedUser = await ensureSignedIn();
      if (!signedUser) return;
      setBusyPageId(pg.id);
      try {
        const currentSet = new Set(Array.isArray(pg.followerIds) ? pg.followerIds : []);
        const wasFollowing = currentSet.has(signedUser.uid);
        if (wasFollowing) currentSet.delete(signedUser.uid);
        else currentSet.add(signedUser.uid);
        const delta = wasFollowing ? -1 : 1;
        const nextCount = Math.max(0, (Number(pg.followerCount) || 0) + delta);
        await updateDoc(doc(db, 'pages', pg.id), {
          followerIds: Array.from(currentSet),
          followerCount: nextCount,
          updatedAt: new Date().toISOString(),
        });
        showToast(
          wasFollowing ? `Unfollowed ${pg.name}.` : `Added ${pg.name} to your Circles.`
        );
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.UPDATE, `pages/${pg.id}`);
        } catch {
          showError(formatActionError('Could not update page follow state.', err));
        }
      } finally {
        setBusyPageId(null);
      }
    },
    [ensureSignedIn, showError, showToast]
  );

  const handleTogglePlusOne = useCallback(
    async (pg: BrandPage) => {
      const signedUser = await ensureSignedIn();
      if (!signedUser) return;
      setBusyPageId(pg.id);
      try {
        const currentSet = new Set(Array.isArray(pg.plusOneBy) ? pg.plusOneBy : []);
        const wasActive = currentSet.has(signedUser.uid);
        if (wasActive) currentSet.delete(signedUser.uid);
        else currentSet.add(signedUser.uid);
        const nextArr = Array.from(currentSet);
        const nextCount = Math.max(0, (Number(pg.plusOneCount) || 0) + (wasActive ? -1 : 1));
        await updateDoc(doc(db, 'pages', pg.id), {
          plusOneBy: nextArr,
          plusOneCount: nextCount,
          updatedAt: new Date().toISOString(),
        });
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.UPDATE, `pages/${pg.id}`);
        } catch {
          showError(formatActionError('Could not update +1 for this Page.', err));
        }
      } finally {
        setBusyPageId(null);
      }
    },
    [ensureSignedIn, showError]
  );

  const handleActAsPage = async (pg: BrandPage) => {
    const signedUser = await ensureSignedIn();
    if (!signedUser) return;
    if (activeIdentity?.type === 'page' && activeIdentity.pageId === pg.id) {
      setActiveIdentity({
        type: 'user',
        id: signedUser.uid,
        displayName: signedUser.displayName || 'Google+ User',
        photoURL: signedUser.photoURL || '',
        verified: false,
      });
      showToast('Switched back to your personal profile.');
      return;
    }
    setActiveIdentity({
      type: 'page',
      id: pg.id,
      displayName: pg.name,
      photoURL: pg.avatarURL,
      verified: pg.verified,
      pageId: pg.id,
    });
    showToast(`Now posting as Page: ${pg.name}`);
  };

  const openCreateDialog = () => {
    setDraftName('');
    setDraftCategory(PAGE_CATEGORIES[0]);
    setDraftTagline('');
    setDraftAbout('');
    setDraftWebsite('');
    setDraftAvatarURL('');
    setDraftCoverURL(PAGE_COVER_PRESETS[0].value);
    setNameError(null);
    createDialogRef.current?.showModal();
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const name = draftName.trim();
    if (!name) {
      setNameError('Enter a Page name.');
      return;
    }
    const signedUser = await ensureSignedIn();
    if (!signedUser) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const cleanWebsiteRaw = draftWebsite.trim();
      const website =
        cleanWebsiteRaw && cleanWebsiteRaw.length <= 2048 && /^https?:\/\//i.test(cleanWebsiteRaw)
          ? cleanWebsiteRaw
          : '';
      const rawAv = safeAvatar(draftAvatarURL, name);
      const avatar = draftAvatarURL.trim() && rawAv && rawAv.length <= 500_000
        ? rawAv
        : makeAvatarSvg(getInitials(name), '#558b2f', '#7cb342');
      const rawCov = safeCover(draftCoverURL, name);
      const cover = rawCov && rawCov.length <= 500_000 ? rawCov : safeCover('', name);
      const docRef = await addDoc(collection(db, 'pages'), {
        name: name.slice(0, 100),
        category: draftCategory,
        tagline: draftTagline.trim().slice(0, 200),
        about: draftAbout.trim().slice(0, 4000),
        avatarURL: avatar,
        coverURL: cover,
        website,
        ownerId: signedUser.uid,
        followerIds: [signedUser.uid],
        followerCount: 1,
        plusOneBy: [],
        plusOneCount: 0,
        verified: false,
        isPublic: true,
        createdAt: now,
        updatedAt: now,
      });
      setBuilderPageId(docRef.id);
      createDialogRef.current?.close();
      showToast(`Created Page "${name}".`);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, 'pages');
      } catch {
        showError(formatActionError('Could not create Brand Page. Please check your inputs and try again.', err));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleCopySnippet = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label} copied to clipboard.`);
    } catch {
      showToast(`Select and copy the ${label.toLowerCase()} below.`);
    }
  };

  const handleLinkClick = (path: string, e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    navigate(path);
  };

  return (
    <section className="cp-section" aria-labelledby="main-heading">
      <header className="cp-page-header">
        <div>
          <h1 id="main-heading" tabIndex={-1} className="gplus-main-heading">
            Google+ Pages
          </h1>
          <p className="cp-page-subtitle">
            Follow brands, creators, and organizations, publish directly as a Page identity, and build embeddable Google+ Page badges for any website.
          </p>
        </div>

        <div className="cp-toolbar">
          <div className="cp-search-inline">
            <Search size={15} className="cp-search-inline-icon" aria-hidden="true" />
            <label htmlFor="cp-pages-search" className="visually-hidden">
              Search Pages
            </label>
            <input
              id="cp-pages-search"
              type="search"
              className="gplus-input"
              placeholder="Search Pages..."
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
          </div>
          <button
            type="button"
            className="gplus-btn gplus-btn--primary"
            onClick={openCreateDialog}
          >
            <Plus size={16} aria-hidden="true" />
            Create Page
          </button>
        </div>
      </header>

      {/* Active Page Identity Banner */}
      {activeIdentity?.type === 'page' && (
        <div className="gplus-banner gplus-banner--auth" role="status">
          <span>
            <Flag size={15} aria-hidden="true" style={{ display: 'inline', marginInlineEnd: 6, verticalAlign: '-2px' }} />
            Currently posting as Page: <strong>{activeIdentity.displayName}</strong>
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="gplus-btn gplus-btn--blue"
              onClick={() => openComposer()}
            >
              Share as Page
            </button>
            <button
              type="button"
              className="gplus-btn"
              onClick={() => {
                if (user) {
                  setActiveIdentity({
                    type: 'user',
                    id: user.uid,
                    displayName: user.displayName || 'Google+ User',
                    photoURL: user.photoURL || '',
                    verified: false,
                  });
                } else {
                  setActiveIdentity(null);
                }
                showToast('Switched back to personal profile.');
              }}
            >
              Switch back
            </button>
          </div>
        </div>
      )}

      {/* Category Filter Pills */}
      <div className="gplus-pill-row" role="group" aria-label="Filter Pages by category">
        {['All', ...PAGE_CATEGORIES].map((cat) => {
          const active = categoryFilter === cat;
          return (
            <button
              key={cat}
              type="button"
              className="gplus-pill"
              aria-pressed={active}
              style={
                active
                  ? {
                      background: 'var(--gplus-red)',
                      color: '#ffffff',
                      borderColor: 'var(--gplus-red-dark)',
                    }
                  : { cursor: 'pointer' }
              }
              onClick={() => setCategoryFilter(cat)}
            >
              {cat}
            </button>
          );
        })}
      </div>

      {/* Pages Grid */}
      {filteredPages.length === 0 ? (
        <div className="gplus-empty-state">
          No Brand Pages match your current filter. Create the first one!
        </div>
      ) : (
        <div className="cp-pages-grid">
          {filteredPages.map((pg) => {
            const isFollowing = Boolean(user && (pg.followerIds || []).includes(user.uid));
            const isPlusOned = Boolean(user && (pg.plusOneBy || []).includes(user.uid));
            const isActingAs = activeIdentity?.type === 'page' && activeIdentity.pageId === pg.id;
            const websiteHref = safeHref(pg.website);

            return (
              <article key={pg.id} className="gplus-card cp-page-card">
                <img
                  src={safeCover(pg.coverURL, pg.name)}
                  alt=""
                  className="cp-page-card-cover"
                  width={560}
                  height={210}
                />
                <div className="cp-page-card-content">
                  <div className="cp-page-card-avatar-row">
                    <img
                      src={safeAvatar(pg.avatarURL, pg.name)}
                      alt={`${pg.name} logo`}
                      width={56}
                      height={56}
                      className="cp-page-avatar"
                    />
                    <span className="gplus-pill" style={{ marginBlockEnd: 4 }}>
                      {pg.category}
                    </span>
                  </div>

                  <div>
                    <h2 className="gplus-card-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span>{pg.name}</span>
                      {pg.verified && (
                        <BadgeCheck
                          size={16}
                          className="cp-verified-icon"
                          aria-label="Verified Page"
                        />
                      )}
                    </h2>
                    <div className="gplus-card-meta">
                      {formatCount(pg.followerCount)} in Circles
                      {websiteHref && (
                        <>
                          {' · '}
                          <a href={websiteHref} target="_blank" rel="noopener noreferrer">
                            Website <ExternalLink size={11} aria-hidden="true" style={{ display: 'inline' }} />
                          </a>
                        </>
                      )}
                    </div>
                  </div>

                  <p className="gplus-card-body gplus-clamp-3">
                    {pg.tagline || pg.about || 'Official Google+ Brand Page.'}
                  </p>

                  <footer className="gplus-card-footer">
                    <button
                      type="button"
                      className="gplus-plusone-btn"
                      aria-pressed={isPlusOned}
                      aria-label={`+1 ${pg.name} (${pg.plusOneCount || 0} +1s)`}
                      disabled={busyPageId === pg.id}
                      onClick={() => void handleTogglePlusOne(pg)}
                    >
                      +1 <span style={{ fontWeight: 500 }}>{formatCount(pg.plusOneCount)}</span>
                    </button>

                    <button
                      type="button"
                      className={`gplus-btn${isFollowing ? ' gplus-btn--green' : ''}`}
                      disabled={busyPageId === pg.id}
                      aria-pressed={isFollowing}
                      onClick={() => void handleToggleFollow(pg)}
                    >
                      {isFollowing ? <UserCheck size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}
                      {isFollowing ? 'Following' : 'Follow'}
                    </button>

                    <button
                      type="button"
                      className={`gplus-btn${isActingAs ? ' gplus-btn--blue' : ' gplus-btn--ghost'}`}
                      onClick={() => void handleActAsPage(pg)}
                    >
                      {isActingAs ? <Check size={14} aria-hidden="true" /> : <Flag size={14} aria-hidden="true" />}
                      {isActingAs ? 'Posting as Page' : 'Post as this Page'}
                    </button>
                  </footer>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Embeddable Google+ Badge Widget Builder (§3.6) */}
      <article className="cp-badge-builder" aria-labelledby="badge-builder-heading">
        <header className="cp-about-card-head">
          <div>
            <h2 id="badge-builder-heading" style={{ margin: 0, fontSize: '1.2rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Code2 size={18} style={{ color: 'var(--gplus-red)' }} aria-hidden="true" />
              Embeddable Google+ Badge Builder
            </h2>
            <p className="cp-page-subtitle">
              Configure a portable Page badge to embed in any blog or site sidebar.
            </p>
          </div>
          {selectedBuilderPage && (
            <a
              href={badgePath}
              className="gplus-btn"
              onClick={(e) => handleLinkClick(badgePath, e)}
            >
              Open standalone badge
              <ExternalLink size={14} aria-hidden="true" />
            </a>
          )}
        </header>

        <div className="cp-badge-builder-grid">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="gplus-field">
              <label htmlFor="badge-page-select" className="gplus-label">
                Choose Page
              </label>
              <select
                id="badge-page-select"
                className="gplus-select"
                value={selectedBuilderPage?.id || ''}
                onChange={(e) => setBuilderPageId(e.target.value)}
              >
                {pages.map((pg) => (
                  <option key={pg.id} value={pg.id}>
                    {pg.name} ({pg.category})
                  </option>
                ))}
              </select>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: 12 }}>
              <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className="gplus-label" style={{ marginBlockEnd: 6 }}>Theme</legend>
                <div style={{ display: 'flex', gap: 12 }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <input
                      type="radio"
                      name="badge-theme"
                      checked={builderTheme === 'light'}
                      onChange={() => setBuilderTheme('light')}
                    />
                    Light
                  </label>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <input
                      type="radio"
                      name="badge-theme"
                      checked={builderTheme === 'dark'}
                      onChange={() => setBuilderTheme('dark')}
                    />
                    Dark
                  </label>
                </div>
              </fieldset>

              <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className="gplus-label" style={{ marginBlockEnd: 6 }}>Layout</legend>
                <div style={{ display: 'flex', gap: 12 }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <input
                      type="radio"
                      name="badge-layout"
                      checked={builderLayout === 'portrait'}
                      onChange={() => setBuilderLayout('portrait')}
                    />
                    Portrait
                  </label>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <input
                      type="radio"
                      name="badge-layout"
                      checked={builderLayout === 'landscape'}
                      onChange={() => setBuilderLayout('landscape')}
                    />
                    Landscape
                  </label>
                </div>
              </fieldset>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={builderShowCover}
                  onChange={(e) => setBuilderShowCover(e.target.checked)}
                />
                Show cover photo
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={builderShowTagline}
                  onChange={(e) => setBuilderShowTagline(e.target.checked)}
                />
                Show tagline
              </label>
            </div>

            <div>
              <div className="cp-about-card-head" style={{ marginBlockEnd: 4 }}>
                <span className="gplus-label">HTML iframe embed</span>
                <button
                  type="button"
                  className="cp-tiny-btn"
                  onClick={() => void handleCopySnippet(iframeSnippet, 'iframe snippet')}
                >
                  <Copy size={12} aria-hidden="true" /> Copy
                </button>
              </div>
              <pre className="cp-snippet-box">{iframeSnippet}</pre>
            </div>

            <div>
              <div className="cp-about-card-head" style={{ marginBlockEnd: 4 }}>
                <span className="gplus-label">Classic script widget snippet</span>
                <button
                  type="button"
                  className="cp-tiny-btn"
                  onClick={() => void handleCopySnippet(scriptSnippet, 'script snippet')}
                >
                  <Copy size={12} aria-hidden="true" /> Copy
                </button>
              </div>
              <pre className="cp-snippet-box">{scriptSnippet}</pre>
            </div>
          </div>

          {/* Live Interactive Preview */}
          <div className="cp-badge-preview-stage" aria-label="Live badge preview">
            {selectedBuilderPage ? (
              <div
                className={`cp-badge-widget cp-badge-widget--${builderLayout}${
                  builderTheme === 'dark' ? ' cp-badge-widget--dark' : ''
                }`}
              >
                {builderShowCover && (
                  <img
                    src={safeCover(selectedBuilderPage.coverURL, selectedBuilderPage.name)}
                    alt=""
                    className="cp-badge-widget-cover"
                    width={builderLayout === 'portrait' ? 280 : 136}
                    height={92}
                  />
                )}
                <div className="cp-badge-widget-inner">
                  <div className="cp-badge-widget-head">
                    <img
                      src={safeAvatar(selectedBuilderPage.avatarURL, selectedBuilderPage.name)}
                      alt=""
                      width={42}
                      height={42}
                      style={{ borderRadius: 4, objectFit: 'cover', flexShrink: 0 }}
                    />
                    <div style={{ minInlineSize: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.96rem', display: 'flex', alignItems: 'center', gap: 4 }}>
                        <span>{selectedBuilderPage.name}</span>
                        {selectedBuilderPage.verified && (
                          <BadgeCheck size={14} style={{ color: 'var(--gplus-blue)' }} aria-label="Verified" />
                        )}
                      </div>
                      <div style={{ fontSize: '0.78rem', opacity: 0.78 }}>
                        {formatCount(selectedBuilderPage.followerCount)} in Circles
                      </div>
                    </div>
                  </div>
                  {builderShowTagline && selectedBuilderPage.tagline && (
                    <p style={{ margin: 0, fontSize: '0.82rem', opacity: 0.88 }}>
                      {selectedBuilderPage.tagline}
                    </p>
                  )}
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="gplus-btn gplus-btn--primary"
                      style={{ minBlockSize: 30, paddingBlock: 3, fontSize: '0.78rem' }}
                      onClick={() => void handleToggleFollow(selectedBuilderPage)}
                    >
                      {user && (selectedBuilderPage.followerIds || []).includes(user.uid)
                        ? 'Following'
                        : 'Follow'}
                    </button>
                    <button
                      type="button"
                      className="gplus-plusone-btn"
                      style={{ minBlockSize: 30, fontSize: '0.78rem' }}
                      onClick={() => void handleTogglePlusOne(selectedBuilderPage)}
                    >
                      +1 {selectedBuilderPage.plusOneCount || 0}
                    </button>
                  </div>
                  <div className="cp-badge-widget-brand">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, opacity: 0.82 }}>
                      <span className="cp-badge-widget-gmark" aria-hidden="true">g+</span>
                      Google+ Page
                    </span>
                    <Sparkles size={13} aria-hidden="true" style={{ opacity: 0.65 }} />
                  </div>
                </div>
              </div>
            ) : (
              <span className="gplus-card-meta">Create a Page above to preview its badge.</span>
            )}
          </div>
        </div>
      </article>

      {/* Create Brand Page Modal */}
      <dialog
        ref={createDialogRef}
        className="cp-dialog"
        aria-labelledby="create-page-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          if (createDialogRef.current) createDialogRef.current.returnValue = '';
        }}
      >
        <form onSubmit={(e) => void handleCreateSubmit(e)} noValidate>
          <header className="cp-dialog-header">
            <h1 id="create-page-title" className="cp-dialog-title">
              <Flag size={18} style={{ color: 'var(--gplus-red)' }} aria-hidden="true" />
              Create a Brand Page
            </h1>
            <button
              type="button"
              className="cp-dialog-close"
              aria-label="Close create page dialog"
              onClick={() => createDialogRef.current?.close()}
            >
              <X size={20} aria-hidden="true" />
            </button>
          </header>

          <div className="cp-dialog-body">
            <div className="gplus-field">
              <label htmlFor="page-name-input" className="gplus-label">
                Page name
              </label>
              <input
                id="page-name-input"
                type="text"
                className="gplus-input"
                required
                autoFocus
                maxLength={100}
                aria-invalid={nameError ? 'true' : 'false'}
                aria-describedby={nameError ? 'page-name-error' : undefined}
                data-error="page-name-error"
                value={draftName}
                onChange={(e) => {
                  setDraftName(e.target.value);
                  if (nameError) setNameError(null);
                }}
              />
              {nameError && (
                <span id="page-name-error" className="gplus-error-text" role="alert">
                  {nameError}
                </span>
              )}
            </div>

            <div className="gplus-field">
              <label htmlFor="page-cat-select" className="gplus-label">
                Category
              </label>
              <select
                id="page-cat-select"
                className="gplus-select"
                value={draftCategory}
                onChange={(e) => setDraftCategory(e.target.value)}
              >
                {PAGE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="gplus-field">
              <label htmlFor="page-tagline-input" className="gplus-label">
                Tagline
              </label>
              <input
                id="page-tagline-input"
                type="text"
                className="gplus-input"
                maxLength={200}
                value={draftTagline}
                onChange={(e) => setDraftTagline(e.target.value)}
              />
            </div>

            <div className="gplus-field">
              <label htmlFor="page-about-input" className="gplus-label">
                About
              </label>
              <textarea
                id="page-about-input"
                className="gplus-textarea"
                maxLength={4000}
                rows={3}
                value={draftAbout}
                onChange={(e) => setDraftAbout(e.target.value)}
              />
            </div>

            <div className="gplus-field">
              <label htmlFor="page-web-input" className="gplus-label">
                Website URL (optional)
              </label>
              <input
                id="page-web-input"
                type="url"
                className="gplus-input"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="https://example.com"
                value={draftWebsite}
                onChange={(e) => setDraftWebsite(e.target.value)}
              />
            </div>

            <div className="gplus-field">
              <label htmlFor="page-avatar-input" className="gplus-label">
                Avatar URL (optional — auto-generated if left blank)
              </label>
              <input
                id="page-avatar-input"
                type="url"
                className="gplus-input"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={draftAvatarURL}
                onChange={(e) => setDraftAvatarURL(e.target.value)}
              />
            </div>

            <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="gplus-label" style={{ marginBlockEnd: 6 }}>
                Cover banner preset
              </legend>
              <div className="gplus-pill-row">
                {PAGE_COVER_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className="gplus-pill"
                    aria-pressed={draftCoverURL === preset.value}
                    style={
                      draftCoverURL === preset.value
                        ? { background: 'var(--gplus-blue)', color: '#fff', borderColor: 'var(--gplus-blue-dark)' }
                        : { cursor: 'pointer' }
                    }
                    onClick={() => setDraftCoverURL(preset.value)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </fieldset>
          </div>

          <footer className="cp-dialog-footer">
            <button
              type="button"
              className="gplus-btn"
              onClick={() => createDialogRef.current?.close()}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="gplus-btn gplus-btn--primary"
              disabled={saving}
            >
              {saving ? 'Creating…' : 'Create Page'}
            </button>
          </footer>
        </form>
      </dialog>
    </section>
  );
}
