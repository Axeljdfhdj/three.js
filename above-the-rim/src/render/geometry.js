import { BufferAttribute, BufferGeometry } from 'three';

/** Joins geometries into one non-indexed buffer with position, normal and uv. */
export function mergeGeometries( list ) {

	const parts = list.map( g => g.index ? g.toNonIndexed() : g );
	const count = parts.reduce( ( n, g ) => n + g.attributes.position.count, 0 );
	const position = new Float32Array( count * 3 ), normal = new Float32Array( count * 3 ), uv = new Float32Array( count * 2 );
	let o = 0;

	for ( const g of parts ) {

		position.set( g.attributes.position.array, o * 3 );
		normal.set( g.attributes.normal.array, o * 3 );
		if ( g.attributes.uv ) uv.set( g.attributes.uv.array, o * 2 );
		o += g.attributes.position.count;

	}

	const out = new BufferGeometry();
	out.setAttribute( 'position', new BufferAttribute( position, 3 ) );
	out.setAttribute( 'normal', new BufferAttribute( normal, 3 ) );
	out.setAttribute( 'uv', new BufferAttribute( uv, 2 ) );
	return out;

}
