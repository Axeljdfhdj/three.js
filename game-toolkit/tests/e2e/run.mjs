#!/usr/bin/env node
/**
 * End-to-end test of the demo in headless Chromium (software WebGL via SwiftShader).
 *
 *   npm run build && npm run test:e2e
 *
 * Starts `vite preview` for dist/demo and the reference Colyseus server, then drives real
 * pages with keyboard, mouse, a mocked gamepad, touch pointer events and two networked
 * clients. Each check is reported; screenshots go to test-results/e2e/.
 * Set PW_CHROMIUM=/path/to/chrome to use a specific browser binary. Playwright is not a declared
 * dependency (it is large and often installed globally): `npm i -D playwright && npx playwright install chromium`.
 */
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '../..' );
const require = createRequire( import.meta.url );
const outDir = path.join( root, 'test-results', 'e2e' );
mkdirSync( outDir, { recursive: true } );

if ( ! existsSync( path.join( root, 'dist/demo/index.html' ) ) ) {

	console.error( 'dist/demo not found: run `npm run build` first.' );
	process.exit( 1 );

}

let chromium;
try {

	( { chromium } = require( 'playwright' ) );

} catch {

	console.error( 'Playwright not found. Install it once with: npm i -D playwright && npx playwright install chromium' );
	process.exit( 1 );

}

const { preview } = await import( 'vite' );
const { tsImport } = await import( 'tsx/esm/api' );

const WEB_PORT = 4174, NET_PORT = 2568;
const { createGameConfig } = await tsImport( path.join( root, 'vite.config.base.ts' ), import.meta.url );
const web = await preview( { ...createGameConfig( path.join( root, 'games/demo' ) ), configFile: false, logLevel: 'error', preview: { port: WEB_PORT, strictPort: true } } );
const { startServer } = await tsImport( path.join( root, 'server/index.ts' ), import.meta.url );
const demoItems = Array.from( { length: 8 }, ( _, i ) => ( { id: `crystal-${i}`, kind: 'crystal', x: Math.cos( i / 8 * Math.PI * 2 ) * 14, y: 0, z: Math.sin( i / 8 * Math.PI * 2 ) * 14 } ) );
const netServer = await startServer( NET_PORT, { items: demoItems, respawnSeconds: 30 } );

const URL_BASE = `http://localhost:${WEB_PORT}/?test&fresh&quality=low&server=ws://localhost:${NET_PORT}`;
const browser = await chromium.launch( {
	executablePath: process.env.PW_CHROMIUM || undefined,
	args: [ '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required' ]
} );

const results = [];
let failures = 0;
function check( name, ok, detail = '' ) {

	results.push( { name, ok: !! ok, detail } );
	if ( ! ok ) failures ++;
	console.log( `${ok ? '✓' : '✗'} ${name}${detail ? `  — ${detail}` : ''}` );

}

const IGNORED = /GPU stall due to ReadPixels|GL Driver Message|Automatic fallback to software WebGL|THREE\.WebGLRenderer: .*extension/;
async function openPage( options = {}, query = '' ) {

	const context = await browser.newContext( { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, ...options } );
	const page = await context.newPage();
	const errors = [];
	page.on( 'console', ( m ) => {

		if ( ( m.type() === 'error' || m.type() === 'warning' ) && ! IGNORED.test( m.text() ) ) errors.push( `[${m.type()}] ${m.text()}` );

	} );
	page.on( 'pageerror', ( e ) => errors.push( `[pageerror] ${e.message}` ) );
	const t0 = Date.now();
	await page.goto( URL_BASE + query );
	await page.waitForFunction( () => document.body.dataset.ready === 'true', null, { timeout: 120000 } );
	return { page, context, errors, bootMs: Date.now() - t0 };

}

const state = ( page ) => page.evaluate( () => window.__demo.state() );
const wait = ( page, ms ) => page.waitForTimeout( ms );
/**
 * Press + release, then wait until the game has rendered two more frames. Software rendering
 * can drop to a few fps, and taps that fall within the same frame merge into one.
 */
async function frames( page, n ) {

	const frame = await page.evaluate( () => window.__demo.game.loop.frame );
	await page.waitForFunction( ( [ f, k ] ) => window.__demo.game.loop.frame >= f + k, [ frame, n ], { polling: 16, timeout: 30000 } );

}

async function tap( page, key ) {

	await page.keyboard.press( key );
	await frames( page, 2 );

}

/**
 * Wait until the game has simulated `seconds` more seconds. Software rendering runs at a few fps
 * and the loop clamps each frame to 0.1 s, so simulated time runs far slower than wall time.
 */
