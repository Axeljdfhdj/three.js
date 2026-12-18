# CLAUDE.md — Game Toolkit

Guide for building standalone 3D browser games with this toolkit. Read it before writing game code.
The three.js repository around this folder is **not** used: the toolkit installs `three` from npm
and nothing outside `game-toolkit/` should be edited for game work.

## Quick start

```bash
cd game-toolkit
npm install
npm run new-game -- my-game "My Game"    # copies games/_template → games/my-game
npm run game -- dev my-game              # Vite dev server with HMR
npm run game -- build my-game            # static build in dist/my-game (deploy anywhere)
npm run game -- preview my-game          # serve dist/my-game
```

`npm run dev` / `build` / `preview` (without arguments) run the systems demo in `games/demo`.

| Command | What it does |
| --- | --- |
| `npm run typecheck` | `tsc -p .` over src, games, server, tests |
| `npm test` | Vitest unit tests (`tests/unit`, node, incl. Rapier/Recast WASM and a live Colyseus server) |
| `npm run build && npm run test:e2e` | Headless Chromium drives the demo (keyboard, mouse, gamepad mock, touch, two network clients). Screenshots + `results.json` in `test-results/e2e/` |
| `npm run server` | Reference Colyseus server on `ws://localhost:2567` (`PORT` env to change) |
| `npm run check` | typecheck + unit tests + demo build |

## Layout

```
game-toolkit/
  src/<module>/index.ts   one public entry per module, imported as '@gtk/<module>'
  games/<name>/           one folder per game: index.html, main.ts, public/ (static assets), optional vite.config.ts
  games/_template/        minimal starter copied by new-game
  games/demo/             integrated systems demo / testbed (read it for real usage of every module)
  server/                 Colyseus reference room (GameRoom, GameState, startServer)
  scripts/                game.mjs (dev/build/preview any game), new-game.mjs
  tests/unit, tests/e2e   Vitest + Playwright
  vite.config.base.ts     shared Vite config: @gtk alias, vendor chunk groups, WASM handling
```

## Pinned dependencies (verified together)

| Library | Version | Used by |
| --- | --- | --- |
| three / @types/three | 0.187.0 | everything |
| @dimforge/rapier3d-compat | 0.21.0 | `@gtk/physics` (WASM inlined, no extra file to host) |
| recast-navigation, @recast-navigation/three | 0.44.0 | `@gtk/navigation` |
| yuka (+ @types/yuka 0.7.4) | 0.7.8 | `@gtk/ai` |
| howler (+ @types/howler 2.2.13) | 2.2.4 | `@gtk/audio` |
| gsap | 3.15.1 | `@gtk/animation`, `@gtk/ui`, `@gtk/camera` (transitions) |
| @colyseus/sdk, @colyseus/schema | 0.18.10, 5.0.53 | `@gtk/net`; server uses @colyseus/core 0.18.30 + ws-transport 0.18.5 |
| vite | 8.4.4 (Rolldown) | build/dev |
| typescript | 7.1.2 | typecheck |
| vitest | 5.1.2 | unit tests |

Versions are exact (no `^`). Upgrade one library at a time and rerun `npm run check` and the e2e test:
three.js in particular removes APIs between minor releases (0.187 removed `PCFSoftShadowMap` and
deprecated `THREE.Clock`).

## Modularity and bundle size

* Import only what the game needs: `import { PhysicsWorld } from '@gtk/physics'`. Each module pulls in
  its own vendor library only; a game without `@gtk/net` never downloads Colyseus.
* Heavy WASM libraries are **lazy**: `PhysicsWorld.create()` and `NavigationSystem.create()` dynamically
  import Rapier / Recast, and `NetworkClient.connect()` imports the Colyseus SDK. Vite puts them in
  separate chunks (`vendor-rapier` ≈ 4.3 MB / 1.7 MB gzip, `vendor-recast` ≈ 0.8 MB / 0.24 MB gzip,
  `vendor-colyseus` ≈ 0.22 MB). Show a `LoadingScreen` while awaiting them.
* `AssetManager.enableDraco()` / `enableKTX2()` lazily import the three.js loaders; Vite copies the
  decoders automatically, so no manual decoder hosting is needed.
