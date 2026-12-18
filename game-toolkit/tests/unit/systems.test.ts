import { describe, expect, it, vi } from 'vitest';
import { MemoryBackend, SaveManager } from '@gtk/save';
import { SnapshotBuffer } from '@gtk/net';
import { AdaptiveResolution, ObjectPool } from '@gtk/perf';
import { SfxPresets, encodeWav, synthesize, synthDataURI } from '../../src/audio/SfxSynth.ts';

describe( 'SaveManager', () => {

	function setup( version = 1, migrations = {} ) {

		const backend = new MemoryBackend();
		const state = { gold: 10, pos: [ 1, 2, 3 ] };
		const saves = new SaveManager( { gameId: 'test', version, migrations, backend } );
		saves.register( 'player', { save: () => structuredClone( state ), load: ( d: typeof state ) => Object.assign( state, d ) } );
		return { backend, state, saves };

	}

	it( 'save / load roundtrip, list and delete', async () => {

		const { state, saves } = setup();
		await saves.save( 'slot1', { label: 'first' } );
		state.gold = 999;
		expect( ( await saves.load( 'slot1' ) )?.meta.label ).toBe( 'first' );
		expect( state.gold ).toBe( 10 );
		await new Promise( ( r ) => setTimeout( r, 5 ) );
		await saves.save( 'slot2' );
		expect( ( await saves.list() ).map( ( s ) => s.slot ) ).toEqual( [ 'slot2', 'slot1' ] );
		await saves.delete( 'slot1' );
		expect( await saves.exists( 'slot1' ) ).toBe( false );
		expect( await saves.load( 'missing' ) ).toBeNull();

	} );

	it( 'detects corruption and emits error', async () => {

		const { backend, saves } = setup();
		await saves.save( 's' );
		const raw = JSON.parse( ( await backend.get( 'test:save:s' ) )! );
		raw.data.player.gold = 1e9; // tamper
		await backend.set( 'test:save:s', JSON.stringify( raw ) );
		const onError = vi.fn();
		saves.events.on( 'error', onError );
		await expect( saves.load( 's' ) ).rejects.toThrow( /checksum/ );
		expect( onError ).toHaveBeenCalled();

	} );

	it( 'migrates old saves and rejects newer ones', async () => {

		const v1 = setup( 1 );
		await v1.saves.save( 'm' );
		const raw = ( await v1.backend.get( 'test:save:m' ) )!;
		const v3 = setup( 3, {
			1: ( d: Record<string, any> ) => ( { ...d, player: { ...d.player, gold: d.player.gold * 2 } } ),
			2: ( d: Record<string, any> ) => ( { ...d, player: { ...d.player, gems: 0 } } )
		} );
		const env = v3.saves.parse( raw );
		expect( env.version ).toBe( 3 );
		expect( ( env.data.player as any ).gold ).toBe( 20 );
		expect( ( env.data.player as any ).gems ).toBe( 0 );
		const newer = v3.saves.snapshot( 'x' );
		expect( () => v1.saves.parse( JSON.stringify( newer ) ) ).toThrow( /newer/ );

	} );

} );

describe( 'SnapshotBuffer', () => {

	it( 'interpolates, keeps order, wraps angles and extrapolates briefly', () => {

		const buf = new SnapshotBuffer<{ x: number; ry: number; anim: string }>( { angleKeys: [ 'ry' ], maxExtrapolation: 0.1 } );
		buf.push( 1.0, { x: 0, ry: 3.0, anim: 'walk' } );
		buf.push( 1.2, { x: 4, ry: - 3.0, anim: 'run' } );
		buf.push( 1.1, { x: 2, ry: Math.PI, anim: 'walk' } ); // out of order
		expect( buf.sample( 1.05 )!.x ).toBeCloseTo( 1 );
		const mid = buf.sample( 1.15 )!;
		expect( mid.x ).toBeCloseTo( 3 );
		expect( Math.abs( mid.ry ) ).toBeGreaterThan( 3 ); // went across ±PI, not through 0
		expect( buf.sample( 5 )!.x ).toBeCloseTo( 6 ); // capped at +0.1 s of extrapolation (20 m/s)
		expect( buf.sample( 5 )!.anim ).toBe( 'run' );

	} );

	it( 'does not explode when snapshots arrive in a burst', () => {

		const buf = new SnapshotBuffer<{ x: number }>();
		buf.push( 1.0, { x: 0 } );
		buf.push( 1.0005, { x: 0.3 } ); // two packets processed in the same millisecond
		expect( buf.sample( 1.2 )!.x ).toBeCloseTo( 0.3 );
		const b2 = new SnapshotBuffer<{ x: number }>( { maxExtrapolation: 1 } );
		b2.push( 1.0, { x: 0 } );
		b2.push( 1.05, { x: 1 } );
		expect( b2.sample( 3 )!.x ).toBeCloseTo( 2 ); // at most one segment ahead

	} );

} );

describe( 'perf', () => {

	it( 'AdaptiveResolution lowers scale under load and raises it when fast', () => {

		const onChange = vi.fn();
		const ar = new AdaptiveResolution( { targetFps: 60, minScale: 0.5, onChange } );
		for ( let i = 0; i < 40; i ++ ) ar.sample( 1 / 30 );
		expect( ar.scale ).toBeLessThan( 1 );
		const low = ar.scale;
		for ( let i = 0; i < 400; i ++ ) ar.sample( 1 / 120 );
		expect( ar.scale ).toBeGreaterThan( low );
		expect( onChange ).toHaveBeenCalled();
		for ( let i = 0; i < 2000; i ++ ) ar.sample( 1 / 10 );
		expect( ar.scale ).toBe( 0.5 );

	} );

	it( 'ObjectPool reuses objects and respects max', () => {

		let made = 0;
		const reset = vi.fn();
		const pool = new ObjectPool( () => ( { id: made ++ } ), reset, { prewarm: 2, max: 3 } );
		const a = pool.acquire()!, b = pool.acquire()!, c = pool.acquire()!;
		expect( pool.acquire() ).toBeNull();
		expect( made ).toBe( 3 );
		pool.release( b );
		expect( pool.acquire() ).toBe( b );
		expect( reset ).toHaveBeenCalledWith( b );
		expect( pool.activeCount ).toBe( 3 );
		void a; void c;

	} );

} );

describe( 'SfxSynth', () => {

	it( 'produces valid 16-bit PCM WAV data for all presets', () => {

		for ( const [ name, p ] of Object.entries( SfxPresets ) ) {

			const s = synthesize( p );
			expect( s.length, name ).toBeGreaterThan( 100 );
			expect( s.every( ( v ) => Number.isFinite( v ) && Math.abs( v ) <= 1.0001 ), name ).toBe( true );

		}

		const wav = encodeWav( new Float32Array( 100 ), 22050 );
		const dv = new DataView( wav.buffer );
		expect( String.fromCharCode( ...wav.subarray( 0, 4 ) ) ).toBe( 'RIFF' );
		expect( String.fromCharCode( ...wav.subarray( 8, 12 ) ) ).toBe( 'WAVE' );
		expect( dv.getUint32( 24, true ) ).toBe( 22050 );
		expect( dv.getUint32( 40, true ) ).toBe( 200 );
		expect( synthDataURI( SfxPresets.coin ) ).toMatch( /^data:audio\/wav;base64,UklGR/ );

	} );

} );
