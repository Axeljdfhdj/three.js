import { BufferAttribute, BufferGeometry, Color, DoubleSide, Matrix4, MeshStandardMaterial, Skeleton, SkinnedMesh, Sphere, Vector3, Vector4 } from 'three';
import { canvasTexture } from '../textures.js';
import { BONE_COUNT, JOINTS, proportions } from './Rig.js';
import { PART, sculptBody, sculptHair, sculptHeadband } from './Sculpt.js';
import { lerp, smoothstep } from '../../core/math.js';

const VERTEX_PARS = /* glsl */`
	attribute vec3 aRest;
	attribute vec3 aRestNormal;
	attribute float aPart;
	uniform vec3 uSway;
	varying vec3 vRest;
	varying vec3 vRestNormal;
	varying float vPart;`;

const FRAGMENT_PARS = /* glsl */`
	varying vec3 vRest;
	varying vec3 vRestNormal;
	varying float vPart;
	uniform vec3 uSkin, uHair, uJersey, uAccent, uTrim, uShoe, uShoeAccent, uSole, uSleeve, uBand;
	uniform vec4 uFeatures; // beard, unused, sleeve side, painted hair
	uniform float uPattern, uSweat;
	uniform sampler2D tKit;
	float aHash( vec3 p ) { p = fract( p * 0.3183099 + 0.1 ); p *= 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
	float aNoise( vec3 x ) {
		vec3 i = floor( x ), f = fract( x );
		f = f * f * ( 3.0 - 2.0 * f );
		return mix( mix( mix( aHash( i ), aHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( aHash( i + vec3( 0, 1, 0 ) ), aHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
			mix( mix( aHash( i + vec3( 0, 0, 1 ) ), aHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( aHash( i + vec3( 0, 1, 1 ) ), aHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
	}
	float band( float v, float a, float b, float s ) { return smoothstep( a - s, a + s, v ) * ( 1.0 - smoothstep( b - s, b + s, v ) ); }
	float hairEdge( vec3 p ) {
		float x = abs( p.x );
		return 1.947 - ( 0.082 - p.z ) * 0.76 - 0.012 * smoothstep( 0.03, 0.06, x ) * smoothstep( 0.0, 0.06, p.z );
	}

	void athleteSkin( vec3 p, vec3 n, inout vec3 c, inout float rough, inout float bump ) {
		float x = abs( p.x );
		c = uSkin;
		c *= 0.94 + 0.12 * aNoise( p * 26.0 );
		rough = mix( 0.56, 0.36, uSweat );
		// Knees, elbows and knuckles run darker, palms lighter
		c *= 1.0 - 0.16 * smoothstep( 0.05, 0.0, abs( p.y - 0.54 ) ) * step( p.y, 0.7 ) * smoothstep( 0.0, 0.5, n.z );
		c *= 1.0 - 0.16 * smoothstep( 0.045, 0.0, abs( x - 0.5 ) ) * smoothstep( 0.1, 0.7, - n.z );
		if ( x > 0.79 ) c = mix( c, mix( c, vec3( 0.84, 0.6, 0.47 ), 0.5 ), smoothstep( 0.1, 0.6, - n.y ) );
		if ( x > 0.79 ) c *= 1.0 - 0.13 * smoothstep( 0.55, 0.9, aNoise( p * vec3( 130.0, 40.0, 40.0 ) ) ) * step( 0.0, n.y );

		// Accessories
		float sleeve = uFeatures.z == 0.0 ? 0.0 : step( 0.0, p.x * uFeatures.z ) * band( x, 0.285, 0.735, 0.002 );
		if ( p.y > 1.4 && sleeve > 0.5 ) { c = uSleeve * ( 0.9 + 0.1 * sin( x * 900.0 ) ); rough = 0.75; }
		// Crew socks
		if ( p.y < 0.5 ) {
			float sock = 1.0 - smoothstep( 0.288, 0.2905, p.y );
			vec3 knit = mix( vec3( 0.86 ), uJersey, band( p.y, 0.252, 0.272, 0.001 ) );
			if ( sock > 0.5 ) { c = knit * ( 0.92 + 0.08 * sin( atan( p.z + 0.01, x - 0.1 ) * 46.0 ) ); rough = 0.92; bump += 0.0006 * sin( p.y * 900.0 ); }
		}

		if ( p.y > 1.745 && x < 0.12 ) {
			vec3 base = c;
			float front = step( 0.03, p.z );
			// Warmth on cheeks, nose and ears
			c = mix( c, c * vec3( 1.1, 0.86, 0.82 ), 0.35 * ( smoothstep( 0.03, 0.0, length( p.xy - vec2( sign( p.x ) * 0.045, 1.846 ) ) ) + smoothstep( 0.02, 0.0, length( p - vec3( 0.0, 1.848, 0.11 ) ) ) + smoothstep( 0.074, 0.082, x ) ) );
			c *= 1.0 - 0.22 * smoothstep( 0.02, 0.006, length( ( p.xy - vec2( sign( p.x ) * 0.0315, 1.8755 ) ) * vec2( 0.8, 1.2 ) ) ) * front;
			// Hair painted on to the scalp, softening at the edge
			float edge = p.y - hairEdge( p );
			float grain = aNoise( p * 260.0 );
			float cover = smoothstep( - 0.003, 0.006, edge + ( grain - 0.5 ) * 0.006 );
			c = mix( c, uHair, cover * uFeatures.w );
			// Beard follows the jaw
			float jaw = smoothstep( 1.836, 1.822, p.y + max( 0.0, 0.028 - x ) * 0.45 ) * smoothstep( - 0.03, 0.0, p.z ) * smoothstep( 1.762, 1.772, p.y );
			float side = band( p.z, - 0.012, 0.012, 0.006 ) * band( p.y, 1.815, 1.885, 0.005 ) * step( 0.05, x );
			float lipGap = smoothstep( 0.9, 1.15, length( ( p.xy - vec2( 0.0, 1.8115 ) ) / vec2( 0.027, 0.0125 ) ) );
			float stash = band( p.y, 1.8225, 1.832, 0.002 ) * step( x, 0.03 ) * front;
			float beard = max( max( jaw, side * 0.8 ) * lipGap, stash );
			c = mix( c, uHair * 0.9 + base * 0.08, beard * uFeatures.x * ( 0.62 + 0.38 * grain ) );
			rough = mix( rough, 0.8, max( beard * uFeatures.x, cover * uFeatures.w ) );

			if ( p.z > 0.05 ) {
				// Brows
				vec2 b = vec2( x - 0.034, p.y - 1.8955 + ( x - 0.034 ) * ( x - 0.034 ) * 7.0 - ( x - 0.034 ) * 0.1 );
				float brow = smoothstep( 1.15, 0.7, length( b / vec2( 0.0205, 0.0042 ) ) );
				c = mix( c, uHair * 0.8 + base * 0.1, brow * 0.88 );
				// Lips
				vec2 m = vec2( x, p.y - 1.8118 );
				float bow = 0.0082 * ( 1.0 - pow( x / 0.0245, 2.0 ) ) - 0.0016 * smoothstep( 0.006, 0.0, x ) * step( 0.0, m.y );
				float lips = smoothstep( 0.0012, - 0.0006, abs( m.y ) - bow );
				c = mix( c, base * vec3( 0.86, 0.58, 0.56 ), lips * 0.75 );
				c *= 1.0 - 0.6 * smoothstep( 0.0014, 0.0002, abs( m.y + 0.0004 ) ) * step( x, 0.0235 );
				if ( lips > 0.5 ) rough = 0.42;
				// Nostrils
				c *= 1.0 - 0.7 * smoothstep( 0.0042, 0.002, length( ( p - vec3( sign( p.x ) * 0.0088, 1.8395, p.z ) ).xy * vec2( 0.8, 1.2 ) ) );
				// Eyes
				vec2 e = vec2( x - 0.0315, p.y - 1.8748 );
				float lid = 0.0054 * ( 1.0 - pow( abs( e.x ) / 0.0142, 2.2 ) );
				float open = smoothstep( 0.0008, - 0.0002, abs( e.y + e.x * 0.06 ) - lid );
				float r = length( e - vec2( 0.0, 0.0004 ) );
				// Whites shimmer once they are smaller than a pixel, so they settle into shadow with distance
				float coarse = smoothstep( 0.0015, 0.005, fwidth( p.y ) );
				vec3 eye = mix( mix( vec3( 0.6, 0.57, 0.55 ), vec3( 0.1, 0.08, 0.07 ), coarse ), vec3( 0.075, 0.036, 0.02 ), smoothstep( 0.0066, 0.0058, r ) );
				eye = mix( eye, vec3( 0.008 ), smoothstep( 0.0032, 0.0026, r ) );
				eye *= 0.55 + 0.45 * smoothstep( 0.0062, - 0.001, e.y );
				eye += ( 0.5 - 0.5 * coarse ) * smoothstep( 0.0016, 0.0008, length( e - vec2( 0.0022 * sign( p.x ), 0.0026 ) ) );
				float line = smoothstep( 0.0022, 0.0, abs( abs( e.y + e.x * 0.06 ) - lid ) ) * step( abs( e.x ), 0.0145 ) * ( e.y > 0.0 ? 0.85 : 0.35 );
				c = mix( c * ( 1.0 - line ), eye, open );
				if ( open > 0.5 ) rough = mix( 0.12, 0.6, coarse );
			}
		}
	}

	void athleteSurface( inout vec3 c, inout float rough, inout float bump ) {
		vec3 p = vRest, n = normalize( vRestNormal );
		float x = abs( p.x );
		int part = int( vPart + 0.5 );
		bump = 0.0;

		if ( part == 0 ) {
			athleteSkin( p, n, c, rough, bump );
		} else if ( part == 1 ) {
			// Shoes: sculpted sole, contrast heel, side emblem and laces
			float fx = x - 0.104;
			float wave = 0.034 + 0.007 * smoothstep( 0.02, - 0.09, p.z ) + 0.004 * smoothstep( 0.12, 0.2, p.z );
			c = uShoe;
			rough = 0.55;
			float knit = sin( p.z * 620.0 ) * sin( p.y * 620.0 );
			c *= 0.96 + 0.04 * knit;
			// Tilted hoop on both sides, the same rim as the title
			vec2 hq = vec2( p.z - 0.052, p.y - 0.076 );
			hq = vec2( hq.x * 0.94 - hq.y * 0.34, hq.x * 0.34 + hq.y * 0.94 );
			float hoop = band( length( hq / vec2( 0.066, 0.025 ) ), 0.66, 1.0, 0.06 ) * smoothstep( 0.4, 0.55, abs( n.x ) );
			c = mix( c, uShoeAccent, max( hoop, smoothstep( - 0.068, - 0.074, p.z ) * step( 0.05, p.y ) ) );
			float lace = step( abs( fx ), 0.02 ) * band( p.z, 0.008, 0.108, 0.002 ) * step( 0.06, p.y ) * smoothstep( 0.2, 0.5, n.y + n.z * 0.4 );
			c = mix( c, mix( uShoe * 0.35, uSole, step( 0.42, fract( ( p.z - p.y * 0.3 ) * 72.0 ) ) ), lace );
			if ( p.y > 0.186 ) c = uShoeAccent;
			if ( p.y < wave ) { c = uSole * ( 0.9 + 0.1 * step( 0.5, fract( p.z * 60.0 ) ) * step( p.y, 0.014 ) ); if ( p.y < 0.006 ) c = uShoeAccent * 0.8; rough = 0.6; }
			c *= 0.55 + 0.45 * smoothstep( 0.0, 0.003, abs( p.y - wave ) );
		} else if ( part == 2 ) {
			float g = aNoise( p * 210.0 ), g2 = aNoise( p * 90.0 );
			c = uHair * ( 0.62 + 0.5 * g + 0.25 * g2 );
			rough = 0.86;
			bump = 0.0016 * g;
		} else if ( part == 3 ) {
			// Openings are cut here so their edges stay crisp
			float armX = 0.137 + ( p.y < 1.56 ? 3.4 : 0.6 ) * ( p.y - 1.56 ) * ( p.y - 1.56 );
			float arm = p.y > 1.43 ? armX - x : 1.0;
			float neck = ( length( vec2( p.x / 0.082, ( p.y - 1.672 ) / ( p.z > - 0.02 ? 0.128 : 0.056 ) ) ) - 1.0 ) * 0.07;
			float hole = min( arm, neck );
			if ( hole < 0.0 || p.y > 1.665 && x < 0.07 ) discard;
			c = uJersey;
			rough = 0.82;
			float sideways = smoothstep( 0.62, 0.7, abs( n.x ) );
			int pat = int( uPattern + 0.5 );
			if ( pat == 0 ) c = mix( c, uAccent, sideways * step( p.y, 1.5 ) );
			else if ( pat == 1 ) c = mix( c, uAccent, 0.8 * step( 0.9, fract( p.x * 30.0 + 0.45 ) ) );
			else if ( pat == 2 ) c = mix( c, uAccent, step( abs( p.y - 1.17 - x * 0.35 ), 0.035 ) );
			else if ( pat == 3 ) c = mix( c, uAccent, smoothstep( 1.32, 1.0, p.y ) );
			else c = mix( c, uTrim, sideways * step( 0.5, fract( ( p.y + abs( p.z ) ) * 14.0 ) ) );
			bool front = n.z > 0.0;
			vec2 q = vec2( front ? p.x : - p.x, p.y );
			vec2 uv = vec2( q.x / 0.36 + 0.5, ( q.y - 1.13 ) / 0.42 );
			vec2 dx = dFdx( p.xy ) * vec2( 0.5 / 0.36, 1.0 / 0.42 ), dy = dFdy( p.xy ) * vec2( 0.5 / 0.36, 1.0 / 0.42 );
			if ( uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0 && abs( n.z ) > 0.25 ) {
				vec4 ink = textureGrad( tKit, vec2( uv.x * 0.5 + ( front ? 0.0 : 0.5 ), uv.y ), dx, dy );
				c = mix( c, ink.rgb, ink.a );
			}
			c = mix( c, uTrim, smoothstep( 0.0145, 0.013, hole ) );
			c *= 0.965 + 0.035 * sin( p.x * 1500.0 ) * sin( p.y * 1500.0 );
			float loose = 0.35 + 0.65 * smoothstep( 1.42, 1.1, p.y );
			bump = loose * ( 0.012 * aNoise( vec3( p.x * 20.0 + p.y * 9.0, p.y * 11.0 - x * 16.0, p.z * 20.0 ) ) + 0.004 * aNoise( p * vec3( 52.0, 28.0, 52.0 ) ) );
		} else if ( part == 5 ) {
			c = uBand * ( 0.93 + 0.07 * sin( atan( p.x, p.z + 0.018 ) * 90.0 ) );
			rough = 0.9;
		} else {
			c = uJersey;
			rough = 0.8;
			float sideways = smoothstep( 0.7, 0.76, n.x * sign( p.x ) );
			c = mix( c, uAccent, sideways );
			c = mix( c, uTrim, step( p.y, 0.622 ) );
			c = mix( c, uTrim, step( 1.068, p.y ) );
			c *= 0.965 + 0.035 * sin( ( p.x + p.z ) * 1500.0 ) * sin( p.y * 1500.0 );
			c *= 0.72 + 0.28 * smoothstep( 0.0, 0.045, x );
			bump = 0.013 * aNoise( vec3( p.x * 24.0, p.y * 7.0, p.z * 24.0 ) ) + 0.004 * aNoise( p * vec3( 60.0, 24.0, 60.0 ) );
		}
	}

	vec3 athleteBump( vec3 pos, vec3 normal, float h, float side ) {
		vec3 sx = dFdx( pos ), sy = dFdy( pos );
		vec3 r1 = cross( sy, normal ), r2 = cross( normal, sx );
		float det = dot( sx, r1 ) * side;
		vec3 grad = sign( det ) * ( dFdx( h ) * r1 + dFdy( h ) * r2 );
		return normalize( abs( det ) * normal - grad );
	}`;

