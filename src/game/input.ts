import type { ControlScheme } from './data';

export type ActiveInputDevice = 'keyboard' | 'mouse_keyboard' | 'gamepad' | 'touch';

export interface InputSnapshot {
  moveX: number;
  moveZ: number;
  usePointerAim: boolean;
  mouseNdcX: number;
  mouseNdcY: number;
  sprint: boolean;
  passPressed: boolean;
  chipPressed: boolean;
  shootHeld: boolean;
  shootJustPressed: boolean;
  shootJustReleased: boolean;
  skillPressed: boolean;
  switchPressed: boolean;
  tacticIndexPressed: number | null;
  pausePressed: boolean;
  activeDevice: ActiveInputDevice;
}

export function isTouchDevice(): boolean {
  return (
    window.matchMedia('(pointer: coarse)').matches ||
    navigator.maxTouchPoints > 0 ||
    'ontouchstart' in window
  );
}

export async function enterMobileFullscreen(): Promise<void> {
  const docEl = document.documentElement as HTMLElement & {
    webkitRequestFullscreen?: () => Promise<void> | void;
  };
  try {
    if (!document.fullscreenElement) {
      if (docEl.requestFullscreen) {
        await docEl.requestFullscreen();
      } else if (docEl.webkitRequestFullscreen) {
        await docEl.webkitRequestFullscreen();
      }
    }
  } catch {
    // Fullscreen blocked or unsupported
  }

  try {
    const orient = screen.orientation as ScreenOrientation & { lock?: (mode: string) => Promise<void> };
    if (orient?.lock) {
      await orient.lock('landscape');
    }
  } catch {
    // Orientation lock optional on desktop / iOS Safari
  }
}

export async function toggleFullscreen(): Promise<boolean> {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return false;
    }
    await enterMobileFullscreen();
    return Boolean(document.fullscreenElement);
  } catch {
    return Boolean(document.fullscreenElement);
  }
}

export interface TouchDomRefs {
  container: HTMLElement;
  joyZone: HTMLElement;
  joyKnob: HTMLElement;
  btnShoot: HTMLButtonElement;
  btnPass: HTMLButtonElement;
  btnChip: HTMLButtonElement;
  btnSkill: HTMLButtonElement;
  btnSprint: HTMLButtonElement;
}

export class UnifiedInputManager {
  private scheme: ControlScheme = 'auto';
  private activeDevice: ActiveInputDevice = isTouchDevice() ? 'touch' : 'keyboard';
  private readonly canvas: HTMLCanvasElement;
  private readonly touchRefs: TouchDomRefs;

  private readonly keys = new Set<string>();
  private mouseNdcX = 0.2;
  private mouseNdcY = 0;
  private lastMouseMoveTime = 0;

  // Queued edge triggers
  private qPass = false;
  private qChip = false;
  private qSkill = false;
  private qSwitch = false;
  private qPause = false;
  private qTacticIdx: number | null = null;
  private prevShootHeld = false;

  // Virtual touch state
  private joyPointerId: number | null = null;
  private joyCenterX = 0;
  private joyCenterY = 0;
  private touchMoveX = 0;
  private touchMoveZ = 0;
  private touchShootHeld = false;
  private touchSprintHeld = false;

  // Gamepad edge tracking
  private prevGpButtons: boolean[] = [];
  private currentTacticIdx = 2; // Balanced default
  private gamepadMenuCooldown = 0;

  private onFirstGesture?: () => void;
  private onMenuBack?: () => void;
  private onMenuQuickStart?: () => void;
  private onGamepadStatusChange?: (connected: boolean, label: string) => void;

