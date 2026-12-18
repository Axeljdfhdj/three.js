/**
 * Pure data description of the Midnight Drive city (no rendering): street grid, block usage,
 * highway ring with tunnel and bridges, river, lanes for AI traffic, race routes and spawn
 * points. Everything is deterministic from a seed so visuals, physics, AI and tests agree.
 *
 * Axes: +X east, +Z south, Y up. Distances in metres.
 */
import { Vector3 } from 'three';
import { SeededRandom } from '@gtk/world';

// ------------------------------------------------------------------ dimensions

/** Number of grid road lines per axis (blocks = LINES - 1). */
export const LINES = 10;
/** Distance between road centre lines. */
export const PITCH = 100;
/** Asphalt width of a city street (2 lanes each way). */
export const ROAD_W = 16;
export const LANE_W = 3.6;
/** Sidewalk width inside each block. */
export const SIDEWALK = 3.5;
export const CURB_H = 0.15;
/** First road line coordinate (grid spans -HALF..HALF). */
export const HALF = ( ( LINES - 1 ) * PITCH ) / 2;
export const lineCoord = ( i: number ) => - HALF + i * PITCH;

/** Highway ring: rounded square at ±RING with corner radius RING_R, 2 lanes each way + median. */
export const RING = 620;
export const RING_R = 110;
export const HWY_W = 22;
export const HWY_LANE = 3.8;
/** River (east-west channel south of the city). */
export const RIVER_Z0 = HALF + 22, RIVER_Z1 = HALF + 56;
export const RIVER_BED = - 5, WATER_Y = - 2.6;
/** Mountain ridge in the north the ring tunnels through. */
export const MOUNTAIN_Z0 = - RING - 70, MOUNTAIN_Z1 = - RING + 46;
export const TUNNEL_X0 = - 420, TUNNEL_X1 = 420;
/** Connector streets: grid line indices that extend outwards to the ring (per side). */
export const CONNECTORS = { west: [ 2, 7 ], east: [ 2, 7 ], south: [ 3, 6 ] } as const;
export const WORLD_LIMIT = RING + 160;

export type BlockKind = 'downtown' | 'midrise' | 'lowrise' | 'parking' | 'plaza';

export interface Building {
	x: number; z: number;
	w: number; d: number; h: number;
	/** palette index for the facade shader */
	style: number;
	/** setback tower on top (0 = none) */
	crownH: number;
}

export interface Block {
	ix: number; iz: number;
	/** centre */
	x: number; z: number;
	/** inner size (inside the sidewalks) */
	size: number;
	kind: BlockKind;
	buildings: Building[];
}

export interface CityLayout {
	seed: number;
	blocks: Block[];
	/** Parking-lot blocks (drift zones). */
	parking: Block[];
}

/** Block height profile: tall downtown core, lower towards the edges. */
function blockKind( ix: number, iz: number, rng: SeededRandom ): BlockKind {

	const c = ( LINES - 2 ) / 2;
	const d = Math.max( Math.abs( ix - c ), Math.abs( iz - c ) );
	if ( ( ix === 1 && iz === 6 ) || ( ix === 6 && iz === 1 ) || ( ix === 7 && iz === 7 ) ) return 'parking';
	if ( ix === 4 && iz === 4 ) return 'plaza';
	if ( d < 1.6 ) return 'downtown';
	if ( d < 3 ) return rng.chance( 0.85 ) ? 'midrise' : 'parking';
	return rng.chance( 0.1 ) ? 'parking' : 'lowrise';

}

export function createLayout( seed = 7 ): CityLayout {

	const rng = new SeededRandom( seed );
	const blocks: Block[] = [];
	const inner = PITCH - ROAD_W - SIDEWALK * 2;
	for ( let iz = 0; iz < LINES - 1; iz ++ ) {

		for ( let ix = 0; ix < LINES - 1; ix ++ ) {

			const x = lineCoord( ix ) + PITCH / 2, z = lineCoord( iz ) + PITCH / 2;
			const kind = blockKind( ix, iz, rng );
			const block: Block = { ix, iz, x, z, size: inner, kind, buildings: [] };
			fillBlock( block, rng.fork( ix, iz ) );
			blocks.push( block );

		}

	}

	return { seed, blocks, parking: blocks.filter( ( b ) => b.kind === 'parking' ) };

}