/** Skeleton fed directly with world space bone matrices. */
class PoseSkeleton extends Skeleton {

	constructor() {

		super( new Array( BONE_COUNT ).fill( null ), Array.from( { length: BONE_COUNT }, () => new Matrix4() ) );
		this.boneMatrices.fill( 0 );

	}

	update() {

		if ( this.boneTexture !== null ) this.boneTexture.needsUpdate = true;

	}

}

function luminance( c ) {

	return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

}

/** Chooses clearly different uniforms for two teams. */
export function pickKits( home, away ) {

	const kit = ( c, light ) => light
		? { base: c.secondary, accent: c.primary, trim: c.accent, ink: c.primary }
		: { base: c.primary, accent: c.accent, trim: c.secondary, ink: c.secondary };
	const h = new Color( home.colors.primary ), a = new Color( away.colors.primary ), s = new Color( away.colors.secondary );
	const gap = ( p, q ) => Math.hypot( p.r - q.r, p.g - q.g, p.b - q.b ) + Math.abs( luminance( p ) - luminance( q ) );
	const kits = [ kit( home.colors, false ), kit( away.colors, gap( h, s ) >= gap( h, a ) ) ];

	for ( const k of kits ) {

		// Numbers must be readable on the shirt.
		if ( Math.abs( luminance( new Color( k.ink ) ) - luminance( new Color( k.base ) ) ) < 0.12 ) k.ink = luminance( new Color( k.base ) ) > 0.25 ? '#14181b' : '#fbf6ea';
		if ( Math.abs( luminance( new Color( k.trim ) ) - luminance( new Color( k.base ) ) ) < 0.03 ) k.trim = k.ink;

	}

	return kits;

}

