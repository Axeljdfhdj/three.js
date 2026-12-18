/**
 * AI traffic: instanced cars that follow the lane graph (grid streets + highway ring), obey the
 * traffic signals, keep their distance (to each other, the player and racers), turn at
 * intersections and are recycled around the player so the city always feels busy.
 *
 * Cars are kinematic physics bodies while cruising. When a driven car gets close they switch to
 * dynamic (with real mass) so crashes push them around; a hard hit turns them into a wreck that
 * coasts to a stop and is recycled later.
 */
import { Color, InstancedMesh, Matrix4, Quaternion, Vector3, DynamicDrawUsage, type Scene } from 'three';
import type { Game, System } from '@gtk/core';
import type { PhysicsEntry, PhysicsWorld } from '@gtk/physics';
import { SeededRandom } from '@gtk/world';
import { TRAFFIC_GROUPS } from '../vehicles/Vehicle.ts';
import { CARS, type CarSpec } from '../vehicles/specs.ts';
import { buildTrafficGeometry, trafficMaterials } from '../vehicles/carModel.ts';
import { gridLanes, ringLanes, sampleLane, signalAt, hasLights, type Lane } from '../world/layout.ts';

const _m = new Matrix4(), _q = new Quaternion(), _p = new Vector3(), _s = new Vector3( 1, 1, 1 ), _up = new Vector3( 0, 1, 0 ), _c = new Color();
const _a = new Vector3(), _t = new Vector3();

const TRAFFIC_COLORS = [ 0xd8dadf, 0x1c1e24, 0x5d6470, 0x7a1820, 0x1d3a6b, 0x2c4a36, 0xb89a52, 0x8c8f96, 0x3a2a4a, 0xc4501c, 0xe8e2d0, 0x234a6e ];
const STYLES = [ 'kestrel', 'atlas', 'vandal', 'raijin' ];

/** Something the traffic should not drive into (player, racers). */
export interface TrafficObstacle {
	position: Vector3;
	velocity: Vector3;
	length: number;
	/** physics body handle for proximity wake-up (dynamic switch) */
	entry?: PhysicsEntry;
}

interface TurnPath { p0: Vector3; p1: Vector3; p2: Vector3; length: number; next: Lane }

interface Car {
	id: number;
	style: number;
	spec: CarSpec;
	instance: number;
	lane: Lane;
	s: number;
	turn: TurnPath | null;
	turnS: number;
	speed: number;
	desired: number;
	pos: Vector3;
	prevPos: Vector3;
	heading: number;
	prevHeading: number;
	entry: PhysicsEntry;
	mode: 'kinematic' | 'dynamic' | 'wreck';
	wreckTimer: number;
	stuckTimer: number;
	ignoreTimer: number;
	blockedByPlayer: number;
	color: number;
	active: boolean;
	/** false = removed by setActiveCount */
	enabled: boolean;
}

export interface TrafficOptions {
	scene: Scene;
	physics: PhysicsWorld;
	gridCount: number;
	ringCount: number;
	seed?: number;
	/** instanced traffic casts shadows (every car is drawn in the shadow pass) */
	shadows?: boolean;
}

export class TrafficSystem implements System {

	readonly name = 'traffic';
	priority = 20;
	readonly cars: Car[] = [];
	readonly obstacles: TrafficObstacle[] = [];
	/** Focus for spawning / recycling (the player's position). */
	readonly focus = new Vector3();
	/** Called when a car honks at the player (position). */
	onHonk: ( ( at: Vector3 ) => void ) | null = null;
	/** Called when a car is knocked into wreck state by a hit (strength m/s). */
	onWreck: ( ( car: Car, strength: number ) => void ) | null = null;
	/** Traffic density setting (0..1), multiplies setActiveCount fractions. */
	density = 1;
	private fraction = 1;
	time = 0;
	private physics: PhysicsWorld;
	private grid: Lane[];
	private ring: Lane[];
	private byNode = new Map<string, Lane[]>();
	private rng: SeededRandom;
	private meshes: { body: InstancedMesh; lights: InstancedMesh; used: number }[] = [];
	private ringSamples: { lane: Lane; s: number; p: Vector3 }[] = [];

