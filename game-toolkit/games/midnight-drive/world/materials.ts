/**
 * Night-city materials and procedural textures (all generated in code):
 * building facades with procedural lit windows, wet asphalt, sidewalks, road reflection
 * streaks, neon sign atlas, night sky dome and a night environment map for reflections.
 */
import {
	AdditiveBlending, BackSide, BoxGeometry, CanvasTexture, Color, DoubleSide, Mesh, MeshBasicMaterial, MeshStandardMaterial, PMREMGenerator,
	RepeatWrapping, Scene, ShaderMaterial, SphereGeometry, SRGBColorSpace, type Texture, type WebGLRenderer
} from 'three';
import { globalUniforms } from '@gtk/effects';

function canvas( w: number, h: number ): [ HTMLCanvasElement, CanvasRenderingContext2D ] {

	const c = document.createElement( 'canvas' );
	c.width = w;
	c.height = h;
	return [ c, c.getContext( '2d' )! ];

}

/** Deterministic hash for texture noise. */
function hash( n: number ): number {

	const x = Math.sin( n * 127.1 + 311.7 ) * 43758.5453;
	return x - Math.floor( x );

}

// ------------------------------------------------------------------ buildings

/**
 * Facade material for an InstancedMesh of unit boxes (scaled per instance). Windows are
 * generated in the fragment shader from world position, so any building size works and there
 * is no texture memory. `aStyle` (instanced float) varies the window grid, tint and lit ratio.
 * Lit windows are emissive (bloom), dark ones are glossy glass reflecting the environment.
 */
export function createFacadeMaterial(): MeshStandardMaterial {

	const mat = new MeshStandardMaterial( { color: 0xffffff, roughness: 0.75, metalness: 0.2, envMapIntensity: 0.6 } );
	mat.onBeforeCompile = ( shader ) => {

		shader.uniforms.uTime = globalUniforms.uTime;
		shader.vertexShader = shader.vertexShader
			.replace( '#include <common>', `#include <common>
				attribute float aStyle;
				varying vec3 vFacadePos;
				varying vec3 vFacadeNormal;
				varying float vStyle;
				varying vec3 vBoxSize;` )
			.replace( '#include <worldpos_vertex>', `#include <worldpos_vertex>
				vec4 fp = modelMatrix * instanceMatrix * vec4( transformed, 1.0 );
				vFacadePos = fp.xyz;
				vFacadeNormal = normalize( mat3( modelMatrix * instanceMatrix ) * objectNormal );
				vStyle = aStyle;
				vBoxSize = vec3( length( instanceMatrix[0].xyz ), length( instanceMatrix[1].xyz ), length( instanceMatrix[2].xyz ) );` );
		shader.fragmentShader = shader.fragmentShader
			.replace( '#include <common>', `#include <common>
				uniform float uTime;
				varying vec3 vFacadePos;
				varying vec3 vFacadeNormal;
				varying float vStyle;
				varying vec3 vBoxSize;
				float fHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
				float facadeLit; vec3 facadeEmissive; float facadeGlass;` )
			.replace( '#include <color_fragment>', `#include <color_fragment>
				{
					vec3 n = normalize( vFacadeNormal );
					facadeLit = 0.0; facadeEmissive = vec3( 0.0 ); facadeGlass = 0.0;
					if ( abs( n.y ) < 0.5 ) {
						float st = vStyle;
						float u = abs( n.x ) > 0.5 ? vFacadePos.z : vFacadePos.x;
						float v = vFacadePos.y;
						float cellW = mix( 2.6, 4.2, fract( st * 0.37 ) );
						float cellH = mix( 3.2, 3.9, fract( st * 0.61 ) );
						vec2 cell = vec2( u / cellW, v / cellH );
						vec2 id = floor( cell );
						vec2 f = fract( cell );
						float ww = mix( 0.55, 0.86, fract( st * 0.23 ) );
						float wh = mix( 0.5, 0.74, fract( st * 0.83 ) );
						vec2 dd = abs( f - vec2( 0.5, 0.55 ) );
						vec2 aa = fwidth( cell ) * 1.2;
						float win = ( 1.0 - smoothstep( ww * 0.5 - aa.x, ww * 0.5 + aa.x, dd.x ) ) * ( 1.0 - smoothstep( wh * 0.5 - aa.y, wh * 0.5 + aa.y, dd.y ) );
						// ground floor: shop fronts (big glass), no windows near the very top edge
						float ground = step( v, 4.2 );
						float seed = fHash( id + vec2( floor( st * 17.0 ), dot( floor( vFacadePos.xz / 40.0 ), vec2( 3.0, 7.0 ) ) ) );
						float litRatio = mix( 0.18, 0.5, fract( st * 0.47 ) );
						float lit = step( seed, litRatio );
						// a few windows flicker (TVs)
						float tv = step( 0.985, fHash( id * 1.7 + 3.0 ) ) * ( 0.6 + 0.4 * sin( uTime * 7.0 + seed * 40.0 ) );
						vec3 warm = mix( vec3( 1.0, 0.62, 0.3 ), vec3( 1.0, 0.82, 0.55 ), fHash( id + 9.0 ) ) * mix( 0.55, 1.0, fHash( id + 2.0 ) );
						vec3 cool = vec3( 0.55, 0.75, 1.0 );
						vec3 wcol = mix( warm, cool, step( 0.72, fHash( id + 4.0 ) ) );
						// distance fade (avoid moire): blend to the average brightness
						float far = clamp( ( max( aa.x, aa.y ) - 0.25 ) * 2.0, 0.0, 1.0 );
						float shop = ground * ( 1.0 - smoothstep( 0.42, 0.5, abs( f.x - 0.5 ) ) ) * step( 0.6, v );
						float glass = mix( win, ww * wh, far );
						facadeGlass = max( glass * ( 1.0 - ground ), shop );
						float litAmt = mix( win * ( lit + tv ), ww * wh * litRatio, far ) * ( 1.0 - ground );
						float sh = fHash( id.xx + 5.0 );
						vec3 shopCol = sh < 0.3 ? vec3( 1.0, 0.25, 0.6 ) : sh < 0.55 ? vec3( 0.25, 0.8, 1.0 ) : vec3( 1.0, 0.7, 0.42 );
						facadeEmissive = wcol * litAmt * 0.85 + shopCol * shop * 0.5 * step( 0.4, fHash( id.xx + 1.0 ) );
						diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.02, 0.025, 0.035 ), facadeGlass );
						// floor bands
						diffuseColor.rgb *= 0.85 + 0.15 * step( 0.08, f.y );
					} else {
						diffuseColor.rgb *= 0.35; // roofs
					}
				}` )
			.replace( '#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
				roughnessFactor = mix( roughnessFactor, 0.08, facadeGlass );` )
			.replace( '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
				totalEmissiveRadiance += facadeEmissive;` );

	};

	mat.customProgramCacheKey = () => 'md-facade';
	return mat;

}