function fillBlock( b: Block, rng: SeededRandom ): void {

	const s = b.size;
	if ( b.kind === 'parking' ) {

		// one kiosk building in a corner
		b.buildings.push( { x: b.x - s / 2 + 7, z: b.z - s / 2 + 6, w: 10, d: 8, h: 5, style: 5, crownH: 0 } );
		return;

	}

	if ( b.kind === 'plaza' ) {

		// two towers flanking an open plaza
		b.buildings.push( { x: b.x - s * 0.3, z: b.z - s * 0.3, w: 20, d: 20, h: 150, style: 0, crownH: 22 } );
		b.buildings.push( { x: b.x + s * 0.3, z: b.z + s * 0.3, w: 18, d: 18, h: 120, style: 2, crownH: 14 } );
		return;

	}

	const [ hMin, hMax, cells ] = b.kind === 'downtown' ? [ 55, 150, 2 ] : b.kind === 'midrise' ? [ 22, 60, 3 ] : [ 8, 22, 3 ];
	const cell = s / cells;
	for ( let i = 0; i < cells; i ++ ) {

		for ( let j = 0; j < cells; j ++ ) {

			// lowrise blocks leave a few gaps (small lots)
			if ( b.kind === 'lowrise' && rng.chance( 0.12 ) ) continue;
			const w = cell * rng.range( 0.72, 0.94 ), d = cell * rng.range( 0.72, 0.94 );
			const cx = b.x - s / 2 + cell * ( i + 0.5 ), cz = b.z - s / 2 + cell * ( j + 0.5 );
			// push buildings towards the street edge for a continuous street wall
			const ex = i === 0 ? - 1 : i === cells - 1 ? 1 : 0, ez = j === 0 ? - 1 : j === cells - 1 ? 1 : 0;
			const x = cx + ex * ( cell - w ) / 2, z = cz + ez * ( cell - d ) / 2;
			const h = Math.round( rng.range( hMin, hMax ) * ( b.kind === 'downtown' && rng.chance( 0.3 ) ? 1.25 : 1 ) );
			const crownH = h > 50 && rng.chance( 0.55 ) ? Math.round( rng.range( 6, 18 ) ) : 0;
			b.buildings.push( { x, z, w, d, h, style: rng.int( 0, 4 ), crownH } );

		}

	}

}

// ------------------------------------------------------------------ roads

export interface RoadSeg {
	/** axis the road runs along */
	axis: 'x' | 'z';
	/** fixed coordinate (centre line) */
	c: number;
	/** start / end along the axis (start < end) */
	a: number; b: number;
	width: number;
	kind: 'street' | 'connector';
}

/** City street segments between intersections plus connectors to the ring. */
export function roadSegments(): RoadSeg[] {

	const segs: RoadSeg[] = [];
	for ( let i = 0; i < LINES; i ++ ) {

		for ( let j = 0; j < LINES - 1; j ++ ) {

			const c = lineCoord( i ), a = lineCoord( j ) + ROAD_W / 2, b = lineCoord( j + 1 ) - ROAD_W / 2;
			segs.push( { axis: 'z', c, a, b, width: ROAD_W, kind: 'street' } );
			segs.push( { axis: 'x', c, a, b, width: ROAD_W, kind: 'street' } );

		}

	}

	const ringInner = RING - HWY_W / 2;
	for ( const i of CONNECTORS.west ) segs.push( { axis: 'x', c: lineCoord( i ), a: - ringInner, b: - HALF - ROAD_W / 2, width: ROAD_W, kind: 'connector' } );
	for ( const i of CONNECTORS.east ) segs.push( { axis: 'x', c: lineCoord( i ), a: HALF + ROAD_W / 2, b: ringInner, width: ROAD_W, kind: 'connector' } );
	for ( const i of CONNECTORS.south ) segs.push( { axis: 'z', c: lineCoord( i ), a: HALF + ROAD_W / 2, b: ringInner, width: ROAD_W, kind: 'connector' } );
	return segs;

}

/** Grid intersections (centre points). `edge` ones sit on the outer border road. */
export function intersections(): { i: number; j: number; x: number; z: number }[] {

	const out = [];
	for ( let j = 0; j < LINES; j ++ ) for ( let i = 0; i < LINES; i ++ ) out.push( { i, j, x: lineCoord( i ), z: lineCoord( j ) } );
	return out;

}

// ------------------------------------------------------------------ highway ring

/**
 * Closed centre-line polyline of the ring, clockwise when seen from above (east along the north
 * side). Points are ~`step` metres apart; corners are circular arcs.
 */
