import { clamp, clamp01 } from '../../core/math.js';
import { COURT, attackToWorld, worldToAttack } from '../constants.js';

// The playbook. A play assigns jobs to players and advances through stages; the
// ball handler still reads the floor, so any play can end early in a better look.

const _w = { x: 0, z: 0 };
const _a = { u: 0, w: 0 };

function job( off, p, type, u, w, seconds, extra ) {

	attackToWorld( off.side, u, w, _w );
	off.jobs.set( p, Object.assign( { type, x: _w.x, z: _w.z, until: off.match.time + seconds }, extra ) );

}

function next( play ) {

	play.stage ++;
	play.stageT = 0;

}

function best( list, score ) {

	let b = null, bs = - Infinity;
	for ( const p of list ) {

		const s = score( p );
		if ( s > bs ) {

			bs = s;
			b = p;

		}

	}

	return b;

}

function mates( off, holder ) {

	return off.brain.players.filter( p => p !== holder && ! p.outOfGame && ! p.controlled );

}

/** Edge a player has over the defender guarding them, from both size and skill. */
export function advantage( off, p ) {

	const defense = off.match.brains[ 1 - p.team ].defense;
	const d = defense.defenderOf( p );
	if ( ! d ) return { outside: 0, inside: 0, defender: null };
	return {
		outside: ( p.body.sprint - d.body.sprint ) * 0.3 + ( p.skill.handling - d.skill.defense ) * 0.8 + p.skill.shooting * 0.3,
		inside: ( p.body.reach - d.body.reach ) * 2 + ( p.body.strength - d.body.strength ) * 0.8 + ( p.skill.finishing - d.skill.defense ) * 0.5,
		defender: d
	};

}

