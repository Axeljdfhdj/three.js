import { clamp, clamp01, lerp, smoothstep } from '../core/math.js';
import { COURT, GRAVITY, RIM, hoopDistance, hoopPosition, isThree } from './constants.js';
import { solveBank, solveLaunch } from './BallPhysics.js';
import { smoothTired } from './Player.js';

// A shot is never decided by a dice roll. Skill, timing, pressure and movement
// only set the size of the aiming error. The ball is then launched and the rim,
// glass and net decide what happens.

export const SHOT_KINDS = {
	jumper: { label: 'Jump shot', ideal: 0.56, jump: 0.36, angle: 51, spin: 16, window: 1, spread: 1, contest: 1 },
	fade: { label: 'Fadeaway', ideal: 0.58, jump: 0.38, angle: 53, spin: 15, window: 0.86, spread: 1.24, contest: 0.55, drift: 2.1 },
	stepback: { label: 'Step-back', ideal: 0.56, jump: 0.34, angle: 51, spin: 15, window: 0.9, spread: 1.14, contest: 0.9 },
	floater: { label: 'Floater', ideal: 0.4, jump: 0.42, angle: 60, spin: 8, window: 1, spread: 0.95, contest: 0.55 },
	hook: { label: 'Hook shot', ideal: 0.48, jump: 0.34, angle: 57, spin: 10, window: 1, spread: 0.92, contest: 0.42 },
	layup: { label: 'Layup', ideal: 0.5, jump: 0.62, angle: 64, spin: 5, window: 1.5, spread: 1, contest: 0.55 },
	dunk: { label: 'Dunk', ideal: 0.5, jump: 0.8, angle: 0, spin: 0, window: 9, spread: 1, contest: 1 },
	freethrow: { label: 'Free throw', ideal: 0.78, jump: 0.05, angle: 52, spin: 17, window: 1.05, spread: 0.85, contest: 0 }
};

/** Release styles a player can choose. Each trades release speed against stability. */
export const SHOT_STYLES = {
	classic: { label: 'Classic', note: 'Balanced set point and timing', speed: 1, window: 1, angle: 0, height: 1 },
	quick: { label: 'Quick trigger', note: 'Fast release, tighter window', speed: 0.84, window: 0.86, angle: - 1.5, height: 0.97 },
	higharc: { label: 'High arc', note: 'Slow and tall, hard to contest', speed: 1.1, window: 0.98, angle: 5, height: 1.04 },
	setshot: { label: 'Set shot', note: 'Low jump, widest window', speed: 1.06, window: 1.14, angle: 0, height: 0.93 },
	leaner: { label: 'Leaner', note: 'Strong off the dribble', speed: 0.94, window: 0.96, angle: 1, height: 1, move: 0.6 },
	slingshot: { label: 'Slingshot', note: 'Side release from deep', speed: 0.92, window: 0.93, angle: - 2.5, height: 0.95, deep: 0.88 }
};

export function shotStyle( p ) {

	return SHOT_STYLES[ p.profile.shotStyle ] || SHOT_STYLES.classic;

}

/** Best vertical clearance needed to throw one down. */
export function dunkClearance( p ) {

	return RIM.y + 0.2 - p.body.reach;

}

export function canDunk( p, running = true ) {

	const jump = p.body.jump * ( running ? 1 : 0.82 ) * lerp( 0.72, 1, smoothTired( p.stamina ) );
	return jump >= dunkClearance( p );

}

/** Picks the shot a player would naturally take for the current situation. */
export function selectShot( p, side, opts = {} ) {

	const hoop = hoopPosition( side );
	const dx = hoop.x - p.x, dz = hoop.z - p.z;
	const d = Math.hypot( dx, dz ) || 1e-3;
	const toward = ( p.vx * dx + p.vz * dz ) / d;
	const it = p.intent;
	const push = ( it.mx * dx + it.mz * dz ) / d;
	const beyondBoard = side * p.x > COURT.hoopX + 0.35;

	if ( opts.freethrow ) return 'freethrow';

	const drive = toward > 1.7 || ( push > 0.35 && toward > 0.6 );

	if ( ! beyondBoard && drive && d < 4.4 && d > 0.5 ) {

		const reachable = d < 1 + Math.max( 2.4, toward ) * 0.55;
		if ( it.sprint && reachable && canDunk( p, toward > 2 ) ) return 'dunk';
		if ( d < 3 ) return 'layup';

	}

	if ( d < 1.45 ) {

		if ( it.sprint && ! beyondBoard && canDunk( p, false ) ) return 'dunk';
		return p.stance ? 'hook' : 'layup';

	}

	if ( p.stance && d < 5.2 ) return 'hook';
	if ( p.lastMove === 'stepback' && p.comboTimer > 0 ) return 'stepback';
	if ( push < - 0.35 && d < 8.2 ) return 'fade';
	if ( drive && d < 5.6 ) return 'floater';
	return 'jumper';

}

