import {
	AdditiveBlending, Color, FrontSide, ShaderMaterial, UniformsLib, UniformsUtils, Vector3,
	type Material, type WebGLProgramParametersWithUniforms, type IUniform
} from 'three';

/**
 * Shared time uniform. Advance it once per frame with {@link ShaderClock} and every
 * material created by this module animates.
 */
export const globalUniforms = {
	uTime: { value: 0 } as IUniform<number>
};

/** Tiny system that advances `globalUniforms.uTime` (respects pause / time scale). */
export class ShaderClock {

	readonly name = 'shaderClock';
	priority = 0;
	update( dt: number ): void {

		globalUniforms.uTime.value += dt;

	}

}

/** Chain an extra onBeforeCompile hook without clobbering an existing one. */
function patchMaterial( material: Material, key: string, patch: ( shader: WebGLProgramParametersWithUniforms ) => void ): void {

	const previous = material.onBeforeCompile;
	material.onBeforeCompile = ( shader, renderer ) => {

		previous?.call( material, shader, renderer );
		patch( shader );

	};

	const prevKey = material.customProgramCacheKey?.bind( material );
	material.customProgramCacheKey = () => ( prevKey ? prevKey() : '' ) + '|' + key;
	material.needsUpdate = true;

}

// ------------------------------------------------------------------ Water

export interface WaterOptions {
	shallowColor?: number;
	deepColor?: number;
	opacity?: number;
	waveHeight?: number;
	waveScale?: number;
	sunDirection?: Vector3;
}

/**
 * Stylized animated water: summed directional waves (vertex), analytic normals, fresnel,
 * sun specular and fog. Apply to a subdivided horizontal plane (e.g. 64x64 segments, rotated -90° on X).
 */
export function createWaterMaterial( options: WaterOptions = {} ): ShaderMaterial {

	const uniforms = UniformsUtils.merge( [ UniformsLib.fog, {
		uShallow: { value: new Color( options.shallowColor ?? 0x3fb6c9 ) },
		uDeep: { value: new Color( options.deepColor ?? 0x0b3a5c ) },
		uOpacity: { value: options.opacity ?? 0.85 },
		uWaveHeight: { value: options.waveHeight ?? 0.15 },
		uWaveScale: { value: options.waveScale ?? 0.35 },
		uSunDir: { value: ( options.sunDirection ?? new Vector3( 0.4, 0.8, 0.3 ) ).clone().normalize() }
	} ] ) as Record<string, IUniform>;
	uniforms.uTime = globalUniforms.uTime;

	return new ShaderMaterial( {
		uniforms,
		vertexShader: /* glsl */`
			uniform float uTime;
			uniform float uWaveHeight;
			uniform float uWaveScale;
			varying vec3 vWorldPos;
			varying vec3 vNormalW;
			#include <fog_pars_vertex>
			vec3 wave( vec2 p, vec2 dir, float freq, float speed, float amp ) {
				float ph = dot( dir, p ) * freq + uTime * speed;
				return vec3( sin( ph ) * amp, cos( ph ) * amp * freq * dir ); // (h, dh/dx, dh/dz)
			}
			void main() {
				vec4 world = modelMatrix * vec4( position, 1.0 );
				vec2 p = world.xz * uWaveScale;
				vec3 w = wave( p, normalize( vec2( 1.0, 0.3 ) ), 1.0, 1.2, 1.0 )
					+ wave( p, normalize( vec2( -0.4, 1.0 ) ), 1.7, 1.6, 0.5 )
					+ wave( p, normalize( vec2( 0.7, -0.7 ) ), 2.9, 2.3, 0.25 );
				world.y += w.x * uWaveHeight;
				vNormalW = normalize( vec3( -w.y * uWaveHeight * uWaveScale, 1.0, -w.z * uWaveHeight * uWaveScale ) );
				vWorldPos = world.xyz;
				vec4 mvPosition = viewMatrix * world;
				gl_Position = projectionMatrix * mvPosition;
				#include <fog_vertex>
			}
		`,
		fragmentShader: /* glsl */`
			uniform vec3 uShallow;
			uniform vec3 uDeep;
			uniform float uOpacity;
			uniform vec3 uSunDir;
			uniform float uTime;
			varying vec3 vWorldPos;
			varying vec3 vNormalW;
			#include <fog_pars_fragment>
			void main() {
				vec3 V = normalize( cameraPosition - vWorldPos );
				vec3 N = normalize( vNormalW );
				float fresnel = pow( 1.0 - max( dot( N, V ), 0.0 ), 4.0 );
				vec3 col = mix( uDeep, uShallow, 0.35 + 0.4 * N.y );
				col = mix( col, vec3( 0.75, 0.88, 1.0 ), fresnel * 0.6 );
				vec3 H = normalize( uSunDir + V );
				col += vec3( 1.0, 0.95, 0.85 ) * pow( max( dot( N, H ), 0.0 ), 180.0 ) * 1.6;
				gl_FragColor = vec4( col, mix( uOpacity, 1.0, fresnel ) );
				#include <tonemapping_fragment>
				#include <colorspace_fragment>
				#include <fog_fragment>
			}
		`,
		transparent: true,
		fog: true,
		side: FrontSide
	} );

}

