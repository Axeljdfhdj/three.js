import type { System } from '../core/Game.ts';
import { EventBus } from '../core/EventBus.ts';
import type { LightingRig } from './LightingRig.ts';
import { LIGHTING_PRESETS, type LightingPreset } from './presets.ts';

export interface DayNightOptions {
	/** Real seconds for a full 24h cycle. Default 600 (10 minutes). */
	dayLength?: number;
	/** Starting hour 0..24. Default 10. */
	startHour?: number;
	/** Keyframes: hour -> preset. Defaults: night / sunset (dawn) / day / sunset / night. */
	keyframes?: { hour: number; preset: LightingPreset }[];
}

/**
 * Drives a {@link LightingRig} through a 24-hour cycle: sun arc plus preset blending.
 * Emits `hour` events on each whole hour (spawn nocturnal enemies, toggle lamps...).
 */
export class DayNightCycle implements System {

	readonly name = 'dayNight';
	priority = 940;
	readonly events = new EventBus<{ hour: number }>();
	hour: number;
	dayLength: number;
	running = true;
	private rig: LightingRig;
	private keys: { hour: number; preset: LightingPreset }[];
	private lastWholeHour = - 1;

	constructor( rig: LightingRig, options: DayNightOptions = {} ) {

		this.rig = rig;
		this.hour = options.startHour ?? 10;
		this.dayLength = options.dayLength ?? 600;
		this.keys = ( options.keyframes ?? [
			{ hour: 0, preset: LIGHTING_PRESETS.night },
			{ hour: 5, preset: LIGHTING_PRESETS.night },
			{ hour: 6.5, preset: LIGHTING_PRESETS.sunset },
			{ hour: 9, preset: LIGHTING_PRESETS.day },
			{ hour: 17, preset: LIGHTING_PRESETS.day },
			{ hour: 19, preset: LIGHTING_PRESETS.sunset },
			{ hour: 20.5, preset: LIGHTING_PRESETS.night },
			{ hour: 24, preset: LIGHTING_PRESETS.night }
		] ).slice().sort( ( a, b ) => a.hour - b.hour );
		this.apply();

	}

	setHour( hour: number ): void {

		this.hour = ( ( hour % 24 ) + 24 ) % 24;
		this.apply();

	}

	get isNight(): boolean {

		return this.hour < 6 || this.hour > 20;

	}

	update( dt: number ): void {

		if ( ! this.running || dt === 0 ) return;
		this.setHour( this.hour + ( dt / this.dayLength ) * 24 );
		const whole = Math.floor( this.hour );
		if ( whole !== this.lastWholeHour ) {

			this.lastWholeHour = whole;
			this.events.emit( 'hour', whole );

		}

	}

	private apply(): void {

		const h = this.hour;
		let i = 0;
		while ( i < this.keys.length - 2 && this.keys[ i + 1 ].hour <= h ) i ++;
		const a = this.keys[ i ];
		const b = this.keys[ i + 1 ];
		const t = b.hour === a.hour ? 0 : Math.min( 1, Math.max( 0, ( h - a.hour ) / ( b.hour - a.hour ) ) );
		this.rig.blendPresets( a.preset, b.preset, t );
		// Sun rises at 6 (east, azimuth 90), peaks at 12, sets at 18 (west, 270).
		const elevation = Math.sin( ( ( h - 6 ) / 12 ) * Math.PI ) * 65;
		const azimuth = 90 + ( ( h - 6 ) / 12 ) * 180;
		this.rig.setSunPosition( elevation, azimuth );

	}

}
