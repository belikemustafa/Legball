import * as THREE from 'three';
import { loadGameAssets, type CustomPlayerModel } from './assets';
import { SoundEngine } from './audio';
import {
  BALL_RADIUS,
  GOAL_DEPTH,
  GOAL_HEIGHT,
  GRAVITY,
  HALF_GOAL_W,
  HALF_PITCH_L,
  HALF_PITCH_W,
  PITCH_LENGTH,
  PITCH_WIDTH,
  type TeamId,
} from './constants';
import { StadiumCrowd } from './crowd';
import {
  DEFAULT_MATCH_CONFIG,
  FORMATIONS,
  TACTICAL_STYLES,
  getTacticalStyle,
  getTeamById,
  type CameraMode,
  type MatchConfig,
  type TacticsConfig,
  type TeamDef,
} from './data';
import {
  createPlayerRig,
  disposePlayerRig,
  updatePlayerAnimation,
  type FootballPlayer,
} from './player';
import { createPitchTexture } from './textures';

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
  onMatchEnded?: (summary: { homeScore: number; awayScore: number; homeTeam: TeamDef; awayTeam: TeamDef }) => void;
}

export class FootballGame {
  private readonly canvas: HTMLCanvasElement;
  private readonly hud: HudElements;
  private readonly callbacks: EngineCallbacks;
  private readonly minimapCtx: CanvasRenderingContext2D;
  private readonly sound = new SoundEngine();
  private readonly reducedMotion: boolean;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;

  private crowd: StadiumCrowd | null = null;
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
  private activeHomeIndex = 10; // Striker
  private ballPos = new THREE.Vector3(0, BALL_RADIUS, 0);
  private ballVel = new THREE.Vector3(0, 0, 0);
  private ballCarrier: FootballPlayer | null = null;
  private stealCooldown = 0;

  private scoreHome = 0;
  private scoreAway = 0;
  private matchTime = 0;
  private matchOver = false;
  private paused = false;
  private goalResetTimer = 0;
  private bannerTimer = 0;
  private tacticToastTimer = 0;
  private cameraMode: CameraMode = 'broadcast';

  // Input state
  private readonly keys = new Set<string>();
  private readonly raycaster = new THREE.Raycaster();
  private readonly mouseNdc = new THREE.Vector2(0.3, 0);
  private readonly aimWorld = new THREE.Vector3(12, 0, 0);
  private readonly pitchPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private hasPointerAim = false;

  private chargingShot = false;
  private shotPower = 0;

  // Camera smoothing
  private readonly camPos = new THREE.Vector3(-4, 17.5, 36.5);
  private readonly camTarget = new THREE.Vector3(2, 1.0, -2);

  private rafId = 0;
  private lastTime = 0;
  private elapsed = 0;
  private disposed = false;
  private ready = false;

