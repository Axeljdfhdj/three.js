import {
	BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion, SphereGeometry, Vector3
} from 'three';
import { Random } from '../core/math.js';
import { HAIR_COLORS, SKIN_TONES } from '../sim/Teams.js';

const SKIN = 0, SHIRT = 1, TROUSERS = 2, HAIR = 3;

/** Poses share topology, so the shader can morph between sitting, standing and cheering. */
const POSES = {
	sit: { hip: 0.46, lean: 0.04, knee: [ 0.13, 0.48, 0.42 ], foot: [ 0.13, 0.05, 0.4 ], hand: [ 0.13, 0.56, 0.36 ], elbow: [ 0.29, 0.66, 0.08 ] },
	stand: { hip: 0.9, lean: 0.02, knee: [ 0.12, 0.48, 0.05 ], foot: [ 0.13, 0.05, 0.02 ], hand: [ 0.12, 1.18, 0.34 ], elbow: [ 0.3, 1.1, 0.1 ] },
	cheer: { hip: 0.94, lean: - 0.02, knee: [ 0.14, 0.5, 0.04 ], foot: [ 0.16, 0.05, 0 ], hand: [ 0.34, 1.98, 0.1 ], elbow: [ 0.32, 1.56, 0.02 ] }
};

function limb( a, b, r0, r1, sides ) {

	const from = new Vector3( ...a ), to = new Vector3( ...b ), d = to.clone().sub( from ), len = d.length();
	const g = new CylinderGeometry( r1, r0, len, sides, 1, true );
	g.applyQuaternion( new Quaternion().setFromUnitVectors( new Vector3( 0, 1, 0 ), d.normalize() ) );
	g.translate( ( a[ 0 ] + b[ 0 ] ) / 2, ( a[ 1 ] + b[ 1 ] ) / 2, ( a[ 2 ] + b[ 2 ] ) / 2 );
	return g;

}

function build( pose, detail ) {

	const parts = [], sides = detail ? 5 : 3;
	const add = ( g, part ) => parts.push( { g: g.index ? g.toNonIndexed() : g, part } );
	const y = pose.hip, z = pose.lean;

	const torso = new BoxGeometry( 0.4, 0.52, 0.23, 1, detail ? 2 : 1, 1 );
	const p = torso.attributes.position;
	for ( let i = 0; i < p.count; i ++ ) {

		const k = p.getY( i ) / 0.52 + 0.5; // narrower waist, sloping shoulders
		p.setX( i, p.getX( i ) * ( k > 0.9 ? 0.94 : 0.78 + 0.26 * k ) );

	}

	torso.translate( 0, y + 0.3, z );
	add( torso, SHIRT );
	add( ( detail ? new SphereGeometry( 0.115, 7, 6 ) : new IcosahedronGeometry( 0.115, 0 ) ).scale( 0.9, 1.12, 1 ).translate( 0, y + 0.76, z + 0.03 ), SKIN );
	add( ( detail ? new SphereGeometry( 0.128, 7, 4, 0, Math.PI * 2, 0, Math.PI * 0.62 ) : new IcosahedronGeometry( 0.125, 0 ) ).scale( 0.94, 1.02, 1 ).translate( 0, y + 0.8, z - 0.012 ), HAIR );
	if ( detail ) add( limb( [ 0, y + 0.52, z ], [ 0, y + 0.68, z + 0.01 ], 0.055, 0.05, 5 ), SKIN );

	for ( const s of [ - 1, 1 ] ) {

		const m = v => [ v[ 0 ] * s, v[ 1 ], v[ 2 ] ];
		add( limb( [ s * 0.21, y + 0.5, z ], m( pose.elbow ), 0.058, 0.05, sides ), SHIRT );
		add( limb( m( pose.elbow ), m( pose.hand ), 0.043, 0.035, sides ), SKIN );
		add( limb( [ s * 0.1, y + 0.05, z ], m( pose.knee ), 0.085, 0.068, sides ), TROUSERS );
		add( limb( m( pose.knee ), m( pose.foot ), 0.06, 0.045, sides ), TROUSERS );

	}

	return parts;

}

function personGeometry( detail ) {

	const sit = build( POSES.sit, detail ), stand = build( POSES.stand, detail ), cheer = build( POSES.cheer, detail );
	const count = sit.reduce( ( n, q ) => n + q.g.attributes.position.count, 0 );
	const position = new Float32Array( count * 3 ), normal = new Float32Array( count * 3 );
	const a = new Float32Array( count * 3 ), b = new Float32Array( count * 3 ), part = new Float32Array( count );
	let o = 0;

	sit.forEach( ( q, i ) => {

		const n = q.g.attributes.position.count;
		q.g.computeVertexNormals();
		position.set( q.g.attributes.position.array, o * 3 );
		normal.set( q.g.attributes.normal.array, o * 3 );
		a.set( stand[ i ].g.attributes.position.array, o * 3 );
		b.set( cheer[ i ].g.attributes.position.array, o * 3 );
		part.fill( q.part, o, o + n );
		o += n;

	} );

	const g = new BufferGeometry();
	g.setAttribute( 'position', new BufferAttribute( position, 3 ) );
	g.setAttribute( 'normal', new BufferAttribute( normal, 3 ) );
	g.setAttribute( 'aStand', new BufferAttribute( a, 3 ) );
	g.setAttribute( 'aCheer', new BufferAttribute( b, 3 ) );
	g.setAttribute( 'aPart', new BufferAttribute( part, 1 ) );
	return g;

}

