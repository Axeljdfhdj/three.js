import {
	BufferAttribute, BufferGeometry, LineBasicMaterial, LineSegments, Mesh, Quaternion, Vector3, Box3, type Object3D
} from 'three';
import type { World, RigidBody, Collider, ColliderDesc, EventQueue } from '@dimforge/rapier3d-compat';
import type { Game, System } from '../core/Game.ts';
import { loadRapier, type RAPIER } from './rapier.ts';

export type BodyType = 'dynamic' | 'fixed' | 'kinematic' | 'kinematicVelocity';

export type ShapeDef =
	| { type: 'box'; halfExtents: [ number, number, number ] }
	| { type: 'sphere'; radius: number }
	| { type: 'capsule'; halfHeight: number; radius: number }
	| { type: 'cylinder'; halfHeight: number; radius: number }
	| { type: 'cone'; halfHeight: number; radius: number }
	/** Exact triangle mesh (static geometry only; dynamic trimeshes are unstable). */
	| { type: 'trimesh'; mesh: Mesh }
	/** Convex hull of a mesh's vertices (good for dynamic props). */
	| { type: 'convex'; mesh: Mesh }
	/**
	 * Height grid with `rows + 1` samples along Z and `cols + 1` along X, centered at the body origin.
	 * `heights[ x * ( rows + 1 ) + z ]` (column-major, as Rapier expects).
	 */
	| { type: 'heightfield'; rows: number; cols: number; heights: Float32Array; size: { x: number; y: number; z: number } };

export interface BodyOptions {
	type?: BodyType;
	shape: ShapeDef;
	/** Defaults to the object's world position / rotation. */
	position?: Vector3;
	rotation?: Quaternion;
	/** Offset of the collider relative to the body origin. */
	offset?: Vector3;
	density?: number;
	mass?: number;
	friction?: number;
	restitution?: number;
	sensor?: boolean;
	ccd?: boolean;
	linearDamping?: number;
	angularDamping?: number;
	gravityScale?: number;
	lockRotations?: boolean;
	collisionGroups?: number;
	/** Report collision start/stop events for this collider (needed for onCollision). Default: true if a listener is added. */
	events?: boolean;
	canSleep?: boolean;
	userData?: unknown;
}

export interface PhysicsEntry {
	body: RigidBody;
	collider: Collider;
	object: Object3D | null;
	userData: unknown;
	prevPos: Vector3;
	prevRot: Quaternion;
}

export interface RaycastHit {
	point: Vector3;
	normal: Vector3;
	distance: number;
	collider: Collider;
	entry: PhysicsEntry | undefined;
}

export type CollisionListener = ( other: PhysicsEntry | undefined, started: boolean, otherCollider: Collider ) => void;

export interface PhysicsWorldOptions {
	gravity?: Vector3 | { x: number; y: number; z: number };
	/** Draw collider wireframes. Toggle at runtime with `setDebug()`. */
	debug?: boolean;
}

const _v = new Vector3();
const _q = new Quaternion();
const _box = new Box3();
const _size = new Vector3();

/**
 * Rapier world wrapper that steps on the game's fixed tick, keeps Object3Ds in sync with
 * rigid bodies (with render interpolation), and exposes raycasts and collision callbacks.
 *
 * ```ts
 * const physics = await game.addSystem( await PhysicsWorld.create() );
 * physics.addBody( crateMesh, { shape: { type: 'box', halfExtents: [ .5, .5, .5 ] } } );
 * ```
 *
 * Synced objects are assumed to live directly in world space (parent = scene or an
 * un-transformed group).
 */
export class PhysicsWorld implements System {

	readonly name = 'physics';
	/** Runs after gameplay (default 0) so velocities set in fixedUpdate are integrated this tick. */
	priority = 100;
	readonly R: RAPIER;
	readonly world: World;
	readonly eventQueue: EventQueue;
	/** Interpolation factor of the current frame (0..1); used by CharacterBody for smooth rendering. */
	alpha = 1;

	private entries = new Map<number, PhysicsEntry>(); // by collider handle
	private bodies = new Set<PhysicsEntry>();
	private listeners = new Map<number, Set<CollisionListener>>();
	private debugLines?: LineSegments;
	private game?: Game;
	private debugEnabled: boolean;

	static async create( options: PhysicsWorldOptions = {} ): Promise<PhysicsWorld> {

		const R = await loadRapier();
		return new PhysicsWorld( R, options );

	}

