import * as THREE from 'three';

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

  // Pitch occupies inner margin (leave grass border outside the touchlines)
  const padX = 110;
  const padY = 82;
  const fieldW = width - padX * 2;
  const fieldH = height - padY * 2;

  // Base deep grass outside lines
  ctx.fillStyle = '#2d6e1d';
  ctx.fillRect(0, 0, width, height);

  // 16 alternating mowed grass bands across the pitch length
  const numStripes = 16;
  const stripeW = fieldW / numStripes;
  for (let i = 0; i < numStripes; i++) {
    const x = padX + i * stripeW;
    ctx.fillStyle = i % 2 === 0 ? '#358521' : '#409728';
    ctx.fillRect(x, 0, stripeW + 1, height);
  }

  // Subtle organic turf grain noise
  ctx.save();
  for (let i = 0; i < 16000; i++) {
    const gx = Math.random() * width;
    const gy = Math.random() * height;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 255, 255, 0.032)' : 'rgba(10, 35, 6, 0.045)';
    ctx.fillRect(gx, gy, 2, 2);
  }
  ctx.restore();

  // Regulation pitch lines scaled to 84m x 52m
  const pxPerMeterX = fieldW / 84;
  const pxPerMeterY = fieldH / 52;
  const cx = width / 2;
  const cy = height / 2;

  ctx.strokeStyle = 'rgba(246, 250, 246, 0.94)';
  ctx.fillStyle = 'rgba(246, 250, 246, 0.94)';
  ctx.lineWidth = 4.2;

  // Outer boundary
  ctx.strokeRect(padX, padY, fieldW, fieldH);

  // Halfway line
  ctx.beginPath();
  ctx.moveTo(cx, padY);
  ctx.lineTo(cx, padY + fieldH);
  ctx.stroke();

  // Center circle (radius 8.5m) & spot
  ctx.beginPath();
  ctx.ellipse(cx, cy, 8.5 * pxPerMeterX, 8.5 * pxPerMeterY, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, 5, 0, Math.PI * 2);
  ctx.fill();

  // Helper for both penalty boxes
  const drawPenaltySide = (isRight: boolean) => {
    const dir = isRight ? -1 : 1;
    const goalX = isRight ? padX + fieldW : padX;

    // 16.5m penalty area (width 34m)
    const penDepth = 13.8 * pxPerMeterX;
    const penHalfH = 15.5 * pxPerMeterY;
    const penX = isRight ? goalX - penDepth : goalX;
    ctx.strokeRect(penX, cy - penHalfH, penDepth, penHalfH * 2);

    // 5.5m 6-yard goal area (width 15m)
    const sixDepth = 5.0 * pxPerMeterX;
    const sixHalfH = 7.4 * pxPerMeterY;
    const sixX = isRight ? goalX - sixDepth : goalX;
    ctx.strokeRect(sixX, cy - sixHalfH, sixDepth, sixHalfH * 2);

    // Penalty spot
    const spotX = goalX + dir * (9.5 * pxPerMeterX);
    ctx.beginPath();
    ctx.arc(spotX, cy, 4.2, 0, Math.PI * 2);
    ctx.fill();

    // Penalty arc (outside 16.5m box)
    const arcRadiusX = 7.8 * pxPerMeterX;
    const arcRadiusY = 7.8 * pxPerMeterY;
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

  // Corner arcs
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
 * Generates an illuminated cyan/blue/magenta LED stadium perimeter & ribbon texture.
 */
export function createLedBannerTexture(): THREE.CanvasTexture {
  const width = 1024;
  const height = 128;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, width, 0);
  grad.addColorStop(0.0, '#1aa7ec');
  grad.addColorStop(0.22, '#4adede');
  grad.addColorStop(0.45, '#6a48e8');
  grad.addColorStop(0.68, '#b537c2');
  grad.addColorStop(0.86, '#3875f5');
  grad.addColorStop(1.0, '#1aa7ec');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Diagonal light streaks for broadcast LED motion feel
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

  // Subtle horizontal pixel scanline glow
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