export function shotSkill( p, kind ) {

	const s = p.skill;
	switch ( kind ) {

		case 'layup': return s.finishing;
		case 'dunk': return 0.55 * s.finishing + 0.45 * s.vertical;
		case 'floater': return 0.45 * s.shooting + 0.55 * s.finishing;
		case 'hook': return 0.3 * s.shooting + 0.55 * s.finishing + 0.15 * s.strength;
		default: return s.shooting;

	}

}

/** Defensive pressure on a shooter: 0 is wide open, 1 is smothered. */
export function measureContest( shooter, defenders, side, releaseHeight ) {

	const hx = side * COURT.hoopX - shooter.x, hz = - shooter.z;
	const hd = Math.hypot( hx, hz ) || 1;
	let first = 0, second = 0, who = null;

	for ( const q of defenders ) {

		if ( q.team === shooter.team || q.outOfGame ) continue;
		const dx = q.x - shooter.x, dz = q.z - shooter.z;
		const d = Math.hypot( dx, dz );
		if ( d > 2.6 ) continue;

		const front = d > 0.05 ? ( dx * hx + dz * hz ) / ( d * hd ) : 1;
		const facing = d > 0.05 ? - ( Math.sin( q.yaw ) * dx + Math.cos( q.yaw ) * dz ) / d : 1;
		const a = q.action;
		const up = a && ( a.type === 'block' || a.type === 'jump' );
		const handTop = q.y + q.body.reach * ( up ? 1 : facing > 0 ? 0.92 : 0.7 );
		// A shorter defender still bothers the shot, a longer one smothers it.
		const height = clamp( 0.7 + ( handTop - releaseHeight ) * 0.62, 0.22, 1 );
		let c = ( 1 - smoothstep( 0.6, 2.2, d ) ) * lerp( 0.35, 1, clamp01( front * 0.5 + 0.5 ) );
		c *= height * lerp( 0.7, 1.12, q.skill.defense ) * ( facing > 0 ? 1 : 0.6 );
		if ( a && ( a.type === 'stumble' || a.type === 'steal' ) ) c *= 0.45;

		if ( c > first ) {

			second = first;
			first = c;
			who = q;

		} else if ( c > second ) second = c;

	}

	return { value: clamp01( first + second * 0.35 ), defender: who };

}

/** One-sigma landing error in metres for a shot with ordinary timing. */
export function shotSpread( p, kind, distance, contest, speed ) {

	const spec = SHOT_KINDS[ kind ], style = shotStyle( p );
	const a = shotSkill( p, kind );
	let sigma;

	if ( kind === 'layup' ) {

		sigma = lerp( 0.15, 0.06, a ) * ( 0.8 + 0.3 * Math.max( 0, distance - 0.8 ) );

	} else if ( kind === 'freethrow' ) {

		sigma = lerp( 0.25, 0.115, a );

	} else {

		sigma = lerp( 0.24, 0.112, Math.pow( a, 0.9 ) ) * ( 0.4 + 0.135 * distance );
		if ( distance > 7.4 ) sigma += ( distance - 7.4 ) * 0.055 * ( 1.35 - a ) * ( style.deep || 1 );

	}

	sigma *= spec.spread;
	sigma += contest * spec.contest * lerp( 0.145, 0.085, a );
	sigma += Math.max( 0, speed - 0.8 ) * ( kind === 'layup' ? 0.002 : 0.014 ) * ( 1.25 - a ) * ( style.move || 1 );
	sigma *= 1 + 0.42 * Math.pow( 1 - smoothTired( p.stamina ), 1.5 ) + 0.08 * p.fatigue;
	return sigma;

}

/** Half-width of the perfect release window in seconds. */
export function perfectWindow( p, kind, distance, contest, leniency = 1 ) {

	const spec = SHOT_KINDS[ kind ], style = shotStyle( p );
	let w = lerp( 0.026, 0.05, shotSkill( p, kind ) ) * spec.window * style.window;
	w *= 1 - 0.5 * contest * spec.contest;
	w *= 1 - 0.35 * clamp01( ( distance - 6.5 ) / 4 );
	w *= lerp( 0.72, 1, smoothTired( p.stamina ) );
	return Math.max( 0.012, w * leniency );

}

/**
 * Make chance for a landing spread. The constant is a fit to simulated shots: close
 * shots drop in steeply and forgive more than long ones.
 */
export function makeChance( sigma, distance = 6 ) {

	const k = lerp( 0.066, 0.029, clamp01( ( distance - 1 ) / 5.5 ) );
	return 1 - Math.exp( - k / ( 2 * sigma * sigma ) );

}

