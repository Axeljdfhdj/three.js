import { clamp } from '../../core/math.js';
import { COURT, DT, attackToWorld, isThree } from '../constants.js';
import { stepBall } from '../BallPhysics.js';
import { startPass } from '../Actions.js';

// Referee and clock for real games: full court with quarters, and half court to a
// target score. Everything that is not live play is a "phase" with its own script.

export const SPOTS = {
	1: [[ 7.7, 0 ]],
	2: [[ 7.7, 0.6 ], [ 5.2, - 5.0 ]],
	3: [[ 7.7, 0 ], [ 4.9, - 5.4 ], [ 2.2, 3.4 ]],
	4: [[ 7.8, 0 ], [ 4.9, - 5.4 ], [ 4.9, 5.4 ], [ 1.6, 2.3 ]],
	5: [[ 7.8, 0 ], [ 4.9, - 5.4 ], [ 4.9, 5.4 ], [ 0.6, - 6.4 ], [ 1.6, 2.2 ]]
};

const _hand = { x: 0, y: 0, z: 0 };
const _spot = { x: 0, z: 0 };

export class GameRules {

	constructor( match ) {

		this.match = match;
		const c = match.config;
		this.full = ! c.half;
		this.phase = 'setup';
		this.t = 0;
		this.period = 1;
		this.clock = this.full ? c.periodLength : ( c.timeLimit || 0 );
		this.shotClock = c.shotClock;
		this.possession = - 1;
		this.needClear = false;
		this.frontcourt = false;
		this.backcourtTime = 0;
		this.spots = new Map();
		this.finished = false;
		this.winner = - 1;
		this.pendingFoul = null;
		this.inbounder = null;
		this.receiver = null;
		this.ft = null;
		this.later = null;
		this.nextPossession = 0;
		this.overtime = false;

	}

	get live() {

		return this.phase === 'live' && ! this.pendingFoul;

	}

	start() {

		if ( this.full ) this.tipoff();
		else {

			const first = this.match.rng.chance( 0.5 ) ? 0 : 1;
			this.check( this.match.config.firstBall !== undefined ? this.match.config.firstBall : first, true );

		}

	}

	setPhase( phase ) {

		this.phase = phase;
		this.t = 0;
		this.match.emit( 'phase', { phase } );

	}

	/** Runs a callback after a delay during which play is stopped. */
	stop( seconds, fn, keepsPeriod = false ) {

		this.setPhase( 'dead' );
		this.later = { at: seconds, fn, keepsPeriod };

	}

	message( text, tone = 'info', team = - 1 ) {

		this.match.emit( 'message', { text, tone, team } );

	}

	// ------------------------------------------------------------ hooks used by the match

	allowsBall( p ) {

		if ( this.phase === 'freethrow' ) return this.ft && this.ft.shooter === p && this.ft.ready;
		return this.phase === 'live';

	}

	isFreeThrow( p ) {

		return this.phase === 'freethrow' && this.ft && this.ft.shooter === p;

	}

	/** Drives players who are following the referee's script instead of playing. */
	constrain( p ) {

		const spot = this.spots.get( p );
		if ( ! spot ) return;
		if ( this.phase === 'live' ) return;

		const it = p.intent;
		const keepShoot = this.isFreeThrow( p ), keepJump = this.phase === 'tipoff' && spot.jumper;
		const dx = spot.x - p.x, dz = spot.z - p.z, d = Math.hypot( dx, dz );
		it.pass = it.steal = it.screen = it.block = false;
		it.move = null;
		it.stance = false;
		if ( ! keepShoot ) it.shoot = false;
		if ( ! keepJump ) it.jump = false;

		if ( d > 0.16 ) {

			const k = Math.min( 1, d / 0.9 );
			it.mx = dx / d * k;
			it.mz = dz / d * k;
			it.sprint = d > ( spot.hurry || 4 );
			it.face = false;

		} else {

			it.mx = it.mz = 0;
			it.sprint = false;
			it.face = true;
			it.faceX = spot.faceX;
			it.faceZ = spot.faceZ;

		}

	}

