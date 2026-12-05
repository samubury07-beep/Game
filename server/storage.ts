import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  ANIMAL_CHARACTERS,
  BATTLE_PASS_TIERS,
  CAR_MODELS,
  DEFAULT_CAR_CONFIG,
  DEFAULT_SKIN,
  getAnimalDef,
  getBattlePassPoints,
  getCarModelDef,
  normalizeCarConfig,
} from '../src/shared/types.ts';
import type {
  CarConfig,
  CharacterSkin,
  LeaderboardEntry,
  PlayerProfile,
  WorldId,
} from '../src/shared/types.ts';

interface StoredUser extends PlayerProfile {
  passwordHash?: string;
  salt?: string;
  token: string;
  createdAt: string;
  testCoins2000Granted?: boolean;
}

interface DatabaseSchema {
  users: Record<string, StoredUser>;
  leaderboards: LeaderboardEntry[];
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'chained-chaos-db.json');

function starterUnlocks(): string[] {
  const freeAnimals = ANIMAL_CHARACTERS.filter((c) => c.price === 0).map((c) => c.id);
  const freeCars = CAR_MODELS.filter((c) => c.price === 0).map((c) => c.id);
  return [...freeAnimals, ...freeCars];
}

function normalizeUnlocked(list?: string[]): string[] {
  const validIds = new Set([
    ...ANIMAL_CHARACTERS.map((a) => a.id),
    ...CAR_MODELS.map((c) => c.id),
  ]);
  const out = new Set(starterUnlocks());
  if (Array.isArray(list)) {
    for (const id of list) {
      if (validIds.has(id)) out.add(id);
    }
  }
  return Array.from(out);
}

function normalizeSkin(skin?: Partial<CharacterSkin> | null, unlocked?: string[]): CharacterSkin {
  const allowed = new Set(normalizeUnlocked(unlocked));
  const candidate = skin?.characterId && allowed.has(skin.characterId) ? skin.characterId : DEFAULT_SKIN.characterId;
  const def = getAnimalDef(candidate);
  return {
    characterId: def.id,
    bodyColor: def.accentColor,
  };
}

class StorageService {
  private db: DatabaseSchema = { users: {}, leaderboards: [] };
  private tokenIndex: Map<string, string> = new Map();

