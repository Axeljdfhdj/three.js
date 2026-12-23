import { Random, clamp, clamp01, lerp, segmentDistance, smoothstep } from '../core/math.js';
import { BALL, COURT, DT, RIM, hoopDistance } from './constants.js';
import { createBallBody, solveTimed, stepBall } from './BallPhysics.js';
import { dribblePeriod, holdPosition } from './HoldPose.js';
import { MOVES, dribbleStyle } from './Moves.js';
import { Player } from './Player.js';
import { impactOn, resolveContacts } from './Contact.js';
import { startShot, startPass, stumble, updatePlayer } from './Actions.js';
import { TeamBrain } from './ai/TeamBrain.js';
import { Perception } from './ai/Perception.js';
import { ScoutingReport } from './ai/ScoutingReport.js';
import { createRules } from './rules/index.js';

const _hold = { x: 0, y: 0, z: 0 };
const _hand = { x: 0, y: 0, z: 0 };

/** The basketball: a physics body plus who has it and how. */
export class GameBall {

	constructor() {

		this.body = createBallBody();
		this.px = 0;
		this.py = 0;
		this.pz = 0;
		this.state = 'dead'; // held | pass | shot | loose | dead | scripted
		this.holder = null;
		this.dribbling = false;
		this.phase = 0;
		this.ox = 0;
		this.oy = 0;
		this.oz = 0;
		this.needBlend = false;
		this.money = false;
		this.spinX = 0;
		this.spinZ = 0;

	}

	/** Keeps the ball continuous when the way it is held changes. */
	blend() {

		this.needBlend = true;

	}

}

export class Match {

	constructor( config ) {

		this.config = config;
		this.rng = new Random( config.seed || 1 );
		this.time = 0;
		this.events = [];
		this.players = [];
		this.teams = config.teams.map( ( t, i ) => ( {
			index: i, name: t.name, abbr: t.abbr, colors: t.colors, style: t.style || 'balanced',
			score: 0, fouls: 0, periodScores: [], players: [], possessions: 0
		} ) );

		config.teams.forEach( ( t, i ) => {

			t.players.forEach( ( profile, slot ) => {

				const p = new Player( profile, i, slot );
				p.index = this.players.length;
				this.players.push( p );
				this.teams[ i ].players.push( p );

			} );

		} );

		this.ball = new GameBall();
		this.extraBalls = [];
		this.offense = 0;
		this.shot = null;
		this.pass = null;
		this.lastPass = null;
		this.lastTouch = null;
		this.pendingSteal = null;
		this.flipped = false; // sides swap at half time
		this.ballCall = null;
		this.screenCall = null;
		this.hits = [];

		this.user = null;
		this.lockUser = true;

		if ( config.user ) {

			this.lockUser = config.user.lock !== false;
			this.setUser( this.teams[ config.user.team ].players[ config.user.slot ] );

		}

		this.perception = new Perception( this );
		this.scouting = this.teams.map( () => new ScoutingReport() );
		this.brains = this.teams.map( t => new TeamBrain( this, t.index ) );
		this.rules = createRules( this );
		this.rules.start();
		for ( const p of this.players ) p.storePrevious();
		this.storeBall();

	}

	emit( type, data = {} ) {

		data.type = type;
		data.time = this.time;
		this.events.push( data );

	}

	// ------------------------------------------------------------ geometry and queries

	attackSide( team ) {

		if ( this.config.half ) return 1;
		return ( team === 0 ) !== this.flipped ? 1 : - 1;

	}

	opponents( p ) {

		return this.teams[ 1 - p.team ] ? this.teams[ 1 - p.team ].players : [];

	}

	nearestOpponent( p ) {

		let best = null, bd = Infinity;

		for ( const q of this.opponents( p ) ) {

			if ( q.outOfGame ) continue;
			const d = Math.hypot( q.x - p.x, q.z - p.z );
			if ( d < bd ) {

				bd = d;
				best = q;

			}

		}

		return { player: best, distance: bd };

	}

	/** 0 when someone is draped on the player, 1 when nobody is within three metres. */
	openness( p ) {

		return smoothstep( 0.7, 3.1, this.nearestOpponent( p ).distance );

	}

	laneDistance( q, a, b ) {

		return segmentDistance( q.x, q.z, a.x, a.z, b.x, b.z );

	}

	setUser( p ) {

		if ( this.user ) {

			this.user.controlled = false;
			this.user.assist = 1;

		}

		this.user = p;
		if ( ! p ) return;
		p.controlled = true;
		p.assist = 1 + ( ( this.config.leniency || 1 ) - 1 ) * 0.4;

	}

