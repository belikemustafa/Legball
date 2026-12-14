import * as THREE from 'three';
import { HALF_GOAL_W, HALF_PITCH_L, HALF_PITCH_W, type TeamId } from './constants';
import { getTacticalStyle, type MatchConfig } from './data';
import { triggerPlayerAction, type FootballPlayer } from './player';

export interface AiKickCommand {
  kicker: FootballPlayer;
  dirX: number;
  dirZ: number;
  power: number;
  isPass: boolean;
  isChip: boolean;
}

export interface AiStepResult {
  kicks: AiKickCommand[];
}

function segmentToPointDistSq(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  px: number,
  pz: number
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const c1 = vx * wx + vz * wz;
  if (c1 <= 0) return wx * wx + wz * wz;
  const c2 = vx * vx + vz * vz;
  if (c2 <= c1) {
    const dx = px - bx;
    const dz = pz - bz;
    return dx * dx + dz * dz;
  }
  const t = c1 / c2;
  const projX = ax + t * vx;
  const projZ = az + t * vz;
  const dx = px - projX;
  const dz = pz - projZ;
  return dx * dx + dz * dz;
}

function getPressers(
  players: FootballPlayer[],
  team: TeamId,
  ballPos: THREE.Vector3,
  activeHomeIndex: number,
  maxPressers: number
): Set<number> {
  const cands: Array<{ id: number; d2: number }> = [];
  for (const p of players) {
    if (p.team !== team || p.isKeeper || p.id === activeHomeIndex) continue;
    cands.push({ id: p.id, d2: p.pos.distanceToSquared(ballPos) });
  }
  cands.sort((a, b) => a.d2 - b.d2);
  const res = new Set<number>();
  if (cands[0]) res.add(cands[0].id);
  if (maxPressers >= 2 && cands[1] && cands[1].d2 < 14 * 14) {
    res.add(cands[1].id);
  }
  return res;
}

