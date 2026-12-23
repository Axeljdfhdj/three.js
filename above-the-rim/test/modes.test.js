import test from 'node:test';
import assert from 'node:assert/strict';
import { COURT, RIM } from '../src/sim/constants.js';
import { Random } from '../src/core/math.js';
import { Match } from '../src/sim/Match.js';
import { Player } from '../src/sim/Player.js';
import { DIFFICULTIES, contestConfig, drillConfig, practiceConfig } from '../src/sim/Modes.js';
import { DRILLS } from '../src/sim/rules/DrillRules.js';
import { simulateContestant } from '../src/sim/rules/ContestRules.js';
import { TEAMS } from '../src/sim/Teams.js';
import { game, hero, run } from './helpers.js';

const steer = ( p, x, z ) => {

	const dx = x - p.x, dz = z - p.z, d = Math.hypot( dx, dz ) || 1;
	p.intent.mx = dx / d * Math.min( 1, d );
	p.intent.mz = dz / d * Math.min( 1, d );
	return d;

};

for ( const mode of [ '1v1', '2v2', '3v3', '5v5' ] ) for ( const difficulty of Object.keys( DIFFICULTIES ) ) {

	test( `${ mode } on ${ difficulty } plays to a finish with sane positions`, () => {

		const m = game( mode, { difficulty, seed: 31, periodMinutes: 1 } );
		run( m, 1800, x => {

			for ( const p of x.players ) {

				assert.ok( Number.isFinite( p.x + p.y + p.z + p.vx + p.vz + p.yaw ) );
				assert.ok( Math.abs( p.x ) < 16 && Math.abs( p.z ) < 9 && p.y >= 0 && p.y < 1.8 );
				assert.ok( p.speed < 9.5, `speed ${ p.speed }` );

			}

			const b = x.ball.body;
			assert.ok( Number.isFinite( b.x + b.y + b.z ) && b.y > 0 && b.y < 14 );
			return x.rules.finished;

		} );
		assert.ok( m.rules.finished, m.rules.phase );

	} );

}

test( 'practice returns every ball and charts every shot', () => {

	const m = new Match( practiceConfig( { hero: hero(), team: TEAMS[ 3 ] } ) );
	const ev = run( m, 60, x => {

		const u = x.user;
		if ( x.ball.holder === u && ! u.action ) {

			u.intent.shoot = true;
			u.intent.autoRelease = true;

		} else if ( ! u.action ) u.intent.shoot = false;

		return false;

	} );
	const shots = ev.filter( e => e.type === 'shot' ).length;
	assert.ok( shots >= 10, `${ shots } shots` );
	assert.ok( Math.abs( m.rules.chart.length - shots ) <= 1 );
	assert.equal( m.user.stats.fga, m.rules.chart.length );

} );

test( 'practice with a defender still hands the ball back', () => {

	const m = new Match( practiceConfig( { hero: hero(), team: TEAMS[ 3 ], defender: true } ) );
	assert.equal( m.players.length, 2 );
	const ev = run( m, 40, x => {

		const u = x.user;
		u.intent.shoot = x.ball.holder === u;
		u.intent.autoRelease = true;
		return false;

	} );
	assert.ok( ev.filter( e => e.type === 'shot' ).length > 4 );

} );

test( 'three-point contest: 25 balls, money balls double, clock ends it', () => {

	const m = new Match( contestConfig( { hero: hero( { attrs: { ...hero().attrs, shooting: 95 } } ), team: TEAMS[ 18 ], spectate: true, seed: 4 } ) );
	run( m, 90, x => x.rules.finished );
	assert.ok( m.rules.finished );
	const r = m.rules.result;
	assert.ok( r.balls >= 18 && r.balls <= 25, `${ r.balls } balls` );
	assert.ok( r.score >= 6 && r.score <= 34, `${ r.score } points` );
	assert.equal( r.score, m.rules.results.reduce( ( a, b ) => a + b, 0 ) );

	const rng = new Random( 3 ), p = new Player( hero( { attrs: { ...hero().attrs, shooting: 90 } } ), 0, 0 );
	let avg = 0;
	for ( let i = 0; i < 200; i ++ ) avg += simulateContestant( p, rng ) / 200;
	assert.ok( avg > 9 && avg < 25, `field averages ${ avg }` );

} );