* Keep chunk groups in `vite.config.base.ts` in sync if you add a big dependency. The `runtime` group
  (Vite's preload helper) must stay separate, or the entry chunk ends up statically importing a lazy chunk.
* `.glb`, `.gltf`, `.hdr` and `.ktx2` are registered as Vite assets, so `import url from './robot.glb'` works,
  and `?inline` turns a model into a base64 string for `assets.parseGLTF( url )`. Use that on hosts that only
  serve web file types: Claude artifacts refuse `.glb` files, which is why the demo inlines its robot
  in a lazily loaded chunk.

## Core concepts

### Game and systems (`@gtk/core`)

`Game` owns the `WebGLRenderer`, `scene`, active `camera`, a fixed-timestep `GameLoop` and an ordered
list of **systems**. A system is any object with optional hooks:

```ts
interface System {
	name?: string; priority?: number; enabled?: boolean;
	init?( game ): void | Promise<void>;
	fixedUpdate?( dt ): void;            // 0..N times per frame at 60 Hz (physics, AI, movement)
	update?( dt, alpha ): void;          // once per frame (input-driven logic, visuals)
	lateUpdate?( dt, alpha ): void;      // after update (cameras, lights, audio listener)
	dispose?(): void;
}
const physics = await game.addSystem( await PhysicsWorld.create() ); // returns the system
game.start();
```

* Lower `priority` runs first. Built-in priorities: input −1000, character controllers −10,
  ShaderClock 0, AI 20, interaction 30, navigation 50, physics 100, particles 500,
  *your game script ≈ 700*, animation 800, camera 900, day/night 940, lighting 950, audio 960,
  UI 1000, performance monitor 2000. Pick your own around these.
* Fixed step: 1/60 s, at most 5 steps per frame, frame delta clamped to 0.1 s. At low frame rates the
  simulation therefore runs slower than real time instead of exploding (spiral-of-death guard).
* `game.pause()` (done automatically by the UI when a pausing screen is open, and when the tab is
  hidden): no fixed steps, `update` receives `dt = 0`. Use real time (`performance.now()`) for anything
  that must animate while paused.
* `game.setPixelRatioScale( s )` for resolution scaling; `game.renderFn` can be replaced (PostProcessing does).
* Helpers in `@gtk/core`: `EventBus<Events>` (typed `on/once/off/emit`), `AssetManager` (`loadGLTF`,
  `parseGLTF` (ArrayBuffer or base64 `data:` URL), `getModelClone`, `loadTexture`, `loadAudioBuffer`, progress events, caching), `disposeObject3D`,
  math (`damp`, `dampVector3`, `dampAngle`, `wrapAngle`, `lerpAngle`, `remap`, `smoothstep`).

### Conventions (important — many bugs came from these)

* **Yaw 0 looks down −Z.** Camera-relative forward for yaw ψ is `(−sin ψ, 0, −cos ψ)`.
  `director.yaw` gives the active camera's yaw.
* Character models are expected to face **+Z**; `ThirdPersonController` rotates the model with
  `atan2( dir.x, dir.z )`. For other models use the `NPCOptions.modelYawOffset` or wrap the model in a group.
* Camera mode names: `'thirdPerson'`, `'firstPerson'`, `'orbit'`, `'fixed'` (or the name you pass to `FixedCamera`).
* **Skinned glTF clones**: after `SkeletonUtils.clone`, call `clone.updateMatrixWorld( true )` before
  `Box3.setFromObject` (bones are stale; the demo robot measured 149 m tall otherwise).
  `AssetManager.getModelClone()` already does this.
* **Particle emitters simulate in world space** from `emitter.origin`; move the origin, not `emitter.position`.
* `wasPressed()` is true for exactly one frame. Read it in `update`, not `fixedUpdate` (latch it if
  fixed-step code needs it — the movement controllers do).

## Modules

### Input — `@gtk/input`

```ts
const { input } = await game.addSystem( new InputSystem( { invertY: false, touch: { force: false } } ) );
input.isDown( 'sprint' ); input.wasPressed( 'jump' ); input.getAxis( 'moveX' );
input.rebind( 'quicksave', [ 'Key:F5' ] );        // add or replace actions
input.labelFor( 'interact' );                      // "E" / "X" (pad) / "Tap" — for prompts
input.requestPointerLock(); input.rumble( 150, 0.6, 0.4 );
```

* One action map for keyboard, mouse, gamepad (W3C standard mapping) and touch. Binding strings:
  `Key:<KeyboardEvent.code>`, `Mouse:<button>`, `Pad:<button index>`, `PadAxis:<i>` / `PadAxis:<i>+|-`,
  `Touch:<button id>`, `TouchAxis:<id>`. See `DEFAULT_BINDINGS` (move/look axes, jump, sprint, crouch,
  interact, attack, aim, reload, inventory, toggleCamera, pause, ui*, hotbar1–4) and `PadButton`.
* `input.lastDevice` (`'keyboard' | 'gamepad' | 'touch'`) and the `deviceChanged` event let UI swap prompts.
* Taps shorter than a frame are latched and still register once; two taps within the *same* frame merge.
* `TouchControls` (created by `InputSystem` on touch devices or with `touch.force`): floating left
  joystick, right-side drag to look, configurable buttons (`DEFAULT_TOUCH_BUTTONS`).
* `captureNextBinding()` returns the next pressed key/button for rebinding UIs (not covered by tests).

### Physics — `@gtk/physics` (Rapier)

```ts
const physics = await game.addSystem( await PhysicsWorld.create( { gravity: new Vector3( 0, -9.81, 0 ) } ) );
physics.addMesh( floorMesh, { type: 'fixed' } );                        // box from bounding box
const crate = physics.addMesh( crateMesh, { type: 'dynamic', density: 0.5 } );
physics.addBody( null, { type: 'fixed', shape: terrain.heightfieldShape() } );   // matches the Terrain mesh exactly
physics.onCollision( crate, ( other, started ) => { /* … */ } );
const hit = physics.raycast( origin, dir, 10, { excludeBody: player.body.body } );
physics.applyImpulse( crate, impulse ); physics.explode( center, 5, 20 ); physics.setDebug( true );
```

* Shapes: box, sphere, capsule, cylinder, cone, trimesh (static only), convex, heightfield
  (`(rows+1)·(cols+1)` heights, **column-major** `heights[x*(rows+1)+z]`; `Terrain.heightfieldShape()` builds it for you).
* Rendered objects are interpolated between fixed steps (`alpha`), so motion is smooth at any fps.
* `CharacterBody` — kinematic capsule using Rapier's character controller: `move( horizontalVelocity,
  jumpSpeed, dt )`, autostep, slopes, snap-to-ground, crouch (`setCrouched` refuses if blocked),
  `teleport( feet )`, `grounded`, `position` (interpolated feet position). It is a `CharacterMotor`.
  It pushes dynamic bodies it walks into (`pushBodies: false` to disable).
* `collisionGroups( memberships, filter )` and `Groups` for filtering.

### Movement — `@gtk/movement`

```ts
const third = new ThirdPersonController( { input, motor: body, model, yaw: () => director.yaw, walkSpeed: 3.2, runSpeed: 6.5, jumpSpeed: 7.5 } );
const first = new FirstPersonController( { input, motor: body, camera: firstCam, eyeHeight: 1.62 } );
await game.addSystem( third );
third.events.on( 'land', ( { fallSpeed } ) => … );   // also 'jump', 'footstep', 'state'
third.state;      // 'idle' | 'walk' | 'run' | 'crouch' | 'jump' | 'fall' — drive animations with it
third.speedRatio; // 0..1
```

* Camera-relative acceleration, sprint, crouch (hold or toggle), buffered jump, `alwaysRun`.
* Both controllers can share one motor; toggle `enabled` to switch (see `games/demo/player.ts setView`).
* `SimpleMotor` is a physics-free motor (flat ground or `groundHeight(x,z)`), useful for prototypes and tests.

### Cameras — `@gtk/camera`

```ts
const director = await game.addSystem( new CameraDirector() );
director.add( new ThirdPersonCamera( { target: () => head, look: input, distance: 5.5, shoulder: 0.45,
	collision: ( o, d, max ) => physics.raycast( o, d, max, { excludeBody } )?.distance ?? null } ) );
