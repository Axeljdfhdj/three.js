import { Random, clamp } from '../core/math.js';
import { Match } from '../sim/Match.js';
import { contestConfig, drillConfig, gameConfig, practiceConfig } from '../sim/Modes.js';
import { DRILLS } from '../sim/rules/DrillRules.js';
import { TEAMS, teamById, teamRoster } from '../sim/Teams.js';
import { simulateContestant } from '../sim/rules/ContestRules.js';
import { GameView } from '../render/GameView.js';
import { CAMERAS } from '../render/CameraRig.js';
import { pickKits } from '../render/athlete/AthleteModel.js';
import { AudioEngine } from '../audio/AudioEngine.js';
import { Input } from '../input/Input.js';
import { TouchControls } from '../input/TouchControls.js';
import { SaveFile } from '../career/Save.js';
import { recordGame, summarize } from '../career/Progress.js';
import { finishDrill, finishGame, matchSetup, objectivesFor } from '../career/Career.js';
import { careerTeam } from '../career/Story.js';
import { unlock } from '../career/Achievements.js';
import { Hud } from '../ui/Hud.js';
import { Screens } from '../ui/Screens.js';
import { Session } from './Session.js';
import { applyKit, exhibitionHero } from './teams.js';

function storage() {

	try {

		return window.localStorage;

	} catch {

		return null;

	}

}

/** Ties everything together: the loop, what is on screen, and what a finished match means. */
export class App {

	constructor() {

		this.save = new SaveFile( storage() );
		const $ = id => document.getElementById( id );
		this.canvas = $( 'view' );
		this.cover = $( 'cover' );
		this.toasts = $( 'toasts' );
		this.touchRoot = $( 'touch' );
		this.audio = new AudioEngine();
		this.view = new GameView( this.canvas, this.pickQuality() );
		this.input = new Input( this.canvas );
		this.hud = new Hud( $( 'hud' ), this );
		this.screens = new Screens( $( 'screens' ), this );
		this.touch = new TouchControls( this.touchRoot, this.input );
		this.session = null;
		this.backdrop = null; // { kind, update( dt ) }
		this.contest = null;
		this.last = 0;
		this.frameTime = 16;
		this.adaptTimer = 3;
		this.loading = false;
		this.stopped = false;
		this.frames = 0;
		applyKit( this.save.data.hero );
		this.applySettings();
		this.bind();

	}

	async start() {

		await Promise.race( [
			Promise.all( [ '900 40px "Big Shoulders Display"', '400 16px Archivo', '600 16px Archivo', '700 16px Archivo' ].map( f => document.fonts.load( f ) ) ),
			new Promise( r => setTimeout( r, 2500 ) )
		] ).catch( () => {} );
		await this.showAttract();
		this.screens.open( 'home' );
		this.last = performance.now();
		requestAnimationFrame( t => this.frame( t ) );

	}

	// ------------------------------------------------------------ settings

	pickQuality() {

		const q = this.save.data.settings.quality;
		if ( q !== 'auto' ) return q;
		const coarse = window.matchMedia( '(pointer: coarse)' ).matches, cores = navigator.hardwareConcurrency || 4;
		return coarse ? cores >= 8 ? 'medium' : 'low' : cores >= 8 ? 'high' : 'medium';

	}

	applySettings() {

		const s = this.save.data.settings, rig = this.view.rig;
		if ( ! CAMERAS[ s.camera ] ) s.camera = 'action';
		if ( rig.mode !== s.camera ) {

			rig.mode = s.camera;
			rig.cut();

		}

		rig.zoom = clamp( s.zoom, 0.65, 1.6 );
		rig.shakeAmount = window.matchMedia( '(prefers-reduced-motion: reduce)' ).matches ? Math.min( 0.2, s.shake ) : s.shake;
		this.view.showMarkers = s.markers;
		this.audio.setLevels( { master: s.master, effects: s.effects, crowd: s.crowd, music: s.music } );
		const q = this.pickQuality();
		if ( this.view.stage.qualityName !== q ) this.view.setQuality( q );
		this.updateTouch();

	}

