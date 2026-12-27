import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Bell, Check, CheckCheck, Gamepad2, MessageSquare, Sparkles, X } from 'lucide-react';
import { doc, updateDoc } from 'firebase/firestore';
import { useGPlus } from '../../App';
import { db, formatActionError, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { AppNotification, NotificationCategory } from '../../types/gplus';
import { formatRelativeTime, getColorForId, getInitials } from './imageUtils';
import { FocusGroupTabs, type TabOption } from './tabs';

function MrJinglesBadge({ ring }: { ring: boolean }) {
  return (
    <svg
      viewBox="0 0 48 48"
      className={`ha-jingles-bell${ring ? ' ha-jingles-bell--ring' : ''}`}
      role="img"
      aria-label="Mr. Jingles"
    >
      <title>Mr. Jingles</title>
      <circle cx="24" cy="24" r="22" fill="#fce8e6" stroke="#dd4b39" strokeWidth="2" />
      <path d="M24 7a3 3 0 0 0-3 3v1.2C15.5 12.6 12 17.3 12 23v8l-3 4h30l-3-4v-8c0-5.7-3.5-10.4-9-11.8V10a3 3 0 0 0-3-3z" fill="#dd4b39" />
      <circle cx="24" cy="37.5" r="3.6" fill="#c53727" />
      {/* Friendly eyes & smile on Mr. Jingles */}
      <circle cx="19.5" cy="23" r="2" fill="#ffffff" />
      <circle cx="28.5" cy="23" r="2" fill="#ffffff" />
      <circle cx="20" cy="23" r="0.9" fill="#212121" />
      <circle cx="29" cy="23" r="0.9" fill="#212121" />
      <path d="M19 28.2q5 4 10 0" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
      {/* Cheerful chime sparks */}
      <path d="M8 14l-2.5-2M40 14l2.5-2M6 21H3M42 21h3" stroke="#f4b400" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function NotificationsPopover() {
  const {
    user,
    notifications,
    notificationsOpen,
    setNotificationsOpen,
    navigate,
    ensureSignedIn,
    showToast,
    showError,
  } = useGPlus();

  const popoverRef = useRef<HTMLDivElement>(null);
  const [activeTab, setActiveTab] = useState<NotificationCategory>('social');
  const [markingAll, setMarkingAll] = useState(false);
  const [ringKey, setRingKey] = useState(0);
  const baseId = useId();

  const socialItems = useMemo(
    () => notifications.filter((n) => n.category === 'social'),
    [notifications]
  );
  const gameItems = useMemo(
    () => notifications.filter((n) => n.category === 'game'),
    [notifications]
  );

  const unreadSocial = useMemo(
    () => socialItems.filter((n) => !n.read).length,
    [socialItems]
  );
  const unreadGame = useMemo(
    () => gameItems.filter((n) => !n.read).length,
    [gameItems]
  );

  const activeItems = activeTab === 'social' ? socialItems : gameItems;
  const activeUnread = activeTab === 'social' ? unreadSocial : unreadGame;

  // Sync native popover state cleanly with React context
  useEffect(() => {
    const el = popoverRef.current;
    if (!el) return;
    const hasNative = typeof el.showPopover === 'function';
    if (notificationsOpen) {
      if (unreadSocial + unreadGame > 0) {
        setRingKey((k) => k + 1);
      }
      if (hasNative) {
        try {
          if (!el.matches(':popover-open')) {
            el.showPopover();
          }
        } catch {
          // Graceful fallback handled by class below
        }
      }
    } else if (hasNative) {
      try {
        if (el.matches(':popover-open')) {
          el.hidePopover();
        }
      } catch {
        // Ignore if already closed
      }
    }
  }, [notificationsOpen, unreadSocial, unreadGame]);

  // Listen for native light-dismiss / Esc toggle events
  useEffect(() => {
    const el = popoverRef.current;
    if (!el) return;
    const onToggle = (ev: Event) => {
      const te = ev as Event & { newState?: string };
      if (te.newState === 'closed') {
        setNotificationsOpen(false);
      }
    };
    el.addEventListener('toggle', onToggle);
    return () => el.removeEventListener('toggle', onToggle);
  }, [setNotificationsOpen]);

  // Escape fallback when popover API is unavailable
  useEffect(() => {
    if (!notificationsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setNotificationsOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [notificationsOpen, setNotificationsOpen]);

  const markRead = async (n: AppNotification) => {
    if (n.read) return;
    const signed = await ensureSignedIn();
    if (!signed) return;
    try {
      await updateDoc(doc(db, 'notifications', n.id), { read: true });
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `notifications/${n.id}`);
      } catch {
        showError(formatActionError('Could not update notification status.', err));
      }
    }
  };

  const handleMarkAllRead = async () => {
    const targets = activeItems.filter((n) => !n.read);
    if (targets.length === 0) return;
    const signed = await ensureSignedIn();
    if (!signed) return;
    setMarkingAll(true);
    try {
      await Promise.all(
        targets.map((n) => updateDoc(doc(db, 'notifications', n.id), { read: true }))
      );
      showToast(
        `Marked ${targets.length} ${activeTab === 'social' ? 'social' : 'game'} notification${
          targets.length === 1 ? '' : 's'
        } as read.`
      );
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, 'notifications');
      } catch {
        showError(formatActionError('Could not mark all notifications as read.', err));
      }
    } finally {
      setMarkingAll(false);
    }
  };

  const handleOpenNotification = async (n: AppNotification) => {
    setNotificationsOpen(false);
    navigate(n.targetPath || '/');
    if (!n.read) {
      void markRead(n);
    }
  };

  const tabs: TabOption<NotificationCategory>[] = [
    {
      id: 'social',
      label: 'Social',
      badge: unreadSocial,
      badgeVariant: 'social',
      icon: <MessageSquare size={15} aria-hidden="true" />,
      accent: 'red',
    },
    {
      id: 'game',
      label: 'Games',
      badge: unreadGame,
      badgeVariant: 'game',
      icon: <Gamepad2 size={15} aria-hidden="true" />,
      accent: 'blue',
    },
  ];

  const getTabDomId = (id: NotificationCategory) => `${baseId}-tab-${id}`;

  const renderList = (items: AppNotification[], category: NotificationCategory) => {
    if (!user) {
      return (
        <div style={{ padding: 20, textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center' }}>
          <Bell size={28} color="var(--text-muted)" aria-hidden="true" />
          <div style={{ fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
            Sign in with Google to see your {category === 'social' ? 'Social updates' : 'Game alerts'}.
          </div>
          <button
            type="button"
            className="gplus-btn gplus-btn--blue"
            onClick={() => void ensureSignedIn()}
          >
            Sign in with Google
          </button>
        </div>
      );
    }

    if (items.length === 0) {
      return (
        <div style={{ padding: 24, textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'center' }}>
          <Sparkles size={26} color="var(--gplus-yellow)" aria-hidden="true" />
          <strong style={{ fontSize: '0.9rem' }}>All caught up!</strong>
          <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
            {category === 'social'
              ? 'New +1s, comments, reshares, circle adds, +mentions, and invites appear here.'
              : 'Game invites and new personal bests stay neatly separated right here.'}
          </span>
          {category === 'game' && (
            <button
              type="button"
              className="gplus-btn gplus-btn--blue"
              style={{ marginBlockStart: 4 }}
              onClick={() => {
                setNotificationsOpen(false);
                navigate('/games');
              }}
            >
              Visit Games Arcade
            </button>
          )}
        </div>
      );
    }

    return (
      <div className="ha-notif-list">
        {items.map((n) => (
          <div
            key={n.id}
            className={`ha-notif-item${
              !n.read
                ? category === 'game'
                  ? ' ha-notif-item--unread-game'
                  : ' ha-notif-item--unread'
                : ''
            }`}
          >
            <button
              type="button"
              className="ha-notif-main-btn"
              onClick={() => void handleOpenNotification(n)}
            >
              {n.actorAvatar ? (
                <img
                  src={n.actorAvatar}
                  alt=""
                  width={34}
                  height={34}
                  className="gplus-avatar"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="gplus-avatar"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: getColorForId(n.actorId || n.id),
                    color: '#fff',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                  }}
                >
                  {getInitials(n.actorName)}
                </span>
              )}
              <span style={{ flex: '1 1 auto', minInlineSize: 0 }}>
                <span className="ha-notif-msg" style={{ display: 'block' }}>
                  <strong>{n.actorName}</strong> {n.message}
                </span>
                <span className="ha-notif-time" style={{ display: 'block' }}>
                  {formatRelativeTime(n.createdAt)} · {n.type.replace(/_/g, ' ')}
                </span>
              </span>
            </button>
            {!n.read && (
              <button
                type="button"
                className="gplus-btn gplus-btn--ghost"
                style={{ minInlineSize: 30, minBlockSize: 30, padding: 4 }}
                aria-label={`Mark notification from ${n.actorName} as read`}
                onClick={() => void markRead(n)}
              >
                <Check size={15} aria-hidden="true" />
              </button>
            )}
          </div>
        ))}
      </div>
    );
  };

  return (
    <div
      ref={popoverRef}
      id={`${baseId}-notifications-popover`}
      className={`ha-notif-popover${notificationsOpen ? ' ha-notif-popover--open' : ''}`}
      aria-label="Mr. Jingles notifications"
      {...({ popover: 'auto' } as Record<string, string>)}
    >
      <div className="ha-notif-header">
        <div className="ha-jingles-brand">
          <MrJinglesBadge key={ringKey} ring={notificationsOpen && ringKey > 0} />
          <div>
            <h2 className="ha-jingles-title">Mr. Jingles</h2>
            <div className="ha-jingles-sub">
              {unreadSocial + unreadGame > 0
                ? `${unreadSocial} social · ${unreadGame} game unread`
                : 'No new alerts right now'}
            </div>
          </div>
        </div>
        <button
          type="button"
          className="gplus-btn gplus-btn--ghost"
          style={{ minInlineSize: 32, minBlockSize: 32, padding: 4 }}
          aria-label="Close notifications"
          onClick={() => setNotificationsOpen(false)}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <FocusGroupTabs
        ariaLabel="Notification categories"
        tabs={tabs}
        activeId={activeTab}
        onSelect={setActiveTab}
        getTabDomId={getTabDomId}
      />

      <div className="ha-notif-toolbar">
        <span>
          {activeTab === 'social' ? 'Social activity' : 'Games & high scores'} ({activeItems.length})
        </span>
        {user && activeUnread > 0 && (
          <button
            type="button"
            className="gplus-btn gplus-btn--ghost"
            style={{ minBlockSize: 28, paddingBlock: 2, paddingInline: 8, fontSize: '0.78rem' }}
            disabled={markingAll}
            onClick={() => void handleMarkAllRead()}
          >
            <CheckCheck size={14} aria-hidden="true" />
            Mark all read
          </button>
        )}
      </div>

      <div
        role="tabpanel"
        aria-labelledby={getTabDomId('social')}
        hidden={activeTab !== 'social'}
        className="ha-tabpanel"
      >
        {renderList(socialItems, 'social')}
      </div>

      <div
        role="tabpanel"
        aria-labelledby={getTabDomId('game')}
        hidden={activeTab !== 'game'}
        className="ha-tabpanel"
      >
        {renderList(gameItems, 'game')}
      </div>

      <div className="ha-notif-footer">
        <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
          Social &amp; Game alerts stay separate
        </span>
        <button
          type="button"
          className="gplus-btn gplus-btn--ghost"
          style={{ minBlockSize: 28, paddingBlock: 2, paddingInline: 8, fontSize: '0.78rem' }}
          onClick={() => {
            setNotificationsOpen(false);
            navigate(activeTab === 'game' ? '/games' : '/mentions');
          }}
        >
          {activeTab === 'game' ? 'Open Arcade' : 'View Mentions'}
        </button>
      </div>
    </div>
  );
}