/** Timing error of an unassisted shooter, one sigma in seconds. */
export function timingSpread( skill ) {

	return lerp( 0.125, 0.068, skill );

}

/** What a player believes their chance is, before random timing. */
export function estimateMake( p, kind, side, x, z, contest, speed ) {

	const d = hoopDistance( side, x, z );
	if ( kind === 'dunk' ) return clamp( 0.97 - contest * lerp( 0.6, 0.3, shotSkill( p, kind ) ), 0.05, 0.97 );

	// Weigh clean releases against slightly mistimed ones.
	const sigma = shotSpread( p, kind, d, contest, speed );
	const window = perfectWindow( p, kind, d, contest );
	const spread = timingSpread( shotSkill( p, kind ) );
	const clean = Math.min( 0.95, window / spread * 0.76 );
	const bias = spread * ( kind === 'layup' ? 0.5 : 0.9 );
	return clean * makeChance( sigma * lerp( 0.36, 0.8, contest * SHOT_KINDS[ kind ].contest ), d ) + ( 1 - clean ) * makeChance( Math.hypot( sigma, bias ), d );

}

/**
 * Computes the launch for a release.
 *
 * @param {Object} o
 * @param {Object} o.player
 * @param {string} o.kind
 * @param {Object} o.from - Ball position at release.
 * @param {number} o.side - Which hoop.
 * @param {number} o.timing - Seconds early ( - ) or late ( + ).
 * @param {number} o.contest
 * @param {number} o.speed - Ground speed at the gather.
 * @param {number} o.leniency
 * @param {Object} o.rng
 * @return {Object}
 */
export function planRelease( o ) {

	const p = o.player, spec = SHOT_KINDS[ o.kind ], style = shotStyle( p );
	const hoop = hoopPosition( o.side );
	const distance = Math.hypot( hoop.x - o.from.x, hoop.z - o.from.z );
	const window = perfectWindow( p, o.kind, distance, o.contest, o.leniency );
	const off = Math.abs( o.timing ) - window;
	const perfect = off <= 0;
	const sigma = shotSpread( p, o.kind, distance, o.contest, o.speed );
	// A perfect release nearly removes the error, but a hand in the face still costs.
	const spread = sigma * ( perfect ? lerp( 0.36, 0.8, o.contest * spec.contest ) : 1 );

	// Early releases carry too little power and come up short; late ones run long.
	const bias = perfect ? 0 : Math.sign( o.timing ) * Math.min( 0.75, off * ( o.kind === 'layup' ? 0.9 : 1.75 ) );
	const along = bias + o.rng.gauss() * spread * 0.92;
	const across = o.rng.gauss() * spread * 0.62;

	const inv = 1 / Math.max( 0.05, distance );
	const dirX = ( hoop.x - o.from.x ) * inv, dirZ = ( hoop.z - o.from.z ) * inv;
	const angle = ( spec.angle + style.angle * ( o.kind === 'jumper' || o.kind === 'freethrow' ? 1 : 0 ) + clamp( 4.5 - distance, 0, 3 ) * 2.2 ) * Math.PI / 180;

	let launch = null, bank = false;

	if ( o.kind === 'layup' || o.kind === 'hook' ) {

		// Use the glass from the wings, where the angle is friendly.
		const lateral = Math.abs( o.from.z ), depth = o.side * ( hoop.x - o.from.x );
		if ( lateral > 0.35 && lateral < 2.4 && depth > - 0.1 && depth < 2.6 ) {

			launch = solveBank( o.from, o.side, angle, 0 );

			if ( launch ) {

				bank = true;
				const k = 1 + along * 0.32;
				const yaw = across * 0.42;
				const vx = launch.vx * k, vz = launch.vz * k;
				launch.vx = vx * Math.cos( yaw ) - vz * Math.sin( yaw );
				launch.vz = vx * Math.sin( yaw ) + vz * Math.cos( yaw );
				launch.vy *= 1 + along * 0.1;

			}

		}

	}

	if ( launch === null ) {

		const target = {
			x: hoop.x + dirX * along - dirZ * across,
			y: hoop.y,
			z: hoop.z + dirZ * along + dirX * across
		};
		launch = solveLaunch( o.from, target, angle, spec.spin );

	}

	return { launch, perfect, window, sigma, along, across, distance, bank, power: 1 + bias / Math.max( 2, distance ), chance: makeChance( Math.hypot( spread, bias ), distance ) };

}

/** Shot points for the mode's scoring rules. */
export function shotValue( side, x, z, points ) {

	return isThree( side, x, z ) ? points.three : points.two;

}

/** Seconds from take-off to the top of a jump of the given height. */
export function riseTime( height ) {

	return Math.sqrt( 2 * height / GRAVITY );

}