	set( key, value ) {

		this.save.data.settings[ key ] = value;
		this.applySettings();
		this.persist();

	}

	setZoom( z ) {

		this.view.rig.zoom = z;
		this.save.data.settings.zoom = Math.round( z * 100 ) / 100;

	}

	cycleCamera() {

		const keys = Object.keys( CAMERAS ), s = this.save.data.settings;
		this.view.rig.resetOrbit();
		this.set( 'camera', keys[ ( keys.indexOf( s.camera ) + 1 ) % keys.length ] );
		this.hud.call( `${ CAMERAS[ s.camera ].label } camera`, 'info', 1.1 );

	}

	persist() {

		const ok = this.save.write();
		if ( ! ok && ! this.warned ) {

			this.warned = true;
			this.toast( 'Progress cannot be saved', 'This browser is blocking storage for the page. You can still play.' );

		}

	}

	updateTouch() {

		const s = this.save.data.settings.touch;
		this.touchOn = s === 'on' || s === 'auto' && ( TouchControls.supported() || this.input && this.input.device === 'touch' );
		const on = this.touchOn && !! this.session && ! this.session.paused && ! this.session.ended && ! this.view.replay.active;
		this.touchRoot.hidden = ! on;
		document.body.classList.toggle( 'touching', on );

	}

	// ------------------------------------------------------------ input routing

	bind() {

		const wake = () => this.audio.unlock();
		window.addEventListener( 'pointerdown', wake, true );
		window.addEventListener( 'keydown', wake, true );
		window.addEventListener( 'touchend', wake, true );

		this.input.on( ( action, pressed, device ) => this.route( action, pressed, device ) );

		document.addEventListener( 'visibilitychange', () => {

			if ( document.hidden && this.session && ! this.session.paused && ! this.session.ended ) this.pause();

		} );
		this.canvas.addEventListener( 'webglcontextlost', e => {

			e.preventDefault();
			this.stopped = true;
			this.fatal( 'The graphics driver stopped responding. Reload the page to keep playing. Your progress is saved.' );

		} );

	}

	/** Returns true when a press was used by the interface instead of the player. */
	route( action, pressed, device ) {

		if ( action === 'device' ) {

			document.body.dataset.device = device;
			this.updateTouch();
			return false;

		}

		if ( action === 'padlost' ) {

			if ( this.session && ! this.session.paused && ! this.session.ended ) this.pause();
			return true;

		}

		if ( ! pressed ) return false;
		const s = this.session;

		if ( s && ! s.paused && ! this.screens.current ) {

			if ( this.view.replay.active ) {

				if ( action === 'pause' || action === 'replay' || action === 'shoot' || action === 'pass' && device === 'gamepad' || action === 'block' ) s.endReplay();
				else if ( action === 'camera' ) this.hud.cycleReplayCamera();
				return true;

			}

			if ( action === 'pause' ) this.pause();
			else if ( action === 'camera' ) this.cycleCamera();
			else if ( action === 'replay' ) s.replay();
			else return false;
			return true;

		}

		return this.screens.input( action, device );

	}

	// ------------------------------------------------------------ loop

	frame( now ) {

		if ( this.stopped ) return;
		requestAnimationFrame( t => this.frame( t ) );
		const ms = now - this.last;
		this.last = now;
		if ( this.loading ) return;
		const dt = Math.min( 0.1, Math.max( 0, ms / 1000 ) );
		this.input.poll( dt );
		this.view.stage.resize();
		if ( this.session ) this.session.frame( dt );
		else if ( this.backdrop ) this.backdrop.update( dt );
		if ( this.session && this.touchOn ) this.touch.update( this.session.match );
		if ( this.view.match ) this.view.render( dt );
		this.frames ++;
		this.pace( ms, dt );

	}

