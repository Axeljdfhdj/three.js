import {
	AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, Color, NormalBlending, Points, ShaderMaterial,
	Vector3, type Object3D, type Texture
} from 'three';

type Range = number | [ number, number ];

export interface EmitterConfig {
	maxParticles?: number;
	/** Particles per second while `emitting`. */
	rate?: number;
	lifetime?: Range;
	speed?: Range;
	/** Main emission direction (normalized). Default up. */
	direction?: Vector3;
	/** Cone half-angle in radians around `direction`. PI = all directions. */
	spread?: number;
	/** Spawn volume. */
	shape?: { type: 'point' } | { type: 'sphere'; radius: number } | { type: 'box'; size: Vector3 } | { type: 'disc'; radius: number };
	gravity?: Vector3;
	/** Velocity damping per second (0 = none). */
	drag?: number;
	sizeStart?: Range;
	sizeEnd?: number;
	colorStart?: number;
	colorEnd?: number;
	opacity?: number;
	/** 0..1 portion of life used to fade in. */
	fadeIn?: number;
	additive?: boolean;
	texture?: Texture;
	/** Random swirl force strength. */
	turbulence?: number;
	/** Follow this object's world position as the spawn origin. */
	follow?: Object3D;
	/** Inherit a fraction of the followed object's velocity. */
	emitting?: boolean;
}

const rand = ( r: Range | undefined, fallback: number ) => r === undefined ? fallback : typeof r === 'number' ? r : r[ 0 ] + Math.random() * ( r[ 1 ] - r[ 0 ] );

let softTexture: Texture | null = null;
/** Shared radial-gradient sprite generated on a canvas (no asset needed). */
export function getSoftParticleTexture(): Texture {

	if ( softTexture ) return softTexture;
	const c = document.createElement( 'canvas' );
	c.width = c.height = 64;
	const g = c.getContext( '2d' )!;
	const grd = g.createRadialGradient( 32, 32, 0, 32, 32, 32 );
	grd.addColorStop( 0, 'rgba(255,255,255,1)' );
	grd.addColorStop( 0.35, 'rgba(255,255,255,0.6)' );
	grd.addColorStop( 1, 'rgba(255,255,255,0)' );
	g.fillStyle = grd;
	g.fillRect( 0, 0, 64, 64 );
	softTexture = new CanvasTexture( c );
	return softTexture;

}

const vertexShader = /* glsl */`
	attribute float aAge;
	attribute float aSize;
	uniform float uSizeEnd;
	uniform float uScale;
	varying float vAge;
	#include <fog_pars_vertex>
	void main() {
		vAge = aAge;
		vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 );
		float size = mix( aSize, uSizeEnd, aAge );
		gl_PointSize = size * uScale / -mvPosition.z;
		gl_Position = projectionMatrix * mvPosition;
		if ( aAge < 0.0 || aAge >= 1.0 ) gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 ); // dead: clip away
		#include <fog_vertex>
	}
`;

const fragmentShader = /* glsl */`
	uniform sampler2D uMap;
	uniform vec3 uColorStart;
	uniform vec3 uColorEnd;
	uniform float uOpacity;
	uniform float uFadeIn;
	varying float vAge;
	#include <fog_pars_fragment>
	void main() {
		vec4 tex = texture2D( uMap, gl_PointCoord );
		float fade = smoothstep( 0.0, max( uFadeIn, 0.001 ), vAge ) * ( 1.0 - smoothstep( 0.6, 1.0, vAge ) );
		vec3 col = mix( uColorStart, uColorEnd, vAge );
		gl_FragColor = vec4( col, tex.a * uOpacity * fade );
		if ( gl_FragColor.a < 0.003 ) discard;
		#include <tonemapping_fragment>
		#include <colorspace_fragment>
		#include <fog_fragment>
	}
`;

const _origin = new Vector3();
const _dir = new Vector3();
const _tmp = new Vector3();
const _up = new Vector3( 0, 1, 0 );

