import { clamp, clamp01, lerp, segmentDistance } from '../../core/math.js';
import { COURT, DT, attackToWorld, isThree, worldToAttack } from '../constants.js';
import { canDunk, estimateMake } from '../ShotModel.js';
import { SPOTS } from '../rules/GameRules.js';
import { PLAYS, pickPlay } from './Plays.js';

// Team offense: spacing, set plays and the ball handler's reads. Every option is
// scored in expected points from what the player can see, then the best one wins.

const _a = { u: 0, w: 0 };
const _w = { x: 0, z: 0 };

export class Offense {

	constructor( brain ) {

		this.brain = brain;
		this.match = brain.match;
		this.play = null;
		this.jobs = new Map(); // player -> { type, x, z, ... }
		this.think = 0;
		this.values = {}; // running points per play, used to call what works
		this.lastPlay = null;
		this.possession = 0;
		this.playCooldown = 0;

	}

	get side() {

		return this.match.attackSide( this.brain.team );

	}

	learn( points ) {

		const name = this.lastPlay;
		if ( ! name ) return;
		const v = this.values[ name ] || ( this.values[ name ] = { mean: 1, n: 1 } );
		v.n ++;
		v.mean += ( points - v.mean ) / Math.min( v.n, 8 );

	}

	/** Expected points for a player shooting from where they stand. */
	shotValue( p, contest, moving ) {

		const m = this.match, side = this.side;
		const three = isThree( side, p.x, p.z );
		const d = Math.hypot( side * COURT.hoopX - p.x, p.z );
		const kind = d < 1.6 ? canDunk( p, false ) ? 'dunk' : 'layup' : d < 3 && moving ? 'layup' : 'jumper';
		// Defenders close out while the ball goes up.
		contest += ( 1 - contest ) * ( kind === 'jumper' ? 0.3 : 0.1 );
		return estimateMake( p, kind, side, p.x, p.z, contest, moving ? 2.5 : 0 ) * ( three ? m.config.points.three : m.config.points.two );

	}

	/** Contest a player should expect from the defenders they can see. */
	perceivedContest( p ) {

		const m = this.match, hx = this.side * COURT.hoopX;
		let worst = 0;

		for ( const q of m.opponents( p ) ) {

			if ( q.outOfGame ) continue;
			const v = m.perception.see( p, q );
			const dx = v.x - p.x, dz = v.z - p.z, d = Math.hypot( dx, dz );
			if ( d > 3.2 ) continue;
			const hd = Math.hypot( hx - p.x, p.z ) || 1;
			const front = d > 0.05 ? ( dx * ( hx - p.x ) - dz * p.z ) / ( d * hd ) : 1;
			const c = clamp01( ( 2.35 - d ) / 1.6 ) * 0.8 * lerp( 0.35, 1, clamp01( front * 0.5 + 0.5 ) ) * lerp( 0.7, 1, q.skill.defense );
			worst = Math.max( worst, c );

		}

		return worst;

	}

	/** Width of the driving lane to the rim: 0 closed, 1 wide open. */
	laneOpen( p ) {

		const m = this.match, hx = this.side * COURT.hoopX;
		let open = 1;

		for ( const q of m.opponents( p ) ) {

			if ( q.outOfGame ) continue;
			const v = m.perception.see( p, q );
			const lane = segmentDistance( v.x, v.z, p.x, p.z, hx, 0 );
			if ( lane.t <= 0.02 ) continue;
			let w = clamp01( ( lane.d - 0.3 ) / 1.3 );
			// The defender on the ball can be beaten off the dribble; help at the rim cannot.
			if ( lane.t < 0.35 ) w = lerp( w, 1, clamp01( 0.35 + ( p.skill.handling - q.skill.defense ) * 0.6 + ( p.body.sprint - q.body.sprint ) * 0.12 ) );
			open = Math.min( open, w );

		}

		return open;

	}

