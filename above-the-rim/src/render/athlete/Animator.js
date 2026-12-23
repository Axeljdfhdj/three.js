import { Matrix4, Quaternion, Vector3 } from 'three';
import { angleDiff, clamp, clamp01, dampK, lerp, smooth, smoothstep } from '../../core/math.js';
import { BALL, COURT, RIM } from '../../sim/constants.js';
import { dribbleTop } from '../../sim/HoldPose.js';
import { BONE, BONE_COUNT } from './Rig.js';

// Procedural full body animation. The simulation decides where the player and
// the ball are; this module works out what a body has to do to be there. Feet
// are planted in the world and stepped, limbs are solved with analytic IK, and
// hands are placed on the real ball.
//
// Body frame coordinates are ( side, up, forward ) in metres from the floor
// point under the player, with left positive.

const UP = new Vector3( 0, 1, 0 );
const X = new Vector3( 1, 0, 0 );
const Z = new Vector3( 0, 0, 1 );
const _a = new Vector3(), _b = new Vector3(), _c = new Vector3(), _d = new Vector3(), _e = new Vector3(), _f = new Vector3(), _n = new Vector3();
const _q = new Quaternion(), _q2 = new Quaternion(), _q3 = new Quaternion();
const _m = new Matrix4();

function basis( x, y, z, out ) {

	_m.makeBasis( x, y, z );
	return out.setFromRotationMatrix( _m );

}

/** Rotation that takes the bind axes ( dir0, normal0 ) to ( dir, normal ). */
function aim( dir, normal, bindInverse, out ) {

	_n.crossVectors( dir, normal ).normalize();
	_e.crossVectors( _n, dir ).normalize();
	return basis( dir, _e, _n, out ).multiply( bindInverse );

}

function bindInverse( dir, normal ) {

	const q = new Quaternion();
	aim( new Vector3( ...dir ), new Vector3( ...normal ), new Quaternion(), q );
	return q.invert();

}

// Arms point sideways in the T-pose with the elbow hinge vertical; legs point down.
const ARM_BIND = [ bindInverse( [ 1, 0, 0 ], [ 0, 1, 0 ] ), bindInverse( [ - 1, 0, 0 ], [ 0, - 1, 0 ] ) ];
const LEG_BIND = bindInverse( [ 0, - 1, 0 ], [ - 1, 0, 0 ] );
// Hands: fingers along the arm, palm facing the floor.
const HAND_BIND = [ bindInverse( [ 1, 0, 0 ], [ 0, - 1, 0 ] ), bindInverse( [ - 1, 0, 0 ], [ 0, - 1, 0 ] ) ];

const SIDES = [ 1, - 1 ];

class Arm {

	constructor( sign, shape ) {

		this.sign = sign;
		this.pos = new Vector3( sign * 0.3, shape.height * 0.47, 0.08 ); // wrist, body frame
		this.goal = this.pos.clone();
		this.fingers = new Vector3( 0, - 1, 0.2 );
		this.palm = new Vector3( - sign, 0, 0 );
		this.pole = new Vector3( sign * 0.35, - 0.5, - 0.8 );
		this.goalFingers = this.fingers.clone();
		this.goalPalm = this.palm.clone();
		this.goalPole = this.pole.clone();
		this.rate = 12;
		this.curl = 0.4;
		this.goalCurl = 0.4;
		this.grip = 0; // 1 = locked to the ball
		this.wantGrip = false;

	}

}

class Foot {

	constructor( sign ) {

		this.sign = sign;
		this.x = 0;
		this.y = 0;
		this.z = 0;
		this.yaw = 0;
		this.pitch = 0;
		this.planted = true;
		this.s = 0;
		this.fromX = 0;
		this.fromZ = 0;
		this.fromYaw = 0;
		this.lift = 0.08;
		this.air = new Vector3(); // offset from the hip joint while airborne
		this.ankle = new Vector3();

	}

}

export class Animator {

	/**
	 * @param {Object} player - Simulation player.
	 * @param {Object} shape - Result of proportions().
	 */
	constructor( player, shape ) {

		this.p = player;
		this.shape = shape;
		this.pose = new Float32Array( BONE_COUNT * 7 );
		this.q = Array.from( { length: BONE_COUNT }, () => new Quaternion() );
		this.w = Array.from( { length: BONE_COUNT }, () => new Vector3() );
		this.offsets = {};
		const J = shape.joints;
		const off = ( b, parent ) => this.offsets[ b ] = new Vector3( J[ b ][ 0 ] - J[ parent ][ 0 ], J[ b ][ 1 ] - J[ parent ][ 1 ], J[ b ][ 2 ] - J[ parent ][ 2 ] );
		off( BONE.spine, BONE.hips );
		off( BONE.chest, BONE.spine );
		off( BONE.neck, BONE.chest );
		off( BONE.head, BONE.neck );

		for ( const o of [ 0, 5 ] ) {

			off( BONE.clavL + o, BONE.chest );
			off( BONE.armL + o, BONE.clavL + o );
			off( BONE.fingL + o, BONE.handL + o );

		}

		for ( const o of [ 0, 4 ] ) {

			off( BONE.thighL + o, BONE.hips );
			off( BONE.toeL + o, BONE.footL + o );

		}

		this.arms = [ new Arm( 1, shape ), new Arm( - 1, shape ) ];
		this.feet = [ new Foot( 1 ), new Foot( - 1 ) ];
		this.root = { x: player.x, y: player.y, z: player.z, yaw: player.yaw, sin: 0, cos: 1 };
		this.vel = { x: 0, z: 0, fwd: 0, side: 0, speed: 0 };
		this.acc = { x: 0, z: 0 };

		// Smoothed whole body parameters and their targets
		this.now = { crouch: 0.03, lean: 0.05, side: 0, twist: 0, hipYaw: 0, hipPitch: 0, width: 0.13, stagger: 0, out: 0.18, shrug: 0, headYaw: 0, headPitch: 0 };
		this.goal = Object.assign( {}, this.now );
		this.rate = 9;
		this.crouchVel = 0;
		this.phase = Math.random();
		this.moving = false;
		this.airborne = 0;
		this.wasAir = false;
		this.time = Math.random() * 10;
		this.breath = 0;
		this.follow = 0; // seconds of shooting follow-through left
		this.followKind = 'jumper';
		this.look = new Vector3( 0, 1.5, 0 );
		this.sway = new Vector3();
		this.swayVel = new Vector3();
		this.bar = 0;
		this.bend = new Vector3();
		this.settle();

	}

	/** Places the feet under the body, for spawns and camera cuts. */
	settle() {

		const p = this.p, r = this.root;
		r.x = p.x;
		r.y = p.y;
		r.z = p.z;
		r.yaw = p.yaw;
		r.sin = Math.sin( r.yaw );
		r.cos = Math.cos( r.yaw );
		this.vel.x = p.vx;
		this.vel.z = p.vz;

		for ( const f of this.feet ) {

			this.stand( f, _a );
			f.x = _a.x;
			f.z = _a.z;
			f.y = 0;
			f.yaw = r.yaw + f.sign * this.now.out;
			f.pitch = 0;
			f.planted = true;

		}

	}

	// ------------------------------------------------------------ frames

	toWorld( v, out ) {

		const r = this.root, side = v.x, fwd = v.z;
		return out.set( r.x + r.cos * side + r.sin * fwd, r.y + v.y, r.z - r.sin * side + r.cos * fwd );

	}

	toBody( v, out ) {

		const r = this.root, x = v.x - r.x, z = v.z - r.z;
		return out.set( x * r.cos - z * r.sin, v.y - r.y, x * r.sin + z * r.cos );

	}

	/** Rotates a body frame direction into the world. */
	dirToWorld( v, out ) {

		const r = this.root, side = v.x, fwd = v.z;
		return out.set( r.cos * side + r.sin * fwd, v.y, - r.sin * side + r.cos * fwd );

	}

