/**
 * Procedural low-poly car models (original designs, generated in code — no external assets).
 *
 * Every body style is described by a side profile (lower body + greenhouse) that is extruded
 * with bevelled edges, wheel arches cut around the real wheel positions, plus trim, lights,
 * mirrors, spoiler, exhausts and multi-part wheels. The same parts produce:
 *  - `CarModel`: the detailed player / racer car (separate wheels, live lights, paint, rims,
 *    underglow, vertex-deformation damage, cockpit interior);
 *  - `buildTrafficGeometry()`: one merged vertex-coloured geometry per style for instanced traffic.
 */
import {
	AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, CylinderGeometry, DoubleSide, ExtrudeGeometry,
	Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, Shape, SpotLight, TorusGeometry, Vector3, type Material
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CarSpec } from './specs.ts';
import type { Vehicle } from './Vehicle.ts';

type P = [ number, number ];

/** Side profiles: [u (0 = rear, 1 = front), v (fraction of height)], front → rear over the top. */
const PROFILES: Record<CarSpec[ 'body' ][ 'style' ], { lower: P[]; cabin: P[]; lightBar: boolean }> = {
	hatch: {
		lower: [ [ 1, 0.42 ], [ 0.975, 0.52 ], [ 0.86, 0.57 ], [ 0.72, 0.6 ], [ 0.06, 0.62 ], [ 0.0, 0.56 ] ],
		cabin: [ [ 0.74, 0.6 ], [ 0.54, 0.97 ], [ 0.14, 0.96 ], [ 0.035, 0.62 ] ],
		lightBar: false
	},
	suv: {
		lower: [ [ 1, 0.48 ], [ 0.975, 0.58 ], [ 0.82, 0.62 ], [ 0.06, 0.64 ], [ 0.0, 0.58 ] ],
		cabin: [ [ 0.78, 0.62 ], [ 0.62, 0.97 ], [ 0.07, 0.97 ], [ 0.025, 0.64 ] ],
		lightBar: false
	},
	muscle: {
		lower: [ [ 1, 0.46 ], [ 0.975, 0.55 ], [ 0.64, 0.61 ], [ 0.28, 0.61 ], [ 0.04, 0.63 ], [ 0.0, 0.55 ] ],
		cabin: [ [ 0.64, 0.61 ], [ 0.49, 0.96 ], [ 0.3, 0.96 ], [ 0.12, 0.62 ] ],
		lightBar: true
	},
	coupe: {
		lower: [ [ 1, 0.4 ], [ 0.965, 0.5 ], [ 0.7, 0.57 ], [ 0.12, 0.61 ], [ 0.0, 0.55 ] ],
		cabin: [ [ 0.7, 0.57 ], [ 0.5, 0.96 ], [ 0.33, 0.96 ], [ 0.1, 0.61 ] ],
		lightBar: true
	},
	super: {
		lower: [ [ 1, 0.33 ], [ 0.95, 0.42 ], [ 0.7, 0.52 ], [ 0.4, 0.6 ], [ 0.05, 0.63 ], [ 0.0, 0.55 ] ],
		cabin: [ [ 0.72, 0.5 ], [ 0.52, 0.95 ], [ 0.38, 0.95 ], [ 0.12, 0.63 ] ],
		lightBar: true
	}
};

/** Height of the model's ground plane in chassis space when resting on the suspension. */
export function groundOffset( spec: CarSpec ): number {

	return - 0.3 * spec.suspension.rest - spec.body.wheelRadius;

}

interface Parts {
	body: BufferGeometry;
	cabin: BufferGeometry;
	glass: BufferGeometry;
	trim: BufferGeometry;
	head: BufferGeometry;
	tail: BufferGeometry;
	wheel: { tire: BufferGeometry; rim: BufferGeometry; caliper: BufferGeometry };
	/** Interior (cockpit view only). */
	interior: BufferGeometry;
	wheelPivot: Vector3[];
	exhaust: Vector3[];
	headPos: Vector3[];
	tailPos: Vector3[];
	eye: Vector3;
	steeringWheel: Vector3;
}

const partsCache = new Map<string, Parts>();

function taper( g: BufferGeometry, k: ( y: number ) => number ): void {

	const a = g.attributes.position.array as Float32Array;
	for ( let i = 0; i < a.length; i += 3 ) a[ i ] *= k( a[ i + 1 ] );
	g.attributes.position.needsUpdate = true;
	g.computeVertexNormals();

}

