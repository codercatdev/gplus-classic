import { useCallback, useId, useMemo, useState } from 'react';
import {
  Crosshair,
  Gamepad2,
  Gem,
  Send,
  Share2,
  Sparkles,
  Trophy,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useGPlus } from '../../../App';
import type { GameId, GameScore } from '../../../types/gplus';
import { arcadeAudio } from '../audio';
import { getColorForId, getInitials } from '../imageUtils';
import { FocusGroupTabs, type TabOption } from '../tabs';
import { CircleGemsGame } from './CircleGemsGame';
import { PlusBirdsGame } from './PlusBirdsGame';
import { PlusInvadersGame } from './PlusInvadersGame';

interface GameMeta {
  id: GameId;
  title: string;
  tagline: string;
  accent: 'red' | 'blue';
}

const GAMES: GameMeta[] = [
  {
    id: 'plus-birds',
    title: 'Plus-Birds Slingshot',
    tagline: 'Launch +1 birds across multi-wave Circle towers.',
    accent: 'red',
  },
  {
    id: 'circle-gems',
    title: 'Circle Gems Match-3',
    tagline: 'Swap glossy shaped gems for cascading combos.',
    accent: 'blue',
  },
  {
    id: 'plus-invaders',
    title: 'Plus Invaders',
    tagline: 'Retro arcade shooter with +1 plasma bolts & shields.',
    accent: 'red',
  },
];

interface LeaderboardEntry {
  userId: string;
  userName: string;
  userAvatar: string;
  bestScore: number;
}

