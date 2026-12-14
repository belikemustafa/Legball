# Legball

A playable 3D browser football (soccer) prototype built with **Vite + TypeScript + Three.js**, featuring custom **Blender 5.3** stadium/match `.glb` assets and **Mixamo** motion-captured `Ch38` player animations.

## Controls

- **Move:** `W` `A` `S` `D` or Arrow Keys
- **Sprint:** Hold `Shift` (drains stamina, recovers when jogging or standing)
- **Aim:** Move mouse cursor on the pitch
- **Pass / Switch Player:** `Left Click` (passes when on the ball; switches to nearest player when off the ball, or press `Q`)
- **Shoot / Tackle:** Hold `Space` to charge shot power bar and release to strike (or lunge/tackle off the ball)
- **Menu / Restart:** `Esc` (or click **Controls**)

## Getting Started

```bash
npm install
npm run dev
```

To run a production type-check and bundle:

```bash
npm run build
```

## 3D Assets & Blender Pipeline

All runtime `.glb` models live in `public/models/`:
- `football.glb` — 32-panel truncated-icosahedron football (`blender/football_assets.blend`)
- `goal.glb` — Regulation 7.32m × 2.44m goalposts and 3D mesh net (`blender/football_assets.blend`)
- `stadium.glb` — Two-tier arena with LED perimeter boards, VIP concourse, corner tunnel, roof trusses, and floodlights (`blender/football_assets.blend`)
- `player.glb` — Rigged Mixamo `Ch38` footballer with 8 NLA animations (`Idle`, `Run`, `Dribble`, `Pass`, `Kick`, `Dive`, `Catch`, `Receive`) and per-team kit recoloring (`blender/mixamo_ch38.blend`)

Blender authoring & Mixamo import helpers in `blender/`:
- `footballer_tpose.fbx` — T-pose character ready for Mixamo Auto-Rigger
- `import_user_mixamo.py` — Imports downloaded Mixamo `.fbx` clips, strips horizontal root motion, downscales/packs WebP textures, splits kit materials, and exports `public/models/player.glb`
- `combine_mixamo.py` — Generic combiner for `blender/mixamo_fbx/*.fbx`
