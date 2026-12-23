import {
	AdditiveBlending, BackSide, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, CylinderGeometry, DirectionalLight, DoubleSide, Fog, Group, HemisphereLight, InstancedMesh, Matrix4,
	Mesh, MeshBasicMaterial, MeshLambertMaterial, MeshStandardMaterial, PlaneGeometry, Scene, ShaderMaterial, SphereGeometry, SRGBColorSpace
} from 'three';
import { mergeGeometries } from './geometry.js';
import { Random, clamp01, lerp } from '../core/math.js';
import { CourtFloor } from './Court.js';
import { Hoop } from './Hoop.js';
import { Crowd } from './Crowd.js';
import { brickTexture, canvasTexture, concreteTexture, fenceTexture } from './textures.js';

const DISPLAY = '"Big Shoulders Display", "Arial Narrow", sans-serif';

/** What each kind of venue looks like. Team colours are filled in per match. */
export const VENUES = {
	cage: { label: 'Neighborhood court', kind: 'street', seats: 60 },
	academy: { label: 'Academy gym', kind: 'gym', seats: 110, brick: false },
	school: { label: 'School gym', kind: 'gym', seats: 330, brick: true },
	hall: { label: 'Tournament hall', kind: 'arena', rows: 9, upper: 0, seats: 1500 },
	arena: { label: 'League arena', kind: 'arena', rows: 13, upper: 9, seats: 4200 },
	finals: { label: 'Championship arena', kind: 'arena', rows: 13, upper: 11, seats: 5200, gold: true }
};

const SPONSORS = [ 'TIDEWELL WATER', 'KORVO SOUND', 'BRASS LANTERN DINER', 'HALF MOON HARDWARE', 'PIGEON POST COURIERS', 'OLD MILL OATS' ];

function shade( color, k ) {

	return '#' + new Color( color ).multiplyScalar( k ).getHexString();

}

function luminance( color ) {

	const c = new Color( color );
	return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

}

/** Centre circle artwork: a rising ball over an angled ring, tinted for the home team. */
function logoPainter( team, wood ) {

	return ( g, w ) => {

		const c = w / 2, r = w * 0.385;
		g.save();
		g.translate( c, c );
		if ( wood ) {

			g.fillStyle = team.colors.primary;
			g.beginPath();
			g.arc( 0, 0, r, 0, Math.PI * 2 );
			g.fill();

		}

		const ink = wood ? ( luminance( team.colors.primary ) > 0.35 ? '#15282d' : team.colors.secondary ) : team.colors.secondary;
		g.strokeStyle = ink;
		g.fillStyle = ink;
		g.lineWidth = w * 0.012;
		g.beginPath();
		g.arc( 0, 0, r * 0.93, 0, Math.PI * 2 );
		g.stroke();
		g.font = `900 ${ w * 0.25 }px ${ DISPLAY }`;
		g.textAlign = 'center';
		g.textBaseline = 'middle';
		g.fillText( team.abbr, 0, w * 0.015 );
		g.font = `800 ${ w * 0.062 }px ${ DISPLAY }`;
		const ring = ( text, radius, top ) => {

			const step = 0.155;
			[ ...text ].forEach( ( ch, i ) => {

				const a = ( i - ( text.length - 1 ) / 2 ) * step * ( top ? 1 : - 1 );
				g.save();
				g.rotate( a );
				g.translate( 0, top ? - radius : radius );
				g.fillText( ch, 0, 0 );
				g.restore();

			} );

		};

		ring( team.city.toUpperCase().slice( 0, 15 ), r * 0.77, true );
		ring( team.nick.toUpperCase().slice( 0, 15 ), r * 0.77, false );
		g.restore();

	};

}

function apronPainter( team ) {

	return ( g, w, h ) => {

		g.fillStyle = luminance( team.colors.primary ) > 0.35 ? '#15282d' : team.colors.secondary;
		g.font = `900 ${ h * 0.86 }px ${ DISPLAY }`;
		g.textAlign = 'center';
		g.textBaseline = 'middle';
		const text = team.name.toUpperCase();
		const spread = Math.min( w * 0.9 / g.measureText( text ).width, 1.6 );
		g.save();
		g.translate( w / 2, h * 0.54 );
		g.scale( spread, 1 );
		g.fillText( text, 0, 0 );
		g.restore();

	};

}

/** Live scoreboard artwork shared by the hanging cube, wall boards and street board. */
export class ScoreboardTexture {

	constructor() {

		this.canvas = document.createElement( 'canvas' );
		this.canvas.width = 1024;
		this.canvas.height = 512;
		this.g = this.canvas.getContext( '2d' );
		this.texture = new CanvasTexture( this.canvas );
		this.texture.colorSpace = SRGBColorSpace;
		this.key = '';

	}

	draw( s ) {

		const key = `${ s.home.abbr }${ s.home.score }${ s.away.abbr }${ s.away.score }${ s.clock }${ s.period }${ s.message || '' }`;
		if ( key === this.key ) return;
		this.key = key;
		const { g } = this, w = 1024, h = 512;
		g.fillStyle = '#081316';
		g.fillRect( 0, 0, w, h );
		g.textAlign = 'center';
		g.textBaseline = 'middle';

		const side = ( t, x ) => {

			g.fillStyle = t.color;
			g.fillRect( x - 200, 40, 400, 104 );
			g.fillStyle = luminance( t.color ) > 0.35 ? '#12181a' : '#fffaf0';
			g.font = `900 96px ${ DISPLAY }`;
			g.fillText( t.abbr, x, 97 );
			g.fillStyle = '#fff6e2';
			g.font = `900 260px ${ DISPLAY }`;
			g.fillText( String( t.score ), x, 290 );

		};

		side( s.home, 230 );
		side( s.away, 794 );
		g.fillStyle = '#ff6a3c';
		g.font = `800 92px ${ DISPLAY }`;
		g.fillText( s.clock || '', 512, 250 );
		g.fillStyle = '#9fb9bd';
		g.font = `700 56px ${ DISPLAY }`;
		g.fillText( s.period || '', 512, 340 );
		g.fillStyle = '#ffd98a';
		g.font = `800 64px ${ DISPLAY }`;
		g.fillText( ( s.message || '' ).toUpperCase(), 512, 456 );
		this.texture.needsUpdate = true;

	}

	dispose() {

		this.texture.dispose();

	}

}

// ---------------------------------------------------------------- helpers

class Builder {

	constructor( group ) {

		this.group = group;
		this.batches = new Map();

	}

	/** Collects boxes that share a material into one draw call. */
	box( material, x, y, z, w, h, d, ry = 0, rz = 0 ) {

		const g = new BoxGeometry( w, h, d );
		if ( rz ) g.rotateZ( rz );
		if ( ry ) g.rotateY( ry );
		g.translate( x, y, z );
		this.add( material, g );

	}

	add( material, geometry ) {

		if ( ! this.batches.has( material ) ) this.batches.set( material, [] );
		this.batches.get( material ).push( geometry );

	}

