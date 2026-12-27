import { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { arcadeAudio } from '../audio';
import type { ArcadeGameProps } from './PlusBirdsGame';

interface Alien {
  x: number;
  y: number;
  w: number;
  h: number;
  row: number;
  alive: boolean;
}

interface Bullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  fromPlayer: boolean;
}

interface ShieldCell {
  x: number;
  y: number;
  alive: boolean;
}

interface PowerUp {
  x: number;
  y: number;
  kind: 'triple' | 'rapid' | 'shield';
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  life: number;
}

const W = 720;
const H = 480;
const PLAYER_Y = H - 44;

function buildAliens(wave: number): Alien[] {
  const list: Alien[] = [];
  const startY = Math.min(96, 56 + (wave - 1) * 6);
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 10; c++) {
      list.push({
        x: 92 + c * 54,
        y: startY + r * 36,
        w: 32,
        h: 22,
        row: r,
        alive: true,
      });
    }
  }
  return list;
}

function buildShields(): ShieldCell[] {
  const cells: ShieldCell[] = [];
  const centers = [138, 286, 434, 582];
  const cellW = 10;
  const cellH = 8;
  centers.forEach((cx) => {
    for (let r = 0; r < 4; r++) {
      for (let c = -3; c <= 2; c++) {
        if (r === 3 && (c === -1 || c === 0)) continue;
        cells.push({
          x: cx + c * cellW,
          y: 368 + r * cellH,
          alive: true,
        });
      }
    }
  });
  return cells;
}

const ALIEN_COLORS = ['#dd4b39', '#f4b400', '#4285f4', '#0f9d58', '#ab47bc'];

