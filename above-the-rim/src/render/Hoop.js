import {
	BoxGeometry, CylinderGeometry, DoubleSide, DynamicDrawUsage, Group, InstancedMesh, LatheGeometry, Matrix4, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial,
	PlaneGeometry, Quaternion, TorusGeometry, Vector2, Vector3
} from 'three';
import { BALL, BOARD, RIM } from '../sim/constants.js';
import { canvasTexture } from './textures.js';

const STRANDS = 12, ROWS = 7;
const _m = new Matrix4(), _q = new Quaternion(), _p = new Vector3(), _s = new Vector3(), _d = new Vector3(), _up = new Vector3( 0, 1, 0 );

/** Cloth simulation of the net. It only reacts to the ball; the physics of the shot ignores it. */
export class Net {

	constructor( material ) {

		this.count = STRANDS * ROWS;
		this.pos = new Float32Array( this.count * 3 );
		this.old = new Float32Array( this.count * 3 );
		this.rest = new Float32Array( this.count * 3 );
		this.links = [];
		this.energy = 1;

		for ( let r = 0; r < ROWS; r ++ ) {

			const k = r / ( ROWS - 1 );
			const radius = RIM.radius * ( 1 - 0.5 * Math.pow( k, 0.75 ) ) + ( r === ROWS - 1 ? 0.012 : 0 );

			for ( let i = 0; i < STRANDS; i ++ ) {

				const a = ( i + ( r % 2 ) * 0.5 ) / STRANDS * Math.PI * 2;
				const o = ( r * STRANDS + i ) * 3;
				this.rest[ o ] = Math.cos( a ) * radius;
				this.rest[ o + 1 ] = - 0.018 - k * RIM.netDepth;
				this.rest[ o + 2 ] = Math.sin( a ) * radius;

				if ( r > 0 ) {

					const prev = ( r - 1 ) * STRANDS;
					const j = r % 2 ? ( i + 1 ) % STRANDS : ( i + STRANDS - 1 ) % STRANDS;
					this.link( r * STRANDS + i, prev + i, true );
					this.link( r * STRANDS + i, prev + j, true );

				}

			}

		}

		// The hem is tied off so the bottom keeps its shape.
		for ( let i = 0; i < STRANDS; i ++ ) this.link( ( ROWS - 1 ) * STRANDS + i, ( ROWS - 1 ) * STRANDS + ( i + 1 ) % STRANDS, false );

		this.pos.set( this.rest );
		this.old.set( this.rest );

		const drawn = this.links;
		for ( const l of drawn ) l.length = this.distance( l.a, l.b, this.rest );
		const cord = new CylinderGeometry( 1, 1, 1, 5, 1, true );
		this.mesh = new InstancedMesh( cord, material, drawn.length );
		this.mesh.instanceMatrix.setUsage( DynamicDrawUsage );
		this.mesh.frustumCulled = false;
		this.mesh.castShadow = true;
		this.write();

	}

	link( a, b, soft ) {

		this.links.push( { a, b, soft, length: 0 } );

	}

	distance( a, b, from ) {

		a *= 3;
		b *= 3;
		return Math.hypot( from[ a ] - from[ b ], from[ a + 1 ] - from[ b + 1 ], from[ a + 2 ] - from[ b + 2 ] );

	}