	/** Chance that a pass arrives. */
	passSafety( from, to ) {

		const m = this.match;
		const d = Math.hypot( to.x - from.x, to.z - from.z );
		if ( d < 1.4 ) return 0.2;
		let safe = 0.985 - Math.max( 0, d - 9 ) * 0.03;

		for ( const q of m.opponents( from ) ) {

			if ( q.outOfGame ) continue;
			const v = m.perception.see( from, q );
			const lane = segmentDistance( v.x, v.z, from.x, from.z, to.x, to.z );
			if ( lane.t < 0.06 ) continue;
			const danger = clamp01( 1 - ( lane.d - 0.25 ) / ( 0.55 + d * 0.05 * lane.t ) );
			safe -= danger * lerp( 0.35, 0.65, lane.t ) * lerp( 0.7, 1.1, q.skill.defense );

		}

		return clamp01( safe );

	}

	// ------------------------------------------------------------ team plan

	plan() {

		const m = this.match, rules = m.rules;
		const holder = m.ball.holder && m.ball.holder.team === this.brain.team ? m.ball.holder : null;

		if ( rules.possession !== this.possession ) {

			this.possession = rules.possession;
			this.endPlay();

		}

		this.playCooldown -= DT;
		if ( this.play ) {

			this.play.t += DT;
			this.play.stageT += DT;
			const alive = PLAYS[ this.play.name ].step( this, this.play, holder );
			if ( ! alive || this.play.t > 9 ) this.endPlay();

		}

		this.think -= DT;
		if ( this.think > 0 ) return;
		this.think = 0.15;
		this.space( holder );

		if ( rules.phase !== 'live' || ! holder ) return;
		const depth = this.side * holder.x;

		// A user asking for a screen always gets one.
		if ( m.screenCall && m.screenCall.player.team === this.brain.team && m.time - m.screenCall.time < 0.4 ) {

			m.screenCall = null;
			if ( this.startPlay( 'pickroll', holder ) ) return;

		}

		if ( this.play || this.playCooldown > 0 || rules.needClear ) return;
		if ( ! m.config.half && depth < 4 ) return;
		if ( rules.shotClock !== undefined && rules.shotClock < 6 ) return;

		if ( holder.controlled ) {

			// Teammates keep moving for a human ball handler without hijacking the play.
			if ( this.brain.players.length >= 3 && m.rng.chance( 0.35 ) ) this.startPlay( 'motion', holder );
			else this.playCooldown = 1;
			return;

		}

		const name = pickPlay( this, holder );
		if ( name ) this.startPlay( name, holder );
		else this.playCooldown = 0.8;

	}

	startPlay( name, holder ) {

		const play = { name, t: 0, stage: 0, stageT: 0, roles: {}, side: 1 };
		if ( ! PLAYS[ name ].start( this, play, holder ) ) return false;
		this.play = play;
		this.lastPlay = name;
		this.match.emit( 'play', { team: this.brain.team, name, label: PLAYS[ name ].label } );
		return true;

	}

	endPlay() {

		this.play = null;
		this.playCooldown = this.match.rng.range( 0.6, 1.6 ) * ( 1 - this.brain.style.pace * 0.5 );

	}

