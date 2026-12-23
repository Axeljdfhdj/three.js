import { ScriptedRules } from './ScriptedRules.js';
import { DT } from '../constants.js';

/** Free shooting: the ball always comes back, and every shot is charted. */
export class PracticeRules extends ScriptedRules {

	start() {

		const m = this.match;
		this.chart = [];
		this.streak = 0;
		this.bestStreak = 0;
		this.looseFor = 0;
		this.player.place( 6.2, 0, Math.PI / 2 );
		const d = m.teams[ 1 ] && m.teams[ 1 ].players[ 0 ];
		if ( d ) d.place( 8, 0, - Math.PI / 2 );
		this.giveNow( this.player );

	}

	update() {

		const m = this.match, ball = m.ball;
		m.offense = 0;

		// A defender who wins the ball gives it straight back.
		if ( ball.holder && ball.holder.team === 1 && ! this.feeding ) this.feed( this.player, 0.5 );

		if ( ball.state === 'loose' && ! this.feeding ) {

			this.looseFor += DT;
			if ( this.looseFor > 1.3 ) this.feed( this.player, 0 );

		} else this.looseFor = 0;

	}

	record( shot, made ) {

		this.chart.push( { x: shot.x, z: shot.z, made, kind: shot.kind, three: shot.three } );
		if ( this.chart.length > 400 ) this.chart.shift();
		this.streak = made ? this.streak + 1 : 0;
		this.bestStreak = Math.max( this.bestStreak, this.streak );
		this.countShot( shot, made );

	}

	onBasket( side, shot ) {

		if ( shot ) {

			this.record( shot, true );
			this.match.emit( 'basket', { team: 0, value: shot.value, shot, player: shot.shooter } );

		}

		this.feed( this.player, 0.35 );

	}

	onMiss( shot ) {

		this.record( shot, false );

	}

	outOfBounds( holder ) {

		if ( holder === this.player ) return;
		if ( ! this.feeding ) this.feed( this.player, 0.3 );

	}

}