	/** Advances the cloth. `ball` is relative to the ring centre. */
	step( dt, balls ) {

		let near = false;

		for ( const b of balls ) {

			if ( Math.abs( b.x ) < 0.6 && Math.abs( b.z ) < 0.6 && b.y < 0.3 && b.y > - 0.9 ) near = true;

		}

		if ( near ) this.energy = 1;
		if ( this.energy < 0.004 ) return;
		this.energy *= Math.pow( 0.22, dt );

		const { pos, old, rest } = this;
		const steps = 2, h = Math.min( dt, 1 / 30 ) / steps;

		for ( let s = 0; s < steps; s ++ ) {

			const damp = Math.pow( 0.985, h * 240 );

			for ( let i = STRANDS; i < this.count; i ++ ) {

				const o = i * 3;

				for ( let k = 0; k < 3; k ++ ) {

					const v = ( pos[ o + k ] - old[ o + k ] ) * damp;
					old[ o + k ] = pos[ o + k ];
					// Slight memory of the woven shape keeps it from collapsing.
					pos[ o + k ] += v + ( rest[ o + k ] - pos[ o + k ] ) * 42 * h * h + ( k === 1 ? - 5 * h * h : 0 );

				}

			}

			for ( let it = 0; it < 3; it ++ ) {

				for ( const l of this.links ) {

					const a = l.a * 3, b = l.b * 3;
					const dx = pos[ b ] - pos[ a ], dy = pos[ b + 1 ] - pos[ a + 1 ], dz = pos[ b + 2 ] - pos[ a + 2 ];
					const d = Math.hypot( dx, dy, dz ) || 1e-6;
					if ( d < l.length && l.soft ) continue;
					const limit = l.soft ? l.length : l.length * 1.35;
					if ( ! l.soft && d < limit ) continue;
					const k = ( d - limit ) / d;
					const wb = l.b < STRANDS ? 0 : l.a < STRANDS ? 1 : 0.5, wa = l.a < STRANDS ? 0 : 1 - wb;
					pos[ a ] += dx * k * wa;
					pos[ a + 1 ] += dy * k * wa;
					pos[ a + 2 ] += dz * k * wa;
					pos[ b ] -= dx * k * wb;
					pos[ b + 1 ] -= dy * k * wb;
					pos[ b + 2 ] -= dz * k * wb;

				}

				for ( const ball of balls ) {

					if ( Math.abs( ball.x ) > 0.6 || Math.abs( ball.z ) > 0.6 ) continue;

					for ( let i = STRANDS; i < this.count; i ++ ) {

						const o = i * 3;
						const dx = pos[ o ] - ball.x, dy = pos[ o + 1 ] - ball.y, dz = pos[ o + 2 ] - ball.z;
						const d = Math.hypot( dx, dy, dz ) || 1e-6, r = BALL.radius + 0.008;
						if ( d >= r ) continue;
						const push = ( r - d ) / d;
						pos[ o ] += dx * push;
						pos[ o + 1 ] += dy * push * 0.4;
						pos[ o + 2 ] += dz * push;

					}

				}

			}

		}

		this.write();

	}

	/** Snap from a made shot: the hem whips up. */
	splash( strength ) {

		this.energy = 1;

		for ( let i = STRANDS * 3; i < this.count; i ++ ) {

			const o = i * 3, k = Math.floor( i / STRANDS ) / ROWS;
			this.old[ o + 1 ] -= 0.02 * strength * k;
			this.old[ o ] -= this.rest[ o ] * 0.03 * strength * k;
			this.old[ o + 2 ] -= this.rest[ o + 2 ] * 0.03 * strength * k;

		}

	}

	write() {

		const { pos } = this;

		this.links.forEach( ( l, i ) => {

			const a = l.a * 3, b = l.b * 3;
			_d.set( pos[ b ] - pos[ a ], pos[ b + 1 ] - pos[ a + 1 ], pos[ b + 2 ] - pos[ a + 2 ] );
			const d = _d.length() || 1e-6;
			_p.set( ( pos[ a ] + pos[ b ] ) / 2, ( pos[ a + 1 ] + pos[ b + 1 ] ) / 2, ( pos[ a + 2 ] + pos[ b + 2 ] ) / 2 );
			_q.setFromUnitVectors( _up, _d.divideScalar( d ) );
			_s.set( 0.0042, d * 1.04, 0.0042 );
			_m.compose( _p, _q, _s );
			this.mesh.setMatrixAt( i, _m );

		} );

		this.mesh.instanceMatrix.needsUpdate = true;

	}

}