	/** Keeps the frame rate up by trading resolution. */
	pace( ms, dt ) {

		if ( ms > 250 ) return; // tab switch or loading hitch
		this.frameTime += ( ms - this.frameTime ) * 0.05;
		this.adaptTimer -= dt;
		if ( this.adaptTimer > 0 ) return;
		this.adaptTimer = 1.2;
		this.view.stage.adapt( this.frameTime );
		const stage = this.view.stage;

		if ( this.save.data.settings.quality === 'auto' && stage.adaptive < 0.6 && this.frameTime > 30 && stage.qualityName !== 'low' ) {

			stage.adaptive = 0.85;
			stage.setQuality( stage.qualityName === 'high' ? 'medium' : 'low' );
			this.adaptTimer = 4;

		}

	}

	/** Shows the cover while a scene is built on the main thread. */
	async build( label, fn ) {

		this.loading = true;
		this.cover.querySelector( 'p' ).textContent = label;
		this.cover.classList.remove( 'gone' );
		// Two frames so the cover is painted before the thread is busy
		await new Promise( r => requestAnimationFrame( () => setTimeout( r, 40 ) ) );
		await fn();
		this.last = performance.now();
		this.loading = false;
		this.cover.classList.add( 'gone' );

	}

	// ------------------------------------------------------------ backdrops

	async showAttract() {

		this.leaveSession();
		if ( this.backdrop && this.backdrop.kind === 'attract' ) return;

		await this.build( 'Above the rim', () => {

			const rng = new Random( Date.now() % 100000 + 1 ), pro = TEAMS.filter( t => t.tier === 5 );
			const home = rng.pick( pro ), away = rng.pick( pro.filter( t => t !== home ) );
			const match = new Match( gameConfig( { mode: '3v3', home, away, seed: rng.int( 1, 99999 ), spectate: true, difficulty: 'allstar', target: 99 } ) );
			for ( let i = 0; i < 260; i ++ ) {

				match.step();
				match.events.length = 0;

			}

			this.view.load( match, 'cage', { home, away } );
			this.backdrop = new Attract( this.view, match );

		} );
		this.audio.setMusic( true );

	}

	/** Puts the created player in front of the camera. */
	async showHero( venue = 'academy' ) {

		this.leaveSession();

		if ( this.backdrop && this.backdrop.kind === 'hero' && this.backdrop.venue === venue ) return;

		const hero = this.save.data.hero;
		await this.build( hero.name, () => {

			const team = this.heroTeam();
			const match = new Match( practiceConfig( { hero, team } ) );
			this.view.load( match, venue, { home: team, away: team } );
			this.backdrop = new Portrait( this.view, match, venue );
			this.backdrop.refresh( hero, team );

		} );
		this.audio.setMusic( true );

	}

	heroTeam() {

		const c = this.save.data.career;
		return c ? careerTeam( c.teamId ) : applyKit( this.save.data.hero );

	}

	// ------------------------------------------------------------ matches

	/**
	 * Loads and starts a match.
	 *
	 * @param {Object} o - { config, venue, home, away, objectives, onEnd, restart }
	 */
	async play( o ) {

		this.leaveSession();
		this.backdrop = null;
		this.view.cinematic = null;
		this.screens.close();
		this.audio.setMusic( false );
		const label = o.config.rules === 'game' ? `${ o.home.abbr } vs ${ o.away.abbr }` : o.title || 'Warming up';

		await this.build( label, () => {

			const match = new Match( o.config );
			this.view.load( match, o.venue, { home: o.home, away: o.away } );
			this.applySettings();
			this.view.rig.resetOrbit();
			this.view.rig.zoom = clamp( this.save.data.settings.zoom, 0.65, 1.6 );
			this.view.rig.cut();
			this.session = new Session( this, match, {
				objectives: o.objectives, onEnd: s => this.finish( s, o ), showHints: this.save.data.totals.games < 4 || o.config.rules !== 'game'
			} );
			this.current = o;
			this.hud.mount( this.session );

		} );
		this.audio.setVenue( o.venue );
		this.audio.startAmbience();
		this.resume();

	}

	leaveSession() {

		if ( ! this.session ) return;
		this.keepPractice();
		this.session = null;
		this.view.stage.grade.fade = 1;
		this.hud.unmount();
		this.input.enabled = false;
		this.input.clear();
		if ( this.audio.context ) this.audio.stopAmbience();
		this.audio.playing = false;
		this.backdrop = null;
		this.updateTouch();

	}

