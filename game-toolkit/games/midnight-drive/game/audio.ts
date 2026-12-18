/**
 * Driving audio, all synthesized at runtime (no audio files):
 *  - EngineSynth: Web Audio graph (firing-frequency saw + sub square + harmonic + filtered noise
 *    → soft clip → throttle-dependent low-pass) driven by RPM, throttle and gear shifts.
 *  - CarAudio: player engine + tire screech + wind + nitro hiss, plus distance-attenuated engines
 *    for AI racers.
 *  - synthwaveLoop(): procedural soundtrack loop (kick, snare, hats, bass arpeggio, pad, lead).
 *  - SFX definitions for the toolkit AudioManager (crashes, horn, checkpoint, countdown, cash).
 * Runs on Howler's AudioContext so the toolkit's master volume / unlock handling applies.
 */
import { Howler } from 'howler';
import { encodeWav, synthDataURI, toDataURI, type SoundDefinition } from '@gtk/audio';
import type { Vehicle } from '../vehicles/Vehicle.ts';

function noiseBuffer( ctx: AudioContext, seconds = 2 ): AudioBuffer {

	const buf = ctx.createBuffer( 1, ctx.sampleRate * seconds, ctx.sampleRate );
	const d = buf.getChannelData( 0 );
	let s = 12345;
	for ( let i = 0; i < d.length; i ++ ) {

		s = ( s * 1103515245 + 12345 ) & 0x7fffffff;
		d[ i ] = ( s / 0x7fffffff ) * 2 - 1;

	}

	return buf;

}

function softClip( amount: number ): Float32Array<ArrayBuffer> {

	const n = 1024, curve = new Float32Array( n );
	for ( let i = 0; i < n; i ++ ) {

		const x = ( i / ( n - 1 ) ) * 2 - 1;
		curve[ i ] = Math.tanh( x * amount ) / Math.tanh( amount );

	}

	return curve;

}

export class EngineSynth {

	readonly out: GainNode;
	private ctx: AudioContext;
	private o1: OscillatorNode;
	private o2: OscillatorNode;
	private o3: OscillatorNode;
	declare private g1: GainNode;
	declare private g2: GainNode;
	private g3: GainNode;
	private noiseBand: BiquadFilterNode;
	private noiseGain: GainNode;
	private filter: BiquadFilterNode;
	private cylinders: number;
	private growl: number;
	private dip = 0;

	constructor( ctx: AudioContext, dest: AudioNode, cylinders: number, growl: number, noise: AudioBuffer, simple = false ) {

		this.ctx = ctx;
		this.cylinders = cylinders;
		this.growl = growl;
		const mix = ctx.createGain();
		const shaper = ctx.createWaveShaper();
		shaper.curve = softClip( 1.5 + growl * 2.5 );
		this.filter = ctx.createBiquadFilter();
		this.filter.type = 'lowpass';
		this.filter.Q.value = 2 + growl * 3;
		this.out = ctx.createGain();
		this.out.gain.value = 0;
		mix.connect( shaper ).connect( this.filter ).connect( this.out ).connect( dest );
		const osc = ( type: OscillatorType, g: number ) => {

			const o = ctx.createOscillator();
			o.type = type;
			const gain = ctx.createGain();
			gain.gain.value = g;
			o.connect( gain ).connect( mix );
			o.start();
			return [ o, gain ] as const;

		};

		[ this.o1, this.g1 ] = osc( 'sawtooth', 0.32 );
		[ this.o2, this.g2 ] = osc( 'square', simple ? 0 : 0.14 + growl * 0.16 );
		[ this.o3, this.g3 ] = osc( 'sawtooth', simple ? 0 : 0.07 );
		this.o2.detune.value = - 8;
		this.o3.detune.value = 6;
		const src = ctx.createBufferSource();
		src.buffer = noise;
		src.loop = true;
		this.noiseBand = ctx.createBiquadFilter();
		this.noiseBand.type = 'bandpass';
		this.noiseBand.Q.value = 3;
		this.noiseGain = ctx.createGain();
		this.noiseGain.gain.value = simple ? 0 : 0.12;
		src.connect( this.noiseBand ).connect( this.noiseGain ).connect( mix );
		src.start( 0, Math.random() );

	}