director.add( new FirstPersonCamera( { eye: () => first.eyePosition, look: input } ) );
director.setMode( 'thirdPerson', 0 );            // second arg = blend seconds (GSAP)
director.shake.add( 0.4 ); director.kickFov( 8 );
await director.playPath( [ { position, lookAt, duration: 2, ease: 'sine.inOut', fov: 55 }, … ], { returnTransition: 0.8 } );
```

* ThirdPersonCamera position = `target + (sin yaw·cos pitch, sin pitch, cos yaw·cos pitch)·distance`;
  positive pitch puts the camera above the target. Set `yaw`/`pitch` after `setMode` to choose the
  starting view. Wall collision pulls the camera in.
* FirstPersonCamera has head bob and landing dip (`addDip`). OrbitCamera wraps three's OrbitControls;
  FixedCamera is a static shot.

### Lighting — `@gtk/lighting`

```ts
const rig = await game.addSystem( new LightingRig( { preset: 'day', shadows: 'medium', followTarget: player } ) );
await game.addSystem( new DayNightCycle( rig, { dayLength: 360, startHour: 15 } ) );
rig.setShadowQuality( 'high' ); rig.setPreset( 'sunset' ); rig.setSunPosition( 30, 200 );
```

Sun (directional, shadow camera follows `followTarget`), hemisphere light, fog, PMREM sky environment,
ACES tone mapping. Presets: day, sunset, night, overcast, indoor. Shadow quality: off/low/medium/high/ultra
(PCF shadow maps).

### Effects — `@gtk/effects`

```ts
const particles = await game.addSystem( new ParticleSystem() );
const fire = particles.create( 'fire' ); fire.origin.copy( pos );             // continuous emitter
particles.burst( 'sparks', hitPoint, 30 );                                     // pooled one-shot
particles.density = 0.5;                                                       // quality scaling
await game.addSystem( new ShaderClock() );                                     // drives time uniforms
const water = new Mesh( geo, createWaterMaterial( { color: 0x2a7fb8 } ) );
addWindSway( treeMaterial, { strength: 0.18, height: 5 } );                    // height = model height in m
await game.addSystem( new PostProcessing( { bloom: { strength: 0.45 }, vignette: true } ) );
```

Presets: fire, smoke, sparks, magic, explosion, dust, rain, snow, heal. Shaders: water, force field,
wind sway, dissolve, rim light (the last two are not covered by tests). Post-processing uses three's
EffectComposer (bloom, vignette, optional SMAA); `setEnabled( false )` falls back to direct rendering.

### World generation — `@gtk/world`

```ts
const rng = new SeededRandom( 'seed' );          // deterministic: range, int, chance, pick, weighted, shuffle, fork
const terrain = new Terrain( { size: 180, segments: 144, seed: 'x', heightScale: 24, island: true,
	flatten: [ { x: 0, z: 0, radius: 18, height: 3 } ] } );      // terrain.mesh, getHeightAt, getNormalAt, getSlopeAt
