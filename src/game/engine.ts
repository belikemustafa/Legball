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
  MATCH_DURATION_SECONDS,
  PITCH_LENGTH,
  PITCH_WIDTH,
  type TeamId,
} from './constants';
import { StadiumCrowd } from './crowd';
import { createPlayerRig, updatePlayerAnimation, type FootballPlayer, type PlayerRole } from './player';
import { createPitchTexture } from './textures';

export interface HudElements {
  scoreEl: HTMLElement;
  clockEl: HTMLElement;
  staminaFill: HTMLElement;
  staminaTrack: HTMLElement;
  powerFill: HTMLElement;
  powerTrack: HTMLElement;
  bannerEl: HTMLElement;
  bannerTitleEl: HTMLElement;
  bannerSubEl: HTMLElement;
  srAnnouncer: HTMLElement;
  minimapCanvas: HTMLCanvasElement;
}

export class FootballGame {
  private readonly canvas: HTMLCanvasElement;
  private readonly hud: HudElements;
  private readonly minimapCtx: CanvasRenderingContext2D;
  private readonly sound = new SoundEngine();
  private readonly reducedMotion: boolean;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;

  private crowd: StadiumCrowd | null = null;
  private ledTexture: THREE.CanvasTexture | null = null;
  private ballMesh: THREE.Object3D = new THREE.Group();

  // Aim visuals
  private readonly aimArrow: THREE.Mesh;
  private readonly aimLine: THREE.Line;
  private readonly aimLineGeo: THREE.BufferGeometry;

  // Game state
  private players: FootballPlayer[] = [];
  private activeHomeIndex = 4; // Forward starts selected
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
  private cameraMode: 'broadcast' | 'follow' = 'broadcast';

  // Input state
  private readonly keys = new Set<string>();
  private readonly raycaster = new THREE.Raycaster();
  private readonly mouseNdc = new THREE.Vector2(0.3, 0);
  private readonly aimWorld = new THREE.Vector3(12, 0, 0);
  private readonly pitchPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private hasPointerAim = false;

  private chargingShot = false;
  private shotPower = 0; // 0..1

  // Camera smoothing
  private readonly camPos = new THREE.Vector3(-4, 15.5, 31.5);
  private readonly camTarget = new THREE.Vector3(2, 1.0, -2);