export function ringPath( offset = 0, step = 6 ): Vector3[] {

	const pts: Vector3[] = [];
	const r = RING_R + offset, e = RING + offset, s = RING - RING_R; // straight half-length
	const corners = [
		{ cx: s, cz: - s, a0: - Math.PI / 2 }, // NE: from north side heading east, turning south
		{ cx: s, cz: s, a0: 0 },
		{ cx: - s, cz: s, a0: Math.PI / 2 },
		{ cx: - s, cz: - s, a0: Math.PI }
	];
	const straights: [ number, number, number, number ][] = [
		[ - s, - e, s, - e ], // north, west → east
		[ e, - s, e, s ], // east, north → south
		[ s, e, - s, e ], // south, east → west
		[ - e, s, - e, - s ] // west, south → north
	];
	for ( let k = 0; k < 4; k ++ ) {

		const [ x0, z0, x1, z1 ] = straights[ k ];
		const len = Math.hypot( x1 - x0, z1 - z0 );
		const n = Math.max( 1, Math.round( len / step ) );
		for ( let i = 0; i < n; i ++ ) pts.push( new Vector3( x0 + ( x1 - x0 ) * i / n, 0, z0 + ( z1 - z0 ) * i / n ) );
		const c = corners[ k ];
		const arcN = Math.max( 4, Math.round( r * Math.PI / 2 / step ) );
		for ( let i = 0; i < arcN; i ++ ) {

			const a = c.a0 + ( Math.PI / 2 ) * ( i / arcN );
			pts.push( new Vector3( c.cx + Math.cos( a ) * r, 0, c.cz + Math.sin( a ) * r ) );

		}

	}

	return pts;

}

/** Height of the drivable surface at the ring (flat except nothing — bridges are level). */
export const inRiver = ( z: number ) => z > RIVER_Z0 && z < RIVER_Z1;
export const inTunnel = ( x: number, z: number ) => z < MOUNTAIN_Z1 + 2 && z > MOUNTAIN_Z0 - 2 && x > TUNNEL_X0 && x < TUNNEL_X1;

// ------------------------------------------------------------------ lanes (AI traffic)

export interface Lane {
	id: number;
	/** world-space polyline, in driving direction */
	points: Vector3[];
	/** cumulative length per point */
	dist: number[];
	length: number;
	closed: boolean;
	/** for grid lanes: road axis + direction and the intersection at the end */
	axis?: 'x' | 'z';
	dir?: 1 | - 1;
	endNode?: { i: number; j: number };
	startNode?: { i: number; j: number };
	/** lateral lane index 0 = inner (towards centre line) */
	slot: number;
}

function polyLane( id: number, points: Vector3[], closed: boolean, slot: number ): Lane {

	const dist = [ 0 ];
	for ( let i = 1; i < points.length; i ++ ) dist.push( dist[ i - 1 ] + points[ i ].distanceTo( points[ i - 1 ] ) );
	let length = dist[ dist.length - 1 ];
	if ( closed ) length += points[ points.length - 1 ].distanceTo( points[ 0 ] );
	return { id, points, dist, length, closed, slot };

}

/** Offset of lane `slot` (0 inner, 1 outer) from the road centre, for right-hand traffic. */
export const laneOffset = ( slot: number ) => LANE_W * ( slot + 0.5 ) + 0.2;

/**
 * Grid lanes: every street segment has two lanes per direction ending at a stop line before
 * the next intersection. Right-hand traffic: driving +X the lane is on the +Z side (south),
 * i.e. on the right of the direction of travel.
 */
export function gridLanes(): Lane[] {

	const lanes: Lane[] = [];
	let id = 0;
	const stop = ROAD_W / 2 + 6.5; // lane end (car centre) distance from intersection centre
	for ( let line = 0; line < LINES; line ++ ) {

		for ( let k = 0; k < LINES - 1; k ++ ) {

			for ( const axis of [ 'x', 'z' ] as const ) {

				for ( const dir of [ 1, - 1 ] as const ) {

					for ( const slot of [ 0, 1 ] ) {

						const c = lineCoord( line );
						const a = lineCoord( k ), b = lineCoord( k + 1 );
						const [ from, to ] = dir === 1 ? [ a + stop, b - stop ] : [ b - stop, a + stop ];
						// right-hand side of travel: for +X travel, right is +Z; for +Z travel, right is -X
						const side = axis === 'x' ? dir : - dir;
						const off = side * laneOffset( slot );
						const p0 = axis === 'x' ? new Vector3( from, 0, c + off ) : new Vector3( c + off, 0, from );
						const p1 = axis === 'x' ? new Vector3( to, 0, c + off ) : new Vector3( c + off, 0, to );
						const lane = polyLane( id ++, [ p0, p1 ], false, slot );
						lane.axis = axis;
						lane.dir = dir;
						const endK = dir === 1 ? k + 1 : k, startK = dir === 1 ? k : k + 1;
						lane.endNode = axis === 'x' ? { i: endK, j: line } : { i: line, j: endK };
						lane.startNode = axis === 'x' ? { i: startK, j: line } : { i: line, j: startK };
						lanes.push( lane );

					}

				}

			}

		}

	}

	return lanes;

}

