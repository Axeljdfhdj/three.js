/**
 * Vehicle definitions. All cars are fictional designs; the models are generated in
 * `carModel.ts` from the `body` parameters below (see LICENSES.md).
 */

export type Drive = 'FWD' | 'RWD' | 'AWD';
export type BodyStyle = 'hatch' | 'coupe' | 'muscle' | 'suv' | 'super';

export interface CarSpec {
	id: string;
	name: string;
	tagline: string;
	price: number;
	drive: Drive;
	/** kg */
	mass: number;
	body: {
		style: BodyStyle;
		length: number;
		width: number;
		height: number;
		wheelbase: number;
		track: number;
		wheelRadius: number;
		wheelWidth: number;
		/** Ground clearance of the body bottom. */
		clearance: number;
		spoiler: boolean;
	};
	engine: {
		idleRpm: number;
		redline: number;
		/** N·m at the peak of the torque curve. */
		torque: number;
		/** 0..1 of redline where torque peaks. */
		peakAt: number;
		cylinders: number;
		/** Engine sound character 0 (smooth) .. 1 (raw). */
		growl: number;
	};
	gears: number[];
	finalDrive: number;
	reverseRatio: number;
	/** Longitudinal tire friction (≈ μ). */
	grip: number;
	/** Lateral friction stiffness front / rear. */
	sideGrip: [ number, number ];
	suspension: { stiffness: number; compression: number; relaxation: number; travel: number; rest: number };
	/** Max steering angle (rad) at standstill. */
	steer: number;
	/** N of braking per wheel at full pedal. */
	brake: number;
	/** Rear lateral grip multiplier with the handbrake pulled (lower = looser). */
	handbrakeGrip: number;
	/** Drag coefficient × area (≈ CdA). */
	drag: number;
	/** Downforce coefficient (N per (m/s)²). */
	downforce: number;
	nitro: { boost: number; seconds: number };
	/** Height of the centre of mass above the wheel axles (m, lower = more stable). */
	comHeight: number;
	defaultPaint: number;
	stats: { speed: number; accel: number; handling: number; drift: number };
}