	/** Gives everyone without a play role a floor spot that keeps the court wide. */
	space( holder ) {

		const m = this.match, side = this.side;
		const roster = this.brain.players.filter( p => ! p.outOfGame );
		if ( ! roster.length ) return;
		const spots = SPOTS[ roster.length ].map( s => s.slice() );
		const ball = m.ball.body;
		worldToAttack( side, ball.x, ball.z, _a );
		const roles = this.play ? Object.values( this.play.roles ) : [];
		const free = roster.filter( p => p !== holder && ! roles.includes( p ) );

		if ( holder && spots.length > 1 ) {

			// The handler replaces the nearest spot.
			let bi = 0, bd = Infinity;
			spots.forEach( ( s, i ) => {

				const d = Math.hypot( s[ 0 ] - _a.u, s[ 1 ] - _a.w );
				if ( d < bd ) {

					bd = d;
					bi = i;

				}

			} );
			spots.splice( bi, 1 );

		}

		for ( const s of spots ) {

			// Drift away from the ball so help has further to travel.
			const du = s[ 0 ] - _a.u, dw = s[ 1 ] - _a.w, d = Math.hypot( du, dw ) || 1;
			if ( d < 3.6 && _a.u < 11 ) {

				s[ 1 ] = clamp( s[ 1 ] + dw / d * ( 3.6 - d ), - 6.9, 6.9 );
				s[ 0 ] = clamp( s[ 0 ] + du / d * ( 3.6 - d ) * 0.5, 0.2, 8.6 );

			}

		}

		// Shooters to the arc, bigs near the rim, otherwise shortest run.
		for ( const p of free.sort( ( a, b ) => a.slot - b.slot ) ) {

			if ( ! spots.length ) break;
			worldToAttack( side, p.x, p.z, _a );
			let bi = 0, bs = Infinity;

			spots.forEach( ( s, i ) => {

				const inside = s[ 0 ] < 3.2 && Math.abs( s[ 1 ] ) < 4;
				const fit = inside ? p.skill.shooting - p.skill.finishing : ( 1 - p.skill.shooting ) * 0.8;
				const cost = Math.hypot( s[ 0 ] - _a.u, s[ 1 ] - _a.w ) + fit * 5;
				if ( cost < bs ) {

					bs = cost;
					bi = i;

				}

			} );

			const s = spots.splice( bi, 1 )[ 0 ];
			const old = this.jobs.get( p );
			if ( old && old.type !== 'spot' && old.until > m.time ) continue;
			attackToWorld( side, s[ 0 ], s[ 1 ], _w );
			this.jobs.set( p, { type: 'spot', x: _w.x, z: _w.z, until: 0 } );

		}

	}

	// ------------------------------------------------------------ individuals

	act( p, mind ) {

		const m = this.match, rules = m.rules;

		if ( rules.phase === 'inbound' ) {

			this.getOpen( p );
			return;

		}

		if ( m.pass && m.pass.to === p && m.ball.state === 'pass' ) {

			this.receive( p );
			return;

		}

		if ( m.ball.holder === p ) this.handle( p, mind );
		else this.offBall( p, mind );

	}

	receive( p ) {

		const pass = this.match.pass, b = this.match.ball.body;
		const left = Math.max( 0.03, pass.eta - pass.t );
		const x = lerp( pass.target.x, b.x + b.vx * left, 0.6 ), z = lerp( pass.target.z, b.z + b.vz * left, 0.6 );
		this.brain.moveTo( p, x, z, { sprint: Math.hypot( x - p.x, z - p.z ) > 1, ease: 0.35 } );

	}

	/** Shake free to receive an inbound pass, or run the floor. */
	getOpen( p ) {

		const m = this.match, rules = m.rules, inb = rules.inbounder;
		if ( p === inb ) return;

		if ( p === rules.receiver ) {

			const sx = clamp( inb.x, - 11.4, 11.4 );
			const wobble = Math.sin( m.time * 2.1 + p.id ) * 1.8;
			const x = sx - Math.sign( sx || 1 ) * ( Math.abs( inb.x ) > 13.5 ? 0.6 : 0 );
			const z = Math.abs( inb.z ) > 7 ? Math.sign( inb.z ) * 4 : inb.z * 0.2 + wobble;
			this.brain.moveTo( p, x + ( Math.abs( inb.z ) > 7 ? wobble : 0 ), z, { sprint: Math.hypot( x - p.x, z - p.z ) > 3 } );
			return;

		}

		const job = this.jobs.get( p );
		if ( job ) this.brain.moveTo( p, job.x, job.z, { sprint: Math.hypot( job.x - p.x, job.z - p.z ) > 5 } );

	}