	onPossession( p, reason ) {

		if ( this.phase !== 'live' || reason === 'feed' || reason === 'inbound' ) return;
		const m = this.match;

		if ( p.team !== this.possession ) {

			this.possession = p.team;
			this.shotClock = m.config.shotClock;
			this.frontcourt = false;
			this.backcourtTime = 0;
			m.teams[ p.team ].possessions ++;

			if ( m.config.half && m.config.clearBall && ! isThree( 1, p.x, p.z ) ) {

				this.needClear = true;
				m.emit( 'needClear', { team: p.team } );

			}

			m.emit( 'possession', { team: p.team, reason } );

		} else if ( reason === 'rebound' ) {

			this.shotClock = Math.max( this.shotClock, m.config.shotClockReset );
			m.emit( 'secondChance', { team: p.team, player: p } );

		}

	}

	onShot( shot ) {

		if ( this.phase === 'freethrow' ) this.ft.released = true;
		if ( this.full && this.clock <= 0 ) shot.buzzer = true;

	}

	onPass( from ) {

		if ( this.phase === 'inbound' && from === this.inbounder ) {

			this.spots.clear();
			this.setPhase( 'live' );
			this.possession = from.team;
			this.shotClock = Math.max( this.shotClock, 1 );

		}

	}

	onRimTouch() {}

	onMiss( shot ) {

		if ( shot.kind === 'freethrow' ) {

			shot.shooter.stats.fta ++;
			this.freeThrowDone( false );
			return;

		}

		const s = shot.shooter.stats;

		if ( this.pendingFoul && this.pendingFoul.on === shot.shooter ) {

			shot.dead = true;
			const n = shot.value;
			this.resolveShootingFoul( n );
			return;

		}

		s.fga ++;
		if ( shot.three ) s.tpa ++;
		this.match.brains[ shot.shooter.team ].notePlayResult( 0 );
		if ( ! shot.touchedRim && ! shot.blocked && this.shotClock <= 0 ) this.shotClockViolation();

	}

	onBlock( blocker, shooter ) {

		if ( this.pendingFoul && this.pendingFoul.on === shooter ) this.resolveShootingFoul( this.match.config.points.two );

	}

	onBasket( side, shot ) {

		const m = this.match;
		const team = m.attackSide( 0 ) === side && ! m.config.half ? 0 : m.config.half ? m.offense : 1;

		if ( shot && shot.kind === 'freethrow' ) {

			shot.shooter.stats.fta ++;
			shot.shooter.stats.ftm ++;
			this.addPoints( team, 1, shot.shooter );
			m.emit( 'basket', { team, value: 1, shot, player: shot.shooter } );
			this.freeThrowDone( true );
			return;

		}

		if ( this.needClear ) {

			this.message( 'No basket. Clear it past the arc first', 'warn', team );
			if ( shot ) shot.shooter.stats.fga ++;
			m.emit( 'whistle', { reason: 'clear' } );
			this.stop( 1, () => this.check( 1 - team ) );
			return;

		}

		const value = shot ? shot.value : m.config.points.two;
		const scorer = shot && shot.shooter.team === team ? shot.shooter : m.lastTouch && m.lastTouch.team === team ? m.lastTouch : m.teams[ team ].players[ 0 ];

		if ( shot && scorer === shot.shooter ) {

			const s = scorer.stats;
			s.fga ++;
			s.fgm ++;
			if ( shot.three ) {

				s.tpa ++;
				s.tpm ++;

			}

			if ( shot.kind === 'dunk' ) s.dunks ++;
			scorer.hot = clamp( scorer.hot + 0.25, 0, 1 );
			if ( shot.assist && shot.assist !== scorer ) shot.assist.stats.ast ++;

		}

		this.addPoints( team, value, scorer );
		m.brains[ team ].notePlayResult( value );
		m.emit( 'basket', { team, value, shot, player: scorer, assist: shot ? shot.assist : null } );
		this.celebrate( scorer, shot );

		if ( this.pendingFoul && shot && this.pendingFoul.on === shot.shooter ) {

			this.message( 'And one', 'good', team );
			if ( m.config.freeThrows ) {

				const f = this.pendingFoul;
				this.pendingFoul = null;
				this.stop( 1.7, () => this.startFreeThrows( f.on, 1 ), true );
				return;

			}

			this.pendingFoul = null;

		}

		this.afterBasket( team );

	}

	celebrate( p, shot ) {

		if ( ! shot ) return;
		const big = shot.kind === 'dunk' || shot.three && shot.contest > 0.35 || shot.fouledBy || this.phase === 'final';
		if ( big || this.match.rng.chance( 0.22 ) ) p.emote = { kind: big ? 'big' : 'small', t: 0, duration: big ? 1.9 : 1.1 };

	}

