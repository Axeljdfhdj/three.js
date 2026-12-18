import { BoxGeometry, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, PlaneGeometry, Group, type Material } from 'three';
import { SeededRandom } from './random.ts';

export const Tile = { Empty: 0, Floor: 1, Wall: 2, Door: 3 } as const;

export interface Room { x: number; y: number; w: number; h: number; cx: number; cy: number }

export interface DungeonOptions {
	width?: number;
	height?: number;
	seed?: number | string;
	maxRooms?: number;
	minRoomSize?: number;
	maxRoomSize?: number;
	/** Extra random corridors creating loops (0..1). Default 0.15. */
	loopChance?: number;
}

/**
 * Grid dungeon generator: non-overlapping rooms connected in a chain by L-shaped corridors,
 * plus optional loops, surrounded by walls. Pure data (`grid`, `rooms`), so it works for
 * 2D, 3D, server-side or saved games; build 3D geometry with `buildDungeonMesh`.
 */
export class Dungeon {

	readonly width: number;
	readonly height: number;
	readonly grid: Uint8Array;
	readonly rooms: Room[] = [];

	constructor( options: DungeonOptions = {} ) {

		this.width = options.width ?? 48;
		this.height = options.height ?? 48;
		this.grid = new Uint8Array( this.width * this.height );
		const rng = new SeededRandom( options.seed ?? 1 );
		const minS = options.minRoomSize ?? 4, maxS = options.maxRoomSize ?? 10;

		for ( let attempt = 0; attempt < ( options.maxRooms ?? 14 ) * 8 && this.rooms.length < ( options.maxRooms ?? 14 ); attempt ++ ) {

			const w = rng.int( minS, maxS ), h = rng.int( minS, maxS );
			const x = rng.int( 1, this.width - w - 2 ), y = rng.int( 1, this.height - h - 2 );
			const overlaps = this.rooms.some( ( r ) => x <= r.x + r.w + 1 && x + w + 1 >= r.x && y <= r.y + r.h + 1 && y + h + 1 >= r.y );
			if ( overlaps ) continue;
			const room = { x, y, w, h, cx: Math.floor( x + w / 2 ), cy: Math.floor( y + h / 2 ) };
			this.carveRect( x, y, w, h );
			if ( this.rooms.length ) this.corridor( this.rooms[ this.rooms.length - 1 ], room, rng );
			this.rooms.push( room );

		}

		const loops = options.loopChance ?? 0.15;
		for ( let i = 0; i < this.rooms.length; i ++ ) if ( rng.chance( loops ) ) this.corridor( this.rooms[ i ], rng.pick( this.rooms ), rng );

		// Walls around every floor tile.
		for ( let y = 0; y < this.height; y ++ ) for ( let x = 0; x < this.width; x ++ ) {

			if ( this.get( x, y ) !== Tile.Empty ) continue;
			for ( let dy = - 1; dy <= 1; dy ++ ) for ( let dx = - 1; dx <= 1; dx ++ ) {

				if ( this.get( x + dx, y + dy ) === Tile.Floor ) this.set( x, y, Tile.Wall );

			}

		}

	}

	get( x: number, y: number ): number {

		if ( x < 0 || y < 0 || x >= this.width || y >= this.height ) return Tile.Empty;
		return this.grid[ y * this.width + x ];

	}

	set( x: number, y: number, v: number ): void {

		if ( x < 0 || y < 0 || x >= this.width || y >= this.height ) return;
		this.grid[ y * this.width + x ] = v;

	}

	private carveRect( x: number, y: number, w: number, h: number ): void {

		for ( let j = y; j < y + h; j ++ ) for ( let i = x; i < x + w; i ++ ) this.set( i, j, Tile.Floor );

	}

	private corridor( a: Room, b: Room, rng: SeededRandom ): void {

		const horizontalFirst = rng.chance( 0.5 );
		const hLine = ( x0: number, x1: number, y: number ) => {

			for ( let x = Math.min( x0, x1 ); x <= Math.max( x0, x1 ); x ++ ) this.set( x, y, Tile.Floor );

		};

		const vLine = ( y0: number, y1: number, x: number ) => {

			for ( let y = Math.min( y0, y1 ); y <= Math.max( y0, y1 ); y ++ ) this.set( x, y, Tile.Floor );

		};

		if ( horizontalFirst ) {

			hLine( a.cx, b.cx, a.cy );
			vLine( a.cy, b.cy, b.cx );

		} else {

			vLine( a.cy, b.cy, a.cx );
			hLine( a.cx, b.cx, b.cy );

		}

	}

	/** World position (center of tile) for a grid cell. */
	tileToWorld( x: number, y: number, cellSize = 2 ): { x: number; z: number } {

		return { x: ( x - this.width / 2 + 0.5 ) * cellSize, z: ( y - this.height / 2 + 0.5 ) * cellSize };

	}

	/** Breadth-first flood count of reachable floor tiles from a room (connectivity check). */
	reachableFloorCount( from: Room = this.rooms[ 0 ] ): number {

		const seen = new Uint8Array( this.grid.length );
		const q = [ from.cy * this.width + from.cx ];
		seen[ q[ 0 ] ] = 1;
		let count = 0;
		while ( q.length ) {

			const i = q.pop()!;
			count ++;
			const x = i % this.width, y = Math.floor( i / this.width );
			for ( const [ dx, dy ] of [ [ 1, 0 ], [ - 1, 0 ], [ 0, 1 ], [ 0, - 1 ] ] ) {

				const nx = x + dx, ny = y + dy, ni = ny * this.width + nx;
				if ( this.get( nx, ny ) === Tile.Floor && ! seen[ ni ] ) {

					seen[ ni ] = 1;
					q.push( ni );

				}

			}

		}

		return count;

	}

}

/** Floor plane + instanced wall blocks for a dungeon (2 draw calls). */
export function buildDungeonMesh( dungeon: Dungeon, options: { cellSize?: number; wallHeight?: number; floorMaterial?: Material; wallMaterial?: Material } = {} ): Group {

	const cell = options.cellSize ?? 2;
	const wh = options.wallHeight ?? 3;
	const group = new Group();
	group.name = 'Dungeon';
	const floor = new Mesh( new PlaneGeometry( dungeon.width * cell, dungeon.height * cell ).rotateX( - Math.PI / 2 ), options.floorMaterial ?? new MeshStandardMaterial( { color: 0x6b6358, roughness: 0.9 } ) );
	floor.receiveShadow = true;
	floor.name = 'DungeonFloor';
	group.add( floor );
	let walls = 0;
	for ( const v of dungeon.grid ) if ( v === Tile.Wall ) walls ++;
	const wallMesh = new InstancedMesh( new BoxGeometry( cell, wh, cell ), options.wallMaterial ?? new MeshStandardMaterial( { color: 0x8a8378, roughness: 0.8 } ), walls );
	const m = new Matrix4();
	let k = 0;
	for ( let y = 0; y < dungeon.height; y ++ ) for ( let x = 0; x < dungeon.width; x ++ ) {

		if ( dungeon.get( x, y ) !== Tile.Wall ) continue;
		const p = dungeon.tileToWorld( x, y, cell );
		m.makeTranslation( p.x, wh / 2, p.z );
		wallMesh.setMatrixAt( k ++, m );

	}

	wallMesh.castShadow = wallMesh.receiveShadow = true;
	wallMesh.name = 'DungeonWalls';
	wallMesh.computeBoundingSphere();
	group.add( wallMesh );
	return group;

}
