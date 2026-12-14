import * as THREE from 'three';

interface SpectatorBase {
  x: number;
  y: number;
  z: number;
  rotY: number;
  scaleY: number;
  phase: number;
}

/**
 * Instanced stadium crowd seated across lower & upper stands with goal celebration bounce.
 */
export class StadiumCrowd {
  readonly mesh: THREE.InstancedMesh;
  private readonly bases: SpectatorBase[] = [];
  private readonly dummy = new THREE.Object3D();
  private cheerTimer = 0;
  private readonly reducedMotion: boolean;

  constructor(reducedMotion: boolean) {
    this.reducedMotion = reducedMotion;

    // Simple low-poly torso+head merged capsule silhouette
    const geo = new THREE.CapsuleGeometry(0.22, 0.45, 4, 6);
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });

    this.populateSeats();

    this.mesh = new THREE.InstancedMesh(geo, mat, this.bases.length);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;

    const palette = [
      new THREE.Color(0xb91c1c), // Home red
      new THREE.Color(0xdc2626),
      new THREE.Color(0x1d4ed8), // Away blue
      new THREE.Color(0x1f2937), // Dark jacket
      new THREE.Color(0x334155),
      new THREE.Color(0xe2e8f0), // White shirt
      new THREE.Color(0x475569),
    ];

    for (let i = 0; i < this.bases.length; i++) {
      const b = this.bases[i];
      this.dummy.position.set(b.x, b.y, b.z);
      this.dummy.rotation.set(0, b.rotY, 0);
      this.dummy.scale.set(1, b.scaleY, 1);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);

      // Bias far-right section slightly toward blue away fans, rest mixed/home
      const isAwayEnd = b.x > 30 && Math.random() < 0.55;
      const color = isAwayEnd
        ? palette[Math.random() < 0.7 ? 2 : 3]
        : palette[Math.floor(Math.random() * palette.length)];
      this.mesh.setColorAt(i, color);
    }

    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  private populateSeats(): void {
    const IX = 46.5;
    const IY = 30.5;
    const dStart = IY + 0.8;
    const dStartX = IX + 0.8;
    const aisleXs = [-36, -22, -8, 8, 22, 36];
    const aisleZs = [-20, -7, 7, 20];

    const nearAisle = (val: number, aisles: number[]) =>
      aisles.some((a) => Math.abs(val - a) < 1.15);

    // North (-Z, far main stand) & South (+Z, camera side)
    for (const signZ of [-1, 1]) {
      // Lower tier (10 rows)
      for (let row = 0; row < 10; row++) {
        const z = signZ * (dStart + row * 1.05 + 0.52);
        const y = 1.15 + (row + 1) * 0.62 + 0.34;
        for (let x = -45.0; x <= 45.0; x += 1.45) {
          if (nearAisle(x, aisleXs)) continue;
          // Leave far-right corner tunnel open on -Z (Blender +Y)
          if (signZ === -1 && row < 6 && x > 34.5) continue;
          if (Math.random() < 0.14) continue; // realistic small seat gaps
          this.bases.push({
            x: x + (Math.random() - 0.5) * 0.25,
            y,
            z,
            rotY: signZ === -1 ? 0 : Math.PI,
            scaleY: 0.9 + Math.random() * 0.22,
            phase: Math.random() * Math.PI * 2,
          });
        }
      }

      // Upper tier (9 rows)
      const dUp = dStart + 10 * 1.05 + 0.2;
      const zUpY = 1.15 + 10 * 0.62 + 3.65;
      for (let row = 0; row < 9; row++) {
        const z = signZ * (dUp + row * 1.10 + 0.55);
        const y = zUpY + (row + 1) * 0.72 + 0.34;
        for (let x = -45.0; x <= 45.0; x += 1.55) {
          if (nearAisle(x, aisleXs)) continue;
          if (Math.random() < 0.18) continue;
          this.bases.push({
            x: x + (Math.random() - 0.5) * 0.25,
            y,
            z,
            rotY: signZ === -1 ? 0 : Math.PI,
            scaleY: 0.9 + Math.random() * 0.22,
            phase: Math.random() * Math.PI * 2,
          });
        }
      }
    }

    // East (+X) & West (-X) behind-goal stands
    for (const signX of [-1, 1]) {
      for (let row = 0; row < 10; row++) {
        const x = signX * (dStartX + row * 1.05 + 0.52);
        const y = 1.15 + (row + 1) * 0.62 + 0.34;
        for (let z = -29.0; z <= 29.0; z += 1.5) {
          if (nearAisle(z, aisleZs)) continue;
          // Tunnel gap at +X, -Z corner (Blender +X, +Y)
          if (signX === 1 && row < 6 && z < -24.0) continue;
          if (Math.random() < 0.16) continue;
          this.bases.push({
            x,
            y,
            z: z + (Math.random() - 0.5) * 0.25,
            rotY: signX === 1 ? -Math.PI / 2 : Math.PI / 2,
            scaleY: 0.9 + Math.random() * 0.22,
            phase: Math.random() * Math.PI * 2,
          });
        }
      }

      const dUp = dStartX + 10 * 1.05 + 0.2;
      const zUpY = 1.15 + 10 * 0.62 + 3.65;
      for (let row = 0; row < 9; row++) {
        const x = signX * (dUp + row * 1.10 + 0.55);
        const y = zUpY + (row + 1) * 0.72 + 0.34;
        for (let z = -29.0; z <= 29.0; z += 1.6) {
          if (nearAisle(z, aisleZs)) continue;
          if (Math.random() < 0.2) continue;
          this.bases.push({
            x,
            y,
            z: z + (Math.random() - 0.5) * 0.25,
            rotY: signX === 1 ? -Math.PI / 2 : Math.PI / 2,
            scaleY: 0.9 + Math.random() * 0.22,
            phase: Math.random() * Math.PI * 2,
          });
        }
      }
    }
  }

  triggerGoalCheer(duration = 2.6): void {
    if (!this.reducedMotion) {
      this.cheerTimer = duration;
    }
  }

  update(dt: number, elapsed: number): void {
    if (this.reducedMotion || this.cheerTimer <= 0) return;

    this.cheerTimer = Math.max(0, this.cheerTimer - dt);
    const amp = Math.min(1, this.cheerTimer * 0.8) * 0.28;

    for (let i = 0; i < this.bases.length; i++) {
      const b = this.bases[i];
      const hop = Math.abs(Math.sin(elapsed * 9.5 + b.phase)) * amp;
      this.dummy.position.set(b.x, b.y + hop, b.z);
      this.dummy.rotation.set(0, b.rotY, 0);
      this.dummy.scale.set(1, b.scaleY, 1);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