	pause() {

		if ( ! this.session || this.session.paused || this.session.ended ) return;
		this.view.stopReplay();
		this.session.paused = true;
		this.input.enabled = false;
		this.input.clear();
		this.updateTouch();
		this.screens.open( 'pause' );

	}

	resume() {

		this.screens.close();
		if ( ! this.session ) return;
		this.session.paused = false;
		this.input.enabled = true;
		this.input.clear();
		this.updateTouch();
		if ( document.activeElement instanceof HTMLElement ) document.activeElement.blur();

	}

	restart() {

		if ( this.current ) this.play( this.current.again ? this.current.again() : this.current );

	}

	/** Quits to wherever the match was started from. */
	async quit() {

		const back = this.current && this.current.back || 'home';
		this.contest = null;
		if ( back === 'career' ) await this.showHero( 'academy' );
		else await this.showAttract();
		this.screens.reset( back );

	}

	finish( session, o ) {

		const match = session.match, summary = summarize( match ), save = this.save.data;
		this.hud.root.classList.add( 'over' );
		this.input.enabled = false;
		this.input.clear();
		this.updateTouch();
		const u = summary.user, stats = u && u.locked ? summary.teams[ u.team ].players[ u.slot ].stats : null;
		let report = null, context = { save, summary: undefined, stats: undefined };

		if ( match.config.rules === 'game' ) {

			recordGame( save, summary );
			if ( o.event ) report = finishGame( save, o.event, summary );
			context = { save, summary, stats, event: o.event, report };

		} else if ( match.config.rules === 'drill' ) {

			const r = summary.result, spec = DRILLS[ r.drill ], old = save.records.drills[ r.drill ];
			const better = ! old || ( spec.lower ? r.value < old.best : r.value > old.best );
			summary.best = better;
			if ( better ) save.records.drills[ r.drill ] = { best: r.value, medal: Math.max( r.medal, old ? old.medal : 0 ) };
			if ( o.event ) report = finishDrill( save, o.event, r );

		} else if ( match.config.rules === 'contest' ) {

			save.records.contest = Math.max( save.records.contest, summary.result.score );

		}

		const earned = unlock( context );
		this.persist();
		for ( const a of earned ) this.toast( a.title, a.text, true );
		if ( earned.length ) this.audio.play( 'reward', { gain: 0.5, steady: true } );

		if ( match.config.rules === 'contest' ) return this.contestScore( summary.result.score );
		this.screens.open( 'results', { summary, report, options: o } );

	}

	/** Practice has no end, so its records are kept when it is left. */
	keepPractice() {

		const s = this.session;
		if ( ! s || s.match.config.rules !== 'practice' ) return;
		const r = s.match.rules, save = this.save.data;
		save.records.streak = Math.max( save.records.streak, r.bestStreak );
		for ( const a of unlock( { save } ) ) this.toast( a.title, a.text, true );
		this.persist();

	}

	// ------------------------------------------------------------ ways to start

	playQuick( q ) {

		const save = this.save.data, home = q.home, away = q.away;
		const make = () => ( {
			config: gameConfig( {
				mode: q.mode, home, away, difficulty: save.settings.difficulty, periodMinutes: save.settings.minutes, seed: Math.floor( Math.random() * 1e6 ) + 1,
				hero: q.hero ? exhibitionHero( save.hero, Math.max( home.level, away.level ) + 0.04 ) : null, lock: !! q.hero
			} ),
			venue: q.venue, home, away, back: 'home', again: make
		} );
		return this.play( make() );

	}

	playPractice( defender ) {

		const save = this.save.data, team = this.heroTeam();
		const make = () => ( { config: practiceConfig( { hero: exhibitionHero( save.hero, 0.6 ), team, defender, difficulty: save.settings.difficulty, seed: Date.now() % 1e6 } ), venue: 'academy', home: team, away: team, title: 'Practice gym', back: 'home', again: make } );
		return this.play( make() );

	}

