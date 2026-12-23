import { clamp } from '../../core/math.js';

// Canonical skeleton: a two metre athlete in a T-pose, facing +z with the left
// side on +x. Every bone has an identity orientation in this pose, so a bone's
// world rotation is exactly the rotation away from the T-pose.

export const BONE = {
	hips: 0, spine: 1, chest: 2, neck: 3, head: 4,
	clavL: 5, armL: 6, foreL: 7, handL: 8, fingL: 9,
	clavR: 10, armR: 11, foreR: 12, handR: 13, fingR: 14,
	thighL: 15, shinL: 16, footL: 17, toeL: 18,
	thighR: 19, shinR: 20, footR: 21, toeR: 22
};

export const BONE_COUNT = 23;

const LEFT = {
	hips: [ 0, 1.04, 0 ],
	spine: [ 0, 1.15, - 0.005 ],
	chest: [ 0, 1.34, - 0.01 ],
	neck: [ 0, 1.665, - 0.018 ],
	head: [ 0, 1.765, - 0.002 ],
	clavL: [ 0.03, 1.6, - 0.012 ],
	armL: [ 0.195, 1.605, - 0.015 ],
	foreL: [ 0.5, 1.605, - 0.015 ],
	handL: [ 0.775, 1.605, - 0.015 ],
	fingL: [ 0.872, 1.602, - 0.01 ],
	thighL: [ 0.095, 1.0, 0 ],
	shinL: [ 0.1, 0.535, 0.008 ],
	footL: [ 0.1, 0.1, - 0.02 ],
	toeL: [ 0.108, 0.035, 0.13 ]
};

/** Canonical joint positions, indexed like BONE. */
export const JOINTS = ( () => {

	const out = [];
	for ( const [ name, p ] of Object.entries( LEFT ) ) {

		out[ BONE[ name ] ] = p;
		if ( name.endsWith( 'L' ) ) out[ BONE[ name.slice( 0, - 1 ) + 'R' ] ] = [ - p[ 0 ], p[ 1 ], p[ 2 ] ];

	}

	return out;

} )();

export const FINGERTIP = 0.985;
const NECK = 0.68; // the sculpt's neck is long, which keeps the jaw clear while meshing

/** Joint layout and girth for one player's height, wingspan and build. */
export function proportions( profile ) {

	const h = profile.height, s = h / 2;
	const headScale = Math.pow( s, 0.3 ) * 1.0;
	const u = ( h - headScale * 0.235 ) / ( 1.665 + 0.1 * NECK ); // everything below the chin
	const type = profile.body === 'power' ? 1.12 : profile.body === 'slim' ? 0.91 : 1;
	const muscle = profile.attrs ? 0.97 + clamp( ( profile.attrs.strength - 40 ) / 60, 0, 1 ) * 0.08 : 1;
	const girth = Math.pow( s, 0.6 ) * type * muscle;
	const width = Math.pow( s, 0.75 ) * ( 1 + ( type - 1 ) * 0.6 );
	const shoulder = 0.195 * width;
	const armScale = ( profile.wingspan / 2 - shoulder ) / ( FINGERTIP - 0.195 );
	const limb = 1 + ( girth / u - 1 ) * 0.9;

	const joints = JOINTS.map( ( j, i ) => {

		const p = [ j[ 0 ] * width, j[ 1 ] * u, j[ 2 ] * u ];

		if ( i >= BONE.armL && i <= BONE.fingL || i >= BONE.armR && i <= BONE.fingR ) {

			const sign = Math.sign( j[ 0 ] );
			p[ 0 ] = sign * ( shoulder + ( Math.abs( j[ 0 ] ) - 0.195 ) * armScale );

		}

		if ( i === BONE.head ) p[ 1 ] = ( 1.665 + 0.1 * NECK ) * u;
		return p;

	} );

	// Per bone scale in canonical axes: x, y, z.
	const scales = [];

	for ( let i = 0; i < BONE_COUNT; i ++ ) {

		if ( i === BONE.head ) scales[ i ] = [ headScale, headScale, headScale ];
		else if ( i === BONE.neck ) scales[ i ] = [ ( headScale + girth ) / 2, u * NECK, ( headScale + girth ) / 2 ];
		else if ( i <= BONE.chest || i === BONE.clavL || i === BONE.clavR ) scales[ i ] = [ width * lerpGirth( type, 0.75 ), u, girth ];
		else if ( i === BONE.armL || i === BONE.armR || i === BONE.foreL || i === BONE.foreR ) scales[ i ] = [ armScale, u * limb, u * limb ];
		else if ( i >= BONE.thighL ) {

			const foot = i === BONE.footL || i === BONE.toeL || i === BONE.footR || i === BONE.toeR;
			scales[ i ] = foot ? [ u * 1.02, u, u * 1.02 ] : [ u * limb, u, u * limb ];

		} else scales[ i ] = [ armScale * 1.04, armScale * 1.04, armScale * 1.04 ];

	}

	const L = BONE;
	const span = ( a, b ) => Math.hypot( joints[ a ][ 0 ] - joints[ b ][ 0 ], joints[ a ][ 1 ] - joints[ b ][ 1 ], joints[ a ][ 2 ] - joints[ b ][ 2 ] );

	return {
		height: h, unit: u, girth, width, joints, scales,
		upperArm: span( L.armL, L.foreL ), foreArm: span( L.foreL, L.handL ), palm: span( L.handL, L.fingL ), finger: ( FINGERTIP - 0.872 ) * armScale,
		thigh: span( L.thighL, L.shinL ), shin: span( L.shinL, L.footL ), ankle: joints[ L.footL ][ 1 ], foot: span( L.footL, L.toeL ),
		hipY: joints[ L.hips ][ 1 ], hipSide: joints[ L.thighL ][ 0 ], hipDrop: joints[ L.hips ][ 1 ] - joints[ L.thighL ][ 1 ],
		shoulder: joints[ L.armL ][ 0 ]
	};

}

function lerpGirth( type, k ) {

	return 1 + ( type - 1 ) * k;

}