	constructor( opts: TrafficOptions ) {

		this.physics = opts.physics;
		this.rng = new SeededRandom( opts.seed ?? 3 );
		this.grid = gridLanes();
		this.ring = ringLanes();
		for ( const l of this.grid ) {

			const key = l.startNode!.i + ',' + l.startNode!.j;
			( this.byNode.get( key ) ?? this.byNode.set( key, [] ).get( key )! ).push( l );

		}

		for ( const lane of this.ring ) for ( let s = 0; s < lane.length; s += 20 ) this.ringSamples.push( { lane, s, p: sampleLane( lane, s, new Vector3() ) } );

		const total = opts.gridCount + opts.ringCount;
		const perStyle = Math.ceil( total / STYLES.length ) + 1;
		const mats = trafficMaterials();
		for ( const id of STYLES ) {

			const geo = buildTrafficGeometry( CARS.find( ( c ) => c.id === id )! );
			const body = new InstancedMesh( geo.body, mats.body, perStyle );
			const lights = new InstancedMesh( geo.lights, mats.lights, perStyle );
			body.instanceMatrix.setUsage( DynamicDrawUsage );
			lights.instanceMatrix.setUsage( DynamicDrawUsage );
			body.castShadow = opts.shadows ?? true;
			body.frustumCulled = lights.frustumCulled = false;
			body.count = lights.count = 0;
			opts.scene.add( body, lights );
			this.meshes.push( { body, lights, used: 0 } );

		}

		for ( let i = 0; i < total; i ++ ) this.createCar( i, i < opts.gridCount ? 'grid' : 'ring' );

	}

	init( _game: Game ): void { /* nothing */ }

	private createCar( id: number, where: 'grid' | 'ring' ): void {

		const style = id % STYLES.length;
		const spec = CARS.find( ( c ) => c.id === STYLES[ style ] )!;
		const mesh = this.meshes[ style ];
		const instance = mesh.used ++;
		mesh.body.count = mesh.lights.count = mesh.used;
		const b = spec.body;
		const entry = this.physics.addBody( null, {
			type: 'kinematic', shape: { type: 'box', halfExtents: [ b.width / 2 - 0.05, b.height * 0.36, b.length / 2 - 0.05 ] },
			offset: new Vector3( 0, b.height * 0.36 + 0.12, 0 ), position: new Vector3( 0, - 50 - id * 4, 0 ),
			collisionGroups: TRAFFIC_GROUPS, friction: 0.45, restitution: 0.1, mass: spec.mass * 0.9, canSleep: false,
			userData: { kind: 'traffic', id }
		} );
		const color = TRAFFIC_COLORS[ this.rng.int( 0, TRAFFIC_COLORS.length - 1 ) ];
		mesh.body.setColorAt( instance, _c.setHex( color ) );
		const lane = where === 'grid' ? this.grid[ 0 ] : this.ring[ 0 ];
		const car: Car = {
			id, style, spec, instance, lane, s: 0, turn: null, turnS: 0, speed: 0, desired: 12,
			pos: new Vector3(), prevPos: new Vector3(), heading: 0, prevHeading: 0, entry, mode: 'kinematic',
			wreckTimer: 0, stuckTimer: 0, ignoreTimer: 0, blockedByPlayer: 0, color, active: false, enabled: true
		};
		this.cars.push( car );

	}

	/** Places every car around the focus point (call after teleports). */
	respawnAll(): void {

		for ( const c of this.cars ) if ( c.enabled ) this.respawn( c, 30 );

	}

