import { clamp, clamp01, dampK, lerp } from '../core/math.js';
import { RECIPES, roomImpulse } from './synth.js';
import { MenuBeat } from './MenuBeat.js';

const ROOMS = {
	cage: { seconds: 0.5, brightness: 0.5, wet: 0.06, bed: 'city', bedGain: 0.5, crowd: 0.35, bounce: 'bounceStreet' },
	academy: { seconds: 1.3, brightness: 0.45, wet: 0.3, crowd: 0.3 },
	school: { seconds: 1.5, brightness: 0.4, wet: 0.3, crowd: 0.6 },
	hall: { seconds: 1.8, brightness: 0.34, wet: 0.25, crowd: 0.8 },
	arena: { seconds: 2.3, brightness: 0.3, wet: 0.24, crowd: 1 },
	finals: { seconds: 2.5, brightness: 0.3, wet: 0.24, crowd: 1.1 }
};

/** Mixer and voices. Stays silent until `unlock` runs inside a user gesture. */
export class AudioEngine {

	constructor() {

		this.context = null;
		this.levels = { master: 0.8, effects: 0.9, crowd: 0.7, music: 0.5 };
		this.buffers = new Map();
		this.room = ROOMS.arena;
		this.venue = 'arena';
		this.listener = { x: 0, z: 14, yaw: Math.PI };
		this.excitement = 0;
		this.loops = {};
		this.last = {};
		this.playing = false; // true during a match
		this.queue = Object.keys( RECIPES );
		this.beat = null;

	}

	unlock() {

		if ( this.context ) {

			if ( this.context.state === 'suspended' ) this.context.resume();
			return;

		}

		const Context = window.AudioContext || window.webkitAudioContext;
		if ( ! Context ) return;
		const c = this.context = new Context();
		const gain = to => {

			const g = c.createGain();
			g.connect( to );
			return g;

		};

		const limiter = c.createDynamicsCompressor();
		limiter.threshold.value = - 10;
		limiter.ratio.value = 6;
		limiter.connect( c.destination );
		this.master = gain( limiter );
		this.effects = gain( this.master );
		this.crowd = gain( this.master );
		this.music = gain( this.master );
		this.reverb = c.createConvolver();
		this.wet = gain( this.master );
		this.reverb.connect( this.wet );
		this.effects.connect( this.reverb );
		this.beat = new MenuBeat( c, this.music );
		this.setLevels( this.levels );
		this.setVenue( this.venue );
		if ( this.wantsMusic ) this.beat.start();
		this.generate();

	}

	/** Builds buffers a few at a time so the page never stalls. */
	generate() {

		const order = [ 'uiMove', 'uiAccept', 'uiBack', 'bounce', 'catch', 'swish', 'rim', 'board', 'squeak', 'whistle' ];
		this.queue.sort( ( a, b ) => ( order.indexOf( a ) + 100 ) % 100 - ( order.indexOf( b ) + 100 ) % 100 );
		const next = () => {

			const name = this.queue.shift();
			if ( ! name ) return;
			this.get( name );
			setTimeout( next, 12 );

		};

		next();

	}

	get( name ) {

		let b = this.buffers.get( name );
		if ( b || ! this.context ) return b;
		const rate = name === 'murmur' || name === 'roar' || name === 'city' || name === 'cheer' || name === 'groan' || name === 'chant' ? 22050 : this.context.sampleRate;
		b = this.toBuffer( RECIPES[ name ]( rate ), rate );
		this.buffers.set( name, b );
		return b;

	}

	toBuffer( data, rate ) {

		const channels = Array.isArray( data ) ? data : [ data ];
		const b = this.context.createBuffer( channels.length, channels[ 0 ].length, rate );
		channels.forEach( ( c, i ) => b.copyToChannel( c, i ) );
		return b;

	}

	setLevels( levels ) {

		Object.assign( this.levels, levels );
		if ( ! this.context ) return;
		const t = this.context.currentTime, l = this.levels;
		this.master.gain.setTargetAtTime( l.master, t, 0.03 );
		this.effects.gain.setTargetAtTime( l.effects, t, 0.03 );
		this.crowd.gain.setTargetAtTime( l.crowd, t, 0.03 );
		this.music.gain.setTargetAtTime( l.music * 0.6, t, 0.03 );

	}