function kitTexture( profile, kit, team ) {

	return canvasTexture( 1024, 598, ( g, w, h ) => {

		g.clearRect( 0, 0, w, h );
		// Transparent texels still filter towards the ink, so edges stay clean.
		g.textAlign = 'center';
		g.textBaseline = 'alphabetic';
		const ink = kit.ink, edge = kit.trim === kit.ink ? kit.accent : kit.trim;
		const write = ( text, x, y, size, maxWidth, outline ) => {

			g.font = `900 ${ size }px "Big Shoulders Display", "Arial Narrow", sans-serif`;
			const k = Math.min( 1, maxWidth / g.measureText( text ).width );
			g.save();
			g.translate( x, y );
			g.scale( k, 1 );
			if ( outline ) {

				g.strokeStyle = edge;
				g.lineWidth = outline;
				g.lineJoin = 'round';
				g.strokeText( text, 0, 0 );

			}

			g.fillStyle = ink;
			g.fillText( text, 0, 0 );
			g.restore();

		};

		const q = w / 4, number = String( profile.number );
		write( ( team.nick || team.abbr || team.name || '' ).toUpperCase().split( ' ' )[ 0 ], q, h * 0.3, 88, w * 0.31, 0 );
		write( number, q, h * 0.72, 232, w * 0.3, 14 );
		write( profile.name.split( ' ' ).slice( - 1 )[ 0 ].toUpperCase(), q * 3, h * 0.2, 76, w * 0.36, 0 );
		write( number, q * 3, h * 0.82, 330, w * 0.38, 18 );

	} );

}

