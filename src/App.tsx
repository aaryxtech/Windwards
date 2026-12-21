import { useCallback, useEffect, useRef, useState } from 'react';
import { Hand, Mic, Pause, Play, RotateCcw, Settings, Trophy, Volume2, VolumeX, X } from 'lucide-react';
import { LeaderboardModal } from './components/LeaderboardModal';
import { MedalBadge } from './components/MedalBadge';
import { SettingsModal } from './components/SettingsModal';
import { SplashScreen } from './components/SplashScreen';
import { TitleLockup } from './components/TitleLockup';
import { VoiceMeter, VoiceMeterHandle } from './components/VoiceMeter';
import { WindwardEngine } from './game/engine';
import {
  addLeaderboardEntry,
  getBestLocalPerCategory,
  getOrCreatePlayerId,
  LeaderboardEntry,
  loadLeaderboard,
  loadPlayerName,
  renameLocalLeaderboardEntries,
  renameSharedPlayer,
  savePlayerName,
  submitSharedScore,
} from './game/storage';
import { DifficultyMode, HudSnapshot } from './game/types';

const INITIAL_HUD: HudSnapshot = {
  phase: 'TITLE',
  score: 0,
  bestScore: 0,
  coins: 0,
  totalCoins: 0,
  streak: 0,
  isNewBest: false,
  isNightUi: false,
  mode: 'classic',
  controlMode: 'normal',
  muted: false,
  medal: 'none',
  horizonName: 'Morning Breeze',
};

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<WindwardEngine | null>(null);
  const voiceMeterRef = useRef<VoiceMeterHandle | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [scorePopKey, setScorePopKey] = useState(0);
  const [loadProgress, setLoadProgress] = useState(0.08);
  const [assetsReady, setAssetsReady] = useState(false);
  const [showSplash, setShowSplash] = useState(true);
  const [showModePicker, setShowModePicker] = useState(false);
  const [echoConnecting, setEchoConnecting] = useState(false);
  const [echoError, setEchoError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const [playerId] = useState<string>(() => getOrCreatePlayerId());
  const [playerName, setPlayerName] = useState<string>(() => loadPlayerName());
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>(() => loadLeaderboard());
  const [lastRankNote, setLastRankNote] = useState<string | null>(null);
  const playerIdRef = useRef<string>(playerId);
  const playerNameRef = useRef<string>(playerName);
  const recordedRunRef = useRef<boolean>(false);
  const prevScoreRef = useRef(0);

  useEffect(() => {
    playerNameRef.current = playerName;
  }, [playerName]);

  useEffect(() => {
    // Sync any existing local best scores once so they appear in shared rankings right away
    const localBests = getBestLocalPerCategory(playerIdRef.current);
    const activeName = playerNameRef.current || 'Pilot';
    for (const item of localBests) {
      void submitSharedScore({
        playerId: playerIdRef.current,
        name: item.name || activeName,
        score: item.score,
        coins: item.coins,
        mode: item.mode,
        controlMode: item.controlMode,
      });
    }
  }, []);

  const handleSplashDone = useCallback(() => {
    engineRef.current?.setSplashActive(false);
    setShowSplash(false);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new WindwardEngine(
      canvas,
      (snapshot) => {
        if (snapshot.score > prevScoreRef.current && snapshot.phase === 'PLAYING') {
          setScorePopKey((k) => k + 1);
        }
        prevScoreRef.current = snapshot.score;
        if (snapshot.phase === 'READY' || snapshot.phase === 'PLAYING' || snapshot.phase === 'TITLE') {
          recordedRunRef.current = false;
          setLastRankNote(null);
        } else if (snapshot.phase === 'GAME_OVER' && snapshot.score > 0 && !recordedRunRef.current) {
          recordedRunRef.current = true;
          const activeName = playerNameRef.current || 'Pilot';
          const updated = addLeaderboardEntry({
            playerId: playerIdRef.current,
            name: activeName,
            score: snapshot.score,
            coins: snapshot.coins,
            mode: snapshot.mode,
            controlMode: snapshot.controlMode,
          });
          setLeaderboard(updated);
          void submitSharedScore({
            playerId: playerIdRef.current,
            name: activeName,
            score: snapshot.score,
            coins: snapshot.coins,
            mode: snapshot.mode,
            controlMode: snapshot.controlMode,
          }).then((res) => {
            if (res && res.overallRank !== null && res.totalPlayers > 0) {
              setLastRankNote(`Rank #${res.overallRank} of ${res.totalPlayers}`);
            }
          });
        }
        setHud(snapshot);
      },
      (progress, ready) => {
        setLoadProgress(progress);
        if (ready) {
          setAssetsReady(true);
          engineRef.current?.setSplashActive(false);
        }
      }
    );
    engine.setVoiceSampleCallback((level, lifted) => {
      voiceMeterRef.current?.update(level, lifted);
    });
    engine.setModeSelectRequestCallback(() => {
      setEchoError(null);
      setShowModePicker(true);
    });
    engineRef.current = engine;
    return () => {
      engine.setVoiceSampleCallback(undefined);
      engine.setModeSelectRequestCallback(undefined);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handlePlay = () => {
    setEchoError(null);
    setShowModePicker(true);
  };
  const handleSelectNormal = () => {
    setShowModePicker(false);
    setEchoError(null);
    engineRef.current?.startNormalMode();
  };
  const handleSelectEcho = async () => {
    if (echoConnecting) return;
    setEchoError(null);
    setEchoConnecting(true);
    const engine = engineRef.current;
    if (!engine) {
      setEchoConnecting(false);
      return;
    }
    const res = await engine.startEchoMode();
    setEchoConnecting(false);
    if (res.ok) {
      setShowModePicker(false);
    } else if (res.reason === 'denied') {
      setEchoError('Microphone permission denied. Please allow mic access or choose Normal mode.');
    } else if (res.reason === 'unsupported') {
      setEchoError('No microphone detected on this device. Please choose Normal mode.');
    } else {
      setEchoError('Could not start microphone. Please try again or choose Normal mode.');
    }
  };
  const handleRestart = () => engineRef.current?.restartGame();
  const handleTitle = () => engineRef.current?.returnToTitle();
  const handlePauseToggle = () => engineRef.current?.togglePause();
  const handleMuteToggle = () => engineRef.current?.toggleMute();
  const handleModeSelect = (mode: DifficultyMode) => engineRef.current?.setMode(mode);
  const handleOpenSettings = () => {
    if (hud.phase === 'PLAYING' || hud.phase === 'READY') {
      engineRef.current?.togglePause();
    }
    setShowLeaderboard(false);
    setShowSettings(true);
  };
  const handleOpenLeaderboard = () => {
    if (hud.phase === 'PLAYING' || hud.phase === 'READY') {
      engineRef.current?.togglePause();
    }
    setShowSettings(false);
    setLeaderboard(loadLeaderboard());
    setShowLeaderboard(true);
  };
  const handleSaveName = (name: string) => {
    const saved = savePlayerName(name);
    setPlayerName(saved);
    playerNameRef.current = saved;
    const displayName = saved || 'Pilot';
    const updated = renameLocalLeaderboardEntries(playerIdRef.current, displayName);
    setLeaderboard(updated);
    void renameSharedPlayer(playerIdRef.current, displayName);
  };

  const hudInkClass = hud.isNightUi ? 'text-[#FFF9EE]' : 'text-[#183044]';
  const hudSubInkClass = hud.isNightUi ? 'text-[#FFF9EE]/82' : 'text-[#183044]/78';
  const iconBtnClass = hud.isNightUi
    ? 'bg-[#16293B]/62 text-[#FFF9EE] border-[#FFF9EE]/28 hover:bg-[#16293B]/80'
    : 'bg-[#FBF7F0]/78 text-[#183044] border-[#183044]/16 hover:bg-[#FBF7F0]';

  const isActiveRun = hud.phase === 'READY' || hud.phase === 'PLAYING' || hud.phase === 'PAUSED' || hud.phase === 'DYING';

  return (
    <div
      ref={mountRef}
      className="fixed inset-0 h-[100dvh] w-full overflow-hidden select-none"
    >
      {/* Isolated 60fps Canvas Viewport */}
      <canvas
        ref={canvasRef}
        className="block w-full h-full cursor-pointer touch-none"
        aria-label="Windwards game canvas"
      />

      {/* Perimeter Top Controls — No backdrop-filter over canvas */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between px-4 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-6 sm:pt-5">
        {/* Top-Left: Quiet unboxed stats during active play */}
        <div className="flex flex-col gap-0.5 min-w-[96px]">
          {isActiveRun && (
            <div
              className={`flex items-center gap-2 text-xs sm:text-sm font-semibold tabular-nums transition-colors duration-300 ${hudSubInkClass}`}
              style={{
                textShadow: hud.isNightUi
                  ? '0 1px 6px rgba(10, 20, 32, 0.55)'
                  : '0 1px 4px rgba(255, 250, 240, 0.65)',
              }}
            >
              <span>Best {hud.bestScore}</span>
              {hud.coins > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{hud.coins} {hud.coins === 1 ? 'Coin' : 'Coins'}</span>
                </>
              )}
              {hud.streak >= 2 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className={hud.isNightUi ? 'text-[#FFE28A]' : 'text-[#A65A0E]'}>
                    ×{hud.streak}
                  </span>
                </>
              )}
            </div>
          )}
        </div>

        {/* Top-Center: Large crisp display score integer */}
        {isActiveRun && hud.phase !== 'READY' && (
          <div
            key={scorePopKey}
            className="score-pop font-display text-5xl sm:text-6xl font-extrabold leading-none tabular-nums tracking-tight text-[#FFFBF2]"
            style={{
              WebkitTextStroke: '1.2px rgba(12, 26, 40, 0.45)',
              paintOrder: 'stroke fill',
              textShadow: '0 4px 18px rgba(8, 20, 34, 0.48), 0 1px 4px rgba(8, 20, 34, 0.35)',
            }}
            aria-live="polite"
          >
            {hud.score}
          </div>
        )}

        {/* Top-Right: Leaderboard, Settings, Speaker & Pause controls */}
        <div className="pointer-events-auto flex items-center justify-end gap-1.5 sm:gap-2 min-w-[96px]">
          <button
            type="button"
            onClick={handleOpenLeaderboard}
            aria-label="Open leaderboard"
            title="Leaderboard"
            className={`flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-full border transition-all duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D9643D] cursor-pointer ${iconBtnClass}`}
          >
            <Trophy className="h-[17px] w-[17px] sm:h-[18px] sm:w-[18px]" />
          </button>
          <button
            type="button"
            onClick={handleOpenSettings}
            aria-label="Open settings"
            title="Settings"
            className={`flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-full border transition-all duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D9643D] cursor-pointer ${iconBtnClass}`}
          >
            <Settings className="h-[17px] w-[17px] sm:h-[18px] sm:w-[18px]" />
          </button>
          <button
            type="button"
            onClick={handleMuteToggle}
            aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
            title={hud.muted ? 'Unmute (M)' : 'Mute (M)'}
            className={`flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-full border transition-all duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D9643D] cursor-pointer ${iconBtnClass}`}
          >
            {hud.muted ? <VolumeX className="h-[17px] w-[17px] sm:h-[18px] sm:w-[18px]" /> : <Volume2 className="h-[17px] w-[17px] sm:h-[18px] sm:w-[18px]" />}
          </button>
          {(hud.phase === 'PLAYING' || hud.phase === 'READY' || hud.phase === 'PAUSED') && (
            <button
              type="button"
              onClick={handlePauseToggle}
              aria-label={hud.phase === 'PAUSED' ? 'Resume game' : 'Pause game'}
              title={hud.phase === 'PAUSED' ? 'Resume (P)' : 'Pause (P)'}
              className={`flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-full border transition-all duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D9643D] cursor-pointer ${iconBtnClass}`}
            >
              {hud.phase === 'PAUSED' ? <Play className="h-[17px] w-[17px] sm:h-[18px] sm:w-[18px] translate-x-[1px]" /> : <Pause className="h-[17px] w-[17px] sm:h-[18px] sm:w-[18px]" />}
            </button>
          )}
        </div>
      </div>

      {/* TITLE SCREEN — Staged directly over live sunlit coastal autopilot world */}
      {hud.phase === 'TITLE' && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-between px-6 pt-[max(2.5rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:py-11">
          {/* Top spacer so Windwards stays visually balanced in true center */}
          <div className="h-4 sm:h-10 shrink-0" aria-hidden="true" />

          {/* Centered Title Lockup */}
          <div className="flex flex-1 min-h-0 flex-col items-center justify-center overlay-enter">
            <TitleLockup isLight={hud.isNightUi} />

            {/* Subtle unboxed best record when returning */}
            {hud.bestScore > 0 && (
              <p
                className={`mt-1.5 text-sm font-semibold tabular-nums tracking-tight ${hudSubInkClass}`}
                style={{
                  textShadow: hud.isNightUi
                    ? '0 1px 6px rgba(10, 20, 32, 0.5)'
                    : '0 1px 4px rgba(255, 250, 240, 0.72)',
                }}
              >
                Best {hud.bestScore}
                {hud.totalCoins > 0 ? ` · ${hud.totalCoins} Sun Coins` : ''}
              </p>
            )}
          </div>

          {/* Bottom Controls Group: Play CTA + Classic/Breeze selector */}
          <div className="pointer-events-auto shrink-0 flex flex-col items-center gap-2.5 sm:gap-3.5 pb-0.5 sm:pb-1">
            <button
              type="button"
              onClick={handlePlay}
              className="group relative inline-flex h-12 min-w-[168px] items-center justify-center gap-2.5 rounded-full bg-[#C95B3C] px-8 text-base font-bold text-[#FFFBF4] shadow-[0_6px_0_#8F3923,0_12px_24px_rgba(20,34,48,0.32)] transition-all duration-150 hover:bg-[#D46444] active:translate-y-[3px] active:shadow-[0_3px_0_#8F3923,0_6px_12px_rgba(20,34,48,0.24)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#FFF9EE] cursor-pointer whitespace-nowrap"
            >
              <Play className="h-4 w-4 fill-current transition-transform duration-150 group-hover:translate-x-[1px]" />
              <span>Play</span>
            </button>

            {/* Quiet typographic pace toggle (Classic / Breeze) over the sea */}
            <div
              className="flex items-center gap-6 text-[15px] sm:text-sm font-semibold"
              role="radiogroup"
              aria-label="Flight pace"
            >
              {(['classic', 'breeze'] as DifficultyMode[]).map((m) => {
                const active = hud.mode === m;
                return (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => handleModeSelect(m)}
                    className={`px-1 py-1 transition-all duration-150 cursor-pointer whitespace-nowrap border-b-2 ${
                      active
                        ? 'text-[#FFFBF2] border-[#FFE08A]'
                        : 'text-[#FFFBF2]/78 border-transparent hover:text-[#FFFBF2]'
                    }`}
                    style={{
                      textShadow: '0 2px 8px rgba(8, 22, 34, 0.78)',
                    }}
                  >
                    {m === 'classic' ? 'Classic' : 'Breeze'}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Live Voice Meter HUD in Echo Mode */}
      {isActiveRun && hud.controlMode === 'echo' && (
        <div className="pointer-events-none absolute left-4 bottom-[max(1rem,env(safe-area-inset-bottom))] sm:left-6 sm:bottom-6 z-10">
          <VoiceMeter
            ref={voiceMeterRef}
            isNightUi={hud.isNightUi}
          />
        </div>
      )}

      {/* Mode Selection Modal: Recommend Normal vs Echo (Voice Control) */}
      {hud.phase === 'TITLE' && showModePicker && (
        <div
          className="absolute inset-0 z-20 flex items-center justify-center bg-[#0F2233]/42 px-4"
          onClick={() => {
            if (!echoConnecting) {
              setShowModePicker(false);
              setEchoError(null);
            }
          }}
        >
          <div
            className="overlay-enter relative w-full max-w-[360px] rounded-2xl border border-[#DFD3C0] bg-[#FBF7F0] p-6 shadow-[0_24px_60px_rgba(12,26,40,0.34)]"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mode-picker-title"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => {
                if (!echoConnecting) {
                  setShowModePicker(false);
                  setEchoError(null);
                }
              }}
              aria-label="Close mode selector"
              className="absolute right-3.5 top-3.5 flex h-8 w-8 items-center justify-center rounded-full text-[#5A6C7C] transition-colors hover:bg-[#EDE4D5] hover:text-[#183044] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="text-center">
              <p className="text-xs font-semibold tracking-wide text-[#B55436]">
                Choose How You Fly
              </p>
              <h2 id="mode-picker-title" className="font-display mt-0.5 text-2xl sm:text-3xl font-extrabold text-[#183044]">
                Select Mode
              </h2>
            </div>

            <div className="mt-5 flex flex-col gap-3">
              {/* Option 1: Normal (Tap / Space) */}
              <button
                type="button"
                disabled={echoConnecting}
                onClick={handleSelectNormal}
                className="group flex w-full items-center gap-4 rounded-xl border border-[#DFD3C0] bg-[#FFFBF4] p-4 text-left shadow-[0_3px_0_#E3D6C3] transition-all duration-150 hover:border-[#C95B3C] hover:bg-white active:translate-y-[2px] active:shadow-[0_1px_0_#E3D6C3] disabled:opacity-60 cursor-pointer"
              >
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#C95B3C]/14 text-[#C95B3C] transition-transform duration-150 group-hover:scale-105">
                  <Hand className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-display text-lg font-bold text-[#183044]">Normal</div>
                  <p className="text-xs font-medium text-[#5A6C7C]">
                    Tap screen or press Space to fly
                  </p>
                </div>
                <Play className="h-4 w-4 shrink-0 fill-[#C95B3C] text-[#C95B3C] transition-transform duration-150 group-hover:translate-x-[2px]" />
              </button>

              {/* Option 2: Echo (Voice Control + Live Voice Meter) */}
              <button
                type="button"
                disabled={echoConnecting}
                onClick={handleSelectEcho}
                className="group flex w-full items-center gap-4 rounded-xl border border-[#B9D5DA] bg-[#F2FAFB] p-4 text-left shadow-[0_3px_0_#C8DFE3] transition-all duration-150 hover:border-[#2D7F94] hover:bg-white active:translate-y-[2px] active:shadow-[0_1px_0_#C8DFE3] disabled:opacity-70 cursor-pointer"
              >
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#2D7F94]/16 text-[#21697C] transition-transform duration-150 group-hover:scale-105">
                  <Mic className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-display text-lg font-bold text-[#183044]">
                    Echo {echoConnecting ? '…' : ''}
                  </div>
                  <p className="text-xs font-medium text-[#4A6875]">
                    {echoConnecting
                      ? 'Requesting microphone access…'
                      : 'Use your voice to move the bird'}
                  </p>
                </div>
                <Play className="h-4 w-4 shrink-0 fill-[#21697C] text-[#21697C] transition-transform duration-150 group-hover:translate-x-[2px]" />
              </button>
            </div>

            {echoError && (
              <p
                role="alert"
                className="mt-3.5 rounded-lg border border-[#E0A99B] bg-[#FDEEE9] px-3 py-2 text-center text-xs font-medium text-[#8F3923]"
              >
                {echoError}
              </p>
            )}
          </div>
        </div>
      )}

      {/* READY STATE — Calm hover waiting for first tap or voice */}
      {hud.phase === 'READY' && (
        <div className="pointer-events-none absolute inset-x-0 top-[21%] flex flex-col items-center px-4">
          <p
            className={`hint-float font-display text-2xl sm:text-3xl font-bold tracking-tight text-center ${hudInkClass}`}
            style={{
              textShadow: hud.isNightUi
                ? '0 2px 10px rgba(10, 20, 32, 0.6)'
                : '0 2px 10px rgba(255, 250, 240, 0.85)',
            }}
          >
            {hud.controlMode === 'echo' ? 'Speak or hum to fly' : 'Tap or press Space'}
          </p>
          <p
            className={`mt-1.5 text-xs sm:text-sm font-medium ${hudSubInkClass}`}
            style={{
              textShadow: hud.isNightUi
                ? '0 1px 6px rgba(10, 20, 32, 0.5)'
                : '0 1px 4px rgba(255, 250, 240, 0.72)',
            }}
          >
            {hud.controlMode === 'echo'
              ? 'Watch the voice meter · Louder lifts higher'
              : hud.mode === 'breeze'
                ? 'Breeze pace · Gentle glide'
                : 'Thread the arches · Gather Sun Coins'}
          </p>
        </div>
      )}

      {/* PAUSE MODAL */}
      {hud.phase === 'PAUSED' && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#0F2233]/35 px-4">
          <div
            className="overlay-enter w-full max-w-[300px] rounded-2xl border border-[#DFD3C0] bg-[#FBF7F0] p-6 text-center shadow-[0_24px_56px_rgba(12,26,40,0.3)]"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pause-title"
          >
            <h2 id="pause-title" className="font-display text-3xl font-bold text-[#183044]">
              Paused
            </h2>
            <p className="mt-1 text-xs font-medium text-[#5A6C7C] tabular-nums">
              Score {hud.score} · Best {hud.bestScore}
            </p>
            <div className="mt-6 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={handlePauseToggle}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#C95B3C] px-6 text-sm font-bold text-[#FFFBF4] shadow-[0_4px_0_#8F3923] transition-all duration-150 hover:bg-[#D46444] active:translate-y-[2px] active:shadow-[0_2px_0_#8F3923] cursor-pointer whitespace-nowrap"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>Resume</span>
              </button>
              <button
                type="button"
                onClick={handleRestart}
                className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-full border border-[#D4C6B1] bg-[#F4ECE0] px-6 text-sm font-semibold text-[#183044] transition-colors duration-150 hover:bg-[#ECE1D1] cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Restart</span>
              </button>
              <button
                type="button"
                onClick={handleTitle}
                className="mt-1 text-xs font-semibold text-[#5A6C7C] hover:text-[#183044] transition-colors py-1.5 cursor-pointer"
              >
                Back to Home
              </button>
            </div>
          </div>
        </div>
      )}

      {/* GAME OVER KEEPSAKE CARD */}
      {hud.phase === 'GAME_OVER' && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#0F2233]/32 px-4">
          <div
            className="overlay-enter w-full max-w-[340px] rounded-2xl border border-[#DFD3C0] bg-[#FBF7F0] p-6 sm:p-7 text-center shadow-[0_24px_60px_rgba(12,26,40,0.32)]"
            role="dialog"
            aria-modal="true"
            aria-labelledby="gameover-title"
          >
            <div className="flex flex-col items-center">
              <p className="text-xs font-semibold tracking-wide text-[#B55436]">
                {hud.isNewBest ? 'New Best Flight' : hud.horizonName}
              </p>
              <h2 id="gameover-title" className="font-display mt-0.5 text-3xl font-extrabold text-[#183044]">
                Flight Complete
              </h2>
            </div>

            {hud.medal !== 'none' && (
              <div className="mt-4 flex justify-center">
                <MedalBadge tier={hud.medal} />
              </div>
            )}

            {/* Clean tabular score breakdown separated by hairline rules */}
            <div className="mt-5 grid grid-cols-3 divide-x divide-[#E5DAC8] border-y border-[#E5DAC8] py-3.5">
              <div className="flex flex-col items-center px-2">
                <span className="text-[11px] font-semibold text-[#6A7B8B]">Score</span>
                <span className="font-display mt-0.5 text-2xl font-bold tabular-nums text-[#183044]">
                  {hud.score}
                </span>
              </div>
              <div className="flex flex-col items-center px-2">
                <span className="text-[11px] font-semibold text-[#6A7B8B]">Best</span>
                <span className="font-display mt-0.5 text-2xl font-bold tabular-nums text-[#C95B3C]">
                  {hud.bestScore}
                </span>
              </div>
              <div className="flex flex-col items-center px-2">
                <span className="text-[11px] font-semibold text-[#6A7B8B]">Coins</span>
                <span className="font-display mt-0.5 text-2xl font-bold tabular-nums text-[#9B6E18]">
                  {hud.coins}
                </span>
              </div>
            </div>

            <div className="mt-6 flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={handleRestart}
                className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#C95B3C] px-6 text-base font-bold text-[#FFFBF4] shadow-[0_5px_0_#8F3923,0_10px_20px_rgba(20,34,48,0.18)] transition-all duration-150 hover:bg-[#D46444] active:translate-y-[2px] active:shadow-[0_3px_0_#8F3923] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#C95B3C] cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="h-4 w-4" />
                <span>Play Again</span>
              </button>
              <button
                type="button"
                onClick={handleTitle}
                className="mt-1 text-xs font-semibold text-[#5A6C7C] hover:text-[#183044] transition-colors py-1.5 cursor-pointer"
              >
                Title Screen
              </button>
              {lastRankNote && (
                <p className="text-[11px] font-semibold text-[#C95B3C] tabular-nums">
                  {lastRankNote}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Settings Modal (Profile Name saved locally & synced to leaderboard) */}
      {showSettings && (
        <SettingsModal
          playerName={playerName}
          onSaveName={handleSaveName}
          onClose={() => setShowSettings(false)}
        />
      )}

      {/* Shared Highest-Score Leaderboard Modal (no Firebase required) */}
      {showLeaderboard && (
        <LeaderboardModal
          playerId={playerId}
          localEntries={leaderboard}
          onClose={() => setShowLeaderboard(false)}
        />
      )}

      {/* Sleek Typewriter Splash Intro — holds until all 4K scene assets finish decoding & baking */}
      {showSplash && (
        <SplashScreen
          progress={loadProgress}
          assetsReady={assetsReady}
          onDone={handleSplashDone}
        />
      )}
    </div>
  );
}
