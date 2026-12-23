import { angleDiff, approach, clamp, clamp01, dampK, lerp } from '../core/math.js';
import { DT, GRAVITY } from './constants.js';
import { deriveBody, rating } from './Attributes.js';

/** Cooldown between sole squeaks. A squeak is emitted on the frame it equals this. */
export const SQUEAK = 0.8;

export function createIntent() {

	return {
		mx: 0, mz: 0, // desired move direction in world space, length 0 - 1
		sprint: false,
		stance: false,
		shoot: false, // held: gather on press, release on let go
		autoRelease: false, // assisted timing
		pass: false,
		passTarget: - 1, // explicit receiver, or -1 to aim with mx / mz
		passStyle: null,
		move: null, // dribble move name
		moveDir: 0, // -1 right, +1 left, 0 automatic
		jump: false,
		block: false,
		steal: false,
		screen: false,
		faceX: 0, faceZ: 0, // optional facing override
		face: false
	};

}

export function createStats() {

	return {
		pts: 0, reb: 0, oreb: 0, ast: 0, stl: 0, blk: 0, tov: 0, pf: 0,
		fgm: 0, fga: 0, tpm: 0, tpa: 0, ftm: 0, fta: 0,
		dunks: 0, perfect: 0, plusMinus: 0, contests: 0, screens: 0, ankles: 0, seconds: 0, passes: 0
	};

}

/** One athlete: body state, current action and box score. */
export class Player {

	constructor( profile, team, slot ) {

		this.profile = profile;
		this.team = team;
		this.slot = slot;
		this.id = team * 5 + slot;
		this.body = deriveBody( profile );
		this.skill = {};
		for ( const key in profile.attrs ) this.skill[ key ] = rating( profile.attrs[ key ] );

		this.x = 0;
		this.y = 0;
		this.z = 0;
		this.vx = 0;
		this.vy = 0;
		this.vz = 0;
		this.yaw = 0;
		this.px = 0;
		this.py = 0;
		this.pz = 0;
		this.pyaw = 0;

		this.intent = createIntent();
		this.prevIntent = { shoot: false, pass: false, jump: false, block: false, steal: false, screen: false };
		this.action = null;
		this.controlled = false;
		this.assist = 1; // help sliding on defense, set for the user by difficulty

		this.hand = profile.leftHanded ? 1 : - 1; // +1 left, -1 right
		this.strongHand = this.hand;
		this.stamina = 1;
		this.fatigue = 0; // slow, game-long tiredness
		this.boost = 0; // seconds of burst left after a dribble move
		this.boostPower = 0;
		this.combo = 0;
		this.comboTimer = 0;
		this.slow = 0; // seconds of slowdown after contact
		this.stance = false;
		this.setTime = 0; // how long the feet have been planted
		this.lastContact = 0;
		this.usedDribble = false;
		this.cooldown = { steal: 0, block: 0, pickup: 0, pass: 0, screen: 0, move: 0 };
		this.stats = createStats();
		this.squeak = 0;
		this.hot = 0;
		this.emote = null; // { kind, t, duration }, cosmetic only
		this.outOfGame = false;

	}

	get grounded() {

		return this.y <= 0.0001 && this.vy <= 0;

	}

	get speed() {

		return Math.hypot( this.vx, this.vz );

	}

	get busy() {

		return this.action !== null;

	}

	place( x, z, yaw = this.yaw ) {

		this.x = this.px = x;
		this.z = this.pz = z;
		this.y = this.py = 0;
		this.yaw = this.pyaw = yaw;
		this.vx = this.vy = this.vz = 0;
		this.action = null;
		this.boost = 0;
		this.slow = 0;

	}

	setAction( type, duration, data ) {

		this.action = Object.assign( { type, t: 0, duration }, data );
		return this.action;

	}

	storePrevious() {

		this.px = this.x;
		this.py = this.y;
		this.pz = this.z;
		this.pyaw = this.yaw;

	}

	faceTowards( x, z, rate = this.body.turn ) {

		const dx = x - this.x, dz = z - this.z;
		if ( dx * dx + dz * dz < 1e-4 ) return;
		this.turnTo( Math.atan2( dx, dz ), rate );

	}

	turnTo( yaw, rate ) {

		const d = angleDiff( this.yaw, yaw );
		this.yaw += clamp( d, - rate * DT, rate * DT );

	}

	/** Forward unit vector is ( sin yaw, cos yaw ); left is ( cos yaw, -sin yaw ). */
	localToWorld( side, forward, out ) {

		const s = Math.sin( this.yaw ), c = Math.cos( this.yaw );
		out.x = this.x + s * forward + c * side;
		out.z = this.z + c * forward - s * side;
		return out;

	}

	/** Highest speed for the current situation. */
	topSpeed( hasBall, moveAngle ) {

		const it = this.intent, b = this.body;
		let top;

		if ( this.stance ) {

			top = b.slide * this.assist;

		} else {

			const wantSprint = it.sprint && this.stamina > 0.04;
			top = wantSprint ? b.sprint : b.jog;
			// Running sideways or backwards is slower than running forwards.
			const off = Math.abs( moveAngle );
			if ( off > 0.9 ) top *= lerp( 1, 0.62, clamp01( ( off - 0.9 ) / 1.4 ) );

		}

		if ( hasBall ) top *= lerp( 0.8, 0.95, this.skill.handling );
		if ( this.boost > 0 ) top *= 1 + this.boostPower;
		if ( this.slow > 0 ) top *= 0.45;

		return top * lerp( 0.8, 1, smoothTired( this.stamina ) ) * ( 1 - 0.1 * this.fatigue );

	}

