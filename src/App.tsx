import React, { useEffect, useRef, useState } from 'react';
import {
  Award,
  Coins,
  Compass,
  Download,
  Pencil,
  Play,
  RotateCw,
  Settings,
  Shirt,
  Smartphone,
  Trophy,
} from 'lucide-react';
import { BattlePassScreen } from './components/BattlePassScreen.tsx';
import { ControlLayoutEditor } from './components/ControlLayoutEditor.tsx';
import { CustomizeView } from './components/CustomizeView.tsx';
import { GameView } from './components/GameView.tsx';
import { LobbyPanorama3D } from './components/LobbyPanorama3D.tsx';
import { LobbyView } from './components/LobbyView.tsx';
import {
  PlayHubScreen,
  ProfileScreen,
  SettingsScreen,
} from './components/ModalsAndScreens.tsx';
import { soundEngine } from './game/audio.ts';
import { detectRecommendedQuality } from './game/qualityDetect.ts';
import { useLandscapeLock } from './hooks/useLandscapeLock.ts';
import { usePWAInstall } from './hooks/usePWAInstall.ts';
import {
  api,
  ApiNetworkError,
  getStoredToken,
  MultiplayerClient,
  setStoredToken,
} from './services/api.ts';
import {
  ANIMAL_CHARACTERS,
  BATTLE_PASS_TIERS,
  CAR_MODELS,
  CarConfig,
  CharacterSkin,
  ControlLayout,
  DEFAULT_CAR_CONFIG,
  DEFAULT_CONTROL_LAYOUT,
  DEFAULT_SKIN,
  DriveControlStyle,
  GameMode,
  getAnimalDef,
  getBattlePassPoints,
  GraphicsQuality,
  MatchSnapshot,
  normalizeCarConfig,
  PlayerProfile,
  RoomMode,
  RoomState,
  WorldId,
} from './shared/types.ts';

const CACHED_PROFILE_KEY = 'cc_cached_profile';

function loadCachedProfile(): PlayerProfile | null {
  try {
    const raw = localStorage.getItem(CACHED_PROFILE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PlayerProfile>;
    if (!parsed || typeof parsed.id !== 'string' || typeof parsed.username !== 'string') {
      return null;
    }
    const freeAnimals = ANIMAL_CHARACTERS.filter((c) => c.price === 0).map((c) => c.id);
    const freeCars = CAR_MODELS.filter((c) => c.price === 0).map((c) => c.id);
    const unlocked = Array.from(
      new Set([
        ...freeAnimals,
        ...freeCars,
        ...(Array.isArray(parsed.unlockedCosmetics) ? parsed.unlockedCosmetics : []),
      ]),
    );
    const skin = parsed.equippedSkin?.characterId
      ? {
          characterId: parsed.equippedSkin.characterId,
          bodyColor: getAnimalDef(parsed.equippedSkin.characterId).accentColor,
        }
      : { ...DEFAULT_SKIN };
    let coins = typeof parsed.coins === 'number' ? parsed.coins : 2000;
    try {
      if (localStorage.getItem('cc_test_coins_2000') !== '1') {
        if (coins < 2000) coins = 2000;
        localStorage.setItem('cc_test_coins_2000', '1');
      }
    } catch {
      if (coins < 2000) coins = 2000;
    }
    return {
      id: parsed.id,
      username: parsed.username,
      avatarColor: skin.bodyColor,
      level: typeof parsed.level === 'number' ? parsed.level : 1,
      xp: typeof parsed.xp === 'number' ? parsed.xp : 0,
      coins,
      wins: typeof parsed.wins === 'number' ? parsed.wins : 0,
      matchesPlayed: typeof parsed.matchesPlayed === 'number' ? parsed.matchesPlayed : 0,
      revives: typeof parsed.revives === 'number' ? parsed.revives : 0,
      bestTimes: parsed.bestTimes && typeof parsed.bestTimes === 'object' ? parsed.bestTimes : {},
      unlockedCosmetics: unlocked,
      claimedPassTiers: Array.isArray(parsed.claimedPassTiers) ? parsed.claimedPassTiers : [],
      equippedSkin: skin,
      equippedCar: normalizeCarConfig(parsed.equippedCar),
      isGuest: parsed.isGuest ?? true,
    };
  } catch {
    return null;
  }
}

function saveCachedProfile(p: PlayerProfile | null): void {
  if (!p) return;
  try {
    localStorage.setItem(CACHED_PROFILE_KEY, JSON.stringify(p));
  } catch {
    // ignore storage quota errors
  }
}

function createLocalGuestProfile(): PlayerProfile {
  const freeAnimals = ANIMAL_CHARACTERS.filter((c) => c.price === 0).map((c) => c.id);
  const freeCars = CAR_MODELS.filter((c) => c.price === 0).map((c) => c.id);
  const suffix = Math.floor(1000 + Math.random() * 9000);
  return {
    id: `local_${Date.now().toString(36)}_${suffix}`,
    username: `Pilota_${suffix}`,
    avatarColor: DEFAULT_SKIN.bodyColor,
    level: 1,
    xp: 0,
    coins: 2000,
    wins: 0,
    matchesPlayed: 0,
    revives: 0,
    bestTimes: {},
    unlockedCosmetics: [...freeAnimals, ...freeCars],
    claimedPassTiers: [],
    equippedSkin: { ...DEFAULT_SKIN },
    equippedCar: { ...DEFAULT_CAR_CONFIG },
    isGuest: true,
  };
}

class CanvasErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return <div className="absolute inset-0 game-backdrop" />;
    }
    return this.props.children;
  }
}

