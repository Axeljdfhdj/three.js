import {
	AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial,
	PlaneGeometry, ShaderMaterial, Vector3
} from 'three';
import { Random } from '../core/math.js';

const RING_VERTEX = /* glsl */`
	varying vec2 vP;
	void main() {
		vP = position.xz;
		gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
	}`;

const RING_FRAGMENT = /* glsl */`
	uniform vec3 uColor; uniform float uArc; uniform float uAlpha; uniform float uStyle; uniform float uTime;
	varying vec2 vP;
	void main() {
		float r = length( vP ), w = fwidth( r );
		float a = 0.0;
		if ( uStyle < 0.5 ) {
			// Player marker: stamina drains around the ring
			float ring = smoothstep( 0.4 - w, 0.4 + w, r ) * ( 1.0 - smoothstep( 0.47 - w, 0.47 + w, r ) );
			float ang = atan( vP.x, vP.y ) / 6.2831853 + 0.5;
			a = ring * mix( 0.22, 1.0, step( ang, uArc ) );
			float nib = ( 1.0 - smoothstep( 0.0, 0.012, abs( vP.x ) - ( 0.62 - vP.y ) * 0.55 ) ) * step( 0.5, vP.y ) * step( vP.y, 0.62 );
			a = max( a, nib );
		} else if ( uStyle < 1.5 ) {
			// Pass target: thin dashes
			float ring = smoothstep( 0.42 - w, 0.42 + w, r ) * ( 1.0 - smoothstep( 0.46 - w, 0.46 + w, r ) );
			a = ring * step( 0.35, fract( atan( vP.x, vP.y ) * 1.9 + uTime ) ) * 0.8;
		} else {
			// Floor target
			float ring = smoothstep( 0.44 - w, 0.44 + w, r ) * ( 1.0 - smoothstep( 0.49 - w, 0.49 + w, r ) );
			float pulse = fract( uTime * 0.7 );
			float wave = smoothstep( 0.03, 0.0, abs( r - pulse * 0.45 ) ) * ( 1.0 - pulse );
			a = max( ring, wave * 0.7 ) + ( 1.0 - smoothstep( 0.0, 0.47, r ) ) * 0.12;
		}
		gl_FragColor = vec4( uColor, a * uAlpha );
		#include <tonemapping_fragment>
		#include <colorspace_fragment>
	}`;

/** Flat marker drawn on the floor. */
export class FloorMarker {

	constructor( scene, style, color ) {

		this.uniforms = { uColor: { value: new Color( color ).multiplyScalar( 1.6 ) }, uArc: { value: 1 }, uAlpha: { value: 1 }, uStyle: { value: style }, uTime: { value: 0 } };
		this.mesh = new Mesh( new PlaneGeometry( 1.3, 1.3 ).rotateX( - Math.PI / 2 ), new ShaderMaterial( {
			uniforms: this.uniforms, vertexShader: RING_VERTEX, fragmentShader: RING_FRAGMENT, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: - 4, side: DoubleSide
		} ) );
		this.mesh.position.y = 0.008;
		this.mesh.renderOrder = 2;
		this.mesh.layers.set( 1 );
		this.mesh.visible = false;
		scene.add( this.mesh );

	}

	show( x, z, yaw = 0, scale = 1 ) {

		this.mesh.visible = true;
		this.mesh.position.x = x;
		this.mesh.position.z = z;
		this.mesh.rotation.y = yaw;
		this.mesh.scale.setScalar( scale );

	}

	hide() {

		this.mesh.visible = false;

	}

	color( c, k = 1.6 ) {

		this.uniforms.uColor.value.set( c ).multiplyScalar( k );

	}

	dispose() {

		this.mesh.geometry.dispose();
		this.mesh.material.dispose();
		this.mesh.removeFromParent();

	}

}

const TRAIL = 26;
const _d = new Vector3(), _s = new Vector3(), _v = new Vector3();

/** Ribbon behind a perfectly released shot. */
export class BallTrail {

