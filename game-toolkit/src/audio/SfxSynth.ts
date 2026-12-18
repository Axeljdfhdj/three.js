/**
 * Procedural sound effect synthesizer (in the spirit of sfxr). Produces 16-bit PCM WAV data
 * URIs that Howler can play (`format: ['wav']`). Lets prototypes ship with zero audio assets.
 */
export type Wave = 'sine' | 'square' | 'saw' | 'triangle' | 'noise';

export interface SynthParams {
	wave?: Wave;
	/** Start frequency in Hz. */
	frequency?: number;
	/** End frequency (linear slide). */
	frequencyEnd?: number;
	/** Seconds. */
	duration?: number;
	attack?: number;
	/** Release portion at the end, seconds. */
	release?: number;
	volume?: number;
	vibratoDepth?: number;
	vibratoRate?: number;
	/** One-pole low-pass 0..1 (1 = open). */
	lowpass?: number;
	/** Square duty cycle 0..1. */
	duty?: number;
	/** Second tone jump: at `arpTime` seconds multiply frequency by `arpMultiplier`. */
	arpTime?: number;
	arpMultiplier?: number;
	sampleRate?: number;
	seed?: number;
}

function rng( seed: number ) {

	let s = seed >>> 0 || 1;
	return () => {

		s ^= s << 13;
		s ^= s >>> 17;
		s ^= s << 5;
		return ( ( s >>> 0 ) / 4294967296 ) * 2 - 1;

	};

}

/** Render params to mono float samples in [-1, 1]. */
export function synthesize( p: SynthParams ): Float32Array {

	const sr = p.sampleRate ?? 22050;
	const dur = p.duration ?? 0.3;
	const n = Math.max( 1, Math.floor( sr * dur ) );
	const out = new Float32Array( n );
	const wave = p.wave ?? 'square';
	const f0 = p.frequency ?? 440, f1 = p.frequencyEnd ?? f0;
	const attack = p.attack ?? 0.005, release = p.release ?? dur * 0.6;
	const vol = p.volume ?? 0.5;
	const noise = rng( p.seed ?? 1234 );
	const lp = p.lowpass ?? 1;
	let phase = 0, last = 0, noiseVal = 0, noisePhase = 0;
	for ( let i = 0; i < n; i ++ ) {

		const t = i / sr;
		let f = f0 + ( f1 - f0 ) * ( i / n );
		if ( p.arpTime !== undefined && t >= p.arpTime ) f *= p.arpMultiplier ?? 1.5;
		if ( p.vibratoDepth ) f *= 1 + Math.sin( t * Math.PI * 2 * ( p.vibratoRate ?? 6 ) ) * p.vibratoDepth;
		phase = ( phase + f / sr ) % 1;
		let s: number;
		switch ( wave ) {

			case 'sine': s = Math.sin( phase * Math.PI * 2 ); break;
			case 'saw': s = phase * 2 - 1; break;
			case 'triangle': s = 1 - Math.abs( phase * 4 - 2 ); break;
			case 'noise':
				noisePhase += f / sr;
				if ( noisePhase >= 1 ) {

					noisePhase %= 1;
					noiseVal = noise();

				}

				s = noiseVal;
				break;
			default: s = phase < ( p.duty ?? 0.5 ) ? 1 : - 1;

		}

		const env = Math.min( 1, t / Math.max( attack, 1e-4 ) ) * Math.min( 1, ( dur - t ) / Math.max( release, 1e-4 ) );
		last += ( s - last ) * lp;
		out[ i ] = last * env * vol;

	}

	return out;

}

/** Encode float samples as a 16-bit PCM mono WAV. */
export function encodeWav( samples: Float32Array, sampleRate = 22050 ): Uint8Array {

	const bytes = new Uint8Array( 44 + samples.length * 2 );
	const v = new DataView( bytes.buffer );
	const str = ( o: number, s: string ) => {

		for ( let i = 0; i < s.length; i ++ ) v.setUint8( o + i, s.charCodeAt( i ) );

	};

	str( 0, 'RIFF' );
	v.setUint32( 4, 36 + samples.length * 2, true );
	str( 8, 'WAVE' );
	str( 12, 'fmt ' );
	v.setUint32( 16, 16, true );
	v.setUint16( 20, 1, true ); // PCM
	v.setUint16( 22, 1, true ); // mono
	v.setUint32( 24, sampleRate, true );
	v.setUint32( 28, sampleRate * 2, true );
	v.setUint16( 32, 2, true );
	v.setUint16( 34, 16, true );
	str( 36, 'data' );
	v.setUint32( 40, samples.length * 2, true );
	for ( let i = 0; i < samples.length; i ++ ) v.setInt16( 44 + i * 2, Math.max( - 1, Math.min( 1, samples[ i ] ) ) * 0x7fff, true );
	return bytes;

}

