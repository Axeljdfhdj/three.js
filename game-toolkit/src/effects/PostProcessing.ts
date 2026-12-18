import { HalfFloatType, Vector2 } from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import type { Game, System } from '../core/Game.ts';

export interface PostProcessingOptions {
	bloom?: boolean | { strength?: number; radius?: number; threshold?: number };
	/** SMAA anti-aliasing (use when the renderer was created with antialias: false). */
	smaa?: boolean;
	vignette?: boolean | { offset?: number; darkness?: number };
}

const VignetteShader = {
	uniforms: { tDiffuse: { value: null }, offset: { value: 1.0 }, darkness: { value: 1.1 } },
	vertexShader: /* glsl */`varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`,
	fragmentShader: /* glsl */`
		uniform sampler2D tDiffuse; uniform float offset; uniform float darkness; varying vec2 vUv;
		void main() {
			vec4 texel = texture2D( tDiffuse, vUv );
			vec2 uv = ( vUv - vec2( 0.5 ) ) * vec2( offset );
			gl_FragColor = vec4( mix( texel.rgb, vec3( 1.0 - darkness ), dot( uv, uv ) ), texel.a );
		}`
};

/**
 * EffectComposer pipeline: Render → Bloom → Vignette → Output (tone mapping + sRGB) → SMAA.
 * Replaces `game.renderFn`. Toggle passes at runtime via `setEnabled` (quality settings).
 */
export class PostProcessing implements System {

	readonly name = 'postprocessing';
	composer!: EffectComposer;
	bloom?: UnrealBloomPass;
	smaa?: SMAAPass;
	vignette?: ShaderPass;
	private renderPass!: RenderPass;
	private options: PostProcessingOptions;
	private game!: Game;
	private previousRenderFn?: ( dt: number ) => void;
	private active = true;

	constructor( options: PostProcessingOptions = {} ) {

		this.options = options;

	}

	init( game: Game ): void {

		this.game = game;
		const size = game.renderer.getSize( new Vector2() );
		this.composer = new EffectComposer( game.renderer );
		this.composer.renderTarget1.texture.type = HalfFloatType;
		this.composer.renderTarget2.texture.type = HalfFloatType;
		this.renderPass = new RenderPass( game.scene, game.camera );
		this.composer.addPass( this.renderPass );

		if ( this.options.bloom ?? true ) {

			const b = typeof this.options.bloom === 'object' ? this.options.bloom : {};
			this.bloom = new UnrealBloomPass( size.clone().multiplyScalar( 0.5 ), b.strength ?? 0.45, b.radius ?? 0.5, b.threshold ?? 0.85 );
			this.composer.addPass( this.bloom );

		}

		if ( this.options.vignette ?? true ) {

			const v = typeof this.options.vignette === 'object' ? this.options.vignette : {};
			this.vignette = new ShaderPass( VignetteShader );
			this.vignette.uniforms.offset.value = v.offset ?? 1.0;
			this.vignette.uniforms.darkness.value = v.darkness ?? 1.1;
			this.composer.addPass( this.vignette );

		}

		this.composer.addPass( new OutputPass() );

		if ( this.options.smaa ) {

			this.smaa = new SMAAPass();
			this.composer.addPass( this.smaa );

		}

		this.composer.setPixelRatio( game.renderer.getPixelRatio() );
		this.composer.setSize( size.x, size.y );
		game.events.on( 'resize', ( { width, height } ) => {

			this.composer.setPixelRatio( game.renderer.getPixelRatio() );
			this.composer.setSize( width, height );

		} );

		this.previousRenderFn = game.renderFn;
		game.renderFn = ( dt ) => this.render( dt );

	}

	private render( dt: number ): void {

		if ( ! this.active ) {

			this.previousRenderFn?.( dt );
			return;

		}

		this.renderPass.camera = this.game.camera;
		this.composer.render( dt );

	}

	/** Disable entirely (falls back to plain rendering) for low-end devices. */
	setEnabled( enabled: boolean ): void {

		this.active = enabled;

	}

	get isEnabled(): boolean {

		return this.active;

	}

	dispose(): void {

		if ( this.previousRenderFn ) this.game.renderFn = this.previousRenderFn;
		this.composer.dispose();

	}

}