  constructor() {
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      if (fs.existsSync(DB_PATH)) {
        const raw = fs.readFileSync(DB_PATH, 'utf8');
        const parsed = JSON.parse(raw) as DatabaseSchema;
        if (parsed && typeof parsed === 'object') {
          this.db = {
            users: parsed.users || {},
            leaderboards: Array.isArray(parsed.leaderboards) ? parsed.leaderboards : [],
          };
          let migrated = false;
          for (const u of Object.values(this.db.users)) {
            u.unlockedCosmetics = normalizeUnlocked(u.unlockedCosmetics);
            u.claimedPassTiers = Array.isArray(u.claimedPassTiers)
              ? u.claimedPassTiers.filter((t) => typeof t === 'number')
              : [];
            u.equippedSkin = normalizeSkin(u.equippedSkin, u.unlockedCosmetics);
            u.equippedCar = normalizeCarConfig(u.equippedCar);
            u.avatarColor = u.equippedSkin.bodyColor;
            if (!u.testCoins2000Granted) {
              if (typeof u.coins !== 'number' || u.coins < 2000) {
                u.coins = 2000;
              }
              u.testCoins2000Granted = true;
              migrated = true;
            }
            if (u.token) this.tokenIndex.set(u.token, u.id);
          }
          if (migrated) {
            this.save();
          }
        }
      }
    } catch (err) {
      console.error('Failed to load DB, starting fresh:', err);
    }
  }

  private save(): void {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const tmp = `${DB_PATH}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.db, null, 2), 'utf8');
      fs.renameSync(tmp, DB_PATH);
    } catch (err) {
      console.error('Failed to save DB:', err);
    }
  }

  private hashPassword(password: string, salt: string): string {
    return crypto.scryptSync(password, salt, 64).toString('hex');
  }

  public sanitizeProfile(u: StoredUser): PlayerProfile {
    const unlockedCosmetics = normalizeUnlocked(u.unlockedCosmetics);
    const equippedSkin = normalizeSkin(u.equippedSkin, unlockedCosmetics);
    const claimedPassTiers = Array.isArray(u.claimedPassTiers)
      ? Array.from(new Set(u.claimedPassTiers.filter((t) => typeof t === 'number'))).sort((a, b) => a - b)
      : [];
    const equippedCar = normalizeCarConfig(u.equippedCar);
    return {
      id: u.id,
      username: u.username,
      avatarColor: equippedSkin.bodyColor,
      level: u.level,
      xp: u.xp,
      coins: u.coins,
      wins: u.wins,
      matchesPlayed: u.matchesPlayed,
      revives: u.revives,
      bestTimes: u.bestTimes || {},
      unlockedCosmetics,
      claimedPassTiers,
      equippedSkin,
      equippedCar,
      isGuest: u.isGuest,
    };
  }

  public getUserByToken(token: string): PlayerProfile | null {
    if (!token) return null;
    const id = this.tokenIndex.get(token);
    if (!id) return null;
    const u = this.db.users[id];
    return u ? this.sanitizeProfile(u) : null;
  }

  public createGuest(usernameInput?: string): { profile: PlayerProfile; token: string } {
    const cleanName = (usernameInput || '')
      .trim()
      .replace(/[^a-zA-Z0-9_\- ]/g, '')
      .slice(0, 16);
    const suffix = crypto.randomInt(1000, 9999);
    const username = cleanName.length >= 2 ? cleanName : `Player_${suffix}`;
    const id = `usr_${crypto.randomUUID().slice(0, 12)}`;
    const token = crypto.randomBytes(24).toString('hex');
    const starterSkin: CharacterSkin = { ...DEFAULT_SKIN };

    const user: StoredUser = {
      id,
      username,
      avatarColor: starterSkin.bodyColor,
      level: 1,
      xp: 0,
      coins: 2000,
      wins: 0,
      matchesPlayed: 0,
      revives: 0,
      bestTimes: {},
      unlockedCosmetics: starterUnlocks(),
      claimedPassTiers: [],
      equippedSkin: starterSkin,
      equippedCar: { ...DEFAULT_CAR_CONFIG },
      isGuest: true,
      token,
      createdAt: new Date().toISOString(),
      testCoins2000Granted: true,
    };

    this.db.users[id] = user;
    this.tokenIndex.set(token, id);
    this.save();
    return { profile: this.sanitizeProfile(user), token };
  }

  public register(
    usernameRaw: string,
    password: string,
  ): { profile: PlayerProfile; token: string } | { error: string } {
    const username = usernameRaw.trim().slice(0, 18);
    if (username.length < 3) {
      return { error: 'Il nome utente deve avere almeno 3 caratteri.' };
    }
    if (!password || password.length < 4) {
      return { error: 'La password deve avere almeno 4 caratteri.' };
    }
    const exists = Object.values(this.db.users).some(
      (u) => !u.isGuest && u.username.toLowerCase() === username.toLowerCase(),
    );
    if (exists) {
      return { error: 'Nome utente già registrato.' };
    }

    const id = `usr_${crypto.randomUUID().slice(0, 12)}`;
    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = this.hashPassword(password, salt);
    const token = crypto.randomBytes(24).toString('hex');

    const user: StoredUser = {
      id,
      username,
      avatarColor: DEFAULT_SKIN.bodyColor,
      level: 1,
      xp: 0,
      coins: 2000,
      wins: 0,
      matchesPlayed: 0,
      revives: 0,
      bestTimes: {},
      unlockedCosmetics: starterUnlocks(),
      claimedPassTiers: [],
      equippedSkin: { ...DEFAULT_SKIN },
      equippedCar: { ...DEFAULT_CAR_CONFIG },
      isGuest: false,
      passwordHash,
      salt,
      token,
      createdAt: new Date().toISOString(),
      testCoins2000Granted: true,
    };

    this.db.users[id] = user;
    this.tokenIndex.set(token, id);
    this.save();
    return { profile: this.sanitizeProfile(user), token };
  }

  public login(
    usernameRaw: string,
    password: string,
  ): { profile: PlayerProfile; token: string } | { error: string } {
    const username = usernameRaw.trim();
    const user = Object.values(this.db.users).find(
      (u) => !u.isGuest && u.username.toLowerCase() === username.toLowerCase(),
    );
    if (!user || !user.passwordHash || !user.salt) {
      return { error: 'Credenziali non valide.' };
    }
    const candidate = this.hashPassword(password, user.salt);
    const match = crypto.timingSafeEqual(
      Buffer.from(candidate, 'hex'),
      Buffer.from(user.passwordHash, 'hex'),
    );
    if (!match) {
      return { error: 'Credenziali non valide.' };
    }
    return { profile: this.sanitizeProfile(user), token: user.token };
  }

  public updateUsername(token: string, newName: string): PlayerProfile | null {
    const id = this.tokenIndex.get(token);
    if (!id) return null;
    const u = this.db.users[id];
    if (!u) return null;
    const clean = newName.trim().slice(0, 18);
    if (clean.length >= 2) {
      u.username = clean;
      this.save();
    }
    return this.sanitizeProfile(u);
  }

  public updateSkin(token: string, skin: CharacterSkin): PlayerProfile | null {
    const id = this.tokenIndex.get(token);
    if (!id) return null;
    const u = this.db.users[id];
    if (!u) return null;
    u.unlockedCosmetics = normalizeUnlocked(u.unlockedCosmetics);
    u.equippedSkin = normalizeSkin(skin, u.unlockedCosmetics);
    u.avatarColor = u.equippedSkin.bodyColor;
    this.save();
    return this.sanitizeProfile(u);
  }

  public updateCar(token: string, car: Partial<CarConfig>): PlayerProfile | null {
    const id = this.tokenIndex.get(token);
    if (!id) return null;
    const u = this.db.users[id];
    if (!u) return null;
    u.unlockedCosmetics = normalizeUnlocked(u.unlockedCosmetics);
    const normalized = normalizeCarConfig(car);
    const modelDef = getCarModelDef(normalized.modelId);
    if (modelDef.price > 0 && !u.unlockedCosmetics.includes(modelDef.id)) {
      const prevValid = normalizeCarConfig(u.equippedCar);
      const prevDef = getCarModelDef(prevValid.modelId);
      normalized.modelId =
        prevDef.price === 0 || u.unlockedCosmetics.includes(prevDef.id)
          ? prevDef.id
          : DEFAULT_CAR_CONFIG.modelId;
    }
    u.equippedCar = normalized;
    this.save();
    return this.sanitizeProfile(u);
  }

  public unlockCosmetic(
    token: string,
    itemId: string,
  ): { profile: PlayerProfile } | { error: string } {
    const id = this.tokenIndex.get(token);
    if (!id) return { error: 'Utente non autenticato.' };
    const u = this.db.users[id];
    if (!u) return { error: 'Utente non trovato.' };

    const animal = ANIMAL_CHARACTERS.find((c) => c.id === itemId);
    const carModel = CAR_MODELS.find((c) => c.id === itemId);
    const price = animal ? animal.price : carModel ? carModel.price : -1;
    if (price < 0) return { error: 'Elemento non valido.' };

    u.unlockedCosmetics = normalizeUnlocked(u.unlockedCosmetics);
    if (u.unlockedCosmetics.includes(itemId)) {
      return { profile: this.sanitizeProfile(u) };
    }
    if (u.coins < price) {
      return { error: 'Monete insufficienti.' };
    }
    u.coins -= price;
    u.unlockedCosmetics.push(itemId);
    this.save();
    return { profile: this.sanitizeProfile(u) };
  }

  public claimBattlePassTier(
    token: string,
    tierNum: number,
  ):
    | {
        profile: PlayerProfile;
        rewardType: 'coins' | 'mystery_skin';
        coinsGranted: number;
        unlockedSkinId?: string;
      }
    | { error: string } {
    const id = this.tokenIndex.get(token);
    if (!id) return { error: 'Utente non autenticato.' };
    const u = this.db.users[id];
    if (!u) return { error: 'Utente non trovato.' };

    const tierDef = BATTLE_PASS_TIERS.find((t) => t.tier === tierNum);
    if (!tierDef) return { error: 'Livello Battle Pass non valido.' };

    u.claimedPassTiers = Array.isArray(u.claimedPassTiers) ? u.claimedPassTiers : [];
    if (u.claimedPassTiers.includes(tierNum)) {
      return { error: 'Ricompensa già riscattata.' };
    }

    const pts = getBattlePassPoints(u);
    if (pts < tierDef.pointsRequired) {
      return { error: `Servono ${tierDef.pointsRequired} punti Pass.` };
    }

    u.claimedPassTiers.push(tierNum);
    u.unlockedCosmetics = normalizeUnlocked(u.unlockedCosmetics);

    if (tierDef.rewardType === 'mystery_skin') {
      const lockedPool = ANIMAL_CHARACTERS.filter(
        (a) => !u.unlockedCosmetics.includes(a.id),
      );
      if (lockedPool.length > 0) {
        const pick = lockedPool[crypto.randomInt(0, lockedPool.length)];
        u.unlockedCosmetics.push(pick.id);
        this.save();
        return {
          profile: this.sanitizeProfile(u),
          rewardType: 'mystery_skin',
          coinsGranted: 0,
          unlockedSkinId: pick.id,
        };
      }
      const fallbackCoins = tierDef.coinsAmount ?? 150;
      u.coins += fallbackCoins;
      this.save();
      return {
        profile: this.sanitizeProfile(u),
        rewardType: 'coins',
        coinsGranted: fallbackCoins,
      };
    }

    const coinsGranted = tierDef.coinsAmount ?? 50;
    u.coins += coinsGranted;
    this.save();
    return {
      profile: this.sanitizeProfile(u),
      rewardType: 'coins',
      coinsGranted,
    };
  }

  public recordMatchReward(
    playerId: string,
    opts: {
      won: boolean;
      xpEarned: number;
      coinsEarned: number;
      revives?: number;
      worldId?: WorldId;
      finishTimeMs?: number | null;
    },
  ): PlayerProfile | null {
    const u = this.db.users[playerId];
    if (!u) return null;

    u.matchesPlayed += 1;
    if (opts.won) u.wins += 1;
    if (opts.revives) u.revives += opts.revives;
    u.coins += opts.coinsEarned;
    u.xp += opts.xpEarned;

    while (u.xp >= u.level * 120) {
      u.xp -= u.level * 120;
      u.level += 1;
    }

    if (opts.worldId && opts.finishTimeMs && opts.finishTimeMs > 0) {
      const prev = u.bestTimes[opts.worldId];
      if (!prev || opts.finishTimeMs < prev) {
        u.bestTimes[opts.worldId] = opts.finishTimeMs;
      }
    }

    this.save();
    return this.sanitizeProfile(u);
  }

  public addLeaderboardEntry(entry: Omit<LeaderboardEntry, 'id' | 'createdAt'>): LeaderboardEntry {
    const record: LeaderboardEntry = {
      ...entry,
      id: `lb_${crypto.randomUUID().slice(0, 10)}`,
      createdAt: new Date().toISOString(),
    };
    this.db.leaderboards.push(record);
    this.db.leaderboards.sort((a, b) => a.timeMs - b.timeMs);
    this.db.leaderboards = this.db.leaderboards.slice(0, 200);
    this.save();
    return record;
  }

  public getLeaderboards(worldId?: WorldId): LeaderboardEntry[] {
    const list = worldId
      ? this.db.leaderboards.filter((l) => l.worldId === worldId)
      : this.db.leaderboards;
    return list.slice(0, 30);
  }
}

export const storage = new StorageService();
