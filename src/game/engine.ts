import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { stepTeamAI } from './ai';
import { loadGameAssets, type CustomPlayerModel } from './assets';
import { SoundEngine } from './audio';
import {
  BALL_RADIUS,
  HALF_PITCH_L,
  HALF_PITCH_W,
  PITCH_LENGTH,
  PITCH_WIDTH,
  type TeamId,
} from './constants';
import {
  DEFAULT_MATCH_CONFIG,
  FORMATIONS,
  TACTICAL_STYLES,
  getTacticalStyle,
  getTeamById,
  type CameraMode,
  type ControlScheme,
  type MatchConfig,
  type TacticsConfig,
  type TeamDef,
} from './data';
import {
  UnifiedInputManager,
  isTouchDevice,
  type InputSnapshot,
  type TouchDomRefs,
} from './input';
import { computeShotImpulse, stepBallSubstepped, type BallState } from './physics';
import {
  createPlayerRig,
  disposePlayerRig,
  triggerPlayerAction,
  updatePlayerAnimation,
  type FootballPlayer,
} from './player';
import { createPitchTextures } from './textures';

export interface HudElements {
  scoreEl: HTMLElement;
  clockEl: HTMLElement;
  homeCodeEl: HTMLElement;
  awayCodeEl: HTMLElement;
  homeSwatchEl: HTMLElement;
  awaySwatchEl: HTMLElement;
  tacticTagEl: HTMLElement;
  activePlayerEl: HTMLElement;
  staminaFill: HTMLElement;
  staminaTrack: HTMLElement;
  powerFill: HTMLElement;
  powerTrack: HTMLElement;
  bannerEl: HTMLElement;
  bannerTitleEl: HTMLElement;
  bannerSubEl: HTMLElement;
  tacticToastEl: HTMLElement;
  srAnnouncer: HTMLElement;
  minimapCanvas: HTMLCanvasElement;
}

export interface EngineCallbacks {
  onQuickTacticChanged?: (tactics: TacticsConfig) => void;
  onMenuBack?: () => void;
  onMenuQuickStart?: () => void;
  onGamepadStatusChange?: (connected: boolean, label: string) => void;
}

export class FootballGame {
  private readonly canvas: HTMLCanvasElement;
  private readonly hud: HudElements;
  private readonly callbacks: EngineCallbacks;
  private readonly minimapCtx: CanvasRenderingContext2D;
  private readonly sound = new SoundEngine();
  private readonly reducedMotion: boolean;
  private readonly input: UnifiedInputManager;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly sunLight: THREE.DirectionalLight;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;

  private ledTexture: THREE.CanvasTexture | null = null;
  private playerTemplate: CustomPlayerModel | null = null;
  private ballMesh: THREE.Object3D = new THREE.Group();

  // Aim visuals
  private readonly aimArrow: THREE.Mesh;
  private readonly aimLine: THREE.Line;
  private readonly aimLineGeo: THREE.BufferGeometry;

  // Config & Teams
  private config: MatchConfig = structuredClone(DEFAULT_MATCH_CONFIG);
  private homeDef: TeamDef = getTeamById(DEFAULT_MATCH_CONFIG.homeTeam);
  private awayDef: TeamDef = getTeamById(DEFAULT_MATCH_CONFIG.awayTeam);

  // Match state
  private mode: 'menu' | 'playing' = 'menu';
  private players: FootballPlayer[] = [];
  private activeHomeIndex = 10;
  private readonly ball: BallState = {
    pos: { x: 0, y: BALL_RADIUS, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    spin: { x: 0, y: 0, z: 0 },
  };
  private ballCarrier: FootballPlayer | null = null;
  private lastTouchTeam: TeamId = 'home';
  private stealCooldown = 0;

  private scoreHome = 0;
  private scoreAway = 0;
  private matchTime = 0;
  private matchOver = false;
  private paused = false;
  private goalResetTimer = 0;
  private restartPauseTimer = 0;
  private bannerTimer = 0;
  private tacticToastTimer = 0;
  private cameraMode: CameraMode = 'broadcast';

  private readonly raycaster = new THREE.Raycaster();
  private readonly mouseNdc = new THREE.Vector2(0.2, 0);
  private readonly aimWorld = new THREE.Vector3(12, 0, 0);
  private readonly pitchPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  private chargingShot = false;
  private shotPower = 0;

  // Camera smoothing
  private readonly camPos = new THREE.Vector3(-4, 11.2, 24.5);
  private readonly camTarget = new THREE.Vector3(3, 1.1, -2);

  private rafId = 0;
  private lastTime = 0;
  private elapsed = 0;
  private disposed = false;
  private ready = false;

  constructor(
    canvas: HTMLCanvasElement,
    hud: HudElements,
    touchRefs: TouchDomRefs,
    callbacks: EngineCallbacks = {}
  ) {
    this.canvas = canvas;
    this.hud = hud;
    this.callbacks = callbacks;
    this.minimapCtx = hud.minimapCanvas.getContext('2d')!;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.4, 280);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);

    this.scene.background = new THREE.Color(0x090f1c);
    this.scene.fog = new THREE.FogExp2(0x090f1c, 0.0028);