  constructor(
    canvas: HTMLCanvasElement,
    touchRefs: TouchDomRefs,
    hooks: {
      onFirstGesture?: () => void;
      onMenuBack?: () => void;
      onMenuQuickStart?: () => void;
      onGamepadStatusChange?: (connected: boolean, label: string) => void;
    } = {}
  ) {
    this.canvas = canvas;
    this.touchRefs = touchRefs;
    this.onFirstGesture = hooks.onFirstGesture;
    this.onMenuBack = hooks.onMenuBack;
    this.onMenuQuickStart = hooks.onMenuQuickStart;
    this.onGamepadStatusChange = hooks.onGamepadStatusChange;

    this.bindKeyboard();
    this.bindMouse();
    this.bindTouchControls();
    this.bindGamepadEvents();
    this.updateTouchVisibility(false);
  }

  setScheme(scheme: ControlScheme): void {
    this.scheme = scheme;
    if (scheme === 'keyboard') this.activeDevice = 'keyboard';
    else if (scheme === 'mouse_keyboard') this.activeDevice = 'mouse_keyboard';
    else if (scheme === 'gamepad') this.activeDevice = 'gamepad';
    else if (scheme === 'touch') this.activeDevice = 'touch';
  }

  getScheme(): ControlScheme {
    return this.scheme;
  }

  setCurrentTacticIndex(idx: number): void {
    this.currentTacticIdx = idx;
  }

  updateTouchVisibility(inMatch: boolean): void {
    const show =
      inMatch &&
      (this.scheme === 'touch' || (this.scheme === 'auto' && (isTouchDevice() || this.activeDevice === 'touch')));
    this.touchRefs.container.hidden = !show;
  }

  updateTouchActionLabels(teamHasBall: boolean): void {
    this.touchRefs.btnShoot.textContent = teamHasBall ? 'SHOOT' : 'TACKLE';
    this.touchRefs.btnPass.textContent = teamHasBall ? 'PASS' : 'SWITCH';
    this.touchRefs.btnChip.textContent = teamHasBall ? 'CHIP' : 'PRESS';
    this.touchRefs.btnSkill.textContent = teamHasBall ? 'SPIN' : 'SLIDE';
  }

  clearHeldInputs(): void {
    this.keys.clear();
    this.touchMoveX = 0;
    this.touchMoveZ = 0;
    this.touchShootHeld = false;
    this.touchSprintHeld = false;
    this.prevShootHeld = false;
    this.joyPointerId = null;
    this.touchRefs.joyKnob.style.transform = 'translate(0px, 0px)';
  }