	plane( material, x, y, z, w, h, ry, rx = 0, repeat = 0 ) {

		const g = new PlaneGeometry( w, h );
		if ( repeat ) scaleUv( g, w / repeat, h / repeat );
		if ( rx ) g.rotateX( rx );
		g.rotateY( ry );
		g.translate( x, y, z );
		this.add( material, g );

	}

	flush( { shadow = false } = {} ) {

		for ( const [ material, list ] of this.batches ) {

			const mesh = new Mesh( mergeGeometries( list ), material );
			mesh.receiveShadow = shadow;
			this.group.add( mesh );

		}

		this.batches.clear();

	}

}

function scaleUv( g, u, v ) {

	const uv = g.attributes.uv;
	for ( let i = 0; i < uv.count; i ++ ) uv.setXY( i, uv.getX( i ) * u, uv.getY( i ) * v );

}

/** Point on a rounded rectangle around the court, with the inward facing yaw. */
function ringPoint( t, a, b, r, out ) {

	const sx = 2 * ( a - r ), sz = 2 * ( b - r ), q = Math.PI * r / 2;
	const total = 2 * sx + 2 * sz + 4 * q;
	let d = ( t % 1 + 1 ) % 1 * total;
	const segments = [[ sx, 0 ], [ q, 1 ], [ sz, 2 ], [ q, 3 ], [ sx, 4 ], [ q, 5 ], [ sz, 6 ], [ q, 7 ]];
	out.length = total;

	for ( const [ len, i ] of segments ) {

		if ( d > len && i < 7 ) {

			d -= len;
			continue;

		}

		const k = len ? d / len : 0;
		if ( i === 0 ) set( out, - sx / 2 + d, - b, 0, 1 );
		else if ( i === 2 ) set( out, a, - sz / 2 + d, - 1, 0 );
		else if ( i === 4 ) set( out, sx / 2 - d, b, 0, - 1 );
		else if ( i === 6 ) set( out, - a, sz / 2 - d, 1, 0 );
		else {

			const base = { 1: [ sx / 2, - sz / 2, - Math.PI / 2 ], 3: [ sx / 2, sz / 2, 0 ], 5: [ - sx / 2, sz / 2, Math.PI / 2 ], 7: [ - sx / 2, - sz / 2, Math.PI ] }[ i ];
			const ang = base[ 2 ] + k * Math.PI / 2;
			set( out, base[ 0 ] + Math.cos( ang ) * r, base[ 1 ] + Math.sin( ang ) * r, - Math.cos( ang ), - Math.sin( ang ) );

		}

		return out;

	}

	return out;

}

function set( out, x, z, nx, nz ) {

	out.x = x;
	out.z = z;
	out.nx = nx;
	out.nz = nz;

}

/** Sweeps a stepped profile around the court. Profile points are [ distance out, height ]. */
function sweep( a, b, r, profile, steps = 120, gap = null ) {

	const verts = [], p = {}, q = {};

	for ( let i = 0; i < steps; i ++ ) {

		for ( let j = 0; j < profile.length - 1; j ++ ) {

			const [ d0, y0 ] = profile[ j ], [ d1, y1 ] = profile[ j + 1 ];
			const quad = [];

			for ( const [ d, y ] of [[ d0, y0 ], [ d1, y1 ]] ) {

				ringPoint( i / steps, a + d, b + d, r + d, p );
				ringPoint( ( i + 1 ) / steps, a + d, b + d, r + d, q );
				quad.push( [ p.x, y, p.z ], [ q.x, y, q.z ] );

			}

			if ( gap && gap( quad[ 0 ][ 0 ], quad[ 0 ][ 2 ] ) ) continue;
			verts.push( ...quad[ 0 ], ...quad[ 1 ], ...quad[ 2 ], ...quad[ 1 ], ...quad[ 3 ], ...quad[ 2 ] );

		}

	}

	const g = new BufferGeometry();
	g.setAttribute( 'position', new BufferAttribute( new Float32Array( verts ), 3 ) );
	g.computeVertexNormals();
	const uv = new Float32Array( verts.length / 3 * 2 );
	g.setAttribute( 'uv', new BufferAttribute( uv, 2 ) );
	return g;

}

function beamMaterial( color, strength ) {

	return new ShaderMaterial( {
		uniforms: { uColor: { value: new Color( color ) }, uStrength: { value: strength } },
		vertexShader: /* glsl */`
			varying float vY; varying vec3 vN; varying vec3 vV;
			void main() {
				vY = uv.y;
				vec4 mv = modelViewMatrix * vec4( position, 1.0 );
				vN = normalize( normalMatrix * normal );
				vV = normalize( - mv.xyz );
				gl_Position = projectionMatrix * mv;
			}`,
		fragmentShader: /* glsl */`
			uniform vec3 uColor; uniform float uStrength;
			varying float vY; varying vec3 vN; varying vec3 vV;
			void main() {
				float edge = pow( abs( dot( normalize( vN ), normalize( vV ) ) ), 2.2 );
				gl_FragColor = vec4( uColor * uStrength * edge * pow( vY, 1.7 ), 1.0 );
			}`,
		transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide
	} );

}

// ---------------------------------------------------------------- venue

export class Venue {

	/**
	 * @param {Object} stage
	 * @param {string} id - Key of VENUES.
	 * @param {Object} home - Home team ( colors, name, abbr, city, nick ).
	 * @param {Object} away - Visiting team.
	 */
	constructor( stage, id, home, away ) {

		this.stage = stage;
		this.id = id;
		this.spec = VENUES[ id ];
		this.home = home;
		this.away = away;
		this.group = new Group();
		stage.scene.add( this.group );
		this.crowds = [];
		this.excitement = 0;
		this.baseline = 0.06;
		this.time = 0;
		this.rng = new Random( 9 );
		this.scoreboard = new ScoreboardTexture();
		this.disposables = [];
		this.ads = null;
		this.alarm = 0;

		this[ this.spec.kind ]();
		this.shadowSetup();
		stage.renderer.shadowMap.needsUpdate = true;

	}

	keep( resource ) {

		this.disposables.push( resource );
		return resource;

	}

	light( color, intensity, x, y, z, shadow ) {

		const l = new DirectionalLight( color, intensity );
		l.position.set( x, y, z );
		if ( shadow ) l.castShadow = true;
		this.group.add( l, l.target );
		return l;

	}

	shadowSetup() {

		const size = this.stage.quality.shadow;

		this.group.traverse( o => {

			if ( ! o.isDirectionalLight || ! o.castShadow ) return;
			const c = o.shadow.camera;
			c.left = - 17.5;
			c.right = 17.5;
			c.top = 11;
			c.bottom = - 11;
			c.near = 1;
			c.far = 50;
			o.shadow.mapSize.set( size, Math.round( size * 0.625 ) );
			o.shadow.bias = - 0.0006;
			o.shadow.normalBias = 0.02;
			o.shadow.radius = 2.2;

		} );

	}

	addCrowd( seats, options = {} ) {

		if ( ! seats.length ) return;
		const colors = [ this.home.colors.primary, this.home.colors.primary, this.home.colors.secondary, this.away.colors.primary ];
		const crowd = new Crowd( this.group, seats, Object.assign( { colors, seed: 3 + this.crowds.length }, options ) );
		if ( options.detail === false ) crowd.mesh.layers.set( 1 ); // left out of floor reflections
		this.crowds.push( crowd );

	}