const _c = new Color();

/** Presses hair flat where the headband goes. */
function flattenUnderBand( rest, part, count ) {

	for ( let i = 0; i < count; i ++ ) {

		const o = i * 3, x = rest[ o ], z = rest[ o + 2 ] + 0.018;
		if ( part[ i ] !== PART.hair ) continue;
		const away = smoothstep( 0.02, 0.04, Math.abs( rest[ o + 1 ] - 1.928 - ( z - 0.002 ) * 0.1 ) );
		const f = Math.hypot( x / 0.0835, z / 0.1025 );
		if ( f <= 1 || away >= 1 ) continue;
		const k = lerp( 1 / f, 1, away );
		rest[ o ] = x * k;
		rest[ o + 2 ] = z * k - 0.018;

	}

}

/** One player's mesh: geometry warped to their build, one material for skin, hair, kit and shoes. */
export class AthleteModel {

	/**
	 * @param {Object} profile - Player profile.
	 * @param {Object} team - Team with name, nick or abbr.
	 * @param {Object} kit - { base, accent, trim, ink }.
	 * @param {Object} [options] - { lod, pattern }
	 */
	constructor( profile, team, kit, { lod = 1, pattern = 0 } = {} ) {

		this.profile = profile;
		this.shape = proportions( profile );
		this.geometry = this.buildGeometry( lod );
		this.texture = kitTexture( profile, kit, team );
		const look = profile.look, color = c => new Color( c );
		const hair = look.hair || 'buzz';
		const shoe = color( look.shoes || kit.base );
		const shoeAccent = look.shoesAccent ? color( look.shoesAccent ) : Math.abs( luminance( shoe ) - luminance( color( kit.base ) ) ) > 0.08 ? color( kit.base ) : color( kit.trim );

		this.uniforms = {
			uSkin: { value: color( look.skin ) }, uHair: { value: color( look.hairColor ) }, uJersey: { value: color( kit.base ) }, uAccent: { value: color( kit.accent ) }, uTrim: { value: color( kit.trim ) },
			uShoe: { value: shoe }, uShoeAccent: { value: shoeAccent }, uSole: { value: color( luminance( shoe ) > 0.55 ? '#d5dad9' : '#f3f0e8' ) },
			uSleeve: { value: color( luminance( color( kit.base ) ) < 0.05 ? '#e8e4da' : '#17191c' ) }, uBand: { value: color( kit.trim ) },
			uFeatures: { value: new Vector4( look.beard ? 0.92 : 0, look.headband ? 1 : 0, look.sleeve ? ( profile.leftHanded ? 1 : - 1 ) : 0, hair === 'bald' ? 0.12 : hair === 'buzz' ? 0.86 : 0.95 ) },
			uPattern: { value: pattern }, uSweat: { value: 0.1 }, uSway: { value: new Vector3() }, tKit: { value: this.texture }
		};

		const material = new MeshStandardMaterial( { side: DoubleSide, roughness: 0.6, envMapIntensity: 0.85 } );
		material.customProgramCacheKey = () => 'athlete';

		material.onBeforeCompile = shader => {

			Object.assign( shader.uniforms, this.uniforms );
			shader.vertexShader = shader.vertexShader
				.replace( '#include <common>', '#include <common>\n' + VERTEX_PARS )
				.replace( '#include <skinning_vertex>', /* glsl */`#include <skinning_vertex>
					vRest = aRest;
					vRestNormal = aRestNormal;
					vPart = aPart;
					if ( aPart > 3.5 && aPart < 4.5 ) transformed += uSway * smoothstep( 0.98, 0.6, aRest.y );
					else if ( aPart > 2.5 && aPart < 3.5 ) transformed += uSway * 0.25 * smoothstep( 1.4, 1.1, aRest.y );` );
			shader.fragmentShader = shader.fragmentShader
				.replace( '#include <common>', '#include <common>\n' + FRAGMENT_PARS )
				.replace( '#include <map_fragment>', 'vec3 athleteColor = vec3( 0.5 ); float athleteRough = 0.6, athleteHeight = 0.0;\nathleteSurface( athleteColor, athleteRough, athleteHeight );\ndiffuseColor.rgb = athleteColor;' )
				.replace( '#include <roughnessmap_fragment>', 'float roughnessFactor = athleteRough;' )
				.replace( '#include <normal_fragment_maps>', 'normal = athleteBump( - vViewPosition, normal, athleteHeight, faceDirection );' )
				.replace( '#include <opaque_fragment>', /* glsl */`
					if ( vPart < 0.5 ) {
						// A little light bleeds through skin at grazing angles
						float rim = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 3.0 );
						outgoingLight += diffuseColor.rgb * vec3( 1.0, 0.45, 0.3 ) * rim * 0.22;
					}
					#include <opaque_fragment>` );

		};

		this.material = material;
		this.skeleton = new PoseSkeleton();
		this.mesh = new SkinnedMesh( this.geometry, material );
		this.mesh.bind( this.skeleton, new Matrix4() );
		this.mesh.frustumCulled = false;
		this.mesh.boundingSphere = new Sphere( new Vector3(), 1e4 ); // bones are written directly, so three cannot measure it
		this.mesh.castShadow = true;
		this.mesh.receiveShadow = true;
		this.mesh.matrixAutoUpdate = false;

	}