	private respawn( car: Car, minDist = 130 ): boolean {

		const isRing = car.lane.closed;
		const maxDist = 280;
		if ( car.mode !== 'kinematic' ) this.makeKinematic( car );
		for ( let attempt = 0; attempt < 14; attempt ++ ) {

			let lane: Lane, s: number;
			if ( isRing ) {

				const pick = this.ringSamples[ this.rng.int( 0, this.ringSamples.length - 1 ) ];
				lane = pick.lane;
				s = pick.s;

			} else {

				lane = this.grid[ this.rng.int( 0, this.grid.length - 1 ) ];
				s = this.rng.range( 0, lane.length * 0.7 );

			}

			sampleLane( lane, s, _p, _t );
			const d = _p.distanceTo( this.focus );
			if ( d < minDist || d > maxDist ) continue;
			if ( this.cars.some( ( o ) => o !== car && o.active && o.pos.distanceToSquared( _p ) < 14 * 14 ) ) continue;
			car.lane = lane;
			car.s = s;
			car.turn = null;
			car.speed = isRing ? 20 : 8;
			car.desired = ( isRing ? this.rng.range( 21, 28 ) : this.rng.range( 10.5, 14 ) );
			car.pos.copy( _p );
			car.prevPos.copy( _p );
			car.heading = car.prevHeading = Math.atan2( _t.x, _t.z );
			car.active = true;
			car.stuckTimer = 0;
			car.wreckTimer = 0;
			car.blockedByPlayer = 0;
			this.placeBody( car, true );
			return true;

		}

		// nowhere valid right now: park it out of sight
		car.active = false;
		car.entry.body.setTranslation( { x: 0, y: - 60 - car.id * 4, z: 0 }, true );
		return false;

	}

	private placeBody( car: Car, teleport = false ): void {

		_q.setFromAxisAngle( _up, car.heading );
		const b = car.entry.body;
		if ( teleport ) {

			b.setTranslation( { x: car.pos.x, y: 0, z: car.pos.z }, true );
			b.setRotation( { x: _q.x, y: _q.y, z: _q.z, w: _q.w }, true );

		}

		b.setNextKinematicTranslation( { x: car.pos.x, y: 0, z: car.pos.z } );
		b.setNextKinematicRotation( { x: _q.x, y: _q.y, z: _q.z, w: _q.w } );

	}

	private makeDynamic( car: Car ): void {

		const R = this.physics.R;
		car.entry.body.setBodyType( R.RigidBodyType.Dynamic, true );
		car.entry.body.setLinvel( { x: Math.sin( car.heading ) * car.speed, y: 0, z: Math.cos( car.heading ) * car.speed }, true );
		car.entry.body.setAngvel( { x: 0, y: 0, z: 0 }, true );
		car.mode = 'dynamic';

	}

	private makeKinematic( car: Car ): void {

		const R = this.physics.R;
		car.entry.body.setBodyType( R.RigidBodyType.KinematicPositionBased, true );
		car.mode = 'kinematic';

	}

	private nextLane( lane: Lane ): Lane | null {

		const node = lane.endNode!;
		const out = this.byNode.get( node.i + ',' + node.j ) ?? [];
		const d = lane.axis === 'x' ? [ lane.dir!, 0 ] : [ 0, lane.dir! ];
		const options: { lane: Lane; w: number }[] = [];
		for ( const o of out ) {

			const od = o.axis === 'x' ? [ o.dir!, 0 ] : [ 0, o.dir! ];
			const dot = d[ 0 ] * od[ 0 ] + d[ 1 ] * od[ 1 ];
			const cross = d[ 0 ] * od[ 1 ] - d[ 1 ] * od[ 0 ]; // >0: right turn (x→z with +Z right of +X)
			if ( dot < - 0.5 ) continue; // no U-turns
			if ( dot > 0.5 && o.slot === lane.slot ) options.push( { lane: o, w: 6 } );
			else if ( cross > 0.5 && lane.slot === 1 && o.slot === 1 ) options.push( { lane: o, w: 2 } );
			else if ( cross < - 0.5 && lane.slot === 0 && o.slot === 0 ) options.push( { lane: o, w: 2 } );

		}

		if ( ! options.length ) {

			// dead end (grid border): any allowed turn ignoring slot rules
			for ( const o of out ) {

				const od = o.axis === 'x' ? [ o.dir!, 0 ] : [ 0, o.dir! ];
				if ( d[ 0 ] * od[ 0 ] + d[ 1 ] * od[ 1 ] > - 0.5 ) options.push( { lane: o, w: 1 } );

			}

		}

		if ( ! options.length ) return null;
		let r = this.rng.random() * options.reduce( ( s, o ) => s + o.w, 0 );
		for ( const o of options ) if ( ( r -= o.w ) <= 0 ) return o.lane;
		return options[ 0 ].lane;

	}

