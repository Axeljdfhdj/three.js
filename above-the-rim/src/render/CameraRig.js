import { Vector3 } from 'three';
import { angleDiff, clamp, clamp01, dampK, lerp } from '../core/math.js';
import { COURT } from '../sim/constants.js';

export const CAMERAS = {
	action: { label: 'Action', note: 'Behind the play, facing the basket' },
	broadcast: { label: 'Broadcast', note: 'From the sideline' },
	follow: { label: 'Player', note: 'Over your shoulder' },
	tactical: { label: 'Tactical', note: 'High view of the floor' }
};

const _pos = new Vector3(), _look = new Vector3(), _off = new Vector3();

/** Game camera. Presets choose a shot, the player can orbit and zoom on top of it. */
export class CameraRig {

	constructor( camera ) {

		this.camera = camera;
		this.mode = 'action';
		this.pos = new Vector3( 0, 6, 16 );
		this.look = new Vector3( 0, 1, 0 );
		this.focus = new Vector3();
		this.orbitYaw = 0;
		this.orbitPitch = 0;
		this.zoom = 1;
		this.side = 1;
		this.sideBlend = 1;
		this.heading = 0; // smoothed yaw for the follow camera
		this.yaw = 0; // ground heading used for camera relative movement
		this.fov = 40;
		this.shake = 0;
		this.shakeAmount = 1;
		this.punch = 0;
		this.time = 0;
		this.snap = true;

	}

	cut() {

		this.snap = true;

	}

	kick( amount ) {

		this.shake = Math.min( 1, this.shake + amount );

	}

	orbit( dx, dy ) {

		this.orbitYaw = clamp( this.orbitYaw + dx, - Math.PI, Math.PI );
		this.orbitPitch = clamp( this.orbitPitch + dy, - 0.35, 0.6 );

	}

	resetOrbit() {

		this.orbitYaw = 0;
		this.orbitPitch = 0;
		this.zoom = 1;

	}