	shift(): void {

		this.dip = 0.14;

	}

	update( dt: number, rpm: number, throttle: number, volume: number ): void {

		const t = this.ctx.currentTime;
		this.dip = Math.max( 0, this.dip - dt );
		const f = Math.max( 20, rpm / 60 * this.cylinders / 2 );
		const k = 0.035;
		this.o1.frequency.setTargetAtTime( f, t, k );
		this.o2.frequency.setTargetAtTime( f * 0.5, t, k );
		this.o3.frequency.setTargetAtTime( f * 2, t, k );
		this.noiseBand.frequency.setTargetAtTime( f * 3, t, k );
		const thr = this.dip > 0 ? 0.1 : throttle;
		this.filter.frequency.setTargetAtTime( 350 + f * ( 2.5 + thr * 5 ) + this.growl * 300, t, 0.05 );
		this.g3.gain.setTargetAtTime( 0.04 + thr * 0.08, t, 0.05 );
		this.out.gain.setTargetAtTime( volume * ( 0.32 + thr * 0.4 ) * ( 0.8 + Math.min( 0.4, rpm / 20000 ) ), t, 0.06 );

	}

	stop(): void {

		this.out.gain.setTargetAtTime( 0, this.ctx.currentTime, 0.05 );
		const t = this.ctx.currentTime + 0.4;
		for ( const o of [ this.o1, this.o2, this.o3 ] ) o.stop( t );

	}

}

/** Player car audio + AI engines. Create after the audio context is unlocked (first click/tap). */
export class CarAudio {

	readonly ctx: AudioContext;
	readonly bus: GainNode;
	private noise: AudioBuffer;
	private engine: EngineSynth | null = null;
	private screech: GainNode;
	private screechFilter: BiquadFilterNode;
	private wind: GainNode;
	private nitro: GainNode;
	private ai = new Map<Vehicle, EngineSynth>();
	volume = 0.9;
	muted = false;

	constructor() {

		const ctx = Howler.ctx as AudioContext;
		this.ctx = ctx;
		this.bus = ctx.createGain();
		this.bus.connect( ( Howler as unknown as { masterGain: GainNode } ).masterGain ?? ctx.destination );
		this.noise = noiseBuffer( ctx );
		const loop = ( filterType: BiquadFilterType, freq: number, q: number ) => {

			const src = ctx.createBufferSource();
			src.buffer = this.noise;
			src.loop = true;
			const f = ctx.createBiquadFilter();
			f.type = filterType;
			f.frequency.value = freq;
			f.Q.value = q;
			const g = ctx.createGain();
			g.gain.value = 0;
			src.connect( f ).connect( g ).connect( this.bus );
			src.start( 0, Math.random() );
			return [ g, f ] as const;

		};

		[ this.screech, this.screechFilter ] = loop( 'bandpass', 2300, 7 );
		[ this.wind ] = loop( 'lowpass', 520, 0.7 );
		[ this.nitro ] = loop( 'highpass', 2800, 0.8 );

	}

	setVehicle( v: Vehicle ): void {

		this.engine?.stop();
		this.engine = new EngineSynth( this.ctx, this.bus, v.spec.engine.cylinders, v.spec.engine.growl, this.noise );
		v.events.on( 'shift', () => this.engine?.shift() );

	}

	addRacer( v: Vehicle ): void {

		this.ai.set( v, new EngineSynth( this.ctx, this.bus, v.spec.engine.cylinders, v.spec.engine.growl, this.noise, true ) );

	}

	clearRacers(): void {

		for ( const e of this.ai.values() ) e.stop();
		this.ai.clear();

	}

