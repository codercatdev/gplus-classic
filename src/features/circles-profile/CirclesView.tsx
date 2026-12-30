import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
} from 'react';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import {
  BadgeCheck,
  Check,
  CircleDot,
  Edit3,
  Grid2x2,
  GripHorizontal,
  Plus,
  Search,
  Trash2,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import { DEFAULT_CIRCLES, useGPlus } from '../../App';
import { db, formatActionError, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { Circle, UserProfile } from '../../types/gplus';
import { CircleChecklistMenu } from './CircleChecklistMenu';
import {
  CIRCLE_COLOR_SWATCHES,
  CORE_CIRCLE_IDS,
  formatCount,
  getProfilePath,
  normalizeCircles,
  safeAvatar,
  slugifyCircleId,
  useDialogLightDismiss,
} from './utils';

type CircleMode = 'rings' | 'matrix';

export function CirclesView() {
  const {
    user,
    privateProfile,
    publicUsers,
    ensureSignedIn,
    navigate,
    showToast,
    showError,
    authedPost,
  } = useGPlus();

  const [mode, setMode] = useState<CircleMode>('rings');
  const [filterText, setFilterText] = useState('');
  const [filterCircleId, setFilterCircleId] = useState<string>('all');
  const [draggingUid, setDraggingUid] = useState<string | null>(null);
  const [dropCircleId, setDropCircleId] = useState<string | null>(null);
  const [pulsingCircleId, setPulsingCircleId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Selected circle for inspector modal
  const [inspectCircleId, setInspectCircleId] = useState<string | null>(null);
  const inspectDialogRef = useRef<HTMLDialogElement>(null);

  // Create / edit circle modal
  const [editorMode, setEditorMode] = useState<'create' | 'edit'>('create');
  const [editingCircleId, setEditingCircleId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftColor, setDraftColor] = useState(CIRCLE_COLOR_SWATCHES[4]);
  const [draftDescription, setDraftDescription] = useState('');
  const [draftInitialMemberId, setDraftInitialMemberId] = useState<string | null>(null);
  const [dropCreateActive, setDropCreateActive] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const editorDialogRef = useRef<HTMLDialogElement>(null);

  // Delete confirmation modal
  const [confirmDeleteCircleId, setConfirmDeleteCircleId] = useState<string | null>(null);
  const deleteDialogRef = useRef<HTMLDialogElement>(null);

  useDialogLightDismiss(inspectDialogRef, () => setInspectCircleId(null));
  useDialogLightDismiss(editorDialogRef, () => setEditingCircleId(null));
  useDialogLightDismiss(deleteDialogRef, () => setConfirmDeleteCircleId(null));

  const circles = useMemo(
    () => normalizeCircles(privateProfile?.circles),
    [privateProfile?.circles]
  );

  const userMap = useMemo(() => {
    const map = new Map<string, UserProfile>();
    publicUsers.forEach((u) => map.set(u.uid, u));
    return map;
  }, [publicUsers]);

  const myProfile = user ? userMap.get(user.uid) : undefined;

  // Exclude self from draggable deck when signed in
  const allPeople = useMemo(
    () => publicUsers.filter((p) => !p.isPage && p.uid !== user?.uid),
    [publicUsers, user?.uid]
  );

  const filteredPeople = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return allPeople.filter((p) => {
      if (filterCircleId !== 'all') {
        const target = circles.find((c) => c.id === filterCircleId);
        if (!target || !target.memberIds.includes(p.uid)) return false;
      }
      if (!q) return true;
      return (
        p.displayName.toLowerCase().includes(q) ||
        p.tagline.toLowerCase().includes(q) ||
        (p.vanityUrl || '').toLowerCase().includes(q)
      );
    });
  }, [allPeople, filterText, filterCircleId, circles]);

  const uniqueInCirclesCount = useMemo(() => {
    const set = new Set<string>();
    circles.forEach((c) => c.memberIds.forEach((id) => set.add(id)));
    return set.size;
  }, [circles]);

  // "People who have you in Circles" count from user's own followersCount
  const haveYouInCirclesCount = myProfile?.followersCount ?? 0;

  const inspectCircle = useMemo(
    () => circles.find((c) => c.id === inspectCircleId) || null,
    [circles, inspectCircleId]
  );

  const confirmDeleteCircle = useMemo(
    () => circles.find((c) => c.id === confirmDeleteCircleId) || null,
    [circles, confirmDeleteCircleId]
  );

  useEffect(() => {
    const dlg = inspectDialogRef.current;
    if (!dlg) return;
    if (inspectCircle && !dlg.open) {
      dlg.showModal();
    } else if (!inspectCircle && dlg.open) {
      dlg.close();
    }
  }, [inspectCircle]);

  useEffect(() => {
    const dlg = deleteDialogRef.current;
    if (!dlg) return;
    if (confirmDeleteCircle && !dlg.open) {
      dlg.showModal();
    } else if (!confirmDeleteCircle && dlg.open) {
      dlg.close();
    }
  }, [confirmDeleteCircle]);

  const triggerPulse = useCallback((circleId: string) => {
    setPulsingCircleId(circleId);
    window.setTimeout(() => {
      setPulsingCircleId((curr) => (curr === circleId ? null : curr));
    }, 460);
  }, []);

  const persistCircles = useCallback(
    async (nextCircles: Circle[], successMessage?: string) => {
      const signedUser = await ensureSignedIn();
      if (!signedUser) return false;
      setSaving(true);
      try {
        const now = new Date().toISOString();
        const privRef = doc(db, 'users_private', signedUser.uid);
        if (privateProfile) {
          await updateDoc(privRef, {
            circles: nextCircles,
            updatedAt: now,
          });
        } else {
          const snap = await getDoc(privRef);
          if (snap.exists()) {
            await updateDoc(privRef, {
              circles: nextCircles,
              updatedAt: now,
            });
          } else {
            await setDoc(privRef, {
              uid: signedUser.uid,
              email: signedUser.email || '',
              circles: nextCircles.length > 0 ? nextCircles : DEFAULT_CIRCLES,
              pinnedSparks: ['Photography', 'Retro Computing'],
              mutedPostIds: [],
              profileVisitors: [],
              notificationsPrefs: { social: true, game: true, sounds: true },
              updatedAt: now,
            });
          }
        }
        if (successMessage) showToast(successMessage);
        return true;
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.WRITE, `users_private/${signedUser.uid}`);
        } catch {
          showError(formatActionError('Could not save your Circles right now. Please try again.', err));
        }
        return false;
      } finally {
        setSaving(false);
      }
    },
    [ensureSignedIn, privateProfile, showError, showToast]
  );

  const emitCircleAddNotification = useCallback(
    (recipientId: string, circleId: string) => {
      if (!user || recipientId === user.uid) return;
      void authedPost('/api/notifications/emit', {
        recipientId,
        category: 'social',
        type: 'circle_add',
        circleId,
      }).catch(() => {
        // Non-blocking social notification
      });
    },
    [authedPost, user]
  );

  const syncFollowers = useCallback(
    (targetUids: string[]) => {
      const unique = Array.from(new Set(targetUids.filter(Boolean)));
      if (unique.length === 0) return;
      void authedPost('/api/circles/sync-followers', { targetUids: unique }).catch(() => {
        // Non-blocking follower count sync
      });
    },
    [authedPost]
  );

  const handleToggleMembership = useCallback(
    async (circleId: string, memberId: string) => {
      if (user && memberId === user.uid) return;
      const target = circles.find((c) => c.id === circleId);
      if (!target) return;
      const alreadyIn = target.memberIds.includes(memberId);
      const personName = userMap.get(memberId)?.displayName || 'this person';

      const nextCircles = circles.map((c) => {
        if (c.id !== circleId) return c;
        const nextSet = new Set(c.memberIds);
        if (alreadyIn) nextSet.delete(memberId);
        else nextSet.add(memberId);
        return { ...c, memberIds: Array.from(nextSet) };
      });

      const ok = await persistCircles(
        nextCircles,
        alreadyIn
          ? `Removed ${personName} from ${target.name}.`
          : `Added ${personName} to ${target.name}.`
      );
      if (ok) {
        triggerPulse(circleId);
        syncFollowers([memberId]);
        if (!alreadyIn) {
          emitCircleAddNotification(memberId, circleId);
        }
      }
    },
    [circles, emitCircleAddNotification, persistCircles, syncFollowers, triggerPulse, user, userMap]
  );

  const handleAddMemberToCircle = useCallback(
    async (circleId: string, memberId: string) => {
      if (user && memberId === user.uid) return;
      const target = circles.find((c) => c.id === circleId);
      if (!target) return;
      const personName = userMap.get(memberId)?.displayName || 'this person';
      if (target.memberIds.includes(memberId)) {
        showToast(`${personName} is already in ${target.name}.`);
        return;
      }
      const nextCircles = circles.map((c) =>
        c.id === circleId
          ? { ...c, memberIds: Array.from(new Set([...c.memberIds, memberId])) }
          : c
      );
      const ok = await persistCircles(nextCircles, `Added ${personName} to ${target.name}.`);
      if (ok) {
        triggerPulse(circleId);
        syncFollowers([memberId]);
        emitCircleAddNotification(memberId, circleId);
      }
    },
    [circles, emitCircleAddNotification, persistCircles, showToast, syncFollowers, triggerPulse, user, userMap]
  );

  const handleDragStart = (e: DragEvent<HTMLElement>, uid: string) => {
    setDraggingUid(uid);
    e.dataTransfer.setData('text/plain', uid);
    e.dataTransfer.effectAllowed = 'copy';
  };

  const handleDragEnd = () => {
    setDraggingUid(null);
    setDropCircleId(null);
  };

  const handleRingDragOver = (e: DragEvent<HTMLButtonElement>, circleId: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (dropCircleId !== circleId) setDropCircleId(circleId);
  };

  const handleRingDrop = (e: DragEvent<HTMLButtonElement>, circleId: string) => {
    e.preventDefault();
    const uid = e.dataTransfer.getData('text/plain') || draggingUid;
    setDraggingUid(null);
    setDropCircleId(null);
    if (uid) {
      void handleAddMemberToCircle(circleId, uid);
    }
  };

  const openCreateDialog = (initialMemberId?: string) => {
    setEditorMode('create');
    setEditingCircleId(null);
    setDraftName('');
    setDraftColor(CIRCLE_COLOR_SWATCHES[circles.length % CIRCLE_COLOR_SWATCHES.length]);
    setDraftDescription('');
    setDraftInitialMemberId(initialMemberId || null);
    setNameError(null);
    editorDialogRef.current?.showModal();
  };

  const openEditDialog = (circle: Circle) => {
    setInspectCircleId(null);
    setEditorMode('edit');
    setEditingCircleId(circle.id);
    setDraftName(circle.name);
    setDraftColor(circle.color);
    setDraftDescription(circle.description || '');
    setDraftInitialMemberId(null);
    setNameError(null);
    editorDialogRef.current?.showModal();
  };

  const handleEditorSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = draftName.trim();
    if (!trimmedName) {
      setNameError('Enter a name for this Circle.');
      return;
    }
    if (trimmedName.length > 40) {
      setNameError('Keep Circle names to 40 characters or fewer.');
      return;
    }

    let nextCircles: Circle[];
    let msg: string;
    let createdCircleId: string | null = null;
    const seededMemberId =
      editorMode === 'create' && draftInitialMemberId && draftInitialMemberId !== user?.uid
        ? draftInitialMemberId
        : null;
    if (editorMode === 'create') {
      const newCircle: Circle = {
        id: slugifyCircleId(trimmedName),
        name: trimmedName,
        color: draftColor,
        description: draftDescription.trim() || 'Custom Google+ Circle',
        memberIds: seededMemberId ? [seededMemberId] : [],
      };
      createdCircleId = newCircle.id;
      nextCircles = [...circles, newCircle];
      msg = seededMemberId
        ? `Created "${trimmedName}" circle with ${userMap.get(seededMemberId)?.displayName || '1 member'}.`
        : `Created "${trimmedName}" circle.`;
    } else {
      nextCircles = circles.map((c) =>
        c.id === editingCircleId
          ? {
              ...c,
              name: trimmedName,
              color: draftColor,
              description: draftDescription.trim(),
            }
          : c
      );
      msg = `Updated "${trimmedName}" circle.`;
    }

    const ok = await persistCircles(nextCircles, msg);
    if (ok) {
      if (seededMemberId && createdCircleId) {
        syncFollowers([seededMemberId]);
        emitCircleAddNotification(seededMemberId, createdCircleId);
      }
      editorDialogRef.current?.close();
      setEditingCircleId(null);
      setDraftInitialMemberId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteCircle) return;
    const removedName = confirmDeleteCircle.name;
    const affectedMemberIds = [...confirmDeleteCircle.memberIds];
    const nextCircles = circles.filter((c) => c.id !== confirmDeleteCircle.id);
    const ok = await persistCircles(nextCircles, `Deleted "${removedName}" circle.`);
    if (ok) {
      syncFollowers(affectedMemberIds);
      if (filterCircleId === confirmDeleteCircle.id) setFilterCircleId('all');
      setConfirmDeleteCircleId(null);
      setInspectCircleId(null);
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
            People &amp; Circles
          </h1>
          <p className="cp-page-subtitle">
            Group friends, family, colleagues, and creators into intentional Circles so every post reaches the right audience.
          </p>
        </div>

        <div className="cp-toolbar">
          <div className="cp-segmented" role="group" aria-label="Circles view layout">
            <button
              type="button"
              className="cp-segmented-btn"
              aria-pressed={mode === 'rings'}
              onClick={() => setMode('rings')}
            >
              <CircleDot size={15} aria-hidden="true" />
              2011 Orbit Rings
            </button>
            <button
              type="button"
              className="cp-segmented-btn"
              aria-pressed={mode === 'matrix'}
              onClick={() => setMode('matrix')}
            >
              <Grid2x2 size={15} aria-hidden="true" />
              2015 Checkboxes
            </button>
          </div>
          <button
            type="button"
            className="gplus-btn gplus-btn--primary"
            onClick={() => openCreateDialog()}
          >
            <Plus size={16} aria-hidden="true" />
            New Circle
          </button>
        </div>
      </header>

      {!user && (
        <div className="gplus-banner gplus-banner--auth" role="status">
          <span>
            Sign in with Google to save your custom Circles and organize who sees your posts.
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

      {/* Discovery stats bar */}
      <div className="cp-circles-stats" aria-label="Circle summary">
        <div className="cp-stat-card">
          <span className="cp-stat-icon" style={{ color: 'var(--gplus-red)' }} aria-hidden="true">
            <Users size={18} />
          </span>
          <div>
            <div className="cp-stat-value">{formatCount(haveYouInCirclesCount)}</div>
            <div className="cp-stat-label">Have you in Circles</div>
          </div>
        </div>
        <div className="cp-stat-card">
          <span className="cp-stat-icon" style={{ color: 'var(--gplus-blue)' }} aria-hidden="true">
            <CircleDot size={18} />
          </span>
          <div>
            <div className="cp-stat-value">{circles.length}</div>
            <div className="cp-stat-label">Active Circles</div>
          </div>
        </div>
        <div className="cp-stat-card">
          <span className="cp-stat-icon" style={{ color: 'var(--gplus-green)' }} aria-hidden="true">
            <Check size={18} />
          </span>
          <div>
            <div className="cp-stat-value">{uniqueInCirclesCount}</div>
            <div className="cp-stat-label">People in your Circles</div>
          </div>
        </div>
        <div className="cp-stat-card">
          <span className="cp-stat-icon" style={{ color: 'var(--gplus-yellow)' }} aria-hidden="true">
            <Search size={18} />
          </span>
          <div>
            <div className="cp-stat-value">{allPeople.length}</div>
            <div className="cp-stat-label">Suggested people</div>
          </div>
        </div>
      </div>

      {/* Filter toolbar */}
      <div className="cp-circles-deck">
        <div className="cp-circles-deck-header">
          <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700 }}>
            {mode === 'rings' ? 'People Deck — Drag onto a Circle ring' : 'People & Circle Matrix'}
          </h2>
          <div className="cp-toolbar">
            <div className="cp-search-inline">
              <Search size={15} className="cp-search-inline-icon" aria-hidden="true" />
              <label htmlFor="cp-people-filter" className="visually-hidden">
                Filter people by name or tagline
              </label>
              <input
                id="cp-people-filter"
                type="search"
                className="gplus-input"
                placeholder="Find people..."
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
              />
            </div>
            <label htmlFor="cp-circle-filter" className="visually-hidden">
              Filter by circle membership
            </label>
            <select
              id="cp-circle-filter"
              className="gplus-select"
              style={{ inlineSize: 'auto', minBlockSize: 38 }}
              value={filterCircleId}
              onChange={(e) => setFilterCircleId(e.target.value)}
            >
              <option value="all">All people ({allPeople.length})</option>
              {circles.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.memberIds.length})
                </option>
              ))}
            </select>
          </div>
        </div>

        {filteredPeople.length === 0 ? (
          <div className="gplus-empty-state">
            No people match your current filter. Try clearing the search or picking &ldquo;All people.&rdquo;
          </div>
        ) : mode === 'rings' ? (
          <div className="cp-people-deck-grid">
            {filteredPeople.map((person) => {
              const memberCircles = circles.filter((c) => c.memberIds.includes(person.uid));
              const profilePath = getProfilePath(person);
              return (
                <article
                  key={person.uid}
                  className={`cp-person-chip${draggingUid === person.uid ? ' cp-person-chip--dragging' : ''}`}
                  draggable
                  onDragStart={(e) => handleDragStart(e, person.uid)}
                  onDragEnd={handleDragEnd}
                  aria-label={`${person.displayName} person card`}
                >
                  <div className="cp-person-chip-top">
                    <img
                      src={safeAvatar(person.photoURL, person.displayName)}
                      alt=""
                      width={40}
                      height={40}
                      className="gplus-avatar"
                      style={{ inlineSize: 40, blockSize: 40 }}
                    />
                    <div className="cp-person-chip-info">
                      <a
                        href={profilePath}
                        className="cp-person-name"
                        onClick={(e) => handleLinkClick(profilePath, e)}
                      >
                        <span>{person.displayName}</span>
                        {person.verified && (
                          <BadgeCheck
                            size={14}
                            className="cp-verified-icon"
                            aria-label="Verified profile"
                          />
                        )}
                      </a>
                      <div className="cp-person-sub">{person.tagline || person.vanityUrl}</div>
                    </div>
                    <GripHorizontal
                      size={16}
                      aria-hidden="true"
                      style={{ color: 'var(--text-muted)', flexShrink: 0 }}
                    />
                  </div>

                  {memberCircles.length > 0 && (
                    <div className="gplus-pill-row">
                      {memberCircles.map((c) => (
                        <span key={c.id} className="gplus-pill" style={{ paddingBlock: 1, fontSize: '0.72rem' }}>
                          <span
                            className="cp-circle-dot"
                            style={{ background: c.color, inlineSize: 8, blockSize: 8 }}
                            aria-hidden="true"
                          />
                          {c.name}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="cp-person-chip-actions">
                    <CircleChecklistMenu
                      personName={person.displayName}
                      memberId={person.uid}
                      circles={circles}
                      onToggle={handleToggleMembership}
                      compact
                    />
                    <span className="gplus-card-meta">
                      {formatCount(person.followersCount)} followers
                    </span>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          /* 2015 Checkbox Matrix Mode */
          <div className="cp-matrix-grid">
            {filteredPeople.map((person) => {
              const profilePath = getProfilePath(person);
              return (
                <article key={person.uid} className="cp-matrix-card">
                  <header className="gplus-card-header">
                    <img
                      src={safeAvatar(person.photoURL, person.displayName)}
                      alt=""
                      width={44}
                      height={44}
                      className="gplus-avatar"
                      style={{ inlineSize: 44, blockSize: 44 }}
                    />
                    <div style={{ minInlineSize: 0, flex: 1 }}>
                      <a
                        href={profilePath}
                        className="cp-person-name"
                        onClick={(e) => handleLinkClick(profilePath, e)}
                      >
                        <span>{person.displayName}</span>
                        {person.verified && (
                          <BadgeCheck
                            size={14}
                            className="cp-verified-icon"
                            aria-label="Verified profile"
                          />
                        )}
                      </a>
                      <div className="cp-person-sub">{person.tagline || person.vanityUrl}</div>
                    </div>
                  </header>

                  <div className="cp-matrix-checklist" role="group" aria-label={`Circles for ${person.displayName}`}>
                    {circles.map((circle) => {
                      const checked = circle.memberIds.includes(person.uid);
                      return (
                        <label key={circle.id} className="cp-matrix-check-label">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={saving}
                            onChange={() => void handleToggleMembership(circle.id, person.uid)}
                          />
                          <span
                            className="cp-circle-dot"
                            style={{ background: circle.color }}
                            aria-hidden="true"
                          />
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {circle.name}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* 2011 Orbit Ring Canvas */}
      {mode === 'rings' && (
        <div className="cp-orbit-canvas" aria-label="Magnetic Circle Orbit Rings">
          <p className="cp-orbit-hint">
            <CircleDot size={15} aria-hidden="true" />
            Drop any person card onto a ring below, or use the &ldquo;Add to Circle&rdquo; menu on each card. Click any ring to inspect members, rename, or change colors.
          </p>
          <div className="cp-orbit-grid">
            {circles.map((circle) => {
              const orbitMembers = circle.memberIds
                .map((uid) => userMap.get(uid))
                .filter((u): u is UserProfile => Boolean(u))
                .slice(0, 12);
              const isDropTarget = dropCircleId === circle.id;
              const isPulsing = pulsingCircleId === circle.id;

              return (
                <div
                  key={circle.id}
                  className="cp-ring-wrap"
                  style={{ '--ring-color': circle.color } as React.CSSProperties}
                >
                  <button
                    type="button"
                    className={`cp-ring${isDropTarget ? ' cp-ring--drop-active' : ''}`}
                    aria-label={`${circle.name} circle, ${circle.memberIds.length} member${circle.memberIds.length === 1 ? '' : 's'}. Click to inspect or manage.`}
                    onClick={() => setInspectCircleId(circle.id)}
                    onDragOver={(e) => handleRingDragOver(e, circle.id)}
                    onDragLeave={() => setDropCircleId((curr) => (curr === circle.id ? null : curr))}
                    onDrop={(e) => handleRingDrop(e, circle.id)}
                  >
                    <span className="cp-ring-name">{circle.name}</span>
                    <span
                      className={`cp-ring-count${isPulsing ? ' cp-ring-count--pulse' : ''}`}
                      style={{ background: circle.color }}
                    >
                      {circle.memberIds.length}
                    </span>
                    <span className="cp-ring-drop-label">
                      {isDropTarget ? 'Release to add' : 'Drop or click'}
                    </span>
                  </button>

                  {orbitMembers.map((member, idx) => {
                    const angle = (idx / Math.max(orbitMembers.length, 1)) * Math.PI * 2 - Math.PI / 2;
                    const radius = 84;
                    const leftPct = 50 + (Math.cos(angle) * radius) / 2.04;
                    const topPct = 50 + (Math.sin(angle) * radius) / 2.04;
                    return (
                      <img
                        key={member.uid}
                        src={safeAvatar(member.photoURL, member.displayName)}
                        alt=""
                        width={32}
                        height={32}
                        className="cp-ring-pin"
                        style={{
                          left: `${leftPct.toFixed(2)}%`,
                          top: `${topPct.toFixed(2)}%`,
                        }}
                      />
                    );
                  })}
                </div>
              );
            })}

            <div className="cp-ring-wrap">
              <button
                type="button"
                className={`cp-ring-add-tile${dropCreateActive ? ' cp-ring-add-tile--active' : ''}`}
                onClick={() => openCreateDialog()}
                aria-label="Drop a person here or click to create a new custom Circle"
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'copy';
                  if (!dropCreateActive) setDropCreateActive(true);
                }}
                onDragLeave={() => setDropCreateActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  const uid = e.dataTransfer.getData('text/plain') || draggingUid;
                  setDraggingUid(null);
                  setDropCreateActive(false);
                  openCreateDialog(uid || undefined);
                }}
              >
                <Plus size={26} aria-hidden="true" />
                <span>{dropCreateActive ? 'Release to create' : 'Drop to create'}</span>
                <span style={{ fontSize: '0.75rem', fontWeight: 400 }}>New Circle</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Ring Inspector Native <dialog> */}
      <dialog
        ref={inspectDialogRef}
        className="cp-dialog"
        aria-labelledby="inspect-circle-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          if (inspectDialogRef.current) inspectDialogRef.current.returnValue = '';
          setInspectCircleId(null);
        }}
      >
        {inspectCircle && (
          <>
            <header className="cp-dialog-header">
              <h1 id="inspect-circle-title" className="cp-dialog-title">
                <span
                  className="cp-circle-dot"
                  style={{ background: inspectCircle.color, inlineSize: 16, blockSize: 16 }}
                  aria-hidden="true"
                />
                {inspectCircle.name}
                <span className="gplus-pill">{inspectCircle.memberIds.length}</span>
              </h1>
              <button
                type="button"
                className="cp-dialog-close"
                aria-label="Close Circle inspector"
                onClick={() => inspectDialogRef.current?.close()}
              >
                <X size={20} aria-hidden="true" />
              </button>
            </header>

            <div className="cp-dialog-body">
              <p className="cp-page-subtitle">
                {inspectCircle.description || 'People organized in this Circle.'}
              </p>

              {inspectCircle.memberIds.length === 0 ? (
                <div className="gplus-empty-state">
                  No one is in {inspectCircle.name} yet. Drag a person card onto this ring or use &ldquo;Add to Circle&rdquo; on any profile.
                </div>
              ) : (
                <ul className="cp-member-list">
                  {inspectCircle.memberIds.map((uid) => {
                    const person = userMap.get(uid);
                    const name = person?.displayName || uid;
                    const path = person ? getProfilePath(person) : `/u/${encodeURIComponent(uid)}`;
                    return (
                      <li key={uid} className="cp-member-row">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minInlineSize: 0 }}>
                          <img
                            src={safeAvatar(person?.photoURL, name)}
                            alt=""
                            width={36}
                            height={36}
                            className="gplus-avatar"
                          />
                          <div style={{ minInlineSize: 0 }}>
                            <a
                              href={path}
                              className="cp-person-name"
                              onClick={(e) => {
                                inspectDialogRef.current?.close();
                                handleLinkClick(path, e);
                              }}
                            >
                              {name}
                            </a>
                            <div className="cp-person-sub">{person?.tagline || 'Google+ member'}</div>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="gplus-btn gplus-btn--ghost"
                          aria-label={`Remove ${name} from ${inspectCircle.name}`}
                          onClick={() => void handleToggleMembership(inspectCircle.id, uid)}
                        >
                          <UserMinus size={15} aria-hidden="true" />
                          Remove
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <footer className="cp-dialog-footer" style={{ justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="gplus-btn"
                  onClick={() => openEditDialog(inspectCircle)}
                >
                  <Edit3 size={15} aria-hidden="true" />
                  Rename &amp; Color
                </button>
                {!CORE_CIRCLE_IDS.has(inspectCircle.id) && (
                  <button
                    type="button"
                    className="gplus-btn"
                    style={{ color: '#c5221f', borderColor: '#f6aea9' }}
                    onClick={() => setConfirmDeleteCircleId(inspectCircle.id)}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                    Delete
                  </button>
                )}
              </div>
              <button
                type="button"
                className="gplus-btn gplus-btn--primary"
                onClick={() => inspectDialogRef.current?.close()}
              >
                Done
              </button>
            </footer>
          </>
        )}
      </dialog>

      {/* Create / Edit Circle Native <dialog> */}
      <dialog
        ref={editorDialogRef}
        className="cp-dialog"
        aria-labelledby="circle-editor-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          if (editorDialogRef.current) editorDialogRef.current.returnValue = '';
          setEditingCircleId(null);
          setDraftInitialMemberId(null);
        }}
      >
        <form onSubmit={(e) => void handleEditorSubmit(e)} noValidate>
          <header className="cp-dialog-header">
            <h1 id="circle-editor-title" className="cp-dialog-title">
              {editorMode === 'create' ? 'Create a new Circle' : 'Edit Circle'}
            </h1>
            <button
              type="button"
              className="cp-dialog-close"
              aria-label="Close Circle editor"
              onClick={() => editorDialogRef.current?.close()}
            >
              <X size={20} aria-hidden="true" />
            </button>
          </header>

          <div className="cp-dialog-body">
            {editorMode === 'create' && draftInitialMemberId && (
              <div className="gplus-pill" style={{ alignSelf: 'flex-start' }}>
                <Users size={13} aria-hidden="true" />
                Starts with {userMap.get(draftInitialMemberId)?.displayName || 'selected person'}
              </div>
            )}
            <div className="gplus-field">
              <label htmlFor="circle-name-input" className="gplus-label">
                Circle name
              </label>
              <span id="circle-name-hint" className="gplus-hint">
                Examples: Photography Crew, Book Club, Bay Area Friends
              </span>
              <input
                id="circle-name-input"
                type="text"
                className="gplus-input"
                required
                maxLength={40}
                autoFocus
                aria-invalid={nameError ? 'true' : 'false'}
                aria-describedby={nameError ? 'circle-name-hint circle-name-error' : 'circle-name-hint'}
                data-error="circle-name-error"
                value={draftName}
                onChange={(e) => {
                  setDraftName(e.target.value);
                  if (nameError) setNameError(null);
                }}
              />
              {nameError && (
                <span id="circle-name-error" className="gplus-error-text" role="alert">
                  {nameError}
                </span>
              )}
            </div>

            <div className="gplus-field">
              <label htmlFor="circle-desc-input" className="gplus-label">
                Description
              </label>
              <textarea
                id="circle-desc-input"
                className="gplus-textarea"
                maxLength={160}
                rows={2}
                value={draftDescription}
                onChange={(e) => setDraftDescription(e.target.value)}
              />
            </div>

            <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="gplus-label" style={{ marginBlockEnd: 8 }}>
                Ring color
              </legend>
              <div className="cp-color-swatches">
                {CIRCLE_COLOR_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    className="cp-color-swatch"
                    style={{ background: hex }}
                    aria-label={`Choose color ${hex}`}
                    aria-pressed={draftColor.toLowerCase() === hex.toLowerCase()}
                    onClick={() => setDraftColor(hex)}
                  >
                    {draftColor.toLowerCase() === hex.toLowerCase() && (
                      <Check size={15} aria-hidden="true" />
                    )}
                  </button>
                ))}
                <label className="gplus-hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  Custom
                  <input
                    type="color"
                    aria-label="Custom ring color"
                    value={draftColor}
                    onChange={(e) => setDraftColor(e.target.value)}
                    style={{ inlineSize: 34, blockSize: 34, border: 0, padding: 0, background: 'transparent' }}
                  />
                </label>
              </div>
            </fieldset>
          </div>

          <footer className="cp-dialog-footer">
            <button
              type="button"
              className="gplus-btn"
              onClick={() => editorDialogRef.current?.close()}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="gplus-btn gplus-btn--primary"
              disabled={saving}
            >
              {editorMode === 'create' ? 'Create Circle' : 'Save changes'}
            </button>
          </footer>
        </form>
      </dialog>

      {/* Delete Confirmation Native <dialog> */}
      <dialog
        ref={deleteDialogRef}
        className="cp-dialog"
        style={{ inlineSize: 'min(92dvw, 440px)' }}
        aria-labelledby="delete-circle-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          if (deleteDialogRef.current) deleteDialogRef.current.returnValue = '';
          setConfirmDeleteCircleId(null);
        }}
      >
        {confirmDeleteCircle && (
          <>
            <header className="cp-dialog-header">
              <h1 id="delete-circle-title" className="cp-dialog-title">
                Delete &ldquo;{confirmDeleteCircle.name}&rdquo;?
              </h1>
              <button
                type="button"
                className="cp-dialog-close"
                aria-label="Close delete confirmation"
                onClick={() => deleteDialogRef.current?.close()}
              >
                <X size={20} aria-hidden="true" />
              </button>
            </header>
            <div className="cp-dialog-body">
              <p style={{ margin: 0 }}>
                This removes the Circle from your list. The {confirmDeleteCircle.memberIds.length} member
                {confirmDeleteCircle.memberIds.length === 1 ? '' : 's'} inside won&apos;t be notified or removed from your other Circles.
              </p>
            </div>
            <footer className="cp-dialog-footer">
              <button
                type="button"
                className="gplus-btn"
                autoFocus
                onClick={() => deleteDialogRef.current?.close()}
              >
                Keep Circle
              </button>
              <button
                type="button"
                className="gplus-btn gplus-btn--primary"
                disabled={saving}
                onClick={() => void handleConfirmDelete()}
              >
                Delete Circle
              </button>
            </footer>
          </>
        )}
      </dialog>
    </section>
  );
}
