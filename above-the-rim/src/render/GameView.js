import { Mesh, MeshStandardMaterial, Quaternion, SphereGeometry, Vector3 } from 'three';
import { clamp, clamp01, lerp } from '../core/math.js';
import { BALL } from '../sim/constants.js';
import { deriveBody } from '../sim/Attributes.js';
import { choosePassTarget } from '../sim/Actions.js';
import { Stage } from './Stage.js';
import { Venue } from './Venue.js';
import { ballTexture } from './textures.js';
import { createRack, createTrophy } from './Hoop.js';
import { AthleteModel, pickKits } from './athlete/AthleteModel.js';
import { Animator } from './athlete/Animator.js';
import { CameraRig } from './CameraRig.js';
import { BallTrail, Confetti, FloorMarker } from './Effects.js';
import { ReplayBuffer, ReplayPlayer } from './Replay.js';

const _spin = new Quaternion(), _axis = new Vector3(), _v = new Vector3();

function ballMaterial( texture, tint ) {

	const m = new MeshStandardMaterial( { map: texture, bumpMap: texture, bumpScale: 1.1, roughness: 0.58, color: tint } );
	return m;

}

class BallView {

	constructor( scene, geometry, material ) {

		this.mesh = new Mesh( geometry, material );
		this.mesh.castShadow = true;
		this.mesh.visible = false;
		this.x = this.y = this.z = 0;
		this.q = this.mesh.quaternion;
		scene.add( this.mesh );

	}

	place( x, y, z ) {

		this.x = x;
		this.y = y;
		this.z = z;
		this.mesh.position.set( x, y, z );
		this.mesh.visible = true;

	}

	roll( wx, wy, wz, dt ) {

		_axis.set( wx, wy, wz );
		const w = _axis.length();
		if ( w < 0.05 ) return;
		_spin.setFromAxisAngle( _axis.divideScalar( w ), w * dt );
		this.q.premultiply( _spin ).normalize();

	}

}

/** Everything on screen that is not HTML. Reads the match, never changes it. */
export class GameView {

	constructor( canvas, quality ) {

		this.stage = new Stage( canvas, quality );
		this.rig = new CameraRig( this.stage.camera );
		this.scene = this.stage.scene;
		this.match = null;
		this.venue = null;
		this.athletes = [];
		this.balls = [];
		this.ballPoint = new Vector3();
		this.world = { match: null, ball: this.ballPoint };
		this.ballGeometry = new SphereGeometry( BALL.radius, 40, 28 );
		this.ballMap = ballTexture( this.stage.quality.texture );
		this.ballSkin = ballMaterial( this.ballMap, 0xffffff );
		this.moneySkin = ballMaterial( this.ballMap, 0x4fd2d0 );
		this.replayBuffer = null;
		this.replay = null;
		this.time = 0;
		this.passTimer = 0;
		this.passTarget = null;
		this.confetti = null;
		this.racks = [];
		this.rackBalls = [];
		this.lastShot = null;
		this.ownMarkers = [];
		this.hoopBalls = [];
		this.cameraState = { user: null, ball: this.ballPoint, side: 1, half: false, freethrow: null, defending: false };
		this.showMarkers = true;
		this.frozen = false;

	}

