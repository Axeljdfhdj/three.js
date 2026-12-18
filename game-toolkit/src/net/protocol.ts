/**
 * Message contract shared by the client (`src/net`) and the reference server (`server/`).
 * Keep payloads small and flat; they are MsgPack-encoded by Colyseus.
 */
export const Msg = {
	/** Client → server: own transform + animation state (sent at `sendRate`). */
	State: 'state',
	/** Client → server: request to pick up a world item by id. */
	Pickup: 'pickup',
	Chat: 'chat',
	/** Client → server ping; server answers with `Pong` echoing `t`. */
	Ping: 'ping',
	Pong: 'pong',
	/** Server → client: someone picked up an item. */
	PickedUp: 'pickedUp'
} as const;

export interface StateMessage {
	x: number;
	y: number;
	z: number;
	/** Yaw in radians. */
	ry: number;
	/** Animation / move state name ("idle", "run", ...). */
	anim: string;
}

export interface ChatMessage {
	from?: string;
	text: string;
}

export interface PickedUpMessage {
	itemId: string;
	by: string;
}

/** Shape of a player in the synchronized room state (see server/GameState.ts). */
export interface NetPlayer {
	name: string;
	color: number;
	x: number;
	y: number;
	z: number;
	ry: number;
	anim: string;
}

export interface NetItem {
	kind: string;
	x: number;
	y: number;
	z: number;
}