	constructor( R: RAPIER, options: PhysicsWorldOptions = {} ) {

		this.R = R;
		const g = options.gravity ?? { x: 0, y: - 9.81, z: 0 };
		this.world = new R.World( { x: g.x, y: g.y, z: g.z } );
		this.eventQueue = new R.EventQueue( true );
		this.debugEnabled = options.debug ?? false;

	}

	init( game: Game ): void {

		this.game = game;
		this.world.timestep = game.loop.fixedDelta;
		if ( this.debugEnabled ) this.setDebug( true );

	}

	// ---------------------------------------------------------------- bodies

	/** Create a rigid body + collider. If `object` is given it follows the body every frame. */
	addBody( object: Object3D | null, options: BodyOptions ): PhysicsEntry {

		const R = this.R;
		const type = options.type ?? 'dynamic';
		const pos = options.position ?? ( object ? object.getWorldPosition( new Vector3() ) : new Vector3() );
		const rot = options.rotation ?? ( object ? object.getWorldQuaternion( new Quaternion() ) : new Quaternion() );

		const bodyDesc = type === 'dynamic' ? R.RigidBodyDesc.dynamic()
			: type === 'fixed' ? R.RigidBodyDesc.fixed()
				: type === 'kinematic' ? R.RigidBodyDesc.kinematicPositionBased()
					: R.RigidBodyDesc.kinematicVelocityBased();
		bodyDesc.setTranslation( pos.x, pos.y, pos.z ).setRotation( { x: rot.x, y: rot.y, z: rot.z, w: rot.w } );
		if ( options.ccd ) bodyDesc.setCcdEnabled( true );
		if ( options.linearDamping !== undefined ) bodyDesc.setLinearDamping( options.linearDamping );
		if ( options.angularDamping !== undefined ) bodyDesc.setAngularDamping( options.angularDamping );
		if ( options.gravityScale !== undefined ) bodyDesc.setGravityScale( options.gravityScale );
		if ( options.lockRotations ) bodyDesc.lockRotations();
		if ( options.canSleep === false ) bodyDesc.setCanSleep( false );
		const body = this.world.createRigidBody( bodyDesc );

		const colliderDesc = this.createColliderDesc( options.shape, object );
		if ( options.offset ) colliderDesc.setTranslation( options.offset.x, options.offset.y, options.offset.z );
		if ( options.density !== undefined ) colliderDesc.setDensity( options.density );
		if ( options.mass !== undefined ) colliderDesc.setMass( options.mass );
		if ( options.friction !== undefined ) colliderDesc.setFriction( options.friction );
		if ( options.restitution !== undefined ) colliderDesc.setRestitution( options.restitution );
		if ( options.sensor ) colliderDesc.setSensor( true );
		if ( options.collisionGroups !== undefined ) colliderDesc.setCollisionGroups( options.collisionGroups );
		if ( options.events || options.sensor ) colliderDesc.setActiveEvents( R.ActiveEvents.COLLISION_EVENTS );
		// Sensors should also detect fixed / kinematic bodies (e.g. kinematic characters).
		if ( options.sensor ) colliderDesc.setActiveCollisionTypes( R.ActiveCollisionTypes.ALL );
		const collider = this.world.createCollider( colliderDesc, body );

		const entry: PhysicsEntry = {
			body, collider, object, userData: options.userData,
			prevPos: pos.clone(), prevRot: rot.clone()
		};
		this.entries.set( collider.handle, entry );
		if ( object && type !== 'fixed' ) this.bodies.add( entry );
		return entry;

	}

	/**
	 * Convenience: derive a shape from a mesh's bounding box ('box' | 'sphere' | 'capsule'),
	 * or use its triangles ('trimesh') / convex hull ('convex').
	 */
	addMesh( mesh: Mesh, options: Omit<BodyOptions, 'shape'> & { shape?: 'box' | 'sphere' | 'capsule' | 'trimesh' | 'convex' } = {} ): PhysicsEntry {

		const kind = options.shape ?? 'box';
		let shape: ShapeDef;
		if ( kind === 'trimesh' || kind === 'convex' ) shape = { type: kind, mesh };
		else {

			mesh.geometry.computeBoundingBox();
			_box.copy( mesh.geometry.boundingBox! );
			mesh.getWorldScale( _v );
			_box.getSize( _size ).multiply( _v );
			const half = _size.multiplyScalar( 0.5 );
			// Offset when geometry is not centered on its origin.
			const center = _box.getCenter( new Vector3() ).multiply( _v );
			const offset = options.offset ?? ( center.lengthSq() > 1e-8 ? center : undefined );
			if ( kind === 'sphere' ) shape = { type: 'sphere', radius: Math.max( half.x, half.y, half.z ) };
			else if ( kind === 'capsule' ) {

				const r = Math.max( half.x, half.z );
				shape = { type: 'capsule', radius: r, halfHeight: Math.max( 0.01, half.y - r ) };

			} else shape = { type: 'box', halfExtents: [ half.x, half.y, half.z ] };
			return this.addBody( mesh, { ...options, shape, offset } );

		}

		return this.addBody( mesh, { ...options, shape } );

	}