	switchTo( p ) {

		if ( ! p || p === this.user ) return;
		this.setUser( p );
		Object.assign( p.prevIntent, { shoot: true, pass: true, jump: true, block: true, steal: true, screen: true } );
		this.emit( 'switch', { player: p } );

	}

	/** Manual defensive switch: the best teammate to stop the ball. */
	cycleUser() {

		if ( ! this.user || this.lockUser ) return;
		const b = this.ball.body;
		const hx = this.attackSide( 1 - this.user.team ) * COURT.hoopX;
		let best = null, bs = Infinity;

		for ( const p of this.teams[ this.user.team ].players ) {

			if ( p === this.user || p.outOfGame ) continue;
			const goalSide = Math.hypot( p.x - hx, p.z ) - Math.hypot( b.x - hx, b.z );
			const s = Math.hypot( p.x - b.x, p.z - b.z ) + Math.max( 0, goalSide ) * 0.8;
			if ( s < bs ) {

				bs = s;
				best = p;

			}

		}

		this.switchTo( best );

	}

	callForBall( p ) {

		this.ballCall = { player: p, time: this.time };
		this.emit( 'callBall', { player: p } );

	}

	requestScreen( p ) {

		this.screenCall = { player: p, time: this.time };
		this.emit( 'callScreen', { player: p } );

	}

	noteMove( p, name, travel ) {

		this.scouting[ p.team ].noteMove( p, name, travel );

	}

	// ------------------------------------------------------------ ball ownership

	/** Hands the ball to a player. */
	give( p, reason ) {

		const ball = this.ball;
		const fromHeight = ball.body.y;
		const previous = this.offense;

		ball.state = 'held';
		ball.holder = p;
		ball.dribbling = false;
		ball.phase = 0;
		ball.blend();
		p.usedDribble = false;
		p.comboTimer = 0;
		this.pass = null;
		this.lastTouch = p;

		if ( ! p.action || p.action.type !== 'shot' ) {

			if ( reason === 'rebound' || reason === 'loose' || reason === 'intercept' ) {

				p.setAction( 'secure', fromHeight > 1.6 ? 0.32 : 0.22, { fromHeight: Math.max( 0.3, fromHeight - p.y ) } );

			} else if ( p.action && p.action.type !== 'celebrate' ) p.action = null;

		}

		this.offense = p.team;
		if ( this.shot && this.shot.done ) this.shot = null;
		if ( ! this.lockUser && this.user && p.team === this.user.team ) this.switchTo( p );
		this.rules.onPossession( p, reason, previous );
		this.emit( 'control', { player: p, reason } );

	}

	/** Frees the ball with its current motion. */
	releaseBall( state ) {

		const ball = this.ball;
		if ( ball.holder ) ball.holder.cooldown.pickup = 0.45;
		ball.holder = null;
		ball.dribbling = false;
		ball.state = state;

	}

	launchShot( shot ) {

		const p = shot.shooter;
		this.releaseBall( 'shot' );
		p.cooldown.pickup = 0.6;
		this.shot = shot;
		this.lastTouch = p;
		this.scouting[ p.team ].noteShot( p, shot );
		this.emit( 'shot', { player: p, shot } );
		this.rules.onShot( shot );

	}

	launchPass( from, to, target, eta, style ) {

		this.releaseBall( 'pass' );
		this.pass = { from, to, target, eta, t: 0, style, tested: new Set() };
		this.lastTouch = from;
		this.scouting[ from.team ].notePass( from );
		if ( ! this.lockUser && this.user && to.team === this.user.team ) this.switchTo( to );
		this.emit( 'pass', { player: from, to, style } );
		this.rules.onPass( from, to );

	}

	/** Knocks the ball away with a velocity. */
	knockLoose( vx, vy, vz, toucher ) {

		const b = this.ball.body;
		this.releaseBall( 'loose' );
		b.vx = vx;
		b.vy = vy;
		b.vz = vz;
		b.wx = vz * 3;
		b.wz = - vx * 3;
		this.pass = null;
		if ( toucher ) this.lastTouch = toucher;

	}

	deadBall() {

		const ball = this.ball;
		if ( ball.holder ) this.releaseBall( 'dead' );
		ball.state = 'dead';

		// Drop the ball instead of flinging it with the hand's last motion.
		const b = ball.body, speed = Math.hypot( b.vx, b.vy, b.vz );

		if ( speed > 2 ) {

			b.vx *= 2 / speed;
			b.vy *= 2 / speed;
			b.vz *= 2 / speed;

		}

		this.pass = null;
		this.shot = null;

	}

	// ------------------------------------------------------------ main step