	playDrill( id, event = null ) {

		const save = this.save.data, team = event ? careerTeam( save.career.teamId ) : this.heroTeam();
		const make = () => ( {
			config: drillConfig( { drill: id, spec: DRILLS[ id ], hero: event ? save.hero : exhibitionHero( save.hero, 0.5 ), team, difficulty: save.settings.difficulty, seed: Date.now() % 1e6 } ),
			venue: 'academy', home: team, away: team, title: DRILLS[ id ].title, event, back: event ? 'career' : 'academy', again: event ? null : make
		} );
		return this.play( make() );

	}

	playCareer( e ) {

		const save = this.save.data, s = matchSetup( save, e );
		if ( s.type === 'drill' ) return this.playDrill( s.drill, e );
		return this.play( {
			config: gameConfig( { mode: s.mode, home: s.home, away: s.away, awayBump: s.awayBump, hero: save.hero, lock: true, difficulty: save.settings.difficulty, periodMinutes: s.periodMinutes, seed: s.seed } ),
			venue: s.venue, home: s.home, away: s.away, event: e, objectives: objectivesFor( save.career, save.hero, e ), back: 'career'
		} );

	}

	// ------------------------------------------------------------ three-point contest

	startContest() {

		const rng = new Random( Date.now() % 1e6 + 1 );
		const shooters = TEAMS.filter( t => t.tier === 5 ).map( t => {

			const best = teamRoster( t, 5 ).slice().sort( ( a, b ) => b.attrs.shooting - a.attrs.shooting )[ 0 ];
			return { name: best.name, team: t.abbr, color: t.colors.primary, player: { profile: best }, scores: [] };

		} );
		const field = rng.shuffle( shooters ).slice( 0, 7 );
		for ( const f of field ) f.scores.push( contestantScore( f, rng ) );
		field.push( { name: this.save.data.hero.name, team: 'YOU', me: true, scores: [] } );
		this.contest = { rng, field, round: 0 };
		return this.playContestRound();

	}

	playContestRound() {

		const save = this.save.data, team = this.heroTeam();
		return this.play( {
			config: contestConfig( { hero: exhibitionHero( save.hero, 0.62 ), team, difficulty: save.settings.difficulty, seed: Date.now() % 1e6 } ),
			venue: 'arena', home: team, away: team, title: this.contest.round ? 'Final round' : 'First round', back: 'home'
		} );

	}

	contestScore( score ) {

		const c = this.contest;
		if ( ! c ) return this.quit();
		c.field.find( f => f.me ).scores[ c.round ] = score;

		if ( c.round === 0 ) {

			c.finalists = c.field.slice().sort( ( a, b ) => b.scores[ 0 ] - a.scores[ 0 ] || ( a.me ? - 1 : 1 ) ).slice( 0, 3 );
			c.through = c.finalists.some( f => f.me );
			for ( const f of c.finalists ) if ( ! f.me ) f.scores.push( contestantScore( f, c.rng ) );

		}

		this.screens.open( 'contest', { contest: c } );

	}

	// ------------------------------------------------------------ messages

	toast( title, text, gold = false ) {

		const e = document.createElement( 'div' );
		e.className = gold ? 'toast gold' : 'toast';
		const b = document.createElement( 'b' ), s = document.createElement( 'span' );
		b.textContent = title;
		s.textContent = text;
		e.append( b, s );
		this.toasts.append( e );
		setTimeout( () => e.classList.add( 'out' ), 4600 );
		setTimeout( () => e.remove(), 5200 );

	}

	fatal( text ) {

		const p = document.createElement( 'p' );
		p.className = 'fatal';
		p.textContent = text;
		document.body.append( p );

	}

}

function contestantScore( f, rng ) {

	return simulateContestant( Object.assign( stub( f.player.profile ) ), rng );

}

/** The shooting model only reads skill and stamina, so contestants do not need a full match. */
function stub( profile ) {

	const m = new Match( practiceConfig( { hero: profile, team: teamById( 'solara' ) } ) );
	return m.teams[ 0 ].players[ 0 ];

}

/** Exhibition behind the main menu, filmed by a slow roaming camera. */
class Attract {

