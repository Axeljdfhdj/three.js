// World units are metres, seconds and kilograms. The court is centred on the
// origin: x runs hoop to hoop, z runs sideline to sideline and y is up.

export const DT = 1 / 60;
export const BALL_SUBSTEPS = 4;
export const GRAVITY = 9.81;

export const COURT = {
	halfLength: 14,
	halfWidth: 7.5,
	hoopX: 12.425,
	threeRadius: 6.75,
	cornerZ: 6.6,
	keyHalfWidth: 2.45,
	freeThrowX: 8.2,
	restricted: 1.25,
	centerRadius: 1.8
};

export const RIM = {
	y: 3.05,
	radius: 0.2345, // centre line of the steel, so the opening is 0.225
	tube: 0.0095,
	netDepth: 0.42
};

export const BOARD = {
	x: 12.8, // front face
	depth: 0.05,
	halfWidth: 0.9,
	bottom: 2.9,
	top: 3.95
};

export const BALL = {
	radius: 0.12,
	mass: 0.62,
	restitutionFloor: 0.8,
	restitutionBoard: 0.66,
	restitutionRim: 0.56,
	frictionFloor: 0.62,
	frictionBoard: 0.45,
	frictionRim: 0.4,
	drag: 0.0135, // quadratic drag per metre: 0.5 * rho * Cd * A / m
	magnus: 0.0048,
	maxSpeed: 24
};

/** Court-space hoop centre for a side ( +1 or -1 ). */
export function hoopPosition( side, out = {} ) {

	out.x = side * COURT.hoopX;
	out.y = RIM.y;
	out.z = 0;
	return out;

}

/** Distance along the floor from a point to the hoop on a side. */
export function hoopDistance( side, x, z ) {

	return Math.hypot( side * COURT.hoopX - x, z );

}

/** True when a floor position is behind the three-point line. */
export function isThree( side, x, z ) {

	const depth = side * x;
	if ( depth < 0 ) return true;
	if ( Math.abs( z ) >= COURT.cornerZ ) return true;
	return hoopDistance( side, x, z ) >= COURT.threeRadius;

}

/**
 * Converts attack-frame coordinates to the world. `u` is the distance out from
 * the hoop towards half court and `w` is the lateral offset.
 */
export function attackToWorld( side, u, w, out = {} ) {

	out.x = side * ( COURT.hoopX - u );
	out.z = side * w;
	return out;

}

export function worldToAttack( side, x, z, out = {} ) {

	out.u = COURT.hoopX - side * x;
	out.w = side * z;
	return out;

}