	/** Lighting used for reflections: large panels above, walls around. */
	bake( { sky, wall, floor, panels, intensity, panelColor = '#ffffff', panelPower = 12 } ) {

		const s = new Scene();
		const box = new Mesh( new BoxGeometry( 40, 16, 26 ), [ wall, wall, sky, floor, wall, wall ].map( c => new MeshBasicMaterial( { color: c, side: BackSide } ) ) );
		box.position.y = 6;
		s.add( box );
		const mat = new MeshBasicMaterial( { color: new Color( panelColor ).multiplyScalar( panelPower ) } );

		for ( const [ x, y, z, w, d ] of panels ) {

			const p = new Mesh( new BoxGeometry( w, 0.2, d ), mat );
			p.position.set( x, y, z );
			s.add( p );

		}

		this.stage.bakeEnvironment( s, intensity );
		s.traverse( o => o.geometry && o.geometry.dispose() );
		mat.dispose();
		for ( const m of box.material ) m.dispose();

	}

	// ------------------------------------------------------------ outdoor court at dusk

	street() {

		const { home, group } = this, scene = this.stage.scene, b = new Builder( group ), rng = this.rng;
		this.stage.grade.bloom = 0.62;
		this.stage.grade.exposure = 1.3;
		this.stage.grade.lift.set( 0x05070d );
		scene.fog = new Fog( 0x4a4560, 40, 150 );

		this.floor = new CourtFloor( group, {
			surface: 'asphalt', line: '#efe9dc', key: '#a83f24', border: '#1f4e55', arc: '#2c6a70', paint: [ 0.92, 0.72, 0.8, 0.85 ], gloss: 0, wear: 0.55,
			logo: logoPainter( home, false ), width: 120, depth: 100
		}, this.stage );
		this.hoops = [ new Hoop( group, 1, { style: 'street', accent: '#b8402a' } ), new Hoop( group, - 1, { style: 'street', accent: '#b8402a' } ) ];

		// Sky: sunset band behind the skyline
		const sky = new Mesh( new SphereGeometry( 180, 32, 20 ), new ShaderMaterial( {
			side: BackSide, depthWrite: false, fog: false,
			vertexShader: 'varying vec3 vP; void main() { vP = normalize( position ); gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
			fragmentShader: /* glsl */`
				varying vec3 vP;
				float h( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
				float n( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f ); return mix( mix( h( i ), h( i + vec2( 1, 0 ) ), f.x ), mix( h( i + vec2( 0, 1 ) ), h( i + 1.0 ), f.x ), f.y ); }
				void main() {
					float y = vP.y;
					float west = smoothstep( - 0.2, 1.0, dot( normalize( vP.xz ), normalize( vec2( - 0.5, - 1.0 ) ) ) );
					vec3 low = mix( vec3( 0.20, 0.17, 0.30 ), vec3( 1.05, 0.42, 0.16 ), west );
					vec3 mid = mix( vec3( 0.09, 0.10, 0.22 ), vec3( 0.42, 0.22, 0.30 ), west );
					vec3 c = mix( low, mid, smoothstep( 0.0, 0.22, y ) );
					c = mix( c, vec3( 0.016, 0.028, 0.085 ), smoothstep( 0.12, 0.65, y ) );
					vec2 q = vP.xz / max( y + 0.18, 0.05 );
					float cl = n( q * 1.3 ) * 0.5 + n( q * 2.9 + 4.0 ) * 0.3 + n( q * 6.1 ) * 0.2;
					c += smoothstep( 0.52, 0.85, cl ) * smoothstep( 0.02, 0.16, y ) * ( 1.0 - smoothstep( 0.3, 0.7, y ) ) * mix( vec3( 0.05, 0.05, 0.1 ), vec3( 0.7, 0.26, 0.14 ), west ) * 0.6;
					c += step( 0.9975, h( floor( vP.xz * 260.0 / ( 1.0 + y ) ) ) ) * smoothstep( 0.3, 0.7, y ) * 0.5;
					gl_FragColor = vec4( c, 1.0 );
					#include <tonemapping_fragment>
					#include <colorspace_fragment>
				}`
		} ) );
		group.add( sky );

		// Fence with posts on three sides
		const fenceTex = this.keep( fenceTexture() );
		const fence = new MeshStandardMaterial( { map: fenceTex, alphaTest: 0.32, side: DoubleSide, metalness: 0.5, roughness: 0.55, color: 0xaab2b8 } );
		const steel = new MeshStandardMaterial( { color: 0x4d545b, metalness: 0.6, roughness: 0.5 } );
		const FX = 18.6, FZ = 11.6, H = 4.2;
		b.plane( fence, 0, H / 2, - FZ, FX * 2, H, 0, 0, 0.42 );
		b.plane( fence, FX, H / 2, 0, FZ * 2, H, - Math.PI / 2, 0, 0.42 );
		b.plane( fence, - FX, H / 2, 0, FZ * 2, H, Math.PI / 2, 0, 0.42 );

		for ( let x = - FX; x <= FX + 0.1; x += FX / 4 ) b.box( steel, x, H / 2, - FZ, 0.09, H, 0.09 );
		for ( let z = - FZ; z <= FZ + 0.1; z += FZ / 2.5 ) for ( const s of [ - 1, 1 ] ) b.box( steel, s * FX, H / 2, z, 0.09, H, 0.09 );
		for ( const y of [ 0.08, H ] ) {

			b.box( steel, 0, y, - FZ, FX * 2, 0.06, 0.06 );
			for ( const s of [ - 1, 1 ] ) b.box( steel, s * FX, y, 0, 0.06, 0.06, FZ * 2 );

		}

		// Brick blocks around the lot, with lit windows
		const brick = this.keep( brickTexture() );
		const windows = lit => canvasTexture( 256, 512, ( g, w, h ) => {

			g.fillStyle = '#000';
			g.fillRect( 0, 0, w, h );
			for ( let r = 0; r < 8; r ++ ) for ( let c = 0; c < 4; c ++ ) {

				const on = rng.chance( lit );
				g.fillStyle = on ? rng.pick( [ '#ffcf8a', '#ffdba6', '#ffb765', '#cfe3ff' ] ) : '#0b1118';
				g.globalAlpha = on ? rng.range( 0.5, 1 ) : 1;
				g.fillRect( c * 64 + 18, r * 64 + 14, 28, 38 );
				g.globalAlpha = 1;
				g.fillStyle = '#000';
				g.fillRect( c * 64 + 31, r * 64 + 14, 2, 38 );
				g.fillRect( c * 64 + 18, r * 64 + 32, 28, 2 );

			}

		}, { repeat: true } );

		const facades = [ 0.35, 0.2, 0.5 ].map( ( lit, i ) => {

			const m = new MeshStandardMaterial( { map: brick, color: [ 0xb9a294, 0x8f8f96, 0xc9a58c ][ i ], roughness: 0.95, emissiveMap: this.keep( windows( lit ) ), emissive: 0xffffff, emissiveIntensity: 1.25 } );
			// Bricks are tiled finer than the window grid.
			m.onBeforeCompile = s => {

				s.fragmentShader = s.fragmentShader.replace( '#include <map_fragment>', 'diffuseColor *= texture2D( map, vMapUv * vec2( 5.0, 5.0 ) );\n#ifdef USE_EMISSIVEMAP\n vec2 wf = fract( vEmissiveMapUv * vec2( 4.0, 8.0 ) ); if ( wf.x > 0.25 && wf.x < 0.75 && wf.y > 0.16 && wf.y < 0.82 ) diffuseColor.rgb = vec3( 0.03 );\n#endif' );

			};

			return m;

		} );

		const block = ( x, z, w, h, d, m ) => {

			const g = new BoxGeometry( w, h, d );
			const uv = g.attributes.uv, n = g.attributes.normal;
			for ( let i = 0; i < uv.count; i ++ ) {

				const across = Math.abs( n.getX( i ) ) > 0.5 ? d : w;
				if ( Math.abs( n.getY( i ) ) > 0.5 ) uv.setXY( i, 0, 0 );
				else uv.setXY( i, uv.getX( i ) * Math.max( 1, Math.round( across / 9 ) ), uv.getY( i ) * h / 22 );

			}

			g.translate( x, h / 2, z );
			b.add( facades[ m ], g );
			b.box( dark, x, h + 0.25, z, w + 0.5, 0.5, d + 0.5 );

		};

		const dark = new MeshStandardMaterial( { color: 0x2a2d36, roughness: 0.9 } );
		block( - 25, - 27, 22, 13, 14, 0 );
		block( - 2, - 29, 19, 9.5, 14, 1 );
		block( 21, - 28, 21, 16, 14, 2 );
		block( - 34, - 4, 12, 17, 22, 2 );
		block( 35, - 2, 12, 12, 24, 0 );
		for ( let i = 0; i < 26; i ++ ) {

			const a = lerp( Math.PI * 0.86, Math.PI * 2.14, i / 25 ) + rng.range( - 0.03, 0.03 ), r = rng.range( 62, 96 );
			block( Math.cos( a ) * r, Math.sin( a ) * r, rng.range( 9, 17 ), rng.range( 18, 54 ), rng.range( 9, 17 ), rng.int( 0, 2 ) );

		}

		// Rooftop tank
		const wood = new MeshStandardMaterial( { color: 0x5a3f2c, roughness: 0.95 } );
		b.add( wood, new CylinderGeometry( 1.7, 1.7, 3, 18 ).translate( 24, 20.5, - 27 ) );
		b.add( dark, new CylinderGeometry( 0.05, 1.95, 1.2, 18 ).translate( 24, 22.6, - 27 ) );
		for ( const [ dx, dz ] of [[ - 1, - 1 ], [ 1, - 1 ], [ - 1, 1 ], [ 1, 1 ]] ) b.box( dark, 24 + dx * 1.1, 17.7, - 27 + dz * 1.1, 0.16, 3, 0.16 );

		// Mural on the middle building
		const mural = this.keep( canvasTexture( 2048, 1024, ( g, w, h ) => {

			g.fillStyle = '#123a42';
			g.fillRect( 0, 0, w, h );
			for ( let i = 0; i < 9; i ++ ) {

				g.fillStyle = [ '#c9482a', '#e9dcc3', '#d99a3b', '#1f6f78' ][ i % 4 ];
				g.beginPath();
				g.moveTo( w * 0.62, h * 0.98 );
				g.arc( w * 0.62, h * 0.98, w * 0.7, Math.PI * ( 1.02 + i * 0.105 ), Math.PI * ( 1.055 + i * 0.105 ) );
				g.fill();

			}

			g.fillStyle = '#d9632f';
			g.beginPath();
			g.arc( w * 0.62, h * 0.42, h * 0.25, 0, Math.PI * 2 );
			g.fill();
			g.strokeStyle = '#1b1512';
			g.lineWidth = 12;
			for ( const [ a, o ] of [[ 0.3, 0 ], [ 1.87, 0 ]] ) {

				g.beginPath();
				g.moveTo( w * 0.62 + Math.cos( a ) * h * 0.25, h * 0.42 + Math.sin( a ) * h * 0.25 );
				g.lineTo( w * 0.62 - Math.cos( a ) * h * 0.25, h * 0.42 - Math.sin( a ) * h * 0.25 );
				g.stroke();
				g.globalAlpha = o;
				g.globalAlpha = 1;

			}

			g.lineWidth = 26;
			g.strokeStyle = '#e9dcc3';
			g.beginPath();
			g.ellipse( w * 0.62, h * 0.8, h * 0.36, h * 0.09, 0, 0, Math.PI * 2 );
			g.stroke();
			g.fillStyle = '#f3e8d2';
			g.font = `900 ${ h * 0.3 }px ${ DISPLAY }`;
			g.fillText( 'ABOVE', w * 0.05, h * 0.36 );
			g.fillText( 'THE', w * 0.05, h * 0.64 );
			g.fillText( 'RIM', w * 0.05, h * 0.92 );

		} ) );
		b.plane( new MeshStandardMaterial( { map: mural, roughness: 0.95 } ), - 2, 5, - 21.96, 15, 7.5, 0 );

		// Bleachers, benches and people
		const plank = new MeshStandardMaterial( { color: 0x8b6b4a, roughness: 0.9 } );
		const seats = [];
		for ( let r = 0; r < 4; r ++ ) {

			b.box( plank, - 4.5, 0.42 + r * 0.38, - 9.6 - r * 0.62, 11, 0.06, 0.34 );
			b.box( steel, - 4.5, 0.2 + r * 0.19, - 9.6 - r * 0.62, 11, 0.03, 0.05 );
			for ( let i = 0; i < 18; i ++ ) if ( rng.chance( 0.6 ) ) seats.push( { x: - 9.6 + i * 0.6, y: r * 0.38, z: - 9.62 - r * 0.62, yaw: 0 } );

		}

		for ( let i = 0; i < 12; i ++ ) seats.push( { x: rng.range( 3, 16 ), y: 0, z: - 10.7 + rng.range( - 0.4, 0.3 ), yaw: rng.range( - 0.2, 0.2 ), stand: true } );
		for ( let i = 0; i < 7; i ++ ) seats.push( { x: - 17.4, y: 0, z: rng.range( - 8, 6 ), yaw: Math.PI / 2 + rng.range( - 0.3, 0.3 ), stand: true } );
		for ( let i = 0; i < 7; i ++ ) seats.push( { x: 17.4, y: 0, z: rng.range( - 8, 6 ), yaw: - Math.PI / 2 + rng.range( - 0.3, 0.3 ), stand: true } );
		this.addCrowd( seats );

		// Floodlights and string lights
		const lamp = new MeshBasicMaterial( { color: new Color( 0xfff0d2 ).multiplyScalar( 5 ) } );
		const beam = beamMaterial( '#ffdca8', 0.05 );

		for ( const [ x, z ] of [[ - 15.5, - 10.9 ], [ 0, - 11.2 ], [ 15.5, - 10.9 ]] ) {

			b.add( steel, new CylinderGeometry( 0.09, 0.13, 8.6, 10 ).translate( x, 4.3, z ) );
			b.box( steel, x, 8.6, z + 0.35, 1.3, 0.12, 0.8 );
			b.box( lamp, x, 8.52, z + 0.5, 1.1, 0.05, 0.42 );
			const cone = new CylinderGeometry( 0.5, 4.2, 8.4, 24, 1, true ).translate( 0, - 4.2, 0 ).rotateX( - 0.42 ).translate( x, 8.5, z + 0.5 );
			b.add( beam, cone );

		}

		const bulb = new MeshBasicMaterial( { color: new Color( 0xffb765 ).multiplyScalar( 6 ) } );

		for ( let s = 0; s < 3; s ++ ) for ( let i = 0; i <= 18; i ++ ) {

			const k = i / 18, x0 = - 15.5 + s * 15.5;
			if ( s === 2 ) break;
			b.add( bulb, new SphereGeometry( 0.05, 6, 5 ).translate( x0 + k * 15.5, 7.2 - Math.sin( k * Math.PI ) * 1.1, - 11 ) );

		}

		// Portable street scoreboard
		const board = new MeshBasicMaterial( { map: this.scoreboard.texture } );
		b.box( dark, 9.6, 3.05, - 11.35, 3.3, 1.75, 0.16 );
		b.plane( board, 9.6, 3.05, - 11.26, 3.1, 1.55, 0 );
		b.flush( { shadow: true } );

		group.add( new HemisphereLight( 0x9aa2d6, 0x5a463e, 1.35 ) );
		this.key = this.light( 0xfff0dc, 3.1, 5, 18, - 7, true );
		this.light( 0xff8a4a, 1.5, - 10, 6, - 18, false );
		this.light( 0x9fb4ff, 0.6, 6, 8, 18, false );
		this.bake( { sky: '#26315e', wall: '#6a4650', floor: '#2b2a2e', panels: [[ - 12, 9, - 10, 4, 2 ], [ 0, 9, - 10, 4, 2 ], [ 12, 9, - 10, 4, 2 ]], intensity: 0.75, panelColor: '#ffe2b4', panelPower: 14 } );

	}