export function steerPlayerToward(
  p: FootballPlayer,
  targetX: number,
  targetZ: number,
  dt: number,
  maxSpeed: number
): void {
  const dx = targetX - p.pos.x;
  const dz = targetZ - p.pos.z;
  const dist = Math.hypot(dx, dz);

  if (dist > 0.35) {
    const speed = Math.min(maxSpeed, dist * 4.2);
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

/**
 * Steps 11v11 Zonal Tactical AI + realistic finite-reaction Goalkeepers.
 */
export function stepTeamAI(params: {
  players: FootballPlayer[];
  ballPos: THREE.Vector3;
  ballVel: THREE.Vector3;
  ballCarrier: FootballPlayer | null;
  activeHomeIndex: number;
  config: MatchConfig;
  dt: number;
}): AiStepResult {
  const { players, ballPos, ballVel, ballCarrier, activeHomeIndex, config, dt } = params;
  const kicks: AiKickCommand[] = [];

  const carrierTeam = ballCarrier?.team ?? null;
  const homeStyle = getTacticalStyle(config.homeTactics.style);
  const awayStyle = getTacticalStyle(config.awayTactics.style);

  const homePressers = getPressers(players, 'home', ballPos, activeHomeIndex, config.homeTactics.press >= 70 ? 2 : 1);
  const awayPressers = getPressers(players, 'away', ballPos, activeHomeIndex, config.awayTactics.press >= 70 ? 2 : 1);

  const diffSpeedMult =
    config.difficulty === 'amateur' ? 0.82 : config.difficulty === 'world_class' ? 1.05 : 0.94;
  const diffPassMult =
    config.difficulty === 'amateur' ? 0.65 : config.difficulty === 'world_class' ? 1.15 : 1.0;

  for (const p of players) {
    if (p.id === activeHomeIndex) continue;

    // Skip steering during slide tackle or trip recovery
    if (p.actionState === 'slide_tackle' || p.actionState === 'trip' || p.actionState === 'dive') {
      p.vel.multiplyScalar(Math.max(0, 1 - dt * 4.5));
      p.pos.x = THREE.MathUtils.clamp(p.pos.x + p.vel.x * dt, -HALF_PITCH_L - 1.2, HALF_PITCH_L + 1.2);
      p.pos.z = THREE.MathUtils.clamp(p.pos.z + p.vel.z * dt, -HALF_PITCH_W - 1.2, HALF_PITCH_W + 1.2);
      continue;
    }

    if (p.isKeeper) {
      const gkKick = updateGoalkeeperAI(p, players, ballPos, ballVel, ballCarrier, dt, config.difficulty, p.team === 'away' ? diffSpeedMult : 1.0);
      if (gkKick) kicks.push(gkKick);
      continue;
    }

    const tactics = p.team === 'home' ? config.homeTactics : config.awayTactics;
    const styleDef = p.team === 'home' ? homeStyle : awayStyle;
    const attackDir: 1 | -1 = p.team === 'home' ? 1 : -1;
    const speedMult = p.team === 'away' ? diffSpeedMult : 1.0;
    const pressers = p.team === 'home' ? homePressers : awayPressers;

    // 1. AI Ball Carrier decision
    if (ballCarrier === p) {
      const goalX = attackDir * HALF_PITCH_L;
      const distToGoal = Math.hypot(goalX - p.pos.x, p.pos.z);

      let nearestOppDist = Infinity;
      for (const opp of players) {
        if (opp.team !== p.team) {
          nearestOppDist = Math.min(nearestOppDist, opp.pos.distanceTo(p.pos));
        }
      }

      const shootRange = p.role === 'fwd' ? 28 : 22;
      if (distToGoal < shootRange && Math.abs(p.pos.z) < 20) {
        const cornerSign = p.pos.z > 0 ? -1 : 1;
        const shotZ = cornerSign * (HALF_GOAL_W - 0.95) + (Math.random() - 0.5) * 1.1;
        const dx = goalX - p.pos.x;
        const dz = shotZ - p.pos.z;
        const len = Math.hypot(dx, dz) || 1;
        kicks.push({
          kicker: p,
          dirX: dx / len,
          dirZ: dz / len,
          power: 0.65 + Math.random() * 0.22,
          isPass: false,
          isChip: false,
        });
        continue;
      }

      // Pass-lane vision: check open forward/support teammates
      const passUrgency = nearestOppDist < 5.0 ? 3.5 : styleDef.passBias * 1.5;
      if (Math.random() < dt * passUrgency * diffPassMult) {
        let bestMate: FootballPlayer | null = null;
        let bestScore = -Infinity;

        for (const mate of players) {
          if (mate.team !== p.team || mate === p || mate.isKeeper) continue;
          const dist = mate.pos.distanceTo(p.pos);
          if (dist < 4.5 || dist > 42) continue;

          // Check pass lane safety
          let minOppDistSq = Infinity;
          for (const opp of players) {
            if (opp.team === p.team) continue;
            const d2 = segmentToPointDistSq(p.pos.x, p.pos.z, mate.pos.x, mate.pos.z, opp.pos.x, opp.pos.z);
            if (d2 < minOppDistSq) minOppDistSq = d2;
          }
          if (minOppDistSq < 3.5) continue; // lane blocked

          const forwardGain = (mate.pos.x - p.pos.x) * attackDir;
          const score =
            styleDef.id === 'possession'
              ? 22 - Math.abs(dist - 15) + forwardGain * 0.5 + Math.min(8, Math.sqrt(minOppDistSq))
              : forwardGain * 1.25 - dist * 0.2 + Math.min(6, Math.sqrt(minOppDistSq));

          if (score > bestScore) {
            bestScore = score;
            bestMate = mate;
          }
        }

        if (bestMate) {
          const leadX = bestMate.pos.x + bestMate.vel.x * 0.32;
          const leadZ = bestMate.pos.z + bestMate.vel.z * 0.32;
          const dx = leadX - p.pos.x;
          const dz = leadZ - p.pos.z;
          const len = Math.hypot(dx, dz) || 1;
          const dist = p.pos.distanceTo(bestMate.pos);
          kicks.push({
            kicker: p,
            dirX: dx / len,
            dirZ: dz / len,
            power: THREE.MathUtils.clamp(dist / 42, 0.25, 0.82),
            isPass: true,
            isChip: dist > 26,
          });
          continue;
        }
      }

      const driveTargetX = goalX;
      const driveTargetZ = THREE.MathUtils.clamp(p.homePos.z * 0.38, -14, 14);
      steerPlayerToward(p, driveTargetX, driveTargetZ, dt, (7.7 + styleDef.counterBurst * 1.0) * speedMult);
      continue;
    }

    // 2. Pressing carrier when out of possession
    if (carrierTeam !== p.team && pressers.has(p.id)) {
      const pressSpeed = (7.2 + (tactics.press / 100) * 1.9) * speedMult;
      steerPlayerToward(p, ballPos.x, ballPos.z, dt, pressSpeed);
      continue;
    }

    // 3. Zonal Formation + Off-ball attacking channel runs
    const depthShift = ((tactics.depth - 50) / 50) * 10.5 * attackDir;
    const widthScale = THREE.MathUtils.lerp(0.76, 1.18, tactics.width / 100);
    const ballXRatio = ballPos.x / HALF_PITCH_L;
    const teamBlockShift = ballXRatio * 14.5;
    const possessionPush =
      carrierTeam === p.team
        ? attackDir * styleDef.attackPush * (p.role === 'fwd' ? 20 : p.role === 'mid' ? 13 : 6)
        : -attackDir * (1 - tactics.depth / 100) * 7.5;

    let targetX = p.homePos.x + depthShift + teamBlockShift * 0.55 + possessionPush;
    let targetZ = p.homePos.z * widthScale + ballPos.z * 0.22;

    // Wingers & forwards sprint into vertical channels when teammate carries ball
    if (carrierTeam === p.team && p.role === 'fwd' && ballCarrier && p !== ballCarrier) {
      targetX = THREE.MathUtils.lerp(targetX, ballCarrier.pos.x + attackDir * 14, 0.45);
    } else if (carrierTeam === p.team && p.role === 'mid' && ballCarrier && p.pos.distanceTo(ballCarrier.pos) < 22) {
      targetX = THREE.MathUtils.lerp(targetX, ballCarrier.pos.x + attackDir * 5.0, 0.25);
    }

    targetX = THREE.MathUtils.clamp(targetX, -HALF_PITCH_L + 3.5, HALF_PITCH_L - 3.5);
    targetZ = THREE.MathUtils.clamp(targetZ, -HALF_PITCH_W + 2.5, HALF_PITCH_W - 2.5);

    const moveSpeed = (6.4 + styleDef.counterBurst * 0.75) * speedMult;
    steerPlayerToward(p, targetX, targetZ, dt, moveSpeed);
  }

  return { kicks };
}

function updateGoalkeeperAI(
  gk: FootballPlayer,
  players: FootballPlayer[],
  ballPos: THREE.Vector3,
  ballVel: THREE.Vector3,
  ballCarrier: FootballPlayer | null,
  dt: number,
  difficulty: MatchConfig['difficulty'],
  speedMult: number
): AiKickCommand | null {
  const goalX = gk.team === 'home' ? -HALF_PITCH_L + 1.65 : HALF_PITCH_L - 1.65;
  const attackDir: 1 | -1 = gk.team === 'home' ? 1 : -1;

  if (ballCarrier === gk) {
    const mates = players.filter((m) => m.team === gk.team && !m.isKeeper);
    const openMid = mates.find((m) => m.role === 'mid') ?? mates[0];
    let dx = attackDir;
    let dz = 0;
    if (openMid) {
      dx = openMid.pos.x - gk.pos.x;
      dz = openMid.pos.z - gk.pos.z;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len;
      dz /= len;
    }
    return {
      kicker: gk,
      dirX: dx,
      dirZ: dz,
      power: 0.58,
      isPass: true,
      isChip: true,
    };
  }

  // Fair goalkeeper tracking (clamped comfortably inside posts so corner shots are genuinely beat-able!)
  const maxTrackZ = HALF_GOAL_W - 0.85;
  const trackZ = THREE.MathUtils.clamp(ballPos.z * 0.45, -maxTrackZ, maxTrackZ);
  const ballNearBox = Math.abs(ballPos.x - goalX) < 13 && Math.abs(ballPos.z) < 12;
  const targetX = ballNearBox ? THREE.MathUtils.lerp(goalX, ballPos.x, 0.24) : goalX;

  // Finite reaction speed by difficulty so sharp corner shots score!
  const gkMoveSpeed = (difficulty === 'amateur' ? 4.4 : difficulty === 'world_class' ? 5.6 : 5.0) * speedMult;
  steerPlayerToward(gk, targetX, trackZ, dt, gkMoveSpeed);

  const toBallX = ballPos.x - gk.pos.x;
  const toBallZ = ballPos.z - gk.pos.z;
  if (toBallX * toBallX + toBallZ * toBallZ > 0.05) {
    gk.facing = Math.atan2(toBallX, toBallZ);
  }

  // Finite-reaction shot-stopping dive (never teleports across the whole 7.32m goal!)
  const ballHeadingAtGoal = gk.team === 'home' ? ballVel.x < -10 : ballVel.x > 10;
  const distToGoalX = Math.abs(ballPos.x - goalX);

  if (
    ballCarrier === null &&
    ballHeadingAtGoal &&
    distToGoalX < 9.5 &&
    Math.abs(ballPos.z) < HALF_GOAL_W + 0.6 &&
    gk.gkReactionTimer <= 0 &&
    gk.actionState !== 'dive'
  ) {
    // Predict where ball crosses goalX
    const timeToGoal = Math.abs((goalX - ballPos.x) / (ballVel.x || 1));
    const predZ = ballPos.z + ballVel.z * Math.min(0.65, timeToGoal);
    const predY = Math.max(0.22, ballPos.y + ballVel.y * Math.min(0.65, timeToGoal) - 0.5 * 22 * Math.min(0.65, timeToGoal) ** 2);
    const latOffset = predZ - gk.pos.z;

    if (Math.abs(latOffset) < 2.95) {
      gk.gkReactionTimer = difficulty === 'amateur' ? 1.15 : difficulty === 'world_class' ? 0.85 : 1.0;
      gk.diveDir = latOffset >= 0 ? -1 : 1;

      if (Math.abs(latOffset) > 1.05) {
        triggerPlayerAction(gk, 'dive', 0.85);
        const maxDiveSpeed = difficulty === 'amateur' ? 5.2 : difficulty === 'world_class' ? 6.8 : 6.0;
        gk.vel.z = Math.sign(latOffset) * maxDiveSpeed;
      } else if (predY < 0.7) {
        triggerPlayerAction(gk, 'gk_scoop', 0.65);
      } else {
        triggerPlayerAction(gk, 'catch', 0.55);
      }
    }
  }

  return null;
}