	offBall( p, mind ) {

		const m = this.match, it = p.intent, side = this.side;
		const holder = m.ball.holder;
		const job = this.jobs.get( p );
		if ( ! job ) return;

		if ( job.type === 'screen' ) {

			const d = this.brain.moveTo( p, job.x, job.z, { sprint: true, ease: 0.4, stop: 0.2 } );
			if ( d < 0.42 ) it.screen = true;
			return;

		}

		if ( job.type === 'cut' || job.type === 'roll' ) {

			this.brain.moveTo( p, job.x, job.z, { sprint: true, ease: 0.3 } );
			return;

		}

		if ( job.type === 'post' ) {

			const d = this.brain.moveTo( p, job.x, job.z, { sprint: Math.hypot( job.x - p.x, job.z - p.z ) > 4, ease: 0.5 } );
			it.stance = d < 0.8;
			return;

		}

		// Spot-up: hold spacing, and slide to an open window when covered.
		let tx = job.x, tz = job.z;
		const near = m.nearestOpponent( p );

		if ( holder && near.distance < 1.4 && Math.hypot( tx - p.x, tz - p.z ) < 0.8 ) {

			mind.cutT -= DT;

			if ( mind.cutT <= 0 && ! this.play ) {

				// Overplayed: go behind the defense.
				mind.cutT = m.rng.range( 3.5, 8 ) * lerp( 1.4, 0.9, this.brain.iq );
				const hx = side * COURT.hoopX;
				const dv = m.perception.see( p, near.player );
				const watching = Math.hypot( hx - dv.x, dv.z ) > Math.hypot( hx - p.x, p.z ) - 0.4;
				if ( watching || m.rng.chance( 0.35 ) ) {

					this.jobs.set( p, { type: 'cut', x: hx - side * 0.7, z: Math.sign( p.z || 1 ) * 0.7, until: m.time + 1.7 } );
					return;

				}

			}

			const px = p.x - near.player.x, pz = p.z - near.player.z, pd = Math.hypot( px, pz ) || 1;
			tx += px / pd * 0.7;
			tz += pz / pd * 0.7;

		}

		tx = clamp( tx, - COURT.halfLength + 0.5, COURT.halfLength - 0.5 );
		tz = clamp( tz, - COURT.halfWidth + 0.45, COURT.halfWidth - 0.45 );
		const d = Math.hypot( tx - p.x, tz - p.z );
		const breaking = ! m.config.half && side * m.ball.body.x < 2;
		this.brain.moveTo( p, tx, tz, { sprint: d > ( breaking ? 2 : 3.5 ), ease: 0.7, stop: 0.2 } );

	}

	shootFreeThrow( p, mind ) {

		const m = this.match, ft = m.rules.ft;

		if ( ! ft || ft.shooter !== p || ! ft.ready || p.action ) {

			mind.wait = m.rng.range( 0.4, 1 );
			return;

		}

		mind.wait -= DT;
		if ( mind.wait <= 0 ) {

			p.intent.autoRelease = true;
			p.intent.shoot = true;

		}

	}

	// ------------------------------------------------------------ ball handler

	shoot( p ) {

		p.intent.shoot = true;
		p.intent.autoRelease = true;
		p.prevIntent.shoot = false;

	}

	pass( p, q, style = null ) {

		p.intent.pass = true;
		p.intent.passTarget = q.index;
		p.intent.passStyle = style;

	}

	/** Best teammate to pass to and what that is worth. */
	bestPass( p ) {

		const m = this.match, side = this.side;
		let best = null, value = 0, safety = 0;

		for ( const q of this.brain.players ) {

			if ( q === p || q.outOfGame ) continue;
			if ( ! this.legalPass( p, q ) ) continue;
			const safe = this.passSafety( p, q );
			const job = this.jobs.get( q );
			const cutting = job && ( job.type === 'cut' || job.type === 'roll' );
			let ev = this.shotValue( q, this.perceivedContest( q ), cutting );
			if ( cutting && Math.hypot( side * COURT.hoopX - q.x, q.z ) < 3.5 ) ev += 0.12;
			if ( m.ballCall && m.ballCall.player === q && m.time - m.ballCall.time < 1.2 ) ev += 0.35;
			// A human teammate should not be frozen out.
			if ( q.controlled ) ev += 0.08;
			const total = ev * Math.pow( safe, 1.5 ) - ( 1 - safe ) * 0.6;
			if ( total > value ) {

				value = total;
				best = q;
				safety = safe;

			}

		}

		return { player: best, value, safety };

	}