/** Builds (and caches) the geometry parts of a car, in model space (ground at y = 0, +Z forward). */
export function buildParts( spec: CarSpec, rimStyle = 0 ): Parts {

	const key = spec.id + ':' + rimStyle;
	const cached = partsCache.get( key );
	if ( cached ) return cached;

	const b = spec.body;
	const { lower, cabin, lightBar } = PROFILES[ b.style ];
	const L = b.length, W = b.width, H = b.height, r = b.wheelRadius, c = b.clearance;
	const toZ = ( u: number ) => ( u - 0.5 ) * L;
	const halfBase = b.wheelbase / 2;

	// ---- lower body: top outline + bottom edge with wheel arches
	const bevel = 0.07;
	const shape = new Shape();
	const bottomY = c + 0.02;
	const R = r + 0.07;
	// top outline in (z, y), with fender bulges wherever the arches would poke through the hood/deck
	let outline: P[] = lower.map( ( [ u, v ] ) => [ toZ( u ), v * H ] );
	const yAt = ( z: number ) => {

		for ( let i = 0; i < outline.length - 1; i ++ ) {

			const [ z0, y0 ] = outline[ i ], [ z1, y1 ] = outline[ i + 1 ];
			if ( z <= z0 && z >= z1 ) return y0 + ( y1 - y0 ) * ( ( z - z0 ) / ( z1 - z0 || 1 ) );

		}

		return outline[ outline.length - 1 ][ 1 ];

	};

	for ( const zw of [ halfBase, - halfBase ] ) {

		const need = r + R + 0.06;
		if ( yAt( zw ) >= need ) continue;
		const bump: P[] = [ - 1.35, - 0.8, - 0.3, 0.3, 0.8, 1.35 ].map( ( k ) => {

			const z = zw - k * R;
			const lift = Math.cos( Math.min( 1, Math.abs( k ) / 1.35 ) * Math.PI / 2 ) ** 0.6;
			return [ z, Math.max( yAt( z ), yAt( z ) + ( need - yAt( z ) ) * lift ) ];

		} );
		outline = [ ...outline.filter( ( [ z ] ) => z > zw + 1.35 * R ), ...bump, ...outline.filter( ( [ z ] ) => z < zw - 1.35 * R ) ];

	}

	shape.moveTo( L / 2, bottomY + 0.06 );
	for ( const pt of outline ) shape.lineTo( pt[ 0 ], pt[ 1 ] );
	shape.lineTo( - L / 2, bottomY + 0.06 );
	const archAngle = Math.asin( Math.max( - 1, ( bottomY - r ) / R ) );
	for ( const zw of [ - halfBase, halfBase ] ) {

		shape.lineTo( zw - R * Math.cos( archAngle ), bottomY );
		shape.absarc( zw, r, R, Math.PI - archAngle, archAngle, true );

	}

	shape.lineTo( L / 2 - 0.08, bottomY );
	const body = new ExtrudeGeometry( shape, { depth: W - bevel * 2, bevelEnabled: true, bevelSize: bevel * 0.8, bevelThickness: bevel, bevelSegments: 2, curveSegments: 8 } );
	body.rotateY( - Math.PI / 2 ).translate( ( W - bevel * 2 ) / 2, 0, 0 );

	// ---- greenhouse (painted pillars + roof), glass panels slightly outside it
	const cabW = W * ( b.style === 'suv' ? 0.88 : 0.8 );
	const cab = new Shape();
	const cabPts = cabin.map( ( [ u, v ] ) => [ toZ( u ), v * H ] as P );
	cab.moveTo( ...cabPts[ 0 ] );
	for ( let i = 1; i < cabPts.length; i ++ ) cab.lineTo( ...cabPts[ i ] );
	cab.lineTo( cabPts[ cabPts.length - 1 ][ 0 ], cabPts[ 0 ][ 1 ] - 0.04 );
	cab.lineTo( cabPts[ 0 ][ 0 ], cabPts[ 0 ][ 1 ] - 0.04 );
	const cabBevel = 0.05;
	const cabinGeo = new ExtrudeGeometry( cab, { depth: cabW - cabBevel * 2, bevelEnabled: true, bevelSize: cabBevel, bevelThickness: cabBevel, bevelSegments: 2 } );
	cabinGeo.rotateY( - Math.PI / 2 ).translate( ( cabW - cabBevel * 2 ) / 2, 0, 0 );
	// tumblehome: the greenhouse narrows towards the roof, the body rounds off at the shoulders
	const roofY = Math.max( ...cabPts.map( ( p ) => p[ 1 ] ) ), baseY = cabPts[ 0 ][ 1 ] - 0.04;
	taper( cabinGeo, ( y ) => 1 - 0.16 * Math.max( 0, ( y - baseY ) / ( roofY - baseY ) ) );

	const glassParts: BufferGeometry[] = [];
	// side windows: inset copy of the cabin profile on both sides
	const cx = cabPts.reduce( ( s, p ) => s + p[ 0 ], 0 ) / cabPts.length;
	const cy = cabPts.reduce( ( s, p ) => s + p[ 1 ], 0 ) / cabPts.length;
	const win = new Shape();
	const inset = ( p: P, k = 0.16 ): P => [ p[ 0 ] + ( cx - p[ 0 ] ) * k, p[ 1 ] + ( cy - p[ 1 ] ) * k + 0.02 ];
	win.moveTo( ...inset( cabPts[ 0 ] ) );
	for ( let i = 1; i < cabPts.length; i ++ ) win.lineTo( ...inset( cabPts[ i ] ) );
	const winGeo = new ExtrudeGeometry( win, { depth: 0.01, bevelEnabled: false } );
	for ( const side of [ 1, - 1 ] ) {

		const g = winGeo.clone().rotateY( - Math.PI / 2 ).translate( side * ( cabW / 2 + 0.012 ) + 0.005, 0, 0 );
		glassParts.push( g );

	}

	// windscreen + rear window: quads along the pillar lines
	const quad = ( a: P, d: P, width: number, out: number ) => {

		const len = Math.hypot( d[ 0 ] - a[ 0 ], d[ 1 ] - a[ 1 ] );
		const g = new PlaneGeometry( width, len * 0.9 );
		const ang = Math.atan2( d[ 1 ] - a[ 1 ], d[ 0 ] - a[ 0 ] );
		g.rotateX( - Math.PI / 2 ); // plane in XZ, normal +Y
		g.rotateX( - ang ); // tilt along the pillar
		const nx = - Math.sin( ang ) * out, ny = Math.cos( ang ) * out;
		g.translate( 0, ( a[ 1 ] + d[ 1 ] ) / 2 + ny * 0.055, ( a[ 0 ] + d[ 0 ] ) / 2 + nx * 0.055 );
		return g;

	};

	// front: base (cab[0]) → roof front (cab[1]); outward normal points forward/up
	glassParts.push( quad( cabPts[ 0 ], cabPts[ 1 ], cabW * 0.86, - 1 ) );
	const n = cabPts.length;
	const rear = quad( cabPts[ n - 2 ], cabPts[ n - 1 ], cabW * 0.82, - 1 );
	glassParts.push( rear );
	const glass = mergeGeometries( glassParts.map( ( g ) => g.index ? g.toNonIndexed() : g ) )!;

	// ---- trim: bumpers, skirts, grille, mirrors, spoiler, diffuser, plates, exhausts
	const trimParts: BufferGeometry[] = [];
	const box = ( w: number, h: number, d: number, x: number, y: number, z: number, rx = 0 ) => {

		const g = new BoxGeometry( w, h, d );
		if ( rx ) g.rotateX( rx );
		trimParts.push( g.translate( x, y, z ) );

	};

	const frontTop = lower[ 0 ][ 1 ] * H;
	box( W * 0.98, 0.16, 0.14, 0, bottomY + 0.1, L / 2 + 0.03 ); // front bumper lip
	box( W * 0.98, 0.16, 0.14, 0, bottomY + 0.1, - L / 2 - 0.03 ); // rear bumper
	box( W * 0.62, Math.max( 0.08, frontTop - bottomY - 0.26 ), 0.04, 0, bottomY + 0.18 + Math.max( 0.08, frontTop - bottomY - 0.26 ) / 2, L / 2 + 0.06 ); // grille
	for ( const side of [ 1, - 1 ] ) {

		box( 0.04, 0.09, b.wheelbase - R * 2 - 0.1, side * ( W / 2 + 0.015 ), bottomY + 0.05, 0 ); // side skirt
		// mirrors at the A-pillar base
		box( 0.16, 0.09, 0.12, side * ( cabW / 2 + 0.1 ), cabPts[ 0 ][ 1 ] + 0.08, cabPts[ 0 ][ 0 ] - 0.12 );

	}

	box( 0.34, 0.11, 0.02, 0, bottomY + 0.24, - L / 2 - 0.105 ); // rear plate
	if ( b.spoiler ) {

		const deckZ = toZ( lower[ lower.length - 2 ][ 0 ] ) + 0.12;
		const deckY = lower[ lower.length - 2 ][ 1 ] * H;
		box( W * 0.9, 0.035, 0.28, 0, deckY + 0.2, deckZ, - 0.08 );
		for ( const side of [ 1, - 1 ] ) box( 0.04, 0.2, 0.1, side * W * 0.32, deckY + 0.1, deckZ + 0.02 );

	}

	const exhaust: Vector3[] = [];
	const exCount = spec.engine.cylinders >= 8 ? 2 : 1;
	for ( let i = 0; i < exCount; i ++ ) {

		const x = exCount === 1 ? - W * 0.3 : ( i ? - 1 : 1 ) * W * 0.3;
		const g = new CylinderGeometry( 0.045, 0.05, 0.16, 10 ).rotateX( Math.PI / 2 ).translate( x, bottomY + 0.09, - L / 2 - 0.07 );
		trimParts.push( g );
		exhaust.push( new Vector3( x, bottomY + 0.09, - L / 2 - 0.1 ) );

	}

	const trim = mergeGeometries( trimParts.map( ( g ) => g.index ? g.toNonIndexed() : g ) )!;

	// ---- lights
	const headY = ( lower[ 0 ][ 1 ] + lower[ 1 ][ 1 ] ) / 2 * H;
	const headZ = toZ( ( lower[ 0 ][ 0 ] + lower[ 1 ][ 0 ] ) / 2 ) + 0.065;
	const headParts: BufferGeometry[] = [];
	const headPos: Vector3[] = [];
	for ( const side of [ 1, - 1 ] ) {

		const g = new BoxGeometry( W * 0.2, 0.07, 0.08 );
		g.rotateX( - 0.35 );
		headParts.push( g.translate( side * W * 0.33, headY, headZ ) );
		headPos.push( new Vector3( side * W * 0.33, headY, headZ + 0.08 ) );

	}

	const head = mergeGeometries( headParts.map( ( g ) => g.toNonIndexed() ) )!;
	const tailY = lower[ lower.length - 1 ][ 1 ] * H - 0.08;
	const tailParts: BufferGeometry[] = [];
	const tailPos: Vector3[] = [];
	if ( lightBar ) tailParts.push( new BoxGeometry( W * 0.86, 0.05, 0.05 ).translate( 0, tailY, - L / 2 - 0.06 ) );
	for ( const side of [ 1, - 1 ] ) {

		tailParts.push( new BoxGeometry( W * 0.2, 0.1, 0.06 ).translate( side * W * 0.34, tailY, - L / 2 - 0.065 ) );
		tailPos.push( new Vector3( side * W * 0.34, tailY, - L / 2 - 0.12 ) );

	}

	const tail = mergeGeometries( tailParts.map( ( g ) => g.toNonIndexed() ) )!;

	// ---- wheels (model space at origin; axis along X; outer face towards +X)
	const ww = b.wheelWidth;
	const tire = new CylinderGeometry( r, r, ww, 22, 1 ).rotateZ( Math.PI / 2 );
	const rimParts: BufferGeometry[] = [ new CylinderGeometry( r * 0.66, r * 0.66, ww * 0.9, 18, 1 ).rotateZ( Math.PI / 2 ).translate( 0.004, 0, 0 ) ];
	const spokes = [ 5, 6, 10, 7, 12 ][ rimStyle % 5 ];
	const spokeW = [ 0.07, 0.045, 0.03, 0.06, 0.022 ][ rimStyle % 5 ];
	for ( let i = 0; i < spokes; i ++ ) {

		const g = new BoxGeometry( 0.03, r * 1.22, spokeW );
		g.rotateX( ( i / spokes ) * Math.PI );
		rimParts.push( g.translate( ww / 2 + 0.006, 0, 0 ) );

	}

	rimParts.push( new CylinderGeometry( r * 0.16, r * 0.16, 0.04, 10 ).rotateZ( Math.PI / 2 ).translate( ww / 2 + 0.02, 0, 0 ) );
	const rim = mergeGeometries( rimParts.map( ( g ) => g.toNonIndexed() ) )!;
	const caliper = new BoxGeometry( 0.06, r * 0.5, r * 0.3 ).translate( ww / 2 - 0.05, r * 0.32, - r * 0.25 );

	// ---- cockpit: dashboard, A-pillars, roof liner, seat backs
	const intParts: BufferGeometry[] = [];
	const ib = ( w: number, h: number, d: number, x: number, y: number, z: number, rx = 0 ) => {

		const g = new BoxGeometry( w, h, d );
		if ( rx ) g.rotateX( rx );
		intParts.push( g.translate( x, y, z ) );

	};

	const [ p0, p1, p2 ] = cabPts;
	ib( cabW - 0.08, 0.16, 0.5, 0, p0[ 1 ] + 0.02, p0[ 0 ] - 0.28 ); // dashboard
	ib( 0.42, 0.12, 0.1, 0.37, p0[ 1 ] + 0.11, p0[ 0 ] - 0.48 ); // gauge hood
	const pilLen = Math.hypot( p1[ 0 ] - p0[ 0 ], p1[ 1 ] - p0[ 1 ] );
	const pilAng = Math.atan2( p1[ 1 ] - p0[ 1 ], p0[ 0 ] - p1[ 0 ] );
	for ( const side of [ 1, - 1 ] ) ib( 0.07, pilLen, 0.09, side * ( cabW / 2 - 0.05 ), ( p0[ 1 ] + p1[ 1 ] ) / 2, ( p0[ 0 ] + p1[ 0 ] ) / 2, pilAng - Math.PI / 2 );
	ib( cabW - 0.06, 0.03, Math.abs( p1[ 0 ] - p2[ 0 ] ) + 0.1, 0, p1[ 1 ] - 0.05, ( p1[ 0 ] + p2[ 0 ] ) / 2 ); // roof liner
	ib( cabW - 0.06, 0.03, 0.12, 0, p1[ 1 ] - 0.08, p1[ 0 ] - 0.05 ); // header rail
	const interior = mergeGeometries( intParts.map( ( g ) => g.toNonIndexed() ) )!;

	const wheelPivot = [ [ 1, 1 ], [ - 1, 1 ], [ 1, - 1 ], [ - 1, - 1 ] ].map( ( [ sx, sz ] ) => new Vector3( sx * b.track / 2, r, sz * halfBase ) );
	const eyeZ = p1[ 0 ] - Math.min( 0.55, ( p1[ 0 ] - p2[ 0 ] ) * 0.55 );
	const eye = new Vector3( 0.36, Math.min( p1[ 1 ] - 0.2, p0[ 1 ] + 0.34 ), eyeZ );
	const steeringWheel = new Vector3( 0.36, eye.y - 0.36, eyeZ + 0.52 );

	const parts: Parts = { body, cabin: cabinGeo, glass, trim, head, tail, wheel: { tire, rim, caliper }, interior, wheelPivot, exhaust, headPos, tailPos, eye, steeringWheel };
	partsCache.set( key, parts );
	return parts;

}