	update( dt: number, player: Vehicle | null, listener: { x: number; y: number; z: number }, paused: boolean ): void {

		const t = this.ctx.currentTime;
		const vol = this.muted || paused ? 0 : this.volume;
		this.bus.gain.setTargetAtTime( vol, t, 0.08 );
		if ( ! player || paused ) return;
		const ctl = player.controls;
		this.engine?.update( dt, player.rpm, player.inputEnabled ? ctl.throttle : 0, 1 );
		const slip = Math.max( ...player.wheelSlip.map( ( s, i ) => player.wheelContact[ i ] ? s : 0 ) );
		const sp = Math.abs( player.speed );
		this.screech.gain.setTargetAtTime( sp > 3 ? Math.min( 0.32, slip * 0.38 ) : 0, t, 0.05 );
		this.screechFilter.frequency.setTargetAtTime( 1900 + slip * 900 + Math.sin( t * 7 ) * 120, t, 0.05 );
		this.wind.gain.setTargetAtTime( Math.min( 0.32, ( sp / 75 ) ** 2 * 0.32 ), t, 0.1 );
		this.nitro.gain.setTargetAtTime( player.nitroActive ? 0.16 : 0, t, 0.06 );
		for ( const [ v, e ] of this.ai ) {

			const p = v.position;
			const d = Math.hypot( p.x - listener.x, p.y - listener.y, p.z - listener.z );
			e.update( dt, v.rpm, v.controls.throttle, Math.min( 0.6, 6 / Math.max( 6, d ) ) * 0.8 );

		}

	}

	dispose(): void {

		this.engine?.stop();
		this.clearRacers();
		this.bus.disconnect();

	}

}

// ------------------------------------------------------------------ music

/** Procedural synthwave loop (8 bars, 100 BPM, A minor) as a WAV data URI. */
export function synthwaveLoop( seed = 1, bpm = 100 ): string {

	const sr = 22050;
	const beat = 60 / bpm;
	const bars = 8;
	const n = Math.floor( sr * beat * 4 * bars );
	const out = new Float32Array( n );
	const midi = ( m: number ) => 440 * Math.pow( 2, ( m - 69 ) / 12 );
	// Am F C G (roots as midi), each chord 2 bars
	const prog = [ [ 57, 60, 64 ], [ 53, 57, 60 ], [ 48, 52, 55 ], [ 55, 59, 62 ] ];
	let r = seed * 9301 + 49297;
	const rand = () => ( r = ( r * 9301 + 49297 ) % 233280 ) / 233280;
	const hatNoise = new Float32Array( 2048 ).map( () => rand() * 2 - 1 );
	let bassPhase = 0, lp = 0;
	const padPh = [ 0, 0, 0, 0, 0, 0 ];
	let leadPh = 0;
	const leadNotes = [ 76, 74, 72, 69, 72, 74, 76, 79 ];
	for ( let i = 0; i < n; i ++ ) {

		const t = i / sr;
		const b = t / beat; // beats
		const bar = Math.floor( b / 4 );
		const chord = prog[ Math.floor( bar / 2 ) % prog.length ];
		const inBeat = b % 1;
		let s = 0;
		// kick (every beat)
		const kt = inBeat * beat;
		s += Math.sin( 2 * Math.PI * ( 50 * kt + 90 * ( 1 - Math.exp( - kt * 30 ) ) / 30 ) ) * Math.exp( - kt * 9 ) * 0.55;
		// snare on 2 and 4
		const beatIdx = Math.floor( b ) % 4;
		if ( beatIdx === 1 || beatIdx === 3 ) s += hatNoise[ i % 2048 ] * Math.exp( - kt * 18 ) * 0.22 + Math.sin( 2 * Math.PI * 190 * kt ) * Math.exp( - kt * 25 ) * 0.12;
		// hats on 8ths
		const et = ( b * 2 ) % 1 * beat / 2;
		s += hatNoise[ ( i * 7 ) % 2048 ] * Math.exp( - et * 60 ) * 0.07;
		// bass: 16th arpeggio root/octave/fifth, low-passed saw
		const step = Math.floor( b * 4 ) % 4;
		const bassNote = chord[ 0 ] - 24 + [ 0, 12, 7, 12 ][ step ];
		bassPhase += midi( bassNote ) / sr;
		const saw = ( bassPhase % 1 ) * 2 - 1;
		const st = ( b * 4 ) % 1;
		lp += ( saw - lp ) * ( 0.08 + 0.25 * Math.exp( - st * 6 ) );
		s += lp * 0.32 * ( 0.6 + 0.4 * Math.exp( - st * 4 ) );
		// pad: detuned saws of the chord, slow swell (sidechained by the kick)
		const duck = 1 - Math.exp( - kt * 6 ) * 0.6;
		for ( let k = 0; k < 3; k ++ ) {

			for ( let d = 0; d < 2; d ++ ) {

				const j = k * 2 + d;
				padPh[ j ] += midi( chord[ k ] ) * ( d ? 1.004 : 0.996 ) / sr;
				s += ( ( padPh[ j ] % 1 ) * 2 - 1 ) * 0.035 * duck;

			}

		}

		// lead arpeggio in the second half
		if ( bar >= 4 ) {

			const ln = leadNotes[ Math.floor( b * 2 ) % leadNotes.length ];
			leadPh += midi( ln ) / sr;
			const lt = ( b * 2 ) % 1;
			s += ( ( leadPh % 1 ) < 0.5 ? 1 : - 1 ) * 0.05 * Math.exp( - lt * 3 ) * duck;

		}

		out[ i ] = Math.tanh( s * 1.1 ) * 0.8;

	}

	return toDataURI( encodeWav( out, sr ) );

}

