import {
  AnimationGroup,
  AssetContainer,
  Color3,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  SceneLoader,
  ShadowGenerator,
  StandardMaterial,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { AnimState, CharacterSkin, getAnimalDef } from '../shared/types.ts';

export interface BabylonAnimalRig {
  root: TransformNode;
  bodyPivot: TransformNode;
  modelHolder: TransformNode;
  teamRing: Mesh;
  stunRing: Mesh;
  infectedMarker: Mesh;
  knifeNode: TransformNode;
  animGroups: Map<string, AnimationGroup>;
  activeClip: string;
  rollPhase: number;
  meshes: Mesh[];
  disposed: boolean;
  readyPromise: Promise<void>;
  setHidden?: (hidden: boolean) => void;
  dispose: () => void;
}

const sceneContainerCache = new WeakMap<Scene, Map<string, Promise<AssetContainer>>>();

function loadAnimalContainer(scene: Scene, modelId: string): Promise<AssetContainer> {
  let map = sceneContainerCache.get(scene);
  if (!map) {
    map = new Map();
    sceneContainerCache.set(scene, map);
  }
  const existing = map.get(modelId);
  if (existing) return existing;

  const def = getAnimalDef(modelId);
  const fileName = def.modelUrl.split('/').pop() || 'fox.glb';
  const promise = SceneLoader.LoadAssetContainerAsync('/models/', fileName, scene).catch((err) => {
    map!.delete(modelId);
    throw err;
  });
  map.set(modelId, promise);
  return promise;
}

function applyCartoonOutline(mesh: Mesh, outlineWidth = 0.022): void {
  if (mesh.getTotalVertices() <= 0) return;
  mesh.renderOutline = true;
  mesh.outlineWidth = outlineWidth;
  mesh.outlineColor = Color3.FromHexString('#0F172A');
}

function buildEmergencyAnimalFallback(
  scene: Scene,
  parent: TransformNode,
  uid: string,
  accentColor: string,
  meshes: Mesh[],
  mats: (PBRMaterial | StandardMaterial)[],
): void {
  const furMat = new StandardMaterial(`${uid}_fb_fur`, scene);
  furMat.diffuseColor = Color3.FromHexString(accentColor);
  furMat.specularColor = new Color3(0.15, 0.15, 0.15);
  const whiteMat = new StandardMaterial(`${uid}_fb_wh`, scene);
  whiteMat.diffuseColor = Color3.FromHexString('#FFFBEB');
  const darkMat = new StandardMaterial(`${uid}_fb_dk`, scene);
  darkMat.diffuseColor = Color3.FromHexString('#0F172A');
  mats.push(furMat, whiteMat, darkMat);

  const torso = MeshBuilder.CreateSphere(`${uid}_fb_body`, { diameterX: 0.72, diameterY: 0.78, diameterZ: 0.68, segments: 12 }, scene);
  torso.position.y = 0.45;
  torso.material = furMat;
  torso.parent = parent;
  applyCartoonOutline(torso);

  const head = MeshBuilder.CreateSphere(`${uid}_fb_head`, { diameter: 0.74, segments: 14 }, scene);
  head.position.y = 1.04;
  head.material = furMat;
  head.parent = parent;
  applyCartoonOutline(head);

  const muzzle = MeshBuilder.CreateSphere(`${uid}_fb_muz`, { diameterX: 0.36, diameterY: 0.24, diameterZ: 0.26, segments: 10 }, scene);
  muzzle.position.set(0, 0.94, 0.3);
  muzzle.material = whiteMat;
  muzzle.parent = parent;

  for (const side of [-1, 1]) {
    const ear = MeshBuilder.CreateCylinder(`${uid}_fb_ear_${side}`, { height: 0.3, diameterTop: 0.04, diameterBottom: 0.22, tessellation: 10 }, scene);
    ear.position.set(side * 0.24, 1.44, 0);
    ear.rotation.z = -side * 0.2;
    ear.material = furMat;
    ear.parent = parent;

    const eye = MeshBuilder.CreateSphere(`${uid}_fb_eye_${side}`, { diameter: 0.11, segments: 8 }, scene);
    eye.position.set(side * 0.15, 1.09, 0.33);
    eye.material = darkMat;
    eye.parent = parent;

    const foot = MeshBuilder.CreateSphere(`${uid}_fb_foot_${side}`, { diameterX: 0.22, diameterY: 0.16, diameterZ: 0.3, segments: 8 }, scene);
    foot.position.set(side * 0.18, 0.08, 0.06);
    foot.material = darkMat;
    foot.parent = parent;
    meshes.push(ear, eye, foot);
  }
  meshes.push(torso, head, muzzle);
}

export function buildBabylonAnimalRig(
  scene: Scene,
  skin: CharacterSkin,
  teamColor: string,
  shadowGen?: ShadowGenerator | null,
  uid = 'char',
  showTeamRing = true,
  darkLitMode = false,
): BabylonAnimalRig {
  const root = new TransformNode(`${uid}_root`, scene);
  const bodyPivot = new TransformNode(`${uid}_pivot`, scene);
  bodyPivot.parent = root;

  const modelHolder = new TransformNode(`${uid}_holder`, scene);
  modelHolder.parent = bodyPivot;

  const animGroups = new Map<string, AnimationGroup>();
  const meshes: Mesh[] = [];
  const mats: (PBRMaterial | StandardMaterial)[] = [];

  const def = getAnimalDef(skin?.characterId);

  // Subtle team collar/ring around ground base so chained teammates are always identifiable
  const ringMat = new StandardMaterial(`${uid}_ring_m`, scene);
  ringMat.diffuseColor = Color3.FromHexString(teamColor);
  ringMat.emissiveColor = darkLitMode ? Color3.Black() : Color3.FromHexString(teamColor).scale(0.45);
  ringMat.disableLighting = !darkLitMode;
  mats.push(ringMat);

  const teamRing = MeshBuilder.CreateTorus(
    `${uid}_team_ring`,
    { diameter: 1.05, thickness: 0.06, tessellation: 20 },
    scene,
  );
  teamRing.position.y = 0.04;
  teamRing.material = ringMat;
  teamRing.parent = root;
  teamRing.isVisible = showTeamRing;
  meshes.push(teamRing);

  // KO Stun Halo
  const stunMat = new StandardMaterial(`${uid}_stun_m`, scene);
  stunMat.diffuseColor = Color3.FromHexString('#FACC15');
  stunMat.emissiveColor = darkLitMode ? Color3.Black() : Color3.FromHexString('#F59E0B');
  stunMat.disableLighting = !darkLitMode;
  mats.push(stunMat);

  const stunRing = MeshBuilder.CreateTorus(
    `${uid}_stun`,
    { diameter: 0.65, thickness: 0.05, tessellation: 16 },
    scene,
  );
  stunRing.position.y = 1.65;
  stunRing.material = stunMat;
  stunRing.parent = bodyPivot;
  stunRing.isVisible = false;
  meshes.push(stunRing);

  // Subtle role marker (only lit by active flashlight when darkLitMode is enabled)
  const infMat = new StandardMaterial(`${uid}_inf_m`, scene);
  infMat.diffuseColor = Color3.FromHexString('#EF4444');
  infMat.emissiveColor = darkLitMode ? Color3.Black() : Color3.FromHexString('#DC2626');
  infMat.disableLighting = !darkLitMode;
  mats.push(infMat);

  const infectedMarker = MeshBuilder.CreatePolyhedron(
    `${uid}_inf_mark`,
    { type: 1, size: 0.2 },
    scene,
  );
  infectedMarker.position.y = 1.92;
  infectedMarker.material = infMat;
  infectedMarker.parent = root;
  infectedMarker.isVisible = false;
  meshes.push(infectedMarker);

  // Survivor Knife Slash Mesh (hidden unless animState === 'attack')
  const knifeNode = new TransformNode(`${uid}_knife_piv`, scene);
  knifeNode.position.set(0.38, 0.72, 0.32);
  knifeNode.parent = bodyPivot;

  const bladeMat = new StandardMaterial(`${uid}_knife_bm`, scene);
  bladeMat.diffuseColor = Color3.FromHexString('#E2E8F0');
  bladeMat.emissiveColor = Color3.FromHexString('#F8FAFC').scale(0.35);
  const handleMat = new StandardMaterial(`${uid}_knife_hm`, scene);
  handleMat.diffuseColor = Color3.FromHexString('#1E293B');
  mats.push(bladeMat, handleMat);

  const knifeHandle = MeshBuilder.CreateBox(
    `${uid}_knife_h`,
    { width: 0.08, height: 0.08, depth: 0.24 },
    scene,
  );
  knifeHandle.material = handleMat;
  knifeHandle.parent = knifeNode;

  const knifeBlade = MeshBuilder.CreateBox(
    `${uid}_knife_b`,
    { width: 0.04, height: 0.14, depth: 0.46 },
    scene,
  );
  knifeBlade.position.z = 0.34;
  knifeBlade.material = bladeMat;
  knifeBlade.parent = knifeNode;
  applyCartoonOutline(knifeBlade, 0.015);
  knifeNode.setEnabled(false);
  meshes.push(knifeHandle, knifeBlade);

  let resolveReady: () => void = () => {};
  const readyPromise = new Promise<void>((res) => {
    resolveReady = res;
  });

  const rig: BabylonAnimalRig = {
    root,
    bodyPivot,
    modelHolder,
    teamRing,
    stunRing,
    infectedMarker,
    knifeNode,
    animGroups,
    activeClip: '',
    rollPhase: 0,
    meshes,
    disposed: false,
    readyPromise,
    setHidden: (hidden: boolean) => {
      if (!rig.disposed) {
        root.setEnabled(!hidden);
      }
    },
    dispose: () => {
      rig.disposed = true;
      resolveReady();
      for (const ag of rig.animGroups.values()) {
        ag.stop();
        ag.dispose();
      }
      rig.animGroups.clear();
      root.dispose(false, false);
      for (const m of meshes) {
        if (!m.isDisposed()) m.dispose();
      }
      for (const mt of mats) mt.dispose();
    },
  };

  loadAnimalContainer(scene, def.id)
    .then((container) => {
      if (rig.disposed || scene.isDisposed) return;

      const instantiated = container.instantiateModelsToScene(
        (name) => `${uid}_${name}`,
        false,
        { doNotInstantiate: false },
      );

      const glbWrapper = new TransformNode(`${uid}_glb_norm`, scene);
      glbWrapper.parent = modelHolder;
      const glbMeshes: Mesh[] = [];

      for (const rNode of instantiated.rootNodes) {
        rNode.parent = glbWrapper;
        const childMeshes = rNode.getChildMeshes(false);
        for (const cm of childMeshes) {
          if (cm instanceof Mesh) {
            meshes.push(cm);
            glbMeshes.push(cm);
            applyCartoonOutline(cm, 0.022);
            if (shadowGen) {
              shadowGen.addShadowCaster(cm, false);
            }
            if (cm.material && cm.material instanceof PBRMaterial) {
              cm.material.metallic = 0.02;
              cm.material.roughness = 0.65;
              cm.material.emissiveColor = new Color3(0.08, 0.08, 0.08);
            }
          }
        }
      }

      for (const ag of instantiated.animationGroups) {
        const cleanName = ag.name.replace(`${uid}_`, '');
        ag.stop();
        animGroups.set(cleanName, ag);
      }

      const idle = animGroups.get('idle');
      if (idle) {
        idle.start(true, 1.0);
        rig.activeClip = 'idle';
      }

      // Normalize height & ground pivot uniformly across all 8 animal GLBs
      modelHolder.computeWorldMatrix(true);
      glbWrapper.computeWorldMatrix(true);
      const invHolder = new Matrix();
      modelHolder.getWorldMatrix().invertToRef(invHolder);

      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;

      for (const cm of glbMeshes) {
        if (cm.getTotalVertices() <= 0) continue;
        cm.computeWorldMatrix(true);
        const bi = cm.getBoundingInfo();
        if (!bi) continue;
        for (const v of bi.boundingBox.vectorsWorld) {
          const lv = Vector3.TransformCoordinates(v, invHolder);
          if (lv.x < minX) minX = lv.x;
          if (lv.x > maxX) maxX = lv.x;
          if (lv.y < minY) minY = lv.y;
          if (lv.y > maxY) maxY = lv.y;
          if (lv.z < minZ) minZ = lv.z;
          if (lv.z > maxZ) maxZ = lv.z;
        }
      }

      const rawHeight = maxY - minY;
      if (Number.isFinite(rawHeight) && rawHeight > 0.05) {
        const targetHeight = 1.48;
        const scaleFactor = Math.max(0.01, Math.min(40, targetHeight / rawHeight));
        const cx = (minX + maxX) * 0.5;
        const cz = (minZ + maxZ) * 0.5;
        glbWrapper.scaling.setAll(scaleFactor);
        glbWrapper.position.set(
          -cx * scaleFactor,
          -minY * scaleFactor,
          -cz * scaleFactor,
        );
      }

      resolveReady();
    })
    .catch((err) => {
      console.warn('Animal GLB load warning, using rounded fallback:', def.id, err);
      if (!rig.disposed && !scene.isDisposed) {
        buildEmergencyAnimalFallback(scene, modelHolder, uid, def.accentColor, meshes, mats);
      }
      resolveReady();
    });

  return rig;
}

function switchClip(rig: BabylonAnimalRig, clipName: string, speedRatio = 1.0): void {
  if (rig.animGroups.size === 0) return;
  const resolved = rig.animGroups.has(clipName)
    ? clipName
    : rig.animGroups.has('idle')
      ? 'idle'
      : rig.animGroups.keys().next().value;
  if (!resolved) return;

  if (rig.activeClip === resolved) {
    const cur = rig.animGroups.get(resolved);
    if (cur) cur.speedRatio = speedRatio;
    return;
  }

  if (rig.activeClip) {
    rig.animGroups.get(rig.activeClip)?.stop();
  }
  const next = rig.animGroups.get(resolved);
  if (next) {
    next.start(true, speedRatio);
    rig.activeClip = resolved;
  }
}

export function updateBabylonAnimalPose(
  rig: BabylonAnimalRig,
  animState: AnimState,
  time: number,
  dt: number,
  tension = 0,
): void {
  if (rig.disposed) return;

  rig.stunRing.isVisible = animState === 'ko';

  let desiredClip = 'idle';
  let clipSpeed = 1.0;
  let targetY = 0;
  let targetRotX = 0;
  let targetRotZ = 0;
  let targetScaleY = 1.0;
  let targetScaleXZ = 1.0;

  const isAttack = animState === 'attack';
  rig.knifeNode.setEnabled(isAttack);

  if (animState === 'idle') {
    desiredClip = 'idle';
    targetY = Math.sin(time * 2.4) * 0.02;
  } else if (animState === 'walk') {
    desiredClip = 'walk';
    clipSpeed = 1.15;
  } else if (animState === 'run') {
    desiredClip = 'run';
    clipSpeed = 1.35;
    targetRotX = 0.08;
  } else if (animState === 'drag') {
    desiredClip = 'run';
    clipSpeed = 0.9;
    targetRotX = 0.24;
  } else if (animState === 'attack') {
    desiredClip = 'run';
    clipSpeed = 1.6;
    targetRotX = 0.28;
    targetRotZ = Math.sin(time * 32) * 0.22;
    rig.knifeNode.rotation.y = Math.sin(time * 28) * 1.1;
    rig.knifeNode.rotation.x = 0.25;
  } else if (animState === 'jump') {
    desiredClip = 'idle';
    targetRotX = -0.14;
    targetScaleY = 1.1;
    targetScaleXZ = 0.93;
  } else if (animState === 'fall') {
    desiredClip = 'idle';
    targetRotX = 0.16;
    targetScaleY = 1.06;
    targetScaleXZ = 0.95;
  } else if (animState === 'roll') {
    desiredClip = 'run';
    rig.rollPhase += dt * 13.5;
    targetY = 0.42;
    targetRotX = rig.rollPhase;
  } else if (animState === 'slide') {
    desiredClip = 'static';
    targetY = -0.08;
    targetRotX = -0.32;
  } else if (animState === 'drive') {
    desiredClip = 'static';
    targetY = -0.02 + Math.sin(time * 3.1) * 0.008;
    targetRotX = 0.04;
    targetScaleY = 0.9;
    targetScaleXZ = 0.94;
  } else if (animState === 'ko') {
    desiredClip = 'static';
    targetY = 0.34;
    targetRotX = Math.PI * 0.45;
    targetRotZ = 0.22;
    rig.stunRing.rotation.y += dt * 4.5;
  } else if (animState === 'victory') {
    desiredClip = 'dance';
    clipSpeed = 1.15;
    targetY = Math.abs(Math.sin(time * 5.2)) * 0.18;
  } else if (animState === 'defeat') {
    desiredClip = 'gesture-negative';
    targetRotX = 0.18;
  }

  if (rig.infectedMarker.isVisible) {
    rig.infectedMarker.rotation.y += dt * 2.6;
    rig.infectedMarker.position.y = 1.9 + Math.sin(time * 3.5) * 0.08;
  }

  if (animState !== 'roll') {
    rig.rollPhase = 0;
  }

  if (tension > 0.72 && animState !== 'ko' && animState !== 'roll') {
    targetRotZ += Math.sin(time * 24) * 0.05 * (tension - 0.65);
  }

  switchClip(rig, desiredClip, clipSpeed);

  const blend = Math.min(1, dt * 14);
  const lerp = (a: number, b: number) => a + (b - a) * blend;

  rig.bodyPivot.position.y = lerp(rig.bodyPivot.position.y, targetY);
  rig.bodyPivot.rotation.x =
    animState === 'roll' ? targetRotX : lerp(rig.bodyPivot.rotation.x, targetRotX);
  rig.bodyPivot.rotation.z = lerp(rig.bodyPivot.rotation.z, targetRotZ);

  rig.modelHolder.scaling.y = lerp(rig.modelHolder.scaling.y, targetScaleY);
  rig.modelHolder.scaling.x = lerp(rig.modelHolder.scaling.x, targetScaleXZ);
  rig.modelHolder.scaling.z = lerp(rig.modelHolder.scaling.z, targetScaleXZ);
}