// ------------------------------------------------------------------ shared textures

let glowTex: CanvasTexture | null = null;
/** Soft radial glow sprite texture (white, alpha falloff). */
export function glowTexture(): CanvasTexture {

	if ( glowTex ) return glowTex;
	const cv = document.createElement( 'canvas' );
	cv.width = cv.height = 64;
	const g = cv.getContext( '2d' )!;
	const grd = g.createRadialGradient( 32, 32, 0, 32, 32, 32 );
	grd.addColorStop( 0, 'rgba(255,255,255,1)' );
	grd.addColorStop( 0.25, 'rgba(255,255,255,0.55)' );
	grd.addColorStop( 1, 'rgba(255,255,255,0)' );
	g.fillStyle = grd;
	g.fillRect( 0, 0, 64, 64 );
	glowTex = new CanvasTexture( cv );
	return glowTex;

}

// ------------------------------------------------------------------ detailed car

const _v = new Vector3();

export interface CarLook {
	paint: number;
	rim: number;
	/** Underglow colour, 0 = none. */
	glow: number;
}

/**
 * Detailed car for the player and AI racers. Add `root` to `vehicle.object` and call `update()`
 * every render frame.
 */
export class CarModel {

	readonly root = new Group();
	readonly spec: CarSpec;
	readonly paintMat: MeshStandardMaterial;
	readonly headMat = new MeshBasicMaterial( { color: 0xfff4d6 } );
	readonly tailMat = new MeshBasicMaterial( { color: 0xff1a1a } );
	readonly rimMat = new MeshStandardMaterial( { color: 0xc8ccd4, metalness: 0.9, roughness: 0.28 } );
	readonly interior: Group;
	readonly steering: Group;
	readonly headlight: SpotLight | null = null;
	readonly exhaust: Vector3[];
	readonly eye: Vector3;
	private glass: Mesh;
	private body: Mesh;
	private cabin: Mesh;
	private wheels: { pivot: Group; spin: Group; mesh: Mesh }[] = [];
	private glowMesh: Mesh;
	private glowMat: MeshBasicMaterial;
	private flares: Mesh[] = [];
	private rimStyle = - 1;
	private origBody: Float32Array;
	private origCabin: Float32Array;
	private dentBudget = 0;
	private lightsBroken = 0;