	/**
	 * Ground movement with limited traction. Velocity can only change as fast as the
	 * feet allow, which is what gives players weight on cuts and stops.
	 */
	locomote( hasBall, faceTarget ) {

		const it = this.intent;
		let mx = it.mx, mz = it.mz;
		const len = Math.hypot( mx, mz );
		if ( len > 1 ) {

			mx /= len;
			mz /= len;

		}

		const amount = Math.min( 1, len );
		const moveYaw = amount > 0.05 ? Math.atan2( mx, mz ) : this.yaw;
		const top = this.topSpeed( hasBall, angleDiff( this.yaw, moveYaw ) );
		let dvx = mx * top - this.vx, dvz = mz * top - this.vz;
		const dv = Math.hypot( dvx, dvz );

		if ( dv > 1e-5 ) {

			const speed = this.speed;
			const along = speed > 0.1 ? ( dvx * this.vx + dvz * this.vz ) / ( dv * speed ) : 1;
			let limit = along < 0 ? this.body.brake : this.body.accel;
			// It is harder to accelerate when already near top speed.
			if ( along > 0 ) limit *= lerp( 1.15, 0.45, clamp01( speed / this.body.sprint ) );
			if ( this.stance ) limit *= 1.12;
			if ( this.boost > 0 ) limit *= 1.35;
			limit *= lerp( 0.78, 1, smoothTired( this.stamina ) );
			const k = Math.min( 1, limit * DT / dv );
			dvx *= k;
			dvz *= k;
			this.vx += dvx;
			this.vz += dvz;

			// Hard direction changes make the soles squeak.
			if ( along < - 0.35 && speed > 3.1 && dv > 4.2 && this.squeak <= 0 ) this.squeak = SQUEAK;

		}

		// Facing
		if ( it.face ) {

			this.turnTo( Math.atan2( it.faceX - this.x, it.faceZ - this.z ), this.body.turn );

		} else if ( this.stance && faceTarget ) {

			this.faceTowards( faceTarget.x, faceTarget.z, this.body.turn * 1.2 );

		} else if ( this.speed > 0.7 && amount > 0.05 ) {

			this.turnTo( Math.atan2( this.vx, this.vz ), this.body.turn );

		} else if ( faceTarget ) {

			this.faceTowards( faceTarget.x, faceTarget.z, this.body.turn * 0.55 );

		}

		this.setTime = this.speed < 0.55 ? this.setTime + DT : 0;

	}

	integrate() {

		this.x += this.vx * DT;
		this.z += this.vz * DT;

		if ( this.y > 0 || this.vy > 0 ) {

			this.y += this.vy * DT;
			this.vy -= GRAVITY * DT;

			if ( this.y <= 0 ) {

				this.y = 0;
				this.vy = 0;
				return true;

			}

		}

		return false;

	}

	leap( height ) {

		const tired = lerp( 0.72, 1, smoothTired( this.stamina ) );
		this.vy = Math.sqrt( 2 * GRAVITY * Math.max( 0.05, height * tired ) );
		this.y = Math.max( this.y, 0.0002 );
		this.stamina = Math.max( 0, this.stamina - 0.035 );

	}

	tickTimers( hasBall ) {

		for ( const k in this.cooldown ) if ( this.cooldown[ k ] > 0 ) this.cooldown[ k ] -= DT;
		if ( this.boost > 0 ) this.boost -= DT;
		if ( this.slow > 0 ) this.slow -= DT;
		if ( this.squeak > 0 ) this.squeak -= DT;
		if ( this.lastContact > 0 ) this.lastContact -= DT;
		if ( this.comboTimer > 0 ) this.comboTimer -= DT;
		else this.combo = 0;

		const effort = clamp01( ( this.speed - this.body.jog ) / Math.max( 0.5, this.body.sprint - this.body.jog ) );
		const drain = 0.075 * effort * ( hasBall ? 1.1 : 1 ) + ( this.stance ? 0.012 : 0 );
		const recover = ( 1 - effort ) * lerp( 0.03, 0.085, clamp01( 1 - this.speed / this.body.jog ) ) * ( 1 - 0.45 * this.fatigue );
		this.stamina = clamp( this.stamina + ( recover - drain ) / this.body.stamina * DT, 0, 1 );
		this.fatigue = clamp( this.fatigue + ( effort * 0.0032 - 0.0006 ) * DT, 0, 0.75 );
		this.hot = approach( this.hot, 0, DT * 0.03 );

	}

	/** Slows the player down smoothly, for actions that plant the feet. */
	brake( rate ) {

		const k = dampK( rate, DT );
		this.vx -= this.vx * k;
		this.vz -= this.vz * k;

	}

	/** World position of the defending hand, used for steals, blocks and tips. */
	handPosition( out ) {

		const a = this.action;
		const b = this.body;

		if ( a && ( a.type === 'block' || a.type === 'jump' ) ) {

			const lift = clamp01( a.t / 0.18 ) * clamp01( ( a.duration + 0.25 - a.t ) / 0.2 );
			this.localToWorld( 0, 0.3, out );
			out.y = this.y + lerp( b.reach * 0.62, b.reach, lift );

		} else if ( a && a.type === 'steal' ) {

			const ext = Math.sin( clamp01( a.t / a.duration ) * Math.PI );
			this.localToWorld( a.side * 0.12, lerp( 0.3, b.armReach + 0.1, ext ), out );
			out.y = this.y + a.height;

		} else {

			this.localToWorld( 0, 0.35, out );
			out.y = this.y + ( this.stance ? b.reach * 0.5 : b.reach * 0.42 );

		}

		return out;

	}

}

/** Stamina only hurts once it is low. */
export function smoothTired( stamina ) {

	const t = clamp01( stamina / 0.45 );
	return t * ( 2 - t );

}