	stand( f, out ) {

		const n = this.now, side = f.sign * n.width, fwd = f.sign * n.stagger;
		return this.toWorld( _d.set( side, 0, fwd - 0.02 ), out );

	}

	// ------------------------------------------------------------ update

	/**
	 * Computes a pose.
	 *
	 * @param {number} dt - Seconds since the last frame.
	 * @param {number} alpha - Position between the last two simulation ticks.
	 * @param {Object} world - { match, ball: Vector3 }.
	 */
	update( dt, alpha, world ) {

		const p = this.p, r = this.root, v = this.vel;
		const jump = Math.hypot( p.x - r.x, p.z - r.z ) > 1.6;
		r.x = lerp( p.px, p.x, alpha );
		r.y = lerp( p.py, p.y, alpha );
		r.z = lerp( p.pz, p.z, alpha );
		r.yaw = p.pyaw + angleDiff( p.pyaw, p.yaw ) * alpha;
		r.sin = Math.sin( r.yaw );
		r.cos = Math.cos( r.yaw );
		this.time += dt;

		if ( jump ) this.settle();

		const kv = dampK( 16, dt ), ovx = v.x, ovz = v.z;
		v.x += ( p.vx - v.x ) * kv;
		v.z += ( p.vz - v.z ) * kv;
		const ka = dampK( 7, dt ), inv = dt > 0 ? 1 / dt : 0;
		this.acc.x += ( clamp( ( v.x - ovx ) * inv, - 16, 16 ) - this.acc.x ) * ka;
		this.acc.z += ( clamp( ( v.z - ovz ) * inv, - 16, 16 ) - this.acc.z ) * ka;
		v.speed = Math.hypot( v.x, v.z );
		v.fwd = v.x * r.sin + v.z * r.cos;
		v.side = v.x * r.cos - v.z * r.sin;

		this.plan( dt, world );
		this.smoothPose( dt );
		this.stepFeet( dt );
		this.solve( dt );
		this.swing( dt );
		return this.pose;

	}

	/** Loose cloth lags behind the hips. */
	swing( dt ) {

		const h = Math.min( dt, 1 / 30 ), s = this.sway, v = this.swayVel;
		v.x += ( - this.acc.x * 0.16 - this.vel.x * 0.1 - s.x * 120 - v.x * 9 ) * h;
		v.z += ( - this.acc.z * 0.16 - this.vel.z * 0.1 - s.z * 120 - v.z * 9 ) * h;
		v.y += ( - this.p.vy * 1.1 - s.y * 150 - v.y * 10 ) * h;
		s.addScaledVector( v, h );
		s.clampLength( 0, 0.05 );

	}

	// ------------------------------------------------------------ choosing the pose

	hand( i, side, up, fwd ) {

		const a = this.arms[ i ];
		a.goal.set( side, up, fwd );
		return a;

	}

	orient( i, fx, fy, fz, px, py, pz, curl = 0.35 ) {

		const a = this.arms[ i ];
		a.goalFingers.set( fx, fy, fz ).normalize();
		a.goalPalm.set( px, py, pz ).normalize();
		a.goalCurl = curl;

	}

	pole( i, x, y, z ) {

		this.arms[ i ].goalPole.set( x, y, z );

	}

	/**
	 * Puts a palm on the ball.
	 *
	 * @param {number} i - 0 left, 1 right.
	 * @param {Vector3} ball - Ball centre in the body frame.
	 */
	gripBall( i, ball, nx, ny, nz, fx, fy, fz, curl = 0.42 ) {

		const a = this.arms[ i ], scale = this.shape.palm / 0.097;
		_a.set( nx, ny, nz ).normalize();
		_b.set( fx, fy, fz );
		_b.addScaledVector( _a, - _b.dot( _a ) ).normalize();
		a.goalFingers.copy( _b );
		a.goalPalm.copy( _a ).negate();
		a.goal.copy( ball ).addScaledVector( _a, BALL.radius + 0.022 * scale ).addScaledVector( _b, - 0.078 * scale );
		a.goalCurl = curl;
		a.wantGrip = true;

	}

	plan( dt, world ) {

		const { p, vel: v, shape, goal: g } = this, match = world.match, H = shape.height;
		const act = p.action, type = act ? act.type : '', ball = match.ball;
		const hasBall = ball.holder === p;
		const run = clamp01( v.speed / 6.5 ), t = this.time;
		const strong = p.strongHand > 0 ? 0 : 1, off = 1 - strong;
		const tired = clamp01( ( 0.4 - p.stamina ) / 0.4 );
		const airborne = p.y > 0.015;
		const local = this.toBody( world.ball, this.localBall || ( this.localBall = new Vector3() ) );

		if ( this.follow > 0 ) this.follow -= dt;

		// Defaults: stand or run
		const along = this.acc.x * this.root.sin + this.acc.z * this.root.cos, across = this.acc.x * this.root.cos - this.acc.z * this.root.sin;
		this.rate = 9;
		g.crouch = 0.03 + 0.05 * run + tired * 0.04 * ( 1 - run );
		g.lean = 0.05 + clamp( v.fwd, - 2, 7 ) * 0.032 + clamp( along * 0.012, - 0.14, 0.16 ) + tired * 0.14 * ( 1 - run );
		g.side = clamp( - across * 0.014, - 0.16, 0.16 );
		g.twist = 0;
		g.hipYaw = 0;
		g.hipPitch = 0.04 + run * 0.08;
		g.width = lerp( 0.125, 0.07, run );
		g.stagger = 0;
		g.out = 0.16 * ( 1 - run );
		g.shrug = 0;

		for ( const a of this.arms ) {

			a.wantGrip = false;
			a.rate = 11;

		}

		this.locomotionArms( run, H, tired );

		// Where to look
		const look = this.look, kl = dampK( 7, dt );
		_a.copy( world.ball );
		if ( hasBall || type === 'shot' ) _a.set( ( act && act.side || match.attackSide( p.team ) ) * COURT.hoopX, RIM.y - ( type === 'shot' ? 0 : 1 ), 0 );
		look.lerp( _a, kl );

		if ( p.stance || type === 'stumble' ) this.stancePose( match, H, local );
		if ( hasBall && type !== 'shot' && type !== 'pass' && type !== 'pump' ) this.handlePose( match, H, local, act );

		switch ( type ) {

			case 'shot':
				this.shotPose( match, H, local, act, strong, off, hasBall );
				break;

			case 'pump': {

				const k = Math.sin( clamp01( act.t / act.duration ) * Math.PI );
				g.crouch = 0.2 - 0.06 * k;
				g.lean = 0.12 - 0.1 * k;
				g.width = 0.17;
				this.holdShot( strong, off, local, 0.35 + 0.35 * k );
				break;

			}

			case 'pass':
				this.passPose( H, local, act, hasBall );
				break;

			case 'block':
			case 'jump':
				this.reachPose( H, local, act, strong, off, type === 'block' );
				break;

			case 'steal': {

				const i = act.side > 0 ? 0 : 1, k = Math.sin( clamp01( act.t / act.duration ) * Math.PI );
				g.crouch = 0.27;
				g.lean = 0.46;
				g.twist = - act.side * 0.4 * k;
				g.width = 0.27;
				const a = this.hand( i, act.side * lerp( 0.3, 0.1, k ), lerp( 0.55 * H, clamp( local.y, 0.4, H * 0.8 ), k ), lerp( 0.35, Math.min( p.body.armReach, Math.max( 0.5, local.z - 0.05 ) ), k ) );
				a.rate = 30;
				this.orient( i, 0, - 0.1, 1, - act.side * 0.6, - 0.75, 0, 0.2 );
				this.hand( 1 - i, - act.side * 0.55, 0.52 * H, - 0.05 );
				break;

			}

			case 'screen':
				g.crouch = 0.13;
				g.lean = 0.07;
				g.width = 0.27;
				g.out = 0.22;
				for ( let i = 0; i < 2; i ++ ) {

					const s = SIDES[ i ];
					this.hand( i, - s * 0.05, H * ( i ? 0.63 : 0.6 ), 0.24 + i * 0.05 );
					this.orient( i, - s, 0.35, 0.05, 0, 0, - 1, 0.7 );
					this.pole( i, s * 0.9, - 0.5, 0.15 );

				}

				break;

			case 'stumble': {

				const k = clamp01( 1 - act.t / act.duration ), sev = act.severity;
				g.crouch = 0.2 + 0.24 * sev * Math.sin( clamp01( act.t / act.duration ) * Math.PI );
				g.lean = - 0.28 * sev * k + 0.12;
				g.side = Math.sin( t * 9 ) * 0.2 * sev * k;
				g.width = 0.3;
				for ( let i = 0; i < 2; i ++ ) {

					const s = SIDES[ i ], w = Math.sin( t * 13 + i * 2.2 ) * k * sev;
					this.hand( i, s * 0.7, H * ( 0.66 + 0.16 * w ), - 0.1 + 0.25 * w );
					this.orient( i, s * 0.8, 0.2, 0.3, 0, - 0.9, 0.3, 0.05 );
					this.pole( i, s * 0.3, - 0.9, - 0.4 );

				}

				break;

			}

		}

		if ( ! act || type === 'secure' ) {

			if ( this.follow > 0 && ! hasBall ) this.followPose( H, strong, off );
			else if ( p.emote && ! hasBall ) this.emotePose( H, p.emote, strong );
			else if ( ! hasBall && ! p.stance ) this.receivePose( match, H, local );

		}

		this.airPose( airborne, type, act, strong );

	}