function boardTexture( accent, style ) {

	return canvasTexture( 1024, 598, ( g, w, h ) => {

		if ( style === 'street' ) {

			g.fillStyle = '#d9d4c8';
			g.fillRect( 0, 0, w, h );
			for ( let i = 0; i < 900; i ++ ) {

				g.fillStyle = `rgba(${ 90 + Math.random() * 60 },${ 80 + Math.random() * 40 },70,${ Math.random() * 0.09 })`;
				g.fillRect( Math.random() * w, Math.random() * h, 2 + Math.random() * 30, 1 + Math.random() * 3 );

			}

		} else {

			g.clearRect( 0, 0, w, h );
			g.fillStyle = 'rgba(214,232,238,0.10)';
			g.fillRect( 0, 0, w, h );

		}

		const line = style === 'street' ? accent : '#f6f8f8';
		const px = w / 1.8;
		g.strokeStyle = line;
		g.lineWidth = 0.05 * px;
		g.strokeRect( g.lineWidth / 2, g.lineWidth / 2, w - g.lineWidth, h - g.lineWidth );
		// Aiming square: 0.59 x 0.45 m, base level with the ring.
		const base = h - ( RIM.y + 0.1 - BOARD.bottom ) * px;
		g.strokeRect( w / 2 - 0.295 * px, base - 0.45 * px, 0.59 * px, 0.45 * px );

	} );

}

/** Ring, board, support and net for one end. */
export class Hoop {