	setVenue( id ) {

		this.venue = id;
		this.room = ROOMS[ id ] || ROOMS.arena;
		if ( ! this.context ) return;
		const rate = this.context.sampleRate;
		this.reverb.buffer = this.toBuffer( roomImpulse( rate, this.room.seconds, this.room.brightness ), rate );
		this.wet.gain.value = this.room.wet;
		if ( this.playing ) this.startAmbience();

	}

	startAmbience() {

		this.playing = true;
		if ( ! this.context ) return;
		this.stopAmbience();
		this.playing = true;
		this.loops.murmur = this.loop( 'murmur', 0.0 );
		this.loops.roar = this.loop( 'roar', 0.0 );
		if ( this.room.bed ) this.loops.bed = this.loop( this.room.bed, this.room.bedGain );

	}

	stopAmbience() {

		this.playing = false;
		for ( const k in this.loops ) {

			const l = this.loops[ k ];
			l.gain.gain.setTargetAtTime( 0, this.context.currentTime, 0.2 );
			l.source.stop( this.context.currentTime + 1 );

		}

		this.loops = {};

	}

	loop( name, level ) {

		const c = this.context, source = c.createBufferSource(), gain = c.createGain();
		source.buffer = this.get( name );
		source.loop = true;
		gain.gain.value = level;
		source.connect( gain ).connect( this.crowd );
		source.start( 0, Math.random() * source.buffer.duration );
		return { source, gain };

	}

	/**
	 * @param {string} name - Recipe name.
	 * @param {Object} [o] - { gain, rate, x, z, y, bus, every }
	 */
	play( name, o = {} ) {

		const c = this.context;
		if ( ! c || c.state !== 'running' ) return;
		const now = c.currentTime;
		if ( o.every && now - ( this.last[ name ] || - 9 ) < o.every ) return;
		this.last[ name ] = now;
		const buffer = this.get( name );
		let level = o.gain === undefined ? 1 : o.gain, pan = 0;

		if ( o.x !== undefined ) {

			const dx = o.x - this.listener.x, dz = o.z - this.listener.z, d = Math.hypot( dx, dz ) || 1;
			const right = - dx * Math.cos( this.listener.yaw ) + dz * Math.sin( this.listener.yaw );
			pan = clamp( right / d * 0.7, - 0.8, 0.8 );
			level *= clamp( 11 / ( 4 + d ), 0.25, 1.4 );

		}

		if ( level < 0.004 ) return;
		const s = c.createBufferSource(), g = c.createGain(), p = c.createStereoPanner ? c.createStereoPanner() : null;
		s.buffer = buffer;
		s.playbackRate.value = ( o.rate || 1 ) * ( o.steady ? 1 : lerp( 0.95, 1.05, Math.random() ) );
		g.gain.value = level;
		s.connect( g );

		if ( p ) {

			p.pan.value = pan;
			g.connect( p ).connect( this[ o.bus || 'effects' ] );

		} else g.connect( this[ o.bus || 'effects' ] );

		s.start( now + ( o.delay || 0 ) );

	}

	setMusic( on ) {

		this.wantsMusic = on;
		if ( ! this.beat ) return;
		if ( on ) this.beat.start();
		else this.beat.stop();

	}

	/** Follows the crowd and the camera. */
	update( dt, { rig, excitement } ) {

		const l = this.listener;
		l.x = rig.pos.x;
		l.z = rig.pos.z;
		l.yaw = rig.yaw;
		this.excitement += ( excitement - this.excitement ) * dampK( excitement > this.excitement ? 6 : 1.4, dt );
		if ( ! this.context || ! this.loops.murmur ) return;
		const t = this.context.currentTime, k = this.room.crowd, e = clamp01( this.excitement );
		this.loops.murmur.gain.gain.setTargetAtTime( k * lerp( 0.26, 0.42, e ), t, 0.1 );
		this.loops.roar.gain.gain.setTargetAtTime( k * ( 0.02 + e * e * 0.75 ), t, 0.1 );

	}