	locomotionArms( run, H, tired ) {

		const v = this.vel, t = this.time, walk = clamp01( v.speed / 1.6 );

		for ( let i = 0; i < 2; i ++ ) {

			const s = SIDES[ i ];
			// Arms swing against the leg on the same side.
			const w = Math.sin( ( this.phase + ( i ? 0.5 : 0 ) ) * Math.PI * 2 - 1.2 );
			const amp = walk * lerp( 0.13, 0.31, run ) * Math.sign( v.fwd + 0.3 );
			const idle = 0.012 * Math.sin( t * 1.3 + i );
			const back = - w * amp;
			this.hand( i,
				s * lerp( 0.265, 0.235 - 0.1 * Math.max( 0, back ) / 0.31, run ),
				H * lerp( 0.455, 0.585, clamp01( run * 1.3 ) ) + Math.max( 0, back ) * 0.55 * run + Math.max( 0, - back ) * 0.12 * run + idle,
				0.07 + run * 0.1 + back );
			this.orient( i, - s * 0.15 * run, lerp( - 0.95, - 0.05, run ) + back * run * 1.5, lerp( 0.28, 0.95, run ), - s, - 0.05, lerp( 0.12, 0, run ), lerp( 0.42, 0.75, run ) );
			this.pole( i, s * 0.3, - 0.35 - 0.2 * run, - 0.9 );
			this.arms[ i ].rate = lerp( 9, 20, run );

			if ( tired > 0.35 && v.speed < 0.6 ) {

				// Hands on hips while catching breath
				this.hand( i, s * 0.24, this.shape.hipY + 0.06 + 0.01 * Math.sin( t * 2.4 ), 0.06 );
				this.orient( i, - s * 0.4, - 0.3, 0.8, - s * 0.9, 0, - 0.3, 0.5 );
				this.pole( i, s, 0.05, - 0.25 );

			}

		}

	}

	stancePose( match, H, ball ) {

		const g = this.goal, p = this.p, t = this.time;
		g.crouch = 0.25 + 0.01 * Math.sin( t * 5 );
		g.lean = 0.36;
		g.hipPitch = 0.2;
		g.width = 0.3;
		g.out = 0.3;
		g.twist = 0;
		const holder = match.ball.holder, near = holder && holder.team !== p.team && Math.hypot( ball.x, ball.z ) < 2.4;

		for ( let i = 0; i < 2; i ++ ) {

			const s = SIDES[ i ], w = Math.sin( t * 6 + i * 1.7 );
			// The hand on the ball side mirrors the ball, the other covers the lane.
			const ballSide = near && Math.sign( ball.x || 1 ) === s;

			if ( ballSide ) {

				const up = holder.action && holder.action.type === 'shot' ? H * 1.08 : clamp( ball.y + 0.05, H * 0.36, H * 0.95 );
				this.hand( i, s * 0.24 + ball.x * 0.35, up + 0.03 * w, 0.5 );
				this.orient( i, - s * 0.1, 0.55, 0.7, 0, - 0.6, 0.75, 0.12 );
				this.pole( i, s * 0.6, - 0.7, - 0.2 );

			} else {

				this.hand( i, s * ( 0.62 + 0.03 * w ), H * 0.5 + 0.04 * w, 0.24 );
				this.orient( i, s * 0.65, 0.25, 0.55, - s * 0.25, 0.1, 0.95, 0.12 );
				this.pole( i, s * 0.2, - 0.75, - 0.65 );

			}

			this.arms[ i ].rate = 11;

		}

	}

	handlePose( match, H, ball, act ) {

		const { p, goal: g, vel: v } = this, b = match.ball, run = clamp01( v.speed / 6 );
		const type = act ? act.type : '';

		if ( ! b.dribbling ) {

			// Both hands on the ball, chinned or in triple threat
			g.crouch = p.stance ? 0.22 : 0.13;
			g.lean = 0.2;
			g.width = 0.2;
			g.twist = - p.strongHand * 0.12;

			for ( let i = 0; i < 2; i ++ ) {

				const s = SIDES[ i ];
				this.gripBall( i, ball, s * 0.86, - 0.12, - 0.48, - s * 0.1, 0.55, 0.85 );
				this.pole( i, s * 0.95, - 0.45, - 0.3 );

			}

			return;

		}

		g.crouch = lerp( 0.13, 0.1, run ) + ( p.stance ? 0.1 : 0 );
		g.lean = 0.2 + run * 0.16 + clamp( v.fwd, - 1, 6 ) * 0.012;
		g.width = lerp( 0.2, 0.09, run );
		g.stagger = ( 1 - run ) * p.hand * - 0.09;
		g.twist = p.hand * 0.16 * ( 1 - run * 0.4 );

		const top = dribbleTop( p );

		for ( let i = 0; i < 2; i ++ ) {

			const s = SIDES[ i ];
			let follow = p.hand === s ? 1 : 0;
			let push = 0.17;

			if ( type === 'move' ) {

				const t = clamp01( act.t / act.duration );
				if ( act.fromHand === s ) follow = act.move === 'hesitation' || act.move === 'stepback' ? 1 : 1 - smoothstep( 0.3, 0.5, t );
				else follow = act.move === 'hesitation' || act.move === 'stepback' ? 0 : smoothstep( 0.45, 0.68, t );
				push = 0.22;

			}

			if ( follow > 0.5 ) {

				// Palm rides the ball down, waits, then receives it on the way up.
				const rideTop = type === 'move' ? H * 0.34 : top;
				const y = Math.max( ball.y, rideTop - push );
				_c.set( ball.x, y, ball.z );
				const touching = ball.y >= y - 0.002;
				this.gripBall( i, _c, s * 0.16, 1, - 0.12, - s * 0.1, 0.05, 1, touching ? 0.4 : 0.22 );
				this.arms[ i ].wantGrip = true;
				this.pole( i, s * 0.75, - 0.1, - 0.75 );
				this.arms[ i ].rate = 24;

			} else {

				// Off arm shields the ball
				const guard = 1 - run * 0.6;

				if ( guard > 0.55 || type === 'move' ) {

					this.hand( i, s * 0.33, H * 0.56, 0.36 );
					this.orient( i, - s * 0.55, 0.35, 0.6, 0, - 0.45, 0.85, 0.35 );
					this.pole( i, s * 0.9, - 0.35, 0 );
					this.arms[ i ].rate = 12;

				}

			}

		}

		if ( type === 'move' ) this.movePose( act, g );

	}