export const CARS: CarSpec[] = [
	{
		id: 'kestrel', name: 'Kestrel GTi', tagline: 'Nimble front-drive hatch. Forgiving and quick through traffic.', price: 0, drive: 'FWD', mass: 1120,
		body: { style: 'hatch', length: 3.95, width: 1.78, height: 1.42, wheelbase: 2.5, track: 1.52, wheelRadius: 0.31, wheelWidth: 0.21, clearance: 0.16, spoiler: false },
		engine: { idleRpm: 900, redline: 7200, torque: 250, peakAt: 0.62, cylinders: 4, growl: 0.35 },
		gears: [ 3.3, 2.05, 1.45, 1.12, 0.9, 0.76 ], finalDrive: 4.1, reverseRatio: 3.2,
		grip: 2.0, sideGrip: [ 1.0, 1.0 ], suspension: { stiffness: 34, compression: 4.0, relaxation: 5.0, travel: 0.22, rest: 0.34 },
		steer: 0.62, brake: 2600, handbrakeGrip: 0.42, drag: 0.36, downforce: 0.6, nitro: { boost: 0.55, seconds: 4 }, comHeight: 0.18,
		defaultPaint: 0x2fb7ff, stats: { speed: 0.48, accel: 0.5, handling: 0.82, drift: 0.45 }
	},
	{
		id: 'atlas', name: 'Atlas Trail', tagline: 'Heavy all-wheel-drive SUV. Shrugs off collisions.', price: 9000, drive: 'AWD', mass: 1950,
		body: { style: 'suv', length: 4.6, width: 1.95, height: 1.75, wheelbase: 2.8, track: 1.68, wheelRadius: 0.38, wheelWidth: 0.26, clearance: 0.26, spoiler: false },
		engine: { idleRpm: 750, redline: 6200, torque: 480, peakAt: 0.48, cylinders: 6, growl: 0.55 },
		gears: [ 3.6, 2.2, 1.5, 1.15, 0.92, 0.75 ], finalDrive: 3.7, reverseRatio: 3.4,
		grip: 2.0, sideGrip: [ 1.0, 1.0 ], suspension: { stiffness: 26, compression: 3.8, relaxation: 4.6, travel: 0.3, rest: 0.42 },
		steer: 0.56, brake: 4200, handbrakeGrip: 0.5, drag: 0.55, downforce: 0.4, nitro: { boost: 0.5, seconds: 4 }, comHeight: 0.3,
		defaultPaint: 0x3c4a3e, stats: { speed: 0.5, accel: 0.48, handling: 0.5, drift: 0.35 }
	},
	{
		id: 'vandal', name: 'Vandal SS', tagline: 'Big-torque rear-drive muscle. Loose tail, loud V8.', price: 14000, drive: 'RWD', mass: 1680,
		body: { style: 'muscle', length: 4.85, width: 1.95, height: 1.36, wheelbase: 2.9, track: 1.62, wheelRadius: 0.34, wheelWidth: 0.27, clearance: 0.14, spoiler: true },
		engine: { idleRpm: 700, redline: 6600, torque: 560, peakAt: 0.55, cylinders: 8, growl: 0.9 },
		gears: [ 2.9, 1.9, 1.35, 1.05, 0.84, 0.68 ], finalDrive: 3.55, reverseRatio: 2.9,
		grip: 2.0, sideGrip: [ 1.0, 0.92 ], suspension: { stiffness: 32, compression: 3.8, relaxation: 4.8, travel: 0.22, rest: 0.34 },
		steer: 0.55, brake: 3600, handbrakeGrip: 0.36, drag: 0.42, downforce: 0.8, nitro: { boost: 0.6, seconds: 4.5 }, comHeight: 0.2,
		defaultPaint: 0xd8262f, stats: { speed: 0.72, accel: 0.74, handling: 0.55, drift: 0.8 }
	},
	{
		id: 'raijin', name: 'Raijin RS', tagline: 'Balanced rear-drive coupe built for sideways.', price: 22000, drive: 'RWD', mass: 1290,
		body: { style: 'coupe', length: 4.45, width: 1.8, height: 1.3, wheelbase: 2.58, track: 1.55, wheelRadius: 0.33, wheelWidth: 0.24, clearance: 0.13, spoiler: true },
		engine: { idleRpm: 950, redline: 8200, torque: 380, peakAt: 0.7, cylinders: 6, growl: 0.5 },
		gears: [ 3.4, 2.15, 1.55, 1.2, 0.98, 0.82 ], finalDrive: 4.0, reverseRatio: 3.3,
		grip: 2.2, sideGrip: [ 1.05, 0.95 ], suspension: { stiffness: 40, compression: 4.4, relaxation: 5.4, travel: 0.18, rest: 0.32 },
		steer: 0.66, brake: 3300, handbrakeGrip: 0.34, drag: 0.34, downforce: 1.1, nitro: { boost: 0.6, seconds: 5 }, comHeight: 0.15,
		defaultPaint: 0xf4f4f6, stats: { speed: 0.78, accel: 0.78, handling: 0.86, drift: 0.95 }
	},
	{
		id: 'spectre', name: 'Spectre V12', tagline: 'All-wheel-drive hypercar. The fastest thing in the city.', price: 48000, drive: 'AWD', mass: 1480,
		body: { style: 'super', length: 4.6, width: 2.0, height: 1.15, wheelbase: 2.7, track: 1.7, wheelRadius: 0.35, wheelWidth: 0.3, clearance: 0.1, spoiler: true },
		engine: { idleRpm: 1000, redline: 8800, torque: 720, peakAt: 0.72, cylinders: 12, growl: 0.65 },
		gears: [ 3.1, 2.1, 1.6, 1.28, 1.05, 0.88, 0.74 ], finalDrive: 3.5, reverseRatio: 3.0,
		grip: 2.5, sideGrip: [ 1.1, 1.05 ], suspension: { stiffness: 46, compression: 4.8, relaxation: 5.8, travel: 0.15, rest: 0.3 },
		steer: 0.6, brake: 4600, handbrakeGrip: 0.4, drag: 0.3, downforce: 2.0, nitro: { boost: 0.7, seconds: 5 }, comHeight: 0.12,
		defaultPaint: 0xffb21a, stats: { speed: 1, accel: 1, handling: 0.95, drift: 0.7 }
	}
];

export const carById = ( id: string ): CarSpec => CARS.find( ( c ) => c.id === id ) ?? CARS[ 0 ];

// ------------------------------------------------------------------ upgrades

export type UpgradeKind = 'engine' | 'nitro' | 'tires' | 'suspension';

export const UPGRADES: { kind: UpgradeKind; name: string; describe: string; prices: number[] }[] = [
	{ kind: 'engine', name: 'Engine tune', describe: '+9% torque per level', prices: [ 2500, 5500, 10000 ] },
	{ kind: 'nitro', name: 'Nitro system', describe: '+30% capacity and +8% boost per level', prices: [ 1800, 4000, 7500 ] },
	{ kind: 'tires', name: 'Tires', describe: '+6% grip per level', prices: [ 1500, 3500, 6500 ] },
	{ kind: 'suspension', name: 'Suspension', describe: 'Stiffer springs, quicker steering', prices: [ 1500, 3200, 6000 ] }
];

export type UpgradeLevels = Record<UpgradeKind, number>;
export const noUpgrades = (): UpgradeLevels => ( { engine: 0, nitro: 0, tires: 0, suspension: 0 } );

export const PAINTS = [ 0x2fb7ff, 0xd8262f, 0xf4f4f6, 0x15161a, 0xffb21a, 0x7a3cff, 0x18d18a, 0xff4fa3, 0x3c4a3e, 0x9aa4b2, 0x0d2a6e, 0xff6a1a ];
export const RIMS = [ 0xc9ced6, 0x24262b, 0xd4a94a, 0xe8e8ea, 0xff4fa3, 0x2fb7ff ];
/** 0 = no underglow. */
export const GLOWS = [ 0, 0x2fe6ff, 0xff2fd0, 0x7a3cff, 0x39ff7a, 0xffb21a ];