	static readonly shared = {
		glass: new MeshStandardMaterial( { color: 0x0b1018, metalness: 0.9, roughness: 0.06, side: DoubleSide } ),
		trim: new MeshStandardMaterial( { color: 0x0d0e11, metalness: 0.3, roughness: 0.6 } ),
		tire: new MeshStandardMaterial( { color: 0x101012, metalness: 0, roughness: 0.92 } ),
		caliper: new MeshStandardMaterial( { color: 0xc81c22, metalness: 0.4, roughness: 0.4 } ),
		interior: new MeshStandardMaterial( { color: 0x2a2b33, metalness: 0.1, roughness: 0.6, emissive: 0x120f1c } )
	};

	constructor( spec: CarSpec, look: CarLook, opts: { headlight?: boolean } = {} ) {

		this.spec = spec;
		const p = buildParts( spec, look.rim );
		const ground = groundOffset( spec );
		const S = CarModel.shared;
		this.paintMat = new MeshStandardMaterial( { color: look.paint, metalness: 0.55, roughness: 0.32, envMapIntensity: 1.2 } );

		const shell = new Group();
		shell.position.y = ground;
		this.root.add( shell );
		this.body = new Mesh( p.body.clone(), this.paintMat );
		this.cabin = new Mesh( p.cabin.clone(), this.paintMat );
		this.origBody = ( this.body.geometry.attributes.position.array as Float32Array ).slice();
		this.origCabin = ( this.cabin.geometry.attributes.position.array as Float32Array ).slice();
		const glass = new Mesh( p.glass, S.glass );
		this.glass = glass;
		const trim = new Mesh( p.trim, S.trim );
		const head = new Mesh( p.head, this.headMat );
		const tail = new Mesh( p.tail, this.tailMat );
		for ( const m of [ this.body, this.cabin, glass, trim ] ) {

			m.castShadow = true;
			m.receiveShadow = true;

		}

		shell.add( this.body, this.cabin, glass, trim, head, tail );

		// headlight / taillight flares (additive billboards)
		const flareGeo = new PlaneGeometry( 1, 1 );
		for ( const [ list, color, size ] of [ [ p.headPos, 0xfff1cc, 0.9 ], [ p.tailPos, 0xff2020, 0.55 ] ] as const ) {

			for ( const pos of list ) {

				const m = new Mesh( flareGeo, new MeshBasicMaterial( { map: glowTexture(), color, blending: AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.7 } ) );
				m.position.copy( pos );
				m.scale.setScalar( size );
				m.userData.base = size;
				m.renderOrder = 2;
				shell.add( m );
				this.flares.push( m );

			}

		}

		// underglow
		this.glowMat = new MeshBasicMaterial( { map: glowTexture(), color: look.glow || 0, blending: AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.9 } );
		this.glowMesh = new Mesh( new PlaneGeometry( spec.body.width * 2.2, spec.body.length * 1.5 ).rotateX( - Math.PI / 2 ), this.glowMat );
		this.glowMesh.position.y = 0.03;
		this.glowMesh.visible = !! look.glow;
		shell.add( this.glowMesh );

		// wheels
		for ( let i = 0; i < 4; i ++ ) {

			const pivot = new Group();
			const spin = new Group();
			pivot.add( spin );
			const mesh = new Mesh();
			mesh.castShadow = true;
			spin.add( mesh );
			if ( i % 2 === 1 ) mesh.scale.x = - 1; // mirror so the rim face points outwards on the right
			this.root.add( pivot );
			this.wheels.push( { pivot, spin, mesh } );

		}

		this.setRims( look.rim );

		// cockpit interior (hidden unless the first-person camera is active)
		this.interior = new Group();
		this.interior.position.y = ground;
		const int = new Mesh( p.interior, S.interior );
		this.interior.add( int );
		this.steering = new Group();
		this.steering.position.copy( p.steeringWheel );
		this.steering.rotation.x = - 0.45;
		const rimTorus = new Mesh( new TorusGeometry( 0.18, 0.022, 8, 24 ), S.interior );
		const hub = new Mesh( new BoxGeometry( 0.3, 0.05, 0.03 ), S.interior );
		const col = new Mesh( new CylinderGeometry( 0.03, 0.03, 0.3, 8 ).rotateX( Math.PI / 2 ).translate( 0, 0, 0.15 ), S.interior );
		const stripe = new Mesh( new BoxGeometry( 0.025, 0.03, 0.035 ).translate( 0, 0.18, 0 ), new MeshBasicMaterial( { color: 0xff3366 } ) );
		this.steering.add( rimTorus, hub, col, stripe );
		this.interior.add( this.steering );
		this.interior.visible = false;
		this.root.add( this.interior );
		this.eye = p.eye.clone().setY( p.eye.y + ground );
		this.exhaust = p.exhaust.map( ( e ) => e.clone().setY( e.y + ground ) );

		if ( opts.headlight ) {

			const light = new SpotLight( 0xfff0d8, 60, 70, 0.55, 0.55, 1.4 );
			light.position.set( 0, p.headPos[ 0 ].y + ground, p.headPos[ 0 ].z );
			light.target.position.set( 0, - 1.2, p.headPos[ 0 ].z + 18 );
			this.root.add( light, light.target );
			( this as { headlight: SpotLight | null } ).headlight = light;

		}

	}