/** Highway lanes: 2 clockwise (inner side) + 2 counter-clockwise (outer side). */
export function ringLanes( startId = 100000 ): Lane[] {

	const lanes: Lane[] = [];
	for ( const slot of [ 0, 1 ] ) {

		// clockwise travel (seen from above, +Z down): the right-hand side is the inside of the ring
		const cw = ringPath( - 1.4 - HWY_LANE * ( slot + 0.5 ) );
		lanes.push( polyLane( startId + slot, cw, true, slot ) );
		const ccw = ringPath( 1.4 + HWY_LANE * ( slot + 0.5 ) ).reverse();
		lanes.push( polyLane( startId + 2 + slot, ccw, true, slot ) );

	}

	return lanes;

}

/** Point + tangent along a lane at distance s. */
export function sampleLane( lane: Lane, s: number, out: Vector3, tangent?: Vector3 ): Vector3 {

	const { points, dist, length, closed } = lane;
	if ( closed ) s = ( ( s % length ) + length ) % length;
	else s = Math.max( 0, Math.min( length, s ) );
	// binary search
	let lo = 0, hi = points.length - 1;
	while ( hi - lo > 1 ) {

		const mid = ( lo + hi ) >> 1;
		if ( dist[ mid ] <= s ) lo = mid;
		else hi = mid;

	}

	let a = points[ lo ], b = points[ lo + 1 ] ?? points[ 0 ];
	let segStart = dist[ lo ];
	if ( s >= dist[ points.length - 1 ] ) {

		a = points[ points.length - 1 ];
		b = closed ? points[ 0 ] : a;
		segStart = dist[ points.length - 1 ];

	}

	const segLen = a.distanceTo( b ) || 1;
	const t = Math.min( 1, ( s - segStart ) / segLen );
	out.lerpVectors( a, b, t );
	if ( tangent ) {

		tangent.subVectors( b, a );
		if ( tangent.lengthSq() < 1e-6 ) tangent.subVectors( points[ points.length - 1 ], points[ Math.max( 0, points.length - 2 ) ] );
		tangent.normalize();

	}

	return out;

}

// ------------------------------------------------------------------ traffic light phases

/** Seconds per phase: green, yellow, all-red. */
export const LIGHT_TIMING = { green: 9, yellow: 2.4, allRed: 1.2 };
export const LIGHT_CYCLE = 2 * ( LIGHT_TIMING.green + LIGHT_TIMING.yellow + LIGHT_TIMING.allRed );

export type Signal = 'green' | 'yellow' | 'red';

/** Whether intersection (i, j) has traffic lights (border corners use stop-free flow). */
export const hasLights = ( i: number, j: number ) => ! ( ( i === 0 || i === LINES - 1 ) && ( j === 0 || j === LINES - 1 ) );

/** Signal shown to traffic travelling along `axis` at intersection (i, j) at time t. */
export function signalAt( i: number, j: number, axis: 'x' | 'z', t: number ): Signal {

	if ( ! hasLights( i, j ) ) return 'green';
	const { green, yellow, allRed } = LIGHT_TIMING;
	// green wave: offset proportional to position so platoons flow along the avenues
	const phase = ( ( t + ( i * 3.1 + j * 1.7 ) ) % LIGHT_CYCLE + LIGHT_CYCLE ) % LIGHT_CYCLE;
	const half = green + yellow + allRed;
	const local = axis === 'x' ? phase : ( phase + half ) % LIGHT_CYCLE;
	if ( local < green ) return 'green';
	if ( local < green + yellow ) return 'yellow';
	return 'red';

}

// ------------------------------------------------------------------ events

export interface RouteDef {
	id: string;
	name: string;
	kind: 'race' | 'trial';
	description: string;
	/** waypoints (x, z) — checkpoints are a subset (every point is a checkpoint) */
	points: [ number, number ][];
	laps: number;
	/** reward for winning / gold */
	reward: number;
	/** medal times in seconds (trials) */
	medals?: [ number, number, number ];
}

