import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import type { CustomPlayerModel } from './assets';
import type { TeamId } from './constants';
import { hexToNum, type PlayerRole, type TeamDef } from './data';

export type PlayerAnimState =
  | 'idle'
  | 'run'
  | 'run_diag'
  | 'sprint'
  | 'dribble'
  | 'pass'
  | 'kick'
  | 'header'
  | 'spin'
  | 'receive'
  | 'stumble'
  | 'trip'
  | 'slide_tackle'
  | 'celebrate'
  | 'gk_sidestep'
  | 'dive'
  | 'catch'
  | 'gk_scoop'
  | 'throw_in';

export type ActionAnimState =
  | 'pass'
  | 'kick'
  | 'header'
  | 'spin'
  | 'receive'
  | 'stumble'
  | 'trip'
  | 'slide_tackle'
  | 'dive'
  | 'catch'
  | 'gk_scoop'
  | 'throw_in';

export interface ProceduralLimbs {
  bodyPivot: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
}

export interface PlayerRig {
  root: THREE.Group;
  modelRoot: THREE.Object3D;
  mixer: THREE.AnimationMixer | null;
  actions: Partial<Record<PlayerAnimState, THREE.AnimationAction>>;
  activeAnim: PlayerAnimState | null;
  locoState: 'idle' | 'run' | 'sprint' | 'dribble' | 'gk_sidestep';
  procedural: ProceduralLimbs | null;
  selectionRing: THREE.Mesh;
  overheadMarker: THREE.Mesh;
}

export interface FootballPlayer {
  id: number;
  team: TeamId;
  role: PlayerRole;
  posLabel: string;
  jerseyNumber: number;
  isKeeper: boolean;
  baseNx: number;
  baseNz: number;
  homePos: THREE.Vector3;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  facing: number;
  visualFacing: number;
  turnTilt: number;
  stamina: number;
  stridePhase: number;
  actionState: ActionAnimState | null;
  actionTimer: number;
  celebrateTimer: number;
  gkReactionTimer: number;
  diveDir: number;
  rig: PlayerRig;
}

const SKIN_TONES = [0xf2c29b, 0xdca57c, 0xb87a52, 0x7c4b31, 0xe8b48a];
const HAIR_COLORS = [0x1c1816, 0x3b2618, 0x5b3b22, 0x111216];

const ONE_SHOT_STATES = new Set<PlayerAnimState>([
  'pass',
  'kick',
  'header',
  'spin',
  'receive',
  'stumble',
  'trip',
  'slide_tackle',
  'dive',
  'catch',
  'gk_scoop',
  'throw_in',
]);

function matchClipForState(
  clips: THREE.AnimationClip[],
  state: PlayerAnimState
): THREE.AnimationClip | undefined {
  const lower = clips.map((c) => ({ clip: c, name: c.name.toLowerCase() }));
  const patterns: Record<PlayerAnimState, string[]> = {
    idle: ['idle'],
    run: ['run'],
    run_diag: ['rundiagonal', 'diagonal'],
    sprint: ['sprint', 'fast'],
    dribble: ['dribble'],
    pass: ['pass', 'chip'],
    kick: ['kick', 'strike'],
    header: ['header'],
    spin: ['spin'],
    receive: ['receive'],
    stumble: ['stumble'],
    trip: ['trip'],
    slide_tackle: ['slidetackle', 'slide'],
    celebrate: ['celebrate'],
    gk_sidestep: ['gksidestep', 'sidestep'],
    dive: ['dive', 'body block'],
    catch: ['catch'],
    gk_scoop: ['gkscoop', 'scoop'],
    throw_in: ['throwin', 'throw'],
  };
  for (const kw of patterns[state]) {
    const exact = lower.find((entry) => entry.name === kw);
    if (exact) return exact.clip;
  }
  for (const kw of patterns[state]) {
    const partial = lower.find((entry) => entry.name.includes(kw));
    if (partial) return partial.clip;
  }
  return undefined;
}

