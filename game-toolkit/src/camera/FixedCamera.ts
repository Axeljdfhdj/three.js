import { Matrix4, Vector3 } from 'three';
import type { CameraMode, CameraPose } from './types.ts';

const _m = new Matrix4();
const _up = new Vector3( 0, 1, 0 );

/** A camera at a position looking at a point. Animated by CameraDirector.playPath for cutscenes. */
export class FixedCamera implements CameraMode {

	readonly name: string;
	yaw = 0;
	pitch = 0;
	readonly position = new Vector3();
	readonly lookAt = new Vector3();
	fov = 60;

	constructor( name = 'fixed', position?: Vector3, lookAt?: Vector3 ) {

		this.name = name;
		if ( position ) this.position.copy( position );
		if ( lookAt ) this.lookAt.copy( lookAt );

	}

	update( _dt: number, out: CameraPose ): void {

		out.position.copy( this.position );
		_m.lookAt( this.position, this.lookAt, _up );
		out.quaternion.setFromRotationMatrix( _m );
		out.fov = this.fov;
		const d = this.lookAt.clone().sub( this.position );
		this.yaw = Math.atan2( - d.x, - d.z );

	}

}
