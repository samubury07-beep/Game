import {
  CarConfig,
  CharacterSkin,
  GameMode,
  LeaderboardEntry,
  MatchSnapshot,
  PlayerInput,
  PlayerProfile,
  RoomState,
  RoomSummary,
  WorldId,
} from '../shared/types.ts';

const TOKEN_KEY = 'chained_chaos_token';

function getHttpBase(): string {
  const envUrl = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_SERVER_URL;
  if (envUrl) return envUrl.replace(/\/$/, '');
  return '';
}

function getWsUrl(): string {
  const base = getHttpBase();
  if (base) {
    return base.replace(/^http/i, 'ws') + '/ws';
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export function getStoredToken(): string {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setStoredToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearStoredToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

interface ApiFetchOptions extends RequestInit {
  timeoutMs?: number;
}

export class ApiNetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiNetworkError';
  }
}

export function isLocalNativeWithoutServer(): boolean {
  if (getHttpBase()) return false;
  if (typeof window === 'undefined') return false;
  const { protocol, hostname, port } = window.location;
  // Capacitor Android/iOS serves from https://localhost or capacitor://localhost without a port
  return (
    (protocol === 'capacitor:' || hostname === 'localhost') &&
    !port &&
    typeof (window as unknown as { Capacitor?: unknown }).Capacitor !== 'undefined'
  );
}

async function apiFetch<T>(path: string, opts: ApiFetchOptions = {}): Promise<T> {
  if (isLocalNativeWithoutServer()) {
    throw new ApiNetworkError('Server remoto non configurato per APK.');
  }

  const { timeoutMs = 8000, ...fetchOpts } = opts;
  const token = getStoredToken();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(`${getHttpBase()}${path}`, {
      ...fetchOpts,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(fetchOpts.headers || {}),
      },
    });
  } catch (err) {
    window.clearTimeout(timer);
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiNetworkError('Timeout connessione al server.');
    }
    throw new ApiNetworkError('Impossibile contattare il server.');
  }
  window.clearTimeout(timer);

  const rawText = await res.text();
  let data: Record<string, unknown> = {};
  if (rawText) {
    try {
      data = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      throw new ApiNetworkError('Risposta non valida dal server.');
    }
  }

  if (!res.ok) {
    throw new Error(
      typeof data.error === 'string' ? data.error : 'Errore di rete.',
    );
  }
  return data as T;
}

export const api = {
  createGuest: (username?: string, timeoutMs = 5000) =>
    apiFetch<{ profile: PlayerProfile; token: string }>('/api/auth/guest', {
      method: 'POST',
      body: JSON.stringify({ username }),
      timeoutMs,
    }),
  register: (username: string, password: string) =>
    apiFetch<{ profile: PlayerProfile; token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  login: (username: string, password: string) =>
    apiFetch<{ profile: PlayerProfile; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  getProfile: (timeoutMs = 5000) =>
    apiFetch<{ profile: PlayerProfile }>('/api/profile', { timeoutMs }),
  updateName: (username: string) =>
    apiFetch<{ profile: PlayerProfile }>('/api/profile/name', {
      method: 'PUT',
      body: JSON.stringify({ username }),
    }),
  updateSkin: (skin: CharacterSkin) =>
    apiFetch<{ profile: PlayerProfile }>('/api/profile/skin', {
      method: 'PUT',
      body: JSON.stringify({ skin }),
    }),
  updateCar: (car: CarConfig) =>
    apiFetch<{ profile: PlayerProfile }>('/api/profile/car', {
      method: 'PUT',
      body: JSON.stringify({ car }),
    }),
  unlockCosmetic: (itemId: string) =>
    apiFetch<{ profile: PlayerProfile }>('/api/profile/unlock', {
      method: 'POST',
      body: JSON.stringify({ itemId }),
    }),
  claimBattlePass: (tier: number) =>
    apiFetch<{
      profile: PlayerProfile;
      rewardType: 'coins' | 'mystery_skin';
      coinsGranted: number;
      unlockedSkinId?: string;
    }>('/api/battlepass/claim', {
      method: 'POST',
      body: JSON.stringify({ tier }),
    }),
  completeTraining: (worldId: WorldId, mode: GameMode, finishTimeMs: number | null, won?: boolean) =>
    apiFetch<{ profile: PlayerProfile; xpEarned: number; coinsEarned: number; won: boolean }>('/api/training/complete', {
      method: 'POST',
      body: JSON.stringify({ worldId, mode, finishTimeMs, won }),
    }),
  getLeaderboards: (worldId?: WorldId) =>
    apiFetch<{ entries: LeaderboardEntry[] }>(
      worldId ? `/api/leaderboards?worldId=${encodeURIComponent(worldId)}` : '/api/leaderboards',
    ),
  getPublicRooms: () => apiFetch<{ rooms: RoomSummary[] }>('/api/rooms'),
};

export interface SocketHandlers {
  onAuthed?: (playerId: string) => void;
  onRoomJoined?: (room: RoomState) => void;
  onRoomUpdate?: (room: RoomState) => void;
  onRoomLeft?: () => void;
  onMatchStarted?: (snapshot: MatchSnapshot) => void;
  onSnapshot?: (snapshot: MatchSnapshot) => void;
  onMatchRewards?: (data: { profile: PlayerProfile; won: boolean; xpEarned: number; coinsEarned: number }) => void;
  onError?: (message: string) => void;
  onConnectionChange?: (connected: boolean) => void;
}

export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private handlers: SocketHandlers = {};
  private reconnectTimer: number | null = null;
  private shouldReconnect = true;

  public connect(handlers: SocketHandlers): void {
    this.handlers = handlers;
    this.shouldReconnect = true;
    this.openSocket();
  }

  private openSocket(): void {
    if (isLocalNativeWithoutServer()) {
      this.handlers.onConnectionChange?.(false);
      return;
    }
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    let ws: WebSocket;
    try {
      ws = new WebSocket(getWsUrl());
    } catch {
      this.handlers.onConnectionChange?.(false);
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      this.handlers.onConnectionChange?.(true);
      const token = getStoredToken();
      if (token) {
        this.send({ type: 'auth', token });
      }
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        switch (msg.type) {
          case 'authed':
            this.handlers.onAuthed?.(msg.playerId);
            break;
          case 'room_joined':
            this.handlers.onRoomJoined?.(msg.room);
            break;
          case 'room_update':
            this.handlers.onRoomUpdate?.(msg.room);
            break;
          case 'room_left':
            this.handlers.onRoomLeft?.();
            break;
          case 'match_started':
            this.handlers.onMatchStarted?.(msg.snapshot);
            break;
          case 'snapshot':
            this.handlers.onSnapshot?.(msg.snapshot);
            break;
          case 'match_rewards':
            this.handlers.onMatchRewards?.(msg);
            break;
          case 'error':
            this.handlers.onError?.(msg.message);
            break;
        }
      } catch {
        // ignore
      }
    };

    ws.onclose = () => {
      this.handlers.onConnectionChange?.(false);
      if (this.shouldReconnect) {
        this.reconnectTimer = window.setTimeout(() => this.openSocket(), 2000);
      }
    };
  }

  public send(payload: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  public sendInput(input: PlayerInput): void {
    this.send({ type: 'input', input });
  }

  public disconnect(): void {
    this.shouldReconnect = false;
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    this.ws?.close();
    this.ws = null;
  }
}
