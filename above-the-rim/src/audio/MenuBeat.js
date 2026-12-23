import { Random } from '../core/math.js';

const BPM = 84;
const CHORDS = [[ 45, 60, 64, 67, 71 ], [ 41, 60, 64, 67, 69 ], [ 38, 57, 60, 65, 69 ], [ 43, 59, 62, 65, 69 ]]; // Am9, Fmaj9, Dm9, G9

const freq = m => 440 * Math.pow( 2, ( m - 69 ) / 12 );

/** Small generative groove for the menus: drums, bass, soft keys and a wandering lead. */
export class MenuBeat {

	constructor( context, output ) {

		this.context = context;
		this.output = context.createGain();
		this.output.gain.value = 0;
		this.tone = context.createBiquadFilter();
		this.tone.type = 'lowpass';
		this.tone.frequency.value = 5200;
		this.output.connect( this.tone ).connect( output );
		this.timer = null;
		this.step = 0;
		this.next = 0;
		this.rng = new Random( 77 );
		const n = context.sampleRate, noise = context.createBuffer( 1, n, n ), d = noise.getChannelData( 0 );
		for ( let i = 0; i < n; i ++ ) d[ i ] = this.rng.range( - 1, 1 );
		this.noise = noise;

	}

	start() {

		if ( this.timer ) return;
		this.next = this.context.currentTime + 0.1;
		this.step = 0;
		this.output.gain.cancelScheduledValues( 0 );
		this.output.gain.setTargetAtTime( 1, this.context.currentTime, 0.8 );
		this.timer = setInterval( () => this.schedule(), 60 );

	}

	stop() {

		if ( ! this.timer ) return;
		clearInterval( this.timer );
		this.timer = null;
		this.output.gain.cancelScheduledValues( 0 );
		this.output.gain.setTargetAtTime( 0, this.context.currentTime, 0.35 );

	}

	schedule() {

		const sixteenth = 60 / BPM / 4;
		// A background tab can pause the timer; skip ahead instead of catching up.
		if ( this.next < this.context.currentTime - 0.3 ) this.next = this.context.currentTime + 0.05;

		while ( this.next < this.context.currentTime + 0.25 ) {

			const swing = this.step % 2 ? sixteenth * 0.16 : 0;
			this.play( this.step, this.next + swing );
			this.next += sixteenth;
			this.step ++;

		}

	}

	play( step, t ) {

		const s = step % 16, bar = Math.floor( step / 16 ), chord = CHORDS[ bar % 4 ], rng = this.rng;
		if ( s === 0 || s === 7 || s === 10 && bar % 2 ) this.kick( t );
		if ( s === 4 || s === 12 ) this.hit( t, 1900, 0.9, 0.16, 0.24 );
		if ( s % 2 === 0 || rng.chance( 0.18 ) ) this.hit( t, 8200, 1.2, s % 4 === 2 ? 0.07 : 0.03, 0.05 + ( s % 4 === 2 ? 0.05 : 0 ) );
		if ( s === 0 || s === 3 || s === 10 || s === 14 && rng.chance( 0.6 ) ) this.note( t, freq( chord[ 0 ] - ( s === 14 ? 2 : 0 ) ), 0.3, 0.34, 'triangle' );
		if ( s === 2 || s === 8 || s === 11 && bar % 2 ) for ( const m of chord.slice( 1 ) ) this.note( t + rng.range( 0, 0.012 ), freq( m ), 0.7, 0.045, 'sine', true );
		if ( bar % 4 > 1 && s % 3 === 0 && rng.chance( 0.4 ) ) this.note( t, freq( rng.pick( [ 69, 72, 74, 76, 79, 81 ] ) ), 0.35, 0.05, 'triangle', true );

	}

	envelope( t, peak, seconds ) {

		const g = this.context.createGain();
		g.gain.setValueAtTime( 0.0001, t );
		g.gain.exponentialRampToValueAtTime( peak, t + 0.008 );
		g.gain.exponentialRampToValueAtTime( 0.0001, t + seconds );
		g.connect( this.output );
		return g;

	}

	note( t, f, seconds, peak, type, bell = false ) {

		const o = this.context.createOscillator(), g = this.envelope( t, peak, seconds );
		o.type = type;
		o.frequency.value = f;
		o.connect( g );
		o.start( t );
		o.stop( t + seconds + 0.02 );
		if ( ! bell ) return;
		const o2 = this.context.createOscillator(), g2 = this.envelope( t, peak * 0.35, seconds * 0.4 );
		o2.frequency.value = f * 3.01;
		o2.connect( g2 );
		o2.start( t );
		o2.stop( t + seconds );

	}

	kick( t ) {

		const o = this.context.createOscillator(), g = this.envelope( t, 0.55, 0.26 );
		o.frequency.setValueAtTime( 128, t );
		o.frequency.exponentialRampToValueAtTime( 46, t + 0.11 );
		o.connect( g );
		o.start( t );
		o.stop( t + 0.3 );

	}

	hit( t, f, q, peak, seconds ) {

		const s = this.context.createBufferSource(), b = this.context.createBiquadFilter();
		s.buffer = this.noise;
		b.type = 'bandpass';
		b.frequency.value = f;
		b.Q.value = q;
		s.connect( b ).connect( this.envelope( t, peak, seconds ) );
		s.start( t, this.rng.range( 0, 0.7 ), seconds + 0.02 );

	}

}
