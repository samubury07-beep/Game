import React, { useEffect, useRef } from 'react';
import {
  ArcRotateCamera,
  Camera,
  Engine,
  Scene,
  Vector2,
  Vector3,
} from '@babylonjs/core';
import { BabylonCarRig, buildBabylonCarRig } from '../game/babylonCarRig.ts';
import {
  buildGarageStudioEnvironment,
  GarageStudioHandle,
} from '../game/babylonGarageStudio.ts';
import {
  detectRecommendedQuality,
  detectSoftwareGlCached,
  getMaxDprForQuality,
  isMobileDevice,
} from '../game/qualityDetect.ts';
import {
  CarConfig,
  CharacterSkin,
  DEFAULT_CAR_CONFIG,
  normalizeCarConfig,
} from '../shared/types.ts';

interface CarStudio3DProps {
  carConfig: CarConfig;
  skin?: CharacterSkin;
  previewMotion?: boolean;
}

const CarStudio3DInner: React.FC<CarStudio3DProps> = ({
  carConfig,
  skin = { characterId: 'fox', bodyColor: '#F97316' },
  previewMotion = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<Scene | null>(null);
  const studioRef = useRef<GarageStudioHandle | null>(null);
  const rigRef = useRef<BabylonCarRig | null>(null);
  const previewMotionRef = useRef(previewMotion);

  previewMotionRef.current = previewMotion;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const isSoft = detectSoftwareGlCached();
    const recQuality = detectRecommendedQuality();
    const mobile = isMobileDevice();
    const canvas = document.createElement('canvas');
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    canvas.style.touchAction = 'none';
    container.appendChild(canvas);

    const onContextLost = (e: Event) => {
      e.preventDefault();
    };
    canvas.addEventListener('webglcontextlost', onContextLost);

    const engine = new Engine(canvas, !isSoft && recQuality !== 'low', {
      preserveDrawingBuffer: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    if (isSoft) {
      engine.setHardwareScalingLevel(1.25);
    } else {
      const dpr = Math.min(window.devicePixelRatio || 1, getMaxDprForQuality(recQuality));
      engine.setHardwareScalingLevel(1 / dpr);
    }

    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    sceneRef.current = scene;

    const camera = new ArcRotateCamera(
      'car_studio_cam',
      Math.PI * 0.28,
      1.15,
      5.8,
      new Vector3(0, 0.36, 0),
      scene,
    );
    camera.attachControl(canvas, false);
    camera.lowerRadiusLimit = 4.0;
    camera.upperRadiusLimit = 9.5;
    camera.lowerBetaLimit = 0.72;
    camera.upperBetaLimit = 1.44;
    camera.panningSensibility = 0;
    camera.inertia = 0.85;

    const syncCameraFraming = () => {
      const w = Math.max(1, container.clientWidth || window.innerWidth);
      const h = Math.max(1, container.clientHeight || window.innerHeight);
      const aspect = w / h;
      if (w < 640) {
        // Portrait phone: panel is at the bottom (~38%) + info bar right above it
        camera.fovMode = Camera.FOVMODE_HORIZONTAL_FIXED;
        camera.fov = 0.72;
        camera.radius = aspect < 0.65 ? 6.2 : 5.75;
        camera.setTarget(new Vector3(0, 0.34, 0));
        camera.targetScreenOffset = new Vector2(0, 0.52);
      } else {
        // Landscape / Desktop: slim right customization column + info card at bottom of car area
        camera.fovMode = Camera.FOVMODE_VERTICAL_FIXED;
        camera.fov = 0.6;
        camera.radius = aspect > 1.45 ? 5.25 : 5.55;
        camera.setTarget(new Vector3(0, 0.36, 0));
        const shiftX = aspect > 1.55 ? -0.72 : -0.54;
        const shiftY = h <= 580 ? 0.18 : 0.14;
        camera.targetScreenOffset = new Vector2(shiftX, shiftY);
      }
    };
    syncCameraFraming();

    const studio = buildGarageStudioEnvironment(scene, {
      floorRadius: 28,
      pads: [{ x: 0, y: 0, z: 0, diameter: 4.3, rimColor: '#38BDF8' }],
      enableShadows: !isSoft && !mobile && recQuality === 'high',
    });
    studioRef.current = studio;

    let disposed = false;
    let last = performance.now();
    let elapsed = 0;
    let softTimer = 0;

    const step = () => {
      if (disposed || document.hidden) return;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.005, (now - last) / 1000));
      last = now;
      elapsed += dt;

      if (rigRef.current) {
        const motion = previewMotionRef.current;
        rigRef.current.root.rotation.y += dt * 0.32;
        rigRef.current.updateState({
          speed: motion ? 22 : 0,
          steer: motion ? Math.sin(elapsed * 2.2) * 0.25 : 0.14,
          drifting: false,
          turboTimer: motion ? 0.5 : 0,
          shieldTimer: 0,
          hitTimer: 0,
          repairTimer: 0,
          destroyedTimer: 0,
          invulnTimer: 0,
          time: elapsed,
          dt,
        });
      }
      scene.render();
    };

    if (isSoft) {
      const tickSoft = () => {
        if (disposed) return;
        step();
        softTimer = window.setTimeout(tickSoft, 55);
      };
      softTimer = window.setTimeout(tickSoft, 16);
    } else {
      engine.runRenderLoop(step);
    }

    const onResize = () => {
      engine.resize();
      syncCameraFraming();
    };
    window.addEventListener('resize', onResize);

    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            engine.resize();
            syncCameraFraming();
          })
        : null;
    ro?.observe(container);

    return () => {
      disposed = true;
      clearTimeout(softTimer);
      engine.stopRenderLoop();
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
      canvas.removeEventListener('webglcontextlost', onContextLost);
      rigRef.current?.dispose();
      studioRef.current?.dispose();
      studioRef.current = null;
      scene.dispose();
      engine.dispose();
      sceneRef.current = null;
      if (canvas.parentElement === container) {
        container.removeChild(canvas);
      }
    };
  }, []);

  const normalized = normalizeCarConfig(carConfig || DEFAULT_CAR_CONFIG);
  const configKey = `${normalized.modelId}_${normalized.bodyColor}_${normalized.paintFinish}_${normalized.wheelId}_${normalized.rimColor}_${normalized.spoilerId}_${normalized.decalId}_${normalized.trailId}_${skin.characterId}_${skin.bodyColor || ''}`;

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const prevRot = rigRef.current?.root.rotation.y ?? 0.35;
    rigRef.current?.dispose();
    const rig = buildBabylonCarRig(
      scene,
      normalized,
      skin,
      studioRef.current?.shadowGen ?? null,
      'studio_car',
      { lowDetail: detectRecommendedQuality() === 'low' },
    );
    rig.root.scaling.setAll(0.82);
    rig.root.rotation.y = prevRot;
    rigRef.current = rig;
  }, [configKey]);

  return (
    <div
      ref={containerRef}
      className="w-full h-full cursor-grab active:cursor-grabbing touch-none"
      aria-label="Anteprima 3D automobile e pilota"
    />
  );
};

export const CarStudio3D = React.memo(CarStudio3DInner);
