/**
 * Car effects on top of the toolkit ParticleSystem: tire smoke, exhaust (+ nitro flames and
 * shift backfires), engine smoke when damaged, impact sparks — and skid marks as a
 * ring-buffered ribbon mesh (one draw call, no per-frame allocation).
 */
import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh, MeshBasicMaterial, Vector3, type Scene } from 'three';
import type { ParticleEmitter, ParticleSystem } from '@gtk/effects';
import type { Vehicle } from '../vehicles/Vehicle.ts';
import type { CarModel } from '../vehicles/carModel.ts';

const _slip = [ 0, 0 ];
const _w = new Vector3(), _d = new Vector3(), _e = new Vector3();

export class SkidMarks {

	readonly mesh: Mesh;
	private pos: Float32Array;
	private alpha: Float32Array;
	private max: number;
	private next = 0;
	private last: ( Vector3 | null )[] = [ null, null, null, null ];
	private lastSide: Vector3[] = [ 0, 1, 2, 3 ].map( () => new Vector3() );

	constructor( scene: Scene, maxSegments = 1600 ) {

		this.max = maxSegments;
		this.pos = new Float32Array( maxSegments * 4 * 3 );
		this.alpha = new Float32Array( maxSegments * 4 * 3 );
		const idx = new Uint32Array( maxSegments * 6 );
		for ( let i = 0; i < maxSegments; i ++ ) idx.set( [ i * 4, i * 4 + 2, i * 4 + 1, i * 4 + 1, i * 4 + 2, i * 4 + 3 ], i * 6 );
		const g = new BufferGeometry();
		g.setAttribute( 'position', new BufferAttribute( this.pos, 3 ).setUsage( DynamicDrawUsage ) );
		g.setAttribute( 'color', new BufferAttribute( this.alpha, 3 ).setUsage( DynamicDrawUsage ) );
		g.setIndex( new BufferAttribute( idx, 1 ) );
		// multiplicative darkening keeps the wet road look underneath
		this.mesh = new Mesh( g, new MeshBasicMaterial( { vertexColors: true, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: - 2, polygonOffsetUnits: - 2, blending: 4 /* MultiplyBlending */ , premultipliedAlpha: true } ) );
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 1;
		this.alpha.fill( 1 );
		scene.add( this.mesh );

	}

	/** Add a mark for wheel `i` at world position `p` (ground contact) with lateral `side` unit vector. */
	add( i: number, p: Vector3, side: Vector3, width: number, strength: number ): void {

		const last = this.last[ i ];
		if ( ! last ) {

			this.last[ i ] = p.clone();
			this.lastSide[ i ].copy( side );
			return;

		}

		if ( last.distanceToSquared( p ) < 0.25 * 0.25 ) return;
		if ( last.distanceToSquared( p ) > 4 ) {

			last.copy( p );
			return;

		}

		const k = this.next;
		this.next = ( this.next + 1 ) % this.max;
		const o = k * 12, ls = this.lastSide[ i ], hw = width / 2;
		const y = 0.022 + ( k % 50 ) * 0.00002;
		this.pos.set( [ last.x + ls.x * hw, y, last.z + ls.z * hw, last.x - ls.x * hw, y, last.z - ls.z * hw, p.x + side.x * hw, y, p.z + side.z * hw, p.x - side.x * hw, y, p.z - side.z * hw ], o );
		// colour 1 = unchanged, lower = darker (multiply blending)
		const c = 1 - Math.min( 0.75, strength * 0.8 );
		this.alpha.fill( c, o, o + 12 );
		last.copy( p );
		ls.copy( side );
		const geo = this.mesh.geometry;
		geo.attributes.position.needsUpdate = true;
		geo.attributes.color.needsUpdate = true;

	}

	lift( i: number ): void {

		this.last[ i ] = null;

	}

	clear(): void {

		this.pos.fill( 0 );
		this.last.fill( null );
		this.mesh.geometry.attributes.position.needsUpdate = true;

	}

}

/** Per-car particle effects. */
export class CarFX {

	private smoke: ParticleEmitter[];
	private exhaust: ParticleEmitter;
	private flame: ParticleEmitter;
	private damageSmoke: ParticleEmitter;
	private particles: ParticleSystem;
	private skids: SkidMarks | null;
	private vehicle: Vehicle;
	private model: CarModel;
	private backfire = 0;