function createMarkers(teamHex: number): { selectionRing: THREE.Mesh; overheadMarker: THREE.Mesh } {
  const ringGeo = new THREE.RingGeometry(0.55, 0.72, 32);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
  });
  const selectionRing = new THREE.Mesh(ringGeo, ringMat);
  selectionRing.position.set(0, 0.025, 0);
  selectionRing.visible = false;

  const triGeo = new THREE.ConeGeometry(0.18, 0.26, 3);
  triGeo.rotateX(Math.PI);
  const triMat = new THREE.MeshBasicMaterial({
    color: teamHex === 0xffffff ? 0xb4f82c : 0xffffff,
    transparent: true,
    opacity: 0.94,
  });
  const overheadMarker = new THREE.Mesh(triGeo, triMat);
  overheadMarker.position.set(0, 2.15, 0);
  overheadMarker.visible = false;

  return { selectionRing, overheadMarker };
}

function createRiggedPlayerRig(
  teamDef: TeamDef,
  isKeeper: boolean,
  variantSeed: number,
  playerTemplate: CustomPlayerModel
): PlayerRig {
  const jerseyHex = hexToNum(isKeeper ? teamDef.gkJersey : teamDef.jersey);
  const shortsHex = hexToNum(isKeeper ? teamDef.gkShorts : teamDef.shorts);
  const socksHex = hexToNum(isKeeper ? teamDef.gkShorts : teamDef.socks);
  const trimHex = hexToNum(teamDef.trim);
  const skinHex = SKIN_TONES[variantSeed % SKIN_TONES.length];
  const hairHex = HAIR_COLORS[(variantSeed * 3) % HAIR_COLORS.length];

  const root = new THREE.Group();
  const modelRoot = SkeletonUtils.clone(playerTemplate.scene);

  modelRoot.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const isHair = obj.name.toLowerCase().includes('hair');
    obj.castShadow = !isHair;
    obj.receiveShadow = false;
    if (obj instanceof THREE.SkinnedMesh) {
      obj.frustumCulled = false;
    }

    const applyKitMaterial = (mat: THREE.Material): THREE.Material => {
      const cloned = mat.clone();
      if (cloned instanceof THREE.MeshStandardMaterial) {
        if (cloned.name === 'mat_kit_jersey') cloned.color.setHex(jerseyHex);
        else if (cloned.name === 'mat_kit_shorts') cloned.color.setHex(shortsHex);
        else if (cloned.name === 'mat_kit_socks') cloned.color.setHex(socksHex);
        else if (cloned.name === 'mat_kit_trim') cloned.color.setHex(trimHex);
        else if (cloned.name === 'mat_player_skin') cloned.color.setHex(skinHex);
        else if (cloned.name === 'mat_player_hair') cloned.color.setHex(hairHex);

        const lowerMat = cloned.name.toLowerCase();
        if (lowerMat.includes('hair') || isHair) {
          cloned.alphaTest = 0.45;
          cloned.transparent = false;
          cloned.side = THREE.DoubleSide;
          cloned.needsUpdate = true;
        }
      }
      return cloned;
    };

    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map(applyKitMaterial);
    } else if (obj.material) {
      obj.material = applyKitMaterial(obj.material);
    }
  });

  root.add(modelRoot);

  const mixer = new THREE.AnimationMixer(modelRoot);
  const actions: Partial<Record<PlayerAnimState, THREE.AnimationAction>> = {};
  const allStates: PlayerAnimState[] = [
    'idle',
    'run',
    'run_diag',
    'sprint',
    'dribble',
    'pass',
    'kick',
    'header',
    'spin',
    'receive',
    'stumble',
    'trip',
    'slide_tackle',
    'celebrate',
    'gk_sidestep',
    'dive',
    'catch',
    'gk_scoop',
    'throw_in',
  ];

  for (const st of allStates) {
    const clip = matchClipForState(playerTemplate.animations, st);
    if (!clip) continue;
    const action = mixer.clipAction(clip);
    if (ONE_SHOT_STATES.has(st)) {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
    } else {
      action.setLoop(THREE.LoopRepeat, Infinity);
    }
    actions[st] = action;
  }

  let activeAnim: PlayerAnimState | null = null;
  if (actions.idle) {
    actions.idle.play();
    activeAnim = 'idle';
  }

  const { selectionRing, overheadMarker } = createMarkers(jerseyHex);
  root.add(selectionRing, overheadMarker);

  return {
    root,
    modelRoot,
    mixer,
    actions,
    activeAnim,
    locoState: 'idle',
    procedural: null,
    selectionRing,
    overheadMarker,
  };
}