	removeBody( entry: PhysicsEntry ): void {

		this.entries.delete( entry.collider.handle );
		this.listeners.delete( entry.collider.handle );
		this.bodies.delete( entry );
		this.world.removeRigidBody( entry.body );

	}

	getEntry( collider: Collider ): PhysicsEntry | undefined {

		return this.entries.get( collider.handle );

	}

	/** Register a standalone collider (e.g. a character controller's) so hits resolve to an entry. */
	registerCollider( collider: Collider, entry: PhysicsEntry ): void {

		this.entries.set( collider.handle, entry );

	}

	private createColliderDesc( shape: ShapeDef, object: Object3D | null ): ColliderDesc {

		const R = this.R;
		switch ( shape.type ) {

			case 'box': return R.ColliderDesc.cuboid( ...shape.halfExtents );
			case 'sphere': return R.ColliderDesc.ball( shape.radius );
			case 'capsule': return R.ColliderDesc.capsule( shape.halfHeight, shape.radius );
			case 'cylinder': return R.ColliderDesc.cylinder( shape.halfHeight, shape.radius );
			case 'cone': return R.ColliderDesc.cone( shape.halfHeight, shape.radius );
			case 'heightfield': return R.ColliderDesc.heightfield( shape.rows, shape.cols, shape.heights, shape.size );
			case 'trimesh':
			case 'convex': {

				const { vertices, indices } = extractGeometry( shape.mesh, object !== shape.mesh );
				if ( shape.type === 'trimesh' ) return R.ColliderDesc.trimesh( vertices, indices );
				const hull = R.ColliderDesc.convexHull( vertices );
				if ( ! hull ) throw new Error( 'PhysicsWorld: convex hull computation failed' );
				return hull;

			}

		}

	}

	// ---------------------------------------------------------------- queries

	/** Cast a ray. `direction` must be normalized. */
	raycast( origin: Vector3, direction: Vector3, maxDistance = 1000, options: { exclude?: Collider; excludeBody?: RigidBody; groups?: number; includeSensors?: boolean } = {} ): RaycastHit | null {

		const R = this.R;
		const ray = new R.Ray( origin, direction );
		const flags = options.includeSensors ? undefined : R.QueryFilterFlags.EXCLUDE_SENSORS;
		const hit = this.world.castRayAndGetNormal( ray, maxDistance, true, flags, options.groups, options.exclude, options.excludeBody );
		if ( ! hit ) return null;
		const p = ray.pointAt( hit.timeOfImpact );
		return {
			point: new Vector3( p.x, p.y, p.z ),
			normal: new Vector3( hit.normal.x, hit.normal.y, hit.normal.z ),
			distance: hit.timeOfImpact,
			collider: hit.collider,
			entry: this.entries.get( hit.collider.handle )
		};

	}

	/** Apply an instantaneous impulse at the body's center of mass. */
	applyImpulse( entry: PhysicsEntry, impulse: Vector3 ): void {

		entry.body.applyImpulse( impulse, true );

	}

	/** Radial impulse on every dynamic body within `radius` (explosions). */
	explode( center: Vector3, radius: number, strength: number ): void {

		for ( const e of this.bodies ) {

			if ( ! e.body.isDynamic() ) continue;
			const t = e.body.translation();
			_v.set( t.x - center.x, t.y - center.y, t.z - center.z );
			const d = _v.length();
			if ( d > radius || d < 1e-4 ) continue;
			_v.normalize().multiplyScalar( strength * ( 1 - d / radius ) );
			e.body.applyImpulse( _v, true );

		}

	}

	/** Teleport a body (and reset interpolation so it does not visibly slide). */
	setPosition( entry: PhysicsEntry, position: Vector3, resetVelocity = true ): void {

		entry.body.setTranslation( position, true );
		if ( resetVelocity && entry.body.isDynamic() ) {

			entry.body.setLinvel( { x: 0, y: 0, z: 0 }, true );
			entry.body.setAngvel( { x: 0, y: 0, z: 0 }, true );

		}

		entry.prevPos.copy( position );
		if ( entry.object ) entry.object.position.copy( position );

	}

	// ---------------------------------------------------------------- events