	movePose( a, g ) {

		const t = clamp01( a.t / a.duration ), e = Math.sin( t * Math.PI );
		g.width = 0.26;
		this.rate = 15;

		switch ( a.move ) {

			case 'crossover':
				g.crouch = 0.26;
				g.lean = 0.36;
				g.side = - a.travel * 0.24 * Math.sin( t * Math.PI * 2 );
				g.twist = a.fromHand * lerp( 0.3, - 0.3, t );
				break;
			case 'between':
				g.crouch = 0.22;
				g.lean = 0.3;
				g.stagger = a.fromHand * - 0.22;
				g.width = 0.17;
				break;
			case 'behind':
				g.crouch = 0.16;
				g.lean = 0.16;
				g.hipPitch = - 0.08;
				g.twist = a.fromHand * lerp( 0.45, - 0.35, t );
				break;
			case 'spin':
				g.crouch = 0.22;
				g.lean = 0.16;
				g.side = - a.travel * 0.18 * e;
				g.width = 0.17;
				break;
			case 'hesitation':
				g.crouch = lerp( 0.02, 0.22, smoothstep( 0.4, 0.75, t ) );
				g.lean = lerp( 0.02, 0.36, smoothstep( 0.4, 0.75, t ) );
				g.width = 0.17;
				break;
			default:
				g.crouch = 0.2;
				g.lean = - 0.1;
				g.width = 0.2;

		}

	}

	/** Shooting pocket and set point. `k` runs from the gather to the release. */
	holdShot( strong, off, ball, k ) {

		const s = SIDES[ strong ], c = smooth( k );
		this.gripBall( strong, ball, s * lerp( 0.7, 0.12, c ), lerp( - 0.35, - 0.62, c ), lerp( - 0.6, - 0.78, c ), 0, lerp( 0.6, 0.72, c ), lerp( 0.6, - 0.55, c ), 0.3 );
		this.pole( strong, s * lerp( 0.7, 0.15, c ), - 0.85, lerp( - 0.3, 0.45, c ) );
		this.gripBall( off, ball, - s * 0.97, - 0.05, - 0.12, 0, 0.8, 0.35, 0.25 );
		this.pole( off, - s * 0.75, - 0.65, 0.15 );

	}

	shotPose( match, H, ball, a, strong, off, hasBall ) {

		const { goal: g, p } = this, s = SIDES[ strong ];
		const k = clamp01( a.t / a.ideal ), kind = a.kind;
		this.rate = 14;
		g.width = 0.15;
		g.out = 0.1;

		if ( kind === 'layup' || kind === 'floater' ) {

			g.crouch = a.jumped ? 0.02 : 0.14;
			g.lean = lerp( 0.24, 0.02, k );
			g.side = a.jumped ? s * 0.12 : 0;

			if ( hasBall ) {

				const c = smooth( ( k - 0.2 ) / 0.6 );

				if ( kind === 'layup' ) {

					this.gripBall( strong, ball, s * lerp( 0.7, 0.05, c ), lerp( - 0.3, - 0.95, c ), lerp( - 0.5, 0.22, c ), 0, 0.4, 0.9, 0.3 );
					this.pole( strong, s * 0.7, - 0.6, - 0.2 );

				} else {

					this.gripBall( strong, ball, s * lerp( 0.7, 0.1, c ), - 0.6, - 0.75, 0, 0.8, lerp( 0.5, - 0.4, c ), 0.25 );
					this.pole( strong, s * 0.4, - 0.8, 0.3 );

				}

				if ( c < 0.5 ) this.gripBall( off, ball, - s * 0.95, 0, - 0.2, 0, 0.6, 0.6 );
				else this.shield( off, H );

			} else this.followPose( H, strong, off );

			if ( ! hasBall && this.follow <= 0 ) this.startFollow( kind, 0.45 );
			return;

		}

		if ( kind === 'dunk' ) {

			const two = this.twoHanded === undefined ? this.twoHanded = H > 2.06 || p.profile.body === 'power' : this.twoHanded;
			g.crouch = a.jumped ? 0.04 : 0.22;
			g.lean = a.jumped ? lerp( - 0.12, 0.3, smoothstep( 0.6, 1.1, a.t / a.ideal ) ) : 0.3;

			if ( hasBall ) {

				const c = smooth( ( k - 0.35 ) / 0.5 );

				for ( const i of two ? [ strong, off ] : [ strong ] ) {

					const q = SIDES[ i ];
					this.gripBall( i, ball, q * lerp( 0.85, two ? 0.72 : 0.15, c ), lerp( - 0.2, 0.42, c ), lerp( - 0.45, - 0.72, c ), 0, 0.8, 0.5, 0.55 );
					this.pole( i, q * 0.7, - 0.5, 0.2 );

				}

				if ( ! two ) {

					if ( c < 0.35 ) this.gripBall( off, ball, - s * 0.95, 0, - 0.2, 0, 0.6, 0.6 );
					else this.shield( off, H );

				}

			} else {

				// Hand stays on the ring while hanging
				const hx = a.side * COURT.hoopX;
				const dx = this.root.x - hx, dz = this.root.z, d = Math.hypot( dx, dz ) || 1;

				for ( const i of two ? [ strong, off ] : [ strong ] ) {

					const q = SIDES[ i ] * ( two ? 0.11 : 0.02 );
					_f.set( hx + dx / d * RIM.radius + dz / d * q * - 1, RIM.y + 0.035, dz / d * RIM.radius + dx / d * q );
					this.toBody( _f, _c );
					const hang = a.hang > 0 || a.t < a.ideal + 0.1;
					if ( hang ) this.hand( i, _c.x, _c.y - 0.04, _c.z - 0.03 );
					else this.hand( i, SIDES[ i ] * 0.3, H * 0.86, 0.42 );
					this.orient( i, 0, 0.55, 0.85, 0, - 0.85, 0.5, 1.15 );
					this.arms[ i ].rate = 30;

				}

				if ( ! two ) this.shield( off, H );

			}

			return;

		}

		if ( kind === 'hook' ) {

			g.crouch = a.jumped ? 0.02 : 0.18;
			g.lean = 0.04;
			g.side = s * 0.2 * smooth( k );
			g.width = 0.17;

			if ( hasBall ) {

				const c = smooth( k );
				this.gripBall( strong, ball, s * lerp( 0.75, 0.3, c ), lerp( - 0.4, - 0.92, c ), - 0.2, s * lerp( 0.2, - 0.4, c ), 0.75, 0.3, 0.3 );
				this.pole( strong, s * 0.4, - 0.6, - 0.5 );
				if ( k < 0.4 ) this.gripBall( off, ball, - s * 0.95, 0, - 0.2, 0, 0.6, 0.6 );
				else this.shield( off, H );

			} else {

				if ( this.follow <= 0 ) this.startFollow( kind, 0.5 );
				this.followPose( H, strong, off );

			}

			return;

		}

		// Jump shots and free throws: dip, set, extend
		const dip = Math.sin( clamp01( k / 0.62 ) * Math.PI );
		const legs = kind === 'freethrow' ? 0.16 : 0.24;
		g.crouch = a.jumped ? 0.0 : 0.05 + legs * dip;
		g.lean = kind === 'fade' ? lerp( 0.08, - 0.24, k ) : kind === 'stepback' ? lerp( 0.1, - 0.1, k ) : lerp( 0.16, 0.0, k );
		if ( p.profile.shotStyle === 'leaner' ) g.lean += 0.1 * k;
		g.stagger = - s * 0.05;
		g.twist = - s * 0.2;

		if ( hasBall ) this.holdShot( strong, off, ball, clamp01( k * 1.25 ) );
		else {

			if ( this.follow <= 0 && a.released && a.t < a.ideal + 0.35 ) this.startFollow( kind, 0.75 );
			this.followPose( H, strong, off );

		}

	}

