import { clamp } from '../core/math.js';
import { DT } from '../sim/constants.js';
import { checkObjective } from '../career/Career.js';
import { clockText, periodText } from '../ui/Hud.js';

const MAX_STEPS = 6;
const HIGHLIGHT_GAP = 40; // seconds between automatic replays

/** Runs one match: fixed simulation steps, event routing, replays and the ending. */
export class Session {

	/**
	 * @param {Object} app
	 * @param {Object} match
	 * @param {Object} options - { objectives, onEnd, showHints }
	 */
	constructor( app, match, options = {} ) {

		this.app = app;
		this.match = match;
		this.view = app.view;
		this.options = options;
		this.objectives = options.objectives || [];
		this.checkObjective = checkObjective;
		this.showHints = options.showHints !== false;
		this.accumulator = 0;
		this.paused = false;
		this.manualReplay = false;
		this.replayCooldown = 12;
		this.pending = null; // { wait, camera }
		this.offerReplay = false;
		this.offerTimer = 0;
		this.endTimer = - 1;
		this.ended = false;
		this.fade = 1;
		this.chantTimer = 6;
		this.elapsed = 0;

	}

	frame( dt ) {

		const { match, view, app } = this;
		const s = app.save.data.settings;
		const o = app.input.orbit;
		if ( o.x || o.y ) view.rig.orbit( o.x, o.y );
		if ( o.zoom ) app.setZoom( clamp( view.rig.zoom + o.zoom, 0.65, 1.6 ) );
		o.x = o.y = o.zoom = 0;
		this.fade = Math.min( 1, this.fade + dt * 3.2 );
		view.stage.grade.fade = this.fade;

		if ( view.replay.active ) {

			view.update( 0, 1, dt );
			if ( ! view.replay.active ) this.endReplay();

		} else if ( this.paused ) {

			view.update( 0, 1, dt );

		} else {

			this.elapsed += dt;
			this.accumulator = Math.min( this.accumulator + dt, MAX_STEPS * DT );

			while ( this.accumulator >= DT ) {

				app.input.assisted = s.timing === 'assisted';
				app.input.apply( match, view.rig );
				match.step();
				for ( const e of match.events ) this.handle( e );
				match.events.length = 0;
				this.accumulator -= DT;

			}

			view.update( dt, this.accumulator / DT, dt );
			this.schedule( dt );
			this.cheer( dt );

		}

		this.scoreboard();
		app.audio.update( dt, { rig: view.rig, excitement: view.venue.excitement } );
		app.hud.update( dt );

	}

	handle( e ) {

		const { app, view, match } = this, u = match.user;
		view.handle( e );
		app.audio.handle( e, match );
		app.hud.handle( e );

		switch ( e.type ) {

			case 'cut':
				this.fade = 0;
				break;
			case 'rimHang':
				if ( e.player === u ) app.input.buzz( 1, 0.28 );
				this.highlight( 1.1, 1 );
				break;
			case 'block':
				if ( e.player === u || e.on === u ) app.input.buzz( 0.8, 0.18 );
				if ( match.players.length > 2 ) this.highlight( 1.4, 0 );
				break;
			case 'shot':
				if ( e.player === u && e.shot.perfect ) app.input.buzz( 0.35, 0.08 );
				break;
			case 'basket':
				if ( e.shot && e.shot.buzzer ) this.highlight( 1.2, 3, true );
				break;
			case 'poster':
				this.highlight( 1.1, 2, true );
				break;
			case 'final':
				this.endTimer = match.config.rules === 'game' ? 3.4 : 1.5;
				this.pending = null;
				break;

		}

	}

	/** Remembers a play worth showing again. */
	highlight( wait, camera, always = false ) {

		if ( this.match.config.rules !== 'game' ) return;
		this.offerReplay = true;
		this.offerTimer = 5;
		const mode = this.app.save.data.settings.replays;
		if ( mode === 'off' || this.pending || this.match.rules.finished ) return;
		if ( ! always && this.replayCooldown > 0 ) return;
		this.pending = { wait, camera };

	}

	schedule( dt ) {

		this.replayCooldown -= dt;
		if ( this.offerTimer > 0 && ( this.offerTimer -= dt ) <= 0 ) this.offerReplay = false;

		if ( this.pending && ( this.pending.wait -= dt ) <= 0 ) {

			// Only interrupt when the ball is not live, unless the moment has passed.
			if ( ! this.match.rules.live ) {

				const camera = this.pending.camera;
				this.pending = null;
				this.replay( { camera, automatic: true } );

			} else if ( this.pending.wait < - 2.5 ) this.pending = null;

		}

		if ( this.endTimer > 0 && ( this.endTimer -= dt ) <= 0 && ! this.ended ) {

			this.ended = true;
			this.options.onEnd( this );

		}

	}

	replay( { camera = 0, automatic = false } = {} ) {

		if ( this.view.replay.active ) return this.endReplay();
		if ( ! this.view.startReplay( { auto: automatic || this.offerReplay, camera } ) ) return;
		this.manualReplay = ! automatic;
		if ( automatic ) this.replayCooldown = HIGHLIGHT_GAP;
		this.app.input.clear();
		this.app.updateTouch();

	}

	endReplay() {

		this.view.stopReplay();
		this.view.rig.cut();
		this.offerReplay = false;
		this.accumulator = 0;
		this.app.input.clear();
		this.app.updateTouch();

	}

	cheer( dt ) {

		const m = this.match, r = m.rules;
		if ( m.config.rules !== 'game' || m.config.half ) return;
		const late = r.period >= m.config.periods && r.clock < 60 && Math.abs( m.teams[ 0 ].score - m.teams[ 1 ].score ) <= 5;
		this.view.venue.baseline = r.finished ? 0.6 : late ? 0.42 : 0.08;
		this.chantTimer -= dt;

		if ( late && this.chantTimer <= 0 && m.offense === 1 && r.live ) {

			this.chantTimer = 13;
			this.app.audio.chant();

		}

	}

	scoreboard() {

		const { match: m, view } = this, r = m.rules, game = m.config.rules === 'game';
		view.venue.scoreboard.draw( {
			home: { abbr: m.teams[ 0 ].abbr, score: game ? m.teams[ 0 ].score : r.score || m.teams[ 0 ].players[ 0 ].stats.fgm, color: view.kits[ 0 ].base },
			away: { abbr: game ? m.teams[ 1 ].abbr : 'SHOTS', score: game ? m.teams[ 1 ].score : m.teams[ 0 ].players[ 0 ].stats.fga, color: view.kits[ 1 ].base },
			clock: game && ! m.config.half ? clockText( Math.ceil( r.clock ) ) : Number.isFinite( r.shotClock ) ? String( Math.ceil( Math.max( 0, r.shotClock ) ) ) : '',
			period: game ? periodText( r, m ) : '',
			message: r.finished ? 'Final' : ''
		} );

		const sc = game && Number.isFinite( r.shotClock ) && r.shotClock > 0 ? r.shotClock : 0;
		for ( const h of view.venue.hoops ) h.setClock( sc ? String( Math.ceil( sc ) ) : '', sc < 5 );

	}

}
