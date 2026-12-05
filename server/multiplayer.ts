import http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { CarChaosWorld } from '../src/shared/carChaosSim.ts';
import { HideSeekWorld } from '../src/shared/hideSeekSim.ts';
import { InfectionWorld } from '../src/shared/infectionSim.ts';
import { PhysicsWorld } from '../src/shared/physics.ts';
import type { PlayerInitConfig } from '../src/shared/physics.ts';
import {
  DEFAULT_CAR_CONFIG,
  DEFAULT_CARCHAOS_SETTINGS,
  DEFAULT_HIDESEEK_SETTINGS,
  DEFAULT_INFECTION_SETTINGS,
  TEAM_META,
  normalizeCarConfig,
} from '../src/shared/types.ts';
import type {
  CarChaosSettings,
  CarConfig,
  CharacterSkin,
  GameMode,
  HideSeekSettings,
  InfectionSettings,
  PlayerInput,
  PlayerProfile,
  RoomMember,
  RoomMode,
  RoomState,
  RoomSummary,
  WorldId,
} from '../src/shared/types.ts';
import { storage } from './storage.ts';

function isInfectionMode(mode: RoomMode): boolean {
  return mode === 'infection4' || mode === 'infection6' || mode === 'infection8';
}

function isHideSeekMode(mode: RoomMode): boolean {
  return mode === 'hideseek4' || mode === 'hideseek6' || mode === 'hideseek8';
}

function isCarChaosMode(mode: RoomMode): boolean {
  return mode === 'carchaos4' || mode === 'carchaos6' || mode === 'carchaos8';
}

function isFreeForAllRoom(mode: RoomMode): boolean {
  return isInfectionMode(mode) || isHideSeekMode(mode) || isCarChaosMode(mode);
}

function getWorldForMode(mode: RoomMode): WorldId {
  if (isCarChaosMode(mode)) return 'circuit';
  if (isHideSeekMode(mode)) return 'complex';
  if (isInfectionMode(mode)) return 'lab';
  return 'island';
}

function getMaxPlayersForMode(mode: RoomMode): number {
  if (mode === 'infection4' || mode === 'hideseek4' || mode === 'carchaos4') return 4;
  if (mode === 'infection6' || mode === 'hideseek6' || mode === 'carchaos6') return 6;
  if (mode === 'infection8' || mode === 'hideseek8' || mode === 'carchaos8') return 8;
  return mode === 'race4' ? 8 : mode === 'race3' ? 6 : 4;
}

function getTeamCount(mode: RoomMode): number {
  return mode === 'race4' ? 4 : mode === 'race3' ? 3 : 2;
}

function parseRoomMode(raw: unknown, fallback: RoomMode = 'carchaos6'): RoomMode {
  if (raw === 'carchaos4' || raw === 'carchaos6' || raw === 'carchaos8') {
    return raw;
  }
  return fallback;
}

function sanitizeCarChaosSettings(
  current: CarChaosSettings,
  patch: Partial<CarChaosSettings> | undefined,
): CarChaosSettings {
  const next = { ...current, ...(patch || {}) };
  const laps = next.laps === 2 || next.laps === 5 ? next.laps : 3;
  const dur = next.durationMinutes === 3 || next.durationMinutes === 7 ? next.durationMinutes : 5;
  return { laps, durationMinutes: dur };
}

function sanitizeInfectionSettings(
  current: InfectionSettings,
  patch: Partial<InfectionSettings> | undefined,
): InfectionSettings {
  const next = { ...current, ...(patch || {}) };
  const dur = next.durationMinutes === 3 || next.durationMinutes === 7 ? next.durationMinutes : 5;
  const initInf = next.initialInfectedCount === 2 ? 2 : 1;
  return {
    durationMinutes: dur,
    initialInfectedCount: initInf,
    infectCooldownSec: Math.round(Math.min(20, Math.max(4, Number(next.infectCooldownSec) || 8))),
    survivorSpeed: Number(Math.min(1.35, Math.max(0.8, Number(next.survivorSpeed) || 1.0)).toFixed(2)),
    infectedSpeed: Number(Math.min(1.4, Math.max(0.8, Number(next.infectedSpeed) || 1.05)).toFixed(2)),
    toolCooldownSec: Math.round(Math.min(35, Math.max(10, Number(next.toolCooldownSec) || 20))),
    objectiveCount: Math.round(Math.min(6, Math.max(3, Number(next.objectiveCount) || 4))),
  };
}

