import { clamp, clamp01, lerp } from '../core/math.js';

// Nine visible attributes ( 25 - 99 ). Everything the simulation uses is derived
// from these plus the body, so a build's strengths and weaknesses are physical.

export const ATTRIBUTES = [ 'shooting', 'finishing', 'speed', 'strength', 'vertical', 'defense', 'passing', 'rebounding', 'handling' ];

export const ATTRIBUTE_LABELS = {
	shooting: 'Shooting',
	finishing: 'Finishing',
	speed: 'Speed',
	strength: 'Strength',
	vertical: 'Vertical',
	defense: 'Defense',
	passing: 'Passing',
	rebounding: 'Rebounding',
	handling: 'Ball handling'
};

export const POSITIONS = [ 'PG', 'SG', 'SF', 'PF', 'C' ];
export const POSITION_NAMES = { PG: 'Point guard', SG: 'Shooting guard', SF: 'Small forward', PF: 'Power forward', C: 'Center' };

export const BODY_TYPES = {
	slim: { label: 'Slim', mass: - 8, power: - 1 },
	athletic: { label: 'Athletic', mass: 0, power: 0 },
	power: { label: 'Power', mass: 13, power: 1 }
};

/** Height limits per position, in metres. */
export const HEIGHT_RANGE = {
	PG: [ 1.73, 1.98 ],
	SG: [ 1.83, 2.03 ],
	SF: [ 1.93, 2.11 ],
	PF: [ 1.98, 2.16 ],
	C: [ 2.03, 2.24 ]
};

const POSITION_BIAS = {
	PG: { passing: 6, handling: 6, rebounding: - 6, strength: - 4 },
	SG: { shooting: 6, handling: 2, rebounding: - 4 },
	SF: { defense: 4, finishing: 3 },
	PF: { rebounding: 4, strength: 4, handling: - 4 },
	C: { rebounding: 6, strength: 6, defense: 2, handling: - 8, passing: - 3 }
};

const POSITION_WEIGHTS = {
	PG: { shooting: 1.3, finishing: 0.8, speed: 1.3, strength: 0.4, vertical: 0.6, defense: 1, passing: 1.5, rebounding: 0.4, handling: 1.6 },
	SG: { shooting: 1.8, finishing: 1, speed: 1.2, strength: 0.5, vertical: 0.8, defense: 1, passing: 0.9, rebounding: 0.5, handling: 1.2 },
	SF: { shooting: 1.3, finishing: 1.2, speed: 1, strength: 0.8, vertical: 1, defense: 1.3, passing: 0.8, rebounding: 0.9, handling: 0.9 },
	PF: { shooting: 0.9, finishing: 1.3, speed: 0.7, strength: 1.3, vertical: 1.1, defense: 1.3, passing: 0.6, rebounding: 1.5, handling: 0.5 },
	C: { shooting: 0.5, finishing: 1.4, speed: 0.6, strength: 1.6, vertical: 1.1, defense: 1.5, passing: 0.6, rebounding: 1.7, handling: 0.3 }
};

/** Highest value each attribute can reach for a body. */
export function attributeCaps( build ) {

	const h = clamp01( ( build.height - 1.73 ) / 0.51 );
	const w = clamp( ( build.wingspan / build.height - 1.0 ) / 0.1, - 0.3, 1.2 ); // 0 = even, 1 = +10%
	const b = BODY_TYPES[ build.body ].power;
	const bias = POSITION_BIAS[ build.position ];

	const caps = {
		shooting: 99 - 20 * Math.max( 0, h - 0.35 ) * 1.6 - 7 * Math.max( 0, w ),
		finishing: 80 + 14 * h + 4 * w + 3 * b,
		speed: 99 - 38 * h - 6 * Math.max( 0, b ) + 2 * Math.max( 0, - b ),
		strength: 52 + 38 * h + 10 * b,
		vertical: 97 - 18 * h - 5 * Math.max( 0, b ) + 2 * Math.max( 0, - b ),
		defense: 80 + 8 * h + 9 * w,
		passing: 97 - 24 * h + 2 * w,
		rebounding: 50 + 38 * h + 8 * w + 3 * b,
		handling: 99 - 44 * h - 5 * Math.max( 0, b ) - 3 * w
	};

	for ( const a of ATTRIBUTES ) caps[ a ] = Math.round( clamp( caps[ a ] + ( bias[ a ] || 0 ), 40, 99 ) );
	return caps;

}

/** Starting attributes for a build at an overall development level ( 0 - 1 ). */
export function startingAttributes( build, level = 0.2 ) {

	const caps = attributeCaps( build );
	const weights = POSITION_WEIGHTS[ build.position ];
	const attrs = {};

	for ( const a of ATTRIBUTES ) {

		const focus = clamp( weights[ a ] - 1, - 0.7, 0.8 ) * 0.1;
		attrs[ a ] = Math.round( lerp( 38, caps[ a ], clamp01( level + focus ) ) );

	}

	return attrs;

}

export function overall( attrs, position ) {

	const weights = POSITION_WEIGHTS[ position ];
	let sum = 0, total = 0;

	for ( const a of ATTRIBUTES ) {

		sum += attrs[ a ] * weights[ a ];
		total += weights[ a ];

	}

	return Math.round( sum / total );

}

/** Skill points needed to raise an attribute by one. */
export function upgradeCost( value ) {

	if ( value < 60 ) return 1;
	if ( value < 72 ) return 2;
	if ( value < 82 ) return 3;
	if ( value < 90 ) return 5;
	return 8;

}

/** Attribute on a 0 - 1 scale. */
export function rating( value ) {

	return clamp01( ( value - 25 ) / 74 );

}

/** Physical limits used by movement, jumping, contact and reach. */
export function deriveBody( profile ) {

	const a = profile.attrs;
	const speed = rating( a.speed ), strength = rating( a.strength ), vertical = rating( a.vertical );
	const body = BODY_TYPES[ profile.body ];
	const mass = 72 + ( profile.height - 1.75 ) * 92 + body.mass;

	return {
		mass,
		radius: 0.29 + body.power * 0.025 + ( profile.height - 1.9 ) * 0.09,
		strength,
		reach: profile.height * 0.815 + profile.wingspan * 0.49,
		armReach: profile.wingspan * 0.5 - 0.12,
		sprint: 5.7 + 2.3 * speed,
		jog: 3.9 + 0.9 * speed,
		accel: 8.5 + 7 * speed - Math.max( 0, mass - 95 ) * 0.03,
		brake: 14 + 5 * speed,
		turn: 9 + 5 * speed,
		slide: 2.9 + 1.0 * speed + 1.1 * rating( a.defense ),
		jump: 0.4 + 0.62 * vertical,
		stamina: 0.85 + 0.3 * speed - body.power * 0.06
	};

}
