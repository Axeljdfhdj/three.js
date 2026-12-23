import { DT } from '../constants.js';

/** Shared base for modes without a referee: practice, contests and drills. */
export class ScriptedRules {

	constructor( match ) {

		this.match = match;
		this.phase = 'live';
		this.t = 0;
		this.period = 1;
		this.clock = 99;
		this.shotClock = undefined;
		this.possession = 0;
		this.needClear = false;
		this.spots = new Map();
		this.finished = false;
		this.winner = - 1;
		this.pendingFoul = null;
		this.inbounder = null;
		this.receiver = null;
		this.ft = null;
		this.full = false;
		this.markers = []; // floor targets for the renderer: { x, z, radius, tone, label }
		this.objective = null; // what the HUD should show
		this.feeding = null;
		this.feedDelay = 0;

	}

	get live() {

		return this.phase === 'live';

	}

	get player() {

		return this.match.teams[ 0 ].players[ 0 ];

	}

	start() {}

	step() {

		this.t += DT;

		if ( this.feeding ) {

			this.feedDelay -= DT;

			if ( this.feedDelay <= 0 ) {

				if ( this.match.ball.state !== 'scripted' ) this.beginToss();
				else if ( this.match.stepToss( this.feeding ) ) this.feeding = null;

			}

		}

		for ( const p of this.match.players ) if ( p.emote ) {

			p.emote.t += DT;
			if ( p.emote.t >= p.emote.duration ) p.emote = null;

		}

		this.update();

	}

	update() {}

	/** Sends the ball back to a player after a short wait. */
	feed( p, delay = 0.5 ) {

		this.feeding = p;
		this.feedDelay = delay;

	}

	beginToss() {

		const m = this.match, p = this.feeding, b = m.ball.body;
		const d = Math.hypot( b.x - p.x, b.z - p.z );
		m.deadBall();
		m.tossTo( p, Math.min( 1, 0.3 + d * 0.06 ) );

	}

	giveNow( p, x = p.x, z = p.z ) {

		const b = this.match.ball.body;
		this.match.deadBall();
		this.feeding = null;
		b.x = x;
		b.y = 1.1;
		b.z = z;
		b.vx = b.vy = b.vz = 0;
		this.match.give( p, 'feed' );

	}

	message( text, tone = 'info' ) {

		this.match.emit( 'message', { text, tone, team: 0 } );

	}

	end( result ) {

		this.phase = 'final';
		this.finished = true;
		this.result = result;
		this.match.emit( 'buzzer', { kind: 'period' } );
		this.match.emit( 'final', { winner: 0, result } );

	}

	countShot( shot, made ) {

		const s = shot.shooter.stats;
		s.fga ++;
		if ( shot.three ) s.tpa ++;

		if ( made ) {

			s.fgm ++;
			if ( shot.three ) s.tpm ++;
			if ( shot.kind === 'dunk' ) s.dunks ++;
			s.pts += shot.value;

		}

	}

	allowsBall() {

		return this.phase === 'live';

	}

	isFreeThrow() {

		return false;

	}

	constrain( p ) {

		if ( this.phase === 'live' && ! this.spots.has( p ) ) return;
		const it = p.intent, spot = this.spots.get( p );
		it.shoot = it.pass = it.jump = it.block = it.steal = it.screen = it.sprint = it.stance = false;
		it.move = null;
		it.mx = it.mz = 0;
		if ( ! spot ) return;
		const dx = spot.x - p.x, dz = spot.z - p.z, d = Math.hypot( dx, dz );

		if ( d > 0.15 ) {

			const k = Math.min( 1, d / 0.7 );
			it.mx = dx / d * k;
			it.mz = dz / d * k;
			it.sprint = d > 1.2;

		}

	}

	onPossession() {}
	onShot() {}
	onPass() {}
	onRimTouch() {}
	onBlock() {}
	onMiss() {}
	onBasket() {}
	foul() {}
	outOfBounds() {}
	goaltending() {}
	onExtraBall() {}

}