export function PlusInvadersGame({ active, onScoreChange, onGameOver }: ArcadeGameProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<'ready' | 'playing' | 'paused' | 'gameover'>('ready');
  const [score, setScore] = useState(0);
  const [wave, setWave] = useState(1);
  const [lives, setLives] = useState(3);
  const [buffText, setBuffText] = useState('');

  const keysRef = useRef<{ left: boolean; right: boolean; fire: boolean }>({
    left: false,
    right: false,
    fire: false,
  });

  const stateRef = useRef<{
    phase: 'ready' | 'playing' | 'paused' | 'gameover';
    score: number;
    wave: number;
    lives: number;
    playerX: number;
    aliens: Alien[];
    alienDir: number;
    alienTimer: number;
    enemyShootTimer: number;
    fireCooldown: number;
    bullets: Bullet[];
    shields: ShieldCell[];
    powerUps: PowerUp[];
    particles: Particle[];
    ufo: { x: number; y: number; active: boolean; dir: number; timer: number };
    tripleTimer: number;
    rapidTimer: number;
    shake: number;
    stars: Array<{ x: number; y: number; s: number }>;
  }>({
    phase: 'ready',
    score: 0,
    wave: 1,
    lives: 3,
    playerX: W / 2,
    aliens: buildAliens(1),
    alienDir: 1,
    alienTimer: 0,
    enemyShootTimer: 1.0,
    fireCooldown: 0,
    bullets: [],
    shields: buildShields(),
    powerUps: [],
    particles: [],
    ufo: { x: -60, y: 26, active: false, dir: 1, timer: 10 },
    tripleTimer: 0,
    rapidTimer: 0,
    shake: 0,
    stars: Array.from({ length: 64 }, () => ({
      x: Math.random() * W,
      y: Math.random() * H,
      s: 0.8 + Math.random() * 1.8,
    })),
  });

  const syncHud = useCallback(() => {
    const s = stateRef.current;
    setScore(s.score);
    setWave(s.wave);
    setLives(s.lives);
    const buffs: string[] = [];
    if (s.tripleTimer > 0) buffs.push(`TRIPLE ${Math.ceil(s.tripleTimer)}s`);
    if (s.rapidTimer > 0) buffs.push(`RAPID ${Math.ceil(s.rapidTimer)}s`);
    setBuffText(buffs.join(' · '));
    onScoreChange(s.score);
  }, [onScoreChange]);

  const startGame = useCallback(() => {
    const s = stateRef.current;
    s.score = 0;
    s.wave = 1;
    s.lives = 3;
    s.playerX = W / 2;
    s.aliens = buildAliens(1);
    s.alienDir = 1;
    s.bullets = [];
    s.shields = buildShields();
    s.powerUps = [];
    s.particles = [];
    s.tripleTimer = 0;
    s.rapidTimer = 0;
    s.ufo = { x: -60, y: 26, active: false, dir: 1, timer: 9 };
    s.phase = 'playing';
    setPhase('playing');
    syncHud();
  }, [syncHud]);

  const explode = (x: number, y: number, color: string, count = 12) => {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 40 + Math.random() * 160;
      stateRef.current.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        color,
        life: 0.35 + Math.random() * 0.25,
      });
    }
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    canvas.width = W;
    canvas.height = H;

    let rafId = 0;
    let last = performance.now();
    let hudTick = 0;

    const frame = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      const s = stateRef.current;

      if (active && s.phase === 'playing') {
        s.shake = Math.max(0, s.shake - dt * 24);
        s.tripleTimer = Math.max(0, s.tripleTimer - dt);
        s.rapidTimer = Math.max(0, s.rapidTimer - dt);
        s.fireCooldown = Math.max(0, s.fireCooldown - dt);

        // Player movement
        const moveSpd = 320;
        if (keysRef.current.left) s.playerX -= moveSpd * dt;
        if (keysRef.current.right) s.playerX += moveSpd * dt;
        s.playerX = Math.max(30, Math.min(W - 30, s.playerX));

        // Fire +1 Plasma Bolts
        if (keysRef.current.fire && s.fireCooldown <= 0) {
          s.fireCooldown = s.rapidTimer > 0 ? 0.14 : 0.27;
          if (s.tripleTimer > 0) {
            s.bullets.push(
              { x: s.playerX, y: PLAYER_Y - 14, vx: 0, vy: -520, fromPlayer: true },
              { x: s.playerX - 10, y: PLAYER_Y - 10, vx: -85, vy: -500, fromPlayer: true },
              { x: s.playerX + 10, y: PLAYER_Y - 10, vx: 85, vy: -500, fromPlayer: true }
            );
          } else {
            s.bullets.push({ x: s.playerX, y: PLAYER_Y - 14, vx: 0, vy: -520, fromPlayer: true });
          }
          arcadeAudio.playLaser();
        }

        // Alien march (accelerates as fewer remain!)
        const aliveAliens = s.aliens.filter((a) => a.alive);
        const speedFactor = 0.08 + (aliveAliens.length / 50) * 0.42;
        const stepInterval = Math.max(0.06, speedFactor - (s.wave - 1) * 0.035);
        s.alienTimer += dt;
        if (s.alienTimer >= stepInterval && aliveAliens.length > 0) {
          s.alienTimer = 0;
          let hitEdge = false;
          for (const a of aliveAliens) {
            const nx = a.x + s.alienDir * 14;
            if (nx < 26 || nx + a.w > W - 26) hitEdge = true;
          }
          if (hitEdge) {
            s.alienDir *= -1;
            let breached = false;
            for (const a of aliveAliens) {
              a.y += 16;
              if (a.y + a.h >= 364) {
                breached = true;
              }
            }
            if (breached) {
              s.phase = 'gameover';
              setPhase('gameover');
              arcadeAudio.playGameOver();
              syncHud();
              onGameOver(s.score, false);
            }
          } else {
            for (const a of aliveAliens) a.x += s.alienDir * 14;
          }
        }

        // Enemy shooting
        s.enemyShootTimer -= dt;
        if (s.enemyShootTimer <= 0 && aliveAliens.length > 0) {
          s.enemyShootTimer = Math.max(0.45, 1.35 - s.wave * 0.12);
          const shooter = aliveAliens[Math.floor(Math.random() * aliveAliens.length)];
          s.bullets.push({
            x: shooter.x + shooter.w / 2,
            y: shooter.y + shooter.h,
            vx: 0,
            vy: 210 + s.wave * 24,
            fromPlayer: false,
          });
        }

        // Bonus UFO
        if (!s.ufo.active) {
          s.ufo.timer -= dt;
          if (s.ufo.timer <= 0) {
            s.ufo.active = true;
            s.ufo.dir = Math.random() < 0.5 ? 1 : -1;
            s.ufo.x = s.ufo.dir === 1 ? -50 : W + 50;
            s.ufo.timer = 14 + Math.random() * 6;
          }
        } else {
          s.ufo.x += s.ufo.dir * 135 * dt;
          if (s.ufo.x < -70 || s.ufo.x > W + 70) s.ufo.active = false;
        }

        // Update bullets
        s.bullets = s.bullets.filter((b) => {
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          if (b.y < -10 || b.y > H + 10) return false;

          // Shield hit
          for (const sc of s.shields) {
            if (!sc.alive) continue;
            if (b.x > sc.x && b.x < sc.x + 10 && b.y > sc.y && b.y < sc.y + 8) {
              sc.alive = false;
              explode(b.x, b.y, '#0f9d58', 4);
              return false;
            }
          }

          if (b.fromPlayer) {
            // UFO hit
            if (
              s.ufo.active &&
              b.x > s.ufo.x - 24 &&
              b.x < s.ufo.x + 24 &&
              b.y > s.ufo.y - 10 &&
              b.y < s.ufo.y + 12
            ) {
              s.ufo.active = false;
              s.score += 300;
              s.shake = 6;
              arcadeAudio.playPowerUp();
              explode(s.ufo.x, s.ufo.y, '#f4b400', 18);
              s.powerUps.push({ x: s.ufo.x, y: s.ufo.y, kind: 'triple' });
              syncHud();
              return false;
            }

            // Alien hit
            for (const a of s.aliens) {
              if (!a.alive) continue;
              if (b.x > a.x && b.x < a.x + a.w && b.y > a.y && b.y < a.y + a.h) {
                a.alive = false;
                const pts = (5 - a.row) * 20;
                s.score += pts;
                s.shake = 3;
                arcadeAudio.playExplosion();
                explode(a.x + a.w / 2, a.y + a.h / 2, ALIEN_COLORS[a.row], 10);
                if (Math.random() < 0.08) {
                  const kinds: Array<PowerUp['kind']> = ['triple', 'rapid', 'shield'];
                  s.powerUps.push({
                    x: a.x + a.w / 2,
                    y: a.y,
                    kind: kinds[Math.floor(Math.random() * kinds.length)],
                  });
                }
                syncHud();
                return false;
              }
            }
          } else if (
            s.phase === 'playing' &&
            Math.abs(b.x - s.playerX) < 20 &&
            Math.abs(b.y - PLAYER_Y) < 12
          ) {
            s.lives = Math.max(0, s.lives - 1);
            s.shake = 10;
            arcadeAudio.playExplosion();
            explode(s.playerX, PLAYER_Y, '#dd4b39', 22);
            syncHud();
            if (s.lives <= 0) {
              s.phase = 'gameover';
              setPhase('gameover');
              arcadeAudio.playGameOver();
              onGameOver(s.score, false);
            }
            return false;
          }

          return true;
        });

        // Power-ups fall
        s.powerUps = s.powerUps.filter((pu) => {
          pu.y += 115 * dt;
          if (Math.abs(pu.x - s.playerX) < 26 && Math.abs(pu.y - PLAYER_Y) < 20) {
            arcadeAudio.playPowerUp();
            if (pu.kind === 'triple') s.tripleTimer = 9;
            else if (pu.kind === 'rapid') s.rapidTimer = 9;
            else s.shields = buildShields();
            s.score += 100;
            syncHud();
            return false;
          }
          return pu.y < H + 20;
        });

        // Next wave!
        if (s.aliens.every((a) => !a.alive)) {
          s.wave += 1;
          s.score += 400;
          s.aliens = buildAliens(s.wave);
          s.bullets = [];
          s.alienDir = 1;
          arcadeAudio.playVictory();
          syncHud();
        }

        hudTick += dt;
        if (hudTick > 0.25) {
          hudTick = 0;
          syncHud();
        }
      }

      // Render Cabinet Scene
      ctx.save();
      if (s.shake > 0.3) {
        ctx.translate((Math.random() - 0.5) * s.shake, (Math.random() - 0.5) * s.shake);
      }

      ctx.fillStyle = '#080c14';
      ctx.fillRect(0, 0, W, H);

      // Twinkling starfield
      s.stars.forEach((st, idx) => {
        const tw = 0.4 + 0.6 * Math.abs(Math.sin(now / 600 + idx));
        ctx.fillStyle = `rgba(255,255,255,${tw})`;
        ctx.fillRect(st.x, st.y, st.s, st.s);
      });

      // Shields
      ctx.fillStyle = '#0f9d58';
      for (const sc of s.shields) {
        if (!sc.alive) continue;
        ctx.fillRect(sc.x, sc.y, 9, 7);
      }

      // Bonus UFO
      if (s.ufo.active) {
        ctx.fillStyle = '#dd4b39';
        ctx.beginPath();
        ctx.ellipse(s.ufo.x, s.ufo.y, 24, 9, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffe082';
        ctx.beginPath();
        ctx.arc(s.ufo.x, s.ufo.y - 5, 8, Math.PI, 0);
        ctx.fill();
      }

      // Aliens (distinct retro rows!)
      const flap = Math.floor(now / 420) % 2 === 0;
      for (const a of s.aliens) {
        if (!a.alive) continue;
        ctx.fillStyle = ALIEN_COLORS[a.row];
        ctx.fillRect(a.x + 4, a.y + 4, a.w - 8, a.h - 8);
        ctx.fillRect(a.x, a.y + (flap ? 6 : 10), a.w, 6);
        ctx.fillStyle = '#080c14';
        ctx.fillRect(a.x + 8, a.y + 8, 4, 4);
        ctx.fillRect(a.x + a.w - 12, a.y + 8, 4, 4);
      }

      // Player Defender Ship
      ctx.fillStyle = '#e8eaed';
      ctx.beginPath();
      ctx.moveTo(s.playerX, PLAYER_Y - 14);
      ctx.lineTo(s.playerX + 20, PLAYER_Y + 10);
      ctx.lineTo(s.playerX + 6, PLAYER_Y + 6);
      ctx.lineTo(s.playerX - 6, PLAYER_Y + 6);
      ctx.lineTo(s.playerX - 20, PLAYER_Y + 10);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#dd4b39';
      ctx.fillRect(s.playerX - 4, PLAYER_Y - 3, 8, 8);

      // Bullets (+1 plasma bolts!)
      for (const b of s.bullets) {
        if (b.fromPlayer) {
          ctx.fillStyle = '#ff6b57';
          ctx.font = '700 13px Roboto, Arial, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('+1', b.x, b.y);
        } else {
          ctx.fillStyle = '#ffe082';
          ctx.fillRect(b.x - 2, b.y - 6, 4, 12);
        }
      }

      // Power-ups
      ctx.font = '700 11px Roboto, Arial, sans-serif';
      ctx.textAlign = 'center';
      for (const pu of s.powerUps) {
        ctx.fillStyle = pu.kind === 'triple' ? '#4285f4' : pu.kind === 'rapid' ? '#f4b400' : '#0f9d58';
        ctx.beginPath();
        ctx.arc(pu.x, pu.y, 12, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillText(pu.kind === 'triple' ? '3x' : pu.kind === 'rapid' ? 'RF' : 'SH', pu.x, pu.y + 4);
      }

      // Particles
      s.particles = s.particles.filter((p) => {
        p.life -= dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        ctx.globalAlpha = Math.max(0, p.life / 0.6);
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
        return p.life > 0;
      });
      ctx.globalAlpha = 1;

      ctx.restore();
      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, [active, onGameOver, syncHud]);

  // Keyboard Controls
  useEffect(() => {
    if (!active) return;
    const onDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keysRef.current.left = true;
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keysRef.current.right = true;
      if (e.key === ' ' || e.key === 'ArrowUp') {
        e.preventDefault();
        keysRef.current.fire = true;
      }
      if (e.key === 'p' || e.key === 'P') {
        const s = stateRef.current;
        if (s.phase === 'playing') {
          s.phase = 'paused';
          setPhase('paused');
        } else if (s.phase === 'paused') {
          s.phase = 'playing';
          setPhase('playing');
        }
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keysRef.current.left = false;
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keysRef.current.right = false;
      if (e.key === ' ' || e.key === 'ArrowUp') keysRef.current.fire = false;
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
  }, [active]);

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
            <span className="ha-hud-label">Lives</span>
            <span className="ha-hud-value">{lives}</span>
          </div>
          {buffText && (
            <span className="gplus-pill gplus-pill--verified">{buffText}</span>
          )}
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
          <button type="button" className="gplus-btn" onClick={startGame}>
            <RotateCcw size={14} aria-hidden="true" />
            Restart
          </button>
        </div>
      </div>

      <div className="ha-canvas-wrap">
        <canvas
          ref={canvasRef}
          className="ha-game-canvas"
          aria-label="Plus Invaders arcade shooter canvas"
          onPointerMove={(e) => {
            if (e.buttons !== 1 && e.pointerType !== 'touch') return;
            const rect = e.currentTarget.getBoundingClientRect();
            stateRef.current.playerX = Math.max(30, Math.min(W - 30, ((e.clientX - rect.left) / rect.width) * W));
          }}
        />

        {phase === 'ready' && (
          <div className="ha-game-overlay">
            <h2>Plus Invaders</h2>
            <p>
              Defend the stream with rapid-fire +1 plasma bolts! Catch Triple-Shot, Rapid-Fire,
              and Shield Repair drops from invaders and the flying bonus saucer.
            </p>
            <button type="button" className="gplus-btn gplus-btn--primary" onClick={startGame}>
              <Play size={16} aria-hidden="true" />
              Launch Defender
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
            <h2>Game Over</h2>
            <p>Final Score: <strong>{score.toLocaleString()}</strong> pts (Wave {wave})</p>
            <button type="button" className="gplus-btn gplus-btn--primary" onClick={startGame}>
              <RotateCcw size={16} aria-hidden="true" />
              Play Again
            </button>
          </div>
        )}
      </div>

      {/* Touch & Quick-Access Controls */}
      <div className="ha-touch-pad" role="group" aria-label="Touch controls">
        <button
          type="button"
          className="ha-touch-btn"
          aria-label="Move left"
          onPointerDown={() => {
            keysRef.current.left = true;
          }}
          onPointerUp={() => {
            keysRef.current.left = false;
          }}
          onPointerLeave={() => {
            keysRef.current.left = false;
          }}
          onPointerCancel={() => {
            keysRef.current.left = false;
          }}
        >
          ◀
        </button>
        <button
          type="button"
          className="ha-touch-btn ha-touch-btn--fire"
          aria-label="Fire +1 bolt"
          onPointerDown={() => {
            keysRef.current.fire = true;
          }}
          onPointerUp={() => {
            keysRef.current.fire = false;
          }}
          onPointerLeave={() => {
            keysRef.current.fire = false;
          }}
          onPointerCancel={() => {
            keysRef.current.fire = false;
          }}
        >
          FIRE +1
        </button>
        <button
          type="button"
          className="ha-touch-btn"
          aria-label="Move right"
          onPointerDown={() => {
            keysRef.current.right = true;
          }}
          onPointerUp={() => {
            keysRef.current.right = false;
          }}
          onPointerLeave={() => {
            keysRef.current.right = false;
          }}
          onPointerCancel={() => {
            keysRef.current.right = false;
          }}
        >
          ▶
        </button>
      </div>

      <div className="ha-game-controls-hint">
        <span>Keys: ArrowLeft / ArrowRight (or A/D) move · Space fire · P pause</span>
        <span>Shields repair on green SH drop!</span>
      </div>
    </div>
  );
}
