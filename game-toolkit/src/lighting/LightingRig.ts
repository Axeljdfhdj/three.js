import {
	Color, DirectionalLight, FogExp2, HemisphereLight, MathUtils, Object3D, PMREMGenerator, Vector3, type Scene,
	type WebGLRenderer, type Texture
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Sky } from 'three/addons/objects/Sky.js';
import type { Game, System } from '../core/Game.ts';
import { LIGHTING_PRESETS, type LightingPreset, type LightingPresetName } from './presets.ts';

export type ShadowQuality = 'off' | 'low' | 'medium' | 'high' | 'ultra';

const SHADOW_MAP_SIZE: Record<ShadowQuality, number> = { off: 0, low: 1024, medium: 2048, high: 2048, ultra: 4096 };

export interface LightingRigOptions {
	preset?: LightingPresetName | LightingPreset;
	shadows?: ShadowQuality;
	/** Half-size of the shadow camera frustum in meters (area around `followTarget`). Default 30. */
	shadowRadius?: number;
	/** Shadows are re-centered on this object each frame (usually the player). */
	followTarget?: Object3D | null;
	/** Physically based procedural sky dome. Default true. */
	sky?: boolean;
	/** Image-based lighting from a neutral room environment. Default true. */
	environment?: boolean;
	fog?: boolean;
}

const _dir = new Vector3();
const _center = new Vector3();

/**
 * One-call outdoor lighting: sun (shadow-casting directional light with texel-snapped
 * follow), hemisphere fill, PMREM environment lighting, optional physical sky and
 * exponential fog. Switch presets instantly or blend them, and drive the sun angle with
 * `setSunPosition` (see {@link DayNightCycle}).
 */
export class LightingRig implements System {

	readonly name = 'lighting';
	priority = 950;
	readonly sun: DirectionalLight;
	readonly hemi: HemisphereLight;
	readonly fog: FogExp2;
	sky?: Sky;
	envMap?: Texture;
	followTarget: Object3D | null;
	shadowRadius: number;
	preset: LightingPreset;
	private scene!: Scene;
	private renderer!: WebGLRenderer;
	private options: LightingRigOptions;
	private shadowQuality: ShadowQuality;

	constructor( options: LightingRigOptions = {} ) {

		this.options = options;
		this.preset = { ...( typeof options.preset === 'object' ? options.preset : LIGHTING_PRESETS[ options.preset ?? 'day' ] ) };
		this.followTarget = options.followTarget ?? null;
		this.shadowRadius = options.shadowRadius ?? 30;
		this.shadowQuality = options.shadows ?? 'medium';

		this.sun = new DirectionalLight( 0xffffff, 3 );
		this.sun.name = 'Sun';
		this.hemi = new HemisphereLight( 0xffffff, 0x444444, 1 );
		this.fog = new FogExp2( 0xffffff, 0.01 );

	}

	init( game: Game ): void {

		this.scene = game.scene;
		this.renderer = game.renderer;
		this.scene.add( this.sun, this.sun.target, this.hemi );
		if ( this.options.fog ?? true ) this.scene.fog = this.fog;

		if ( this.options.environment ?? true ) {

			const pmrem = new PMREMGenerator( this.renderer );
			this.envMap = pmrem.fromScene( new RoomEnvironment(), 0.04 ).texture;
			this.scene.environment = this.envMap;
			pmrem.dispose();

		}

		if ( this.options.sky ?? true ) {

			this.sky = new Sky();
			this.sky.scale.setScalar( 4500 );
			const u = this.sky.material.uniforms;
			u.turbidity.value = 6;
			u.rayleigh.value = 1.5;
			u.mieCoefficient.value = 0.005;
			u.mieDirectionalG.value = 0.8;
			this.scene.add( this.sky );
			this.scene.background = null;
			// Sky must not be fogged or it would disappear in dense fog.
			this.sky.material.fog = false;

		}

		this.setShadowQuality( this.shadowQuality );
		this.apply( this.preset );

	}