// Simple bots that solve each drill through the ordinary controls.
const bots = {

	shooting( m, u ) {

		const mark = m.rules.markers[ 0 ];
		if ( ! mark || m.ball.holder !== u ) return;
		const d = steer( u, mark.x, mark.z );
		if ( d < 0.4 && ! u.action ) {

			u.intent.mx = u.intent.mz = 0;
			u.intent.shoot = u.intent.autoRelease = true;

		}

	},

	handles( m, u ) {

		const mark = m.rules.markers[ 0 ];
		if ( ! mark ) return;
		const d = steer( u, mark.x, mark.z );
		u.intent.sprint = d > 2;
		if ( d < 0.8 && ! u.action ) u.intent.move = m.rules.objective.move;

	},

	finishing( m, u ) {

		if ( m.ball.holder !== u ) return;
		const hx = COURT.hoopX, d = Math.hypot( hx - u.x, u.z ), kind = m.rules.kind;
		const st = m.bot || ( m.bot = {} );
		if ( u.action ) return;

		if ( kind === 'hook' || kind === 'fade' ) {

			const far = kind === 'hook' ? 2.4 : 4;
			steer( u, hx - far, 0 );
			if ( Math.abs( d - far ) < 0.5 ) {

				u.intent.stance = kind === 'hook';
				u.intent.mx = kind === 'fade' ? - 1 : 0;
				u.intent.mz = 0;
				u.stance = kind === 'hook';
				u.intent.shoot = u.intent.autoRelease = true;

			}

			return;

		}

		if ( ! st.go && d < 6 ) {

			steer( u, hx - 7, 0 );
			return;

		}

		st.go = true;
		steer( u, hx, 0 );
		u.intent.sprint = kind === 'dunk';
		const range = kind === 'floater' ? 4.4 : kind === 'dunk' ? 2.6 : 2.3;

		if ( d < range ) {

			u.intent.shoot = u.intent.autoRelease = true;
			st.go = false;

		}

	},

	passing( m, u ) {

		const t = m.rules.target;
		if ( m.ball.holder !== u || u.action || m.rules.counted ) return;
		if ( m.brains[ 0 ].offense.passSafety( u, t ) > 0.6 ) {

			u.intent.pass = true;
			u.intent.passTarget = t.index;

		}

	},

	defense( m, u ) {

		const q = m.teams[ 1 ].players[ 0 ], d = Math.hypot( COURT.hoopX - q.x, q.z ) || 1;
		steer( u, q.x + ( COURT.hoopX - q.x ) / d * 1.1 + q.vx * 0.2, q.z - q.z / d * 1.1 + q.vz * 0.2 );
		u.intent.stance = d > 2;
		if ( q.action && q.action.type === 'shot' && q.action.t > 0.15 ) u.intent.block = true;
		if ( m.ball.state === 'loose' ) steer( u, m.ball.body.x, m.ball.body.z );

	},

	rebounding( m, u ) {

		if ( ! m.rules.launched ) return;
		const b = m.ball.body, t = Math.max( 0, ( b.vy + Math.sqrt( Math.max( 0, b.vy ** 2 + 19.6 * ( b.y - 2.7 ) ) ) ) / 9.81 );
		steer( u, b.x + b.vx * t, b.z + b.vz * t );
		u.intent.sprint = true;
		if ( t < 0.4 && b.y < RIM.y + 0.9 && Math.hypot( b.x - u.x, b.z - u.z ) < 1.2 ) u.intent.jump = true;

	},

	pickroll( m, u ) {

		if ( m.ball.holder !== u || u.action ) return;
		if ( m.rules.repT < 0.1 ) u.intent.screen = true;
		if ( m.rules.repT > 2.4 ) {

			const d = steer( u, COURT.hoopX, 0 );
			u.intent.sprint = true;
			if ( d < 2.6 ) u.intent.shoot = u.intent.autoRelease = true;

		}

	}

};

for ( const id in DRILLS ) {

	test( `academy drill "${ DRILLS[ id ].title }" can be completed and scored`, () => {

		const m = new Match( drillConfig( { hero: hero( { height: 2.03, wingspan: 2.12, position: 'SF' } ), team: TEAMS[ 3 ], drill: id, spec: DRILLS[ id ], seed: 5 } ) );
		run( m, 240, x => {

			const u = x.user, it = u.intent;
			it.mx = it.mz = 0;
			it.sprint = it.stance = it.pass = it.jump = it.block = it.steal = it.screen = false;
			if ( ! u.action || u.action.type !== 'shot' ) it.shoot = it.autoRelease = false;
			bots[ id ]( x, u );
			return x.rules.finished;

		} );
		assert.ok( m.rules.finished, `phase ${ m.rules.phase } rep ${ m.rules.rep } score ${ m.rules.score }` );
		assert.ok( m.rules.result.medal >= 0 );
		assert.ok( DRILLS[ id ].lower ? m.rules.result.value < 90 : m.rules.result.value >= 1, `value ${ m.rules.result.value }` );

	} );

}

test( 'a drill nobody plays still ends', () => {

	for ( const id in DRILLS ) {

		const m = new Match( drillConfig( { hero: hero(), team: TEAMS[ 3 ], drill: id, spec: DRILLS[ id ], seed: 8 } ) );
		run( m, 240, () => m.rules.finished );
		assert.ok( m.rules.finished, id );
		assert.equal( m.rules.result.medal, 0, `${ id } gives no medal for standing still` );

	}

} );