	/**
	 * Builds the scene for a match.
	 *
	 * @param {Object} match
	 * @param {string} venueId
	 * @param {Object} teams - { home, away } team data for signage.
	 */
	load( match, venueId, { home, away } ) {

		this.unload();
		this.match = match;
		this.world.match = match;
		this.venue = new Venue( this.stage, venueId, home, away );
		const lod = this.stage.quality.lod ? 2 : 1;
		const kits = pickKits( match.teams[ 0 ], match.teams[ 1 ] || match.teams[ 0 ] );
		this.kits = kits;
		const pattern = [ home, away ].map( t => t.pattern !== undefined ? t.pattern : ( t.seed || 0 ) % 5 );
		if ( pattern[ 0 ] === pattern[ 1 ] ) pattern[ 1 ] = ( pattern[ 1 ] + 2 ) % 5;
		this.dress = { lod, pattern, info: [ home, away ] };

		this.athletes = match.players.map( p => {

			const model = this.buildModel( p, lod );
			return { player: p, model, animator: new Animator( p, model.shape ) };

		} );

		for ( let i = 0; i < 9; i ++ ) this.balls.push( new BallView( this.scene, this.ballGeometry, this.ballSkin ) );
		this.userRing = new FloorMarker( this.scene, 0, '#ff6a3c' );
		this.passRing = new FloorMarker( this.scene, 1, '#ffffff' );
		this.trail = new BallTrail( this.scene, this.stage.camera );
		this.replayBuffer = new ReplayBuffer( this.athletes.length );
		this.replay = new ReplayPlayer( this.replayBuffer );
		if ( match.rules.rackPosition ) this.buildRacks( match.rules );
		this.rig.cut();
		this.time = 0;
		this.sample( 1, 1 );

	}

	buildModel( p, lod ) {

		const info = this.dress.info[ p.team ];
		const model = new AthleteModel( p.profile, { nick: info.nick, abbr: info.abbr, name: info.name }, this.kits[ p.team ], { lod, pattern: this.dress.pattern[ p.team ] } );
		this.scene.add( model.mesh );
		return model;

	}

	/** Rebuilds one athlete after their profile changed, for the creator. */
	redress( index, { kit, pattern, lod = this.dress.lod, name } = {} ) {

		const a = this.athletes[ index ], p = a.player;
		if ( kit ) this.kits[ p.team ] = kit;
		if ( pattern !== undefined ) this.dress.pattern[ p.team ] = pattern;
		if ( name ) this.dress.info[ p.team ] = Object.assign( {}, this.dress.info[ p.team ], { nick: name } );
		p.body = deriveBody( p.profile );
		a.model.dispose();
		a.model = this.buildModel( p, lod );
		a.animator = new Animator( p, a.model.shape );

	}

	buildRacks( rules ) {

		const metal = new MeshStandardMaterial( { color: 0x2a3338, metalness: 0.7, roughness: 0.4 } );

		for ( let i = 0; i < 5; i ++ ) {

			const r = rules.rackPosition( i ), rack = createRack( metal );
			rack.position.set( r.x, 0, r.z );
			rack.rotation.y = r.yaw;
			this.scene.add( rack );
			this.racks.push( rack );

			for ( let k = 0; k < 5; k ++ ) {

				const money = k === 0 || i === 4;
				const b = new Mesh( this.ballGeometry, money ? this.moneySkin : this.ballSkin );
				b.castShadow = true;
				b.position.set( ( k - 2 ) * 0.27, 0.92, 0 );
				b.rotation.set( k, k * 2.1, 0 );
				rack.add( b );
				this.rackBalls.push( b );

			}

		}

	}

	unload() {

		for ( const a of this.athletes ) a.model.dispose();
		for ( const b of this.balls ) b.mesh.removeFromParent();
		for ( const r of this.racks ) r.removeFromParent();
		for ( const m of this.ownMarkers ) m.dispose();
		this.athletes = [];
		this.balls = [];
		this.racks = [];
		this.rackBalls = [];
		this.ownMarkers = [];
		if ( this.userRing ) this.userRing.dispose();
		if ( this.passRing ) this.passRing.dispose();
		if ( this.trail ) this.trail.dispose();
		if ( this.confetti ) this.confetti.dispose();
		if ( this.trophy ) this.trophy.removeFromParent();
		if ( this.venue ) this.venue.dispose();
		this.confetti = this.userRing = this.passRing = this.trail = this.trophy = this.venue = this.match = null;
		this.replay = this.replayBuffer = null;

	}