  constructor(canvas: HTMLCanvasElement, hud: HudElements, callbacks: EngineCallbacks = {}) {
    this.canvas = canvas;
    this.hud = hud;
    this.callbacks = callbacks;
    this.minimapCtx = hud.minimapCanvas.getContext('2d')!;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.4, 280);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);

    this.scene.background = new THREE.Color(0x090f1d);
    this.scene.fog = new THREE.FogExp2(0x090f1d, 0.0034);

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
      opacity: 0.65,
      dashSize: 0.75,
      gapSize: 0.55,
    });
    this.aimLine = new THREE.Line(this.aimLineGeo, dashMat);
    this.aimLine.visible = false;
    this.scene.add(this.aimLine);

    this.setupLighting();
    this.setupPitch();
    this.bindInputs();
  }

  async init(): Promise<void> {
    const assets = await loadGameAssets(this.renderer, this.camera, this.scene);
    if (this.disposed) return;

    this.ledTexture = assets.ledTexture;
    this.playerTemplate = assets.playerTemplate;

    const scaleX = PITCH_LENGTH / 84;
    const scaleZ = PITCH_WIDTH / 52;

    assets.stadium.scale.set(scaleX, 1, scaleZ);
    this.scene.add(assets.stadium);

    this.crowd = new StadiumCrowd(this.reducedMotion);
    this.crowd.mesh.scale.set(scaleX, 1, scaleZ);
    this.scene.add(this.crowd.mesh);

    const rightGoal = assets.goalTemplate.clone();
    rightGoal.position.set(HALF_PITCH_L, 0, 0);
    this.scene.add(rightGoal);

    const leftGoal = assets.goalTemplate.clone();
    leftGoal.position.set(-HALF_PITCH_L, 0, 0);
    leftGoal.rotation.y = Math.PI;
    this.scene.add(leftGoal);

    this.ballMesh = assets.football;
    this.ballMesh.position.copy(this.ballPos);
    this.scene.add(this.ballMesh);

    this.spawnTeams(this.config);
    this.resetKickoff('home');
    this.ready = true;

    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  startMatch(nextConfig: MatchConfig): void {
    this.config = structuredClone(nextConfig);
    this.homeDef = getTeamById(this.config.homeTeam);
    this.awayDef = getTeamById(this.config.awayTeam);
    this.cameraMode = this.config.cameraMode;
    this.mode = 'playing';
    this.paused = false;
    this.scoreHome = 0;
    this.scoreAway = 0;
    this.matchTime = 0;
    this.matchOver = false;
    this.goalResetTimer = 0;

    if (this.ready) {
      this.spawnTeams(this.config);
      this.resetKickoff('home');
      this.sound.unlock();
      this.sound.playWhistle(false);
    }

    this.syncBroadcastHeader();
    this.updateScoreboardHud();
    this.showBanner('KICK OFF', `${this.homeDef.name.toUpperCase()} vs ${this.awayDef.name.toUpperCase()}`, 2.4);
    this.announce(`Kick off. ${this.homeDef.name} versus ${this.awayDef.name}. 11 versus 11.`);
    this.canvas.focus({ preventScroll: true });
  }

  returnToMenu(): void {
    this.mode = 'menu';
    this.paused = false;
    this.keys.clear();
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

  getActiveConfig(): MatchConfig {
    return structuredClone(this.config);
  }

  setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.config.cameraMode = mode;
  }

  toggleCameraMode(): CameraMode {
    this.setCameraMode(this.cameraMode === 'broadcast' ? 'follow' : 'broadcast');
    return this.cameraMode;
  }

  toggleMute(): boolean {
    const next = !this.sound.isMuted();
    this.sound.setMuted(next);
    return next;
  }

  isMuted(): boolean {
    return this.sound.isMuted();
  }

  unlockAudio(): void {
    this.sound.unlock();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) {
      this.keys.clear();
      this.chargingShot = false;
      this.shotPower = 0;
      this.updatePowerHud(0);
    }
  }

  resetMatch(): void {
    this.startMatch(this.config);
  }

  private setupLighting(): void {
    const hemi = new THREE.HemisphereLight(0xd9e8ff, 0x1e4a18, 0.94);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff9ee, 2.35);
    sun.position.set(-20, 38, 24);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 6;
    sun.shadow.camera.far = 135;
    sun.shadow.camera.left = -58;
    sun.shadow.camera.right = 58;
    sun.shadow.camera.top = 42;
    sun.shadow.camera.bottom = -42;
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);

    const fill = new THREE.DirectionalLight(0xcbe0ff, 0.9);
    fill.position.set(26, 30, -26);
    this.scene.add(fill);

    const haloTex = this.createHaloTexture();
    const spriteMat = new THREE.SpriteMaterial({
      map: haloTex,
      color: 0xf4f8ff,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (const lx of [-34, -12, 12, 34]) {
      const sp = new THREE.Sprite(spriteMat);
      sp.position.set(lx, 19.2, -39.0);
      sp.scale.set(14, 8.0, 1);
      this.scene.add(sp);
    }
  }

  private createHaloTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    g.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
    g.addColorStop(0.35, 'rgba(200, 230, 255, 0.42)');
    g.addColorStop(1, 'rgba(200, 230, 255, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private setupPitch(): void {
    const pitchTex = createPitchTexture(Math.min(16, this.renderer.capabilities.getMaxAnisotropy()));
    const pitchGeo = new THREE.PlaneGeometry(107.0, 69.0);
    pitchGeo.rotateX(-Math.PI / 2);
    const pitchMat = new THREE.MeshStandardMaterial({
      map: pitchTex,
      roughness: 0.86,
      metalness: 0.0,
    });
    const pitchMesh = new THREE.Mesh(pitchGeo, pitchMat);
    pitchMesh.receiveShadow = true;
    this.scene.add(pitchMesh);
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

    // 11 Home players (indices 0..10)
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
        stamina: 100,
        stridePhase: idx * 0.7,
        kickTimer: 0,
        kickKind: 'shot',
        diveDir: 1,
        diveTimer: 0,
        rig,
      });
    });

    // 11 Away players (indices 11..21)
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
        stamina: 100,
        stridePhase: (idx + 11) * 0.7,
        kickTimer: 0,
        kickKind: 'shot',
        diveDir: 1,
        diveTimer: 0,
        rig,
      });
    });

    this.activeHomeIndex = 10; // Primary striker
  }

  private resetKickoff(kickoffTeam: TeamId): void {
    this.ballPos.set(0, BALL_RADIUS, 0);
    this.ballVel.set(0, 0, 0);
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
      p.stamina = Math.max(p.stamina, 88);
      p.diveTimer = 0;
      p.kickTimer = 0;
    }

    this.activeHomeIndex = 10;
    this.updatePowerHud(0);
    this.syncActivePlayerHud();
  }

  private bindInputs(): void {
    const onKeyDown = (e: KeyboardEvent) => {
      if (this.mode !== 'playing' || this.players.length === 0) return;
      if (this.paused && e.code !== 'Escape') return;
      this.sound.unlock();

      if (e.code === 'Space') {
        if (document.activeElement instanceof HTMLButtonElement) return;
        e.preventDefault();
        if (!this.chargingShot && !this.matchOver && this.goalResetTimer <= 0) {
          const active = this.players[this.activeHomeIndex];
          if (this.ballCarrier === active || active.pos.distanceTo(this.ballPos) < 1.9) {
            this.chargingShot = true;
            this.shotPower = 0.15;
          } else {
            this.performTackleLunge(active);
          }
        }
        return;
      }

      if (e.code === 'KeyQ') {
        this.switchToNearestHomePlayer();
        return;
      }

      // Live FIFA D-Pad tactical hotkeys 1..5
      const styleIdx = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'].indexOf(e.code);
      if (styleIdx !== -1 && !this.matchOver) {
        const preset = TACTICAL_STYLES[styleIdx];
        const updated: TacticsConfig = {
          ...this.config.homeTactics,
          style: preset.id,
          depth: preset.defLine,
          width: preset.width,
          press: preset.press,
        };
        this.applyHomeTactics(updated, true);
        this.callbacks.onQuickTacticChanged?.(updated);
        return;
      }

      this.keys.add(e.code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
      if (e.code === 'Space' && this.chargingShot) {
        this.chargingShot = false;
        this.releaseShot();
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (this.mode !== 'playing') return;
      const rect = this.canvas.getBoundingClientRect();
      this.mouseNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.mouseNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.hasPointerAim = true;
      this.updateMouseAimWorld();
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 || this.mode !== 'playing' || this.paused || this.players.length === 0) return;
      this.sound.unlock();
      this.canvas.focus({ preventScroll: true });

      const rect = this.canvas.getBoundingClientRect();
      this.mouseNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.mouseNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.hasPointerAim = true;
      this.updateMouseAimWorld();

      if (this.matchOver || this.goalResetTimer > 0) return;

      const active = this.players[this.activeHomeIndex];
      const canKick = this.ballCarrier === active || (this.ballCarrier === null && active.pos.distanceTo(this.ballPos) < 1.65);
      if (canKick) {
        this.performPass(active);
      } else {
        this.switchToNearestHomePlayer();
      }
    };

    const onResize = () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    };

    const onBlur = () => {
      this.keys.clear();
      this.chargingShot = false;
      this.shotPower = 0;
      this.updatePowerHud(0);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    this.canvas.addEventListener('pointermove', onPointerMove);
    this.canvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('resize', onResize);
    window.addEventListener('blur', onBlur);
  }

  private updateMouseAimWorld(): void {
    this.raycaster.setFromCamera(this.mouseNdc, this.camera);
    const hit = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(this.pitchPlane, hit)) {
      this.aimWorld.copy(hit);
    }
  }

  private getAimDirection(fromPlayer: FootballPlayer): THREE.Vector3 {
    const dir = new THREE.Vector3();
    if (this.hasPointerAim) {
      dir.subVectors(this.aimWorld, fromPlayer.pos);
      dir.y = 0;
      if (dir.lengthSq() > 0.25) {
        return dir.normalize();
      }
    }
    return new THREE.Vector3(Math.sin(fromPlayer.facing), 0, Math.cos(fromPlayer.facing)).normalize();
  }

  private switchToNearestHomePlayer(): void {
    let bestIdx = this.activeHomeIndex;
    let bestDist = Infinity;
    for (let i = 1; i <= 10; i++) {
      const p = this.players[i];
      if (!p) continue;
      const d = p.pos.distanceToSquared(this.ballPos);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    this.activeHomeIndex = bestIdx;
    this.syncActivePlayerHud();
  }

  private performPass(player: FootballPlayer): void {
    const rawDir = this.getAimDirection(player);
    let passDir = rawDir.clone();
    let passSpeed = 20.5;

    let bestMate: FootballPlayer | null = null;
    let bestScore = -1;
    for (let i = 0; i <= 10; i++) {
      const mate = this.players[i];
      if (!mate || mate === player) continue;
      const toMate = new THREE.Vector3().subVectors(mate.pos, player.pos);
      toMate.y = 0;
      const dist = toMate.length();
      if (dist < 2.2 || dist > 56) continue;
      const dirNorm = toMate.clone().divideScalar(dist);
      const dot = dirNorm.dot(rawDir);
      if (dot > 0.87 && dot > bestScore) {
        bestScore = dot;
        bestMate = mate;
      }
    }

    if (bestMate) {
      const lead = bestMate.pos.clone().addScaledVector(bestMate.vel, 0.34);
      passDir.subVectors(lead, this.ballPos).setY(0).normalize();
      const dist = player.pos.distanceTo(bestMate.pos);
      passSpeed = THREE.MathUtils.clamp(12.5 + dist * 0.48, 13.5, 27);
      if (!bestMate.isKeeper) {
        this.activeHomeIndex = bestMate.id;
        this.syncActivePlayerHud();
      }
    }

    this.kickBall(player, passDir, passSpeed, 1.5, 0.44, true);
  }

  private releaseShot(): void {
    const player = this.players[this.activeHomeIndex];
    const canKick = this.ballCarrier === player || player.pos.distanceTo(this.ballPos) < 1.95;
    const power = Math.max(0.25, this.shotPower);
    this.updatePowerHud(0);
    if (!canKick) return;

    const aimDir = this.getAimDirection(player);
    if (aimDir.x > 0.28) {
      const targetZ = THREE.MathUtils.clamp(this.aimWorld.z, -HALF_GOAL_W + 0.5, HALF_GOAL_W - 0.5);
      const goalVec = new THREE.Vector3(HALF_PITCH_L - this.ballPos.x, 0, targetZ - this.ballPos.z).normalize();
      aimDir.lerp(goalVec, 0.45).normalize();
    }

    const speed = 19 + power * 19.5;
    const loft = 2.6 + power * 6.5;
    this.kickBall(player, aimDir, speed, loft, power, false);
  }

  private performTackleLunge(player: FootballPlayer): void {
    const toBall = new THREE.Vector3().subVectors(this.ballPos, player.pos).setY(0);
    if (toBall.lengthSq() > 0.01) {
      toBall.normalize();
      player.vel.addScaledVector(toBall, 5.4);
      player.facing = Math.atan2(toBall.x, toBall.z);
      player.kickKind = 'pass';
      player.kickTimer = 0.28;
    }
  }

  private kickBall(
    kicker: FootballPlayer,
    dir: THREE.Vector3,
    horizSpeed: number,
    verticalVel: number,
    powerNorm: number,
    isPass = false
  ): void {
    this.ballCarrier = null;
    this.stealCooldown = 0.26;
    this.ballPos.x = kicker.pos.x + dir.x * 0.68;
    this.ballPos.z = kicker.pos.z + dir.z * 0.68;
    this.ballPos.y = Math.max(BALL_RADIUS, this.ballPos.y);
    this.ballVel.set(dir.x * horizSpeed, verticalVel, dir.z * horizSpeed);

    kicker.facing = Math.atan2(dir.x, dir.z);
    kicker.kickKind = isPass ? 'pass' : 'shot';
    kicker.kickTimer = 0.45;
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

    if (!this.paused) {
      this.elapsed += dt;
      if (this.mode === 'menu') {
        this.updateMenuBackdrop(dt);
      } else {
        this.updateMatch(dt);
      }
    }

    this.renderer.render(this.scene, this.camera);
  };

  private updateMenuBackdrop(dt: number): void {
    if (this.ledTexture && !this.reducedMotion) {
      this.ledTexture.offset.x = (this.ledTexture.offset.x + dt * 0.06) % 1;
    }
    this.updatePlayersVisuals(dt, false);

    // Gentle broadcast sweep over the stadium in the background
    const angle = this.reducedMotion ? 0.35 : this.elapsed * 0.14;
    const desiredPos = new THREE.Vector3(Math.sin(angle) * 28, 17.5 + Math.cos(angle * 0.7) * 2.5, 36.5);
    const desiredTarget = new THREE.Vector3(Math.sin(angle * 0.5) * 8, 1.4, -4);
    this.camPos.lerp(desiredPos, Math.min(1, dt * 2.2));
    this.camTarget.lerp(desiredTarget, Math.min(1, dt * 2.2));
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);
  }

  private updateMatch(dt: number): void {
    if (this.ledTexture && !this.reducedMotion) {
      this.ledTexture.offset.x = (this.ledTexture.offset.x + dt * 0.075) % 1;
    }

    if (this.crowd) {
      this.crowd.update(dt, this.elapsed);
    }

    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) {
        this.hud.bannerEl.hidden = true;
      }
    }

    if (this.tacticToastTimer > 0) {
      this.tacticToastTimer -= dt;
      if (this.tacticToastTimer <= 0) {
        this.hud.tacticToastEl.hidden = true;
      }
    }

    if (this.stealCooldown > 0) {
      this.stealCooldown = Math.max(0, this.stealCooldown - dt);
    }

    if (this.goalResetTimer > 0) {
      this.goalResetTimer -= dt;
      this.stepBallPhysics(dt);
      this.updatePlayersVisuals(dt, true);
      this.updateCamera(dt);
      this.drawMinimap();
      if (this.goalResetTimer <= 0 && !this.matchOver) {
        const concededTeam: TeamId = this.ballPos.x > 0 ? 'away' : 'home';
        this.resetKickoff(concededTeam);
        this.sound.playWhistle(false);
      }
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
        this.callbacks.onMatchEnded?.({
          homeScore: this.scoreHome,
          awayScore: this.scoreAway,
          homeTeam: this.homeDef,
          awayTeam: this.awayDef,
        });
      }
    }

    if (this.chargingShot) {
      this.shotPower = Math.min(1, this.shotPower + dt * 1.2);
      this.updatePowerHud(this.shotPower);
    }

    if (!this.matchOver) {
      this.updateHumanPlayer(dt);
      this.updateAIPlayers(dt);
    }

    this.stepBallPhysics(dt);
    this.updatePlayersVisuals(dt, true);
    this.updateAimGuides();
    this.updateCamera(dt);
    this.updateScoreboardHud();
    this.drawMinimap();
  }

  private updateHumanPlayer(dt: number): void {
    const p = this.players[this.activeHomeIndex];
    if (!p) return;

    let ix = 0;
    let iz = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) iz -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) iz += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) ix -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) ix += 1;

    const moving = ix !== 0 || iz !== 0;
    const wantsSprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const sprinting = moving && wantsSprint && p.stamina > 3;

    if (sprinting) {
      p.stamina = Math.max(0, p.stamina - dt * 25);
    } else {
      p.stamina = Math.min(100, p.stamina + dt * (moving ? 9 : 18));
    }

    const maxSpeed = sprinting ? 10.8 : 7.4;
    const dribbleScale = this.ballCarrier === p ? 0.94 : 1.0;

    if (moving) {
      const len = Math.hypot(ix, iz);
      const vx = (ix / len) * maxSpeed * dribbleScale;
      const vz = (iz / len) * maxSpeed * dribbleScale;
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

  private getPressersForTeam(team: TeamId, maxPressers: number): Set<number> {
    const candidates: Array<{ id: number; d2: number }> = [];
    for (const p of this.players) {
      if (p.team !== team || p.isKeeper || p.id === this.activeHomeIndex) continue;
      candidates.push({ id: p.id, d2: p.pos.distanceToSquared(this.ballPos) });
    }
    candidates.sort((a, b) => a.d2 - b.d2);
    const chosen = new Set<number>();
    if (candidates[0]) chosen.add(candidates[0].id);
    if (maxPressers >= 2 && candidates[1] && candidates[1].d2 < 14 * 14) {
      chosen.add(candidates[1].id);
    }
    return chosen;
  }

  private updateAIPlayers(dt: number): void {
    const carrierTeam = this.ballCarrier?.team ?? null;
    const homeStyle = getTacticalStyle(this.config.homeTactics.style);
    const awayStyle = getTacticalStyle(this.config.awayTactics.style);

    const homeMaxPressers = this.config.homeTactics.press >= 70 ? 2 : 1;
    const awayMaxPressers = this.config.awayTactics.press >= 70 ? 2 : 1;
    const homePressers = this.getPressersForTeam('home', homeMaxPressers);
    const awayPressers = this.getPressersForTeam('away', awayMaxPressers);

    const diffSpeedMult =
      this.config.difficulty === 'amateur'
        ? 0.84
        : this.config.difficulty === 'world_class'
          ? 1.06
          : 0.96;

    const diffPassSmart =
      this.config.difficulty === 'amateur'
        ? 0.65
        : this.config.difficulty === 'world_class'
          ? 1.15
          : 1.0;

    for (const p of this.players) {
      if (p.id === this.activeHomeIndex) continue;

      if (p.isKeeper) {
        this.updateGoalkeeperAI(p, dt, p.team === 'away' ? diffSpeedMult : 1.0);
        continue;
      }

      const tactics = p.team === 'home' ? this.config.homeTactics : this.config.awayTactics;
      const styleDef = p.team === 'home' ? homeStyle : awayStyle;
      const attackDir = p.team === 'home' ? 1 : -1;
      const speedMult = p.team === 'away' ? diffSpeedMult : 1.0;
      const pressers = p.team === 'home' ? homePressers : awayPressers;

      // AI Ball Carrier logic
      if (this.ballCarrier === p) {
        const goalX = attackDir * HALF_PITCH_L;
        const distToGoal = Math.hypot(goalX - p.pos.x, p.pos.z);

        let nearestOppDist = Infinity;
        for (const opp of this.players) {
          if (opp.team !== p.team) {
            nearestOppDist = Math.min(nearestOppDist, opp.pos.distanceTo(p.pos));
          }
        }

        const shootRange = p.role === 'fwd' ? 27 : 22;
        if (distToGoal < shootRange && Math.abs(p.pos.z) < 20) {
          const spread = this.config.difficulty === 'amateur' ? 1.8 : this.config.difficulty === 'world_class' ? 1.2 : 1.5;
          const shotZ = (Math.random() - 0.5) * (HALF_GOAL_W * spread);
          const dir = new THREE.Vector3(goalX - p.pos.x, 0, shotZ - p.pos.z).normalize();
          this.kickBall(p, dir, 27.5 * speedMult, 4.0, 0.82, false);
          continue;
        }

        const wantPassChance = (nearestOppDist < 5.5 ? 3.2 : styleDef.passBias * 1.45) * diffPassSmart;
        if (Math.random() < dt * wantPassChance) {
          const teamMates = this.players.filter((m) => m.team === p.team && m !== p && !m.isKeeper);
          // Pick open teammate with forward bias (or nearby triangle in possession)
          let bestMate: FootballPlayer | null = null;
          let bestScore = -Infinity;
          for (const mate of teamMates) {
            const dist = mate.pos.distanceTo(p.pos);
            if (dist < 4 || dist > 38) continue;
            const forwardGain = (mate.pos.x - p.pos.x) * attackDir;
            const score =
              styleDef.id === 'possession'
                ? 24 - Math.abs(dist - 14) + forwardGain * 0.45
                : forwardGain * 1.2 - dist * 0.25;
            if (score > bestScore) {
              bestScore = score;
              bestMate = mate;
            }
          }
          if (bestMate) {
            const lead = bestMate.pos.clone().addScaledVector(bestMate.vel, 0.3);
            const dir = lead.sub(p.pos).setY(0).normalize();
            const spd = THREE.MathUtils.clamp(12 + p.pos.distanceTo(bestMate.pos) * 0.46, 13, 25);
            this.kickBall(p, dir, spd, 1.3, 0.45, true);
            continue;
          }
        }

        const driveTarget = new THREE.Vector3(
          goalX,
          0,
          THREE.MathUtils.clamp(p.homePos.z * 0.35, -12, 12)
        );
        this.steerPlayerToward(p, driveTarget, dt, (7.8 + styleDef.counterBurst * 1.1) * speedMult);
        continue;
      }

      // Pressing logic when team does not have ball
      if (carrierTeam !== p.team && pressers.has(p.id)) {
        const pressTarget = this.ballPos.clone().setY(0);
        const pressSpeed = (7.2 + (tactics.press / 100) * 1.8) * speedMult;
        this.steerPlayerToward(p, pressTarget, dt, pressSpeed);
        continue;
      }

      // Zonal Tactical Target from formation slot + depth + width + ball shift
      const depthShift = ((tactics.depth - 50) / 50) * 10.5 * attackDir;
      const widthScale = THREE.MathUtils.lerp(0.76, 1.18, tactics.width / 100);
      const ballXRatio = this.ballPos.x / HALF_PITCH_L; // -1..1
      const teamBlockShift = ballXRatio * 14.0;
      const possessionPush =
        carrierTeam === p.team
          ? attackDir * styleDef.attackPush * (p.role === 'fwd' ? 18 : p.role === 'mid' ? 12 : 6)
          : -attackDir * (1 - tactics.depth / 100) * 7.5;

      let targetX = p.homePos.x + depthShift + teamBlockShift * 0.55 + possessionPush;
      let targetZ = p.homePos.z * widthScale + this.ballPos.z * 0.24;

      // Support angles in possession
      if (carrierTeam === p.team && p.role === 'mid' && this.ballCarrier && p.pos.distanceTo(this.ballCarrier.pos) < 20) {
        targetX = THREE.MathUtils.lerp(targetX, this.ballCarrier.pos.x + attackDir * 5.0, 0.28);
      }

      targetX = THREE.MathUtils.clamp(targetX, -HALF_PITCH_L + 3.5, HALF_PITCH_L - 3.5);
      targetZ = THREE.MathUtils.clamp(targetZ, -HALF_PITCH_W + 2.5, HALF_PITCH_W - 2.5);

      const moveSpeed = (6.3 + styleDef.counterBurst * 0.7) * speedMult;
      this.steerPlayerToward(p, new THREE.Vector3(targetX, 0, targetZ), dt, moveSpeed);
    }
  }

  private updateGoalkeeperAI(gk: FootballPlayer, dt: number, speedMult: number): void {
    const goalX = gk.team === 'home' ? -HALF_PITCH_L + 1.8 : HALF_PITCH_L - 1.8;
    const attackDir = gk.team === 'home' ? 1 : -1;

    if (this.ballCarrier === gk) {
      const mates = this.players.filter((m) => m.team === gk.team && !m.isKeeper);
      const openMid = mates.find((m) => m.role === 'mid') ?? mates[0];
      const dir = openMid
        ? new THREE.Vector3().subVectors(openMid.pos, gk.pos).setY(0).normalize()
        : new THREE.Vector3(attackDir, 0, 0);
      this.kickBall(gk, dir, 21.0, 3.0, 0.6, true);
      return;
    }

    const trackZ = THREE.MathUtils.clamp(this.ballPos.z * 0.52, -HALF_GOAL_W + 0.5, HALF_GOAL_W - 0.5);
    const ballNearGoal = Math.abs(this.ballPos.x - goalX) < 12 && Math.abs(this.ballPos.z) < 12;
    const targetX = ballNearGoal ? THREE.MathUtils.lerp(goalX, this.ballPos.x, 0.3) : goalX;

    this.steerPlayerToward(gk, new THREE.Vector3(targetX, 0, trackZ), dt, 6.4 * speedMult);

    const toBall = new THREE.Vector3().subVectors(this.ballPos, gk.pos);
    if (toBall.lengthSq() > 0.05) {
      gk.facing = Math.atan2(toBall.x, toBall.z);
    }

    const ballHeadingAtGoal = gk.team === 'home' ? this.ballVel.x < -9 : this.ballVel.x > 9;
    if (
      this.ballCarrier === null &&
      ballHeadingAtGoal &&
      Math.abs(this.ballPos.x - goalX) < 8.5 &&
      Math.abs(this.ballPos.z - gk.pos.z) < 3.4 &&
      gk.diveTimer <= 0
    ) {
      gk.diveDir = this.ballPos.z > gk.pos.z ? -1 : 1;
      gk.diveTimer = 0.85;
      gk.vel.z = Math.sign(this.ballPos.z - gk.pos.z) * 7.8 * speedMult;
    }
  }

  private steerPlayerToward(p: FootballPlayer, target: THREE.Vector3, dt: number, maxSpeed: number): void {
    const dx = target.x - p.pos.x;
    const dz = target.z - p.pos.z;
    const dist = Math.hypot(dx, dz);

    if (dist > 0.4) {
      const speed = Math.min(maxSpeed, dist * 4.0);
      const vx = (dx / dist) * speed;
      const vz = (dz / dist) * speed;
      p.vel.x = THREE.MathUtils.lerp(p.vel.x, vx, Math.min(1, dt * 10));
      p.vel.z = THREE.MathUtils.lerp(p.vel.z, vz, Math.min(1, dt * 10));
      p.facing = Math.atan2(p.vel.x, p.vel.z);
    } else {
      p.vel.multiplyScalar(Math.max(0, 1 - dt * 10));
    }

    p.pos.x = THREE.MathUtils.clamp(p.pos.x + p.vel.x * dt, -HALF_PITCH_L - 1.2, HALF_PITCH_L + 1.2);
    p.pos.z = THREE.MathUtils.clamp(p.pos.z + p.vel.z * dt, -HALF_PITCH_W - 1.2, HALF_PITCH_W + 1.2);
  }

  private stepBallPhysics(dt: number): void {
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
      this.ballPos.set(c.pos.x + fx * 0.62, BALL_RADIUS, c.pos.z + fz * 0.62);
      this.ballVel.copy(c.vel);

      const speed = Math.hypot(c.vel.x, c.vel.z);
      if (speed > 0.1) {
        const axis = new THREE.Vector3(c.vel.z, 0, -c.vel.x).normalize();
        this.ballMesh.rotateOnWorldAxis(axis, (speed * dt) / BALL_RADIUS);
      }

      if (this.stealCooldown <= 0) {
        for (const opp of this.players) {
          if (opp.team === c.team) continue;
          if (opp.pos.distanceTo(this.ballPos) < (opp.isKeeper ? 1.2 : 0.88)) {
            this.ballCarrier = opp;
            this.stealCooldown = 0.45;
            this.sound.playKick(0.35);
            if (opp.team === 'home' && !opp.isKeeper) {
              this.activeHomeIndex = opp.id;
              this.syncActivePlayerHud();
            }
            break;
          }
        }
      }
    } else {
      this.ballVel.y -= GRAVITY * dt;
      this.ballPos.addScaledVector(this.ballVel, dt);

      if (this.ballPos.y <= BALL_RADIUS) {
        this.ballPos.y = BALL_RADIUS;
        if (Math.abs(this.ballVel.y) > 1.8) {
          this.ballVel.y = -this.ballVel.y * 0.58;
        } else {
          this.ballVel.y = 0;
        }
        const turfDrag = Math.exp(-1.55 * dt);
        this.ballVel.x *= turfDrag;
        this.ballVel.z *= turfDrag;
      } else {
        const airDrag = Math.exp(-0.22 * dt);
        this.ballVel.x *= airDrag;
        this.ballVel.z *= airDrag;
      }

      const horizSpeed = Math.hypot(this.ballVel.x, this.ballVel.z);
      if (horizSpeed > 0.08) {
        const axis = new THREE.Vector3(this.ballVel.z, 0, -this.ballVel.x).normalize();
        this.ballMesh.rotateOnWorldAxis(axis, (horizSpeed * dt) / BALL_RADIUS);
      }

      this.checkGoalpostCollisions();

      const inGoalMouthZ = Math.abs(this.ballPos.z) < HALF_GOAL_W - 0.1;
      const underCrossbar = this.ballPos.y < GOAL_HEIGHT - 0.08;

      if (
        this.goalResetTimer <= 0 &&
        !this.matchOver &&
        Math.abs(this.ballPos.x) > HALF_PITCH_L + BALL_RADIUS &&
        inGoalMouthZ &&
        underCrossbar
      ) {
        const scoringTeam: TeamId = this.ballPos.x > 0 ? 'home' : 'away';
        this.onGoalScored(scoringTeam);
      } else {
        this.constrainBallToPitchAndNets();
      }

      if (this.stealCooldown <= 0 && this.goalResetTimer <= 0 && this.ballPos.y < 1.15) {
        for (const p of this.players) {
          const reach = p.isKeeper ? 1.25 : 0.86;
          if (Math.hypot(p.pos.x - this.ballPos.x, p.pos.z - this.ballPos.z) < reach) {
            if (p.isKeeper && horizSpeed > 11) {
              this.sound.playKick(0.5);
            }
            this.ballCarrier = p;
            this.stealCooldown = 0.25;
            if (p.team === 'home' && !p.isKeeper) {
              this.activeHomeIndex = p.id;
              this.syncActivePlayerHud();
            }
            break;
          }
        }
      }
    }

    this.ballMesh.position.copy(this.ballPos);
  }

  private checkGoalpostCollisions(): void {
    const postR = 0.08;
    const hitDist = BALL_RADIUS + postR;

    for (const gx of [-HALF_PITCH_L, HALF_PITCH_L]) {
      for (const gz of [-HALF_GOAL_W, HALF_GOAL_W]) {
        if (this.ballPos.y <= GOAL_HEIGHT + BALL_RADIUS) {
          const dx = this.ballPos.x - gx;
          const dz = this.ballPos.z - gz;
          const d = Math.hypot(dx, dz);
          if (d > 0.0001 && d < hitDist) {
            const nx = dx / d;
            const nz = dz / d;
            this.ballPos.x = gx + nx * hitDist;
            this.ballPos.z = gz + nz * hitDist;
            const dot = this.ballVel.x * nx + this.ballVel.z * nz;
            if (dot < 0) {
              this.ballVel.x -= 1.75 * dot * nx;
              this.ballVel.z -= 1.75 * dot * nz;
              this.sound.playPostClang();
            }
          }
        }
      }

      if (Math.abs(this.ballPos.z) <= HALF_GOAL_W + postR) {
        const dx = this.ballPos.x - gx;
        const dy = this.ballPos.y - GOAL_HEIGHT;
        const d = Math.hypot(dx, dy);
        if (d > 0.0001 && d < hitDist) {
          const nx = dx / d;
          const ny = dy / d;
          this.ballPos.x = gx + nx * hitDist;
          this.ballPos.y = GOAL_HEIGHT + ny * hitDist;
          const dot = this.ballVel.x * nx + this.ballVel.y * ny;
          if (dot < 0) {
            this.ballVel.x -= 1.75 * dot * nx;
            this.ballVel.y -= 1.75 * dot * ny;
            this.sound.playPostClang();
          }
        }
      }
    }
  }

  private constrainBallToPitchAndNets(): void {
    if (Math.abs(this.ballPos.x) > HALF_PITCH_L && Math.abs(this.ballPos.z) < HALF_GOAL_W) {
      const maxGoalX = HALF_PITCH_L + GOAL_DEPTH - BALL_RADIUS;
      if (Math.abs(this.ballPos.x) > maxGoalX) {
        this.ballPos.x = Math.sign(this.ballPos.x) * maxGoalX;
        this.ballVel.x *= -0.25;
        this.ballVel.z *= 0.4;
      }
      if (Math.abs(this.ballPos.z) > HALF_GOAL_W - BALL_RADIUS) {
        this.ballPos.z = Math.sign(this.ballPos.z) * (HALF_GOAL_W - BALL_RADIUS);
        this.ballVel.z *= -0.25;
      }
      if (this.ballPos.y > GOAL_HEIGHT - BALL_RADIUS) {
        this.ballPos.y = GOAL_HEIGHT - BALL_RADIUS;
        this.ballVel.y *= -0.25;
      }
      return;
    }

    if (Math.abs(this.ballPos.z) > HALF_PITCH_W - BALL_RADIUS) {
      this.ballPos.z = Math.sign(this.ballPos.z) * (HALF_PITCH_W - BALL_RADIUS);
      this.ballVel.z *= -0.72;
    }
    if (Math.abs(this.ballPos.x) > HALF_PITCH_L - BALL_RADIUS) {
      this.ballPos.x = Math.sign(this.ballPos.x) * (HALF_PITCH_L - BALL_RADIUS);
      this.ballVel.x *= -0.72;
    }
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

    this.goalResetTimer = 2.4;
    this.ballCarrier = null;
    this.ballVel.multiplyScalar(0.35);
    this.sound.playWhistle(true);
    this.sound.playGoalCheer();
    this.crowd?.triggerGoalCheer(2.6);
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

  private updateAimGuides(): void {
    const active = this.players[this.activeHomeIndex];
    if (!active) return;

    const show =
      !this.matchOver &&
      this.goalResetTimer <= 0 &&
      (this.ballCarrier === active || active.pos.distanceTo(this.ballPos) < 4.5);

    this.aimArrow.visible = show;
    this.aimLine.visible = show;
    if (!show) return;

    const dir = this.getAimDirection(active);
    const angle = Math.atan2(-dir.z, dir.x);

    this.aimArrow.position.set(this.ballPos.x + dir.x * 0.75, 0.04, this.ballPos.z + dir.z * 0.75);
    this.aimArrow.rotation.y = angle;

    const lineLen = this.chargingShot ? 10 + this.shotPower * 14 : 11.5;
    const endX = THREE.MathUtils.clamp(this.ballPos.x + dir.x * lineLen, -HALF_PITCH_L, HALF_PITCH_L);
    const endZ = THREE.MathUtils.clamp(this.ballPos.z + dir.z * lineLen, -HALF_PITCH_W, HALF_PITCH_W);

    const posAttr = this.aimLineGeo.getAttribute('position') as THREE.BufferAttribute;
    posAttr.setXYZ(0, this.ballPos.x, 0.06, this.ballPos.z);
    posAttr.setXYZ(1, endX, 0.06, endZ);
    posAttr.needsUpdate = true;
    this.aimLine.computeLineDistances();
  }

  private updateCamera(dt: number): void {
    const desiredPos = new THREE.Vector3();
    const desiredTarget = new THREE.Vector3();

    if (this.cameraMode === 'broadcast') {
      desiredPos.set(
        THREE.MathUtils.clamp(this.ballPos.x * 0.56 - 2.5, -28, 28),
        17.2,
        35.8 + this.ballPos.z * 0.14
      );
      desiredTarget.set(
        THREE.MathUtils.clamp(this.ballPos.x * 0.68 + 3.0, -32, 32),
        1.1,
        THREE.MathUtils.clamp(this.ballPos.z * 0.35 - 2.4, -16, 14)
      );
    } else {
      const p = this.players[this.activeHomeIndex];
      if (p) {
        desiredPos.set(p.pos.x - 12.5, 8.8, p.pos.z + 14.5);
        desiredTarget.set(
          THREE.MathUtils.lerp(p.pos.x, this.ballPos.x, 0.45) + 5.0,
          1.1,
          THREE.MathUtils.lerp(p.pos.z, this.ballPos.z, 0.45)
        );
      }
    }

    const alpha = Math.min(1, dt * 4.8);
    this.camPos.lerp(desiredPos, alpha);
    this.camTarget.lerp(desiredTarget, alpha);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);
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

    const bx = toMapX(this.ballPos.x);
    const by = toMapY(this.ballPos.z);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(bx, by, 2.7, 0, Math.PI * 2);
    ctx.fill();
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.clearTeams();
    this.sound.dispose();
    this.renderer.dispose();
  }
}
