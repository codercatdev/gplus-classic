import { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { arcadeAudio } from '../audio';
import type { ArcadeGameProps } from './PlusBirdsGame';

interface Gem {
  color: number; // 0..5
  id: number;
  special?: 'line' | 'bomb';
  yOffset: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  size: number;
  life: number;
}

interface FloatScore {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
}

const SIZE = 8;
const CELL = 56;
const PAD = 26;
const BOARD_W = SIZE * CELL + PAD * 2;
const BOARD_H = SIZE * CELL + PAD * 2;

const GEM_PALETTE = [
  { fill: '#dd4b39', light: '#ff8a75', dark: '#9e271a', label: 'Red plus gem' },
  { fill: '#4285f4', light: '#90caf9', dark: '#1e4ea8', label: 'Blue diamond gem' },
  { fill: '#0f9d58', light: '#69f0ae', dark: '#086438', label: 'Green square gem' },
  { fill: '#f4b400', light: '#ffe082', dark: '#b38200', label: 'Yellow star gem' },
  { fill: '#9c27b0', light: '#e1bee7', dark: '#5e146e', label: 'Purple hex gem' },
  { fill: '#ff7043', light: '#ffccbc', dark: '#bf360c', label: 'Orange orb gem' },
];

let nextGemId = 1;

function randomGem(): Gem {
  return { color: Math.floor(Math.random() * 6), id: nextGemId++, yOffset: 0 };
}

function createInitialBoard(): Gem[][] {
  const grid: Gem[][] = [];
  for (let r = 0; r < SIZE; r++) {
    const row: Gem[] = [];
    for (let c = 0; c < SIZE; c++) {
      let g = randomGem();
      while (
        (c >= 2 && row[c - 1].color === g.color && row[c - 2].color === g.color) ||
        (r >= 2 && grid[r - 1][c].color === g.color && grid[r - 2][c].color === g.color)
      ) {
        g = randomGem();
      }
      row.push(g);
    }
    grid.push(row);
  }
  return grid;
}

function findMatches(grid: Array<Array<Gem | null>>): Array<Array<{ r: number; c: number }>> {
  const groups: Array<Array<{ r: number; c: number }>> = [];
  // Horizontal
  for (let r = 0; r < SIZE; r++) {
    let start = 0;
    while (start < SIZE) {
      const g = grid[r][start];
      if (!g) {
        start++;
        continue;
      }
      let end = start + 1;
      while (end < SIZE && grid[r][end]?.color === g.color) end++;
      if (end - start >= 3) {
        const grp = [];
        for (let c = start; c < end; c++) grp.push({ r, c });
        groups.push(grp);
      }
      start = end;
    }
  }
  // Vertical
  for (let c = 0; c < SIZE; c++) {
    let start = 0;
    while (start < SIZE) {
      const g = grid[start][c];
      if (!g) {
        start++;
        continue;
      }
      let end = start + 1;
      while (end < SIZE && grid[end][c]?.color === g.color) end++;
      if (end - start >= 3) {
        const grp = [];
        for (let r = start; r < end; r++) grp.push({ r, c });
        groups.push(grp);
      }
      start = end;
    }
  }
  return groups;
}

function findHintMove(grid: Array<Array<Gem | null>>): { r1: number; c1: number; r2: number; c2: number } | null {
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      const pairs = [
        [r, c + 1],
        [r + 1, c],
      ];
      for (const [nr, nc] of pairs) {
        if (nr >= SIZE || nc >= SIZE) continue;
        const a = grid[r][c];
        const b = grid[nr][nc];
        if (!a || !b || a.color === b.color) continue;
        grid[r][c] = b;
        grid[nr][nc] = a;
        const m = findMatches(grid).length > 0;
        grid[r][c] = a;
        grid[nr][nc] = b;
        if (m) return { r1: r, c1: c, r2: nr, c2: nc };
      }
    }
  }
  return null;
}