  private bindKeyboard(): void {
    window.addEventListener('keydown', (e) => {
      this.onFirstGesture?.();
      if (this.scheme === 'auto' && this.activeDevice !== 'mouse_keyboard') {
        this.activeDevice = 'keyboard';
      }

      if (e.code === 'Escape') {
        this.qPause = true;
        return;
      }

      if (document.activeElement instanceof HTMLButtonElement || document.activeElement instanceof HTMLInputElement) {
        return;
      }

      if (e.code === 'Space' || e.code === 'KeyL') {
        if (!e.repeat) e.preventDefault();
      }
      if (e.code === 'KeyJ' || e.code === 'KeyX' || e.code === 'Enter') {
        if (!e.repeat) this.qPass = true;
      }
      if (e.code === 'KeyK' || e.code === 'KeyC') {
        if (!e.repeat) this.qChip = true;
      }
      if (e.code === 'KeyE') {
        if (!e.repeat) this.qSkill = true;
      }
      if (e.code === 'KeyQ' || e.code === 'Tab') {
        e.preventDefault();
        if (!e.repeat) this.qSwitch = true;
      }

      const tacIdx = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'].indexOf(e.code);
      if (tacIdx !== -1 && !e.repeat) {
        this.currentTacticIdx = tacIdx;
        this.qTacticIdx = tacIdx;
      }

      this.keys.add(e.code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.clearHeldInputs();
    });
  }

  private bindMouse(): void {
    this.canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      if (this.scheme === 'keyboard' || this.scheme === 'gamepad' || this.scheme === 'touch') return;
      const rect = this.canvas.getBoundingClientRect();
      this.mouseNdcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.mouseNdcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.lastMouseMoveTime = performance.now();
      if (this.scheme === 'auto') {
        this.activeDevice = 'mouse_keyboard';
      }
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') return;
      this.onFirstGesture?.();
      if (this.scheme === 'keyboard' || this.scheme === 'gamepad' || this.scheme === 'touch') return;
      const rect = this.canvas.getBoundingClientRect();
      this.mouseNdcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.mouseNdcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.lastMouseMoveTime = performance.now();
      if (this.scheme === 'auto') {
        this.activeDevice = 'mouse_keyboard';
      }
      this.canvas.focus({ preventScroll: true });

      if (e.button === 0) this.qPass = true;
      else if (e.button === 2) this.qChip = true;
    });

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private bindTouchControls(): void {
    const { joyZone, joyKnob, btnShoot, btnPass, btnChip, btnSkill, btnSprint } = this.touchRefs;
    const maxRadius = 46;

    const updateStick = (clientX: number, clientY: number) => {
      const dx = clientX - this.joyCenterX;
      const dy = clientY - this.joyCenterY;
      const dist = Math.hypot(dx, dy);
      const clamped = Math.min(maxRadius, dist);
      const nx = dist > 1 ? (dx / dist) * (clamped / maxRadius) : 0;
      const nz = dist > 1 ? (dy / dist) * (clamped / maxRadius) : 0;
      this.touchMoveX = Math.abs(nx) < 0.12 ? 0 : nx;
      this.touchMoveZ = Math.abs(nz) < 0.12 ? 0 : nz;
      const kx = dist > 1 ? (dx / dist) * clamped : 0;
      const ky = dist > 1 ? (dy / dist) * clamped : 0;
      joyKnob.style.transform = `translate(${kx.toFixed(1)}px, ${ky.toFixed(1)}px)`;
    };

    joyZone.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.onFirstGesture?.();
      this.activeDevice = 'touch';
      if (this.joyPointerId !== null) return;
      this.joyPointerId = e.pointerId;
      joyZone.setPointerCapture(e.pointerId);
      const rect = joyZone.getBoundingClientRect();
      this.joyCenterX = rect.left + rect.width / 2;
      this.joyCenterY = rect.top + rect.height / 2;
      updateStick(e.clientX, e.clientY);
    });

    joyZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.joyPointerId) return;
      e.preventDefault();
      updateStick(e.clientX, e.clientY);
    });

    const endStick = (e: PointerEvent) => {
      if (e.pointerId !== this.joyPointerId) return;
      this.joyPointerId = null;
      this.touchMoveX = 0;
      this.touchMoveZ = 0;
      joyKnob.style.transform = 'translate(0px, 0px)';
    };
    joyZone.addEventListener('pointerup', endStick);
    joyZone.addEventListener('pointercancel', endStick);

    const bindHoldBtn = (btn: HTMLButtonElement, onHold: (down: boolean) => void) => {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.onFirstGesture?.();
        this.activeDevice = 'touch';
        btn.setPointerCapture(e.pointerId);
        onHold(true);
      });
      const up = (e: PointerEvent) => {
        e.preventDefault();
        onHold(false);
      };
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
    };

    bindHoldBtn(btnShoot, (down) => {
      this.touchShootHeld = down;
    });
    bindHoldBtn(btnSprint, (down) => {
      this.touchSprintHeld = down;
    });

    const bindTapBtn = (btn: HTMLButtonElement, onTap: () => void) => {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.onFirstGesture?.();
        this.activeDevice = 'touch';
        onTap();
      });
    };

    bindTapBtn(btnPass, () => {
      this.qPass = true;
    });
    bindTapBtn(btnChip, () => {
      this.qChip = true;
    });
    bindTapBtn(btnSkill, () => {
      this.qSkill = true;
    });
  }

  private bindGamepadEvents(): void {
    window.addEventListener('gamepadconnected', (e) => {
      this.onGamepadStatusChange?.(true, e.gamepad.id);
    });
    window.addEventListener('gamepaddisconnected', () => {
      const gps = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
      this.onGamepadStatusChange?.(gps.length > 0, gps[0]?.id ?? '');
    });
  }

  private getActiveGamepad(): Gamepad | null {
    if (!navigator.getGamepads) return null;
    const pads = navigator.getGamepads();
    for (const p of pads) {
      if (p && p.connected) return p;
    }
    return null;
  }

  /**
   * Polls gamepad navigation when in menus or dialogs.
   */
  pollMenuGamepad(dt: number): void {
    const gp = this.getActiveGamepad();
    if (!gp) return;

    this.gamepadMenuCooldown = Math.max(0, this.gamepadMenuCooldown - dt);
    const btnDown = (i: number) => Boolean(gp.buttons[i]?.pressed);
    const justPressed = (i: number) => btnDown(i) && !this.prevGpButtons[i];

    const ax = Math.abs(gp.axes[0] ?? 0) > 0.45 ? gp.axes[0] : 0;
    const ay = Math.abs(gp.axes[1] ?? 0) > 0.45 ? gp.axes[1] : 0;
    const dx = (btnDown(15) ? 1 : 0) - (btnDown(14) ? 1 : 0) + (ax > 0.45 ? 1 : ax < -0.45 ? -1 : 0);
    const dy = (btnDown(13) ? 1 : 0) - (btnDown(12) ? 1 : 0) + (ay > 0.45 ? 1 : ay < -0.45 ? -1 : 0);

    if ((dx !== 0 || dy !== 0) && this.gamepadMenuCooldown <= 0) {
      this.moveFocusSpatially(dx, dy);
      this.gamepadMenuCooldown = 0.2;
    }

    if (justPressed(0)) {
      const el = document.activeElement;
      if (el instanceof HTMLElement) el.click();
    }
    if (justPressed(1)) {
      this.onMenuBack?.();
    }
    if (justPressed(9)) {
      this.onMenuQuickStart?.();
    }

    this.prevGpButtons = gp.buttons.map((b) => b.pressed);
  }

  private moveFocusSpatially(dx: number, dy: number): void {
    const focusables = Array.from(
      document.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])')
    ).filter((el) => el.offsetParent !== null && !el.closest('[hidden]'));

    if (focusables.length === 0) return;
    const curr = document.activeElement as HTMLElement | null;
    if (!curr || !focusables.includes(curr)) {
      focusables[0].focus();
      return;
    }

    const cr = curr.getBoundingClientRect();
    const cx = cr.left + cr.width / 2;
    const cy = cr.top + cr.height / 2;

    let best: HTMLElement | null = null;
    let bestScore = Infinity;

    for (const cand of focusables) {
      if (cand === curr) continue;
      const r = cand.getBoundingClientRect();
      const vx = r.left + r.width / 2 - cx;
      const vy = r.top + r.height / 2 - cy;
      const dot = vx * dx + vy * dy;
      if (dot <= 8) continue;
      const dist = Math.hypot(vx, vy);
      const ortho = Math.abs(vx * dy - vy * dx);
      const score = dist + ortho * 1.4;
      if (score < bestScore) {
        bestScore = score;
        best = cand;
      }
    }

    if (best) best.focus();
  }

  pollMatch(): InputSnapshot {
    // 1. Keyboard axes
    let kx = 0;
    let kz = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) kz -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) kz += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) kx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) kx += 1;
    if (kx !== 0 || kz !== 0) {
      const kLen = Math.hypot(kx, kz);
      kx /= kLen;
      kz /= kLen;
    }

    // 2. Gamepad axes & buttons
    const gp = this.getActiveGamepad();
    let gx = 0;
    let gz = 0;
    let gpSprint = false;
    let gpShoot = false;

    if (gp && (this.scheme === 'auto' || this.scheme === 'gamepad')) {
      const rawX = gp.axes[0] ?? 0;
      const rawZ = gp.axes[1] ?? 0;
      const mag = Math.hypot(rawX, rawZ);
      if (mag > 0.16) {
        const scaled = Math.min(1, (mag - 0.16) / 0.84);
        gx = (rawX / mag) * scaled;
        gz = (rawZ / mag) * scaled;
        this.activeDevice = 'gamepad';
      }

      const btnDown = (i: number) => Boolean(gp.buttons[i]?.pressed);
      const justPressed = (i: number) => btnDown(i) && !this.prevGpButtons[i];

      gpSprint = btnDown(5) || btnDown(7); // RB or RT
      gpShoot = btnDown(1); // B
      if (justPressed(0)) {
        this.qPass = true;
        this.activeDevice = 'gamepad';
      }
      if (justPressed(3)) {
        this.qChip = true;
        this.activeDevice = 'gamepad';
      }
      if (justPressed(2)) {
        this.qSkill = true;
        this.activeDevice = 'gamepad';
      }
      if (justPressed(4)) {
        this.qSwitch = true;
        this.activeDevice = 'gamepad';
      }
      if (justPressed(9)) {
        this.qPause = true;
      }
      if (justPressed(14)) {
        this.currentTacticIdx = (this.currentTacticIdx + 4) % 5;
        this.qTacticIdx = this.currentTacticIdx;
      }
      if (justPressed(15)) {
        this.currentTacticIdx = (this.currentTacticIdx + 1) % 5;
        this.qTacticIdx = this.currentTacticIdx;
      }

      this.prevGpButtons = gp.buttons.map((b) => b.pressed);
    }

    // Combine movement vectors according to scheme
    let moveX = 0;
    let moveZ = 0;
    if (this.scheme === 'gamepad') {
      moveX = gx;
      moveZ = gz;
    } else if (this.scheme === 'touch') {
      moveX = this.touchMoveX;
      moveZ = this.touchMoveZ;
    } else if (this.scheme === 'keyboard' || this.scheme === 'mouse_keyboard') {
      moveX = kx;
      moveZ = kz;
    } else {
      moveX = Math.abs(gx) > 0.05 ? gx : Math.abs(this.touchMoveX) > 0.05 ? this.touchMoveX : kx;
      moveZ = Math.abs(gz) > 0.05 ? gz : Math.abs(this.touchMoveZ) > 0.05 ? this.touchMoveZ : kz;
    }

    const kbShoot = this.keys.has('Space') || this.keys.has('KeyL');
    const shootHeld =
      this.scheme === 'gamepad'
        ? gpShoot
        : this.scheme === 'touch'
          ? this.touchShootHeld
          : kbShoot || gpShoot || this.touchShootHeld;

    const shootJustPressed = shootHeld && !this.prevShootHeld;
    const shootJustReleased = !shootHeld && this.prevShootHeld;
    this.prevShootHeld = shootHeld;

    const sprint =
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight') ||
      gpSprint ||
      this.touchSprintHeld;

    const usePointerAim =
      this.scheme === 'mouse_keyboard' ||
      (this.scheme === 'auto' &&
        this.activeDevice === 'mouse_keyboard' &&
        performance.now() - this.lastMouseMoveTime < 8000);

    const snapshot: InputSnapshot = {
      moveX,
      moveZ,
      usePointerAim,
      mouseNdcX: this.mouseNdcX,
      mouseNdcY: this.mouseNdcY,
      sprint,
      passPressed: this.qPass,
      chipPressed: this.qChip,
      shootHeld,
      shootJustPressed,
      shootJustReleased,
      skillPressed: this.qSkill,
      switchPressed: this.qSwitch,
      tacticIndexPressed: this.qTacticIdx,
      pausePressed: this.qPause,
      activeDevice: this.activeDevice,
    };

    this.qPass = false;
    this.qChip = false;
    this.qSkill = false;
    this.qSwitch = false;
    this.qPause = false;
    this.qTacticIdx = null;

    return snapshot;
  }
}
