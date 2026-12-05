import React, { useEffect, useRef } from 'react';
import {
  ArcRotateCamera,
  Camera,
  Engine,
  Scene,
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
  GraphicsQuality,
  normalizeCarConfig,
} from '../shared/types.ts';

interface LobbyPanorama3DProps {
  skin: CharacterSkin;
  carConfig?: CarConfig;
  quality?: GraphicsQuality;
}

const LobbyPanorama3DInner: React.FC<LobbyPanorama3DProps> = ({
  skin,
  carConfig,
  quality,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<Scene | null>(null);
  const studioRef = useRef<GarageStudioHandle | null>(null);
  const carRigRef = useRef<BabylonCarRig | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const isSoft = detectSoftwareGlCached();
    const effQuality = quality || detectRecommendedQuality();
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

    let engine: Engine;
    try {
      engine = new Engine(canvas, !isSoft && effQuality !== 'low', {
        preserveDrawingBuffer: false,
        stencil: false,
        powerPreference: 'high-performance',
      });
    } catch {
      if (canvas.parentElement === container) {
        container.removeChild(canvas);
      }
      return;
    }
    if (isSoft) {
      engine.setHardwareScalingLevel(1.25);
    } else {
      const dpr = Math.min(window.devicePixelRatio || 1, getMaxDprForQuality(effQuality));
      engine.setHardwareScalingLevel(1 / dpr);
    }

    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    sceneRef.current = scene;

    const camera = new ArcRotateCamera(
      'home_car_cam',
      Math.PI * 0.31,
      1.2,
      6.45,
      new Vector3(0, 0.42, 0),
      scene,
    );
    camera.attachControl(canvas, false);
    camera.panningSensibility = 0;
    camera.inertia = 0.85;
    camera.lowerBetaLimit = 0.78;
    camera.upperBetaLimit = 1.44;
    camera.wheelPrecision = 40;

    const syncCameraFraming = () => {
      const w = Math.max(1, container.clientWidth || window.innerWidth);
      const h = Math.max(1, container.clientHeight || window.innerHeight);
      const aspect = w / h;
      if (aspect < 1.0) {
        camera.fovMode = Camera.FOVMODE_HORIZONTAL_FIXED;
        camera.fov = 0.68;
        camera.lowerRadiusLimit = 5.4;
        camera.upperRadiusLimit = 8.4;
        camera.radius = 6.7;
        camera.setTarget(new Vector3(0, 0.36, 0));
      } else {
        camera.fovMode = Camera.FOVMODE_VERTICAL_FIXED;
        camera.fov = aspect < 1.35 ? 0.64 : 0.62;
        camera.lowerRadiusLimit = 5.0;
        camera.upperRadiusLimit = 7.8;
        camera.radius = h < 580 ? 6.65 : 6.15;
        camera.setTarget(new Vector3(0, 0.42, 0));
      }
    };
    syncCameraFraming();

    const studio = buildGarageStudioEnvironment(scene, {
      floorRadius: 32,
      pads: [{ x: 0, y: 0, z: 0, diameter: 4.5, rimColor: '#38BDF8' }],
      enableShadows: !isSoft && !mobile && effQuality === 'high',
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

      if (carRigRef.current) {
        carRigRef.current.updateState({
          speed: 0,
          steer: Math.sin(elapsed * 0.7) * 0.14,
          drifting: false,
          turboTimer: 0,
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
    const ro = new ResizeObserver(onResize);
    ro.observe(container);

    return () => {
      disposed = true;
      clearTimeout(softTimer);
      engine.stopRenderLoop();
      ro.disconnect();
      window.removeEventListener('resize', onResize);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      carRigRef.current?.dispose();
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

  const normalizedCar = normalizeCarConfig(carConfig || DEFAULT_CAR_CONFIG);
  const carKey = `${normalizedCar.modelId}_${normalizedCar.bodyColor}_${normalizedCar.paintFinish}_${normalizedCar.wheelId}_${normalizedCar.rimColor}_${normalizedCar.spoilerId}_${normalizedCar.decalId}_${normalizedCar.trailId}_${skin.characterId}_${skin.bodyColor || ''}`;

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    carRigRef.current?.dispose();

    const rig = buildBabylonCarRig(
      scene,
      normalizedCar,
      skin,
      studioRef.current?.shadowGen ?? null,
      'home_showcase_car',
      { lowDetail: (quality || detectRecommendedQuality()) === 'low' },
    );
    rig.root.position.set(0, 0.02, 0.02);
    rig.root.scaling.setAll(0.92);
    rig.root.rotation.y = 0.28;
    carRigRef.current = rig;
  }, [carKey]);

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 w-full h-full pointer-events-auto cursor-grab active:cursor-grabbing touch-none"
      aria-label="Anteprima 3D auto e pilota"
    />
  );
};

export const LobbyPanorama3D = React.memo(LobbyPanorama3DInner);