export function toDataURI( bytes: Uint8Array ): string {

	let bin = '';
	for ( let i = 0; i < bytes.length; i += 0x8000 ) bin += String.fromCharCode( ...bytes.subarray( i, i + 0x8000 ) );
	return 'data:audio/wav;base64,' + btoa( bin );

}

/** One call: params → playable data URI. */
export function synthDataURI( p: SynthParams ): string {

	return toDataURI( encodeWav( synthesize( p ), p.sampleRate ?? 22050 ) );

}

/** Classic game sound recipes. */
export const SfxPresets = {
	jump: { wave: 'square', frequency: 260, frequencyEnd: 620, duration: 0.22, duty: 0.3, volume: 0.35, release: 0.12, lowpass: 0.6 },
	pickup: { wave: 'square', frequency: 880, duration: 0.25, arpTime: 0.07, arpMultiplier: 1.5, duty: 0.25, volume: 0.3, release: 0.15 },
	coin: { wave: 'triangle', frequency: 988, duration: 0.3, arpTime: 0.08, arpMultiplier: 1.335, volume: 0.45, release: 0.2 },
	hit: { wave: 'noise', frequency: 1800, frequencyEnd: 300, duration: 0.18, volume: 0.5, release: 0.15, lowpass: 0.5 },
	explosion: { wave: 'noise', frequency: 900, frequencyEnd: 60, duration: 0.9, volume: 0.7, release: 0.8, lowpass: 0.25 },
	footstep: { wave: 'noise', frequency: 600, frequencyEnd: 200, duration: 0.07, volume: 0.25, release: 0.06, lowpass: 0.3 },
	land: { wave: 'noise', frequency: 400, frequencyEnd: 80, duration: 0.15, volume: 0.4, release: 0.12, lowpass: 0.25 },
	click: { wave: 'square', frequency: 1200, duration: 0.04, volume: 0.2, release: 0.03, lowpass: 0.5 },
	hover: { wave: 'sine', frequency: 1500, duration: 0.03, volume: 0.12, release: 0.02 },
	powerup: { wave: 'square', frequency: 300, frequencyEnd: 1200, duration: 0.5, duty: 0.4, volume: 0.3, vibratoDepth: 0.05, vibratoRate: 14 },
	laser: { wave: 'saw', frequency: 1400, frequencyEnd: 200, duration: 0.2, volume: 0.25, release: 0.15, lowpass: 0.7 },
	error: { wave: 'square', frequency: 180, duration: 0.25, arpTime: 0.12, arpMultiplier: 0.75, volume: 0.3 },
	alert: { wave: 'triangle', frequency: 660, frequencyEnd: 990, duration: 0.35, volume: 0.4, vibratoDepth: 0.03, vibratoRate: 20 },
	crackle: { wave: 'noise', frequency: 3000, frequencyEnd: 1500, duration: 1.5, volume: 0.18, attack: 0.2, release: 0.4, lowpass: 0.4 }
} satisfies Record<string, SynthParams>;

/**
 * A short generative ambient loop (soft chord pad + arpeggio). Seamless when looped.
 * Returns a WAV data URI. Takes a few ms per second of audio.
 */
export function synthAmbientLoop( options: { seconds?: number; root?: number; seed?: number; volume?: number } = {} ): string {

	const sr = 22050;
	const seconds = options.seconds ?? 8;
	const n = sr * seconds;
	const out = new Float32Array( n );
	const root = options.root ?? 220;
	const vol = options.volume ?? 0.22;
	const chords = [ [ 1, 1.26, 1.5 ], [ 0.89, 1.12, 1.33 ], [ 0.75, 0.94, 1.12 ], [ 0.84, 1.0, 1.26 ] ];
	const seg = n / chords.length;
	for ( let i = 0; i < n; i ++ ) {

		const t = i / sr;
		const c = chords[ Math.floor( i / seg ) ];
		const local = ( i % seg ) / seg;
		const env = Math.min( 1, local * 6 ) * Math.min( 1, ( 1 - local ) * 6 );
		let s = 0;
		for ( const m of c ) s += Math.sin( t * Math.PI * 2 * root * m ) + 0.3 * Math.sin( t * Math.PI * 4 * root * m );
		const step = Math.floor( t * 4 ) % 3;
		const arp = Math.sin( t * Math.PI * 2 * root * 2 * c[ step ] ) * Math.max( 0, 1 - ( ( t * 4 ) % 1 ) * 3 ) * 0.5;
		out[ i ] = ( s / 6 * env + arp * 0.6 ) * vol;

	}

	return toDataURI( encodeWav( out, sr ) );

}
