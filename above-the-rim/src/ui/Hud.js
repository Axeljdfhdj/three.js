import { clamp01 } from '../core/math.js';
import { MOVES } from '../sim/Moves.js';
import { PROMPTS } from '../input/bindings.js';
import { REPLAY_CAMERAS } from '../render/Replay.js';
import { h, set, show } from './dom.js';
import { ShotMeter } from './ShotMeter.js';

export function clockText( s ) {

	if ( s < 60 && s > 0 ) return s.toFixed( 1 );
	return `${ Math.floor( s / 60 ) }:${ String( Math.floor( s % 60 ) ).padStart( 2, '0' ) }`;

}

export function periodText( rules, match ) {

	if ( match.config.half ) return `To ${ match.config.targetScore }`;
	return rules.period > match.config.periods ? 'OT' + ( rules.period - match.config.periods > 1 ? rules.period - match.config.periods : '' ) : `Q${ rules.period }`;

}

function ink( color ) {

	const n = parseInt( color.slice( 1 ), 16 ), l = ( ( n >> 16 ) * 0.299 + ( n >> 8 & 255 ) * 0.587 + ( n & 255 ) * 0.114 ) / 255;
	return l > 0.6 ? '#0c1f22' : '#fff8ea';

}

export { ink };

/** Everything drawn over a live match. */
export class Hud {

	constructor( root, app ) {

		this.root = root;
		this.app = app;
		this.session = null;
		this.toastTimer = 0;
		this.readTimer = 0;

	}

	/** Builds the pieces a kind of match needs. */
	mount( session ) {

		this.session = session;
		const m = session.match, kind = m.config.rules;
		this.kind = kind;
		this.root.replaceChildren();
		this.root.hidden = false;
		this.root.className = `kind-${ kind }`;

		if ( kind === 'game' ) this.buildScore( m );
		else this.buildSolo( m );

		this.message = h( 'div.call', { role: 'status', hidden: true } );
		this.count = h( 'div.count', { hidden: true } );
		this.read = h( 'div.read' );
		this.play = h( 'div.playcall', { hidden: true } );
		this.root.append( this.message, this.count, h( 'div.side', null, this.play, this.read ) );
		this.buildCard( m );
		this.meter = new ShotMeter( this.root );
		this.hints = h( 'div.hints' );
		this.hintKey = '';
		this.root.append( this.hints );
		this.buildReplay();
		this.root.append( h( 'button.pause', { 'aria-label': 'Pause', onclick: () => this.app.pause() }, h( 'i' ), h( 'i' ) ) );
		this.bestOffer = h( 'button.watch', { hidden: true, onclick: () => session.replay() }, 'Watch replay' );
		this.root.append( this.bestOffer );

	}

	unmount() {

		this.session = null;
		this.root.hidden = true;
		this.root.replaceChildren();

	}

	// ------------------------------------------------------------ building blocks

	buildScore( m ) {

		const team = ( t, i ) => {

			const color = this.session.view.kits[ i ].base;
			const score = h( 'b', null, '0' ), foul = h( 'small' );
			return { color, score, foul, el: h( 'div.team', { style: { '--c': color, '--i': ink( color ) } }, h( 'span', null, t.abbr ), foul, score ) };

		};

		this.sides = m.teams.map( team );
		this.clock = h( 'b.clock' );
		this.period = h( 'span' );
		this.shotClock = h( 'b.shotclock' );
		this.root.append( h( 'div.bug', null, this.sides[ 0 ].el, h( 'div.time', null, this.period, this.clock, this.shotClock ), this.sides[ 1 ].el ) );

	}

	buildSolo( m ) {

		const o = m.rules.objective;
		this.title = h( 'h2', null, m.config.rules === 'practice' ? 'Practice gym' : o ? o.title : '' );
		this.big = h( 'b' );
		this.sub = h( 'span' );
		this.prompt = h( 'p' );
		this.solo = h( 'div.solo', null, this.title, h( 'div.figures', null, this.big, this.sub ), this.prompt );
		this.root.append( this.solo );

		if ( m.config.rules === 'contest' ) {

			this.rackBalls = Array.from( { length: 25 }, ( _, i ) => h( ( i % 5 === 4 || i >= 20 ) ? 'i.money' : 'i' ) );
			this.solo.append( h( 'div.racks', null, [ 0, 1, 2, 3, 4 ].map( r => h( 'div', null, this.rackBalls.slice( r * 5, r * 5 + 5 ) ) ) ) );

		}

		if ( m.config.rules === 'practice' ) {

			this.chart = h( 'canvas.chart', { width: 300, height: 280, 'aria-label': 'Shot chart' } );
			this.solo.append( this.chart );
			this.chartCount = - 1;

		}

	}