export const PLAYS = {

	pickroll: {
		label: 'Pick and roll',

		start( off, play, holder ) {

			const list = mates( off, holder );
			if ( ! list.length ) return false;
			play.roles.screener = best( list, p => p.body.strength * 1.2 + p.skill.finishing * 0.6 - Math.hypot( p.x - holder.x, p.z - holder.z ) * 0.06 );
			worldToAttack( off.side, holder.x, holder.z, _a );
			play.side = Math.abs( _a.w ) > 1.5 ? - Math.sign( _a.w ) : off.match.rng.chance( 0.5 ) ? 1 : - 1;
			const s = play.roles.screener.skill;
			play.pop = s.shooting > 0.62 && s.shooting > s.finishing - 0.08;
			return true;

		},

		step( off, play, holder ) {

			const m = off.match, s = play.roles.screener;
			if ( ! holder && play.stage < 2 ) return m.ball.state === 'pass';
			if ( holder && holder !== s ) play.handler = holder;
			const h = play.handler;
			if ( ! h ) return false;
			worldToAttack( off.side, h.x, h.z, _a );
			const { u, w } = _a;

			if ( play.stage === 0 ) {

				// Screen beside the on-ball defender, on the side the handler will use.
				const defense = m.brains[ 1 - off.brain.team ] ? m.brains[ 1 - off.brain.team ].defense : null;
				const d = defense && defense.defenderOf( h ) || m.nearestOpponent( h ).player;
				let su = u - 0.95, sw = w + play.side * 0.85;

				if ( d ) {

					worldToAttack( off.side, d.x, d.z, _a );
					su = _a.u + 0.1;
					sw = _a.w + play.side * 0.72;

				}

				job( off, s, 'screen', Math.max( 1.5, su ), sw, 1 );
				if ( ! h.controlled ) job( off, h, 'handle', clamp( u, 6.9, 8.4 ), w * 0.96, 0.4 );
				if ( s.action && s.action.type === 'screen' && s.action.t > 0.16 ) next( play );
				return play.stageT < 4;

			}

			if ( play.stage === 1 ) {

				job( off, s, 'screen', 0, 0, 0.1 );
				attackToWorld( off.side, 0, 0, _w );
				off.jobs.get( s ).x = s.x;
				off.jobs.get( s ).z = s.z;
				worldToAttack( off.side, s.x, s.z, _a );
				if ( ! h.controlled ) job( off, h, 'handle', _a.u - 0.5, _a.w + play.side * 1.05, 0.4, { sprint: true } );
				worldToAttack( off.side, h.x, h.z, _a );
				const past = ( _a.w - ( off.side * s.z ) ) * play.side > 0.35 || m.ball.state === 'pass';

				if ( past || play.stageT > ( h.controlled ? 2.4 : 1.5 ) ) {

					next( play );
					if ( s.action && s.action.type === 'screen' ) s.action = null;
					if ( ! h.controlled ) off.brain.mind( h ).plan = 'drive';
					off.brain.mind( h ).planT = 0;
					off.brain.mind( h ).side = play.side;

				}

				return true;

			}

			// Roll to the rim or pop behind the line.
			if ( play.pop ) job( off, s, 'spot', 7.4, - play.side * 2.6, 0.5 );
			else job( off, s, 'roll', 0.7, - play.side * 0.6, 0.5 );
			return play.stageT < 3;

		}
	},

	giveandgo: {
		label: 'Give and go',

		start( off, play, holder ) {

			const list = mates( off, holder ).filter( p => off.side * p.x > 3 );
			play.roles.partner = best( list, p => off.passSafety( holder, p ) + p.skill.passing * 0.5 );
			play.cutter = holder;
			return !! play.roles.partner && off.passSafety( holder, play.roles.partner ) > 0.8;

		},

		step( off, play, holder ) {

			const partner = play.roles.partner, cutter = play.cutter;

			if ( play.stage === 0 ) {

				if ( holder === cutter && ! cutter.action ) off.pass( cutter, partner );
				if ( holder === partner ) next( play );
				return play.stageT < 1.8;

			}

			job( off, cutter, 'cut', 0.7, Math.sign( off.side * partner.z || 1 ) * 0.4, 0.4 );
			return play.stageT < 2;

		}
	},

	isolation: {
		label: 'Isolation',

		start( off, play, holder ) {

			// Attack the worst matchup on the floor.
			const star = best( off.brain.players.filter( p => ! p.controlled || p === holder ), p => advantage( off, p ).outside );
			if ( ! star || advantage( off, star ).outside < 0.12 ) return false;
			play.roles.star = star;
			play.side = off.match.rng.chance( 0.5 ) ? 1 : - 1;
			return true;

		},

		step( off, play, holder ) {

			const star = play.roles.star;

			if ( play.stage === 0 ) {

				job( off, star, holder === star ? 'handle' : 'spot', 7.2, play.side * 2.8, 0.5 );
				if ( holder === star ) next( play );
				else if ( holder && ! holder.action && play.stageT > 0.8 && off.passSafety( holder, star ) > 0.72 ) off.pass( holder, star );
				return play.stageT < 3.2;

			}

			if ( play.stage === 1 ) {

				// Let everybody clear, then go.
				if ( play.stageT > 0.7 ) next( play );
				return holder === star || ! holder;

			}

			return play.stageT < 4.5 && ( holder === star || ! holder );

		}
	},

	post: {
		label: 'Post up',

		start( off, play, holder ) {

			const list = mates( off, null );
			const big = best( list, p => advantage( off, p ).inside + p.skill.finishing * 0.4 );
			if ( ! big || advantage( off, big ).inside < 0.05 ) return false;
			play.roles.big = big;
			play.side = Math.sign( off.side * holder.z || 1 );
			return true;

		},

		step( off, play, holder ) {

			const big = play.roles.big, m = off.match;

			if ( play.stage === 0 ) {

				job( off, big, holder === big ? 'handle' : 'post', 1.7, play.side * 2.6, 0.5 );
				if ( holder === big ) next( play );
				else if ( holder && ! holder.action && Math.hypot( big.x - ( off.side * ( COURT.hoopX - 1.7 ) ), big.z - off.side * play.side * 2.6 ) < 1.3 && off.passSafety( holder, big ) > 0.62 ) off.pass( holder, big, 'bounce' );
				return play.stageT < 4.2;

			}

			if ( holder !== big ) return ! holder && play.stageT < 1;

			// Back down, then turn over the shoulder into a hook or finish.
			const it = big.intent, hx = off.side * COURT.hoopX;
			const d = Math.hypot( hx - big.x, big.z ) || 1;

			if ( ! big.action && ! big.controlled ) {

				job( off, big, 'handle', 1, play.side * 0.9, 0.3 );
				it.stance = true;
				if ( d < 2.3 || play.stageT > 1.6 ) {

					const contest = off.perceivedContest( big );
					const out = off.bestPass( big );
					if ( contest > 0.75 && out.player && out.safety > 0.75 && out.value > 0.9 ) off.pass( big, out.player );
					else {

						big.stance = true;
						off.shoot( big );

					}

				}

			}

			return play.stageT < 3.4 && m.rules.live;

		}
	},

	pindown: {
		label: 'Off-ball screen',

		start( off, play, holder ) {

			const list = mates( off, holder );
			if ( list.length < 2 ) return false;
			play.roles.shooter = best( list, p => p.skill.shooting );
			play.roles.screener = best( list.filter( p => p !== play.roles.shooter ), p => p.body.strength );
			play.side = Math.sign( off.side * play.roles.shooter.z || 1 );
			return true;

		},

		step( off, play, holder ) {

			const { shooter, screener } = play.roles;
			if ( ! holder && off.match.ball.state !== 'pass' ) return false;

			if ( play.stage === 0 ) {

				job( off, shooter, 'spot', 1.2, play.side * 5.4, 0.5 );
				job( off, screener, 'screen', 3.6, play.side * 4.3, 0.5 );
				if ( screener.action && screener.action.type === 'screen' && screener.action.t > 0.15 ) next( play );
				return play.stageT < 3.6;

			}

			// Curl over the top and look for the catch.
			job( off, shooter, 'cut', 6.4, play.side * 4.2, 0.5 );
			job( off, screener, 'screen', 3.6, play.side * 4.3, 0.2 );
			if ( holder === shooter ) return false;
			if ( holder && ! holder.action && ! holder.controlled && play.stageT > 0.55 && off.match.openness( shooter ) > 0.35 && off.passSafety( holder, shooter ) > 0.72 ) off.pass( holder, shooter );
			return play.stageT < 1.9;

		}
	},

	motion: {
		label: 'Motion',

		start( off, play, holder ) {

			const list = mates( off, holder );
			if ( ! list.length ) return false;
			// Send a cutter whose defender is watching the ball.
			play.roles.cutter = best( list, p => p.skill.finishing + off.match.openness( p ) * 0.4 + off.match.rng.next() * 0.6 - ( off.side * p.x > COURT.hoopX - 2 ? 0.5 : 0 ) );
			play.side = Math.sign( off.side * play.roles.cutter.z || 1 );
			return true;

		},

		step( off, play ) {

			const c = play.roles.cutter;

			if ( play.stage === 0 ) {

				job( off, c, 'cut', 0.7, - play.side * 0.9, 0.4 );
				if ( Math.hypot( off.side * COURT.hoopX - c.x, c.z ) < 1.7 || play.stageT > 2 ) next( play );
				return true;

			}

			// Clear out to the far corner so the lane stays open.
			job( off, c, 'spot', 0.7, - play.side * 6.3, 0.5 );
			return play.stageT < 1.4;

		}
	}

};

