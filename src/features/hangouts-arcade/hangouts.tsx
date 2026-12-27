import {
  useCallback,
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
  ArrowLeft,
  CheckCircle2,
  Crown,
  Hand,
  HelpCircle,
  Image as ImageIcon,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  Plus,
  Radio,
  Send,
  Sparkles,
  ThumbsUp,
  Users,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  doc,
  onSnapshot,
  query,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useGPlus } from '../../App';
import { db, formatActionError, handleFirestoreError, normalizeTimestamp, OperationType } from '../../lib/firebase';
import type { HangoutMessage, HangoutRoom, HangoutSignal, SpectatorQAItem } from '../../types/gplus';
import { compressChatPhoto, formatRelativeTime, getColorForId, getInitials } from './imageUtils';
import { FocusGroupTabs, type TabOption } from './tabs';

type VirtualProp = 'none' | 'top-hat' | 'mustache' | 'pixel-glasses' | 'santa-hat';
type RoomSideTab = 'chat' | 'qa' | 'people';

const PROP_OPTIONS: Array<{ id: VirtualProp; label: string }> = [
  { id: 'none', label: 'No Prop' },
  { id: 'top-hat', label: 'Top Hat' },
  { id: 'mustache', label: 'Mustache' },
  { id: 'pixel-glasses', label: 'Pixel Glasses' },
  { id: 'santa-hat', label: 'Santa Hat' },
];

const ICE_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

interface ApplauseBurst {
  id: number;
  leftPct: number;
  label: string;
}

function drawVirtualProp(
  ctx: CanvasRenderingContext2D,
  prop: VirtualProp,
  cx: number,
  headTopY: number,
  faceRadius: number,
  t: number
) {
  if (prop === 'none') return;
  const bob = Math.sin(t * 2.4) * 2.5;
  ctx.save();

  if (prop === 'top-hat') {
    const brimW = faceRadius * 2.2;
    const crownW = faceRadius * 1.38;
    const crownH = faceRadius * 1.05;
    const y = headTopY + bob - 4;
    // Brim
    ctx.fillStyle = '#18181b';
    ctx.beginPath();
    ctx.ellipse(cx, y + 6, brimW / 2, faceRadius * 0.19, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#3f3f46';
    ctx.lineWidth = 2;
    ctx.stroke();
    // Crown
    ctx.fillStyle = '#121215';
    ctx.beginPath();
    ctx.roundRect(cx - crownW / 2, y - crownH + 6, crownW, crownH, [6, 6, 0, 0]);
    ctx.fill();
    // Red satin band
    ctx.fillStyle = '#dd4b39';
    ctx.fillRect(cx - crownW / 2, y - 14, crownW, 13);
    // Highlight sheen
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(cx - crownW / 2 + 8, y - crownH + 12, 10, crownH - 28);
  } else if (prop === 'santa-hat') {
    const y = headTopY + bob + 6;
    const baseW = faceRadius * 1.9;
    // Red felt cap
    ctx.fillStyle = '#d93025';
    ctx.beginPath();
    ctx.moveTo(cx - baseW / 2, y);
    ctx.quadraticCurveTo(cx - 10, y - faceRadius * 1.45, cx + baseW * 0.56, y - faceRadius * 0.72);
    ctx.quadraticCurveTo(cx + baseW * 0.42, y - 10, cx + baseW / 2, y);
    ctx.closePath();
    ctx.fill();
    // Shading fold
    ctx.fillStyle = '#b31412';
    ctx.beginPath();
    ctx.moveTo(cx + 8, y - 6);
    ctx.quadraticCurveTo(cx + baseW * 0.34, y - faceRadius * 0.72, cx + baseW * 0.56, y - faceRadius * 0.72);
    ctx.lineTo(cx + baseW / 2, y);
    ctx.closePath();
    ctx.fill();
    // Fluffy white brim
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(cx - baseW / 2 - 4, y - 10, baseW + 8, 22, 11);
    ctx.fill();
    // Pom-pom
    ctx.beginPath();
    ctx.arc(cx + baseW * 0.58, y - faceRadius * 0.68, 13, 0, Math.PI * 2);
    ctx.fill();
  } else if (prop === 'pixel-glasses') {
    const ey = headTopY + faceRadius * 0.85 + bob * 0.4;
    const px = Math.max(4, Math.round(faceRadius / 11));
    ctx.fillStyle = '#111111';
    // Top bridge bar
    ctx.fillRect(cx - px * 11, ey - px * 2, px * 22, px);
    // Left lens
    ctx.fillRect(cx - px * 10, ey - px, px * 8, px * 2);
    ctx.fillRect(cx - px * 9, ey + px, px * 6, px);
    ctx.fillRect(cx - px * 8, ey + px * 2, px * 4, px);
    // Right lens
    ctx.fillRect(cx + px * 2, ey - px, px * 8, px * 2);
    ctx.fillRect(cx + px * 3, ey + px, px * 6, px);
    ctx.fillRect(cx + px * 4, ey + px * 2, px * 4, px);
    // Pixel white glints
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(cx - px * 8, ey - px, px, px);
    ctx.fillRect(cx - px * 7, ey, px, px);
    ctx.fillRect(cx + px * 4, ey - px, px, px);
    ctx.fillRect(cx + px * 5, ey, px, px);
  } else if (prop === 'mustache') {
    const my = headTopY + faceRadius * 1.44 + bob * 0.3;
    const mw = faceRadius * 0.92;
    ctx.fillStyle = '#2c1e16';
    // Left curl
    ctx.beginPath();
    ctx.moveTo(cx, my);
    ctx.bezierCurveTo(cx - mw * 0.25, my - 14, cx - mw * 0.72, my - 10, cx - mw * 0.9, my + 8);
    ctx.bezierCurveTo(cx - mw * 1.05, my + 20, cx - mw * 1.15, my + 2, cx - mw * 0.96, my - 4);
    ctx.bezierCurveTo(cx - mw * 0.85, my + 12, cx - mw * 0.45, my + 14, cx, my + 8);
    ctx.closePath();
    ctx.fill();
    // Right curl
    ctx.beginPath();
    ctx.moveTo(cx, my);
    ctx.bezierCurveTo(cx + mw * 0.25, my - 14, cx + mw * 0.72, my - 10, cx + mw * 0.9, my + 8);
    ctx.bezierCurveTo(cx + mw * 1.05, my + 20, cx + mw * 1.15, my + 2, cx + mw * 0.96, my - 4);
    ctx.bezierCurveTo(cx + mw * 0.85, my + 12, cx + mw * 0.45, my + 14, cx, my + 8);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}

function drawLowerThird(
  ctx: CanvasRenderingContext2D,
  canvasW: number,
  canvasH: number,
  name: string,
  subtitle: string,
  isOnAir: boolean
) {
  const padX = 18;
  const barH = 54;
  const barY = canvasH - barH - 14;
  const barW = Math.min(canvasW - padX * 2, 420);

  ctx.save();
  // Translucent dark plate
  ctx.fillStyle = 'rgba(18, 22, 28, 0.86)';
  ctx.beginPath();
  ctx.roundRect(padX, barY, barW, barH, [0, 6, 6, 0]);
  ctx.fill();

  // Accent bar (red for On Air, Google+ blue otherwise)
  ctx.fillStyle = isOnAir ? '#dd4b39' : '#4285f4';
  ctx.fillRect(padX, barY, 6, barH);

  // Subtle top sheen
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.fillRect(padX + 6, barY, barW - 6, 2);

  // Primary name
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 18px Roboto, Arial, sans-serif';
  ctx.textBaseline = 'top';
  ctx.fillText(name.slice(0, 34), padX + 16, barY + 8);

  // Subtitle
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '400 13px Roboto, Arial, sans-serif';
  ctx.fillText(subtitle.slice(0, 48), padX + 16, barY + 31);
  ctx.restore();
}

interface RemotePeerTileProps {
  uid: string;
  name: string;
  avatar: string;
  isHost: boolean;
  stream: MediaStream | null;
}

function RemotePeerTile({ uid, name, avatar, isHost, stream }: RemotePeerTileProps) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (stream) {
      el.srcObject = stream;
      void el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [stream]);

  return (
    <div className={`ha-tile${isHost ? ' ha-tile--host' : ''}`}>
      {stream ? (
        <video ref={videoRef} autoPlay playsInline className="ha-tile-video" />
      ) : (
        <div className="ha-tile-fallback">
          {avatar ? (
            <img src={avatar} alt="" width={64} height={64} className="ha-tile-avatar" />
          ) : (
            <span
              aria-hidden="true"
              className="ha-tile-avatar"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: getColorForId(uid),
                fontSize: '1.25rem',
                fontWeight: 700,
              }}
            >
              {getInitials(name)}
            </span>
          )}
          <span style={{ fontSize: '0.88rem', fontWeight: 600 }}>{name}</span>
          <span style={{ fontSize: '0.72rem', color: '#9aa0a6' }}>
            {isHost ? 'Host · Studio tile' : 'In room · Avatar Studio'}
          </span>
        </div>
      )}
      <span className="ha-tile-label">
        {isHost && <Crown size={12} color="#fbbc04" aria-hidden="true" />}
        <span>{name}</span>
      </span>
    </div>
  );
}