	step() {

		this.time += DT;
		for ( const p of this.players ) p.storePrevious();
		this.storeBall();

		this.rules.step();
		this.perception.record();
		for ( const brain of this.brains ) brain.step();
		this.assistUser();

		for ( const p of this.players ) {

			if ( p.outOfGame ) continue;
			this.rules.constrain( p );
			updatePlayer( this, p );

		}

		resolveContacts( this.players, ( a, b, closing, nx, nz ) => this.onContact( a, b, closing, nx, nz ) );
		for ( const p of this.players ) this.keepInWorld( p );
		this.updateBall();
		if ( this.extraBalls.length ) this.updateExtraBalls();

	}

	storeBall() {

		const ball = this.ball, b = ball.body;
		ball.px = b.x;
		ball.py = b.y;
		ball.pz = b.z;

	}

	/** Small assists for the human: meet the pass and stay inside the lines when jogging. */
	assistUser() {

		const u = this.user;
		if ( ! u ) return;
		const it = u.intent;

		if ( this.pass && this.pass.to === u && Math.hypot( it.mx, it.mz ) < 0.25 ) {

			const b = this.ball.body, left = Math.max( 0.05, this.pass.eta - this.pass.t );
			const dx = b.x + b.vx * left - u.x, dz = b.z + b.vz * left - u.z, d = Math.hypot( dx, dz );

			if ( d > 0.35 ) {

				it.mx = dx / d;
				it.mz = dz / d;
				it.sprint = d > 2;

			}

		}

		if ( this.ball.holder === u && ! it.sprint ) {

			const mx = COURT.halfLength - 0.45, mz = COURT.halfWidth - 0.45;
			if ( u.x > mx && it.mx > 0 || u.x < - mx && it.mx < 0 ) it.mx = 0;
			if ( u.z > mz && it.mz > 0 || u.z < - mz && it.mz < 0 ) it.mz = 0;

		}

	}

	keepInWorld( p ) {

		const mx = COURT.halfLength + 1.1, mz = COURT.halfWidth + 1.0;
		p.x = clamp( p.x, this.config.half ? - 1 : - mx, mx );
		p.z = clamp( p.z, - mz, mz );

	}

	updateBall() {

		const ball = this.ball, b = ball.body;

		if ( ball.state === 'held' ) {

			this.updateHeld();
			this.testBlocks();
			return;

		}

		if ( ball.state === 'scripted' ) return;

		this.hits.length = 0;
		stepBall( b, this.hits );
		this.handleHits();

		if ( ball.state === 'pass' ) this.updatePass();
		if ( ball.state === 'shot' ) this.updateShotFlight();
		if ( ball.state === 'loose' || ball.state === 'shot' ) this.tryGrab();

		// Keep a dead or lost ball near the court.
		if ( Math.abs( b.x ) > 18 ) {

			b.x = Math.sign( b.x ) * 18;
			b.vx *= - 0.4;

		}

		if ( Math.abs( b.z ) > 11 ) {

			b.z = Math.sign( b.z ) * 11;
			b.vz *= - 0.4;

		}

	}

	updateHeld() {

		const ball = this.ball, p = ball.holder, b = ball.body;
		const it = p.intent;

		if ( ! ball.dribbling && ! p.usedDribble && ! p.action && this.rules.allowsBall( p ) && Math.hypot( it.mx, it.mz ) > 0.2 ) {

			ball.dribbling = true;
			ball.phase = 0.04;
			ball.blend();

		}

		if ( ball.dribbling && ! ( p.action && p.action.type === 'move' ) ) {

			const before = ball.phase;
			ball.phase += DT / dribblePeriod( p );
			if ( before < 0.5 && ball.phase >= 0.5 ) this.emit( 'dribble', { player: p, speed: 4 + p.speed * 0.2, x: b.x, z: b.z } );
			if ( ball.phase >= 1 ) ball.phase -= 1;

		}

		holdPosition( p, ball, _hold );

		if ( ball.needBlend ) {

			ball.ox = b.x - _hold.x;
			ball.oy = b.y - _hold.y;
			ball.oz = b.z - _hold.z;
			ball.needBlend = false;

		}

		const k = Math.exp( - 17 * DT );
		ball.ox *= k;
		ball.oy *= k;
		ball.oz *= k;
		const x = _hold.x + ball.ox, y = Math.max( BALL.radius, _hold.y + ball.oy ), z = _hold.z + ball.oz;
		b.vx = ( x - b.x ) / DT;
		b.vy = ( y - b.y ) / DT;
		b.vz = ( z - b.z ) / DT;
		b.x = x;
		b.y = y;
		b.z = z;
		b.wx = b.wy = b.wz = 0;

		const limitX = COURT.halfLength, limitZ = COURT.halfWidth;
		const out = Math.abs( p.x ) > limitX || Math.abs( p.z ) > limitZ || ( this.config.half && p.x < 0 );
		if ( out && p.grounded ) this.rules.outOfBounds( p );

	}

