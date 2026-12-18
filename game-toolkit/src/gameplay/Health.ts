import { EventBus } from '../core/EventBus.ts';

export interface HealthEvents {
	damaged: { amount: number; source?: unknown; current: number };
	healed: { amount: number; current: number };
	died: { source?: unknown };
	revived: void;
}

/** Hit points with invulnerability frames, regeneration and events. */
export class Health {

	readonly events = new EventBus<HealthEvents>();
	max: number;
	current: number;
	/** Seconds of invulnerability after taking damage. */
	invulnerability: number;
	/** HP per second regenerated after `regenDelay` seconds without damage. */
	regenRate: number;
	regenDelay: number;
	private sinceDamage = Infinity;
	private invulnTimer = 0;

	constructor( max = 100, options: { invulnerability?: number; regenRate?: number; regenDelay?: number } = {} ) {

		this.max = this.current = max;
		this.invulnerability = options.invulnerability ?? 0.4;
		this.regenRate = options.regenRate ?? 0;
		this.regenDelay = options.regenDelay ?? 4;

	}

	get dead(): boolean {

		return this.current <= 0;

	}

	get ratio(): number {

		return this.current / this.max;

	}

	/** Returns true if damage was applied. */
	damage( amount: number, source?: unknown ): boolean {

		if ( this.dead || this.invulnTimer > 0 || amount <= 0 ) return false;
		this.current = Math.max( 0, this.current - amount );
		this.invulnTimer = this.invulnerability;
		this.sinceDamage = 0;
		this.events.emit( 'damaged', { amount, source, current: this.current } );
		if ( this.dead ) this.events.emit( 'died', { source } );
		return true;

	}

	heal( amount: number ): void {

		if ( this.dead || amount <= 0 ) return;
		const before = this.current;
		this.current = Math.min( this.max, this.current + amount );
		if ( this.current > before ) this.events.emit( 'healed', { amount: this.current - before, current: this.current } );

	}

	revive( ratio = 1 ): void {

		this.current = Math.max( 1, Math.round( this.max * ratio ) );
		this.events.emit( 'revived' );

	}

	update( dt: number ): void {

		this.invulnTimer = Math.max( 0, this.invulnTimer - dt );
		this.sinceDamage += dt;
		if ( this.regenRate > 0 && ! this.dead && this.sinceDamage > this.regenDelay && this.current < this.max ) {

			this.current = Math.min( this.max, this.current + this.regenRate * dt );

		}

	}

}