	addPoints( team, value, scorer ) {

		const m = this.match;
		m.teams[ team ].score += value;
		scorer.stats.pts += value;

		for ( const p of m.players ) {

			if ( ! p.outOfGame ) p.stats.plusMinus += p.team === team ? value : - value;

		}

	}

	afterBasket( team ) {

		const m = this.match;

		if ( ! this.full ) {

			if ( this.checkTarget() ) return;
			const next = m.config.makeItTakeIt ? team : 1 - team;
			this.stop( 0.85, () => this.check( next ) );
			return;

		}

		if ( this.clock <= 0 ) {

			this.endPeriod();
			return;

		}

		const side = m.attackSide( team );
		m.offense = 1 - team;
		this.possession = 1 - team;
		m.teams[ 1 - team ].possessions ++;
		this.shotClock = m.config.shotClock;
		const z = ( Math.sign( m.ball.body.z ) || 1 ) * 2.3;
		this.beginInbound( 1 - team, side * ( COURT.halfLength + 0.5 ), z, false );

	}

	// ------------------------------------------------------------ stoppages

	outOfBounds( holder ) {

		const m = this.match;
		if ( this.phase !== 'live' ) return;

		if ( this.pendingFoul ) {

			this.resolveShootingFoul( m.config.points.two );
			return;

		}

		const last = holder || m.lastTouch;
		const team = last ? 1 - last.team : 0;
		if ( holder ) holder.stats.tov ++;
		else if ( last && last.team === this.possession && ! m.shot && m.pass ) last.stats.tov ++;
		m.emit( 'whistle', { reason: 'out' } );
		this.message( 'Out of bounds', 'info', team );
		const x = m.ball.body.x, z = m.ball.body.z;
		m.deadBall();
		const same = team === this.possession;
		this.stop( 1.1, () => this.awardBall( team, x, z, same ) );

	}

	violation( text, team ) {

		const m = this.match;
		m.emit( 'whistle', { reason: 'violation' } );
		this.message( text, 'warn', team );
		if ( m.ball.holder ) m.ball.holder.stats.tov ++;
		const x = m.ball.body.x, z = m.ball.body.z;
		m.deadBall();
		this.stop( 1.2, () => this.awardBall( 1 - team, x, z, false ) );

	}

	shotClockViolation() {

		if ( this.phase !== 'live' ) return;
		this.match.emit( 'buzzer', { kind: 'shotclock' } );
		this.violation( 'Shot clock violation', this.possession );

	}

	awardBall( team, x, z, keepClock ) {

		const m = this.match;

		if ( ! this.full ) {

			this.check( team );
			return;

		}

		m.offense = team;
		if ( team !== this.possession ) m.teams[ team ].possessions ++;
		this.possession = team;
		this.shotClock = keepClock ? Math.max( this.shotClock, m.config.shotClockReset ) : m.config.shotClock;

		// Sideline spot level with the ball, or the baseline when it went out there.
		let ix = clamp( x, - COURT.halfLength + 1.5, COURT.halfLength - 1.5 );
		let iz = ( Math.sign( z ) || 1 ) * ( COURT.halfWidth + 0.45 );

		if ( Math.abs( x ) > COURT.halfLength - 0.4 ) {

			ix = Math.sign( x ) * ( COURT.halfLength + 0.45 );
			iz = ( Math.sign( z ) || 1 ) * clamp( Math.abs( z ), 2.8, 6.5 );

		}

		this.arrange( team );
		this.beginInbound( team, ix, iz, true );
		m.emit( 'cut' );

	}

	/** Places both teams in a half-court set around the attacking hoop. */
	arrange( team ) {

		const m = this.match, side = m.attackSide( team );
		const spots = SPOTS[ m.teams[ team ].players.length ];
		const hx = side * COURT.hoopX;

		m.teams[ team ].players.forEach( ( p, i ) => {

			attackToWorld( side, spots[ i ][ 0 ], spots[ i ][ 1 ], _spot );
			p.place( _spot.x, _spot.z, Math.atan2( hx - _spot.x, - _spot.z ) );
			p.emote = null;

		} );

		if ( ! m.teams[ 1 - team ] ) return;

		m.teams[ 1 - team ].players.forEach( ( q, i ) => {

			const man = m.teams[ team ].players[ i ] || m.teams[ team ].players[ 0 ];
			const dx = hx - man.x, dz = - man.z, d = Math.hypot( dx, dz ) || 1;
			const gap = Math.min( 1.7, d * 0.5 );
			q.place( man.x + dx / d * gap, man.z + dz / d * gap, Math.atan2( - dx, - dz ) );
			q.emote = null;

		} );

	}