	setPaint( hex: number ): void {

		this.paintMat.color.setHex( hex );

	}

	setGlow( hex: number ): void {

		this.glowMesh.visible = !! hex;
		if ( hex ) this.glowMat.color.setHex( hex );

	}

	setRims( style: number, color?: number ): void {

		if ( color !== undefined ) this.rimMat.color.setHex( color );
		if ( style === this.rimStyle ) return;
		this.rimStyle = style;
		const w = buildParts( this.spec, style ).wheel;
		const geo = mergeGeometries( [ w.tire.toNonIndexed(), w.rim, w.caliper.toNonIndexed() ], true )!;
		for ( const wh of this.wheels ) {

			wh.mesh.geometry.dispose();
			wh.mesh.geometry = geo;
			wh.mesh.material = [ CarModel.shared.tire, this.rimMat, CarModel.shared.caliper ];

		}

	}

	set cockpit( on: boolean ) {

		this.interior.visible = on;
		this.cabin.visible = ! on; // the painted shell would block the view; pillars + roof liner remain
		this.glass.visible = ! on; // tinted glass is near-opaque from inside at night

	}

	/** Pushes body vertices in along `dir` (chassis space) around an impact point. */
	dent( localPoint: Vector3, dir: Vector3, strength: number ): void {

		if ( this.dentBudget > 0.55 ) return;
		const amount = Math.min( 0.12, strength * 0.006 );
		this.dentBudget += amount * 0.6;
		const ground = groundOffset( this.spec );
		for ( const [ mesh, orig ] of [ [ this.body, this.origBody ], [ this.cabin, this.origCabin ] ] as const ) {

			const attr = mesh.geometry.attributes.position as BufferAttribute;
			const a = attr.array as Float32Array;
			for ( let i = 0; i < a.length; i += 3 ) {

				_v.set( a[ i ], a[ i + 1 ] + ground, a[ i + 2 ] );
				const d = _v.distanceTo( localPoint );
				if ( d > 1.1 ) continue;
				const f = ( 1 - d / 1.1 ) ** 2 * amount;
				// never push more than 18 cm from the undamaged shape
				const nx = a[ i ] + dir.x * f, ny = a[ i + 1 ] + dir.y * f * 0.5, nz = a[ i + 2 ] + dir.z * f;
				const ox = orig[ i ], oy = orig[ i + 1 ], oz = orig[ i + 2 ];
				if ( Math.hypot( nx - ox, ny - oy, nz - oz ) < 0.18 ) {

					a[ i ] = nx;
					a[ i + 1 ] = ny;
					a[ i + 2 ] = nz;

				}

			}

			attr.needsUpdate = true;
			mesh.geometry.computeVertexNormals();

		}

		if ( localPoint.z > this.spec.body.length * 0.3 && strength > 12 ) this.lightsBroken = Math.min( 1, this.lightsBroken + 0.5 );

	}