	constructor( scene, camera ) {

		this.camera = camera;
		this.points = Array.from( { length: TRAIL }, () => new Vector3() );
		this.count = 0;
		this.fade = 0;
		const g = new BufferGeometry(), index = [];
		this.position = new BufferAttribute( new Float32Array( TRAIL * 6 ), 3 ).setUsage( DynamicDrawUsage );
		const along = new Float32Array( TRAIL * 4 );
		for ( let i = 0; i < TRAIL; i ++ ) {

			along.set( [ i / ( TRAIL - 1 ), 0, i / ( TRAIL - 1 ), 1 ], i * 4 );
			if ( i < TRAIL - 1 ) index.push( i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2 );

		}

		g.setAttribute( 'position', this.position );
		g.setAttribute( 'uv', new BufferAttribute( along, 2 ) );
		g.setIndex( index );
		this.uniforms = { uFade: { value: 0 }, uColor: { value: new Color( 0xff7a35 ) } };
		this.mesh = new Mesh( g, new ShaderMaterial( {
			uniforms: this.uniforms, transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
			vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * viewMatrix * vec4( position, 1.0 ); }',
			fragmentShader: 'uniform float uFade; uniform vec3 uColor; varying vec2 vUv; void main() { float e = 1.0 - abs( vUv.y * 2.0 - 1.0 ); gl_FragColor = vec4( uColor * e * ( 1.0 - vUv.x ) * ( 1.0 - vUv.x ) * uFade * 1.1, 1.0 ); }'
		} ) );
		this.mesh.frustumCulled = false;
		this.mesh.visible = false;
		scene.add( this.mesh );

	}

	start() {

		this.count = 0;
		this.fade = 1;

	}

	stop() {

		this.fade = Math.min( this.fade, 0.6 );
		this.ending = true;

	}

	update( dt, ball ) {

		if ( this.ending ) this.fade -= dt * 1.6;
		if ( this.fade <= 0 ) {

			this.mesh.visible = false;
			this.ending = false;
			return;

		}

		const p = this.points;
		const last = p[ TRAIL - 1 ];
		for ( let i = TRAIL - 1; i > 0; i -- ) p[ i ] = p[ i - 1 ];
		p[ 0 ] = last.copy( ball );
		this.count = Math.min( TRAIL, this.count + 1 );
		const a = this.position.array;

		for ( let i = 0; i < TRAIL; i ++ ) {

			const q = p[ Math.min( i, this.count - 1 ) ], n = p[ Math.min( i + 1, this.count - 1 ) ];
			_d.subVectors( q, n );
			_v.subVectors( this.camera.position, q );
			_s.crossVectors( _d, _v ).normalize().multiplyScalar( 0.1 * ( 1 - i / TRAIL ) );
			a[ i * 6 ] = q.x + _s.x;
			a[ i * 6 + 1 ] = q.y + _s.y;
			a[ i * 6 + 2 ] = q.z + _s.z;
			a[ i * 6 + 3 ] = q.x - _s.x;
			a[ i * 6 + 4 ] = q.y - _s.y;
			a[ i * 6 + 5 ] = q.z - _s.z;

		}

		this.position.needsUpdate = true;
		this.uniforms.uFade.value = Math.max( 0, this.fade );
		this.mesh.visible = this.count > 2;

	}

	dispose() {

		this.mesh.geometry.dispose();
		this.mesh.material.dispose();
		this.mesh.removeFromParent();

	}

}

/** Paper confetti, animated in the vertex shader. */
export class Confetti {

	constructor( scene, colors, count = 700 ) {

		const rng = new Random( 4 ), seed = new Float32Array( count * 4 ), color = new Float32Array( count * 3 ), c = new Color();
		this.uniforms = { uTime: { value: 0 } };
		const g = new PlaneGeometry( 0.07, 0.045 );
		const material = new MeshStandardMaterial( { side: DoubleSide, roughness: 0.5 } );
		this.mesh = new InstancedMesh( g, material, count );
		const m = new Matrix4();

		for ( let i = 0; i < count; i ++ ) {

			this.mesh.setMatrixAt( i, m );
			seed.set( [ rng.range( - 13, 13 ), rng.range( 0, 1 ), rng.range( - 7.5, 7.5 ), rng.range( 0, 1 ) ], i * 4 );
			c.set( rng.pick( colors ) ).toArray( color, i * 3 );

		}

		g.setAttribute( 'iSeed', new InstancedBufferAttribute( seed, 4 ) );
		g.setAttribute( 'iTint', new InstancedBufferAttribute( color, 3 ) );

		material.onBeforeCompile = s => {

			Object.assign( s.uniforms, this.uniforms );
			s.vertexShader = s.vertexShader.replace( '#include <common>', '#include <common>\nattribute vec4 iSeed; attribute vec3 iTint; varying vec3 vTint; uniform float uTime;' )
				.replace( '#include <begin_vertex>', /* glsl */`
					vTint = iTint;
					float t = max( 0.0, uTime - iSeed.y * 2.5 );
					float y = 12.0 - t * ( 1.5 + iSeed.w );
					float spin = t * ( 3.0 + iSeed.w * 5.0 ) * step( 0.02, y );
					vec3 q = position;
					q.yz = mat2( cos( spin ), - sin( spin ), sin( spin ), cos( spin ) ) * q.yz;
					q.xz = mat2( cos( spin * 0.6 ), - sin( spin * 0.6 ), sin( spin * 0.6 ), cos( spin * 0.6 ) ) * q.xz;
					vec3 transformed = q + vec3( iSeed.x + sin( t * 1.7 + iSeed.w * 6.0 ) * 0.4, max( y, 0.012 + iSeed.w * 0.01 ), iSeed.z + cos( t * 1.3 + iSeed.y * 9.0 ) * 0.4 );` );
			s.fragmentShader = s.fragmentShader.replace( '#include <common>', '#include <common>\nvarying vec3 vTint;' ).replace( '#include <color_fragment>', 'diffuseColor.rgb = vTint;' );

		};

		this.mesh.frustumCulled = false;
		scene.add( this.mesh );

	}

	update( dt ) {

		this.uniforms.uTime.value += dt;

	}

	dispose() {

		this.mesh.geometry.dispose();
		this.mesh.material.dispose();
		this.mesh.dispose();
		this.mesh.removeFromParent();

	}

}
