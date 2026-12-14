import './style.css';
import {
  FORMATIONS,
  TACTICAL_STYLES,
  type CameraMode,
  type FormationId,
  type TacticalStyleId,
} from './game/data';
import { FootballGame } from './game/engine';
import { enterMobileFullscreen, isTouchDevice, toggleFullscreen } from './game/input';
import { GameMenuController } from './hud/menu';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const dialog = document.getElementById('match-dialog') as HTMLDialogElement;
const dialogKicker = document.getElementById('dialog-kicker')!;
const dialogTitle = document.getElementById('dialog-title')!;
const pauseFormChips = document.getElementById('pause-formation-chips')!;
const pauseStyleChips = document.getElementById('pause-style-chips')!;

const btnCamera = document.getElementById('btn-camera') as HTMLButtonElement;
const btnMute = document.getElementById('btn-mute') as HTMLButtonElement;
const btnFs = document.getElementById('btn-fs') as HTMLButtonElement;
const menuBtnFs = document.getElementById('menu-btn-fs') as HTMLButtonElement;
const btnPause = document.getElementById('btn-pause') as HTMLButtonElement;
const btnExitMenu = document.getElementById('btn-exit-menu') as HTMLButtonElement;
const btnReset = document.getElementById('btn-reset-match') as HTMLButtonElement;
const btnResume = document.getElementById('btn-resume') as HTMLButtonElement;

let inMatch = false;
let menuCtrl: GameMenuController;

const syncMuteUI = (muted: boolean) => {
  btnMute.textContent = muted ? 'SFX: OFF' : 'SFX: ON';
  btnMute.setAttribute('aria-pressed', String(muted));
  menuCtrl.syncMuteButton(muted);
};

const syncCameraUI = (mode: CameraMode) => {
  btnCamera.textContent =
    mode === 'follow' ? 'CAM: FOLLOW' : mode === 'broadcast_wide' ? 'CAM: WIDE' : 'CAM: BROADCAST';
};

const openPauseMenu = () => {
  if (!inMatch || dialog.open) return;
  game.setPaused(true);
  dialogKicker.textContent = 'TEAM MANAGEMENT & OPTIONS';
  dialogTitle.textContent = 'MATCH PAUSED';
  renderPauseTactics();
  dialog.showModal();
};

const closePauseMenu = () => {
  if (!dialog.open) return;
  dialog.close();
};

const game = new FootballGame(
  canvas,
  {
    scoreEl: document.getElementById('score-readout')!,
    clockEl: document.getElementById('match-clock')!,
    homeCodeEl: document.getElementById('hud-home-code')!,
    awayCodeEl: document.getElementById('hud-away-code')!,
    homeSwatchEl: document.getElementById('hud-home-swatch')!,
    awaySwatchEl: document.getElementById('hud-away-swatch')!,
    tacticTagEl: document.getElementById('hud-tactic-tag')!,
    activePlayerEl: document.getElementById('hud-active-player')!,
    staminaFill: document.getElementById('stamina-fill')!,
    staminaTrack: document.getElementById('stamina-track')!,
    powerFill: document.getElementById('power-fill')!,
    powerTrack: document.getElementById('power-track')!,
    bannerEl: document.getElementById('match-banner')!,
    bannerTitleEl: document.getElementById('banner-title')!,
    bannerSubEl: document.getElementById('banner-sub')!,
    tacticToastEl: document.getElementById('tactic-toast')!,
    srAnnouncer: document.getElementById('sr-announcer')!,
    minimapCanvas: document.getElementById('minimap-canvas') as HTMLCanvasElement,
  },
  {
    container: document.getElementById('touch-controls')!,
    joyZone: document.getElementById('touch-joy-zone')!,
    joyKnob: document.getElementById('touch-joy-knob')!,
    btnShoot: document.getElementById('touch-btn-shoot') as HTMLButtonElement,
    btnPass: document.getElementById('touch-btn-pass') as HTMLButtonElement,
    btnChip: document.getElementById('touch-btn-chip') as HTMLButtonElement,
    btnSkill: document.getElementById('touch-btn-skill') as HTMLButtonElement,
    btnSprint: document.getElementById('touch-btn-sprint') as HTMLButtonElement,
  },
  {
    onQuickTacticChanged: (tactics) => {
      menuCtrl.syncQuickTactics(tactics);
    },
    onMenuBack: () => {
      if (inMatch) {
        if (dialog.open) closePauseMenu();
        else openPauseMenu();
      } else if (menuCtrl.isLobbyOpen()) {
        menuCtrl.showHome();
      }
    },
    onMenuQuickStart: () => {
      if (!inMatch) {
        const cfg = menuCtrl.getConfig();
        inMatch = true;
        menuCtrl.showMatchHud();
        syncCameraUI(cfg.cameraMode);
        game.startMatch(cfg);
      }
    },
    onGamepadStatusChange: (connected, label) => {
      menuCtrl.setGamepadConnected(connected, label);
    },
  }
);

