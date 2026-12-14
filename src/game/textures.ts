import * as THREE from 'three';
import { PITCH_LENGTH, PITCH_WIDTH } from './constants';

export interface PitchTextures {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

/**
 * Generates broadcast-quality grass diffuse, bump, and stripe roughness maps.
 */
export function createPitchTextures(maxAnisotropy = 8): PitchTextures {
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

  // Deep outer turf apron
  ctx.fillStyle = '#255a18';
  ctx.fillRect(0, 0, width, height);

  // 18 alternating mowed grass bands across the pitch
  const numStripes = 18;
  const stripeW = fieldW / numStripes;
  for (let i = 0; i < numStripes; i++) {
    const x = padX + i * stripeW;
    ctx.fillStyle = i % 2 === 0 ? '#2f7a1d' : '#409727';
    ctx.fillRect(x, 0, stripeW + 1, height);
  }

  // Subtle horizontal cross-cut turf weave & slight wear around center & 6-yard boxes
  ctx.fillStyle = 'rgba(255, 255, 255, 0.02)';
  for (let y = padY; y < padY + fieldH; y += 22) {
    ctx.fillRect(padX, y, fieldW, 11);
  }

  const addWearPatch = (cx: number, cy: number, rx: number, ry: number, alpha: number) => {
    const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, rx);
    g.addColorStop(0, `rgba(118, 108, 46, ${alpha})`);
    g.addColorStop(1, 'rgba(118, 108, 46, 0)');
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  addWearPatch(width / 2, height / 2, 46, 46, 0.14);
  addWearPatch(padX + 42, height / 2, 54, 88, 0.18);
  addWearPatch(padX + fieldW - 42, height / 2, 54, 88, 0.18);

  // Fine organic grass-blade stipple
  for (let i = 0; i < 28000; i++) {
    const gx = Math.random() * width;
    const gy = Math.random() * height;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(220, 255, 165, 0.036)' : 'rgba(8, 28, 6, 0.05)';
    ctx.fillRect(gx, gy, 2, 2);
  }

  // Crisp regulation white lines
  const pxPerMeterX = fieldW / PITCH_LENGTH;
  const pxPerMeterY = fieldH / PITCH_WIDTH;
  const cx = width / 2;
  const cy = height / 2;

  ctx.strokeStyle = 'rgba(248, 252, 248, 0.95)';
  ctx.fillStyle = 'rgba(248, 252, 248, 0.95)';
  ctx.lineWidth = 4.4;

  ctx.strokeRect(padX, padY, fieldW, fieldH);

  ctx.beginPath();
  ctx.moveTo(cx, padY);
  ctx.lineTo(cx, padY + fieldH);
  ctx.stroke();

  ctx.beginPath();
  ctx.ellipse(cx, cy, 9.15 * pxPerMeterX, 9.15 * pxPerMeterY, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, 5.2, 0, Math.PI * 2);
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
    ctx.arc(spotX, cy, 4.4, 0, Math.PI * 2);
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

  const cornerR = 1.45 * pxPerMeterX;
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

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;
  map.needsUpdate = true;

  // Bump map (fine turf blade grain)
  const bCanvas = document.createElement('canvas');
  bCanvas.width = 1024;
  bCanvas.height = 512;
  const bCtx = bCanvas.getContext('2d')!;
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, 1024, 512);
  for (let i = 0; i < 36000; i++) {
    const x = Math.random() * 1024;
    const y = Math.random() * 512;
    bCtx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.22)';
    bCtx.fillRect(x, y, 2, 2);
  }
  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.anisotropy = Math.min(4, maxAnisotropy);
  bumpMap.needsUpdate = true;

  // Roughness map (subtle sheen contrast between mowed bands)
  const rCanvas = document.createElement('canvas');
  rCanvas.width = 1024;
  rCanvas.height = 512;
  const rCtx = rCanvas.getContext('2d')!;
  const rPadX = Math.round((padX / width) * 1024);
  const rFieldW = 1024 - rPadX * 2;
  const rStripeW = rFieldW / numStripes;
  rCtx.fillStyle = 'rgb(228, 228, 228)';
  rCtx.fillRect(0, 0, 1024, 512);
  for (let i = 0; i < numStripes; i++) {
    const gVal = i % 2 === 0 ? 186 : 218;
    rCtx.fillStyle = `rgb(${gVal},${gVal},${gVal})`;
    rCtx.fillRect(rPadX + i * rStripeW, 0, rStripeW + 1, 512);
  }
  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.anisotropy = Math.min(4, maxAnisotropy);
  roughnessMap.needsUpdate = true;

  return { map, bumpMap, roughnessMap };
}

/**
 * Generates a lightweight dark tiered seating texture so the stadium bowl looks rich without 3D crowd geometry.
 */
export function createStadiumSeatTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#121822';
  ctx.fillRect(0, 0, size, size);

  const rows = 16;
  const cols = 32;
  const rowH = size / rows;
  const colW = size / cols;

  for (let r = 0; r < rows; r++) {
    const y = r * rowH;
    // Concrete step shadow line
    ctx.fillStyle = '#0b0e14';
    ctx.fillRect(0, y, size, 5);

    for (let c = 0; c < cols; c++) {
      const x = c * colW;
      const roll = Math.random();
      let color = '#1c2432';
      if (roll < 0.14) color = '#6b2029'; // muted distant red shirts
      else if (roll < 0.25) color = '#1e3e7a'; // muted distant blue shirts
      else if (roll < 0.34) color = '#2a3444';
      else if (roll < 0.40) color = '#464f5e';
      ctx.fillStyle = color;
      ctx.fillRect(x + 2, y + 7, colW - 4, rowH - 10);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 4);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates an illuminated cyan/blue/violet/magenta LED stadium perimeter & ribbon texture matching the mockup.
 */
export function createLedBannerTexture(): THREE.CanvasTexture {
  const width = 1024;
  const height = 128;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, width, 0);
  grad.addColorStop(0.0, '#22d3ee');
  grad.addColorStop(0.24, '#38bdf8');
  grad.addColorStop(0.48, '#6366f1');
  grad.addColorStop(0.72, '#c026d3');
  grad.addColorStop(0.88, '#3b82f6');
  grad.addColorStop(1.0, '#22d3ee');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
  for (let x = -64; x < width + 64; x += 128) {
    ctx.beginPath();
    ctx.moveTo(x, height);
    ctx.lineTo(x + 36, 0);
    ctx.lineTo(x + 62, 0);
    ctx.lineTo(x + 26, height);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.fillRect(0, 8, width, 5);
  ctx.fillRect(0, height - 13, width, 5);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}