const points = scatterPoints( { size: 170, minDistance: 4, seed: 'trees', heightAt: ( x, z ) => terrain.getHeightAt( x, z ),
	maxSlope: 0.6, minHeight: 1, exclude: [ { x: 0, z: 0, radius: 20 } ] } );
const trees = createInstances( geometry, material, points, { seed: 1, scale: [ 0.8, 1.3 ] } );
const dungeon = new Dungeon( { width: 48, height: 48, seed: 3 } ); buildDungeonMesh( dungeon );
new ChunkManager( { chunkSize: 64, viewDistance: 3, load: ( cx, cz ) => makeChunk( cx, cz ), unload: ( c ) => c.dispose() } ).update( x, z );
```

Noise (seeded simplex/fbm), poisson disk sampling, terrain with color bands and vertex colors.
Dungeon rooms are guaranteed connected (tested over 25 seeds). `ChunkManager` and `buildDungeonMesh`
are implemented but not exercised by tests or the demo.

### Navigation — `@gtk/navigation` (Recast/Detour)

```ts
const nav = await game.addSystem( await NavigationSystem.create() );
nav.build( walkableMeshes, { cellSize: 0.35, cellHeight: 0.2, agentRadius: 0.45, agentHeight: 1.8, agentMaxClimb: 0.45, agentMaxSlope: 40 } );
nav.findPath( a, b ); nav.closestPoint( p ); nav.randomPoint( around, 10 ); nav.isReachable( a, b );
const data = nav.export(); nav.load( data );          // bake offline, ship the binary
nav.setDebug( true );
```

* Queries use `nav.queryHalfExtents` (default 2,4,2 m) — raise it if points are far above/below the mesh.
* `randomPoint` guarantees the result is within `radius` (Detour alone does not).
* Tile cache obstacles (`addBoxObstacle`, `addCylinderObstacle`) and crowds (`createCrowd`, `addAgent`) are
  available. Baking the 180 m demo island takes ~3 s in headless Chromium; export/load to avoid it at runtime.

### AI — `@gtk/ai` (Yuka)

```ts
const ai = await game.addSystem( new AIManager() );
const guard = ai.add( new NPC( { object: model, position, maxSpeed: 3, viewDistance: 15,
	groundHeight: terrain.getHeightAt, pathfinder: ( a, b ) => nav.findPath( a, b ),
	lineOfSight: ( a, b ) => ! physics.raycast( a, b.clone().sub( a ).normalize(), a.distanceTo( b ), { excludeBody } ) } ) );