	/** Sound for a simulation event. */
	handle( e, match ) {

		if ( ! this.context ) return;
		const k = this.room.crowd, bounce = this.room.bounce || 'bounce', b = match.ball.body;
		const mine = e.team === undefined || ! match.user || e.team === match.user.team || match.user.team === 0 && e.team === 0;

		switch ( e.type ) {

			case 'dribble':
			case 'bounce':
				this.play( bounce, { gain: clamp( e.speed * 0.11, 0.05, 0.9 ), rate: lerp( 0.92, 1.06, clamp01( e.speed / 8 ) ), x: e.x, z: e.z, every: 0.05 } );
				break;
			case 'squeak':
				if ( this.room !== ROOMS.cage ) this.play( 'squeak', { gain: 0.16 + Math.random() * 0.12, rate: 0.85 + Math.random() * 0.35, x: e.x, z: e.z, every: 0.09 } );
				break;
			case 'land':
				this.play( 'thud', { gain: 0.32, x: e.player.x, z: e.player.z, every: 0.06 } );
				break;
			case 'bump':
			case 'screenHit':
				this.play( 'thud', { gain: e.type === 'bump' ? clamp( e.speed * 0.09, 0.05, 0.4 ) : 0.5, rate: 1.1, x: b.x, z: b.z, every: 0.15 } );
				break;
			case 'catch':
			case 'control':
				if ( e.reason !== 'feed' ) this.play( 'catch', { gain: 0.42, x: b.x, z: b.z, every: 0.08 } );
				break;
			case 'pass':
				this.play( 'catch', { gain: 0.18, rate: 1.3, x: b.x, z: b.z } );
				break;
			case 'rim':
				this.play( 'rim', { gain: clamp( e.speed * 0.11, 0.06, 0.8 ), x: b.x, z: b.z, every: 0.04 } );
				break;
			case 'board':
				this.play( 'board', { gain: clamp( e.speed * 0.12, 0.06, 0.8 ), x: b.x, z: b.z, every: 0.05 } );
				break;
			case 'rimHang':
				this.play( 'rim', { gain: 0.95, rate: 0.72, x: b.x, z: b.z } );
				this.play( 'board', { gain: 0.7, rate: 0.8, x: b.x, z: b.z } );
				break;
			case 'net':
				this.play( 'swish', { gain: e.swish ? 1 : 0.6, rate: e.swish ? 1 : 0.92, x: b.x, z: b.z } );
				break;
			case 'shot':
				if ( e.shot.perfect && e.player.controlled ) this.play( 'perfect', { gain: 0.3, steady: true } );
				break;
			case 'block':
				this.play( 'slap', { gain: 0.95, rate: 0.85, x: b.x, z: b.z } );
				this.play( 'cheer', { gain: 0.7 * k, bus: 'crowd', every: 0.8 } );
				break;
			case 'steal':
			case 'poke':
			case 'deflect':
				this.play( 'slap', { gain: 0.5, x: b.x, z: b.z, every: 0.1 } );
				break;
			case 'ankles':
				this.play( 'squeak', { gain: 0.5, rate: 0.7, x: e.on.x, z: e.on.z } );
				this.play( 'cheer', { gain: 0.5 * k * e.severity, bus: 'crowd', every: 1 } );
				break;
			case 'basket':
				if ( match.config.rules === 'game' ) this.play( mine ? 'cheer' : 'groan', { gain: k * ( mine ? 0.55 : 0.32 ) * ( e.value > 1 ? 1.2 : 0.7 ), bus: 'crowd', every: 0.5 } );
				else this.play( 'cheer', { gain: 0.22 * k, bus: 'crowd', every: 0.5 } );
				break;
			case 'miss':
				if ( e.airball && match.config.rules === 'game' ) this.play( 'groan', { gain: 0.4 * k, bus: 'crowd', every: 1 } );
				break;
			case 'whistle':
				this.play( 'whistle', { gain: 0.4, steady: true, every: 0.4 } );
				break;
			case 'buzzer':
				this.play( 'horn', { gain: e.kind === 'shotclock' ? 0.4 : 0.6, rate: e.kind === 'shotclock' ? 1.3 : 1, steady: true } );
				break;
			case 'tick':
				this.play( 'tick', { gain: 0.32, steady: true, every: 0.3 } );
				break;
			case 'drillPoint':
				this.play( 'uiAccept', { gain: 0.6, steady: true } );
				break;
			case 'periodStart':
				this.play( 'cheer', { gain: 0.35 * k, bus: 'crowd' } );
				break;
			case 'final':
				this.play( match.config.rules !== 'game' ? 'reward' : 'cheer', { gain: 0.8 * k, bus: match.config.rules !== 'game' ? 'effects' : 'crowd' } );
				break;

		}

	}

	/** Rhythmic crowd support during a close finish. */
	chant() {

		for ( let i = 0; i < 3; i ++ ) this.play( 'chant', { gain: 0.5 * this.room.crowd, bus: 'crowd', delay: i * 1.6, steady: true } );

	}

}