	/** Never throw it back over half court. */
	legalPass( p, q ) {

		if ( this.match.config.half ) return true;
		return this.side * p.x < - 0.6 || this.side * q.x > 1.6;

	}

	handle( p, mind ) {

		const m = this.match, it = p.intent, side = this.side, hx = side * COURT.hoopX;
		const rules = m.rules, iq = this.brain.iq;
		if ( rules.phase !== 'live' ) return;
		if ( p.action && p.action.type !== 'secure' ) return;

		const dHoop = Math.hypot( hx - p.x, p.z );
		mind.think -= DT;
		mind.hold += DT;
		if ( mind.lastHold !== m.lastTouch || mind.heldFrom === undefined ) mind.heldFrom = m.time;
		mind.lastHold = m.lastTouch;

		if ( rules.needClear ) {

			this.clearBall( p );
			return;

		}

		// Bring it up.
		if ( ! m.config.half && side * p.x < 3.2 ) {

			this.advance( p, mind );
			return;

		}

		const clock = Math.min( rules.shotClock === undefined ? 20 : rules.shotClock, m.config.half ? 99 : rules.clock );

		// Beat the horn with whatever is there.
		if ( clock < 1.5 && dHoop < 11 ) {

			it.sprint = false;
			this.shoot( p );
			return;

		}

		if ( mind.think <= 0 ) {

			mind.think = lerp( 0.22, 0.1, iq );
			this.decide( p, mind, dHoop, clock );

		}

		if ( it.shoot || it.pass || it.move ) return;
		this.execute( p, mind, dHoop );

	}

