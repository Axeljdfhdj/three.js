# Midnight Drive — asset and library licenses

## Assets: all original, generated in code

Midnight Drive ships **no third-party art, audio or font files**. Every asset is generated at runtime by
code written for this game, and is covered by the same license as the rest of this repository:

| Asset | Where it comes from |
| --- | --- |
| The 5 player cars (Kestrel GTi, Atlas Trail, Vandal SS, Raijin RS, Spectre V12) and the traffic cars | Original procedural models: extruded body profiles, cabins, glass, lights, wheels with 5 rim styles and an interior (`vehicles/carModel.ts`). The names are fictional. |
| City: buildings, windows, roads, highway, tunnel, bridges, mountain, trees, street furniture | Procedural geometry and shaders (`world/city.ts`, `world/materials.ts`). The building windows, asphalt puddles and neon sign atlas are drawn with shader math or on `<canvas>`. |
| Neon sign words ("CLUB", "RAMEN", "HOTEL"…) | Generic words in a system font, drawn on a canvas; not logos or real businesses. |
| Sky, stars, moon and night reflection environment | Shader and a generated PMREM scene (`createSkyDome`, `createNightEnvironment`). |
| Engine sound | Real-time Web Audio synthesis: oscillators and noise driven by RPM (`game/audio.ts`). |
| Sound effects and the synthwave music loop | Synthesized into WAV data URIs at startup (`sfxDefinitions`, `synthwaveLoop`, built on the toolkit's `SfxSynth`). |
| UI | HTML/CSS with system fonts (`Trebuchet MS`, `Segoe UI`, `system-ui`). No web fonts are loaded. |

## Libraries bundled in the build

| Library | Version | License |
| --- | --- | --- |
| three.js | 0.187.0 | MIT |
| @dimforge/rapier3d-compat (physics, WASM inlined) | 0.21.0 | Apache-2.0 |
| howler.js | 2.2.4 | MIT |
| GSAP | 3.15.1 | GSAP Standard "no charge" license (free for commercial and non-commercial use; <https://gsap.com/standard-license>) |

Vite (MIT), TypeScript (Apache-2.0), Vitest (MIT) and Playwright (Apache-2.0) are build and test tools only.
They are not part of the shipped game.