const BASE = {
	1: {},
	2: { pickroll: 1, giveandgo: 0.7, isolation: 0.8, post: 0.4 },
	3: { pickroll: 1.1, giveandgo: 0.7, isolation: 0.6, post: 0.5, pindown: 0.6, motion: 0.8 },
	5: { pickroll: 1.2, giveandgo: 0.5, isolation: 0.5, post: 0.7, pindown: 0.8, motion: 1 }
};

/** Calls a play from coach style, personnel, matchups and what has been scoring. */
export function pickPlay( off, holder ) {

	const n = off.brain.players.length;
	const base = BASE[ n ] || BASE[ 5 ];
	const entries = [];

	for ( const name in base ) {

		let w = base[ name ] * ( off.brain.style.plays[ name ] !== undefined ? off.brain.style.plays[ name ] : 1 );
		const learned = off.values[ name ];
		if ( learned && learned.n > 2 ) w *= clamp( 0.4 + learned.mean * 0.65, 0.35, 1.8 );

		if ( name === 'isolation' ) w *= 0.4 + 2.2 * clamp01( Math.max( ...off.brain.players.map( p => advantage( off, p ).outside ) ) ) * off.brain.iq;
		if ( name === 'post' ) w *= 0.3 + 2.4 * clamp01( Math.max( ...off.brain.players.map( p => advantage( off, p ).inside ) ) ) * off.brain.iq;
		if ( name === 'pickroll' ) w *= 0.6 + 0.8 * holder.skill.handling;
		if ( name === off.lastPlay ) w *= 0.6;
		entries.push( [ name, w ] );

	}

	return entries.length ? off.match.rng.weighted( entries ) : null;

}