type Screen =
  | 'home'
  | 'play'
  | 'customize'
  | 'battlepass'
  | 'profile'
  | 'settings'
  | 'lobby'
  | 'playing';

function loadControlScale(): number {
  const raw = localStorage.getItem('cc_ctrl_scale');
  if (!raw) return 1.0;
  if (raw === 'small') return 0.85;
  if (raw === 'normal') return 1.0;
  if (raw === 'large') return 1.3;
  const parsed = Number(raw);
  if (Number.isFinite(parsed)) {
    return Math.min(1.6, Math.max(0.75, parsed));
  }
  return 1.0;
}

function loadControlLayout(): ControlLayout {
  try {
    const raw = localStorage.getItem('cc_ctrl_layout');
    if (!raw) return DEFAULT_CONTROL_LAYOUT;
    const parsed = JSON.parse(raw) as Partial<ControlLayout>;
    if (
      parsed?.joystick &&
      typeof parsed.joystick.x === 'number' &&
      typeof parsed.joystick.y === 'number' &&
      parsed?.grab &&
      typeof parsed.grab.x === 'number' &&
      typeof parsed.grab.y === 'number' &&
      parsed?.jump &&
      typeof parsed.jump.x === 'number' &&
      typeof parsed.jump.y === 'number'
    ) {
      return {
        joystick: parsed.joystick,
        grab: parsed.grab,
        jump: parsed.jump,
      };
    }
  } catch {
    // fallback
  }
  return DEFAULT_CONTROL_LAYOUT;
}