/**
 * CPU-simulated, GPU-rendered particle emitter (a single `Points` draw call). Particles are
 * simulated in world space, so add emitters directly to the scene. Dead particles are
 * recycled from a fixed pool: no per-frame allocation.
 */
export class ParticleEmitter extends Points<BufferGeometry, ShaderMaterial> {

	config: Required<Omit<EmitterConfig, 'follow' | 'texture'>> & Pick<EmitterConfig, 'follow' | 'texture'>;
	readonly origin = new Vector3();
	emitting: boolean;
	/** Remove itself from the scene once emission stopped and all particles died. */
	autoRemove = false;
	private positions: Float32Array;
	private velocities: Float32Array;
	private ages: Float32Array;
	private lifetimes: Float32Array;
	private sizes: Float32Array;
	private accumulator = 0;
	private alive = 0;
	private cursor = 0;

	constructor( config: EmitterConfig = {} ) {

		const max = config.maxParticles ?? 500;
		const geometry = new BufferGeometry();
		const material = new ShaderMaterial( {
			vertexShader, fragmentShader,
			uniforms: {
				uMap: { value: config.texture ?? getSoftParticleTexture() },
				uColorStart: { value: new Color( config.colorStart ?? 0xffffff ) },
				uColorEnd: { value: new Color( config.colorEnd ?? config.colorStart ?? 0xffffff ) },
				uOpacity: { value: config.opacity ?? 1 },
				uFadeIn: { value: config.fadeIn ?? 0.1 },
				uSizeEnd: { value: config.sizeEnd ?? 0.2 },
				uScale: { value: 400 },
				fogColor: { value: new Color() }, fogNear: { value: 1 }, fogFar: { value: 2000 }, fogDensity: { value: 0 }
			},
			transparent: true,
			depthWrite: false,
			blending: config.additive ? AdditiveBlending : NormalBlending,
			fog: true
		} );
		super( geometry, material );

		this.config = {
			maxParticles: max, rate: 20, lifetime: [ 0.8, 1.5 ], speed: [ 1, 2 ], direction: new Vector3( 0, 1, 0 ), spread: 0.4,
			shape: { type: 'point' }, gravity: new Vector3(), drag: 0, sizeStart: 0.5, sizeEnd: 0.2, colorStart: 0xffffff,
			colorEnd: 0xffffff, opacity: 1, fadeIn: 0.1, additive: false, turbulence: 0, emitting: true, ...config
		};
		this.emitting = config.emitting ?? true;

		this.positions = new Float32Array( max * 3 );
		this.velocities = new Float32Array( max * 3 );
		this.ages = new Float32Array( max ).fill( 2 ); // > 1 = dead
		this.lifetimes = new Float32Array( max ).fill( 1 );
		this.sizes = new Float32Array( max );
		geometry.setAttribute( 'position', new BufferAttribute( this.positions, 3 ) );
		geometry.setAttribute( 'aAge', new BufferAttribute( this.ages, 1 ) );
		geometry.setAttribute( 'aSize', new BufferAttribute( this.sizes, 1 ) );
		this.frustumCulled = false;

	}

	get aliveCount(): number {

		return this.alive;

	}

	/** Pixel scale; set to `renderer.domElement.height / 2` (ParticleSystem does this on resize). */
	setScale( scale: number ): void {

		this.material.uniforms.uScale.value = scale;

	}

	/** Spawn `count` particles immediately. */
	burst( count: number, at?: Vector3 ): void {

		if ( at ) this.origin.copy( at );
		for ( let i = 0; i < count; i ++ ) this.spawn();

	}