// ------------------------------------------------------------------ roads

let roadTex: { rough: CanvasTexture; color: CanvasTexture } | null = null;

/** Asphalt colour + roughness maps (puddles are low-roughness patches). */
function asphaltTextures(): { rough: CanvasTexture; color: CanvasTexture } {

	if ( roadTex ) return roadTex;
	const S = 256;
	const [ rc, rg ] = canvas( S, S );
	const [ cc, cg ] = canvas( S, S );
	const rough = rg.createImageData( S, S ), col = cg.createImageData( S, S );
	// value noise for puddles
	const grid = 8;
	const g = ( x: number, y: number ) => hash( ( ( x % grid ) + grid ) % grid + ( ( ( y % grid ) + grid ) % grid ) * 57 );
	for ( let y = 0; y < S; y ++ ) {

		for ( let x = 0; x < S; x ++ ) {

			const fx = x / S * grid, fy = y / S * grid;
			const ix = Math.floor( fx ), iy = Math.floor( fy );
			const tx = fx - ix, ty = fy - iy;
			const sx = tx * tx * ( 3 - 2 * tx ), sy = ty * ty * ( 3 - 2 * ty );
			const n = ( g( ix, iy ) * ( 1 - sx ) + g( ix + 1, iy ) * sx ) * ( 1 - sy ) + ( g( ix, iy + 1 ) * ( 1 - sx ) + g( ix + 1, iy + 1 ) * sx ) * sy;
			const grain = hash( x * 13 + y * 7919 );
			const puddle = n > 0.58 ? 1 : n > 0.5 ? ( n - 0.5 ) / 0.08 : 0;
			const r = ( 0.55 - puddle * 0.47 + grain * 0.12 ) * 255;
			const i = ( y * S + x ) * 4;
			rough.data[ i ] = rough.data[ i + 1 ] = rough.data[ i + 2 ] = r;
			rough.data[ i + 3 ] = 255;
			const c = ( 0.82 + grain * 0.28 - puddle * 0.25 ) * 255;
			col.data[ i ] = c * 0.96;
			col.data[ i + 1 ] = c * 0.97;
			col.data[ i + 2 ] = c;
			col.data[ i + 3 ] = 255;

		}

	}

	rg.putImageData( rough, 0, 0 );
	cg.putImageData( col, 0, 0 );
	const mk = ( c: HTMLCanvasElement, srgb: boolean ) => {

		const t = new CanvasTexture( c );
		t.wrapS = t.wrapT = RepeatWrapping;
		t.anisotropy = 4;
		if ( srgb ) t.colorSpace = SRGBColorSpace;
		return t;

	};

	roadTex = { rough: mk( rc, false ), color: mk( cc, true ) };
	return roadTex;

}

