import {
	ACESFilmicToneMapping, BufferAttribute, BufferGeometry, Color, HalfFloatType, LinearFilter, LinearMipmapLinearFilter,
	Matrix4, Mesh, OrthographicCamera, PCFShadowMap, PerspectiveCamera, PMREMGenerator, Scene, ShaderMaterial, SRGBColorSpace,
	Vector2, Vector3, WebGLRenderer, WebGLRenderTarget
} from 'three';
import { clamp } from '../core/math.js';

/**
 * Quality presets. `scale` caps the device pixel ratio, `lod` picks the athlete
 * mesh, `crowd` scales the number of spectators.
 */
export const QUALITY = {
	low: { label: 'Low', scale: 1, shadow: 1024, reflection: 0, post: false, samples: 0, lod: 1, crowd: 0.35, texture: 512 },
	medium: { label: 'Medium', scale: 1.5, shadow: 2048, reflection: 0, post: true, samples: 4, lod: 0, crowd: 0.7, texture: 1024 },
	high: { label: 'High', scale: 2, shadow: 4096, reflection: 0.5, post: true, samples: 4, lod: 0, crowd: 1, texture: 1024 }
};

const FULLSCREEN = /* glsl */`
	varying vec2 vUv;
	void main() {
		vUv = uv;
		gl_Position = vec4( position.xy, 0.0, 1.0 );
	}`;

const DOWN = /* glsl */`
	uniform sampler2D tInput;
	uniform vec2 uTexel;
	uniform float uThreshold;
	varying vec2 vUv;
	vec3 tap( vec2 o ) { return min( texture2D( tInput, vUv + o * uTexel ).rgb, vec3( 24.0 ) ); }
	void main() {
		vec3 c = tap( vec2( 0.0 ) ) * 0.25;
		c += ( tap( vec2( 1.0, 1.0 ) ) + tap( vec2( - 1.0, 1.0 ) ) + tap( vec2( 1.0, - 1.0 ) ) + tap( vec2( - 1.0, - 1.0 ) ) ) * 0.125;
		c += ( tap( vec2( 2.0, 0.0 ) ) + tap( vec2( - 2.0, 0.0 ) ) + tap( vec2( 0.0, 2.0 ) ) + tap( vec2( 0.0, - 2.0 ) ) ) * 0.0625;
		if ( uThreshold > 0.0 ) {
			float l = max( c.r, max( c.g, c.b ) );
			c *= smoothstep( uThreshold, uThreshold * 2.2, l );
		}
		gl_FragColor = vec4( c, 1.0 );
	}`;

const UP = /* glsl */`
	uniform sampler2D tInput;
	uniform sampler2D tBase;
	uniform vec2 uTexel;
	varying vec2 vUv;
	void main() {
		vec3 c = texture2D( tInput, vUv ).rgb * 0.25;
		for ( int i = 0; i < 4; i ++ ) {
			vec2 d = i == 0 ? vec2( 1.0, 0.0 ) : i == 1 ? vec2( - 1.0, 0.0 ) : i == 2 ? vec2( 0.0, 1.0 ) : vec2( 0.0, - 1.0 );
			c += texture2D( tInput, vUv + d * uTexel ).rgb * 0.125;
			c += texture2D( tInput, vUv + ( d + d.yx * vec2( 1.0, - 1.0 ) ) * uTexel ).rgb * 0.0625;
		}
		gl_FragColor = vec4( c * 0.85 + texture2D( tBase, vUv ).rgb, 1.0 );
	}`;

const COMPOSITE = /* glsl */`
	uniform sampler2D tScene;
	uniform sampler2D tBloom;
	uniform float uBloom;
	uniform float uVignette;
	uniform float uTime;
	uniform float uSaturation;
	uniform float uFade;
	uniform vec3 uLift;
	varying vec2 vUv;
	float noise( vec2 p ) { return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); }
	void main() {
		vec3 c = texture2D( tScene, vUv ).rgb;
		c += texture2D( tBloom, vUv ).rgb * uBloom;
		vec2 d = vUv - 0.5;
		c *= 1.0 - uVignette * smoothstep( 0.12, 0.72, dot( d, d ) * 1.9 );
		float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
		c = max( mix( vec3( l ), c, uSaturation ), 0.0 );
		c += uLift * ( 1.0 - smoothstep( 0.0, 0.35, l ) );
		gl_FragColor = vec4( c * uFade, 1.0 );
		#include <tonemapping_fragment>
		#include <colorspace_fragment>
		gl_FragColor.rgb += ( noise( vUv * 917.0 + fract( uTime ) ) - 0.5 ) * 0.012;
	}`;

/** Owns the renderer, the scene, the main camera and every full screen effect. */
export class Stage {

