# Midnight Drive

An open-world night driving game for the browser, built on the game toolkit in this repository
(`@gtk/*` modules). It runs on desktop with keyboard or controller, and on iPhone and Android with touch controls.

```bash
cd game-toolkit
npm install
npm run game -- dev midnight-drive        # dev server
npm run game -- build midnight-drive      # static build in dist/midnight-drive
npx vitest run games/midnight-drive       # game unit tests (physics, traffic, racers, economy)
```

URL parameters:
* `?quality=low|medium|high|ultra` overrides the detected quality.
* `?touch` forces the touch controls.
* `?drive` skips the main menu.
* `?test` uses an in-memory save and `preserveDrawingBuffer` (for automated tests).
* `?fresh` ignores stored settings.

## What is in the game

**World.** A 900 m downtown grid of 10 × 10 streets.
* Blocks are downtown towers, mid- and low-rise districts, parking lots and a plaza with a fountain.
* A 3-lane highway ring goes around the grid. It passes through a 840 m mountain tunnel and crosses the river on two steel arch bridges. Two avenue bridges also cross the river.
* Neon signs, streetlights with light pools, blinking roof beacons, wet asphalt with puddles and stretched light reflections.
* A moonlit sky, real-time shadows (medium quality and up) and bloom.

**Traffic.** About 30–60 AI cars, depending on quality.
* They drive the grid and the highway in lanes, follow the car ahead and turn at intersections.
* They obey 3-phase traffic lights. The signals have a green wave, and no car runs a red light; a unit test checks this.
* They honk at you and get knocked around when you hit them: a car switches to a dynamic physics body when you get close.

**Driving.** Built on Rapier's ray-cast vehicle controller.
* Engine torque curves, an automatic gearbox, reverse, front-biased brakes and weight transfer through the suspension.
* Speed-sensitive, rate-limited steering, and a handbrake that loosens rear grip and kicks the car into a drift, with assists to hold or catch the slide.
* Nitro, damage that costs power and dents the body, and a broken headlight that flickers.

Five cars:

| Car | Character |
| --- | --- |
| Kestrel GTi | FWD hatch |
| Atlas Trail | AWD SUV |
| Vandal SS | RWD V8 muscle car |
| Raijin RS | RWD drift coupe |
| Spectre V12 | AWD hypercar |

**Cameras.**
* Chase camera with spring follow, drift swing, wall collision, speed-dependent FOV and look-back.
* First-person cockpit camera with steering wheel, head bob and lean.
* Smooth blends between the two, plus camera shake on impacts and at high speed.

**Modes.**
* *Free roam.* Drift chains with a multiplier, near misses with traffic and big air all pay cash.
* *Street races.* Two street circuits and a highway sprint against 3 AI racers. The racers plan their speed, avoid traffic and use nitro, with mild rubber-banding.
* *Time trials.* Two routes with bronze, silver and gold times.
* *Drift challenges.* 60-second scoring runs in 4 parking lots.

You can start an event from the beacons around the city or from the Events menu. Results pay cash and keep personal bests.

**Garage.**
* Buy cars, and buy 3 levels each of engine, nitro, tires and suspension upgrades.
* Customize paint (12 colours), rim style (5) and rim colour (6), and underglow (5).
* Repair damage.
* Progress saves automatically to IndexedDB.

**Interface.** Animated main menu over a slow orbit of your car, a speedometer with RPM, gear and nitro gauge, a rotating minimap with the route and opponents, a damage bar, a pause menu, graphics, audio and gameplay settings, and a controls page.

**Audio and effects.**
* Engine sound synthesized from RPM and throttle, with gear-shift dips, for you and the racers.
* Tire screech, wind, nitro hiss, crash, scrape, glass and horn sounds, and a synthwave music loop.
* Tire smoke, exhaust, nitro flames and shift backfires, damage smoke, impact sparks and skid marks.
* Headlights with a real spot light on your car, brake and reverse lights, and wheels that spin and steer.

## Controls

| Action | Keyboard | Controller | Touch |
| --- | --- | --- | --- |
| Accelerate / brake (reverse) | W / S or ↑ / ↓ | RT / LT (analog) | GAS / BRAKE |
| Steer | A / D or ← / → | left stick | drag on the left half |
| Handbrake | Space | A | ⟲ |
| Nitro | Shift or N | B | N₂O |
| Camera | C | Y | ◎ |
| Look back | Q | LB | — |
| Reset car | R | Back | ↺ |
| Start event at a beacon | E or Enter | X | tap the prompt |
| Pause | Esc or P | Start | II |

## Code map

| Folder | Contents |
| --- | --- |
| `main.ts` | Wiring: systems, input bindings, flow (menu ↔ driving ↔ events ↔ garage), settings, HUD updates, test hooks (`window.__md`) |
| `vehicles/` | `specs.ts` (cars, upgrades, colours), `Vehicle.ts` (physics), `carModel.ts` (procedural models, lights, damage) |
| `world/` | `layout.ts` (pure data: blocks, lanes, signals, routes, drift zones), `city.ts` (meshes and colliders), `materials.ts` (shaders) |
| `traffic/` | `TrafficSystem.ts` (lane traffic, signals, wrecks), `route.ts` (race routes and progress), `RacerAI.ts` |
| `game/` | `modes.ts` (free roam, races, trials, drift), `profile.ts` (career and economy), `cameras.ts`, `audio.ts`, `fx.ts`, `car.ts` |
| `ui/` | `hud.ts` (driving HUD), `screens.ts` (menus) |
| `tests/` | Vitest: handling of every car, traffic and signal rules, racers finishing laps, economy and save round trip, drift scoring |

## Toolkit modules used

| Module | Used for |
| --- | --- |
| `@gtk/core` | Game loop, systems and events |
| `@gtk/physics` | Rapier world, bodies, raycasts, interpolation |
| `@gtk/input` | Keyboard, gamepad, touch joystick and buttons |
| `@gtk/camera` | Director, blends, shake |
| `@gtk/lighting` | Moonlight, shadows, fog |
| `@gtk/effects` | Particles, bloom post-processing, shader clock |
| `@gtk/audio` | Howler buses and synthesized SFX |
| `@gtk/ui` | Screen stack, settings, loading screen, minimap |
| `@gtk/save` | Versioned saves |
| `@gtk/perf` | Quality presets, adaptive resolution, FPS overlay |
| `@gtk/world` | Seeded random and noise |

Not used, on purpose:
* `@gtk/ai` / `@gtk/navigation`: traffic follows lane graphs, which suits roads better than navmesh steering.
* `@gtk/movement`: there is no on-foot play.
* `@gtk/net`: single player.

## Known limitations

* Verified in headless Chromium with software WebGL, and with iPhone 13 portrait/landscape emulation. Not yet on a physical iPhone or a physical controller.
* Audio was checked for running without errors, not listened to.
* The software renderer runs at about 3–10 fps, so frame-rate tuning on real hardware relies on adaptive resolution and the quality presets.
  * High quality is about 115–140 draw calls and about 0.5 M triangles per frame, plus the shadow pass. Traffic casts shadows only on high and ultra.
* AI racers stay on their racing line and do not take shortcuts. Traffic does not change lanes.
* No pedestrians, no police and no multiplayer.
