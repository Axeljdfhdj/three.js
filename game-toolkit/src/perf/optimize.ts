import { LOD, Mesh, type BufferGeometry, type Material, type Object3D } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Merge all static meshes under `root` that share a material into one mesh per material
 * (fewer draw calls). Meshes are baked into world space; originals are removed.
 * Only use for objects that never move individually.
 */
export function mergeStaticMeshes( root: Object3D ): Mesh[] {

	root.updateMatrixWorld( true );
	const groups = new Map<Material, BufferGeometry[]>();
	const remove: Mesh[] = [];
	root.traverse( ( o ) => {

		const m = o as Mesh;
		if ( ! m.isMesh || Array.isArray( m.material ) || ( m as unknown as { isInstancedMesh?: boolean } ).isInstancedMesh || ( m as unknown as { isSkinnedMesh?: boolean } ).isSkinnedMesh ) return;
		const g = m.geometry.clone().applyMatrix4( m.matrixWorld );
		// mergeGeometries needs matching attribute sets; drop optional ones that differ.
		for ( const name of Object.keys( g.attributes ) ) if ( ! [ 'position', 'normal', 'uv', 'color' ].includes( name ) ) g.deleteAttribute( name );
		const list = groups.get( m.material ) ?? [];
		list.push( g.index ? g.toNonIndexed() : g );
		groups.set( m.material, list );
		remove.push( m );

	} );

	const merged: Mesh[] = [];
	for ( const [ material, geos ] of groups ) {

		const attrs = new Set( geos.flatMap( ( g ) => Object.keys( g.attributes ) ) );
		for ( const g of geos ) for ( const a of attrs ) if ( ! g.attributes[ a ] ) attrs.delete( a );
		for ( const g of geos ) for ( const a of Object.keys( g.attributes ) ) if ( ! attrs.has( a ) ) g.deleteAttribute( a );
		const geo = mergeGeometries( geos, false );
		if ( ! geo ) continue;
		const mesh = new Mesh( geo, material );
		mesh.castShadow = mesh.receiveShadow = true;
		mesh.matrixAutoUpdate = false;
		merged.push( mesh );

	}

	for ( const m of remove ) m.removeFromParent();
	for ( const m of merged ) root.add( m );
	// Root may have been transformed: merged geometry is in world space.
	for ( const m of merged ) {

		m.matrix.copy( root.matrixWorld ).invert();
		m.matrixWorldNeedsUpdate = true;

	}

	return merged;

}

/** Stop recomputing matrices for objects that never move (big CPU win for large static scenes). */
export function freezeStatic( root: Object3D ): void {

	root.updateMatrixWorld( true );
	root.traverse( ( o ) => {

		o.matrixAutoUpdate = false;
		o.matrixWorldAutoUpdate = false;

	} );

}

/** Build a THREE.LOD from [object, distance] pairs (nearest first). */
export function createLOD( levels: [ Object3D, number ][], hysteresis = 0.1 ): LOD {

	const lod = new LOD();
	for ( const [ obj, dist ] of levels ) lod.addLevel( obj, dist, hysteresis );
	return lod;

}

/** Enable shadows on every mesh in a tree. */
export function enableShadows( root: Object3D, cast = true, receive = true ): void {

	root.traverse( ( o ) => {

		if ( ( o as Mesh ).isMesh ) {

			o.castShadow = cast;
			o.receiveShadow = receive;

		}

	} );

}
