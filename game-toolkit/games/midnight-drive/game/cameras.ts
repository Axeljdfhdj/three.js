/**
 * Driving cameras for the toolkit's CameraDirector:
 *  - ChaseCamera: spring-damped third-person follow that swings towards the velocity while
 *    drifting, speed-dependent distance + FOV, collision pull-in, look-back and manual orbit.
 *  - CockpitCamera: driver's eye inside the car with head lean into turns, G-force bob and FOV.
 *  - OrbitShowcase: slow orbit around a point (menus / garage backdrop).
 * Both driving modes add speed shake through `director.shake`.
 */
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import type { CameraMode, CameraPose } from '@gtk/camera';
import type { CameraShake } from '@gtk/camera';
import type { PhysicsWorld } from '@gtk/physics';
import type { Vehicle } from '../vehicles/Vehicle.ts';
import type { CarModel } from '../vehicles/carModel.ts';

const _v = new Vector3(), _v2 = new Vector3(), _look = new Vector3(), _m = new Matrix4(), _q = new Quaternion(), _up = new Vector3( 0, 1, 0 );
const _tilt = new Quaternion().setFromAxisAngle( new Vector3( 1, 0, 0 ), - 0.025 );
const WORLD_ONLY = ( 0xffff << 16 ) | 0x0002;

export interface DriveTarget {
	vehicle: Vehicle;
	model: CarModel;
}

export class ChaseCamera implements CameraMode {

	readonly name = 'chase';
	yaw = 0;
	pitch = 0;
	target: DriveTarget | null = null;
	baseFov = 66;
	/** -1..1 manual orbit (right stick / drag), decays back to 0. */
	orbit = 0;
	lookBack = false;
	private camYaw = 0;
	private pos = new Vector3();
	private vel = new Vector3();
	private ready = false;
	private fov = 66;
	private physics: PhysicsWorld;
	private shake: CameraShake;

	constructor( physics: PhysicsWorld, shake: CameraShake ) {

		this.physics = physics;
		this.shake = shake;

	}

	snap(): void {

		this.ready = false;

	}

	enter(): void {

		this.ready = false;

	}

	update( dt: number, out: CameraPose ): void {

		const t = this.target;
		if ( ! t ) return;
		const v = t.vehicle;
		const car = v.object.position;
		const heading = v.heading;
		const kmh = v.kmh;
		// aim between heading and travel direction: a drifting car is shown from the side a bit
		const lin = v.entry.body.linvel();
		const speed = Math.hypot( lin.x, lin.z );
		let desired = heading;
		if ( speed > 4 && v.speed > 0 ) {

			const velYaw = Math.atan2( lin.x, lin.z );
			desired = heading + angleDiff( velYaw, heading ) * 0.55;

		}

		if ( v.speed < - 1 ) desired = heading; // reversing: stay behind the car
		desired += this.orbit * Math.PI * 0.75 + ( this.lookBack ? Math.PI : 0 );
		if ( ! this.ready ) this.camYaw = desired;
		const k = this.lookBack ? 1 : 1 - Math.exp( - dt * ( 3.2 + Math.min( 3, speed * 0.05 ) ) );
		this.camYaw += angleDiff( desired, this.camYaw ) * k;
		this.yaw = this.camYaw + Math.PI;

		const dist = 5.6 + Math.min( 1.8, kmh / 140 ) + v.spec.body.length * 0.35;
		const height = 1.9 + v.spec.body.height * 0.5 + Math.min( 0.5, kmh / 400 );
		const goal = _v.set( car.x - Math.sin( this.camYaw ) * dist, car.y + height, car.z - Math.cos( this.camYaw ) * dist );

		// collision: keep the camera in front of walls between car and goal
		const from = _v2.set( car.x, car.y + 1.2, car.z );
		const dir = _look.subVectors( goal, from );
		const len = dir.length();
		dir.divideScalar( len || 1 );
		const hit = this.physics.raycast( from, dir, len, { groups: WORLD_ONLY, excludeBody: v.entry.body } );
		if ( hit && hit.distance < len ) goal.copy( from ).addScaledVector( dir, Math.max( 1.2, hit.distance - 0.4 ) );

		if ( ! this.ready ) {

			this.pos.copy( goal );
			this.vel.set( 0, 0, 0 );
			this.ready = true;

		}

		// critically damped spring
		const w = 9;
		const x = _v2.subVectors( this.pos, goal );
		const a = x.multiplyScalar( - w * w ).addScaledVector( this.vel, - 2 * w );
		this.vel.addScaledVector( a, dt );
		this.pos.addScaledVector( this.vel, dt );
		// never let the spring lag behind more than 4 m (high-speed crashes, teleports)
		if ( this.pos.distanceTo( goal ) > 4 ) this.pos.lerp( goal, 0.5 );
		if ( this.pos.y < car.y + 0.6 ) this.pos.y = car.y + 0.6;

		out.position.copy( this.pos );
		const lookAt = _look.set( car.x, car.y + 1.0 + v.spec.body.height * 0.35, car.z ).addScaledVector( v.forward( _v ), this.lookBack ? - 3 : 2.5 );
		_m.lookAt( out.position, lookAt, _up );
		out.quaternion.setFromRotationMatrix( _m );
		this.pitch = 0;

		// speed FOV (+ nitro)
		const targetFov = this.baseFov + Math.min( 22, kmh * 0.075 ) + ( v.nitroActive ? 8 : 0 );
		this.fov += ( targetFov - this.fov ) * Math.min( 1, dt * 3 );
		out.fov = this.fov;

		this.orbit *= Math.exp( - dt * 1.5 );
		if ( kmh > 150 ) this.shake.add( Math.min( 0.05, ( kmh - 150 ) / 3000 ) * dt * 60 * ( v.nitroActive ? 1.8 : 1 ) * 0.25 );

	}

}

