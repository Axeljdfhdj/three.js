import { ScriptedRules } from './ScriptedRules.js';
import { COURT, DT, attackToWorld } from '../constants.js';
import { estimateMake } from '../ShotModel.js';

export const RACKS = [[ 0.35, - 6.85 ], [ 5.0, - 5.0 ], [ 7.08, 0 ], [ 5.0, 5.0 ], [ 0.35, 6.85 ]];
const ROUND_TIME = 60;
const BALLS = 5;

/** Three-point contest: five racks, a money ball on each, and an all-money last rack. */
export class ContestRules extends ScriptedRules {

	start() {

		this.rack = 0;
		this.left = BALLS;
		this.clock = ROUND_TIME;
		this.score = 0;
		this.perfect = 0;
		this.results = []; // per ball: null while in the air, then 0, 1 or 2 points
		this.phase = 'countdown';
		this.lastCount = 4;
		this.pickAt = 0;
		this.inAir = 0;
		const s = this.spot( 0 );
		this.player.place( s.x, s.z, Math.atan2( COURT.hoopX - s.x, - s.z ) );
		this.match.ball.state = 'scripted';
		this.setRackBall();
		this.goToRack();
		this.objective = { title: 'Three-point contest', text: 'Release at the top of the meter. Money balls count double' };

	}

	spot( i ) {

		return attackToWorld( 1, RACKS[ i ][ 0 ], RACKS[ i ][ 1 ], {} );

	}

	/** Where the rack stands: beside the shooter, outside the arc. */
	rackPosition( i ) {

		const s = this.spot( i );
		const dx = s.x - COURT.hoopX, dz = s.z, d = Math.hypot( dx, dz );
		const tx = - dz / d, tz = dx / d;
		return { x: s.x + tx * 0.95 + dx / d * 0.1, z: s.z + tz * 0.95 + dz / d * 0.1, yaw: Math.atan2( dx, dz ) };

	}

	setRackBall() {

		const r = this.rackPosition( this.rack ), b = this.match.ball.body;
		b.x = r.x;
		b.y = 1.05;
		b.z = r.z;
		b.vx = b.vy = b.vz = 0;

	}

	goToRack() {

		this.spots.clear();
		const s = this.spot( this.rack );
		this.spots.set( this.player, { x: s.x, z: s.z } );

	}

	isMoney() {

		return this.left === 1 || this.rack === RACKS.length - 1;

	}

	constrain( p ) {

		const it = p.intent, shoot = it.shoot, auto = it.autoRelease;
		super.constrain( p );
		// Only shooting is up to the player here.
		if ( this.phase === 'live' ) {

			it.shoot = shoot;
			it.autoRelease = auto;

		}

	}

	update() {

		const m = this.match, p = this.player;

		if ( this.phase === 'countdown' ) {

			const left = Math.ceil( 3.2 - this.t );

			if ( left < this.lastCount && left > 0 ) {

				this.lastCount = left;
				m.emit( 'tick', { left } );
				this.message( String( left ), 'count' );

			}

			if ( this.t > 3.2 ) {

				this.phase = 'live';
				this.message( 'Go', 'good' );
				m.emit( 'whistle', { reason: 'start' } );

			}

			return;

		}

		if ( this.phase !== 'live' ) return;
		this.clock = Math.max( 0, this.clock - DT );

		const spot = this.spots.get( p );
		const ready = Math.hypot( p.x - spot.x, p.z - spot.z ) < 0.45;
		const idle = ! p.action || p.action.type === 'shot' && p.action.released && p.grounded && p.action.t > p.action.ideal + 0.3;

		if ( this.left > 0 && m.ball.holder !== p && ready && idle && this.clock > 0 ) {

			this.pickAt += DT;

			if ( this.pickAt > 0.22 ) {

				this.pickAt = 0;
				p.action = null;
				m.ball.money = this.isMoney();
				this.setRackBall();
				m.give( p, 'feed' );

			}

		}

		// AI shooters use the same meter.
		if ( ! p.controlled && m.ball.holder === p && ! p.action ) {

			p.intent.shoot = true;
			p.intent.autoRelease = true;
			p.prevIntent.shoot = false;

		}

		if ( this.left === 0 && this.rack < RACKS.length - 1 && idle ) {

			this.rack ++;
			this.left = BALLS;
			this.goToRack();

		}

		const done = this.rack === RACKS.length - 1 && this.left === 0;
		if ( ( done || this.clock <= 0 && m.ball.holder !== p ) && this.inAir === 0 ) this.end( { score: this.score, balls: this.results.length, makes: this.results.filter( r => r > 0 ).length } );
		else if ( this.clock <= 0 && m.ball.holder === p && ( ! p.action || p.action.type !== 'shot' ) ) m.deadBall();

	}

	onShot( shot ) {

		shot.money = this.match.ball.money;
		if ( shot.perfect ) this.perfect ++;
		shot.index = this.results.length;
		this.results.push( null );
		this.left --;
		this.inAir ++;
		this.match.detachBall();
		this.match.ball.money = false;
		this.setRackBall();

	}

	onExtraBall( e, made ) {

		const points = made ? e.money ? 2 : 1 : 0;
		this.results[ e.shot.index ] = points;
		this.score += points;
		this.inAir --;
		this.countShot( e.shot, made );
		this.match.emit( made ? 'basket' : 'miss', { team: 0, value: points, shot: e.shot, player: e.shot.shooter, contest: true } );

	}

}

/** Round scores for the rest of the field, from the same shooting model. */
export function simulateContestant( player, rng ) {

	const chance = estimateMake( player, 'jumper', 1, COURT.hoopX - 7, 0, 0, 0 );
	let score = 0;

	for ( let r = 0; r < RACKS.length; r ++ ) for ( let b = 0; b < BALLS; b ++ ) {

		const money = b === BALLS - 1 || r === RACKS.length - 1;
		if ( rng.chance( chance ) ) score += money ? 2 : 1;

	}

	return score;

}