function createProceduralPlayerRig(
  teamDef: TeamDef,
  isKeeper: boolean,
  variantSeed: number
): PlayerRig {
  const jerseyHex = hexToNum(isKeeper ? teamDef.gkJersey : teamDef.jersey);
  const shortsHex = hexToNum(isKeeper ? teamDef.gkShorts : teamDef.shorts);
  const socksHex = hexToNum(isKeeper ? teamDef.gkShorts : teamDef.socks);
  const trimHex = hexToNum(teamDef.trim);
  const skinHex = SKIN_TONES[variantSeed % SKIN_TONES.length];
  const hairHex = HAIR_COLORS[(variantSeed * 3) % HAIR_COLORS.length];

  const matJersey = new THREE.MeshStandardMaterial({ color: jerseyHex, roughness: 0.58 });
  const matShorts = new THREE.MeshStandardMaterial({ color: shortsHex, roughness: 0.65 });
  const matSocks = new THREE.MeshStandardMaterial({ color: socksHex, roughness: 0.65 });
  const matSkin = new THREE.MeshStandardMaterial({ color: skinHex, roughness: 0.55 });
  const matHair = new THREE.MeshStandardMaterial({ color: hairHex, roughness: 0.8 });
  const matBoot = new THREE.MeshStandardMaterial({ color: 0x181b20, roughness: 0.45, metalness: 0.1 });
  const matGlove = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.5 });

  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.20, 0.24), matShorts);
  pelvis.position.set(0, 0.86, 0);
  bodyPivot.add(pelvis);

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.48, 0.25), matJersey);
  torso.position.set(0, 1.18, 0);
  bodyPivot.add(torso);

  const collar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.085, 0.095, 0.07, 10),
    new THREE.MeshStandardMaterial({ color: trimHex, roughness: 0.5 })
  );
  collar.position.set(0, 1.43, 0);
  bodyPivot.add(collar);

  const head = new THREE.Group();
  head.position.set(0, 1.57, 0);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.125, 14, 12), matSkin);
  head.add(skull);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.132, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.58), matHair);
  hair.position.set(0, 0.02, -0.015);
  hair.rotation.x = -0.25;
  head.add(hair);
  bodyPivot.add(head);

  const makeArm = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.27, 1.38, 0);
    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.054, 0.20, 8), matJersey);
    sleeve.position.set(0, -0.10, 0);
    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.040, 0.28, 8), matSkin);
    forearm.position.set(0, -0.32, 0);
    const hand = new THREE.Mesh(
      new THREE.SphereGeometry(isKeeper ? 0.062 : 0.046, 8, 8),
      isKeeper ? matGlove : matSkin
    );
    hand.position.set(0, -0.47, 0);
    pivot.add(sleeve, forearm, hand);
    return pivot;
  };

  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);
  bodyPivot.add(leftArm, rightArm);

  const makeLeg = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.105, 0.80, 0);
    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.064, 0.26, 8), matShorts);
    thigh.position.set(0, -0.13, 0);
    const knee = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.052, 0.14, 8), matSkin);
    knee.position.set(0, -0.32, 0);
    const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.044, 0.28, 8), matSocks);
    sock.position.set(0, -0.52, 0);
    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.08, 0.22), matBoot);
    boot.position.set(0, -0.74, 0.045);
    pivot.add(thigh, knee, sock, boot);
    return pivot;
  };

  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);
  bodyPivot.add(leftLeg, rightLeg);

  bodyPivot.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = false;
    }
  });

  const { selectionRing, overheadMarker } = createMarkers(jerseyHex);
  root.add(selectionRing, overheadMarker);

  return {
    root,
    modelRoot: bodyPivot,
    mixer: null,
    actions: {},
    activeAnim: null,
    locoState: 'idle',
    procedural: { bodyPivot, leftArm, rightArm, leftLeg, rightLeg },
    selectionRing,
    overheadMarker,
  };
}

export function createPlayerRig(
  teamDef: TeamDef,
  isKeeper: boolean,
  variantSeed: number,
  playerTemplate: CustomPlayerModel | null = null
): PlayerRig {
  if (playerTemplate && playerTemplate.animations.length > 0) {
    return createRiggedPlayerRig(teamDef, isKeeper, variantSeed, playerTemplate);
  }
  return createProceduralPlayerRig(teamDef, isKeeper, variantSeed);
}