	buildCard( m ) {

		if ( ! m.user ) return;
		this.name = h( 'b' );
		this.number = h( 'i' );
		this.line = h( 'span' );
		this.stamina = h( 'i' );
		this.goals = h( 'ul' );
		this.card = h( 'div.card', null, h( 'div.who', null, this.number, h( 'div', null, this.name, this.line ) ), h( 'div.stamina', { role: 'img', 'aria-label': 'Stamina' }, this.stamina ), this.goals );
		this.root.append( this.card );
		this.goalItems = ( this.session.objectives || [] ).map( o => {

			const li = h( 'li', null, o.text );
			this.goals.append( li );
			return { o, li };

		} );
		this.shownUser = null;

	}

	buildReplay() {

		this.scrub = h( 'input', { type: 'range', min: 0, max: 1000, value: 0, 'aria-label': 'Replay position' } );
		this.scrub.addEventListener( 'input', () => {

			const r = this.session.view.replay;
			r.auto = false;
			r.paused = true;
			r.seek( r.from + ( r.to - r.from ) * this.scrub.value / 1000 );
			this.paintReplay();

		} );
		this.playButton = h( 'button', { onclick: () => {

			const r = this.session.view.replay;
			r.auto = false;
			if ( r.time >= r.to ) r.seek( r.from );
			r.paused = ! r.paused;
			this.paintReplay();

		} }, 'Pause' );
		this.speedButton = h( 'button', { onclick: () => {

			const r = this.session.view.replay, list = [ 0.12, 0.25, 0.5, 1 ];
			r.auto = false;
			r.speed = list[ ( list.findIndex( v => v >= r.speed - 0.01 ) + 1 ) % list.length ];
			this.paintReplay();

		} } );
		this.cameraButton = h( 'button', { onclick: () => this.cycleReplayCamera() } );
		this.replayBar = h( 'div.replay', { hidden: true },
			h( 'p', null, h( 'i' ), 'Replay' ),
			h( 'div.controls', null, this.playButton, this.scrub, this.speedButton, this.cameraButton, h( 'button.done', { onclick: () => this.session.endReplay() }, 'Back to game' ) ) );
		this.root.append( this.replayBar );

	}

	cycleReplayCamera() {

		const r = this.session.view.replay;
		r.camera = ( r.camera + 1 ) % REPLAY_CAMERAS.length;
		r.clock = 0;
		this.paintReplay();

	}

	paintReplay() {

		const r = this.session.view.replay;
		set( this.playButton, r.paused ? 'Play' : 'Pause' );
		set( this.speedButton, r.auto ? 'Auto speed' : `${ Math.round( r.speed * 100 ) }%` );
		set( this.cameraButton, REPLAY_CAMERAS[ r.camera ] );

	}

	// ------------------------------------------------------------ events

	call( text, tone = 'info', seconds = 1.7 ) {

		if ( tone === 'count' ) {

			this.count.textContent = text;
			this.count.hidden = false;
			this.count.style.animation = 'none';
			void this.count.offsetWidth;
			this.count.style.animation = '';
			this.countTimer = 0.9;
			return;

		}

		this.message.textContent = text;
		this.message.dataset.tone = tone;
		this.message.hidden = false;
		this.message.style.animation = 'none';
		void this.message.offsetWidth;
		this.message.style.animation = '';
		this.toastTimer = seconds;

	}

	handle( e ) {

		const m = this.session.match, u = m.user;

		switch ( e.type ) {

			case 'message': this.call( e.text, e.tone ); break;
			case 'shot': if ( u && e.player === u ) this.meter.result( e.shot ); break;
			case 'needClear': if ( u && e.team === u.team ) this.call( 'Take it back past the arc', 'warn' ); break;
			case 'ankles': this.call( e.severity > 0.7 ? 'Dropped them' : 'Off balance', 'good', 1.3 ); break;
			case 'poster': this.call( 'Poster', 'good' ); break;
			case 'periodStart': if ( ! m.config.half && m.rules.period > 1 ) this.call( periodText( m.rules, m ).replace( 'Q', 'Quarter ' ), 'info' ); break;
			case 'play':
				if ( ! u || e.team !== u.team || m.teams[ u.team ].players.length < 2 ) break;
				this.play.textContent = e.label;
				this.play.hidden = false;
				this.playTimer = 4;
				break;

		}

	}