	beginInbound( team, x, z, instant ) {

		const m = this.match;
		const roster = m.teams[ team ].players;
		const candidates = roster.filter( p => p !== m.user && p.slot !== 0 );
		let best = candidates[ 0 ];

		if ( ! instant ) {

			// After a basket the closest big man takes it out.
			let bd = Infinity;
			for ( const p of candidates ) {

				const d = Math.hypot( p.x - x, p.z - z ) - ( p.slot >= 3 ? 3 : 0 );
				if ( d < bd ) {

					bd = d;
					best = p;

				}

			}

		} else best = candidates.find( p => p.slot === 2 ) || candidates[ 0 ];

		this.inbounder = best;
		this.receiver = m.user && m.user.team === team && ! m.lockUser ? roster[ 0 ] : roster[ 0 ] === best ? roster[ 1 ] : roster[ 0 ];
		if ( best.action ) best.action = null;
		this.spots.clear();
		this.spots.set( best, { x, z, faceX: this.receiver.x, faceZ: this.receiver.z, hurry: 1.5 } );
		m.offense = team;
		this.frontcourt = false;
		this.backcourtTime = 0;
		this.inboundDead = instant;
		this.setPhase( 'inbound' );

		if ( instant ) {

			best.place( x, z, Math.atan2( - x, - z ) );
			const b = m.ball.body;
			b.x = x;
			b.z = z;
			b.y = 1.2;
			b.vx = b.vy = b.vz = 0;
			m.give( best, 'inbound' );
			this.readyAt = 0.8;

		} else this.readyAt = 0;

	}

	stepInbound() {

		const m = this.match, p = this.inbounder, r = this.receiver, spot = this.spots.get( p );
		spot.faceX = r.x;
		spot.faceZ = r.z;
		const arrived = Math.hypot( p.x - spot.x, p.z - spot.z ) < 0.5;

		if ( m.ball.holder !== p ) {

			if ( arrived && this.t > 0.8 || this.t > 4 ) {

				if ( ! arrived ) p.place( spot.x, spot.z );
				m.give( p, 'inbound' );
				this.readyAt = this.t + 0.35;

			}

			return;

		}

		if ( this.t < this.readyAt ) return;
		const wait = this.t - this.readyAt;

		if ( ! p.action ) {

			// Look for the primary ball handler, then for anyone open.
			let target = null, best = 0;
			for ( const q of m.teams[ p.team ].players ) {

				if ( q === p ) continue;
				const d = Math.hypot( q.x - p.x, q.z - p.z );
				if ( Math.abs( q.x ) > COURT.halfLength || Math.abs( q.z ) > COURT.halfWidth ) continue;
				const s = m.openness( q ) + ( q === r ? 0.4 : 0 ) - Math.max( 0, d - 6 ) * 0.08;
				if ( s > best ) {

					best = s;
					target = q;

				}

			}

			if ( target && ( best > 0.55 && wait > 0.15 || wait > 2.6 ) ) startPass( m, p, target );
			else if ( wait > 4 ) startPass( m, p, r );

		}

	}

	// ------------------------------------------------------------ half-court check

