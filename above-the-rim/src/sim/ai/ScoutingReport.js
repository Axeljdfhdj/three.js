import { clamp, clamp01 } from '../../core/math.js';

// Counts what a team's players actually do, with older plays fading out. The other
// team's defenders read it to shade, sag, press up or sit on a favourite move.

const FADE = 0.93;

function blank() {

	return { rim: 0, mid: 0, three: 0, left: 0, right: 0, passes: 0, moves: {}, moveTotal: 0, pumps: 0, shots: 0 };

}

export class ScoutingReport {

	constructor() {

		this.players = new Map();

	}

	of( p ) {

		let r = this.players.get( p );
		if ( ! r ) {

			r = blank();
			this.players.set( p, r );

		}

		return r;

	}

	noteShot( p, shot ) {

		if ( shot.kind === 'freethrow' ) return;
		const r = this.of( p );
		r.rim *= FADE;
		r.mid *= FADE;
		r.three *= FADE;
		r[ shot.three ? 'three' : shot.distance < 3 ? 'rim' : 'mid' ] ++;
		r.shots ++;

	}

	noteMove( p, name, travel ) {

		const r = this.of( p );
		for ( const k in r.moves ) r.moves[ k ] *= FADE;
		r.moves[ name ] = ( r.moves[ name ] || 0 ) + 1;
		r.moveTotal ++;
		if ( name !== 'hesitation' && name !== 'stepback' ) this.noteDrive( p, travel, 0.5 );

	}

	noteDrive( p, side, weight = 1 ) {

		const r = this.of( p );
		r.left *= FADE;
		r.right *= FADE;
		r[ side > 0 ? 'left' : 'right' ] += weight;

	}

	notePass( p ) {

		this.of( p ).passes ++;

	}

	/** Positive when the player keeps going left, negative for right. Needs evidence. */
	driveBias( p ) {

		const r = this.players.get( p );
		if ( ! r ) return 0;
		const n = r.left + r.right;
		return n < 1.5 ? 0 : clamp( ( r.left - r.right ) / n, - 1, 1 ) * clamp01( n / 5 );

	}

	/** -1 = lives at the rim, +1 = lives behind the arc. */
	rangeBias( p ) {

		const r = this.players.get( p );
		if ( ! r ) return 0;
		const n = r.rim + r.mid + r.three;
		return n < 1.5 ? 0 : clamp( ( r.three - r.rim ) / n, - 1, 1 ) * clamp01( n / 5 );

	}

	/** How strongly a dribble move has become a habit ( 0 - 1 ). */
	moveHabit( p, name ) {

		const r = this.players.get( p );
		if ( ! r || r.moveTotal < 4 ) return 0;
		let n = 0;
		for ( const k in r.moves ) n += r.moves[ k ];
		return clamp01( ( ( r.moves[ name ] || 0 ) / n - 0.35 ) / 0.5 );

	}

	/** One-line read for the interface. */
	summary( p ) {

		const r = this.players.get( p );
		if ( ! r ) return null;
		const lines = [];
		const drive = this.driveBias( p ), range = this.rangeBias( p );
		if ( Math.abs( drive ) > 0.3 ) lines.push( `Shading you ${ drive > 0 ? 'left' : 'right' }: that is where you drive` );
		if ( range > 0.35 ) lines.push( 'Pressing up on your three' );
		if ( range < - 0.35 ) lines.push( 'Sagging off to protect the rim' );
		for ( const k in r.moves ) if ( this.moveHabit( p, k ) > 0.4 ) lines.push( `Sitting on your ${ k === 'behind' ? 'behind-the-back' : k }` );
		return lines;

	}

}
