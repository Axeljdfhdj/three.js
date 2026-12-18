import { Vector3, type Mesh, type Object3D } from 'three';
import type { NavMesh, NavMeshQuery, Crowd, CrowdAgent, TileCache } from 'recast-navigation';
import type { Game, System } from '../core/Game.ts';

type RecastCore = typeof import( 'recast-navigation' );
type RecastThree = typeof import( '@recast-navigation/three' );

let modules: Promise<{ core: RecastCore; three: RecastThree }> | null = null;

/** Lazily load + initialise the Recast/Detour wasm (inlined, ~1 MB). */
export function loadRecast(): Promise<{ core: RecastCore; three: RecastThree }> {

	if ( ! modules ) {

		modules = Promise.all( [ import( 'recast-navigation' ), import( '@recast-navigation/three' ) ] ).then( async ( [ core, three ] ) => {

			await core.init();
			return { core, three };

		} );

	}

	return modules;

}

export interface NavMeshBuildOptions {
	/** Voxel size on XZ in meters. Smaller = more precise, slower. Default 0.3. */
	cellSize?: number;
	/** Voxel size on Y. Default 0.2. */
	cellHeight?: number;
	agentRadius?: number;
	agentHeight?: number;
	/** Max ledge height an agent can step up. Default 0.4. */
	agentMaxClimb?: number;
	/** Max walkable slope in degrees. Default 45. */
	agentMaxSlope?: number;
	/** Build a tiled navmesh (large worlds). Value = tile size in voxels (e.g. 32). */
	tileSize?: number;
	/** Build a TileCache so box/cylinder obstacles can be added at runtime (implies tiles). */
	dynamicObstacles?: boolean;
}

const v3 = ( p: { x: number; y: number; z: number } ) => new Vector3( p.x, p.y, p.z );

/**
 * Recast navmesh generation + Detour queries for NPC pathfinding, with optional Detour crowd
 * simulation and runtime obstacles. World-unit options are converted to Recast voxel units.
 *
 * ```ts
 * const nav = await game.addSystem( await NavigationSystem.create() );
 * nav.build( [ terrain.mesh, ...buildings ], { agentRadius: 0.4 } );
 * const path = nav.findPath( npc.position, player.position );
 * ```
 */
export class NavigationSystem implements System {

	readonly name = 'navigation';
	priority = 50;
	navMesh: NavMesh | null = null;
	query: NavMeshQuery | null = null;
	tileCache: TileCache | null = null;
	crowd: Crowd | null = null;
	/** Search box half extents used to snap query points onto the mesh. */
	readonly queryHalfExtents = new Vector3( 2, 4, 2 );
	private core: RecastCore;
	private threeGlue: RecastThree;
	private helper: Object3D | null = null;
	private game?: Game;
	private obstaclesDirty = false;

	static async create(): Promise<NavigationSystem> {

		const { core, three } = await loadRecast();
		return new NavigationSystem( core, three );

	}

	constructor( core: RecastCore, three: RecastThree ) {

		this.core = core;
		this.threeGlue = three;

	}

	init( game: Game ): void {

		this.game = game;

	}

	/** Generate the navmesh from world-space meshes. Returns false if generation failed. */
	build( meshes: Mesh[], options: NavMeshBuildOptions = {} ): boolean {

		this.disposeNavMesh();
		const cs = options.cellSize ?? 0.3;
		const ch = options.cellHeight ?? 0.2;
		const config = {
			cs, ch,
			walkableSlopeAngle: options.agentMaxSlope ?? 45,
			walkableHeight: Math.ceil( ( options.agentHeight ?? 1.8 ) / ch ),
			walkableClimb: Math.floor( ( options.agentMaxClimb ?? 0.4 ) / ch ),
			walkableRadius: Math.ceil( ( options.agentRadius ?? 0.4 ) / cs ),
			maxEdgeLen: Math.round( 12 / cs ),
			maxSimplificationError: 1.3,
			minRegionArea: 8,
			mergeRegionArea: 20,
			maxVertsPerPoly: 6,
			detailSampleDist: cs * 6,
			detailSampleMaxError: ch
		};

		for ( const m of meshes ) m.updateWorldMatrix( true, false );

		if ( options.dynamicObstacles ) {

			const r = this.threeGlue.threeToTileCache( meshes, { ...config, tileSize: options.tileSize ?? 32 } );
			if ( ! r.success ) return false;
			this.navMesh = r.navMesh;
			this.tileCache = r.tileCache;

		} else if ( options.tileSize ) {

			const r = this.threeGlue.threeToTiledNavMesh( meshes, { ...config, tileSize: options.tileSize } );
			if ( ! r.success ) return false;
			this.navMesh = r.navMesh;

		} else {

			const r = this.threeGlue.threeToSoloNavMesh( meshes, config );
			if ( ! r.success ) return false;
			this.navMesh = r.navMesh;

		}

		this.createQuery();
		return true;

	}

	/** Serialize the navmesh (bake at build time, load instantly at runtime with `load`). */
	export(): Uint8Array | null {

		return this.navMesh ? this.core.exportNavMesh( this.navMesh ) : null;

	}

	load( data: Uint8Array ): void {

		this.disposeNavMesh();
		this.navMesh = this.core.importNavMesh( data ).navMesh;
		this.createQuery();

	}

	get ready(): boolean {

		return this.query !== null;

	}

	private createQuery(): void {

		this.query = new this.core.NavMeshQuery( this.navMesh! );

	}

