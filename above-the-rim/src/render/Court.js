import { Color, Matrix4, Mesh, MeshStandardMaterial, PlaneGeometry, Texture, Vector4 } from 'three';
import { COURT } from '../sim/constants.js';
import { asphaltTexture, canvasTexture, woodTexture } from './textures.js';

const MAX_BLOBS = 24;

const PARS = /* glsl */`
	varying vec3 vCourt;
	uniform sampler2D tSurface;
	uniform sampler2D tLogo;
	uniform sampler2D tMirror;
	uniform sampler2D tApron;
	uniform mat4 uMirrorMatrix;
	uniform float uMirror;
	uniform float uTile;
	uniform float uGloss;
	uniform float uWear;
	uniform vec3 uLine;
	uniform vec3 uKey;
	uniform vec3 uBorder;
	uniform vec3 uArc;
	uniform vec4 uPaint; // key, border, arc, logo amounts
	uniform vec4 uBlobs[ ${ MAX_BLOBS } ];

	float aastep( float d ) { float w = fwidth( d ); return clamp( 0.5 - d / max( w, 1e-4 ), 0.0, 1.0 ); }
	float stroke( float d, float w ) { return aastep( abs( d ) - w * 0.5 ); }
	float boxDist( vec2 p, vec2 c, vec2 h ) { vec2 q = abs( p - c ) - h; return length( max( q, 0.0 ) ) + min( max( q.x, q.y ), 0.0 ); }
	float hash21( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }
	float vnoise( vec2 p ) {
		vec2 i = floor( p ), f = fract( p );
		f = f * f * ( 3.0 - 2.0 * f );
		return mix( mix( hash21( i ), hash21( i + vec2( 1.0, 0.0 ) ), f.x ), mix( hash21( i + vec2( 0.0, 1.0 ) ), hash21( i + 1.0 ), f.x ), f.y );
	}

	vec2 courtPaint( vec3 w, inout vec3 base ) {
		vec2 p = vec2( abs( w.x ), w.z );
		vec2 a = abs( w.xz );
		vec2 hoop = p - vec2( ${ COURT.hoopX.toFixed( 3 ) }, 0.0 );
		float r = length( hoop );
		float inside = aastep( boxDist( w.xz, vec2( 0.0 ), vec2( 14.0, 7.5 ) ) );

		// Painted areas
		float arcArea = p.x > 11.01 ? a.y - 6.6 : r - 6.75;
		float arc = aastep( arcArea ) * inside;
		float key = aastep( boxDist( p, vec2( 11.1, 0.0 ), vec2( 2.9, 2.45 ) ) );
		float border = ( 1.0 - inside ) * aastep( boxDist( w.xz, vec2( 0.0 ), vec2( 16.4, 9.4 ) ) );
		float keyCircle = aastep( length( p - vec2( 8.2, 0.0 ) ) - 1.8 );
		base = mix( base, base * 0.25 + uArc * 0.75 * ( 0.55 + 0.75 * dot( base, vec3( 0.3333 ) ) * 1.6 ), arc * uPaint.z );
		float grain = 0.72 + 0.5 * dot( base, vec3( 0.3333 ) );
		base = mix( base, uKey * grain, key * uPaint.x );
		base = mix( base, uKey * grain * 0.86, keyCircle * ( 1.0 - key ) * uPaint.x * 0.0 );
		base = mix( base, uBorder * grain, border * uPaint.y );

		// Lines
		float l = 0.0;
		const float W = 0.05;
		l = max( l, stroke( boxDist( w.xz, vec2( 0.0 ), vec2( 14.025, 7.525 ) ), W ) );
		l = max( l, stroke( w.x, W ) * inside );
		l = max( l, stroke( length( w.xz ) - 1.8, W ) );
		l = max( l, stroke( boxDist( p, vec2( 11.1, 0.0 ), vec2( 2.9, 2.425 ) ), W ) * inside );
		l = max( l, stroke( length( p - vec2( 8.2, 0.0 ) ) - 1.775, W ) * ( p.x < 8.2 ? 1.0 : step( 0.5, fract( atan( w.z, p.x - 8.2 ) * 3.2 ) ) ) );
		l = max( l, p.x > 11.01 ? stroke( a.y - 6.575, W ) * inside : stroke( r - 6.725, W ) );
		l = max( l, p.x > 12.45 ? 0.0 : stroke( r - 1.275, W ) );
		// Lane marks
		float tick = 0.0;
		for ( int i = 0; i < 4; i ++ ) {
			float x = i == 0 ? 12.2 : i == 1 ? 11.05 : i == 2 ? 10.2 : 9.35;
			tick = max( tick, aastep( boxDist( vec2( p.x, a.y ), vec2( x, 2.52 ), vec2( i == 0 ? 0.2 : 0.025, 0.05 ) ) ) );
		}
		l = max( l, tick );
		float wear = mix( 1.0, smoothstep( 0.18, 0.62, vnoise( w.xz * 3.1 ) * 0.55 + vnoise( w.xz * 11.0 ) * 0.45 ), uWear );
		base = mix( base, uLine, l * mix( 0.94, wear, step( 0.001, uWear ) ) );
		return vec2( max( l, max( key * uPaint.x, border * uPaint.y ) ), inside );
	}`;