	setShadowQuality( quality: ShadowQuality ): void {

		this.shadowQuality = quality;
		const size = SHADOW_MAP_SIZE[ quality ];
		this.sun.castShadow = size > 0;
		if ( this.renderer ) this.renderer.shadowMap.enabled = size > 0;
		if ( size === 0 ) return;
		const s = this.sun.shadow;
		if ( s.mapSize.x !== size ) {

			s.mapSize.set( size, size );
			s.map?.dispose();
			s.map = null;

		}

		const r = this.shadowRadius;
		Object.assign( s.camera, { left: - r, right: r, top: r, bottom: - r, near: 0.5, far: 400 } );
		s.camera.updateProjectionMatrix();
		s.bias = - 0.0004;
		s.normalBias = 0.03;
		s.radius = quality === 'low' ? 1 : 3;

	}

	/** Apply a preset immediately. */
	setPreset( preset: LightingPresetName | LightingPreset ): void {

		this.preset = { ...( typeof preset === 'string' ? LIGHTING_PRESETS[ preset ] : preset ) };
		this.apply( this.preset );

	}

	/** Linearly blend between two presets (t = 0..1); used by DayNightCycle. */
	blendPresets( a: LightingPreset, b: LightingPreset, t: number ): void {

		const p = this.preset;
		const lerpColor = ( x: number, y: number ) => new Color( x ).lerp( new Color( y ), t ).getHex();
		p.sunColor = lerpColor( a.sunColor, b.sunColor );
		p.skyColor = lerpColor( a.skyColor, b.skyColor );
		p.groundColor = lerpColor( a.groundColor, b.groundColor );
		p.fogColor = lerpColor( a.fogColor, b.fogColor );
		for ( const k of [ 'sunIntensity', 'hemiIntensity', 'fogDensity', 'exposure', 'envIntensity' ] as const ) p[ k ] = MathUtils.lerp( a[ k ], b[ k ], t );
		this.apply( p, false );

	}

	/** Sun direction from elevation / azimuth in degrees. */
	setSunPosition( elevationDeg: number, azimuthDeg: number ): void {

		this.preset.sunElevation = elevationDeg;
		this.preset.sunAzimuth = azimuthDeg;
		const phi = MathUtils.degToRad( 90 - elevationDeg );
		const theta = MathUtils.degToRad( azimuthDeg );
		_dir.setFromSphericalCoords( 1, phi, theta );
		this.sky?.material.uniforms.sunPosition.value.copy( _dir );
		// Below the horizon the "sun" acts as moonlight from the opposite side.
		if ( elevationDeg < 0 ) _dir.setFromSphericalCoords( 1, MathUtils.degToRad( 90 - Math.max( 15, - elevationDeg ) ), theta + Math.PI );
		this.sun.userData.direction = _dir.clone();

	}

	private apply( p: LightingPreset, setSun = true ): void {

		this.sun.color.setHex( p.sunColor );
		this.sun.intensity = p.sunIntensity;
		this.hemi.color.setHex( p.skyColor );
		this.hemi.groundColor.setHex( p.groundColor );
		this.hemi.intensity = p.hemiIntensity;
		this.fog.color.setHex( p.fogColor );
		this.fog.density = p.fogDensity;
		if ( this.renderer ) this.renderer.toneMappingExposure = p.exposure;
		if ( this.scene ) {

			this.scene.environmentIntensity = p.envIntensity;
			if ( ! this.sky ) this.scene.background = new Color( p.fogColor );

		}

		if ( setSun ) this.setSunPosition( p.sunElevation, p.sunAzimuth );

	}

	lateUpdate(): void {

		// Re-center the shadow frustum on the target, snapped to shadow-map texels to avoid shimmering.
		const dir: Vector3 = this.sun.userData.direction ?? _dir.set( 0.5, 1, 0.3 ).normalize();
		if ( this.followTarget ) this.followTarget.getWorldPosition( _center );
		else _center.set( 0, 0, 0 );

		if ( this.sun.castShadow ) {

			const texel = ( this.shadowRadius * 2 ) / this.sun.shadow.mapSize.x;
			_center.x = Math.round( _center.x / texel ) * texel;
			_center.z = Math.round( _center.z / texel ) * texel;

		}

		this.sun.target.position.copy( _center );
		this.sun.position.copy( _center ).addScaledVector( dir, 150 );

	}

	dispose(): void {

		this.sun.removeFromParent();
		this.sun.target.removeFromParent();
		this.hemi.removeFromParent();
		this.sky?.removeFromParent();
		this.sky?.geometry.dispose();
		this.sky?.material.dispose();
		this.envMap?.dispose();
		this.sun.shadow.map?.dispose();

	}

}
