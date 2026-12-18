import { Vector3 as ThreeVector3, type Object3D } from 'three';
import {
	Vehicle, StateMachine, Path, Vector3, FollowPathBehavior, OnPathBehavior, ArriveBehavior, SeekBehavior,
	FleeBehavior, WanderBehavior, SeparationBehavior, type SteeringBehavior
} from 'yuka';
import { EventBus } from '../core/EventBus.ts';

export interface NPCOptions {
	name?: string;
	object?: Object3D;
	position?: ThreeVector3;
	maxSpeed?: number;
	maxForce?: number;
	/** Vision distance in meters. Default 15. */
	viewDistance?: number;
	/** Full field-of-view angle in radians. Default 120°. */
	fieldOfView?: number;
	/** Height of the "eyes" above the feet for line-of-sight checks. Default 1.6. */
	eyeHeight?: number;
	/** Ground height at (x, z) — keeps the NPC glued to terrain. */
	groundHeight?: ( x: number, z: number ) => number;
	/** Pathfinder, e.g. `( a, b ) => nav.findPath( a, b )`. */
	pathfinder?: ( from: ThreeVector3, to: ThreeVector3 ) => ThreeVector3[];
	/** Returns true if the segment from → to is unobstructed (e.g. a physics raycast). */
	lineOfSight?: ( from: ThreeVector3, to: ThreeVector3 ) => boolean;
	/** Extra yaw for the render object (if the model does not face +Z). */
	modelYawOffset?: number;
}

export interface NPCEvents {
	state: { from: string | null; to: string };
	arrived: void;
	sawTarget: void;
	lostTarget: void;
}

const _a = new ThreeVector3();
const _b = new ThreeVector3();
const _to = new ThreeVector3();
const _fwd = new Vector3();

/**
 * A Yuka `Vehicle` with batteries included: a state machine (`brain`), vision cone with
 * optional line-of-sight, short-term memory of the target, navmesh path following,
 * terrain snapping and automatic sync to a three.js object.
 *
 * Use the prebuilt states in `states.ts` or write your own `State<NPC>` subclasses.
 */
export class NPC extends Vehicle {

	readonly events = new EventBus<NPCEvents>();
	readonly brain: StateMachine<NPC>;
	object: Object3D | null;
	viewDistance: number;
	fieldOfView: number;
	eyeHeight: number;
	groundHeight?: ( x: number, z: number ) => number;
	pathfinder?: ( from: ThreeVector3, to: ThreeVector3 ) => ThreeVector3[];
	lineOfSight?: ( from: ThreeVector3, to: ThreeVector3 ) => boolean;
	modelYawOffset: number;

	/** Current target (usually the player); read through `targetPosition`. */
	target: { position: ThreeVector3 } | null = null;
	/** True if the target is currently visible. */
	canSeeTarget = false;
	readonly lastKnownTargetPosition = new ThreeVector3();
	timeSinceSeen = Infinity;
	/** Free-form per-NPC data for custom states (health, home point, patrol route...). */
	readonly blackboard: Record<string, unknown> = {};
	/** Home / spawn point. */
	readonly home = new ThreeVector3();
	/** Seconds in the current state. */
	stateTime = 0;
	/** Delta of the current update (states read it; Yuka's State.execute has no dt). */
	delta = 0;

	readonly followPath: FollowPathBehavior;
	readonly onPath: OnPathBehavior;
	readonly arrive: ArriveBehavior;
	readonly seek: SeekBehavior;
	readonly flee: FleeBehavior;
	readonly wander: WanderBehavior;
	readonly separation: SeparationBehavior;
	private path = new Path();
	private destination: Vector3 | null = null;
	private lastStateName: string | null = null;

	constructor( options: NPCOptions = {} ) {

		super();
		this.name = options.name ?? 'npc';
		this.object = options.object ?? null;
		this.maxSpeed = options.maxSpeed ?? 3;
		this.maxForce = options.maxForce ?? 20;
		this.viewDistance = options.viewDistance ?? 15;
		this.fieldOfView = options.fieldOfView ?? ( Math.PI * 2 ) / 3;
		this.eyeHeight = options.eyeHeight ?? 1.6;
		this.groundHeight = options.groundHeight;
		this.pathfinder = options.pathfinder;
		this.lineOfSight = options.lineOfSight;
		this.modelYawOffset = options.modelYawOffset ?? 0;
		this.updateOrientation = true;
		this.boundingRadius = 0.5;
		if ( options.position ) {

			this.position.set( options.position.x, options.position.y, options.position.z );
			this.home.copy( options.position );

		}

		this.brain = new StateMachine( this );

		this.followPath = new FollowPathBehavior( this.path, 0.6 );
		this.onPath = new OnPathBehavior( this.path, 0.4, 0.2 );
		this.arrive = new ArriveBehavior( new Vector3(), 2.5, 0.2 );
		this.seek = new SeekBehavior( new Vector3() );
		this.flee = new FleeBehavior( new Vector3(), 12 );
		this.wander = new WanderBehavior( 1.5, 4, 3 );
		this.separation = new SeparationBehavior();
		this.separation.weight = 0.6;
		for ( const b of [ this.followPath, this.onPath, this.arrive, this.seek, this.flee, this.wander ] ) {

			b.active = false;
			this.steering.add( b );

		}

		this.steering.add( this.separation );

	}

	/** Feet position as a three.js vector (copy). */
	getPosition( out = new ThreeVector3() ): ThreeVector3 {

		return out.set( this.position.x, this.position.y, this.position.z );

	}