	// ------------------------------------------------------------ gyms

	gym() {

		const { home, group, spec } = this, scene = this.stage.scene, b = new Builder( group ), rng = this.rng;
		const school = spec.brick;
		this.stage.grade.bloom = 0.5;
		this.stage.grade.exposure = 0.98;
		this.stage.grade.lift.set( 0x000000 );
		scene.fog = null;
		scene.background = new Color( 0x0c1214 );

		this.floor = new CourtFloor( group, {
			surface: 'wood', tone: school ? [ 0.8, 0.57, 0.33 ] : [ 0.82, 0.62, 0.41 ], line: school ? home.colors.secondary : '#f7f4ea', key: home.colors.primary, border: home.colors.primary, arc: '#b98a5a',
			paint: [ 0.9, school ? 0.9 : 0, 0, school ? 1 : 0.0 ], gloss: 0.8, logo: logoPainter( home, true ), apron: school ? apronPainter( home ) : null, width: 40, depth: 27
		}, this.stage );
		this.hoops = [ new Hoop( group, 1, { style: 'wall', pad: home.colors.primary } ), new Hoop( group, - 1, { style: 'wall', pad: home.colors.primary } ) ];

		const X = 19, Z = 12.6, H = 9.5;
		const wallMap = this.keep( school ? brickTexture( 512, [ 0.66, 0.5, 0.38 ] ) : concreteTexture( 512, 0.78 ) );
		const wall = new MeshStandardMaterial( { map: wallMap, roughness: 0.92 } );
		const band = new MeshStandardMaterial( { color: home.colors.primary, roughness: 0.75 } );
		const trim = new MeshStandardMaterial( { color: home.colors.secondary, roughness: 0.75 } );
		const steel = new MeshStandardMaterial( { color: 0x5d666c, metalness: 0.4, roughness: 0.6 } );
		const white = new MeshStandardMaterial( { color: 0xd8dcd9, roughness: 0.85 } );
		const wood = new MeshStandardMaterial( { color: 0xb98754, roughness: 0.6 } );

		b.plane( wall, 0, H / 2, - Z, X * 2, H, 0, 0, 2.6 );
		b.plane( wall, X, H / 2, 0, Z * 2, H, - Math.PI / 2, 0, 2.6 );
		b.plane( wall, - X, H / 2, 0, Z * 2, H, Math.PI / 2, 0, 2.6 );
		b.plane( wall, 0, H / 2, Z, X * 2, H, Math.PI, 0, 2.6 );
		b.plane( white, 0, H, 0, X * 2, Z * 2, 0, Math.PI / 2 );

		for ( const s of [ - 1, 1 ] ) {

			// Wall mats behind each basket
			for ( let i = - 3; i <= 3; i ++ ) b.box( band, s * ( X - 0.06 ), 1.1, i * 1.24, 0.12, 2.2, 1.2 );
			b.box( trim, s * ( X - 0.03 ), 2.5, 0, 0.05, 0.1, Z * 2 );

		}

		b.box( trim, 0, 2.5, - Z + 0.03, X * 2, 0.1, 0.05 );

		// High windows with daylight
		const glow = new MeshBasicMaterial( { color: new Color( school ? 0xcfe4ff : 0xffe7c4 ).multiplyScalar( 2.6 ) } );
		const shafts = beamMaterial( school ? '#cfe2ff' : '#ffe3bb', 0.05 );

		for ( let i = 0; i < 7; i ++ ) {

			const x = - 15 + i * 5;
			b.plane( glow, x, 7.35, - Z + 0.04, 3.4, 1.9, 0 );
			for ( const dx of [ - 0.85, 0, 0.85 ] ) b.box( steel, x + dx, 7.35, - Z + 0.08, 0.06, 1.9, 0.06 );
			b.box( steel, x, 7.35, - Z + 0.08, 3.4, 0.06, 0.06 );
			const g = new BufferGeometry();
			const v = [[ - 1.7, 8.2, - Z + 0.1 ], [ 1.7, 8.2, - Z + 0.1 ], [ 3.2, 0, - 2 ], [ 0.2, 0, - 2 ]].map( q => [ q[ 0 ] + x, q[ 1 ], q[ 2 ] ] );
			g.setAttribute( 'position', new BufferAttribute( new Float32Array( [ ...v[ 0 ], ...v[ 1 ], ...v[ 2 ], ...v[ 0 ], ...v[ 2 ], ...v[ 3 ] ] ), 3 ) );
			g.setAttribute( 'uv', new BufferAttribute( new Float32Array( [ 0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0 ] ), 2 ) );
			g.computeVertexNormals();
			b.add( shafts, g );

		}

		// Roof trusses and hanging lamps
		const lamp = new MeshBasicMaterial( { color: new Color( 0xfff4e0 ).multiplyScalar( 5 ) } );

		for ( let i = 0; i < 7; i ++ ) {

			const x = - 16.5 + i * 5.5;
			b.box( steel, x, 8.9, 0, 0.12, 0.12, Z * 2 );
			b.box( steel, x, 8.1, 0, 0.1, 0.1, Z * 2 );
			for ( let j = 0; j < 14; j ++ ) {

				const g = new BoxGeometry( 0.05, 1.05, 0.05 ).rotateX( j % 2 ? 0.84 : - 0.84 ).translate( x, 8.5, - Z + 0.9 + j * 1.8 );
				b.add( steel, g );

			}

			if ( i < 6 ) for ( const z of [ - 5.5, 0, 5.5 ] ) {

				b.add( steel, new CylinderGeometry( 0.12, 0.34, 0.32, 14 ).translate( x + 2.75, 7.6, z ) );
				b.add( lamp, new CylinderGeometry( 0.3, 0.3, 0.03, 14 ).translate( x + 2.75, 7.43, z ) );
				b.box( steel, x + 2.75, 8.3, z, 0.025, 1.2, 0.025 );

			}

		}

		// Bleachers on the far side, pulled out for games
		const rows = school ? 6 : 3, seats = [];

		for ( let r = 0; r < rows; r ++ ) {

			const y = 0.42 + r * 0.36, z = - 9.75 - r * 0.46;
			for ( const s of [ - 1, 1 ] ) {

				b.box( wood, s * 8.6, y, z, 13.6, 0.05, 0.27 );
				b.box( white, s * 8.6, y - 0.2, z - 0.13, 13.6, 0.36, 0.03 );

			}

			for ( let i = 0; i < 46; i ++ ) {

				const x = - 15.1 + i * 0.6 + ( i >= 23 ? 2.9 : 0 );
				if ( rng.chance( spec.seats / ( rows * 46 ) * 0.92 ) ) seats.push( { x, y: y - 0.44, z: z - 0.02, yaw: 0 } );

			}

		}

		// Benches: team mates in warm-ups
		this.bench( b, seats, wood, - 8.5, true );
		this.addCrowd( seats );

		// Banners and the wall board
		const banner = ( title, sub, color, ink ) => this.keep( canvasTexture( 256, 384, ( g, w, h ) => {

			g.fillStyle = color;
			g.beginPath();
			g.moveTo( 0, 0 );
			g.lineTo( w, 0 );
			g.lineTo( w, h * 0.82 );
			g.lineTo( w / 2, h );
			g.lineTo( 0, h * 0.82 );
			g.fill();
			g.fillStyle = ink;
			g.textAlign = 'center';
			g.font = `900 92px ${ DISPLAY }`;
			g.fillText( title, w / 2, h * 0.34 );
			g.font = `700 38px ${ DISPLAY }`;
			sub.forEach( ( t, i ) => g.fillText( t, w / 2, h * 0.5 + i * 42 ) );

		} ) );

		const ink = luminance( home.colors.primary ) > 0.35 ? '#152024' : '#fff7e8';
		[[ 'I', [ 'REGIONAL', 'TITLE' ]], [ 'II', [ 'STATE', 'FINALIST' ]], [ home.abbr, [ home.nick.toUpperCase(), 'BASKETBALL' ]], [ 'III', [ 'CITY', 'CHAMPIONS' ]]].forEach( ( [ t, sub ], i ) => {

			const m = new MeshStandardMaterial( { map: banner( t, sub, home.colors.primary, ink ), transparent: true, roughness: 0.9 } );
			for ( const s of [ - 1, 1 ] ) b.plane( m, s * ( X - 0.08 ), 5.6, ( - 6.2 + i * 4.1 ) * s, 1.5, 2.25, - s * Math.PI / 2 );

		} );
		const board = new MeshBasicMaterial( { map: this.scoreboard.texture } );
		b.box( steel, 0, 5.05, - Z + 0.12, 4.2, 2.1, 0.18 );
		b.plane( board, 0, 5.05, - Z + 0.23, 3.96, 1.94, 0 );
		b.flush( { shadow: true } );

		group.add( new HemisphereLight( 0xf4f1ea, 0xa9805a, 1.15 ) );
		this.key = this.light( 0xfff2df, 2.3, 4, 20, 6, true );
		this.light( 0xcfe2ff, 0.9, - 3, 8, - 14, false );
		this.bake( {
			sky: '#8d8f8c', wall: school ? '#6b5444' : '#8b8a84', floor: '#7a5a3a', intensity: 0.62, panelPower: 9, panelColor: '#fff2dd',
			panels: [[ - 12, 12, - 5, 2, 2 ], [ - 4, 12, - 5, 2, 2 ], [ 4, 12, - 5, 2, 2 ], [ 12, 12, - 5, 2, 2 ], [ - 12, 12, 5, 2, 2 ], [ - 4, 12, 5, 2, 2 ], [ 4, 12, 5, 2, 2 ], [ 12, 12, 5, 2, 2 ]]
		} );

	}

