import { PerspectiveCamera, Vector3 } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { CameraMode, CameraPose } from './types.ts';

/** Editor / strategy style orbit camera built on three's OrbitControls. */
export class OrbitCamera implements CameraMode {

	readonly name = 'orbit';
	yaw = 0;
	pitch = 0;
	readonly controls: OrbitControls;
	private proxy = new PerspectiveCamera();

	constructor( domElement: HTMLElement, target = new Vector3(), options: { enableDamping?: boolean; minDistance?: number; maxDistance?: number; maxPolarAngle?: number } = {} ) {

		this.controls = new OrbitControls( this.proxy, domElement );
		this.controls.target.copy( target );
		this.controls.enableDamping = options.enableDamping ?? true;
		this.controls.minDistance = options.minDistance ?? 2;
		this.controls.maxDistance = options.maxDistance ?? 200;
		this.controls.maxPolarAngle = options.maxPolarAngle ?? Math.PI * 0.49;
		this.controls.enabled = false;

	}

	enter( from: CameraPose ): void {

		this.proxy.position.copy( from.position );
		this.proxy.fov = from.fov;
		this.controls.enabled = true;
		this.controls.update();

	}

	exit(): void {

		this.controls.enabled = false;

	}

	update( _dt: number, out: CameraPose ): void {

		this.controls.update();
		out.position.copy( this.proxy.position );
		out.quaternion.copy( this.proxy.quaternion );
		out.fov = this.proxy.fov;
		this.yaw = this.controls.getAzimuthalAngle();
		this.pitch = this.controls.getPolarAngle() - Math.PI / 2;

	}

	dispose(): void {

		this.controls.dispose();

	}

}