	constructor( scene, side, { style = 'arena', accent = '#e5532d', pad = '#16343c' } = {} ) {

		this.side = side;
		this.style = style;
		this.group = new Group();
		this.shake = 0;
		this.shakeVel = 0;
		this.hang = 0;
		this.balls = [];
		const add = ( geometry, material, x, y, z, parent = this.group ) => {

			const m = new Mesh( geometry, material );
			m.position.set( x, y, z );
			m.castShadow = true;
			m.receiveShadow = true;
			parent.add( m );
			return m;

		};

		const steel = new MeshStandardMaterial( { color: style === 'street' ? 0x59616a : 0x23282d, metalness: 0.75, roughness: 0.42 } );
		const orange = new MeshStandardMaterial( { color: 0xe2471b, metalness: 0.35, roughness: 0.38 } );
		const padding = new MeshStandardMaterial( { color: pad, roughness: 0.62 } );
		const cord = new MeshStandardMaterial( { color: 0xf4f3ee, roughness: 0.85 } );

		// The moving part: board and ring flex together.
		this.flex = new Group();
		this.flex.position.set( BOARD.x + 0.1, BOARD.bottom, 0 );
		this.group.add( this.flex );
		const fx = v => v - this.flex.position.x, fy = v => v - this.flex.position.y;

		const texture = boardTexture( accent, style );
		const glass = style === 'street'
			? new MeshStandardMaterial( { map: texture, roughness: 0.6 } )
			: new MeshPhysicalMaterial( { map: texture, transparent: true, roughness: 0.05, metalness: 0, side: DoubleSide, envMapIntensity: 1.6, depthWrite: false } );
		const width = BOARD.halfWidth * 2, height = BOARD.top - BOARD.bottom, mid = ( BOARD.top + BOARD.bottom ) / 2;
		const face = add( new PlaneGeometry( width, height ).rotateY( - Math.PI / 2 ), glass, fx( BOARD.x ), fy( mid ), 0, this.flex );
		face.castShadow = style === 'street';
		if ( style === 'street' ) add( new BoxGeometry( 0.04, height, width ), steel, fx( BOARD.x + 0.025 ), fy( mid ), 0, this.flex );

		// Frame and pad along the bottom edge
		const frame = style === 'street' ? steel : new MeshStandardMaterial( { color: 0xcfd6d8, metalness: 0.7, roughness: 0.35 } );
		add( new BoxGeometry( 0.045, 0.045, width + 0.05 ), frame, fx( BOARD.x + 0.03 ), fy( BOARD.top + 0.01 ), 0, this.flex );
		for ( const s of [ - 1, 1 ] ) add( new BoxGeometry( 0.045, height + 0.05, 0.045 ), frame, fx( BOARD.x + 0.03 ), fy( mid ), s * ( BOARD.halfWidth + 0.01 ), this.flex );
		if ( style !== 'street' ) {

			add( new BoxGeometry( 0.075, 0.075, width + 0.08 ), padding, fx( BOARD.x + 0.025 ), fy( BOARD.bottom - 0.005 ), 0, this.flex );
			for ( const s of [ - 1, 1 ] ) add( new BoxGeometry( 0.075, 0.36, 0.075 ), padding, fx( BOARD.x + 0.025 ), fy( BOARD.bottom + 0.16 ), s * ( BOARD.halfWidth + 0.01 ), this.flex );

		}

		// Ring, bracket and net hooks
		const ring = add( new TorusGeometry( RIM.radius, RIM.tube, 12, 56 ).rotateX( Math.PI / 2 ), orange, fx( 12.425 ), fy( RIM.y ), 0, this.flex );
		ring.receiveShadow = false;
		add( new BoxGeometry( 0.15, 0.02, 0.2 ), orange, fx( BOARD.x - 0.07 ), fy( RIM.y + 0.002 ), 0, this.flex );
		add( new BoxGeometry( 0.02, 0.16, 0.2 ), orange, fx( BOARD.x - 0.008 ), fy( RIM.y - 0.06 ), 0, this.flex );
		add( new BoxGeometry( 0.12, 0.09, 0.05 ), orange, fx( BOARD.x - 0.05 ), fy( RIM.y - 0.05 ), 0, this.flex );

		this.net = new Net( cord );
		this.net.mesh.position.set( fx( 12.425 ), fy( RIM.y ), 0 );
		this.flex.add( this.net.mesh );

		if ( style === 'street' ) {

			const pole = add( new CylinderGeometry( 0.085, 0.1, 3.5, 20 ), steel, 14.55, 1.75, 0 );
			pole.castShadow = true;
			const arm = add( new CylinderGeometry( 0.055, 0.055, 1.75, 12 ), steel, 13.73, 3.42, 0 );
			arm.rotation.z = Math.PI / 2 - 0.12;
			const brace = add( new CylinderGeometry( 0.035, 0.035, 1.72, 10 ), steel, 13.72, 2.95, 0 );
			brace.rotation.z = Math.PI / 2 - 0.55;

		} else if ( style === 'wall' ) {

			for ( const s of [ - 1, 1 ] ) {

				const bar = add( new BoxGeometry( 3.4, 0.07, 0.07 ), steel, 14.55, 3.75, s * 0.5 );
				bar.castShadow = false;
				const stay = add( new BoxGeometry( 3.7, 0.05, 0.05 ), steel, 14.55, 4.45, s * 0.5 );
				stay.rotation.z = 0.4;
				stay.castShadow = false;

			}

			add( new BoxGeometry( 0.08, 0.9, 1.1 ), steel, 12.93, 3.5, 0 );

		} else {

			// Rolling arena unit: padded base, inclined mast and twin arms.
			add( new BoxGeometry( 1.9, 0.42, 1.15 ), padding, 16.15, 0.21, 0 );
			const front = add( new BoxGeometry( 0.42, 1.9, 1.05 ), padding, 15.3, 0.98, 0 );
			front.rotation.z = 0.14;
			const mast = add( new BoxGeometry( 0.22, 3.0, 0.32 ), steel, 14.75, 2.35, 0 );
			mast.rotation.z = 0.5;
			for ( const s of [ - 1, 1 ] ) {

				const arm = add( new BoxGeometry( 1.65, 0.09, 0.07 ), steel, 13.62, 3.5, s * 0.16 );
				arm.rotation.z = - 0.06;
				const stay = add( new BoxGeometry( 2.5, 0.06, 0.05 ), steel, 14.55, 1.95, s * 0.2 );
				stay.rotation.z = - 0.92;
				stay.castShadow = false;

			}

			add( new BoxGeometry( 0.1, 0.55, 0.62 ), steel, 12.93, 3.36, 0 );
			// Shot clock housing above the board
			add( new BoxGeometry( 0.12, 0.42, 0.62 ), new MeshStandardMaterial( { color: 0x0b0f11, roughness: 0.5 } ), 12.96, 4.34, 0 );

		}

		this.digits = null;
		this.digitsText = '';

		if ( style === 'arena' ) {

			this.digits = canvasTexture( 192, 128, () => {} );
			for ( const s of [ - 1, 1 ] ) {

				const face = add( new PlaneGeometry( 0.56, 0.37 ), new MeshBasicMaterial( { map: this.digits } ), 12.96 + s * 0.062, 4.34, 0 );
				face.rotation.y = s * Math.PI / 2;
				face.castShadow = false;

			}

			this.setClock( '' );

		}

		// Glowing edge lights that fire at the buzzer
		this.edge = new MeshStandardMaterial( { color: 0x250805, emissive: 0xff2410, emissiveIntensity: 0, roughness: 0.4 } );
		if ( style === 'arena' ) {

			add( new BoxGeometry( 0.02, 0.018, width - 0.08 ), this.edge, fx( BOARD.x + 0.03 ), fy( BOARD.top - 0.03 ), 0, this.flex );
			for ( const s of [ - 1, 1 ] ) add( new BoxGeometry( 0.02, height - 0.06, 0.018 ), this.edge, fx( BOARD.x + 0.03 ), fy( mid ), s * ( BOARD.halfWidth - 0.03 ), this.flex );

		}

		if ( side < 0 ) this.group.rotation.y = Math.PI;
		scene.add( this.group );

	}

