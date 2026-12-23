import { ScriptedRules } from './ScriptedRules.js';
import { COURT, DT, attackToWorld } from '../constants.js';
import { SHOT_KINDS, canDunk } from '../ShotModel.js';
import { MOVES } from '../Moves.js';
import { solveLaunch } from '../BallPhysics.js';

// Training academy. Every drill reports an objective for the HUD, floor markers
// for the renderer and a medal ( 0 none, 1 bronze, 2 silver, 3 gold ).

export const DRILLS = {
	shooting: { title: 'Spot shooting', attr: 'shooting', text: 'Make a shot from each lit spot. Release at the top of the meter', goals: [ 5, 8, 12 ], seconds: 60, unit: 'makes' },
	handles: { title: 'Handle circuit', attr: 'handling', text: 'Reach each cone and use the move it calls for', goals: [ 34, 26, 20 ], lower: true, limit: 90, unit: 's' },
	finishing: { title: 'Finishing school', attr: 'finishing', text: 'Score with the finish shown', goals: [ 4, 6, 9 ], seconds: 75, unit: 'makes' },
	passing: { title: 'Vision drill', attr: 'passing', text: 'Hit the lit teammate. Aim with movement, then pass', goals: [ 8, 12, 16 ], seconds: 45, opponents: 2, mates: 3, unit: 'passes' },
	defense: { title: 'Lockdown', attr: 'defense', text: 'Stay in front. Win stops against a live ball handler', goals: [ 2, 4, 5 ], reps: 6, opponents: 1, unit: 'stops' },
	rebounding: { title: 'Glass work', attr: 'rebounding', text: 'Get inside position and take the ball at its peak', goals: [ 4, 6, 8 ], reps: 9, opponents: 1, unit: 'boards' },
	pickroll: { title: 'Two-man game', attr: 'passing', text: 'Call a screen, turn the corner, then score or find the roller', goals: [ 3, 6, 9 ], reps: 6, opponents: 2, mates: 1, unit: 'points' }
};

class Drill extends ScriptedRules {

	constructor( match, id ) {

		super( match );
		this.id = id;
		this.spec = DRILLS[ id ];
		this.score = 0;
		this.rep = 0;
		this.elapsed = 0;
		this.clock = this.spec.seconds || 0;
		this.objective = { title: this.spec.title, text: this.spec.text, prompt: '' };

	}

	get reps() {

		return this.spec.reps || 0;

	}

	medal() {

		const g = this.spec.goals;
		const v = this.spec.lower ? this.elapsed : this.score;
		let n = 0;
		for ( const goal of g ) if ( this.spec.lower ? v <= goal : v >= goal ) n ++;
		return n;

	}

	complete() {

		this.markers = [];
		const value = this.spec.lower ? Math.round( this.elapsed * 10 ) / 10 : this.score;
		this.end( { drill: this.id, value, medal: this.medal(), unit: this.spec.unit } );

	}

	update() {

		if ( this.phase !== 'live' ) return;
		this.elapsed += DT;

		if ( this.spec.seconds ) {

			const before = this.clock;
			this.clock = Math.max( 0, this.clock - DT );
			if ( this.clock < 5 && Math.ceil( before ) !== Math.ceil( this.clock ) && this.clock > 0 ) this.match.emit( 'tick', { left: Math.ceil( this.clock ) } );
			if ( this.clock <= 0 && ( ! this.match.shot || this.match.shot.done ) ) {

				this.complete();
				return;

			}

		}

		if ( this.elapsed >= this.spec.limit ) {

			this.complete();
			return;

		}

		this.run();

	}

	run() {}

	keepBall( p = this.player ) {

		const ball = this.match.ball;
		if ( ball.state === 'loose' && ! this.feeding ) {

			this.lost = ( this.lost || 0 ) + DT;
			if ( this.lost > 1.4 ) this.feed( p, 0 );

		} else this.lost = 0;

	}

	outOfBounds( holder ) {

		if ( ! this.feeding && holder !== this.player ) this.feed( this.player, 0.2 );

	}

}

class ShootingDrill extends Drill {

	start() {

		this.spots5 = [[ 4.2, - 2.4 ], [ 4.4, 2.4 ], [ 6.95, 0 ], [ 5, - 5 ], [ 5, 5 ], [ 0.5, - 6.85 ], [ 0.5, 6.85 ]];
		this.at = 0;
		this.player.place( 7.5, 0, Math.PI / 2 );
		this.giveNow( this.player );
		this.mark();

	}