function sanitizeHideSeekSettings(
  current: HideSeekSettings,
  patch: Partial<HideSeekSettings> | undefined,
): HideSeekSettings {
  const next = { ...current, ...(patch || {}) };
  const dur = next.durationMinutes === 3 || next.durationMinutes === 7 ? next.durationMinutes : 5;
  const hideSec = next.hideTimeSec === 10 || next.hideTimeSec === 20 ? next.hideTimeSec : 15;
  const seekers = next.initialSeekerCount === 2 ? 2 : 1;
  return {
    durationMinutes: dur,
    hideTimeSec: hideSec,
    seekerSpeed: Number(Math.min(1.4, Math.max(0.8, Number(next.seekerSpeed) || 1.06)).toFixed(2)),
    hiderSpeed: Number(Math.min(1.35, Math.max(0.8, Number(next.hiderSpeed) || 1.0)).toFixed(2)),
    seekerFlashlightRadius: Number(
      Math.min(14, Math.max(4.5, Number(next.seekerFlashlightRadius) || 8.5)).toFixed(1),
    ),
    hiderFlashlightRadius: Number(
      Math.min(14, Math.max(4.5, Number(next.hiderFlashlightRadius) || 8.5)).toFixed(1),
    ),
    lightIntensity: Number(Math.min(2.2, Math.max(0.6, Number(next.lightIntensity) || 1.35)).toFixed(2)),
    darknessIntensity: Number(
      Math.min(1.0, Math.max(0.6, Number(next.darknessIntensity) ?? 0.96)).toFixed(2),
    ),
    lightSoftness: Number(Math.min(1.0, Math.max(0.1, Number(next.lightSoftness) || 0.55)).toFixed(2)),
    captureCooldownSec: Math.round(Math.min(8, Math.max(1, Number(next.captureCooldownSec) || 3))),
    initialSeekerCount: seekers,
  };
}

interface ClientSession {
  ws: WebSocket;
  playerId: string;
  username: string;
  skin: CharacterSkin;
  carConfig: CarConfig;
  level: number;
  roomId: string | null;
}

interface ActiveRoom {
  roomId: string;
  code: string;
  hostId: string;
  isPublic: boolean;
  mode: RoomMode;
  maxPlayers: number;
  worldId: WorldId;
  ropeLength: number;
  status: 'lobby' | 'countdown' | 'playing' | 'finished';
  countdownSec: number;
  members: RoomMember[];
  infectionSettings: InfectionSettings;
  hideSeekSettings: HideSeekSettings;
  carChaosSettings: CarChaosSettings;
  sockets: Map<string, WebSocket>;
  disconnectTimers: Map<string, ReturnType<typeof setTimeout>>;
  sim: PhysicsWorld | null;
  infectionSim: InfectionWorld | null;
  hideSeekSim: HideSeekWorld | null;
  carChaosSim: CarChaosWorld | null;
  loopTimer: ReturnType<typeof setInterval> | null;
  reviveCounts: Map<string, number>;
  rewardsGranted: boolean;
}

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

export class MultiplayerManager {
  private wss: WebSocketServer;
  private sessions: Map<WebSocket, ClientSession> = new Map();
  private rooms: Map<string, ActiveRoom> = new Map();
  private codeToRoomId: Map<string, string> = new Map();

  constructor(server: http.Server) {
    this.wss = new WebSocketServer({ server, path: '/ws' });
    this.wss.on('connection', (ws) => this.onConnection(ws));
  }

  public getPublicRooms(): RoomSummary[] {
    const out: RoomSummary[] = [];
    for (const r of this.rooms.values()) {
      if (r.isPublic && r.status === 'lobby' && r.members.length < r.maxPlayers) {
        out.push({
          roomId: r.roomId,
          code: r.code,
          worldId: r.worldId,
          mode: r.mode,
          playerCount: r.members.length,
          maxPlayers: r.maxPlayers,
          status: r.status,
        });
      }
    }
    return out;
  }