	/** Restores the undamaged body. */
	repair(): void {

		for ( const [ mesh, orig ] of [ [ this.body, this.origBody ], [ this.cabin, this.origCabin ] ] as const ) {

			( mesh.geometry.attributes.position.array as Float32Array ).set( orig );
			mesh.geometry.attributes.position.needsUpdate = true;
			mesh.geometry.computeVertexNormals();

		}

		this.dentBudget = 0;
		this.lightsBroken = 0;
		this.paintMat.roughness = 0.32;

	}

	update( v: Vehicle, camQuat?: { x: number; y: number; z: number; w: number }, time = 0 ): void {

		for ( let i = 0; i < 4; i ++ ) {

			const w = this.wheels[ i ];
			v.wheelLocalPosition( i, w.pivot.position );
			if ( i < 2 ) w.pivot.rotation.y = v.steerAngle;
			w.spin.rotation.x = v.wheelSpin( i );

		}

		this.steering.rotation.z = - v.steerAngle * 6;
		const braking = v.controls.brake > 0.05 && v.gear > 0 && v.inputEnabled;
		const reversing = v.gear === - 1;
		this.tailMat.color.setRGB( braking ? 3 : 0.75, reversing ? 0.8 : 0.03, reversing ? 0.8 : 0.03 );
		const flicker = this.lightsBroken > 0 ? ( Math.sin( time * 37 ) * Math.sin( time * 13 ) > 0.3 - this.lightsBroken ? 0.15 : 1 ) : 1;
		this.headMat.color.setRGB( 1.6 * flicker, 1.5 * flicker, 1.3 * flicker );
		if ( this.headlight ) this.headlight.intensity = 60 * flicker * ( 1 - this.lightsBroken * 0.5 );
		this.paintMat.roughness = 0.32 + v.damage * 0.4;
		for ( let i = 0; i < this.flares.length; i ++ ) {

			const f = this.flares[ i ];
			if ( camQuat ) f.quaternion.set( camQuat.x, camQuat.y, camQuat.z, camQuat.w ).premultiply( _invParent( this.root ) );
			const isTail = i >= 2;
			const k = isTail ? ( braking ? 1.9 : 1 ) : flicker;
			f.scale.setScalar( f.userData.base * k );

		}

	}