/** Wet asphalt. Geometry UVs should be in metres / 24 (world-space tiling). */
export function createAsphaltMaterial( wet = 1 ): MeshStandardMaterial {

	const t = asphaltTextures();
	return new MeshStandardMaterial( {
		color: 0x2a2c31, map: t.color, roughnessMap: t.rough, roughness: 1 - wet * 0.35, metalness: 0.15, envMapIntensity: 1.6
	} );

}

export function createSidewalkMaterial(): MeshStandardMaterial {

	const [ c, g ] = canvas( 128, 128 );
	g.fillStyle = '#6d6f75';
	g.fillRect( 0, 0, 128, 128 );
	g.strokeStyle = '#4c4e54';
	g.lineWidth = 3;
	for ( let i = 0; i <= 128; i += 64 ) {

		g.beginPath(); g.moveTo( i, 0 ); g.lineTo( i, 128 ); g.stroke();
		g.beginPath(); g.moveTo( 0, i ); g.lineTo( 128, i ); g.stroke();

	}

	const t = new CanvasTexture( c );
	t.wrapS = t.wrapT = RepeatWrapping;
	t.colorSpace = SRGBColorSpace;
	return new MeshStandardMaterial( { map: t, roughness: 0.55, metalness: 0.05, envMapIntensity: 0.8 } );

}

// ------------------------------------------------------------------ reflection streaks

/**
 * Fake wet-road reflections: each instance is a light source's foot point on the road; the
 * quad is stretched from there towards the camera (like real reflections on wet asphalt) and
 * fades out along its length. Instanced attributes: aColor (vec3), aSize (vec2 width,length).
 */
export function createStreakMaterial(): ShaderMaterial {

	return new ShaderMaterial( {
		uniforms: { uStrength: { value: 1 }, uTime: globalUniforms.uTime },
		transparent: true,
		depthWrite: false,
		blending: AdditiveBlending,
		vertexShader: /* glsl */`
			attribute vec3 aColor;
			attribute vec2 aSize;
			varying vec2 vUv;
			varying vec3 vColor;
			varying float vFade;
			void main() {
				vec3 base = ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
				vec2 toCam = cameraPosition.xz - base.xz;
				float d = length( toCam );
				vec2 dir = toCam / max( d, 0.001 );
				vec2 side = vec2( - dir.y, dir.x );
				float len = min( aSize.y, d * 0.8 );
				vec2 p = base.xz + side * position.x * aSize.x + dir * position.y * len;
				vUv = vec2( position.x + 0.5, position.y );
				vColor = aColor;
				// fade with distance and when seen from above (reflections need grazing angles)
				float h = max( cameraPosition.y - base.y, 0.1 );
				vFade = clamp( 1.0 - h / ( d * 0.9 + 4.0 ), 0.0, 1.0 ) * ( 1.0 - smoothstep( 90.0, 160.0, d ) );
				gl_Position = projectionMatrix * viewMatrix * vec4( p.x, base.y, p.y, 1.0 );
			}`,
		fragmentShader: /* glsl */`
			uniform float uStrength;
			varying vec2 vUv;
			varying vec3 vColor;
			varying float vFade;
			void main() {
				float x = 1.0 - abs( vUv.x - 0.5 ) * 2.0;
				float a = pow( x, 2.2 ) * pow( 1.0 - vUv.y, 1.6 ) * smoothstep( 0.0, 0.06, vUv.y );
				gl_FragColor = vec4( vColor * a * vFade * uStrength, 1.0 );
			}`
	} );

}

