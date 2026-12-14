import * as THREE from 'three';
import { PITCH_LENGTH, PITCH_WIDTH } from './constants';

/**
 * Generates a high-resolution mowed-grass pitch texture with regulation white markings.
 */
export function createPitchTexture(maxAnisotropy = 8): THREE.CanvasTexture {
  const width = 2048;
  const height = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  const padX = 110;
  const padY = 82;
  const fieldW = width - padX * 2;
  const fieldH = height - padY * 2;

  ctx.fillStyle = '#2d6e1d';
  ctx.fillRect(0, 0, width, height);

  const numStripes = 16;
  const stripeW = fieldW / numStripes;
  for (let i = 0; i < numStripes; i++) {
    const x = padX + i * stripeW;
    ctx.fillStyle = i % 2 === 0 ? '#358521' : '#409728';
    ctx.fillRect(x, 0, stripeW + 1, height);
  }

  ctx.save();
  for (let i = 0; i < 16000; i++) {
    const gx = Math.random() * width;
    const gy = Math.random() * height;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 255, 255, 0.032)' : 'rgba(10, 35, 6, 0.045)';
    ctx.fillRect(gx, gy, 2, 2);
  }
  ctx.restore();

  const pxPerMeterX = fieldW / PITCH_LENGTH;
  const pxPerMeterY = fieldH / PITCH_WIDTH;
  const cx = width / 2;
  const cy = height / 2;

  ctx.strokeStyle = 'rgba(246, 250, 246, 0.94)';
  ctx.fillStyle = 'rgba(246, 250, 246, 0.94)';
  ctx.lineWidth = 4.2;

  ctx.strokeRect(padX, padY, fieldW, fieldH);

  ctx.beginPath();
  ctx.moveTo(cx, padY);
  ctx.lineTo(cx, padY + fieldH);
  ctx.stroke();

  ctx.beginPath();
  ctx.ellipse(cx, cy, 9.15 * pxPerMeterX, 9.15 * pxPerMeterY, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, 5, 0, Math.PI * 2);
  ctx.fill();

  const drawPenaltySide = (isRight: boolean) => {
    const dir = isRight ? -1 : 1;
    const goalX = isRight ? padX + fieldW : padX;

    const penDepth = 16.0 * pxPerMeterX;
    const penHalfH = 18.0 * pxPerMeterY;
    const penX = isRight ? goalX - penDepth : goalX;
    ctx.strokeRect(penX, cy - penHalfH, penDepth, penHalfH * 2);

    const sixDepth = 5.5 * pxPerMeterX;
    const sixHalfH = 8.4 * pxPerMeterY;
    const sixX = isRight ? goalX - sixDepth : goalX;
    ctx.strokeRect(sixX, cy - sixHalfH, sixDepth, sixHalfH * 2);

    const spotX = goalX + dir * (11.0 * pxPerMeterX);
    ctx.beginPath();
    ctx.arc(spotX, cy, 4.2, 0, Math.PI * 2);
    ctx.fill();

    const arcRadiusX = 8.8 * pxPerMeterX;
    const arcRadiusY = 8.8 * pxPerMeterY;
    const dx = Math.abs((goalX + dir * penDepth) - spotX);
    const angle = Math.acos(Math.min(0.99, dx / arcRadiusX));
    ctx.beginPath();
    if (isRight) {
      ctx.ellipse(spotX, cy, arcRadiusX, arcRadiusY, 0, Math.PI - angle, Math.PI + angle);
    } else {
      ctx.ellipse(spotX, cy, arcRadiusX, arcRadiusY, 0, -angle, angle);
    }
    ctx.stroke();
  };

  drawPenaltySide(false);
  drawPenaltySide(true);

  const cornerR = 1.4 * pxPerMeterX;
  const corners: Array<[number, number, number, number]> = [
    [padX, padY, 0, Math.PI * 0.5],
    [padX + fieldW, padY, Math.PI * 0.5, Math.PI],
    [padX + fieldW, padY + fieldH, Math.PI, Math.PI * 1.5],
    [padX, padY + fieldH, Math.PI * 1.5, Math.PI * 2],
  ];
  for (const [x, y, a0, a1] of corners) {
    ctx.beginPath();
    ctx.arc(x, y, cornerR, a0, a1);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = maxAnisotropy;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Generates an illuminated stadium perimeter & ribbon LED banner texture.
 */
export function createLedBannerTexture(): THREE.CanvasTexture {
  const width = 1024;
  const height = 128;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, width, 0);
  grad.addColorStop(0.0, '#0ea5e9');
  grad.addColorStop(0.28, '#14b8a6');
  grad.addColorStop(0.54, '#84cc16');
  grad.addColorStop(0.78, '#2563eb');
  grad.addColorStop(1.0, '#0ea5e9');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  for (let x = -64; x < width + 64; x += 128) {
    ctx.beginPath();
    ctx.moveTo(x, height);
    ctx.lineTo(x + 36, 0);
    ctx.lineTo(x + 62, 0);
    ctx.lineTo(x + 26, height);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.fillRect(0, 8, width, 5);
  ctx.fillRect(0, height - 13, width, 5);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}