	handleHits() {

		const b = this.ball.body, shot = this.shot;

		for ( const h of this.hits ) {

			switch ( h.type ) {

				case 'floor':
					this.emit( 'bounce', { speed: h.speed, x: b.x, z: b.z } );

					if ( this.ball.state !== 'dead' ) {

						const out = Math.abs( b.x ) > COURT.halfLength || Math.abs( b.z ) > COURT.halfWidth || ( this.config.half && b.x < 0 );
						if ( shot && ! shot.done ) this.missShot( shot );
						if ( out ) this.rules.outOfBounds( null );
						else if ( this.ball.state === 'pass' && this.pass.style !== 'bounce' ) this.ball.state = 'loose';

					}

					break;

				case 'board':
					this.emit( 'board', { speed: h.speed, side: h.side } );
					if ( shot ) shot.touchedBoard = true;
					break;

				case 'rim':
					this.emit( 'rim', { speed: h.speed, side: h.side } );

					if ( shot ) {

						if ( ! shot.touchedRim ) this.rules.onRimTouch( shot );
						shot.touchedRim = true;
						shot.swish = false;

					}

					break;

				case 'basket':
					this.score( h );
					break;

			}

		}

	}

	score( hit ) {

		if ( this.ball.state === 'dead' ) return;
		const shot = this.shot;
		this.emit( 'net', { side: hit.side, speed: hit.speed, swish: shot ? ! shot.touchedRim && ! shot.touchedBoard : false } );
		if ( shot ) {

			shot.made = true;
			shot.done = true;

		}

		this.ball.state = 'dead';
		this.rules.onBasket( hit.side, shot );
		this.shot = null;

	}

	updateShotFlight() {

		const shot = this.shot, b = this.ball.body;

		if ( ! shot ) {

			this.ball.state = 'loose';
			return;

		}

		shot.t += DT;
		if ( shot.t < 0.6 ) this.testBlocks();
		if ( ! this.shot || shot.done ) return;

		const d = hoopDistance( shot.side, b.x, b.z );
		if ( b.vy < 0 && b.y < RIM.y - 0.12 && ( d > 0.3 || b.y < RIM.y - 0.6 ) ) this.missShot( shot );

	}

	missShot( shot ) {

		shot.done = true;
		if ( this.ball.state === 'shot' ) this.ball.state = 'loose';
		this.emit( 'miss', { shot, airball: ! shot.touchedRim && ! shot.touchedBoard } );
		this.rules.onMiss( shot );

	}

	// ------------------------------------------------------------ passing lanes and rebounds

	updatePass() {

		const pass = this.pass, b = this.ball.body;

		if ( ! pass ) {

			this.ball.state = 'loose';
			return;

		}

		pass.t += DT;

		if ( pass.t > pass.eta + 0.9 ) {

			this.ball.state = 'loose';
			return;

		}

		// Defenders in the lane can pick it off if they are close enough and alert.
		for ( const q of this.players ) {

			if ( q.team === pass.from.team || q.outOfGame || pass.t < 0.06 ) continue;
			if ( q.action && ( q.action.type === 'stumble' || q.action.type === 'screen' ) ) continue;
			const dx = b.x - q.x, dz = b.z - q.z, dh = Math.hypot( dx, dz );
			const active = q.action && ( q.action.type === 'steal' || q.action.type === 'jump' || q.action.type === 'block' );
			const top = q.y + q.body.reach * ( active ? 1 : 0.92 );
			const range = 0.27 + 0.22 * q.skill.defense + ( active ? 0.18 : 0 );
			if ( dh > range || b.y > top || b.y < 0.15 || pass.tested.has( q ) ) continue;

			pass.tested.add( q );
			const facing = ( Math.sin( q.yaw ) * dx + Math.cos( q.yaw ) * dz ) / ( dh || 1 );
			const alert = clamp01( ( pass.t - 0.1 ) / 0.22 );
			let chance = lerp( 0.1, 0.35, q.skill.defense ) * ( facing > - 0.2 ? 1 : 0.35 ) * lerp( 0.35, 1, alert );
			if ( active ) chance = Math.min( 0.95, chance + 0.25 );
			if ( ! this.rng.chance( chance ) ) continue;

			if ( this.rng.chance( 0.55 ) ) {

				this.creditSteal( q, pass.from );
				this.emit( 'steal', { player: q, from: pass.from, kind: 'intercept' } );
				this.give( q, 'intercept' );

			} else {

				this.pendingSteal = { by: q, from: pass.from };
				this.emit( 'deflect', { player: q } );
				this.knockLoose( b.vx * 0.3 + this.rng.range( - 2, 2 ), this.rng.range( 0.5, 2.5 ), b.vz * 0.3 + this.rng.range( - 2, 2 ), q );
				q.cooldown.pickup = 0.3;

			}

			return;

		}

		for ( const q of this.players ) {

			if ( q.team !== pass.from.team || q === pass.from || q.outOfGame ) continue;
			if ( q !== pass.to && pass.t < 0.15 ) continue;
			const dh = Math.hypot( b.x - q.x, b.z - q.z );
			const range = q === pass.to ? 0.62 : 0.4;
			if ( dh > range || b.y > q.y + q.body.reach + 0.05 || b.y < 0.2 ) continue;
			if ( q.action && q.action.type === 'stumble' ) continue;
			this.lastPass = { from: pass.from, to: q, time: this.time };
			this.emit( 'catch', { player: q } );
			this.give( q, 'catch' );
			return;

		}

	}

