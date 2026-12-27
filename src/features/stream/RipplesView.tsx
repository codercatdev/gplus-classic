import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  BadgeCheck,
  ChevronLeft,
  ChevronRight,
  Languages,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  Waypoints,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useGPlus } from '../../App';
import type { Post } from '../../types/gplus';
import {
  formatShortTimestamp,
  getGenerationColor,
  getInitials,
  getLanguageColor,
  getLanguageLabel,
  safeImageSrc,
  truncateText,
} from './utils';

interface RippleNode {
  post: Post;
  parentId: string | null;
  children: RippleNode[];
  depth: number;
  downstreamCount: number;
  waveIndex: number;
  x: number;
  y: number;
  r: number;
  haloR: number;
  angle: number;
}

const VIEW_W = 900;
const VIEW_H = 620;
const CX = VIEW_W / 2;
const CY = VIEW_H / 2;

function buildRippleGraph(posts: Post[], rootId: string): {
  nodes: RippleNode[];
  nodeMap: Map<string, RippleNode>;
  edges: { from: RippleNode; to: RippleNode }[];
  orderedByWave: RippleNode[];
  maxDepth: number;
  avgChainLength: number;
  languageStats: { code: string; label: string; color: string; count: number; pct: number }[];
  influencers: RippleNode[];
} {
  const publicPosts = posts.filter((p) => p.visibility === 'public');
  const byId = new Map(publicPosts.map((p) => [p.id, p]));
  const rootPost = byId.get(rootId) ?? publicPosts.find((p) => p.id === 'post-ripples-root') ?? publicPosts[0];

  if (!rootPost) {
    return {
      nodes: [],
      nodeMap: new Map(),
      edges: [],
      orderedByWave: [],
      maxDepth: 0,
      avgChainLength: 0,
      languageStats: [],
      influencers: [],
    };
  }

  // Collect all posts belonging to this reshare tree
  const included = new Map<string, Post>();
  included.set(rootPost.id, rootPost);

  let changed = true;
  let guard = 0;
  while (changed && guard < 10) {
    changed = false;
    guard++;
    for (const p of publicPosts) {
      if (included.has(p.id)) continue;
      if (p.rootPostId === rootPost.id || (p.parentPostId && included.has(p.parentPostId))) {
        included.set(p.id, p);
        changed = true;
      }
    }
  }

  const nodeMap = new Map<string, RippleNode>();
  included.forEach((post) => {
    nodeMap.set(post.id, {
      post,
      parentId:
        post.id === rootPost.id
          ? null
          : post.parentPostId && included.has(post.parentPostId)
            ? post.parentPostId
            : rootPost.id,
      children: [],
      depth: 0,
      downstreamCount: 0,
      waveIndex: 0,
      x: CX,
      y: CY,
      r: 22,
      haloR: 50,
      angle: 0,
    });
  });

  // Wire parent -> children cleanly without cycles
  const rootNode = nodeMap.get(rootPost.id)!;
  nodeMap.forEach((node) => {
    if (!node.parentId) return;
    const parent = nodeMap.get(node.parentId);
    if (parent && parent.post.id !== node.post.id) {
      parent.children.push(node);
    }
  });

  // Compute depths and downstream subtree counts
  const visited = new Set<string>();
  const computeSubtree = (node: RippleNode, depth: number): number => {
    if (visited.has(node.post.id)) return 0;
    visited.add(node.post.id);
    node.depth = depth;
    let total = 0;
    for (const child of node.children) {
      total += 1 + computeSubtree(child, depth + 1);
    }
    node.downstreamCount = total;
    return total;
  };
  computeSubtree(rootNode, 0);

  // Sort nodes chronologically to assign wave playback order (0 = root, 1..N = shares)
  const orderedByWave = Array.from(nodeMap.values()).sort((a, b) => {
    if (a.post.id === rootPost.id) return -1;
    if (b.post.id === rootPost.id) return 1;
    return String(a.post.createdAt || '').localeCompare(String(b.post.createdAt || ''));
  });
  orderedByWave.forEach((node, idx) => {
    node.waveIndex = idx;
  });

  // Concentric sector-weighted circle packing layout
  const ringRadii = [0, 152, 240, 304];
  const spreadX = 1.18;
  const spreadY = 0.9;

  rootNode.x = CX;
  rootNode.y = CY;
  rootNode.r = 36 + Math.min(rootNode.downstreamCount, 10) * 2.2;
  rootNode.haloR = 268;

  const layoutVisited = new Set<RippleNode>();
  const layoutChildren = (
    node: RippleNode,
    startAngle: number,
    endAngle: number
  ) => {
    if (layoutVisited.has(node)) return;
    layoutVisited.add(node);
    if (node.children.length === 0) return;
    const sorted = [...node.children].sort((a, b) => b.downstreamCount - a.downstreamCount);
    const totalWeight = sorted.reduce((acc, c) => acc + 1 + c.downstreamCount * 1.15, 0) || 1;
    let cursor = startAngle;

    for (const child of sorted) {
      if (layoutVisited.has(child)) continue;
      const weight = 1 + child.downstreamCount * 1.15;
      const span = ((endAngle - startAngle) * weight) / totalWeight;
      const midAngle = cursor + span / 2;

      const ringR = ringRadii[Math.min(child.depth, ringRadii.length - 1)] ?? 300 + (child.depth - 3) * 52;
      child.angle = midAngle;
      child.x = CX + Math.cos(midAngle) * ringR * spreadX;
      child.y = CY + Math.sin(midAngle) * ringR * spreadY;
      child.r = 20 + Math.sqrt(1 + child.downstreamCount) * 8.5;
      child.haloR = child.children.length > 0 ? child.r + 36 + child.downstreamCount * 10 : child.r + 12;

      const pad = Math.min(span * 0.12, 0.25);
      layoutChildren(child, cursor + pad, cursor + span - pad);
      cursor += span;
    }
  };

  layoutChildren(rootNode, -Math.PI * 0.85, Math.PI * 1.15);

  const nodes = Array.from(nodeMap.values());
  const edges: { from: RippleNode; to: RippleNode }[] = [];
  for (const n of nodes) {
    for (const c of n.children) {
      edges.push({ from: n, to: c });
    }
  }

  // Stats
  const maxDepth = nodes.reduce((m, n) => Math.max(m, n.depth), 0);
  const nonRoot = nodes.filter((n) => n.depth > 0);
  const avgChainLength =
    nonRoot.length > 0
      ? Number((nonRoot.reduce((sum, n) => sum + n.depth, 0) / nonRoot.length).toFixed(2))
      : 0;

  // Language breakdown
  const langCounts = new Map<string, number>();
  for (const n of nodes) {
    const code = (n.post.language || 'en').toLowerCase().slice(0, 2);
    langCounts.set(code, (langCounts.get(code) || 0) + 1);
  }
  const languageStats = Array.from(langCounts.entries())
    .map(([code, count]) => ({
      code,
      label: getLanguageLabel(code),
      color: getLanguageColor(code),
      count,
      pct: Math.round((count / Math.max(nodes.length, 1)) * 100),
    }))
    .sort((a, b) => b.count - a.count);

  // Top influencers leaderboard
  const influencers = [...nodes].sort(
    (a, b) =>
      b.downstreamCount - a.downstreamCount ||
      b.children.length - a.children.length ||
      (b.post.plusOneCount || 0) - (a.post.plusOneCount || 0)
  );

  return {
    nodes,
    nodeMap,
    edges,
    orderedByWave,
    maxDepth,
    avgChainLength,
    languageStats,
    influencers,
  };
}

