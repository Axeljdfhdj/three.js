import { CanvasTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, RGBAFormat, SRGBColorSpace, UnsignedByteType } from 'three';
import { clamp, clamp01, lerp, smooth } from '../core/math.js';

// Every surface in the game is painted here at load time. Nothing is downloaded.

function hash( x, y, seed ) {

	let h = Math.imul( x, 374761393 ) + Math.imul( y, 668265263 ) + Math.imul( seed, 1274126177 );
	h = Math.imul( h ^ h >>> 13, 1274126177 );
	return ( ( h ^ h >>> 16 ) >>> 0 ) / 4294967296;

}

/** Value noise that tiles every `period` lattice cells. */
export function tileNoise( x, y, px, py, seed ) {

	const ix = Math.floor( x ), iy = Math.floor( y );
	const fx = smooth( x - ix ), fy = smooth( y - iy );
	const wrap = ( v, p ) => ( v % p + p ) % p;
	const x0 = wrap( ix, px ), x1 = wrap( ix + 1, px ), y0 = wrap( iy, py ), y1 = wrap( iy + 1, py );
	return lerp( lerp( hash( x0, y0, seed ), hash( x1, y0, seed ), fx ), lerp( hash( x0, y1, seed ), hash( x1, y1, seed ), fx ), fy );

}

export function tileFbm( x, y, px, py, seed, octaves = 4 ) {

	let sum = 0, amp = 0.5, total = 0;

	for ( let i = 0; i < octaves; i ++ ) {

		sum += tileNoise( x, y, px, py, seed + i ) * amp;
		total += amp;
		amp *= 0.5;
		x *= 2;
		y *= 2;
		px *= 2;
		py *= 2;

	}

	return sum / total;

}

function dataTexture( width, height, shade, { srgb = true, anisotropy = 8 } = {} ) {

	const data = new Uint8Array( width * height * 4 );
	const c = [ 0, 0, 0, 1 ];
	let o = 0;

	for ( let y = 0; y < height; y ++ ) {

		for ( let x = 0; x < width; x ++ ) {

			c[ 3 ] = 1;
			shade( x / width, y / height, c );
			for ( let k = 0; k < 4; k ++ ) data[ o ++ ] = clamp( c[ k ] * 255, 0, 255 );

		}

	}

	const t = new DataTexture( data, width, height, RGBAFormat, UnsignedByteType );
	t.wrapS = t.wrapT = RepeatWrapping;
	t.magFilter = LinearFilter;
	t.minFilter = LinearMipmapLinearFilter;
	t.generateMipmaps = true;
	t.anisotropy = anisotropy;
	t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
	t.needsUpdate = true;
	return t;

}

/** Maple strip flooring, one tile is 2.4 m square. Alpha carries roughness variation. */
export function woodTexture( size = 1024, tone = [ 0.79, 0.585, 0.365 ] ) {

	const strips = 36, seed = 11;

	return dataTexture( size, size, ( u, v, c ) => {

		const row = Math.floor( v * strips ), fv = v * strips - row;
		const offset = hash( row, 3, seed );
		const boards = 2 + Math.floor( hash( row, 5, seed ) * 2 );
		const su = ( u + offset ) * boards, board = Math.floor( su ), fu = su - board;
		const id = hash( row, board % boards, seed + 7 );
		const grain = tileFbm( u * 6 + id * 40, v * strips * 5, 1024, strips * 5, seed + 21, 3 );
		const fine = tileNoise( u * 60, v * size / 3, 60, Math.round( size / 3 ), seed + 31 );
		const figure = Math.pow( Math.abs( Math.sin( ( grain * 3 + id * 9 + v * strips * 0.6 ) * 3.1 ) ), 3 );
		let shade = 0.86 + id * 0.2 + ( grain - 0.5 ) * 0.17 - figure * 0.05 + ( fine - 0.5 ) * 0.045;
		const seam = Math.min( fv, 1 - fv ) < 0.022 ? 0.72 : 1;
		const butt = Math.min( fu, 1 - fu ) * 2.4 / boards < 0.0022 ? 0.62 : 1;
		shade *= seam * butt;
		const warm = ( id - 0.5 ) * 0.05;
		c[ 0 ] = tone[ 0 ] * shade;
		c[ 1 ] = tone[ 1 ] * shade * ( 1 - warm );
		c[ 2 ] = tone[ 2 ] * shade * ( 1 - warm * 2 );
		c[ 3 ] = clamp01( 0.42 + ( grain - 0.5 ) * 0.35 + ( seam * butt < 1 ? 0.35 : 0 ) );

	} );

}

/** Old asphalt, one tile is 3 m square. */
export function asphaltTexture( size = 1024 ) {

	const seed = 77;

	return dataTexture( size, size, ( u, v, c ) => {

		const broad = tileFbm( u * 4, v * 4, 4, 4, seed, 4 );
		const grit = tileNoise( u * 230, v * 230, 230, 230, seed + 9 );
		const stone = hash( Math.floor( u * 210 ), Math.floor( v * 210 ), seed + 4 );
		const ridge = Math.abs( tileFbm( u * 3 + 0.4, v * 3, 3, 3, seed + 15, 5 ) - 0.5 );
		const crack = ridge < 0.005 && broad > 0.55 ? 0.62 : 1;
		const s = ( 0.27 + ( broad - 0.5 ) * 0.13 + ( grit - 0.5 ) * 0.1 + ( stone > 0.94 ? 0.12 : 0 ) ) * crack;
		c[ 0 ] = s * 1.0;
		c[ 1 ] = s * 1.02;
		c[ 2 ] = s * 1.07;
		c[ 3 ] = 0.82 + ( grit - 0.5 ) * 0.2;

	} );

}