// ------------------------------------------------------------------ one-shot sfx

export function sfxDefinitions(): Record<string, SoundDefinition> {

	const d = ( p: Parameters<typeof synthDataURI>[ 0 ], bus: SoundDefinition[ 'bus' ] = 'sfx', extra: Partial<SoundDefinition> = {} ): SoundDefinition => ( { src: synthDataURI( p ), format: [ 'wav' ], bus, ...extra } );
	return {
		crash: d( { wave: 'noise', frequency: 700, frequencyEnd: 60, duration: 0.7, volume: 0.8, release: 0.6, lowpass: 0.3, seed: 3 } ),
		bump: d( { wave: 'noise', frequency: 400, frequencyEnd: 90, duration: 0.22, volume: 0.6, release: 0.18, lowpass: 0.25, seed: 4 } ),
		glass: d( { wave: 'noise', frequency: 5000, frequencyEnd: 2500, duration: 0.35, volume: 0.35, release: 0.3, lowpass: 0.9, seed: 8 } ),
		scrape: d( { wave: 'noise', frequency: 2500, frequencyEnd: 1800, duration: 0.4, volume: 0.25, release: 0.2, lowpass: 0.7, seed: 9 } ),
		horn: d( { wave: 'square', frequency: 392, duration: 0.45, duty: 0.45, volume: 0.22, release: 0.08, lowpass: 0.35, vibratoDepth: 0.01, vibratoRate: 30 } ),
		hornLow: d( { wave: 'square', frequency: 311, duration: 0.5, duty: 0.4, volume: 0.22, release: 0.1, lowpass: 0.35 } ),
		checkpoint: d( { wave: 'triangle', frequency: 880, duration: 0.28, arpTime: 0.08, arpMultiplier: 1.5, volume: 0.4, release: 0.2 }, 'ui' ),
		beep: d( { wave: 'square', frequency: 660, duration: 0.16, duty: 0.5, volume: 0.25, release: 0.06 }, 'ui' ),
		go: d( { wave: 'square', frequency: 990, duration: 0.5, duty: 0.5, volume: 0.28, release: 0.25 }, 'ui' ),
		cash: d( { wave: 'triangle', frequency: 1318, duration: 0.32, arpTime: 0.06, arpMultiplier: 1.26, volume: 0.32, release: 0.22 }, 'ui' ),
		combo: d( { wave: 'square', frequency: 520, frequencyEnd: 1040, duration: 0.18, duty: 0.3, volume: 0.18, release: 0.1 }, 'ui' ),
		fail: d( { wave: 'saw', frequency: 300, frequencyEnd: 120, duration: 0.5, volume: 0.25, release: 0.3, lowpass: 0.4 }, 'ui' ),
		whoosh: d( { wave: 'noise', frequency: 1200, frequencyEnd: 3800, duration: 0.45, volume: 0.25, attack: 0.1, release: 0.3, lowpass: 0.6, seed: 5 } ),
		click: d( { wave: 'square', frequency: 1200, duration: 0.04, volume: 0.18, release: 0.03, lowpass: 0.5 }, 'ui' ),
		hover: d( { wave: 'sine', frequency: 1500, duration: 0.03, volume: 0.1, release: 0.02 }, 'ui' ),
		music: { src: synthwaveLoop( 3 ), format: [ 'wav' ], bus: 'music', loop: true, volume: 0.55 }
	};

}
