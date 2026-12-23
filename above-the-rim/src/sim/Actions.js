import { angleDiff, clamp, clamp01, lerp, smooth } from '../core/math.js';
import { COURT, DT, RIM, hoopDistance, isThree } from './constants.js';
import { SHOT_KINDS, dunkClearance, measureContest, planRelease, riseTime, selectShot, shotSkill, shotStyle, timingSpread } from './ShotModel.js';
import { MOVES, dribbleStyle } from './Moves.js';
import { solveTimed } from './BallPhysics.js';
import { SQUEAK } from './Player.js';

// Starts and advances everything a player can do. Humans and AI both arrive here
// through the same intent, so nobody gets special abilities.



function hoopX( match, p ) {

	return match.attackSide( p.team ) * COURT.hoopX;

}

function faceHoop( match, p, rate = 16 ) {

	p.faceTowards( hoopX( match, p ), 0, rate );

}

// ---------------------------------------------------------------- shooting

export function startShot( match, p, forcedKind = null ) {

	const side = match.attackSide( p.team );
	const kind = forcedKind || selectShot( p, side, { freethrow: match.rules.isFreeThrow( p ) } );
	const spec = SHOT_KINDS[ kind ], style = shotStyle( p );
	const jumperish = kind === 'jumper' || kind === 'fade' || kind === 'stepback' || kind === 'freethrow';
	const ideal = spec.ideal * ( jumperish ? style.speed : 1 );
	const wasDribbling = match.ball.dribbling;

	const a = p.setAction( 'shot', ideal + 0.42, {
		kind, side, ideal, jumperish, wasDribbling,
		released: false, jumped: false, gatherSpeed: p.speed,
		jumpAt: ideal - 0.25, height: 0.3, finishSide: 1,
		fromX: p.x, fromZ: p.z, vx: 0, vz: 0, hang: 0, contest: 0, autoAt: 0, fouledBy: null
	} );

	match.ball.dribbling = false;
	match.ball.blend( 0 );
	p.stance = false;

	const hx = side * COURT.hoopX;
	const dx = hx - p.x, dz = - p.z;
	const d = Math.hypot( dx, dz ) || 1e-3;

	if ( kind === 'layup' || kind === 'dunk' ) {

		// Plan the run-up so the flight ends beside the ring. A layup needs an arm's length
		// more room: released any closer, the ball would come up into the rim from below.
		const room = kind === 'dunk' ? 0.62 : 1.04;
		let tx = hx - dx / d * room, tz = - dz / d * room;
		if ( side * tx > COURT.hoopX + 0.1 ) {

			tx = hx + side * 0.05;
			tz = Math.sign( p.z || 1 ) * room;

		}

		a.jumpAt = 0.2;

		if ( kind === 'dunk' ) {

			tx = hx - dx / d * 0.5;
			tz = - dz / d * 0.5;
			a.height = Math.max( 0.22, dunkClearance( p ) + 0.04 );
			a.ideal = a.jumpAt + riseTime( a.height );
			a.duration = a.ideal + 0.55;

		} else {

			a.height = Math.min( p.body.jump * 0.85, 0.62 );
			a.ideal = Math.min( spec.ideal, a.jumpAt + riseTime( a.height ) + 0.04 );
			a.duration = a.ideal + 0.45;

		}

		const need = Math.hypot( tx - p.x, tz - p.z );
		const cap = Math.max( 3.4, Math.min( 7.4, p.speed * 1.12 + 0.6 ) );
		const v = Math.min( cap, need / a.ideal );
		a.vx = need > 0.02 ? ( tx - p.x ) / need * v : 0;
		a.vz = need > 0.02 ? ( tz - p.z ) / need * v : 0;
		// Finish with the ball on the far side of the approach when crossing the rim.
		a.finishSide = Math.abs( p.z ) < 0.6 ? 1 : 0.6;

	} else if ( kind === 'fade' ) {

		a.height = Math.min( spec.jump, p.body.jump );
		a.vx = - dx / d * spec.drift;
		a.vz = - dz / d * spec.drift;

	} else {

		a.height = Math.min( spec.jump * ( jumperish ? style.height : 1 ), p.body.jump );
		if ( kind === 'floater' ) {

			a.jumpAt = 0.14;
			a.vx = p.vx * 0.55;
			a.vz = p.vz * 0.55;

		}

	}

	if ( p.intent.autoRelease ) {

		// Composure is part of difficulty: a rookie opponent rushes or holds the release more often.
		const brain = match.brains && match.brains[ p.team ], calm = p.controlled || ! brain ? 1 : 0.7 + 2.77 * Math.pow( 1 - brain.iq, 2.62 );
		a.autoAt = a.ideal + match.rng.gauss() * timingSpread( shotSkill( p, kind ) ) * ( kind === 'layup' ? 1.2 : 1 ) * calm;
		a.autoAt = clamp( a.autoAt, 0.2, a.ideal + 0.2 );

	}

	match.emit( 'gather', { player: p, kind, ideal: a.ideal } );

}