/** The playing surface. Lines are evaluated in the shader so they stay sharp at any distance. */
export class CourtFloor {

	constructor( scene, theme, stage ) {

		this.stage = stage;
		this.theme = theme;
		this.enabled = theme.gloss > 0;
		const size = stage.quality.texture;
		this.surface = theme.surface === 'asphalt' ? asphaltTexture( size ) : woodTexture( size, theme.tone );
		this.logo = theme.logo ? canvasTexture( 1024, 1024, theme.logo ) : canvasTexture( 4, 4, () => {} );
		this.apron = theme.apron ? canvasTexture( 2048, 128, theme.apron ) : canvasTexture( 4, 4, () => {} );
		this.blobs = Array.from( { length: MAX_BLOBS }, () => new Vector4( 0, 0, 0, 0 ) );
		this.empty = new Texture();

		const color = c => new Color( c );
		this.uniforms = {
			tSurface: { value: this.surface }, tLogo: { value: this.logo }, tMirror: { value: this.empty }, tApron: { value: this.apron },
			uMirrorMatrix: { value: new Matrix4() }, uMirror: { value: 0 },
			uTile: { value: theme.surface === 'asphalt' ? 3.2 : 2.4 }, uGloss: { value: theme.gloss },
			uWear: { value: theme.wear || 0 }, uLine: { value: color( theme.line ) }, uKey: { value: color( theme.key ) },
			uBorder: { value: color( theme.border ) }, uArc: { value: color( theme.arc || theme.key ) },
			uPaint: { value: new Vector4( ...theme.paint ) }, uBlobs: { value: this.blobs }
		};

		const material = new MeshStandardMaterial( { roughness: 0.6, metalness: 0 } );
		material.defines = { COURT_FLOOR: 1 };

		material.onBeforeCompile = shader => {

			Object.assign( shader.uniforms, this.uniforms );
			shader.vertexShader = shader.vertexShader
				.replace( '#include <common>', '#include <common>\nvarying vec3 vCourt;' )
				.replace( '#include <begin_vertex>', '#include <begin_vertex>\nvCourt = ( modelMatrix * vec4( position, 1.0 ) ).xyz;' );

			shader.fragmentShader = shader.fragmentShader
				.replace( '#include <common>', '#include <common>\n' + PARS )
				.replace( '#include <map_fragment>', /* glsl */`
					vec4 surface = texture2D( tSurface, vCourt.xz / uTile );
					vec3 base = surface.rgb;
					base *= 0.9 + 0.2 * vnoise( vCourt.xz * 0.35 );
					vec2 paint = courtPaint( vCourt, base );
					vec2 lq = vCourt.xz * vec2( 1.0, - 1.0 ) / 4.6 + 0.5;
					if ( uPaint.w > 0.0 && lq.x > 0.0 && lq.x < 1.0 && lq.y > 0.0 && lq.y < 1.0 ) {
						vec4 logo = texture2D( tLogo, lq );
						base = mix( base, logo.rgb * ( 0.75 + 0.4 * dot( surface.rgb, vec3( 0.3333 ) ) ), logo.a * uPaint.w );
					}
					if ( uPaint.w > 0.0 && abs( vCourt.x ) < 9.0 && abs( vCourt.z ) > 7.72 && abs( vCourt.z ) < 8.85 ) {
												vec4 ap = texture2D( tApron, vec2( vCourt.x / 18.0 + 0.5, ( vCourt.z < 0.0 ? - vCourt.z - 7.72 : 8.85 - vCourt.z ) / 1.13 ) );
						base = mix( base, ap.rgb, ap.a );
					}
					float occlusion = 1.0;
					for ( int i = 0; i < ${ MAX_BLOBS }; i ++ ) {
						vec4 b = uBlobs[ i ];
						if ( b.w <= 0.0 ) continue;
						vec2 q = ( vCourt.xz - b.xy ) / b.z;
						float f = exp( - dot( q, q ) * 2.6 );
						occlusion *= 1.0 - f * b.w;
					}
					diffuseColor.rgb = base;` )
				.replace( '#include <roughnessmap_fragment>', /* glsl */`
					float roughnessFactor = uGloss > 0.0 ? mix( 0.3, 0.62, surface.a ) : 0.9 - paint.x * 0.12;` )
				.replace( '#include <aomap_fragment>', /* glsl */`
					reflectedLight.indirectDiffuse *= occlusion;
					reflectedLight.indirectSpecular *= occlusion;
					reflectedLight.directDiffuse *= mix( 1.0, occlusion, 0.55 );
					if ( uMirror > 0.0 ) {
						vec4 mp = uMirrorMatrix * vec4( vCourt, 1.0 );
						vec2 muv = mp.xy / mp.w;
						vec2 bend = ( surface.rg - vec2( 0.62, 0.45 ) ) * 0.006;
						float level = 1.3 + surface.a * 2.6;
						vec3 mirror = textureLod( tMirror, muv + bend, level ).rgb * 0.65 + textureLod( tMirror, muv + bend, level + 1.8 ).rgb * 0.35;
						float cosine = saturate( dot( normal, normalize( vViewPosition ) ) );
						float fresnel = 0.045 + 0.62 * pow( 1.0 - cosine, 4.0 );
						reflectedLight.indirectSpecular = mix( reflectedLight.indirectSpecular * 0.35, min( mirror, vec3( 6.0 ) ) * fresnel * uGloss, uMirror );
					}` );

		};

		this.mesh = new Mesh( new PlaneGeometry( theme.width || 44, theme.depth || 30 ).rotateX( - Math.PI / 2 ), material );
		this.mesh.receiveShadow = true;
		scene.add( this.mesh );
		if ( this.enabled ) stage.setReflector( this );

	}

	setMirror( texture, matrix ) {

		this.uniforms.tMirror.value = texture || this.empty;
		this.uniforms.uMirrorMatrix.value = matrix;
		this.uniforms.uMirror.value = texture ? 1 : 0;

	}

	hide( hidden ) {

		this.mesh.visible = ! hidden;

	}

	/** Grounding shadow under a body part. */
	setBlob( i, x, z, radius, strength ) {

		if ( i < MAX_BLOBS ) this.blobs[ i ].set( x, z, radius, strength );

	}

	dispose() {

		if ( this.stage.reflector === this ) this.stage.setReflector( null );
		this.mesh.removeFromParent();
		this.mesh.geometry.dispose();
		this.mesh.material.dispose();
		this.surface.dispose();
		this.logo.dispose();
		this.apron.dispose();

	}

}