	check( team, instant = false ) {

		const m = this.match, side = 1;
		m.offense = team;
		if ( team !== this.possession ) m.teams[ team ].possessions ++;
		this.possession = team;
		this.needClear = false;
		this.shotClock = m.config.shotClock;
		this.pendingFoul = null;
		m.deadBall();
		this.spots.clear();

		const roster = m.teams[ team ].players;
		const handler = m.user && m.user.team === team ? m.user : roster[ 0 ];
		const order = [ handler, ...roster.filter( p => p !== handler ) ];
		const spots = SPOTS[ roster.length ];
		const hx = side * COURT.hoopX;
		this.handler = handler;

		order.forEach( ( p, i ) => {

			attackToWorld( side, spots[ i ][ 0 ], spots[ i ][ 1 ], _spot );
			this.spots.set( p, { x: _spot.x, z: _spot.z, faceX: hx, faceZ: 0, hurry: 1.2 } );

		} );

		m.brains[ 1 - team ].assignMen();

		for ( const q of m.teams[ 1 - team ].players ) {

			const man = m.brains[ 1 - team ].manFor( q ) || handler;
			const s = this.spots.get( man );
			const dx = hx - s.x, dz = - s.z, d = Math.hypot( dx, dz ) || 1;
			const gap = Math.min( 1.6, d * 0.5 );
			this.spots.set( q, { x: s.x + dx / d * gap, z: s.z + dz / d * gap, faceX: s.x, faceZ: s.z, hurry: 1.2 } );

		}

		if ( instant ) {

			for ( const [ p, s ] of this.spots ) p.place( s.x, s.z, Math.atan2( s.faceX - s.x, s.faceZ - s.z ) );
			const b = m.ball.body;
			b.x = handler.x + 0.3;
			b.y = 1.1;
			b.z = handler.z;
			b.vx = b.vy = b.vz = 0;
			m.give( handler, 'feed' );

		}

		this.tossed = instant;
		this.setPhase( 'check' );

	}

	stepCheck() {

		const m = this.match, h = this.handler, spot = this.spots.get( h );
		const near = Math.hypot( h.x - spot.x, h.z - spot.z ) < 1.2;

		if ( ! this.tossed && this.t > 0.7 && ( near || this.t > 3 ) ) {

			const d = Math.hypot( m.ball.body.x - h.x, m.ball.body.z - h.z );
			m.tossTo( h, clamp( d * 0.075 + 0.25, 0.35, 1 ) );
			this.tossed = true;

		}

		if ( this.tossed && m.ball.state === 'scripted' ) m.stepToss( h );

		let settled = true;
		for ( const [ p, s ] of this.spots ) if ( Math.hypot( p.x - s.x, p.z - s.z ) > 0.7 ) settled = false;

		if ( m.ball.holder === h && ( settled && this.t > 1.1 || this.t > 4.5 ) ) {

			this.spots.clear();
			this.setPhase( 'live' );
			m.emit( 'checkUp', {} );

		}

	}

	checkTarget() {

		const m = this.match, c = m.config;
		if ( ! c.targetScore ) return false;
		const [ a, b ] = m.teams.map( t => t.score );
		if ( Math.max( a, b ) >= c.targetScore && Math.abs( a - b ) >= ( c.winBy || 1 ) ) {

			this.finish();
			return true;

		}

		return false;

	}

	// ------------------------------------------------------------ fouls and free throws

	foul( f ) {

		const m = this.match;
		if ( ! this.live ) return;
		if ( m.config.fouls === false ) return;

		f.by.stats.pf ++;
		if ( f.kind !== 'charge' ) m.teams[ f.by.team ].fouls ++;
		m.emit( 'whistle', { reason: 'foul' } );
		m.emit( 'foul', f );

		if ( f.kind === 'charge' ) {

			this.message( 'Offensive foul', 'warn', f.by.team );
			f.by.stats.tov ++;
			const x = f.by.x, z = f.by.z;
			m.deadBall();
			f.by.action = null;
			this.stop( 1.5, () => this.awardBall( f.on.team, x, z, false ) );
			return;

		}

		if ( f.kind === 'shooting' ) {

			this.message( 'Shooting foul', 'warn', f.by.team );
			this.pendingFoul = { by: f.by, on: f.on, t: 0 };
			if ( f.on.action ) f.on.action.fouledBy = f.by;
			if ( m.shot && m.shot.shooter === f.on ) m.shot.fouledBy = f.by;
			// The shot is already up or on its way: let it finish.
			return;

		}

		const bonus = m.config.freeThrows && m.teams[ f.by.team ].fouls > m.config.bonusAfter;
		this.message( bonus ? 'Reach-in. Bonus free throws' : 'Reach-in foul', 'warn', f.by.team );
		const x = f.on.x, z = f.on.z;
		m.deadBall();
		if ( f.on.action ) f.on.action = null;
		this.stop( 1.3, () => bonus ? this.startFreeThrows( f.on, 2 ) : this.awardBall( f.on.team, x, z, true ), bonus );

	}