	tryGrab() {

		const ball = this.ball, b = ball.body, shot = this.shot;

		if ( ball.state === 'shot' ) {

			// The cylinder is protected until the ball has clearly come off the rim.
			if ( ! shot || ! shot.touchedRim && ! shot.done ) return;
			if ( hoopDistance( shot.side, b.x, b.z ) < 0.44 && b.y > RIM.y - 0.5 ) return;

		}

		let best = null, second = null;

		for ( const p of this.players ) {

			if ( p.outOfGame || p.cooldown.pickup > 0 ) continue;
			const a = p.action;
			if ( a && ( a.type === 'stumble' || a.type === 'shot' || a.type === 'screen' || a.type === 'celebrate' ) ) continue;
			const up = a && ( a.type === 'jump' || a.type === 'block' ) && a.jumped;
			const s = Math.sin( p.yaw ), c = Math.cos( p.yaw );
			const dh = Math.hypot( b.x - p.x - s * 0.18, b.z - p.z - c * 0.18 );
			const top = p.y + p.body.reach * ( up ? 1 : 0.9 ) + 0.06;
			const range = b.y > 1.5 ? 0.4 + 0.2 * p.skill.rebounding : 0.58;
			if ( dh > range || b.y > top ) continue;
			// Fast balls are hard to hold.
			const speed = Math.hypot( b.vx - p.vx, b.vz - p.vz );
			if ( speed > 9 && this.rng.chance( 0.6 ) ) continue;

			const score = p.skill.rebounding * 0.75 + p.body.strength * 0.25 + ( top - b.y ) * 0.4 + ( up ? 0.2 : 0 ) - dh * 0.5 + this.rng.next() * 0.55;
			if ( ! best || score > best.score ) {

				second = best;
				best = { p, score };

			} else if ( ! second || score > second.score ) second = { p, score };

		}

		if ( ! best ) return;

		if ( second && second.p.team !== best.p.team && best.score - second.score < 0.22 && this.rng.chance( 0.6 ) ) {

			// Fought over: the ball squirts free.
			best.p.cooldown.pickup = 0.22;
			second.p.cooldown.pickup = 0.22;
			b.vx = this.rng.range( - 1.8, 1.8 );
			b.vz = this.rng.range( - 1.8, 1.8 );
			b.vy = b.y > 1.6 ? this.rng.range( 0.8, 2.6 ) : this.rng.range( 0.4, 1.6 );
			this.lastTouch = this.rng.chance( 0.5 ) ? best.p : second.p;
			this.emit( 'tip', { player: best.p } );
			return;

		}

		this.recover( best.p );

	}

	recover( p ) {

		const shot = this.shot;

		if ( shot && ! shot.made ) {

			if ( ! shot.done ) this.missShot( shot );

			if ( ! shot.dead ) {

				p.stats.reb ++;
				if ( p.team === shot.shooter.team ) p.stats.oreb ++;
				this.emit( 'rebound', { player: p, offensive: p.team === shot.shooter.team } );
				this.give( p, 'rebound' );
				this.shot = null;
				return;

			}

		}

		if ( this.pendingSteal ) {

			const s = this.pendingSteal;
			this.pendingSteal = null;
			if ( p.team === s.by.team ) this.creditSteal( s.by, s.from );

		}

		this.give( p, 'loose' );

	}

	creditSteal( by, from ) {

		by.stats.stl ++;
		from.stats.tov ++;

	}

