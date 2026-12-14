import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

const tmpOut = path.resolve('node_modules/.tmp-physics.mjs');
await esbuild.build({
  entryPoints: [path.resolve('src/game/physics.ts')],
  bundle: true,
  format: 'esm',
  outfile: tmpOut,
});

const { stepBallSubstepped, computeShotImpulse } = await import(pathToFileURL(tmpOut).href);
fs.unlinkSync(tmpOut);

// 1. Straight shot into goal mouth crosses x=48 and triggers home goal
{
  const ball = {
    pos: { x: 40, y: 0.25, z: 0.4 },
    vel: { x: 28, y: 2.2, z: 0 },
    spin: { x: 0, y: 0, z: 0 },
  };
  let scored = null;
  for (let i = 0; i < 40; i++) {
    const evs = stepBallSubstepped(ball, 1 / 60, false);
    const g = evs.find((e) => e.type === 'goal');
    if (g) {
      scored = g;
      break;
    }
  }
  assert.deepEqual(scored, { type: 'goal', scoringTeam: 'home' });
  assert.ok(ball.pos.x > 48.0, `Expected ball past goal line, got x=${ball.pos.x}`);
}

// 2. Top-corner curling shot using computeShotImpulse + Magnus spin enters goal under crossbar
{
  const startPos = { x: 32, y: 0.22, z: 3.5 };
  const imp = computeShotImpulse({
    ballPos: startPos,
    aimDirX: 1,
    aimDirZ: -0.22,
    power: 0.72,
    isChip: false,
    isHeader: false,
    attackDir: 1,
    steerZ: -0.8,
  });
  const ball = {
    pos: { ...startPos },
    vel: { x: imp.vx, y: imp.vy, z: imp.vz },
    spin: { x: imp.spinX, y: imp.spinY, z: imp.spinZ },
  };
  let scored = null;
  for (let i = 0; i < 90; i++) {
    const evs = stepBallSubstepped(ball, 1 / 60, false);
    const g = evs.find((e) => e.type === 'goal');
    if (g) {
      scored = g;
      break;
    }
  }
  assert.deepEqual(scored, { type: 'goal', scoringTeam: 'home' });
  assert.ok(ball.pos.y < 2.44, `Shot flew over crossbar: y=${ball.pos.y}`);
}

// 3. Ball inside goal net stays contained and damps velocity without tunneling
{
  const ball = {
    pos: { x: 49.0, y: 1.0, z: 0 },
    vel: { x: 25, y: 0, z: 0 },
    spin: { x: 0, y: 0, z: 0 },
  };
  for (let i = 0; i < 30; i++) {
    stepBallSubstepped(ball, 1 / 60, true);
  }
  assert.ok(ball.pos.x <= 50.2, `Ball tunneled past back net: x=${ball.pos.x}`);
  assert.ok(Math.abs(ball.vel.x) < 10, `Net did not damp velocity: vx=${ball.vel.x}`);
}

// 4. Direct goalpost hit triggers post_hit and deflects back onto pitch
{
  const ball = {
    pos: { x: 46.8, y: 1.0, z: 3.66 },
    vel: { x: 22, y: 0, z: 0 },
    spin: { x: 0, y: 0, z: 0 },
  };
  let hitPost = false;
  for (let i = 0; i < 20; i++) {
    const evs = stepBallSubstepped(ball, 1 / 60, false);
    if (evs.some((e) => e.type === 'post_hit')) {
      hitPost = true;
      break;
    }
  }
  assert.equal(hitPost, true);
  assert.ok(ball.vel.x < 0, `Expected rebound off post, got vx=${ball.vel.x}`);
}

// 5. Touchline exit returns throw_in and wide backline exit returns corner_or_goalkick
{
  const touchBall = { pos: { x: 10, y: 0.22, z: 29.8 }, vel: { x: 2, y: 0, z: 12 }, spin: { x: 0, y: 0, z: 0 } };
  let evTouch = null;
  for (let i = 0; i < 20; i++) {
    const evs = stepBallSubstepped(touchBall, 1 / 60, false);
    evTouch = evs.find((e) => e.type === 'throw_in');
    if (evTouch) break;
  }
  assert.equal(evTouch?.type, 'throw_in');

  const wideBall = { pos: { x: 47.5, y: 0.22, z: 10 }, vel: { x: 15, y: 0, z: 0 }, spin: { x: 0, y: 0, z: 0 } };
  let evWide = null;
  for (let i = 0; i < 20; i++) {
    const evs = stepBallSubstepped(wideBall, 1 / 60, false);
    evWide = evs.find((e) => e.type === 'corner_or_goalkick');
    if (evWide) break;
  }
  assert.deepEqual(evWide?.side, 'right');
}

console.log('ALL 5 PHYSICS TESTS PASSED!');