export function disposePlayerRig(rig: PlayerRig): void {
  if (rig.mixer) {
    rig.mixer.stopAllAction();
  }
  rig.root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => m.dispose());
      } else if (obj.material) {
        obj.material.dispose();
      }
    }
  });
}

export function triggerPlayerAction(
  player: FootballPlayer,
  state: ActionAnimState,
  fallbackDuration = 0.45
): void {
  const action = player.rig.actions[state];
  const clipDur = action ? action.getClip().duration : fallbackDuration;
  player.actionState = state;
  player.actionTimer = Math.min(clipDur * 0.92, Math.max(0.28, fallbackDuration));
}

function lerpAngle(current: number, target: number, alpha: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

/**
 * Smooth non-warping fadeOut/fadeIn transition that never snaps or resets running strides.
 */
function smoothCrossfade(rig: PlayerRig, nextState: PlayerAnimState, fadeSeconds: number): void {
  const nextAction = rig.actions[nextState] ?? rig.actions.run ?? rig.actions.idle;
  if (!nextAction || rig.activeAnim === nextState) return;

  const prevAction = rig.activeAnim ? rig.actions[rig.activeAnim] : undefined;
  if (prevAction && prevAction !== nextAction) {
    prevAction.fadeOut(fadeSeconds);
  }

  if (ONE_SHOT_STATES.has(nextState)) {
    nextAction.reset();
  } else if (!nextAction.isRunning()) {
    nextAction.reset();
  }

  nextAction.enabled = true;
  nextAction.setEffectiveWeight(1);
  nextAction.fadeIn(fadeSeconds).play();
  rig.activeAnim = nextState;
}

export function updatePlayerAnimation(
  player: FootballPlayer,
  dt: number,
  elapsed: number,
  isSelected: boolean,
  hasBall = false
): void {
  const { rig } = player;
  const speed = Math.hypot(player.vel.x, player.vel.z);

  // Smooth rotational damping & subtle athletic banking into tight turns
  const prevVisual = player.visualFacing;
  player.visualFacing = lerpAngle(player.visualFacing, player.facing, Math.min(1, dt * 13.0));
  let angleDelta = player.visualFacing - prevVisual;
  while (angleDelta > Math.PI) angleDelta -= Math.PI * 2;
  while (angleDelta < -Math.PI) angleDelta += Math.PI * 2;
  const targetTilt = THREE.MathUtils.clamp(-angleDelta * 3.0, -0.13, 0.13);
  player.turnTilt = THREE.MathUtils.lerp(player.turnTilt, targetTilt, Math.min(1, dt * 10));

  rig.root.position.copy(player.pos);
  rig.modelRoot.rotation.y = player.visualFacing;
  rig.modelRoot.rotation.z = player.turnTilt;

  rig.selectionRing.visible = isSelected;
  rig.overheadMarker.visible = isSelected;
  if (isSelected) {
    rig.overheadMarker.position.y = 2.16 + Math.sin(elapsed * 4.5) * 0.06;
    rig.overheadMarker.rotation.y = elapsed * 1.4;
  }

  if (player.actionTimer > 0) {
    player.actionTimer = Math.max(0, player.actionTimer - dt);
    if (player.actionTimer === 0) {
      player.actionState = null;
    }
  }
  if (player.celebrateTimer > 0) {
    player.celebrateTimer = Math.max(0, player.celebrateTimer - dt);
  }
  if (player.gkReactionTimer > 0) {
    player.gkReactionTimer = Math.max(0, player.gkReactionTimer - dt);
  }

  if (rig.mixer) {
    let desired: PlayerAnimState;
    let fadeTime = 0.22;

    if (player.actionState && rig.actions[player.actionState]) {
      desired = player.actionState;
      fadeTime = desired === 'dive' || desired === 'slide_tackle' || desired === 'header' ? 0.09 : 0.13;
    } else if (player.celebrateTimer > 0 && rig.actions.celebrate) {
      desired = 'celebrate';
      fadeTime = 0.18;
    } else {
      // Locomotion state with hysteresis so speed fluctuations never cause jitter
      let loco = rig.locoState;
      if (player.isKeeper && speed > 0.35 && speed < 4.5 && rig.actions.gk_sidestep) {
        loco = 'gk_sidestep';
      } else if (speed < 0.35) {
        loco = 'idle';
      } else if (hasBall && speed > 0.5 && rig.actions.dribble) {
        loco = 'dribble';
      } else if (speed > 8.4 || (loco === 'sprint' && speed > 7.3)) {
        loco = rig.actions.sprint ? 'sprint' : 'run';
      } else if (speed > 0.65 || loco !== 'idle') {
        loco = 'run';
      }
      rig.locoState = loco;
      desired = loco;
      fadeTime = loco === 'idle' ? 0.24 : 0.20;
    }

    smoothCrossfade(rig, desired, fadeTime);

    const activeAction = rig.activeAnim ? rig.actions[rig.activeAnim] : undefined;
    if (activeAction) {
      if (desired === 'run' || desired === 'dribble') {
        activeAction.setEffectiveTimeScale(THREE.MathUtils.clamp(speed / 5.8, 0.72, 1.45));
      } else if (desired === 'sprint') {
        activeAction.setEffectiveTimeScale(THREE.MathUtils.clamp(speed / 8.5, 0.85, 1.35));
      } else if (desired === 'celebrate') {
        activeAction.setEffectiveTimeScale(1.05);
      } else if (desired === 'gk_sidestep') {
        activeAction.setEffectiveTimeScale(THREE.MathUtils.clamp(speed / 3.4, 0.75, 1.45));
      } else {
        activeAction.setEffectiveTimeScale(1.0);
      }
    }

    rig.mixer.update(dt);
    return;
  }

  // Procedural fallback path
  const proc = rig.procedural;
  if (!proc) return;

  if (player.actionState === 'dive' && player.actionTimer > 0) {
    const diveAmount = Math.sin(Math.min(1, player.actionTimer / 0.6) * Math.PI);
    proc.bodyPivot.rotation.z = player.diveDir * diveAmount * 1.25;
    proc.bodyPivot.position.y = diveAmount * 0.45;
    proc.leftArm.rotation.x = -2.4 * diveAmount;
    proc.rightArm.rotation.x = -2.4 * diveAmount;
    return;
  }

  proc.bodyPivot.rotation.z = THREE.MathUtils.lerp(proc.bodyPivot.rotation.z, 0, Math.min(1, dt * 12));

  if (speed > 0.25) {
    player.stridePhase += dt * (speed * 2.15);
    const swing = Math.sin(player.stridePhase) * Math.min(0.85, speed * 0.11);
    const bounce = Math.abs(Math.cos(player.stridePhase)) * Math.min(0.065, speed * 0.008);

    proc.leftLeg.rotation.x = swing;
    proc.rightLeg.rotation.x = -swing;
    proc.leftArm.rotation.x = -swing * 0.75;
    proc.rightArm.rotation.x = swing * 0.75;
    proc.bodyPivot.rotation.x = Math.min(0.22, speed * 0.025);
    proc.bodyPivot.position.y = bounce;
  } else {
    proc.leftLeg.rotation.x = THREE.MathUtils.lerp(proc.leftLeg.rotation.x, 0, Math.min(1, dt * 10));
    proc.rightLeg.rotation.x = THREE.MathUtils.lerp(proc.rightLeg.rotation.x, 0, Math.min(1, dt * 10));
    proc.leftArm.rotation.x = THREE.MathUtils.lerp(proc.leftArm.rotation.x, 0, Math.min(1, dt * 10));
    proc.rightArm.rotation.x = THREE.MathUtils.lerp(proc.rightArm.rotation.x, 0, Math.min(1, dt * 10));
    proc.bodyPivot.rotation.x = THREE.MathUtils.lerp(proc.bodyPivot.rotation.x, 0, Math.min(1, dt * 10));
    proc.bodyPivot.position.y = THREE.MathUtils.lerp(proc.bodyPivot.position.y, 0, Math.min(1, dt * 10));
  }

  if ((player.actionState === 'kick' || player.actionState === 'pass') && player.actionTimer > 0) {
    const k = Math.sin(Math.min(1, player.actionTimer / 0.35) * Math.PI);
    proc.rightLeg.rotation.x = -1.15 * k;
    proc.leftArm.rotation.x = -0.55 * k;
  }
}