	constructor( view, match ) {

		this.kind = 'attract';
		this.view = view;
		this.match = match;
		this.acc = 0;
		this.time = 0;
		view.showMarkers = false;
		view.cinematic = ( dt, rig ) => {

			this.time += dt;
			const a = 0.55 + Math.sin( this.time * 0.05 ) * 0.5, r = 9.4, b = view.ballPoint;
			const wide = view.stage.camera.aspect > 1.2 ? 2.6 : 0;
			this.x = this.x === undefined ? 9 : this.x + ( b.x * 0.4 + 5.6 - this.x ) * Math.min( 1, dt * 0.7 );
			this.z = this.z === undefined ? 0 : this.z + ( b.z * 0.35 - this.z ) * Math.min( 1, dt * 0.7 );
			const cx = this.x - Math.sin( a ) * r, cz = this.z + Math.cos( a ) * r;
			// Keep the action on the free side of the menu.
			const sx = Math.cos( a ) * wide, sz = Math.sin( a ) * wide;
			rig.set( cx - sx, 2.1 + Math.sin( this.time * 0.08 ) * 0.5, cz - sz, this.x - sx, 1.75, this.z - sz, 40, 1 );
			rig.apply( dt );

		};

	}

	update( dt ) {

		this.acc = Math.min( 0.1, this.acc + dt );
		while ( this.acc >= 1 / 60 ) {

			this.match.step();
			for ( const e of this.match.events ) this.view.handle( e );
			this.match.events.length = 0;
			this.acc -= 1 / 60;

		}

		this.view.stage.grade.fade = 1;
		this.view.update( dt, this.acc * 60, dt );

	}

}

/** The created player dribbling in an empty gym. */
class Portrait {

	constructor( view, match, venue ) {

		this.kind = 'hero';
		this.venue = venue;
		this.view = view;
		this.match = match;
		this.focus = 0; // horizontal centre of the free part of the window, - 1 to 1
		this.acc = 0;
		this.turn = 0.35;
		this.spin = 0;
		this.close = 0; // 1 = framed on the head
		this.zoom = 0;
		this.time = 0;
		view.showMarkers = false;
		view.cinematic = ( dt, rig ) => {

			this.time += dt;
			this.zoom += ( this.close - this.zoom ) * Math.min( 1, dt * 5 );
			this.turn += this.spin * dt;
			const p = match.user, h = p.profile.height, wide = view.stage.camera.aspect > 1.15;
			const yaw = p.yaw + this.turn + Math.sin( this.time * 0.3 ) * 0.06, r = ( wide ? 4.6 : 6.4 ) * ( 1 - this.zoom * 0.62 );
			const ly = h * ( 0.54 + this.zoom * 0.36 ), shift = - this.focus * r * Math.tan( 17 * Math.PI / 180 ) * view.stage.camera.aspect, drop = wide ? 0 : r * 0.17 * ( 1 - this.zoom * 0.4 );
			const cx = Math.cos( yaw ) * shift, cz = - Math.sin( yaw ) * shift;
			rig.set( p.x + Math.sin( yaw ) * r + cx, ly + 0.12 - drop, p.z + Math.cos( yaw ) * r + cz, p.x + cx, ly - drop, p.z + cz, 34, 1 );
			rig.apply( dt );

		};

	}

	/** Shows a changed profile. */
	refresh( hero, team ) {

		const p = this.match.user, colors = team.colors;
		p.profile = hero;
		const kit = pickKits( { colors }, { colors: { primary: '#808080', secondary: '#ffffff', accent: '#000000' } } )[ 0 ];
		this.view.redress( p.index, { kit, pattern: team.pattern !== undefined ? team.pattern : team.seed % 5, lod: this.view.stage.qualityName === 'low' ? 1 : 0, name: team.nick } );

	}

	update( dt ) {

		this.acc = Math.min( 0.1, this.acc + dt );
		while ( this.acc >= 1 / 60 ) {

			this.match.step();
			this.match.events.length = 0;
			this.acc -= 1 / 60;

		}

		this.view.stage.grade.fade = 1;
		this.view.update( dt, this.acc * 60, dt );

	}

}