	mark() {

		const s = this.spots5[ this.at % this.spots5.length ];
		const p = attackToWorld( 1, s[ 0 ], s[ 1 ], {} );
		this.markers = [ { x: p.x, z: p.z, radius: 0.85, tone: 'go' } ];

	}

	run() {

		this.keepBall();

	}

	inside( shot ) {

		const m = this.markers[ 0 ];
		return !! m && Math.hypot( shot.x - m.x, shot.z - m.z ) < m.radius + 0.35;

	}

	onBasket( side, shot ) {

		if ( shot ) {

			this.countShot( shot, true );
			this.match.emit( 'basket', { team: 0, value: 1, shot, player: shot.shooter } );

			if ( this.inside( shot ) ) {

				this.score ++;
				this.at ++;
				this.mark();

			} else this.message( 'Shoot from the lit spot', 'warn' );

		}

		this.feed( this.player, 0.25 );

	}

	onMiss( shot ) {

		this.countShot( shot, false );
		this.feed( this.player, 0.35 );

	}

}

class HandlesDrill extends Drill {

	start() {

		this.course = [[ 9.4, - 4.5, 'crossover' ], [ 7, - 1, 'behind' ], [ 9.4, 3.5, 'between' ], [ 5.4, 5, 'hesitation' ], [ 3.2, 1.6, 'spin' ], [ 5.6, - 3.4, 'crossover' ], [ 2.4, - 5, 'behind' ], [ 1.4, 0.4, 'spin' ]];
		this.player.place( 2, - 5.5, 0.6 );
		this.giveNow( this.player );
		this.mark();

	}

	mark() {

		const c = this.course[ this.rep ];
		if ( ! c ) {

			this.complete();
			return;

		}

		const p = attackToWorld( 1, c[ 0 ], c[ 1 ], {} );
		this.markers = [ { x: p.x, z: p.z, radius: 0.95, tone: 'go', cone: true } ];
		this.objective.prompt = MOVES[ c[ 2 ] ].label;
		this.objective.move = c[ 2 ];

	}

	run() {

		const p = this.player, a = p.action, c = this.course[ this.rep ], m = this.markers[ 0 ];
		this.keepBall();
		if ( ! c || ! a || a.type !== 'move' || a === this.lastMove ) return;
		if ( Math.hypot( p.x - m.x, p.z - m.z ) > m.radius + 0.5 ) return;
		this.lastMove = a;

		if ( a.move === c[ 2 ] ) {

			this.rep ++;
			this.score ++;
			this.match.emit( 'drillPoint', {} );
			this.mark();

		} else this.message( `That cone wants a ${ MOVES[ c[ 2 ] ].label.toLowerCase() }`, 'warn' );

	}

	onBasket() {

		this.feed( this.player, 0.2 );

	}

	onMiss() {

		this.feed( this.player, 0.2 );

	}

}

class FinishingDrill extends Drill {

	start() {

		this.kinds = [ 'layup', 'floater', 'hook', 'layup', 'fade', canDunk( this.player ) ? 'dunk' : 'layup', 'floater', 'hook' ];
		this.player.place( 5, 0, Math.PI / 2 );
		this.giveNow( this.player );
		this.ask();

	}

	ask() {

		this.kind = this.kinds[ this.rep % this.kinds.length ];
		this.objective.prompt = SHOT_KINDS[ this.kind ].label;
		this.objective.hint = {
			layup: 'Drive at the rim, shoot close in',
			floater: 'Drive, then shoot from the middle of the lane',
			hook: 'Hold stance near the rim and shoot',
			fade: 'Move away from the rim and shoot',
			dunk: 'Sprint at the rim and hold shoot'
		}[ this.kind ];

	}

	run() {

		this.keepBall();

	}

	onBasket( side, shot ) {

		if ( shot ) {

			this.countShot( shot, true );
			this.match.emit( 'basket', { team: 0, value: 1, shot, player: shot.shooter } );

			if ( shot.kind === this.kind || this.kind === 'layup' && shot.kind === 'dunk' ) {

				this.score ++;
				this.rep ++;
				this.ask();

			} else this.message( `That was a ${ SHOT_KINDS[ shot.kind ].label.toLowerCase() }`, 'warn' );

		}

		this.feed( this.player, 0.3 );

	}

	onMiss( shot ) {

		this.countShot( shot, false );
		this.feed( this.player, 0.4 );

	}

}

class PassingDrill extends Drill {

