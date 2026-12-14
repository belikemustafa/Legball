import {
  BALL_RADIUS,
  GOAL_DEPTH,
  GOAL_HEIGHT,
  GRAVITY,
  HALF_GOAL_W,
  HALF_PITCH_L,
  HALF_PITCH_W,
  type TeamId,
} from './constants';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface BallState {
  pos: Vec3;
  vel: Vec3;
  spin: Vec3;
}

export type PhysicsEvent =
  | { type: 'goal'; scoringTeam: TeamId }
  | { type: 'post_hit' }
  | { type: 'throw_in'; x: number; z: number }
  | { type: 'corner_or_goalkick'; side: 'left' | 'right'; z: number };

export function inGoalMouth(z: number, y: number): boolean {
  return Math.abs(z) < HALF_GOAL_W - BALL_RADIUS * 0.45 && y < GOAL_HEIGHT - BALL_RADIUS * 0.45;
}

/**
 * Sub-stepped 3D ball physics with Magnus curl, net containment, post collisions, and bug-free goal detection.
 */
export function stepBallSubstepped(
  ball: BallState,
  dt: number,
  inGoalCelebration: boolean
): PhysicsEvent[] {
  const events: PhysicsEvent[] = [];
  const substeps = 4;
  const subDt = dt / substeps;
  let goalTriggered = false;
  let postTriggered = false;
  let outTriggered = false;

  for (let s = 0; s < substeps; s++) {
    // Magnus force: F_m ~ spin x vel
    const mx = ball.spin.y * ball.vel.z - ball.spin.z * ball.vel.y;
    const my = ball.spin.z * ball.vel.x - ball.spin.x * ball.vel.z;
    const mz = ball.spin.x * ball.vel.y - ball.spin.y * ball.vel.x;
    const magnusFactor = 0.032;

    ball.vel.x += mx * magnusFactor * subDt;
    ball.vel.y += (my * magnusFactor - GRAVITY) * subDt;
    ball.vel.z += mz * magnusFactor * subDt;

    ball.pos.x += ball.vel.x * subDt;
    ball.pos.y += ball.vel.y * subDt;
    ball.pos.z += ball.vel.z * subDt;

    // Ground contact & turf rolling friction
    if (ball.pos.y <= BALL_RADIUS) {
      ball.pos.y = BALL_RADIUS;
      if (Math.abs(ball.vel.y) > 1.7) {
        ball.vel.y = -ball.vel.y * 0.6;
      } else {
        ball.vel.y = 0;
      }
      const turfDrag = Math.exp(-1.45 * subDt);
      ball.vel.x *= turfDrag;
      ball.vel.z *= turfDrag;
      ball.spin.x *= Math.exp(-2.0 * subDt);
      ball.spin.y *= Math.exp(-2.8 * subDt);
      ball.spin.z *= Math.exp(-2.0 * subDt);
    } else {
      const airDrag = Math.exp(-0.20 * subDt);
      ball.vel.x *= airDrag;
      ball.vel.y *= Math.exp(-0.08 * subDt);
      ball.vel.z *= airDrag;
      ball.spin.y *= Math.exp(-0.6 * subDt);
    }

    // 3D Goalpost & Crossbar collisions
    const postR = 0.075;
    const hitDist = BALL_RADIUS + postR;
    for (const gx of [-HALF_PITCH_L, HALF_PITCH_L]) {
      for (const gz of [-HALF_GOAL_W, HALF_GOAL_W]) {
        if (ball.pos.y <= GOAL_HEIGHT + BALL_RADIUS) {
          const dx = ball.pos.x - gx;
          const dz = ball.pos.z - gz;
          const d = Math.hypot(dx, dz);
          if (d > 0.0001 && d < hitDist) {
            const nx = dx / d;
            const nz = dz / d;
            ball.pos.x = gx + nx * hitDist;
            ball.pos.z = gz + nz * hitDist;
            const dot = ball.vel.x * nx + ball.vel.z * nz;
            if (dot < 0) {
              ball.vel.x -= 1.75 * dot * nx;
              ball.vel.z -= 1.75 * dot * nz;
              if (!postTriggered) {
                events.push({ type: 'post_hit' });
                postTriggered = true;
              }
            }
          }
        }
      }

      if (Math.abs(ball.pos.z) <= HALF_GOAL_W + postR) {
        const dx = ball.pos.x - gx;
        const dy = ball.pos.y - GOAL_HEIGHT;
        const d = Math.hypot(dx, dy);
        if (d > 0.0001 && d < hitDist) {
          const nx = dx / d;
          const ny = dy / d;
          ball.pos.x = gx + nx * hitDist;
          ball.pos.y = GOAL_HEIGHT + ny * hitDist;
          const dot = ball.vel.x * nx + ball.vel.y * ny;
          if (dot < 0) {
            ball.vel.x -= 1.75 * dot * nx;
            ball.vel.y -= 1.75 * dot * ny;
            if (!postTriggered) {
              events.push({ type: 'post_hit' });
              postTriggered = true;
            }
          }
        }
      }
    }

    // Check Goal Detection (NEVER block goal mouth at +-HALF_PITCH_L!)
    const crossedGoalLine = Math.abs(ball.pos.x) > HALF_PITCH_L + BALL_RADIUS * 0.65;
    if (
      !goalTriggered &&
      !inGoalCelebration &&
      crossedGoalLine &&
      Math.abs(ball.pos.z) < HALF_GOAL_W &&
      ball.pos.y < GOAL_HEIGHT
    ) {
      events.push({
        type: 'goal',
        scoringTeam: ball.pos.x > 0 ? 'home' : 'away',
      });
      goalTriggered = true;
    }

    // Net containment inside goal box
    if (Math.abs(ball.pos.x) > HALF_PITCH_L && Math.abs(ball.pos.z) < HALF_GOAL_W && ball.pos.y < GOAL_HEIGHT + 0.15) {
      const maxGoalX = HALF_PITCH_L + GOAL_DEPTH - BALL_RADIUS;
      if (Math.abs(ball.pos.x) > maxGoalX) {
        ball.pos.x = Math.sign(ball.pos.x) * maxGoalX;
        ball.vel.x *= -0.2;
        ball.vel.z *= 0.55;
        ball.vel.y *= 0.55;
      }
      if (Math.abs(ball.pos.z) > HALF_GOAL_W - BALL_RADIUS) {
        ball.pos.z = Math.sign(ball.pos.z) * (HALF_GOAL_W - BALL_RADIUS);
        ball.vel.z *= -0.22;
        ball.vel.x *= 0.65;
      }
      if (ball.pos.y > GOAL_HEIGHT - BALL_RADIUS) {
        ball.pos.y = GOAL_HEIGHT - BALL_RADIUS;
        ball.vel.y *= -0.22;
      }
      continue;
    }

    // Out-of-bounds checks (strictly outside goal mouth!)
    if (!inGoalCelebration && !outTriggered) {
      if (Math.abs(ball.pos.z) > HALF_PITCH_W + BALL_RADIUS) {
        const zEdge = Math.sign(ball.pos.z) * HALF_PITCH_W;
        const xClamped = Math.max(-HALF_PITCH_L + 1.5, Math.min(HALF_PITCH_L - 1.5, ball.pos.x));
        ball.pos.z = Math.sign(ball.pos.z) * (HALF_PITCH_W + BALL_RADIUS);
        ball.vel.x *= 0.45;
        ball.vel.z *= -0.25;
        events.push({ type: 'throw_in', x: xClamped, z: zEdge });
        outTriggered = true;
      } else if (Math.abs(ball.pos.x) > HALF_PITCH_L + BALL_RADIUS && !inGoalMouth(ball.pos.z, ball.pos.y)) {
        const side: 'left' | 'right' = ball.pos.x > 0 ? 'right' : 'left';
        ball.pos.x = Math.sign(ball.pos.x) * (HALF_PITCH_L + BALL_RADIUS);
        ball.vel.x *= -0.25;
        ball.vel.z *= 0.45;
        events.push({ type: 'corner_or_goalkick', side, z: ball.pos.z });
        outTriggered = true;
      }
    } else if (inGoalCelebration) {
      if (Math.abs(ball.pos.z) > HALF_PITCH_W - BALL_RADIUS) {
        ball.pos.z = Math.sign(ball.pos.z) * (HALF_PITCH_W - BALL_RADIUS);
        ball.vel.z *= -0.5;
      }
      if (Math.abs(ball.pos.x) > HALF_PITCH_L - BALL_RADIUS && !inGoalMouth(ball.pos.z, ball.pos.y)) {
        ball.pos.x = Math.sign(ball.pos.x) * (HALF_PITCH_L - BALL_RADIUS);
        ball.vel.x *= -0.5;
      }
    }
  }

  return events;
}

