import { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { arcadeAudio } from '../audio';

export interface ArcadeGameProps {
  active: boolean;
  onScoreChange: (score: number) => void;
  onGameOver: (finalScore: number, wonWave: boolean) => void;
}

type BirdKind = 'red' | 'blue' | 'yellow';
type BlockMat = 'wood' | 'glass' | 'stone';

interface Bird {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  kind: BirdKind;
  specialUsed: boolean;
  trail: Array<{ x: number; y: number }>;
  alive: boolean;
  age: number;
}

interface Block {
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  mat: BlockMat;
  angle: number;
  vAngle: number;
  alive: boolean;
}

interface Target {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  hp: number;
  alive: boolean;
  mood: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

interface FloatingText {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
}

const W = 800;
const H = 450;
const GROUND_Y = 392;
const SLING_X = 148;
const SLING_Y = 312;
const MAX_PULL = 92;
const GRAVITY = 560;

const BIRD_COLORS: Record<BirdKind, { body: string; dark: string; accent: string }> = {
  red: { body: '#dd4b39', dark: '#a52714', accent: '#f4b400' },
  blue: { body: '#4285f4', dark: '#2a56c6', accent: '#a0c3ff' },
  yellow: { body: '#f4b400', dark: '#c68a00', accent: '#fff3cd' },
};

const MAT_COLORS: Record<BlockMat, { fill: string; stroke: string; hp: number }> = {
  wood: { fill: '#b8763e', stroke: '#7a4921', hp: 55 },
  glass: { fill: 'rgba(130, 212, 245, 0.85)', stroke: '#3c9bc4', hp: 30 },
  stone: { fill: '#7f8c96', stroke: '#4d5861', hp: 95 },
};

function buildWave(waveNum: number): { blocks: Block[]; targets: Target[]; queue: BirdKind[] } {
  const blocks: Block[] = [];
  const targets: Target[] = [];
  const addB = (x: number, y: number, w: number, h: number, mat: BlockMat) => {
    const hp = MAT_COLORS[mat].hp;
    blocks.push({ x, y, w, h, vx: 0, vy: 0, hp, maxHp: hp, mat, angle: 0, vAngle: 0, alive: true });
  };
  const addT = (x: number, y: number, r = 16) => {
    targets.push({ x, y, vx: 0, vy: 0, r, hp: 28, alive: true, mood: Math.random() * Math.PI * 2 });
  };

  const layout = (waveNum - 1) % 3;
  if (layout === 0) {
    // Timber Arch Fortress
    addB(510, GROUND_Y - 70, 18, 70, 'wood');
    addB(620, GROUND_Y - 70, 18, 70, 'wood');
    addB(500, GROUND_Y - 88, 148, 18, 'wood');
    addT(574, GROUND_Y - 16);
    addB(528, GROUND_Y - 148, 16, 60, 'glass');
    addB(602, GROUND_Y - 148, 16, 60, 'glass');
    addB(520, GROUND_Y - 164, 108, 16, 'wood');
    addT(574, GROUND_Y - 104, 15);
    addT(690, GROUND_Y - 16, 15);
    addB(668, GROUND_Y - 56, 14, 56, 'glass');
    return { blocks, targets, queue: ['red', 'yellow', 'blue', 'red'] };
  }
  if (layout === 1) {
    // Twin Circle Towers
    addB(470, GROUND_Y - 76, 18, 76, 'stone');
    addB(542, GROUND_Y - 76, 18, 76, 'wood');
    addB(464, GROUND_Y - 94, 102, 18, 'wood');
    addT(515, GROUND_Y - 16);
    addT(515, GROUND_Y - 110, 15);

    addB(618, GROUND_Y - 76, 18, 76, 'wood');
    addB(690, GROUND_Y - 76, 18, 76, 'stone');
    addB(612, GROUND_Y - 94, 102, 18, 'glass');
    addT(663, GROUND_Y - 16);
    addB(636, GROUND_Y - 150, 14, 56, 'glass');
    addB(680, GROUND_Y - 150, 14, 56, 'glass');
    addB(628, GROUND_Y - 166, 74, 16, 'wood');
    addT(665, GROUND_Y - 110, 14);
    return { blocks, targets, queue: ['yellow', 'blue', 'red', 'yellow', 'red'] };
  }
  // Glass & Stone Pyramid
  addB(460, GROUND_Y - 68, 20, 68, 'stone');
  addB(560, GROUND_Y - 68, 20, 68, 'stone');
  addB(660, GROUND_Y - 68, 20, 68, 'stone');
  addB(452, GROUND_Y - 84, 136, 16, 'wood');
  addB(578, GROUND_Y - 84, 114, 16, 'wood');
  addT(520, GROUND_Y - 16);
  addT(620, GROUND_Y - 16);
  addB(500, GROUND_Y - 144, 16, 60, 'glass');
  addB(624, GROUND_Y - 144, 16, 60, 'glass');
  addB(494, GROUND_Y - 160, 152, 16, 'glass');
  addT(570, GROUND_Y - 100, 16);
  addB(538, GROUND_Y - 210, 14, 50, 'wood');
  addB(590, GROUND_Y - 210, 14, 50, 'wood');
  addB(532, GROUND_Y - 224, 78, 14, 'glass');
  addT(571, GROUND_Y - 176, 14);
  return { blocks, targets, queue: ['blue', 'red', 'yellow', 'blue', 'red'] };
}

export function PlusBirdsGame({ active, onScoreChange, onGameOver }: ArcadeGameProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<'ready' | 'playing' | 'paused' | 'wave-clear' | 'gameover'>('ready');
  const [score, setScore] = useState(0);
  const [wave, setWave] = useState(1);
  const [birdsLeft, setBirdsLeft] = useState(4);
  const [targetsLeft, setTargetsLeft] = useState(3);

  const stateRef = useRef<{
    phase: 'ready' | 'playing' | 'paused' | 'wave-clear' | 'gameover';
    score: number;
    wave: number;
    queue: BirdKind[];
    birds: Bird[];
    blocks: Block[];
    targets: Target[];
    particles: Particle[];
    floats: FloatingText[];
    dragging: boolean;
    aimX: number;
    aimY: number;
    kbdAngle: number;
    kbdPower: number;
    shake: number;
    settleTimer: number;
    cloudOffset: number;
  }>({
    phase: 'ready',
    score: 0,
    wave: 1,
    queue: [],
    birds: [],
    blocks: [],
    targets: [],
    particles: [],
    floats: [],
    dragging: false,
    aimX: SLING_X - 58,
    aimY: SLING_Y + 36,
    kbdAngle: 32,
    kbdPower: 76,
    shake: 0,
    settleTimer: 0,
    cloudOffset: 0,
  });

  const syncHud = useCallback(() => {
    const s = stateRef.current;
    setScore(s.score);
    setWave(s.wave);
    setBirdsLeft(s.queue.length + (s.birds.some((b) => b.alive) ? 1 : 0));
    setTargetsLeft(s.targets.filter((t) => t.alive).length);
    onScoreChange(s.score);
  }, [onScoreChange]);

  const spawnParticles = (x: number, y: number, color: string, count: number) => {
    const s = stateRef.current;
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 60 + Math.random() * 190;
      s.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 60,
        size: 3 + Math.random() * 4,
        color,
        life: 0.45 + Math.random() * 0.4,
        maxLife: 0.85,
      });
    }
  };

  const addFloat = (x: number, y: number, text: string, color = '#ffffff') => {
    stateRef.current.floats.push({ x, y, vy: -46, text, color, life: 1.0 });
  };

  const loadWave = useCallback(
    (waveNum: number, resetScore: boolean) => {
      const built = buildWave(waveNum);
      const s = stateRef.current;
      s.wave = waveNum;
      if (resetScore) s.score = 0;
      s.queue = [...built.queue];
      s.birds = [];
      s.blocks = built.blocks;
      s.targets = built.targets;
      s.particles = [];
      s.floats = [];
      s.dragging = false;
      s.aimX = SLING_X - 58;
      s.aimY = SLING_Y + 34;
      s.settleTimer = 0;
      s.shake = 0;
      s.phase = 'playing';
      setPhase('playing');
      syncHud();
    },
    [syncHud]
  );

  const launchCurrentBird = useCallback(
    (vx: number, vy: number) => {
      const s = stateRef.current;
      if (s.phase !== 'playing' || s.birds.some((b) => b.alive)) return;
      const kind = s.queue.shift();
      if (!kind) return;
      s.birds.push({
        x: SLING_X,
        y: SLING_Y,
        vx,
        vy,
        r: kind === 'blue' ? 12 : 15,
        kind,
        specialUsed: false,
        trail: [],
        alive: true,
        age: 0,
      });
      s.settleTimer = 0;
      arcadeAudio.playLaunch();
      syncHud();
    },
    [syncHud]
  );

  const triggerBirdSpecial = useCallback(() => {
    const s = stateRef.current;
    const activeBird = s.birds.find((b) => b.alive && !b.specialUsed && b.age > 0.14);
    if (!activeBird) return;
    if (activeBird.kind === 'blue') {
      activeBird.specialUsed = true;
      arcadeAudio.playSpecial();
      [-110, 110].forEach((dv) => {
        s.birds.push({
          ...activeBird,
          vy: activeBird.vy + dv,
          vx: activeBird.vx * 1.04,
          r: 11,
          trail: [],
        });
      });
      spawnParticles(activeBird.x, activeBird.y, '#a0c3ff', 10);
    } else if (activeBird.kind === 'yellow') {
      activeBird.specialUsed = true;
      arcadeAudio.playSpecial();
      activeBird.vx *= 1.65;
      activeBird.vy *= 0.55;
      spawnParticles(activeBird.x, activeBird.y, '#f4b400', 12);
    }
  }, []);

  const launchFromKeyboard = useCallback(() => {
    const s = stateRef.current;
    if (s.birds.some((b) => b.alive)) {
      triggerBirdSpecial();
      return;
    }
    const rad = (s.kbdAngle * Math.PI) / 180;
    const mag = (s.kbdPower / 100) * 690;
    launchCurrentBird(Math.cos(rad) * mag, -Math.sin(rad) * mag);
  }, [launchCurrentBird, triggerBirdSpecial]);

  // Game Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    canvas.width = W;
    canvas.height = H;

    let rafId = 0;
    let last = performance.now();

    const step = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      const s = stateRef.current;
      s.cloudOffset = (s.cloudOffset + dt * 14) % (W + 220);

      if (active && s.phase === 'playing') {
        s.shake = Math.max(0, s.shake - dt * 28);

        // Physics: Birds
        for (const b of s.birds) {
          if (!b.alive) continue;
          b.age += dt;
          b.vy += GRAVITY * dt;
          b.x += b.vx * dt;
          b.y += b.vy * dt;

          if (b.age > 0.04 && Math.floor(b.age * 30) !== Math.floor((b.age - dt) * 30)) {
            b.trail.push({ x: b.x, y: b.y });
            if (b.trail.length > 26) b.trail.shift();
          }

          // Ground bounce
          if (b.y + b.r > GROUND_Y) {
            b.y = GROUND_Y - b.r;
            b.vy = -b.vy * 0.42;
            b.vx *= 0.72;
            if (Math.abs(b.vy) < 40) b.vy = 0;
          }

          // Out of bounds or settled
          const speed = Math.hypot(b.vx, b.vy);
          if (b.x > W + 60 || b.x < -60 || b.age > 5.5 || (b.y + b.r >= GROUND_Y - 1 && speed < 32 && b.age > 0.7)) {
            b.alive = false;
            spawnParticles(b.x, b.y, BIRD_COLORS[b.kind].body, 6);
          }

          // Collide with blocks
          for (const blk of s.blocks) {
            if (!blk.alive) continue;
            const nx = Math.max(blk.x, Math.min(b.x, blk.x + blk.w));
            const ny = Math.max(blk.y, Math.min(b.y, blk.y + blk.h));
            const dx = b.x - nx;
            const dy = b.y - ny;
            if (dx * dx + dy * dy < b.r * b.r) {
              const impact = Math.hypot(b.vx, b.vy);
              const dmg = impact * (b.kind === 'red' ? 0.19 : b.kind === 'yellow' ? 0.16 : 0.13);
              blk.hp -= dmg;
              blk.vx += b.vx * 0.36;
              blk.vy += b.vy * 0.2 - 50;
              blk.vAngle += (b.vx > 0 ? 1 : -1) * 1.4;
              b.vx *= 0.56;
              b.vy *= 0.56;
              s.shake = Math.min(8, impact / 55);
              arcadeAudio.playSmash(blk.mat);
              spawnParticles(nx, ny, MAT_COLORS[blk.mat].stroke, 5);
              if (blk.hp <= 0) {
                blk.alive = false;
                const pts = blk.mat === 'stone' ? 150 : blk.mat === 'wood' ? 100 : 120;
                s.score += pts;
                addFloat(blk.x + blk.w / 2, blk.y, `+${pts}`, '#ffe082');
                spawnParticles(blk.x + blk.w / 2, blk.y + blk.h / 2, MAT_COLORS[blk.mat].fill, 10);
              }
            }
          }

          // Collide with targets
          for (const tg of s.targets) {
            if (!tg.alive) continue;
            const dist = Math.hypot(b.x - tg.x, b.y - tg.y);
            if (dist < b.r + tg.r) {
              tg.alive = false;
              s.score += 500;
              s.shake = 7;
              arcadeAudio.playTargetPop();
              spawnParticles(tg.x, tg.y, '#0f9d58', 16);
              addFloat(tg.x, tg.y - 12, '+500', '#69f0ae');
            }
          }
        }

        // Physics: Blocks gravity & tumbling impacts
        for (const blk of s.blocks) {
          if (!blk.alive) continue;
          const speed = Math.hypot(blk.vx, blk.vy);
          let supported = blk.y + blk.h >= GROUND_Y - 0.5;
          if (!supported) {
            for (const other of s.blocks) {
              if (other === blk || !other.alive) continue;
              const overlapX = blk.x + blk.w > other.x + 2 && blk.x < other.x + other.w - 2;
              if (overlapX && Math.abs(blk.y + blk.h - other.y) < 5 && blk.vy >= 0) {
                supported = true;
                blk.y = other.y - blk.h;
                break;
              }
            }
          }

          if (!supported || speed > 8) {
            if (!supported) blk.vy += GRAVITY * 0.72 * dt;
            blk.x += blk.vx * dt;
            blk.y += blk.vy * dt;
            blk.angle += blk.vAngle * dt;
            blk.vx *= 0.92;
            blk.vAngle *= 0.9;
            if (blk.y + blk.h > GROUND_Y) {
              if (blk.vy > 140) {
                blk.hp -= blk.vy * 0.08;
                arcadeAudio.playSmash(blk.mat);
              }
              blk.y = GROUND_Y - blk.h;
              blk.vy = 0;
              blk.vx *= 0.6;
              blk.angle *= 0.7;
            }
            if (blk.hp <= 0) {
              blk.alive = false;
              s.score += 100;
              addFloat(blk.x + blk.w / 2, blk.y, '+100', '#ffe082');
              spawnParticles(blk.x + blk.w / 2, blk.y + blk.h / 2, MAT_COLORS[blk.mat].fill, 8);
            }
            // Knock targets with falling blocks!
            for (const tg of s.targets) {
              if (!tg.alive) continue;
              if (
                speed > 55 &&
                tg.x + tg.r > blk.x &&
                tg.x - tg.r < blk.x + blk.w &&
                tg.y + tg.r > blk.y &&
                tg.y - tg.r < blk.y + blk.h
              ) {
                tg.alive = false;
                s.score += 500;
                arcadeAudio.playTargetPop();
                spawnParticles(tg.x, tg.y, '#0f9d58', 16);
                addFloat(tg.x, tg.y - 12, '+500', '#69f0ae');
              }
            }
          }
        }

        // Particles & Floating text
        s.particles = s.particles.filter((p) => {
          p.life -= dt;
          p.vy += 320 * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          return p.life > 0;
        });
        s.floats = s.floats.filter((f) => {
          f.life -= dt;
          f.y += f.vy * dt;
          return f.life > 0;
        });

        // Wave progression check
        const aliveTargets = s.targets.filter((t) => t.alive).length;
        const aliveBirds = s.birds.some((b) => b.alive);
        if (aliveTargets === 0) {
          s.settleTimer += dt;
          if (s.settleTimer > 0.9) {
            const bonus = s.queue.length * 500;
            s.score += bonus;
            if (bonus > 0) addFloat(W / 2, H / 2 - 20, `BONUS +${bonus}`, '#ffd54f');
            arcadeAudio.playVictory();
            s.phase = 'wave-clear';
            setPhase('wave-clear');
            syncHud();
          }
        } else if (!aliveBirds && s.queue.length === 0) {
          s.settleTimer += dt;
          if (s.settleTimer > 1.35) {
            arcadeAudio.playGameOver();
            s.phase = 'gameover';
            setPhase('gameover');
            syncHud();
            onGameOver(s.score, false);
          }
        } else {
          s.settleTimer = 0;
        }
      }

      // Draw frame
      ctx.save();
      if (s.shake > 0.4) {
        ctx.translate((Math.random() - 0.5) * s.shake, (Math.random() - 0.5) * s.shake);
      }

      // Sky gradient
      const sky = ctx.createLinearGradient(0, 0, 0, GROUND_Y);
      sky.addColorStop(0, '#4ea3f5');
      sky.addColorStop(0.65, '#9ed4fa');
      sky.addColorStop(1, '#e1f5fe');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, W, GROUND_Y);

      // Drifting clouds
      ctx.fillStyle = 'rgba(255,255,255,0.84)';
      [
        { bx: 120, y: 74, sc: 1 },
        { bx: 440, y: 58, sc: 1.25 },
        { bx: 720, y: 108, sc: 0.85 },
      ].forEach((c) => {
        const cx = ((c.bx + s.cloudOffset) % (W + 200)) - 100;
        ctx.beginPath();
        ctx.arc(cx, c.y, 22 * c.sc, 0, Math.PI * 2);
        ctx.arc(cx + 22 * c.sc, c.y - 8 * c.sc, 24 * c.sc, 0, Math.PI * 2);
        ctx.arc(cx + 48 * c.sc, c.y, 20 * c.sc, 0, Math.PI * 2);
        ctx.fill();
      });

      // Rolling distant hills
      ctx.fillStyle = '#7ec87e';
      ctx.beginPath();
      ctx.moveTo(0, GROUND_Y);
      ctx.quadraticCurveTo(180, 305, 390, GROUND_Y);
      ctx.quadraticCurveTo(600, 290, W, GROUND_Y);
      ctx.fill();

      // Ground grass & earth
      ctx.fillStyle = '#3c8d40';
      ctx.fillRect(0, GROUND_Y, W, 14);
      ctx.fillStyle = '#6d4c41';
      ctx.fillRect(0, GROUND_Y + 14, W, H - GROUND_Y - 14);

      // Slingshot back fork
      ctx.strokeStyle = '#5d3a1a';
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(SLING_X, GROUND_Y + 2);
      ctx.lineTo(SLING_X, SLING_Y + 34);
      ctx.lineTo(SLING_X + 14, SLING_Y - 2);
      ctx.stroke();

      // Queue birds waiting behind slingshot
      s.queue.slice(1).forEach((kind, idx) => {
        const qx = SLING_X - 44 - idx * 30;
        const qy = GROUND_Y - 13;
        drawBirdSprite(ctx, qx, qy, 12, kind, 0);
      });

      // Draw trajectory preview dots when ready to launch
      const nextBird = s.queue[0];
      const hasFlight = s.birds.some((b) => b.alive);
      if (nextBird && !hasFlight && s.phase === 'playing') {
        const rad = (s.kbdAngle * Math.PI) / 180;
        const mag = (s.kbdPower / 100) * 690;
        const aimVx = s.dragging ? (SLING_X - s.aimX) * 7.6 : Math.cos(rad) * mag;
        const aimVy = s.dragging ? (SLING_Y - s.aimY) * 7.6 : -Math.sin(rad) * mag;
        const bx = s.dragging ? s.aimX : SLING_X;
        const by = s.dragging ? s.aimY : SLING_Y;

        // Back elastic band
        if (s.dragging) {
          ctx.strokeStyle = '#3e2723';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.moveTo(SLING_X + 14, SLING_Y + 2);
          ctx.lineTo(bx, by);
          ctx.stroke();
        }

        // Trajectory dots
        ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
        for (let i = 1; i <= 11; i++) {
          const tt = i * 0.085;
          const dx = SLING_X + aimVx * tt;
          const dy = SLING_Y + aimVy * tt + 0.5 * GRAVITY * tt * tt;
          if (dy > GROUND_Y) break;
          ctx.beginPath();
          ctx.arc(dx, dy, Math.max(2.5, 5 - i * 0.25), 0, Math.PI * 2);
          ctx.fill();
        }

        drawBirdSprite(ctx, bx, by, nextBird === 'blue' ? 12 : 15, nextBird, 0);

        if (s.dragging) {
          ctx.strokeStyle = '#2c1915';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.moveTo(SLING_X - 12, SLING_Y + 2);
          ctx.lineTo(bx, by);
          ctx.stroke();
        }
      }

      // Slingshot front fork
      ctx.strokeStyle = '#7a4921';
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(SLING_X, SLING_Y + 34);
      ctx.lineTo(SLING_X - 12, SLING_Y - 2);
      ctx.stroke();

      // Blocks
      for (const blk of s.blocks) {
        if (!blk.alive) continue;
        ctx.save();
        ctx.translate(blk.x + blk.w / 2, blk.y + blk.h / 2);
        ctx.rotate(blk.angle);
        const dmgRatio = blk.hp / blk.maxHp;
        ctx.fillStyle = MAT_COLORS[blk.mat].fill;
        ctx.strokeStyle = MAT_COLORS[blk.mat].stroke;
        ctx.lineWidth = 2;
        ctx.fillRect(-blk.w / 2, -blk.h / 2, blk.w, blk.h);
        ctx.strokeRect(-blk.w / 2, -blk.h / 2, blk.w, blk.h);
        if (dmgRatio < 0.65) {
          ctx.strokeStyle = 'rgba(0,0,0,0.4)';
          ctx.beginPath();
          ctx.moveTo(-blk.w * 0.25, -blk.h * 0.25);
          ctx.lineTo(blk.w * 0.2, blk.h * 0.28);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Targets (Cheeky Circle Grumps!)
      for (const tg of s.targets) {
        if (!tg.alive) continue;
        const bob = Math.sin(now / 320 + tg.mood) * 1.8;
        ctx.save();
        ctx.translate(tg.x, tg.y + bob);
        ctx.fillStyle = '#0f9d58';
        ctx.strokeStyle = '#0b6d3c';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(0, 0, tg.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // Eyes
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(-5, -3, 4, 0, Math.PI * 2);
        ctx.arc(5, -3, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#1b5e20';
        ctx.beginPath();
        ctx.arc(-5, -3, 1.8, 0, Math.PI * 2);
        ctx.arc(5, -3, 1.8, 0, Math.PI * 2);
        ctx.fill();
        // Cheeky smirk
        ctx.strokeStyle = '#0b472a';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 5, 5, 0.2, Math.PI - 0.2);
        ctx.stroke();
        ctx.restore();
      }

      // Flying Birds + Trails
      for (const b of s.birds) {
        if (!b.alive) continue;
        ctx.fillStyle = 'rgba(255,255,255,0.65)';
        b.trail.forEach((pt, idx) => {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 2 + idx * 0.08, 0, Math.PI * 2);
          ctx.fill();
        });
        drawBirdSprite(ctx, b.x, b.y, b.r, b.kind, Math.atan2(b.vy, b.vx) * 0.35);
      }

      // Particles
      for (const p of s.particles) {
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
      }
      ctx.globalAlpha = 1;

      // Floating Score Text
      ctx.font = '700 18px Roboto, Arial, sans-serif';
      ctx.textAlign = 'center';
      for (const f of s.floats) {
        ctx.globalAlpha = Math.max(0, f.life);
        ctx.fillStyle = '#111827';
        ctx.fillText(f.text, f.x + 1, f.y + 1);
        ctx.fillStyle = f.color;
        ctx.fillText(f.text, f.x, f.y);
      }
      ctx.globalAlpha = 1;

      // Small wave label on sky
      ctx.fillStyle = 'rgba(15, 23, 42, 0.6)';
      ctx.font = '700 13px Roboto, Arial, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`WAVE ${s.wave}  ·  ${s.targets.filter((t) => t.alive).length} targets left`, 16, 26);

      ctx.restore();
      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [active, onGameOver, syncHud]);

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
      if (s.phase !== 'playing') return;
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        s.kbdAngle = Math.min(72, s.kbdAngle + 3);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        s.kbdAngle = Math.max(10, s.kbdAngle - 3);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        s.kbdPower = Math.min(100, s.kbdPower + 4);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        s.kbdPower = Math.max(35, s.kbdPower - 4);
      } else if (e.key === ' ') {
        e.preventDefault();
        launchFromKeyboard();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, launchFromKeyboard]);

  const getCanvasPoint = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * W,
      y: ((clientY - rect.top) / rect.height) * H,
    };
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
            <span className="ha-hud-label">Wave</span>
            <span className="ha-hud-value">{wave}</span>
          </div>
          <div className="ha-hud-stat">
            <span className="ha-hud-label">Birds</span>
            <span className="ha-hud-value">{birdsLeft}</span>
          </div>
          <div className="ha-hud-stat">
            <span className="ha-hud-label">Targets</span>
            <span className="ha-hud-value">{targetsLeft}</span>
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
          <button
            type="button"
            className="gplus-btn"
            onClick={() => loadWave(1, true)}
          >
            <RotateCcw size={14} aria-hidden="true" />
            Restart
          </button>
        </div>
      </div>

      <div className="ha-canvas-wrap">
        <canvas
          ref={canvasRef}
          className="ha-game-canvas"
          aria-label="Plus-Birds Slingshot game canvas"
          onPointerDown={(e) => {
            const s = stateRef.current;
            if (s.phase !== 'playing') return;
            if (s.birds.some((b) => b.alive)) {
              triggerBirdSpecial();
              return;
            }
            const pt = getCanvasPoint(e.clientX, e.clientY);
            if (Math.hypot(pt.x - SLING_X, pt.y - SLING_Y) < 110) {
              s.dragging = true;
              e.currentTarget.setPointerCapture?.(e.pointerId);
              const dx = pt.x - SLING_X;
              const dy = pt.y - SLING_Y;
              const dist = Math.hypot(dx, dy);
              const cl = Math.min(MAX_PULL, dist);
              const ang = Math.atan2(dy, dx);
              s.aimX = SLING_X + Math.cos(ang) * cl;
              s.aimY = SLING_Y + Math.sin(ang) * cl;
            }
          }}
          onPointerMove={(e) => {
            const s = stateRef.current;
            if (!s.dragging) return;
            const pt = getCanvasPoint(e.clientX, e.clientY);
            const dx = pt.x - SLING_X;
            const dy = pt.y - SLING_Y;
            const dist = Math.hypot(dx, dy);
            const cl = Math.min(MAX_PULL, dist);
            const ang = Math.atan2(dy, dx);
            s.aimX = SLING_X + Math.cos(ang) * cl;
            s.aimY = SLING_Y + Math.sin(ang) * cl;
          }}
          onPointerUp={() => {
            const s = stateRef.current;
            if (!s.dragging) return;
            s.dragging = false;
            const vx = (SLING_X - s.aimX) * 7.6;
            const vy = (SLING_Y - s.aimY) * 7.6;
            if (Math.hypot(vx, vy) > 120) {
              launchCurrentBird(vx, vy);
            }
          }}
          onPointerCancel={() => {
            stateRef.current.dragging = false;
          }}
        />

        {phase === 'ready' && (
          <div className="ha-game-overlay">
            <h2>Plus-Birds Slingshot</h2>
            <p>
              Drag back on the slingshot (or aim with Arrow keys + Space) to topple Circle towers.
              Tap mid-flight to split Blue birds or turbo-dash Yellow birds!
            </p>
            <button type="button" className="gplus-btn gplus-btn--primary" onClick={() => loadWave(1, true)}>
              <Play size={16} aria-hidden="true" />
              Play Wave 1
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

        {phase === 'wave-clear' && (
          <div className="ha-game-overlay">
            <h2>Wave {wave} Cleared!</h2>
            <p>Score so far: <strong>{score.toLocaleString()}</strong> points (including bird bonus!)</p>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
              <button
                type="button"
                className="gplus-btn gplus-btn--green"
                onClick={() => loadWave(wave + 1, false)}
              >
                <Play size={16} aria-hidden="true" />
                Next Wave ({wave + 1})
              </button>
              <button
                type="button"
                className="gplus-btn"
                onClick={() => {
                  stateRef.current.phase = 'gameover';
                  setPhase('gameover');
                  onGameOver(stateRef.current.score, true);
                }}
              >
                Bank &amp; Submit Score
              </button>
            </div>
          </div>
        )}

        {phase === 'gameover' && (
          <div className="ha-game-overlay">
            <h2>Run Complete!</h2>
            <p>Final Score: <strong>{score.toLocaleString()}</strong> pts</p>
            <button type="button" className="gplus-btn gplus-btn--primary" onClick={() => loadWave(1, true)}>
              <RotateCcw size={16} aria-hidden="true" />
              Play Again
            </button>
          </div>
        )}
      </div>

      <div className="ha-game-controls-hint">
        <span>Drag slingshot to aim · Release to fire · Click/Space mid-flight for Blue/Yellow ability</span>
        <span>Keys: Arrows aim · Space launch · P pause</span>
      </div>
    </div>
  );
}

function drawBirdSprite(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  kind: BirdKind,
  angle: number
) {
  const pal = BIRD_COLORS[kind];
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = pal.body;
  ctx.strokeStyle = pal.dark;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Beak
  ctx.fillStyle = pal.accent;
  ctx.beginPath();
  ctx.moveTo(r * 0.72, -3);
  ctx.lineTo(r + 7, 1);
  ctx.lineTo(r * 0.72, 5);
  ctx.closePath();
  ctx.fill();

  // Determined brow + eye
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(r * 0.34, -r * 0.22, r * 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#111111';
  ctx.beginPath();
  ctx.arc(r * 0.42, -r * 0.2, r * 0.14, 0, Math.PI * 2);
  ctx.fill();

  // Tiny +1 crest on Red birds!
  if (kind === 'red') {
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 10px Roboto, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('+1', -r * 0.28, r * 0.15);
  }
  ctx.restore();
}