	start() {

		const m = this.match;
		this.mates = m.teams[ 0 ].players.slice( 1 );
		const spots = [[ 5, - 5.4 ], [ 5, 5.4 ], [ 1.4, 3 ]];
		this.player.place( 4.7, 0, Math.PI / 2 );
		this.mates.forEach( ( p, i ) => {

			const s = attackToWorld( 1, spots[ i ][ 0 ], spots[ i ][ 1 ], {} );
			p.place( s.x, s.z, - Math.PI / 2 );
			this.spots.set( p, s );

		} );
		m.teams[ 1 ].players.forEach( ( p, i ) => p.place( 7.6, i ? 2 : - 2, - Math.PI / 2 ) );
		this.giveNow( this.player );
		this.pick();

	}

	pick() {

		const options = this.mates.filter( p => p !== this.target );
		this.target = this.match.rng.pick( options );
		this.back = 0;

	}

	run() {

		const m = this.match, t = this.target, holder = m.ball.holder;
		this.markers = [ { x: t.x, z: t.z, radius: 0.8, tone: 'go' } ];

		// Defenders patrol the lanes between the passer and the targets.
		m.teams[ 1 ].players.forEach( ( p, i ) => {

			const a = this.mates[ ( i + Math.floor( this.t / 2.6 ) ) % this.mates.length ];
			const k = 0.45 + 0.12 * Math.sin( this.t * 1.7 + i * 2 );
			this.spots.set( p, { x: this.player.x + ( a.x - this.player.x ) * k, z: this.player.z + ( a.z - this.player.z ) * k } );

		} );

		if ( holder && holder.team === 0 && holder !== this.player ) {

			this.back += DT;

			if ( ! this.counted ) {

				this.counted = true;
				if ( holder === t ) {

					this.score ++;
					m.emit( 'drillPoint', {} );

				} else this.message( 'Wrong target', 'warn' );

			}

			if ( this.back > 0.22 ) {

				this.feed( this.player, 0 );
				this.pick();

			}

		} else if ( holder === this.player ) this.counted = false;

		if ( holder && holder.team === 1 && ! this.feeding ) {

			this.message( 'Picked off', 'warn' );
			this.feed( this.player, 0.3 );
			this.pick();

		}

		this.keepBall();

	}

	onBasket() {

		this.feed( this.player, 0.2 );

	}

	onMiss() {

		this.feed( this.player, 0.2 );

	}

}

class RepDrill extends Drill {

	start() {

		this.phase = 'live';
		this.next();

	}

	next() {

		this.rep ++;
		if ( this.rep > this.reps ) {

			this.rep = this.reps;
			this.complete();
			return;

		}

		this.wait = 0;
		this.over = false;
		this.repT = 0;
		this.setup();
		this.match.emit( 'cut' );

	}

	/** Finishes the current repetition once. */
	close( good, text, points = 1 ) {

		if ( this.over ) return;
		this.over = true;
		this.wait = 1.1;
		if ( good ) this.score += points;
		this.message( text, good ? 'good' : 'warn' );

	}

	run() {

		this.repT += DT;

		if ( this.over ) {

			this.wait -= DT;
			if ( this.wait <= 0 ) this.next();
			return;

		}

		this.watch();

	}

	watch() {}

	setup() {}

}

class DefenseDrill extends RepDrill {

	setup() {

		const m = this.match, q = m.teams[ 1 ].players[ 0 ], p = this.player;
		const w = m.rng.range( - 3, 3 );
		const s = attackToWorld( 1, 8.2, w, {} );
		q.place( s.x, s.z, Math.PI / 2 );
		p.place( s.x + 1.6, s.z * 0.8, - Math.PI / 2 );
		m.offense = 1;
		this.possession = 1;
		this.shotClock = 12;
		this.giveNow( q );

	}

	watch() {

		const m = this.match;
		m.offense = 1;
		this.shotClock -= DT;
		if ( m.ball.holder === this.player ) this.close( true, 'Stop' );
		else if ( this.shotClock <= 0 && m.ball.state !== 'shot' ) this.close( true, 'Shot clock stop' );

	}

	onMiss() {

		// The stop only counts once the board is secured.
		this.shotClock = Math.max( this.shotClock, 6 );

	}

	onBasket( side, shot ) {

		if ( shot ) this.match.emit( 'basket', { team: 1, value: shot.value, shot, player: shot.shooter } );
		this.close( false, 'Beaten' );

	}

	outOfBounds() {

		this.close( true, 'Forced out' );

	}

