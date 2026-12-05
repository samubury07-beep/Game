import { useEffect, useState } from 'react';
import {
  ArcRotateCamera,
  Color3,
  Color4,
  DirectionalLight,
  Engine,
  HemisphericLight,
  Scene,
  Vector3,
} from '@babylonjs/core';
import {
  CarConfig,
  CarModelId,
  CarPaintFinish,
  DEFAULT_CAR_CONFIG,
  getAnimalDef,
  getCarModelDef,
} from '../shared/types.ts';
import { buildBabylonAnimalRig, updateBabylonAnimalPose } from './babylonAnimalCharacter.ts';
import { buildBabylonCarRig } from './babylonCarRig.ts';

const carThumbCache = new Map<string, string>();
const animalThumbCache = new Map<string, string>();

type Job = () => Promise<void>;
const jobQueue: Job[] = [];
let workerRunning = false;

interface SharedThumbContext {
  canvas: HTMLCanvasElement;
  engine: Engine;
  scene: Scene;
  camera: ArcRotateCamera;
}

let sharedCtx: SharedThumbContext | null = null;

function getSharedContext(width: number, height: number): SharedThumbContext {
  if (!sharedCtx || sharedCtx.scene.isDisposed) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const engine = new Engine(canvas, true, {
      preserveDrawingBuffer: true,
      stencil: false,
      alpha: true,
      powerPreference: 'default',
    });

    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    scene.clearColor = new Color4(0.05, 0.14, 0.36, 0);

    const camera = new ArcRotateCamera(
      'thumb_cam',
      Math.PI * 0.25,
      1.12,
      4.4,
      new Vector3(0, 0.46, 0),
      scene,
    );
    camera.fov = 0.6;

    const hemi = new HemisphericLight('thumb_hemi', new Vector3(0, 1, 0), scene);
    hemi.intensity = 1.65;
    hemi.diffuse = Color3.FromHexString('#FFFFFF');
    hemi.groundColor = Color3.FromHexString('#1E3A8A');

    const key = new DirectionalLight('thumb_key', new Vector3(-0.38, -0.78, -0.52), scene);
    key.intensity = 2.25;
    key.diffuse = Color3.FromHexString('#FFFFFF');

    const rim = new DirectionalLight('thumb_rim', new Vector3(0.45, -0.35, 0.68), scene);
    rim.intensity = 1.1;
    rim.diffuse = Color3.FromHexString('#38BDF8');

    sharedCtx = { canvas, engine, scene, camera };
  }

  if (sharedCtx.canvas.width !== width || sharedCtx.canvas.height !== height) {
    sharedCtx.canvas.width = width;
    sharedCtx.canvas.height = height;
    sharedCtx.engine.setSize(width, height, true);
  }

  return sharedCtx;
}

async function waitWithTimeout(p: Promise<void>, ms: number): Promise<void> {
  await Promise.race([
    p.catch(() => undefined),
    new Promise<void>((res) => window.setTimeout(res, ms)),
  ]);
}

function enqueueJob(job: Job): void {
  jobQueue.push(job);
  if (!workerRunning) {
    void drainQueue();
  }
}

async function drainQueue(): Promise<void> {
  if (workerRunning) return;
  workerRunning = true;
  try {
    while (jobQueue.length > 0) {
      const next = jobQueue.shift();
      if (next) {
        try {
          await next();
        } catch {
          // ignore snapshot error cleanly
        }
      }
      await new Promise((res) => window.setTimeout(res, 8));
    }
  } finally {
    workerRunning = false;
  }
}

const CAR_THUMB_FRAMING: Record<CarModelId, { radius: number; targetY: number; alpha: number; beta: number }> = {
  kart: { radius: 3.35, targetY: 0.40, alpha: Math.PI * 0.24, beta: 1.08 },
  hatchback_sports: { radius: 4.05, targetY: 0.46, alpha: Math.PI * 0.25, beta: 1.09 },
  sedan_sports: { radius: 4.2, targetY: 0.44, alpha: Math.PI * 0.25, beta: 1.09 },
  race: { radius: 4.3, targetY: 0.42, alpha: Math.PI * 0.24, beta: 1.08 },
  race_future: { radius: 4.35, targetY: 0.44, alpha: Math.PI * 0.24, beta: 1.08 },
  police: { radius: 4.25, targetY: 0.46, alpha: Math.PI * 0.25, beta: 1.09 },
  suv: { radius: 4.5, targetY: 0.54, alpha: Math.PI * 0.25, beta: 1.1 },
  truck: { radius: 4.65, targetY: 0.56, alpha: Math.PI * 0.25, beta: 1.1 },
};