	buildGeometry( lod ) {

		const body = sculptBody( lod ), hair = sculptHair( this.profile.look.hair, lod );
		const sources = [ body ];
		if ( hair ) sources.push( hair );
		if ( this.profile.look.headband ) sources.push( sculptHeadband() );
		const count = sources.reduce( ( n, s ) => n + s.count, 0 ), indices = sources.reduce( ( n, s ) => n + s.index.length, 0 );
		const position = new Float32Array( count * 3 ), normal = new Float32Array( count * 3 ), rest = new Float32Array( count * 3 ), restNormal = new Float32Array( count * 3 );
		const part = new Float32Array( count ), skinIndex = new Uint16Array( count * 4 ), skinWeight = new Float32Array( count * 4 ), index = new Uint32Array( indices );
		const { joints, scales } = this.shape;
		let v = 0, o = 0;

		for ( const s of sources ) {

			rest.set( s.position, v * 3 );
			restNormal.set( s.normal, v * 3 );
			part.set( s.part, v );
			skinIndex.set( s.skinIndex, v * 4 );
			skinWeight.set( s.skinWeight, v * 4 );
			for ( let i = 0; i < s.index.length; i ++ ) index[ o + i ] = s.index[ i ] + v;
			o += s.index.length;
			v += s.count;

		}

		if ( this.profile.look.headband ) flattenUnderBand( rest, part, count );

		for ( let i = 0; i < count; i ++ ) {

			let x = 0, y = 0, z = 0, sx = 0, sy = 0, sz = 0;
			const rx = rest[ i * 3 ], ry = rest[ i * 3 + 1 ], rz = rest[ i * 3 + 2 ];

			for ( let k = 0; k < 4; k ++ ) {

				const w = skinWeight[ i * 4 + k ];
				if ( w === 0 ) continue;
				const b = skinIndex[ i * 4 + k ], j = JOINTS[ b ], t = joints[ b ], s = scales[ b ];
				x += w * ( t[ 0 ] + ( rx - j[ 0 ] ) * s[ 0 ] );
				y += w * ( t[ 1 ] + ( ry - j[ 1 ] ) * s[ 1 ] );
				z += w * ( t[ 2 ] + ( rz - j[ 2 ] ) * s[ 2 ] );
				sx += w * s[ 0 ];
				sy += w * s[ 1 ];
				sz += w * s[ 2 ];

			}

			position[ i * 3 ] = x;
			position[ i * 3 + 1 ] = y;
			position[ i * 3 + 2 ] = z;
			const nx = restNormal[ i * 3 ] / sx, ny = restNormal[ i * 3 + 1 ] / sy, nz = restNormal[ i * 3 + 2 ] / sz, l = Math.hypot( nx, ny, nz ) || 1;
			normal[ i * 3 ] = nx / l;
			normal[ i * 3 + 1 ] = ny / l;
			normal[ i * 3 + 2 ] = nz / l;

		}

		const g = new BufferGeometry();
		g.setAttribute( 'position', new BufferAttribute( position, 3 ) );
		g.setAttribute( 'normal', new BufferAttribute( normal, 3 ) );
		g.setAttribute( 'aRest', new BufferAttribute( rest, 3 ) );
		g.setAttribute( 'aRestNormal', new BufferAttribute( restNormal, 3 ) );
		g.setAttribute( 'aPart', new BufferAttribute( part, 1 ) );
		g.setAttribute( 'skinIndex', new BufferAttribute( skinIndex, 4 ) );
		g.setAttribute( 'skinWeight', new BufferAttribute( skinWeight, 4 ) );
		g.setIndex( new BufferAttribute( index, 1 ) );
		return g;

	}