	bench( b, seats, material, z, single ) {

		for ( const s of [ - 1, 1 ] ) {

			b.box( material, s * 6.8, 0.42, z, 5.2, 0.06, 0.36 );
			for ( const dx of [ - 2.3, 2.3 ] ) b.box( material, s * 6.8 + dx, 0.2, z, 0.08, 0.4, 0.3 );
			const team = s < 0 ? this.home : this.away;
			for ( let i = 0; i < 7; i ++ ) seats.push( { x: s * 6.8 - 2.2 + i * 0.73, y: 0, z: z - 0.05, yaw: 0, color: i === 0 ? '#23282d' : team.colors.primary, stand: i === 0 && ! single } );

		}

	}

	// ------------------------------------------------------------ arenas

	arena() {

		const { home, group, spec } = this, scene = this.stage.scene, b = new Builder( group ), rng = this.rng, density = this.stage.quality.crowd;
		const big = spec.upper > 0;
		this.stage.grade.bloom = 0.72;
		this.stage.grade.exposure = 1.0;
		this.stage.grade.lift.set( 0x000204 );
		scene.background = new Color( 0x030607 );
		scene.fog = new Fog( 0x05090b, 45, 120 );

		this.floor = new CourtFloor( group, {
			surface: 'wood', tone: spec.gold ? [ 0.74, 0.55, 0.36 ] : [ 0.8, 0.6, 0.39 ], line: '#fbf8ef', key: home.colors.primary, border: spec.gold ? '#1c1a17' : home.colors.primary, arc: spec.gold ? '#6e4a24' : '#9a6b3c',
			paint: [ 0.94, 0.94, big ? 0.55 : 0.25, 1 ], gloss: 1, logo: logoPainter( home, true ), apron: apronPainter( home ), width: 38, depth: 25
		}, this.stage );
		const pad = home.colors.primary;
		this.hoops = [ new Hoop( group, 1, { style: 'arena', pad } ), new Hoop( group, - 1, { style: 'arena', pad } ) ];

		const riser = new MeshStandardMaterial( { color: 0x1a2124, roughness: 0.92 } );
		const chair = new MeshLambertMaterial( { color: shade( home.colors.primary, 0.4 ) } );
		const steel = new MeshStandardMaterial( { color: 0x31393e, metalness: 0.5, roughness: 0.55 } );
		const dark = new MeshStandardMaterial( { color: 0x0b1012, roughness: 0.85 } );
		const A = 18.4, B = 11.8, R = 3.2, RUN = 0.86;
		const near = [], far = [], empty = [], p = {};
		const share = spec.seats * density;

		const bowl = ( start, y0, rows, rise, list, fill ) => {

			const profile = [[ start, y0 - ( y0 > 2 ? 1.2 : 0.25 ) ], [ start, y0 ]];
			for ( let r = 0; r < rows; r ++ ) profile.push( [ start + ( r + 1 ) * RUN, y0 + r * rise ], [ start + ( r + 1 ) * RUN, y0 + ( r + 1 ) * rise ] );
			b.add( riser, sweep( A, B, R, profile, 96 ) );

			for ( let r = 0; r < rows; r ++ ) {

				const d = start + ( r + 0.62 ) * RUN, y = y0 + r * rise;
				ringPoint( 0, A + d, B + d, R + d, p );
				const n = Math.floor( p.length / 0.6 );

				for ( let i = 0; i < n; i ++ ) {

					if ( i % 24 < 2 ) continue; // aisles
					ringPoint( ( i + 0.5 ) / n, A + d, B + d, R + d, p );
					const seat = { x: p.x, y, z: p.z, yaw: Math.atan2( p.nx, p.nz ) };
					if ( rng.chance( fill ) ) list.push( seat );
					else empty.push( seat );

				}

			}

			return start + rows * RUN;

		};

		const total = r => r * 200;
		const fill = clamp01( share / ( total( spec.rows ) + total( spec.upper ) * 1.3 ) );
		const edge = bowl( 0, 0.3, spec.rows, 0.4, near, Math.max( fill, 0.3 ) );
		const wallY = 0.3 + spec.rows * 0.4;

		// LED ribbon between the tiers
		this.ribbon = this.keep( canvasTexture( 2048, 64, () => {}, { repeat: true } ) );
		const ribbon = new MeshBasicMaterial( { map: this.ribbon, color: new Color( 1.7, 1.7, 1.7 ), side: DoubleSide } );
		const strip = sweep( A, B, R, [[ edge + 0.02, wallY + 0.9 ], [ edge + 0.02, wallY + 1.75 ]], 96 );
		const uv = strip.attributes.uv, pos = strip.attributes.position;
		const a = {};
		ringPoint( 0, A + edge, B + edge, R + edge, a );

		for ( let i = 0; i < uv.count; i += 6 ) {

			const seg = Math.floor( i / 6 ) / 96 * 6;
			const u0 = seg, u1 = seg + 6 / 96;
			[[ u0, 0 ], [ u1, 0 ], [ u0, 1 ], [ u1, 0 ], [ u1, 1 ], [ u0, 1 ]].forEach( ( q, k ) => uv.setXY( i + k, q[ 0 ], q[ 1 ] ) );

		}

		pos.needsUpdate = true;
		b.add( ribbon, strip );
		b.add( dark, sweep( A, B, R, [[ edge, wallY ], [ edge, wallY + 2.6 ], [ edge - 0.4, wallY + 2.6 ]], 96 ) );

		if ( big ) {

			const top = bowl( edge - 0.4, wallY + 2.9, spec.upper, 0.56, far, Math.max( fill * 0.95, 0.25 ) );
			b.add( dark, sweep( A, B, R, [[ top, wallY + 2.9 + spec.upper * 0.56 ], [ top, 24 ]], 48 ) );

		} else {

			b.add( dark, sweep( A, B, R, [[ edge - 0.4, wallY + 2.6 ], [ edge - 0.4, 18 ]], 48 ) );

		}

		// Empty seats keep the bowl from looking bare
		const seatMesh = new InstancedMesh( new BoxGeometry( 0.46, 0.44, 0.1 ).translate( 0, 0.62, - 0.18 ), chair, empty.length );
		const m = new Matrix4();
		empty.forEach( ( s, i ) => seatMesh.setMatrixAt( i, m.makeRotationY( s.yaw ).setPosition( s.x, s.y, s.z ) ) );
		group.add( seatMesh );

		// Courtside: scorer's table with animated boards, benches, front row
		this.adCanvas = document.createElement( 'canvas' );
		this.adCanvas.width = 2048;
		this.adCanvas.height = 128;
		this.ads = this.keep( new CanvasTexture( this.adCanvas ) );
		this.ads.colorSpace = SRGBColorSpace;
		this.ads.anisotropy = 8;
		const led = new MeshBasicMaterial( { map: this.ads, color: new Color( 1.35, 1.35, 1.35 ) } );
		b.box( dark, 0, 0.42, - 9.72, 8.4, 0.84, 0.7 );
		b.plane( led, 0, 0.45, - 9.36, 8.3, 0.7, 0 );

		for ( const s of [ - 1, 1 ] ) {

			b.box( dark, s * 17.7, 0.42, 0, 0.16, 0.84, 9.6 );
			for ( const w of [ - 1, 1 ] ) b.plane( led, s * 17.61, 0.45, w * 3.25, 3.1, 0.7, - s * Math.PI / 2 );

		}

		const side = [];
		this.bench( b, side, steel, - 9.6, false );
		for ( let i = 0; i < 7; i ++ ) side.push( { x: - 3.4 + i * 1.12, y: 0, z: - 10.35, yaw: 0, color: '#1c2226' } );
		for ( const s of [ - 1, 1 ] ) for ( let i = 0; i < 10; i ++ ) if ( rng.chance( 0.9 ) ) side.push( { x: s * ( 11 + i * 0.62 ), y: 0, z: - 10.5, yaw: 0 } );

		const bright = big ? 0.62 : 0.72;
		this.addCrowd( side );
		this.addCrowd( near, { brightness: bright } );
		this.addCrowd( far, { detail: false, brightness: bright * 0.72 } );

		// Hanging cube
		if ( big ) {

			const cube = new Group();
			cube.position.set( 0, 11.4, 0 );
			const screen = new MeshBasicMaterial( { map: this.scoreboard.texture, color: new Color( 1.5, 1.5, 1.5 ) } );
			const bc = new Builder( cube );
			for ( let i = 0; i < 4; i ++ ) {

				const w = i % 2 ? 4.4 : 7, d = i % 2 ? 3.6 : 2.3, r = i * Math.PI / 2;
				bc.plane( screen, Math.sin( r ) * d, 0, Math.cos( r ) * d, w, i % 2 ? 2.2 : 3.3, r );

			}

			bc.box( dark, 0, 0, 0, 7.1, 3.6, 4.5 );
			bc.box( steel, 0, 1.95, 0, 7.6, 0.3, 5 );
			bc.box( steel, 0, - 1.95, 0, 7.6, 0.3, 5 );
			const glowRing = new MeshBasicMaterial( { color: new Color( home.colors.accent ).multiplyScalar( 2.4 ) } );
			bc.box( glowRing, 0, - 2.12, 0, 7.4, 0.05, 4.8 );
			for ( const [ x, z ] of [[ - 3, - 2 ], [ 3, - 2 ], [ - 3, 2 ], [ 3, 2 ]] ) bc.box( steel, x, 6, z, 0.04, 8, 0.04 );
			bc.flush();
			group.add( cube );

		} else {

			const board = new MeshBasicMaterial( { map: this.scoreboard.texture, color: new Color( 1.3, 1.3, 1.3 ) } );
			b.box( dark, 0, wallY + 3.6, - ( B + edge ) + 0.6, 7.4, 3.8, 0.3 );
			b.plane( board, 0, wallY + 3.6, - ( B + edge ) + 0.78, 7, 3.5, 0 );

		}

		// Lighting rig
		const lamp = new MeshBasicMaterial( { color: new Color( spec.gold ? 0xffe9c4 : 0xf4f8ff ).multiplyScalar( 9 ) } );
		const beam = beamMaterial( spec.gold ? '#ffe2b0' : '#dbe8ff', big ? 0.035 : 0.025 );
		const rig = big ? 17 : 12;

		for ( const z of [ - 9, 9 ] ) {

			b.box( steel, 0, rig, z, 34, 0.35, 0.35 );
			for ( let i = 0; i < 9; i ++ ) {

				const x = - 16 + i * 4;
				b.box( steel, x, rig - 0.35, z, 0.9, 0.35, 0.6 );
				b.box( lamp, x, rig - 0.55, z - Math.sign( z ) * 0.06, 0.8, 0.05, 0.5 );
				if ( i % 2 === 0 ) {

					const g = new CylinderGeometry( 0.35, 2.6, rig - 1, 20, 1, true ).translate( 0, - ( rig - 1 ) / 2, 0 ).rotateX( Math.sign( z ) * 0.36 ).translate( x, rig - 0.6, z );
					b.add( beam, g );

				}

			}

		}

		for ( let x = - 24; x <= 24; x += 8 ) b.box( steel, x, rig + 1.2, 0, 0.3, 0.5, 52 );
		b.flush( { shadow: false } );

		// Hanging banners
		const cloth = new MeshLambertMaterial( { map: this.keep( canvasTexture( 256, 384, ( g, w, h ) => {

			g.fillStyle = home.colors.primary;
			g.fillRect( 0, 0, w, h );
			g.fillStyle = luminance( home.colors.primary ) > 0.35 ? '#152024' : home.colors.secondary;
			g.textAlign = 'center';
			g.font = `900 110px ${ DISPLAY }`;
			g.fillText( home.abbr, w / 2, h * 0.42 );
			g.font = `700 40px ${ DISPLAY }`;
			g.fillText( 'CHAMPIONS', w / 2, h * 0.66 );

		} ) ), side: DoubleSide } );
		for ( let i = 0; i < 6; i ++ ) {

			const q = new Mesh( new PlaneGeometry( 1.7, 2.6 ), cloth );
			q.position.set( - 15 + i * 6, rig - 0.8, - 17 );
			group.add( q );

		}

		group.add( new HemisphereLight( 0xcfdcea, 0x6b4a30, big ? 0.55 : 0.75 ) );
		this.key = this.light( 0xfff6e8, 3.1, 3.5, 22, 7, true );
		this.light( 0xdfeaff, 1.0, - 6, 16, - 12, this.stage.qualityName === 'high' );
		this.light( 0xffffff, 0.45, 0, 8, 20, false );
		const panels = [];
		for ( const z of [ - 9, 9 ] ) for ( let i = 0; i < 9; i ++ ) panels.push( [ - 16 + i * 4, 13, z, 1.6, 1.2 ] );
		this.bake( { sky: '#0c1215', wall: '#1b2529', floor: '#4a3526', panels, intensity: 0.85, panelPower: 26, panelColor: spec.gold ? '#ffeccb' : '#f6f9ff' } );
		this.drawAds( 0 );

	}

