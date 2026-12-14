Mixamo + Blender Animation Pipeline
==================================

How to upgrade your players with free Mixamo motion-capture animations:

1. Go to https://www.mixamo.com/ (sign in with a free Adobe account).
2. Click "Upload Character" and upload:
     C:\Users\aweso\football-3d\blender\footballer_tpose.fbx
   (Or pick any Mixamo character you like!)
3. Download these animations as "FBX Binary" at "30 fps" into this folder:
   - Idle.fbx   (With Skin)    — e.g. "Soccer Idle" or "Idle"
   - Run.fbx    (Without Skin, check "In Place") — e.g. "Running"
   - Sprint.fbx (Without Skin, check "In Place") — e.g. "Fast Run"
   - Kick.fbx   (Without Skin) — e.g. "Soccer Pass" or "Soccer Penalty Kick"
   - Dive.fbx   (Without Skin) — e.g. "Goalkeeper Diving Save"
4. Run the combiner in PowerShell (or ask Antigravity "import my mixamo files"):
     & "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python "C:\Users\aweso\football-3d\blender\combine_mixamo.py"

This automatically merges all animations into:
  C:\Users\aweso\football-3d\public\models\player.glb
and your Three.js game will pick them up automatically!
