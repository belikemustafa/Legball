import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { BALL_RADIUS, GOAL_DEPTH, GOAL_HEIGHT, HALF_GOAL_W } from './constants';
import { createLedBannerTexture } from './textures';

export interface CustomPlayerModel {
  scene: THREE.Object3D;
  animations: THREE.AnimationClip[];
}

export interface LoadedAssets {
  football: THREE.Object3D;
  goalTemplate: THREE.Object3D;
  stadium: THREE.Object3D;
  playerTemplate: CustomPlayerModel | null;
  ledTexture: THREE.CanvasTexture;
}

function enableShadows(root: THREE.Object3D, cast: boolean, receive: boolean): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const isHair = obj.name.toLowerCase().includes('hair');
      obj.castShadow = cast && !isHair;
      obj.receiveShadow = receive;
      if (obj instanceof THREE.SkinnedMesh) {
        obj.frustumCulled = false;
      }
    }
  });
}

function buildFallbackBall(): THREE.Object3D {
  const geo = new THREE.SphereGeometry(BALL_RADIUS, 20, 16);
  const mat = new THREE.MeshStandardMaterial({ color: 0xf4f4f2, roughness: 0.35 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  return mesh;
}

function buildFallbackGoal(): THREE.Object3D {
  const group = new THREE.Group();
  const postMat = new THREE.MeshStandardMaterial({ color: 0xf5f7fa, roughness: 0.25, metalness: 0.3 });
  const r = 0.06;
  const left = new THREE.Mesh(new THREE.CylinderGeometry(r, r, GOAL_HEIGHT, 12), postMat);
  left.position.set(0, GOAL_HEIGHT / 2, -HALF_GOAL_W);
  const right = left.clone();
  right.position.z = HALF_GOAL_W;
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(r, r, HALF_GOAL_W * 2 + r * 2, 12), postMat);
  bar.rotation.x = Math.PI / 2;
  bar.position.set(0, GOAL_HEIGHT, 0);
  const netMat = new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: 0.35 });
  const net = new THREE.Mesh(new THREE.BoxGeometry(GOAL_DEPTH, GOAL_HEIGHT, HALF_GOAL_W * 2, 4, 6, 12), netMat);
  net.position.set(GOAL_DEPTH / 2, GOAL_HEIGHT / 2, 0);
  group.add(left, right, bar, net);
  enableShadows(group, true, false);
  return group;
}

async function loadOptionalGLB(loader: GLTFLoader, url: string): Promise<GLTF | null> {
  try {
    return await loader.loadAsync(url);
  } catch {
    return null;
  }
}

function normalizePlayerModel(gltf: GLTF): CustomPlayerModel {
  const root = gltf.scene;
  enableShadows(root, true, false);

  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  box.getSize(size);

  if (size.y > 0.05 && (size.y < 0.8 || size.y > 2.6)) {
    const scale = 1.82 / size.y;
    root.scale.multiplyScalar(scale);
    root.updateMatrixWorld(true);
  }

  const alignedBox = new THREE.Box3().setFromObject(root);
  if (Math.abs(alignedBox.min.y) < 1.5) {
    root.position.y -= alignedBox.min.y;
  }

  return {
    scene: root,
    animations: gltf.animations,
  };
}

export async function loadGameAssets(
  renderer: THREE.WebGLRenderer,
  camera: THREE.Camera,
  scene: THREE.Scene
): Promise<LoadedAssets> {
  const loader = new GLTFLoader();
  const ledTexture = createLedBannerTexture();
  ledTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const base = import.meta.env.BASE_URL;
  const [ballGltf, goalGltf, stadiumGltf, playerGltf] = await Promise.all([
    loadOptionalGLB(loader, `${base}models/football.glb`),
    loadOptionalGLB(loader, `${base}models/goal.glb`),
    loadOptionalGLB(loader, `${base}models/stadium.glb`),
    loadOptionalGLB(loader, `${base}models/player.glb`),
  ]);

  const football = ballGltf ? ballGltf.scene : buildFallbackBall();
  enableShadows(football, true, true);

  const goalTemplate = goalGltf ? goalGltf.scene : buildFallbackGoal();
  enableShadows(goalTemplate, true, true);

  const stadium = stadiumGltf ? stadiumGltf.scene : new THREE.Group();
  stadium.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.receiveShadow = true;
    obj.castShadow = false;

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
      if (mat.name === 'mat_led_perimeter' || mat.name === 'mat_led_ribbon') {
        mat.map = ledTexture;
        mat.emissiveMap = ledTexture;
        mat.emissive = new THREE.Color(0xffffff);
        mat.emissiveIntensity = mat.name === 'mat_led_ribbon' ? 1.45 : 1.25;
        mat.roughness = 0.35;
        mat.needsUpdate = true;
      } else if (mat.name === 'mat_stad_floodlight') {
        mat.emissive = new THREE.Color(0xfff8ea);
        mat.emissiveIntensity = 3.2;
      }
    }
  });

  const playerTemplate = playerGltf ? normalizePlayerModel(playerGltf) : null;

  // Pre-compile shaders cleanly to minimize frame hitches
  try {
    await renderer.compileAsync(football, camera, scene);
    await renderer.compileAsync(goalTemplate, camera, scene);
    await renderer.compileAsync(stadium, camera, scene);
    if (playerTemplate) {
      await renderer.compileAsync(playerTemplate.scene, camera, scene);
    }
  } catch {
    // Non-fatal if compileAsync is unsupported on a given driver
  }

  return {
    football,
    goalTemplate,
    stadium,
    playerTemplate,
    ledTexture,
  };
}
