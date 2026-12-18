/**
 * Race routes: waypoint lists from `layout.ROUTES` become a dense, smoothed racing line with
 * per-point curvature and a speed profile. Used by the AI racers, checkpoint logic, progress
 * ranking and the route preview line in the world / minimap.
 */
import { Vector3 } from 'three';
import type { RouteDef } from '../world/layout.ts';

export interface Route {
	def: RouteDef;
	closed: boolean;
	points: Vector3[];
	/** cumulative distance at each point */
	dist: number[];
	length: number;
	/** max cornering speed (m/s) at each point for lateral accel 1 g */
	vmax: number[];
	/** indices into `points` of each checkpoint (last = finish for open routes) */
	checkpoints: number[];
	/** start position + heading */
	start: { pos: Vector3; heading: number };
}

const STEP = 3;

export function buildRoute( def: RouteDef ): Route {

	const closed = def.kind === 'race';
	const wp = def.points.map( ( [ x, z ] ) => new Vector3( x, 0, z ) );
	const pts: Vector3[] = [];
	const cpWaypoint: number[] = []; // dense index per waypoint
	const n = wp.length;
	const segs = closed ? n : n - 1;
	for ( let i = 0; i < segs; i ++ ) {

		const a = wp[ i ], b = wp[ ( i + 1 ) % n ];
		const prev = i > 0 || closed ? wp[ ( i - 1 + n ) % n ] : null;
		const next = i + 2 < n || closed ? wp[ ( i + 2 ) % n ] : null;
		// trim segment ends for corner arcs
		const len = a.distanceTo( b );
		const dir = new Vector3().subVectors( b, a ).divideScalar( len );
		const rIn = prev ? cornerRadius( prev, a, b, len ) : 0;
		const rOut = next ? cornerRadius( a, b, next, len ) : 0;
		const s0 = rIn, s1 = len - rOut;
		if ( i === 0 ) cpWaypoint.push( pts.length );
		for ( let s = s0; s < s1; s += STEP ) pts.push( a.clone().addScaledVector( dir, s ) );
		if ( next ) {

			// quadratic bezier around corner b
			const dirOut = new Vector3().subVectors( next, b ).normalize();
			const p0 = b.clone().addScaledVector( dir, - rOut ), p2 = b.clone().addScaledVector( dirOut, rOut );
			const arcLen = rOut * 1.6;
			const m = Math.max( 2, Math.ceil( arcLen / STEP ) );
			for ( let k = 0; k < m; k ++ ) {

				const t = k / m, u = 1 - t;
				if ( k === Math.floor( m / 2 ) ) cpWaypoint.push( pts.length );
				pts.push( new Vector3( u * u * p0.x + 2 * u * t * b.x + t * t * p2.x, 0, u * u * p0.z + 2 * u * t * b.z + t * t * p2.z ) );

			}

		} else cpWaypoint.push( pts.length );

	}

	if ( ! closed ) pts.push( wp[ n - 1 ].clone() );
	// drop near-duplicate points (segment joins) and remap checkpoint indices
	const remap: number[] = [];
	const clean: Vector3[] = [];
	for ( let i = 0; i < pts.length; i ++ ) {

		if ( clean.length && clean[ clean.length - 1 ].distanceTo( pts[ i ] ) < 1 ) {

			remap.push( clean.length - 1 );
			continue;

		}

		remap.push( clean.length );
		clean.push( pts[ i ] );

	}

	if ( closed && clean.length > 2 && clean[ clean.length - 1 ].distanceTo( clean[ 0 ] ) < 1 ) clean.pop();
	for ( let i = 0; i < cpWaypoint.length; i ++ ) cpWaypoint[ i ] = Math.min( clean.length - 1, remap[ cpWaypoint[ i ] ] ?? clean.length - 1 );
	pts.length = 0;
	pts.push( ...clean );
	const dist = [ 0 ];
	for ( let i = 1; i < pts.length; i ++ ) dist.push( dist[ i - 1 ] + pts[ i ].distanceTo( pts[ i - 1 ] ) );
	const length = dist[ dist.length - 1 ] + ( closed ? pts[ pts.length - 1 ].distanceTo( pts[ 0 ] ) : 0 );

	// curvature from heading change over ±2 points
	const vmax = pts.map( ( _, i ) => {

		if ( ! closed && ( i < 2 || i > pts.length - 3 ) ) return 90;
		const a = pts[ wrap( i - 2, pts.length, closed ) ], b = pts[ i ], c = pts[ wrap( i + 2, pts.length, closed ) ];
		const h1 = Math.atan2( b.x - a.x, b.z - a.z ), h2 = Math.atan2( c.x - b.x, c.z - b.z );
		const dh = Math.abs( Math.atan2( Math.sin( h2 - h1 ), Math.cos( h2 - h1 ) ) );
		const ds = a.distanceTo( b ) / 2 + b.distanceTo( c ) / 2 || 1;
		const kappa = dh / ds;
		return kappa < 1e-4 ? 90 : Math.min( 90, Math.sqrt( 9.81 / kappa ) );

	} );

	// checkpoints: every waypoint (closed: the start/finish is checkpoint 0, passed last)
	const checkpoints = closed ? [ ...cpWaypoint.slice( 1 ), 0 ] : cpWaypoint.slice( 1 ).concat( pts.length - 1 ).filter( ( v, i, a ) => a.indexOf( v ) === i );
	const startDir = new Vector3().subVectors( pts[ 3 ], pts[ 0 ] ).normalize();
	return {
		def, closed, points: pts, dist, length, vmax, checkpoints,
		start: { pos: pts[ 0 ].clone(), heading: Math.atan2( startDir.x, startDir.z ) }
	};

}