/** Instanced spectators, animated entirely on the GPU. */
export class Crowd {

	/**
	 * @param {Object} parent - Scene or group.
	 * @param {Array<Object>} seats - { x, y, z, yaw, stand } per person.
	 * @param {Object} options - { colors, detail, seed }
	 */
	constructor( parent, seats, { colors, detail = true, seed = 3, brightness = 1 } ) {

		const rng = new Random( seed );
		const n = seats.length;
		this.uniforms = { uTime: { value: 0 }, uExcite: { value: 0 }, uWave: { value: 0 } };
		const geometry = personGeometry( detail );
		const shirt = new Float32Array( n * 3 ), tone = new Float32Array( n * 3 ), hair = new Float32Array( n * 3 ), traits = new Float32Array( n * 4 );
		const c = new Color();
		const casual = [ '#30363d', '#515a63', '#8c8f8c', '#d8d3c7', '#3b4a57', '#6b4b3a', '#20262b', '#95876f', '#574a63' ];
		const material = new MeshLambertMaterial();
		this.mesh = new InstancedMesh( geometry, material, n );
		const m = new Matrix4(), q = new Quaternion(), up = new Vector3( 0, 1, 0 ), p = new Vector3(), s = new Vector3();

		seats.forEach( ( seat, i ) => {

			const k = rng.range( 0.92, 1.06 );
			m.compose( p.set( seat.x, seat.y, seat.z ), q.setFromAxisAngle( up, seat.yaw + rng.gauss() * 0.12 ), s.set( k * rng.range( 0.94, 1.1 ), k, k ) );
			this.mesh.setMatrixAt( i, m );
			c.set( seat.color || ( rng.chance( 0.42 ) ? rng.pick( colors ) : rng.pick( casual ) ) ).multiplyScalar( brightness ).toArray( shirt, i * 3 );
			c.set( rng.pick( SKIN_TONES ) ).multiplyScalar( brightness ).toArray( tone, i * 3 );
			c.set( rng.pick( HAIR_COLORS.slice( 0, 6 ) ) ).multiplyScalar( brightness ).toArray( hair, i * 3 );
			traits[ i * 4 ] = rng.next(); // phase
			traits[ i * 4 + 1 ] = rng.next(); // how easily they get up
			traits[ i * 4 + 2 ] = seat.stand ? 1 : 0;
			traits[ i * 4 + 3 ] = rng.range( 0.75, 1.3 ); // tempo

		} );

		geometry.setAttribute( 'iShirt', new InstancedBufferAttribute( shirt, 3 ) );
		geometry.setAttribute( 'iSkin', new InstancedBufferAttribute( tone, 3 ) );
		geometry.setAttribute( 'iHair', new InstancedBufferAttribute( hair, 3 ) );
		geometry.setAttribute( 'iTraits', new InstancedBufferAttribute( traits, 4 ) );

		material.onBeforeCompile = shader => {

			Object.assign( shader.uniforms, this.uniforms );
			shader.vertexShader = shader.vertexShader
				.replace( '#include <common>', /* glsl */`#include <common>
					attribute vec3 aStand; attribute vec3 aCheer; attribute float aPart;
					attribute vec3 iShirt; attribute vec3 iSkin; attribute vec3 iHair; attribute vec4 iTraits;
					uniform float uTime; uniform float uExcite;
					varying vec3 vPerson;` )
				.replace( '#include <begin_vertex>', /* glsl */`
					float t = uTime * iTraits.w + iTraits.x * 31.0;
					float up = max( iTraits.z, smoothstep( iTraits.y - 0.12, iTraits.y + 0.12, uExcite * 1.35 - 0.2 ) );
					float cheer = smoothstep( iTraits.y, iTraits.y + 0.25, uExcite * 1.5 - 0.35 ) * ( 0.55 + 0.45 * sin( t * 9.0 ) );
					vec3 transformed = mix( mix( position, aStand, up ), aCheer, cheer );
					transformed.y += up * cheer * 0.09 * abs( sin( t * 8.0 ) );
					float h = smoothstep( 0.45, 1.3, transformed.y );
					transformed.x += h * 0.035 * sin( t * 1.1 );
					transformed.z += h * ( 0.03 * sin( t * 0.7 + 2.0 ) + 0.05 * sin( t * 0.23 ) );
					vPerson = aPart < 0.5 ? iSkin : aPart < 1.5 ? iShirt : aPart < 2.5 ? mix( iShirt * 0.22, vec3( 0.03, 0.036, 0.045 ), 0.7 ) : iHair;` );
			shader.fragmentShader = shader.fragmentShader
				.replace( '#include <common>', '#include <common>\nvarying vec3 vPerson;' )
				.replace( '#include <color_fragment>', 'diffuseColor.rgb *= vPerson;' );

		};

		material.customProgramCacheKey = () => 'crowd';
		this.mesh.frustumCulled = false;
		this.mesh.receiveShadow = false;
		parent.add( this.mesh );

	}

	update( time, excitement ) {

		this.uniforms.uTime.value = time;
		this.uniforms.uExcite.value = excitement;

	}

	dispose() {

		this.mesh.geometry.dispose();
		this.mesh.material.dispose();
		this.mesh.dispose();
		this.mesh.removeFromParent();

	}

}
