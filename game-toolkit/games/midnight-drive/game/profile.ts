/**
 * Career / economy: money, owned cars, per-car upgrades + looks + damage, event records and
 * lifetime stats. A plain Saveable so the toolkit SaveManager persists it.
 */
import type { Saveable } from '@gtk/save';
import { EventBus } from '@gtk/core';
import { CARS, UPGRADES, carById, noUpgrades, type UpgradeKind, type UpgradeLevels } from '../vehicles/specs.ts';

export interface CarLookData {
	paint: number;
	rimStyle: number;
	rimColor: number;
	glow: number;
}

export interface EventRecord {
	/** best time in seconds (races, trials) or best score (drift) */
	best: number;
	/** 0 none, 1 bronze, 2 silver, 3 gold (trials) / best placing for races (1 = win) */
	medal: number;
	wins: number;
}

export interface ProfileData {
	money: number;
	owned: string[];
	selected: string;
	upgrades: Record<string, UpgradeLevels>;
	looks: Record<string, CarLookData>;
	damage: Record<string, number>;
	records: Record<string, EventRecord>;
	stats: { distanceKm: number; topSpeed: number; races: number; wins: number; driftPoints: number; nearMisses: number; crashes: number };
	tutorialSeen: boolean;
}

export interface ProfileEvents {
	money: { money: number; delta: number; reason: string };
	changed: void;
}

export const STARTING_MONEY = 3000;

export function defaultProfile(): ProfileData {

	const first = CARS[ 0 ];
	return {
		money: STARTING_MONEY,
		owned: [ first.id ],
		selected: first.id,
		upgrades: { [ first.id ]: noUpgrades() },
		looks: { [ first.id ]: { paint: first.defaultPaint, rimStyle: 0, rimColor: 0xc9ced6, glow: 0 } },
		damage: {},
		records: {},
		stats: { distanceKm: 0, topSpeed: 0, races: 0, wins: 0, driftPoints: 0, nearMisses: 0, crashes: 0 },
		tutorialSeen: false
	};

}

export class Career implements Saveable<ProfileData> {

	data: ProfileData = defaultProfile();
	readonly events = new EventBus<ProfileEvents>();

	get money(): number {

		return this.data.money;

	}

	owns( id: string ): boolean {

		return this.data.owned.includes( id );

	}

	earn( amount: number, reason: string ): number {

		const a = Math.max( 0, Math.round( amount ) );
		if ( ! a ) return 0;
		this.data.money += a;
		this.events.emit( 'money', { money: this.data.money, delta: a, reason } );
		this.events.emit( 'changed' );
		return a;

	}

	spend( amount: number, reason: string ): boolean {

		if ( amount > this.data.money ) return false;
		this.data.money -= amount;
		this.events.emit( 'money', { money: this.data.money, delta: - amount, reason } );
		this.events.emit( 'changed' );
		return true;

	}

	buyCar( id: string ): 'ok' | 'owned' | 'funds' {

		if ( this.owns( id ) ) return 'owned';
		const spec = carById( id );
		if ( ! this.spend( spec.price, 'Bought ' + spec.name ) ) return 'funds';
		this.data.owned.push( id );
		this.data.upgrades[ id ] = noUpgrades();
		this.data.looks[ id ] = { paint: spec.defaultPaint, rimStyle: 0, rimColor: 0xc9ced6, glow: 0 };
		this.events.emit( 'changed' );
		return 'ok';

	}

	select( id: string ): boolean {

		if ( ! this.owns( id ) ) return false;
		this.data.selected = id;
		this.events.emit( 'changed' );
		return true;

	}

	upgrades( id: string ): UpgradeLevels {

		return this.data.upgrades[ id ] ??= noUpgrades();

	}

	look( id: string ): CarLookData {

		return this.data.looks[ id ] ??= { paint: carById( id ).defaultPaint, rimStyle: 0, rimColor: 0xc9ced6, glow: 0 };

	}