	/** Listen for contacts / sensor overlaps on a collider. Enables collision events on it. */
	onCollision( entry: PhysicsEntry, listener: CollisionListener ): () => void {

		const h = entry.collider.handle;
		entry.collider.setActiveEvents( this.R.ActiveEvents.COLLISION_EVENTS );
		let set = this.listeners.get( h );
		if ( ! set ) this.listeners.set( h, set = new Set() );
		set.add( listener );
		return () => set!.delete( listener );

	}

	// ---------------------------------------------------------------- loop

	fixedUpdate(): void {

		for ( const e of this.bodies ) {

			const t = e.body.translation();
			const r = e.body.rotation();
			e.prevPos.set( t.x, t.y, t.z );
			e.prevRot.set( r.x, r.y, r.z, r.w );

		}

		this.world.step( this.eventQueue );

		if ( this.listeners.size > 0 ) {

			this.eventQueue.drainCollisionEvents( ( h1, h2, started ) => {

				this.dispatch( h1, h2, started );
				this.dispatch( h2, h1, started );

			} );

		} else this.eventQueue.clear();

	}

	private dispatch( self: number, other: number, started: boolean ): void {

		const set = this.listeners.get( self );
		if ( ! set ) return;
		const otherCollider = this.world.getCollider( other );
		const entry = this.entries.get( other );
		for ( const l of set ) l( entry, started, otherCollider );

	}

	update( _dt: number, alpha: number ): void {

		this.alpha = alpha;
		for ( const e of this.bodies ) {

			if ( ! e.object ) continue;
			const t = e.body.translation();
			const r = e.body.rotation();
			if ( e.body.isSleeping() ) {

				e.object.position.set( t.x, t.y, t.z );
				e.object.quaternion.set( r.x, r.y, r.z, r.w );
				continue;

			}

			e.object.position.lerpVectors( e.prevPos, _v.set( t.x, t.y, t.z ), alpha );
			e.object.quaternion.slerpQuaternions( e.prevRot, _q.set( r.x, r.y, r.z, r.w ), alpha );

		}

		if ( this.debugLines ) this.updateDebug();

	}

	// ---------------------------------------------------------------- debug

	setDebug( enabled: boolean ): void {

		this.debugEnabled = enabled;
		if ( enabled && ! this.debugLines && this.game ) {

			this.debugLines = new LineSegments( new BufferGeometry(), new LineBasicMaterial( { vertexColors: true, depthTest: false, transparent: true } ) );
			this.debugLines.renderOrder = 999;
			this.debugLines.frustumCulled = false;
			this.game.scene.add( this.debugLines );

		} else if ( ! enabled && this.debugLines ) {

			this.debugLines.removeFromParent();
			this.debugLines.geometry.dispose();
			( this.debugLines.material as LineBasicMaterial ).dispose();
			this.debugLines = undefined;

		}

	}

	get debug(): boolean {

		return this.debugEnabled;

	}

	private updateDebug(): void {

		const { vertices, colors } = this.world.debugRender();
		const geo = this.debugLines!.geometry;
		geo.setAttribute( 'position', new BufferAttribute( vertices, 3 ) );
		geo.setAttribute( 'color', new BufferAttribute( colors, 4 ) );

	}

	get bodyCount(): number {

		return this.world.bodies.len();

	}

	dispose(): void {

		this.setDebug( false );
		this.eventQueue.free();
		this.world.free();
		this.entries.clear();
		this.bodies.clear();

	}

}

/** Positions (optionally baked into world space) and indices of a mesh, for trimesh/convex colliders. */
export function extractGeometry( mesh: Mesh, bakeWorld: boolean ): { vertices: Float32Array; indices: Uint32Array } {

	const geo = mesh.geometry;
	const pos = geo.getAttribute( 'position' );
	const vertices = new Float32Array( pos.count * 3 );
	mesh.updateWorldMatrix( true, false );
	const scale = mesh.getWorldScale( new Vector3() );
	for ( let i = 0; i < pos.count; i ++ ) {

		_v.fromBufferAttribute( pos, i );
		if ( bakeWorld ) _v.applyMatrix4( mesh.matrixWorld );
		else _v.multiply( scale );
		vertices[ i * 3 ] = _v.x;
		vertices[ i * 3 + 1 ] = _v.y;
		vertices[ i * 3 + 2 ] = _v.z;

	}

	let indices: Uint32Array;
	if ( geo.index ) indices = Uint32Array.from( geo.index.array as ArrayLike<number> );
	else {

		indices = new Uint32Array( pos.count );
		for ( let i = 0; i < pos.count; i ++ ) indices[ i ] = i;

	}

	return { vertices, indices };

}
