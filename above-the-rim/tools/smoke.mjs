/**
 * Browser tests: drives the real game with keys, touches and a simulated gamepad.
 *
 * Usage: node tools/smoke.mjs [scenario ...]
 *
 * Needs Playwright with a Chromium build. Matches that would take minutes are stepped
 * forward through the same session code, everything else is played in real time.
 */
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';
import { serve } from './serve.mjs';

/* global console, window, document, navigator, game, setTimeout */

function playwright() {

	for ( const base of [ import.meta.url, `${ execSync( 'npm root -g' ).toString().trim() }/` ] ) {

		try {

			return createRequire( base )( 'playwright' );

		} catch { /* try the next place */ }

	}

	console.error( 'Playwright is not installed. Run "npm install --no-save playwright" first.' );
	process.exit( 1 );

}

const shots = fileURLToPath( new URL( '../shots/', import.meta.url ) );
const SAVE_KEY = 'above-the-rim';

class Driver {

	constructor( page, name ) {

		this.page = page;
		this.name = name;
		this.errors = [];
		this.count = 0;
		page.on( 'pageerror', e => this.errors.push( e.stack.slice( 0, 600 ) ) );
		page.on( 'console', m => {

			if ( m.type() === 'error' || m.type() === 'warning' && ! /GPU stall|GL Driver|swiftshader/i.test( m.text() ) ) this.errors.push( m.text().slice( 0, 600 ) );

		} );

	}

	ok( value, label ) {

		this.count ++;
		if ( ! value ) this.errors.push( `Expected: ${ label }` );

	}

	async boot( url ) {

		await this.page.goto( url );
		await this.ready();
		await this.page.evaluate( async () => {

			window.lib = Object.assign( {}, await import( './src/app/teams.js' ), await import( './src/sim/rules/DrillRules.js' ), await import( './src/career/Career.js' ) );

			/** Steps the current match ahead, with the user's player under AI control. */
			window.ahead = ( seconds, until = () => false ) => {

				const s = game.session, m = s.match;

				for ( let i = 0; i < seconds * 60; i ++ ) {

					if ( m.user ) m.user.controlled = false;
					m.step();
					for ( const e of m.events ) s.handle( e );
					m.events.length = 0;
					if ( m.rules.finished || until( m ) ) break;

				}

				if ( m.user ) m.user.controlled = true;
				return m.rules.finished || until( m );

			};

			window.log = [];

			/** Records match events by type while the game runs normally. */
			window.listen = () => {

				const s = game.session, handle = s.handle.bind( s );
				window.log = [];
				s.handle = e => {

					window.log.push( { type: e.type, mine: e.player === s.match.user, move: e.move, kind: e.kind || e.shot && e.shot.kind } );
					handle( e );

				};

			};

		} );

	}

	async ready() {

		await this.page.waitForFunction( () => window.game && ! game.loading && game.frames > 1 && document.getElementById( 'cover' ).classList.contains( 'gone' ), null, { timeout: 40000 } );
		// Software rendering takes most of a second per frame, so only some frames are drawn. The game loop itself runs in full.
		await this.page.evaluate( () => {

			if ( window.drawEvery ) return;
			window.drawEvery = 40;
			const render = game.view.render.bind( game.view );
			let n = 0;
			game.view.render = dt => {

				if ( ++ n % window.drawEvery === 0 ) render( dt );

			};

		} );

	}

	run( fn, arg ) {

		return this.page.evaluate( fn, arg );

	}

	async click( text ) {

		await this.page.locator( '#screens button', { hasText: text } ).first().click( { timeout: 8000 } );
		await this.ready();

	}

	async until( fn, label, timeout = 15000, arg = null ) {

		this.count ++;
		await this.page.waitForFunction( fn, arg, { timeout } ).catch( () => this.errors.push( `Timed out: ${ label }` ) );

	}

	screen() {

		return this.run( () => game.screens.current && game.screens.current.name );

	}

	/** Ends the current match early and waits for the screen that follows. */
	async finish( name ) {

		const started = Date.now(), over = await this.run( () => window.ahead( 1500 ) );
		if ( process.argv.includes( '--times' ) ) console.log( `     ${ name } ${ Date.now() - started } ms` );
		this.ok( over, `${ name } reaches its end` );
		await this.until( () => game.screens.current && [ 'results', 'contest' ].includes( game.screens.current.name ), `${ name } shows results` );

	}

