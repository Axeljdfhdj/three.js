import { Random } from '../src/core/math.js';
import { COURT, DT, hoopDistance } from '../src/sim/constants.js';

const REACTION = 15; // steps, a quarter of a second

/**
 * Plays like an average person: sees the ball late, times shots with some error, drives
 * or pulls up without much of a plan, and defends by standing between ball and basket.
 */
export class Bot {

	constructor( seed, timing = 0.045 ) {

		this.rng = new Random( seed );
		this.timing = timing;
		this.plan = null;
		this.held = 0;
		this.release = null;
		this.seen = [];

	}

	step( m ) {

		const p = m.user, it = p.intent, ball = m.ball, side = m.attackSide( p.team ), rng = this.rng;
		Object.assign( it, { autoRelease: false, sprint: false, stance: false, shoot: false, pass: false, jump: false, block: false, steal: false, mx: 0, mz: 0, passTarget: - 1, passStyle: null } );

		const from = ball.holder || ball.body;
		this.seen.push( { holder: ball.holder, x: from.x + ( from.vx || 0 ) * 0.28, z: from.z + ( from.vz || 0 ) * 0.28 } );
		if ( this.seen.length > REACTION ) this.seen.shift();

		if ( p.action && p.action.type === 'shot' ) {

			if ( this.release === null ) this.release = p.action.ideal + rng.gauss() * this.timing;
			it.shoot = p.action.t < this.release;
			return;

		}

		this.release = null;

		if ( m.rules.isFreeThrow( p ) ) it.shoot = Math.floor( m.time * 60 ) % 40 < 30;
		else if ( ball.holder === p ) this.attack( m, p, it, side );
		else {

			this.held = 0;
			this.plan = null;
			if ( ball.state === 'loose' || ball.state === 'shot' ) this.chase( ball, p, it );
			else if ( m.offense !== p.team ) this.defend( p, it, - side );

		}

	}

	go( p, x, z, stop = 0.25 ) {

		const dx = x - p.x, dz = z - p.z, l = Math.hypot( dx, dz );
		if ( l <= stop ) return;
		p.intent.mx = dx / l;
		p.intent.mz = dz / l;

	}

	attack( m, p, it, side ) {

		const rng = this.rng, d = hoopDistance( side, p.x, p.z );
		if ( this.plan === null ) this.plan = { from: rng.pick( [ 0, 0, 0, 4.6, 7.15, 7.15 ] ), z: rng.range( - 2.2, 2.2 ), move: rng.range( 0.4, 1.4 ) };
		const plan = this.plan;
		this.held += DT;

		if ( plan.move !== null && this.held > plan.move ) {

			it.move = rng.pick( [ 'crossover', 'behind', 'hesitation', 'stepback' ] );
			plan.move = null;

		}

		it.sprint = p.stamina > 0.35;
		this.go( p, side * ( COURT.hoopX - plan.from ), plan.from === 0 ? plan.z * 0.3 : plan.z );
		const three = plan.from > 7;
		const ready = three ? this.held > 0.5 && d > 6.95 && d < 7.7 && ( m.openness( p ) > 0.6 || this.held > 3 ) : d < ( plan.from === 0 ? 2.4 : 5.4 );
		if ( ready || this.held > 6 ) it.shoot = ! p.prevIntent.shoot;

	}

	chase( ball, p, it ) {

		const b = ball.body;
		this.go( p, b.x, b.z );
		it.sprint = true;
		it.jump = ball.state === 'loose' && b.y > 2.2 && Math.hypot( b.x - p.x, b.z - p.z ) < 1.3 && ! p.prevIntent.jump;

	}

	defend( p, it, side ) {

		const { holder, x, z } = this.seen[ 0 ];
		if ( ! holder ) return;
		const dx = side * COURT.hoopX - x, dz = - z, l = Math.hypot( dx, dz ) || 1, near = Math.hypot( p.x - x, p.z - z );
		this.go( p, x + dx / l * 1.15, z + dz / l * 1.15, 0.15 );
		const shooting = holder.action && holder.action.type === 'shot' && near < 2;
		it.block = shooting && ! p.prevIntent.block;
		it.stance = ! shooting && l < 9 && near < 2.2;
		it.sprint = ! it.stance;

	}

}