  private onConnection(ws: WebSocket): void {
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        this.handleMessage(ws, msg);
      } catch {
        // ignore malformed json
      }
    });

    ws.on('close', () => {
      this.handleDisconnect(ws);
    });
  }

  private send(ws: WebSocket, payload: unknown): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  private broadcastRoom(room: ActiveRoom, payload: unknown): void {
    const encoded = JSON.stringify(payload);
    for (const ws of room.sockets.values()) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(encoded);
      }
    }
  }

  private toRoomState(room: ActiveRoom): RoomState {
    return {
      roomId: room.roomId,
      code: room.code,
      hostId: room.hostId,
      isPublic: room.isPublic,
      mode: room.mode,
      maxPlayers: room.maxPlayers,
      worldId: room.worldId,
      ropeLength: room.ropeLength,
      status: room.status,
      countdownSec: room.countdownSec,
      members: room.members,
      infectionSettings: room.infectionSettings,
      hideSeekSettings: room.hideSeekSettings,
      carChaosSettings: room.carChaosSettings,
    };
  }

  private handleMessage(ws: WebSocket, msg: Record<string, unknown>): void {
    const type = String(msg.type || '');

    if (type === 'auth') {
      const token = String(msg.token || '');
      const profile: PlayerProfile | null = storage.getUserByToken(token);
      if (!profile) {
        this.send(ws, { type: 'error', message: 'Sessione non valida.' });
        return;
      }

      const session: ClientSession = {
        ws,
        playerId: profile.id,
        username: profile.username,
        skin: profile.equippedSkin,
        carConfig: normalizeCarConfig(profile.equippedCar || DEFAULT_CAR_CONFIG),
        level: profile.level,
        roomId: null,
      };
      this.sessions.set(ws, session);
      this.send(ws, { type: 'authed', playerId: profile.id });

      for (const room of this.rooms.values()) {
        const existingMember = room.members.find((m) => m.playerId === profile.id);
        if (existingMember) {
          this.reconnectToRoom(session, room, existingMember);
          break;
        }
      }
      return;
    }

    const session = this.sessions.get(ws);
    if (!session) {
      this.send(ws, { type: 'error', message: 'Autenticazione richiesta.' });
      return;
    }

    if (type === 'refresh_profile') {
      const token = String(msg.token || '');
      const profile = storage.getUserByToken(token);
      if (profile) {
        session.username = profile.username;
        session.skin = profile.equippedSkin;
        session.carConfig = normalizeCarConfig(profile.equippedCar || DEFAULT_CAR_CONFIG);
        session.level = profile.level;
        const r = session.roomId ? this.rooms.get(session.roomId) : undefined;
        if (r) {
          const mb = r.members.find((m) => m.playerId === session.playerId);
          if (mb) {
            mb.username = profile.username;
            mb.skin = profile.equippedSkin;
            mb.carConfig = session.carConfig;
            mb.level = profile.level;
            this.broadcastRoom(r, { type: 'room_update', room: this.toRoomState(r) });
          }
        }
      }
      return;
    }

    if (type === 'create_room') {
      this.leaveCurrentRoom(session);
      const mode = parseRoomMode(msg.mode, 'carchaos6');
      const isPublic = Boolean(msg.isPublic);
      const worldId: WorldId = getWorldForMode(mode);
      const ropeLength = Number(msg.ropeLength) || 7.5;
      const room = this.createRoom(session, { mode, isPublic, worldId, ropeLength });
      this.send(ws, { type: 'room_joined', room: this.toRoomState(room) });
      return;
    }

    if (type === 'join_code') {
      const code = String(msg.code || '').trim().toUpperCase();
      const roomId = this.codeToRoomId.get(code);
      if (!roomId) {
        this.send(ws, { type: 'error', message: `Stanza ${code} non trovata.` });
        return;
      }
      const room = this.rooms.get(roomId);
      if (!room) {
        this.send(ws, { type: 'error', message: 'Stanza non più attiva.' });
        return;
      }
      this.joinRoom(session, room);
      return;
    }

    if (type === 'quick_match') {
      this.leaveCurrentRoom(session);
      const mode = parseRoomMode(msg.mode, 'carchaos6');
      const worldId: WorldId = getWorldForMode(mode);

      let target: ActiveRoom | undefined;
      for (const r of this.rooms.values()) {
        if (r.isPublic && r.status === 'lobby' && r.mode === mode && r.members.length < r.maxPlayers) {
          target = r;
          break;
        }
      }

      if (!target) {
        target = this.createRoom(session, { mode, isPublic: true, worldId, ropeLength: 7.5 });
        this.send(ws, { type: 'room_joined', room: this.toRoomState(target) });
      } else {
        this.joinRoom(session, target);
      }
      return;
    }

    if (type === 'leave_room') {
      this.leaveCurrentRoom(session);
      this.send(ws, { type: 'room_left' });
      return;
    }

    const room = session.roomId ? this.rooms.get(session.roomId) : undefined;
    if (!room) return;

    if (type === 'select_team') {
      if (room.status !== 'lobby' || isFreeForAllRoom(room.mode)) return;
      const teamId = Number(msg.teamId);
      const maxTeams = getTeamCount(room.mode);
      if (teamId < 0 || teamId >= maxTeams) return;
      const countInTeam = room.members.filter((m) => m.teamId === teamId).length;
      if (countInTeam >= 2) {
        this.send(ws, { type: 'error', message: 'Squadra già al completo (2 giocatori).' });
        return;
      }
      const m = room.members.find((mb) => mb.playerId === session.playerId);
      if (m) {
        m.teamId = teamId;
        m.ready = false;
        this.broadcastRoom(room, { type: 'room_update', room: this.toRoomState(room) });
      }
      return;
    }

    if (type === 'update_room_config') {
      if (room.hostId !== session.playerId || room.status !== 'lobby') return;
      if (typeof msg.isPublic === 'boolean') room.isPublic = msg.isPublic;
      if (msg.ropeLength) room.ropeLength = Math.min(9, Math.max(4.5, Number(msg.ropeLength)));

      if (msg.mode) {
        const nextMode = parseRoomMode(msg.mode, room.mode);
        room.mode = nextMode;
        room.maxPlayers = getMaxPlayersForMode(nextMode);
        room.worldId = getWorldForMode(nextMode);
        if (!isFreeForAllRoom(nextMode)) {
          const maxTeams = getTeamCount(nextMode);
          for (const m of room.members) {
            if (m.teamId >= maxTeams) {
              m.teamId = this.assignBestTeam(room);
            }
          }
        }
      }

      if (msg.infectionSettings && typeof msg.infectionSettings === 'object') {
        room.infectionSettings = sanitizeInfectionSettings(
          room.infectionSettings,
          msg.infectionSettings as Partial<InfectionSettings>,
        );
      }

      if (msg.hideSeekSettings && typeof msg.hideSeekSettings === 'object') {
        room.hideSeekSettings = sanitizeHideSeekSettings(
          room.hideSeekSettings,
          msg.hideSeekSettings as Partial<HideSeekSettings>,
        );
      }

      if (msg.carChaosSettings && typeof msg.carChaosSettings === 'object') {
        room.carChaosSettings = sanitizeCarChaosSettings(
          room.carChaosSettings,
          msg.carChaosSettings as Partial<CarChaosSettings>,
        );
      }

      this.broadcastRoom(room, { type: 'room_update', room: this.toRoomState(room) });
      return;
    }

    if (type === 'toggle_ready') {
      if (room.status !== 'lobby') return;
      const m = room.members.find((mb) => mb.playerId === session.playerId);
      if (m) {
        m.ready = !m.ready;
        this.broadcastRoom(room, { type: 'room_update', room: this.toRoomState(room) });

        if (room.members.length >= 2 && room.members.every((mb) => mb.ready)) {
          if (room.members.length === room.maxPlayers) {
            this.startMatch(room);
          }
        }
      }
      return;
    }

    if (type === 'start_match') {
      if (room.hostId !== session.playerId || room.status !== 'lobby') return;
      if (room.members.length < 2) {
        this.send(ws, { type: 'error', message: 'Servono almeno 2 giocatori reali connessi per avviare la partita.' });
        return;
      }
      this.startMatch(room);
      return;
    }

    if (type === 'return_lobby') {
      if (room.hostId !== session.playerId) return;
      this.resetToLobby(room);
      return;
    }

    if (type === 'input' && room.status === 'playing') {
      const inp = msg.input as PlayerInput;
      if (inp) {
        if (room.carChaosSim) {
          room.carChaosSim.setInput(session.playerId, inp);
        } else if (room.hideSeekSim) {
          room.hideSeekSim.setInput(session.playerId, inp);
        } else if (room.infectionSim) {
          room.infectionSim.setInput(session.playerId, inp);
        } else if (room.sim) {
          room.sim.setInput(session.playerId, inp);
        }
      }
    }
  }

  private createRoom(
    host: ClientSession,
    opts: { mode: RoomMode; isPublic: boolean; worldId: WorldId; ropeLength: number },
  ): ActiveRoom {
    let code = generateRoomCode();
    while (this.codeToRoomId.has(code)) code = generateRoomCode();
    const roomId = `rm_${code}`;

    const room: ActiveRoom = {
      roomId,
      code,
      hostId: host.playerId,
      isPublic: opts.isPublic,
      mode: opts.mode,
      maxPlayers: getMaxPlayersForMode(opts.mode),
      worldId: getWorldForMode(opts.mode),
      ropeLength: opts.ropeLength,
      status: 'lobby',
      countdownSec: 0,
      members: [
        {
          playerId: host.playerId,
          username: host.username,
          teamId: 0,
          ready: false,
          connected: true,
          skin: host.skin,
          carConfig: host.carConfig,
          level: host.level,
        },
      ],
      infectionSettings: { ...DEFAULT_INFECTION_SETTINGS },
      hideSeekSettings: { ...DEFAULT_HIDESEEK_SETTINGS },
      carChaosSettings: { ...DEFAULT_CARCHAOS_SETTINGS },
      sockets: new Map([[host.playerId, host.ws]]),
      disconnectTimers: new Map(),
      sim: null,
      infectionSim: null,
      hideSeekSim: null,
      carChaosSim: null,
      loopTimer: null,
      reviveCounts: new Map(),
      rewardsGranted: false,
    };

    host.roomId = roomId;
    this.rooms.set(roomId, room);
    this.codeToRoomId.set(code, roomId);
    return room;
  }

  private assignBestTeam(room: ActiveRoom): number {
    if (isFreeForAllRoom(room.mode)) return 0;
    const maxTeams = getTeamCount(room.mode);
    const counts = new Array(maxTeams).fill(0);
    for (const m of room.members) {
      if (m.teamId >= 0 && m.teamId < maxTeams) counts[m.teamId]++;
    }
    let best = 0;
    for (let i = 1; i < maxTeams; i++) {
      if (counts[i] < counts[best]) best = i;
    }
    return best;
  }

  private joinRoom(session: ClientSession, room: ActiveRoom): void {
    const existing = room.members.find((m) => m.playerId === session.playerId);
    if (existing) {
      this.reconnectToRoom(session, room, existing);
      return;
    }

    if (room.status !== 'lobby') {
      this.send(session.ws, { type: 'error', message: 'La partita in questa stanza è già iniziata.' });
      return;
    }
    if (room.members.length >= room.maxPlayers) {
      this.send(session.ws, { type: 'error', message: 'Stanza al completo.' });
      return;
    }

    this.leaveCurrentRoom(session);
    const teamId = this.assignBestTeam(room);
    room.members.push({
      playerId: session.playerId,
      username: session.username,
      teamId,
      ready: false,
      connected: true,
      skin: session.skin,
      carConfig: session.carConfig,
      level: session.level,
    });
    room.sockets.set(session.playerId, session.ws);
    session.roomId = room.roomId;

    this.send(session.ws, { type: 'room_joined', room: this.toRoomState(room) });
    this.broadcastRoom(room, { type: 'room_update', room: this.toRoomState(room) });
  }

  private reconnectToRoom(session: ClientSession, room: ActiveRoom, member: RoomMember): void {
    const timer = room.disconnectTimers.get(session.playerId);
    if (timer) {
      clearTimeout(timer);
      room.disconnectTimers.delete(session.playerId);
    }
    member.connected = true;
    member.username = session.username;
    member.skin = session.skin;
    member.carConfig = session.carConfig;
    member.level = session.level;
    room.sockets.set(session.playerId, session.ws);
    session.roomId = room.roomId;
    if (room.carChaosSim) {
      room.carChaosSim.setPlayerConnected(session.playerId, true);
    } else if (room.hideSeekSim) {
      room.hideSeekSim.setPlayerConnected(session.playerId, true);
    } else if (room.infectionSim) {
      room.infectionSim.setPlayerConnected(session.playerId, true);
    } else if (room.sim) {
      room.sim.setPlayerConnected(session.playerId, true);
    }
    this.send(session.ws, { type: 'room_joined', room: this.toRoomState(room) });
    if (room.carChaosSim) {
      this.send(session.ws, {
        type: 'match_started',
        snapshot: room.carChaosSim.getSnapshot(session.playerId),
      });
    } else if (room.hideSeekSim) {
      this.send(session.ws, {
        type: 'match_started',
        snapshot: room.hideSeekSim.getSnapshotForPlayer(session.playerId),
      });
    } else if (room.infectionSim) {
      this.send(session.ws, {
        type: 'match_started',
        snapshot: room.infectionSim.getSnapshotForPlayer(session.playerId),
      });
    } else if (room.sim) {
      this.send(session.ws, {
        type: 'match_started',
        snapshot: room.sim.getSnapshot(),
      });
    }
    this.broadcastRoom(room, { type: 'room_update', room: this.toRoomState(room) });
  }

  private leaveCurrentRoom(session: ClientSession): void {
    if (!session.roomId) return;
    const room = this.rooms.get(session.roomId);
    session.roomId = null;
    if (!room) return;

    room.sockets.delete(session.playerId);
    room.members = room.members.filter((m) => m.playerId !== session.playerId);

    if (room.members.length === 0) {
      this.destroyRoom(room);
      return;
    }

    if (room.hostId === session.playerId) {
      room.hostId = room.members[0].playerId;
    }
    this.broadcastRoom(room, { type: 'room_update', room: this.toRoomState(room) });
  }

  private handleDisconnect(ws: WebSocket): void {
    const session = this.sessions.get(ws);
    if (!session) return;
    this.sessions.delete(ws);

    if (!session.roomId) return;
    const room = this.rooms.get(session.roomId);
    if (!room) return;

    const member = room.members.find((m) => m.playerId === session.playerId);
    if (!member) return;

    member.connected = false;
    room.sockets.delete(session.playerId);
    if (room.carChaosSim) {
      room.carChaosSim.setPlayerConnected(session.playerId, false);
    } else if (room.hideSeekSim) {
      room.hideSeekSim.setPlayerConnected(session.playerId, false);
    } else if (room.infectionSim) {
      room.infectionSim.setPlayerConnected(session.playerId, false);
    } else if (room.sim) {
      room.sim.setPlayerConnected(session.playerId, false);
    }
    this.broadcastRoom(room, { type: 'room_update', room: this.toRoomState(room) });

    const graceMs = room.status === 'playing' ? 90_000 : 15_000;
    const timer = setTimeout(() => {
      room.disconnectTimers.delete(session.playerId);
      const stillDisconnected = room.members.find(
        (m) => m.playerId === session.playerId && !m.connected,
      );
      if (stillDisconnected) {
        room.members = room.members.filter((m) => m.playerId !== session.playerId);
        if (room.members.length === 0) {
          this.destroyRoom(room);
        } else {
          if (room.hostId === session.playerId) {
            room.hostId = room.members[0].playerId;
          }
          this.broadcastRoom(room, { type: 'room_update', room: this.toRoomState(room) });
        }
      }
    }, graceMs);
    room.disconnectTimers.set(session.playerId, timer);
  }

  private startMatch(room: ActiveRoom): void {
    if (room.loopTimer) {
      clearInterval(room.loopTimer);
      room.loopTimer = null;
    }

    room.status = 'playing';
    room.rewardsGranted = false;
    room.reviveCounts.clear();

    if (isCarChaosMode(room.mode)) {
      room.worldId = 'circuit';
      room.sim = null;
      room.infectionSim = null;
      room.hideSeekSim = null;
      room.carChaosSim = new CarChaosWorld(
        room.members.map((m) => ({
          playerId: m.playerId,
          username: m.username,
          skin: m.skin,
          carConfig: m.carConfig,
        })),
        room.carChaosSettings,
      );

      for (const [playerId, ws] of room.sockets.entries()) {
        this.send(ws, {
          type: 'match_started',
          snapshot: room.carChaosSim.getSnapshot(playerId),
        });
      }

      const TICK_MS = 1000 / 30;
      room.loopTimer = setInterval(() => {
        if (!room.carChaosSim) return;
        room.carChaosSim.step(TICK_MS / 1000);

        for (const [playerId, ws] of room.sockets.entries()) {
          if (ws.readyState === WebSocket.OPEN) {
            this.send(ws, {
              type: 'snapshot',
              snapshot: room.carChaosSim.getSnapshot(playerId),
            });
          }
        }

        if (room.carChaosSim.status === 'finished' && !room.rewardsGranted) {
          room.rewardsGranted = true;
          room.status = 'finished';
          this.grantCarChaosRewards(room);
        }
      }, TICK_MS);
      return;
    }

    if (isHideSeekMode(room.mode)) {
      room.worldId = 'complex';
      room.sim = null;
      room.infectionSim = null;
      room.carChaosSim = null;
      room.hideSeekSim = new HideSeekWorld(
        room.members.map((m) => ({
          playerId: m.playerId,
          username: m.username,
          skin: m.skin,
        })),
        room.hideSeekSettings,
      );

      for (const [playerId, ws] of room.sockets.entries()) {
        this.send(ws, {
          type: 'match_started',
          snapshot: room.hideSeekSim.getSnapshotForPlayer(playerId),
        });
      }

      const TICK_MS = 1000 / 30;
      room.loopTimer = setInterval(() => {
        if (!room.hideSeekSim) return;
        room.hideSeekSim.step(TICK_MS / 1000);

        for (const [playerId, ws] of room.sockets.entries()) {
          if (ws.readyState === WebSocket.OPEN) {
            this.send(ws, {
              type: 'snapshot',
              snapshot: room.hideSeekSim.getSnapshotForPlayer(playerId),
            });
          }
        }

        if (room.hideSeekSim.status === 'finished' && !room.rewardsGranted) {
          room.rewardsGranted = true;
          room.status = 'finished';
          this.grantHideSeekRewards(room);
        }
      }, TICK_MS);
      return;
    }

    if (isInfectionMode(room.mode)) {
      room.worldId = 'lab';
      room.sim = null;
      room.hideSeekSim = null;
      room.infectionSim = new InfectionWorld(
        room.members.map((m) => ({
          playerId: m.playerId,
          username: m.username,
          skin: m.skin,
        })),
        room.infectionSettings,
      );

      for (const [playerId, ws] of room.sockets.entries()) {
        this.send(ws, {
          type: 'match_started',
          snapshot: room.infectionSim.getSnapshotForPlayer(playerId),
        });
      }

      const TICK_MS = 1000 / 30;
      room.loopTimer = setInterval(() => {
        if (!room.infectionSim) return;
        room.infectionSim.step(TICK_MS / 1000);

        for (const [playerId, ws] of room.sockets.entries()) {
          if (ws.readyState === WebSocket.OPEN) {
            this.send(ws, {
              type: 'snapshot',
              snapshot: room.infectionSim.getSnapshotForPlayer(playerId),
            });
          }
        }

        if (room.infectionSim.status === 'finished' && !room.rewardsGranted) {
          room.rewardsGranted = true;
          room.status = 'finished';
          this.grantInfectionRewards(room);
        }
      }, TICK_MS);
      return;
    }

    // Classic race mode
    room.infectionSim = null;
    room.hideSeekSim = null;
    room.carChaosSim = null;
    const teamSlots = new Map<number, number>();
    const configs: PlayerInitConfig[] = room.members.map((m) => {
      const slot = teamSlots.get(m.teamId) ?? 0;
      teamSlots.set(m.teamId, slot + 1);
      return {
        playerId: m.playerId,
        username: m.username,
        teamId: m.teamId,
        slotIndex: slot,
        skin: m.skin,
      };
    });

    const mode: GameMode = room.mode;
    room.sim = new PhysicsWorld(room.worldId, mode, configs, room.ropeLength);

    this.broadcastRoom(room, {
      type: 'match_started',
      snapshot: room.sim.getSnapshot(),
    });

    const TICK_MS = 1000 / 30;
    room.loopTimer = setInterval(() => {
      if (!room.sim) return;
      const snap = room.sim.step(TICK_MS / 1000);
      for (const ev of snap.events) {
        if (ev.type === 'revive' && ev.teamId !== undefined) {
          for (const m of room.members) {
            if (m.teamId === ev.teamId && m.playerId !== ev.playerId) {
              room.reviveCounts.set(m.playerId, (room.reviveCounts.get(m.playerId) ?? 0) + 1);
            }
          }
        }
      }

      this.broadcastRoom(room, { type: 'snapshot', snapshot: snap });

      if (snap.status === 'finished' && !room.rewardsGranted) {
        room.rewardsGranted = true;
        room.status = 'finished';
        this.grantMatchRewards(room, snap.winnerTeamId);
      }
    }, TICK_MS);
  }

  private grantHideSeekRewards(room: ActiveRoom): void {
    if (!room.hideSeekSim) return;
    const winner = room.hideSeekSim.winnerFaction;
    const finalRoles = room.hideSeekSim.getFinalRoles();
    const roleMap = new Map(finalRoles.map((r) => [r.playerId, r]));

    for (const m of room.members) {
      const info = roleMap.get(m.playerId);
      const won =
        (winner === 'seeker' && info?.trueRole === 'seeker') ||
        (winner === 'hiders' && info?.trueRole === 'hider');
      const xpEarned = won ? 140 : 60;
      const coinsEarned = won ? 120 : 45;

      const updated = storage.recordMatchReward(m.playerId, {
        won,
        xpEarned,
        coinsEarned,
      });
      const ws = room.sockets.get(m.playerId);
      if (ws && updated) {
        this.send(ws, {
          type: 'match_rewards',
          profile: updated,
          won,
          xpEarned,
          coinsEarned,
        });
      }
    }
  }

  private grantInfectionRewards(room: ActiveRoom): void {
    if (!room.infectionSim) return;
    const winner = room.infectionSim.winnerFaction;
    const finalRoles = room.infectionSim.getFinalRoles();
    const roleMap = new Map(finalRoles.map((r) => [r.playerId, r]));

    for (const m of room.members) {
      const info = roleMap.get(m.playerId);
      const won =
        (winner === 'survivors' && info?.trueRole === 'survivor') ||
        (winner === 'infected' && info?.trueRole === 'infected');
      const xpEarned = won ? 140 : 60;
      const coinsEarned = won ? 120 : 45;

      const updated = storage.recordMatchReward(m.playerId, {
        won,
        xpEarned,
        coinsEarned,
      });
      const ws = room.sockets.get(m.playerId);
      if (ws && updated) {
        this.send(ws, {
          type: 'match_rewards',
          profile: updated,
          won,
          xpEarned,
          coinsEarned,
        });
      }
    }
  }

  private grantMatchRewards(room: ActiveRoom, winnerTeamId: number | null): void {
    if (!room.sim) return;
    const winTeam = room.sim.teams.find((t) => t.teamId === winnerTeamId);
    const winPlayers = room.members.filter((m) => m.teamId === winnerTeamId);

    if (winTeam && winTeam.finishTimeMs) {
      const meta = TEAM_META[winTeam.teamId % TEAM_META.length];
      storage.addLeaderboardEntry({
        worldId: room.worldId,
        mode: room.mode,
        teamName: meta.name,
        playerNames: winPlayers.map((p) => p.username),
        timeMs: winTeam.finishTimeMs,
      });
    }

    for (const m of room.members) {
      const won = m.teamId === winnerTeamId;
      const xpEarned = won ? 140 : 60;
      const coinsEarned = won ? 120 : 45;
      const revives = room.reviveCounts.get(m.playerId) ?? 0;
      const teamFinish = room.sim.teams.find((t) => t.teamId === m.teamId)?.finishTimeMs ?? null;
      const updated = storage.recordMatchReward(m.playerId, {
        won,
        xpEarned,
        coinsEarned,
        revives,
        worldId: won ? room.worldId : undefined,
        finishTimeMs: won ? teamFinish : null,
      });
      const ws = room.sockets.get(m.playerId);
      if (ws && updated) {
        this.send(ws, {
          type: 'match_rewards',
          profile: updated,
          won,
          xpEarned,
          coinsEarned,
        });
      }
    }
  }

  private grantCarChaosRewards(room: ActiveRoom): void {
    if (!room.carChaosSim) return;
    const standings = room.carChaosSim.getStandings();
    const byId = new Map(standings.map((s) => [s.playerId, s]));
    const first = standings[0];
    if (first && first.finished && first.finishTimeMs) {
      storage.addLeaderboardEntry({
        worldId: 'circuit',
        mode: `Car Chaos (${room.carChaosSettings.laps} Giri)`,
        teamName: 'Gran Premio Arcade',
        playerNames: [first.username],
        timeMs: first.finishTimeMs,
      });
    }

    for (const m of room.members) {
      const entry = byId.get(m.playerId);
      const rank = entry?.rank ?? room.members.length;
      const won = rank === 1;
      const xpEarned = won ? 150 : rank === 2 ? 105 : 65;
      const coinsEarned = won ? 130 : rank === 2 ? 85 : 50;

      const updated = storage.recordMatchReward(m.playerId, {
        won,
        xpEarned,
        coinsEarned,
        worldId: entry?.finished ? 'circuit' : undefined,
        finishTimeMs: entry?.finishTimeMs ?? null,
      });
      const ws = room.sockets.get(m.playerId);
      if (ws && updated) {
        this.send(ws, {
          type: 'match_rewards',
          profile: updated,
          won,
          xpEarned,
          coinsEarned,
        });
      }
    }
  }

  private resetToLobby(room: ActiveRoom): void {
    if (room.loopTimer) {
      clearInterval(room.loopTimer);
      room.loopTimer = null;
    }
    room.sim = null;
    room.infectionSim = null;
    room.hideSeekSim = null;
    room.carChaosSim = null;
    room.status = 'lobby';
    for (const m of room.members) m.ready = false;
    this.broadcastRoom(room, { type: 'room_update', room: this.toRoomState(room) });
  }

  private destroyRoom(room: ActiveRoom): void {
    if (room.loopTimer) clearInterval(room.loopTimer);
    for (const t of room.disconnectTimers.values()) clearTimeout(t);
    this.rooms.delete(room.roomId);
    this.codeToRoomId.delete(room.code);
  }
}
