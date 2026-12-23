import { clamp, clamp01, lerp, segmentDistance } from '../../core/math.js';
import { COURT, DT, isThree } from '../constants.js';
import { SHOT_KINDS, riseTime } from '../ShotModel.js';
import { releaseHeight } from '../HoldPose.js';
import { ACTION_CODES } from './Perception.js';

// Man-to-man with help. Assignments come from size, speed and strength, change on
// switches, and each defender works from what they perceive, not from the truth.

export class Defense {

	constructor( brain ) {

		this.brain = brain;
		this.match = brain.match;
		this.men = new Map();
		this.helper = null;
		this.helpTime = 0;
		this.rotation = null;
		this.screenSeen = null;
		this.think = 0;
		this.possession = - 1;
		this.contain = null;
		this.switches = 0;

	}

	/** How badly a defender is outmatched by an opponent, for assignments and switches. */
	mismatch( defender, man ) {

		const size = Math.max( 0, man.body.reach - defender.body.reach ) * 1.5 + Math.max( 0, man.body.strength - defender.body.strength ) * 0.35 * clamp01( man.skill.finishing * 1.4 );
		const pace = Math.max( 0, man.body.sprint - defender.body.sprint ) * 0.32 + Math.max( 0, man.skill.handling - defender.skill.defense ) * 0.25;
		return size + pace - defender.skill.defense * 0.25;

	}

	assign() {

		const mine = this.brain.players.filter( p => ! p.outOfGame );
		const rival = this.match.teams[ 1 - this.brain.team ];
		const theirs = rival ? rival.players.filter( p => ! p.outOfGame ) : [];
		this.men.clear();
		if ( ! theirs.length || ! mine.length ) return;

		const free = new Set( theirs );
		// The best scorers get their defender first.
		const order = theirs.slice().sort( ( a, b ) => ( b.skill.shooting + b.skill.finishing ) - ( a.skill.shooting + a.skill.finishing ) );
		const pool = new Set( mine );

		for ( const man of order ) {

			let best = null, bs = Infinity;
			for ( const p of pool ) {

				const s = this.mismatch( p, man ) + Math.abs( p.slot - man.slot ) * 0.12;
				if ( s < bs ) {

					bs = s;
					best = p;

				}

			}

			if ( ! best ) break;
			pool.delete( best );
			free.delete( man );
			this.men.set( best, man );

		}

		for ( const p of pool ) this.men.set( p, theirs[ 0 ] );

	}

	defenderOf( man ) {

		for ( const [ p, q ] of this.men ) if ( q === man ) return p;
		return null;

	}

	/** Team decisions, a few times a second. */
	plan() {

		const m = this.match, rules = m.rules;

		if ( rules.possession !== this.possession ) {

			this.possession = rules.possession;
			this.helper = null;
			this.rotation = null;
			this.assign();

		}

		if ( ! this.men.size ) this.assign();
		this.helpTime -= DT;
		this.think -= DT;
		if ( this.think > 0 ) return;
		this.think = lerp( 0.2, 0.09, this.brain.iq );

		const holder = m.ball.holder;
		if ( ! holder || holder.team === this.brain.team ) {

			this.helper = null;
			return;

		}

		this.readScreen( holder );
		this.readHelp( holder );
		this.readCrossMatch( holder );

	}

	/** After scrambles, pick up whoever is closest instead of chasing across the floor. */
	readCrossMatch() {

		const list = [ ...this.men ];

		for ( let i = 0; i < list.length; i ++ ) for ( let j = i + 1; j < list.length; j ++ ) {

			const [ a, ma ] = list[ i ], [ b, mb ] = list[ j ];
			const d = ( p, q ) => Math.hypot( p.x - q.x, p.z - q.z );
			const now = d( a, ma ) + d( b, mb ), swapped = d( a, mb ) + d( b, ma );
			if ( now - swapped > 5 ) {

				this.men.set( a, mb );
				this.men.set( b, ma );
				return;

			}

		}

	}