function updateShot( match, p, a ) {

	const airborne = a.jumped && ! p.grounded;

	if ( ! a.jumped ) {

		if ( a.kind === 'layup' || a.kind === 'dunk' ) {

			p.vx = lerp( p.vx, a.vx, 0.2 );
			p.vz = lerp( p.vz, a.vz, 0.2 );

		} else if ( a.kind === 'floater' ) {

			p.brake( 2 );

		} else {

			p.brake( a.kind === 'freethrow' ? 20 : 9 );

		}

		if ( a.kind === 'hook' ) {

			// Shoulder to the rim, ball on the far side.
			const yaw = Math.atan2( hoopX( match, p ) - p.x, - p.z ) + p.strongHand * 1.15;
			p.turnTo( yaw, 9 );

		} else {

			faceHoop( match, p );

		}

		if ( a.t >= a.jumpAt && a.kind !== 'freethrow' ) {

			a.jumped = true;
			a.fromX = p.x;
			a.fromZ = p.z;

			if ( a.kind === 'fade' || a.kind === 'layup' || a.kind === 'dunk' ) {

				p.vx = a.vx;
				p.vz = a.vz;

			}

			p.leap( a.height );
			match.emit( 'jump', { player: p } );

		}

	} else if ( airborne && a.kind !== 'hook' ) {

		faceHoop( match, p, 10 );

	}

	if ( a.hang > 0 ) {

		a.hang -= DT;
		p.vx *= 0.8;
		p.vz *= 0.8;
		p.vy = 0;

	}

	if ( a.released || match.ball.holder !== p ) {

		if ( p.grounded && a.t > a.ideal + 0.12 && a.jumped ) p.brake( 8 );
		if ( a.t >= a.duration && p.grounded ) endAction( p, 0.08 );
		return;

	}

	if ( a.kind === 'dunk' ) {

		if ( a.t >= a.ideal ) finishDunk( match, p, a );
		return;

	}

	if ( a.kind === 'layup' && a.t > a.ideal - 0.03 ) {

		// Reaching for the finish: the body checks its run instead of carrying the ball under the rim.
		p.vx *= 0.86;
		p.vz *= 0.86;

	}

	const it = p.intent;

	if ( it.autoRelease ) {

		if ( a.t >= a.autoAt ) releaseShot( match, p, a );
		return;

	}

	if ( ! it.shoot ) {

		if ( a.jumperish && a.kind !== 'freethrow' && a.t < 0.17 ) {

			startPump( match, p, a );
			return;

		}

		if ( a.t > 0.2 ) {

			releaseShot( match, p, a );
			return;

		}

	}

	if ( a.t >= a.ideal + 0.24 ) releaseShot( match, p, a );

}

function shotRecord( match, p, a ) {

	const three = a.kind !== 'freethrow' && isThree( a.side, a.fromX, a.fromZ );
	const pass = match.lastPass;
	const assisted = pass && pass.to === p && match.time - pass.time < 3.2 && a.kind !== 'freethrow';

	return {
		shooter: p, kind: a.kind, side: a.side, t: 0, three,
		value: a.kind === 'freethrow' ? 1 : three ? match.config.points.three : match.config.points.two,
		x: a.fromX, z: a.fromZ, distance: hoopDistance( a.side, a.fromX, a.fromZ ),
		timing: a.t - a.ideal, perfect: false, window: 0.04, power: 1, chance: 0,
		contest: a.contest, defender: null, assist: assisted ? pass.from : null,
		touchedRim: false, touchedBoard: false, made: false, done: false,
		fouledBy: a.fouledBy, buzzer: false, money: false, swish: true
	};

}