function makeCarThumbKey(
  modelId: CarModelId,
  bodyColor: string,
  paintFinish: CarPaintFinish,
  extra?: Partial<CarConfig>,
): string {
  return [
    'v3',
    modelId,
    bodyColor,
    paintFinish,
    extra?.wheelId ?? 'racing',
    extra?.rimColor ?? '#FACC15',
    extra?.spoilerId ?? (modelId === 'kart' || modelId === 'truck' ? 'none' : 'gt_wing'),
    extra?.decalId ?? 'stripes',
  ].join('|');
}

export function getCachedCarThumbnail(
  modelId: CarModelId,
  bodyColor?: string,
  paintFinish: CarPaintFinish = 'gloss',
  extra?: Partial<CarConfig>,
): string | null {
  const def = getCarModelDef(modelId);
  const col = bodyColor || def.accentColor;
  return carThumbCache.get(makeCarThumbKey(modelId, col, paintFinish, extra)) ?? null;
}

export function getCachedAnimalThumbnail(characterId: string): string | null {
  return animalThumbCache.get(characterId) ?? null;
}

export function requestCarThumbnail(
  modelId: CarModelId,
  bodyColor: string | undefined,
  paintFinish: CarPaintFinish,
  onReady: (url: string) => void,
  extra?: Partial<CarConfig>,
): void {
  const def = getCarModelDef(modelId);
  const col = bodyColor || def.accentColor;
  const key = makeCarThumbKey(modelId, col, paintFinish, extra);
  const cached = carThumbCache.get(key);
  if (cached) {
    onReady(cached);
    return;
  }

  enqueueJob(async () => {
    const again = carThumbCache.get(key);
    if (again) {
      onReady(again);
      return;
    }

    const ctx = getSharedContext(320, 210);
    const frame = CAR_THUMB_FRAMING[modelId] || CAR_THUMB_FRAMING.race;
    ctx.camera.alpha = frame.alpha;
    ctx.camera.beta = frame.beta;
    ctx.camera.radius = frame.radius;
    ctx.camera.setTarget(new Vector3(0, frame.targetY, 0));

    const rig = buildBabylonCarRig(
      ctx.scene,
      {
        ...DEFAULT_CAR_CONFIG,
        ...extra,
        modelId,
        bodyColor: col,
        paintFinish,
        decalId: extra?.decalId ?? 'stripes',
        spoilerId:
          extra?.spoilerId ?? (modelId === 'kart' || modelId === 'truck' ? 'none' : 'gt_wing'),
      },
      { characterId: 'fox', bodyColor: '#F97316' },
      null,
      `thumb_car_${modelId}`,
    );

    try {
      if (rig.driverRig) {
        await waitWithTimeout(rig.driverRig.readyPromise, 2200);
      }
      rig.updateState({
        speed: 0,
        steer: 0.14,
        drifting: false,
        turboTimer: 0,
        shieldTimer: 0,
        hitTimer: 0,
        repairTimer: 0,
        destroyedTimer: 0,
        invulnTimer: 0,
        time: 0.25,
        dt: 0.016,
      });
      await waitWithTimeout(ctx.scene.whenReadyAsync(true), 1200);
      ctx.scene.render();
      ctx.scene.render();

      const url = ctx.canvas.toDataURL('image/png');
      if (url && url.length > 200) {
        carThumbCache.set(key, url);
        onReady(url);
      }
    } finally {
      rig.dispose();
    }
  });
}