	private spawn(): void {

		const c = this.config;
		const max = c.maxParticles;
		// Find a dead slot starting at the cursor (ring buffer).
		let i = - 1;
		for ( let n = 0; n < max; n ++ ) {

			const k = ( this.cursor + n ) % max;
			if ( this.ages[ k ] >= 1 ) {

				i = k;
				break;

			}

		}

		if ( i < 0 ) return;
		this.cursor = ( i + 1 ) % max;

		if ( c.follow ) c.follow.getWorldPosition( this.origin );
		_origin.copy( this.origin );
		const shape = c.shape;
		if ( shape.type === 'sphere' ) _origin.add( _tmp.randomDirection().multiplyScalar( Math.cbrt( Math.random() ) * shape.radius ) );
		else if ( shape.type === 'box' ) _origin.add( _tmp.set( Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5 ).multiply( shape.size ) );
		else if ( shape.type === 'disc' ) {

			const a = Math.random() * Math.PI * 2, r = Math.sqrt( Math.random() ) * shape.radius;
			_origin.x += Math.cos( a ) * r;
			_origin.z += Math.sin( a ) * r;

		}

		// Random direction inside a cone around config.direction.
		const cosMax = Math.cos( c.spread );
		const z = cosMax + Math.random() * ( 1 - cosMax );
		const phi = Math.random() * Math.PI * 2;
		const sinT = Math.sqrt( 1 - z * z );
		_dir.set( sinT * Math.cos( phi ), z, sinT * Math.sin( phi ) );
		const q = _tmp.copy( c.direction ).normalize();
		if ( Math.abs( q.y - 1 ) > 1e-6 ) {

			// rotate (0,1,0) -> direction
			const axis = new Vector3().crossVectors( _up, q );
			const angle = Math.acos( Math.min( 1, Math.max( - 1, q.y ) ) );
			if ( axis.lengthSq() < 1e-8 ) axis.set( 1, 0, 0 );
			_dir.applyAxisAngle( axis.normalize(), angle );

		}

		const speed = rand( c.speed, 1 );
		this.positions.set( [ _origin.x, _origin.y, _origin.z ], i * 3 );
		this.velocities.set( [ _dir.x * speed, _dir.y * speed, _dir.z * speed ], i * 3 );
		this.ages[ i ] = 0;
		this.lifetimes[ i ] = rand( c.lifetime, 1 );
		this.sizes[ i ] = rand( c.sizeStart, 0.5 );

	}

	update( dt: number, time = 0 ): void {

		const c = this.config;
		if ( this.emitting && c.rate > 0 ) {

			this.accumulator += dt * c.rate;
			while ( this.accumulator >= 1 ) {

				this.spawn();
				this.accumulator -= 1;

			}

		}

		const p = this.positions, v = this.velocities;
		const g = c.gravity;
		const drag = Math.exp( - c.drag * dt );
		const turb = c.turbulence;
		let alive = 0;
		for ( let i = 0; i < c.maxParticles; i ++ ) {

			if ( this.ages[ i ] >= 1 ) continue;
			this.ages[ i ] += dt / this.lifetimes[ i ];
			if ( this.ages[ i ] >= 1 ) {

				this.ages[ i ] = 2;
				continue;

			}

			alive ++;
			const k = i * 3;
			v[ k ] = ( v[ k ] + g.x * dt ) * drag;
			v[ k + 1 ] = ( v[ k + 1 ] + g.y * dt ) * drag;
			v[ k + 2 ] = ( v[ k + 2 ] + g.z * dt ) * drag;
			if ( turb > 0 ) {

				v[ k ] += Math.sin( time * 3 + p[ k + 1 ] * 2 + i ) * turb * dt;
				v[ k + 2 ] += Math.cos( time * 2.7 + p[ k ] * 2 + i ) * turb * dt;

			}

			p[ k ] += v[ k ] * dt;
			p[ k + 1 ] += v[ k + 1 ] * dt;
			p[ k + 2 ] += v[ k + 2 ] * dt;

		}

		this.alive = alive;
		const geo = this.geometry;
		geo.attributes.position.needsUpdate = true;
		geo.attributes.aAge.needsUpdate = true;
		geo.attributes.aSize.needsUpdate = true;

	}

	dispose(): void {

		this.geometry.dispose();
		this.material.dispose();

	}

}
