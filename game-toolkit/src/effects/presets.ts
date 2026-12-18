import { Vector3 } from 'three';
import type { EmitterConfig } from './ParticleEmitter.ts';

/** Ready-made particle looks. Spread and override: `{ ...ParticlePresets.fire, rate: 80 }`. */
export const ParticlePresets = {
	fire: { maxParticles: 300, rate: 70, lifetime: [ 0.5, 1.0 ], speed: [ 0.6, 1.6 ], spread: 0.3, shape: { type: 'disc', radius: 0.35 }, gravity: new Vector3( 0, 1.5, 0 ), sizeStart: [ 0.6, 1.0 ], sizeEnd: 0.1, colorStart: 0xffb347, colorEnd: 0xff2a00, additive: true, turbulence: 1.5, fadeIn: 0.15 },
	smoke: { maxParticles: 200, rate: 14, lifetime: [ 2.5, 4 ], speed: [ 0.4, 0.9 ], spread: 0.35, shape: { type: 'disc', radius: 0.3 }, gravity: new Vector3( 0.2, 0.4, 0 ), drag: 0.3, sizeStart: [ 0.6, 1.0 ], sizeEnd: 2.6, colorStart: 0x555555, colorEnd: 0x999999, opacity: 0.35, turbulence: 0.6, fadeIn: 0.2 },
	sparks: { maxParticles: 200, rate: 0, lifetime: [ 0.3, 0.8 ], speed: [ 3, 7 ], spread: Math.PI, gravity: new Vector3( 0, - 9.8, 0 ), drag: 0.6, sizeStart: [ 0.12, 0.22 ], sizeEnd: 0.02, colorStart: 0xffffaa, colorEnd: 0xff7700, additive: true, fadeIn: 0.0 },
	magic: { maxParticles: 300, rate: 40, lifetime: [ 1, 2 ], speed: [ 0.2, 0.6 ], spread: Math.PI, shape: { type: 'sphere', radius: 0.6 }, gravity: new Vector3( 0, 0.5, 0 ), sizeStart: [ 0.15, 0.35 ], sizeEnd: 0.0, colorStart: 0x9fd8ff, colorEnd: 0xb36bff, additive: true, turbulence: 2 },
	explosion: { maxParticles: 400, rate: 0, lifetime: [ 0.4, 1.1 ], speed: [ 4, 10 ], spread: Math.PI, drag: 2.5, gravity: new Vector3( 0, 1, 0 ), sizeStart: [ 1.0, 2.0 ], sizeEnd: 0.2, colorStart: 0xfff0a0, colorEnd: 0xff3000, additive: true, fadeIn: 0 },
	dust: { maxParticles: 300, rate: 25, lifetime: [ 4, 7 ], speed: [ 0.05, 0.2 ], spread: Math.PI, shape: { type: 'box', size: new Vector3( 30, 6, 30 ) }, sizeStart: [ 0.05, 0.12 ], sizeEnd: 0.05, colorStart: 0xfff3d6, colorEnd: 0xfff3d6, opacity: 0.6, turbulence: 0.3, fadeIn: 0.3 },
	rain: { maxParticles: 2000, rate: 900, lifetime: [ 0.6, 0.8 ], speed: [ 14, 18 ], direction: new Vector3( 0.05, - 1, 0 ), spread: 0.02, shape: { type: 'box', size: new Vector3( 40, 0, 40 ) }, sizeStart: 0.12, sizeEnd: 0.12, colorStart: 0xaaccff, colorEnd: 0xaaccff, opacity: 0.55, fadeIn: 0 },
	snow: { maxParticles: 1500, rate: 250, lifetime: [ 4, 6 ], speed: [ 0.6, 1.2 ], direction: new Vector3( 0, - 1, 0 ), spread: 0.4, shape: { type: 'box', size: new Vector3( 40, 0, 40 ) }, sizeStart: [ 0.12, 0.25 ], sizeEnd: 0.12, colorStart: 0xffffff, colorEnd: 0xffffff, opacity: 0.9, turbulence: 0.8, fadeIn: 0.05 },
	heal: { maxParticles: 120, rate: 0, lifetime: [ 0.8, 1.4 ], speed: [ 0.8, 1.6 ], spread: 0.25, shape: { type: 'disc', radius: 0.5 }, sizeStart: [ 0.2, 0.35 ], sizeEnd: 0, colorStart: 0x9dff9d, colorEnd: 0x2aff88, additive: true }
} satisfies Record<string, EmitterConfig>;

export type ParticlePresetName = keyof typeof ParticlePresets;