	private buildTurn( from: Lane, next: Lane ): TurnPath {

		const p0 = from.points[ from.points.length - 1 ].clone();
		const p2 = next.points[ 0 ].clone();
		const d0 = _a.subVectors( from.points[ from.points.length - 1 ], from.points[ from.points.length - 2 ] ).normalize();
		const d2 = _t.subVectors( next.points[ 1 ], next.points[ 0 ] ).normalize();
		let p1: Vector3;
		if ( Math.abs( d0.dot( d2 ) ) > 0.9 ) p1 = p0.clone().lerp( p2, 0.5 );
		else {

			// intersection of the two lane lines
			p1 = d0.x !== 0 ? new Vector3( p2.x, 0, p0.z ) : new Vector3( p0.x, 0, p2.z );

		}

		let length = 0;
		const prev = p0.clone();
		for ( let i = 1; i <= 10; i ++ ) {

			const q = bezier( p0, p1, p2, i / 10, new Vector3() );
			length += q.distanceTo( prev );
			prev.copy( q );

		}

		return { p0, p1, p2, length, next };

	}

	fixedUpdate( dt: number ): void {

		this.time += dt;
		const t = this.time;
		for ( const car of this.cars ) {

			if ( ! car.active ) {

				if ( car.enabled && this.rng.chance( dt * 0.7 ) ) this.respawn( car );
				continue;

			}

			car.prevPos.copy( car.pos );
			car.prevHeading = car.heading;
			const distFocus = car.pos.distanceTo( this.focus );
			if ( distFocus > 320 || ( car.mode === 'wreck' && car.wreckTimer > 12 && distFocus > 60 ) ) {

				this.respawn( car );
				continue;

			}

			if ( car.mode === 'wreck' ) {

				car.wreckTimer += dt;
				this.syncFromBody( car );
				continue;

			}

			// ---- obstacle ahead
			const fx = Math.sin( car.heading ), fz = Math.cos( car.heading );
			let gap = Infinity, leaderSpeed = 0, playerBlock = false;
			const len = car.spec.body.length;
			if ( car.ignoreTimer > 0 ) car.ignoreTimer -= dt;
			else {

				for ( const o of this.cars ) {

					if ( o === car || ! o.active ) continue;
					const dx = o.pos.x - car.pos.x, dz = o.pos.z - car.pos.z;
					const ahead = dx * fx + dz * fz;
					if ( ahead <= 0 || ahead > 45 ) continue;
					const lat = Math.abs( dx * fz - dz * fx );
					if ( lat > 2.3 ) continue;
					const g = ahead - ( len + o.spec.body.length ) / 2;
					if ( g < gap ) {

						gap = g;
						leaderSpeed = o.speed;

					}

				}

			}

			for ( const o of this.obstacles ) {

				const dx = o.position.x - car.pos.x, dz = o.position.z - car.pos.z;
				const ahead = dx * fx + dz * fz;
				if ( ahead <= - 1 || ahead > 40 ) continue;
				const lat = Math.abs( dx * fz - dz * fx );
				if ( lat > 2.6 ) continue;
				const g = ahead - ( len + o.length ) / 2;
				if ( g < gap ) {

					gap = g;
					leaderSpeed = Math.max( 0, o.velocity.x * fx + o.velocity.z * fz );
					playerBlock = true;

				}

			}

			// ---- traffic signal
			let stopGap = Infinity;
			if ( ! car.turn && car.lane.endNode ) {

				const n = car.lane.endNode;
				if ( hasLights( n.i, n.j ) ) {

					const sig = signalAt( n.i, n.j, car.lane.axis!, t );
					const remaining = car.lane.length - car.s;
					if ( sig === 'red' || ( sig === 'yellow' && remaining > car.speed * car.speed / 9 + 3 ) ) stopGap = remaining;

				}

			}

			// ---- speed control
			const turnLimit = car.turn ? ( Math.abs( car.turn.p1.distanceTo( car.turn.p0.clone().lerp( car.turn.p2, 0.5 ) ) ) > 2 ? 6.5 : car.desired ) : car.desired;
			const b = 5;
			let target = Math.min( car.desired, turnLimit );
			if ( gap < Infinity ) target = Math.min( target, Math.sqrt( 2 * b * Math.max( 0, gap - 3 ) ) + leaderSpeed * 0.5 );
			if ( stopGap < Infinity ) target = Math.min( target, Math.sqrt( 2 * b * Math.max( 0, stopGap - 0.5 ) ) );
			// slow before a turn
			if ( ! car.turn && ! car.lane.closed ) target = Math.min( target, Math.sqrt( 6.5 * 6.5 + 2 * 3 * Math.max( 0, car.lane.length - car.s ) ) );
			const accel = target > car.speed ? 2.6 : - 8;
			car.speed += Math.max( - 8 * dt, Math.min( 2.6 * dt, target - car.speed ) ) * ( accel > 0 ? 1 : 1 );
			car.speed = Math.max( 0, car.speed );

			// deadlock breaker: stuck behind another AI car for a while
			if ( car.speed < 0.3 && gap < 8 && ! playerBlock && stopGap === Infinity ) {

				car.stuckTimer += dt;
				if ( car.stuckTimer > 6 ) {

					car.ignoreTimer = 2.5;
					car.stuckTimer = 0;

				}

			} else car.stuckTimer = 0;

			if ( playerBlock && car.speed < 0.5 && gap < 6 ) {

				car.blockedByPlayer += dt;
				if ( car.blockedByPlayer > 2.2 ) {

					car.blockedByPlayer = - 4;
					this.onHonk?.( car.pos );

				}

			} else if ( car.blockedByPlayer > 0 ) car.blockedByPlayer = 0;

			// ---- advance along lane / turn
			const step = car.speed * dt;
			if ( car.turn ) {

				car.turnS += step;
				const u = Math.min( 1, car.turnS / car.turn.length );
				bezier( car.turn.p0, car.turn.p1, car.turn.p2, u, car.pos );
				bezierTangent( car.turn.p0, car.turn.p1, car.turn.p2, u, _t );
				if ( u >= 1 ) {

					car.lane = car.turn.next;
					car.s = car.turnS - car.turn.length;
					car.turn = null;

				}

			} else {

				car.s += step;
				if ( ! car.lane.closed && car.s >= car.lane.length ) {

					const next = this.nextLane( car.lane );
					if ( next ) {

						car.turn = this.buildTurn( car.lane, next );
						car.turnS = car.s - car.lane.length;

					} else car.s = car.lane.length;

				}

				if ( ! car.turn ) sampleLane( car.lane, car.s, car.pos, _t );

			}

			if ( _t.lengthSq() > 0.01 && car.speed > 0.05 ) car.heading = Math.atan2( _t.x, _t.z );

			// ---- physics mode: dynamic near driven cars so hits have mass
			let near = false;
			for ( const o of this.obstacles ) if ( o.position.distanceToSquared( car.pos ) < 12 * 12 ) near = true;
			if ( car.mode === 'kinematic' && near ) this.makeDynamic( car );
			if ( car.mode === 'dynamic' ) {

				this.driveDynamic( car, dt );
				if ( car.mode === 'dynamic' && ! near ) this.makeKinematic( car );

			}

			if ( car.mode === 'kinematic' ) this.placeBody( car );

		}

	}