	/** Impulse from the ball or a dunk. */
	kick( strength ) {

		this.shakeVel -= strength;

	}

	step( dt, balls ) {

		const h = Math.min( dt, 1 / 30 );
		this.shakeVel += ( - this.shake * 900 - this.shakeVel * 9 - this.hang * 60 ) * h;
		this.shake += this.shakeVel * h;
		this.hang = Math.max( 0, this.hang - dt * 3 );
		this.flex.rotation.z = this.shake;

		this.balls.length = 0;

		for ( const b of balls ) {

			const x = b.x * this.side - 12.425;
			if ( Math.abs( x ) < 1 && Math.abs( b.z ) < 1 ) this.balls.push( { x, y: b.y - RIM.y, z: b.z * this.side } );

		}

		this.net.step( dt, this.balls );

	}

	/** Shot clock digits on arena units. */
	setClock( text, urgent = false ) {

		if ( ! this.digits || text + urgent === this.digitsText ) return;
		this.digitsText = text + urgent;
		const c = this.digits.image, g = c.getContext( '2d' );
		g.fillStyle = '#05090a';
		g.fillRect( 0, 0, c.width, c.height );
		g.fillStyle = urgent ? '#ff5a4a' : '#ffb347';
		g.font = '900 124px "Big Shoulders Display", "Arial Narrow", sans-serif';
		g.textAlign = 'center';
		g.textBaseline = 'middle';
		g.fillText( text, c.width / 2, c.height / 2 + 8 );
		this.digits.needsUpdate = true;

	}

	setAlarm( on ) {

		this.edge.emissiveIntensity = on ? 5 : 0;

	}

}

/** Ball rack used in the three-point contest. */
export function createRack( metal ) {

	const g = new Group();
	const bar = ( x, y, z, w, h, d ) => {

		const m = new Mesh( new BoxGeometry( w, h, d ), metal );
		m.position.set( x, y, z );
		m.castShadow = true;
		g.add( m );

	};

	bar( 0, 0.82, 0.1, 1.42, 0.025, 0.025 );
	bar( 0, 0.82, - 0.1, 1.42, 0.025, 0.025 );
	bar( 0, 0.3, 0, 1.42, 0.03, 0.03 );
	for ( const s of [ - 1, 1 ] ) {

		bar( s * 0.7, 0.41, 0.1, 0.03, 0.82, 0.03 );
		bar( s * 0.7, 0.41, - 0.1, 0.03, 0.82, 0.03 );
		bar( s * 0.7, 0.015, 0, 0.05, 0.03, 0.5 );

	}

	return g;

}

/** Trophy shown after a title. */
export function createTrophy( material ) {

	const points = [[ 0.0, 0 ], [ 0.17, 0 ], [ 0.17, 0.07 ], [ 0.09, 0.1 ], [ 0.045, 0.2 ], [ 0.05, 0.3 ], [ 0.13, 0.4 ], [ 0.16, 0.52 ], [ 0.15, 0.53 ], [ 0.11, 0.42 ], [ 0, 0.36 ]];
	const cup = new Mesh( new LatheGeometry( points.map( p => new Vector2( ...p ) ), 40 ), material );
	cup.castShadow = true;
	return cup;

}
