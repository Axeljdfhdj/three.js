import {
	LoadingManager, TextureLoader, SRGBColorSpace, RepeatWrapping, AudioLoader, type Texture, type WebGLRenderer
} from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

export interface LoadProgress {
	loaded: number;
	total: number;
	url: string;
}

/**
 * Cached loading of glTF models, textures and raw audio buffers with aggregated progress.
 * Identical URLs are only fetched once; `getModelClone` returns skinning-safe clones.
 */
export class AssetManager {

	readonly manager = new LoadingManager();
	private gltfLoader: GLTFLoader;
	private textureLoader: TextureLoader;
	private cache = new Map<string, Promise<unknown>>();
	private progressListeners = new Set<( p: LoadProgress ) => void>();

	constructor() {

		this.manager.onProgress = ( url, loaded, total ) => {

			for ( const l of this.progressListeners ) l( { url, loaded, total } );

		};

		this.gltfLoader = new GLTFLoader( this.manager );
		this.gltfLoader.setMeshoptDecoder( MeshoptDecoder );
		this.textureLoader = new TextureLoader( this.manager );

	}

	/**
	 * Enable Draco-compressed meshes. The loader is imported lazily so games without Draco do
	 * not pay for it. Since three r18x the decoder files are located with `import.meta.url`,
	 * so Vite bundles them automatically; pass `decoderPath` only to serve them yourself.
	 */
	async enableDraco( decoderPath?: string ): Promise<void> {

		const { DRACOLoader } = await import( 'three/addons/loaders/DRACOLoader.js' );
		const draco = new DRACOLoader( this.manager );
		if ( decoderPath ) draco.setDecoderPath( decoderPath );
		this.gltfLoader.setDRACOLoader( draco );

	}

	/** Enable KTX2/Basis textures (lazy). `transcoderPath` is optional, as for Draco. */
	async enableKTX2( renderer: WebGLRenderer, transcoderPath?: string ): Promise<void> {

		const { KTX2Loader } = await import( 'three/addons/loaders/KTX2Loader.js' );
		const ktx2 = new KTX2Loader( this.manager ).detectSupport( renderer );
		if ( transcoderPath ) ktx2.setTranscoderPath( transcoderPath );
		this.gltfLoader.setKTX2Loader( ktx2 );

	}

	onProgress( listener: ( p: LoadProgress ) => void ): () => void {

		this.progressListeners.add( listener );
		return () => this.progressListeners.delete( listener );

	}

	private cached<T>( key: string, load: () => Promise<T> ): Promise<T> {

		let p = this.cache.get( key ) as Promise<T> | undefined;
		if ( ! p ) {

			p = load();
			this.cache.set( key, p );
			p.catch( () => this.cache.delete( key ) );

		}

		return p;

	}

	loadGLTF( url: string ): Promise<GLTF> {

		return this.cached( 'gltf:' + url, () => this.gltfLoader.loadAsync( url ) );

	}

	/**
	 * Parse a glTF / GLB that is already in memory: an ArrayBuffer, or a base64 `data:` URL such as
	 * Vite's `import url from './model.glb?inline'`. Useful on hosts that cannot serve .glb files.
	 * `path` is the base for any external resources the file references.
	 */
	parseGLTF( data: ArrayBuffer | string, path = '' ): Promise<GLTF> {

		if ( typeof data === 'string' ) {

			const bytes = atob( data.slice( data.indexOf( ',' ) + 1 ) );
			const buffer = new Uint8Array( bytes.length );
			for ( let i = 0; i < bytes.length; i ++ ) buffer[ i ] = bytes.charCodeAt( i );
			data = buffer.buffer;

		}

		return this.gltfLoader.parseAsync( data, path );

	}

	/** Returns a deep clone of the glTF scene that is safe for SkinnedMesh (uses SkeletonUtils). */
	async getModelClone( url: string ) {

		const gltf = await this.loadGLTF( url );
		const scene = cloneSkinned( gltf.scene );
		// Bones of a fresh clone have stale world matrices; skinned bounding boxes (and thus
		// Box3.setFromObject / frustum culling) would be wildly off until the first render.
		scene.updateMatrixWorld( true );
		return { scene, animations: gltf.animations };

	}

	loadTexture( url: string, options: { srgb?: boolean; repeat?: number } = {} ): Promise<Texture> {

		return this.cached( 'tex:' + url, async () => {

			const tex = await this.textureLoader.loadAsync( url );
			if ( options.srgb ?? true ) tex.colorSpace = SRGBColorSpace;
			if ( options.repeat ) {

				tex.wrapS = tex.wrapT = RepeatWrapping;
				tex.repeat.set( options.repeat, options.repeat );

			}

			return tex;

		} );

	}

	loadAudioBuffer( url: string ): Promise<AudioBuffer> {

		return this.cached( 'audio:' + url, () => new AudioLoader( this.manager ).loadAsync( url ) );

	}

	/** Load many assets in parallel, reporting combined progress (0..1). */
	async loadAll<T extends readonly ( () => Promise<unknown> )[]>( tasks: T, onProgress?: ( ratio: number ) => void ) {

		let done = 0;
		onProgress?.( 0 );
		return Promise.all( tasks.map( ( t ) => t().then( ( r ) => {

			done ++;
			onProgress?.( done / tasks.length );
			return r;

		} ) ) ) as Promise<{ [ K in keyof T ]: Awaited<ReturnType<T[ K ]>> }>;

	}

	clear(): void {

		this.cache.clear();

	}

}