	/** Reacts to a simulation event. Audio and HUD listen separately. */
	handle( e ) {

		const v = this.venue, m = this.match;
		if ( ! v ) return;
		const hoop = side => v.hoops[ side > 0 ? 0 : 1 ];
		const homeEvent = e.team === undefined || e.team === 0;

		switch ( e.type ) {

			case 'net':
				hoop( e.side ).net.splash( e.swish ? 1 : 0.6 );
				break;
			case 'rim':
				hoop( e.side ).kick( Math.min( 0.16, e.speed * 0.016 ) );
				break;
			case 'board':
				hoop( e.side ).kick( - Math.min( 0.1, e.speed * 0.01 ) );
				break;
			case 'rimHang':
				hoop( e.side ).kick( 0.75 );
				hoop( e.side ).hang = 1;
				this.rig.kick( 0.75 );
				this.rig.punch = 1;
				v.cheer( 0.95 );
				break;
			case 'shot':
				this.lastShot = { time: this.time, player: e.player, shot: e.shot, side: e.shot.side };
				if ( e.shot.perfect && e.player.controlled ) this.trail.start();
				if ( e.shot.three && e.shot.distance > 7.5 ) v.cheer( 0.4 );
				break;
			case 'basket':
				this.trail.stop();
				if ( e.contest ) v.cheer( 0.45 );
				else v.cheer( ( homeEvent ? 0.55 : 0.25 ) + ( e.value === 3 ? 0.2 : 0 ) + ( e.shot && e.shot.kind === 'dunk' ? 0.3 : 0 ) );
				break;
			case 'miss':
				this.trail.stop();
				break;
			case 'block':
				v.cheer( 0.75 );
				this.rig.kick( 0.3 );
				break;
			case 'ankles':
				v.cheer( 0.5 + e.severity * 0.4 );
				break;
			case 'steal':
				v.cheer( 0.5 );
				break;
			case 'buzzer':
				v.buzzer();
				break;
			case 'cut':
				this.rig.cut();
				for ( const a of this.athletes ) a.animator.settle();
				break;
			case 'final':
				v.baseline = 0.6;
				v.cheer( 1 );
				if ( ( v.id === 'finals' || v.id === 'arena' ) && m.user && e.winner === m.user.team ) this.celebrate();
				break;

		}

	}

	/** Confetti, and the trophy at half court in a final. */
	celebrate() {

		if ( this.confetti ) return;
		const c = this.match.teams[ 0 ].colors;
		this.confetti = new Confetti( this.scene, [ c.primary, c.secondary, c.accent, '#ffffff', '#ffcf6b' ] );

		if ( this.venue.id === 'finals' ) {

			this.trophy = createTrophy( new MeshStandardMaterial( { color: 0xf2c25b, metalness: 1, roughness: 0.18 } ) );
			this.trophy.scale.setScalar( 1.5 );
			this.trophy.position.set( 0, 0.01, 0 );
			this.scene.add( this.trophy );

		}

	}

	/** Advances poses and effects by one displayed frame. */
	sample( dt, alpha ) {

		const m = this.match, ball = m.ball, b = ball.body;
		this.time += dt;
		let used = 0;
		const main = this.balls[ used ++ ];
		this.ballPoint.set( lerp( ball.px, b.x, alpha ), lerp( ball.py, b.y, alpha ), lerp( ball.pz, b.z, alpha ) );
		if ( Math.hypot( b.x - ball.px, b.z - ball.pz ) > 1.5 ) this.ballPoint.set( b.x, b.y, b.z );
		main.place( this.ballPoint.x, this.ballPoint.y, this.ballPoint.z );
		main.mesh.material = ball.money ? this.moneySkin : this.ballSkin;

		if ( ball.holder ) {

			if ( ball.dribbling ) main.roll( ball.holder.vz * 1.2 + Math.cos( ball.holder.yaw ) * 2, 0, - ball.holder.vx * 1.2 - Math.sin( ball.holder.yaw ) * 2, dt );

		} else main.roll( b.wx, b.wy, b.wz, dt );

		for ( const e of m.extraBalls ) {

			const view = this.balls[ used ++ ];
			if ( ! view ) break;
			view.place( lerp( e.px, e.body.x, alpha ), lerp( e.py, e.body.y, alpha ), lerp( e.pz, e.body.z, alpha ) );
			view.roll( e.body.wx, e.body.wy, e.body.wz, dt );
			view.mesh.material = e.money ? this.moneySkin : this.ballSkin;

		}

		for ( let i = used; i < this.balls.length; i ++ ) this.balls[ i ].mesh.visible = false;

		for ( const a of this.athletes ) {

			a.model.mesh.visible = ! a.player.outOfGame;
			if ( a.player.outOfGame ) continue;
			a.animator.update( dt, alpha, this.world );
			a.model.apply( a.animator.pose );
			a.model.uniforms.uSway.value.copy( a.animator.sway );
			a.model.setSweat( clamp01( 0.15 + a.player.fatigue * 0.8 + ( 1 - a.player.stamina ) * 0.4 ) );

		}

		if ( ! this.frozen ) this.replayBuffer.push( this.time, this.athletes, this.balls.slice( 0, Math.min( used, 3 ) ) );
		if ( this.racks.length ) this.updateRacks();

	}