interface HangoutRoomStageProps {
  room: HangoutRoom;
  onLeave: () => void;
}

function HangoutRoomStage({ room, onLeave }: HangoutRoomStageProps) {
  const {
    user,
    publicUsers,
    ensureSignedIn,
    authedPost,
    showToast,
    showError,
    navigate,
  } = useGPlus();

  const baseId = useId();
  const isHost = Boolean(user && user.uid === room.hostId);

  const displayName = user?.displayName || 'Guest Viewer';
  const displayAvatar = user?.photoURL || '';
  const selfUid = user?.uid || '';

  // Media & Effects State
  const [micMuted, setMicMuted] = useState(true);
  const [cameraActive, setCameraActive] = useState(false);
  const [screenActive, setScreenActive] = useState(false);
  const [showEffects, setShowEffects] = useState(true);
  const [lowerThirdEnabled, setLowerThirdEnabled] = useState(true);
  const [lowerThirdName, setLowerThirdName] = useState(displayName);
  const [lowerThirdSub, setLowerThirdSub] = useState(
    room.lowerThirdText || (room.isOnAir ? 'Live On Air Contributor' : 'Google+ Hangout Guest')
  );
  const [activeProp, setActiveProp] = useState<VirtualProp>(
    PROP_OPTIONS.some((p) => p.id === room.activeProp)
      ? (room.activeProp as VirtualProp)
      : 'none'
  );
  const [mediaNotice, setMediaNotice] = useState<string>('Avatar Studio Mode active — enable your camera anytime.');

  // Remote Streams
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});

  // Side Panel
  const [sideTab, setSideTab] = useState<RoomSideTab>(room.isOnAir ? 'qa' : 'chat');
  const [messages, setMessages] = useState<HangoutMessage[]>([]);
  const [chatDraft, setChatDraft] = useState('');
  const [pendingPhoto, setPendingPhoto] = useState<{ dataUrl: string; byteLength: number; name: string } | null>(null);
  const [sendingChat, setSendingChat] = useState(false);
  const [compressingPhoto, setCompressingPhoto] = useState(false);

  // Q&A & Applause
  const [qaDraft, setQaDraft] = useState('');
  const [submittingQa, setSubmittingQa] = useState(false);
  const [applauseBursts, setApplauseBursts] = useState<ApplauseBurst[]>([]);
  const [localApplauseDelta, setLocalApplauseDelta] = useState(0);

  // Refs for WebRTC & Canvas compositor
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const webcamVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const avatarImgRef = useRef<HTMLImageElement | null>(null);
  const localWebcamStreamRef = useRef<MediaStream | null>(null);
  const localScreenStreamRef = useRef<MediaStream | null>(null);
  const canvasStreamRef = useRef<MediaStream | null>(null);
  const localAudioTrackRef = useRef<MediaStreamTrack | null>(null);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const processedSignalsRef = useRef<Set<string>>(new Set());
  const sessionStartIsoRef = useRef<string>(new Date(Date.now() - 5000).toISOString());
  const photoInputRef = useRef<HTMLInputElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  // Live refs read inside animation loop
  const effectsStateRef = useRef({
    cameraActive,
    screenActive,
    micMuted,
    activeProp,
    lowerThirdEnabled,
    lowerThirdName,
    lowerThirdSub,
    isOnAir: room.isOnAir,
    displayName,
    uid: selfUid || 'guest',
  });

  useEffect(() => {
    setLowerThirdName(user?.displayName || 'Guest Viewer');
  }, [user?.displayName]);

  useEffect(() => {
    effectsStateRef.current = {
      cameraActive,
      screenActive,
      micMuted,
      activeProp,
      lowerThirdEnabled,
      lowerThirdName,
      lowerThirdSub,
      isOnAir: room.isOnAir,
      displayName,
      uid: selfUid || 'guest',
    };
  }, [cameraActive, screenActive, micMuted, activeProp, lowerThirdEnabled, lowerThirdName, lowerThirdSub, room.isOnAir, displayName, selfUid]);

  // Preload avatar image for canvas studio mode
  useEffect(() => {
    if (!displayAvatar) {
      avatarImgRef.current = null;
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      avatarImgRef.current = img;
    };
    img.onerror = () => {
      avatarImgRef.current = null;
    };
    img.src = displayAvatar;
  }, [displayAvatar]);

  // Composited Canvas render loop (drives BOTH local tile preview & WebRTC video track!)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    const W = 640;
    const H = 360;
    canvas.width = W;
    canvas.height = H;

    const renderFrame = (nowMs: number) => {
      const t = nowMs / 1000;
      const st = effectsStateRef.current;

      ctx.clearRect(0, 0, W, H);

      const screenVid = screenVideoRef.current;
      const camVid = webcamVideoRef.current;

      if (st.screenActive && screenVid && screenVid.readyState >= 2) {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, W, H);
        const scale = Math.min(W / Math.max(1, screenVid.videoWidth), H / Math.max(1, screenVid.videoHeight));
        const dw = screenVid.videoWidth * scale;
        const dh = screenVid.videoHeight * scale;
        ctx.drawImage(screenVid, (W - dw) / 2, (H - dh) / 2, dw, dh);
      } else if (st.cameraActive && camVid && camVid.readyState >= 2) {
        // Mirror webcam feed horizontally
        ctx.save();
        ctx.translate(W, 0);
        ctx.scale(-1, 1);
        const scale = Math.max(W / Math.max(1, camVid.videoWidth), H / Math.max(1, camVid.videoHeight));
        const dw = camVid.videoWidth * scale;
        const dh = camVid.videoHeight * scale;
        ctx.drawImage(camVid, (W - dw) / 2, (H - dh) / 2, dw, dh);
        ctx.restore();
        // Draw virtual props centered on user's portrait region
        drawVirtualProp(ctx, st.activeProp, W / 2, H * 0.24, 62, t);
      } else {
        // Stylized Camera-less Avatar Studio Mode
        const grad = ctx.createLinearGradient(0, 0, W, H);
        if (st.isOnAir) {
          grad.addColorStop(0, '#3b1518');
          grad.addColorStop(0.55, '#1e293b');
          grad.addColorStop(1, '#0f172a');
        } else {
          grad.addColorStop(0, '#1e3a5f');
          grad.addColorStop(0.55, '#1e293b');
          grad.addColorStop(1, '#0f172a');
        }
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);

        // Soft studio glow ring
        const pulse = st.micMuted ? 0 : (Math.sin(t * 6) * 0.5 + 0.5) * 14;
        const cx = W / 2;
        const cy = H * 0.48;
        const faceR = 66;

        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, faceR + 14 + pulse, 0, Math.PI * 2);
        ctx.strokeStyle = st.micMuted ? 'rgba(255,255,255,0.12)' : 'rgba(66,133,244,0.55)';
        ctx.lineWidth = st.micMuted ? 2 : 5;
        ctx.stroke();
        ctx.restore();

        // Avatar portrait circle
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, faceR, 0, Math.PI * 2);
        ctx.clip();
        if (avatarImgRef.current) {
          ctx.drawImage(avatarImgRef.current, cx - faceR, cy - faceR, faceR * 2, faceR * 2);
        } else {
          ctx.fillStyle = getColorForId(st.uid);
          ctx.fillRect(cx - faceR, cy - faceR, faceR * 2, faceR * 2);
          ctx.fillStyle = '#ffffff';
          ctx.font = '700 42px Roboto, Arial, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(getInitials(st.displayName), cx, cy + 2);
        }
        ctx.restore();

        // Border around portrait
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx, cy, faceR, 0, Math.PI * 2);
        ctx.stroke();

        // Studio prop drawn directly over avatar!
        drawVirtualProp(ctx, st.activeProp, cx, cy - faceR, faceR, t);
      }

      if (st.lowerThirdEnabled && !st.screenActive) {
        drawLowerThird(ctx, W, H, st.lowerThirdName || st.displayName, st.lowerThirdSub, st.isOnAir);
      }

      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);

    // Initialize outgoing video track from canvas
    if (typeof canvas.captureStream === 'function' && !canvasStreamRef.current) {
      try {
        canvasStreamRef.current = canvas.captureStream(15);
      } catch {
        // Headless fallback
      }
    }

    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, []);

  const getOutgoingVideoTrack = useCallback((): MediaStreamTrack | null => {
    const cs = canvasStreamRef.current;
    return cs?.getVideoTracks?.()[0] ?? null;
  }, []);

  const sendSignal = useCallback(
    async (toUid: string, type: HangoutSignal['type'], payloadObj: unknown) => {
      if (!user) return;
      try {
        await addDoc(collection(db, 'hangout_rooms', room.id, 'signals'), {
          fromUid: user.uid,
          toUid,
          type,
          payload: JSON.stringify(payloadObj ?? {}),
          createdAt: new Date().toISOString(),
        });
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.CREATE, `hangout_rooms/${room.id}/signals`);
        } catch {
          // Non-fatal console diagnostic
        }
      }
    },
    [room.id, user]
  );

  const closePeer = useCallback((peerUid: string) => {
    const pc = peersRef.current.get(peerUid);
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      try {
        pc.close();
      } catch {
        // Ignore close errors
      }
      peersRef.current.delete(peerUid);
    }
    pendingIceRef.current.delete(peerUid);
    setRemoteStreams((prev) => {
      if (!(peerUid in prev)) return prev;
      const next = { ...prev };
      delete next[peerUid];
      return next;
    });
  }, []);

  const createPeerConnection = useCallback(
    (peerUid: string): RTCPeerConnection => {
      const existing = peersRef.current.get(peerUid);
      if (existing) return existing;

      const pc = new RTCPeerConnection(ICE_CONFIG);
      peersRef.current.set(peerUid, pc);

      const vTrack = getOutgoingVideoTrack();
      if (vTrack) {
        pc.addTrack(vTrack, canvasStreamRef.current!);
      }
      const aTrack = localAudioTrackRef.current;
      if (aTrack) {
        const audioStream = localWebcamStreamRef.current ?? new MediaStream([aTrack]);
        pc.addTrack(aTrack, audioStream);
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          void sendSignal(peerUid, 'candidate', ev.candidate.toJSON());
        }
      };

      pc.ontrack = (ev) => {
        const [stream] = ev.streams;
        if (stream) {
          setRemoteStreams((prev) => ({ ...prev, [peerUid]: stream }));
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          closePeer(peerUid);
        }
      };

      return pc;
    },
    [closePeer, getOutgoingVideoTrack, sendSignal]
  );

  // Join room presence + WebRTC signaling strictly gated on signed-in user
  useEffect(() => {
    if (!user) return;
    sessionStartIsoRef.current = new Date(Date.now() - 5000).toISOString();
    processedSignalsRef.current.clear();

    // Add self to room participants only while room is active and accessible to join
    if (room.status === 'ended') return;

    if (room.isPublic || room.hostId === user.uid) {
      void updateDoc(doc(db, 'hangout_rooms', room.id), {
        participantIds: arrayUnion(user.uid),
        updatedAt: new Date().toISOString(),
      }).catch((err) => {
        try {
          handleFirestoreError(err, OperationType.UPDATE, `hangout_rooms/${room.id}`);
        } catch {
          // Non-host rule restriction gracefully tolerated
        }
      });
    }

    // Announce join to peers in room
    void sendSignal('all', 'join', {
      name: user.displayName || 'Google+ User',
      avatar: user.photoURL || '',
    });

    const handleSignalDoc = async (docId: string, data: Record<string, unknown>) => {
      if (processedSignalsRef.current.has(docId)) return;
      const fromUid = String(data.fromUid || '');
      const toUid = String(data.toUid || '');
      const type = String(data.type || '') as HangoutSignal['type'];
      const createdAt = normalizeTimestamp(data.createdAt);

      if (!fromUid || fromUid === user.uid) return;
      if (toUid !== user.uid && toUid !== 'all') return;
      if (createdAt < sessionStartIsoRef.current) return;

      processedSignalsRef.current.add(docId);

      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(String(data.payload || '{}')) as Record<string, unknown>;
      } catch {
        parsed = {};
      }

      try {
        if (type === 'join') {
          // Tie-break glare: lexicographically greater UID sends offer
          const pc = createPeerConnection(fromUid);
          if (user.uid > fromUid) {
            const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true });
            await pc.setLocalDescription(offer);
            await sendSignal(fromUid, 'offer', offer);
          } else {
            // Re-announce so higher UID sees us too
            await sendSignal(fromUid, 'join', { ack: true });
          }
        } else if (type === 'offer') {
          const pc = createPeerConnection(fromUid);
          await pc.setRemoteDescription(new RTCSessionDescription(parsed as unknown as RTCSessionDescriptionInit));
          const queued = pendingIceRef.current.get(fromUid) ?? [];
          pendingIceRef.current.delete(fromUid);
          for (const c of queued) {
            await pc.addIceCandidate(new RTCIceCandidate(c));
          }
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await sendSignal(fromUid, 'answer', answer);
        } else if (type === 'answer') {
          const pc = peersRef.current.get(fromUid);
          if (pc && pc.signalingState === 'have-local-offer') {
            await pc.setRemoteDescription(new RTCSessionDescription(parsed as unknown as RTCSessionDescriptionInit));
            const queued = pendingIceRef.current.get(fromUid) ?? [];
            pendingIceRef.current.delete(fromUid);
            for (const c of queued) {
              await pc.addIceCandidate(new RTCIceCandidate(c));
            }
          }
        } else if (type === 'candidate') {
          const pc = peersRef.current.get(fromUid);
          const cand = parsed as unknown as RTCIceCandidateInit;
          if (pc && pc.remoteDescription) {
            await pc.addIceCandidate(new RTCIceCandidate(cand));
          } else {
            const q = pendingIceRef.current.get(fromUid) ?? [];
            q.push(cand);
            pendingIceRef.current.set(fromUid, q);
          }
        } else if (type === 'leave') {
          closePeer(fromUid);
        }
      } catch {
        // Ignore transient negotiation hiccups cleanly
      }
    };

    const sigCol = collection(db, 'hangout_rooms', room.id, 'signals');
    const unsubDirect = onSnapshot(
      query(sigCol, where('toUid', '==', user.uid)),
      (snap) => {
        snap.docChanges().forEach((ch) => {
          if (ch.type === 'added') {
            void handleSignalDoc(ch.doc.id, ch.doc.data() as Record<string, unknown>);
          }
        });
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, `hangout_rooms/${room.id}/signals?to=${user.uid}`);
        } catch {
          // Keep UI working
        }
      }
    );

    const unsubBroadcast = onSnapshot(
      query(sigCol, where('toUid', '==', 'all')),
      (snap) => {
        snap.docChanges().forEach((ch) => {
          if (ch.type === 'added') {
            void handleSignalDoc(ch.doc.id, ch.doc.data() as Record<string, unknown>);
          }
        });
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, `hangout_rooms/${room.id}/signals?to=all`);
        } catch {
          // Keep UI working
        }
      }
    );

    return () => {
      unsubDirect();
      unsubBroadcast();
      void sendSignal('all', 'leave', {});
      peersRef.current.forEach((_pc, uid) => closePeer(uid));
      void updateDoc(doc(db, 'hangout_rooms', room.id), {
        participantIds: arrayRemove(user.uid),
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
    };
  }, [closePeer, createPeerConnection, room.id, sendSignal, user]);

  // Stop all media tracks on unmount
  useEffect(() => {
    return () => {
      localWebcamStreamRef.current?.getTracks().forEach((t) => t.stop());
      localScreenStreamRef.current?.getTracks().forEach((t) => t.stop());
      localAudioTrackRef.current?.stop();
      localAudioTrackRef.current = null;
      canvasStreamRef.current?.getTracks().forEach((t) => t.stop());
      canvasStreamRef.current = null;
    };
  }, []);

  // Room messages listener strictly gated on signed-in user
  useEffect(() => {
    if (!user) {
      setMessages([]);
      return;
    }

    const unsub = onSnapshot(
      collection(db, 'hangout_rooms', room.id, 'messages'),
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
          handleFirestoreError(err, OperationType.LIST, `hangout_rooms/${room.id}/messages`);
        } catch {
          // Non-fatal
        }
      }
    );

    return () => unsub();
  }, [room.id, user]);

  useEffect(() => {
    if (sideTab === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, sideTab]);

  // Toggle Mic
  const handleToggleMic = async () => {
    if (!micMuted) {
      if (localAudioTrackRef.current) localAudioTrackRef.current.enabled = false;
      setMicMuted(true);
      return;
    }
    if (localAudioTrackRef.current) {
      localAudioTrackRef.current.enabled = true;
      setMicMuted(false);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setMediaNotice('Microphone is not available on this device — continuing in quiet Studio Mode.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const track = stream.getAudioTracks()[0];
      if (track) {
        localAudioTrackRef.current = track;
        peersRef.current.forEach((pc) => {
          const sender = pc.getSenders().find((s) => s.track?.kind === 'audio');
          if (sender) {
            void sender.replaceTrack(track);
          } else {
            pc.addTrack(track, stream);
          }
        });
        setMicMuted(false);
        setMediaNotice('Microphone live.');
      }
    } catch {
      setMediaNotice('No microphone detected — staying muted in Studio Mode.');
    }
  };

  // Toggle Camera (graceful fallback to Avatar Studio Mode!)
  const handleToggleCamera = async () => {
    if (cameraActive) {
      localWebcamStreamRef.current?.getVideoTracks().forEach((t) => t.stop());
      if (webcamVideoRef.current) webcamVideoRef.current.srcObject = null;
      setCameraActive(false);
      setMediaNotice('Switched to Avatar Studio Mode.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setMediaNotice('No camera found — Avatar Studio Mode keeps you live in the video grid.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      localWebcamStreamRef.current = stream;
      if (!webcamVideoRef.current) {
        const v = document.createElement('video');
        v.muted = true;
        v.playsInline = true;
        webcamVideoRef.current = v;
      }
      webcamVideoRef.current.srcObject = stream;
      await webcamVideoRef.current.play().catch(() => {});
      setCameraActive(true);
      setScreenActive(false);
      setMediaNotice('Camera live with Hangouts Effects.');
    } catch {
      setMediaNotice('Camera unavailable or permission declined — staying in Avatar Studio Mode.');
    }
  };

  // Toggle Screen Share (graceful fallback)
  const handleToggleScreen = async () => {
    if (screenActive) {
      localScreenStreamRef.current?.getTracks().forEach((t) => t.stop());
      localScreenStreamRef.current = null;
      if (screenVideoRef.current) screenVideoRef.current.srcObject = null;
      setScreenActive(false);
      setMediaNotice(cameraActive ? 'Back to camera view.' : 'Back to Avatar Studio Mode.');
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      showToast('Screen sharing is not available in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      localScreenStreamRef.current = stream;
      if (!screenVideoRef.current) {
        const v = document.createElement('video');
        v.muted = true;
        v.playsInline = true;
        screenVideoRef.current = v;
      }
      screenVideoRef.current.srcObject = stream;
      await screenVideoRef.current.play().catch(() => {});
      const track = stream.getVideoTracks()[0];
      if (track) {
        track.onended = () => {
          setScreenActive(false);
          setMediaNotice('Screen sharing ended.');
        };
      }
      setScreenActive(true);
      setMediaNotice('Sharing your screen.');
    } catch {
      showToast('Screen share canceled or unavailable.');
    }
  };

  const handleSelectProp = async (prop: VirtualProp) => {
    setActiveProp(prop);
    if (!user || room.hostId !== user.uid) return;
    try {
      await updateDoc(doc(db, 'hangout_rooms', room.id), {
        activeProp: prop,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `hangout_rooms/${room.id}`);
      } catch {
        showError(formatActionError('Could not sync active prop.', err));
      }
    }
  };

  const handleSaveLowerThird = async () => {
    const signed = await ensureSignedIn();
    if (!signed) return;
    const text = `${lowerThirdName.trim() || displayName} — ${lowerThirdSub.trim()}`.slice(0, 160);
    if (room.hostId !== signed.uid) {
      showToast('Banner updated on your live tile.');
      return;
    }
    try {
      await updateDoc(doc(db, 'hangout_rooms', room.id), {
        lowerThirdText: text,
        updatedAt: new Date().toISOString(),
      });
      showToast('Lower-third banner updated.');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `hangout_rooms/${room.id}`);
      } catch {
        showError(formatActionError('Could not update lower-third banner.', err));
      }
    }
  };

  const handleToggleOnAir = async () => {
    const signed = await ensureSignedIn();
    if (!signed) return;
    const nextOnAir = !room.isOnAir;
    try {
      await updateDoc(doc(db, 'hangout_rooms', room.id), {
        isOnAir: nextOnAir,
        status: nextOnAir ? 'live' : 'open',
        updatedAt: new Date().toISOString(),
      });
      showToast(nextOnAir ? 'Broadcast is now ON AIR!' : 'Broadcast paused.');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `hangout_rooms/${room.id}`);
      } catch {
        showError(formatActionError('Only the host can change broadcast status.', err));
      }
    }
  };

  const handleApplause = async () => {
    const burstId = Date.now() + Math.random();
    const icons = ['👏', '+1', '🎉', '👏'];
    setApplauseBursts((prev) => [
      ...prev.slice(-10),
      {
        id: burstId,
        leftPct: 12 + Math.random() * 76,
        label: icons[Math.floor(Math.random() * icons.length)],
      },
    ]);
    window.setTimeout(() => {
      setApplauseBursts((prev) => prev.filter((b) => b.id !== burstId));
    }, 1650);

    if (!user) {
      setLocalApplauseDelta((d) => d + 1);
      return;
    }
    try {
      await authedPost('/api/hangouts/applause', { roomId: room.id });
    } catch {
      setLocalApplauseDelta((d) => d + 1);
    }
  };

  const handleRoomPhotoPick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCompressingPhoto(true);
    try {
      const res = await compressChatPhoto(file);
      setPendingPhoto({ ...res, name: file.name });
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to attach photo.');
    } finally {
      setCompressingPhoto(false);
    }
  };

  const handleSendChat = async (e?: FormEvent) => {
    e?.preventDefault();
    if (room.status === 'ended') {
      showError('This hangout has ended.');
      return;
    }
    const text = chatDraft.trim();
    if (!text && !pendingPhoto) return;
    const signed = await ensureSignedIn();
    if (!signed) return;
    setSendingChat(true);
    try {
      const payload: Record<string, unknown> = {
        senderId: signed.uid,
        senderName: (signed.displayName || 'Google+ User').slice(0, 100),
        senderAvatar: signed.photoURL || '',
        text: text || 'Shared a photo',
        createdAt: new Date().toISOString(),
      };
      if (pendingPhoto) {
        const { uploadDataUrlIfLarge } = await import('../../lib/mediaUpload');
        payload.photoUrl = await uploadDataUrlIfLarge(pendingPhoto.dataUrl);
      }
      await addDoc(collection(db, 'hangout_rooms', room.id, 'messages'), payload);
      setChatDraft('');
      setPendingPhoto(null);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, `hangout_rooms/${room.id}/messages`);
      } catch {
        showError(formatActionError('Could not post message.', err));
      }
    } finally {
      setSendingChat(false);
    }
  };

  const handleSubmitQuestion = async (e: FormEvent) => {
    e.preventDefault();
    if (room.status === 'ended') {
      showError('This hangout has ended.');
      return;
    }
    if ((room.spectatorQA || []).length >= 10) {
      showError('Q&A queue is full (10 questions max per Hangout).');
      return;
    }
    const q = qaDraft.trim();
    if (!q) return;
    const signed = await ensureSignedIn();
    if (!signed) return;
    setSubmittingQa(true);
    const newItem: SpectatorQAItem = {
      id: `qa-${Date.now()}`,
      authorId: signed.uid,
      authorName: (signed.displayName || 'Viewer').trim().slice(0, 100) || 'Viewer',
      question: q.slice(0, 280),
      answered: false,
      votes: 1,
      createdAt: new Date().toISOString(),
    };
    try {
      await updateDoc(doc(db, 'hangout_rooms', room.id), {
        spectatorQA: arrayUnion(newItem),
        updatedAt: new Date().toISOString(),
      });
      setQaDraft('');
      showToast('Question added to the On Air Q&A queue.');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `hangout_rooms/${room.id}`);
      } catch {
        showError(formatActionError('Could not submit your question.', err));
      }
    } finally {
      setSubmittingQa(false);
    }
  };

  const handleVoteQuestion = async (qaId: string) => {
    const signed = await ensureSignedIn();
    if (!signed) return;
    if (room.status === 'ended') {
      showToast('This hangout has ended.');
      return;
    }
    try {
      const resp = (await authedPost('/api/hangouts/qa', {
        roomId: room.id,
        qaId,
        action: 'vote',
      })) as { alreadyVoted?: boolean } | null;
      if (resp?.alreadyVoted) {
        showToast('You already upvoted this question.');
      }
    } catch (err) {
      showError(formatActionError('Unable to upvote right now.', err));
    }
  };

  const handleToggleAnswered = async (qaId: string) => {
    const signed = await ensureSignedIn();
    if (!signed) return;
    if (room.hostId !== signed.uid) {
      showToast('Only the host can mark questions answered.');
      return;
    }
    if (room.status === 'ended') {
      showToast('This hangout has ended.');
      return;
    }
    try {
      await authedPost('/api/hangouts/qa', {
        roomId: room.id,
        qaId,
        action: 'toggle_answered',
      });
    } catch (err) {
      showError(formatActionError('Only the host can mark questions answered.', err));
    }
  };

  const otherParticipantIds = useMemo(() => {
    const ids = new Set<string>(room.participantIds || []);
    ids.add(room.hostId);
    Object.keys(remoteStreams).forEach((id) => ids.add(id));
    if (selfUid) ids.delete(selfUid);
    return Array.from(ids);
  }, [room.participantIds, room.hostId, remoteStreams, selfUid]);

  const sortedQA = useMemo(
    () => [...(room.spectatorQA || [])].sort((a, b) => (Number(b.votes) || 0) - (Number(a.votes) || 0)),
    [room.spectatorQA]
  );

  const tabs: TabOption<RoomSideTab>[] = [
    {
      id: 'chat',
      label: 'Chat',
      badge: messages.length,
      badgeVariant: 'muted',
      icon: <MessageSquare size={14} aria-hidden="true" />,
    },
    {
      id: 'qa',
      label: 'Q&A',
      badge: sortedQA.filter((q) => !q.answered).length,
      badgeVariant: 'social',
      icon: <HelpCircle size={14} aria-hidden="true" />,
    },
    {
      id: 'people',
      label: 'People',
      badge: otherParticipantIds.length + 1,
      badgeVariant: 'game',
      icon: <Users size={14} aria-hidden="true" />,
    },
  ];

  const getTabDomId = (id: RoomSideTab) => `${baseId}-room-tab-${id}`;

  const lookupUser = (uid: string) => publicUsers.find((u) => u.uid === uid);

  return (
    <section>
      <div className="ha-room-topbar">
        <div className="ha-room-topbar-left">
          <button
            type="button"
            className="gplus-btn gplus-btn--ghost"
            style={{ color: '#e8eaed', borderColor: '#5f6368', minBlockSize: 32, paddingInline: 10 }}
            onClick={onLeave}
          >
            <ArrowLeft size={16} aria-hidden="true" />
            Rooms
          </button>
          {room.isOnAir && (
            <span className="ha-onair-pill">
              <span className="ha-onair-dot" aria-hidden="true" />
              ON AIR
            </span>
          )}
          <h1 id="main-heading" tabIndex={-1} className="ha-room-topbar-title">
            {room.title}
          </h1>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="gplus-pill" style={{ background: '#303134', color: '#e8eaed', borderColor: '#5f6368' }}>
            <Users size={13} aria-hidden="true" />
            {otherParticipantIds.length + 1} in room
          </span>
          {isHost && (
            <button
              type="button"
              className={`gplus-btn${room.isOnAir ? ' gplus-btn--primary' : ' gplus-btn--blue'}`}
              style={{ minBlockSize: 32 }}
              disabled={room.status === 'ended'}
              onClick={() => void handleToggleOnAir()}
            >
              <Radio size={14} aria-hidden="true" />
              {room.status === 'ended' ? 'Ended' : room.isOnAir ? 'End Broadcast' : 'Go On Air'}
            </button>
          )}
        </div>
      </div>

      <div className="ha-room-layout">
        <div className="ha-stage-col">
          <div className="ha-stage-surface">
            <div className="ha-applause-layer" aria-hidden="true">
              {applauseBursts.map((b) => (
                <span key={b.id} className="ha-applause-particle" style={{ insetInlineStart: `${b.leftPct}%` }}>
                  {b.label}
                </span>
              ))}
            </div>

            <div className="ha-stage-grid">
              {/* Local Composited Canvas Tile (Webcam or Avatar Studio + Props + Lower-Third) */}
              <div className="ha-tile ha-tile--local">
                <canvas
                  ref={canvasRef}
                  className="ha-tile-canvas"
                  aria-label={`${displayName} live video preview in ${screenActive ? 'screen share' : cameraActive ? 'camera' : 'Avatar Studio'} mode`}
                />
                <span className="ha-tile-label">
                  <span>{user ? `${displayName} (You)` : 'Preview (You)'}</span>
                  {micMuted && <MicOff size={12} color="#f28b82" aria-hidden="true" />}
                </span>
              </div>

              {otherParticipantIds.map((pid) => {
                const profile = lookupUser(pid);
                const pName =
                  pid === room.hostId
                    ? room.hostName
                    : profile?.displayName || 'Circle Guest';
                const pAvatar =
                  pid === room.hostId ? room.hostAvatar : profile?.photoURL || '';
                return (
                  <RemotePeerTile
                    key={pid}
                    uid={pid}
                    name={pName}
                    avatar={pAvatar}
                    isHost={pid === room.hostId}
                    stream={remoteStreams[pid] || null}
                  />
                );
              })}
            </div>

            <div style={{ fontSize: '0.78rem', color: '#bdc1c6', textAlign: 'center' }} aria-live="polite">
              {mediaNotice}
            </div>
          </div>

          {/* Room Controls */}
          <div className="ha-controls-bar" role="toolbar" aria-label="Hangout controls">
            <button
              type="button"
              className={`ha-ctrl-btn${micMuted ? ' ha-ctrl-btn--muted' : ''}`}
              aria-pressed={!micMuted}
              onClick={() => void handleToggleMic()}
            >
              {micMuted ? <MicOff size={16} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}
              {micMuted ? 'Unmute' : 'Mute'}
            </button>

            <button
              type="button"
              className="ha-ctrl-btn"
              aria-pressed={cameraActive}
              onClick={() => void handleToggleCamera()}
            >
              {cameraActive ? <Video size={16} aria-hidden="true" /> : <VideoOff size={16} aria-hidden="true" />}
              {cameraActive ? 'Camera On' : 'Enable Camera'}
            </button>

            <button
              type="button"
              className="ha-ctrl-btn"
              aria-pressed={screenActive}
              onClick={() => void handleToggleScreen()}
            >
              <MonitorUp size={16} aria-hidden="true" />
              {screenActive ? 'Stop Share' : 'Share Screen'}
            </button>

            <button
              type="button"
              className="ha-ctrl-btn"
              aria-pressed={showEffects}
              onClick={() => setShowEffects((v) => !v)}
            >
              <Sparkles size={16} aria-hidden="true" />
              Effects
            </button>

            <button
              type="button"
              className="ha-ctrl-btn ha-ctrl-btn--applause"
              disabled={room.status === 'ended'}
              onClick={() => void handleApplause()}
            >
              <Hand size={16} aria-hidden="true" />
              Applause ({(Number(room.applauseCount) || 0) + localApplauseDelta})
            </button>

            <button type="button" className="ha-ctrl-btn ha-ctrl-btn--leave" onClick={onLeave}>
              <PhoneOff size={16} aria-hidden="true" />
              Leave
            </button>
          </div>

          {/* Classic 2012 Hangouts Effects Studio */}
          {showEffects && (
            <div className="ha-effects-panel">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <strong style={{ fontSize: '0.92rem' }}>Classic Hangouts Effects</strong>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.84rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={lowerThirdEnabled}
                    onChange={(e) => setLowerThirdEnabled(e.target.checked)}
                  />
                  Show Lower-Third Banner
                </label>
              </div>

              <div>
                <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)', marginBlockEnd: 6 }}>
                  Virtual Props (drawn live on your video tile)
                </div>
                <div className="ha-prop-grid" role="group" aria-label="Virtual props">
                  {PROP_OPTIONS.map((prop) => (
                    <button
                      key={prop.id}
                      type="button"
                      className="ha-prop-btn"
                      aria-pressed={activeProp === prop.id}
                      onClick={() => void handleSelectProp(prop.id)}
                    >
                      {prop.label}
                    </button>
                  ))}
                </div>
              </div>

              {lowerThirdEnabled && (
                <div className="ha-effects-row">
                  <div className="gplus-field">
                    <label htmlFor={`${baseId}-lt-name`} className="gplus-label">
                      Banner Name
                    </label>
                    <input
                      id={`${baseId}-lt-name`}
                      type="text"
                      className="gplus-input"
                      style={{ minBlockSize: 38 }}
                      value={lowerThirdName}
                      maxLength={40}
                      onChange={(e) => setLowerThirdName(e.target.value)}
                    />
                  </div>
                  <div className="gplus-field">
                    <label htmlFor={`${baseId}-lt-sub`} className="gplus-label">
                      Banner Title / Subtitle
                    </label>
                    <input
                      id={`${baseId}-lt-sub`}
                      type="text"
                      className="gplus-input"
                      style={{ minBlockSize: 38 }}
                      value={lowerThirdSub}
                      maxLength={80}
                      onChange={(e) => setLowerThirdSub(e.target.value)}
                    />
                  </div>
                  <div>
                    <button type="button" className="gplus-btn gplus-btn--blue" onClick={() => void handleSaveLowerThird()}>
                      Apply Banner
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Side Panel: Chat / Spectator Q&A / People */}
        <aside className="ha-side-panel" aria-label="Hangout panel">
          <FocusGroupTabs
            ariaLabel="Room sections"
            tabs={tabs}
            activeId={sideTab}
            onSelect={setSideTab}
            getTabDomId={getTabDomId}
          />

          {/* Chat Panel */}
          <div
            role="tabpanel"
            aria-labelledby={getTabDomId('chat')}
            hidden={sideTab !== 'chat'}
            className="ha-tabpanel"
            style={{ display: sideTab === 'chat' ? 'flex' : 'none', flexDirection: 'column', flex: '1 1 auto', minBlockSize: 0 }}
          >
            <div className="ha-side-body">
              {!user ? (
                <div className="ha-notice-bar">
                  <span>Sign in to view live room chat and post messages.</span>
                  <button type="button" className="gplus-btn gplus-btn--blue" onClick={() => void ensureSignedIn()}>
                    Sign in
                  </button>
                </div>
              ) : messages.length === 0 ? (
                <div style={{ fontSize: '0.86rem', color: 'var(--text-muted)', textAlign: 'center', paddingBlock: 24 }}>
                  Start the conversation in this Hangout!
                </div>
              ) : (
                <div className="ha-msg-list">
                  {messages.map((m) => {
                    const isMine = user.uid === m.senderId;
                    return (
                      <div key={m.id} className={`ha-msg${isMine ? ' ha-msg--mine' : ''}`}>
                        {!isMine &&
                          (m.senderAvatar ? (
                            <img src={m.senderAvatar} alt="" width={26} height={26} className="gplus-avatar gplus-avatar--sm" />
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
                                fontSize: '0.65rem',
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
                            <img src={m.photoUrl} alt={`Shared by ${m.senderName}`} className="ha-msg-photo" style={{ marginBlockStart: 6, borderRadius: 4 }} />
                          )}
                          <div className="ha-msg-time">{formatRelativeTime(m.createdAt)}</div>
                        </div>
                      </div>
                    );
                  })}
                  <div ref={chatEndRef} />
                </div>
              )}
            </div>

            <form className="ha-chat-form" onSubmit={(e) => void handleSendChat(e)}>
              {pendingPhoto && (
                <div className="ha-photo-preview-strip">
                  <img src={pendingPhoto.dataUrl} alt="Preview" className="ha-photo-preview-thumb" />
                  <span style={{ flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {Math.round(pendingPhoto.byteLength / 1024)} KB photo ready
                  </span>
                  <button
                    type="button"
                    className="gplus-btn gplus-btn--ghost"
                    style={{ minInlineSize: 26, minBlockSize: 26, padding: 2 }}
                    aria-label="Remove attached photo"
                    onClick={() => setPendingPhoto(null)}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </div>
              )}
              <div className="ha-chat-input-row">
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  className="visually-hidden"
                  aria-label="Attach photo to room chat"
                  onChange={(e) => void handleRoomPhotoPick(e)}
                />
                <button
                  type="button"
                  className="gplus-btn gplus-btn--ghost"
                  style={{ minInlineSize: 34, minBlockSize: 36, padding: 6 }}
                  aria-label="Share photo in chat"
                  disabled={compressingPhoto || room.status === 'ended'}
                  onClick={() => photoInputRef.current?.click()}
                >
                  <ImageIcon size={16} aria-hidden="true" />
                </button>
                <label htmlFor={`${baseId}-chat-input`} className="visually-hidden">
                  Send a room chat message
                </label>
                <input
                  id={`${baseId}-chat-input`}
                  type="text"
                  className="ha-chat-input"
                  placeholder={room.status === 'ended' ? 'This hangout has ended.' : 'Say something to the room...'}
                  value={chatDraft}
                  maxLength={2000}
                  disabled={room.status === 'ended'}
                  onChange={(e) => setChatDraft(e.target.value)}
                  onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void handleSendChat();
                    }
                  }}
                />
                <button
                  type="submit"
                  className="gplus-btn gplus-btn--blue"
                  style={{ minInlineSize: 36, minBlockSize: 36, paddingInline: 10 }}
                  aria-label="Send chat message"
                  disabled={sendingChat || compressingPhoto || room.status === 'ended'}
                >
                  <Send size={15} aria-hidden="true" />
                </button>
              </div>
            </form>
          </div>

          {/* Spectator Q&A Panel */}
          <div
            role="tabpanel"
            aria-labelledby={getTabDomId('qa')}
            hidden={sideTab !== 'qa'}
            className="ha-tabpanel"
            style={{ display: sideTab === 'qa' ? 'flex' : 'none', flexDirection: 'column', flex: '1 1 auto', minBlockSize: 0 }}
          >
            <div className="ha-side-body">
              <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                <strong>Spectator Q&amp;A</strong> — Ask the host a question and upvote favorites for the live broadcast.
              </div>
              {sortedQA.length === 0 ? (
                <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)', textAlign: 'center', paddingBlock: 18 }}>
                  No questions queued yet. Be the first to ask!
                </div>
              ) : (
                sortedQA.map((item) => (
                  <article key={item.id} className={`ha-qa-card${item.answered ? ' ha-qa-card--answered' : ''}`}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <strong style={{ fontSize: '0.82rem' }}>{item.authorName}</strong>
                      {item.answered && (
                        <span className="gplus-pill" style={{ background: '#e6f4ea', color: '#137333', borderColor: '#ceead6' }}>
                          <CheckCircle2 size={12} aria-hidden="true" />
                          Answered
                        </span>
                      )}
                    </div>
                    <p style={{ margin: 0, fontSize: '0.86rem' }}>{item.question}</p>
                    <div className="ha-qa-actions">
                      <button
                        type="button"
                        className="gplus-btn gplus-btn--ghost"
                        style={{ minBlockSize: 28, paddingBlock: 2, paddingInline: 8, fontSize: '0.78rem' }}
                        disabled={room.status === 'ended'}
                        onClick={() => void handleVoteQuestion(item.id)}
                      >
                        <ThumbsUp size={13} aria-hidden="true" />
                        Upvote ({Number(item.votes) || 0})
                      </button>
                      {isHost && (
                        <button
                          type="button"
                          className="gplus-btn gplus-btn--ghost"
                          style={{ minBlockSize: 28, paddingBlock: 2, paddingInline: 8, fontSize: '0.78rem' }}
                          disabled={room.status === 'ended'}
                          onClick={() => void handleToggleAnswered(item.id)}
                        >
                          {item.answered ? 'Reopen' : 'Mark Answered'}
                        </button>
                      )}
                    </div>
                  </article>
                ))
              )}
            </div>

            <form className="ha-chat-form" onSubmit={(e) => void handleSubmitQuestion(e)}>
              <div className="ha-chat-input-row">
                <label htmlFor={`${baseId}-qa-input`} className="visually-hidden">
                  Submit a spectator question
                </label>
                <input
                  id={`${baseId}-qa-input`}
                  type="text"
                  className="ha-chat-input"
                  placeholder={room.status === 'ended' ? 'Q&A is closed.' : 'Ask a question for Q&A...'}
                  value={qaDraft}
                  maxLength={280}
                  disabled={room.status === 'ended'}
                  onChange={(e) => setQaDraft(e.target.value)}
                />
                <button
                  type="submit"
                  className="gplus-btn gplus-btn--primary"
                  style={{ minBlockSize: 36, paddingInline: 12 }}
                  disabled={submittingQa || room.status === 'ended'}
                >
                  Ask
                </button>
              </div>
            </form>
          </div>

          {/* People Panel */}
          <div
            role="tabpanel"
            aria-labelledby={getTabDomId('people')}
            hidden={sideTab !== 'people'}
            className="ha-tabpanel"
            style={{ display: sideTab === 'people' ? 'flex' : 'none', flexDirection: 'column', flex: '1 1 auto', minBlockSize: 0 }}
          >
            <div className="ha-side-body">
              <div className="ha-people-row">
                {displayAvatar ? (
                  <img src={displayAvatar} alt="" width={34} height={34} className="gplus-avatar" />
                ) : (
                  <span
                    aria-hidden="true"
                    className="gplus-avatar"
                    style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: getColorForId(selfUid || 'you'), color: '#fff', fontWeight: 700, fontSize: '0.8rem' }}
                  >
                    {getInitials(displayName)}
                  </span>
                )}
                <div style={{ flex: '1 1 auto', minInlineSize: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>{displayName} (You)</div>
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                    {screenActive ? 'Sharing screen' : cameraActive ? 'Camera active' : 'Avatar Studio Mode'}
                  </div>
                </div>
              </div>

              {otherParticipantIds.map((pid) => {
                const profile = lookupUser(pid);
                const pName = pid === room.hostId ? room.hostName : profile?.displayName || 'Circle Guest';
                const pAvatar = pid === room.hostId ? room.hostAvatar : profile?.photoURL || '';
                const connected = pid in remoteStreams;
                return (
                  <div key={pid} className="ha-people-row">
                    {pAvatar ? (
                      <img src={pAvatar} alt="" width={34} height={34} className="gplus-avatar" />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="gplus-avatar"
                        style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: getColorForId(pid), color: '#fff', fontWeight: 700, fontSize: '0.8rem' }}
                      >
                        {getInitials(pName)}
                      </span>
                    )}
                    <div style={{ flex: '1 1 auto', minInlineSize: 0 }}>
                      <a
                        href={`/u/${pid}`}
                        onClick={(e) => {
                          e.preventDefault();
                          navigate(`/u/${pid}`);
                        }}
                        style={{ fontWeight: 700, fontSize: '0.88rem' }}
                      >
                        {pName}
                      </a>
                      <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                        {pid === room.hostId ? 'Broadcast Host' : connected ? 'Live video connected' : 'Studio participant'}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </aside>
      </div>
    </section>
  );
}

export function HangoutsView() {
  const {
    user,
    privateProfile,
    hangoutRooms,
    route,
    navigate,
    ensureSignedIn,
    refreshPublicFeed,
    showToast,
    showError,
  } = useGPlus();

  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const pointerDownOutsideRef = useRef(false);
  const baseId = useId();

  const [newTitle, setNewTitle] = useState('');
  const [titleError, setTitleError] = useState<string | null>(null);
  const [liveErrorAnnouncement, setLiveErrorAnnouncement] = useState('');
  const [circleScope, setCircleScope] = useState('public');
  const [onAirToggle, setOnAirToggle] = useState(false);
  const [creating, setCreating] = useState(false);
  const [directRoom, setDirectRoom] = useState<HangoutRoom | null>(null);

  useEffect(() => {
    const paramId = route.param;
    if (!paramId || !user) {
      setDirectRoom(null);
      return;
    }
    const unsub = onSnapshot(
      doc(db, 'hangout_rooms', paramId),
      (snap) => {
        if (!snap.exists()) {
          setDirectRoom(null);
          return;
        }
        const data = snap.data() as Record<string, unknown>;
        setDirectRoom({
          id: snap.id,
          title: String(data.title || 'Hangout Room'),
          hostId: String(data.hostId || ''),
          hostName: String(data.hostName || 'Host'),
          hostAvatar: String(data.hostAvatar || ''),
          isOnAir: Boolean(data.isOnAir),
          status: (data.status as HangoutRoom['status']) || 'open',
          participantIds: Array.isArray(data.participantIds) ? (data.participantIds as string[]) : [],
          lowerThirdText: String(data.lowerThirdText || ''),
          activeProp: String(data.activeProp || 'none'),
          spectatorQA: Array.isArray(data.spectatorQA) ? (data.spectatorQA as SpectatorQAItem[]) : [],
          applauseCount: Number(data.applauseCount) || 0,
          isPublic: Boolean(data.isPublic),
          circleId: typeof data.circleId === 'string' ? data.circleId : undefined,
          createdAt: normalizeTimestamp(data.createdAt),
          updatedAt: normalizeTimestamp(data.updatedAt),
        });
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.GET, `hangout_rooms/${paramId}`);
        } catch {
          setDirectRoom(null);
        }
      }
    );
    return () => unsub();
  }, [route.param, user]);

  const selectedRoom = useMemo(() => {
    if (!route.param) return undefined;
    return hangoutRooms.find((r) => r.id === route.param) ?? (directRoom?.id === route.param ? directRoom : undefined);
  }, [route.param, hangoutRooms, directRoom]);

  const onAirRooms = useMemo(
    () => hangoutRooms.filter((r) => r.isOnAir || r.status === 'live'),
    [hangoutRooms]
  );
  const circleRooms = useMemo(
    () => hangoutRooms.filter((r) => !r.isOnAir && r.status !== 'live'),
    [hangoutRooms]
  );

  const openStartDialog = () => {
    setNewTitle('');
    setTitleError(null);
    setLiveErrorAnnouncement('');
    setCircleScope('public');
    setOnAirToggle(false);
    dialogRef.current?.showModal();
  };

  const handleCreateHangout = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = newTitle.trim();
    if (cleaned.length < 3) {
      const msg = 'Enter a Hangout title with at least 3 characters.';
      setTitleError(msg);
      setLiveErrorAnnouncement(msg);
      titleInputRef.current?.focus();
      return;
    }

    const signed = await ensureSignedIn();
    if (!signed) return;

    setCreating(true);
    const now = new Date().toISOString();
    const payload = {
      title: cleaned.slice(0, 140),
      hostId: signed.uid,
      hostName: (signed.displayName || 'Google+ User').trim().slice(0, 100) || 'Google+ User',
      hostAvatar: signed.photoURL || '',
      isOnAir: onAirToggle,
      status: onAirToggle ? 'live' : 'open',
      participantIds: [signed.uid],
      lowerThirdText: `${signed.displayName || 'Host'} — ${onAirToggle ? 'Live On Air' : 'Open Hangout'}`.slice(0, 160),
      activeProp: 'none',
      spectatorQA: [],
      applauseCount: 0,
      isPublic: circleScope === 'public' || onAirToggle,
      ...(circleScope !== 'public' ? { circleId: circleScope } : {}),
      createdAt: now,
      updatedAt: now,
    };

    try {
      const docRef = await addDoc(collection(db, 'hangout_rooms'), payload);
      dialogRef.current?.close('created');
      showToast(onAirToggle ? 'Hangout On Air room created!' : 'Hangout room created!');
      await refreshPublicFeed();
      navigate(`/hangouts/${docRef.id}`);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, 'hangout_rooms');
      } catch {
        showError(formatActionError('Unable to create Hangout room right now.', err));
      }
    } finally {
      setCreating(false);
    }
  };

  if (selectedRoom) {
    return (
      <HangoutRoomStage
        key={selectedRoom.id}
        room={selectedRoom}
        onLeave={() => navigate('/hangouts')}
      />
    );
  }

  return (
    <section>
      <div className="ha-page-header">
        <div>
          <h1 id="main-heading" tabIndex={-1} className="gplus-main-heading">
            Hangouts &amp; On Air
          </h1>
          <p className="ha-page-subtitle">
            Drop into face-to-face video chats with your Circles, wear playful effects, or host a live On Air broadcast with Q&amp;A.
          </p>
        </div>
        <button type="button" className="gplus-btn gplus-btn--primary" onClick={openStartDialog}>
          <Plus size={16} aria-hidden="true" />
          Start a Hangout
        </button>
      </div>

      {/* Live ON AIR Broadcasts */}
      <div className="ha-section">
        <h2 className="ha-section-heading">
          <span className="ha-onair-pill">
            <span className="ha-onair-dot" aria-hidden="true" />
            ON AIR
          </span>
          Live Broadcasts
        </h2>
        {onAirRooms.length === 0 ? (
          <div className="gplus-empty-state">
            No live broadcasts right now. Start a Hangout On Air to invite spectators and take live Q&amp;A!
          </div>
        ) : (
          <div className="ha-room-grid">
            {onAirRooms.map((room) => (
              <article key={room.id} className="ha-room-card ha-room-card--onair">
                <div className="ha-room-preview ha-room-preview--onair">
                  <span className="ha-onair-pill ha-room-preview-badge">
                    <span className="ha-onair-dot" aria-hidden="true" />
                    ON AIR
                  </span>
                  <span className="ha-room-preview-stats">
                    <Users size={13} aria-hidden="true" />
                    {(room.participantIds?.length || 1)}
                  </span>
                  <div className="ha-room-preview-avatars">
                    {room.hostAvatar ? (
                      <img
                        src={room.hostAvatar}
                        alt=""
                        width={56}
                        height={56}
                        className="ha-room-preview-avatar"
                      />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="ha-room-preview-avatar"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          background: getColorForId(room.hostId || room.id),
                          color: '#fff',
                          fontSize: '1.1rem',
                          fontWeight: 700,
                        }}
                      >
                        {getInitials(room.hostName)}
                      </span>
                    )}
                  </div>
                  {room.lowerThirdText && (
                    <div className="ha-room-lower-preview">{room.lowerThirdText}</div>
                  )}
                </div>
                <div className="ha-room-content">
                  <h3 className="ha-room-title">{room.title}</h3>
                  <div className="ha-room-meta">
                    <span>Hosted by <strong>{room.hostName}</strong></span>
                    <span>·</span>
                    <span>{room.applauseCount || 0} applause</span>
                    <span>·</span>
                    <span>{room.spectatorQA?.length || 0} Q&amp;A</span>
                  </div>
                  <div className="ha-room-footer">
                    <span className="gplus-pill gplus-pill--live">Live Broadcast</span>
                    <button
                      type="button"
                      className="gplus-btn gplus-btn--primary"
                      onClick={() => navigate(`/hangouts/${room.id}`)}
                    >
                      <Radio size={15} aria-hidden="true" />
                      Join Broadcast
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {/* Open Circle Hangouts */}
      <div className="ha-section">
        <h2 className="ha-section-heading">
          <Video size={20} color="var(--gplus-green)" aria-hidden="true" />
          Open Circle Hangouts
        </h2>
        {circleRooms.length === 0 ? (
          <div className="gplus-empty-state">
            No open Circle Hangouts right now. Launch one above!
          </div>
        ) : (
          <div className="ha-room-grid">
            {circleRooms.map((room) => (
              <article key={room.id} className="ha-room-card">
                <div className="ha-room-preview">
                  <span className="ha-room-preview-stats">
                    <Users size={13} aria-hidden="true" />
                    {(room.participantIds?.length || 1)}
                  </span>
                  <div className="ha-room-preview-avatars">
                    {room.hostAvatar ? (
                      <img
                        src={room.hostAvatar}
                        alt=""
                        width={56}
                        height={56}
                        className="ha-room-preview-avatar"
                      />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="ha-room-preview-avatar"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          background: getColorForId(room.hostId || room.id),
                          color: '#fff',
                          fontSize: '1.1rem',
                          fontWeight: 700,
                        }}
                      >
                        {getInitials(room.hostName)}
                      </span>
                    )}
                  </div>
                  {room.lowerThirdText && (
                    <div className="ha-room-lower-preview">{room.lowerThirdText}</div>
                  )}
                </div>
                <div className="ha-room-content">
                  <h3 className="ha-room-title">{room.title}</h3>
                  <div className="ha-room-meta">
                    <span>Hosted by <strong>{room.hostName}</strong></span>
                    <span>·</span>
                    <span>{room.applauseCount || 0} applause</span>
                  </div>
                  <div className="ha-room-footer">
                    <span className="gplus-pill">Open Room</span>
                    <button
                      type="button"
                      className="gplus-btn gplus-btn--green"
                      onClick={() => navigate(`/hangouts/${room.id}`)}
                    >
                      <Video size={15} aria-hidden="true" />
                      Join Hangout
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {/* Start a Hangout Native Modal Dialog */}
      <dialog
        ref={dialogRef}
        className="ha-dialog"
        aria-labelledby={`${baseId}-start-title`}
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          if (dialogRef.current) dialogRef.current.returnValue = '';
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
        <div className="ha-dialog-header">
          <h1 id={`${baseId}-start-title`} className="ha-dialog-title">
            Start a Hangout
          </h1>
          <button
            type="button"
            className="gplus-btn gplus-btn--ghost"
            style={{ minInlineSize: 34, minBlockSize: 34, padding: 4 }}
            aria-label="Close Start a Hangout dialog"
            onClick={() => dialogRef.current?.close()}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => void handleCreateHangout(e)} noValidate>
          <div className="ha-dialog-body">
            <div className="visually-hidden" aria-live="polite">
              {liveErrorAnnouncement}
            </div>

            <div className="gplus-field">
              <label htmlFor={`${baseId}-room-title`} className="gplus-label">
                Hangout Name
              </label>
              <span id={`${baseId}-title-hint`} className="gplus-hint">
                Give your room a clear topic (at least 3 characters).
              </span>
              <input
                ref={titleInputRef}
                id={`${baseId}-room-title`}
                type="text"
                className="gplus-input"
                autoFocus
                required
                minLength={3}
                maxLength={140}
                placeholder="Sunday Coffee & Photography Chat"
                value={newTitle}
                aria-invalid={titleError ? 'true' : 'false'}
                aria-describedby={titleError ? `${baseId}-title-hint ${baseId}-title-err` : `${baseId}-title-hint`}
                data-error={`${baseId}-title-err`}
                onChange={(e) => {
                  setNewTitle(e.target.value);
                  if (titleError) {
                    setTitleError(null);
                    setLiveErrorAnnouncement('');
                  }
                }}
                onBlur={() => {
                  if (newTitle.trim().length > 0 && newTitle.trim().length < 3) {
                    const msg = 'Enter a Hangout title with at least 3 characters.';
                    setTitleError(msg);
                    setLiveErrorAnnouncement(msg);
                  }
                }}
              />
              {titleError && (
                <span id={`${baseId}-title-err`} className="gplus-error-text">
                  <span role="img" aria-label="Error">!</span> {titleError}
                </span>
              )}
            </div>

            <div className="gplus-field">
              <label htmlFor={`${baseId}-scope`} className="gplus-label">
                Circle Audience
              </label>
              <select
                id={`${baseId}-scope`}
                className="gplus-select"
                value={circleScope}
                onChange={(e) => setCircleScope(e.target.value)}
              >
                <option value="public">Public (Anyone can join)</option>
                {(privateProfile?.circles || [
                  { id: 'friends', name: 'Friends' },
                  { id: 'family', name: 'Family' },
                  { id: 'acquaintances', name: 'Acquaintances' },
                ]).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} Circle
                  </option>
                ))}
              </select>
            </div>

            <label className="ha-checkbox-card">
              <input
                type="checkbox"
                checked={onAirToggle}
                onChange={(e) => setOnAirToggle(e.target.checked)}
              />
              <span>
                <strong style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.9rem' }}>
                  <span className="ha-onair-pill" style={{ fontSize: '0.65rem', padding: '1px 6px' }}>ON AIR</span>
                  Enable Hangouts on Air Broadcast
                </strong>
                <span style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBlockStart: 2 }}>
                  Open a live public broadcast with spectator Q&amp;A queue and live applause counter.
                </span>
              </span>
            </label>

            {!user && (
              <div className="ha-notice-bar">
                <span>You will be asked to sign in with Google when creating the room.</span>
              </div>
            )}
          </div>

          <div className="ha-dialog-footer">
            <button
              type="button"
              className="gplus-btn"
              onClick={() => dialogRef.current?.close()}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="gplus-btn gplus-btn--primary"
              disabled={creating}
            >
              {creating ? 'Starting...' : onAirToggle ? 'Go On Air' : 'Start Hangout'}
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
