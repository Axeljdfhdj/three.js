import { clamp01, lerp } from '../../core/math.js';
import { DT } from '../constants.js';
import { Offense } from './Offense.js';
import { Defense } from './Defense.js';
import { chaseBall } from './Rebounding.js';

// One coach and up to five players. Decides which side of the ball the team is
// on and hands each AI player to the matching behaviour. Output is always an
// intent, exactly like the one a gamepad produces.

export const TEAM_STYLES = {
	balanced: { label: 'Balanced', plays: {}, switchBias: 0, pressure: 0, pace: 0 },
	spacing: { label: 'Pace and space', plays: { motion: 1.4, pindown: 1.5, post: 0.4 }, switchBias: 0.25, pressure: 0, pace: 0.4 },
	inside: { label: 'Inside out', plays: { post: 2, pickroll: 1, motion: 0.7 }, switchBias: - 0.3, pressure: - 0.2, pace: - 0.3 },
	pressure: { label: 'Full pressure', plays: { giveandgo: 1.3 }, switchBias: 0.35, pressure: 0.5, pace: 0.3 },
	pickroll: { label: 'Two-man game', plays: { pickroll: 2, isolation: 0.7 }, switchBias: 0, pressure: 0.1, pace: 0 },
	stars: { label: 'Star isolation', plays: { isolation: 2.2, motion: 0.8 }, switchBias: 0.1, pressure: 0.1, pace: 0 }
};

export class TeamBrain {

	constructor( match, team ) {

		this.match = match;
		this.team = team;
		const config = match.config.teams[ team ];
		this.iq = clamp01( config.iq !== undefined ? config.iq : match.config.difficulty !== undefined ? match.config.difficulty : 0.6 );
		this.style = TEAM_STYLES[ config.style ] || TEAM_STYLES.balanced;
		this.minds = new Map();
		this.offense = new Offense( this );
		this.defense = new Defense( this );
		this.shotPlay = null;

	}

	get players() {

		return this.match.teams[ this.team ].players;

	}

	/** Per-player scratch memory. */
	mind( p ) {

		let m = this.minds.get( p );

		if ( ! m ) {

			m = {
				think: this.match.rng.range( 0, 0.2 ), plan: 'read', planT: 0, side: 1, target: null,
				shotSeen: false, jumpAt: - 1, stealT: this.match.rng.range( 0.4, 1.4 ), noiseX: 0, noiseZ: 0, noiseT: 0,
				cutT: this.match.rng.range( 2, 5 ), wait: 0, hold: 0, reb: null, help: 0, pumpT: - 1, moveT: 0, bitten: 0, contested: null, moveSeen: false
			};
			this.minds.set( p, m );

		}

		return m;

	}

	/** Which play produced the last shot and what it was worth: good plays get called more. */
	notePlayResult( points ) {

		this.offense.learn( points );

	}

	assignMen() {

		this.defense.assign();

	}

	manFor( p ) {

		return this.defense.men.get( p );

	}

	step() {

		const m = this.match, ball = m.ball;
		const phase = m.rules.phase;
		const hasOffense = m.offense === this.team;
		const free = ball.state === 'loose' || ( ball.state === 'shot' && m.shot && m.shot.t > 0.12 );

		if ( hasOffense ) this.offense.plan();
		else this.defense.plan();

		for ( const p of this.players ) {

			if ( p.outOfGame ) continue;
			const mind = this.mind( p );
			mind.noiseT -= DT;

			if ( mind.noiseT <= 0 ) {

				// Positional sloppiness: less aware teams stand in slightly worse spots.
				const s = lerp( 0.55, 0.12, this.iq );
				mind.noiseX = m.rng.gauss() * s;
				mind.noiseZ = m.rng.gauss() * s;
				mind.noiseT = m.rng.range( 0.8, 1.8 );

			}

			if ( p.controlled ) continue;
			this.clear( p );
			if ( phase === 'final' || phase === 'break' ) continue;

			if ( phase === 'freethrow' ) {

				this.offense.shootFreeThrow( p, mind );
				continue;

			}

			if ( free && phase === 'live' ) {

				chaseBall( this, p, mind );
				continue;

			}

			mind.reb = null;
			if ( hasOffense ) this.offense.act( p, mind );
			else this.defense.act( p, mind );

		}

	}

	clear( p ) {

		const it = p.intent;
		it.mx = it.mz = 0;
		it.sprint = it.stance = it.pass = it.jump = it.block = it.steal = it.screen = it.face = false;
		it.passTarget = - 1;
		it.passStyle = null;
		it.move = null;
		if ( ! p.action || p.action.type !== 'shot' ) {

			it.shoot = false;
			it.autoRelease = false;

		}

	}

	/** Steers a player to a floor spot, easing off on arrival. */
	moveTo( p, x, z, opts = {} ) {

		const it = p.intent;
		const dx = x - p.x, dz = z - p.z, d = Math.hypot( dx, dz );
		const stop = opts.stop || 0.12;

		if ( d < stop ) {

			it.mx = it.mz = 0;
			return d;

		}

		const k = Math.min( 1, d / ( opts.ease || 0.8 ) );
		it.mx = dx / d * k;
		it.mz = dz / d * k;
		it.sprint = !! opts.sprint && d > 1;
		return d;

	}

}