	updateRacks() {

		const r = this.match.rules;

		for ( let i = 0; i < 25; i ++ ) {

			const rack = Math.floor( i / 5 ), k = i % 5;
			const left = rack < r.rack ? 0 : rack > r.rack ? 5 : Math.max( 0, r.left - 1 );
			this.rackBalls[ i ].visible = k < left;

		}

	}

	/** Moves markers and grounding shadows. */
	decorate( dt ) {

		const m = this.match, u = m.user, floor = this.venue.floor;
		const inReplay = this.replay && this.replay.active;
		let i = 0;

		for ( const a of this.athletes ) {

			if ( ! a.model.mesh.visible ) continue;
			const pose = inReplay ? this.replay.frame.poses[ i ] : a.animator.pose;
			const h = clamp( pose[ 1 ] - a.model.shape.hipY + 0.12, 0, 1 );
			floor.setBlob( i ++, pose[ 0 ], pose[ 2 ], 0.62 + h * 0.4, 0.5 * ( 1 - h * 0.75 ) );
			for ( const f of [ 17, 21 ] ) {

				const y = pose[ f * 7 + 1 ] - a.model.shape.ankle, k = clamp01( 1 - y / 0.25 );
				if ( i < 23 && this.athletes.length <= 6 ) floor.setBlob( i ++, pose[ f * 7 ], pose[ f * 7 + 2 ], 0.2, 0.55 * k );

			}

		}

		const b = this.balls[ 0 ];
		if ( i < 24 ) floor.setBlob( i ++, b.mesh.position.x, b.mesh.position.z, 0.16 + b.mesh.position.y * 0.1, 0.55 * clamp01( 1 - b.mesh.position.y / 2.2 ) );
		for ( ; i < 24; i ++ ) floor.setBlob( i, 0, 0, 1, 0 );

		const ring = this.userRing, show = this.showMarkers && ! inReplay && u && ! u.outOfGame;

		if ( show ) {

			const a = this.athletes[ u.index ].animator.root;
			ring.show( a.x, a.z, a.yaw, 1.15 );
			ring.uniforms.uArc.value = u.stamina;
			ring.color( u.stamina < 0.25 ? '#ffd24a' : '#ff6a3c' );

		} else ring.hide();

		this.passTimer -= dt;

		if ( this.passTimer <= 0 ) {

			this.passTimer = 0.12;
			this.passTarget = show && m.ball.holder === u && m.teams[ u.team ].players.length > 1 && ! u.action ? choosePassTarget( m, u ) : null;

		}

		if ( this.passTarget && show ) {

			const a = this.athletes[ this.passTarget.index ].animator.root;
			this.passRing.show( a.x, a.z, 0, 1.05 );
			this.passRing.uniforms.uTime.value += dt;

		} else this.passRing.hide();

		const marks = m.rules.markers || [];

		while ( this.ownMarkers.length < marks.length ) this.ownMarkers.push( new FloorMarker( this.scene, 2, '#ffb14a' ) );

		this.ownMarkers.forEach( ( mk, k ) => {

			const d = marks[ k ];
			if ( ! d || inReplay ) return mk.hide();
			mk.show( d.x, d.z, 0, d.radius * 2.05 );
			mk.uniforms.uTime.value += dt;
			mk.color( d.tone === 'done' ? '#58d6a0' : '#ffb14a' );

		} );

	}