	readScreen( holder ) {

		const m = this.match;
		const onBall = this.defenderOf( holder );
		if ( ! onBall ) return;

		for ( const s of m.teams[ holder.team ].players ) {

			if ( s === holder || ! s.action || s.action.type !== 'screen' || s.action === this.screenSeen ) continue;
			if ( Math.hypot( s.x - onBall.x, s.z - onBall.z ) > 1.7 ) continue;
			// Seeing the screen takes a beat.
			if ( s.action.t < m.perception.delay( onBall ) ) continue;

			this.screenSeen = s.action;
			const big = this.defenderOf( s );
			if ( ! big || big === onBall ) return;

			const cost = this.mismatch( big, holder ) + this.mismatch( onBall, s ) - this.mismatch( onBall, holder ) - this.mismatch( big, s );
			const threat = holder.skill.shooting - 0.55;

			if ( cost < 0.22 + this.brain.style.switchBias * 0.5 + threat * 0.4 ) {

				this.men.set( big, holder );
				this.men.set( onBall, s );
				this.switches ++;
				m.emit( 'defenseSwitch', { team: this.brain.team, on: holder, to: big } );

			} else {

				// Drop coverage: the big contains the ball while the guard fights over.
				this.contain = { player: big, until: m.time + 1.3 };

			}

			return;

		}

	}

	/** When the ball beats its defender, the nearest helper stops it and one more rotates. */
	readHelp( holder ) {

		const m = this.match, side = m.attackSide( holder.team );
		const hx = side * COURT.hoopX;
		const onBall = this.defenderOf( holder );
		const dBall = Math.hypot( hx - holder.x, holder.z );
		const toward = ( holder.vx * ( hx - holder.x ) - holder.vz * holder.z ) / ( dBall || 1 );
		const beaten = onBall && Math.hypot( hx - onBall.x, onBall.z ) > dBall - 0.15 && Math.hypot( onBall.x - holder.x, onBall.z - holder.z ) > 0.6;

		if ( ! beaten || dBall > 8 || toward < 1.2 && dBall > 3 ) {

			if ( this.helpTime <= 0 ) {

				this.helper = null;
				this.rotation = null;

			}

			return;

		}

		if ( this.helper && this.helpTime > 0 ) return;
		let best = null, bs = Infinity;

		for ( const [ p, man ] of this.men ) {

			if ( p === onBall || p.controlled ) continue;
			const lane = segmentDistance( p.x, p.z, holder.x, holder.z, hx, 0 );
			if ( Math.hypot( hx - p.x, p.z ) > dBall + 0.5 ) continue;
			// Leaving a shooter in the corner is expensive.
			const cost = lane.d + ( isThree( side, man.x, man.z ) ? man.skill.shooting * 1.6 : 0 ) - p.skill.defense;
			if ( lane.d < 4.6 && cost < bs ) {

				bs = cost;
				best = p;

			}

		}

		this.helper = best;
		this.helpTime = 0.8;
		this.rotation = null;

		if ( best ) {

			const left = this.men.get( best );
			let nd = Infinity;
			for ( const p of this.men.keys() ) {

				if ( p === best || p === onBall ) continue;
				const d = Math.hypot( p.x - left.x, p.z - left.z );
				if ( d < nd ) {

					nd = d;
					this.rotation = { player: p, man: left };

				}

			}

		}

	}

	// ------------------------------------------------------------ individual defense

	act( p, mind ) {

		const m = this.match, ball = m.ball;
		const man = this.men.get( p );

		if ( m.pass && this.jumpLane( p, mind ) ) return;
		if ( ! man ) {

			this.protectRim( p );
			return;

		}

		const holder = ball.holder;

		if ( holder && holder.team !== p.team ) {

			if ( this.helper === p ) {

				this.help( p, mind, holder );
				return;

			}

			if ( this.contain && this.contain.player === p && m.time < this.contain.until ) {

				this.containBall( p, holder );
				return;

			}

			if ( man === holder ) {

				this.onBall( p, mind, man );
				return;

			}

		}

		this.offBall( p, mind, man );

	}