	async shot( label ) {

		await this.page.evaluate( () => window.drawEvery = 1 ).catch( () => {} );
		await this.page.waitForTimeout( 60 );
		await this.page.screenshot( { path: `${ shots }smoke-${ this.name }-${ label }.png` } );
		await this.page.evaluate( () => window.drawEvery = 40 ).catch( () => {} );

	}

}

async function quickGames( d, list ) {

	for ( const [ mode, venue, hero ] of list ) {

		await d.run( ( [ mode, venue, hero ] ) => game.playQuick( { mode, venue, hero, home: window.lib.exhibitionTeam( 'solara' ), away: window.lib.exhibitionTeam( 'kingsport' ) } ), [ mode, venue, hero ] );
		d.ok( await d.run( () => game.session.match.players.length ) === Number( mode[ 0 ] ) * 2, `${ mode } has the right number of players` );
		await d.run( () => window.ahead( 25 ) );
		await d.page.waitForTimeout( 700 );
		await d.shot( mode );
		await d.finish( mode );
		const r = await d.run( () => ( { score: game.session.match.teams.map( t => t.score ), text: document.querySelector( '.final' ).textContent, played: game.save.data.records.modes } ) );
		d.ok( r.score[ 0 ] !== r.score[ 1 ] && r.score[ 0 ] + r.score[ 1 ] > 10, `${ mode } has a winner, ${ r.score.join( '-' ) }` );
		d.ok( r.played[ mode ] && r.played[ mode ].played === 1, `${ mode } is recorded` );
		await d.shot( `${ mode }-results` );

	}

	await d.click( 'Rematch' );
	d.ok( await d.run( () => game.session && game.session.match.time < 5 ), 'rematch starts a new game' );

}

async function drills( d, from, to ) {

	for ( const id of await d.run( ( [ a, b ] ) => Object.keys( window.lib.DRILLS ).slice( a, b ), [ from, to ] ) ) {

		await d.run( id => game.playDrill( id ), id );
		await d.run( () => window.ahead( 6 ) );
		await d.page.waitForTimeout( 400 );
		await d.shot( id );
		await d.finish( id );
		d.ok( await d.run( id => game.save.data.records.drills[ id ] !== undefined, id ), `${ id } is recorded` );

	}

	await d.click( 'Done' );
	d.ok( await d.screen() === 'academy', 'a drill returns to the academy' );

}

async function venues( d, list ) {

	for ( const venue of list ) {

		await d.run( venue => game.playQuick( { mode: '1v1', venue, hero: false, home: window.lib.exhibitionTeam( 'solara' ), away: window.lib.exhibitionTeam( 'kingsport' ) } ), venue );
		await d.run( () => window.ahead( 4 ) );
		await d.page.waitForTimeout( 500 );
		d.ok( await d.run( () => game.view.venue.id ) === venue, `${ venue } loads` );
		await d.shot( venue );

	}

	// Count what the graphics card holds after loading the same court twice more.
	const count = [];

	for ( let i = 0; i < 2; i ++ ) {

		await d.run( venue => game.playQuick( { mode: '1v1', venue, hero: false, home: window.lib.exhibitionTeam( 'solara' ), away: window.lib.exhibitionTeam( 'kingsport' ) } ), list[ 2 ] );
		await d.run( () => window.drawEvery = 1 );
		await d.page.waitForTimeout( 2500 );
		count.push( await d.run( () => ( { ...game.view.stage.renderer.info.memory } ) ) );
		await d.run( () => window.drawEvery = 40 );

	}

	d.ok( count[ 1 ].geometries <= count[ 0 ].geometries + 3 && count[ 1 ].textures <= count[ 0 ].textures + 2, `reloading a venue frees memory (${ JSON.stringify( count ) })` );

}

