import { defineServer, defineRoom, type Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { GameRoom, type GameRoomOptions } from './GameRoom.ts';

export { GameRoom };

/**
 * Start the reference multiplayer server.
 *
 *   npm run server            # port 2567
 *   PORT=3000 npm run server
 */
export async function startServer( port = 2567, roomOptions: GameRoomOptions = {} ): Promise<Server> {

	const server = defineServer( {
		transport: new WebSocketTransport( { pingInterval: 5000 } ),
		rooms: {
			game: defineRoom( GameRoom, roomOptions )
		}
	} );
	await server.listen( port );
	return server;

}

const isMain = import.meta.url === `file://${process.argv[ 1 ]}` || process.argv[ 1 ]?.endsWith( 'server/index.ts' );
if ( isMain ) {

	const port = Number( process.env.PORT ?? 2567 );
	const demoItems = Array.from( { length: 8 }, ( _, i ) => {

		const a = ( i / 8 ) * Math.PI * 2;
		return { id: `crystal-${i}`, kind: 'crystal', x: Math.cos( a ) * 14, y: 0, z: Math.sin( a ) * 14 };

	} );
	startServer( port, { items: demoItems, respawnSeconds: 15 } ).then( () => {

		console.log( `[game-toolkit] Colyseus server listening on ws://localhost:${port}` );

	} );

}