// ------------------------------------------------------------------ neon signs

export const NEON_SIGNS = [
	{ text: 'HOTEL', color: '#ff3b8d' }, { text: 'NOODLES', color: '#3bf2ff' }, { text: 'BAR', color: '#ffd23b' },
	{ text: '24/7', color: '#4dff7c' }, { text: 'ARCADE', color: '#b35cff' }, { text: 'RAMEN', color: '#ff5b3b' },
	{ text: 'CLUB', color: '#3b8dff' }, { text: 'MOTEL', color: '#ff3bd4' }, { text: 'PIZZA', color: '#ff8c1a' },
	{ text: 'DINER', color: '#ff3b3b' }, { text: 'KARAOKE', color: '#ff7bf2' }, { text: 'GARAGE', color: '#36ffb8' },
	{ text: 'TATTOO', color: '#ff2d55' }, { text: 'JAZZ', color: '#5ad1ff' }, { text: 'SUSHI', color: '#ffe14d' },
	{ text: 'OPEN', color: '#ff4040' }
];
export const NEON_COLS = 4, NEON_ROWS = 4;

/** 4x4 atlas of glowing neon words (each tile 256x96). */
export function neonAtlas(): CanvasTexture {

	const tw = 256, th = 96;
	const [ c, g ] = canvas( tw * NEON_COLS, th * NEON_ROWS );
	g.fillStyle = '#000';
	g.fillRect( 0, 0, c.width, c.height );
	NEON_SIGNS.forEach( ( s, i ) => {

		const x = ( i % NEON_COLS ) * tw, y = Math.floor( i / NEON_COLS ) * th;
		g.save();
		g.translate( x + tw / 2, y + th / 2 );
		g.fillStyle = '#05060a';
		g.fillRect( - tw / 2 + 4, - th / 2 + 4, tw - 8, th - 8 );
		g.strokeStyle = s.color;
		g.lineWidth = 4;
		g.shadowColor = s.color;
		g.shadowBlur = 14;
		g.strokeRect( - tw / 2 + 10, - th / 2 + 10, tw - 20, th - 20 );
		g.font = `800 ${s.text.length > 6 ? 44 : 56}px "Trebuchet MS", system-ui, sans-serif`;
		g.textAlign = 'center';
		g.textBaseline = 'middle';
		g.lineWidth = 3;
		g.strokeText( s.text, 0, 3 );
		g.shadowBlur = 6;
		g.fillStyle = '#fff';
		g.fillText( s.text, 0, 3 );
		g.restore();

	} );

	const t = new CanvasTexture( c );
	t.colorSpace = SRGBColorSpace;
	t.anisotropy = 4;
	return t;

}

/** Unlit neon sign material (instanced: uses aTile attribute for the atlas cell). */
export function createNeonMaterial(): ShaderMaterial {

	return new ShaderMaterial( {
		uniforms: { uMap: { value: neonAtlas() }, uTime: globalUniforms.uTime, uGain: { value: 1.8 } },
		side: DoubleSide,
		fog: false,
		vertexShader: /* glsl */`
			attribute float aTile;
			varying vec2 vUv;
			varying float vFlicker;
			uniform float uTime;
			void main() {
				float col = mod( aTile, ${NEON_COLS}.0 ), row = floor( aTile / ${NEON_COLS}.0 );
				vUv = vec2( ( col + uv.x ) / ${NEON_COLS}.0, 1.0 - ( row + 1.0 - uv.y ) / ${NEON_ROWS}.0 );
				// occasional flicker for a few signs
				float f = fract( aTile * 0.618 + float( gl_InstanceID ) * 0.37 );
				vFlicker = f > 0.9 ? step( 0.25, fract( sin( floor( uTime * 9.0 ) * 12.9898 + f * 78.0 ) * 43758.5 ) ) * 0.8 + 0.2 : 1.0;
				gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4( position, 1.0 );
			}`,
		fragmentShader: /* glsl */`
			uniform sampler2D uMap;
			uniform float uGain;
			varying vec2 vUv;
			varying float vFlicker;
			void main() {
				vec3 c = texture2D( uMap, vUv ).rgb;
				gl_FragColor = vec4( c * uGain * vFlicker, 1.0 );
				#include <colorspace_fragment>
			}`
	} );

}