	constructor( canvas, quality = 'high' ) {

		this.renderer = new WebGLRenderer( { canvas, antialias: true, powerPreference: 'high-performance', stencil: false } );
		this.renderer.outputColorSpace = SRGBColorSpace;
		this.renderer.shadowMap.enabled = true;
		this.renderer.shadowMap.type = PCFShadowMap;
		this.renderer.info.autoReset = false;

		this.scene = new Scene();
		this.camera = new PerspectiveCamera( 38, 1, 0.1, 400 );
		this.camera.position.set( 0, 6, 18 );
		this.camera.layers.enable( 1 );
		this.pmrem = new PMREMGenerator( this.renderer );
		this.environment = null;

		this.size = new Vector2();
		this.time = 0;
		this.adaptive = 1; // dynamic resolution factor
		this.grade = { bloom: 0.5, vignette: 0.42, saturation: 1.06, exposure: 1, lift: new Color( 0 ), fade: 1 };
		this.reflector = null; // { mesh, material } registered by the court

		this.fsCamera = new OrthographicCamera( - 1, 1, 1, - 1, 0, 1 );
		const tri = new BufferGeometry();
		tri.setAttribute( 'position', new BufferAttribute( new Float32Array( [ - 1, - 1, 0, 3, - 1, 0, - 1, 3, 0 ] ), 3 ) );
		tri.setAttribute( 'uv', new BufferAttribute( new Float32Array( [ 0, 0, 2, 0, 0, 2 ] ), 2 ) );
		this.fsMesh = new Mesh( tri, null );
		this.fsMesh.frustumCulled = false;
		this.fsScene = new Scene();
		this.fsScene.add( this.fsMesh );

		const pass = ( fragmentShader, uniforms, toneMapped = false ) => new ShaderMaterial( { vertexShader: FULLSCREEN, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped } );
		this.down = pass( DOWN, { tInput: { value: null }, uTexel: { value: new Vector2() }, uThreshold: { value: 0 } } );
		this.up = pass( UP, { tInput: { value: null }, tBase: { value: null }, uTexel: { value: new Vector2() } } );
		this.composite = pass( COMPOSITE, {
			tScene: { value: null }, tBloom: { value: null }, uBloom: { value: 0.5 }, uVignette: { value: 0.4 }, uTime: { value: 0 },
			uSaturation: { value: 1 }, uFade: { value: 1 }, uLift: { value: this.grade.lift }
		}, true );

		this.mirrorCamera = new PerspectiveCamera();
		this.mirrorMatrix = new Matrix4();
		this.target = null;
		this.mirror = null;
		this.bloomDown = [];
		this.bloomUp = [];

		this.setQuality( quality );

	}

	setQuality( name ) {

		this.qualityName = QUALITY[ name ] ? name : 'medium';
		this.quality = QUALITY[ this.qualityName ];
		this.renderer.toneMapping = ACESFilmicToneMapping;
		this.resize( true );

	}

	/** Matches the drawing buffer to the element. Returns true when the size changed. */
	resize( force = false ) {

		const canvas = this.renderer.domElement;
		const w = Math.max( 1, canvas.clientWidth || window.innerWidth ), h = Math.max( 1, canvas.clientHeight || window.innerHeight );
		const ratio = Math.min( window.devicePixelRatio || 1, this.quality.scale ) * this.adaptive;
		if ( ! force && w === this.width && h === this.height && Math.abs( ratio - this.ratio ) < 0.01 ) return false;

		this.width = w;
		this.height = h;
		this.ratio = ratio;
		this.renderer.setPixelRatio( ratio );
		this.renderer.setSize( w, h, false );
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
		this.renderer.getDrawingBufferSize( this.size );
		this.disposeTargets();

		const bw = this.size.x, bh = this.size.y;

		if ( this.quality.post ) {

			this.target = new WebGLRenderTarget( bw, bh, { type: HalfFloatType, samples: this.quality.samples } );
			let lw = bw, lh = bh;

			for ( let i = 0; i < 6; i ++ ) {

				lw = Math.max( 2, lw >> 1 );
				lh = Math.max( 2, lh >> 1 );
				const options = { type: HalfFloatType, depthBuffer: false };
				this.bloomDown.push( new WebGLRenderTarget( lw, lh, options ) );
				if ( i < 5 ) this.bloomUp.push( new WebGLRenderTarget( lw, lh, options ) );

			}

		}

		if ( this.quality.reflection > 0 ) {

			const s = this.quality.reflection;
			this.mirror = new WebGLRenderTarget( Math.max( 2, Math.round( bw * s ) ), Math.max( 2, Math.round( bh * s ) ), {
				type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter
			} );

		}

		if ( this.reflector ) this.reflector.setMirror( this.mirror ? this.mirror.texture : null, this.mirrorMatrix );
		return true;

	}