	constructor( particles: ParticleSystem, vehicle: Vehicle, model: CarModel, skids: SkidMarks | null, detail = 1 ) {

		this.particles = particles;
		this.vehicle = vehicle;
		this.model = model;
		this.skids = skids;
		this.smoke = [ 0, 1 ].map( () => particles.create( 'smoke', {
			maxParticles: Math.round( 140 * detail ), rate: 0, lifetime: [ 1.4, 2.6 ], speed: [ 0.5, 1.4 ], sizeStart: [ 0.7, 1.1 ], sizeEnd: 3.4,
			colorStart: 0xbfc3cc, colorEnd: 0x8a8f99, opacity: 0.28, gravity: new Vector3( 0, 0.35, 0 ), drag: 0.8, turbulence: 0.7
		} ) );
		this.exhaust = particles.create( 'smoke', {
			maxParticles: 60, rate: 0, lifetime: [ 0.5, 1.0 ], speed: [ 0.6, 1.2 ], sizeStart: [ 0.12, 0.2 ], sizeEnd: 0.8,
			colorStart: 0x9aa0aa, colorEnd: 0x6a6e76, opacity: 0.16, gravity: new Vector3( 0, 0.3, 0 ), spread: 0.25
		} );
		this.flame = particles.create( 'fire', {
			maxParticles: 120, rate: 0, lifetime: [ 0.06, 0.16 ], speed: [ 5, 9 ], spread: 0.12, sizeStart: [ 0.25, 0.4 ], sizeEnd: 0.05,
			colorStart: 0x9fd8ff, colorEnd: 0x3050ff, gravity: new Vector3( 0, 0, 0 ), shape: { type: 'point' }, turbulence: 0
		} );
		this.damageSmoke = particles.create( 'smoke', { maxParticles: 80, rate: 0, colorStart: 0x2a2a2a, colorEnd: 0x555555, opacity: 0.4, sizeStart: [ 0.5, 0.8 ], sizeEnd: 3 } );
		vehicle.events.on( 'shift', ( { gear } ) => {

			if ( gear > 1 && vehicle.controls.throttle > 0.8 ) this.backfire = 0.09;

		} );

	}

	update( dt: number ): void {

		const v = this.vehicle;
		const obj = v.object;
		const right = _d.set( 1, 0, 0 ).applyQuaternion( obj.quaternion );
		right.y = 0;
		right.normalize();
		const back = _e.set( 0, 0, - 1 ).applyQuaternion( obj.quaternion );
		_slip[ 0 ] = _slip[ 1 ] = 0;
		for ( let i = 0; i < 4; i ++ ) {

			const slip = v.wheelContact[ i ] ? v.wheelSlip[ i ] : 0;
			v.wheelLocalPosition( i, _w );
			_w.y -= v.spec.body.wheelRadius - 0.05;
			obj.localToWorld( _w );
			if ( this.skids ) {

				if ( slip > 0.35 && v.wheelContact[ i ] ) this.skids.add( i, _w, right, v.spec.body.wheelWidth, slip );
				else this.skids.lift( i );

			}

			// one smoke emitter per side, at whichever wheel on that side slips most
			const side = i % 2;
			if ( slip >= _slip[ side ] ) {

				_slip[ side ] = slip;
				this.smoke[ side ].origin.copy( _w ).setY( 0.25 );

			}

		}

		for ( let k = 0; k < 2; k ++ ) {

			const em = this.smoke[ k ], slip = _slip[ k ];
			em.config.rate = slip > 0.45 && Math.abs( v.speed ) > 2 ? 22 * slip * this.particles.density : 0;
			em.emitting = em.config.rate > 0;

		}

		// exhaust + nitro flame from the first pipe
		const ex = this.model.exhaust[ 0 ];
		obj.localToWorld( _w.copy( ex ) );
		this.exhaust.origin.copy( _w );
		this.exhaust.config.direction.copy( back ).setY( 0.15 ).normalize();
		this.exhaust.config.rate = ( 4 + v.controls.throttle * 10 ) * this.particles.density;
		this.exhaust.emitting = v.inputEnabled || v.rpm > v.spec.engine.idleRpm + 100;
		this.backfire -= dt;
		const flameOn = v.nitroActive || this.backfire > 0;
		this.flame.origin.copy( _w );
		this.flame.config.direction.copy( back );
		this.flame.config.rate = flameOn ? 160 : 0;
		this.flame.emitting = flameOn;
		// engine smoke when badly damaged
		obj.localToWorld( _w.set( 0, 0.6, v.spec.body.length * 0.38 ) );
		this.damageSmoke.origin.copy( _w );
		this.damageSmoke.config.rate = v.damage > 0.55 ? ( v.damage - 0.5 ) * 30 : 0;
		this.damageSmoke.emitting = this.damageSmoke.config.rate > 0;

	}

	sparks( at: Vector3, strength: number ): void {

		this.particles.burst( 'sparks', at, Math.min( 60, 8 + strength * 2 ) );

	}

	dispose(): void {

		for ( const e of [ ...this.smoke, this.exhaust, this.flame, this.damageSmoke ] ) {

			e.emitting = false;
			this.particles.remove( e );

		}

	}

}