/**
 * Calibrates shot speed, vertical arc under the 2.44m crossbar, and Magnus curve spin.
 */
export function computeShotImpulse(params: {
  ballPos: Vec3;
  aimDirX: number;
  aimDirZ: number;
  power: number;
  isChip: boolean;
  isHeader: boolean;
  attackDir: 1 | -1;
  steerZ: number;
}): { vx: number; vy: number; vz: number; spinX: number; spinY: number; spinZ: number } {
  const { ballPos, power, isChip, isHeader, attackDir, steerZ } = params;
  let dx = params.aimDirX;
  let dz = params.aimDirZ;
  const len = Math.hypot(dx, dz) || 1;
  dx /= len;
  dz /= len;

  const targetGoalX = attackDir * HALF_PITCH_L;
  const distToGoal = Math.abs(targetGoalX - ballPos.x);

  // Subtle corner aim assist when shooting toward opponent goal
  if (dx * attackDir > 0.2) {
    const cornerSign = Math.abs(steerZ) > 0.2 ? Math.sign(steerZ) : Math.abs(dz) > 0.12 ? Math.sign(dz) : ballPos.z > 0 ? -1 : 1;
    const cornerZ = cornerSign * (HALF_GOAL_W - 0.85);
    const gx = targetGoalX - ballPos.x;
    const gz = cornerZ - ballPos.z;
    const glen = Math.hypot(gx, gz) || 1;
    const blend = Math.abs(steerZ) > 0.2 ? 0.55 : 0.42;
    dx = dx * (1 - blend) + (gx / glen) * blend;
    dz = dz * (1 - blend) + (gz / glen) * blend;
    const nlen = Math.hypot(dx, dz) || 1;
    dx /= nlen;
    dz /= nlen;
  }

  const p = Math.max(0.2, Math.min(1.0, power));

  let speed: number;
  let vy: number;
  if (isChip) {
    speed = 16.5 + p * 8.5;
    vy = 7.4 + p * 3.8;
  } else if (isHeader) {
    speed = 21.0 + p * 8.0;
    vy = 2.0 + p * 2.2;
  } else {
    // Sweet-spot 0.55..0.85 reaches ~26..33 m/s and peaks around 1.4..2.0m (under 2.44m bar!)
    speed = 19.5 + p * 16.5;
    const distFactor = Math.max(0.65, Math.min(1.25, distToGoal / 24));
    vy = (1.6 + p * 4.5) * distFactor;
    if (p > 0.92) {
      vy += (p - 0.92) * 18.0; // overcharged shots risk flying over the bar
    }
  }

  // Natural inward curl around Y axis + slight topspin dip around horizontal perpendicular axis
  const curlSign = -Math.sign(dz) || 1;
  const spinY = curlSign * (3.5 + p * 5.0);

  return {
    vx: dx * speed,
    vy,
    vz: dz * speed,
    spinX: -dz * 4.0,
    spinY,
    spinZ: dx * 4.0,
  };
}