function releaseShot( match, p, a ) {

	const ball = match.ball;
	const contest = a.kind === 'freethrow' ? { value: 0, defender: null } : measureContest( p, match.players, a.side, ball.body.y );
	const plan = planRelease( {
		player: p, kind: a.kind, from: ball.body, side: a.side, timing: a.t - a.ideal,
		contest: contest.value, speed: a.kind === 'floater' ? a.gatherSpeed * 0.35 : a.gatherSpeed,
		leniency: p.controlled ? match.config.leniency : 1, rng: match.rng
	} );

	a.released = true;
	a.contest = contest.value;
	const shot = shotRecord( match, p, a );
	shot.perfect = plan.perfect;
	shot.window = plan.window;
	shot.power = plan.power;
	shot.chance = plan.chance;
	shot.contest = contest.value;
	shot.defender = contest.defender;
	if ( contest.defender && contest.value > 0.3 ) contest.defender.stats.contests ++;
	if ( plan.perfect && p.controlled ) p.stats.perfect ++;

	Object.assign( ball.body, plan.launch );
	match.launchShot( shot );

}

function finishDunk( match, p, a ) {

	const body = match.ball.body;
	const contest = measureContest( p, match.players, a.side, RIM.y );
	const skill = shotSkill( p, 'dunk' );
	const near = hoopDistance( a.side, p.x, p.z );
	let miss = 0.015 + contest.value * lerp( 0.5, 0.2, skill );
	if ( near > 1.15 ) miss += ( near - 1.15 ) * 1.4;

	a.released = true;
	const shot = shotRecord( match, p, a );
	shot.timing = 0;
	shot.contest = contest.value;
	shot.defender = contest.defender;
	shot.chance = 1 - clamp01( miss );
	const hx = a.side * COURT.hoopX;
	const dx = hx - p.x, dz = - p.z, d = Math.hypot( dx, dz ) || 1;

	if ( ! match.rng.chance( miss ) ) {

		body.x = hx;
		body.z = 0;
		body.y = RIM.y + 0.1;
		body.vx = dx / d * 0.3;
		body.vz = dz / d * 0.3;
		body.vy = - 6.2;
		shot.dunked = true;
		if ( near < 0.95 ) a.hang = lerp( 0.12, 0.34, match.rng.next() );
		match.emit( 'rimHang', { player: p, side: a.side } );

	} else {

		// Too strong: the ball catches the back iron.
		body.x = hx + dx / d * 0.14;
		body.z = dz / d * 0.14;
		body.y = RIM.y + 0.24;
		body.vx = dx / d * 2.4;
		body.vz = dz / d * 2.4;
		body.vy = - 4.4;

	}

	body.wx = body.wy = body.wz = 0;
	match.launchShot( shot );

}

function startPump( match, p, shotAction ) {

	p.usedDribble = p.usedDribble || shotAction.wasDribbling;
	p.setAction( 'pump', 0.42, {} );
	match.emit( 'pump', { player: p } );

}

// ---------------------------------------------------------------- passing

/** Chooses the teammate that best matches where the passer is aiming. */
export function choosePassTarget( match, p ) {

	const it = p.intent;
	if ( it.passTarget >= 0 ) {

		const q = match.players[ it.passTarget ];
		if ( q && q.team === p.team && q !== p ) return q;

	}

	let ax = it.mx, az = it.mz;
	if ( Math.hypot( ax, az ) < 0.25 ) {

		ax = Math.sin( p.yaw );
		az = Math.cos( p.yaw );

	}

	const len = Math.hypot( ax, az ) || 1;
	let best = null, bestScore = - Infinity;

	for ( const q of match.players ) {

		if ( q.team !== p.team || q === p || q.outOfGame ) continue;
		const dx = q.x - p.x, dz = q.z - p.z;
		const d = Math.hypot( dx, dz ) || 1;
		const align = ( dx * ax + dz * az ) / ( d * len );
		const score = align * 2.2 - d * 0.045 + match.openness( q ) * 0.35;
		if ( score > bestScore ) {

			best = q;
			bestScore = score;

		}

	}

	return best;

}

export function startPass( match, p, target, style = null ) {

	const d = Math.hypot( target.x - p.x, target.z - p.z );

	if ( ! style ) style = pickPassStyle( match, p, target, d );

	const yawTo = Math.atan2( target.x - p.x, target.z - p.z );
	const lean = clamp( angleDiff( p.yaw, yawTo ), - 1, 1 );
	p.setAction( 'pass', 0.36, { target, style, releaseAt: style === 'lob' ? 0.2 : 0.13, released: false, lean, d } );
	match.ball.blend( 0 );
	match.ball.dribbling = false;

}