export default function App() {
  const [screen, setScreen] = useState<Screen>('home');
  const [profile, setProfile] = useState<PlayerProfile | null>(() => loadCachedProfile());
  const [loadingProfile, setLoadingProfile] = useState<boolean>(() => !loadCachedProfile());
  const [showSkipLoading, setShowSkipLoading] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);

  const [room, setRoom] = useState<RoomState | null>(null);
  const [matchInitialSnap, setMatchInitialSnap] = useState<MatchSnapshot | null>(null);
  const [matchLatestSnap, setMatchLatestSnap] = useState<MatchSnapshot | null>(null);
  const [trainingConfig, setTrainingConfig] = useState<{ worldId: WorldId; mode: GameMode } | null>(null);
  const [rewards, setRewards] = useState<{ won: boolean; xpEarned: number; coinsEarned: number } | null>(null);
  const [toast, setToast] = useState('');

  const [quality, setQuality] = useState<GraphicsQuality>(() => {
    const saved = localStorage.getItem('cc_quality');
    if (saved === 'low' || saved === 'medium' || saved === 'high') {
      return saved;
    }
    return detectRecommendedQuality();
  });
  const [driveControl, setDriveControl] = useState<DriveControlStyle>(
    () => (localStorage.getItem('cc_drive_ctrl') === 'arrows' ? 'arrows' : 'joystick'),
  );
  const [controlScale, setControlScale] = useState<number>(loadControlScale);
  const [controlLayout, setControlLayout] = useState<ControlLayout>(loadControlLayout);
  const [showControlEditor, setShowControlEditor] = useState(false);

  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const pwa = usePWAInstall();
  const landscape = useLandscapeLock();
  const mpRef = useRef<MultiplayerClient | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 3200);
  };

  useEffect(() => {
    const unlockAudio = () => {
      soundEngine.unlock();
    };
    window.addEventListener('pointerdown', unlockAudio, { passive: true });
    window.addEventListener('touchstart', unlockAudio, { passive: true });
    window.addEventListener('keydown', unlockAudio, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('touchstart', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
    };
  }, []);

  useEffect(() => {
    if (screen !== 'playing') {
      soundEngine.stopCarEngine();
      soundEngine.startMenuMusic();
    }
  }, [screen]);

  useEffect(() => {
    if (profile) saveCachedProfile(profile);
  }, [profile]);

  useEffect(() => {
    let active = true;

    const skipHintTimer = window.setTimeout(() => {
      if (active) setShowSkipLoading(true);
    }, 2000);

    const forceFallbackTimer = window.setTimeout(() => {
      if (!active) return;
      setProfile((cur) => {
        if (cur) return cur;
        const local = createLocalGuestProfile();
        saveCachedProfile(local);
        return local;
      });
      setLoadingProfile(false);
    }, 4500);

    const init = async () => {
      try {
        const token = getStoredToken();
        const cached = loadCachedProfile();
        if (token) {
          try {
            const res = await api.getProfile(4500);
            if (active) {
              setProfile(res.profile);
              saveCachedProfile(res.profile);
            }
            return;
          } catch (err) {
            if (err instanceof ApiNetworkError && cached) {
              if (active) setProfile(cached);
              return;
            }
            const g = await api.createGuest(cached?.username, 4500);
            setStoredToken(g.token);
            if (active) {
              setProfile(g.profile);
              saveCachedProfile(g.profile);
            }
            return;
          }
        } else {
          const g = await api.createGuest(cached?.username, 4500);
          setStoredToken(g.token);
          if (active) {
            setProfile(g.profile);
            saveCachedProfile(g.profile);
          }
          return;
        }
      } catch {
        if (!active) return;
        setProfile((cur) => {
          if (cur) return cur;
          const fallback = loadCachedProfile() || createLocalGuestProfile();
          saveCachedProfile(fallback);
          return fallback;
        });
      } finally {
        window.clearTimeout(forceFallbackTimer);
        window.clearTimeout(skipHintTimer);
        if (active) setLoadingProfile(false);
      }
    };

    init();
    return () => {
      active = false;
      window.clearTimeout(skipHintTimer);
      window.clearTimeout(forceFallbackTimer);
    };
  }, []);

  // If booted in local offline mode, upgrade silently to a real server session when connectivity returns
  useEffect(() => {
    if (!profile || !profile.id.startsWith('local_')) return;
    let cancelled = false;

    const trySyncOnline = async () => {
      try {
        const g = await api.createGuest(profile.username, 4500);
        if (cancelled) return;
        setStoredToken(g.token);
        let synced = g.profile;
        if (profile.equippedSkin) {
          try {
            const r = await api.updateSkin(profile.equippedSkin);
            synced = r.profile;
          } catch {
            // ignore
          }
        }
        if (profile.equippedCar) {
          try {
            const r = await api.updateCar(profile.equippedCar);
            synced = r.profile;
          } catch {
            // ignore
          }
        }
        if (!cancelled) {
          setProfile(synced);
          saveCachedProfile(synced);
        }
      } catch {
        // stay in local offline mode until server is reachable
      }
    };

    const onOnline = () => {
      trySyncOnline();
    };
    window.addEventListener('online', onOnline);
    return () => {
      cancelled = true;
      window.removeEventListener('online', onOnline);
    };
  }, [profile?.id]);

  useEffect(() => {
    if (!profile || profile.id.startsWith('local_') || !getStoredToken()) return;
    const client = new MultiplayerClient();
    mpRef.current = client;

    client.connect({
      onConnectionChange: (conn) => setWsConnected(conn),
      onAuthed: () => {
        const params = new URLSearchParams(window.location.search);
        const inviteCode = params.get('room');
        if (inviteCode) {
          window.history.replaceState({}, '', window.location.pathname);
          client.send({ type: 'join_code', code: inviteCode.toUpperCase() });
        }
      },
      onRoomJoined: (r) => {
        setRoom(r);
        setRewards(null);
        if (r.status === 'lobby') setScreen('lobby');
      },
      onRoomUpdate: (r) => {
        setRoom(r);
        if (r.status === 'lobby') {
          setMatchInitialSnap(null);
          setMatchLatestSnap(null);
          setScreen('lobby');
        }
      },
      onRoomLeft: () => {
        setRoom(null);
        setMatchInitialSnap(null);
        setMatchLatestSnap(null);
        setScreen('home');
      },
      onMatchStarted: (snap) => {
        setRewards(null);
        setMatchInitialSnap(snap);
        setMatchLatestSnap(snap);
        setScreen('playing');
      },
      onSnapshot: (snap) => {
        setMatchLatestSnap(snap);
      },
      onMatchRewards: (data) => {
        setProfile(data.profile);
        setRewards({ won: data.won, xpEarned: data.xpEarned, coinsEarned: data.coinsEarned });
      },
      onError: (msg) => showToast(msg),
    });

    return () => {
      client.disconnect();
      mpRef.current = null;
    };
  }, [profile?.id]);

  const syncServerSessionProfile = () => {
    const token = getStoredToken();
    if (token) {
      mpRef.current?.send({ type: 'refresh_profile', token });
    }
  };

  const handleUpdateSkin = async (skin: CharacterSkin) => {
    if (profile?.id.startsWith('local_')) {
      const def = getAnimalDef(skin.characterId);
      const next: PlayerProfile = {
        ...profile,
        avatarColor: def.accentColor,
        equippedSkin: { characterId: def.id, bodyColor: def.accentColor },
      };
      setProfile(next);
      return;
    }
    try {
      const res = await api.updateSkin(skin);
      setProfile(res.profile);
      syncServerSessionProfile();
    } catch (err) {
      if (err instanceof ApiNetworkError && profile) {
        const def = getAnimalDef(skin.characterId);
        setProfile({
          ...profile,
          avatarColor: def.accentColor,
          equippedSkin: { characterId: def.id, bodyColor: def.accentColor },
        });
        return;
      }
      throw err;
    }
  };

  const handleUpdateCar = async (car: CarConfig) => {
    if (profile?.id.startsWith('local_')) {
      setProfile({ ...profile, equippedCar: normalizeCarConfig(car) });
      return;
    }
    try {
      const res = await api.updateCar(car);
      setProfile(res.profile);
      syncServerSessionProfile();
    } catch (err) {
      if (err instanceof ApiNetworkError && profile) {
        setProfile({ ...profile, equippedCar: normalizeCarConfig(car) });
        return;
      }
      throw err;
    }
  };

  const handleUnlockItem = async (itemId: string) => {
    const unlockLocally = () => {
      if (!profile) return;
      const carDef = CAR_MODELS.find((c) => c.id === itemId);
      const animalDef = ANIMAL_CHARACTERS.find((a) => a.id === itemId);
      const price = carDef?.price ?? animalDef?.price ?? 0;
      if (profile.unlockedCosmetics.includes(itemId)) return;
      if (profile.coins < price) {
        throw new Error('Monete insufficienti.');
      }
      setProfile({
        ...profile,
        coins: profile.coins - price,
        unlockedCosmetics: [...profile.unlockedCosmetics, itemId],
      });
    };

    if (profile?.id.startsWith('local_')) {
      unlockLocally();
      return;
    }
    try {
      const res = await api.unlockCosmetic(itemId);
      setProfile(res.profile);
    } catch (err) {
      if (err instanceof ApiNetworkError) {
        unlockLocally();
        return;
      }
      throw err;
    }
  };

  const handleCreateRoom = (mode: RoomMode, worldId: WorldId, isPublic: boolean) => {
    soundEngine.unlock();
    mpRef.current?.send({
      type: 'create_room',
      mode,
      worldId,
      isPublic,
      ropeLength: 7.5,
    });
  };

  const handleJoinCode = (code: string) => {
    soundEngine.unlock();
    mpRef.current?.send({ type: 'join_code', code: code.toUpperCase() });
  };

  const handleStartTraining = (worldId: WorldId = 'circuit', mode: GameMode = 'carchaos') => {
    soundEngine.unlock();
    setRewards(null);
    setTrainingConfig({ worldId, mode });
    setScreen('playing');
  };

  const handleTrainingFinish = async (
    worldId: WorldId,
    mode: GameMode,
    finishTimeMs: number,
    won: boolean,
  ) => {
    const applyOfflineReward = () => {
      if (!profile) return;
      const xpEarned = won ? 35 : 15;
      const coinsEarned = won ? 40 : 15;
      const nextXp = profile.xp + xpEarned;
      const nextLevel = 1 + Math.floor(nextXp / 100);
      setProfile({
        ...profile,
        xp: nextXp,
        level: nextLevel,
        coins: profile.coins + coinsEarned,
        wins: profile.wins + (won ? 1 : 0),
        matchesPlayed: profile.matchesPlayed + 1,
      });
      setRewards({ won, xpEarned, coinsEarned });
    };

    if (profile?.id.startsWith('local_')) {
      applyOfflineReward();
      return;
    }

    try {
      const res = await api.completeTraining(worldId, mode, finishTimeMs, won);
      setProfile(res.profile);
      setRewards({
        won: res.won,
        xpEarned: res.xpEarned,
        coinsEarned: res.coinsEarned,
      });
    } catch {
      applyOfflineReward();
    }
  };

  const handleScaleChange = (next: number) => {
    const clamped = Math.min(1.6, Math.max(0.75, next));
    setControlScale(clamped);
    localStorage.setItem('cc_ctrl_scale', String(clamped));
  };

  const handleDriveControlChange = (next: DriveControlStyle) => {
    setDriveControl(next);
    localStorage.setItem('cc_drive_ctrl', next);
  };

  const handleSaveLayout = (next: ControlLayout) => {
    setControlLayout(next);
    localStorage.setItem('cc_ctrl_layout', JSON.stringify(next));
    setShowControlEditor(false);
    showToast('Posizione comandi salvata!');
  };

  if (loadingProfile || !profile) {
    return (
      <div className="w-full h-full game-backdrop flex flex-col items-center justify-center text-white gap-3 px-6 text-center">
        <div className="w-16 h-16 game-btn game-btn-yellow rounded-2xl flex items-center justify-center animate-bounce">
          <Play className="w-8 h-8 fill-current" />
        </div>
        <p className="font-display text-lg font-extrabold uppercase tracking-wide text-stroke-sm">
          Caricamento...
        </p>
        {showSkipLoading && (
          <button
            type="button"
            onClick={() => {
              const local = loadCachedProfile() || createLocalGuestProfile();
              saveCachedProfile(local);
              setProfile(local);
              setLoadingProfile(false);
            }}
            className="mt-2 game-btn game-btn-cyan rounded-xl px-4 py-2 font-display text-xs font-extrabold uppercase tracking-wide text-stroke-sm"
          >
            Avvia subito
          </button>
        )}
      </div>
    );
  }

  const equippedAnimal = getAnimalDef(profile.equippedSkin?.characterId);
  const passPoints = getBattlePassPoints(profile);
  const claimedSet = new Set(profile.claimedPassTiers || []);
  const claimableCount = BATTLE_PASS_TIERS.filter(
    (t) => passPoints >= t.pointsRequired && !claimedSet.has(t.tier),
  ).length;
  const nextTier =
    BATTLE_PASS_TIERS.find((t) => passPoints < t.pointsRequired) ||
    BATTLE_PASS_TIERS[BATTLE_PASS_TIERS.length - 1];
  const passPct = Math.min(
    100,
    Math.round((passPoints / Math.max(1, nextTier.pointsRequired)) * 100),
  );

  return (
    <div className="w-full h-full relative overflow-hidden bg-[#0B2268] text-white">
      {toast && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-50 px-4 py-1.5 rounded-xl game-btn game-btn-yellow font-display font-extrabold text-xs text-stroke-sm whitespace-nowrap">
          {toast}
        </div>
      )}

      {screen === 'customize' && (
        <CustomizeView
          profile={profile}
          onUpdateSkin={handleUpdateSkin}
          onUpdateCar={handleUpdateCar}
          onUnlockItem={handleUnlockItem}
          onBack={() => setScreen('home')}
        />
      )}

      {screen === 'battlepass' && (
        <BattlePassScreen
          profile={profile}
          onProfileChange={(p) => setProfile(p)}
          onEquipSkin={async (characterId) => {
            const def = getAnimalDef(characterId);
            await handleUpdateSkin({ characterId: def.id, bodyColor: def.accentColor });
          }}
          onBack={() => setScreen('home')}
        />
      )}

      {screen === 'play' && (
        <PlayHubScreen
          wsConnected={wsConnected}
          profile={profile}
          onUpdateCar={handleUpdateCar}
          onUpdateSkin={handleUpdateSkin}
          onUnlockItem={handleUnlockItem}
          onStartCarChaosSolo={() => handleStartTraining('circuit', 'carchaos')}
          onCreateRoom={handleCreateRoom}
          onJoinCode={handleJoinCode}
          onBack={() => setScreen('home')}
        />
      )}

      {screen === 'profile' && (
        <ProfileScreen
          profile={profile}
          onProfileChange={(p, newToken) => {
            if (newToken) setStoredToken(newToken);
            setProfile(p);
            syncServerSessionProfile();
          }}
          onBack={() => setScreen('home')}
        />
      )}

      {screen === 'settings' && (
        <SettingsScreen
          quality={quality}
          controlScale={controlScale}
          driveControl={driveControl}
          onQualityChange={(q) => {
            setQuality(q);
            localStorage.setItem('cc_quality', q);
          }}
          onControlScaleChange={handleScaleChange}
          onDriveControlChange={handleDriveControlChange}
          onOpenControlEditor={() => setShowControlEditor(true)}
          onBack={() => setScreen('home')}
        />
      )}

      {screen === 'lobby' && room && (
        <LobbyView
          room={room}
          localPlayerId={profile.id}
          profileCar={profile.equippedCar}
          profileSkin={profile.equippedSkin}
          coins={profile.coins}
          unlockedCosmetics={profile.unlockedCosmetics}
          onUpdateCar={handleUpdateCar}
          onUpdateSkin={handleUpdateSkin}
          onUnlockItem={handleUnlockItem}
          onSelectTeam={(teamId) => mpRef.current?.send({ type: 'select_team', teamId })}
          onUpdateConfig={(patch) => mpRef.current?.send({ type: 'update_room_config', ...patch })}
          onToggleReady={() => mpRef.current?.send({ type: 'toggle_ready' })}
          onStartMatch={() => mpRef.current?.send({ type: 'start_match' })}
          onLeave={() => mpRef.current?.send({ type: 'leave_room' })}
        />
      )}

      {screen === 'playing' && (trainingConfig || matchInitialSnap) && (
        <GameView
          mode={trainingConfig ? trainingConfig.mode : matchInitialSnap!.mode}
          worldId={trainingConfig ? trainingConfig.worldId : matchInitialSnap!.worldId}
          localPlayerId={profile.id}
          username={profile.username}
          skin={profile.equippedSkin}
          carConfig={profile.equippedCar}
          quality={quality}
          controlScale={controlScale}
          controlLayout={controlLayout}
          driveControl={driveControl}
          initialSnapshot={matchInitialSnap}
          latestSnapshot={matchLatestSnap}
          isHost={room?.hostId === profile.id}
          rewards={rewards}
          onQualityChange={(q) => {
            setQuality(q);
            localStorage.setItem('cc_quality', q);
          }}
          onControlScaleChange={handleScaleChange}
          onDriveControlChange={handleDriveControlChange}
          onOpenControlEditor={() => setShowControlEditor(true)}
          onSendInput={(inp) => mpRef.current?.sendInput(inp)}
          onTrainingFinish={handleTrainingFinish}
          onReturnLobby={() => mpRef.current?.send({ type: 'return_lobby' })}
          onExitToMenu={() => {
            soundEngine.stopCarEngine();
            soundEngine.startMenuMusic();
            if (room) mpRef.current?.send({ type: 'leave_room' });
            setTrainingConfig(null);
            setMatchInitialSnap(null);
            setMatchLatestSnap(null);
            setScreen('home');
          }}
        />
      )}

      {screen === 'home' && (
        <div className="relative w-full h-full overflow-hidden">
          {/* Interactive Car + Seated Driver Sunset 3D Stage */}
          <CanvasErrorBoundary>
            <LobbyPanorama3D
              skin={profile.equippedSkin}
              carConfig={profile.equippedCar}
              quality={quality}
            />
          </CanvasErrorBoundary>

          {/* Clean Adaptive Mobile HUD Overlay */}
          <div className="pointer-events-none relative z-10 w-full h-full flex flex-col justify-between px-safe pt-safe pb-safe">
            {/* Floating Top Icons Only (NO background bar strip, NO title) */}
            <div className="px-2 sm:px-5 pt-0.5 sm:pt-1 flex items-center justify-between gap-1.5 sm:gap-2">
              {/* Top-Left Floating Profile Badge */}
              <button
                type="button"
                onClick={() => setScreen('profile')}
                className="pointer-events-auto flex items-center gap-1.5 sm:gap-2 bg-[#06133A]/90 border-2 border-[#38BDF8]/80 rounded-xl px-2 py-1 shadow-[0_3px_0_#07153D] active:translate-y-0.5 transition-transform min-w-0 max-w-[48vw]"
              >
                <div
                  className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg border-2 border-[#07153D] flex items-center justify-center font-display text-[11px] font-extrabold text-white text-stroke-sm shrink-0"
                  style={{ backgroundColor: equippedAnimal.accentColor }}
                >
                  {equippedAnimal.name.slice(0, 2).toUpperCase()}
                </div>

                <div className="text-left leading-none min-w-0">
                  <div className="flex items-center gap-1">
                    <span className="font-display text-xs sm:text-sm font-extrabold truncate max-w-[88px] sm:max-w-[140px] text-stroke-sm">
                      {profile.username}
                    </span>
                    <Pencil className="w-3 h-3 text-sky-300 shrink-0" />
                  </div>
                  <div className="flex items-center gap-1.5 mt-0.5 text-[10px] font-mono-num font-extrabold text-amber-300">
                    <span>Lv.{profile.level}</span>
                    <span className="text-sky-300/70">·</span>
                    <span className="text-sky-100 truncate">
                      {equippedAnimal.name.split(' ')[0]}
                    </span>
                  </div>
                </div>
              </button>

              {/* Top-Right Floating Coins, Wins & Backgroundless Settings Icon */}
              <div className="pointer-events-auto flex items-center gap-1.5 sm:gap-2.5 shrink-0">
                <div className="game-badge-dark rounded-full px-2 sm:px-3 py-1 flex items-center gap-1 sm:gap-1.5">
                  <Coins className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-400 shrink-0" />
                  <span className="font-mono-num text-xs sm:text-sm font-extrabold">
                    {profile.coins}
                  </span>
                </div>

                <div className="game-badge-dark rounded-full px-2.5 sm:px-3 py-1 hidden min-[400px]:flex items-center gap-1.5">
                  <Trophy className="w-4 h-4 text-yellow-300 shrink-0" />
                  <span className="font-mono-num text-xs sm:text-sm font-extrabold">
                    {profile.wins}
                  </span>
                </div>

                {!pwa.isInstalled && pwa.isInstallable && (
                  <button
                    type="button"
                    onClick={() => pwa.install()}
                    className="game-btn game-btn-green w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center"
                    aria-label="Installa App"
                  >
                    <Download className="w-4 h-4 stroke-[2.8]" />
                  </button>
                )}

                {!pwa.isInstalled && pwa.isIOS && (
                  <button
                    type="button"
                    onClick={() => setShowIOSGuide(true)}
                    className="game-btn game-btn-cyan px-2 h-8 sm:h-9 rounded-xl font-display text-xs font-extrabold text-stroke-sm"
                  >
                    iOS
                  </button>
                )}

                {/* Pure Settings Gear Icon (No Background Box) */}
                <button
                  type="button"
                  onClick={() => setScreen('settings')}
                  className="w-9 h-9 sm:w-10 sm:h-10 bg-transparent border-0 shadow-none flex items-center justify-center active:scale-90 transition-transform"
                  aria-label="Impostazioni"
                >
                  <Settings className="w-6 h-6 sm:w-7 sm:h-7 text-white drop-shadow-[0_2px_2px_rgba(7,21,61,0.95)] stroke-[2.5]" />
                </button>
              </div>
            </div>

            {/* Bottom Corners: Left (Armadietto above Battle Pass) & Right (Gara Solo above GIOCA) */}
            <div className="px-2 sm:px-5 pb-1.5 sm:pb-3 compact-h:pb-1 flex items-end justify-between gap-1.5 sm:gap-4">
              {/* Bottom-Left Stack: Armadietto above Battle Pass */}
              <div className="pointer-events-auto flex flex-col items-start gap-1.5 sm:gap-3 compact-h:gap-1.5 min-w-0 max-w-[49vw]">
                {/* Armadietto Button */}
                <button
                  type="button"
                  onClick={() => setScreen('customize')}
                  className="relative game-btn game-btn-cyan rounded-xl px-2 min-[380px]:px-2.5 sm:px-4 py-1.5 sm:py-2 compact-h:py-1.5 flex items-center gap-1 sm:gap-2"
                >
                  <Shirt className="w-4 h-4 sm:w-5 sm:h-5 text-white drop-shadow-[0_2px_0_#07153D] shrink-0 stroke-[2.4]" />
                  <span className="font-display text-[11px] sm:text-sm font-extrabold uppercase tracking-wide text-stroke-sm whitespace-nowrap">
                    Armadietto
                  </span>
                  <span className="px-1.5 py-0.5 rounded-md bg-amber-300 border border-[#07153D] text-[9px] sm:text-[10px] font-mono-num font-extrabold text-[#07153D] leading-none">
                    {profile.unlockedCosmetics.length}/{ANIMAL_CHARACTERS.length + CAR_MODELS.length}
                  </span>
                </button>

                {/* Battle Pass Widget */}
                <button
                  type="button"
                  onClick={() => setScreen('battlepass')}
                  className="relative game-panel rounded-2xl px-2 min-[380px]:px-2.5 sm:px-3 py-1.5 sm:py-2 w-[clamp(134px,42vw,210px)] text-left active:scale-[0.98] transition-transform"
                >
                  {claimableCount > 0 && (
                    <span className="absolute -top-2 -right-2 px-1.5 py-0.5 rounded-full bg-emerald-400 border-2 border-[#07153D] font-mono-num text-[10px] font-extrabold text-[#07153D] shadow-[0_2px_0_#07153D]">
                      {claimableCount}!
                    </span>
                  )}

                  <div className="flex items-center justify-between gap-1.5">
                    <span className="flex items-center gap-1 font-display text-[11px] sm:text-sm font-extrabold uppercase text-sky-200 text-stroke-sm whitespace-nowrap">
                      <Award className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-300 shrink-0" />
                      Battle Pass
                    </span>
                    <span className="font-mono-num text-[10px] sm:text-xs font-extrabold text-white">
                      {passPoints}/{nextTier.pointsRequired}
                    </span>
                  </div>

                  <div className="mt-1 sm:mt-1.5 h-2 sm:h-2.5 w-full rounded-full bg-[#06133A] border border-[#07153D] overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-sky-400 to-amber-300 rounded-full transition-all duration-300"
                      style={{ width: `${Math.max(8, passPct)}%` }}
                    />
                  </div>
                </button>
              </div>

              {/* Bottom-Right Stack: Gara Solo above GIOCA */}
              <div className="pointer-events-auto flex flex-col items-end gap-1.5 sm:gap-3 compact-h:gap-1.5 shrink-0">
                {/* Solo Car Chaos Race vs CPU */}
                <button
                  type="button"
                  onClick={() => handleStartTraining('circuit', 'carchaos')}
                  className="game-btn game-btn-blue rounded-xl px-2.5 sm:px-4 py-1.5 sm:py-2 compact-h:py-1.5 flex items-center gap-1.5 sm:gap-2"
                >
                  <Compass className="w-4 h-4 sm:w-5 sm:h-5 text-white drop-shadow-[0_2px_0_#1c0d06] shrink-0 stroke-[2.4]" />
                  <span className="font-display text-[11px] sm:text-sm font-extrabold uppercase tracking-wide text-stroke-sm whitespace-nowrap">
                    Gara Solo
                  </span>
                </button>

                {/* Hero GIOCA Button */}
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.unlock();
                    setScreen('play');
                  }}
                  className="game-btn game-btn-yellow rounded-2xl px-[clamp(1.2rem,5vw,2.85rem)] py-2 sm:py-3 compact-h:py-1.5 font-display text-[clamp(1.15rem,4.5vw,1.85rem)] compact-h:text-lg font-extrabold uppercase tracking-wider text-stroke-md flex items-center justify-center shrink-0"
                >
                  <span>GIOCA</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Drag-and-Drop Touch Control Layout Editor */}
      {showControlEditor && (
        <ControlLayoutEditor
          layout={controlLayout}
          scale={controlScale}
          driveControl={driveControl}
          onChangeScale={handleScaleChange}
          onSave={handleSaveLayout}
          onClose={() => setShowControlEditor(false)}
        />
      )}

      {/* iOS Safari Install Guide */}
      {showIOSGuide && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-[360px] game-panel rounded-2xl overflow-hidden">
            <div className="game-panel-header px-4 py-2.5 text-center">
              <h3 className="font-display text-lg font-extrabold uppercase text-stroke-sm">
                Installa su iOS
              </h3>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-sm font-bold text-white leading-relaxed">
                1. Tocca <strong>Condividi</strong> in Safari.
                <br />
                2. Tocca <strong>Aggiungi alla schermata Home</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="game-btn game-btn-yellow w-full py-2.5 rounded-xl font-display font-extrabold text-sm uppercase text-stroke-sm"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Mobile Landscape Default Prompt when opened in portrait */}
      {landscape.shouldPromptRotate && (
        <div className="fixed inset-0 z-[120] game-backdrop flex flex-col items-center justify-center p-6 text-center">
          <div className="w-full max-w-[340px] game-panel rounded-2xl overflow-hidden">
            <div className="game-panel-header px-4 py-2.5 flex items-center justify-center gap-2">
              <RotateCw className="w-4 h-4 text-amber-300" />
              <h3 className="font-display text-base font-extrabold uppercase tracking-wide text-stroke-sm">
                Schermo Orizzontale
              </h3>
            </div>
            <div className="p-5 flex flex-col items-center gap-3.5">
              <div className="w-16 h-16 rounded-2xl bg-[#06133A] border-2 border-[#38BDF8]/60 flex items-center justify-center shadow-[0_3px_0_#07153D]">
                <Smartphone className="w-9 h-9 text-amber-300 rotate-90 transition-transform" />
              </div>
              <p className="text-sm font-bold text-sky-100 leading-snug">
                Ruota il dispositivo in orizzontale per visualizzare correttamente piste, comandi e garage.
              </p>
              {landscape.canLockFullscreen && (
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.unlock();
                    void landscape.enterLandscapeMode();
                  }}
                  className="game-btn game-btn-yellow w-full py-2.5 px-4 rounded-xl font-display font-extrabold text-sm uppercase tracking-wide text-stroke-sm flex items-center justify-center gap-2"
                >
                  <RotateCw className="w-4 h-4 stroke-[2.8]" />
                  <span>Attiva Orizzontale</span>
                </button>
              )}
              <button
                type="button"
                onClick={landscape.dismiss}
                className="text-xs font-extrabold uppercase tracking-wide text-sky-300/80 hover:text-white py-1"
              >
                Continua comunque
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