	/** Uploads a pose: 7 floats per bone ( position, quaternion ) in world space. */
	apply( pose ) {

		const out = this.skeleton.boneMatrices, { joints } = this.shape;

		for ( let i = 0; i < BONE_COUNT; i ++ ) {

			const o = i * 7, m = i * 16, j = joints[ i ];
			const x = pose[ o + 3 ], y = pose[ o + 4 ], z = pose[ o + 5 ], w = pose[ o + 6 ];
			const x2 = x + x, y2 = y + y, z2 = z + z;
			const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
			const a = 1 - ( yy + zz ), b = xy + wz, c = xz - wy, d = xy - wz, e = 1 - ( xx + zz ), f = yz + wx, g = xz + wy, h = yz - wx, k = 1 - ( xx + yy );
			out[ m ] = a;
			out[ m + 1 ] = b;
			out[ m + 2 ] = c;
			out[ m + 4 ] = d;
			out[ m + 5 ] = e;
			out[ m + 6 ] = f;
			out[ m + 8 ] = g;
			out[ m + 9 ] = h;
			out[ m + 10 ] = k;
			out[ m + 12 ] = pose[ o ] - ( a * j[ 0 ] + d * j[ 1 ] + g * j[ 2 ] );
			out[ m + 13 ] = pose[ o + 1 ] - ( b * j[ 0 ] + e * j[ 1 ] + h * j[ 2 ] );
			out[ m + 14 ] = pose[ o + 2 ] - ( c * j[ 0 ] + f * j[ 1 ] + k * j[ 2 ] );
			out[ m + 15 ] = 1;

		}

	}

	setSweat( v ) {

		this.uniforms.uSweat.value = v;

	}

	setLook( key, value ) {

		this.uniforms[ key ].value.copy( _c.set( value ) );

	}

	dispose() {

		this.geometry.dispose();
		this.material.dispose();
		this.texture.dispose();
		this.skeleton.dispose();
		this.mesh.removeFromParent();

	}

}