	resolveShootingFoul( shots ) {

		const m = this.match, f = this.pendingFoul;
		if ( ! f ) return;
		this.pendingFoul = null;
		m.deadBall();
		if ( m.config.freeThrows ) this.stop( 1.4, () => this.startFreeThrows( f.on, shots ), true );
		else this.stop( 1.2, () => this.check( f.on.team ) );

	}

	goaltending( p, shot ) {

		const m = this.match;
		this.message( 'Goaltending', 'warn', p.team );
		m.emit( 'whistle', { reason: 'goaltending' } );
		shot.made = true;
		shot.done = true;
		m.ball.state = 'dead';
		this.onBasket( shot.side, shot );
		m.shot = null;

	}

	startFreeThrows( shooter, count ) {

		const m = this.match, side = m.attackSide( shooter.team );
		this.ft = { shooter, left: count, total: count, ready: false, released: false, side };
		m.offense = shooter.team;
		this.possession = shooter.team;
		this.spots.clear();
		const hx = side * COURT.hoopX;
		const face = { faceX: hx, faceZ: 0 };
		const put = ( p, u, w ) => {

			attackToWorld( side, u, w, _spot );
			p.place( _spot.x, _spot.z, Math.atan2( hx - _spot.x, - _spot.z ) );
			this.spots.set( p, Object.assign( { x: _spot.x, z: _spot.z }, face ) );

		};

		put( shooter, COURT.hoopX - COURT.freeThrowX + 0.12, 0 );
		const mates = m.teams[ shooter.team ].players.filter( p => p !== shooter ).sort( ( a, b ) => b.body.reach - a.body.reach );
		const foes = m.teams[ 1 - shooter.team ].players.slice().sort( ( a, b ) => b.body.reach - a.body.reach );
		const lane = COURT.keyHalfWidth + 0.38;
		const foeSpots = [[ 0.5, lane ], [ 0.5, - lane ], [ 2.4, lane ], [ 7.4, 2.4 ], [ 7.4, - 2.4 ]];
		const mateSpots = [[ 1.45, lane ], [ 1.45, - lane ], [ 7.7, 1 ], [ 7.7, - 1 ]];
		foes.forEach( ( p, i ) => put( p, foeSpots[ i ][ 0 ], foeSpots[ i ][ 1 ] ) );
		mates.forEach( ( p, i ) => put( p, mateSpots[ i ][ 0 ], mateSpots[ i ][ 1 ] ) );
		if ( ! m.lockUser && m.user && m.user.team === shooter.team ) m.switchTo( shooter );

		for ( const p of m.players ) p.emote = null;
		m.emit( 'cut' );
		this.setPhase( 'freethrow' );
		this.feedShooter();

	}

	feedShooter() {

		const m = this.match, p = this.ft.shooter, b = m.ball.body;
		b.x = p.x + this.ft.side * 0.5;
		b.y = 1.3;
		b.z = p.z;
		b.vx = b.vy = b.vz = 0;
		m.shot = null;
		m.give( p, 'feed' );
		this.ft.ready = false;
		this.ft.released = false;
		this.t = 0;

	}

	freeThrowDone( made ) {

		const ft = this.ft, m = this.match;
		if ( ! ft ) return;
		ft.left --;

		if ( ft.left > 0 ) {

			m.ball.state = 'dead';
			this.ft.again = 1.15;
			return;

		}

		this.ft = null;
		this.spots.clear();
		if ( made ) this.afterBasket( ft.shooter.team );
		else {

			this.setPhase( 'live' );
			this.shotClock = m.config.shotClockReset;

		}

	}

	// ------------------------------------------------------------ periods

	tipoff() {

		const m = this.match;
		this.spots.clear();
		this.jumpers = m.teams.map( t => t.players.reduce( ( a, b ) => b.body.reach > a.body.reach ? b : a ) );

		m.teams.forEach( ( t, i ) => {

			const side = m.attackSide( i );
			let k = 0;

			for ( const p of t.players ) {

				const jumper = p === this.jumpers[ i ];
				let x, z;

				if ( jumper ) {

					x = - side * 0.5;
					z = 0;

				} else {

					const spot = [[ 3.6, 0.2 ], [ 1.2, 3.0 ], [ 1.2, - 3.0 ], [ - 1.6, 2.6 ]][ k ++ ];
					x = - side * spot[ 0 ];
					z = spot[ 1 ] * ( i ? - 1 : 1 );

				}

				p.place( x, z, Math.atan2( - x, - z ) );
				this.spots.set( p, { x, z, faceX: 0, faceZ: 0, jumper } );

			}

		} );

		const b = m.ball.body;
		b.x = b.z = 0;
		b.y = 1.7;
		b.vx = b.vy = b.vz = b.wx = b.wy = b.wz = 0;
		m.ball.state = 'scripted';
		m.ball.holder = null;
		this.tossAt = m.rng.range( 1.7, 2.4 );
		this.tossDone = false;
		this.leapAt = this.jumpers.map( () => this.tossAt + 0.86 + m.rng.gauss() * 0.09 );
		this.setPhase( 'tipoff' );

	}