// ------------------------------------------------------------------ Force field / hologram

export interface ForceFieldOptions {
	color?: number;
	/** Fresnel exponent; higher = thinner rim. */
	power?: number;
	/** Horizontal scan-line density (0 = none). */
	scanlines?: number;
	opacity?: number;
}

/** Additive fresnel shell with moving scan-lines: shields, portals, holograms, pickups. */
export function createForceFieldMaterial( options: ForceFieldOptions = {} ): ShaderMaterial {

	return new ShaderMaterial( {
		uniforms: {
			uTime: globalUniforms.uTime,
			uColor: { value: new Color( options.color ?? 0x55ccff ) },
			uPower: { value: options.power ?? 2.5 },
			uScan: { value: options.scanlines ?? 30 },
			uOpacity: { value: options.opacity ?? 1 }
		},
		vertexShader: /* glsl */`
			varying vec3 vNormalV;
			varying vec3 vViewDir;
			varying vec3 vWorld;
			void main() {
				vec4 mv = modelViewMatrix * vec4( position, 1.0 );
				vNormalV = normalize( normalMatrix * normal );
				vViewDir = normalize( -mv.xyz );
				vWorld = ( modelMatrix * vec4( position, 1.0 ) ).xyz;
				gl_Position = projectionMatrix * mv;
			}
		`,
		fragmentShader: /* glsl */`
			uniform float uTime;
			uniform vec3 uColor;
			uniform float uPower;
			uniform float uScan;
			uniform float uOpacity;
			varying vec3 vNormalV;
			varying vec3 vViewDir;
			varying vec3 vWorld;
			void main() {
				float rim = pow( 1.0 - abs( dot( normalize( vNormalV ), normalize( vViewDir ) ) ), uPower );
				float scan = uScan > 0.0 ? 0.6 + 0.4 * sin( vWorld.y * uScan - uTime * 4.0 ) : 1.0;
				float pulse = 0.85 + 0.15 * sin( uTime * 3.0 );
				gl_FragColor = vec4( uColor * ( rim * 1.6 + 0.08 ) * scan * pulse, ( rim + 0.05 ) * uOpacity );
				#include <colorspace_fragment>
			}
		`,
		transparent: true,
		depthWrite: false,
		blending: AdditiveBlending
	} );

}

// ------------------------------------------------------------------ Patches for built-in materials

/**
 * Adds wind sway to a MeshStandard/Lambert/Phong material (works with InstancedMesh).
 * Vertices sway quadratically with their local height (pivot vegetation at its base):
 * `strength` is the approximate sway in meters at local height `height` (default 1 m),
 * so set `height` to the size of the asset (e.g. 5 for trees, 0.5 for grass).
 */
export function addWindSway( material: Material, options: { strength?: number; frequency?: number; height?: number } = {} ): Material {

	const strength = options.strength ?? 0.12;
	const frequency = options.frequency ?? 1.6;
	const height = Math.max( 1e-3, options.height ?? 1 );
	patchMaterial( material, `wind${strength}-${frequency}-${height}`, ( shader ) => {

		shader.uniforms.uTime = globalUniforms.uTime;
		shader.vertexShader = shader.vertexShader
			.replace( '#include <common>', '#include <common>\nuniform float uTime;' )
			.replace( '#include <begin_vertex>', /* glsl */`
				#include <begin_vertex>
				{
					vec3 basePos = vec3( 0.0 );
					#ifdef USE_INSTANCING
						basePos = instanceMatrix[ 3 ].xyz;
					#endif
					basePos = ( modelMatrix * vec4( basePos, 1.0 ) ).xyz;
					float h = max( position.y, 0.0 ) / ${height.toFixed( 3 )};
					float phase = uTime * ${frequency.toFixed( 3 )} + basePos.x * 0.35 + basePos.z * 0.27;
					float sway = ( sin( phase ) + 0.4 * sin( phase * 2.3 ) ) * ${strength.toFixed( 3 )} * h * h;
					transformed.x += sway;
					transformed.z += sway * 0.6;
				}
			` );

	} );
	return material;

}