async function simWait( page, seconds, timeout = 90000 ) {

	const t0 = await page.evaluate( () => window.__demo.game.loop.elapsed );
	await page.waitForFunction( ( [ t, s ] ) => window.__demo.game.loop.elapsed >= t + s, [ t0, seconds ], { polling: 30, timeout } );

}

/** Hold a key for `seconds` of simulated time. */
async function hold( page, key, seconds ) {

	await page.keyboard.down( key );
	await simWait( page, seconds );
	await page.keyboard.up( key );

}

async function waitFor( page, fn, arg, timeout = 30000 ) {

	try {

		await page.waitForFunction( fn, arg, { timeout, polling: 100 } );
		return true;

	} catch {

		return false;

	}

}

const teleport = ( page, x, z, yawFacing ) => page.evaluate( ( [ x, z, f ] ) => {

	const d = window.__demo;
	const y = d.world.heightAt( x, z ) + 0.3;
	d.player.body.teleport( new d.player.position.constructor( x, y, z ) );
	if ( f !== undefined ) d.player.third.facing = f;

}, [ x, z, yawFacing ] );

try {

	// ================================================================ single player
	const A = await openPage();
	const { page } = A;
	check( 'boots without console errors', A.errors.length === 0, A.errors.slice( 0, 5 ).join( ' | ' ) || `ready in ${A.bootMs} ms` );
	const boot = await page.evaluate( () => ( { navOk: window.__demo.navOk, navMs: window.__demo.navMs, ...window.__demo.state() } ) );
	check( 'navmesh generated', boot.navOk, `${boot.navMs} ms` );
	check( 'main menu shown, game paused', boot.screen === 'Game Toolkit' && boot.paused );
	await page.screenshot( { path: path.join( outDir, '01-menu.png' ) } );

	// keyboard menu navigation: down to Settings (index 3), open, back, up to Play, confirm
	for ( let i = 0; i < 3; i ++ ) await tap( page, 'ArrowDown' );
	await tap( page, 'Enter' );
	await wait( page, 500 );
	check( 'keyboard nav opens Settings', ( await state( page ) ).screen === 'Settings' );
	await page.screenshot( { path: path.join( outDir, '02-settings.png' ) } );
	await tap( page, 'Escape' );
	await wait( page, 500 );
	for ( let i = 0; i < 3; i ++ ) await tap( page, 'ArrowUp' );
	await tap( page, 'Enter' );
	await wait( page, 800 );
	let s = await state( page );
	check( 'Play starts the game', s.playing && s.screen === null && ! s.paused );
	check( 'player grounded on terrain', s.player.grounded, `y=${s.player.y.toFixed( 2 )}` );

	// movement: W moves along the camera's forward direction. Speeds are measured against *simulated*
	// time: software rendering runs ~10 fps and the loop's spiral-of-death guard drops time.
	const before = s;
	await hold( page, 'KeyW', 1.5 );
	s = await state( page );
	const walkDist = Math.hypot( s.player.x - before.player.x, s.player.z - before.player.z );
	const walkSpeed = walkDist / ( s.simTime - before.simTime );
	// camera-relative: forward for yaw ψ is (-sin ψ, -cos ψ)
	const fwdDot = ( ( s.player.x - before.player.x ) * - Math.sin( before.cameraYaw ) + ( s.player.z - before.player.z ) * - Math.cos( before.cameraYaw ) ) / ( walkDist || 1 );
	check( 'W walks camera-forward (physics character)', fwdDot > 0.9 && walkSpeed > 1.8 && walkSpeed < 3.5, `${walkDist.toFixed( 2 )} m, ${walkSpeed.toFixed( 2 )} m/s simulated (walkSpeed 3.2), alignment ${fwdDot.toFixed( 2 )}, yaw ${before.cameraYaw.toFixed( 2 )}` );
	const b2 = s;
	await page.keyboard.down( 'ShiftLeft' );
	await hold( page, 'KeyW', 1.5 );
	await page.keyboard.up( 'ShiftLeft' );
	s = await state( page );
	const runSpeed = Math.hypot( s.player.x - b2.player.x, s.player.z - b2.player.z ) / ( s.simTime - b2.simTime );
	check( 'sprinting is faster than walking', runSpeed > walkSpeed * 1.4, `${runSpeed.toFixed( 2 )} m/s simulated (runSpeed 6.5)` );

	const y0 = s.player.y;
	await page.keyboard.press( 'Space' );
	// track the peak height in-page over 1.5 s of simulated time
	const yJump = await page.evaluate( () => new Promise( ( resolve ) => {

		const d = window.__demo, t0 = d.game.loop.elapsed;
		let peak = - Infinity;
		const id = setInterval( () => {

			peak = Math.max( peak, d.player.position.y );
			if ( d.game.loop.elapsed > t0 + 1.5 ) {

				clearInterval( id );
				resolve( peak );

			}

		}, 10 );

	} ) );
	await simWait( page, 0.3 );
	s = await state( page );
	check( 'Space jumps and lands', yJump > y0 + 0.4 && s.player.grounded, `peak sample +${( yJump - y0 ).toFixed( 2 )} m` );

	await page.mouse.move( 640, 360 );
	await page.screenshot( { path: path.join( outDir, '03-third-person.png' ) } );
	await tap( page, 'KeyV' );
	await wait( page, 700 );
	s = await state( page );
	check( 'V switches to first person', s.player.view === 'first' );
	await page.screenshot( { path: path.join( outDir, '04-first-person.png' ) } );
	await tap( page, 'KeyV' );
	await wait( page, 500 );

	// interaction + inventory: crystal-0 is at (14, 0)
	await teleport( page, 12.6, 0, Math.PI / 2 );
	const focused = await waitFor( page, () => window.__demo.state().focus === 'Collect crystal' );
	check( 'crystal gets interaction focus + prompt', focused, ( await state( page ) ).focus ?? 'no focus' );
	await tap( page, 'KeyE' );
	await wait( page, 300 );
	s = await state( page );
	check( 'E collects crystal into inventory', s.crystals === 1 && s.availableCrystals === 7 );
	check( 'pickup spawned particles', s.particles > 0, `${s.particles} live particles` );
	await tap( page, 'Tab' );
	await wait( page, 500 );
	s = await state( page );
	check( 'Tab opens inventory screen', s.screen === 'Inventory' && s.paused );
	await page.screenshot( { path: path.join( outDir, '05-inventory.png' ) } );
	await tap( page, 'Escape' );
	await wait( page, 500 );
	check( 'Escape closes inventory', ( await state( page ) ).screen === null );

	// physics prop: punch the crate stack (crates start around x=8..11, z=6)
	await teleport( page, 6.6, 6, Math.PI / 2 );
	await simWait( page, 0.5 );
	const cratePositions = () => page.evaluate( () => {

		const out = [];
		window.__demo.game.scene.traverse( ( o ) => o.name === 'crate' && out.push( o.position.toArray() ) );
		return out;

	} );
	const crateBefore = await cratePositions();
	await page.mouse.click( 640, 360 );
	await simWait( page, 1.2 );
	const crateAfter = await cratePositions();
	const crateMove = Math.max( ...crateAfter.map( ( p, i ) => Math.hypot( p[ 0 ] - crateBefore[ i ][ 0 ], p[ 1 ] - crateBefore[ i ][ 1 ], p[ 2 ] - crateBefore[ i ][ 2 ] ) ) );
	check( 'punch applies impulse to a Rapier crate', crateMove > 0.3, `max crate displacement ${crateMove.toFixed( 2 )} m` );
	await page.screenshot( { path: path.join( outDir, '05b-punch.png' ) } );

	// save / load roundtrip
	await tap( page, 'F5' );
	await wait( page, 300 );
	const saved = ( await state( page ) ).player;
	await hold( page, 'KeyA', 0.8 );
	await tap( page, 'F9' );
	await wait( page, 400 );
	s = await state( page );
	check( 'F5/F9 quick save + load restores position', Math.hypot( s.player.x - saved.x, s.player.z - saved.z ) < 0.5, `Δ=${Math.hypot( s.player.x - saved.x, s.player.z - saved.z ).toFixed( 2 )} m` );
	check( 'page did not reload on F5', await page.evaluate( () => !! window.__demo ) );

	// NPC: stand in front of guard 0 and wait for chase/attack
	const g = ( await state( page ) ).guards[ 0 ];
	await page.evaluate( ( [ gx, gz ] ) => {

		const d = window.__demo;
		const npc = d.npcs.guards[ 0 ].npc;
		const dir = npc.getDirection( new npc.position.constructor() );
		const x = gx + dir.x * 6, z = gz + dir.z * 6;
		d.player.body.teleport( new d.player.position.constructor( x, d.world.heightAt( x, z ) + 0.3, z ) );

	}, [ g.x, g.z ] );
	const chased = await waitFor( page, () => [ 'chase', 'attack' ].includes( window.__demo.state().guards[ 0 ].state ), null, 60000 );
	check( 'guard sees player and chases (Yuka FSM + Rapier LOS)', chased, JSON.stringify( ( await state( page ) ).guards[ 0 ] ) );
	const hurt = await waitFor( page, () => window.__demo.state().player.hp < 100, null, 90000 );
	check( 'guard reaches player via navmesh and attacks', hurt, `hp=${( await state( page ) ).player.hp}` );
	await page.screenshot( { path: path.join( outDir, '06-guard.png' ) } );
	await teleport( page, 0, 6 );

	// day / night
	const h0 = ( await state( page ) ).hour;
	await tap( page, 'KeyN' );
	await tap( page, 'KeyN' );
	await wait( page, 800 );
	s = await state( page );
	check( 'N advances the day/night cycle', ( s.hour - h0 + 24 ) % 24 > 5.5, `${h0.toFixed( 1 )} → ${s.hour.toFixed( 1 )}` );
	await page.screenshot( { path: path.join( outDir, '07-night.png' ) } );

	// pause menu + settings changes at runtime
	await tap( page, 'Escape' );
	await wait( page, 500 );
	s = await state( page );
	check( 'Escape opens pause menu and pauses', s.screen === 'Paused' && s.paused );
	await page.evaluate( () => {

		window.__demo.settings.set( 'quality', 'low' );
		window.__demo.settings.set( 'quality', 'ultra' );
		window.__demo.settings.set( 'showFps', true );

	} );
	await tap( page, 'Escape' );
	await wait( page, 1200 );
	s = await state( page );
	check( 'quality switch + perf overlay without errors', s.screen === null && s.fps > 0 && A.errors.length === 0, `fps=${s.fps} drawCalls=${s.drawCalls} ${A.errors.slice( 0, 3 ).join( ' | ' )}` );
	await page.screenshot( { path: path.join( outDir, '08-perf-overlay.png' ) } );
	check( 'no console errors during single-player session', A.errors.length === 0, A.errors.slice( 0, 5 ).join( ' | ' ) );

	// ================================================================ gamepad (mocked Gamepad API)
	const G = await browser.newContext( { viewport: { width: 960, height: 540 } } );
	await G.addInitScript( () => {

		const pad = { id: 'Mock Pad', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [ 0, 0, 0, 0 ], buttons: Array.from( { length: 17 }, () => ( { pressed: false, touched: false, value: 0 } ) ), vibrationActuator: null };
		window.__pad = pad;
		navigator.getGamepads = () => [ pad, null, null, null ];

	} );
	const gp = await G.newPage();
	await gp.goto( URL_BASE + '&autoplay' );
	await gp.waitForFunction( () => document.body.dataset.ready === 'true', null, { timeout: 120000 } );
	await wait( gp, 800 );
	const gs0 = ( await state( gp ) ).player;
	await gp.evaluate( () => window.__pad.axes[ 1 ] = - 1 );
	await simWait( gp, 1.2 );
	await gp.evaluate( () => window.__pad.axes[ 1 ] = 0 );
	const gs1 = ( await state( gp ) ).player;
	check( 'gamepad left stick moves the player', Math.hypot( gs1.x - gs0.x, gs1.z - gs0.z ) > 1.5, `${Math.hypot( gs1.x - gs0.x, gs1.z - gs0.z ).toFixed( 2 )} m, device=${await gp.evaluate( () => window.__demo.input.lastDevice )}` );
	await gp.evaluate( () => Object.assign( window.__pad.buttons[ 9 ], { pressed: true, value: 1 } ) );
	await frames( gp, 3 );
	await gp.evaluate( () => Object.assign( window.__pad.buttons[ 9 ], { pressed: false, value: 0 } ) );
	await frames( gp, 3 );
	check( 'gamepad Start opens pause menu', ( await state( gp ) ).screen === 'Paused' );
	await gp.evaluate( () => Object.assign( window.__pad.buttons[ 13 ], { pressed: true, value: 1 } ) ); // d-pad down
	await frames( gp, 3 );
	await gp.evaluate( () => Object.assign( window.__pad.buttons[ 13 ], { pressed: false, value: 0 } ) );
	await frames( gp, 3 );
	const focusedLabel = await gp.evaluate( () => window.__demo.ui.focusedElement?.textContent );
	check( 'gamepad d-pad navigates menus', /Inventory/.test( focusedLabel ?? '' ), focusedLabel );
	await G.close();

	// ================================================================ touch (mobile emulation)
	const T = await browser.newContext( { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 } );
	const tp = await T.newPage();
	await tp.goto( URL_BASE + '&autoplay&touch' );
	await tp.waitForFunction( () => document.body.dataset.ready === 'true', null, { timeout: 120000 } );
	await wait( tp, 800 );
	const ts0 = ( await state( tp ) ).player;
	// drag the floating joystick upward from the left half of the screen
	await tp.evaluate( async () => {

		const target = document.querySelector( '.gtk-touch' ) ?? document.elementFromPoint( 150, 300 );
		const fire = ( type, x, y ) => target.dispatchEvent( new PointerEvent( type, { pointerId: 7, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, isPrimary: true } ) );
		fire( 'pointerdown', 150, 300 );
		for ( let i = 1; i <= 10; i ++ ) fire( 'pointermove', 150, 300 - i * 7 );
		const t0 = window.__demo.game.loop.elapsed;
		while ( window.__demo.game.loop.elapsed < t0 + 1.2 ) await new Promise( ( r ) => setTimeout( r, 30 ) );
		fire( 'pointerup', 150, 230 );

	} );
	const ts1 = ( await state( tp ) ).player;
	check( 'touch joystick moves the player', Math.hypot( ts1.x - ts0.x, ts1.z - ts0.z ) > 1.5, `${Math.hypot( ts1.x - ts0.x, ts1.z - ts0.z ).toFixed( 2 )} m` );
	await tp.screenshot( { path: path.join( outDir, '09-touch.png' ) } );
	await T.close();

	// ================================================================ multiplayer (two clients)
	const M1 = await openPage( {}, '' );
	const M2 = await openPage( {}, '' );
	for ( const m of [ M1, M2 ] ) await m.page.evaluate( () => window.__demo.startMultiplayer() );
	const both = await waitFor( M1.page, () => window.__demo.state().online === 2, null, 30000 );
	check( 'two clients join the Colyseus room', both, `online=${( await state( M1.page ) ).online}` );
	const m2Start = ( await state( M2.page ) ).player;
	await hold( M2.page, 'KeyW', 1.5 );
	await wait( M1.page, 600 );
	const remote = await M1.page.evaluate( () => {

		const e = [ ...window.__demo.net.remotes.entities.values() ][ 0 ];
		return e ? e.object.position.toArray() : null;

	} );
	const p2 = ( await state( M2.page ) ).player;
	const m2Moved = Math.hypot( p2.x - m2Start.x, p2.z - m2Start.z );
	check( 'remote player is replicated + interpolated', remote && m2Moved > 1.5 && Math.hypot( remote[ 0 ] - p2.x, remote[ 2 ] - p2.z ) < 1.5, remote ? `client 2 moved ${m2Moved.toFixed( 1 )} m; remote (${remote[ 0 ].toFixed( 1 )}, ${remote[ 2 ].toFixed( 1 )}) vs actual (${p2.x.toFixed( 1 )}, ${p2.z.toFixed( 1 )})` : 'no remote entity' );
	// server-validated pickup visible to the other client (crystal-2 at (0, 14)); walk there legally in steps
	for ( const [ x, z ] of [ [ 0, 9 ], [ 0, 12.6 ] ] ) {

		await teleport( M1.page, x, z, 0 );
		await wait( M1.page, 700 );

	}

	await waitFor( M1.page, () => window.__demo.state().focus === 'Collect crystal' );
	await tap( M1.page, 'KeyE' );
	const synced = await waitFor( M2.page, () => window.__demo.state().availableCrystals === 7, null, 5000 );
	check( 'pickup validated by server and synced to other client', synced && ( await state( M1.page ) ).crystals === 1, `client2 sees ${( await state( M2.page ) ).availableCrystals} crystals, client1 has ${( await state( M1.page ) ).crystals}` );
	await M1.page.screenshot( { path: path.join( outDir, '10-multiplayer.png' ) } );
	await M2.page.close();
	const left = await waitFor( M1.page, () => window.__demo.state().online === 1, null, 8000 );
	check( 'closing a client removes it for others', left );
	check( 'no console errors in multiplayer clients', M1.errors.length === 0 && M2.errors.length === 0, [ ...M1.errors, ...M2.errors ].slice( 0, 4 ).join( ' | ' ) );

} catch ( e ) {

	check( 'e2e run completed', false, e.stack );

} finally {

	writeFileSync( path.join( outDir, 'results.json' ), JSON.stringify( results, null, '\t' ) );
	console.log( `\n${results.length - failures}/${results.length} checks passed. Screenshots: ${path.relative( root, outDir )}/` );
	await browser.close();
	await netServer.gracefullyShutdown( false ).catch( () => {} );
	await new Promise( ( r ) => web.httpServer.close( r ) );
	process.exit( failures ? 1 : 0 );

}
