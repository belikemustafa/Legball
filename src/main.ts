import './style.css';
import { FootballGame } from './game/engine';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const dialog = document.getElementById('match-dialog') as HTMLDialogElement;
const btnCamera = document.getElementById('btn-camera') as HTMLButtonElement;
const btnMute = document.getElementById('btn-mute') as HTMLButtonElement;
const btnHelp = document.getElementById('btn-help') as HTMLButtonElement;
const btnReset = document.getElementById('btn-reset-match') as HTMLButtonElement;
const btnResume = document.getElementById('btn-resume') as HTMLButtonElement;

const game = new FootballGame(canvas, {
  scoreEl: document.getElementById('score-readout')!,
  clockEl: document.getElementById('match-clock')!,
  staminaFill: document.getElementById('stamina-fill')!,
  staminaTrack: document.getElementById('stamina-track')!,
  powerFill: document.getElementById('power-fill')!,
  powerTrack: document.getElementById('power-track')!,
  bannerEl: document.getElementById('match-banner')!,
  bannerTitleEl: document.getElementById('banner-title')!,
  bannerSubEl: document.getElementById('banner-sub')!,
  srAnnouncer: document.getElementById('sr-announcer')!,
  minimapCanvas: document.getElementById('minimap-canvas') as HTMLCanvasElement,
});

void game.init();

btnCamera.addEventListener('click', () => {
  const mode = game.toggleCameraMode();
  const isFollow = mode === 'follow';
  btnCamera.textContent = isFollow ? 'Cam: Follow' : 'Cam: Broadcast';
  btnCamera.setAttribute('aria-pressed', String(isFollow));
  canvas.focus({ preventScroll: true });
});

btnMute.addEventListener('click', () => {
  const muted = game.toggleMute();
  btnMute.textContent = muted ? 'SFX: Off' : 'SFX: On';
  btnMute.setAttribute('aria-pressed', String(muted));
  canvas.focus({ preventScroll: true });
});

const openMenu = () => {
  if (dialog.open) return;
  game.setPaused(true);
  dialog.showModal();
};

const closeMenu = () => {
  if (!dialog.open) return;
  dialog.close();
};

dialog.addEventListener('close', () => {
  game.setPaused(false);
  canvas.focus({ preventScroll: true });
});

btnHelp.addEventListener('click', openMenu);
btnResume.addEventListener('click', closeMenu);
btnReset.addEventListener('click', () => {
  game.resetMatch();
  closeMenu();
});

window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && !dialog.open) {
    e.preventDefault();
    openMenu();
  }
});

window.addEventListener('beforeunload', () => {
  game.dispose();
});