	/** Straight (corner) path between two points; empty array if unreachable. */
	findPath( start: Vector3, end: Vector3 ): Vector3[] {

		if ( ! this.query ) return [];
		const { success, path } = this.query.computePath( start, end, { halfExtents: this.queryHalfExtents } );
		return success ? path.map( v3 ) : [];

	}

	/** Nearest point on the navmesh, or null if nothing within `queryHalfExtents`. */
	closestPoint( p: Vector3 ): Vector3 | null {

		if ( ! this.query ) return null;
		const r = this.query.findClosestPoint( p, { halfExtents: this.queryHalfExtents } );
		return r.success ? v3( r.point ) : null;

	}

	/**
	 * Random navigable point, optionally within `radius` (XZ) of `around`.
	 * Detour picks a random polygon touching the circle, so on large polygons its point can
	 * fall outside the radius; we retry, then fall back to snapping a random in-circle point.
	 */
	randomPoint( around?: Vector3, radius = 10 ): Vector3 | null {

		if ( ! this.query ) return null;
		if ( ! around ) {

			const r = this.query.findRandomPoint();
			return r.success ? v3( r.randomPoint ) : null;

		}

		const inside = ( p: { x: number; z: number } ) => Math.hypot( p.x - around.x, p.z - around.z ) <= radius;
		for ( let i = 0; i < 8; i ++ ) {

			const r = this.query.findRandomPointAroundCircle( around, radius, { halfExtents: this.queryHalfExtents } );
			if ( r.success && inside( r.randomPoint ) ) return v3( r.randomPoint );

		}

		for ( let i = 0; i < 8; i ++ ) {

			const a = Math.random() * Math.PI * 2, d = Math.sqrt( Math.random() ) * radius;
			const p = this.closestPoint( new Vector3( around.x + Math.cos( a ) * d, around.y, around.z + Math.sin( a ) * d ) );
			if ( p && inside( p ) ) return p;

		}

		return null;

	}

	/** True if a path exists whose last point ends near `end`. */
	isReachable( start: Vector3, end: Vector3, tolerance = 0.5 ): boolean {

		const path = this.findPath( start, end );
		return path.length > 0 && path[ path.length - 1 ].distanceTo( end ) <= tolerance + 0.01;

	}

	// ---------------------------------------------------------------- obstacles (TileCache)

	addBoxObstacle( position: Vector3, halfExtents: Vector3, angle = 0 ) {

		if ( ! this.tileCache ) throw new Error( 'NavigationSystem: build with { dynamicObstacles: true } to use obstacles' );
		const r = this.tileCache.addBoxObstacle( position, halfExtents, angle );
		this.obstaclesDirty = true;
		return r.obstacle;

	}

	addCylinderObstacle( position: Vector3, radius: number, height: number ) {

		if ( ! this.tileCache ) throw new Error( 'NavigationSystem: build with { dynamicObstacles: true } to use obstacles' );
		const r = this.tileCache.addCylinderObstacle( position, radius, height );
		this.obstaclesDirty = true;
		return r.obstacle;

	}

	removeObstacle( obstacle: Parameters<TileCache[ 'removeObstacle' ]>[ 0 ] ): void {

		this.tileCache?.removeObstacle( obstacle );
		this.obstaclesDirty = true;

	}

	// ---------------------------------------------------------------- crowd

	/** Create a Detour crowd (local avoidance between many agents). */
	createCrowd( maxAgents = 32, maxAgentRadius = 0.6 ): Crowd {

		if ( ! this.navMesh ) throw new Error( 'NavigationSystem: build a navmesh first' );
		this.crowd?.destroy();
		this.crowd = new this.core.Crowd( this.navMesh, { maxAgents, maxAgentRadius } );
		return this.crowd;

	}

	addAgent( position: Vector3, params: { radius?: number; height?: number; maxSpeed?: number; maxAcceleration?: number } = {} ): CrowdAgent {

		const crowd = this.crowd ?? this.createCrowd();
		const start = this.closestPoint( position ) ?? position;
		return crowd.addAgent( start, {
			radius: params.radius ?? 0.4, height: params.height ?? 1.8, maxSpeed: params.maxSpeed ?? 3, maxAcceleration: params.maxAcceleration ?? 8,
			collisionQueryRange: ( params.radius ?? 0.4 ) * 8, pathOptimizationRange: ( params.radius ?? 0.4 ) * 30, separationWeight: 1
		} );

	}

	update( dt: number ): void {

		if ( this.tileCache && this.navMesh && this.obstaclesDirty ) {

			for ( let i = 0; i < 8; i ++ ) if ( this.tileCache.update( this.navMesh ).upToDate ) {

				this.obstaclesDirty = false;
				break;

			}

			if ( this.helper ) ( this.helper as unknown as { update(): void } ).update();

		}

		if ( this.crowd && dt > 0 ) this.crowd.update( Math.min( dt, 0.1 ) );

	}

	// ---------------------------------------------------------------- debug

	/** Toggle a translucent overlay of the navmesh. */
	setDebug( enabled: boolean ): void {

		if ( enabled && ! this.helper && this.navMesh && this.game ) {

			this.helper = new this.threeGlue.NavMeshHelper( this.navMesh );
			this.helper.position.y += 0.05;
			this.game.scene.add( this.helper );

		} else if ( ! enabled && this.helper ) {

			this.helper.removeFromParent();
			this.helper = null;

		}

	}

	private disposeNavMesh(): void {

		this.setDebug( false );
		this.crowd?.destroy();
		this.crowd = null;
		this.query?.destroy();
		this.query = null;
		this.tileCache?.destroy();
		this.tileCache = null;
		this.navMesh?.destroy();
		this.navMesh = null;

	}

	dispose(): void {

		this.disposeNavMesh();

	}

}