// ------------------------------------------------------------------ sky

/** Night sky dome: gradient with city glow near the horizon and procedural stars. */
export function createSkyDome( radius = 1500 ): Mesh {

	const mat = new ShaderMaterial( {
		side: BackSide,
		depthWrite: false,
		fog: false,
		uniforms: { uTime: globalUniforms.uTime },
		vertexShader: /* glsl */`
			varying vec3 vDir;
			void main() {
				vDir = normalize( position );
				vec4 p = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
				gl_Position = p.xyww;
			}`,
		fragmentShader: /* glsl */`
			varying vec3 vDir;
			uniform float uTime;
			float h3( vec3 p ) { return fract( sin( dot( p, vec3( 127.1, 311.7, 74.7 ) ) ) * 43758.5453 ); }
			void main() {
				float y = vDir.y;
				vec3 top = vec3( 0.01, 0.012, 0.035 );
				vec3 mid = vec3( 0.04, 0.035, 0.09 );
				vec3 glow = vec3( 0.28, 0.12, 0.22 );
				vec3 c = mix( mid, top, smoothstep( 0.0, 0.55, y ) );
				c += glow * pow( 1.0 - clamp( y, 0.0, 1.0 ), 7.0 ) * 0.9;
				// stars
				vec3 p = vDir * 220.0;
				vec3 cell = floor( p );
				float s = h3( cell );
				vec3 f = fract( p ) - 0.5;
				float star = step( 0.985, s ) * smoothstep( 0.12, 0.0, length( f ) ) * smoothstep( 0.05, 0.3, y );
				star *= 0.6 + 0.4 * sin( uTime * ( 1.0 + s * 3.0 ) + s * 50.0 );
				c += vec3( star );
				// moon
				vec3 moonDir = normalize( vec3( -0.45, 0.42, -0.78 ) );
				float m = dot( vDir, moonDir );
				c += vec3( 0.9, 0.92, 1.0 ) * smoothstep( 0.9992, 0.9995, m );
				c += vec3( 0.25, 0.3, 0.45 ) * pow( max( m, 0.0 ), 400.0 ) * 0.6;
				gl_FragColor = vec4( c, 1.0 );
				#include <colorspace_fragment>
			}`
	} );
	const mesh = new Mesh( new SphereGeometry( radius, 32, 16 ), mat );
	mesh.frustumCulled = false;
	mesh.renderOrder = - 10;
	return mesh;

}

/**
 * Night environment map for reflections: dark gradient with scattered warm/neon light panels
 * (gives car paint and wet asphalt something interesting to reflect).
 */
export function createNightEnvironment( renderer: WebGLRenderer ): Texture {

	const scene = new Scene();
	scene.background = new Color( 0x05060c );
	const colors = [ 0xff3b8d, 0x3bf2ff, 0xffb347, 0xffd9a0, 0x7f6bff, 0xffffff ];
	const geo = new BoxGeometry( 1, 1, 1 );
	for ( let i = 0; i < 46; i ++ ) {

		const a = hash( i ) * Math.PI * 2;
		const y = - 1 + hash( i + 50 ) * 6;
		const r = 14 + hash( i + 90 ) * 6;
		const m = new Mesh( geo, new MeshBasicMaterial( { color: new Color( colors[ i % colors.length ] ).multiplyScalar( 0.6 + hash( i + 7 ) * 1.4 ) } ) );
		m.position.set( Math.cos( a ) * r, y, Math.sin( a ) * r );
		m.scale.set( 0.6 + hash( i + 3 ) * 3, 0.3 + hash( i + 5 ) * 1.6, 0.3 );
		m.lookAt( 0, y, 0 );
		scene.add( m );

	}

	// soft sky light from above
	const top = new Mesh( new BoxGeometry( 30, 0.5, 30 ), new MeshBasicMaterial( { color: 0x1a2240 } ) );
	top.position.y = 14;
	scene.add( top );
	const pm = new PMREMGenerator( renderer );
	const tex = pm.fromScene( scene, 0.02 ).texture;
	pm.dispose();
	return tex;

}
