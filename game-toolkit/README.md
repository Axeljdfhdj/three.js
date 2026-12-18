# Game Toolkit

Modular TypeScript systems for standalone 3D browser games, built on npm packages (nothing vendored,
the surrounding three.js repository is not modified):

| Module | Library | Provides |
| --- | --- | --- |
| `@gtk/core` | three 0.187 | Game, fixed-timestep loop, systems, events, assets |
| `@gtk/input` | — | keyboard / mouse / gamepad / touch action mapping, touch controls |
| `@gtk/physics` | Rapier 0.21 | rigid bodies, raycasts, collision events, character body |
| `@gtk/movement` | — | first- and third-person character controllers |
| `@gtk/camera` | GSAP | third/first-person, orbit, fixed, blends, shake, camera paths |
| `@gtk/lighting` | three | lighting rig, shadows, presets, day/night cycle |
| `@gtk/effects` | three | particles, water / force-field / wind / dissolve / rim shaders, post-processing |
| `@gtk/world` | — | seeded random, noise, terrain, scattering, instancing, dungeons, chunk streaming |
| `@gtk/navigation` | Recast 0.44 | navmesh baking, paths, crowds, obstacles |
| `@gtk/ai` | Yuka 0.7.8 | NPCs with vision, path following and state machines |
| `@gtk/animation` | three, GSAP | character animation blending, tween helpers |
| `@gtk/audio` | Howler 2.2.4 | buses, 3D sounds, music, synthesized placeholder SFX |
| `@gtk/gameplay` | — | inventory, equipment, interaction, health |
| `@gtk/ui` | GSAP | menus, settings, dialogs, loading, inventory screen, HUD, minimap |
| `@gtk/save` | — | versioned save slots with migrations and checksums |
| `@gtk/perf` | three | quality presets, perf monitor, adaptive resolution, pooling, LOD |
| `@gtk/net` + `server/` | Colyseus 0.18 | client, interpolation, reference room |

```bash
npm install
npm run dev                              # systems demo (games/demo)
npm run game -- dev midnight-drive       # Midnight Drive, a full open-world driving game (games/midnight-drive)
npm run new-game -- my-game "My Game"    # start a new game from the template
npm run game -- dev my-game
npm run server                           # multiplayer server for the demo
npm run check                            # typecheck + unit tests + build
npm run test:e2e                         # browser test of the demo (after build)
```

Demo controls: WASD / left stick / touch joystick to move, mouse / right stick to look, Space jump,
Shift sprint, C crouch, E/F interact, click / right trigger punch, V camera, Tab inventory, Esc pause, F5/F9
quick save/load, N time skip, F3 perf overlay, F4 physics debug, G navmesh. URL options:
`?quality=low`, `?touch`, `?server=ws://host:port`, `?fresh` (ignore stored settings).

See [CLAUDE.md](CLAUDE.md) for the full usage guide, conventions and known limitations.

Demo robot model: `RobotExpressive.glb` by Tomás Laulhé (Quaternius), CC0, modified by Don McCurdy; copied from the three.js examples.