	/** Compares shooting, passing and driving in expected points. */
	decide( p, mind, dHoop, clock ) {

		const m = this.match, iq = this.brain.iq, rng = m.rng;
		const full = m.config.shotClock || 20;
		const urgency = clamp01( 1 - clock / full );
		const contest = this.perceivedContest( p );
		const lane = this.laneOpen( p );
		const three = m.config.points.three, two = m.config.points.two;
		const noise = () => rng.gauss() * lerp( 0.16, 0.03, iq );
		const stuck = p.usedDribble && ! m.ball.dribbling;

		const shootNow = this.shotValue( p, contest, p.speed > 2 ) + noise();
		const option = this.bestPass( p );
		// Moving the ball has a cost, so it must lead to something clearly better.
		const passEV = option.player ? option.value + noise() - two * 0.05 : - 1;
		const rimEV = ( 0.36 + 0.46 * p.skill.finishing ) * two * lerp( 0.62, 1.08, lane );
		const driveEV = stuck ? - 1 : rimEV * clamp01( 1.08 - dHoop * 0.03 ) + noise();

		// Bar for taking what is there right now, falling as the clock runs down.
		let bar = lerp( three * 0.32 + two * 0.17, two * 0.3, Math.pow( urgency, 1.6 ) );
		if ( this.play && this.play.name !== 'motion' && this.play.stage < 2 ) bar += 0.14;
		if ( clock < 2.2 ) bar = - 1;

		if ( dHoop < 1.7 ) {

			if ( shootNow > passEV * 0.92 || contest < 0.45 || stuck || clock < 3 ) {

				p.intent.sprint = canDunk( p, p.speed > 2 );
				this.shoot( p );
				return;

			}

		}

		// Once downhill, the drive itself picks the finish.
		const driving = mind.plan === 'drive' && dHoop > 2.2 && clock > 2.5;

		if ( ! driving && shootNow >= bar && shootNow >= passEV * 0.97 && shootNow >= driveEV * 0.9 && ( dHoop < 8.2 || clock < 2.5 ) ) {

			// Freeze a jumpy defender with a fake first.
			if ( ! stuck && contest > 0.35 && contest < 0.75 && ! m.ball.dribbling && rng.chance( 0.18 * iq ) ) {

				mind.pumpT = 0.1;
				p.intent.shoot = true;
				p.prevIntent.shoot = false;
				return;

			}

			this.shoot( p );
			return;

		}

		const held = m.time - mind.heldFrom;
		const passBar = Math.max( bar, driveEV * 0.97, shootNow + two * 0.04 );

		if ( option.player && option.safety > lerp( 0.55, 0.72, iq ) && ( passEV > passBar || stuck && passEV > 0 || held > 3.4 && mind.plan !== 'drive' && passEV > two * 0.38 && rng.chance( 0.2 ) ) && held > 0.45 ) {

			this.pass( p, option.player );
			return;

		}

		if ( stuck ) {

			if ( held > 1.6 || clock < 4 ) {

				if ( option.player && option.safety > 0.45 ) this.pass( p, option.player );
				else this.shoot( p );

			}

			return;

		}

		// Attack when the lane or the matchup allows it.
		const near = m.nearestOpponent( p );
		const edge = near.player ? ( p.body.sprint - near.player.body.sprint ) * 0.14 + ( p.skill.handling - near.player.skill.defense ) * 0.3 : 0.3;
		const want = driveEV + edge * 0.35 + urgency * 0.3 + ( p.skill.finishing - p.skill.shooting ) * 0.3;

		mind.driveT = ( mind.driveT || 0 ) - mind.think;
		const go = mind.driveT <= 0;
		if ( go ) mind.driveT = rng.range( 0.4, 0.8 );

		if ( go && mind.plan !== 'drive' && want > two * 0.53 && ( ! this.play || this.play.stage >= 2 || this.play.name === 'isolation' || this.play.name === 'motion' ) && rng.chance( 0.38 + urgency * 0.45 ) ) {

			mind.plan = 'drive';
			mind.planT = 0;
			mind.side = this.driveSide( p );
			m.scouting[ p.team ].noteDrive( p, mind.side );

		} else if ( mind.plan === 'drive' && ( mind.planT > 2.4 || lane < 0.12 && dHoop > 4 && mind.planT > 0.9 && rng.chance( 0.3 ) ) ) {

			mind.plan = 'read';

		}

		// Break the defender down.
		mind.moveT -= mind.think;
		const v = near.player ? m.perception.see( p, near.player ) : null;
		const close = v ? Math.hypot( v.x - p.x, v.z - p.z ) : 9;

		if ( mind.moveT <= 0 && close < 1.75 && close > 0.6 && dHoop > 2 && p.stamina > 0.18 && m.ball.dribbling ) {

			const urge = lerp( 0.05, 0.55, p.skill.handling ) * ( mind.plan === 'drive' ? 1.2 : 0.55 );
			if ( rng.chance( urge ) ) {

				p.intent.move = this.pickMove( p, near.player, v, dHoop, three > two * 1.2 );
				mind.moveT = rng.range( 0.5, 1.5 );
				if ( p.comboTimer > 0 && p.combo < 3 && rng.chance( p.skill.handling * 0.5 ) ) mind.moveT = 0.2;

			}

		}

	}

	/** Attack the defender's top foot, or whichever side has fewer helpers. */
	driveSide( p ) {

		const m = this.match, hx = this.side * COURT.hoopX;
		const ux = hx - p.x, uz = - p.z, d = Math.hypot( ux, uz ) || 1;
		let score = 0;

		for ( const q of m.opponents( p ) ) {

			const v = m.perception.see( p, q );
			const lateral = ( ( v.x - p.x ) * uz - ( v.z - p.z ) * ux ) / d; // positive = handler's left
			const ahead = ( ( v.x - p.x ) * ux + ( v.z - p.z ) * uz ) / d;
			if ( ahead < 0 || ahead > 7 ) continue;
			score -= Math.sign( lateral ) * clamp01( 1 - Math.abs( lateral ) / 3 ) * ( ahead < 2 ? 1.4 : 0.6 );

		}

		score += p.strongHand * 0.25 + m.rng.gauss() * 0.4;
		return score > 0 ? 1 : - 1;

	}