	setPosition( p: ThreeVector3 ): void {

		this.position.set( p.x, p.y, p.z );

	}

	/** Disable all movement behaviours. */
	stop(): void {

		for ( const b of [ this.followPath, this.onPath, this.arrive, this.seek, this.flee, this.wander ] ) b.active = false;
		this.velocity.set( 0, 0, 0 );
		this.destination = null;

	}

	/** Turn exactly one movement behaviour on. */
	private only( behavior: SteeringBehavior ): void {

		for ( const b of [ this.followPath, this.onPath, this.arrive, this.seek, this.flee, this.wander ] ) b.active = b === behavior;

	}

	/**
	 * Walk to a point, using the navmesh path when a pathfinder is set (otherwise straight).
	 * Returns false if no path exists.
	 */
	moveTo( point: ThreeVector3 ): boolean {

		const from = this.getPosition( _a );
		let waypoints = this.pathfinder ? this.pathfinder( from, point ) : [ point ];
		if ( waypoints.length === 0 ) return false;
		// Skip the first point if it is our current location.
		if ( waypoints.length > 1 && waypoints[ 0 ].distanceTo( from ) < 0.3 ) waypoints = waypoints.slice( 1 );
		this.path.clear();
		for ( const w of waypoints ) this.path.add( new Vector3( w.x, w.y, w.z ) );
		const last = waypoints[ waypoints.length - 1 ];
		this.destination = new Vector3( last.x, last.y, last.z );
		if ( waypoints.length === 1 ) {

			this.arrive.target.copy( this.destination );
			this.only( this.arrive );

		} else {

			this.only( this.followPath );
			this.onPath.active = true;

		}

		return true;

	}

	/** Distance to the current destination (Infinity if none). */
	get remainingDistance(): number {

		if ( ! this.destination ) return Infinity;
		return Math.hypot( this.position.x - this.destination.x, this.position.z - this.destination.z );

	}

	get hasArrived(): boolean {

		return this.destination === null || this.remainingDistance < 0.6;

	}

	seekPoint( p: ThreeVector3 ): void {

		this.seek.target.set( p.x, p.y, p.z );
		this.only( this.seek );
		this.destination = null;

	}

	fleeFrom( p: ThreeVector3 ): void {

		this.flee.target.set( p.x, p.y, p.z );
		this.only( this.flee );
		this.destination = null;

	}

	startWander(): void {

		this.only( this.wander );
		this.destination = null;

	}

	/** Vision cone + range + optional line-of-sight test. */
	canSee( point: ThreeVector3 ): boolean {

		const eye = this.getPosition( _a );
		eye.y += this.eyeHeight;
		// Separate scratch: callers may pass `_b` itself as `point`.
		const to = _to.copy( point ).sub( eye );
		const dist = to.length();
		if ( dist > this.viewDistance ) return false;
		if ( dist > 1.5 ) {

			// Forward = local +Z rotated by the entity's rotation.
			const fwd = _fwd.set( 0, 0, 1 ).applyRotation( this.rotation );
			const cos = ( fwd.x * to.x + fwd.z * to.z ) / ( Math.hypot( fwd.x, fwd.z ) * Math.hypot( to.x, to.z ) || 1 );
			if ( cos < Math.cos( this.fieldOfView / 2 ) ) return false;

		}

		return this.lineOfSight ? this.lineOfSight( eye, point ) : true;

	}

	get targetDistance(): number {

		if ( ! this.target ) return Infinity;
		return Math.hypot( this.target.position.x - this.position.x, this.target.position.z - this.position.z );

	}

	/** Face toward a point (yaw only). */
	faceTowards( p: ThreeVector3 ): void {

		const yaw = Math.atan2( p.x - this.position.x, p.z - this.position.z );
		this.rotation.fromEuler( 0, yaw, 0 );

	}

	override update( delta: number ): this {

		this.delta = delta;

		// Perception
		if ( this.target ) {

			const sees = this.canSee( _b.copy( this.target.position ).setY( this.target.position.y + 1.2 ) );
			if ( sees ) {

				this.lastKnownTargetPosition.copy( this.target.position );
				this.timeSinceSeen = 0;
				if ( ! this.canSeeTarget ) this.events.emit( 'sawTarget' );

			} else {

				this.timeSinceSeen += delta;
				if ( this.canSeeTarget ) this.events.emit( 'lostTarget' );

			}

			this.canSeeTarget = sees;

		}

		this.stateTime += delta;
		this.brain.update();
		const name = ( this.brain.currentState as { name?: string } | null )?.name ?? null;
		if ( name !== this.lastStateName ) {

			this.events.emit( 'state', { from: this.lastStateName, to: name ?? '' } );
			this.lastStateName = name;
			this.stateTime = 0;

		}

		const hadDestination = this.destination !== null;
		super.update( delta );

		// Ground clamp: NPCs walk on the surface, never fly.
		this.velocity.y = 0;
		if ( this.groundHeight ) this.position.y = this.groundHeight( this.position.x, this.position.z );

		if ( hadDestination && this.remainingDistance < 0.5 ) {

			this.stop();
			this.events.emit( 'arrived' );

		}

		if ( this.object ) {

			this.object.position.set( this.position.x, this.position.y, this.position.z );
			// Yaw only, so models never tilt.
			const fwd = _fwd.set( 0, 0, 1 ).applyRotation( this.rotation );
			this.object.rotation.set( 0, Math.atan2( fwd.x, fwd.z ) + this.modelYawOffset, 0 );

		}

		return this;

	}

}
