import { schema, t, type SchemaType } from '@colyseus/schema';

/** A connected player (synchronized to every client). */
export const Player = schema( {
	name: t.string().default( 'Player' ),
	color: t.uint32().default( 0xffffff ),
	x: t.float32(),
	y: t.float32(),
	z: t.float32(),
	ry: t.float32(),
	anim: t.string().default( 'idle' ),
	/** Server-only: last accepted update time (ms), not synchronized. */
	lastUpdate: t.number().noSync().default( 0 )
}, 'Player' );
export type Player = SchemaType<typeof Player>;

/** A pickup in the shared world. */
export const Item = schema( {
	kind: t.string(),
	x: t.float32(),
	y: t.float32(),
	z: t.float32()
}, 'Item' );
export type Item = SchemaType<typeof Item>;

export const GameState = schema( {
	players: t.map( Player ),
	items: t.map( Item ),
	/** World seed so every client generates the same procedural world. */
	seed: t.uint32().default( 1337 )
}, 'GameState' );
export type GameState = SchemaType<typeof GameState>;
