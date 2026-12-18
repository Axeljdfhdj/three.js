import { Quaternion, Vector3 } from 'three';

export interface CameraPose {
	position: Vector3;
	quaternion: Quaternion;
	fov: number;
}

export function createPose(): CameraPose {

	return { position: new Vector3(), quaternion: new Quaternion(), fov: 70 };

}

/** A camera behaviour. The {@link CameraDirector} calls `update` on the active mode every frame. */
export interface CameraMode {
	readonly name: string;
	/** Horizontal facing angle (radians), used for camera-relative character movement. */
	yaw: number;
	pitch: number;
	enter?( from: CameraPose ): void;
	exit?(): void;
	update( dt: number, out: CameraPose ): void;
}

/** Look input source; InputManager satisfies this. */
export interface LookSource {
	getLook(): { yaw: number; pitch: number };
	getWheel?(): number;
}

/** Returns the distance to the first obstacle along a ray, or null. Used for camera collision. */
export type CameraCollisionFn = ( origin: Vector3, direction: Vector3, maxDistance: number ) => number | null;