function drawGemShape(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  colorIdx: number,
  radius: number,
  special?: 'line' | 'bomb',
  glow = false
) {
  const pal = GEM_PALETTE[colorIdx] || GEM_PALETTE[0];
  ctx.save();
  ctx.translate(cx, cy);

  if (glow) {
    ctx.shadowColor = '#ffffff';
    ctx.shadowBlur = 14;
  }

  const grad = ctx.createRadialGradient(-radius * 0.3, -radius * 0.35, 2, 0, 0, radius);
  grad.addColorStop(0, pal.light);
  grad.addColorStop(0.55, pal.fill);
  grad.addColorStop(1, pal.dark);
  ctx.fillStyle = grad;
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1.6;

  if (special === 'bomb') {
    const rainbow = ctx.createLinearGradient(-radius, -radius, radius, radius);
    rainbow.addColorStop(0, '#dd4b39');
    rainbow.addColorStop(0.35, '#f4b400');
    rainbow.addColorStop(0.7, '#0f9d58');
    rainbow.addColorStop(1, '#4285f4');
    ctx.fillStyle = rainbow;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 14px Roboto, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('+1', 0, 1);
    ctx.restore();
    return;
  }

  if (colorIdx === 0) {
    // Red circle with + sign
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-6, 0);
    ctx.lineTo(6, 0);
    ctx.moveTo(0, -6);
    ctx.lineTo(0, 6);
    ctx.stroke();
  } else if (colorIdx === 1) {
    // Blue diamond
    ctx.beginPath();
    ctx.moveTo(0, -radius);
    ctx.lineTo(radius, 0);
    ctx.lineTo(0, radius);
    ctx.lineTo(-radius, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (colorIdx === 2) {
    // Green rounded square
    const s = radius * 0.88;
    ctx.beginPath();
    ctx.roundRect(-s, -s, s * 2, s * 2, 7);
    ctx.fill();
    ctx.stroke();
  } else if (colorIdx === 3) {
    // Yellow star
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? radius : radius * 0.48;
      const a = (i * Math.PI) / 5 - Math.PI / 2;
      if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (colorIdx === 4) {
    // Purple hexagon
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 - Math.PI / 6;
      if (i === 0) ctx.moveTo(Math.cos(a) * radius, Math.sin(a) * radius);
      else ctx.lineTo(Math.cos(a) * radius, Math.sin(a) * radius);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    // Orange triangle/orb
    ctx.beginPath();
    ctx.moveTo(0, -radius);
    ctx.lineTo(radius * 0.96, radius * 0.8);
    ctx.lineTo(-radius * 0.96, radius * 0.8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  if (special === 'line') {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-radius * 0.72, 0);
    ctx.lineTo(radius * 0.72, 0);
    ctx.stroke();
  }

  // Glossy specular crescent
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.beginPath();
  ctx.ellipse(-radius * 0.28, -radius * 0.34, radius * 0.32, radius * 0.16, -0.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

export function CircleGemsGame({ active, onScoreChange, onGameOver }: ArcadeGameProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cascadeTimersRef = useRef<number[]>([]);
  const [phase, setPhase] = useState<'ready' | 'playing' | 'paused' | 'gameover'>('ready');
  const [score, setScore] = useState(0);
  const [movesLeft, setMovesLeft] = useState(25);
  const [comboDisplay, setComboDisplay] = useState(1);

  const clearCascadeTimers = useCallback(() => {
    cascadeTimersRef.current.forEach((id) => window.clearTimeout(id));
    cascadeTimersRef.current = [];
  }, []);

  const scheduleCascade = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      cascadeTimersRef.current = cascadeTimersRef.current.filter((t) => t !== id);
      fn();
    }, ms);
    cascadeTimersRef.current.push(id);
  }, []);

  useEffect(() => () => clearCascadeTimers(), [clearCascadeTimers]);

  const stateRef = useRef<{
    phase: 'ready' | 'playing' | 'paused' | 'gameover';
    grid: Array<Array<Gem | null>>;
    score: number;
    moves: number;
    combo: number;
    selected: { r: number; c: number } | null;
    cursor: { r: number; c: number };
    busy: boolean;
    particles: Particle[];
    floats: FloatScore[];
    idleTimer: number;
    hint: { r1: number; c1: number; r2: number; c2: number } | null;
    dragStart: { r: number; c: number; x: number; y: number } | null;
  }>({
    phase: 'ready',
    grid: createInitialBoard(),
    score: 0,
    moves: 25,
    combo: 1,
    selected: null,
    cursor: { r: 3, c: 3 },
    busy: false,
    particles: [],
    floats: [],
    idleTimer: 0,
    hint: null,
    dragStart: null,
  });

  const syncHud = useCallback(() => {
    const s = stateRef.current;
    setScore(s.score);
    setMovesLeft(s.moves);
    setComboDisplay(s.combo);
    onScoreChange(s.score);
  }, [onScoreChange]);

  const spawnBurst = (r: number, c: number, colorIdx: number) => {
    const cx = PAD + c * CELL + CELL / 2;
    const cy = PAD + r * CELL + CELL / 2;
    const fill = GEM_PALETTE[colorIdx]?.fill || '#ffffff';
    for (let i = 0; i < 8; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 50 + Math.random() * 140;
      stateRef.current.particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 30,
        color: fill,
        size: 3 + Math.random() * 4,
        life: 0.45 + Math.random() * 0.25,
      });
    }
  };

  const resolveCascades = useCallback(() => {
    const s = stateRef.current;
    const matches = findMatches(s.grid);
    if (matches.length === 0) {
      s.busy = false;
      s.combo = 1;
      syncHud();
      if (s.moves <= 0) {
        s.phase = 'gameover';
        setPhase('gameover');
        arcadeAudio.playGameOver();
        onGameOver(s.score, false);
        return;
      }
      // Auto-reshuffle if deadlocked
      if (!findHintMove(s.grid)) {
        s.grid = createInitialBoard();
        s.floats.push({ x: BOARD_W / 2, y: BOARD_H / 2, text: 'SHUFFLE!', color: '#ffe082', life: 1.2 });
      }
      return;
    }

    arcadeAudio.playMatch(s.combo);
    const toClear = new Set<string>();
    const specialsToSpawn: Array<{ r: number; c: number; color: number; special: 'line' | 'bomb' }> = [];

    for (const grp of matches) {
      const head = grp[0];
      const color = s.grid[head.r][head.c]?.color ?? 0;
      if (grp.length >= 5) {
        specialsToSpawn.push({ r: head.r, c: head.c, color, special: 'bomb' });
      } else if (grp.length === 4) {
        specialsToSpawn.push({ r: head.r, c: head.c, color, special: 'line' });
      }
      for (const cell of grp) {
        toClear.add(`${cell.r},${cell.c}`);
        const gem = s.grid[cell.r][cell.c];
        if (gem?.special === 'line') {
          for (let cc = 0; cc < SIZE; cc++) toClear.add(`${cell.r},${cc}`);
        } else if (gem?.special === 'bomb') {
          for (let rr = Math.max(0, cell.r - 1); rr <= Math.min(SIZE - 1, cell.r + 1); rr++) {
            for (let cc = Math.max(0, cell.c - 1); cc <= Math.min(SIZE - 1, cell.c + 1); cc++) {
              toClear.add(`${rr},${cc}`);
            }
          }
        }
      }
    }

    let pts = 0;
    toClear.forEach((key) => {
      const [rs, cs] = key.split(',');
      const r = Number(rs);
      const c = Number(cs);
      const g = s.grid[r][c];
      if (g) {
        spawnBurst(r, c, g.color);
        s.grid[r][c] = null;
        pts += 50 * s.combo;
      }
    });

    specialsToSpawn.forEach((sp) => {
      s.grid[sp.r][sp.c] = { color: sp.color, id: nextGemId++, special: sp.special, yOffset: 0 };
    });

    s.score += pts;
    const anchor = matches[0][Math.floor(matches[0].length / 2)];
    s.floats.push({
      x: PAD + anchor.c * CELL + CELL / 2,
      y: PAD + anchor.r * CELL + CELL / 2,
      text: s.combo > 1 ? `+${pts} x${s.combo}` : `+${pts}`,
      color: s.combo > 1 ? '#ffe082' : '#ffffff',
      life: 0.9,
    });
    s.combo += 1;
    syncHud();

    // Gravity drop & refill
    scheduleCascade(() => {
      for (let c = 0; c < SIZE; c++) {
        let write = SIZE - 1;
        for (let r = SIZE - 1; r >= 0; r--) {
          const g = s.grid[r][c];
          if (g) {
            if (write !== r) {
              g.yOffset = (r - write) * CELL;
              s.grid[write][c] = g;
              s.grid[r][c] = null;
            }
            write--;
          }
        }
        let dropIdx = 1;
        for (let r = write; r >= 0; r--) {
          const ng = randomGem();
          ng.yOffset = -(dropIdx + 1) * CELL;
          s.grid[r][c] = ng;
          dropIdx++;
        }
      }
      scheduleCascade(resolveCascades, 220);
    }, 170);
  }, [onGameOver, scheduleCascade, syncHud]);

  const attemptSwap = useCallback(
    (r1: number, c1: number, r2: number, c2: number) => {
      const s = stateRef.current;
      if (s.phase !== 'playing' || s.busy) return;
      if (Math.abs(r1 - r2) + Math.abs(c1 - c2) !== 1) return;
      if (r2 < 0 || r2 >= SIZE || c2 < 0 || c2 >= SIZE) return;

      const a = s.grid[r1][c1];
      const b = s.grid[r2][c2];
      if (!a || !b) return;

      s.idleTimer = 0;
      s.hint = null;
      s.selected = null;

      s.grid[r1][c1] = b;
      s.grid[r2][c2] = a;

      if (findMatches(s.grid).length > 0) {
        s.busy = true;
        s.moves = Math.max(0, s.moves - 1);
        s.combo = 1;
        arcadeAudio.playSwap();
        syncHud();
        scheduleCascade(resolveCascades, 110);
      } else {
        // Revert invalid swap
        s.grid[r1][c1] = a;
        s.grid[r2][c2] = b;
        arcadeAudio.playInvalidSwap();
      }
    },
    [resolveCascades, scheduleCascade, syncHud]
  );

  const startNewGame = useCallback(() => {
    clearCascadeTimers();
    const s = stateRef.current;
    s.grid = createInitialBoard();
    s.score = 0;
    s.moves = 25;
    s.combo = 1;
    s.selected = null;
    s.cursor = { r: 3, c: 3 };
    s.busy = false;
    s.particles = [];
    s.floats = [];
    s.idleTimer = 0;
    s.hint = null;
    s.phase = 'playing';
    setPhase('playing');
    syncHud();
  }, [clearCascadeTimers, syncHud]);

  // Render loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    canvas.width = BOARD_W;
    canvas.height = BOARD_H;

    let rafId = 0;
    let last = performance.now();

    const frame = (now: number) => {
      const dt = Math.min(0.035, (now - last) / 1000);
      last = now;
      const s = stateRef.current;

      if (active && s.phase === 'playing' && !s.busy) {
        s.idleTimer += dt;
        if (s.idleTimer > 4.5 && !s.hint) {
          s.hint = findHintMove(s.grid);
        }
      }

      // Background
      const bg = ctx.createLinearGradient(0, 0, BOARD_W, BOARD_H);
      bg.addColorStop(0, '#182230');
      bg.addColorStop(1, '#22283d');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, BOARD_W, BOARD_H);

      // Checker cells
      for (let r = 0; r < SIZE; r++) {
        for (let c = 0; c < SIZE; c++) {
          const x = PAD + c * CELL;
          const y = PAD + r * CELL;
          ctx.fillStyle = (r + c) % 2 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.18)';
          ctx.beginPath();
          ctx.roundRect(x + 2, y + 2, CELL - 4, CELL - 4, 8);
          ctx.fill();

          if (s.selected && s.selected.r === r && s.selected.c === c) {
            ctx.strokeStyle = '#ffe082';
            ctx.lineWidth = 3;
            ctx.strokeRect(x + 3, y + 3, CELL - 6, CELL - 6);
          } else if (s.cursor.r === r && s.cursor.c === c && s.phase === 'playing') {
            ctx.strokeStyle = 'rgba(255,255,255,0.32)';
            ctx.lineWidth = 2;
            ctx.strokeRect(x + 3, y + 3, CELL - 6, CELL - 6);
          }
        }
      }

      // Gems
      for (let r = 0; r < SIZE; r++) {
        for (let c = 0; c < SIZE; c++) {
          const g = s.grid[r][c];
          if (!g) continue;
          if (Math.abs(g.yOffset) > 0.5) {
            g.yOffset *= Math.pow(0.001, dt);
          } else {
            g.yOffset = 0;
          }
          const isHinted =
            s.hint &&
            ((s.hint.r1 === r && s.hint.c1 === c) || (s.hint.r2 === r && s.hint.c2 === c));
          const pulse = isHinted ? 1 + Math.sin(now / 140) * 0.1 : 1;
          const cx = PAD + c * CELL + CELL / 2;
          const cy = PAD + r * CELL + CELL / 2 + g.yOffset;
          drawGemShape(ctx, cx, cy, g.color, 20 * pulse, g.special, Boolean(isHinted));
        }
      }

      // Particles
      s.particles = s.particles.filter((p) => {
        p.life -= dt;
        p.vy += 260 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        ctx.globalAlpha = Math.max(0, p.life / 0.7);
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
        return p.life > 0;
      });
      ctx.globalAlpha = 1;

      // Floating scores
      ctx.font = '700 18px Roboto, Arial, sans-serif';
      ctx.textAlign = 'center';
      s.floats = s.floats.filter((f) => {
        f.life -= dt;
        f.y -= 42 * dt;
        ctx.globalAlpha = Math.max(0, f.life);
        ctx.fillStyle = '#0f172a';
        ctx.fillText(f.text, f.x + 1, f.y + 1);
        ctx.fillStyle = f.color;
        ctx.fillText(f.text, f.x, f.y);
        return f.life > 0;
      });
      ctx.globalAlpha = 1;

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, [active]);

  // Keyboard Controls
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const s = stateRef.current;
      if (e.key === 'p' || e.key === 'P') {
        if (s.phase === 'playing') {
          s.phase = 'paused';
          setPhase('paused');
        } else if (s.phase === 'paused') {
          s.phase = 'playing';
          setPhase('playing');
        }
        return;
      }
      if (s.phase !== 'playing' || s.busy) return;
      let { r, c } = s.cursor;
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        r = Math.max(0, r - 1);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        r = Math.min(SIZE - 1, r + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        c = Math.max(0, c - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        c = Math.min(SIZE - 1, c + 1);
      } else if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        if (s.selected) {
          if (Math.abs(s.selected.r - r) + Math.abs(s.selected.c - c) === 1) {
            attemptSwap(s.selected.r, s.selected.c, r, c);
          } else {
            s.selected = null;
          }
        } else {
          s.selected = { r, c };
        }
        return;
      } else {
        return;
      }

      if (s.selected && Math.abs(s.selected.r - r) + Math.abs(s.selected.c - c) === 1) {
        attemptSwap(s.selected.r, s.selected.c, r, c);
      }
      s.cursor = { r, c };
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, attemptSwap]);

  const pointToCell = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * BOARD_W;
    const y = ((clientY - rect.top) / rect.height) * BOARD_H;
    const c = Math.floor((x - PAD) / CELL);
    const r = Math.floor((y - PAD) / CELL);
    if (r < 0 || r >= SIZE || c < 0 || c >= SIZE) return null;
    return { r, c, x, y };
  };

  return (
    <div className="ha-arcade-card">
      <div className="ha-arcade-hud">
        <div className="ha-hud-stats">
          <div className="ha-hud-stat">
            <span className="ha-hud-label">Score</span>
            <span className="ha-hud-value">{score.toLocaleString()}</span>
          </div>
          <div className="ha-hud-stat">
            <span className="ha-hud-label">Moves Left</span>
            <span className="ha-hud-value">{movesLeft}</span>
          </div>
          <div className="ha-hud-stat">
            <span className="ha-hud-label">Combo</span>
            <span className="ha-hud-value">x{Math.max(1, comboDisplay)}</span>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          {phase === 'playing' || phase === 'paused' ? (
            <button
              type="button"
              className="gplus-btn"
              onClick={() => {
                const next = phase === 'playing' ? 'paused' : 'playing';
                stateRef.current.phase = next;
                setPhase(next);
              }}
            >
              {phase === 'paused' ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
              {phase === 'paused' ? 'Resume' : 'Pause'}
            </button>
          ) : null}
          <button type="button" className="gplus-btn" onClick={startNewGame}>
            <RotateCcw size={14} aria-hidden="true" />
            Restart
          </button>
        </div>
      </div>

      <div className="ha-canvas-wrap" style={{ background: '#182230' }}>
        <canvas
          ref={canvasRef}
          className="ha-game-canvas"
          style={{ maxInlineSize: 520 }}
          aria-label="Circle Gems Match-3 game board"
          onPointerDown={(e) => {
            const s = stateRef.current;
            if (s.phase !== 'playing' || s.busy) return;
            const hit = pointToCell(e.clientX, e.clientY);
            if (!hit) return;
            s.cursor = { r: hit.r, c: hit.c };
            s.dragStart = hit;
            if (s.selected) {
              if (s.selected.r === hit.r && s.selected.c === hit.c) {
                s.selected = null;
              } else if (Math.abs(s.selected.r - hit.r) + Math.abs(s.selected.c - hit.c) === 1) {
                attemptSwap(s.selected.r, s.selected.c, hit.r, hit.c);
                s.dragStart = null;
              } else {
                s.selected = { r: hit.r, c: hit.c };
              }
            } else {
              s.selected = { r: hit.r, c: hit.c };
            }
          }}
          onPointerMove={(e) => {
            const s = stateRef.current;
            if (!s.dragStart || s.busy || s.phase !== 'playing') return;
            const canvas = canvasRef.current;
            if (!canvas) return;
            const rect = canvas.getBoundingClientRect();
            const x = ((e.clientX - rect.left) / rect.width) * BOARD_W;
            const y = ((e.clientY - rect.top) / rect.height) * BOARD_H;
            const dx = x - s.dragStart.x;
            const dy = y - s.dragStart.y;
            if (Math.hypot(dx, dy) > 22) {
              const dr = Math.abs(dy) > Math.abs(dx) ? (dy > 0 ? 1 : -1) : 0;
              const dc = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 1 : -1) : 0;
              attemptSwap(s.dragStart.r, s.dragStart.c, s.dragStart.r + dr, s.dragStart.c + dc);
              s.dragStart = null;
            }
          }}
          onPointerUp={() => {
            stateRef.current.dragStart = null;
          }}
          onPointerCancel={() => {
            stateRef.current.dragStart = null;
          }}
        />

        {phase === 'ready' && (
          <div className="ha-game-overlay">
            <h2>Circle Gems Match-3</h2>
            <p>
              Match 3 or more shaped Google+ gems for cascading combos! Match 4 for a Line Blaster,
              or 5 for a Rainbow +1 Bomb. 25 moves to rack up the highest score!
            </p>
            <button type="button" className="gplus-btn gplus-btn--blue" onClick={startNewGame}>
              <Play size={16} aria-hidden="true" />
              Start Matching
            </button>
          </div>
        )}

        {phase === 'paused' && (
          <div className="ha-game-overlay">
            <h2>Paused</h2>
            <button
              type="button"
              className="gplus-btn gplus-btn--blue"
              onClick={() => {
                stateRef.current.phase = 'playing';
                setPhase('playing');
              }}
            >
              <Play size={16} aria-hidden="true" />
              Resume
            </button>
          </div>
        )}

        {phase === 'gameover' && (
          <div className="ha-game-overlay">
            <h2>Out of Moves!</h2>
            <p>Final Score: <strong>{score.toLocaleString()}</strong> pts</p>
            <button type="button" className="gplus-btn gplus-btn--blue" onClick={startNewGame}>
              <RotateCcw size={16} aria-hidden="true" />
              Play Again
            </button>
          </div>
        )}
      </div>

      <div className="ha-game-controls-hint">
        <span>Click two adjacent gems or swipe to swap · Hints glow after 4 seconds</span>
        <span>Keys: Arrows move · Space select · P pause</span>
      </div>
    </div>
  );
}