	startFollow( kind, seconds ) {

		this.follow = seconds;
		this.followKind = kind;

	}

	shield( i, H ) {

		const s = SIDES[ i ];
		this.hand( i, s * 0.3, H * 0.74, 0.38 );
		this.orient( i, - s * 0.45, 0.7, 0.4, 0, - 0.35, 0.9, 0.3 );
		this.pole( i, s * 0.85, - 0.3, 0.3 );

	}

	/** Arm extended to the ring with the wrist relaxed after a release. */
	followPose( H, strong, off ) {

		const s = SIDES[ strong ], reach = this.shape.joints[ BONE.armL ][ 1 ];
		const arm = this.shape.upperArm + this.shape.foreArm;
		const kind = this.followKind;
		if ( this.follow <= 0 ) return;

		if ( kind === 'layup' ) {

			this.hand( strong, s * 0.14, reach + arm * 0.9, 0.24 );
			this.orient( strong, 0, 0.75, 0.6, 0, 0.55, - 0.75, 0.3 );
			this.shield( off, H );

		} else if ( kind === 'hook' ) {

			this.hand( strong, s * 0.02, reach + arm * 0.95, 0.05 );
			this.orient( strong, - s * 0.75, - 0.3, 0.3, - s * 0.3, - 0.9, 0, 0.35 );

		} else {

			const high = kind === 'floater' ? 0.86 : 0.84;
			this.hand( strong, s * 0.1, reach + arm * high, 0.33 );
			this.orient( strong, 0, - 0.55, 0.85, 0, - 0.85, - 0.5, 0.35 );
			this.pole( strong, s * 0.3, - 0.7, 0.5 );
			this.hand( off, - s * 0.2, reach + arm * 0.5, 0.36 );
			this.orient( off, 0, 0.95, 0.2, s, 0, 0.1, 0.25 );

		}

		this.arms[ strong ].rate = 26;
		this.arms[ off ].rate = 10;

	}

	passPose( H, ball, a, hasBall ) {

		const g = this.goal, k = clamp01( a.t / a.releaseAt );
		this.rate = 14;
		g.crouch = 0.14;
		g.lean = a.style === 'lob' ? 0.05 : 0.16 + 0.12 * k;
		g.width = 0.19;
		g.stagger = 0.1;
		g.twist = a.lean * 0.4;

		for ( let i = 0; i < 2; i ++ ) {

			const s = SIDES[ i ];

			if ( hasBall ) {

				this.gripBall( i, ball, s * 0.76, - 0.05, - 0.64, - s * 0.15, 0.7, 0.6 );
				this.pole( i, s * 0.95, - 0.4, 0 );

			} else {

				const up = a.style === 'lob' ? H * 1.05 : a.style === 'bounce' ? H * 0.55 : H * 0.72;
				this.hand( i, s * 0.16, up, 0.62 );
				this.orient( i, s * 0.25, a.style === 'bounce' ? - 0.4 : - 0.05, 0.95, s * 0.55, - 0.8, 0.1, 0.1 );
				this.arms[ i ].rate = 24;

			}

		}

	}

	reachPose( H, ball, a, strong, off, block ) {

		const g = this.goal, p = this.p, up = clamp01( a.t / 0.16 );
		const reach = this.shape.joints[ BONE.armL ][ 1 ], arm = this.shape.upperArm + this.shape.foreArm;
		this.rate = 15;
		g.crouch = a.jumped ? 0.0 : 0.24;
		g.lean = a.jumped ? 0.0 : 0.2;
		g.width = 0.17;
		const d = Math.hypot( ball.x, ball.z ), near = d < 1.3;

		for ( const i of block ? [ strong ] : [ 0, 1 ] ) {

			const s = SIDES[ i ];
			let side = s * ( block ? 0.1 : 0.16 ), fwd = 0.24, y = reach + arm * 0.94;

			if ( near && ball.y > H * 0.8 ) {

				side += clamp( ball.x, - 0.45, 0.45 );
				fwd = clamp( ball.z, - 0.1, 0.55 );
				y = Math.min( y + 0.06, ball.y + ( block ? 0.06 : 0 ) );

			}

			this.hand( i, side, lerp( H * 0.6, y, up ), fwd );
			this.orient( i, 0, 0.95, 0.15, block ? 0 : - s * 0.75, block ? - 0.15 : 0, block ? 1 : 0.6, 0.12 );
			this.pole( i, s * 0.6, - 0.4, 0.5 );
			this.arms[ i ].rate = 24;

		}

		if ( block ) {

			const s = SIDES[ off ];
			this.hand( off, s * 0.42, H * 0.62, 0.1 );
			this.orient( off, s * 0.3, 0.2, 0.8, 0, - 0.9, 0.2, 0.2 );

		}

		if ( p.grounded && a.jumped ) g.crouch = 0.2;

	}

	/** Hands get ready for a pass on its way. */
	receivePose( match, H, ball ) {

		const pass = match.pass, p = this.p;

		if ( pass && pass.to === p ) {

			const left = pass.eta - pass.t, d = Math.hypot( ball.x, ball.z ) || 1;

			if ( left < 0.6 ) {

				const near = d < 0.75;
				const bx = ball.x / d, bz = ball.z / d;
				this.goal.crouch = 0.12;

				for ( let i = 0; i < 2; i ++ ) {

					const s = SIDES[ i ];
					if ( near ) this.gripBall( i, ball, s * 0.88 * bz - bx * 0.2, 0, - 0.45 * bz, 0, 0.8, 0.5 );
					else {

						this.hand( i, bx * 0.42 + s * 0.13 * Math.max( 0.3, bz ), clamp( ball.y, H * 0.5, H * 0.95 ), Math.max( 0.18, bz * 0.45 ) );
						this.orient( i, 0, 0.75, 0.6, - s * 0.5, - 0.2, 0.85, 0.2 );

					}

					this.pole( i, s * 0.9, - 0.6, 0 );
					this.arms[ i ].rate = 15;

				}

				return;

			}

		}

		const call = match.ballCall;

		if ( call && call.player === p && match.time - call.time < 0.7 ) {

			this.hand( p.strongHand > 0 ? 0 : 1, p.strongHand * 0.3, H * 1.12, 0.2 );
			this.orient( p.strongHand > 0 ? 0 : 1, 0, 1, 0.1, 0, 0, 1, 0.1 );

		}

	}

