/**
 * Drivable car on top of Rapier's DynamicRayCastVehicleController: raycast suspension per
 * wheel, combined tire friction (so weight transfer and wheelspin emerge from physics), plus a
 * drivetrain (torque curve, automatic gearbox, reverse), brakes, handbrake drift, nitro,
 * aerodynamic drag/downforce, stability helpers and impact detection for damage.
 *
 * Chassis space: +Z forward, +Y up, +X left. Wheels: 0 FL, 1 FR, 2 RL, 3 RR.
 */
import { Group, Quaternion, Vector3, type Object3D } from 'three';
import type { DynamicRayCastVehicleController } from '@dimforge/rapier3d-compat';
import { EventBus } from '@gtk/core';
import type { PhysicsEntry, PhysicsWorld } from '@gtk/physics';
import { noUpgrades, type CarSpec, type UpgradeLevels } from './specs.ts';

export interface VehicleControls {
	/** 0..1 */
	throttle: number;
	/** 0..1 — brakes, or reverse when stopped. */
	brake: number;
	/** -1 (left) .. 1 (right) */
	steer: number;
	handbrake: boolean;
	nitro: boolean;
}

export interface VehicleEvents {
	/** strength in m/s of sudden velocity change; dir is the impact direction in chassis space. */
	impact: { strength: number; dir: Vector3; other: string | null };
	shift: { gear: number };
	landed: { airTime: number };
}

/** Collision groups: car chassis = 1, world = 2, traffic = 4. Wheel rays ignore cars. */
export const GROUP_CAR = 0x0001, GROUP_WORLD = 0x0002, GROUP_TRAFFIC = 0x0004;
const groups = ( member: number, filter: number ) => ( member << 16 ) | filter;
export const CHASSIS_GROUPS = groups( GROUP_CAR, GROUP_CAR | GROUP_WORLD | GROUP_TRAFFIC );
export const WORLD_GROUPS = groups( GROUP_WORLD, GROUP_CAR | GROUP_TRAFFIC );
export const TRAFFIC_GROUPS = groups( GROUP_TRAFFIC, GROUP_CAR | GROUP_WORLD | GROUP_TRAFFIC );
/** Suspension rays only see the world. */
const RAY_GROUPS = groups( 0xffff, GROUP_WORLD );

const PARKED: VehicleControls = { throttle: 0, brake: 1, steer: 0, handbrake: true, nitro: false };
const _v = new Vector3(), _f = new Vector3(), _up = new Vector3(), _right = new Vector3(), _q = new Quaternion();
const torqueCurve = ( x: number, peak: number ) => {

	// smooth hump: ~0.55 at idle, 1 at the peak, ~0.72 at redline
	const t = x < peak ? x / peak : ( x - peak ) / ( 1 - peak );
	return x < peak ? 0.55 + 0.45 * Math.sin( t * Math.PI / 2 ) : 1 - 0.28 * t * t;

};

export class Vehicle {

	readonly spec: CarSpec;
	readonly entry: PhysicsEntry;
	readonly controller: DynamicRayCastVehicleController;
	/** Interpolated render root (the car model is added as a child). */
	readonly object: Group;
	readonly events = new EventBus<VehicleEvents>();
	readonly controls: VehicleControls = { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false };
	upgrades: UpgradeLevels;

	rpm: number;
	/** -1 reverse, 1..n forward. */
	gear = 1;
	/** Signed forward speed in m/s. */
	speed = 0;
	/** Angle between heading and velocity (rad, signed). */
	slipAngle = 0;
	drifting = false;
	/** 0..1 nitro tank. */
	nitro = 1;
	nitroActive = false;
	/** 0..1 */
	damage = 0;
	/** Per wheel 0..1: how much the tire is sliding (skid marks / smoke / screech). */
	readonly wheelSlip = [ 0, 0, 0, 0 ];
	readonly wheelContact = [ false, false, false, false ];
	airTime = 0;
	/** Disable to freeze inputs (countdowns, menus). */
	inputEnabled = true;
	/** wheelspin when launching hard: grows with torque per tonne (hatch ≈ 0, hypercar ≈ 0.9) */
	private launchSpin = 0;
	/** Steering actually applied (rad), for the cockpit wheel. */
	steerAngle = 0;
	readonly wheelPositions: Vector3[] = [ 0, 1, 2, 3 ].map( () => new Vector3() );

	private physics: PhysicsWorld;
	private shiftTimer = 0;
	private lastVel = new Vector3();
	private impactCooldown = 0;
	private wheelLocal: Vector3[] = [];
	private driven: number[];
	private driveSplit: number[];