	/** Dynamic but still under AI control: steer the body's velocity towards the lane path. */
	private driveDynamic( car: Car, dt: number ): void {

		const body = car.entry.body;
		const lv = body.linvel();
		const want = _a.set( Math.sin( car.heading ) * car.speed, lv.y, Math.cos( car.heading ) * car.speed );
		const dev = Math.hypot( lv.x - want.x, lv.z - want.z );
		const rot = body.rotation();
		const upY = 1 - 2 * ( rot.x * rot.x + rot.z * rot.z );
		const tp = body.translation();
		const off = Math.hypot( tp.x - car.pos.x, tp.z - car.pos.z );
		if ( dev > 4.5 || upY < 0.8 || off > 2.5 ) {

			car.mode = 'wreck';
			car.wreckTimer = 0;
			this.onWreck?.( car, dev );
			return;

		}

		// pull towards the planned position + velocity
		const k = Math.min( 1, dt * 8 );
		body.setLinvel( { x: lv.x + ( want.x + ( car.pos.x - tp.x ) * 2 - lv.x ) * k, y: lv.y, z: lv.z + ( want.z + ( car.pos.z - tp.z ) * 2 - lv.z ) * k }, true );
		const yaw = 2 * Math.atan2( rot.y, rot.w );
		const dyaw = Math.atan2( Math.sin( car.heading - yaw ), Math.cos( car.heading - yaw ) );
		const av = body.angvel();
		body.setAngvel( { x: av.x * 0.8, y: dyaw * 6, z: av.z * 0.8 }, true );

	}

