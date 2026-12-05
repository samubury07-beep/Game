import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { MultiplayerManager } from './server/multiplayer.ts';
import { storage } from './server/storage.ts';
import type { WorldId } from './src/shared/types.ts';

const PORT = Number(process.env.PORT) || 3000;

async function bootstrap() {
  const app = express();
  app.use(express.json({ limit: '512kb' }));

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Auth & Profile REST API
  app.post('/api/auth/guest', (req, res) => {
    const { username } = req.body || {};
    const result = storage.createGuest(typeof username === 'string' ? username : undefined);
    res.json(result);
  });

  app.post('/api/auth/register', (req, res) => {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Dati mancanti.' });
      return;
    }
    const result = storage.register(username, password);
    if ('error' in result) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  app.post('/api/auth/login', (req, res) => {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Dati mancanti.' });
      return;
    }
    const result = storage.login(username, password);
    if ('error' in result) {
      res.status(401).json(result);
      return;
    }
    res.json(result);
  });

  app.get('/api/profile', (req, res) => {
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const profile = storage.getUserByToken(token);
    if (!profile) {
      res.status(401).json({ error: 'Non autenticato.' });
      return;
    }
    res.json({ profile });
  });

  app.put('/api/profile/name', (req, res) => {
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const { username } = req.body || {};
    if (typeof username !== 'string') {
      res.status(400).json({ error: 'Nome non valido.' });
      return;
    }
    const profile = storage.updateUsername(token, username);
    if (!profile) {
      res.status(401).json({ error: 'Non autenticato.' });
      return;
    }
    res.json({ profile });
  });

  app.put('/api/profile/skin', (req, res) => {
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const { skin } = req.body || {};
    if (!skin || typeof skin !== 'object') {
      res.status(400).json({ error: 'Skin non valida.' });
      return;
    }
    const profile = storage.updateSkin(token, skin);
    if (!profile) {
      res.status(401).json({ error: 'Non autenticato.' });
      return;
    }
    res.json({ profile });
  });

  app.put('/api/profile/car', (req, res) => {
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const { car } = req.body || {};
    if (!car || typeof car !== 'object') {
      res.status(400).json({ error: 'Configurazione auto non valida.' });
      return;
    }
    const profile = storage.updateCar(token, car);
    if (!profile) {
      res.status(401).json({ error: 'Non autenticato.' });
      return;
    }
    res.json({ profile });
  });

  app.post('/api/profile/unlock', (req, res) => {
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const { itemId } = req.body || {};
    if (typeof itemId !== 'string') {
      res.status(400).json({ error: 'ID oggetto non valido.' });
      return;
    }
    const result = storage.unlockCosmetic(token, itemId);
    if ('error' in result) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  app.post('/api/battlepass/claim', (req, res) => {
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const { tier } = req.body || {};
    if (typeof tier !== 'number') {
      res.status(400).json({ error: 'Livello Battle Pass non valido.' });
      return;
    }
    const result = storage.claimBattlePassTier(token, tier);
    if ('error' in result) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  app.post('/api/training/complete', (req, res) => {
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const user = storage.getUserByToken(token);
    if (!user) {
      res.status(401).json({ error: 'Non autenticato.' });
      return;
    }
    const { worldId, mode, finishTimeMs, won } = req.body || {};
    const resolvedWorldId: WorldId =
      worldId === 'circuit'
        ? 'circuit'
        : worldId === 'complex'
          ? 'complex'
          : worldId === 'lab'
            ? 'lab'
            : 'island';
    const validTime = typeof finishTimeMs === 'number' && finishTimeMs > 1000 ? Math.round(finishTimeMs) : null;
    const isTimeTrial = mode === 'timetrial';
    const isSoloRace = mode === 'solo_race';
    const isInfection = mode === 'infection';
    const isHideSeek = mode === 'hideseek';
    const isCarChaos = mode === 'carchaos';
    const didWin = isTimeTrial || ((isSoloRace || isInfection || isHideSeek || isCarChaos) && Boolean(won));

    if (validTime && (isTimeTrial || isCarChaos)) {
      storage.addLeaderboardEntry({
        worldId: resolvedWorldId,
        mode: isCarChaos ? 'Car Chaos Solo' : 'Gara a Tempo',
        teamName: isCarChaos ? 'Gran Premio' : 'Solo Speedrun',
        playerNames: [user.username],
        timeMs: validTime,
      });
    }

    const xpEarned = isCarChaos ? (didWin ? 110 : 50) : isSoloRace ? (didWin ? 100 : 45) : isTimeTrial ? 80 : 40;
    const coinsEarned = isCarChaos ? (didWin ? 90 : 40) : isSoloRace ? (didWin ? 80 : 35) : isTimeTrial ? 65 : 30;

    const updated = storage.recordMatchReward(user.id, {
      won: didWin,
      xpEarned,
      coinsEarned,
      worldId: resolvedWorldId,
      finishTimeMs: validTime,
    });
    res.json({ profile: updated, xpEarned, coinsEarned, won: didWin });
  });

  app.get('/api/leaderboards', (req, res) => {
    const worldId = req.query.worldId as WorldId | undefined;
    res.json({ entries: storage.getLeaderboards(worldId) });
  });

  const server = http.createServer(app);
  const multiplayer = new MultiplayerManager(server);

  app.get('/api/rooms', (_req, res) => {
    res.json({ rooms: multiplayer.getPublicRooms() });
  });

  // Always serve 3D models & textures directly (never fall back to index.html)
  app.use(
    '/models',
    express.static(path.resolve(process.cwd(), 'public/models'), {
      fallthrough: false,
      maxAge: process.env.NODE_ENV === 'production' ? '7d' : 0,
    }),
  );

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true' ? { server } : false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Chained Chaos server running on http://0.0.0.0:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});