/** Running bond brick, tileable. */
export function brickTexture( size = 512, base = [ 0.48, 0.24, 0.18 ] ) {

	const rows = 16, cols = 6, seed = 41;

	return dataTexture( size, size, ( u, v, c ) => {

		const y = v * rows, row = Math.floor( y );
		const x = u * cols + ( row % 2 ) * 0.5, col = Math.floor( x );
		const fx = x - col, fy = y - row;
		const mortar = fx < 0.025 || fx > 0.975 || fy < 0.07 || fy > 0.93;
		const id = hash( ( col % cols + cols ) % cols, row, seed );
		const n = tileFbm( u * 24, v * 24, 24, 24, seed + 3, 3 );
		const s = mortar ? 0.95 + ( n - 0.5 ) * 0.3 : 0.72 + id * 0.45 + ( n - 0.5 ) * 0.35;
		c[ 0 ] = mortar ? 0.42 * s : base[ 0 ] * s;
		c[ 1 ] = mortar ? 0.4 * s : base[ 1 ] * s;
		c[ 2 ] = mortar ? 0.38 * s : base[ 2 ] * s;

	} );

}

/** Neutral mottled plaster or concrete. */
export function concreteTexture( size = 512, tone = 0.62 ) {

	return dataTexture( size, size, ( u, v, c ) => {

		const n = tileFbm( u * 5, v * 5, 5, 5, 19, 5 ), g = tileNoise( u * 160, v * 160, 160, 160, 23 );
		const s = tone + ( n - 0.5 ) * 0.07 + ( g - 0.5 ) * 0.035;
		c[ 0 ] = s;
		c[ 1 ] = s * 0.99;
		c[ 2 ] = s * 0.97;

	} );

}

/** Diamond wire mesh with alpha, for fences. */
export function fenceTexture( size = 256 ) {

	return dataTexture( size, size, ( u, v, c ) => {

		const a = Math.abs( ( ( u + v ) * 2 ) % 1 - 0.5 ), b = Math.abs( ( ( u - v + 4 ) * 2 ) % 1 - 0.5 );
		const d = Math.max( a, b );
		const wire = clamp01( ( d - 0.455 ) / 0.02 );
		c[ 0 ] = c[ 1 ] = 0.62;
		c[ 2 ] = 0.64;
		c[ 3 ] = wire;

	}, { anisotropy: 4 } );

}

/** Pebbled leather grain plus channels for the ball, baked to a height map in red. */
export function ballTexture( size = 1024 ) {

	const seed = 5;
	return dataTexture( size, size / 2, ( u, v, c ) => {

		const theta = v * Math.PI, phi = u * Math.PI * 2;
		const x = Math.sin( theta ) * Math.cos( phi ), y = Math.cos( theta ), z = Math.sin( theta ) * Math.sin( phi );

		// Two great circles and two curved seams.
		const seam1 = Math.abs( y ), seam2 = Math.abs( x );
		const curve = Math.abs( Math.hypot( x, y * 0.0 + z * 0.62 ) - 0.0 );
		const arc = Math.abs( Math.abs( z ) - 0.56 - 0.28 * x * x );
		const line = Math.min( seam1, seam2, arc, curve + 1 );
		const groove = clamp01( ( line - 0.014 ) / 0.012 );

		const pu = u * 190, pv = v * 95, row = Math.floor( pv );
		const pebble = clamp01( 1 - Math.hypot( pu + row % 2 * 0.5 - Math.floor( pu + row % 2 * 0.5 ) - 0.5, pv - row - 0.5 ) * 2.1 );
		const mottled = tileFbm( u * 10, v * 6, 10, 6, seed, 4 );
		const s = ( 0.86 + ( mottled - 0.5 ) * 0.3 ) * ( 0.88 + pebble * 0.16 );
		c[ 0 ] = lerp( 0.045, 0.72 * s, groove );
		c[ 1 ] = lerp( 0.035, 0.31 * s, groove );
		c[ 2 ] = lerp( 0.03, 0.115 * s, groove );
		c[ 3 ] = lerp( 0.12, 0.6 + pebble * 0.4, groove );

	} );

}

/** Soft round sprite for particles, glows and contact shadows. */
export function glowTexture( size = 128, power = 2 ) {

	return dataTexture( size, size, ( u, v, c ) => {

		const d = clamp01( 1 - Math.hypot( u - 0.5, v - 0.5 ) * 2 );
		c[ 0 ] = c[ 1 ] = c[ 2 ] = 1;
		c[ 3 ] = Math.pow( d, power );

	}, { anisotropy: 1, srgb: false } );

}

export function canvasTexture( width, height, draw, { anisotropy = 8, repeat = false } = {} ) {

	const canvas = document.createElement( 'canvas' );
	canvas.width = width;
	canvas.height = height;
	const g = canvas.getContext( '2d' );
	draw( g, width, height );
	const t = new CanvasTexture( canvas );
	t.colorSpace = SRGBColorSpace;
	t.anisotropy = anisotropy;
	if ( repeat ) t.wrapS = t.wrapT = RepeatWrapping;
	return t;

}