	protectRim( p ) {

		const hx = this.match.attackSide( 1 - p.team ) * COURT.hoopX;
		this.brain.moveTo( p, hx * 0.86, 0, { sprint: true } );

	}

	/** Reads a pass in the air and breaks on it when it can be reached. */
	jumpLane( p, mind ) {

		const m = this.match, pass = m.pass, b = m.ball.body;
		if ( pass.from.team === p.team || pass.t < m.perception.delay( p ) * 0.8 || pass.style === 'feed' ) return false;

		const left = Math.max( 0.05, pass.eta - pass.t );
		const ex = b.x + b.vx * left, ez = b.z + b.vz * left;
		const lane = segmentDistance( p.x, p.z, b.x, b.z, ex, ez );
		const reachable = lane.d - p.body.sprint * left * lane.t * 0.5;

		if ( reachable < 0.35 && lane.d < 1.6 && lane.t > 0.1 ) {

			this.brain.moveTo( p, lerp( b.x, ex, lane.t ), lerp( b.z, ez, lane.t ), { sprint: true, ease: 0.2 } );
			if ( lane.d < 0.9 && p.cooldown.steal <= 0 && ! mind.lane ) {

				p.intent.steal = m.rng.chance( 0.35 + 0.4 * p.skill.defense );
				mind.lane = true;

			}

			return true;

		}

		mind.lane = false;
		return false;

	}

	containBall( p, holder ) {

		const hx = this.match.attackSide( holder.team ) * COURT.hoopX;
		const dx = hx - holder.x, dz = - holder.z, d = Math.hypot( dx, dz ) || 1;
		const gap = Math.min( d * 0.6, 2 );
		this.brain.moveTo( p, holder.x + dx / d * gap, holder.z + dz / d * gap, { sprint: true } );
		p.intent.stance = Math.hypot( p.x - holder.x, p.z - holder.z ) < 2.2;

	}

	help( p, mind, holder ) {

		const m = this.match, hx = m.attackSide( holder.team ) * COURT.hoopX;
		const v = m.perception.see( p, holder );
		const dx = hx - v.x, dz = - v.z, d = Math.hypot( dx, dz ) || 1;
		// Meet the drive outside the restricted area, square to the ball.
		const gap = Math.min( d - 0.3, 1.15 );
		const tx = v.x + v.vx * 0.2 + dx / d * gap, tz = v.z + v.vz * 0.2 + dz / d * gap;
		const dist = this.brain.moveTo( p, tx, tz, { sprint: true, ease: 0.4 } );
		if ( dist < 0.5 ) p.intent.stance = true;
		this.contest( p, mind, holder, v );

	}

