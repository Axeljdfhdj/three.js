import { lerp } from '../../core/math.js';
import { DT } from '../constants.js';

// AI players never read the present. They see other players as they were a few
// frames ago and extrapolate, so quick changes of direction genuinely fool them.

const FRAMES = 32;
const STRIDE = 7; // x, z, vx, vz, action code, action time, ball flag

const ACTION_CODES = { shot: 1, pump: 2, pass: 3, move: 4, steal: 5, block: 6, jump: 7, screen: 8, stumble: 9, secure: 10 };

export class Perception {

	constructor( match ) {

		this.match = match;
		this.frame = 0;
		this.data = new Float32Array( match.players.length * FRAMES * STRIDE );
		this.views = match.players.map( () => ( { x: 0, z: 0, vx: 0, vz: 0, action: 0, actionTime: 0, hasBall: false } ) );

	}

	record() {

		const f = this.frame ++ % FRAMES, m = this.match, d = this.data;

		for ( let i = 0; i < m.players.length; i ++ ) {

			const p = m.players[ i ];
			let o = ( i * FRAMES + f ) * STRIDE;
			d[ o ++ ] = p.x;
			d[ o ++ ] = p.z;
			d[ o ++ ] = p.vx;
			d[ o ++ ] = p.vz;
			d[ o ++ ] = p.action ? ACTION_CODES[ p.action.type ] || 0 : 0;
			d[ o ++ ] = p.action ? p.action.t : 0;
			d[ o ] = m.ball.holder === p ? 1 : 0;

		}

	}

	/** Reaction time in seconds for a player: awareness first, then defensive skill. */
	delay( p ) {

		const iq = this.match.brains[ p.team ].iq;
		return lerp( 0.38, 0.1, iq ) * lerp( 1.15, 0.85, p.skill.defense );

	}

	/**
	 * What an observer believes about another player right now.
	 *
	 * @param {Object} observer
	 * @param {Object} target
	 * @param {number} [scale] - Multiplier on reaction time, below 1 when a habit was recognized.
	 * @return {Object} A shared view object, valid until the next call for the same target.
	 */
	see( observer, target, scale = 1 ) {

		const lag = Math.min( FRAMES - 2, this.frame - 1, Math.round( this.delay( observer ) * scale / DT ) );
		const f = ( this.frame - 1 - lag + FRAMES * 4 ) % FRAMES;
		let o = ( target.index * FRAMES + f ) * STRIDE;
		const d = this.data, v = this.views[ target.index ];
		const ahead = lag * DT * 0.8;
		v.x = d[ o ++ ];
		v.z = d[ o ++ ];
		v.vx = d[ o ++ ];
		v.vz = d[ o ++ ];
		v.x += v.vx * ahead;
		v.z += v.vz * ahead;
		v.action = d[ o ++ ];
		v.actionTime = d[ o ++ ];
		v.hasBall = d[ o ] === 1;
		return v;

	}

}

export { ACTION_CODES };