	constructor( physics: PhysicsWorld, spec: CarSpec, position: Vector3, heading = 0, upgrades: UpgradeLevels = noUpgrades() ) {

		this.physics = physics;
		this.spec = spec;
		this.upgrades = upgrades;
		this.rpm = spec.engine.idleRpm;
		const b = spec.body;
		this.object = new Group();
		this.object.name = 'vehicle:' + spec.id;
		this.object.position.copy( position );
		this.object.quaternion.setFromAxisAngle( _up.set( 0, 1, 0 ), heading );

		// Chassis box from the body bottom (clearance) to roughly the belt line; the cabin is
		// not part of the collider so cars do not snag on low ceilings.
		// The collider bottom sits a little above the visual body bottom so a fully compressed
		// suspension never drags the chassis on the road.
		const bottom = b.clearance + 0.07;
		const halfH = ( b.height * 0.62 - bottom ) / 2;
		const bodyBottom = bottom - b.wheelRadius; // relative to the axle line (body origin)
		this.entry = physics.addBody( this.object, {
			type: 'dynamic',
			shape: { type: 'box', halfExtents: [ b.width / 2 - 0.04, halfH, b.length / 2 - 0.05 ] },
			offset: new Vector3( 0, bodyBottom + halfH, 0 ),
			friction: 0.12, restitution: 0.15, ccd: true, canSleep: false,
			collisionGroups: CHASSIS_GROUPS, linearDamping: 0.02, angularDamping: 0.35,
			userData: { kind: 'vehicle', vehicle: this }
		} );
		const { R } = physics;
		// Low centre of mass between the axles gives believable weight transfer without flips.
		const m = spec.mass, w = b.width, l = b.length, hh = b.height * 0.7;
		this.entry.collider.setMassProperties( m, { x: 0, y: spec.comHeight - 0.05, z: 0.05 },
			{ x: m * ( hh * hh + l * l ) / 12, y: m * ( w * w + l * l ) / 12, z: m * ( w * w + hh * hh ) / 12 }, { x: 0, y: 0, z: 0, w: 1 } );

		this.controller = physics.world.createVehicleController( this.entry.body );
		this.controller.indexUpAxis = 1;
		this.controller.setIndexForwardAxis = 2;
		const s = spec.suspension;
		const halfTrack = b.track / 2, halfBase = b.wheelbase / 2;
		const hardpointY = s.rest * 0.5; // suspension top above the axle line at rest
		const pos = [ [ halfTrack, halfBase ], [ - halfTrack, halfBase ], [ halfTrack, - halfBase ], [ - halfTrack, - halfBase ] ];
		for ( const [ x, z ] of pos ) {

			this.controller.addWheel( { x, y: hardpointY, z }, { x: 0, y: - 1, z: 0 }, { x: - 1, y: 0, z: 0 }, s.rest, b.wheelRadius );
			this.wheelLocal.push( new Vector3( x, hardpointY, z ) );

		}

		this.driven = spec.drive === 'FWD' ? [ 0, 1 ] : spec.drive === 'RWD' ? [ 2, 3 ] : [ 0, 1, 2, 3 ];
		this.launchSpin = Math.min( 0.9, Math.max( 0, ( spec.engine.torque / spec.mass - 0.24 ) * 4 ) ) * ( spec.drive === 'AWD' ? 0.6 : 1 );
		this.driveSplit = spec.drive === 'AWD' ? [ 0.18, 0.18, 0.32, 0.32 ] : [ 0.5, 0.5, 0.5, 0.5 ];
		this.applySetup();
		void R;

	}

	/** Re-applies suspension / tire parameters (after upgrades). */
	applySetup(): void {

		const { spec, controller: c, upgrades: u } = this;
		const s = spec.suspension;
		const grip = spec.grip * ( 1 + 0.06 * u.tires );
		const stiff = s.stiffness * ( 1 + 0.08 * u.suspension );
		for ( let i = 0; i < 4; i ++ ) {

			c.setWheelSuspensionStiffness( i, stiff );
			c.setWheelSuspensionCompression( i, s.compression );
			c.setWheelSuspensionRelaxation( i, s.relaxation );
			c.setWheelMaxSuspensionTravel( i, Math.min( s.travel, spec.body.clearance + 0.05 ) );
			c.setWheelMaxSuspensionForce( i, spec.mass * 40 );
			c.setWheelFrictionSlip( i, grip );
			c.setWheelSideFrictionStiffness( i, spec.sideGrip[ i < 2 ? 0 : 1 ] );

		}

	}

	get position(): Vector3 {

		return this.object.position;

	}

	get kmh(): number {

		return Math.abs( this.speed ) * 3.6;

	}