  private rafId = 0;
  private lastTime = 0;
  private elapsed = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, hud: HudElements) {
    this.canvas = canvas;
    this.hud = hud;
    this.minimapCtx = hud.minimapCanvas.getContext('2d')!;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.camera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 0.4, 260);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);

    this.scene.background = new THREE.Color(0x090f1d);
    this.scene.fog = new THREE.FogExp2(0x090f1d, 0.0038);

    // Create aim arrow & dashed trajectory guide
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

    // Stadium
    this.scene.add(assets.stadium);

    // Instanced Crowd
    this.crowd = new StadiumCrowd(this.reducedMotion);
    this.scene.add(this.crowd.mesh);

    // Goals (right at +42 facing -X, left at -42 facing +X)
    const rightGoal = assets.goalTemplate.clone();
    rightGoal.position.set(HALF_PITCH_L, 0, 0);
    this.scene.add(rightGoal);

    const leftGoal = assets.goalTemplate.clone();
    leftGoal.position.set(-HALF_PITCH_L, 0, 0);
    leftGoal.rotation.y = Math.PI;
    this.scene.add(leftGoal);

    // Football
    this.ballMesh = assets.football;
    this.ballMesh.position.copy(this.ballPos);
    this.scene.add(this.ballMesh);

    // Spawn rigged 5v5 teams
    this.spawnTeams(assets.playerTemplate);

    this.resetKickoff('home');
    this.showBanner('KICKOFF', 'WASD MOVE · CLICK PASS · SPACE SHOOT', 2.4);
    this.announce('Match started. Home attacks right.');

    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  private setupLighting(): void {
    const hemi = new THREE.HemisphereLight(0xd9e8ff, 0x1e4a18, 0.92);
    this.scene.add(hemi);

    // Primary stadium floodlight casting crisp player & ball shadows
    const sun = new THREE.DirectionalLight(0xfff9ee, 2.35);
    sun.position.set(-18, 36, 22);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 6;
    sun.shadow.camera.far = 120;
    sun.shadow.camera.left = -52;
    sun.shadow.camera.right = 52;
    sun.shadow.camera.top = 36;
    sun.shadow.camera.bottom = -36;
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);

    // Secondary opposing fill floodlight
    const fill = new THREE.DirectionalLight(0xcbe0ff, 0.9);
    fill.position.set(24, 28, -24);
    this.scene.add(fill);

    // Soft glowing floodlight halos above the far stand
    const haloTex = this.createHaloTexture();
    const spriteMat = new THREE.SpriteMaterial({
      map: haloTex,
      color: 0xf4f8ff,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (const lx of [-30, -10, 10, 30]) {
      const sp = new THREE.Sprite(spriteMat);
      sp.position.set(lx, 19.1, -34.2);
      sp.scale.set(13, 7.5, 1);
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
    // Slightly larger than 84x52 because texture includes outer grass margin
    const pitchGeo = new THREE.PlaneGeometry(93.6, 59.8);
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

  private spawnTeams(playerTemplate: CustomPlayerModel | null): void {
    this.players = [];

    const specs: Array<{ team: TeamId; role: PlayerRole; x: number; z: number }> = [
      // Home (Red, attacks +X)
      { team: 'home', role: 'gk', x: -39.5, z: 0 },
      { team: 'home', role: 'def', x: -24, z: 0 },
      { team: 'home', role: 'mid', x: -11, z: -11 },
      { team: 'home', role: 'mid', x: -11, z: 11 },
      { team: 'home', role: 'fwd', x: -1.4, z: 0 },
      // Away (Blue, attacks -X)
      { team: 'away', role: 'gk', x: 39.5, z: 0 },
      { team: 'away', role: 'def', x: 24, z: 0 },
      { team: 'away', role: 'mid', x: 12, z: -11 },
      { team: 'away', role: 'mid', x: 12, z: 11 },
      { team: 'away', role: 'fwd', x: 5.5, z: 0 },
    ];

    specs.forEach((s, idx) => {
      const isKeeper = s.role === 'gk';
      const rig = createPlayerRig(s.team, isKeeper, idx, playerTemplate);
      this.scene.add(rig.root);

      const player: FootballPlayer = {
        id: idx,
        team: s.team,
        role: s.role,
        isKeeper,
        homePos: new THREE.Vector3(s.x, 0, s.z),
        pos: new THREE.Vector3(s.x, 0, s.z),
        vel: new THREE.Vector3(),
        facing: s.team === 'home' ? Math.PI / 2 : -Math.PI / 2,
        stamina: 100,
        stridePhase: idx * 1.1,
        kickTimer: 0,
        kickKind: 'shot',
        diveDir: 1,
        diveTimer: 0,
        rig,
      };
      this.players.push(player);
    });

    this.activeHomeIndex = 4; // Home striker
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
      if (p.id === 4) {
        p.pos.set(kickoffTeam === 'home' ? -0.9 : -6.5, 0, 0);
      } else if (p.id === 9) {
        p.pos.set(kickoffTeam === 'away' ? 0.9 : 6.5, 0, 0);
      }
      p.vel.set(0, 0, 0);
      p.facing = p.team === 'home' ? Math.PI / 2 : -Math.PI / 2;
      p.stamina = Math.max(p.stamina, 85);
      p.diveTimer = 0;
    }

    this.activeHomeIndex = 4;
    this.updatePowerHud(0);
  }

  resetMatch(): void {
    this.scoreHome = 0;
    this.scoreAway = 0;
    this.matchTime = 0;
    this.matchOver = false;
    this.goalResetTimer = 0;
    for (const p of this.players) {
      p.stamina = 100;
    }
    this.resetKickoff('home');
    this.updateScoreboardHud();
    this.showBanner('KICKOFF', 'NEW MATCH STARTED', 2.0);
    this.sound.playWhistle(false);
    this.announce('Match restarted.');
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

  toggleCameraMode(): 'broadcast' | 'follow' {
    this.cameraMode = this.cameraMode === 'broadcast' ? 'follow' : 'broadcast';
    return this.cameraMode;
  }

  toggleMute(): boolean {
    const next = !this.sound.isMuted();
    this.sound.setMuted(next);
    return next;
  }

  private bindInputs(): void {
    const onKeyDown = (e: KeyboardEvent) => {
      if (this.players.length === 0) return;
      if (this.paused && e.code !== 'Escape') return;
      this.sound.unlock();

      if (e.code === 'Space') {
        if (document.activeElement instanceof HTMLButtonElement) return;
        e.preventDefault();
        if (!this.chargingShot && !this.matchOver && this.goalResetTimer <= 0) {
          const active = this.players[this.activeHomeIndex];
          if (this.ballCarrier === active || active.pos.distanceTo(this.ballPos) < 1.8) {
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
      const rect = this.canvas.getBoundingClientRect();
      this.mouseNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.mouseNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.hasPointerAim = true;
      this.updateMouseAimWorld();
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 || this.paused || this.players.length === 0) return;
      this.sound.unlock();
      this.canvas.focus({ preventScroll: true });

      const rect = this.canvas.getBoundingClientRect();
      this.mouseNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.mouseNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.hasPointerAim = true;
      this.updateMouseAimWorld();

      if (this.matchOver || this.goalResetTimer > 0) return;

      const active = this.players[this.activeHomeIndex];
      const canKick = this.ballCarrier === active || (this.ballCarrier === null && active.pos.distanceTo(this.ballPos) < 1.55);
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
    for (let i = 1; i <= 4; i++) {
      const d = this.players[i].pos.distanceToSquared(this.ballPos);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    this.activeHomeIndex = bestIdx;
  }

  private performPass(player: FootballPlayer): void {
    const rawDir = this.getAimDirection(player);
    let passDir = rawDir.clone();
    let passSpeed = 19.5;

    // Snap pass gently toward best matching Home teammate within 26 deg cone
    let bestMate: FootballPlayer | null = null;
    let bestScore = -1;
    for (let i = 0; i <= 4; i++) {
      const mate = this.players[i];
      if (mate === player) continue;
      const toMate = new THREE.Vector3().subVectors(mate.pos, player.pos);
      toMate.y = 0;
      const dist = toMate.length();
      if (dist < 2 || dist > 48) continue;
      const dirNorm = toMate.clone().divideScalar(dist);
      const dot = dirNorm.dot(rawDir);
      if (dot > 0.89 && dot > bestScore) {
        bestScore = dot;
        bestMate = mate;
      }
    }

    if (bestMate) {
      const lead = bestMate.pos.clone().addScaledVector(bestMate.vel, 0.35);
      passDir.subVectors(lead, this.ballPos).setY(0).normalize();
      const dist = player.pos.distanceTo(bestMate.pos);
      passSpeed = THREE.MathUtils.clamp(12 + dist * 0.48, 13, 25);
      if (!bestMate.isKeeper) {
        this.activeHomeIndex = bestMate.id;
      }
    }

    this.kickBall(player, passDir, passSpeed, 1.4, 0.42, true);
  }

  private releaseShot(): void {
    const player = this.players[this.activeHomeIndex];
    const canKick = this.ballCarrier === player || player.pos.distanceTo(this.ballPos) < 1.9;
    const power = Math.max(0.25, this.shotPower);
    this.updatePowerHud(0);
    if (!canKick) return;

    const aimDir = this.getAimDirection(player);
    // Goal-mouth aim assist if player is aiming generally toward the right goal
    if (aimDir.x > 0.28) {
      const targetZ = THREE.MathUtils.clamp(this.aimWorld.z, -HALF_GOAL_W + 0.55, HALF_GOAL_W - 0.55);
      const goalVec = new THREE.Vector3(HALF_PITCH_L - this.ballPos.x, 0, targetZ - this.ballPos.z).normalize();
      aimDir.lerp(goalVec, 0.45).normalize();
    }

    const speed = 18 + power * 18.5;
    const loft = 2.6 + power * 6.4;
    this.kickBall(player, aimDir, speed, loft, power);
  }

  private performTackleLunge(player: FootballPlayer): void {
    const toBall = new THREE.Vector3().subVectors(this.ballPos, player.pos).setY(0);
    if (toBall.lengthSq() > 0.01) {
      toBall.normalize();
      player.vel.addScaledVector(toBall, 5.2);
      player.facing = Math.atan2(toBall.x, toBall.z);
      player.kickTimer = 0.22;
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
      this.update(dt);
    }

    this.renderer.render(this.scene, this.camera);
  };

  private update(dt: number): void {
    // Scroll LED boards smoothly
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

    if (this.stealCooldown > 0) {
      this.stealCooldown = Math.max(0, this.stealCooldown - dt);
    }

    // Goal reset pause
    if (this.goalResetTimer > 0) {
      this.goalResetTimer -= dt;
      this.stepBallPhysics(dt);
      this.updatePlayersVisuals(dt);
      this.updateCamera(dt);
      this.drawMinimap();
      if (this.goalResetTimer <= 0 && !this.matchOver) {
        const concededTeam: TeamId = this.ballPos.x > 0 ? 'away' : 'home';
        this.resetKickoff(concededTeam);
        this.sound.playWhistle(false);
      }
      return;
    }

    // Match clock
    if (!this.matchOver) {
      this.matchTime += dt;
      if (this.matchTime >= MATCH_DURATION_SECONDS) {
        this.matchTime = MATCH_DURATION_SECONDS;
        this.matchOver = true;
        this.sound.playWhistle(true);
        const result =
          this.scoreHome > this.scoreAway
            ? `HOME WINS ${this.scoreHome} - ${this.scoreAway}`
            : this.scoreAway > this.scoreHome
              ? `AWAY WINS ${this.scoreAway} - ${this.scoreHome}`
              : `DRAW ${this.scoreHome} - ${this.scoreAway}`;
        this.showBanner('FULL TIME', result, 6.0);
        this.announce(`Full time. ${result}`);
      }
    }

    // Shot charge meter
    if (this.chargingShot) {
      this.shotPower = Math.min(1, this.shotPower + dt * 1.2);
      this.updatePowerHud(this.shotPower);
    }

    // Update human & AI players
    if (!this.matchOver) {
      this.updateHumanPlayer(dt);
      this.updateAIPlayers(dt);
    }

    this.stepBallPhysics(dt);
    this.updatePlayersVisuals(dt);
    this.updateAimGuides();
    this.updateCamera(dt);
    this.updateScoreboardHud();
    this.drawMinimap();
  }

  private updateHumanPlayer(dt: number): void {
    const p = this.players[this.activeHomeIndex];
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
      p.stamina = Math.max(0, p.stamina - dt * 26);
    } else {
      p.stamina = Math.min(100, p.stamina + dt * (moving ? 9 : 18));
    }

    const maxSpeed = sprinting ? 10.6 : 7.2;
    const dribbleScale = this.ballCarrier === p ? 0.93 : 1.0;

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

    // Stamina HUD
    const stamPct = Math.round(p.stamina);
    this.hud.staminaFill.style.width = `${stamPct}%`;
    this.hud.staminaTrack.setAttribute('aria-valuenow', String(stamPct));
  }

  private updateAIPlayers(dt: number): void {
    const carrierTeam = this.ballCarrier?.team ?? null;

    // Determine closest AI presser per team
    let closestHomeAI = -1;
    let closestHomeDist = Infinity;
    let closestAwayAI = -1;
    let closestAwayDist = Infinity;

    for (const p of this.players) {
      if (p.id === this.activeHomeIndex || p.isKeeper) continue;
      const d = p.pos.distanceToSquared(this.ballPos);
      if (p.team === 'home' && d < closestHomeDist) {
        closestHomeDist = d;
        closestHomeAI = p.id;
      } else if (p.team === 'away' && d < closestAwayDist) {
        closestAwayDist = d;
        closestAwayAI = p.id;
      }
    }

    for (const p of this.players) {
      if (p.id === this.activeHomeIndex) continue;

      if (p.isKeeper) {
        this.updateGoalkeeperAI(p, dt);
        continue;
      }

      const target = new THREE.Vector3().copy(p.homePos);
      const attackDir = p.team === 'home' ? 1 : -1;

      if (this.ballCarrier === p) {
        // AI carrier runs toward opponent goal and passes or shoots
        const goalX = attackDir * HALF_PITCH_L;
        const distToGoal = Math.hypot(goalX - p.pos.x, p.pos.z);

        // Check nearest opponent pressure
        let underPressure = false;
        for (const opp of this.players) {
          if (opp.team !== p.team && opp.pos.distanceTo(p.pos) < 4.5) {
            underPressure = true;
            break;
          }
        }

        if (distToGoal < 24) {
          const shotZ = (Math.random() - 0.5) * (HALF_GOAL_W * 1.45);
          const dir = new THREE.Vector3(goalX - p.pos.x, 0, shotZ - p.pos.z).normalize();
          this.kickBall(p, dir, 26.5, 4.2, 0.82);
          continue;
        }

        if (underPressure && Math.random() < dt * 2.5) {
          const mates = this.players.filter((m) => m.team === p.team && m !== p && !m.isKeeper);
          const forwardMate = mates.sort((a, b) => (b.pos.x - a.pos.x) * attackDir)[0];
          if (forwardMate) {
            const dir = new THREE.Vector3().subVectors(forwardMate.pos, p.pos).setY(0).normalize();
            this.kickBall(p, dir, 17.5, 1.2, 0.45, true);
            continue;
          }
        }

        target.set(goalX, 0, THREE.MathUtils.clamp(p.homePos.z * 0.4, -10, 10));
      } else if (
        (p.team === 'home' && carrierTeam !== 'home' && p.id === closestHomeAI) ||
        (p.team === 'away' && carrierTeam !== 'away' && p.id === closestAwayAI)
      ) {
        // Press ball
        target.copy(this.ballPos).setY(0);
      } else {
        // Dynamic support / defensive shift relative to ball X
        const ballShiftX = THREE.MathUtils.clamp(this.ballPos.x * 0.42, -16, 16);
        const attackPush = carrierTeam === p.team ? attackDir * 9.0 : -attackDir * 5.0;
        target.x = THREE.MathUtils.clamp(p.homePos.x + ballShiftX * 0.55 + attackPush, -36, 36);
        target.z = THREE.MathUtils.clamp(p.homePos.z + this.ballPos.z * 0.25, -22, 22);
      }

      this.steerPlayerToward(p, target, dt, p.id === closestAwayAI || p.id === closestHomeAI ? 7.6 : 6.4);
    }
  }

  private updateGoalkeeperAI(gk: FootballPlayer, dt: number): void {
    const goalX = gk.team === 'home' ? -HALF_PITCH_L + 1.8 : HALF_PITCH_L - 1.8;
    const attackDir = gk.team === 'home' ? 1 : -1;

    if (this.ballCarrier === gk) {
      // Distribute ball safely forward to a teammate
      const mates = this.players.filter((m) => m.team === gk.team && !m.isKeeper);
      const best = mates[Math.floor(Math.random() * mates.length)];
      const dir = best
        ? new THREE.Vector3().subVectors(best.pos, gk.pos).setY(0).normalize()
        : new THREE.Vector3(attackDir, 0, 0);
      this.kickBall(gk, dir, 19.0, 2.8, 0.55, true);
      return;
    }

    // Track ball Z along goal line, step out slightly if ball is very close
    const trackZ = THREE.MathUtils.clamp(this.ballPos.z * 0.55, -HALF_GOAL_W + 0.5, HALF_GOAL_W - 0.5);
    const ballNearGoal = Math.abs(this.ballPos.x - goalX) < 11 && Math.abs(this.ballPos.z) < 10;
    const targetX = ballNearGoal ? THREE.MathUtils.lerp(goalX, this.ballPos.x, 0.32) : goalX;

    this.steerPlayerToward(gk, new THREE.Vector3(targetX, 0, trackZ), dt, 6.2);

    // Face ball
    const toBall = new THREE.Vector3().subVectors(this.ballPos, gk.pos);
    if (toBall.lengthSq() > 0.05) {
      gk.facing = Math.atan2(toBall.x, toBall.z);
    }

    // Shot-stopping reflex dive
    const ballHeadingAtGoal = gk.team === 'home' ? this.ballVel.x < -9 : this.ballVel.x > 9;
    if (
      this.ballCarrier === null &&
      ballHeadingAtGoal &&
      Math.abs(this.ballPos.x - goalX) < 7.5 &&
      Math.abs(this.ballPos.z - gk.pos.z) < 3.2 &&
      gk.diveTimer <= 0
    ) {
      gk.diveDir = this.ballPos.z > gk.pos.z ? -1 : 1;
      gk.diveTimer = 0.85;
      gk.vel.z = Math.sign(this.ballPos.z - gk.pos.z) * 7.8;
    }
  }

  private steerPlayerToward(p: FootballPlayer, target: THREE.Vector3, dt: number, maxSpeed: number): void {
    const dx = target.x - p.pos.x;
    const dz = target.z - p.pos.z;
    const dist = Math.hypot(dx, dz);

    if (dist > 0.35) {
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
    // Player-to-player soft separation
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

    // Dribble attachment or loose ball capture
    if (this.ballCarrier) {
      const c = this.ballCarrier;
      const fx = Math.sin(c.facing);
      const fz = Math.cos(c.facing);
      this.ballPos.set(c.pos.x + fx * 0.62, BALL_RADIUS, c.pos.z + fz * 0.62);
      this.ballVel.copy(c.vel);

      // Rotate ball forward naturally while dribbling
      const speed = Math.hypot(c.vel.x, c.vel.z);
      if (speed > 0.1) {
        const axis = new THREE.Vector3(c.vel.z, 0, -c.vel.x).normalize();
        this.ballMesh.rotateOnWorldAxis(axis, (speed * dt) / BALL_RADIUS);
      }

      // Check steals by opposing players
      if (this.stealCooldown <= 0) {
        for (const opp of this.players) {
          if (opp.team === c.team) continue;
          if (opp.pos.distanceTo(this.ballPos) < (opp.isKeeper ? 1.15 : 0.88)) {
            this.ballCarrier = opp;
            this.stealCooldown = 0.45;
            this.sound.playKick(0.35);
            if (opp.team === 'home' && !opp.isKeeper) {
              this.activeHomeIndex = opp.id;
            }
            break;
          }
        }
      }
    } else {
      // Free-flight physics
      this.ballVel.y -= GRAVITY * dt;
      this.ballPos.addScaledVector(this.ballVel, dt);

      // Ground bounce & turf rolling friction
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

      // Spin ball visually
      const horizSpeed = Math.hypot(this.ballVel.x, this.ballVel.z);
      if (horizSpeed > 0.08) {
        const axis = new THREE.Vector3(this.ballVel.z, 0, -this.ballVel.x).normalize();
        this.ballMesh.rotateOnWorldAxis(axis, (horizSpeed * dt) / BALL_RADIUS);
      }

      // Goalpost & crossbar collisions
      this.checkGoalpostCollisions();

      // Goal check or pitch boundary bounce
      const inGoalMouthZ = Math.abs(this.ballPos.z) < HALF_GOAL_W - 0.1;
      const underCrossbar = this.ballPos.y < GOAL_HEIGHT - 0.08;

      if (this.goalResetTimer <= 0 && !this.matchOver && Math.abs(this.ballPos.x) > HALF_PITCH_L + BALL_RADIUS && inGoalMouthZ && underCrossbar) {
        const scoringTeam: TeamId = this.ballPos.x > 0 ? 'home' : 'away';
        this.onGoalScored(scoringTeam);
      } else {
        this.constrainBallToPitchAndNets();
      }

      // Loose ball pickup by players
      if (this.stealCooldown <= 0 && this.goalResetTimer <= 0 && this.ballPos.y < 1.15) {
        for (const p of this.players) {
          const reach = p.isKeeper ? 1.25 : 0.86;
          if (Math.hypot(p.pos.x - this.ballPos.x, p.pos.z - this.ballPos.z) < reach) {
            if (p.isKeeper && horizSpeed > 11) {
              // Keeper parries or catches fast shot cleanly
              this.sound.playKick(0.5);
            }
            this.ballCarrier = p;
            this.stealCooldown = 0.25;
            if (p.team === 'home' && !p.isKeeper) {
              this.activeHomeIndex = p.id;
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
      // Vertical posts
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

      // Crossbar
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
    // Inside goal net volume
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

    // Touchlines & backlines (smooth energetic bounce keeps arcade flow non-stop)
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
      this.showBanner('GOAL!', 'HOME SCORES', 2.4);
      this.announce(`Goal! Home scores. Score is Home ${this.scoreHome}, Away ${this.scoreAway}.`);
    } else {
      this.scoreAway += 1;
      this.showBanner('GOAL!', 'AWAY SCORES', 2.4);
      this.announce(`Goal! Away scores. Score is Home ${this.scoreHome}, Away ${this.scoreAway}.`);
    }

    this.goalResetTimer = 2.4;
    this.ballCarrier = null;
    this.ballVel.multiplyScalar(0.35);
    this.sound.playWhistle(true);
    this.sound.playGoalCheer();
    this.crowd?.triggerGoalCheer(2.6);
    this.updateScoreboardHud();
  }

  private updatePlayersVisuals(dt: number): void {
    for (const p of this.players) {
      updatePlayerAnimation(p, dt, this.elapsed, p.id === this.activeHomeIndex, this.ballCarrier === p);
    }
  }

  private updateAimGuides(): void {
    const active = this.players[this.activeHomeIndex];
    const show = !this.matchOver && this.goalResetTimer <= 0 && (this.ballCarrier === active || active.pos.distanceTo(this.ballPos) < 4.5);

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
        THREE.MathUtils.clamp(this.ballPos.x * 0.56 - 2.5, -24, 24),
        15.2,
        31.2 + this.ballPos.z * 0.14
      );
      desiredTarget.set(
        THREE.MathUtils.clamp(this.ballPos.x * 0.68 + 3.0, -28, 28),
        1.1,
        THREE.MathUtils.clamp(this.ballPos.z * 0.35 - 2.4, -14, 12)
      );
    } else {
      const p = this.players[this.activeHomeIndex];
      desiredPos.set(p.pos.x - 11.5, 8.2, p.pos.z + 13.5);
      desiredTarget.set(
        THREE.MathUtils.lerp(p.pos.x, this.ballPos.x, 0.45) + 4.5,
        1.1,
        THREE.MathUtils.lerp(p.pos.z, this.ballPos.z, 0.45)
      );
    }

    const alpha = Math.min(1, dt * 4.8);
    this.camPos.lerp(desiredPos, alpha);
    this.camTarget.lerp(desiredTarget, alpha);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);
  }

  private updateScoreboardHud(): void {
    this.hud.scoreEl.textContent = `${this.scoreHome} - ${this.scoreAway}`;
    const totalSec = Math.floor(this.matchTime);
    const mins = String(Math.floor(totalSec / 60)).padStart(2, '0');
    const secs = String(totalSec % 60).padStart(2, '0');
    this.hud.clockEl.textContent = `TIME: ${mins}:${secs}`;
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
    ctx.fillStyle = 'rgba(42, 92, 34, 0.85)';
    ctx.fillRect(0, 0, w, h);

    // Pitch lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(pad, pad, fw, fh);

    ctx.beginPath();
    ctx.moveTo(w / 2, pad);
    ctx.lineTo(w / 2, h - pad);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 16, 0, Math.PI * 2);
    ctx.stroke();

    // Penalty boxes
    ctx.strokeRect(pad, h / 2 - 22, 22, 44);
    ctx.strokeRect(w - pad - 22, h / 2 - 22, 22, 44);

    const toMapX = (wx: number) => pad + ((wx + HALF_PITCH_L) / PITCH_LENGTH) * fw;
    const toMapY = (wz: number) => pad + ((wz + HALF_PITCH_W) / PITCH_WIDTH) * fh;

    // Players
    for (const p of this.players) {
      const mx = toMapX(p.pos.x);
      const my = toMapY(p.pos.z);

      if (p.id === this.activeHomeIndex) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(mx, my, 5.2, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = p.team === 'home' ? '#ff4d57' : '#4a8bff';
      ctx.beginPath();
      ctx.arc(mx, my, 3.4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Ball
    const bx = toMapX(this.ballPos.x);
    const by = toMapY(this.ballPos.z);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(bx, by, 2.8, 0, Math.PI * 2);
    ctx.fill();
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.sound.dispose();
    this.renderer.dispose();
  }
}