function pickPassStyle( match, p, target, d ) {

	// Look for a defender standing in the lane and go over or under him.
	let block = 0, near = 9;

	for ( const q of match.players ) {

		if ( q.team === p.team || q.outOfGame ) continue;
		const lane = match.laneDistance( q, p, target );
		if ( lane.t > 0.08 && lane.t < 0.92 && lane.d < 0.9 ) block = Math.max( block, 1 - lane.d / 0.9 );
		near = Math.min( near, Math.hypot( q.x - p.x, q.z - p.z ) );

	}

	if ( block > 0.25 && d > 5.5 ) return 'lob';
	if ( block > 0.15 && d < 7 && d > 2 ) return 'bounce';
	if ( d > 12 ) return 'lob';
	return near < 1.1 && d < 6 ? 'bounce' : 'chest';

}

function releasePass( match, p, a ) {

	const body = match.ball.body, q = a.target, skill = p.skill.passing;
	const pace = lerp( 9.5, 14.5, skill );
	let time, tx = q.x, tz = q.z;

	// Lead the receiver: iterate because the flight time depends on the lead.
	for ( let i = 0; i < 3; i ++ ) {

		const d = Math.hypot( tx - body.x, tz - body.z );
		time = a.style === 'lob' ? 0.5 + d * 0.062 : a.style === 'bounce' ? d / ( pace * 0.72 ) : d / pace;
		time = Math.max( time, 0.12 );
		const lead = Math.min( time, 0.9 ) * 0.86;
		tx = q.x + q.vx * lead;
		tz = q.z + q.vz * lead;

	}

	const limitX = COURT.halfLength - 0.35, limitZ = COURT.halfWidth - 0.35;
	tx = clamp( tx, - limitX, limitX );
	tz = clamp( tz, - limitZ, limitZ );

	// Accuracy falls with distance, poor vision and a defender in the passer's face.
	const pressure = 1 - match.openness( p );
	const d = Math.hypot( tx - body.x, tz - body.z );
	const error = lerp( 0.055, 0.012, skill ) * ( 1 + pressure * 0.9 ) * d;
	tx += match.rng.gauss() * error;
	tz += match.rng.gauss() * error;

	let launch;

	if ( a.style === 'bounce' ) {

		const f = 0.6;
		launch = solveTimed( body, { x: lerp( body.x, tx, f ), y: 0.12, z: lerp( body.z, tz, f ) }, time * f );

	} else {

		const y = a.style === 'lob' ? q.body.reach * 0.86 : q.profile.height * 0.68;
		launch = solveTimed( body, { x: tx, y, z: tz }, time );

	}

	Object.assign( body, launch );
	// Chest passes carry backspin.
	body.wx = - launch.vz * 1.1;
	body.wy = 0;
	body.wz = launch.vx * 1.1;
	a.released = true;
	p.stats.passes ++;
	match.launchPass( p, q, { x: tx, z: tz }, time, a.style );

}

// ---------------------------------------------------------------- dribbling

export function startMove( match, p, name, dir = 0 ) {

	const spec = MOVES[ name ];
	const ball = match.ball;
	if ( ! spec || ball.holder !== p || p.usedDribble || p.stamina < 0.02 ) return false;

	const fromHand = p.hand;
	// Moves travel away from the ball: the ball crosses the body with the player.
	const travel = dir !== 0 && ! spec.switchHand ? dir : - fromHand;
	const style = dribbleStyle( p );
	const chained = p.comboTimer > 0 ? p.combo : 0;

	p.setAction( 'move', spec.duration / style.tempo * lerp( 1.12, 0.94, p.skill.handling ), {
		move: name, fromHand, travel, startYaw: p.yaw, startSpeed: p.speed,
		forwardX: Math.sin( p.yaw ), forwardZ: Math.cos( p.yaw ), bounced: false, switched: false
	} );
	p.combo = chained + 1;
	p.comboTimer = 0.9;
	p.lastMove = name;
	p.stamina = Math.max( 0, p.stamina - spec.cost * ( 1 + 0.25 * chained ) );
	p.stance = false;
	ball.dribbling = true;
	ball.blend( 0 );
	match.emit( 'move', { player: p, move: name, chain: p.combo } );
	match.noteMove( p, name, travel );
	return true;

}