	pickMove( p, defender, v, dHoop, likesThree ) {

		const rng = this.match.rng;
		const closing = - ( ( v.x - p.x ) * v.vx + ( v.z - p.z ) * v.vz );
		return rng.weighted( [
			[ 'crossover', 1.1 ],
			[ 'hesitation', p.speed > 2 ? 1.2 : 0.4 ],
			[ 'between', 0.6 ],
			[ 'behind', 0.7 * p.skill.handling ],
			[ 'spin', dHoop < 5 && p.speed > 1.5 ? 0.9 : 0.15 ],
			[ 'stepback', p.skill.shooting > 0.6 && dHoop > 4 && dHoop < 7.2 ? ( closing > 0.4 ? 1.2 : 0.5 ) * ( likesThree ? 1.2 : 0.8 ) : 0 ]
		] );

	}

	execute( p, mind, dHoop ) {

		const m = this.match, it = p.intent, hx = this.side * COURT.hoopX;
		mind.planT += DT;

		if ( p.usedDribble && ! m.ball.dribbling ) return;

		if ( mind.plan === 'drive' ) {

			this.drive( p, mind, dHoop );
			return;

		}

		// Play script for the ball handler.
		const job = this.jobs.get( p );
		if ( job && job.type === 'handle' && job.until > m.time ) {

			this.brain.moveTo( p, job.x, job.z, { sprint: job.sprint, ease: 0.6 } );
			return;

		}

		// Otherwise probe around the arc, sizing the defender up.
		if ( m.time - mind.heldFrom < 0.5 && ! m.ball.dribbling ) return;
		const home = attackToWorld( this.side, 7.7, clamp( this.side * p.z, - 4.2, 4.2 ), _w );
		const sway = Math.sin( m.time * 1.3 + p.id * 1.7 ) * 1.1;

		if ( dHoop < 5.5 && dHoop > 2.4 && m.nearestOpponent( p ).distance < 1.6 && p.skill.finishing > p.skill.shooting && p.slot >= 3 ) {

			// Bigs back their man down instead of retreating.
			it.stance = true;
			it.mx = ( hx - p.x ) / dHoop;
			it.mz = - p.z / dHoop;
			return;

		}

		this.brain.moveTo( p, home.x, home.z + sway, { ease: 2.4 } );

	}

	drive( p, mind, dHoop ) {

		const m = this.match, it = p.intent, hx = this.side * COURT.hoopX;
		const ux = ( hx - p.x ) / dHoop, uz = - p.z / dHoop;
		let sx = ux, sz = uz;

		for ( const q of m.opponents( p ) ) {

			const v = m.perception.see( p, q );
			const rx = v.x - p.x, rz = v.z - p.z, d = Math.hypot( rx, rz );
			const ahead = rx * ux + rz * uz;
			if ( ahead < - 0.2 || d > 2.6 ) continue;
			// Go around, on the planned side for the first defender.
			const lateral = rx * uz - rz * ux;
			const dir = Math.abs( lateral ) < 0.35 ? mind.side : - Math.sign( lateral );
			const w = clamp01( ( 2.6 - d ) / 1.9 ) * 1.25;
			sx += uz * dir * w;
			sz += - ux * dir * w;

		}

		const len = Math.hypot( sx, sz ) || 1;
		it.mx = sx / len;
		it.mz = sz / len;
		// Stay in bounds near the corners.
		if ( Math.abs( p.z ) > COURT.halfWidth - 0.8 && Math.sign( it.mz ) === Math.sign( p.z ) ) it.mz = 0;
		if ( this.side * p.x > COURT.halfLength - 0.8 && this.side * it.mx > 0 ) it.mx = 0;
		it.sprint = p.stamina > 0.12;

		const toward = p.vx * ux + p.vz * uz;

		if ( dHoop < 3.9 ) {

			const lane = this.laneOpen( p );
			const contest = this.perceivedContest( p );
			const option = this.bestPass( p );
			const pts = m.config.points.two;
			const dunkRange = canDunk( p ) && toward > 2.6 && dHoop < 1 + toward * 0.5;
			const finish = estimateMake( p, dunkRange ? 'dunk' : 'layup', this.side, hx - ux * 0.8, - uz * 0.8, contest * 0.8 + ( 1 - lane ) * 0.2, 0 ) * pts;

			if ( option.player && option.safety > 0.7 && option.value > finish * 1.08 && dHoop < 3.4 ) {

				this.pass( p, option.player );
				mind.plan = 'read';
				return;

			}

			if ( dunkRange && ( lane > 0.3 || p.skill.vertical > 0.8 ) ) {

				it.sprint = true;
				this.shoot( p );
				mind.plan = 'read';
				return;

			}

			if ( dHoop < 2.7 && toward > 0.4 ) {

				it.sprint = false;
				this.shoot( p );
				mind.plan = 'read';
				return;

			}

			// Rim protector waiting: float it over the top.
			if ( contest > 0.4 && dHoop > 2.6 && toward > 1.8 && m.rng.chance( 0.012 + 0.03 * p.skill.shooting ) ) {

				it.sprint = false;
				this.shoot( p );
				mind.plan = 'read';

			}

		}

	}

