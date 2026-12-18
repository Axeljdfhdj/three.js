/**
 * Minimal starter: first-person walker on a physics floor with a few dynamic boxes, lighting,
 * keyboard / mouse / gamepad / touch input and a pause menu. Copy with `npm run new-game -- <name>`.
 *
 * Only the modules imported here end up in the bundle: add `@gtk/ai`, `@gtk/navigation`,
 * `@gtk/net`, ... when the game needs them (see CLAUDE.md).
 */
import { BoxGeometry, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import { Game } from '@gtk/core';
import { InputSystem } from '@gtk/input';
import { CharacterBody, PhysicsWorld } from '@gtk/physics';
import { CameraDirector, FirstPersonCamera } from '@gtk/camera';
import { FirstPersonController } from '@gtk/movement';
import { LightingRig } from '@gtk/lighting';
import { MenuScreen, UIManager } from '@gtk/ui';
import { enableShadows } from '@gtk/perf';

async function main(): Promise<void> {

	const game = new Game( { container: document.getElementById( 'app' )! } );

	const { input } = await game.addSystem( new InputSystem() );
	const ui = await game.addSystem( new UIManager( { input } ) );
	const physics = await game.addSystem( await PhysicsWorld.create() );
	const director = await game.addSystem( new CameraDirector() );
	await game.addSystem( new LightingRig( { preset: 'day', shadows: 'medium' } ) );

	// Level: a static floor and some dynamic boxes.
	const floor = new Mesh( new BoxGeometry( 60, 1, 60 ), new MeshStandardMaterial( { color: 0x5d7a4a } ) );
	floor.position.y = - 0.5;
	floor.receiveShadow = true;
	game.scene.add( floor );
	physics.addMesh( floor, { type: 'fixed' } );
	for ( let i = 0; i < 12; i ++ ) {

		const box = new Mesh( new BoxGeometry( 1, 1, 1 ), new MeshStandardMaterial( { color: 0xc8a165 } ) );
		box.position.set( ( i % 4 ) * 1.2 - 1.8, 0.5 + Math.floor( i / 4 ) * 1.05, - 6 );
		enableShadows( box );
		game.scene.add( box );
		physics.addMesh( box, { type: 'dynamic', density: 0.5 } );

	}

	// Player: Rapier character body + first-person controller and camera.
	const body = new CharacterBody( physics, { position: new Vector3( 0, 1, 4 ), radius: 0.35, height: 1.8 } );
	let controller: FirstPersonController;
	const camera = new FirstPersonCamera( { eye: () => controller.eyePosition, look: input } );
	controller = new FirstPersonController( { input, motor: body, camera } );
	director.add( camera ).setMode( 'firstPerson', 0 );
	await game.addSystem( controller );

	// Menus: the UI pauses the game while a screen is open.
	const play = () => {

		ui.clear();
		input.requestPointerLock();

	};
	const pauseMenu = () => new MenuScreen( 'Paused', [ { label: 'Resume', primary: true, action: play } ], { onBack: play } );
	await game.addSystem( {
		name: 'script', priority: 700,
		update: () => {

			if ( ! ui.top && input.wasPressed( 'pause' ) ) {

				input.exitPointerLock();
				ui.push( pauseMenu() );

			}

		}
	} );

	ui.push( new MenuScreen( '__TITLE__', [ { label: 'Play', primary: true, action: play } ], { canGoBack: false } ) );
	game.start();

	// Debug / test hook (see tests/e2e/run.mjs for how the demo uses one).
	Object.assign( window, { __game: { game, physics, input, ui, body, camera, controller } } );

}

main().catch( ( e ) => {

	console.error( e );
	document.body.textContent = `Failed to start: ${e instanceof Error ? e.message : String( e )}`;

} );