	drawAds( step ) {

		const g = this.adCanvas.getContext( '2d' ), w = 2048, h = 128;
		const themes = [[ '#e0522c', '#fff4e2' ], [ '#0f4a54', '#ffd28a' ], [ '#efe6d2', '#1a2a2e' ], [ this.home.colors.primary, this.home.colors.secondary ]];
		const [ bg, ink ] = themes[ step % themes.length ];
		g.fillStyle = bg;
		g.fillRect( 0, 0, w, h );
		g.fillStyle = ink;
		g.textAlign = 'center';
		g.textBaseline = 'middle';
		g.font = `900 104px ${ DISPLAY }`;
		const text = step % 4 === 3 ? this.home.name.toUpperCase() : SPONSORS[ step % SPONSORS.length ];
		g.fillText( text, w * 0.27, h * 0.54 );
		g.fillText( text, w * 0.77, h * 0.54 );
		this.ads.needsUpdate = true;

		const r = this.ribbon.image.getContext( '2d' );
		r.fillStyle = shade( this.home.colors.primary, 0.55 );
		r.fillRect( 0, 0, 2048, 64 );
		r.fillStyle = this.excitement > 0.6 ? '#ffd98a' : '#f7ecd6';
		r.font = `900 50px ${ DISPLAY }`;
		r.textAlign = 'center';
		r.textBaseline = 'middle';
		const loud = this.excitement > 0.6 ? 'MAKE NOISE' : text;
		for ( let i = 0; i < 3; i ++ ) r.fillText( loud, 341 + i * 683, 35 );
		this.ribbon.needsUpdate = true;

	}