	/** One displayed frame. `dt` is 0 while paused. */
	update( dt, alpha, realDt = dt ) {

		const m = this.match;
		if ( ! m ) return;
		const replaying = this.replay.active;
		let flow = dt;

		if ( replaying ) {

			flow = this.replay.step( realDt );
			this.replayBuffer.sample( this.replay.time, this.replay.frame );
			this.athletes.forEach( ( a, i ) => {

				a.model.apply( this.replay.frame.poses[ i ] );
				const s = this.replay.frame.sways[ i ];
				a.model.uniforms.uSway.value.set( s.x, s.y, s.z );

			} );
			this.balls.forEach( ( b, i ) => {

				b.mesh.visible = i < this.replay.frame.ballCount;
				if ( ! b.mesh.visible ) return;
				const d = this.replay.frame.balls[ i ];
				b.place( d[ 0 ], d[ 1 ], d[ 2 ] );
				b.q.set( d[ 3 ], d[ 4 ], d[ 5 ], d[ 6 ] );

			} );

		} else if ( dt > 0 ) this.sample( dt, alpha );

		this.hoopBalls.length = 0;
		for ( const b of this.balls ) if ( b.mesh.visible ) this.hoopBalls.push( b );
		if ( flow > 0 ) for ( const h of this.venue.hoops ) h.step( flow, this.hoopBalls );
		this.decorate( flow );
		this.venue.update( realDt );
		this.trail.update( flow, _v.copy( this.balls[ 0 ].mesh.position ) );
		if ( this.confetti ) this.confetti.update( realDt );
		if ( this.trophy ) this.trophy.rotation.y += realDt * 0.6;

		if ( replaying ) this.replay.aim( this.rig, realDt, this.rig.orbitYaw, this.rig.orbitPitch, this.rig.zoom );
		else if ( ! this.cinematic ) {

			const s = this.cameraState, u = m.user;
			s.user = u ? this.athletes[ u.index ].animator.root : null;
			s.half = !! m.config.half;
			const offense = m.offense;
			s.side = m.attackSide( offense );
			s.defending = u ? offense !== u.team : false;
			s.freethrow = m.rules.ft && m.rules.phase === 'freethrow' && m.rules.ft.shooter === u ? s.user : null;
			this.rig.update( realDt, s );

		} else this.cinematic( realDt, this.rig );

	}

	render( dt ) {

		this.stage.render( dt );

	}

	/** Screen position of a world point in CSS pixels, or null when behind the camera. */
	project( x, y, z, out ) {

		_v.set( x, y, z ).project( this.stage.camera );
		if ( _v.z > 1 ) return null;
		out.x = ( _v.x * 0.5 + 0.5 ) * this.stage.width;
		out.y = ( 0.5 - _v.y * 0.5 ) * this.stage.height;
		return out;

	}

	/** Starts an instant replay of the last shot or the last few seconds. */
	startReplay( { auto = true, seconds = 5, camera = 0 } = {} ) {

		const end = this.replayBuffer.end, s = this.lastShot;
		const recent = s && end - s.time < 9;
		const user = this.match.user;
		return this.replay.start( {
			from: auto && recent ? s.time - 1.5 : end - seconds, to: end, moment: recent ? s.time + 0.05 : end,
			subject: recent ? s.player.index : user ? user.index : 0, side: recent ? s.side : Math.sign( this.ballPoint.x ) || 1, camera, auto
		} );

	}

	stopReplay() {

		if ( ! this.replay || ! this.replay.active ) return;
		this.replay.stop();
		this.rig.cut();

	}

	setQuality( name ) {

		const before = this.stage.quality;
		this.stage.setQuality( name );
		return before !== this.stage.quality;

	}

}