	// ------------------------------------------------------------ defense

	trySteal( p, a ) {

		const ball = this.ball, b = ball.body, holder = ball.holder;
		if ( ball.state !== 'held' || ! holder || holder.team === p.team || ! this.rules.live ) return;

		p.handPosition( _hand );
		const d = Math.hypot( b.x - _hand.x, ( b.y - _hand.y ) * 0.6, b.z - _hand.z );
		const reach = 0.36 + 0.1 * p.skill.defense;
		if ( d > reach ) return;

		a.resolved = true;
		const ha = holder.action;
		const style = dribbleStyle( holder );
		let chance = 0.17 + 0.42 * p.skill.defense - 0.36 * holder.skill.handling - ( style.guard || 0 );

		if ( ha && ha.type === 'move' ) chance -= MOVES[ ha.move ].guard;
		else if ( ball.dribbling ) chance += 0.1 * ( 1 - Math.abs( 2 * ball.phase - 1 ) ) + ( holder.speed > 4.5 ? 0.05 : 0 );
		else if ( ha && ha.type === 'shot' ) chance -= 0.04;
		else chance -= 0.08;

		// Reaching across the body or from behind is a poor angle.
		const fx = Math.sin( holder.yaw ), fz = Math.cos( holder.yaw );
		const rx = p.x - holder.x, rz = p.z - holder.z, rd = Math.hypot( rx, rz ) || 1;
		const front = ( fx * rx + fz * rz ) / rd;
		const sameSide = Math.sign( fz * rx - fx * rz ) === Math.sign( holder.hand );
		chance *= front < - 0.3 ? 0.6 : 1;
		if ( ball.dribbling && ! sameSide && front < 0.7 ) chance *= 0.5;

		if ( this.rng.chance( clamp( chance, 0.03, 0.72 ) ) ) {

			a.success = true;

			if ( this.rng.chance( 0.42 + 0.2 * p.skill.defense ) ) {

				this.creditSteal( p, holder );
				this.emit( 'steal', { player: p, from: holder, kind: 'strip' } );
				p.action = null;
				this.releaseBall( 'loose' );
				this.give( p, 'loose' );

			} else {

				this.pendingSteal = { by: p, from: holder };
				const s = Math.sin( p.yaw ), c = Math.cos( p.yaw );
				this.emit( 'poke', { player: p, from: holder } );
				this.knockLoose( - s * 1.2 + this.rng.range( - 2.6, 2.6 ), this.rng.range( 0.3, 1.6 ), - c * 1.2 + this.rng.range( - 2.6, 2.6 ), p );
				holder.slow = Math.max( holder.slow, 0.2 );

			}

			if ( holder.action && holder.action.type !== 'stumble' ) holder.action = null;
			return;

		}

		// Missed it: did the reach hit an arm?
		const contact = clamp01( ( 1.05 - rd ) / 0.5 );
		const foul = ( 0.08 + 0.2 * contact + ( front < - 0.2 ? 0.12 : 0 ) ) * lerp( 1.3, 0.65, p.skill.defense ) * ( ha && ha.type === 'shot' ? 1.7 : 1 );
		if ( this.rng.chance( foul ) ) this.rules.foul( { kind: ha && ha.type === 'shot' ? 'shooting' : 'reach', by: p, on: holder } );

	}