	/** Forward direction in world space (render-interpolated). */
	forward( out = new Vector3() ): Vector3 {

		return out.set( 0, 0, 1 ).applyQuaternion( this.object.quaternion );

	}

	get heading(): number {

		const f = this.forward( _f );
		return Math.atan2( f.x, f.z );

	}

	get maxNitroSeconds(): number {

		return this.spec.nitro.seconds * ( 1 + 0.3 * this.upgrades.nitro );

	}

	/** Physics step. Call from a fixedUpdate that runs before PhysicsWorld (priority < 100). */
	fixedUpdate( dt: number ): void {

		const { spec, controller: c, entry } = this;
		const body = entry.body;
		const ctl = this.inputEnabled ? this.controls : PARKED;
		const rot = body.rotation();
		_q.set( rot.x, rot.y, rot.z, rot.w );
		const fwd = _f.set( 0, 0, 1 ).applyQuaternion( _q );
		const up = _up.set( 0, 1, 0 ).applyQuaternion( _q );
		const lv = body.linvel();
		const vel = _v.set( lv.x, lv.y, lv.z );
		this.speed = vel.dot( fwd );
		const absSpeed = Math.abs( this.speed );

		// ---- impact detection: sudden velocity change since last step (gravity / brakes are < 0.4 m/s per step)
		this.impactCooldown -= dt;
		const dv = _right.copy( vel ).sub( this.lastVel );
		const horizontal = Math.hypot( dv.x, dv.z ), vertical = Math.abs( dv.y );
		const strength = Math.max( horizontal, vertical * 0.35 );
		if ( strength > 2.2 && this.impactCooldown <= 0 ) {

			this.impactCooldown = 0.25;
			const local = dv.clone().negate().applyQuaternion( _q.clone().invert() ).normalize();
			this.damage = Math.min( 1, this.damage + Math.min( 0.35, ( strength - 2 ) * 0.022 * ( 1500 / spec.mass ) ** 0.5 ) );
			this.events.emit( 'impact', { strength, dir: local, other: null } );

		}

		this.lastVel.copy( vel );

		// ---- slip angle (only meaningful when moving)
		const lateral = vel.dot( _right.set( 1, 0, 0 ).applyQuaternion( _q ) );
		this.slipAngle = absSpeed > 3 ? Math.atan2( lateral, Math.max( 0.5, Math.abs( this.speed ) ) ) : 0;

		// ---- gearbox
		const radius = spec.body.wheelRadius;
		let throttle = ctl.throttle, brake = ctl.brake;
		if ( ! this.inputEnabled ) {

			// parked (menus / countdown): hold on the brakes, stay in first
			if ( this.gear === - 1 ) this.gear = 1;

		} else if ( this.gear === - 1 ) {

			// in reverse the brake pedal drives backwards and the throttle brakes
			if ( throttle > 0.1 && this.speed > - 1.5 ) this.gear = 1;
			else {

				[ throttle, brake ] = [ brake, throttle ];

			}

		} else if ( brake > 0.1 && throttle < 0.1 && this.speed < 0.8 ) {

			this.gear = - 1;
			[ throttle, brake ] = [ brake, 0 ];

		}

		const ratio = this.gear === - 1 ? spec.reverseRatio : spec.gears[ this.gear - 1 ];
		const wheelRpm = ( absSpeed / radius ) * 60 / ( Math.PI * 2 );
		let rpm = wheelRpm * ratio * spec.finalDrive;
		const drivenSlip = this.driven.reduce( ( a, i ) => a + this.wheelSlip[ i ], 0 ) / this.driven.length;
		// clutch slip at launch, and revs flaring when the driven wheels spin
		const flare = spec.engine.idleRpm + throttle * ( spec.engine.redline * 0.55 ) * ( this.gear === 1 || this.gear === - 1 ? 1 : 0.35 );
		rpm = Math.max( rpm, absSpeed < 6 ? flare : spec.engine.idleRpm, drivenSlip > 0.35 ? rpm + drivenSlip * throttle * 2500 : 0 );
		rpm = Math.min( rpm, spec.engine.redline * 1.02 );
		this.rpm += ( rpm - this.rpm ) * Math.min( 1, dt * 14 );

		this.shiftTimer -= dt;
		if ( this.gear > 0 && this.shiftTimer <= 0 ) {

			const r = this.rpm / spec.engine.redline;
			if ( r > 0.92 && this.gear < spec.gears.length && throttle > 0.2 ) this.shift( this.gear + 1 );
			else if ( this.gear > 1 ) {

				const lower = wheelRpm * spec.gears[ this.gear - 2 ] * spec.finalDrive / spec.engine.redline;
				if ( lower < 0.7 && r < 0.45 ) this.shift( this.gear - 1 );

			}

		}

		// ---- engine force
		const u = this.upgrades;
		const shifting = this.shiftTimer > 0;
		const revLimited = this.rpm >= spec.engine.redline;
		let torque = spec.engine.torque * ( 1 + 0.09 * u.engine ) * torqueCurve( this.rpm / spec.engine.redline, spec.engine.peakAt ) * ( 1 - this.damage * 0.3 );
		torque *= shifting || revLimited ? 0 : throttle;
		let force = torque * ratio * spec.finalDrive * 0.86 / radius;
		// nitro
		this.nitroActive = ctl.nitro && this.nitro > 0 && throttle > 0.1 && this.gear > 0;
		if ( this.nitroActive ) {

			this.nitro = Math.max( 0, this.nitro - dt / this.maxNitroSeconds );
			const boost = spec.nitro.boost * ( 1 + 0.08 * u.nitro );
			force = Math.max( force, spec.mass * 3.5 ) * ( 1 + boost );

		}

		if ( this.gear === - 1 ) force = - Math.min( force, spec.mass * 4 ) * ( this.speed < - 9 ? 0 : 1 );
		for ( let i = 0; i < 4; i ++ ) c.setWheelEngineForce( i, this.driven.includes( i ) ? force * this.driveSplit[ i ] : 0 );

		// ---- brakes (engine braking when coasting) + handbrake
		const engineBrake = throttle < 0.05 ? spec.mass * 0.35 : 0;
		const brakeForce = brake * spec.brake;
		const hb = ctl.handbrake;
		for ( let i = 0; i < 4; i ++ ) {

			const front = i < 2;
			const b = brakeForce * ( front ? 1.15 : 0.85 ) + engineBrake * 0.25 + 0;
			// Rapier's brake is an impulse cap per step; the handbrake locks the rears
			c.setWheelBrake( i, b * dt + ( hb && ! front ? spec.mass * 4 * dt : 0 ) );

		}

		// rear lateral grip: handbrake and sustained drifts loosen it (assisted, controllable slides)
		const slipDeg = Math.abs( this.slipAngle ) * 57.3;
		if ( this.drifting ) this.drifting = slipDeg > 6 && absSpeed > 5;
		else this.drifting = slipDeg > 14 && absSpeed > 9;
		const rearBase = spec.sideGrip[ 1 ];
		let rear = rearBase;
		if ( hb ) rear = rearBase * spec.handbrakeGrip;
		else if ( this.drifting && throttle > 0.3 && spec.drive !== 'FWD' ) rear = rearBase * ( 0.58 + 0.2 * ( 1 - spec.stats.drift ) );
		const steerRate = 1 + 0.15 * u.suspension;
		for ( const i of [ 2, 3 ] ) {

			const cur = c.wheelSideFrictionStiffness( i ) ?? rearBase;
			c.setWheelSideFrictionStiffness( i, cur + ( rear - cur ) * Math.min( 1, dt * ( rear < cur ? 12 : 3 ) ) );

		}

		// ---- steering: speed-sensitive, rate-limited
		const maxSteer = spec.steer / ( 1 + absSpeed * 0.045 ) + ( this.drifting ? 0.12 : 0 );
		const target = - ctl.steer * maxSteer; // positive wheel steering turns left
		this.steerAngle += Math.max( - dt * 3.2 * steerRate, Math.min( dt * 3.2 * steerRate, target - this.steerAngle ) );
		c.setWheelSteering( 0, this.steerAngle );
		c.setWheelSteering( 1, this.steerAngle );

		// ---- aero: drag + downforce; stability torques
		const air = this.wheelContact.every( ( x ) => ! x );
		const dragF = spec.drag * absSpeed * absSpeed + 180 * ( absSpeed > 0.5 ? 1 : 0 );
		const vlen = vel.length();
		if ( vlen > 0.1 ) body.applyImpulse( { x: - vel.x / vlen * dragF * dt, y: - vel.y / vlen * dragF * dt * 0.3, z: - vel.z / vlen * dragF * dt }, true );
		const down = spec.downforce * absSpeed * absSpeed * dt;
		body.applyImpulse( { x: - up.x * down, y: - up.y * down, z: - up.z * down }, true );
		const av = body.angvel();
		const inertiaY = spec.mass * ( spec.body.width ** 2 + spec.body.length ** 2 ) / 12;
		if ( ! air ) {

			// yaw assist: extra rotation from steering while sliding so drifts can be held / caught
			let yawAssist = this.drifting ? - ctl.steer * 0.9 * Math.sign( this.speed ) : 0;
			// handbrake turn: kick the tail out (capped yaw rate keeps it catchable)
			if ( hb && absSpeed > 6 && Math.abs( av.y ) < 2.2 ) yawAssist += - ctl.steer * 2.6 * Math.sign( this.speed );
			// traction control: damp yaw when not drifting intentionally
			const yawDamp = ! this.drifting && ! hb ? - av.y * 0.6 : 0;
			const torqueY = ( yawAssist + yawDamp ) * inertiaY * dt;
			body.applyTorqueImpulse( { x: up.x * torqueY, y: up.y * torqueY, z: up.z * torqueY }, true );

		} else {

			// gentle self-righting / air control
			const right = _right.set( 1, 0, 0 ).applyQuaternion( _q );
			const roll = right.y, pitch = fwd.y;
			const k = spec.mass * dt * 1.2;
			body.applyTorqueImpulse( { x: ( fwd.x * roll - right.x * pitch ) * k, y: 0, z: ( fwd.z * roll - right.z * pitch ) * k }, true );

		}

		c.updateVehicle( dt, undefined, RAY_GROUPS );

		// ---- per-wheel state for effects
		let contacts = 0;
		for ( let i = 0; i < 4; i ++ ) {

			const contact = c.wheelIsInContact( i );
			this.wheelContact[ i ] = contact;
			if ( contact ) contacts ++;
			const side = Math.abs( c.wheelSideImpulse( i ) ?? 0 );
			const fwdImp = Math.abs( c.wheelForwardImpulse( i ) ?? 0 );
			let slip = 0;
			if ( contact && absSpeed > 2 ) {

				slip = Math.min( 1, Math.max( 0, slipDeg - 7 ) / 22 );
				if ( hb && i >= 2 ) slip = Math.max( slip, Math.min( 1, absSpeed / 12 ) );
				if ( brake > 0.85 && absSpeed > 14 ) slip = Math.max( slip, 0.45 );

			}

			if ( contact && this.driven.includes( i ) && throttle > 0.8 && absSpeed < 9 && this.gear === 1 ) slip = Math.max( slip, ( 1 - absSpeed / 9 ) * this.launchSpin );
			this.wheelSlip[ i ] = slip;
			void side; void fwdImp;

		}

		if ( contacts === 0 ) this.airTime += dt;
		else if ( this.airTime > 0 ) {

			if ( this.airTime > 0.45 ) this.events.emit( 'landed', { airTime: this.airTime } );
			this.airTime = 0;

		}

		// nitro refills slowly, faster while drifting
		if ( ! this.nitroActive ) this.nitro = Math.min( 1, this.nitro + dt * ( this.drifting ? 0.06 : 0.012 ) );

	}