export function requestAnimalThumbnail(
  characterId: string,
  onReady: (url: string) => void,
): void {
  const def = getAnimalDef(characterId);
  const cached = animalThumbCache.get(def.id);
  if (cached) {
    onReady(cached);
    return;
  }

  enqueueJob(async () => {
    const again = animalThumbCache.get(def.id);
    if (again) {
      onReady(again);
      return;
    }

    const ctx = getSharedContext(220, 220);
    ctx.camera.alpha = Math.PI * 0.42;
    ctx.camera.beta = 1.24;
    ctx.camera.radius = 2.65;
    ctx.camera.setTarget(new Vector3(0, 0.74, 0));

    const rig = buildBabylonAnimalRig(
      ctx.scene,
      { characterId: def.id, bodyColor: def.accentColor },
      def.accentColor,
      null,
      `thumb_char_${def.id}`,
      false,
      false,
    );

    try {
      await waitWithTimeout(rig.readyPromise, 2800);
      updateBabylonAnimalPose(rig, 'idle', 0.2, 0.016, 0);
      await waitWithTimeout(ctx.scene.whenReadyAsync(true), 1200);
      // Warm render pass so animation bones & hierarchy bounds settle before measuring
      ctx.scene.render();

      let minY = Infinity;
      let maxY = -Infinity;
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;

      rig.modelHolder.computeWorldMatrix(true);
      for (const msh of rig.meshes) {
        if (
          msh === rig.teamRing ||
          msh === rig.stunRing ||
          msh === rig.infectedMarker ||
          msh.name.includes('_knife_')
        ) {
          continue;
        }
        if (msh.getTotalVertices() <= 0) continue;
        msh.computeWorldMatrix(true);
        const bi = msh.getBoundingInfo();
        if (!bi) continue;
        const mn = bi.boundingBox.minimumWorld;
        const mx = bi.boundingBox.maximumWorld;
        if (mn.x < minX) minX = mn.x;
        if (mx.x > maxX) maxX = mx.x;
        if (mn.y < minY) minY = mn.y;
        if (mx.y > maxY) maxY = mx.y;
        if (mn.z < minZ) minZ = mn.z;
        if (mx.z > maxZ) maxZ = mx.z;
      }

      if (Number.isFinite(minY) && Number.isFinite(maxY) && maxY > minY + 0.05) {
        const spanY = maxY - minY;
        const spanXZ = Math.max(maxX - minX, maxZ - minZ);
        const fitDim = Math.max(spanY * 1.05, spanXZ * 1.18);
        const centerX = (minX + maxX) * 0.5;
        const centerY = (minY + maxY) * 0.5;
        const centerZ = (minZ + maxZ) * 0.5;
        const halfFov = Math.max(0.15, ctx.camera.fov * 0.5);
        ctx.camera.setTarget(new Vector3(centerX, centerY, centerZ));
        ctx.camera.radius = Math.max(2.15, Math.min(7.5, (fitDim * 0.56) / Math.tan(halfFov) * 1.3));
      }

      ctx.scene.render();
      ctx.scene.render();

      const url = ctx.canvas.toDataURL('image/png');
      if (url && url.length > 200) {
        animalThumbCache.set(def.id, url);
        onReady(url);
      }
    } finally {
      rig.dispose();
    }
  });
}

export function useCarThumbnail(
  modelId: CarModelId,
  bodyColor?: string,
  paintFinish: CarPaintFinish = 'gloss',
  extra?: Partial<CarConfig>,
): string | null {
  const def = getCarModelDef(modelId);
  const col = bodyColor || def.accentColor;
  const wheelId = extra?.wheelId;
  const rimColor = extra?.rimColor;
  const spoilerId = extra?.spoilerId;
  const decalId = extra?.decalId;

  const [url, setUrl] = useState<string | null>(() =>
    getCachedCarThumbnail(modelId, col, paintFinish, extra),
  );

  useEffect(() => {
    let active = true;
    const extraCfg: Partial<CarConfig> | undefined =
      wheelId || rimColor || spoilerId || decalId
        ? { wheelId, rimColor, spoilerId, decalId }
        : undefined;
    const cached = getCachedCarThumbnail(modelId, col, paintFinish, extraCfg);
    setUrl(cached);
    if (!cached) {
      requestCarThumbnail(
        modelId,
        col,
        paintFinish,
        (generated) => {
          if (active) setUrl(generated);
        },
        extraCfg,
      );
    }
    return () => {
      active = false;
    };
  }, [modelId, col, paintFinish, wheelId, rimColor, spoilerId, decalId]);

  return url;
}

export function useAnimalThumbnail(characterId: string): string | null {
  const [url, setUrl] = useState<string | null>(() => getCachedAnimalThumbnail(characterId));

  useEffect(() => {
    let active = true;
    const cached = getCachedAnimalThumbnail(characterId);
    setUrl(cached);
    if (!cached) {
      requestAnimalThumbnail(characterId, (generated) => {
        if (active) setUrl(generated);
      });
    }
    return () => {
      active = false;
    };
  }, [characterId]);

  return url;
}