const scenarios = {

	async menus( d ) {

		for ( const [ label, name ] of [[ 'Quick game', 'quick' ], [ 'Shooting', 'shooting' ], [ 'Academy', 'academy' ], [ 'Records', 'records' ], [ 'Controls', 'controls' ], [ 'Settings', 'settings' ]] ) {

			await d.click( label );
			d.ok( await d.screen() === name, `${ label } opens` );
			const wide = await d.run( () => document.documentElement.scrollWidth > window.innerWidth );
			d.ok( ! wide, `${ label } fits the window` );
			await d.page.keyboard.press( 'Escape' );
			d.ok( await d.screen() === 'home', `Escape leaves ${ label }` );

		}

		await d.page.keyboard.press( 'ArrowDown' );
		await d.page.keyboard.press( 'ArrowDown' );
		await d.page.keyboard.press( 'Enter' );
		d.ok( [ 'shooting', 'quick' ].includes( await d.screen() ), 'arrow keys and Enter open a menu' );
		await d.page.keyboard.press( 'Escape' );
		await d.click( 'Settings' );
		await d.page.locator( '#screens button', { hasText: 'Legend' } ).click();
		await d.page.locator( '#screens button', { hasText: 'Broadcast' } ).click();
		const saved = await d.run( key => JSON.parse( window.localStorage.getItem( key ) ).settings, SAVE_KEY );
		d.ok( saved.difficulty === 'legend' && saved.camera === 'broadcast', 'settings are stored' );
		await d.page.reload();
		await d.ready();
		d.ok( await d.run( () => game.save.data.settings.difficulty === 'legend' && game.view.rig.mode === 'broadcast' ), 'settings survive a reload' );

	},

	async creator( d ) {

		await d.click( 'My player' );
		d.ok( await d.screen() === 'creator', 'creator opens' );
		const before = await d.run( () => ( { ...game.save.data.hero.attrs } ) );
		await d.page.locator( '#screens button', { hasText: /^C$/ } ).click();
		const after = await d.run( () => ( { height: game.save.data.hero.height, position: game.save.data.hero.position, ...game.save.data.hero.attrs } ) );
		d.ok( after.position === 'C' && after.height >= 2.03 && after.rebounding > before.rebounding && after.speed < before.speed, 'position changes height and ratings' );
		await d.page.locator( '#screens input[type=text]' ).fill( 'Nova Reyes' );
		await d.page.locator( '#screens input[type=number]' ).fill( '42' );
		await d.page.keyboard.press( 'Tab' );
		for ( const tab of [ 'Look', 'Uniform', 'Style' ] ) {

			await d.page.locator( '#screens .tabs button', { hasText: tab } ).click();
			for ( const b of await d.page.locator( '#screens .page .stepper button:last-child' ).all() ) await b.click();
			await d.page.waitForTimeout( 400 );
			await d.shot( tab.toLowerCase() );

		}

		const hero = await d.run( () => game.save.data.hero );
		d.ok( hero.name === 'Nova Reyes' && hero.number === 42 && hero.look.hair !== 'fade' && hero.kit.pattern === 1 && hero.shotStyle !== 'classic', 'name, number, hair, pattern and shot style change' );
		d.ok( await d.run( () => game.view.athletes[ 0 ].model.mesh.parent !== null && game.backdrop.match.user.profile.name === 'Nova Reyes' ), 'the figure wears the changes' );
		await d.page.keyboard.press( 'Escape' );
		await d.ready();
		await d.until( () => game.screens.current.name === 'home', 'creator returns home' );
		await d.page.reload();
		await d.ready();
		d.ok( await d.run( () => game.save.data.hero.name === 'Nova Reyes' && game.save.data.hero.kit.pattern === 1 ), 'the player survives a reload' );

	},

	async keyboard( d ) {

		const { page } = d, key = page.keyboard;
		await d.click( 'Shooting' );
		await d.click( 'Start shooting' );
		await d.run( () => window.listen() );
		await d.until( () => game.session.match.ball.holder === game.session.match.user, 'practice hands over the ball' );
		await key.down( 'KeyD' );
		await d.until( () => Math.abs( game.session.match.user.z ) > 2, 'D moves the player' );
		await key.up( 'KeyD' );

		for ( const [ code, move ] of [[ 'KeyJ', 'crossover' ], [ 'KeyK', 'hesitation' ], [ 'KeyL', 'behind' ], [ 'KeyU', 'between' ], [ 'KeyO', 'spin' ], [ 'KeyI', 'stepback' ]] ) {

			await page.waitForTimeout( 900 );
			await key.press( code );
			await d.until( m => window.log.some( e => e.type === 'move' && e.move === m ), `${ code } plays ${ move }`, 5000, move );

		}

		await page.waitForTimeout( 900 );
		await key.press( 'Space' );
		await d.until( () => window.log.some( e => e.type === 'pump' ), 'tapping Space is a pump fake', 5000 );
		await page.waitForTimeout( 1200 );
		await key.down( 'Space' );
		await d.until( () => game.hud.meter && ! game.hud.meter.el.hidden, 'holding Space shows the meter', 5000 );
		await d.until( () => {

			const u = game.session.match.user;
			return u.action && u.action.t > 0.3 || ! game.session.match.ball.holder;

		}, 'the shot rises', 6000 );
		await d.shot( 'meter' );
		await key.up( 'Space' );
		await d.until( () => window.log.some( e => e.type === 'shot' ), 'releasing Space shoots', 5000 );
		await d.until( () => window.log.some( e => [ 'basket', 'miss', 'rim' ].includes( e.type ) ), 'the shot resolves', 12000 );

		const cam = await d.run( () => game.view.rig.mode );
		await key.press( 'KeyV' );
		d.ok( await d.run( () => game.view.rig.mode ) !== cam, 'V changes the camera' );
		await key.press( 'KeyB' );
		await d.until( () => game.view.replay.active, 'B starts a replay', 4000 );
		await page.waitForTimeout( 600 );
		await d.shot( 'replay' );
		await key.press( 'KeyB' );
		await d.until( () => ! game.view.replay.active, 'B ends the replay', 4000 );
		await key.press( 'Escape' );
		d.ok( await d.screen() === 'pause' && await d.run( () => game.session.paused ), 'Escape pauses' );
		const t = await d.run( () => game.session.match.time );
		await page.waitForTimeout( 400 );
		d.ok( await d.run( () => game.session.match.time ) === t, 'time stops while paused' );
		await key.press( 'Escape' );
		d.ok( await d.screen() === null, 'Escape resumes' );
		await key.press( 'Escape' );
		await d.click( 'Leave gym' );
		d.ok( await d.screen() === 'home' && await d.run( () => game.session === null ), 'leaving returns home' );

	},

	async defense( d ) {

		await d.run( () => game.playQuick( { mode: '2v2', venue: 'school', hero: false, home: window.lib.exhibitionTeam( 'solara' ), away: window.lib.exhibitionTeam( 'kingsport' ) } ) );
		await d.run( () => {

			window.listen();
			window.ahead( 60, m => m.rules.live && m.offense === 1 && m.ball.holder );

		} );
		const key = d.page.keyboard;
		const who = await d.run( () => game.session.match.user.index );
		await key.press( 'Tab' );
		await d.until( n => game.session.match.user.index !== n, 'Tab switches defender', 4000, who );
		await key.down( 'KeyQ' );
		await d.until( () => game.session.match.user.intent.stance, 'Q holds the stance', 4000 );
		await key.up( 'KeyQ' );
		await key.press( 'KeyF' );
		await d.until( () => window.log.some( e => e.type === 'reach' || e.type === 'steal' || e.type === 'stealTry' ) || game.session.match.user.action && game.session.match.user.action.kind === 'steal', 'F reaches for the ball', 5000 );
		await d.page.waitForTimeout( 900 );
		await key.press( 'KeyG' );
		await d.until( () => game.session.match.user.y > 0.05 || game.session.match.user.action && [ 'block', 'contest', 'jump' ].includes( game.session.match.user.action.kind ), 'G goes up to contest', 5000 );
		await d.shot( 'play' );
		await d.run( () => window.ahead( 90, m => m.rules.live && m.offense === 0 && m.ball.holder === m.user && ! m.user.action ) );
		const passer = await d.run( () => game.session.match.user.index );
		await key.press( 'KeyE' );
		await d.until( n => game.session.match.user.index !== n || window.log.some( e => e.type === 'pass' ), 'E passes', 5000, passer );

	},

	half: d => quickGames( d, [[ '1v1', 'cage', true ], [ '2v2', 'academy', false ]] ),

	three: d => quickGames( d, [[ '3v3', 'hall', true ]] ),

	full: d => quickGames( d, [[ '5v5', 'arena', false ]] ),

	async contest( d ) {

		await d.click( 'Shooting' );
		await d.click( 'Enter contest' );
		d.ok( await d.run( () => game.contest.field.length ) === 8, 'eight shooters enter' );
		await d.until( () => game.session.match.rules.phase !== 'count' && game.session.match.ball.holder, 'the first rack is ready' );
		await d.page.keyboard.down( 'Space' );
		await d.page.waitForTimeout( 700 );
		await d.page.keyboard.up( 'Space' );
		await d.shot( 'rack' );
		await d.finish( 'contest round' );
		d.ok( await d.screen() === 'contest', 'the table follows the round' );
		await d.shot( 'table' );
		await d.run( () => {

			game.contest.through = true;
			game.contest.finalists[ 2 ] = game.contest.field.find( f => f.me );
			game.screens.refresh();

		} );
		await d.click( 'Shoot the final' );
		await d.finish( 'contest final' );
		d.ok( await d.run( () => game.contest.round === 1 && game.contest.finalists.every( f => f.scores.length === 2 ) ), 'all finalists have two scores' );
		await d.click( 'Done' );
		d.ok( await d.screen() === 'home', 'the contest returns home' );

	},

	drills1: d => drills( d, 0, 4 ),

	drills2: d => drills( d, 4, 7 ),

	async career( d ) {

		await d.click( 'Career' );
		await d.click( 'Start career' );
		await d.shot( 'hub' );
		await d.click( 'Play game' );
		d.ok( await d.run( () => game.session.objectives.length ) > 0, 'the coach sets goals' );
		await d.finish( 'career game' );
		d.ok( await d.screen() === 'results', 'results open' );
		await d.shot( 'results' );
		const c = await d.run( () => ( { xp: game.save.data.career.xp + game.save.data.career.level, results: game.save.data.career.schedule.filter( e => e.result ).length } ) );
		d.ok( c.results === 1 && c.xp > 1, 'the result and experience are kept' );
		await d.click( /Continue|See offers/ );
		d.ok( await d.screen() === 'career', 'the hub follows' );
		await d.page.locator( '#screens .tabs button', { hasText: 'Improve' } ).click();
		const before = await d.run( () => game.save.data.hero.attrs.shooting );
		await d.page.locator( '#screens [data-key=up-shooting]' ).click();
		d.ok( await d.run( () => game.save.data.hero.attrs.shooting ) === before + 1, 'a skill point raises shooting' );
		for ( const tab of [ 'Season', 'Story' ] ) {

			await d.page.locator( '#screens .tabs button', { hasText: tab } ).click();
			await d.shot( tab.toLowerCase() );

		}

		await d.page.reload();
		await d.ready();
		d.ok( await d.run( () => game.save.data.career.schedule.filter( e => e.result ).length ) === 1, 'the career survives a reload' );

	},

	/** Skips through seasons with decided games to look at every hub state. */
	async seasons( d ) {

		await d.click( 'Career' );
		await d.click( 'Start career' );
		const seen = [];

		for ( let i = 0; i < 9; i ++ ) {

			const state = await d.run( () => {

				const { save } = game, c = save.data.career;
				const summary = e => {

					const stats = { pts: 24, reb: 8, ast: 7, stl: 2, blk: 1, tov: 1, fgm: 10, fga: 16, tpm: 3, tpa: 6, ftm: 1, fta: 1, oreb: 2, dreb: 6, pf: 1, plusMinus: 12, contests: 6, dunks: 2, layups: 3, perfect: 3, assistedPts: 0, seconds: 480, screens: 1, posters: 0, paint: 10 };
					return { mode: e.mode, rules: 'game', won: true, score: [ 60, 48 ], user: { team: 0, slot: 0, locked: true }, minutes: 8, length: 1, teams: [ { id: c.teamId, players: [ { stats } ] }, { id: e.opponent, players: [ { stats: { ...stats, pts: 9 } } ] } ], result: null };

				};

				let n = 0;
				while ( window.lib.nextEvent( save.data.career ) && n ++ < 60 ) {

					const e = window.lib.nextEvent( save.data.career );
					if ( e.type === 'drill' ) window.lib.finishDrill( save.data, e, { medal: 2, value: 10 } );
					else window.lib.finishGame( save.data, e, summary( e ) );

				}

				game.screens.refresh();
				return { chapter: c.chapter, offers: save.data.career.offers.length };

			} );
			seen.push( state.chapter );
			d.ok( state.offers > 0, `offers arrive after chapter ${ state.chapter }` );
			if ( state.chapter > 2 ) await d.shot( `offers-${ i }` );
			await d.page.locator( '#screens .tabs button', { hasText: 'Offers' } ).click();
			await d.page.locator( '#screens .offer' ).first().click();
			await d.page.locator( '#screens .tabs button', { hasText: 'Season' } ).click();
			if ( i > 2 ) await d.shot( `season-${ i }` );
			if ( state.chapter === 4 ) break;

		}

		d.ok( seen.includes( 4 ), 'the career reaches the pro league' );
		d.ok( await d.run( () => game.save.data.career.titles.length ) > 0, 'winning everything brings titles' );
		await d.page.locator( '#screens .tabs button', { hasText: 'Next' } ).click();
		await d.page.locator( '#screens .page .primary' ).click();
		await d.ready();
		d.ok( await d.run( () => !! game.session ), 'a pro event starts' );
		await d.page.waitForTimeout( 500 );
		await d.shot( 'pro' );

	},

	async gamepad( d ) {

		await d.run( () => {

			const pad = window.pad = { index: 0, connected: true, id: 'Test pad', axes: [ 0, 0, 0, 0 ], buttons: Array.from( { length: 17 }, () => ( { pressed: false, value: 0 } ) ) };
			navigator.getGamepads = () => [ window.pad ];
			// Gamepads are polled once a frame, so hold and release for at least two of them.
			const wait = async ms => {

				const until = window.performance.now() + ms, frames = game.frames + 2;
				while ( window.performance.now() < until || game.frames < frames ) await new Promise( r => setTimeout( r, 10 ) );

			};

			window.tap = async ( i, ms = 160 ) => {

				pad.buttons[ i ].pressed = true;
				await wait( ms );
				pad.buttons[ i ].pressed = false;
				await wait( 160 );

			};

		} );
		await d.run( () => window.tap( 13 ) );
		await d.run( () => window.tap( 13 ) );
		await d.run( () => window.tap( 0 ) );
		d.ok( await d.screen() !== 'home', 'the D-pad and A button open a menu' );
		await d.run( () => window.tap( 1 ) );
		d.ok( await d.screen() === 'home', 'B goes back' );
		await d.run( () => game.playPractice( false ) );
		await d.run( () => window.listen() );
		await d.until( () => game.session.match.ball.holder === game.session.match.user, 'ball in hand' );
		const x = await d.run( () => game.session.match.user.x );
		await d.run( () => window.pad.axes[ 1 ] = - 1 );
		await d.until( x => Math.abs( game.session.match.user.x - x ) > 0.8, 'the stick moves the player', 8000, x );
		await d.run( () => window.pad.axes[ 1 ] = 0 );
		await d.page.waitForTimeout( 700 );
		await d.run( () => window.pad.axes[ 2 ] = 1 );
		await d.until( () => window.log.some( e => e.type === 'move' ), 'the right stick plays a dribble move', 5000 );
		await d.run( () => window.pad.axes[ 2 ] = 0 );
		await d.page.waitForTimeout( 900 );
		const shoot = await d.run( () => import( './src/input/bindings.js' ).then( b => Number( Object.keys( b.PAD ).find( k => b.PAD[ k ] === 'shoot' ) ) ) );
		await d.run( i => window.tap( i, 700 ), shoot );
		await d.until( () => window.log.some( e => e.type === 'shot' ), 'a face button shoots', 6000 );
		await d.shot( 'play' );
		await d.run( () => window.pad.connected = false );
		await d.until( () => game.screens.current && game.screens.current.name === 'pause', 'unplugging pauses the game', 4000 );

	},

	async touch( d ) {

		await d.click( 'Shooting' );
		await d.click( 'Start shooting' );
		await d.run( () => window.listen() );
		d.ok( await d.run( () => ! document.getElementById( 'touch' ).hidden ), 'touch controls appear' );
		await d.until( () => game.session.match.ball.holder === game.session.match.user, 'ball in hand' );
		await d.shot( 'controls' );
		const client = await d.page.context().newCDPSession( d.page ), size = d.page.viewportSize();
		const touch = ( type, ...points ) => client.send( 'Input.dispatchTouchEvent', { type, touchPoints: points.map( ( [ x, y ], id ) => ( { x, y, id } ) ) } );
		const y = size.height * 0.72, from = await d.run( () => game.session.match.user.z );
		await touch( 'touchStart', [ 120, y ] );
		for ( let i = 1; i < 7; i ++ ) await touch( 'touchMove', [ 120 + i * 9, y ] );
		await d.until( z => Math.abs( game.session.match.user.z - z ) > 0.7, 'the thumb stick moves the player', 8000, from );
		await touch( 'touchEnd' );
		await d.page.waitForTimeout( 700 );
		const pad = await d.page.locator( '.t-pad' ).boundingBox();
		await touch( 'touchStart', [ pad.x + 30, pad.y + 50 ] );
		await touch( 'touchMove', [ pad.x + 60, pad.y + 50 ] );
		await touch( 'touchMove', [ pad.x + 100, pad.y + 50 ] );
		await touch( 'touchEnd' );
		await d.until( () => window.log.some( e => e.type === 'move' ), 'a swipe plays a dribble move', 5000 );
		await d.page.waitForTimeout( 900 );
		const b = await d.page.locator( '.t-main' ).boundingBox();
		await touch( 'touchStart', [ b.x + b.width / 2, b.y + b.height / 2 ] );
		await d.page.waitForTimeout( 650 );
		await d.shot( 'shooting' );
		await touch( 'touchEnd' );
		await d.until( () => window.log.some( e => e.type === 'shot' ), 'the shoot button shoots', 6000 );
		await d.page.locator( '#hud .pause' ).tap();
		d.ok( await d.screen() === 'pause', 'the pause button works' );

	},

	venues1: d => venues( d, [ 'cage', 'academy', 'school' ] ),

	venues2: d => venues( d, [ 'hall', 'arena', 'finals' ] ),

	async damaged( d ) {

		await d.run( key => window.localStorage.setItem( key, '{"version":1,"hero":{"height":"tall","attrs":{"speed":4000}},"career":{"chapter":77},"settings":{"camera":"nope","master":9}}' ), SAVE_KEY );
		await d.page.reload();
		await d.ready();
		d.ok( await d.screen() === 'home', 'a damaged save still starts' );
		await d.click( 'Career' );
		await d.click( 'Start career' );
		d.ok( await d.screen() === 'career', 'and a career can begin' );

	}

};