	private shift( gear: number ): void {

		this.gear = gear;
		this.shiftTimer = 0.16;
		this.events.emit( 'shift', { gear } );

	}

	/** Wheel centre in chassis space (for the visual wheels), after suspension. */
	wheelLocalPosition( i: number, out: Vector3 ): Vector3 {

		const len = this.controller.wheelSuspensionLength( i ) ?? this.spec.suspension.rest;
		return out.copy( this.wheelLocal[ i ] ).setY( this.wheelLocal[ i ].y - len );

	}

	wheelSpin( i: number ): number {

		return this.controller.wheelRotation( i ) ?? 0;

	}

	/** Upright the car at a position and heading, killing all motion. */
	reset( position: Vector3, heading: number ): void {

		const body = this.entry.body;
		_q.setFromAxisAngle( _up.set( 0, 1, 0 ), heading );
		body.setTranslation( { x: position.x, y: position.y, z: position.z }, true );
		body.setRotation( { x: _q.x, y: _q.y, z: _q.z, w: _q.w }, true );
		body.setLinvel( { x: 0, y: 0, z: 0 }, true );
		body.setAngvel( { x: 0, y: 0, z: 0 }, true );
		this.entry.prevPos.copy( position );
		this.entry.prevRot.copy( _q );
		this.object.position.copy( position );
		this.object.quaternion.copy( _q );
		this.lastVel.set( 0, 0, 0 );
		this.gear = 1;
		this.rpm = this.spec.engine.idleRpm;
		this.steerAngle = 0;
		this.impactCooldown = 0.5;

	}

	/** True when lying on its side / roof. */
	get flipped(): boolean {

		return _up.set( 0, 1, 0 ).applyQuaternion( this.object.quaternion ).y < 0.35;

	}

	dispose(): void {

		this.physics.world.removeVehicleController( this.controller );
		this.physics.removeBody( this.entry );

	}

}

export type { Object3D };
