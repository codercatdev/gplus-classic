import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  Image as ImageIcon,
  MessageSquare,
  Minimize2,
  Maximize2,
  Send,
  X,
} from 'lucide-react';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  onSnapshot,
  setDoc,
} from 'firebase/firestore';
import { useGPlus } from '../../App';
import { db, formatActionError, handleFirestoreError, normalizeTimestamp, OperationType } from '../../lib/firebase';
import type { HangoutMessage } from '../../types/gplus';
import { compressChatPhoto, formatRelativeTime, getColorForId, getInitials } from './imageUtils';

interface HuddleChannel {
  roomId: string;
  label: string;
  kind: 'circle' | 'hangout';
  circleId?: string;
}

export function HuddleDock() {
  const {
    user,
    privateProfile,
    hangoutRooms,
    huddleOpen,
    setHuddleOpen,
    ensureSignedIn,
    showToast,
    showError,
  } = useGPlus();

  const [minimized, setMinimized] = useState(false);
  const [selectedRoomId, setSelectedRoomId] = useState<string>('hangout-live-1');
  const [messages, setMessages] = useState<HangoutMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [pendingPhoto, setPendingPhoto] = useState<{ dataUrl: string; byteLength: number; name: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [compressing, setCompressing] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const listEndRef = useRef<HTMLDivElement>(null);
  const photoDialogRef = useRef<HTMLDialogElement>(null);
  const pointerDownOutsideRef = useRef(false);
  const baseId = useId();

  const circleChannels = useMemo<HuddleChannel[]>(() => {
    const baseCircles = privateProfile?.circles?.length
      ? privateProfile.circles
      : [
          { id: 'friends', name: 'Friends', color: '#4285f4', description: '', memberIds: [] },
          { id: 'family', name: 'Family', color: '#dd4b39', description: '', memberIds: [] },
          { id: 'acquaintances', name: 'Acquaintances', color: '#f4b400', description: '', memberIds: [] },
        ];
    return baseCircles.map((c) => ({
      roomId: user ? `huddle-${user.uid}-${c.id}` : `huddle-${c.id}`,
      label: `${c.name} Circle`,
      kind: 'circle',
      circleId: c.id,
    }));
  }, [privateProfile?.circles, user]);

  const hangoutChannels = useMemo<HuddleChannel[]>(
    () =>
      hangoutRooms.map((r) => ({
        roomId: r.id,
        label: r.title,
        kind: 'hangout',
      })),
    [hangoutRooms]
  );

  const allChannels = useMemo(
    () => [...circleChannels, ...hangoutChannels],
    [circleChannels, hangoutChannels]
  );

  const activeChannel = useMemo(
    () => allChannels.find((c) => c.roomId === selectedRoomId) ?? allChannels[0],
    [allChannels, selectedRoomId]
  );

  // Sync lightbox dialog cleanly
  useEffect(() => {
    const dlg = photoDialogRef.current;
    if (!dlg) return;
    if (lightboxUrl && !dlg.open) {
      dlg.showModal();
    } else if (!lightboxUrl && dlg.open) {
      dlg.close();
    }
  }, [lightboxUrl]);

  // Real-time messages listener strictly gated on signed-in user
  useEffect(() => {
    if (!huddleOpen || !user || !activeChannel?.roomId) {
      setMessages([]);
      return;
    }

    const roomPath = `hangout_rooms/${activeChannel.roomId}/messages`;
    const unsub = onSnapshot(
      collection(db, 'hangout_rooms', activeChannel.roomId, 'messages'),
      (snap) => {
        const list: HangoutMessage[] = snap.docs
          .map((d) => {
            const data = d.data() as Record<string, unknown>;
            return {
              id: d.id,
              senderId: String(data.senderId || ''),
              senderName: String(data.senderName || 'Google+ User'),
              senderAvatar: String(data.senderAvatar || ''),
              text: String(data.text || ''),
              photoUrl: typeof data.photoUrl === 'string' ? data.photoUrl : undefined,
              createdAt: normalizeTimestamp(data.createdAt),
            };
          })
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        setMessages(list);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, roomPath);
        } catch {
          // Keep drawer open and responsive; circle room may not exist until first message
          setMessages([]);
        }
      }
    );

    return () => unsub();
  }, [huddleOpen, user, activeChannel?.roomId]);

  useEffect(() => {
    if (!minimized && huddleOpen) {
      listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, minimized, huddleOpen]);

  const handlePhotoPick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCompressing(true);
    try {
      const compressed = await compressChatPhoto(file);
      setPendingPhoto({ ...compressed, name: file.name });
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to process photo.');
    } finally {
      setCompressing(false);
    }
  };

  const handleSend = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!activeChannel) return;
    const text = draft.trim();
    if (!text && !pendingPhoto) return;

    const signed = await ensureSignedIn();
    if (!signed) return;

    setSending(true);
    const now = new Date().toISOString();
    const targetRoomId = activeChannel.roomId;

    try {
      // Ensure parent room doc exists for Circle Huddle groups
      if (activeChannel.kind === 'circle') {
        const roomRef = doc(db, 'hangout_rooms', targetRoomId);
        const snap = await getDoc(roomRef).catch(() => null);
        if (!snap || !snap.exists()) {
          const matchedCircle = privateProfile?.circles?.find((c) => c.id === activeChannel.circleId);
          const participants = Array.from(
            new Set([signed.uid, ...(matchedCircle?.memberIds ?? [])])
          ).slice(0, 100);
          await setDoc(roomRef, {
            id: targetRoomId,
            title: String(activeChannel.label || 'Circle Huddle').slice(0, 140),
            hostId: signed.uid,
            hostName: (signed.displayName || 'Google+ User').trim().slice(0, 100) || 'Google+ User',
            hostAvatar: signed.photoURL || '',
            isOnAir: false,
            status: 'open',
            participantIds: participants,
            lowerThirdText: '',
            activeProp: 'none',
            spectatorQA: [],
            applauseCount: 0,
            isPublic: false,
            circleId: activeChannel.circleId || 'friends',
            createdAt: now,
            updatedAt: now,
          });
        }
      }

      const payload: Record<string, unknown> = {
        senderId: signed.uid,
        senderName: (signed.displayName || 'Google+ User').slice(0, 100),
        senderAvatar: signed.photoURL || '',
        text: text || 'Shared a photo',
        createdAt: now,
      };
      if (pendingPhoto) {
        const { uploadDataUrlIfLarge } = await import('../../lib/mediaUpload');
        payload.photoUrl = await uploadDataUrlIfLarge(pendingPhoto.dataUrl);
      }

      await addDoc(collection(db, 'hangout_rooms', targetRoomId, 'messages'), payload);
      setDraft('');
      setPendingPhoto(null);
      if (activeChannel.kind === 'circle') {
        showToast(`Sent to ${activeChannel.label}`);
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, `hangout_rooms/${targetRoomId}/messages`);
      } catch {
        showError(formatActionError('Unable to send message right now.', err));
      }
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSend();
    }
  };

  if (!huddleOpen) return null;

  return (
    <>
      <aside className="ha-huddle-dock" aria-label="Huddle Messenger">
        <div className="ha-huddle-header">
          <button
            type="button"
            className="ha-huddle-title-btn"
            aria-expanded={!minimized}
            onClick={() => setMinimized((m) => !m)}
          >
            <MessageSquare size={16} aria-hidden="true" />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              Huddle · {activeChannel?.label || 'Chat'}
            </span>
          </button>
          <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
            <button
              type="button"
              className="ha-huddle-header-btn"
              aria-label={minimized ? 'Expand Huddle Messenger' : 'Minimize Huddle Messenger'}
              onClick={() => setMinimized((m) => !m)}
            >
              {minimized ? <Maximize2 size={15} aria-hidden="true" /> : <Minimize2 size={15} aria-hidden="true" />}
            </button>
            <button
              type="button"
              className="ha-huddle-header-btn"
              aria-label="Close Huddle Messenger"
              onClick={() => setHuddleOpen(false)}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        {!minimized && (
          <>
            <div className="ha-huddle-selector-bar">
              <label htmlFor={`${baseId}-channel`} className="visually-hidden">
                Select Circle group or Hangout room
              </label>
              <select
                id={`${baseId}-channel`}
                className="gplus-select"
                style={{ minBlockSize: 34, paddingBlock: 4, fontSize: '0.85rem' }}
                value={activeChannel?.roomId || ''}
                onChange={(e) => setSelectedRoomId(e.target.value)}
              >
                <optgroup label="Circle Groups">
                  {circleChannels.map((c) => (
                    <option key={c.roomId} value={c.roomId}>
                      {c.label}
                    </option>
                  ))}
                </optgroup>
                {hangoutChannels.length > 0 && (
                  <optgroup label="Active Hangouts">
                    {hangoutChannels.map((c) => (
                      <option key={c.roomId} value={c.roomId}>
                        {c.label}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>

            <div className="ha-huddle-messages" aria-live="polite">
              {!user ? (
                <div style={{ margin: 'auto', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center', padding: 12 }}>
                  <MessageSquare size={26} color="var(--text-muted)" aria-hidden="true" />
                  <span style={{ fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
                    Sign in with Google to chat live with your Circles and share photos in Huddle.
                  </span>
                  <button
                    type="button"
                    className="gplus-btn gplus-btn--blue"
                    onClick={() => void ensureSignedIn()}
                  >
                    Sign in with Google
                  </button>
                </div>
              ) : messages.length === 0 ? (
                <div style={{ margin: 'auto', textAlign: 'center', fontSize: '0.84rem', color: 'var(--text-muted)', padding: 12 }}>
                  No messages in <strong>{activeChannel?.label}</strong> yet. Say hello!
                </div>
              ) : (
                messages.map((m) => {
                  const isMine = user.uid === m.senderId;
                  return (
                    <div key={m.id} className={`ha-msg${isMine ? ' ha-msg--mine' : ''}`}>
                      {!isMine &&
                        (m.senderAvatar ? (
                          <img src={m.senderAvatar} alt="" width={28} height={28} className="gplus-avatar gplus-avatar--sm" />
                        ) : (
                          <span
                            aria-hidden="true"
                            className="gplus-avatar gplus-avatar--sm"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              background: getColorForId(m.senderId),
                              color: '#fff',
                              fontSize: '0.66rem',
                              fontWeight: 700,
                            }}
                          >
                            {getInitials(m.senderName)}
                          </span>
                        ))}
                      <div className="ha-msg-bubble">
                        {!isMine && <div className="ha-msg-author">{m.senderName}</div>}
                        <div>{m.text}</div>
                        {m.photoUrl && (
                          <button
                            type="button"
                            className="ha-msg-photo-btn"
                            aria-label={`View photo from ${m.senderName}`}
                            onClick={() => setLightboxUrl(m.photoUrl || null)}
                          >
                            <img src={m.photoUrl} alt={`Shared by ${m.senderName}`} className="ha-msg-photo" />
                          </button>
                        )}
                        <div className="ha-msg-time">{formatRelativeTime(m.createdAt)}</div>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={listEndRef} />
            </div>

            <form className="ha-chat-form" onSubmit={(e) => void handleSend(e)}>
              {pendingPhoto && (
                <div className="ha-photo-preview-strip">
                  <img src={pendingPhoto.dataUrl} alt="Selected preview" className="ha-photo-preview-thumb" />
                  <span style={{ flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {pendingPhoto.name} ({Math.round(pendingPhoto.byteLength / 1024)} KB)
                  </span>
                  <button
                    type="button"
                    className="gplus-btn gplus-btn--ghost"
                    style={{ minInlineSize: 28, minBlockSize: 28, padding: 2 }}
                    aria-label="Remove attached photo"
                    onClick={() => setPendingPhoto(null)}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </div>
              )}

              <div className="ha-chat-input-row">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="visually-hidden"
                  aria-label="Attach photo to Huddle message"
                  onChange={(e) => void handlePhotoPick(e)}
                />
                <button
                  type="button"
                  className="gplus-btn gplus-btn--ghost"
                  style={{ minInlineSize: 36, minBlockSize: 36, padding: 6 }}
                  aria-label="Share a photo"
                  disabled={compressing}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <ImageIcon size={17} aria-hidden="true" />
                </button>
                <label htmlFor={`${baseId}-msg`} className="visually-hidden">
                  Message text
                </label>
                <input
                  id={`${baseId}-msg`}
                  type="text"
                  className="ha-chat-input"
                  placeholder={compressing ? 'Optimizing photo...' : 'Message your Circle...'}
                  value={draft}
                  maxLength={2000}
                  enterKeyHint="send"
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={handleKeyDown}
                />
                <button
                  type="submit"
                  className="gplus-btn gplus-btn--blue"
                  style={{ minInlineSize: 38, minBlockSize: 36, paddingInline: 10 }}
                  aria-label="Send message"
                  disabled={sending || compressing}
                >
                  <Send size={15} aria-hidden="true" />
                </button>
              </div>
            </form>
          </>
        )}
      </aside>

      <dialog
        ref={photoDialogRef}
        className="ha-dialog ha-photo-dialog"
        aria-labelledby={`${baseId}-photo-title`}
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          if (photoDialogRef.current) photoDialogRef.current.returnValue = '';
          setLightboxUrl(null);
        }}
        onPointerDown={(e) => {
          if (!('closedBy' in HTMLDialogElement.prototype)) {
            const rect = e.currentTarget.getBoundingClientRect();
            pointerDownOutsideRef.current =
              e.clientX < rect.left ||
              e.clientX > rect.right ||
              e.clientY < rect.top ||
              e.clientY > rect.bottom;
          }
        }}
        onPointerUp={(e) => {
          if (!('closedBy' in HTMLDialogElement.prototype) && pointerDownOutsideRef.current) {
            const rect = e.currentTarget.getBoundingClientRect();
            const out =
              e.clientX < rect.left ||
              e.clientX > rect.right ||
              e.clientY < rect.top ||
              e.clientY > rect.bottom;
            if (out) e.currentTarget.close();
          }
          pointerDownOutsideRef.current = false;
        }}
      >
        <div className="ha-dialog-header" style={{ borderColor: '#2e333c' }}>
          <h1 id={`${baseId}-photo-title`} className="ha-dialog-title" style={{ color: '#f5f5f5' }}>
            Shared Photo
          </h1>
          <button
            type="button"
            className="gplus-btn gplus-btn--ghost"
            style={{ color: '#f5f5f5' }}
            aria-label="Close photo preview"
            onClick={() => photoDialogRef.current?.close()}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="ha-dialog-body">
          {lightboxUrl && (
            <img src={lightboxUrl} alt="Expanded shared chat photo" className="ha-photo-dialog-img" />
          )}
        </div>
      </dialog>
    </>
  );
}