	upgradePrice( id: string, kind: UpgradeKind ): number | null {

		const lvl = this.upgrades( id )[ kind ];
		const def = UPGRADES.find( ( u ) => u.kind === kind )!;
		// pricier cars cost a bit more to tune
		const scale = 1 + carById( id ).price / 60000;
		return lvl >= def.prices.length ? null : Math.round( def.prices[ lvl ] * scale / 50 ) * 50;

	}

	buyUpgrade( id: string, kind: UpgradeKind ): 'ok' | 'max' | 'funds' {

		const price = this.upgradePrice( id, kind );
		if ( price === null ) return 'max';
		if ( ! this.spend( price, 'Upgrade' ) ) return 'funds';
		this.upgrades( id )[ kind ] ++;
		this.events.emit( 'changed' );
		return 'ok';

	}

	/** Cosmetics cost a flat fee (paint 300, rims 600, underglow 900). */
	static readonly LOOK_PRICES = { paint: 300, rimStyle: 600, rimColor: 300, glow: 900 };

	setLook<K extends keyof CarLookData>( id: string, key: K, value: CarLookData[ K ] ): 'ok' | 'same' | 'funds' {

		const look = this.look( id );
		if ( look[ key ] === value ) return 'same';
		const price = key === 'glow' && value === 0 ? 0 : Career.LOOK_PRICES[ key ];
		if ( ! this.spend( price, 'Customization' ) ) return 'funds';
		look[ key ] = value;
		this.events.emit( 'changed' );
		return 'ok';

	}

	damage( id: string ): number {

		return this.data.damage[ id ] ?? 0;

	}

	setDamage( id: string, value: number ): void {

		this.data.damage[ id ] = Math.max( 0, Math.min( 1, value ) );

	}

	repairCost( id: string ): number {

		return Math.round( this.damage( id ) * ( 400 + carById( id ).price * 0.04 ) / 10 ) * 10;

	}

	repair( id: string ): 'ok' | 'funds' | 'none' {

		const cost = this.repairCost( id );
		if ( cost <= 0 ) return 'none';
		if ( ! this.spend( cost, 'Repair' ) ) return 'funds';
		this.data.damage[ id ] = 0;
		return 'ok';

	}

	record( id: string ): EventRecord | undefined {

		return this.data.records[ id ];

	}

	/**
	 * Store a result. `lowerIsBetter` for times. Returns true if it is a new best.
	 * `medal` is kept as the best (highest for medals, lowest place for races handled by caller).
	 */
	submit( id: string, value: number, lowerIsBetter: boolean, medal = 0, win = false ): boolean {

		const r = this.data.records[ id ] ??= { best: lowerIsBetter ? Infinity : 0, medal: 0, wins: 0 };
		const better = lowerIsBetter ? value < r.best : value > r.best;
		if ( better ) r.best = value;
		r.medal = Math.max( r.medal, medal );
		if ( win ) r.wins ++;
		this.events.emit( 'changed' );
		return better;

	}

	save(): ProfileData {

		// JSON can't hold Infinity
		const copy = JSON.parse( JSON.stringify( this.data, ( _k, v ) => v === Infinity ? null : v ) ) as ProfileData;
		return copy;

	}

	load( data: ProfileData ): void {

		const base = defaultProfile();
		this.data = { ...base, ...data, stats: { ...base.stats, ...( data?.stats ?? {} ) } };
		for ( const r of Object.values( this.data.records ) ) if ( r.best === null ) r.best = Infinity;
		if ( ! this.data.owned?.length ) this.data.owned = base.owned;
		if ( ! this.owns( this.data.selected ) ) this.data.selected = this.data.owned[ 0 ];
		this.events.emit( 'changed' );

	}

}

/** Reward table for race placings (fraction of the event reward). */
export const PLACE_REWARD = [ 1, 0.5, 0.3, 0.15 ];