function updateMove( match, p, a ) {

	const spec = MOVES[ a.move ];
	const t = clamp01( a.t / a.duration );
	const style = dribbleStyle( p );
	const skill = lerp( 0.72, 1.08, p.skill.handling ) * lerp( 0.75, 1, clamp01( p.stamina * 3 ) );
	const it = p.intent;

	if ( a.move === 'hesitation' ) {

		// Rise up and stall, then explode.
		if ( a.t < spec.stall ) {

			p.brake( 5.5 );

		} else {

			p.boost = Math.max( p.boost, 0.05 );
			p.boostPower = spec.burst;
			p.locomote( true, null );

		}

	} else {

		const lx = Math.cos( a.startYaw ), lz = - Math.sin( a.startYaw );
		const envelope = Math.sin( Math.PI * clamp01( t * 1.05 ) );
		const keep = a.move === 'crossover' || a.move === 'between' ? 0.6 : 0.8;
		const fwd = Math.max( spec.forward * skill, a.startSpeed * keep * ( spec.forward > 0 ? 1 : 0 ) );
		const side = spec.side * skill * envelope * a.travel * ( style.wide || 1 );
		let vx = a.forwardX * fwd + lx * side, vz = a.forwardZ * fwd + lz * side;

		if ( a.move === 'stepback' ) {

			const push = - 4.6 * skill * Math.sin( Math.PI * clamp01( t * 1.15 ) );
			const hx = hoopX( match, p ) - p.x, hz = - p.z, d = Math.hypot( hx, hz ) || 1;
			vx = hx / d * push;
			vz = hz / d * push;

		} else {

			vx += it.mx * 0.7;
			vz += it.mz * 0.7;

		}

		const k = 0.2;
		p.vx = lerp( p.vx, vx, k );
		p.vz = lerp( p.vz, vz, k );

	}

	if ( spec.spin ) p.yaw = a.startYaw + a.travel * Math.PI * 2 * smooth( t );
	else if ( a.move === 'stepback' ) faceHoop( match, p, 12 );

	if ( ! a.bounced && t >= 0.48 ) {

		a.bounced = true;
		match.emit( 'dribble', { player: p, speed: 5, x: p.x, z: p.z } );
		match.testAnkles( p, a );

	}

	if ( ! a.switched && t >= 0.72 ) {

		a.switched = true;
		if ( spec.switchHand ) p.hand = - a.fromHand;

	}

	if ( t >= 1 ) {

		const clean = 1 + 0.18 * Math.min( 3, p.combo - 1 ) * ( style.combo || 1 );
		p.boost = 0.55;
		p.boostPower = spec.burst * skill * clean * ( a.move === 'hesitation' ? style.hesi || 1 : 1 );
		p.comboTimer = 0.38;
		match.ball.phase = 0.96;
		endAction( p, 0 );

	}

}

// ---------------------------------------------------------------- defense and rebounding

export function startSteal( match, p ) {

	const body = match.ball.body;
	const dx = body.x - p.x, dz = body.z - p.z;
	const side = Math.sign( angleDiff( p.yaw, Math.atan2( dx, dz ) ) ) || 1;
	p.setAction( 'steal', 0.34, { side, height: clamp( body.y, 0.35, p.body.reach * 0.75 ), resolved: false } );
	p.cooldown.steal = 0.75;
	p.stamina = Math.max( 0, p.stamina - 0.02 );
	match.emit( 'reach', { player: p } );

}

export function startJump( match, p, type ) {

	p.setAction( type, 0.62, { jumped: false, hit: false, power: type === 'block' ? 1 : 0.95 } );
	p.cooldown.block = 0.55;

}

function updateJump( match, p, a ) {

	if ( ! a.jumped ) {

		p.brake( 3 );

		if ( a.t >= 0.07 ) {

			a.jumped = true;
			p.leap( p.body.jump * a.power );
			match.emit( 'jump', { player: p } );

		}

	} else if ( p.grounded && a.t > 0.2 ) {

		p.slow = Math.max( p.slow, 0.14 );
		endAction( p, 0 );
		match.emit( 'land', { player: p } );

	}

	const b = match.ball.body;
	p.faceTowards( b.x, b.z, 6 );

}

export function startScreen( match, p ) {

	p.setAction( 'screen', 2.6, { hit: false, by: null } );
	p.cooldown.screen = 0.6;

}

export function stumble( match, p, severity ) {

	if ( p.action && p.action.type === 'shot' && ! p.grounded ) return;
	p.setAction( 'stumble', lerp( 0.35, 0.95, severity ), { severity } );

}

export function endAction( p, slow ) {

	p.action = null;
	if ( slow ) p.slow = Math.max( p.slow, slow );

}

// ---------------------------------------------------------------- main update