const wanted = process.argv.slice( 2 ).filter( a => ! a.startsWith( '--' ) );
const names = wanted.length ? wanted : Object.keys( scenarios );
mkdirSync( shots, { recursive: true } );
const { chromium } = playwright();
const server = await serve( 0 ), url = `http://127.0.0.1:${ server.address().port }/above-the-rim/`;
const browser = await chromium.launch( { args: [ '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist' ] } );
let failed = 0;

async function play( name ) {

	const mobile = name === 'touch', started = Date.now();
	const context = await browser.newContext( mobile ? { viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true } : { viewport: { width: 960, height: 540 } } );
	await context.addInitScript( key => {

		// Software rendering is slow, so tests run on the lightest settings.
		if ( ! window.localStorage.getItem( key ) ) window.localStorage.setItem( key, JSON.stringify( { version: 1, settings: { quality: 'low', minutes: 1 } } ) );

	}, SAVE_KEY );
	const d = new Driver( await context.newPage(), name );

	try {

		await d.boot( url );
		await scenarios[ name ]( d );

	} catch ( e ) {

		d.errors.push( e.stack.slice( 0, 700 ) );
		await d.shot( 'failure' ).catch( () => {} );

	}

	await context.close();
	if ( d.errors.length ) failed ++;
	console.log( `${ d.errors.length ? 'FAIL' : 'ok  ' } ${ name.padEnd( 10 ) } ${ d.count } checks, ${ ( ( Date.now() - started ) / 1000 ).toFixed( 0 ) }s` );
	for ( const e of new Set( d.errors ) ) console.log( `     ${ e.replaceAll( '\n', '\n     ' ) }` );

}

const queue = names.slice();
await Promise.all( Array.from( { length: 4 }, async () => {

	while ( queue.length ) await play( queue.shift() );

} ) );
await browser.close();
server.close();
console.log( failed ? `${ failed } of ${ names.length } scenarios failed` : `All ${ names.length } scenarios passed` );
process.exit( failed ? 1 : 0 );
