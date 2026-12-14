import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { BALL_RADIUS, GOAL_DEPTH, GOAL_HEIGHT, HALF_GOAL_W } from './constants';
import { createLedBannerTexture, createStadiumSeatTexture } from './textures';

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
  envTexture: THREE.Texture;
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

/**
 * Generates an offscreen night-stadium PMREM environment cubemap for realistic PBR reflections.
 */
function createNightStadiumEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();

  // Sky / Turf ambient dome
  const domeGeo = new THREE.SphereGeometry(40, 24, 16);
  const skyMat = new THREE.MeshBasicMaterial({ color: 0x101829, side: THREE.BackSide });
  envScene.add(new THREE.Mesh(domeGeo, skyMat));

  // Subtle green pitch bounce below
  const turfBounce = new THREE.Mesh(
    new THREE.CircleGeometry(32, 24),
    new THREE.MeshBasicMaterial({ color: 0x265e1a })
  );
  turfBounce.rotation.x = -Math.PI / 2;
  turfBounce.position.y = -6;
  envScene.add(turfBounce);

  // Bright stadium floodlight panels for realistic rim & leather highlights
  const panelGeo = new THREE.PlaneGeometry(8, 2.8);
  const panelMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  for (const x of [-20, -7, 7, 20]) {
    for (const z of [-22, 22]) {
      const p = new THREE.Mesh(panelGeo, panelMat);
      p.position.set(x, 16, z);
      p.lookAt(0, 0, 0);
      envScene.add(p);
    }
  }

  // Cyan/violet LED horizon ring reflection
  const ledRing = new THREE.Mesh(
    new THREE.CylinderGeometry(30, 30, 1.5, 32, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.BackSide })
  );
  ledRing.position.y = 2;
  envScene.add(ledRing);

  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  domeGeo.dispose();
  skyMat.dispose();
  return rt.texture;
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
  const seatTexture = createStadiumSeatTexture();
  seatTexture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const envTexture = createNightStadiumEnvironment(renderer);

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
        mat.emissiveIntensity = mat.name === 'mat_led_ribbon' ? 1.55 : 1.35;
        mat.roughness = 0.32;
        mat.needsUpdate = true;
      } else if (mat.name === 'mat_stad_seat_dark') {
        mat.map = seatTexture;
        mat.roughness = 0.78;
        mat.needsUpdate = true;
      } else if (mat.name === 'mat_stad_floodlight') {
        mat.emissive = new THREE.Color(0xfffaf0);
        mat.emissiveIntensity = 4.2;
      }
    }
  });

  const playerTemplate = playerGltf ? normalizePlayerModel(playerGltf) : null;

  try {
    await renderer.compileAsync(football, camera, scene);
    await renderer.compileAsync(goalTemplate, camera, scene);
    await renderer.compileAsync(stadium, camera, scene);
    if (playerTemplate) {
      await renderer.compileAsync(playerTemplate.scene, camera, scene);
    }
  } catch {
    // Non-fatal if compileAsync is unsupported
  }

  return {
    football,
    goalTemplate,
    stadium,
    playerTemplate,
    ledTexture,
    envTexture,
  };
}