	stepTipoff() {

		const m = this.match, b = m.ball.body;

		if ( ! this.tossDone ) {

			if ( this.t >= this.tossAt ) {

				this.tossDone = true;
				b.vy = 7.5;
				m.emit( 'whistle', { reason: 'tip' } );

			}

			return;

		}

		m.hits.length = 0;
		stepBall( b, m.hits );

		this.jumpers.forEach( ( p, i ) => {

			if ( ! p.controlled ) p.intent.jump = this.t >= this.leapAt[ i ] && this.t < this.leapAt[ i ] + 0.1;

		} );

		let winner = null, best = 0;

		for ( const p of this.jumpers ) {

			if ( p.grounded ) continue;
			p.handPosition( _hand );
			const d = Math.hypot( b.x - _hand.x, b.y - _hand.y, b.z - _hand.z );
			if ( d > 0.42 ) continue;
			const s = 1 + _hand.y + m.rng.next() * 0.25;
			if ( s > best ) {

				best = s;
				winner = p;

			}

		}

		if ( ! winner && b.y > 1.5 ) return;

		this.spots.clear();
		this.setPhase( 'live' );
		this.possession = - 1;

		if ( winner ) {

			const mates = m.teams[ winner.team ].players.filter( p => p !== winner );
			const to = m.rng.pick( mates );
			m.tossTo( to, 0.5 );
			m.pass = null;
			m.lastTouch = winner;
			m.offense = winner.team;
			m.emit( 'tip', { player: winner } );
			this.nextPossession = 1 - winner.team;

		}

		// Jumpers may not catch their own tip.
		for ( const p of this.jumpers ) p.cooldown.pickup = 1.1;
		m.ball.state = 'loose';

	}

	endPeriod() {

		const m = this.match, c = m.config;
		if ( this.phase === 'break' || this.phase === 'final' ) return;
		m.emit( 'buzzer', { kind: 'period' } );
		m.deadBall();
		m.teams.forEach( t => {

			const before = t.periodScores.reduce( ( a, b ) => a + b, 0 );
			t.periodScores.push( t.score - before );
			t.fouls = 0;

		} );

		if ( this.period >= c.periods && m.teams[ 0 ].score !== m.teams[ 1 ].score ) {

			this.finish();
			return;

		}

		this.setPhase( 'break' );
		m.emit( 'periodEnd', { period: this.period } );

		// Rest between periods.
		for ( const p of m.players ) {

			p.stamina = 1;
			p.fatigue *= this.period * 2 === c.periods ? 0.45 : 0.7;

		}

	}

	stepBreak() {

		if ( this.t < 3.4 ) return;
		const m = this.match, c = m.config;
		if ( this.period * 2 === c.periods ) m.flipped = ! m.flipped;
		this.period ++;
		this.overtime = this.period > c.periods;
		this.clock = this.overtime ? Math.max( 60, c.periodLength / 2 ) : c.periodLength;
		m.emit( 'periodStart', { period: this.period, overtime: this.overtime } );

		if ( this.overtime ) {

			this.tipoff();
			m.emit( 'cut' );
			return;

		}

		const team = this.nextPossession;
		this.nextPossession = 1 - team;
		this.possession = - 1;
		this.awardBall( team, 0, 7.5, false );

	}

	finish() {

		const m = this.match;
		this.finished = true;
		this.winner = m.teams[ 0 ].score === m.teams[ 1 ].score ? - 1 : m.teams[ 0 ].score > m.teams[ 1 ].score ? 0 : 1;
		this.setPhase( 'final' );
		m.deadBall();
		this.spots.clear();

		for ( const p of m.players ) {

			p.action = null;
			p.intent.mx = p.intent.mz = 0;
			if ( p.team === this.winner ) p.emote = { kind: 'win', t: - m.rng.range( 0, 0.8 ), duration: 8 };
			else p.emote = { kind: 'lose', t: 0, duration: 8 };

		}

		m.emit( 'final', { winner: this.winner } );

	}