	testBlocks() {

		const ball = this.ball, b = ball.body;
		let shooter = null, action = null;

		if ( ball.state === 'held' ) {

			action = ball.holder.action;
			if ( ! action || action.type !== 'shot' || action.kind === 'freethrow' ) return;
			// A jump shooter shields the ball until the release; finishers expose it earlier.
			if ( action.t < action.ideal - ( action.jumperish ? 0.05 : 0.17 ) ) return;
			shooter = ball.holder;

		} else if ( this.shot && ! this.shot.done ) {

			shooter = this.shot.shooter;
			if ( this.shot.kind === 'freethrow' || this.shot.dunked ) return;

		} else return;

		for ( const p of this.opponents( shooter ) ) {

			const a = p.action;
			if ( ! a || a.hit || ( a.type !== 'block' && a.type !== 'jump' ) || p.grounded ) continue;
			p.handPosition( _hand );
			// The arm goes to the ball: anywhere from shoulder height to full extension.
			const hy = clamp( b.y, p.y + p.body.reach * 0.62, _hand.y );
			const d = Math.hypot( b.x - _hand.x, b.y - hy, b.z - _hand.z );
			const range = 0.06 + 0.09 * p.skill.defense + ( a.type === 'block' ? 0.03 : - 0.03 );
			if ( d > range ) continue;

			a.hit = true;

			if ( ball.state === 'shot' && b.vy < 0 && b.y > RIM.y ) {

				if ( this.config.goaltending ) this.rules.goaltending( p, this.shot );
				return;

			}

			if ( action && action.kind === 'dunk' ) {

				const win = 0.3 + 0.45 * ( p.skill.defense - shooter.skill.finishing ) + 0.3 * ( p.body.strength - shooter.body.strength );
				if ( ! this.rng.chance( clamp( win, 0.08, 0.7 ) ) ) {

					this.emit( 'poster', { player: shooter, on: p } );
					continue;

				}

			}

			p.stats.blk ++;
			this.emit( 'block', { player: p, on: shooter } );

			if ( ball.state === 'held' ) {

				// The attempt still counts as a missed field goal.
				action.released = true;
				shooter.stats.fga ++;
				if ( action.three ) shooter.stats.tpa ++;

			} else {

				this.shot.blocked = true;
				this.missShot( this.shot );

			}

			this.shot = null;
			const s = Math.sin( p.yaw ), c = Math.cos( p.yaw );
			const f = this.rng.range( 2, 5.5 );
			this.knockLoose( s * f + this.rng.range( - 1.5, 1.5 ), this.rng.range( - 1.5, 2.2 ), c * f + this.rng.range( - 1.5, 1.5 ), p );
			p.cooldown.pickup = 0.25;
			this.rules.onBlock( p, shooter );
			return;

		}

	}

	/** A sharp move against a defender leaning the wrong way can cost them their footing. */
	testAnkles( p, a ) {

		const spec = MOVES[ a.move ];
		const lx = Math.cos( a.startYaw ) * a.travel, lz = - Math.sin( a.startYaw ) * a.travel;

		for ( const q of this.opponents( p ) ) {

			const d = Math.hypot( q.x - p.x, q.z - p.z );
			if ( d > 2.1 || q.action || ! q.grounded ) continue;
			const wrong = - ( q.vx * lx + q.vz * lz );
			const closing = - ( ( q.x - p.x ) * q.vx + ( q.z - p.z ) * q.vz ) / ( d || 1 );
			const lean = Math.max( wrong, a.move === 'stepback' || a.move === 'hesitation' ? - closing * 0.7 : closing * 0.45 );
			if ( lean < 1.1 ) continue;
			const chance = ( 0.1 + 0.55 * ( p.skill.handling - q.skill.defense ) + 0.05 * ( lean - 1 ) + 0.05 * ( p.combo - 1 ) ) * spec.deceive;

			if ( this.rng.chance( clamp( chance, 0.01, 0.45 ) ) ) {

				const severity = clamp01( 0.25 + ( lean - 1 ) * 0.18 + p.skill.handling * 0.25 );
				stumble( this, q, severity );
				p.stats.ankles ++;
				this.emit( 'ankles', { player: p, on: q, severity } );

			}

		}

	}

	onContact( a, b, closing, nx, nz ) {

		if ( a.team === b.team || closing < 0.05 ) return;

		for ( const [ s, v ] of [[ a, b ], [ b, a ]] ) {

			if ( s.action && s.action.type === 'screen' && s.action.t > 0.12 && closing > 0.5 ) {

				if ( v.slow <= 0 ) {

					v.slow = lerp( 0.28, 0.6, s.body.strength ) * lerp( 1.1, 0.8, v.body.strength );
					if ( ! s.action.hit ) {

						s.action.hit = true;
						s.action.by = v;
						s.stats.screens ++;
						this.emit( 'screenHit', { player: s, on: v } );

					}

				}

				return;

			}

		}

		if ( closing > 1.6 && a.lastContact <= 0 && b.lastContact <= 0 ) {

			a.lastContact = b.lastContact = 0.35;
			this.emit( 'bump', { a, b, speed: closing, x: ( a.x + b.x ) / 2, z: ( a.z + b.z ) / 2 } );

		}

		if ( ! this.rules.live ) return;

		const holder = this.ball.holder;
		const attacker = holder === a || holder === b ? holder : null;
		const shooter = [ a, b ].find( p => p.action && p.action.type === 'shot' && p.action.kind !== 'freethrow' && ( ! p.action.released || p.action.t < p.action.ideal + 0.25 ) );

		if ( shooter ) {

			const defender = shooter === a ? b : a;
			this.testShootingFoul( shooter, defender, closing );
			return;

		}

		if ( attacker ) {

			const defender = attacker === a ? b : a;
			const dir = attacker === a ? 1 : - 1;
			const into = ( attacker.vx * nx + attacker.vz * nz ) * dir;

			// Running over a planted defender is a charge.
			if ( closing > 3.6 && into > 3 && defender.setTime > 0.45 && this.rng.chance( 0.22 ) ) {

				stumble( this, defender, 0.9 );
				this.rules.foul( { kind: 'charge', by: attacker, on: defender } );
				return;

			}

			const hurtA = impactOn( attacker, defender, closing ) * ( dribbleStyle( attacker ).drive ? 0.75 : 1 );
			const hurtD = impactOn( defender, attacker, closing );
			if ( hurtA > 0.45 ) attacker.slow = Math.max( attacker.slow, 0.3 * hurtA );
			if ( hurtD > 0.5 && ! defender.action ) stumble( this, defender, hurtD * 0.5 );

		}

	}