/**
 * Noise-based dissolve with glowing edge. Animate `uniforms.progress.value` from 0 (solid)
 * to 1 (gone). Returns the uniforms to drive it (e.g. with GSAP).
 */
export function addDissolve( material: Material, options: { edgeColor?: number; edgeWidth?: number; scale?: number } = {} ) {

	const uniforms = {
		progress: { value: 0 },
		edgeColor: { value: new Color( options.edgeColor ?? 0xff8a2a ) },
		edgeWidth: { value: options.edgeWidth ?? 0.06 },
		noiseScale: { value: options.scale ?? 2.5 }
	};
	patchMaterial( material, 'dissolve', ( shader ) => {

		shader.uniforms.uDissolve = uniforms.progress;
		shader.uniforms.uDissolveEdge = uniforms.edgeColor;
		shader.uniforms.uDissolveWidth = uniforms.edgeWidth;
		shader.uniforms.uDissolveScale = uniforms.noiseScale;
		shader.vertexShader = shader.vertexShader
			.replace( '#include <common>', '#include <common>\nvarying vec3 vDissolvePos;' )
			.replace( '#include <begin_vertex>', '#include <begin_vertex>\nvDissolvePos = position;' );
		shader.fragmentShader = shader.fragmentShader
			.replace( '#include <common>', /* glsl */`
				#include <common>
				uniform float uDissolve;
				uniform vec3 uDissolveEdge;
				uniform float uDissolveWidth;
				uniform float uDissolveScale;
				varying vec3 vDissolvePos;
				float dHash( vec3 p ) { return fract( sin( dot( p, vec3( 127.1, 311.7, 74.7 ) ) ) * 43758.5453 ); }
				float dNoise( vec3 p ) {
					vec3 i = floor( p ); vec3 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
					return mix( mix( mix( dHash( i ), dHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( dHash( i + vec3( 0, 1, 0 ) ), dHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
						mix( mix( dHash( i + vec3( 0, 0, 1 ) ), dHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( dHash( i + vec3( 0, 1, 1 ) ), dHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
				}
			` )
			.replace( '#include <emissivemap_fragment>', /* glsl */`
				#include <emissivemap_fragment>
				{
					float n = dNoise( vDissolvePos * uDissolveScale ) * 0.7 + dNoise( vDissolvePos * uDissolveScale * 2.7 ) * 0.3;
					if ( n < uDissolve ) discard;
					float edge = 1.0 - smoothstep( 0.0, uDissolveWidth, n - uDissolve );
					totalEmissiveRadiance += uDissolveEdge * edge * 4.0 * step( 0.001, uDissolve );
				}
			` );

	} );
	return uniforms;

}

/** Fresnel rim light added to a lit material's emissive term (great for readability of characters). */
export function addRimLight( material: Material, options: { color?: number; power?: number; intensity?: number } = {} ) {

	const uniforms = { rimColor: { value: new Color( options.color ?? 0x88ccff ) }, rimPower: { value: options.power ?? 3 }, rimIntensity: { value: options.intensity ?? 0.8 } };
	patchMaterial( material, 'rim', ( shader ) => {

		shader.uniforms.uRimColor = uniforms.rimColor;
		shader.uniforms.uRimPower = uniforms.rimPower;
		shader.uniforms.uRimIntensity = uniforms.rimIntensity;
		shader.fragmentShader = shader.fragmentShader
			.replace( '#include <common>', '#include <common>\nuniform vec3 uRimColor;\nuniform float uRimPower;\nuniform float uRimIntensity;' )
			.replace( '#include <emissivemap_fragment>', /* glsl */`
				#include <emissivemap_fragment>
				totalEmissiveRadiance += uRimColor * uRimIntensity * pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) * -1.0 ) ), uRimPower );
			` );

	} );
	return uniforms;

}