	// ------------------------------------------------------------ per frame

	update( dt ) {

		const s = this.session;
		if ( ! s ) return;
		const m = s.match, r = m.rules, replay = s.view.replay, inReplay = !! replay && replay.active;
		this.root.classList.toggle( 'replaying', inReplay );
		show( this.replayBar, inReplay );

		if ( inReplay ) {

			if ( document.activeElement !== this.scrub ) this.scrub.value = ( replay.time - replay.from ) / ( replay.to - replay.from ) * 1000;
			this.paintReplay();
			this.meter.el.hidden = true;
			return;

		}

		if ( this.toastTimer > 0 && ( this.toastTimer -= dt ) <= 0 ) this.message.hidden = true;
		if ( this.countTimer > 0 && ( this.countTimer -= dt ) <= 0 ) this.count.hidden = true;
		if ( this.playTimer > 0 && ( this.playTimer -= dt ) <= 0 ) this.play.hidden = true;

		if ( this.kind === 'game' ) this.updateScore( m, r );
		else this.updateSolo( m, r );

		const settings = this.app.save.data.settings;
		if ( m.user ) this.updateCard( m );
		this.meter.update( dt, m, s.view, settings.meter );
		this.readTimer -= dt;

		if ( this.readTimer <= 0 ) {

			this.readTimer = 0.5;
			this.updateRead( m, settings );
			this.updateHints( m );
			show( this.bestOffer, !! s.offerReplay && this.app.input.device !== 'gamepad' );

		}

	}

	updateScore( m, r ) {

		this.sides.forEach( ( side, i ) => {

			set( side.score, String( m.teams[ i ].score ) );
			side.el.classList.toggle( 'ball', m.offense === i && r.live );
			set( side.foul, m.config.freeThrows && m.teams[ 1 - i ].fouls > m.config.bonusAfter ? 'Bonus' : '' );

		} );
		set( this.period, periodText( r, m ) );
		set( this.clock, m.config.half ? '' : clockText( r.clock ) );
		const sc = r.shotClock;
		const visible = Number.isFinite( sc ) && ( m.config.half || r.clock > sc - 0.05 );
		show( this.shotClock, visible );
		if ( visible ) set( this.shotClock, sc < 5 ? Math.max( 0, sc ).toFixed( 1 ) : String( Math.ceil( sc ) ) );
		this.shotClock.classList.toggle( 'low', sc < 5 );

	}

	updateSolo( m, r ) {

		if ( this.kind === 'contest' ) {

			set( this.big, String( r.score ) );
			set( this.sub, clockText( r.clock ) );
			set( this.prompt, r.phase === 'live' && r.isMoney() ? 'Money ball' : `Rack ${ r.rack + 1 } of 5` );
			this.rackBalls.forEach( ( b, i ) => {

				const v = r.results[ i ];
				const c = v === undefined ? '' : v === null ? 'air' : v ? 'in' : 'out';
				if ( b.dataset.s !== c ) b.dataset.s = c;

			} );

		} else if ( this.kind === 'practice' ) {

			const st = m.user.stats;
			set( this.big, st.fga ? `${ Math.round( st.fgm / st.fga * 100 ) }%` : '0%' );
			set( this.sub, `${ st.fgm } of ${ st.fga }` );
			set( this.prompt, `Streak ${ r.streak }, best ${ r.bestStreak }` );
			if ( r.chart.length !== this.chartCount ) this.drawChart( r.chart );

		} else {

			const spec = r.spec;
			set( this.big, spec.lower ? r.elapsed.toFixed( 1 ) : String( r.score ) );
			set( this.sub, spec.seconds ? clockText( r.clock ) : r.reps ? `Round ${ Math.min( r.reps, r.rep + 1 ) } of ${ r.reps }` : spec.unit );
			const o = r.objective, device = PROMPTS[ this.app.input.device ];
			set( this.prompt, o.move ? `${ MOVES[ o.move ].label } (${ device[ o.move ] })` : o.prompt ? `${ o.prompt }${ o.hint ? '. ' + o.hint : '' }` : o.text );
			const medal = r.medal();
			if ( this.solo.dataset.medal !== String( medal ) && ! spec.lower ) this.solo.dataset.medal = medal;

		}

	}