	// ------------------------------------------------------------ runtime

	/** Raises crowd excitement; it settles back by itself. */
	cheer( amount ) {

		this.excitement = Math.max( this.excitement, clamp01( amount ) );

	}

	update( dt ) {

		this.time += dt;
		this.excitement += ( this.baseline - this.excitement ) * ( 1 - Math.exp( - dt * 0.55 ) );
		for ( const c of this.crowds ) c.update( this.time, this.excitement );

		if ( this.ads ) {

			const step = Math.floor( this.time / 6 );

			if ( step !== this.adStep || this.excitement > 0.6 !== this.adLoud ) {

				this.adStep = step;
				this.adLoud = this.excitement > 0.6;
				this.drawAds( step );

			}

		}

		if ( this.alarm > 0 ) {

			this.alarm -= dt;
			for ( const h of this.hoops ) h.setAlarm( this.alarm > 0 );

		}

	}

	buzzer() {

		this.alarm = 2;

	}

	dispose() {

		this.floor.dispose();
		for ( const c of this.crowds ) c.dispose();
		for ( const h of this.hoops ) if ( h.digits ) h.digits.dispose();
		for ( const d of this.disposables ) d.dispose();
		this.scoreboard.dispose();

		this.group.traverse( o => {

			if ( o.geometry ) o.geometry.dispose();
			if ( o.shadow && o.shadow.map ) o.shadow.dispose();
			if ( o.material ) for ( const m of Array.isArray( o.material ) ? o.material : [ o.material ] ) m.dispose();

		} );

		this.group.removeFromParent();
		this.stage.scene.fog = null;
		this.stage.scene.background = null;

	}

}