	testShootingFoul( shooter, defender, closing ) {

		const a = shooter.action;
		if ( ! a.checked ) a.checked = [];
		if ( a.checked.includes( defender ) || closing < 0.7 ) return;
		a.checked.push( defender );

		const planted = defender.setTime > 0.2 && defender.grounded;

		if ( planted ) {

			if ( closing > 3.8 && ( a.kind === 'layup' || a.kind === 'dunk' ) && defender.setTime > 0.45 && this.rng.chance( 0.18 ) ) {

				this.rules.foul( { kind: 'charge', by: shooter, on: defender } );

			}

			return;

		}

		const reckless = ( closing - 0.7 ) * 0.11 + ( defender.grounded ? 0 : 0.07 ) + ( defender.action && defender.action.type === 'steal' ? 0.15 : 0 );
		if ( this.rng.chance( clamp( reckless * lerp( 1.25, 0.7, defender.skill.defense ), 0, 0.55 ) ) ) {

			this.rules.foul( { kind: 'shooting', by: defender, on: shooter } );

		}

	}

	// ------------------------------------------------------------ three-point contest balls

	/** Moves the shot ball out of play so the shooter can pick up the next one. */
	detachBall() {

		const body = Object.assign( createBallBody(), this.ball.body );
		const extra = { body, px: body.x, py: body.y, pz: body.z, shot: this.shot, t: 0, money: this.ball.money, done: false };
		this.extraBalls.push( extra );
		this.shot = null;
		this.ball.state = 'scripted';
		return extra;

	}

	updateExtraBalls() {

		for ( let i = this.extraBalls.length - 1; i >= 0; i -- ) {

			const e = this.extraBalls[ i ], b = e.body;
			e.t += DT;
			e.px = b.x;
			e.py = b.y;
			e.pz = b.z;
			this.hits.length = 0;
			stepBall( b, this.hits );

			for ( const h of this.hits ) {

				if ( h.type === 'floor' ) this.emit( 'bounce', { speed: h.speed, x: b.x, z: b.z } );
				else if ( h.type === 'rim' ) {

					if ( e.shot ) e.shot.swish = false;
					this.emit( 'rim', { speed: h.speed, side: h.side } );

				} else if ( h.type === 'board' ) this.emit( 'board', { speed: h.speed, side: h.side } );
				else if ( h.type === 'basket' && ! e.done ) {

					e.done = true;
					this.emit( 'net', { side: h.side, speed: h.speed, swish: e.shot ? e.shot.swish : false } );
					this.rules.onExtraBall( e, true );

				}

			}

			if ( ! e.done && ( b.y < 2.2 && b.vy < 0 ) ) {

				e.done = true;
				this.rules.onExtraBall( e, false );

			}

			if ( e.t > 5 ) this.extraBalls.splice( i, 1 );

		}

	}

	/** Tosses the ball to a player: used by practice feeds and half-court checks. */
	tossTo( p, time ) {

		const b = this.ball.body;
		this.pass = { from: p, to: p, target: { x: p.x, z: p.z }, eta: time, t: 0, style: 'feed', tested: new Set() };
		Object.assign( b, solveTimed( b, { x: p.x, y: p.profile.height * 0.65, z: p.z }, time ), { wx: 0, wy: 0, wz: 0 } );
		this.ball.state = 'scripted';

	}

	/** Runs a feed started with tossTo and returns true once it arrives. */
	stepToss( p ) {

		const pass = this.pass, b = this.ball.body;
		if ( ! pass ) return true;
		pass.t += DT;
		this.hits.length = 0;
		stepBall( b, this.hits );
		if ( pass.t < pass.eta && Math.hypot( b.x - p.x, b.z - p.z ) > 0.45 ) return false;
		this.pass = null;
		this.give( p, 'feed' );
		return true;

	}

	forceShot( p, kind ) {

		startShot( this, p, kind );

	}

	forcePass( p, target, style ) {

		startPass( this, p, target, style );

	}

}