	disposeTargets() {

		if ( this.target ) this.target.dispose();
		if ( this.mirror ) this.mirror.dispose();
		for ( const t of this.bloomDown ) t.dispose();
		for ( const t of this.bloomUp ) t.dispose();
		this.target = null;
		this.mirror = null;
		this.bloomDown.length = 0;
		this.bloomUp.length = 0;

	}

	/** Lowers the resolution when frames take too long and raises it again when there is headroom. */
	adapt( frameMs ) {

		const next = frameMs > 21 ? this.adaptive - 0.08 : frameMs < 13.5 ? this.adaptive + 0.04 : this.adaptive;
		const value = clamp( next, 0.55, 1 );

		if ( Math.abs( value - this.adaptive ) > 0.03 ) {

			this.adaptive = value;
			this.resize( true );

		}

	}

	/** Bakes a small lighting scene into the image based lighting used by every material. */
	bakeEnvironment( scene, intensity = 1 ) {

		if ( this.environment ) this.environment.dispose();
		this.environment = this.pmrem.fromScene( scene, 0.03 );
		this.scene.environment = this.environment.texture;
		this.scene.environmentIntensity = intensity;

	}

	setReflector( reflector ) {

		this.reflector = reflector;
		if ( reflector ) reflector.setMirror( this.mirror ? this.mirror.texture : null, this.mirrorMatrix );

	}

	renderMirror() {

		const { renderer, camera, mirrorCamera: m } = this;
		if ( camera.position.y < 0.05 ) return;

		camera.updateMatrixWorld();
		_target.set( 0, 0, - 1 ).applyQuaternion( camera.quaternion ).add( camera.position );
		_up.set( 0, 1, 0 ).applyQuaternion( camera.quaternion );
		m.position.set( camera.position.x, - camera.position.y, camera.position.z );
		m.up.set( _up.x, - _up.y, _up.z );
		m.lookAt( _target.x, - _target.y, _target.z );
		m.near = camera.near;
		m.far = camera.far;
		m.updateMatrixWorld();
		m.projectionMatrix.copy( camera.projectionMatrix );
		m.projectionMatrixInverse.copy( camera.projectionMatrixInverse );
		this.mirrorMatrix.set( 0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1 );
		this.mirrorMatrix.multiply( m.projectionMatrix ).multiply( m.matrixWorldInverse );

		const auto = renderer.shadowMap.autoUpdate;
		renderer.shadowMap.autoUpdate = false;
		this.reflector.hide( true );
		renderer.setRenderTarget( this.mirror );
		renderer.clear();
		renderer.render( this.scene, m );
		renderer.setRenderTarget( null );
		this.reflector.hide( false );
		renderer.shadowMap.autoUpdate = auto;

	}

	blit( material, target ) {

		this.fsMesh.material = material;
		this.renderer.setRenderTarget( target );
		this.renderer.render( this.fsScene, this.fsCamera );

	}

	render( dt ) {

		const { renderer, scene, camera, grade } = this;
		this.time += dt;
		renderer.info.reset();
		renderer.toneMappingExposure = grade.exposure;

		if ( this.mirror && this.reflector && this.reflector.enabled ) this.renderMirror();

		if ( ! this.target ) {

			renderer.setRenderTarget( null );
			renderer.render( scene, camera );
			return;

		}

		renderer.setRenderTarget( this.target );
		renderer.render( scene, camera );

		let source = this.target.texture, sw = this.size.x, sh = this.size.y;

		this.bloomDown.forEach( ( t, i ) => {

			this.down.uniforms.tInput.value = source;
			this.down.uniforms.uTexel.value.set( 1 / sw, 1 / sh );
			this.down.uniforms.uThreshold.value = i === 0 ? 0.95 : 0;
			this.blit( this.down, t );
			source = t.texture;
			sw = t.width;
			sh = t.height;

		} );

		for ( let i = this.bloomUp.length - 1; i >= 0; i -- ) {

			this.up.uniforms.tInput.value = source;
			this.up.uniforms.tBase.value = this.bloomDown[ i ].texture;
			this.up.uniforms.uTexel.value.set( 1 / sw, 1 / sh );
			this.blit( this.up, this.bloomUp[ i ] );
			source = this.bloomUp[ i ].texture;
			sw = this.bloomUp[ i ].width;
			sh = this.bloomUp[ i ].height;

		}

		const u = this.composite.uniforms;
		u.tScene.value = this.target.texture;
		u.tBloom.value = source;
		u.uBloom.value = grade.bloom * 0.3;
		u.uVignette.value = grade.vignette;
		u.uSaturation.value = grade.saturation;
		u.uFade.value = grade.fade;
		u.uTime.value = this.time;
		this.blit( this.composite, null );

	}

}

const _target = new Vector3();
const _up = new Vector3();
