/**
 * Optional multiplayer: joins the reference Colyseus room, shows other players as tinted,
 * animated robots (interpolated), streams the local pose, and makes crystals server-owned.
 */
import { Color, type Mesh, type Material, type Scene } from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { Msg, NetworkClient, RemoteEntities, type PickedUpMessage } from '@gtk/net';
import type { AnimationSystem, CharacterAnimator } from '@gtk/animation';
import { createRobot, type Player } from './player.ts';

export interface NetSession {
	client: NetworkClient;
	remotes: RemoteEntities;
	update(): void;
	leave(): Promise<void>;
}

export interface NetDeps {
	scene: Scene;
	gltf: GLTF;
	animation: AnimationSystem;
	player: Player;
	name: string;
	/** Server says an item exists / disappeared. */
	onItem: ( id: string, available: boolean ) => void;
	/** The server confirmed a pickup (by anyone). */
	onPickedUp: ( msg: PickedUpMessage, byMe: boolean ) => void;
	onPlayers: ( count: number ) => void;
}

export function defaultServerUrl(): string {

	const params = new URLSearchParams( location.search );
	return params.get( 'server' ) ?? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.hostname || 'localhost'}:2567`;

}

export async function joinMultiplayer( url: string, deps: NetDeps ): Promise<NetSession> {

	const { player } = deps;
	const p = player.position;
	const client = await NetworkClient.connect( { url, options: { name: deps.name, x: p.x, y: p.y, z: p.z }, timeout: 4000 } );
	const animators = new Map<string, CharacterAnimator>();

	const remotes = new RemoteEntities( {
		create: ( id, data ) => {

			const robot = createRobot( deps.gltf, 1.8 );
			const color = new Color( data.color );
			robot.root.traverse( ( o ) => {

				const mesh = o as Mesh;
				const m = mesh.material as Material & { color?: Color } | undefined;
				if ( mesh.isMesh && m?.color ) {

					const c = m.clone() as Material & { color: Color };
					c.color.lerp( color, 0.6 );
					mesh.material = c;

				}

			} );
			robot.root.name = `remote-${id}`;
			deps.scene.add( robot.root );
			deps.animation.add( robot.animator );
			animators.set( id, robot.animator );
			return robot.root;

		},
		destroy: ( e ) => {

			e.object.removeFromParent();
			const a = animators.get( e.id );
			if ( a ) deps.animation.remove( a );
			animators.delete( e.id );

		},
		onAnimation: ( e, anim ) => {

			const a = animators.get( e.id );
			if ( ! a ) return;
			a.setSpeed( anim === 'run' ? 1 : anim === 'walk' || anim === 'crouch' ? 0.5 : 0 );
			if ( anim === 'jump' ) a.play( 'jump', { loop: false, fade: 0.1, timeScale: 1.4 } );
			if ( anim === 'death' ) a.play( 'death', { loop: false, hold: true } );

		}
	} );

	const countPlayers = () => deps.onPlayers( client.state.players.size );
	client.events.on( 'playerAdded', ( { sessionId, player: data, isLocal } ) => {

		if ( ! isLocal ) remotes.upsert( sessionId, data );
		countPlayers();

	} );
	client.events.on( 'playerChanged', ( { sessionId, player: data, isLocal } ) => {

		if ( ! isLocal ) remotes.upsert( sessionId, data );

	} );
	client.events.on( 'playerRemoved', ( { sessionId } ) => {

		remotes.remove( sessionId );
		countPlayers();

	} );
	client.events.on( 'itemAdded', ( { id } ) => deps.onItem( id, true ) );
	client.events.on( 'itemRemoved', ( { id } ) => deps.onItem( id, false ) );
	client.events.on( 'message', ( { type, payload } ) => {

		if ( type === Msg.PickedUp ) {

			const msg = payload as PickedUpMessage;
			deps.onPickedUp( msg, msg.by === client.sessionId );

		}

	} );

	return {
		client,
		remotes,
		update() {

			const pos = player.position;
			client.sendState( { x: pos.x, y: pos.y, z: pos.z, ry: player.model.rotation.y, anim: player.animState } );
			remotes.update();

		},
		async leave() {

			for ( const id of [ ...remotes.entities.keys() ] ) remotes.remove( id );
			await client.leave();

		}
	};

}