	foul( f ) {

		if ( f.by === this.player ) this.close( false, 'Foul' );
		else this.close( true, 'Charge drawn' );

	}

}

class ReboundDrill extends RepDrill {

	setup() {

		const m = this.match, q = m.teams[ 1 ].players[ 0 ], p = this.player;
		const w = m.rng.range( - 1.8, 1.8 );
		const a = attackToWorld( 1, 3.4, w, {} ), b = attackToWorld( 1, 3.9, w * 0.4 + ( w > 0 ? - 1 : 1 ), {} );
		q.place( a.x, a.z, Math.PI / 2 );
		p.place( b.x, b.z, Math.PI / 2 );
		m.deadBall();
		m.ball.state = 'scripted';
		const angle = m.rng.range( - 1.2, 1.2 );
		this.from = attackToWorld( 1, Math.cos( angle ) * 6.5, Math.sin( angle ) * 6.2, {} );
		const body = m.ball.body;
		body.x = this.from.x;
		body.z = this.from.z;
		body.y = 2.3;
		body.vx = body.vy = body.vz = 0;
		this.launched = false;
		this.possession = 1;

	}

	watch() {

		const m = this.match;

		if ( ! this.launched ) {

			if ( this.repT > 0.9 ) {

				// A shot that is sure to miss, off the iron.
				this.launched = true;
				const a = m.rng.range( 0, Math.PI * 2 ), r = m.rng.range( 0.2, 0.3 );
				const target = { x: COURT.hoopX + Math.cos( a ) * r, y: 3.05, z: Math.sin( a ) * r };
				Object.assign( m.ball.body, solveLaunch( m.ball.body, target, 0.9, 12 ) );
				m.ball.state = 'loose';
				m.ball.holder = null;
				for ( const p of m.players ) p.cooldown.pickup = 0.75;
				m.offense = 1;

			}

			return;

		}

		m.offense = 1;
		const h = m.ball.holder;
		if ( h ) this.close( h === this.player, h === this.player ? 'Your board' : 'Lost the board' );
		else if ( this.repT > 7 ) this.close( false, 'Loose ball lost' );

	}

	outOfBounds() {

		this.close( false, 'Out of bounds' );

	}

	onBasket() {

		// It rattled in: run the repetition again.
		this.rep --;
		this.over = true;
		this.wait = 0.6;

	}

}

class PickRollDrill extends RepDrill {

	setup() {

		const m = this.match;
		const spots = [[ 8, 0 ], [ 5, - 4.6 ]];
		m.teams[ 0 ].players.forEach( ( p, i ) => {

			const s = attackToWorld( 1, spots[ i ][ 0 ], spots[ i ][ 1 ], {} );
			p.place( s.x, s.z, Math.PI / 2 );
			const q = m.teams[ 1 ].players[ i ];
			q.place( s.x + 1.5, s.z * 0.75, - Math.PI / 2 );

		} );
		m.offense = 0;
		this.possession = 0;
		this.shotClock = 14;
		this.giveNow( this.player );

	}

	watch() {

		const m = this.match;
		this.shotClock -= DT;
		if ( m.ball.holder && m.ball.holder.team === 1 ) this.close( false, 'Defense has it' );
		else if ( this.shotClock <= 0 && m.ball.state !== 'shot' ) this.close( false, 'Out of time' );

	}

	onBasket( side, shot ) {

		if ( shot ) {

			this.countShot( shot, true );
			this.match.emit( 'basket', { team: 0, value: shot.value, shot, player: shot.shooter } );

		}

		const screened = m => m.teams[ 0 ].players[ 1 ].stats.screens > ( this.screens || 0 );
		const bonus = screened( this.match ) ? 1 : 0;
		this.screens = this.match.teams[ 0 ].players[ 1 ].stats.screens;
		this.close( true, bonus ? 'Great use of the screen' : 'Bucket', ( shot ? shot.value : 2 ) - 1 + bonus );

	}

	outOfBounds() {

		this.close( false, 'Out of bounds' );

	}

	foul( f ) {

		if ( f.by.team === 1 ) this.close( true, 'Fouled', 1 );
		else this.close( false, 'Offensive foul' );

	}

}

const TYPES = {
	shooting: ShootingDrill, handles: HandlesDrill, finishing: FinishingDrill, passing: PassingDrill,
	defense: DefenseDrill, rebounding: ReboundDrill, pickroll: PickRollDrill
};

export function createDrill( match ) {

	return new TYPES[ match.config.drill ]( match, match.config.drill );

}