export function RipplesView() {
  const { posts, route, navigate } = useGPlus();

  const publicPosts = useMemo(() => posts.filter((p) => p.visibility === 'public'), [posts]);

  // Selectable root posts (prioritizing posts that actually have reshares)
  const rootOptions = useMemo(() => {
    const roots = publicPosts.filter((p) => !p.parentPostId);
    return [...roots].sort(
      (a, b) =>
        (b.reshareCount || 0) - (a.reshareCount || 0) ||
        (a.id === 'post-ripples-root' ? -1 : b.id === 'post-ripples-root' ? 1 : 0)
    );
  }, [publicPosts]);

  const initialRootId = useMemo(() => {
    const requested = route.param?.trim();
    if (requested) {
      const match = publicPosts.find((p) => p.id === requested);
      if (match) return match.rootPostId || match.id;
    }
    if (publicPosts.some((p) => p.id === 'post-ripples-root')) return 'post-ripples-root';
    return rootOptions[0]?.id ?? '';
  }, [publicPosts, rootOptions, route.param]);

  const [selectedRootId, setSelectedRootId] = useState(initialRootId);
  useEffect(() => {
    if (initialRootId) setSelectedRootId(initialRootId);
  }, [initialRootId]);

  const graph = useMemo(
    () => buildRippleGraph(posts, selectedRootId || 'post-ripples-root'),
    [posts, selectedRootId]
  );

  const maxWave = Math.max(0, graph.orderedByWave.length - 1);
  const [currentWave, setCurrentWave] = useState(maxWave);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2>(1);
  const [colorMode, setColorMode] = useState<'language' | 'generation'>('language');

  const [activeNodeId, setActiveNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);

  // Pan & Zoom state
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const canvasWrapRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  useEffect(() => {
    setPlaying(false);
    setActiveNodeId(null);
    setHoveredNodeId(null);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setCurrentWave(maxWave);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRootId]);

  useEffect(() => {
    setCurrentWave((w) => (w > maxWave ? maxWave : w));
  }, [maxWave]);

  useEffect(() => {
    const el = canvasWrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.14 : -0.14;
      setZoom((z) => Math.max(0.55, Math.min(2.6, Number((z + delta).toFixed(2)))));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [graph.nodes.length]);

  // Playback timer
  useEffect(() => {
    if (!playing) return;
    if (currentWave >= maxWave) {
      setPlaying(false);
      return;
    }
    const interval = window.setTimeout(() => {
      setCurrentWave((w) => {
        if (w + 1 >= maxWave) {
          setPlaying(false);
          return maxWave;
        }
        return w + 1;
      });
    }, speed === 2 ? 650 : 1250);
    return () => window.clearTimeout(interval);
  }, [currentWave, maxWave, playing, speed]);

  const handleTogglePlay = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (currentWave >= maxWave) {
      setCurrentWave(0);
    }
    setPlaying(true);
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, a, .gs-ripple-node')) return;
    dragRef.current = { startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    setPan({
      x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
      y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
    });
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const focusNode = (node: RippleNode) => {
    setActiveNodeId(node.post.id);
    if (node.waveIndex > currentWave) setCurrentWave(node.waveIndex);
    setZoom(1.35);
    setPan({
      x: (CX - node.x) * 0.5,
      y: (CY - node.y) * 0.5,
    });
  };

  const displayedNode =
    (hoveredNodeId && graph.nodeMap.get(hoveredNodeId)) ||
    (activeNodeId && graph.nodeMap.get(activeNodeId)) ||
    null;

  const waveNode = graph.orderedByWave[Math.min(currentWave, maxWave)] ?? null;
  const visibleNodeCount = Math.min(currentWave + 1, graph.orderedByWave.length);
  const publicShareCount = Math.max(0, graph.nodes.length - 1);

  const getNodeColor = (node: RippleNode) =>
    colorMode === 'language' ? getLanguageColor(node.post.language) : getGenerationColor(node.depth);

  return (
    <section className="gs-page" aria-labelledby="main-heading">
      <div className="gs-page-header">
        <div>
          <h1 id="main-heading" tabIndex={-1} className="gplus-main-heading" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Waypoints size={26} aria-hidden="true" style={{ color: 'var(--gplus-red)' }} />
            <span>Google+ Ripples</span>
          </h1>
          <p className="gs-page-subtitle">
            Trace how a public idea cascades across generations, circles, and languages.
          </p>
        </div>

        <div className="gplus-field" style={{ minInlineSize: 'min(100%, 280px)' }}>
          <label htmlFor="ripples-post-select" className="visually-hidden">
            Select a public post to inspect its Ripples
          </label>
          <select
            id="ripples-post-select"
            className="gplus-select"
            value={selectedRootId}
            onChange={(e) => {
              const nextId = e.target.value;
              setSelectedRootId(nextId);
              navigate(`/ripples/${encodeURIComponent(nextId)}`);
            }}
          >
            {rootOptions.map((p) => (
              <option key={p.id} value={p.id}>
                {p.authorName}: {truncateText(p.content, 44)} ({p.reshareCount || 0} shares)
              </option>
            ))}
          </select>
        </div>
      </div>

      {graph.nodes.length === 0 ? (
        <div className="gplus-empty-state">No public posts available yet to render Ripples.</div>
      ) : (
        <div className="gs-ripples-layout">
          {/* Interactive SVG Visualization Stage */}
          <div className="gs-ripples-stage-card">
            <div className="gs-ripples-controls-bar">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span className="gplus-pill gplus-pill--verified">
                  Wave {visibleNodeCount} of {graph.orderedByWave.length}
                </span>
                {waveNode && (
                  <span className="gplus-card-meta">
                    <strong>{waveNode.post.authorName}</strong> · {formatShortTimestamp(waveNode.post.createdAt)}
                  </span>
                )}
              </div>

              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} role="group" aria-label="Color nodes by">
                <button
                  type="button"
                  className={`gplus-btn${colorMode === 'language' ? ' gplus-btn--blue' : ''}`}
                  aria-pressed={colorMode === 'language'}
                  style={{ minBlockSize: 30, fontSize: '0.78rem', paddingInline: 10 }}
                  onClick={() => setColorMode('language')}
                >
                  <Languages size={14} aria-hidden="true" />
                  <span>Language</span>
                </button>
                <button
                  type="button"
                  className={`gplus-btn${colorMode === 'generation' ? ' gplus-btn--blue' : ''}`}
                  aria-pressed={colorMode === 'generation'}
                  style={{ minBlockSize: 30, fontSize: '0.78rem', paddingInline: 10 }}
                  onClick={() => setColorMode('generation')}
                >
                  <Waypoints size={14} aria-hidden="true" />
                  <span>Generation</span>
                </button>
              </div>
            </div>

            <div
              ref={canvasWrapRef}
              className="gs-ripples-canvas-wrap"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setActiveNodeId(null);
                  setHoveredNodeId(null);
                }
              }}
            >
              {/* Zoom & Pan Controls */}
              <div className="gs-ripples-zoom-controls" role="group" aria-label="Graph zoom controls">
                <button
                  type="button"
                  className="gplus-btn"
                  aria-label="Zoom in"
                  style={{ minInlineSize: 36, minBlockSize: 36, padding: 0 }}
                  onClick={() => setZoom((z) => Math.min(2.6, Number((z + 0.2).toFixed(2))))}
                >
                  <ZoomIn size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="gplus-btn"
                  aria-label="Zoom out"
                  style={{ minInlineSize: 36, minBlockSize: 36, padding: 0 }}
                  onClick={() => setZoom((z) => Math.max(0.55, Number((z - 0.2).toFixed(2))))}
                >
                  <ZoomOut size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="gplus-btn"
                  aria-label="Reset zoom and pan"
                  style={{ minInlineSize: 36, minBlockSize: 36, padding: 0 }}
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                    setActiveNodeId(null);
                  }}
                >
                  <RotateCcw size={15} aria-hidden="true" />
                </button>
              </div>

              {/* Hover / Focus Tooltip Card */}
              {displayedNode && (
                <div className="gs-ripples-tooltip" role="status" aria-live="polite">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {safeImageSrc(displayedNode.post.authorAvatar) ? (
                      <img
                        src={safeImageSrc(displayedNode.post.authorAvatar)!}
                        alt=""
                        width={30}
                        height={30}
                        className="gplus-avatar gplus-avatar--sm"
                      />
                    ) : (
                      <span
                        className="gplus-avatar gplus-avatar--sm"
                        aria-hidden="true"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          background: getNodeColor(displayedNode),
                          color: '#fff',
                          fontSize: '0.68rem',
                          fontWeight: 700,
                        }}
                      >
                        {getInitials(displayedNode.post.authorName)}
                      </span>
                    )}
                    <div style={{ minInlineSize: 0 }}>
                      <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 4 }}>
                        <span>{displayedNode.post.authorName}</span>
                        {displayedNode.post.authorVerified && (
                          <BadgeCheck size={14} aria-hidden="true" style={{ color: 'var(--gplus-blue)' }} />
                        )}
                      </div>
                      <div className="gplus-card-meta">
                        {displayedNode.depth === 0 ? 'Origin post' : `Generation ${displayedNode.depth}`} ·{' '}
                        {getLanguageLabel(displayedNode.post.language)}
                      </div>
                    </div>
                  </div>
                  <p style={{ margin: 0, color: 'var(--text-primary)' }} className="gplus-clamp-3">
                    {displayedNode.post.reshareNote || truncateText(displayedNode.post.content, 130)}
                  </p>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                    <span><strong>{displayedNode.downstreamCount}</strong> downstream</span>
                    <span><strong>{displayedNode.post.plusOneCount || 0}</strong> +1s</span>
                  </div>
                  <div style={{ display: 'flex', gap: 6, marginBlockStart: 2 }}>
                    <button
                      type="button"
                      className="gplus-btn gplus-btn--blue"
                      style={{ minBlockSize: 28, fontSize: '0.76rem', paddingInline: 8 }}
                      onClick={() => navigate(`/u/${encodeURIComponent(displayedNode.post.authorId)}`)}
                    >
                      Open Profile
                    </button>
                  </div>
                </div>
              )}

              {/* Concentric Circle Packing SVG */}
              <svg
                viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
                className="gs-ripples-svg"
                role="group"
                aria-label={`Ripples propagation graph with ${graph.nodes.length} nodes and maximum chain depth ${graph.maxDepth}`}
              >
                <title>Google+ Ripples reshare propagation graph</title>
                <defs>
                  <marker
                    id="gs-ripple-arrow"
                    markerWidth="8"
                    markerHeight="8"
                    refX="6.5"
                    refY="4"
                    orient="auto"
                  >
                    <path d="M0,1 L7,4 L0,7 Z" fill="#5f6368" opacity="0.72" />
                  </marker>
                  <radialGradient id="gs-root-halo" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stopColor="#dd4b39" stopOpacity="0.14" />
                    <stop offset="65%" stopColor="#4285f4" stopOpacity="0.06" />
                    <stop offset="100%" stopColor="#4285f4" stopOpacity="0.0" />
                  </radialGradient>
                </defs>

                <g transform={`translate(${VIEW_W / 2 + pan.x}, ${VIEW_H / 2 + pan.y}) scale(${zoom}) translate(${-VIEW_W / 2}, ${-VIEW_H / 2})`}>
                  {/* Ambient Concentric Generation Rings */}
                  {[152, 240, 304].map((rx, idx) => (
                    <ellipse
                      key={`ring-${rx}`}
                      cx={CX}
                      cy={CY}
                      rx={rx * 1.18}
                      ry={rx * 0.9}
                      fill={idx === 0 ? 'url(#gs-root-halo)' : 'none'}
                      stroke={idx === 0 ? 'rgba(221, 75, 57, 0.22)' : 'rgba(66, 133, 244, 0.16)'}
                      strokeWidth={idx === 0 ? 1.5 : 1}
                      strokeDasharray={idx === 0 ? undefined : '5 6'}
                    />
                  ))}

                  {/* Ring Labels */}
                  {[
                    { label: 'GEN 1', r: 152 },
                    { label: 'GEN 2', r: 240 },
                    { label: 'GEN 3', r: 304 },
                  ].map((item) => (
                    <text
                      key={item.label}
                      x={CX}
                      y={CY - item.r * 0.9 - 6}
                      textAnchor="middle"
                      fontSize="10"
                      fontWeight="700"
                      fill="#757575"
                      letterSpacing="0.08em"
                    >
                      {item.label}
                    </text>
                  ))}

                  {/* Nested Translucent Ripple Enclosure Bubbles */}
                  {graph.nodes
                    .filter((n) => n.waveIndex <= currentWave && n.children.length > 0 && n.depth > 0)
                    .map((n) => {
                      const col = getNodeColor(n);
                      return (
                        <circle
                          key={`halo-${n.post.id}`}
                          cx={n.x}
                          cy={n.y}
                          r={Math.min(n.haloR, 92)}
                          fill={col}
                          fillOpacity="0.08"
                          stroke={col}
                          strokeOpacity="0.28"
                          strokeWidth="1.2"
                        />
                      );
                    })}

                  {/* Directional Curved Bezier Reshare Arrows */}
                  {graph.edges.map(({ from, to }) => {
                    const visible = to.waveIndex <= currentWave;
                    if (!visible) return null;
                    const midX = (from.x + to.x) / 2;
                    const midY = (from.y + to.y) / 2;
                    const dx = to.x - from.x;
                    const dy = to.y - from.y;
                    const dist = Math.hypot(dx, dy) || 1;
                    // Curve slightly perpendicular to vector
                    const ctrlX = midX - (dy / dist) * Math.min(28, dist * 0.16);
                    const ctrlY = midY + (dx / dist) * Math.min(28, dist * 0.16);
                    // Stop line right outside target circle perimeter
                    const endX = to.x - (dx / dist) * (to.r + 5);
                    const endY = to.y - (dy / dist) * (to.r + 5);
                    const startX = from.x + (dx / dist) * (from.r + 2);
                    const startY = from.y + (dy / dist) * (from.r + 2);

                    const isHighlighted =
                      activeNodeId === from.post.id ||
                      activeNodeId === to.post.id ||
                      hoveredNodeId === from.post.id ||
                      hoveredNodeId === to.post.id;

                    const activeWave = to.waveIndex === currentWave;
                    return (
                      <path
                        key={`edge-${from.post.id}-${to.post.id}`}
                        d={`M ${startX.toFixed(1)} ${startY.toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${endX.toFixed(1)} ${endY.toFixed(1)}`}
                        fill="none"
                        stroke={isHighlighted ? '#1a73e8' : getNodeColor(to)}
                        strokeOpacity={isHighlighted ? 0.92 : 0.56}
                        strokeWidth={isHighlighted || activeWave ? 2.6 : 1.75}
                        markerEnd="url(#gs-ripple-arrow)"
                        className={activeWave || isHighlighted ? 'gs-ripple-edge--active' : undefined}
                      />
                    );
                  })}

                  {/* Pulsing Ripple Rings on Active Wave */}
                  {graph.nodes
                    .filter((n) => n.waveIndex === currentWave)
                    .map((n) => (
                      <circle
                        key={`pulse-${n.post.id}-${currentWave}`}
                        cx={n.x}
                        cy={n.y}
                        r={n.r}
                        fill="none"
                        stroke={getNodeColor(n)}
                        strokeWidth="3"
                        className="gs-ripple-pulse"
                      />
                    ))}

                  {/* Nodes */}
                  {graph.nodes.map((node) => {
                    const visible = node.waveIndex <= currentWave;
                    if (!visible) return null;
                    const color = getNodeColor(node);
                    const selected = activeNodeId === node.post.id || hoveredNodeId === node.post.id;
                    const firstName = node.post.authorName.split(' ')[0];

                    return (
                      <g
                        key={`node-${node.post.id}`}
                        className="gs-ripple-node"
                        role="button"
                        tabIndex={0}
                        aria-label={`${node.post.authorName}, ${node.depth === 0 ? 'Origin post' : `Generation ${node.depth}`}, ${node.downstreamCount} downstream shares, ${getLanguageLabel(node.post.language)}`}
                        onMouseEnter={() => setHoveredNodeId(node.post.id)}
                        onMouseLeave={() => setHoveredNodeId((prev) => (prev === node.post.id ? null : prev))}
                        onFocus={() => setHoveredNodeId(node.post.id)}
                        onBlur={() => setHoveredNodeId((prev) => (prev === node.post.id ? null : prev))}
                        onClick={() => setActiveNodeId((prev) => (prev === node.post.id ? null : node.post.id))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            focusNode(node);
                          }
                        }}
                      >
                        <circle
                          className="gs-ripple-core"
                          cx={node.x}
                          cy={node.y}
                          r={node.r}
                          fill={color}
                          fillOpacity={node.depth === 0 ? 0.94 : 0.85}
                          stroke={selected ? '#1a73e8' : '#ffffff'}
                          strokeWidth={selected ? 4 : 2.5}
                        />
                        <text
                          x={node.x}
                          y={node.y + (node.depth === 0 ? -2 : -1)}
                          textAnchor="middle"
                          dominantBaseline="middle"
                          fill="#ffffff"
                          fontSize={node.depth === 0 ? '13' : '11'}
                          fontWeight="700"
                          pointerEvents="none"
                        >
                          {getInitials(node.post.authorName)}
                        </text>
                        {node.downstreamCount > 0 && (
                          <text
                            x={node.x}
                            y={node.y + (node.depth === 0 ? 15 : 12)}
                            textAnchor="middle"
                            dominantBaseline="middle"
                            fill="rgba(255,255,255,0.92)"
                            fontSize="9"
                            fontWeight="500"
                            pointerEvents="none"
                          >
                            +{node.downstreamCount}
                          </text>
                        )}
                        <text
                          x={node.x}
                          y={node.y + node.r + 13}
                          textAnchor="middle"
                          fill="#212121"
                          fontSize="11"
                          fontWeight={node.depth === 0 ? '700' : '500'}
                          pointerEvents="none"
                        >
                          {firstName}
                        </text>
                      </g>
                    );
                  })}
                </g>
              </svg>

              {/* Legend */}
              <div className="gs-ripples-legend" aria-hidden="true">
                {colorMode === 'language'
                  ? graph.languageStats.map((l) => (
                      <span key={l.code} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <span className="gs-circle-dot" style={{ background: l.color }} />
                        {l.label}
                      </span>
                    ))
                  : [0, 1, 2, 3].map((gen) => (
                      <span key={gen} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <span className="gs-circle-dot" style={{ background: getGenerationColor(gen) }} />
                        {gen === 0 ? 'Origin' : `Gen ${gen}`}
                      </span>
                    ))}
              </div>
            </div>

            {/* Animated Timeline Playback Scrubber */}
            <div className="gs-ripples-scrubber" aria-label="Timeline playback controls">
              <button
                type="button"
                className="gplus-btn"
                aria-label="Jump to origin wave"
                style={{ minInlineSize: 36, minBlockSize: 36, padding: 0 }}
                onClick={() => {
                  setPlaying(false);
                  setCurrentWave(0);
                }}
              >
                <SkipBack size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="gplus-btn"
                aria-label="Previous wave"
                style={{ minInlineSize: 36, minBlockSize: 36, padding: 0 }}
                disabled={currentWave <= 0}
                onClick={() => {
                  setPlaying(false);
                  setCurrentWave((w) => Math.max(0, w - 1));
                }}
              >
                <ChevronLeft size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="gplus-btn gplus-btn--primary"
                aria-label={playing ? 'Pause ripple playback' : 'Play ripple playback'}
                onClick={handleTogglePlay}
              >
                {playing ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
                <span>{playing ? 'Pause' : 'Play'}</span>
              </button>
              <button
                type="button"
                className="gplus-btn"
                aria-label="Next wave"
                style={{ minInlineSize: 36, minBlockSize: 36, padding: 0 }}
                disabled={currentWave >= maxWave}
                onClick={() => {
                  setPlaying(false);
                  setCurrentWave((w) => Math.min(maxWave, w + 1));
                }}
              >
                <ChevronRight size={16} aria-hidden="true" />
              </button>

              <label htmlFor="ripples-timeline-slider" className="visually-hidden">
                Timeline wave scrubber
              </label>
              <input
                id="ripples-timeline-slider"
                type="range"
                min={0}
                max={maxWave}
                step={1}
                value={currentWave}
                className="gs-ripples-range"
                onChange={(e) => {
                  setPlaying(false);
                  setCurrentWave(Number(e.target.value));
                }}
              />

              <button
                type="button"
                className="gplus-btn"
                aria-label={`Playback speed ${speed}x. Click to toggle.`}
                style={{ minBlockSize: 34, paddingInline: 10 }}
                onClick={() => setSpeed((s) => (s === 1 ? 2 : 1))}
              >
                {speed}x
              </button>
            </div>
          </div>

          {/* Stats Sidebar */}
          <aside className="gs-stream-rail" aria-label="Ripples statistics and leaderboard">
            <section className="gs-widget" aria-labelledby="ripples-stats-title">
              <h2 id="ripples-stats-title" className="gs-widget-title">
                Ripple Statistics
              </h2>
              <div className="gs-ripples-stats-grid">
                <div className="gs-stat-tile">
                  <span className="gs-stat-value">{publicShareCount}</span>
                  <span className="gs-stat-label">Public Shares</span>
                </div>
                <div className="gs-stat-tile">
                  <span className="gs-stat-value">{graph.maxDepth}</span>
                  <span className="gs-stat-label">Longest Chain</span>
                </div>
                <div className="gs-stat-tile">
                  <span className="gs-stat-value">{graph.avgChainLength}</span>
                  <span className="gs-stat-label">Avg. Chain Length</span>
                </div>
                <div className="gs-stat-tile">
                  <span className="gs-stat-value">{graph.languageStats.length}</span>
                  <span className="gs-stat-label">Languages</span>
                </div>
              </div>
            </section>

            <section className="gs-widget" aria-labelledby="ripples-influencers-title">
              <h2 id="ripples-influencers-title" className="gs-widget-title">
                Top Influencers
              </h2>
              <p className="gs-widget-desc">Select a person to highlight their branch on the graph.</p>
              <ul className="gs-influencer-list">
                {graph.influencers.slice(0, 6).map((node, idx) => (
                  <li key={node.post.id}>
                    <button
                      type="button"
                      className="gs-influencer-btn"
                      aria-pressed={activeNodeId === node.post.id}
                      onClick={() => focusNode(node)}
                    >
                      <span
                        className="gs-circle-dot"
                        style={{ background: getNodeColor(node), inlineSize: 10, blockSize: 10 }}
                        aria-hidden="true"
                      />
                      <span style={{ flex: 1, minInlineSize: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        <strong>{idx + 1}.</strong> {node.post.authorName}
                      </span>
                      <span className="gplus-pill" style={{ padding: '1px 6px', fontSize: '0.7rem' }}>
                        {node.downstreamCount} downstream
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>

            <section className="gs-widget" aria-labelledby="ripples-lang-title">
              <h2 id="ripples-lang-title" className="gs-widget-title">
                <Languages size={16} aria-hidden="true" style={{ color: 'var(--gplus-blue)' }} />
                <span>Language Breakdown</span>
              </h2>
              <div className="gs-lang-bars">
                {graph.languageStats.map((item) => (
                  <div key={item.code} className="gs-lang-row">
                    <div className="gs-lang-meta">
                      <span>
                        <strong>{item.label}</strong> ({item.code})
                      </span>
                      <span>
                        {item.count} ({item.pct}%)
                      </span>
                    </div>
                    <div
                      className="gs-lang-track"
                      role="progressbar"
                      aria-label={`${item.label} share percentage`}
                      aria-valuenow={item.pct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <div
                        className="gs-lang-fill"
                        style={{ inlineSize: `${item.pct}%`, background: item.color }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </aside>
        </div>
      )}
    </section>
  );
}