	clearBall( p ) {

		const side = this.side;
		worldToAttack( side, p.x, p.z, _a );
		// Shortest way behind the arc that does not run into the sideline.
		const len = Math.hypot( _a.u, _a.w ) || 1;
		let u = Math.max( _a.u / len * 7.7, 1 ), w = _a.w / len * 7.7;
		if ( Math.abs( w ) > 6.2 || u < 3 ) {

			u = 5.6;
			w = Math.sign( w || 1 ) * 5.2;

		}

		attackToWorld( side, u, w, _w );
		this.brain.moveTo( p, _w.x, _w.z, { sprint: true } );

		const near = this.match.nearestOpponent( p );
		const option = this.bestPass( p );
		if ( option.player && isThree( side, option.player.x, option.player.z ) && near.distance < 1.6 && option.safety > 0.8 && this.match.rng.chance( 0.06 ) ) this.pass( p, option.player );

	}

	/** Push the ball up, attack early if the defense is not back. */
	advance( p, mind ) {

		const m = this.match, side = this.side, hx = side * COURT.hoopX;
		const it = p.intent;
		let back = 0;
		for ( const q of m.opponents( p ) ) if ( side * q.x > side * p.x - 0.5 ) back ++;
		let ahead = null;

		for ( const q of this.brain.players ) {

			if ( q === p || side * ( q.x - p.x ) < 4 ) continue;
			if ( m.openness( q ) > 0.75 && this.passSafety( p, q ) > 0.85 && ( ! ahead || side * q.x > side * ahead.x ) ) ahead = q;

		}

		if ( ahead && ! p.action && m.time - mind.heldFrom > 0.3 && ( p.slot >= 3 || m.rng.chance( 0.05 + 0.05 * p.skill.passing ) ) ) {

			this.pass( p, ahead );
			return;

		}

		// Bigs hand it to a guard rather than bringing it up themselves.
		const guard = this.brain.players[ 0 ];
		if ( p.slot >= 3 && guard !== p && this.legalPass( p, guard ) && this.passSafety( p, guard ) > 0.8 && m.time - mind.heldFrom > 0.35 && Math.hypot( guard.x - p.x, guard.z - p.z ) < 9 ) {

			this.pass( p, guard );
			return;

		}

		let tz = clamp( p.z, - 4.5, 4.5 );
		const near = m.nearestOpponent( p );
		if ( near.distance < 1.8 && side * ( near.player.x - p.x ) > 0 ) tz = p.z + ( p.z > near.player.z ? 1 : - 1 ) * 2.4;
		tz = clamp( tz, - 6.6, 6.6 );
		this.brain.moveTo( p, p.x + side * 4, tz, {} );
		it.sprint = back <= 2 || this.brain.style.pace > 0.2 && p.stamina > 0.5;
		if ( back <= 1 && Math.abs( hx - p.x ) < 12 ) {

			mind.plan = 'drive';
			mind.planT = 0;

		}

		if ( near.distance < 1.5 && m.ball.dribbling && m.rng.chance( 0.02 * p.skill.handling ) ) it.move = m.rng.pick( [ 'crossover', 'behind', 'hesitation' ] );

	}

}