	drawChart( chart ) {

		this.chartCount = chart.length;
		const g = this.chart.getContext( '2d' ), S = 18.6, ox = 150, oy = 262;
		g.clearRect( 0, 0, 300, 280 );
		g.strokeStyle = 'rgba(244,239,226,.4)';
		g.lineWidth = 1.6;
		const at = ( x, z ) => [ ox + z * S, oy - ( 14 - x ) * S ];
		g.strokeRect( ox - 7.5 * S, oy - 14 * S, 15 * S, 14 * S );
		g.strokeRect( ox - 2.45 * S, oy - 5.8 * S, 4.9 * S, 5.8 * S );
		const [ hx, hy ] = at( 12.425, 0 );
		g.beginPath();
		g.arc( hx, hy, 6.75 * S, Math.PI + 0.212, - 0.212 );
		g.moveTo( hx - 6.6 * S, oy );
		g.lineTo( hx - 6.6 * S, hy - 1.42 * S );
		g.moveTo( hx + 6.6 * S, oy );
		g.lineTo( hx + 6.6 * S, hy - 1.42 * S );
		g.stroke();
		g.strokeStyle = '#ff5a36';
		g.beginPath();
		g.arc( hx, hy, 4.4, 0, Math.PI * 2 );
		g.stroke();

		for ( const s of chart ) {

			const [ x, y ] = at( s.x, s.z );
			g.beginPath();

			if ( s.made ) {

				g.fillStyle = '#58d6a0';
				g.arc( x, y, 4, 0, Math.PI * 2 );
				g.fill();

			} else {

				g.strokeStyle = '#ff8a6b';
				g.lineWidth = 2;
				g.moveTo( x - 3.4, y - 3.4 );
				g.lineTo( x + 3.4, y + 3.4 );
				g.moveTo( x + 3.4, y - 3.4 );
				g.lineTo( x - 3.4, y + 3.4 );
				g.stroke();

			}

		}

	}

	updateCard( m ) {

		const u = m.user, st = u.stats;

		if ( u !== this.shownUser ) {

			this.shownUser = u;
			set( this.name, u.profile.name );
			set( this.number, String( u.profile.number ) );
			const c = this.session.view.kits[ u.team ].base;
			this.number.style.setProperty( '--c', c );
			this.number.style.setProperty( '--i', ink( c ) );

		}

		set( this.line, this.kind === 'game' ? `${ st.pts } pts  ${ st.reb } reb  ${ st.ast } ast` : u.profile.position );
		this.stamina.style.transform = `scaleX(${ clamp01( u.stamina ).toFixed( 3 ) })`;
		this.card.classList.toggle( 'tired', u.stamina < 0.25 );
		for ( const g of this.goalItems ) g.li.classList.toggle( 'met', this.session.checkObjective( g.o, st ) );

	}

	/** What the other team has noticed about you. */
	updateRead( m, settings ) {

		const u = m.user;
		const lines = settings.scouting && u && this.kind === 'game' && m.offense === u.team ? m.scouting[ u.team ].summary( u ) || [] : [];
		set( this.read, lines[ 0 ] || '' );

	}

	updateHints( m ) {

		const u = m.user, device = this.app.input.device;
		let list = [];

		if ( u && this.session.showHints && device !== 'touch' ) {

			const p = PROMPTS[ device ], has = m.ball.holder === u, team = m.teams[ u.team ].players.length > 1;
			if ( m.rules.isFreeThrow( u ) || this.kind === 'contest' ) list = [[ p.shoot, 'Hold, release at the top' ]];
			else if ( has ) list = [[ p.shoot, 'Hold, release at the top' ], [ p.sprint, 'Sprint' ], [ p.crossover, 'Crossover' ], [ p.stance, 'Post up' ], team && [ p.pass, 'Pass' ], team && [ p.screen, 'Call a screen' ] ];
			else if ( m.offense === u.team ) list = [ team && [ p.pass, 'Call for the ball' ], team && [ p.screen, 'Set a screen' ], [ p.jump, 'Jump for the rebound' ]];
			else list = [[ p.stance, 'Defensive stance' ], [ p.block, 'Block' ], [ p.steal, 'Steal' ], [ p.jump, 'Rebound' ], ! m.lockUser && [ p.switchPlayer, 'Switch player' ] ];

		}

		const key = device + list.map( x => x && x[ 1 ] ).join();
		if ( key === this.hintKey ) return;
		this.hintKey = key;
		this.hints.replaceChildren( ...list.filter( Boolean ).map( ( [ k, t ] ) => h( 'span', null, h( 'kbd', null, k ), t ) ) );

	}

}