export class CockpitCamera implements CameraMode {

	readonly name = 'cockpit';
	yaw = 0;
	pitch = 0;
	target: DriveTarget | null = null;
	baseFov = 74;
	lookBack = false;
	private lean = 0;
	private bob = 0;
	private prevVel = new Vector3();
	private fov = 74;
	private shake: CameraShake;

	constructor( shake: CameraShake ) {

		this.shake = shake;

	}

	enter(): void {

		if ( this.target ) this.target.model.cockpit = true;

	}

	exit(): void {

		if ( this.target ) this.target.model.cockpit = false;

	}

	update( dt: number, out: CameraPose ): void {

		const t = this.target;
		if ( ! t ) return;
		const v = t.vehicle;
		const obj = v.object;
		// longitudinal G → head bob (brake pushes forward)
		const lin = v.entry.body.linvel();
		const accel = dt > 0 ? ( ( lin.x - this.prevVel.x ) * Math.sin( v.heading ) + ( lin.z - this.prevVel.z ) * Math.cos( v.heading ) ) / dt : 0;
		this.prevVel.set( lin.x, lin.y, lin.z );
		this.bob += ( MathUtils.clamp( - accel * 0.006, - 0.06, 0.06 ) - this.bob ) * Math.min( 1, dt * 6 );
		this.lean += ( - v.steerAngle * 0.5 - this.lean ) * Math.min( 1, dt * 4 );

		_v.copy( t.model.eye );
		_v.z += this.bob;
		obj.localToWorld( out.position.copy( _v ) );
		_q.setFromAxisAngle( _up, Math.PI + this.lean + ( this.lookBack ? Math.PI : 0 ) );
		out.quaternion.copy( obj.quaternion ).multiply( _q );
		// slight downward tilt to see the dash
		out.quaternion.multiply( _tilt );
		this.yaw = v.heading + Math.PI;
		const targetFov = this.baseFov + Math.min( 16, v.kmh * 0.06 ) + ( v.nitroActive ? 6 : 0 );
		this.fov += ( targetFov - this.fov ) * Math.min( 1, dt * 3 );
		out.fov = this.fov;
		if ( v.kmh > 130 ) this.shake.add( Math.min( 0.04, ( v.kmh - 130 ) / 3500 ) * dt * 60 * 0.25 );

	}

}

/** Slow orbit for the main menu / garage backdrop. */
export class OrbitShowcase implements CameraMode {

	readonly name = 'showcase';
	yaw = 0;
	pitch = 0;
	center = new Vector3();
	radius = 7;
	height = 2.2;
	speed = 0.12;
	fov = 45;
	/** Shifts the subject to the right of the screen (metres), e.g. beside a menu panel. */
	shift = 0;
	/** Raises the look target (negative = subject appears higher on screen). */
	lift = 0;
	private angle = 0.6;

	update( dt: number, out: CameraPose ): void {

		this.angle += dt * this.speed;
		out.position.set( this.center.x + Math.sin( this.angle ) * this.radius, this.center.y + this.height, this.center.z + Math.cos( this.angle ) * this.radius );
		_v.copy( this.center ).setY( this.center.y + 0.6 + this.lift );
		_v.x -= Math.cos( this.angle ) * this.shift;
		_v.z += Math.sin( this.angle ) * this.shift;
		_m.lookAt( out.position, _v, _up );
		out.quaternion.setFromRotationMatrix( _m );
		out.fov = this.fov;

	}

}

export function angleDiff( a: number, b: number ): number {

	return MathUtils.euclideanModulo( a - b + Math.PI, Math.PI * 2 ) - Math.PI;

}