export function GamesView() {
  const {
    user,
    privateProfile,
    publicUsers,
    gameScores,
    ensureSignedIn,
    authedPost,
    openComposer,
    refreshPublicFeed,
    showToast,
    showError,
  } = useGPlus();

  const [selectedGame, setSelectedGame] = useState<GameId>('plus-birds');
  const [soundOn, setSoundOn] = useState(true);
  const [boardScope, setBoardScope] = useState<'everyone' | 'circles'>('everyone');
  const [liveScore, setLiveScore] = useState(0);
  const [lastCompleted, setLastCompleted] = useState<{
    gameId: GameId;
    score: number;
    saved: boolean;
    saving: boolean;
    newBest: boolean;
  } | null>(null);
  const [challengeTarget, setChallengeTarget] = useState('');
  const [sendingChallenge, setSendingChallenge] = useState(false);

  const baseId = useId();
  const activeMeta = GAMES.find((g) => g.id === selectedGame) ?? GAMES[0];

  const handleToggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    arcadeAudio.enabled = next;
    if (next) arcadeAudio.playChime();
  };

  const GAME_SCORE_CAPS: Record<GameId, number> = useMemo(
    () => ({ 'plus-birds': 50_000, 'circle-gems': 100_000, 'plus-invaders': 100_000 }),
    []
  );

  const submitScoreToServer = useCallback(
    async (gameId: GameId, scoreVal: number) => {
      const cap = GAME_SCORE_CAPS[gameId] ?? 50_000;
      const cleanScore = Math.max(0, Math.min(cap, Math.round(scoreVal)));
      setLastCompleted({ gameId, score: cleanScore, saved: false, saving: true, newBest: false });
      if (!user) {
        setLastCompleted({ gameId, score: cleanScore, saved: false, saving: false, newBest: false });
        return;
      }
      try {
        const res = await authedPost<{ ok: boolean; newBest?: boolean; bestScore?: number }>(
          '/api/games/score',
          { gameId, score: cleanScore }
        );
        setLastCompleted({
          gameId,
          score: cleanScore,
          saved: true,
          saving: false,
          newBest: Boolean(res?.newBest),
        });
        showToast(
          res?.newBest
            ? `New personal best in ${activeMeta.title}: ${cleanScore.toLocaleString()} pts!`
            : `Score saved: ${cleanScore.toLocaleString()} pts.`
        );
        await refreshPublicFeed();
      } catch (err) {
        setLastCompleted({ gameId, score: cleanScore, saved: false, saving: false, newBest: false });
        showError(err instanceof Error ? err.message : 'Unable to save score right now.');
      }
    },
    [GAME_SCORE_CAPS, activeMeta.title, authedPost, refreshPublicFeed, showError, showToast, user]
  );

  const handleBirdsOver = useCallback(
    (finalScore: number) => {
      void submitScoreToServer('plus-birds', finalScore);
    },
    [submitScoreToServer]
  );
  const handleGemsOver = useCallback(
    (finalScore: number) => {
      void submitScoreToServer('circle-gems', finalScore);
    },
    [submitScoreToServer]
  );
  const handleInvadersOver = useCallback(
    (finalScore: number) => {
      void submitScoreToServer('plus-invaders', finalScore);
    },
    [submitScoreToServer]
  );

  const handleBirdsScore = useCallback((val: number) => {
    setLiveScore(val);
  }, []);
  const handleGemsScore = useCallback((val: number) => {
    setLiveScore(val);
  }, []);
  const handleInvadersScore = useCallback((val: number) => {
    setLiveScore(val);
  }, []);

  // Build Circle member UID set for "My Circles" leaderboard filter
  const circleMemberIds = useMemo(() => {
    const ids = new Set<string>();
    if (user) ids.add(user.uid);
    (privateProfile?.circles || []).forEach((c) => {
      (c.memberIds || []).forEach((m) => ids.add(m));
    });
    return ids;
  }, [privateProfile?.circles, user]);

  // Deduplicated highest score per player for active game
  const leaderboard = useMemo<LeaderboardEntry[]>(() => {
    const byPlayer = new Map<string, LeaderboardEntry>();
    const filtered: GameScore[] = gameScores.filter((gs) => {
      if (gs.gameId !== selectedGame) return false;
      if (boardScope === 'circles') return circleMemberIds.has(gs.userId);
      return true;
    });

    filtered.forEach((gs) => {
      const val = Number(gs.score) || 0;
      const prev = byPlayer.get(gs.userId);
      if (!prev || val > prev.bestScore) {
        byPlayer.set(gs.userId, {
          userId: gs.userId,
          userName: gs.userName || 'Player',
          userAvatar: gs.userAvatar || '',
          bestScore: val,
        });
      }
    });

    return Array.from(byPlayer.values())
      .sort((a, b) => b.bestScore - a.bestScore)
      .slice(0, 10);
  }, [boardScope, circleMemberIds, gameScores, selectedGame]);

  const myBestForSelected = useMemo(() => {
    if (!user) return 0;
    return gameScores
      .filter((s) => s.gameId === selectedGame && s.userId === user.uid)
      .reduce((max, s) => Math.max(max, Number(s.score) || 0), 0);
  }, [gameScores, selectedGame, user]);

  const shareScoreValue =
    (lastCompleted?.gameId === selectedGame ? lastCompleted.score : 0) ||
    Math.max(myBestForSelected, liveScore);

  const handleShareScore = () => {
    const scoreText =
      shareScoreValue > 0
        ? `Just scored ${shareScoreValue.toLocaleString()} points in **${activeMeta.title}** on Google+ Games! Can your Circles beat my high score? #GooglePlusGames`
        : `Playing **${activeMeta.title}** in the Google+ Games Arcade — drop in and beat the leaderboard! #GooglePlusGames`;
    openComposer({
      prefillText: scoreText,
      defaultVisibility: 'circles',
    });
  };

  const handleSendChallenge = async () => {
    if (!challengeTarget) return;
    const signed = await ensureSignedIn();
    if (!signed) return;
    setSendingChallenge(true);
    try {
      await authedPost('/api/games/challenge', {
        recipientId: challengeTarget,
        gameId: selectedGame,
      });
      showToast('Game challenge sent!');
      setChallengeTarget('');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to send challenge.');
    } finally {
      setSendingChallenge(false);
    }
  };

  const tabs: TabOption<GameId>[] = [
    {
      id: 'plus-birds',
      label: 'Plus-Birds Slingshot',
      icon: <Gamepad2 size={15} aria-hidden="true" />,
      accent: 'red',
    },
    {
      id: 'circle-gems',
      label: 'Circle Gems Match-3',
      icon: <Gem size={15} aria-hidden="true" />,
      accent: 'blue',
    },
    {
      id: 'plus-invaders',
      label: 'Plus Invaders',
      icon: <Crosshair size={15} aria-hidden="true" />,
      accent: 'red',
    },
  ];

  const getTabDomId = (id: GameId) => `${baseId}-game-tab-${id}`;

  const challengeableUsers = useMemo(
    () => publicUsers.filter((u) => !user || u.uid !== user.uid),
    [publicUsers, user]
  );

  return (
    <section>
      <div className="ha-games-hero">
        <div>
          <h1 id="main-heading" tabIndex={-1} className="gplus-main-heading" style={{ color: '#fff' }}>
            Google+ Games Arcade
          </h1>
          <p>
            Classic arcade favorites with synthesized sound effects, Circle leaderboards, and zero feed clutter.
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="gplus-btn"
            style={{ background: 'rgba(255,255,255,0.14)', borderColor: 'rgba(255,255,255,0.3)', color: '#fff' }}
            aria-pressed={soundOn}
            onClick={handleToggleSound}
          >
            {soundOn ? <Volume2 size={15} aria-hidden="true" /> : <VolumeX size={15} aria-hidden="true" />}
            Sound: {soundOn ? 'On' : 'Off'}
          </button>
          <button
            type="button"
            className="gplus-btn gplus-btn--primary"
            onClick={handleShareScore}
          >
            <Share2 size={15} aria-hidden="true" />
            Share High Score to Circle
          </button>
        </div>
      </div>

      <div style={{ marginBlockEnd: 14 }}>
        <FocusGroupTabs
          ariaLabel="Google+ Arcade Games"
          tabs={tabs}
          activeId={selectedGame}
          onSelect={(next) => {
            setSelectedGame(next);
            setLiveScore(0);
          }}
          getTabDomId={getTabDomId}
        />
      </div>

      <div className="ha-games-layout">
        <div>
          <div
            role="tabpanel"
            aria-labelledby={getTabDomId('plus-birds')}
            hidden={selectedGame !== 'plus-birds'}
            className="ha-tabpanel"
          >
            <PlusBirdsGame
              active={selectedGame === 'plus-birds'}
              onScoreChange={handleBirdsScore}
              onGameOver={handleBirdsOver}
            />
          </div>

          <div
            role="tabpanel"
            aria-labelledby={getTabDomId('circle-gems')}
            hidden={selectedGame !== 'circle-gems'}
            className="ha-tabpanel"
          >
            <CircleGemsGame
              active={selectedGame === 'circle-gems'}
              onScoreChange={handleGemsScore}
              onGameOver={handleGemsOver}
            />
          </div>

          <div
            role="tabpanel"
            aria-labelledby={getTabDomId('plus-invaders')}
            hidden={selectedGame !== 'plus-invaders'}
            className="ha-tabpanel"
          >
            <PlusInvadersGame
              active={selectedGame === 'plus-invaders'}
              onScoreChange={handleInvadersScore}
              onGameOver={handleInvadersOver}
            />
          </div>

          {lastCompleted && lastCompleted.gameId === selectedGame && (
            <div style={{ marginBlockStart: 12 }}>
              {lastCompleted.newBest ? (
                <div className="ha-best-banner" role="status">
                  <Sparkles size={18} aria-hidden="true" />
                  <span>
                    New personal best! {lastCompleted.score.toLocaleString()} pts saved to the arcade leaderboard.
                  </span>
                </div>
              ) : !user ? (
                <div className="ha-notice-bar">
                  <span>
                    Great run: <strong>{lastCompleted.score.toLocaleString()} pts</strong>! Sign in to record your score on the leaderboard.
                  </span>
                  <button
                    type="button"
                    className="gplus-btn gplus-btn--blue"
                    onClick={async () => {
                      const signed = await ensureSignedIn();
                      if (signed) void submitScoreToServer(lastCompleted.gameId, lastCompleted.score);
                    }}
                  >
                    Sign in to Save Score
                  </button>
                </div>
              ) : null}
            </div>
          )}
        </div>

        {/* High-Score Leaderboard Sidebar */}
        <aside className="ha-lb-card" aria-label={`${activeMeta.title} leaderboard`}>
          <div className="ha-lb-header">
            <h2 style={{ margin: 0, fontSize: '1.02rem', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Trophy size={18} color="var(--gplus-yellow)" aria-hidden="true" />
              Leaderboard
            </h2>
            <div className="ha-lb-toggle" role="group" aria-label="Leaderboard scope">
              <button
                type="button"
                className="ha-lb-toggle-btn"
                aria-pressed={boardScope === 'everyone'}
                onClick={() => setBoardScope('everyone')}
              >
                Everyone
              </button>
              <button
                type="button"
                className="ha-lb-toggle-btn"
                aria-pressed={boardScope === 'circles'}
                onClick={() => setBoardScope('circles')}
              >
                My Circles
              </button>
            </div>
          </div>

          <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
            Top scores for <strong>{activeMeta.title}</strong>
            {user && myBestForSelected > 0 && (
              <> · Your best: <strong>{myBestForSelected.toLocaleString()}</strong></>
            )}
          </div>

          {leaderboard.length === 0 ? (
            <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)', paddingBlock: 16, textAlign: 'center' }}>
              {boardScope === 'circles'
                ? 'No Circle high scores yet. Play a round or add friends to your Circles!'
                : 'No scores recorded yet. Set the first record!'}
            </div>
          ) : (
            <ol className="ha-lb-list">
              {leaderboard.map((entry, idx) => {
                const rank = idx + 1;
                const isMine = Boolean(user && entry.userId === user.uid);
                return (
                  <li key={entry.userId} className={`ha-lb-row${isMine ? ' ha-lb-row--mine' : ''}`}>
                    <span className={`ha-lb-rank${rank <= 3 ? ` ha-lb-rank--${rank}` : ''}`}>
                      {rank}
                    </span>
                    {entry.userAvatar ? (
                      <img src={entry.userAvatar} alt="" width={28} height={28} className="gplus-avatar gplus-avatar--sm" />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="gplus-avatar gplus-avatar--sm"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          background: getColorForId(entry.userId),
                          color: '#fff',
                          fontSize: '0.68rem',
                          fontWeight: 700,
                        }}
                      >
                        {getInitials(entry.userName)}
                      </span>
                    )}
                    <span style={{ fontSize: '0.86rem', fontWeight: isMine ? 700 : 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {entry.userName}
                      {isMine ? ' (You)' : ''}
                    </span>
                    <span className="ha-lb-score">{entry.bestScore.toLocaleString()}</span>
                  </li>
                );
              })}
            </ol>
          )}

          <button
            type="button"
            className="gplus-btn gplus-btn--primary"
            style={{ inlineSize: '100%' }}
            onClick={handleShareScore}
          >
            <Share2 size={15} aria-hidden="true" />
            Share Score to Circle
          </button>

          {challengeableUsers.length > 0 && (
            <div className="ha-challenge-box">
              <label htmlFor={`${baseId}-challenge`} className="gplus-label" style={{ fontSize: '0.8rem' }}>
                Challenge a friend
              </label>
              <div className="ha-challenge-row">
                <select
                  id={`${baseId}-challenge`}
                  className="gplus-select"
                  style={{ minBlockSize: 34, paddingBlock: 4, fontSize: '0.82rem' }}
                  value={challengeTarget}
                  onChange={(e) => setChallengeTarget(e.target.value)}
                >
                  <option value="">Pick someone...</option>
                  {challengeableUsers.slice(0, 20).map((u) => (
                    <option key={u.uid} value={u.uid}>
                      {u.displayName}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="gplus-btn gplus-btn--blue"
                  style={{ minBlockSize: 34, paddingInline: 10 }}
                  aria-label="Send game challenge"
                  disabled={!challengeTarget || sendingChallenge}
                  onClick={() => void handleSendChallenge()}
                >
                  <Send size={14} aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
