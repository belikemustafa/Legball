import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import type { CustomPlayerModel } from './assets';
import type { TeamId } from './constants';
import { hexToNum, type PlayerRole, type TeamDef } from './data';

export type PlayerAnimState = 'idle' | 'run' | 'sprint' | 'dribble' | 'pass' | 'kick' | 'dive';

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
  stamina: number;
  stridePhase: number;
  kickTimer: number;
  kickKind: 'pass' | 'shot';
  diveDir: number;
  diveTimer: number;
  rig: PlayerRig;
}

const SKIN_TONES = [0xf2c29b, 0xdca57c, 0xb87a52, 0x7c4b31, 0xe8b48a];
const HAIR_COLORS = [0x1c1816, 0x3b2618, 0x5b3b22, 0x111216];

function matchClipForState(
  clips: THREE.AnimationClip[],
  state: PlayerAnimState
): THREE.AnimationClip | undefined {
  const lower = clips.map((c) => ({ clip: c, name: c.name.toLowerCase() }));
  const patterns: Record<PlayerAnimState, string[]> = {
    idle: ['idle', 'stand', 'receive'],
    run: ['run', 'jog'],
    sprint: ['sprint', 'fast', 'run', 'jog'],
    dribble: ['dribble'],
    pass: ['pass', 'chip', 'kick'],
    kick: ['kick', 'strike', 'shoot'],
    dive: ['dive', 'body block', 'save', 'catch'],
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
  const states: PlayerAnimState[] = ['idle', 'run', 'sprint', 'dribble', 'pass', 'kick', 'dive'];

  for (const st of states) {
    const clip = matchClipForState(playerTemplate.animations, st);
    if (!clip) continue;
    const action = mixer.clipAction(clip);
    if (st === 'kick' || st === 'pass' || st === 'dive') {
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

function transitionToAnim(rig: PlayerRig, nextState: PlayerAnimState, fadeSeconds = 0.14): void {
  const nextAction = rig.actions[nextState] ?? rig.actions.run ?? rig.actions.idle;
  if (!nextAction) return;

  if (rig.activeAnim === nextState) return;
  const prevAction = rig.activeAnim ? rig.actions[rig.activeAnim] : undefined;

  nextAction.reset();
  nextAction.setEffectiveTimeScale(1);
  nextAction.setEffectiveWeight(1);
  nextAction.play();

  if (prevAction && prevAction !== nextAction) {
    prevAction.crossFadeTo(nextAction, fadeSeconds, true);
  }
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

  rig.root.position.copy(player.pos);
  rig.modelRoot.rotation.y = player.facing;

  rig.selectionRing.visible = isSelected;
  rig.overheadMarker.visible = isSelected;
  if (isSelected) {
    rig.overheadMarker.position.y = 2.16 + Math.sin(elapsed * 4.5) * 0.06;
    rig.overheadMarker.rotation.y = elapsed * 1.4;
  }

  if (player.kickTimer > 0) {
    player.kickTimer = Math.max(0, player.kickTimer - dt);
  }
  if (player.diveTimer > 0) {
    player.diveTimer = Math.max(0, player.diveTimer - dt);
  }

  if (rig.mixer) {
    let desired: PlayerAnimState = 'idle';
    if (player.diveTimer > 0 && rig.actions.dive) {
      desired = 'dive';
    } else if (player.kickTimer > 0 && player.kickKind === 'pass' && rig.actions.pass) {
      desired = 'pass';
    } else if (player.kickTimer > 0 && rig.actions.kick) {
      desired = 'kick';
    } else if (hasBall && speed > 0.45 && rig.actions.dribble) {
      desired = 'dribble';
    } else if (speed > 8.2 && rig.actions.sprint) {
      desired = 'sprint';
    } else if (speed > 0.45 && (rig.actions.run || rig.actions.sprint)) {
      desired = rig.actions.run ? 'run' : 'sprint';
    }

    const isAction = desired === 'kick' || desired === 'pass' || desired === 'dive';
    transitionToAnim(rig, desired, isAction ? 0.08 : 0.16);

    const activeAction = rig.activeAnim ? rig.actions[rig.activeAnim] : undefined;
    if (
      activeAction &&
      (rig.activeAnim === 'run' || rig.activeAnim === 'sprint' || rig.activeAnim === 'dribble')
    ) {
      activeAction.setEffectiveTimeScale(THREE.MathUtils.clamp(speed / 6.0, 0.7, 1.55));
    }

    rig.mixer.update(dt);
    return;
  }

  const proc = rig.procedural;
  if (!proc) return;

  if (player.diveTimer > 0) {
    const diveAmount = Math.sin(Math.min(1, player.diveTimer / 0.55) * Math.PI);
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

  if (player.kickTimer > 0) {
    const k = Math.sin((player.kickTimer / 0.24) * Math.PI);
    proc.rightLeg.rotation.x = -1.15 * k;
    proc.leftArm.rotation.x = -0.55 * k;
  }
}
