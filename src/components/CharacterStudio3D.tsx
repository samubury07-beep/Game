import React, { useEffect, useRef } from 'react';
import {
  ArcRotateCamera,
  Color3,
  Color4,
  DirectionalLight,
  Engine,
  HemisphericLight,
  Scene,
  ShadowGenerator,
  Vector3,
} from '@babylonjs/core';
import {
  BabylonAnimalRig,
  buildBabylonAnimalRig,
  updateBabylonAnimalPose,
} from '../game/babylonAnimalCharacter.ts';
import { buildCalmSkyCloudsScene, PanoramaHandle } from '../game/babylonWorlds.ts';
import { CharacterSkin } from '../shared/types.ts';

interface CharacterStudio3DProps {
  skin: CharacterSkin;
}

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export const CharacterStudio3D: React.FC<CharacterStudio3DProps> = ({ skin }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<Scene | null>(null);
  const shadowRef = useRef<ShadowGenerator | null>(null);
  const rigRef = useRef<BabylonAnimalRig | null>(null);
  const skyRef = useRef<PanoramaHandle | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const isSoft = detectSoftwareGl();
    const canvas = document.createElement('canvas');
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    canvas.style.touchAction = 'none';
    container.appendChild(canvas);

    const engine = new Engine(canvas, !isSoft, {
      preserveDrawingBuffer: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    if (!isSoft) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      engine.setHardwareScalingLevel(1 / dpr);
    }

    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    scene.clearColor = new Color4(0.92, 0.35, 0.05, 1);
    sceneRef.current = scene;

    const camera = new ArcRotateCamera(
      'studio_cam',
      Math.PI * 0.44,
      1.3,
      5.1,
      new Vector3(0, 0.52, 0),
      scene,
    );
    camera.attachControl(canvas, false);
    camera.lowerRadiusLimit = 3.6;
    camera.upperRadiusLimit = 7.2;
    camera.lowerBetaLimit = 0.88;
    camera.upperBetaLimit = 1.55;
    camera.panningSensibility = 0;
    camera.inertia = 0.84;

    const syncCameraFraming = () => {
      const w = Math.max(1, container.clientWidth || window.innerWidth);
      const h = Math.max(1, container.clientHeight || window.innerHeight);
      const aspect = w / h;
      if (aspect >= 1.15) {
        camera.fov = 0.68;
        camera.radius = 5.1;
        camera.setTarget(new Vector3(0, 0.52, 0));
      } else {
        camera.fov = 0.74;
        camera.radius = 5.75;
        camera.setTarget(new Vector3(0, 0.48, 0));
      }
    };
    syncCameraFraming();

    const hemi = new HemisphericLight('studio_hemi', new Vector3(0, 1, 0), scene);
    hemi.intensity = 1.32;
    hemi.diffuse = Color3.FromHexString('#FFF7ED');
    hemi.groundColor = Color3.FromHexString('#FDBA74');

    const key = new DirectionalLight('studio_key', new Vector3(-0.32, -0.85, -0.42), scene);
    key.position = new Vector3(5, 11, 7);
    key.intensity = 1.85;
    key.diffuse = Color3.FromHexString('#FEF3C7');

    let shadowGen: ShadowGenerator | null = null;
    if (!isSoft) {
      shadowGen = new ShadowGenerator(1024, key);
      shadowGen.usePercentageCloserFiltering = true;
      shadowGen.bias = 0.0008;
      shadowRef.current = shadowGen;
    }

    skyRef.current = buildCalmSkyCloudsScene(scene, 'medium');

    let disposed = false;
    let last = performance.now();
    let elapsed = 0;
    let softTimer = 0;

    const step = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.005, (now - last) / 1000));
      last = now;
      elapsed += dt;

      if (rigRef.current) {
        updateBabylonAnimalPose(rigRef.current, 'idle', elapsed, dt, 0);
      }
      skyRef.current?.update(elapsed, dt);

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

    return () => {
      disposed = true;
      clearTimeout(softTimer);
      engine.stopRenderLoop();
      window.removeEventListener('resize', onResize);
      rigRef.current?.dispose();
      skyRef.current?.dispose();
      shadowGen?.dispose();
      scene.dispose();
      engine.dispose();
      sceneRef.current = null;
      if (canvas.parentElement === container) {
        container.removeChild(canvas);
      }
    };
  }, []);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    rigRef.current?.dispose();
    const rig = buildBabylonAnimalRig(
      scene,
      skin,
      skin.bodyColor || '#F97316',
      shadowRef.current,
      'studio_animal',
      false,
    );
    rig.root.scaling.setAll(0.78);
    rigRef.current = rig;
  }, [skin.characterId]);

  return (
    <div
      ref={containerRef}
      className="w-full h-full cursor-grab active:cursor-grabbing touch-none"
      aria-label="Anteprima 3D personaggio"
    />
  );
};