function cornerRadius( a: Vector3, b: Vector3, c: Vector3, segLen: number ): number {

	const d1 = new Vector3().subVectors( b, a ).normalize(), d2 = new Vector3().subVectors( c, b ).normalize();
	const turn = Math.acos( Math.max( - 1, Math.min( 1, d1.dot( d2 ) ) ) );
	if ( turn < 0.05 ) return 0;
	return Math.min( segLen * 0.4, b.distanceTo( c ) * 0.4, 9 + ( Math.PI / 2 - Math.min( turn, Math.PI / 2 ) ) * 20 );

}

const wrap = ( i: number, n: number, closed: boolean ) => closed ? ( ( i % n ) + n ) % n : Math.max( 0, Math.min( n - 1, i ) );

/**
 * Tracks progress of one car along a route (windowed nearest-point search so it never jumps
 * across the track) and counts laps.
 */
export class RouteTracker {

	route: Route;
	index = 0;
	lap = 0;
	/** next checkpoint position in route.checkpoints */
	nextCheckpoint = 0;
	finished = false;
	finishTime = 0;
	/** lateral distance from the racing line */
	offLine = 0;

	constructor( route: Route ) {

		this.route = route;

	}

	reset(): void {

		this.index = 0;
		this.lap = 0;
		this.nextCheckpoint = 0;
		this.finished = false;
		this.finishTime = 0;

	}

	/** Total progress in metres (laps included) — used for positions. */
	get progress(): number {

		return this.lap * this.route.length + this.route.dist[ this.index ];

	}

	update( pos: Vector3 ): void {

		const r = this.route, n = r.points.length;
		let best = this.index, bestD = Infinity;
		for ( let k = - 8; k <= 30; k ++ ) {

			const i = wrap( this.index + k, n, r.closed );
			const d = r.points[ i ].distanceToSquared( pos );
			if ( d < bestD ) {

				bestD = d;
				best = i;

			}

		}

		// lap wrap
		if ( r.closed && best < n * 0.2 && this.index > n * 0.8 && this.nextCheckpoint >= r.checkpoints.length - 1 ) {

			// crossing start/finish counts only once all other checkpoints are done
			this.index = best;

		} else if ( r.closed && best < n * 0.2 && this.index > n * 0.8 ) {

			this.index = best;

		} else this.index = best;
		this.offLine = Math.sqrt( bestD );

	}

	/** Returns true when the checkpoint was just passed. `radius` in metres. */
	checkCheckpoint( pos: Vector3, radius: number ): boolean {

		if ( this.finished ) return false;
		const r = this.route;
		const cp = r.points[ r.checkpoints[ this.nextCheckpoint ] ];
		if ( cp.distanceTo( pos ) > radius ) return false;
		this.nextCheckpoint ++;
		if ( this.nextCheckpoint >= r.checkpoints.length ) {

			this.lap ++;
			this.nextCheckpoint = 0;
			if ( this.lap >= ( r.closed ? r.def.laps : 1 ) ) this.finished = true;

		}

		return true;

	}

	/** Ranking value: laps, checkpoints, then distance along the line. */
	rankValue( pos: Vector3 ): number {

		const r = this.route;
		const cp = r.points[ r.checkpoints[ Math.min( this.nextCheckpoint, r.checkpoints.length - 1 ) ] ];
		return this.lap * 1e6 + this.nextCheckpoint * 1e4 - Math.min( 9999, cp.distanceTo( pos ) );

	}

}