	private syncFromBody( car: Car ): void {

		const tp = car.entry.body.translation();
		car.pos.set( tp.x, tp.y, tp.z );
		const lv = car.entry.body.linvel();
		car.speed = Math.hypot( lv.x, lv.z );

	}

	/** Interpolated instance matrices (render frame). */
	update( _dt: number, alpha: number ): void {

		for ( const car of this.cars ) {

			const mesh = this.meshes[ car.style ];
			if ( ! car.active ) {

				_m.makeScale( 0, 0, 0 );
				mesh.body.setMatrixAt( car.instance, _m );
				mesh.lights.setMatrixAt( car.instance, _m );
				continue;

			}

			if ( car.mode === 'kinematic' ) {

				_p.lerpVectors( car.prevPos, car.pos, alpha ).setY( 0 );
				const h = car.prevHeading + Math.atan2( Math.sin( car.heading - car.prevHeading ), Math.cos( car.heading - car.prevHeading ) ) * alpha;
				_q.setFromAxisAngle( _up, h );

			} else {

				const tp = car.entry.body.translation(), r = car.entry.body.rotation();
				_p.set( tp.x, tp.y, tp.z );
				_q.set( r.x, r.y, r.z, r.w );

			}

			_m.compose( _p, _q, _s );
			mesh.body.setMatrixAt( car.instance, _m );
			mesh.lights.setMatrixAt( car.instance, _m );

		}

		for ( const m of this.meshes ) {

			m.body.instanceMatrix.needsUpdate = true;
			m.lights.instanceMatrix.needsUpdate = true;
			if ( m.body.instanceColor ) m.body.instanceColor.needsUpdate = false;

		}

	}

	/** Hide / show all traffic (e.g. time trials can run with fewer cars). */
	setActiveCount( fraction = this.fraction ): void {

		this.fraction = fraction;
		const keep = Math.round( this.cars.length * Math.min( 1, fraction * this.density ) );
		this.cars.forEach( ( c, i ) => {

			c.enabled = i < keep;
			if ( i >= keep && c.active ) {

				if ( c.mode !== 'kinematic' ) this.makeKinematic( c );
				c.active = false;
				c.entry.body.setTranslation( { x: 0, y: - 60 - c.id * 4, z: 0 }, true );

			} else if ( i < keep && ! c.active ) this.respawn( c, 120 );

		} );

	}

	/** Cars within radius (for near-miss scoring and the minimap). */
	nearby( p: Vector3, radius: number, out: Car[] = [] ): Car[] {

		out.length = 0;
		for ( const c of this.cars ) if ( c.active && c.pos.distanceToSquared( p ) < radius * radius ) out.push( c );
		return out;

	}

}

export type TrafficCar = Car;

function bezier( a: Vector3, b: Vector3, c: Vector3, t: number, out: Vector3 ): Vector3 {

	const u = 1 - t;
	return out.set( u * u * a.x + 2 * u * t * b.x + t * t * c.x, 0, u * u * a.z + 2 * u * t * b.z + t * t * c.z );

}

function bezierTangent( a: Vector3, b: Vector3, c: Vector3, t: number, out: Vector3 ): Vector3 {

	return out.set( 2 * ( 1 - t ) * ( b.x - a.x ) + 2 * t * ( c.x - b.x ), 0, 2 * ( 1 - t ) * ( b.z - a.z ) + 2 * t * ( c.z - b.z ) );

}