	onBall( p, mind, man ) {

		const m = this.match, it = p.intent, iq = this.brain.iq;
		const scout = m.scouting[ man.team ];
		const move = man.action && man.action.type === 'move' ? man.action.move : null;
		const habit = move ? scout.moveHabit( man, move ) * iq : 0;
		const v = m.perception.see( p, man, 1 - 0.55 * habit );
		const side = m.attackSide( man.team ), hx = side * COURT.hoopX;

		const dx = hx - v.x, dz = - v.z, dMan = Math.hypot( dx, dz ) || 1;
		const ux = dx / dMan, uz = dz / dMan;
		const range = scout.rangeBias( man ) * iq;
		const dist = Math.hypot( p.x - v.x, p.z - v.z );
		const live = m.rules.phase === 'live';

		// Gap: respect the shooter without giving up the drive.
		const shootThreat = clamp01( man.skill.shooting * 1.1 - Math.max( 0, dMan - 7.6 ) * 0.3 );
		const quick = clamp( ( man.body.sprint - p.body.sprint ) * 0.25, - 0.2, 0.4 );
		let gap = lerp( 1.75, 1.02, shootThreat ) + quick - range * 0.35 - this.brain.style.pressure * 0.2;
		if ( dMan > 8.8 ) gap += Math.min( 2.6, ( dMan - 8.8 ) * 0.5 ) * ( this.brain.style.pressure > 0.3 ? 0.4 : 1 );
		if ( man.usedDribble && ! m.ball.dribbling ) gap = 0.75;
		if ( dMan < 3 ) gap = 0.72;
		gap = Math.min( gap, Math.max( 0.35, dMan - 0.4 ) );

		// Shade towards the side the scouting report expects.
		const bias = scout.driveBias( man ) * iq;
		// Lateral axis from the ball handler's point of view, facing the hoop: left = ( uz, -ux ).
		const shade = clamp( bias, - 1, 1 ) * 0.42;
		let tx = v.x + ux * gap + uz * shade + mind.noiseX * 0.35;
		let tz = v.z + uz * gap - ux * shade + mind.noiseZ * 0.35;

		// Slide with the ball.
		const lead = lerp( 0.1, 0.24, p.skill.defense );
		tx += v.vx * lead;
		tz += v.vz * lead;

		const dMe = Math.hypot( hx - p.x, p.z );
		const beaten = dMe > dMan - 0.05 && dist > 0.55 && ( v.vx * ux + v.vz * uz ) > 0.8;

		if ( beaten && dMan > 1.4 ) {

			// Turn and run to a spot in front of the ball instead of trailing it.
			const ahead = Math.min( dMan * 0.55, 2.4 );
			this.brain.moveTo( p, v.x + ux * ahead + v.vx * 0.15, v.z + uz * ahead + v.vz * 0.15, { sprint: true, ease: 0.3 } );

		} else {

			const off = Math.hypot( tx - p.x, tz - p.z );
			this.brain.moveTo( p, tx, tz, { sprint: off > 1.9, ease: 0.45, stop: 0.07 } );
			it.stance = dist < 3.4 && off < 1.9;

		}

		if ( ! live ) return;
		this.contest( p, mind, man, v );
		if ( ! it.block ) this.reach( p, mind, man, dist, habit );

	}

	/** Chooses when to gamble for the ball. */
	reach( p, mind, man, dist, habit ) {

		const m = this.match, ball = m.ball;
		mind.stealT -= DT;
		if ( mind.stealT > 0 || dist > 1.35 || p.cooldown.steal > 0 || man.action && man.action.type === 'shot' ) return;

		const b = ball.body;
		const reachDist = Math.hypot( b.x - p.x, b.z - p.z );
		const exposed = ball.dribbling && reachDist < p.body.armReach + 0.12;
		const want = lerp( 0.12, 0.5, p.skill.defense ) + this.brain.style.pressure * 0.2 + habit * 0.4 - ( m.teams[ p.team ].fouls > 4 ? 0.15 : 0 );
		mind.stealT = m.rng.range( 0.35, 0.8 );
		if ( exposed && m.rng.chance( want ) ) {

			p.intent.steal = true;
			mind.stealT = m.rng.range( 1.4, 3.2 );

		}

	}