    // Subtle bloom post-processing on desktop for stadium floodlights & LED boards
    if (!isTouchDevice() && !this.reducedMotion) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(window.innerWidth, window.innerHeight),
        0.30,
        0.45,
        0.92
      );
      this.composer.addPass(this.bloomPass);
      this.composer.addPass(new OutputPass());
    }

    this.aimArrow = this.createAimArrowMesh();
    this.aimArrow.visible = false;
    this.scene.add(this.aimArrow);

    this.aimLineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.06, 0),
      new THREE.Vector3(10, 0.06, 0),
    ]);
    const dashMat = new THREE.LineDashedMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
      dashSize: 0.75,
      gapSize: 0.52,
    });
    this.aimLine = new THREE.Line(this.aimLineGeo, dashMat);
    this.aimLine.visible = false;
    this.scene.add(this.aimLine);

    this.sunLight = this.setupLighting();
    this.setupPitchAndDetails();

    this.input = new UnifiedInputManager(canvas, touchRefs, {
      onFirstGesture: () => this.sound.unlock(),
      onMenuBack: () => this.callbacks.onMenuBack?.(),
      onMenuQuickStart: () => this.callbacks.onMenuQuickStart?.(),
      onGamepadStatusChange: (c, l) => this.callbacks.onGamepadStatusChange?.(c, l),
    });

    window.addEventListener('resize', this.handleResize);
  }

  async init(): Promise<void> {
    const assets = await loadGameAssets(this.renderer, this.camera, this.scene);
    if (this.disposed) return;

    this.scene.environment = assets.envTexture;
    this.scene.environmentIntensity = 0.72;

    this.ledTexture = assets.ledTexture;
    this.playerTemplate = assets.playerTemplate;

    const scaleX = PITCH_LENGTH / 84;
    const scaleZ = PITCH_WIDTH / 52;
    assets.stadium.scale.set(scaleX, 1, scaleZ);
    this.scene.add(assets.stadium);

    const rightGoal = assets.goalTemplate.clone();
    rightGoal.position.set(HALF_PITCH_L, 0, 0);
    this.scene.add(rightGoal);

    const leftGoal = assets.goalTemplate.clone();
    leftGoal.position.set(-HALF_PITCH_L, 0, 0);
    leftGoal.rotation.y = Math.PI;
    this.scene.add(leftGoal);

    this.ballMesh = assets.football;
    this.ballMesh.position.set(this.ball.pos.x, this.ball.pos.y, this.ball.pos.z);
    this.scene.add(this.ballMesh);

    this.spawnTeams(this.config);
    this.resetKickoff('home');
    this.ready = true;

    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  private handleResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.composer?.setSize(w, h);
    this.bloomPass?.setSize(w, h);
  };

  startMatch(nextConfig: MatchConfig): void {
    this.config = structuredClone(nextConfig);
    this.homeDef = getTeamById(this.config.homeTeam);
    this.awayDef = getTeamById(this.config.awayTeam);
    this.setCameraMode(this.config.cameraMode);
    this.input.setScheme(this.config.controlScheme);
    this.input.setCurrentTacticIndex(
      Math.max(0, TACTICAL_STYLES.findIndex((s) => s.id === this.config.homeTactics.style))
    );
    this.input.updateTouchVisibility(true);

    this.mode = 'playing';
    this.paused = false;
    this.scoreHome = 0;
    this.scoreAway = 0;
    this.matchTime = 0;
    this.matchOver = false;
    this.goalResetTimer = 0;
    this.restartPauseTimer = 0;

    if (this.ready) {
      this.spawnTeams(this.config);
      this.resetKickoff('home');
      this.sound.unlock();
      this.sound.playWhistle(false);
    }

    this.syncBroadcastHeader();
    this.updateScoreboardHud();
    this.showBanner('KICK OFF', `${this.homeDef.name.toUpperCase()} vs ${this.awayDef.name.toUpperCase()}`, 2.2);
    this.announce(`Kick off. ${this.homeDef.name} versus ${this.awayDef.name}. 11 versus 11.`);
    this.canvas.focus({ preventScroll: true });
  }

  returnToMenu(): void {
    this.mode = 'menu';
    this.paused = false;
    this.input.clearHeldInputs();
    this.input.updateTouchVisibility(false);
    this.chargingShot = false;
    this.shotPower = 0;
    this.updatePowerHud(0);
    this.hud.bannerEl.hidden = true;
    this.hud.tacticToastEl.hidden = true;
    this.aimArrow.visible = false;
    this.aimLine.visible = false;
    if (this.ready) {
      this.resetKickoff('home');
    }
  }

  applyHomeTactics(tactics: TacticsConfig, showToast = true): void {
    this.config.homeTactics = { ...tactics };
    const slots = FORMATIONS[tactics.formation];

    for (let i = 0; i < 11 && i < this.players.length; i++) {
      const p = this.players[i];
      const slot = slots[i];
      p.role = slot.role;
      p.posLabel = slot.label;
      p.jerseyNumber = slot.number;
      p.baseNx = slot.nx;
      p.baseNz = slot.nz;
      p.homePos.set(slot.nx * PITCH_LENGTH, 0, slot.nz * PITCH_WIDTH);
    }

    this.syncBroadcastHeader();
    if (showToast && this.mode === 'playing') {
      const styleDef = getTacticalStyle(tactics.style);
      this.showTacticToast(`${tactics.formation} · ${styleDef.label.toUpperCase()}`);
    }
  }

  setControlScheme(scheme: ControlScheme): void {
    this.config.controlScheme = scheme;
    this.input.setScheme(scheme);
    this.input.updateTouchVisibility(this.mode === 'playing');
  }

  getActiveConfig(): MatchConfig {
    return structuredClone(this.config);
  }

  setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.config.cameraMode = mode;
    this.camera.fov = mode === 'broadcast' ? 40 : mode === 'broadcast_wide' ? 45 : 48;
    this.camera.updateProjectionMatrix();
  }

  cycleCameraMode(): CameraMode {
    const order: CameraMode[] = ['broadcast', 'broadcast_wide', 'follow'];
    const next = order[(order.indexOf(this.cameraMode) + 1) % order.length];
    this.setCameraMode(next);
    return next;
  }

  toggleMute(): boolean {
    const next = !this.sound.isMuted();
    this.sound.setMuted(next);
    return next;
  }

  unlockAudio(): void {
    this.sound.unlock();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) {
      this.input.clearHeldInputs();
      this.chargingShot = false;
      this.shotPower = 0;
      this.updatePowerHud(0);
    }
  }

  resetMatch(): void {
    this.startMatch(this.config);
  }

  private setupLighting(): THREE.DirectionalLight {
    const hemi = new THREE.HemisphereLight(0xd8e8ff, 0x204d19, 0.85);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff8ed, 2.4);
    sun.position.set(-20, 36, 22);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 6;
    sun.shadow.camera.far = 115;
    sun.shadow.camera.left = -36;
    sun.shadow.camera.right = 36;
    sun.shadow.camera.top = 28;
    sun.shadow.camera.bottom = -28;
    sun.shadow.bias = -0.0004;
    this.scene.add(sun);
    this.scene.add(sun.target);

    const fill = new THREE.DirectionalLight(0xc2daff, 0.95);
    fill.position.set(24, 28, -26);
    this.scene.add(fill);

    // Floodlight halos + soft volumetric light cones above far stand
    const haloTex = this.createHaloTexture();
    const spriteMat = new THREE.SpriteMaterial({
      map: haloTex,
      color: 0xf6f9ff,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const coneTex = this.createConeAlphaTexture();
    const coneGeo = new THREE.CylinderGeometry(1.4, 9.5, 22, 16, 1, true);
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xe6f2ff,
      alphaMap: coneTex,
      transparent: true,
      opacity: 0.09,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    for (const lx of [-34, -12, 12, 34]) {
      const sp = new THREE.Sprite(spriteMat);
      sp.position.set(lx, 19.2, -39.0);
      sp.scale.set(15, 8.5, 1);
      this.scene.add(sp);

      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.position.set(lx, 10.5, -28.0);
      cone.rotation.x = 0.56;
      this.scene.add(cone);
    }

    return sun;
  }

  private createHaloTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    g.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
    g.addColorStop(0.32, 'rgba(210, 234, 255, 0.45)');
    g.addColorStop(1, 'rgba(200, 230, 255, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createConeAlphaTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, 'rgba(255,255,255,0.9)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.28)');
    g.addColorStop(1, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 16, 128);
    return new THREE.CanvasTexture(c);
  }

  private setupPitchAndDetails(): void {
    const { map, bumpMap, roughnessMap } = createPitchTextures(
      Math.min(16, this.renderer.capabilities.getMaxAnisotropy())
    );
    const pitchGeo = new THREE.PlaneGeometry(107.0, 69.0);
    pitchGeo.rotateX(-Math.PI / 2);
    const pitchMat = new THREE.MeshStandardMaterial({
      map,
      bumpMap,
      bumpScale: 0.035,
      roughnessMap,
      roughness: 1.0,
      metalness: 0.02,
    });
    const pitchMesh = new THREE.Mesh(pitchGeo, pitchMat);
    pitchMesh.receiveShadow = true;
    this.scene.add(pitchMesh);

    // 4 Corner Flags
    const poleGeo = new THREE.CylinderGeometry(0.028, 0.028, 1.45, 8);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3 });
    const flagGeo = new THREE.BufferGeometry();
    flagGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([0, 0, 0, 0.42, -0.1, 0, 0, -0.26, 0], 3)
    );
    flagGeo.computeVertexNormals();
    const flagMat = new THREE.MeshStandardMaterial({
      color: 0xef4444,
      roughness: 0.6,
      side: THREE.DoubleSide,
    });

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const g = new THREE.Group();
        const pole = new THREE.Mesh(poleGeo, poleMat);
        pole.position.y = 0.725;
        pole.castShadow = true;
        const flag = new THREE.Mesh(flagGeo, flagMat);
        flag.position.y = 1.42;
        g.add(pole, flag);
        g.position.set(sx * HALF_PITCH_L, 0, sz * HALF_PITCH_W);
        this.scene.add(g);
      }
    }
  }

  private createAimArrowMesh(): THREE.Mesh {
    const shape = new THREE.Shape();
    shape.moveTo(0, -0.11);
    shape.lineTo(1.75, -0.11);
    shape.lineTo(1.75, -0.32);
    shape.lineTo(2.45, 0);
    shape.lineTo(1.75, 0.32);
    shape.lineTo(1.75, 0.11);
    shape.lineTo(0, 0.11);
    shape.closePath();

    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    return new THREE.Mesh(geo, mat);
  }

  private clearTeams(): void {
    for (const p of this.players) {
      this.scene.remove(p.rig.root);
      disposePlayerRig(p.rig);
    }
    this.players = [];
  }

  private spawnTeams(cfg: MatchConfig): void {
    this.clearTeams();
    this.homeDef = getTeamById(cfg.homeTeam);
    this.awayDef = getTeamById(cfg.awayTeam);

    const homeSlots = FORMATIONS[cfg.homeTactics.formation];
    const awaySlots = FORMATIONS[cfg.awayTactics.formation];

    homeSlots.forEach((slot, idx) => {
      const isKeeper = slot.role === 'gk';
      const rig = createPlayerRig(this.homeDef, isKeeper, idx, this.playerTemplate);
      this.scene.add(rig.root);

      const wx = slot.nx * PITCH_LENGTH;
      const wz = slot.nz * PITCH_WIDTH;
      this.players.push({
        id: idx,
        team: 'home',
        role: slot.role,
        posLabel: slot.label,
        jerseyNumber: slot.number,
        isKeeper,
        baseNx: slot.nx,
        baseNz: slot.nz,
        homePos: new THREE.Vector3(wx, 0, wz),
        pos: new THREE.Vector3(wx, 0, wz),
        vel: new THREE.Vector3(),
        facing: Math.PI / 2,
        visualFacing: Math.PI / 2,
        turnTilt: 0,
        stamina: 100,
        stridePhase: idx * 0.7,
        actionState: null,
        actionTimer: 0,
        celebrateTimer: 0,
        gkReactionTimer: 0,
        diveDir: 1,
        rig,
      });
    });

    awaySlots.forEach((slot, idx) => {
      const isKeeper = slot.role === 'gk';
      const rig = createPlayerRig(this.awayDef, isKeeper, idx + 11, this.playerTemplate);
      this.scene.add(rig.root);

      const nx = -slot.nx;
      const nz = -slot.nz;
      const wx = nx * PITCH_LENGTH;
      const wz = nz * PITCH_WIDTH;
      this.players.push({
        id: 11 + idx,
        team: 'away',
        role: slot.role,
        posLabel: slot.label,
        jerseyNumber: slot.number,
        isKeeper,
        baseNx: nx,
        baseNz: nz,
        homePos: new THREE.Vector3(wx, 0, wz),
        pos: new THREE.Vector3(wx, 0, wz),
        vel: new THREE.Vector3(),
        facing: -Math.PI / 2,
        visualFacing: -Math.PI / 2,
        turnTilt: 0,
        stamina: 100,
        stridePhase: (idx + 11) * 0.7,
        actionState: null,
        actionTimer: 0,
        celebrateTimer: 0,
        gkReactionTimer: 0,
        diveDir: 1,
        rig,
      });
    });

    this.activeHomeIndex = 10;
  }

  private resetKickoff(kickoffTeam: TeamId): void {
    this.ball.pos = { x: 0, y: BALL_RADIUS, z: 0 };
    this.ball.vel = { x: 0, y: 0, z: 0 };
    this.ball.spin = { x: 0, y: 0, z: 0 };
    this.ballCarrier = null;
    this.stealCooldown = 0.35;
    this.chargingShot = false;
    this.shotPower = 0;

    for (const p of this.players) {
      p.pos.copy(p.homePos);
      if (p.id === 10) {
        p.pos.set(kickoffTeam === 'home' ? -1.0 : -7.5, 0, 0);
      } else if (p.id === 21) {
        p.pos.set(kickoffTeam === 'away' ? 1.0 : 7.5, 0, 0);
      }
      p.vel.set(0, 0, 0);
      p.facing = p.team === 'home' ? Math.PI / 2 : -Math.PI / 2;
      p.visualFacing = p.facing;
      p.turnTilt = 0;
      p.stamina = Math.max(p.stamina, 90);
      p.actionState = null;
      p.actionTimer = 0;
      p.celebrateTimer = 0;
      p.gkReactionTimer = 0;
    }

    this.activeHomeIndex = 10;
    this.updatePowerHud(0);
    this.syncActivePlayerHud();
  }

  private getAimDirection(fromPlayer: FootballPlayer, snap: InputSnapshot): THREE.Vector3 {
    if (snap.usePointerAim) {
      this.mouseNdc.set(snap.mouseNdcX, snap.mouseNdcY);
      this.raycaster.setFromCamera(this.mouseNdc, this.camera);
      const hit = new THREE.Vector3();
      if (this.raycaster.ray.intersectPlane(this.pitchPlane, hit)) {
        this.aimWorld.copy(hit);
        const d = new THREE.Vector3().subVectors(hit, fromPlayer.pos).setY(0);
        if (d.lengthSq() > 0.25) return d.normalize();
      }
    }

    if (Math.hypot(snap.moveX, snap.moveZ) > 0.15) {
      return new THREE.Vector3(snap.moveX, 0, snap.moveZ).normalize();
    }

    return new THREE.Vector3(Math.sin(fromPlayer.facing), 0, Math.cos(fromPlayer.facing)).normalize();
  }

  private switchToNearestHomePlayer(): void {
    let bestIdx = this.activeHomeIndex;
    let bestDist = Infinity;
    for (let i = 1; i <= 10; i++) {
      const p = this.players[i];
      if (!p) continue;
      const d = (p.pos.x - this.ball.pos.x) ** 2 + (p.pos.z - this.ball.pos.z) ** 2;
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    this.activeHomeIndex = bestIdx;
    this.syncActivePlayerHud();
  }

  private performPass(player: FootballPlayer, snap: InputSnapshot, isChip: boolean): void {
    const rawDir = this.getAimDirection(player, snap);
    let passDir = rawDir.clone();
    let passSpeed = isChip ? 19.5 : 21.5;

    let bestMate: FootballPlayer | null = null;
    let bestScore = -1;
    for (let i = 0; i <= 10; i++) {
      const mate = this.players[i];
      if (!mate || mate === player) continue;
      const toMate = new THREE.Vector3().subVectors(mate.pos, player.pos).setY(0);
      const dist = toMate.length();
      if (dist < 2.2 || dist > 58) continue;
      const dirNorm = toMate.clone().divideScalar(dist);
      const dot = dirNorm.dot(rawDir);
      if (dot > 0.82 && dot > bestScore) {
        bestScore = dot;
        bestMate = mate;
      }
    }

    if (bestMate) {
      const lead = bestMate.pos.clone().addScaledVector(bestMate.vel, 0.34);
      passDir.set(lead.x - this.ball.pos.x, 0, lead.z - this.ball.pos.z).normalize();
      const dist = player.pos.distanceTo(bestMate.pos);
      passSpeed = THREE.MathUtils.clamp(13.0 + dist * 0.48, 14.0, 28.0);
      if (!bestMate.isKeeper) {
        this.activeHomeIndex = bestMate.id;
        this.syncActivePlayerHud();
      }
    }

    const loft = isChip ? 7.2 : this.ball.pos.y > 0.85 ? 2.4 : 1.4;
    const isHeader = this.ball.pos.y > 0.85;
    this.kickBallWithImpulse(
      player,
      passDir.x * passSpeed,
      loft,
      passDir.z * passSpeed,
      { x: 0, y: 0, z: 0 },
      isHeader ? 'header' : 'pass',
      0.48
    );
  }

  private releaseShot(snap: InputSnapshot, isChip = false): void {
    const player = this.players[this.activeHomeIndex];
    if (!player) return;
    const distToBall = Math.hypot(player.pos.x - this.ball.pos.x, player.pos.z - this.ball.pos.z);
    const canKick = this.ballCarrier === player || distToBall < 2.1;
    const power = Math.max(0.28, this.shotPower);
    this.updatePowerHud(0);
    if (!canKick) return;

    const aimDir = this.getAimDirection(player, snap);
    const isHeader = this.ballCarrier !== player && this.ball.pos.y > 0.85;
    const impulse = computeShotImpulse({
      ballPos: this.ball.pos,
      aimDirX: aimDir.x,
      aimDirZ: aimDir.z,
      power,
      isChip,
      isHeader,
      attackDir: 1,
      steerZ: snap.moveZ,
    });

    this.kickBallWithImpulse(
      player,
      impulse.vx,
      impulse.vy,
      impulse.vz,
      { x: impulse.spinX, y: impulse.spinY, z: impulse.spinZ },
      isHeader ? 'header' : isChip ? 'pass' : 'kick',
      power
    );
  }

  private performSkillOrTackle(player: FootballPlayer, snap: InputSnapshot): void {
    if (this.ballCarrier === player) {
      // Skill Spin burst!
      const dir = this.getAimDirection(player, snap);
      player.vel.set(dir.x * 11.2, 0, dir.z * 11.2);
      player.facing = Math.atan2(dir.x, dir.z);
      triggerPlayerAction(player, 'spin', 0.65);
      this.sound.playKick(0.3);
    } else {
      // Slide Tackle toward ball
      const dx = this.ball.pos.x - player.pos.x;
      const dz = this.ball.pos.z - player.pos.z;
      const len = Math.hypot(dx, dz) || 1;
      player.vel.set((dx / len) * 10.8, 0, (dz / len) * 10.8);
      player.facing = Math.atan2(dx / len, dz / len);
      triggerPlayerAction(player, 'slide_tackle', 0.72);
    }
  }

  private kickBallWithImpulse(
    kicker: FootballPlayer,
    vx: number,
    vy: number,
    vz: number,
    spin: { x: number; y: number; z: number },
    actionType: 'pass' | 'kick' | 'header',
    powerNorm: number
  ): void {
    const horizLen = Math.hypot(vx, vz) || 1;
    const dx = vx / horizLen;
    const dz = vz / horizLen;

    this.ballCarrier = null;
    this.lastTouchTeam = kicker.team;
    this.stealCooldown = 0.24;
    this.ball.pos.x = kicker.pos.x + dx * 0.68;
    this.ball.pos.z = kicker.pos.z + dz * 0.68;
    this.ball.pos.y = Math.max(BALL_RADIUS, this.ball.pos.y);
    this.ball.vel = { x: vx, y: vy, z: vz };
    this.ball.spin = spin;

    kicker.facing = Math.atan2(dx, dz);
    triggerPlayerAction(kicker, actionType, actionType === 'kick' ? 0.56 : 0.48);
    this.sound.playKick(powerNorm);
  }

  private showBanner(title: string, sub: string, duration: number): void {
    this.hud.bannerTitleEl.textContent = title;
    this.hud.bannerSubEl.textContent = sub;
    this.hud.bannerEl.hidden = false;
    this.bannerTimer = duration;
  }

  private showTacticToast(text: string): void {
    this.hud.tacticToastEl.textContent = text;
    this.hud.tacticToastEl.hidden = false;
    this.tacticToastTimer = 2.0;
  }

  private announce(msg: string): void {
    this.hud.srAnnouncer.textContent = msg;
  }

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    if (this.mode === 'menu' || this.paused) {
      this.input.pollMenuGamepad(dt);
    }

    if (!this.paused) {
      this.elapsed += dt;
      if (this.mode === 'menu') {
        this.updateMenuBackdrop(dt);
      } else {
        this.updateMatch(dt);
      }
    }

    if (this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  };

  private updateMenuBackdrop(dt: number): void {
    if (this.ledTexture && !this.reducedMotion) {
      this.ledTexture.offset.x = (this.ledTexture.offset.x + dt * 0.06) % 1;
    }
    this.updatePlayersVisuals(dt, false);

    const angle = this.reducedMotion ? 0.35 : this.elapsed * 0.14;
    const desiredPos = new THREE.Vector3(Math.sin(angle) * 26, 15.0 + Math.cos(angle * 0.7) * 2.0, 31.0);
    const desiredTarget = new THREE.Vector3(Math.sin(angle * 0.5) * 8, 1.2, -3);
    this.camPos.lerp(desiredPos, Math.min(1, dt * 2.2));
    this.camTarget.lerp(desiredTarget, Math.min(1, dt * 2.2));
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);
    this.updateShadowCenter();
  }

  private updateMatch(dt: number): void {
    if (this.ledTexture && !this.reducedMotion) {
      this.ledTexture.offset.x = (this.ledTexture.offset.x + dt * 0.075) % 1;
    }

    const snap = this.input.pollMatch();

    if (snap.pausePressed) {
      this.callbacks.onMenuBack?.();
      return;
    }

    if (snap.tacticIndexPressed !== null && !this.matchOver) {
      const preset = TACTICAL_STYLES[snap.tacticIndexPressed];
      if (preset) {
        const updated: TacticsConfig = {
          ...this.config.homeTactics,
          style: preset.id,
          depth: preset.defLine,
          width: preset.width,
          press: preset.press,
        };
        this.applyHomeTactics(updated, true);
        this.callbacks.onQuickTacticChanged?.(updated);
      }
    }

    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) this.hud.bannerEl.hidden = true;
    }
    if (this.tacticToastTimer > 0) {
      this.tacticToastTimer -= dt;
      if (this.tacticToastTimer <= 0) this.hud.tacticToastEl.hidden = true;
    }
    if (this.stealCooldown > 0) {
      this.stealCooldown = Math.max(0, this.stealCooldown - dt);
    }

    if (this.goalResetTimer > 0) {
      this.goalResetTimer -= dt;
      this.stepBallAndEvents(dt, true);
      this.updatePlayersVisuals(dt, true);
      this.updateCamera(dt);
      this.drawMinimap();
      if (this.goalResetTimer <= 0 && !this.matchOver) {
        const concededTeam: TeamId = this.ball.pos.x > 0 ? 'away' : 'home';
        this.resetKickoff(concededTeam);
        this.sound.playWhistle(false);
      }
      return;
    }

    if (this.restartPauseTimer > 0) {
      this.restartPauseTimer -= dt;
      this.updatePlayersVisuals(dt, true);
      this.updateCamera(dt);
      this.drawMinimap();
      return;
    }

    if (!this.matchOver) {
      this.matchTime += dt;
      if (this.matchTime >= this.config.durationSeconds) {
        this.matchTime = this.config.durationSeconds;
        this.matchOver = true;
        this.sound.playWhistle(true);
        const result =
          this.scoreHome > this.scoreAway
            ? `${this.homeDef.short} WINS ${this.scoreHome} - ${this.scoreAway}`
            : this.scoreAway > this.scoreHome
              ? `${this.awayDef.short} WINS ${this.scoreAway} - ${this.scoreHome}`
              : `DRAW ${this.scoreHome} - ${this.scoreAway}`;
        this.showBanner('FULL TIME', result, 6.0);
        this.announce(`Full time. ${result}`);
      }
    }

    if (!this.matchOver) {
      this.handleHumanActions(snap, dt);
      this.updateHumanPlayer(snap, dt);

      const ballVec = new THREE.Vector3(this.ball.pos.x, this.ball.pos.y, this.ball.pos.z);
      const velVec = new THREE.Vector3(this.ball.vel.x, this.ball.vel.y, this.ball.vel.z);
      const aiRes = stepTeamAI({
        players: this.players,
        ballPos: ballVec,
        ballVel: velVec,
        ballCarrier: this.ballCarrier,
        activeHomeIndex: this.activeHomeIndex,
        config: this.config,
        dt,
      });

      for (const k of aiRes.kicks) {
        if (k.isPass) {
          const spd = THREE.MathUtils.clamp(14 + k.power * 16, 14, 27);
          this.kickBallWithImpulse(
            k.kicker,
            k.dirX * spd,
            k.isChip ? 6.8 : 1.5,
            k.dirZ * spd,
            { x: 0, y: 0, z: 0 },
            'pass',
            k.power
          );
        } else {
          const attackDir: 1 | -1 = k.kicker.team === 'home' ? 1 : -1;
          const imp = computeShotImpulse({
            ballPos: this.ball.pos,
            aimDirX: k.dirX,
            aimDirZ: k.dirZ,
            power: k.power,
            isChip: false,
            isHeader: false,
            attackDir,
            steerZ: 0,
          });
          this.kickBallWithImpulse(
            k.kicker,
            imp.vx,
            imp.vy,
            imp.vz,
            { x: imp.spinX, y: imp.spinY, z: imp.spinZ },
            'kick',
            k.power
          );
        }
      }
    }

    this.stepBallAndEvents(dt, false);
    this.updatePlayersVisuals(dt, true);
    this.updateAimGuides(snap);
    this.updateCamera(dt);
    this.updateScoreboardHud();
    this.drawMinimap();
    this.input.updateTouchActionLabels(this.ballCarrier?.team === 'home');
  }

  private handleHumanActions(snap: InputSnapshot, dt: number): void {
    const active = this.players[this.activeHomeIndex];
    if (!active) return;

    const distToBall = Math.hypot(active.pos.x - this.ball.pos.x, active.pos.z - this.ball.pos.z);
    const hasAccess = this.ballCarrier === active || (this.ballCarrier === null && distToBall < 2.1);

    if (snap.switchPressed) {
      this.switchToNearestHomePlayer();
    }

    if (snap.passPressed) {
      if (hasAccess) {
        this.performPass(active, snap, false);
      } else {
        this.switchToNearestHomePlayer();
      }
    }

    if (snap.chipPressed) {
      if (hasAccess) {
        this.performPass(active, snap, true);
      } else {
        this.switchToNearestHomePlayer();
      }
    }

    if (snap.skillPressed) {
      this.performSkillOrTackle(active, snap);
    }

    if (snap.shootJustPressed) {
      if (hasAccess) {
        this.chargingShot = true;
        this.shotPower = 0.22;
      } else {
        this.performSkillOrTackle(active, snap);
      }
    }

    if (this.chargingShot && snap.shootHeld) {
      this.shotPower = Math.min(1.0, this.shotPower + dt * 1.15);
      this.updatePowerHud(this.shotPower);
    }

    if (snap.shootJustReleased && this.chargingShot) {
      this.chargingShot = false;
      this.releaseShot(snap, false);
    }
  }

  private updateHumanPlayer(snap: InputSnapshot, dt: number): void {
    const p = this.players[this.activeHomeIndex];
    if (!p) return;

    if (p.actionState === 'slide_tackle' || p.actionState === 'trip') {
      p.vel.multiplyScalar(Math.max(0, 1 - dt * 4.5));
      p.pos.x = THREE.MathUtils.clamp(p.pos.x + p.vel.x * dt, -HALF_PITCH_L - 1.5, HALF_PITCH_L + 1.5);
      p.pos.z = THREE.MathUtils.clamp(p.pos.z + p.vel.z * dt, -HALF_PITCH_W - 1.5, HALF_PITCH_W + 1.5);
      return;
    }

    const moving = Math.hypot(snap.moveX, snap.moveZ) > 0.08;
    const sprinting = moving && snap.sprint && p.stamina > 3;

    if (sprinting) {
      p.stamina = Math.max(0, p.stamina - dt * 24);
    } else {
      p.stamina = Math.min(100, p.stamina + dt * (moving ? 9 : 18));
    }

    const maxSpeed = sprinting ? 11.0 : 7.5;
    const dribbleScale = this.ballCarrier === p ? 0.95 : 1.0;

    if (moving) {
      const vx = snap.moveX * maxSpeed * dribbleScale;
      const vz = snap.moveZ * maxSpeed * dribbleScale;
      p.vel.x = THREE.MathUtils.lerp(p.vel.x, vx, Math.min(1, dt * 14));
      p.vel.z = THREE.MathUtils.lerp(p.vel.z, vz, Math.min(1, dt * 14));
      p.facing = Math.atan2(p.vel.x, p.vel.z);
    } else {
      p.vel.multiplyScalar(Math.max(0, 1 - dt * 12));
    }

    p.pos.x = THREE.MathUtils.clamp(p.pos.x + p.vel.x * dt, -HALF_PITCH_L - 1.5, HALF_PITCH_L + 1.5);
    p.pos.z = THREE.MathUtils.clamp(p.pos.z + p.vel.z * dt, -HALF_PITCH_W - 1.5, HALF_PITCH_W + 1.5);

    const stamPct = Math.round(p.stamina);
    this.hud.staminaFill.style.width = `${stamPct}%`;
    this.hud.staminaTrack.setAttribute('aria-valuenow', String(stamPct));
  }

  private stepBallAndEvents(dt: number, inCelebration: boolean): void {
    // Player-to-player soft collision separation
    for (let i = 0; i < this.players.length; i++) {
      for (let j = i + 1; j < this.players.length; j++) {
        const a = this.players[i];
        const b = this.players[j];
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const d2 = dx * dx + dz * dz;
        if (d2 > 0.0001 && d2 < 0.72) {
          const d = Math.sqrt(d2);
          const push = (0.85 - d) * 0.5;
          const nx = dx / d;
          const nz = dz / d;
          a.pos.x -= nx * push;
          a.pos.z -= nz * push;
          b.pos.x += nx * push;
          b.pos.z += nz * push;
        }
      }
    }

    if (this.ballCarrier) {
      const c = this.ballCarrier;
      const fx = Math.sin(c.facing);
      const fz = Math.cos(c.facing);
      this.ball.pos.x = c.pos.x + fx * 0.62;
      this.ball.pos.y = BALL_RADIUS;
      this.ball.pos.z = c.pos.z + fz * 0.62;
      this.ball.vel = { x: c.vel.x, y: 0, z: c.vel.z };
      this.lastTouchTeam = c.team;

      const speed = Math.hypot(c.vel.x, c.vel.z);
      if (speed > 0.1) {
        const axis = new THREE.Vector3(c.vel.z, 0, -c.vel.x).normalize();
        this.ballMesh.rotateOnWorldAxis(axis, (speed * dt) / BALL_RADIUS);
      }

      if (this.stealCooldown <= 0) {
        for (const opp of this.players) {
          if (opp.team === c.team) continue;
          const isSliding = opp.actionState === 'slide_tackle';
          const reach = opp.isKeeper ? 1.25 : isSliding ? 1.35 : 0.88;
          const d = Math.hypot(opp.pos.x - this.ball.pos.x, opp.pos.z - this.ball.pos.z);
          if (d < reach) {
            if (isSliding) {
              triggerPlayerAction(c, 'trip', 0.65);
            } else {
              triggerPlayerAction(c, 'stumble', 0.45);
            }
            this.ballCarrier = opp;
            this.lastTouchTeam = opp.team;
            this.stealCooldown = 0.48;
            this.sound.playKick(0.36);
            if (opp.team === 'home' && !opp.isKeeper) {
              this.activeHomeIndex = opp.id;
              this.syncActivePlayerHud();
            }
            break;
          }
        }
      }
    } else {
      const events = stepBallSubstepped(this.ball, dt, inCelebration);

      const horizSpeed = Math.hypot(this.ball.vel.x, this.ball.vel.z);
      if (horizSpeed > 0.08) {
        const axis = new THREE.Vector3(this.ball.vel.z, 0, -this.ball.vel.x).normalize();
        this.ballMesh.rotateOnWorldAxis(axis, (horizSpeed * dt) / BALL_RADIUS);
      }

      for (const ev of events) {
        if (ev.type === 'post_hit') {
          this.sound.playPostClang();
        } else if (ev.type === 'goal') {
          this.onGoalScored(ev.scoringTeam);
          break;
        } else if (ev.type === 'throw_in') {
          this.handleRestartSetPiece('throw_in', ev.x, ev.z);
          break;
        } else if (ev.type === 'corner_or_goalkick') {
          const isLeft = ev.side === 'left';
          const defendingTeam: TeamId = isLeft ? 'home' : 'away';
          const isCorner = this.lastTouchTeam === defendingTeam;
          const rx = isCorner ? (isLeft ? -HALF_PITCH_L + 0.8 : HALF_PITCH_L - 0.8) : isLeft ? -HALF_PITCH_L + 5.5 : HALF_PITCH_L - 5.5;
          const rz = isCorner ? (ev.z >= 0 ? HALF_PITCH_W - 0.8 : -HALF_PITCH_W + 0.8) : 0;
          this.handleRestartSetPiece(isCorner ? 'corner' : 'goalkick', rx, rz, isCorner ? (defendingTeam === 'home' ? 'away' : 'home') : defendingTeam);
          break;
        }
      }

      // Loose ball pickup / Goalkeeper parry
      if (this.stealCooldown <= 0 && !inCelebration && this.goalResetTimer <= 0 && this.ball.pos.y < 1.35) {
        for (const p of this.players) {
          const reach = p.isKeeper ? 1.15 : 0.86;
          const d = Math.hypot(p.pos.x - this.ball.pos.x, p.pos.z - this.ball.pos.z);
          if (d < reach) {
            // Blistering shots (> 26 m/s) parry outward off goalkeeper instead of gluing!
            if (p.isKeeper && horizSpeed > 26 && Math.random() < 0.65) {
              this.ball.vel.x = -this.ball.vel.x * 0.42;
              this.ball.vel.z += (Math.random() - 0.5) * 8.0;
              this.ball.vel.y = 3.2;
              this.stealCooldown = 0.28;
              this.sound.playKick(0.55);
              break;
            }
            this.ballCarrier = p;
            this.lastTouchTeam = p.team;
            this.stealCooldown = 0.25;
            if (horizSpeed > 12) {
              triggerPlayerAction(p, 'receive', 0.42);
            }
            if (p.team === 'home' && !p.isKeeper) {
              this.activeHomeIndex = p.id;
              this.syncActivePlayerHud();
            }
            break;
          }
        }
      }
    }

    this.ballMesh.position.set(this.ball.pos.x, this.ball.pos.y, this.ball.pos.z);
  }

  private handleRestartSetPiece(
    kind: 'throw_in' | 'corner' | 'goalkick',
    rx: number,
    rz: number,
    explicitTeam?: TeamId
  ): void {
    const awardingTeam: TeamId = explicitTeam ?? (this.lastTouchTeam === 'home' ? 'away' : 'home');
    this.ball.pos = { x: rx, y: BALL_RADIUS, z: rz };
    this.ball.vel = { x: 0, y: 0, z: 0 };
    this.ball.spin = { x: 0, y: 0, z: 0 };
    this.ballCarrier = null;
    this.stealCooldown = 0.35;
    this.restartPauseTimer = 0.85;

    const takers = this.players.filter((p) => p.team === awardingTeam && (kind === 'goalkick' ? p.isKeeper : !p.isKeeper));
    const taker = takers.sort(
      (a, b) =>
        Math.hypot(a.pos.x - rx, a.pos.z - rz) - Math.hypot(b.pos.x - rx, b.pos.z - rz)
    )[0];

    if (taker) {
      taker.pos.set(rx, 0, rz);
      taker.vel.set(0, 0, 0);
      this.ballCarrier = taker;
      if (kind === 'throw_in') triggerPlayerAction(taker, 'throw_in', 0.75);
      if (taker.team === 'home' && !taker.isKeeper) {
        this.activeHomeIndex = taker.id;
        this.syncActivePlayerHud();
      }
    }

    const label = kind === 'throw_in' ? 'THROW IN' : kind === 'corner' ? 'CORNER KICK' : 'GOAL KICK';
    const club = awardingTeam === 'home' ? this.homeDef.short : this.awayDef.short;
    this.showTacticToast(`${label} · ${club}`);
    this.sound.playWhistle(false);
  }

  private onGoalScored(scoringTeam: TeamId): void {
    if (scoringTeam === 'home') {
      this.scoreHome += 1;
      this.showBanner('GOAL!', `${this.homeDef.name.toUpperCase()} SCORES`, 2.4);
      this.announce(`Goal! ${this.homeDef.name} scores. ${this.scoreHome} to ${this.scoreAway}.`);
    } else {
      this.scoreAway += 1;
      this.showBanner('GOAL!', `${this.awayDef.name.toUpperCase()} SCORES`, 2.4);
      this.announce(`Goal! ${this.awayDef.name} scores. ${this.scoreHome} to ${this.scoreAway}.`);
    }

    for (const p of this.players) {
      if (p.team === scoringTeam && !p.isKeeper) {
        p.celebrateTimer = 2.3;
      }
    }

    this.goalResetTimer = 2.4;
    this.ballCarrier = null;
    this.ball.vel.x *= 0.35;
    this.ball.vel.z *= 0.35;
    this.sound.playWhistle(true);
    this.sound.playGoalCheer();
    this.updateScoreboardHud();
  }

  private updatePlayersVisuals(dt: number, showSelection: boolean): void {
    for (const p of this.players) {
      updatePlayerAnimation(
        p,
        dt,
        this.elapsed,
        showSelection && p.id === this.activeHomeIndex,
        this.ballCarrier === p
      );
    }
  }

  private updateAimGuides(snap: InputSnapshot): void {
    const active = this.players[this.activeHomeIndex];
    if (!active) return;

    const dist = Math.hypot(active.pos.x - this.ball.pos.x, active.pos.z - this.ball.pos.z);
    const show =
      !this.matchOver &&
      this.goalResetTimer <= 0 &&
      (this.ballCarrier === active || dist < 4.5);

    this.aimArrow.visible = show;
    this.aimLine.visible = show;
    if (!show) return;

    const dir = this.getAimDirection(active, snap);
    const angle = Math.atan2(-dir.z, dir.x);

    this.aimArrow.position.set(this.ball.pos.x + dir.x * 0.75, 0.04, this.ball.pos.z + dir.z * 0.75);
    this.aimArrow.rotation.y = angle;

    const lineLen = this.chargingShot ? 10 + this.shotPower * 15 : 11.5;
    const endX = THREE.MathUtils.clamp(this.ball.pos.x + dir.x * lineLen, -HALF_PITCH_L, HALF_PITCH_L);
    const endZ = THREE.MathUtils.clamp(this.ball.pos.z + dir.z * lineLen, -HALF_PITCH_W, HALF_PITCH_W);

    const posAttr = this.aimLineGeo.getAttribute('position') as THREE.BufferAttribute;
    posAttr.setXYZ(0, this.ball.pos.x, 0.06, this.ball.pos.z);
    posAttr.setXYZ(1, endX, 0.06, endZ);
    posAttr.needsUpdate = true;
    this.aimLine.computeLineDistances();
  }

  private updateCamera(dt: number): void {
    const desiredPos = new THREE.Vector3();
    const desiredTarget = new THREE.Vector3();

    if (this.cameraMode === 'broadcast') {
      // Screenshot-matched crisp broadcast perspective
      desiredPos.set(
        THREE.MathUtils.clamp(this.ball.pos.x * 0.76 - 2.0, -34, 34),
        10.8,
        23.2 + this.ball.pos.z * 0.28
      );
      desiredTarget.set(
        THREE.MathUtils.clamp(this.ball.pos.x * 0.88 + 3.5, -40, 40),
        1.2,
        THREE.MathUtils.clamp(this.ball.pos.z * 0.55 - 2.0, -18, 16)
      );
    } else if (this.cameraMode === 'broadcast_wide') {
      desiredPos.set(
        THREE.MathUtils.clamp(this.ball.pos.x * 0.56 - 2.5, -28, 28),
        17.2,
        35.8 + this.ball.pos.z * 0.14
      );
      desiredTarget.set(
        THREE.MathUtils.clamp(this.ball.pos.x * 0.68 + 3.0, -32, 32),
        1.1,
        THREE.MathUtils.clamp(this.ball.pos.z * 0.35 - 2.4, -16, 14)
      );
    } else {
      const p = this.players[this.activeHomeIndex];
      if (p) {
        desiredPos.set(p.pos.x - 11.5, 7.6, p.pos.z + 12.8);
        desiredTarget.set(
          THREE.MathUtils.lerp(p.pos.x, this.ball.pos.x, 0.45) + 5.0,
          1.1,
          THREE.MathUtils.lerp(p.pos.z, this.ball.pos.z, 0.45)
        );
      }
    }

    const alpha = Math.min(1, dt * 5.2);
    this.camPos.lerp(desiredPos, alpha);
    this.camTarget.lerp(desiredTarget, alpha);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);
    this.updateShadowCenter();
  }

  private updateShadowCenter(): void {
    const cx = THREE.MathUtils.clamp(this.ball.pos.x * 0.6, -24, 24);
    const cz = THREE.MathUtils.clamp(this.ball.pos.z * 0.5, -14, 14);
    this.sunLight.target.position.set(cx, 0, cz);
    this.sunLight.position.set(cx - 20, 36, cz + 22);
    this.sunLight.target.updateMatrixWorld();
  }

  private syncBroadcastHeader(): void {
    this.hud.homeCodeEl.textContent = this.homeDef.short;
    this.hud.awayCodeEl.textContent = this.awayDef.short;
    this.hud.homeSwatchEl.style.backgroundColor = this.homeDef.jersey;
    this.hud.awaySwatchEl.style.backgroundColor = this.awayDef.jersey;
    const styleDef = getTacticalStyle(this.config.homeTactics.style);
    this.hud.tacticTagEl.textContent = `${this.config.homeTactics.formation} · ${styleDef.label.toUpperCase()}`;
  }

  private syncActivePlayerHud(): void {
    const active = this.players[this.activeHomeIndex];
    if (!active) return;
    this.hud.activePlayerEl.textContent = `#${active.jerseyNumber} ${active.posLabel} · ${this.homeDef.name.toUpperCase()}`;
  }

  private updateScoreboardHud(): void {
    this.hud.scoreEl.textContent = `${this.scoreHome} - ${this.scoreAway}`;
    const totalSec = Math.floor(this.matchTime);
    const mins = String(Math.floor(totalSec / 60)).padStart(2, '0');
    const secs = String(totalSec % 60).padStart(2, '0');
    this.hud.clockEl.textContent = `${mins}:${secs}`;
  }

  private updatePowerHud(power: number): void {
    const pct = Math.round(power * 100);
    this.hud.powerFill.style.width = `${pct}%`;
    this.hud.powerTrack.setAttribute('aria-valuenow', String(pct));
  }

  private drawMinimap(): void {
    const ctx = this.minimapCtx;
    const w = this.hud.minimapCanvas.width;
    const h = this.hud.minimapCanvas.height;
    const pad = 8;
    const fw = w - pad * 2;
    const fh = h - pad * 2;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(26, 62, 28, 0.88)';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = 1.1;
    ctx.strokeRect(pad, pad, fw, fh);

    ctx.beginPath();
    ctx.moveTo(w / 2, pad);
    ctx.lineTo(w / 2, h - pad);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 16, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeRect(pad, h / 2 - 22, 22, 44);
    ctx.strokeRect(w - pad - 22, h / 2 - 22, 22, 44);

    const toMapX = (wx: number) => pad + ((wx + HALF_PITCH_L) / PITCH_LENGTH) * fw;
    const toMapY = (wz: number) => pad + ((wz + HALF_PITCH_W) / PITCH_WIDTH) * fh;

    for (const p of this.players) {
      const mx = toMapX(p.pos.x);
      const my = toMapY(p.pos.z);

      if (p.id === this.activeHomeIndex) {
        ctx.strokeStyle = '#b4f82c';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(mx, my, 5.2, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = p.team === 'home' ? this.homeDef.jersey : this.awayDef.jersey;
      ctx.strokeStyle = 'rgba(0,0,0,0.65)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.arc(mx, my, 3.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    const bx = toMapX(this.ball.pos.x);
    const by = toMapY(this.ball.pos.z);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(bx, by, 2.7, 0, Math.PI * 2);
    ctx.fill();
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    this.clearTeams();
    this.composer?.dispose();
    this.sound.dispose();
    this.renderer.dispose();
  }
}