const L = lineCoord;

export const ROUTES: RouteDef[] = [
	{
		id: 'downtown-loop', name: 'Downtown Loop', kind: 'race', laps: 2, reward: 2500,
		description: 'Tight blocks around the tower district. Brake late, turn early.',
		points: [ [ L( 3 ), L( 3 ) ], [ L( 6 ), L( 3 ) ], [ L( 6 ), L( 6 ) ], [ L( 5 ), L( 6 ) ], [ L( 5 ), L( 5 ) ], [ L( 3 ), L( 5 ) ] ]
	},
	{
		id: 'grid-runner', name: 'Grid Runner', kind: 'race', laps: 1, reward: 4000,
		description: 'A sprint across the whole grid and back along the avenues.',
		points: [ [ L( 1 ), L( 1 ) ], [ L( 8 ), L( 1 ) ], [ L( 8 ), L( 4 ) ], [ L( 2 ), L( 4 ) ], [ L( 2 ), L( 8 ) ], [ L( 8 ), L( 8 ) ], [ L( 8 ), L( 6 ) ], [ L( 1 ), L( 6 ) ] ]
	},
	{
		id: 'ring-sprint', name: 'Ring Road Sprint', kind: 'race', laps: 1, reward: 6000,
		description: 'Full highway loop: the mountain tunnel, two river bridges and long sweepers.',
		points: ringWaypoints()
	},
	{
		id: 'trial-avenue', name: 'Avenue Dash', kind: 'trial', laps: 1, reward: 1500, medals: [ 52, 60, 72 ],
		description: 'Point to point down the central avenues against the clock.',
		points: [ [ L( 0 ), L( 2 ) ], [ L( 9 ), L( 2 ) ], [ L( 9 ), L( 7 ) ], [ L( 4 ), L( 7 ) ] ]
	},
	{
		id: 'trial-river', name: 'River Run', kind: 'trial', laps: 1, reward: 3000, medals: [ 60, 70, 84 ],
		description: 'Out over the bridge, along the riverside highway and back into town.',
		points: [ [ L( 3 ), L( 6 ) ], [ L( 3 ), L( 9 ) ], [ L( 3 ), RING ], [ RING - RING_R * 0.3, RING - RING_R * 0.3 ], [ RING, L( 7 ) ], [ L( 9 ), L( 7 ) ], [ L( 6 ), L( 7 ) ] ]
	}
];

function ringWaypoints(): [ number, number ][] {

	const path = ringPath( - 1.4 - HWY_LANE );
	const out: [ number, number ][] = [];
	// start on the south side heading west → clockwise order is east→south→west on the path;
	// sample every ~70 m
	let acc = 0;
	for ( let i = 1; i < path.length; i ++ ) {

		acc += path[ i ].distanceTo( path[ i - 1 ] );
		if ( acc > 70 ) {

			out.push( [ Math.round( path[ i ].x ), Math.round( path[ i ].z ) ] );
			acc = 0;

		}

	}

	return out;

}

/** Drift zones: parking-lot blocks + the big plaza. */
export interface DriftZone { id: string; name: string; x: number; z: number; size: number; reward: number }

export function driftZones( layout: CityLayout ): DriftZone[] {

	const names = [ 'Neon Lot', 'Harbor Lot', 'Night Market Lot', 'Depot Lot', 'Arcade Lot' ];
	return layout.parking.slice( 0, 4 ).map( ( b, i ) => ( { id: 'drift-' + i, name: names[ i ], x: b.x, z: b.z, size: b.size, reward: 2000 + i * 500 } ) );

}

/** Where the player starts in free roam: on a street next to the plaza, heading north. */
export const SPAWN = { x: lineCoord( 4 ) + laneOffset( 0 ) - 0.4, z: lineCoord( 5 ) - 20, heading: Math.PI };

/** Is (x, z) on any drivable road surface (approx.)? Used for respawns / spawn validation. */
export function onRoad( x: number, z: number ): boolean {

	const half = ROAD_W / 2;
	if ( Math.abs( x ) <= HALF + half && Math.abs( z ) <= HALF + half ) {

		const dx = Math.abs( ( ( x + HALF ) % PITCH + PITCH ) % PITCH );
		const dz = Math.abs( ( ( z + HALF ) % PITCH + PITCH ) % PITCH );
		return Math.min( dx, PITCH - dx ) <= half || Math.min( dz, PITCH - dz ) <= half;

	}

	return false;

}