	/**
	 * @param {number} dt
	 * @param {Object} s - { user, ball, side, half, freethrow, defending }
	 */
	update( dt, s ) {

		this.time += dt;
		const k = this.snap ? 1 : dampK( 5, dt );
		const u = s.user || s.ball;
		const weight = s.user ? 0.42 : 0;
		const bx = clamp( s.ball.x, - 14.5, 14.5 ), bz = clamp( s.ball.z, - 8, 8 );
		_off.set( lerp( bx, u.x, weight ), 0, lerp( bz, u.z, weight ) );
		this.focus.lerp( _off, this.snap ? 1 : dampK( 4.2, dt ) );

		// Turn around only once the ball has crossed half court.
		if ( s.half ) this.side = 1;
		else if ( this.snap || s.ball.x * s.side > - 1.5 ) this.side = s.side;
		this.sideBlend = this.snap ? this.side : this.sideBlend + ( this.side - this.sideBlend ) * dampK( 3.2, dt );

		const f = this.focus, aspect = this.camera.aspect, narrow = aspect < 1.2 ? lerp( 1.5, 1, clamp01( ( aspect - 0.45 ) / 0.75 ) ) : 1;
		let fov = 40;

		switch ( this.mode ) {

			case 'broadcast':
				_look.set( clamp( f.x, - 9.5, 9.5 ) * 0.92, 1.0, f.z * 0.3 - 0.4 );
				_pos.set( _look.x * 0.82, 6.9, 16.2 );
				fov = 33;
				break;

			case 'tactical':
				_look.set( clamp( f.x, - 8.5, 8.5 ), 0, f.z * 0.25 );
				_pos.set( _look.x - this.sideBlend * 0.4, 16.5, 9.5 );
				fov = 38;
				break;

			case 'follow': {

				const tx = s.freethrow || ! s.defending ? s.side * COURT.hoopX : s.ball.x, tz = s.freethrow || ! s.defending ? 0 : s.ball.z;
				const dx = tx - u.x, dz = tz - u.z, d = Math.hypot( dx, dz );
				const want = Math.atan2( dx, dz );
				if ( d > 1.2 || this.snap ) this.heading += angleDiff( this.heading, want ) * ( this.snap ? 1 : dampK( lerp( 0.8, 3.4, clamp01( ( d - 1 ) / 4 ) ), dt ) );
				const sx = Math.sin( this.heading ), sz = Math.cos( this.heading );
				_look.set( u.x + sx * 2.6, 1.55 + u.y * 0.35, u.z + sz * 2.6 );
				_pos.set( u.x - sx * 4.3 - sz * 0.35, 2.75 + u.y * 0.3, u.z - sz * 4.3 + sx * 0.35 );
				fov = 52;
				break;

			}

			default: {

				// Swing around the side of the court when possession changes ends.
				const a = this.sideBlend * Math.PI / 2, dirX = Math.sin( a ), dirZ = - Math.cos( a );
				const x = f.x * 0.92;
				_look.set( clamp( x + dirX * 2.1, - 11.2, 11.2 ), 1.0, f.z * 0.66 + dirZ * 1.5 );
				_pos.set( _look.x - dirX * 11.6, 5.5, _look.z * 0.82 - dirZ * 11.6 );
				fov = 43;

			}

		}

		if ( s.freethrow && this.mode !== 'broadcast' && s.user && s.freethrow === s.user ) {

			_look.set( s.side * 11.6, 2.1, 0 );
			_pos.set( u.x - s.side * 4.6, 2.5, 0.75 );
			fov = 40;

		}

		// Player adjustments: rotate and scale the offset from the look target.
		_off.subVectors( _pos, _look );
		let radius = _off.length() * this.zoom * narrow;
		const yaw = Math.atan2( _off.x, _off.z ) + this.orbitYaw;
		const pitch = clamp( Math.asin( _off.y / _off.length() ) + this.orbitPitch, 0.02, 1.5 );
		radius = Math.min( radius, 26 );
		_pos.set( _look.x + Math.sin( yaw ) * Math.cos( pitch ) * radius, Math.max( 0.35, _look.y + Math.sin( pitch ) * radius ), _look.z + Math.cos( yaw ) * Math.cos( pitch ) * radius );

		const follow = this.mode === 'follow';
		this.pos.lerp( _pos, this.snap ? 1 : dampK( follow ? 9 : 4.5, dt ) );
		this.look.lerp( _look, this.snap ? 1 : dampK( follow ? 10 : 5.5, dt ) );
		this.punch += ( 0 - this.punch ) * dampK( 2.4, dt );
		this.fov += ( fov * ( 1 - this.punch * 0.14 ) - this.fov ) * ( this.snap ? 1 : dampK( 6, dt ) );
		this.snap = false;
		this.apply( dt, k );

	}

	apply( dt ) {

		const cam = this.camera, t = this.time;
		cam.position.copy( this.pos );
		_look.copy( this.look );

		if ( this.shake > 0.001 ) {

			const a = this.shake * this.shake * 0.16 * this.shakeAmount;
			cam.position.x += Math.sin( t * 47 ) * a;
			cam.position.y += Math.sin( t * 61 + 1 ) * a;
			_look.x += Math.sin( t * 53 + 2 ) * a * 0.7;
			this.shake = Math.max( 0, this.shake - dt * 2.4 );

		}

		cam.lookAt( _look );
		if ( Math.abs( cam.fov - this.fov ) > 0.01 ) {

			cam.fov = this.fov;
			cam.updateProjectionMatrix();

		}

		this.yaw = Math.atan2( this.look.x - this.pos.x, this.look.z - this.pos.z );

	}

	/** Direct placement for menus and replays. */
	set( px, py, pz, lx, ly, lz, fov, k = 1 ) {

		_pos.set( px, py, pz );
		this.pos.lerp( _pos, k );
		_look.set( lx, ly, lz );
		this.look.lerp( _look, k );
		this.fov += ( fov - this.fov ) * k;

	}

	/** Turns stick input into a world direction. `up` is away from the camera. */
	toWorld( right, up, out ) {

		const s = Math.sin( this.yaw ), c = Math.cos( this.yaw );
		out.x = s * up - c * right;
		out.z = c * up + s * right;
		return out;

	}

}