guard.target = playerObject;
createGuardBrain( guard, { waypoints, randomPoint: ( p ) => nav.randomPoint( p, 12 ), onAttack: () => player.health.damage( 10 ) } );
createCritterBrain( critter );   // wander + flee
```

NPC = Yuka `Vehicle` with path following, seek/flee/wander, vision cone + line of sight (`canSee`),
and a state machine. States: Idle, Patrol, Chase, Attack, Search, Flee, Wander — extend `NPCState` for
your own. `npc.brain.currentState` / `npc.canSeeTarget` are useful for animation and debugging.

### Animation — `@gtk/animation`

```ts
const animation = await game.addSystem( new AnimationSystem() );
const animator = new CharacterAnimator( model, gltf.animations, { aliases: { idle: 'Idle', walk: 'Walking', run: 'Running' } } );
animator.setLocomotion( { idle: 'idle', walk: 'walk', run: 'run', walkAt: 0.5 } );
animation.add( animator );
animator.setSpeed( controller.speedRatio );                 // blends idle/walk/run
animator.play( 'punch', { loop: false, fade: 0.1 } );      // one-shot override, returns to locomotion
animator.attachToBone( 'HandR', sword );
floatBob( pickup ); spin( coin ); await popIn( obj ); flashEmissive( mat ); // GSAP helpers
```

### Audio — `@gtk/audio` (Howler)

```ts
const audio = await game.addSystem( new AudioManager() );
await audio.loadAll( { step: { src: [ 'sfx/step.webm', 'sfx/step.mp3' ], bus: 'sfx' }, theme: { src: 'music/theme.mp3', bus: 'music', loop: true } } );
audio.play( 'step', { position: worldPos, rateJitter: 0.1 } );   // 3D when position is given
audio.playMusic( 'theme', 2 ); audio.setBusVolume( 'music', 0.4 );
```

Buses: master, music, sfx, ui, ambient, voice. The listener follows the camera. Audio unlocks on the
first user gesture (browser policy). `SfxSynth` (`synthDataURI( SfxPresets.jump )`, `synthAmbientLoop`)
generates placeholder WAV sounds in code, so prototypes need no audio files.

### Gameplay — `@gtk/gameplay`

```ts
const items = new ItemRegistry().register( { id: 'potion', name: 'Potion', icon: '🧪', maxStack: 5, data: { heal: 40 } } );
const inventory = new Inventory( items, { slots: 16, maxWeight: 50 } );
inventory.add( 'potion', 3 ); inventory.remove( 'potion' ); inventory.move( 0, 5 ); inventory.split( 0 ); inventory.sort();
const equipment = new Equipment( items ); equipment.equipFrom( inventory, 2 );
const interaction = await game.addSystem( new InteractionSystem( { origin: () => eye, mode: 'look', facing: () => dir, pressed: () => input.wasPressed( 'interact' ) } ) );
interaction.add( { object: chest, prompt: 'Open chest', range: 2.5, onInteract: () => … } );
interaction.events.on( 'focus', ( it ) => ui.hud.setPrompt( it ? interaction.promptText( it ) : null, input.labelFor( 'interact' ) ) );
const hp = new Health( 100, { invulnerability: 0.5, regenRate: 4, regenDelay: 5 } );  // call hp.update( dt )
```

`interaction.mode` can be switched at runtime ('look' for first person, 'nearest' for third person).

### UI — `@gtk/ui`

```ts
const ui = await game.addSystem( new UIManager( { input } ) );
ui.push( new MenuScreen( 'Title', [ { label: 'Play', primary: true, action: play }, { label: 'Quit', danger: true, action } ], { subtitle, canGoBack: false } ) );
ui.pop(); ui.replace( screen ); ui.clear(); ui.toast( 'Saved', 'success' );
await ConfirmDialog.ask( ui, 'Quit?', 'Progress will be lost.', { confirm: 'Quit', danger: true } );
const settings = new Settings( 'my-game:settings', { volume: 0.8, invertY: false, quality: 'high' } );
settings.bind( 'volume', ( v ) => audio.setBusVolume( 'master', v ) );
ui.push( new SettingsScreen( settings, [ { type: 'slider', key: 'volume', label: 'Volume', min: 0, max: 1, step: 0.05 } ] ) );
ui.hud.addBar( 'hp', 'HP' ); ui.hud.setBar( 'hp', 0.7 ); ui.hud.setHotbar( … ); ui.hud.minimap.draw( center, yaw, markers );
```

* DOM-based screens with GSAP transitions, keyboard/gamepad navigation (elements with `data-nav`),
  focus saved/restored across push/pop, and gameplay input captured while a screen is open.
  Screens with `pauseGame = true` (default) pause the game.
* Also: `LoadingScreen( title, tips ).setProgress( ratio, text )`, `InventoryScreen`, `HUD` (bars,
  crosshair, interaction prompt, toasts, hotbar, minimap, debug line). Subclass `Screen` and use `h()`
  for custom screens (see `ControlsScreen` in `games/demo/main.ts`). Theme via `injectStyles( theme )`.
* `Settings` persists to localStorage (`null` key = memory only) and infers widened types from defaults.

### Save / load — `@gtk/save`

```ts
const saves = new SaveManager( { gameId: 'my-game', version: 2, migrations: { 1: ( d ) => ( { ...d, … } ) } } );
saves.register( 'player', { save: () => ( { pos: p.toArray() } ), load: ( d ) => … } );
await saves.save( 'slot1', { level: 3 } ); await saves.load( 'slot1' ); await saves.list();
saves.startAutosave( 120 ); await saves.download( 'slot1' ); await saves.importSlot( 'slot2', json );
```

Envelope with version, timestamp, metadata and checksum; corrupted saves are rejected; migrations run in
order; saves from newer versions are refused. Backends: IndexedDB (default, falls back to localStorage),
localStorage, memory. Only the memory backend is exercised by automated tests.

### Performance — `@gtk/perf`

```ts
const quality = detectQuality();                  // 'low' | 'medium' | 'high' | 'ultra'
const preset = QUALITY_PRESETS[ quality ];        // pixelRatio, shadows, postProcessing, bloom, particle/detail density, drawDistance, antialias
const perf = await game.addSystem( new PerformanceMonitor( { overlay: false, adaptiveResolution: { targetFps: 55, minScale: 0.6 } } ) );
perf.stats; perf.visible = true;
const pool = new ObjectPool( () => new Mesh( g, m ), ( o ) => o.visible = false, { prewarm: 20 } );
mergeStaticMeshes( group ); freezeStatic( group ); createLOD( [ [ hi, 0 ], [ lo, 40 ] ] ); enableShadows( obj );
```

Adaptive resolution and the quality preset's `pixelRatio` both call `game.setPixelRatioScale`; use one
or the other (the demo only applies the preset when adaptive resolution is off). Use `createInstances`
for repeated props. Avoid per-frame allocations in hot paths (reuse module-level scratch vectors).

### Multiplayer — `@gtk/net` + `server/` (Colyseus)

```ts
const client = new NetworkClient( 20 );                         // state send rate (Hz)
await client.connect( { url: 'ws://localhost:2567', room: 'game', options: { name } } );
client.events.on( 'playerAdded', ( { sessionId, player, isLocal } ) => … );   // also playerChanged/Removed, itemAdded/Removed, message, left
client.sendState( { x, y, z, ry, anim } );                      // throttled; call every frame
client.send( 'pickup', { itemId } ); client.rtt;
const remotes = new RemoteEntities( { create: ( id, data ) => makeAvatar( data ), onAnimation: ( e, anim ) => … } );
remotes.upsert( id, player ); remotes.update();                 // ~100 ms interpolation buffer (SnapshotBuffer)
```

* `connect()` resolves after the first room state has arrived; events for players/items already in the
  room are delivered asynchronously after `connect()` resolves, so listeners attached right after
  `await connect()` still receive them.
* Server: `startServer( port, { items, respawnSeconds, seed } )` from `server/index.ts`. `GameRoom` is
  "authoritative-lite": clients report transforms, the server clamps speed (14 m/s) and validates
  pickups (3.5 m range), owns world items, relays chat, answers pings. Copy and extend it per game.
* Schema floats are float32: compare synced positions with a tolerance.
* See `games/demo/net.ts` for avatar creation, animation mapping and item sync.

## Making a new game — checklist

1. `npm run new-game -- name "Title"`; put static assets (glb, textures, audio) in `games/name/public/`
   and load them with relative URLs (`'models/x.glb'`). To host the build as a Claude artifact, inline
   models instead (see "Modularity and bundle size"), leave out the unused Draco/KTX2 decoder files and
   `.map` files, and expect no multiplayer (the artifact sandbox blocks WebSocket connections).
2. Create the `Game`, then add systems in any order (priorities decide execution order). Await the
   WASM systems behind a `LoadingScreen`.
3. Put game rules in one or more `System` objects (priority ≈ 700) rather than in `requestAnimationFrame`.
4. Gate gameplay input on `! ui.top` and handle `pause` → push a pause menu.
5. Register save sections and settings bindings.
6. Add `window.__game = { … }` hooks and a `state()` function if you want Playwright tests like
   `tests/e2e/run.mjs`, and support `?test` (memory save backend, `preserveDrawingBuffer`) and
   `?quality=low`.
7. `npm run typecheck && npm test`, `npm run game -- build name`, test the build in a real browser.

## Testing notes

* The e2e test needs Playwright, which is not a declared dependency: `npm i -D playwright && npx playwright install chromium`.
* Unit tests run Rapier and Recast WASM in Node and start a real Colyseus server on port 2599.
* The e2e test uses SwiftShader (software WebGL): ~10 fps in menus and ~2 fps in gameplay. Waits are
  expressed in *simulated* time (`game.loop.elapsed`) and rendered frames, not wall-clock time. Ports
  4174 (web) and 2568 (server) must be free.
* Expected flake sources: very slow machines (raise timeouts in `run.mjs`), ports in use.

## Known limitations / not done

* **WebGL only.** The toolkit uses `WebGLRenderer` and GLSL `onBeforeCompile` shader patches; it is not
  WebGPU/TSL-ready.
* **Multiplayer is not server-authoritative physics**: clients simulate themselves and the server
  validates (speed clamp, pickup range). No client-side prediction/reconciliation, no lag compensation,
  no interest management, no reconnection handling, no matchmaking beyond Colyseus `joinOrCreate`.
* `npm audit` reports advisories only in the server-side Colyseus dev dependency chain (elliptic,
  semver ReDoS, uuid via @colyseus/core); none are in the client bundles. Review before deploying a server.
* Rapier compat inlines its WASM (~1.7 MB gzip); the non-compat build would need extra WASM hosting setup.
* Navmesh baking is synchronous on the main thread (~3 s for the demo island) — bake offline with
  `export()`/`load()` for large levels.
* Audio was verified to load and play without errors, not listened to; real gamepads, rumble and real
  touch devices were only tested with mocks/emulation.
* Implemented but not covered by automated tests: `ChunkManager`, `OrbitCamera`, `FixedCamera`,
  `buildDungeonMesh`, `addDissolve`, `addRimLight`, `IndexedDBBackend`, `LocalStorageBackend`,
  `mergeStaticMeshes`, `createLOD`, `captureNextBinding`, SMAA, crowds and tile-cache obstacles.
* Taps of the same key within a single rendered frame count once.