	dispose(): void {

		this.body.geometry.dispose();
		this.cabin.geometry.dispose();
		this.paintMat.dispose();
		this.headMat.dispose();
		this.tailMat.dispose();
		this.rimMat.dispose();
		this.glowMat.dispose();
		for ( const f of this.flares ) ( f.material as Material ).dispose();

	}

}

const _iq = new Group().quaternion.clone();
function _invParent( root: Group ) {

	// world → root-local rotation (flares live under root, which is under the vehicle object)
	root.getWorldQuaternion( _iq );
	return _iq.invert();

}

// ------------------------------------------------------------------ traffic (instancing)

const TRIM_RGB = [ 0.05, 0.05, 0.06 ], GLASS_RGB = [ 0.02, 0.03, 0.05 ], TIRE_RGB = [ 0.04, 0.04, 0.045 ], RIM_RGB = [ 0.55, 0.57, 0.6 ];

function colorize( g: BufferGeometry, rgb: number[] ): BufferGeometry {

	const geo = g.index ? g.toNonIndexed() : g.clone();
	geo.deleteAttribute( 'uv' );
	const n = geo.attributes.position.count;
	const col = new Float32Array( n * 3 );
	for ( let i = 0; i < n; i ++ ) col.set( rgb, i * 3 );
	geo.setAttribute( 'color', new BufferAttribute( col, 3 ) );
	return geo;

}