menuCtrl = new GameMenuController({
  onStartMatch: (cfg) => {
    inMatch = true;
    syncCameraUI(cfg.cameraMode);
    if (isTouchDevice() || cfg.controlScheme === 'touch') {
      void enterMobileFullscreen();
    }
    game.startMatch(cfg);
  },
  onToggleAudio: () => {
    game.unlockAudio();
    const muted = game.toggleMute();
    syncMuteUI(muted);
    return muted;
  },
  onControlSchemeChange: (scheme) => {
    game.setControlScheme(scheme);
  },
});

menuCtrl.showHome();
void game.init();

function renderPauseTactics(): void {
  const activeTactics = game.getActiveConfig().homeTactics;
  const formations = Object.keys(FORMATIONS) as FormationId[];

  pauseFormChips.innerHTML = formations
    .map(
      (f) =>
        `<button type="button" class="fc-chip" data-pform="${f}" aria-pressed="${f === activeTactics.formation}">${f}</button>`
    )
    .join('');

  pauseFormChips.querySelectorAll<HTMLButtonElement>('[data-pform]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = { ...game.getActiveConfig().homeTactics, formation: btn.dataset.pform as FormationId };
      game.applyHomeTactics(next, true);
      menuCtrl.syncQuickTactics(next);
      renderPauseTactics();
    });
  });

  pauseStyleChips.innerHTML = TACTICAL_STYLES.map(
    (s) =>
      `<button type="button" class="fc-chip" data-pstyle="${s.id}" aria-pressed="${s.id === activeTactics.style}">${s.label.toUpperCase()}</button>`
  ).join('');

  pauseStyleChips.querySelectorAll<HTMLButtonElement>('[data-pstyle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = TACTICAL_STYLES.find((st) => st.id === (btn.dataset.pstyle as TacticalStyleId))!;
      const next = {
        ...game.getActiveConfig().homeTactics,
        style: preset.id,
        depth: preset.defLine,
        width: preset.width,
        press: preset.press,
      };
      game.applyHomeTactics(next, true);
      menuCtrl.syncQuickTactics(next);
      renderPauseTactics();
    });
  });
}

btnCamera.addEventListener('click', () => {
  const mode = game.cycleCameraMode();
  syncCameraUI(mode);
  canvas.focus({ preventScroll: true });
});

btnMute.addEventListener('click', () => {
  game.unlockAudio();
  const muted = game.toggleMute();
  syncMuteUI(muted);
  canvas.focus({ preventScroll: true });
});

btnFs.addEventListener('click', () => {
  void toggleFullscreen();
  canvas.focus({ preventScroll: true });
});

menuBtnFs.addEventListener('click', () => {
  void toggleFullscreen();
});

dialog.addEventListener('close', () => {
  if (inMatch) {
    game.setPaused(false);
    canvas.focus({ preventScroll: true });
  }
});

btnPause.addEventListener('click', openPauseMenu);
btnResume.addEventListener('click', closePauseMenu);

btnReset.addEventListener('click', () => {
  game.resetMatch();
  closePauseMenu();
});

btnExitMenu.addEventListener('click', () => {
  inMatch = false;
  closePauseMenu();
  game.returnToMenu();
  menuCtrl.showHome();
});

window.addEventListener('beforeunload', () => {
  game.dispose();
});
