import type { Object3D, Material, Texture, BufferGeometry } from 'three';

function disposeMaterial( material: Material ): void {

	for ( const value of Object.values( material ) ) {

		if ( value && typeof value === 'object' && ( value as Texture ).isTexture ) ( value as Texture ).dispose();

	}

	material.dispose();

}

/**
 * Recursively frees GPU resources (geometries, materials, textures) of an object tree and
 * removes it from its parent. Shared resources are disposed too: clone before sharing if needed.
 */
export function disposeObject3D( root: Object3D, removeFromParent = true ): void {

	root.traverse( ( obj ) => {

		const mesh = obj as Object3D & { geometry?: BufferGeometry; material?: Material | Material[] };
		mesh.geometry?.dispose();
		if ( Array.isArray( mesh.material ) ) mesh.material.forEach( disposeMaterial );
		else if ( mesh.material ) disposeMaterial( mesh.material );

	} );

	if ( removeFromParent ) root.removeFromParent();

}