const PRESS = [ 'shoot', 'pass', 'jump', 'block', 'steal', 'screen' ];

export function updatePlayer( match, p ) {

	const it = p.intent, prev = p.prevIntent, ball = match.ball;
	const hasBall = ball.holder === p;
	const press = {};

	for ( const k of PRESS ) {

		press[ k ] = it[ k ] && ! prev[ k ];
		prev[ k ] = it[ k ];

	}

	p.tickTimers( hasBall );
	p.stance = it.stance && p.grounded && ! p.action && p.slow <= 0;

	const offense = match.offense === p.team;
	const faceTarget = hasBall ? { x: hoopX( match, p ), z: 0 } : ball.body;

	if ( p.action ) {

		p.action.t += DT;
		updateAction( match, p, p.action, faceTarget );

	} else {

		if ( hasBall && match.rules.allowsBall( p ) ) {

			if ( press.shoot ) startShot( match, p );
			else if ( press.pass ) {

				const target = choosePassTarget( match, p );
				if ( target ) startPass( match, p, target, it.passStyle );

			} else if ( it.move && p.cooldown.move <= 0 ) startMove( match, p, it.move, it.moveDir );
			else if ( press.screen ) match.requestScreen( p );

		} else if ( ! hasBall ) {

			if ( press.block && p.cooldown.block <= 0 && p.grounded ) startJump( match, p, 'block' );
			else if ( press.jump && p.cooldown.block <= 0 && p.grounded ) startJump( match, p, 'jump' );
			else if ( press.steal && p.cooldown.steal <= 0 && ! offense ) startSteal( match, p );
			else if ( press.screen && offense && p.cooldown.screen <= 0 ) startScreen( match, p );
			else if ( press.pass && offense ) match.callForBall( p );

		}

		it.move = null;

		if ( ! p.action ) {

			// A player who picked up the dribble may only pivot.
			if ( hasBall && p.usedDribble && ! ball.dribbling ) {

				p.brake( 14 );
				if ( Math.hypot( it.mx, it.mz ) > 0.3 ) p.turnTo( Math.atan2( it.mx, it.mz ), 6 );
				else p.faceTowards( faceTarget.x, faceTarget.z, 5 );

			} else {

				p.locomote( hasBall, faceTarget );

			}

		}

	}

	if ( p.squeak === SQUEAK ) match.emit( 'squeak', { player: p, x: p.x, z: p.z } );
	if ( p.integrate() && ! p.action ) match.emit( 'land', { player: p } );

}

function updateAction( match, p, a, faceTarget ) {

	switch ( a.type ) {

		case 'shot':
			updateShot( match, p, a );
			break;

		case 'pump':
			p.brake( 10 );
			faceHoop( match, p );
			if ( a.t >= a.duration ) endAction( p, 0 );
			break;

		case 'pass':
			p.brake( 2.2 );
			p.faceTowards( a.target.x, a.target.z, 13 );
			if ( ! a.released && match.ball.holder === p && a.t >= a.releaseAt ) releasePass( match, p, a );
			if ( a.t >= a.duration ) endAction( p, 0 );
			break;

		case 'move':
			if ( match.ball.holder !== p ) endAction( p, 0.1 );
			else updateMove( match, p, a );
			break;

		case 'steal':
			p.locomote( false, faceTarget );
			p.vx *= 0.97;
			p.vz *= 0.97;
			if ( a.t >= 0.09 && a.t <= 0.24 && ! a.resolved ) match.trySteal( p, a );
			if ( a.t >= a.duration ) endAction( p, a.success ? 0 : 0.3 );
			break;

		case 'block':
		case 'jump':
			updateJump( match, p, a );
			break;

		case 'secure':
			if ( p.grounded ) p.locomote( true, faceTarget );
			if ( a.t >= a.duration ) endAction( p, 0 );
			break;

		case 'screen':
			p.brake( 14 );
			p.faceTowards( faceTarget.x, faceTarget.z, 4 );
			if ( a.t >= a.duration || Math.hypot( p.intent.mx, p.intent.mz ) > 0.5 && a.t > 0.5 && ! p.intent.screen ) endAction( p, 0 );
			break;

		case 'stumble':
			p.brake( 3.5 );
			if ( a.t >= a.duration ) endAction( p, 0.2 );
			break;

		case 'celebrate':
			p.brake( 6 );
			if ( a.t >= a.duration ) endAction( p, 0 );
			break;

		default:
			if ( a.t >= a.duration ) endAction( p, 0 );

	}

}

