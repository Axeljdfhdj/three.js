/**
 * AI racer driving a real physics Vehicle around a Route: pure-pursuit steering on the racing
 * line, speed planning from the curvature ahead (braking distance), nitro on straights,
 * traffic avoidance by line offset, light rubber-banding and stuck/flip recovery.
 */
import { Vector3 } from 'three';
import type { Vehicle } from '../vehicles/Vehicle.ts';
import { RouteTracker, type Route } from './route.ts';
import { angleDiff } from '../game/cameras.ts';

const _p = new Vector3(), _d = new Vector3();

export interface RacerOptions {
	/** 0.8 (easy) .. 1.1 (hard): scales cornering grip budget and top speed use. */
	skill: number;
	/** lateral offset from the racing line (m) so cars don't stack on one line */
	lineOffset: number;
}

export class RacerAI {

	readonly vehicle: Vehicle;
	readonly tracker: RouteTracker;
	skill: number;
	lineOffset: number;
	/** set by the race: >0 when behind the player (m), <0 ahead */
	gapToPlayer = 0;
	enabled = false;
	private stuck = 0;
	private reverseTimer = 0;
	private flipTimer = 0;

	constructor( vehicle: Vehicle, route: Route, opts: RacerOptions ) {

		this.vehicle = vehicle;
		this.tracker = new RouteTracker( route );
		this.skill = opts.skill;
		this.lineOffset = opts.lineOffset;

	}

	/** Call before the vehicle's fixedUpdate. `others` are cars to avoid (positions). */
	fixedUpdate( dt: number, others: Vector3[] ): void {

		const v = this.vehicle, ctl = v.controls;
		const route = this.tracker.route;
		this.tracker.update( v.position );
		if ( ! this.enabled || this.tracker.finished ) {

			ctl.throttle = 0;
			ctl.brake = this.tracker.finished ? 0.4 : 0;
			ctl.steer = 0;
			ctl.nitro = false;
			ctl.handbrake = false;
			return;

		}

		const n = route.points.length;
		const speed = Math.max( 0, v.speed );
		const at = ( i: number ) => route.closed ? ( ( i % n ) + n ) % n : Math.min( n - 1, i );

		// ---- target point (pure pursuit) with lateral offset + traffic avoidance
		const look = 7 + speed * 0.55;
		const idx = at( this.tracker.index + Math.round( look / 3 ) );
		const p = route.points[ idx ], pn = route.points[ at( idx + 1 ) ];
		_d.subVectors( pn, p ).normalize();
		let offset = this.lineOffset;
		const fwd = v.forward( _p );
		for ( const o of others ) {

			const dx = o.x - v.position.x, dz = o.z - v.position.z;
			const ahead = dx * fwd.x + dz * fwd.z;
			if ( ahead < 2 || ahead > 28 ) continue;
			const lat = dx * fwd.z - dz * fwd.x; // + = obstacle to the left... (x left in chassis)
			if ( Math.abs( lat - offset ) < 2.6 ) offset += lat > offset ? - 3.2 : 3.2;

		}

		offset = Math.max( - 5, Math.min( 5, offset ) );
		const tx = p.x + _d.z * offset, tz = p.z - _d.x * offset;
		const targetYaw = Math.atan2( tx - v.position.x, tz - v.position.z );
		const err = angleDiff( targetYaw, v.heading );
		ctl.steer = Math.max( - 1, Math.min( 1, - err * 2.4 ) );

		// ---- speed planning: min over the next 160 m of sqrt(vmax² + 2·b·d)
		const grip = 0.9 * this.skill;
		const brakeDecel = 7.5 * this.skill;
		let target = 90;
		for ( let k = 0; k < 54; k ++ ) {

			const i = at( this.tracker.index + k );
			const d = k * 3;
			const vm = route.vmax[ i ] * Math.sqrt( grip ) * 1.05;
			target = Math.min( target, Math.sqrt( vm * vm + 2 * brakeDecel * d ) );

		}

		// rubber band: up to ±8%
		target *= 1 + Math.max( - 0.08, Math.min( 0.08, this.gapToPlayer / 1500 ) );
		if ( this.reverseTimer > 0 ) {

			this.reverseTimer -= dt;
			ctl.throttle = 0;
			ctl.brake = 1;
			ctl.steer = - ctl.steer;
			ctl.nitro = false;
			return;

		}

		if ( speed < target - 1 ) {

			ctl.throttle = 1;
			ctl.brake = 0;

		} else if ( speed > target + 1.5 ) {

			ctl.throttle = 0;
			ctl.brake = Math.min( 1, ( speed - target ) / 6 );

		} else {

			ctl.throttle = 0.4;
			ctl.brake = 0;

		}

		ctl.handbrake = false;
		ctl.nitro = target > speed + 12 && speed > 18 && Math.abs( err ) < 0.08 && v.nitro > 0.25;

		// ---- recovery
		if ( speed < 1.2 && ctl.throttle > 0.5 ) {

			this.stuck += dt;
			if ( this.stuck > 2.2 ) {

				this.reverseTimer = 1.3;
				this.stuck = 0;

			}

		} else this.stuck = Math.max( 0, this.stuck - dt );

		if ( v.flipped || this.tracker.offLine > 30 ) {

			this.flipTimer += dt;
			if ( this.flipTimer > 2.5 ) {

				this.flipTimer = 0;
				this.resetToLine();

			}

		} else this.flipTimer = 0;

	}

	resetToLine(): void {

		const r = this.tracker.route;
		const i = this.tracker.index, n = r.points.length;
		const p = r.points[ i ], q = r.points[ r.closed ? ( i + 2 ) % n : Math.min( n - 1, i + 2 ) ];
		this.vehicle.reset( _p.set( p.x, 0.7, p.z ), Math.atan2( q.x - p.x, q.z - p.z ) );

	}

}