	emotePose( H, e, strong ) {

		const g = this.goal, t = Math.max( 0, e.t ), s = SIDES[ strong ];
		const ease = smooth( clamp01( t / 0.25 ) ) * smooth( clamp01( ( e.duration - e.t ) / 0.3 ) );
		if ( ease <= 0 || this.vel.speed > 4.6 ) return;
		const chest = this.shape.joints[ BONE.chest ][ 1 ];
		const both = ( side, up, fwd, f, q, curl ) => {

			for ( let i = 0; i < 2; i ++ ) {

				const k = SIDES[ i ];
				this.hand( i, k * side, up, fwd );
				this.orient( i, k * f[ 0 ], f[ 1 ], f[ 2 ], k * q[ 0 ], q[ 1 ], q[ 2 ], curl );
				this.arms[ i ].rate = 13;

			}

		};

		if ( e.kind === 'lose' ) {

			g.lean = 0.2;
			both( 0.25, this.shape.hipY + 0.06, 0.05, [ - 0.4, - 0.3, 0.8 ], [ - 0.9, 0, - 0.3 ], 0.5 );
			this.pole( 0, 1, 0, - 0.2 );
			this.pole( 1, - 1, 0, - 0.2 );
			this.look.y -= 0.02;
			this.bend.y = 0.45;
			return;

		}

		let kind = this.p.profile.celebration || 'pump';
		if ( e.kind === 'small' ) kind = 'pump';
		if ( e.kind === 'win' && t % 5 > 2.6 ) kind = 'sky';
		const beat = Math.sin( t * 11 );

		switch ( kind ) {

			case 'wings':
				both( 0.86, H * 0.8 + 0.05 * beat, 0.02, [ 1, 0.15, 0 ], [ 0, - 1, 0 ], 0.05 );
				g.lean = - 0.08;
				break;
			case 'crown':
				both( 0.13, H * 0.99, 0.06, [ - 0.5, 0.8, 0.1 ], [ - 0.6, - 0.7, 0 ], 0.5 );
				this.pole( 0, 1, 0.1, 0.1 );
				this.pole( 1, - 1, 0.1, 0.1 );
				break;
			case 'drum':
				both( 0.06, chest + 0.06, 0.24 + 0.07 * beat, [ - 0.7, 0.4, 0 ], [ 0, 0, - 1 ], 1.3 );
				g.crouch = 0.08;
				break;
			case 'sky':
				both( 0.2, H * 1.2, 0.12, [ 0.05, 1, 0.1 ], [ - 1, 0, 0 ], 0.3 );
				g.lean = - 0.14;
				break;
			case 'shoulders': {

				this.hand( strong, - s * 0.17, H * 0.84, 0.13 + 0.05 * beat );
				this.orient( strong, - s, 0.25, 0, 0, - 1, 0, 0.2 );
				this.pole( strong, s * 0.7, - 0.3, 0.6 );
				g.side = - s * 0.08;
				break;

			}

			default: {

				const lift = 0.5 + 0.5 * Math.sin( t * 9 );
				this.hand( strong, s * 0.3, H * lerp( 0.62, 0.8, lift ), 0.32 );
				this.orient( strong, 0, 0.9, 0.3, - s, 0, 0, 1.5 );
				this.pole( strong, s * 0.4, - 0.9, - 0.1 );
				g.crouch = 0.08 + 0.05 * ( 1 - lift );

			}

		}

	}

	/** Leg shapes in the air, relative to each hip joint. */
	airPose( airborne, type, act, strong ) {

		const L = this.shape.thigh + this.shape.shin, up = clamp01( this.p.y / 0.35 );
		const target = airborne ? 1 : 0;
		this.airTarget = target;
		const rising = this.p.vy > 0;

		for ( let i = 0; i < 2; i ++ ) {

			const s = SIDES[ i ], f = this.feet[ i ];
			let side = s * 0.03, drop = - L * lerp( 0.97, 0.93, up ), fwd = - 0.07, pitch = 0.75;

			if ( type === 'shot' && act ) {

				if ( act.kind === 'layup' || act.kind === 'floater' || act.kind === 'hook' ) {

					// Knee drive on the shooting side
					if ( i === strong ) {

						drop = - L * lerp( 0.92, 0.58, up );
						fwd = 0.14;
						pitch = 0.45;

					} else {

						drop = - L * 0.96;
						fwd = - 0.16;
						pitch = 0.95;

					}

				} else if ( act.kind === 'dunk' ) {

					const tuck = act.released ? 0.35 : 1;
					drop = - L * lerp( 0.95, i === strong ? 0.62 : 0.74, up * tuck );
					fwd = i === strong ? 0.06 : - 0.24;
					side = s * 0.06;

				} else if ( act.kind === 'fade' ) {

					fwd = i === strong ? 0.12 : 0.26;
					drop = - L * ( i === strong ? 0.95 : 0.88 );

				}

			} else if ( type === 'block' || type === 'jump' ) {

				drop = - L * lerp( 0.97, 0.84, rising ? up : up * 0.5 );
				fwd = i === strong ? - 0.16 : - 0.08;

			}

			f.air.set( side, drop, fwd );
			f.airPitch = pitch;

		}

	}

	// ------------------------------------------------------------ smoothing

	smoothPose( dt ) {

		const { now: n, goal: g, p } = this;
		const k = dampK( this.rate, dt );
		for ( const key of [ 'lean', 'side', 'twist', 'hipYaw', 'hipPitch', 'width', 'stagger', 'out', 'shrug' ] ) n[ key ] += ( g[ key ] - n[ key ] ) * k;

		// The crouch is a spring, so landings and stops carry weight.
		const air = p.y > 0.015;
		if ( this.wasAir && ! air ) this.crouchVel += clamp( 0.7 + Math.max( 0, - this.lastVy ) * 0.28, 0, 1.9 );
		this.wasAir = air;
		if ( air ) this.lastVy = p.vy;
		let left = Math.min( dt, 0.05 );

		while ( left > 0 ) {

			const h = Math.min( left, 1 / 120 );
			this.crouchVel += ( ( g.crouch - n.crouch ) * 260 - this.crouchVel * 25 ) * h;
			n.crouch += this.crouchVel * h;
			left -= h;

		}

		n.crouch = clamp( n.crouch, - 0.02, 0.46 );
		this.airborne += ( this.airTarget - this.airborne ) * dampK( air ? 13 : 26, dt );
		this.bend.y += ( 0 - this.bend.y ) * dampK( 3, dt );

		for ( const a of this.arms ) {

			const target = a.wantGrip ? 1 : 0;
			a.grip = a.wantGrip ? Math.min( 1, a.grip + dt * 9 ) : Math.max( 0, a.grip - dt * 14 );
			const ka = dampK( a.rate, dt );
			a.pos.lerp( a.goal, target ? Math.max( ka, smooth( a.grip ) ) : ka );
			const kq = target ? Math.max( ka, a.grip * 0.7 ) : ka;
			a.fingers.lerp( a.goalFingers, kq );
			if ( a.fingers.lengthSq() < 1e-4 ) a.fingers.copy( a.goalFingers );
			a.palm.lerp( a.goalPalm, kq );
			if ( a.palm.lengthSq() < 1e-4 ) a.palm.copy( a.goalPalm );
			a.pole.lerp( a.goalPole, dampK( 11, dt ) );
			a.curl += ( a.goalCurl - a.curl ) * dampK( 16, dt );

		}

	}

	// ------------------------------------------------------------ feet