	// ------------------------------------------------------------ clock

	step() {

		const m = this.match;
		this.t += DT;
		for ( const p of m.players ) {

			if ( ! p.outOfGame ) p.stats.seconds += this.phase === 'live' ? DT : 0;

			if ( p.emote ) {

				p.emote.t += DT;
				if ( p.emote.t >= p.emote.duration ) p.emote = null;

			}

		}

		switch ( this.phase ) {

			case 'tipoff':
				this.stepTipoff();
				break;

			case 'check':
				this.stepCheck();
				break;

			case 'inbound':
				if ( this.full && ! this.inboundDead && this.clock > 0 && ! ( this.period >= m.config.periods && this.clock < 60 ) ) this.runClock();
				if ( this.phase === 'inbound' ) this.stepInbound();
				break;

			case 'dead':
				if ( this.later && this.t >= this.later.at ) {

					// Free throws are still taken when the foul came before the horn.
					const { fn, keepsPeriod } = this.later;
					this.later = null;
					if ( this.full && this.clock <= 0 && ! keepsPeriod ) this.endPeriod();
					else fn();

				}

				break;

			case 'freethrow':
				if ( this.ft.again !== undefined ) {

					this.ft.again -= DT;
					if ( this.ft.again <= 0 ) {

						delete this.ft.again;
						this.feedShooter();

					}

				} else if ( ! this.ft.ready && this.t > 0.9 ) this.ft.ready = true;
				break;

			case 'break':
				this.stepBreak();
				break;

			case 'live':
				this.stepLive();
				break;

		}

	}

	runClock() {

		const before = this.clock;
		this.clock = Math.max( 0, this.clock - DT );
		if ( Math.ceil( before ) !== Math.ceil( this.clock ) && this.clock < 5 && this.clock > 0 ) this.match.emit( 'tick', { left: Math.ceil( this.clock ) } );
		if ( this.clock <= 0 && before > 0 && this.phase === 'inbound' ) this.endPeriod();

	}

	stepLive() {

		const m = this.match, ball = m.ball, holder = ball.holder;

		if ( this.pendingFoul ) {

			// Resolve even when the fouled shooter never got the ball away.
			this.pendingFoul.t += DT;
			if ( this.pendingFoul.t > 2.6 || ( holder && holder !== this.pendingFoul.on ) ) this.resolveShootingFoul( m.config.points.two );
			return;

		}

		if ( this.full || m.config.timeLimit ) {

			if ( this.clock > 0 ) this.runClock();

			if ( this.clock <= 0 ) {

				const inAir = ball.state === 'shot' && m.shot && ! m.shot.done;

				if ( ! inAir ) {

					if ( this.full ) this.endPeriod();
					else if ( m.teams[ 0 ].score !== m.teams[ 1 ].score ) this.finish();
					else this.clock = 20;

				}

				return;

			}

		}

		if ( m.config.shotClock && this.possession >= 0 ) {

			const inAir = ball.state === 'shot' && m.shot && ! m.shot.done;
			const before = this.shotClock;
			if ( ! inAir ) this.shotClock -= DT;
			if ( Math.ceil( before ) !== Math.ceil( this.shotClock ) && this.shotClock < 5 && this.shotClock > 0 ) m.emit( 'tick', { left: Math.ceil( this.shotClock ) } );

			if ( this.shotClock <= 0 && ! inAir ) {

				if ( ball.state !== 'loose' ) this.shotClockViolation();
				return;

			}

		}

		if ( ! holder ) return;

		if ( this.needClear && isThree( 1, holder.x, holder.z ) ) {

			this.needClear = false;
			m.emit( 'cleared', { team: holder.team } );

		}

		if ( this.full ) {

			const depth = m.attackSide( holder.team ) * holder.x;

			if ( depth > 0.4 ) this.frontcourt = true;
			else if ( depth < - 0.15 ) {

				if ( this.frontcourt && holder.team === this.possession ) this.violation( 'Backcourt violation', holder.team );
				else {

					this.backcourtTime += DT;
					if ( this.backcourtTime > 8 ) this.violation( 'Eight seconds', holder.team );

				}

			}

		}

	}

	onExtraBall() {}

}