	/** Closes out, stays down on fakes when disciplined, and times the jump. */
	contest( p, mind, man, v ) {

		const m = this.match, iq = this.brain.iq, it = p.intent;
		const a = man.action;
		const dist = Math.hypot( p.x - v.x, p.z - v.z );

		if ( v.action === ACTION_CODES.pump && dist < 2.2 && mind.contested !== a && a && a.type === 'pump' ) {

			// The fake looks like a shot. Good defenders bite less.
			mind.contested = a;
			const bite = lerp( 0.7, 0.14, iq * 0.6 + p.skill.defense * 0.4 ) * lerp( 0.7, 1.15, man.skill.shooting );
			if ( m.rng.chance( bite ) ) it.block = true;
			return;

		}

		if ( v.action !== ACTION_CODES.shot || ! a || a.type !== 'shot' ) {

			if ( ! a || a.type !== 'shot' ) mind.jumpAt = - 1;
			return;

		}

		const hx = a.side * COURT.hoopX;

		if ( mind.contested !== a ) {

			// First sight of the shot: decide whether and when to go up.
			mind.contested = a;
			const spec = SHOT_KINDS[ a.kind ];
			const mineUp = 0.07 + riseTime( p.body.jump ) * 0.72;
			const guess = ( a.kind === 'layup' || a.kind === 'dunk' ? a.ideal : spec.ideal ) + m.rng.gauss() * lerp( 0.13, 0.04, iq * 0.5 + p.skill.defense * 0.5 );
			const canReach = p.body.reach + p.body.jump * 0.9 > releaseHeight( man, a.kind ) - 0.12;
			const rim = Math.hypot( hx - v.x, v.z ) < 3;
			let go = lerp( 0.35, 0.7, p.skill.defense ) * ( canReach ? 1 : 0.45 ) * ( rim ? 1 : 0.6 ) * lerp( 0.65, 1.1, iq );
			if ( dist > 1.9 ) go = 0;
			mind.jumpAt = m.rng.chance( go ) ? Math.max( 0, guess - mineUp ) : 9;

		}

		// Close the distance with hands up while the shooter gathers.
		if ( ! a.jumped || dist > 1 ) {

			const dx = hx - v.x, dz = - v.z, d = Math.hypot( dx, dz ) || 1;
			// Leave a jump shooter room to land; get into a finisher's body.
			const gap = Math.min( d < 3 ? 0.74 : 1.02, d * 0.6 );
			this.brain.moveTo( p, v.x + dx / d * gap, v.z + dz / d * gap, { sprint: dist > 1.6, ease: 0.6 } );
			it.stance = false;

		}

		if ( mind.jumpAt >= 0 && a.t >= mind.jumpAt && ! a.released && dist < 1.75 && p.grounded && ! p.action ) {

			it.block = true;
			mind.jumpAt = 9;

		}

	}

	offBall( p, mind, man ) {

		const m = this.match, b = m.ball.body;
		const side = m.attackSide( man.team ), hx = side * COURT.hoopX;
		const v = m.perception.see( p, man );
		let mx = v.x + v.vx * 0.25, mz = v.z + v.vz * 0.25;

		if ( this.rotation && this.rotation.player === p && this.helpTime > 0 ) {

			// Split the difference between two men until help recovers.
			mx = lerp( mx, this.rotation.man.x, 0.55 );
			mz = lerp( mz, this.rotation.man.z, 0.55 );

		}

		const dx = hx - mx, dz = - mz, dHoop = Math.hypot( dx, dz ) || 1;
		const bx = b.x - mx, bz = b.z - mz, dBall = Math.hypot( bx, bz ) || 1;
		const ballDepth = side * b.x;

		if ( ballDepth < 1 && ! m.config.half ) {

			// Transition: get below the ball first.
			const homeX = side * clamp( Math.max( side * mx + 1.2, 6.5 ), - 14, 12.4 );
			this.brain.moveTo( p, homeX, mz * 0.6, { sprint: side * p.x < side * homeX - 2.5 } );
			return;

		}

		// Sag towards the hoop and the ball. One pass away means tighter.
		const threat = isThree( side, mx, mz ) ? man.skill.shooting : 0.35;
		const near = clamp01( ( 7 - dBall ) / 4 );
		const sag = clamp( dHoop * lerp( 0.42, 0.2, threat * 0.6 + near * 0.4 ), 0.62, 3.2 );
		const slide = lerp( 0.16, 0.24, this.brain.iq ) * ( dBall > 3 ? 1 : 0.4 );
		let tx = mx + dx / dHoop * sag + bx * slide + mind.noiseX * 0.5;
		let tz = mz + dz / dHoop * sag + bz * slide + mind.noiseZ * 0.5;

		if ( dHoop < 3.2 ) {

			// Post defense: three-quarter front between the man and the ball.
			tx = mx + dx / dHoop * 0.45 + bx / dBall * 0.45;
			tz = mz + dz / dHoop * 0.45 + bz / dBall * 0.45;

		}

		const off = this.brain.moveTo( p, tx, tz, { sprint: Math.hypot( tx - p.x, tz - p.z ) > 2.2, ease: 0.7 } );
		p.intent.stance = off < 1.4 && dHoop < 9;

		// Catch-and-shoot contests also start here.
		if ( man.action && man.action.type === 'shot' ) this.contest( p, mind, man, v );

	}

}