	stepFeet( dt ) {

		const { vel: v, root: r, feet, now: n } = this, U = this.shape.unit;
		const speed = v.speed, leg = Math.pow( U, 0.5 );

		if ( this.airborne > 0.5 ) {

			// Feet follow the legs; remember where they would come down.
			for ( const f of feet ) {

				this.stand( f, _a );
				f.x = _a.x + v.x * 0.03;
				f.z = _a.z + v.z * 0.03;
				f.y = 0;
				f.yaw = r.yaw + f.sign * n.out;
				f.planted = true;
				f.s = 0;

			}

			return;

		}

		this.moving = this.moving ? speed > 0.28 : speed > 0.45;
		const slide = this.p.stance ? 0.55 : 1;
		const stride = ( 0.85 + 0.42 * speed ) * leg * lerp( 1, slide, clamp01( speed / 2 ) );
		const freq = speed / stride, duty = lerp( 0.62, 0.34, clamp01( speed / 7 ) );
		if ( this.moving ) this.phase = ( this.phase + freq * dt ) % 1;

		for ( let i = 0; i < 2; i ++ ) {

			const f = feet[ i ], other = feet[ 1 - i ];
			this.stand( f, _a );
			let tx = _a.x, tz = _a.z, end = false;

			if ( this.moving ) {

				const phase = ( this.phase + i * 0.5 ) % 1;

				if ( phase >= duty ) {

					if ( f.planted ) this.liftFoot( f );
					f.s = Math.max( f.s, ( phase - duty ) / ( 1 - duty ) );
					const wait = ( 1 - f.s ) * ( 1 - duty ) / freq + duty * 0.5 / freq;
					tx += v.x * wait;
					tz += v.z * wait;
					f.lift = ( 0.055 + 0.03 * speed ) * ( this.p.stance ? 0.5 : 1 );

				} else if ( ! f.planted ) {

					end = true;
					const reach = duty * 0.5 / freq;
					tx += v.x * reach;
					tz += v.z * reach;

				} else {

					// Heel rises while the body passes over the foot.
					const late = clamp01( ( phase / duty - 0.45 ) / 0.55 );
					f.pitch = late * late * lerp( 0.5, 1.0, clamp01( speed / 6 ) );

				}

			} else if ( ! f.planted ) {

				f.s += dt / 0.2;
				if ( f.s >= 1 ) end = true;
				f.lift = Math.min( f.lift, 0.07 );

			} else {

				f.pitch += ( 0 - f.pitch ) * dampK( 14, dt );
				const error = Math.hypot( tx - f.x, tz - f.z ), turn = Math.abs( angleDiff( f.yaw, r.yaw + f.sign * n.out ) );
				if ( other.planted && ( error > 0.13 || turn > 0.45 ) ) this.liftFoot( f );

			}

			if ( ! f.planted ) {

				const s = clamp01( f.s ), e = smooth( s );
				f.x = lerp( f.fromX, tx, e );
				f.z = lerp( f.fromZ, tz, e );
				f.y = Math.sin( Math.pow( s, 0.8 ) * Math.PI ) * f.lift;
				f.yaw = f.fromYaw + angleDiff( f.fromYaw, r.yaw + f.sign * n.out ) * e;
				const run = clamp01( speed / 6 );
				f.pitch = lerp( lerp( 0.5, 1.15, run ), - 0.16, smoothstep( 0.05, 0.8, s ) );

				if ( end ) {

					f.planted = true;
					f.x = tx;
					f.z = tz;
					f.y = 0;
					f.s = 0;
					f.pitch = 0;

				}

			} else {

				// A planted foot never strays further than the leg can follow.
				const dx = f.x - r.x, dz = f.z - r.z, d = Math.hypot( dx, dz ), limit = 0.62 * U;

				if ( d > limit ) {

					f.x = r.x + dx / d * limit;
					f.z = r.z + dz / d * limit;

				}

			}

		}

	}

	liftFoot( f ) {

		f.planted = false;
		f.s = 0;
		f.fromX = f.x;
		f.fromZ = f.z;
		f.fromYaw = f.yaw;

	}

	// ------------------------------------------------------------ solving

	solve( dt ) {

		const { shape, root: r, now: n, q, w, feet, vel: v } = this, U = shape.unit;
		const speed = v.speed, run = clamp01( speed / 6.5 );
		const beat = this.phase * Math.PI * 4;
		const ground = 1 - this.airborne;
		const breath = Math.sin( this.time * ( 1.6 + 2.2 * ( 1 - this.p.stamina ) ) ) * ( 0.004 + 0.012 * ( 1 - this.p.stamina ) );

		// Pelvis
		let y = shape.hipY - ( n.crouch + 0.018 ) * U + r.y;
		if ( this.moving ) y += Math.cos( beat + 0.9 ) * lerp( 0.012, 0.034, run ) * ground;
		const back = - Math.sin( n.lean + n.hipPitch ) * 0.06 - n.crouch * 0.3 * ground;
		const roll = this.moving ? Math.sin( this.phase * Math.PI * 2 + 0.6 ) * 0.05 * lerp( 0.6, 1, run ) * ground : 0;
		const yawSwing = this.moving ? Math.cos( this.phase * Math.PI * 2 ) * lerp( 0.05, 0.15, run ) * Math.sign( v.fwd + 0.01 ) * ground : 0;
		w[ BONE.hips ].set( r.x + r.sin * back, y, r.z + r.cos * back );

		// Sink until both planted feet can be reached.
		const leg = ( shape.thigh + shape.shin ) * 0.992;
		let drop = 0;

		for ( const f of feet ) {

			this.placeAnkle( f );
			if ( this.airborne > 0.5 ) continue;
			const side = f.sign * shape.hipSide;
			const hx = w[ BONE.hips ].x + r.cos * side, hz = w[ BONE.hips ].z - r.sin * side;
			const d = Math.min( leg * 0.96, Math.hypot( f.ankle.x - hx, f.ankle.z - hz ) );
			const top = f.ankle.y + Math.sqrt( leg * leg - d * d );
			const need = y - shape.hipDrop - top;
			if ( need > drop ) drop = need * ( f.planted ? 1 : 0.5 );

		}

		drop = Math.min( drop, 0.4 );
		w[ BONE.hips ].y -= drop;

		this.euler( n.hipPitch + n.lean * 0.12, r.yaw + n.hipYaw + yawSwing, n.side * 0.3 + roll, q[ BONE.hips ] );
		this.chain( BONE.spine, BONE.hips, n.lean * 0.38 + breath * 0.5, n.twist * 0.35 - yawSwing * 0.6, n.side * 0.4 - roll * 0.7 );
		this.chain( BONE.chest, BONE.spine, n.lean * 0.5 + breath, n.twist * 0.65 - yawSwing * 1.1, n.side * 0.4 - roll * 0.6 );

		// Head
		const face = _a.copy( this.look ).sub( w[ BONE.chest ] );
		face.y -= 0.45 * U;
		const flat = Math.hypot( face.x, face.z ) || 1e-3;
		const chestYaw = r.yaw + n.twist;
		const yaw = clamp( angleDiff( chestYaw, Math.atan2( face.x, face.z ) ), - 1.25, 1.25 );
		const pitch = clamp( - Math.atan2( face.y, flat ), - 0.75, 0.55 ) + this.bend.y;
		n.headYaw += ( yaw - n.headYaw ) * dampK( 9, dt );
		n.headPitch += ( pitch - n.headPitch ) * dampK( 9, dt );
		const counter = - ( n.lean + n.hipPitch ) * 0.92;
		this.chain( BONE.neck, BONE.chest, ( counter + n.headPitch ) * 0.45, n.headYaw * 0.4, - n.side * 0.5 );
		this.chain( BONE.head, BONE.neck, ( counter + n.headPitch ) * 0.55, n.headYaw * 0.6, - n.side * 0.4 );

		for ( let i = 0; i < 2; i ++ ) {

			this.solveLeg( i );
			this.solveArm( i );

		}

		// Write out
		const pose = this.pose;

		for ( let i = 0; i < BONE_COUNT; i ++ ) {

			const o = i * 7, a = w[ i ], b = q[ i ];
			pose[ o ] = a.x;
			pose[ o + 1 ] = a.y;
			pose[ o + 2 ] = a.z;
			pose[ o + 3 ] = b.x;
			pose[ o + 4 ] = b.y;
			pose[ o + 5 ] = b.z;
			pose[ o + 6 ] = b.w;

		}

	}

	euler( pitch, yaw, roll, out ) {

		return out.setFromAxisAngle( UP, yaw ).multiply( _q.setFromAxisAngle( X, pitch ) ).multiply( _q.setFromAxisAngle( Z, roll ) );

	}