/**
 * One merged geometry per car for instanced traffic: `body` uses vertex colours where the paint
 * is white (tinted per instance), `lights` holds head (warm white) and tail (red) lamps.
 * Model space has its origin at the ground, centred.
 */
export function buildTrafficGeometry( spec: CarSpec ): { body: BufferGeometry; lights: BufferGeometry } {

	const p = buildParts( spec, 0 );
	const parts: BufferGeometry[] = [ colorize( p.body, [ 1, 1, 1 ] ), colorize( p.cabin, [ 1, 1, 1 ] ), colorize( p.glass, GLASS_RGB ), colorize( p.trim, TRIM_RGB ) ];
	for ( const pos of p.wheelPivot ) {

		const flip = pos.x < 0 ? - 1 : 1;
		parts.push( colorize( p.wheel.tire.clone().scale( flip, 1, 1 ).translate( pos.x, pos.y, pos.z ), TIRE_RGB ) );
		parts.push( colorize( p.wheel.rim.clone().scale( flip, 1, 1 ).translate( pos.x, pos.y, pos.z ), RIM_RGB ) );

	}

	for ( const g of parts ) {

		for ( const name of Object.keys( g.attributes ) ) if ( name !== 'position' && name !== 'normal' && name !== 'color' ) g.deleteAttribute( name );

	}

	const body = mergeGeometries( parts )!;
	const lights = mergeGeometries( [ colorize( p.head, [ 1.6, 1.5, 1.2 ] ), colorize( p.tail, [ 1.2, 0.04, 0.04 ] ) ].map( ( g ) => {

		g.deleteAttribute( 'normal' );
		return g;

	} ) )!;
	return { body, lights };

}

/** Materials for instanced traffic: tinted body + unlit lamps. */
export function trafficMaterials(): { body: MeshStandardMaterial; lights: MeshBasicMaterial } {

	return {
		body: new MeshStandardMaterial( { vertexColors: true, metalness: 0.5, roughness: 0.38 } ),
		lights: new MeshBasicMaterial( { vertexColors: true, side: DoubleSide } )
	};

}

export { Color };