	chain( bone, parent, pitch, yaw, roll ) {

		const { q, w, offsets } = this;
		w[ bone ].copy( offsets[ bone ] ).applyQuaternion( q[ parent ] ).add( w[ parent ] );
		this.euler( pitch, yaw, roll, _q3 );
		q[ bone ].copy( q[ parent ] ).multiply( _q3 );

	}

	/** Ankle position for the current foot placement, rolling over the ball of the foot. */
	placeAnkle( f ) {

		const U = this.shape.unit, a = this.shape.ankle, d = 0.15 * U;
		const s = Math.sin( f.yaw ), c = Math.cos( f.yaw );
		let fwd = 0, up = a + f.y;

		if ( f.pitch > 0 ) {

			const sp = Math.sin( f.pitch ), cp = Math.cos( f.pitch );
			fwd = d - d * cp + a * sp;
			up = a * cp + d * sp + f.y;

		}

		f.ankle.set( f.x + s * ( fwd - 0.02 ), up, f.z + c * ( fwd - 0.02 ) );

	}

	solveLeg( i ) {

		const { q, w, offsets, shape, now: n, root: r } = this, f = this.feet[ i ], o = i * 4;
		const thigh = BONE.thighL + o, shin = BONE.shinL + o, foot = BONE.footL + o, toe = BONE.toeL + o;
		w[ thigh ].copy( offsets[ thigh ] ).applyQuaternion( q[ BONE.hips ] ).add( w[ BONE.hips ] );
		const air = smooth( this.airborne );
		let yaw = f.yaw, pitch = f.pitch;
		const ankle = _a.copy( f.ankle );

		if ( air > 0.001 ) {

			this.dirToWorld( f.air, _b ).add( w[ thigh ] );
			ankle.lerp( _b, air );
			ankle.y = Math.max( ankle.y, shape.ankle );
			yaw = f.yaw + angleDiff( f.yaw, r.yaw + f.sign * 0.08 ) * air;
			// Toes point until the floor is close.
			pitch = lerp( pitch, f.airPitch * clamp01( ( ankle.y - shape.ankle ) / 0.12 ), air );

		}

		// Knees point between the hips and the toes.
		const knee = r.yaw + angleDiff( r.yaw, yaw ) * 0.6 + f.sign * n.crouch * 0.7;
		_b.set( Math.sin( knee ), 0.0, Math.cos( knee ) );
		this.twoBone( w[ thigh ], ankle, _b, shape.thigh, shape.shin, w[ shin ], w[ foot ], 1.0 );
		_c.subVectors( w[ shin ], w[ thigh ] ).normalize();
		_d.crossVectors( _c, _b ).normalize();
		aim( _c, _d, LEG_BIND, q[ thigh ] );
		_c.subVectors( w[ foot ], w[ shin ] ).normalize();
		aim( _c, _d, LEG_BIND, q[ shin ] );
		this.euler( pitch, yaw, 0, q[ foot ] );
		w[ toe ].copy( offsets[ toe ] ).applyQuaternion( q[ foot ] ).add( w[ foot ] );
		const flatToe = pitch > 0 ? lerp( 0, pitch, Math.max( air, f.planted ? 0 : 0.75 ) ) : pitch;
		this.euler( flatToe, yaw, 0, q[ toe ] );

	}

	/** Places the middle joint and the end of a two segment limb. */
	twoBone( from, target, pole, l0, l1, mid, end, stretch ) {

		_e.subVectors( target, from );
		let d = _e.length() || 1e-4;
		_e.divideScalar( d );
		const max = ( l0 + l1 ) * 0.999, most = max * stretch;
		let k = 1;

		if ( d > max ) {

			d = Math.min( d, most );
			k = d / max;

		}

		d = Math.max( d, Math.abs( l0 - l1 ) + 0.02 );
		const a = l0 * k, b = l1 * k;
		const along = ( a * a - b * b + d * d ) / ( 2 * d );
		const h = Math.sqrt( Math.max( 0, a * a - along * along ) );
		_f.copy( pole ).addScaledVector( _e, - pole.dot( _e ) );
		if ( _f.lengthSq() < 1e-5 ) _f.set( 0, 0, 1 ).addScaledVector( _e, - _e.z );
		_f.normalize();
		mid.copy( from ).addScaledVector( _e, along ).addScaledVector( _f, h );
		end.copy( from ).addScaledVector( _e, d );

	}

	solveArm( i ) {

		const { q, w, offsets, shape } = this, a = this.arms[ i ], o = i * 5, s = a.sign;
		const clav = BONE.clavL + o, arm = BONE.armL + o, fore = BONE.foreL + o, hand = BONE.handL + o, fing = BONE.fingL + o;
		const chest = q[ BONE.chest ];
		const wrist = this.toWorld( a.pos, new3 );

		// The shoulder girdle rises and slides forward with the reach.
		w[ clav ].copy( offsets[ clav ] ).applyQuaternion( chest ).add( w[ BONE.chest ] );
		_a.copy( wrist ).sub( w[ clav ] ).applyQuaternion( _q2.copy( chest ).invert() );
		const L = shape.upperArm + shape.foreArm;
		const lift = clamp( ( _a.y - 0.05 ) / L, - 0.1, 1 ), reach = clamp( ( _a.z - 0.25 ) / L, - 0.4, 0.8 );
		this.euler( 0, - s * reach * 0.42, s * ( lift * 0.62 + 0.0 ), _q3 );
		q[ clav ].copy( chest ).multiply( _q3 );
		w[ arm ].copy( offsets[ arm ] ).applyQuaternion( q[ clav ] ).add( w[ clav ] );

		this.dirToWorld( a.pole, _b );
		this.twoBone( w[ arm ], wrist, _b, shape.upperArm, shape.foreArm, w[ fore ], w[ hand ], 1.09 );

		// Hinge axis from the actual elbow bend, falling back to the pole.
		_c.subVectors( w[ fore ], w[ arm ] ).normalize();
		_d.crossVectors( _c, _b ).normalize();
		aim( _c, _d, ARM_BIND[ i ], q[ arm ] );
		const dir = _a.subVectors( w[ hand ], w[ fore ] ).normalize();
		aim( dir, _d, ARM_BIND[ i ], q[ fore ] );

		// Hand orientation, with the forearm taking part of the twist
		this.dirToWorld( a.fingers, _b ).normalize();
		this.dirToWorld( a.palm, _c );
		_c.addScaledVector( _b, - _c.dot( _b ) );
		if ( _c.lengthSq() < 1e-4 ) _c.copy( UP ).addScaledVector( _b, - _b.y );
		_c.normalize();
		aim( _b, _c, HAND_BIND[ i ], q[ hand ] );
		limitBend( q[ fore ], q[ hand ], 1.35 );
		twistShare( q[ fore ], q[ hand ], s, 0.55 );

		w[ fing ].copy( offsets[ fing ] ).applyQuaternion( q[ hand ] ).add( w[ hand ] );
		q[ fing ].copy( q[ hand ] ).multiply( _q.setFromAxisAngle( Z, - s * a.curl ) );

	}

}

const new3 = new Vector3();
const _rel = new Quaternion();

/** Keeps the wrist within a believable angle of the forearm. */
function limitBend( fore, hand, max ) {

	const angle = fore.angleTo( hand );
	// Twist may be large, so only extreme combinations are pulled back.
	if ( angle > max + 1.1 ) hand.slerp( fore, 1 - ( max + 1.1 ) / angle );

}

/** Moves a share of the wrist twist into the forearm. */
function twistShare( fore, hand, sign, share ) {

	_rel.copy( fore ).invert().multiply( hand );
	let angle = 2 * Math.atan2( _rel.x, _rel.w );
	if ( angle > Math.PI ) angle -= Math.PI * 2;
	if ( angle < - Math.PI ) angle += Math.PI * 2;
	fore.multiply( _rel.setFromAxisAngle( X, clamp( angle, - 2, 2 ) * share ) );

}
