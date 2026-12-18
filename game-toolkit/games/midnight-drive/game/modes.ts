/**
 * Game modes: Free Roam (cash for drifts, near misses, jumps; event beacons), Street Race
 * (3 AI racers, laps, checkpoints, positions), Time Trial (checkpoints, medals) and Drift
 * Challenge (60 s scored drifting in a lot). Shared helpers: DriftScorer, NearMissDetector,
 * checkpoint gates and event beacons in the world.
 */
import {
	AdditiveBlending, BufferGeometry, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, Line, LineBasicMaterial, Mesh, MeshBasicMaterial,
	RingGeometry, TorusGeometry, Vector3, type Scene
} from 'three';
import type { MinimapMarker } from '@gtk/ui';
import type { TrafficSystem } from '../traffic/TrafficSystem.ts';
import { RacerAI } from '../traffic/RacerAI.ts';
import { buildRoute, RouteTracker, type Route } from '../traffic/route.ts';
import { ROUTES, driftZones, type DriftZone, type RouteDef, type CityLayout } from '../world/layout.ts';
import { CARS, PAINTS, carById, noUpgrades, type UpgradeLevels } from '../vehicles/specs.ts';
import { DriveCar, type CarDeps } from './car.ts';
import { PLACE_REWARD, type Career } from './profile.ts';
import type { DriveHUD } from '../ui/hud.ts';

const _v = new Vector3();

// ------------------------------------------------------------------ scoring helpers

export class DriftScorer {

	/** points in the current chain */
	chain = 0;
	multiplier = 1;
	active = false;
	private drifting = 0;
	private grace = 0;
	/** called when a chain is banked (points) or lost (points, false) */
	onBank: ( ( points: number, kept: boolean ) => void ) | null = null;

	update( dt: number, car: DriveCar ): void {

		const v = car.vehicle;
		const slipDeg = Math.abs( v.slipAngle ) * 57.3;
		const ok = v.drifting && v.speed > 7 && slipDeg > 12 && slipDeg < 110 && v.wheelContact.filter( Boolean ).length >= 3;
		if ( car.sinceImpact < 0.05 && car.lastImpact > 5 && this.active ) {

			this.onBank?.( this.chain, false );
			this.reset();
			return;

		}

		if ( ok ) {

			this.active = true;
			this.drifting += dt;
			this.grace = 1.4;
			this.multiplier = Math.min( 5, 1 + Math.floor( this.drifting / 2.2 ) );
			this.chain += slipDeg * v.speed * 0.12 * this.multiplier * dt * 10;

		} else if ( this.active ) {

			this.grace -= dt;
			this.drifting = Math.max( 0, this.drifting - dt * 0.5 );
			if ( this.grace <= 0 ) {

				if ( this.chain > 50 ) this.onBank?.( this.chain, true );
				this.reset();

			}

		}

	}

	reset(): void {

		this.chain = 0;
		this.multiplier = 1;
		this.active = false;
		this.drifting = 0;

	}

}

/** Detects passing traffic closely at speed without touching. */
export class NearMissDetector {

	private tracked = new Map<number, { ahead: number; minGap: number }>();
	onNearMiss: ( ( gap: number ) => void ) | null = null;
	private buf: ReturnType<TrafficSystem[ 'nearby' ]> = [];

	update( car: DriveCar, traffic: TrafficSystem ): void {

		const v = car.vehicle;
		if ( v.kmh < 70 ) {

			this.tracked.clear();
			return;

		}

		const f = v.forward( _v );
		const near = traffic.nearby( v.position, 14, this.buf );
		const seen = new Set<number>();
		for ( const c of near ) {

			seen.add( c.id );
			const dx = c.pos.x - v.position.x, dz = c.pos.z - v.position.z;
			const ahead = dx * f.x + dz * f.z;
			const lat = Math.abs( dx * f.z - dz * f.x ) - ( v.spec.body.width + c.spec.body.width ) / 2;
			const t = this.tracked.get( c.id );
			if ( ! t ) {

				this.tracked.set( c.id, { ahead, minGap: lat } );
				continue;

			}

			t.minGap = Math.min( t.minGap, Math.abs( ahead ) < 3 ? lat : t.minGap );
			if ( t.ahead > 0 && ahead <= 0 ) {

				if ( t.minGap < 1.6 && t.minGap > 0.05 && car.sinceImpact > 1 ) this.onNearMiss?.( t.minGap );
				t.minGap = 99;

			}

			t.ahead = ahead;

		}

		for ( const id of this.tracked.keys() ) if ( ! seen.has( id ) ) this.tracked.delete( id );

	}

}

// ------------------------------------------------------------------ world markers

/** Neon gate at a checkpoint (ring + beam), reused by races/trials. */
export class CheckpointGate {

	readonly group = new Group();
	private ring: Mesh;
	private beam: Mesh;

	constructor( scene: Scene, color = 0x2ee6ff ) {

		this.ring = new Mesh( new TorusGeometry( 7, 0.35, 8, 40 ), new MeshBasicMaterial( { color: color, transparent: true, opacity: 0.85, blending: AdditiveBlending, depthWrite: false } ) );
		this.ring.position.y = 6;
		this.beam = new Mesh( new CylinderGeometry( 1.2, 1.2, 60, 16, 1, true ), new MeshBasicMaterial( { color, transparent: true, opacity: 0.14, blending: AdditiveBlending, depthWrite: false, side: DoubleSide } ) );
		this.beam.position.y = 30;
		this.group.add( this.ring, this.beam );
		this.group.visible = false;
		scene.add( this.group );

	}

	place( p: Vector3, heading: number ): void {

		this.group.position.set( p.x, 0, p.z );
		this.group.rotation.y = heading;
		this.group.visible = true;

	}

	animate( t: number ): void {

		this.ring.scale.setScalar( 1 + Math.sin( t * 4 ) * 0.04 );

	}

	hide(): void {

		this.group.visible = false;

	}

	dispose(): void {

		this.group.removeFromParent();

	}

}

/** Event start beacons for free roam. */
export interface EventSpot {
	id: string;
	name: string;
	kind: 'race' | 'trial' | 'drift';
	pos: Vector3;
	heading: number;
	reward: number;
	description: string;
	route?: RouteDef;
	zone?: DriftZone;
}

export function eventSpots( layout: CityLayout ): EventSpot[] {

	const spots: EventSpot[] = ROUTES.map( ( def ) => {

		const r = buildRoute( def );
		return { id: def.id, name: def.name, kind: def.kind, pos: r.start.pos.clone(), heading: r.start.heading, reward: def.reward, description: def.description, route: def };

	} );
	for ( const z of driftZones( layout ) ) spots.push( { id: z.id, name: z.name, kind: 'drift', pos: new Vector3( z.x, 0, z.z ), heading: 0, reward: z.reward, description: 'Sixty seconds. Chain drifts for a multiplier — any crash loses the chain.', zone: z } );
	return spots;

}

export class EventBeacons {

	readonly group = new Group();
	private items: { spot: EventSpot; mesh: Group }[] = [];

	constructor( scene: Scene, spots: EventSpot[] ) {

		const colors = { race: 0xff2d95, trial: 0x2ee6ff, drift: 0xffd23b };
		for ( const spot of spots ) {

			const g = new Group();
			const col = colors[ spot.kind ];
			const ring = new Mesh( new RingGeometry( 4.2, 5, 40 ).rotateX( - Math.PI / 2 ), new MeshBasicMaterial( { color: col, transparent: true, opacity: 0.9, blending: AdditiveBlending, depthWrite: false } ) );
			ring.position.y = 0.05;
			const beam = new Mesh( new CylinderGeometry( 4.6, 4.6, 14, 24, 1, true ), new MeshBasicMaterial( { color: col, transparent: true, opacity: 0.12, blending: AdditiveBlending, depthWrite: false, side: DoubleSide } ) );
			beam.position.y = 7;
			g.add( ring, beam );
			g.position.copy( spot.pos );
			this.group.add( g );
			this.items.push( { spot, mesh: g } );

		}

		scene.add( this.group );

	}

	set visible( v: boolean ) {

		this.group.visible = v;

	}

	animate( t: number ): void {

		this.items.forEach( ( it, i ) => it.mesh.children[ 1 ].scale.set( 1, 0.85 + Math.sin( t * 2 + i ) * 0.15, 1 ) );

	}

	nearest( p: Vector3, radius: number ): EventSpot | null {

		let best: EventSpot | null = null, bd = radius;
		for ( const it of this.items ) {

			const d = Math.hypot( it.spot.pos.x - p.x, it.spot.pos.z - p.z );
			if ( d < bd ) {

				bd = d;
				best = it.spot;

			}

		}

		return best;

	}

}

/** Glowing route line on the road for races / trials. */
function routeLine( route: Route, color: number ): Line {

	const pos: number[] = [];
	for ( const p of route.points ) pos.push( p.x, 0.25, p.z );
	if ( route.closed ) pos.push( route.points[ 0 ].x, 0.25, route.points[ 0 ].z );
	const g = new BufferGeometry();
	g.setAttribute( 'position', new Float32BufferAttribute( pos, 3 ) );
	return new Line( g, new LineBasicMaterial( { color, transparent: true, opacity: 0.35, blending: AdditiveBlending, depthWrite: false } ) );

}

// ------------------------------------------------------------------ modes

export interface ModeContext {
	scene: Scene;
	deps: CarDeps;
	hud: DriveHUD;
	traffic: TrafficSystem;
	career: Career;
	player: () => DriveCar;
	teleportPlayer: ( pos: Vector3, heading: number ) => void;
	sound: ( id: string, volume?: number ) => void;
	/** event finished → main shows results */
	finish: ( result: EventResult ) => void;
	/** cash award popup + money */
	award: ( amount: number, reason: string ) => void;
	carAudioRacer: ( car: DriveCar | null ) => void;
	units: () => 'kmh' | 'mph';
}

export interface EventResult {
	spot: EventSpot;
	kind: 'race' | 'trial' | 'drift';
	place?: number;
	racers?: number;
	time?: number;
	score?: number;
	medal: number;
	reward: number;
	newBest: boolean;
	dnf?: boolean;
}

export interface GameMode {
	readonly kind: 'free' | 'race' | 'trial' | 'drift';
	spot: EventSpot | null;
	/** before vehicles / physics */
	fixedUpdate( dt: number ): void;
	update( dt: number, time: number ): void;
	markers(): MinimapMarker[];
	/** extra AI cars (racers) for traffic avoidance + camera */
	cars(): DriveCar[];
	/** where to reset the player when stuck */
	resetPoint(): { pos: Vector3; heading: number } | null;
	end(): void;
}

export const fmtTime = ( s: number ) => {

	if ( ! isFinite( s ) ) return '--:--.--';
	const m = Math.floor( s / 60 ), r = s - m * 60;
	return `${m}:${r.toFixed( 2 ).padStart( 5, '0' )}`;

};

const MEDAL_NAMES = [ '', 'Bronze', 'Silver', 'Gold' ];
export { MEDAL_NAMES };

// -------------------------------------------------- Free roam

export class FreeRoam implements GameMode {

	readonly kind = 'free';
	spot = null;
	readonly drift = new DriftScorer();
	readonly nearMiss = new NearMissDetector();
	private ctx: ModeContext;
	private nearMissCombo = 0;
	private nearMissTimer = 0;

	constructor( ctx: ModeContext ) {

		this.ctx = ctx;
		this.drift.onBank = ( points, kept ) => {

			if ( kept ) {

				const cash = Math.round( points / 12 );
				ctx.career.data.stats.driftPoints += Math.round( points );
				ctx.award( cash, `Drift ${Math.round( points ).toLocaleString( 'en-US' )}` );

			} else {

				ctx.hud.popup( 'DRIFT LOST', '#ff5a6a' );
				ctx.sound( 'fail', 0.5 );

			}

		};

		this.nearMiss.onNearMiss = ( gap ) => {

			this.nearMissCombo = this.nearMissTimer > 0 ? this.nearMissCombo + 1 : 1;
			this.nearMissTimer = 4;
			ctx.career.data.stats.nearMisses ++;
			ctx.award( Math.round( ( gap < 0.6 ? 80 : 45 ) * Math.min( 4, this.nearMissCombo ) ), this.nearMissCombo > 1 ? `NEAR MISS ×${this.nearMissCombo}` : 'NEAR MISS' );
			ctx.sound( 'whoosh', 0.6 );

		};

		ctx.player().vehicle.events.on( 'landed', this.onLanded );

	}

	private onLanded = ( { airTime }: { airTime: number } ) => {

		if ( airTime > 0.8 ) this.ctx.award( Math.round( airTime * 80 ), `BIG AIR ${airTime.toFixed( 1 )}s` );

	};

	fixedUpdate(): void { /* player only */ }

	update( dt: number ): void {

		const car = this.ctx.player();
		this.drift.update( dt, car );
		this.nearMiss.update( car, this.ctx.traffic );
		this.nearMissTimer -= dt;
		this.ctx.hud.setDrift( this.drift.active && this.drift.chain > 30 ? this.drift.chain : null, this.drift.multiplier );
		this.ctx.hud.setEventStats( [] );

	}

	markers(): MinimapMarker[] {

		return [];

	}

	cars(): DriveCar[] {

		return [];

	}

	resetPoint() {

		return null;

	}

	end(): void {

		this.ctx.player().vehicle.events.off?.( 'landed', this.onLanded );
		this.ctx.hud.setDrift( null );

	}

}

// -------------------------------------------------- Race / trial base

type RouteModeKind = 'race' | 'trial';

export class RouteEvent implements GameMode {

	readonly kind: RouteModeKind;
	readonly spot: EventSpot;
	readonly route: Route;
	readonly tracker: RouteTracker;
	readonly racers: { car: DriveCar; ai: RacerAI; finishTime: number }[] = [];
	private ctx: ModeContext;
	private gate: CheckpointGate;
	private nextGate: CheckpointGate;
	private line: Line;
	private countdown = 3.6;
	private lastBeep = 4;
	private time = 0;
	private started = false;
	private done = false;
	private splits: number[] = [];
	private place = 1;
	private lastCheckpointPos = new Vector3();
	private lastCheckpointHeading = 0;

	constructor( ctx: ModeContext, spot: EventSpot ) {

		this.ctx = ctx;
		this.spot = spot;
		this.kind = spot.kind as RouteModeKind;
		this.route = buildRoute( spot.route! );
		this.tracker = new RouteTracker( this.route );
		this.gate = new CheckpointGate( ctx.scene, this.kind === 'race' ? 0xff2d95 : 0x2ee6ff );
		this.nextGate = new CheckpointGate( ctx.scene, 0x6a4bff );
		this.line = routeLine( this.route, this.kind === 'race' ? 0xff2d95 : 0x2ee6ff );
		ctx.scene.add( this.line );
		const { pos, heading } = this.route.start;
		const fwd = new Vector3( Math.sin( heading ), 0, Math.cos( heading ) );
		const right = new Vector3( - fwd.z, 0, fwd.x );
		// grid: player front-right, AI in the other slots
		const slot = ( i: number ) => pos.clone().addScaledVector( fwd, - 4 - Math.floor( i / 2 ) * 8 ).addScaledVector( right, ( i % 2 ? - 1 : 1 ) * 2.6 ).setY( 0.6 );
		ctx.teleportPlayer( slot( 0 ), heading );
		this.lastCheckpointPos.copy( slot( 0 ) );
		this.lastCheckpointHeading = heading;
		const player = ctx.player().vehicle;
		player.inputEnabled = false;
		if ( this.kind === 'race' ) {

			const playerTier = CARS.findIndex( ( c ) => c.id === player.spec.id );
			const pool = CARS.filter( ( _, i ) => Math.abs( i - playerTier ) <= 1 );
			for ( let i = 1; i <= 3; i ++ ) {

				const spec = pool[ ( i + playerTier ) % pool.length ];
				const ups: UpgradeLevels = noUpgrades();
				const lv = Math.min( 3, Object.values( ctx.career.upgrades( player.spec.id ) ).reduce( ( a, b ) => a + b, 0 ) / 4 + i * 0.3 );
				ups.engine = Math.round( lv );
				ups.tires = Math.round( lv );
				const paint = PAINTS[ ( i * 5 + 3 ) % PAINTS.length ];
				const car = new DriveCar( { ...ctx.deps }, spec, { paint, rimStyle: i, rimColor: 0x24262b, glow: [ 0, 0x2fe6ff, 0xff2fd0, 0x39ff7a ][ i ] }, ups, slot( i ), heading, false );
				car.vehicle.inputEnabled = false;
				const ai = new RacerAI( car.vehicle, this.route, { skill: 0.86 + i * 0.05, lineOffset: ( i % 2 ? - 1 : 1 ) * 1.6 } );
				this.racers.push( { car, ai, finishTime: 0 } );
				ctx.carAudioRacer( car );

			}

			ctx.traffic.setActiveCount( 0.55 );

		} else ctx.traffic.setActiveCount( 0.4 );
		this.showGates();
		ctx.hud.showBanner( spot.name.toUpperCase(), this.kind === 'race' ? `${this.route.def.laps} lap${this.route.def.laps > 1 ? 's' : ''} · ${this.racers.length + 1} racers` : `Gold ${fmtTime( spot.route!.medals![ 0 ] )}`, 2 );

	}

	private showGates(): void {

		const r = this.route;
		const cps = r.checkpoints;
		const i = cps[ Math.min( this.tracker.nextCheckpoint, cps.length - 1 ) ];
		const n = r.points.length;
		const a = r.points[ i ], b = r.points[ Math.min( n - 1, i + 1 ) ] ?? a;
		this.gate.place( a, Math.atan2( b.x - a.x, b.z - a.z ) );
		const j = cps[ ( this.tracker.nextCheckpoint + 1 ) % cps.length ];
		const isLast = this.tracker.nextCheckpoint === cps.length - 1 && this.tracker.lap + 1 >= ( r.closed ? r.def.laps : 1 );
		if ( ! isLast ) {

			const c = r.points[ j ], d = r.points[ Math.min( n - 1, j + 1 ) ] ?? c;
			this.nextGate.place( c, Math.atan2( d.x - c.x, d.z - c.z ) );

		} else this.nextGate.hide();

	}

	fixedUpdate( dt: number ): void {

		const others: Vector3[] = [ this.ctx.player().vehicle.position, ...this.ctx.traffic.cars.filter( ( c ) => c.active ).map( ( c ) => c.pos ) ];
		for ( const r of this.racers ) {

			r.ai.gapToPlayer = this.tracker.progress - r.ai.tracker.progress;
			r.ai.fixedUpdate( dt, others.filter( ( p ) => p !== r.car.vehicle.position && p.distanceToSquared( r.car.vehicle.position ) < 40 * 40 ) );

		}

	}

	update( dt: number, t: number ): void {

		const ctx = this.ctx;
		const player = ctx.player();
		this.gate.animate( t );
		this.nextGate.animate( t + 1 );
		if ( ! this.started ) {

			this.countdown -= dt;
			const n = Math.ceil( this.countdown );
			if ( n < this.lastBeep && n >= 1 && n <= 3 ) {

				this.lastBeep = n;
				ctx.hud.showBanner( String( n ), '', 0.6, '#2ee6ff' );
				ctx.sound( 'beep' );

			}

			if ( this.countdown <= 0 ) {

				this.started = true;
				player.vehicle.inputEnabled = true;
				for ( const r of this.racers ) {

					r.car.vehicle.inputEnabled = true;
					r.ai.enabled = true;

				}

				ctx.hud.showBanner( 'GO!', '', 0.8, '#39ff7a' );
				ctx.sound( 'go' );

			}

			ctx.hud.setEventStats( this.stats() );
			return;

		}

		if ( this.done ) return;
		this.time += dt;
		this.tracker.update( player.vehicle.position );
		const radius = this.route.def.id === 'ring-sprint' ? 24 : 19;
		if ( this.tracker.checkCheckpoint( player.vehicle.position, radius ) ) {

			this.splits.push( this.time );
			this.lastCheckpointPos.copy( player.vehicle.position ).setY( 0.6 );
			this.lastCheckpointHeading = player.vehicle.heading;
			if ( this.tracker.finished ) this.finishPlayer();
			else {

				ctx.sound( 'checkpoint', 0.7 );
				if ( this.tracker.nextCheckpoint === 0 && this.route.closed ) ctx.hud.showBanner( `LAP ${this.tracker.lap + 1}`, '', 1, '#2ee6ff' );
				this.showGates();

			}

		}

		for ( const r of this.racers ) {

			if ( r.ai.tracker.checkCheckpoint( r.car.vehicle.position, radius + 4 ) && r.ai.tracker.finished && ! r.finishTime ) r.finishTime = this.time;

		}

		// positions
		const mine = this.tracker.rankValue( player.vehicle.position );
		this.place = 1 + this.racers.filter( ( r ) => r.finishTime || r.ai.tracker.rankValue( r.car.vehicle.position ) > mine ).length;
		ctx.hud.setEventStats( this.stats() );
		// trial: give up if hopelessly slow (3× gold)
		if ( this.kind === 'trial' && this.time > this.spot.route!.medals![ 2 ] * 2.2 ) this.finishPlayer( true );
		if ( this.kind === 'race' && this.racers.every( ( r ) => r.finishTime ) && this.time > Math.max( ...this.racers.map( ( r ) => r.finishTime ) ) + 45 ) this.finishPlayer( true );

	}

	private stats() {

		const r = this.route;
		const cpTotal = r.checkpoints.length;
		const s = [];
		if ( this.kind === 'race' ) s.push( { label: 'Position', value: `${this.place}/${this.racers.length + 1}` } );
		if ( r.closed && r.def.laps > 1 ) s.push( { label: 'Lap', value: `${Math.min( r.def.laps, this.tracker.lap + 1 )}/${r.def.laps}` } );
		s.push( { label: 'Checkpoint', value: `${Math.min( cpTotal, this.tracker.nextCheckpoint + this.tracker.lap * cpTotal )}/${cpTotal * ( r.closed ? r.def.laps : 1 )}` } );
		s.push( { label: 'Time', value: fmtTime( this.time ) } );
		if ( this.kind === 'trial' ) {

			const m = this.spot.route!.medals!;
			const next = m.find( ( x ) => this.time < x );
			s.push( { label: next === m[ 0 ] ? 'Gold' : next === m[ 1 ] ? 'Silver' : next === m[ 2 ] ? 'Bronze' : 'Medal', value: next ? fmtTime( next ) : '—' } );

		}

		return s;

	}

	private finishPlayer( dnf = false ): void {

		if ( this.done ) return;
		this.done = true;
		const ctx = this.ctx, def = this.spot.route!;
		const player = ctx.player().vehicle;
		player.inputEnabled = false;
		let medal = 0, reward = 0, newBest = false;
		const prev = ctx.career.record( def.id );
		if ( this.kind === 'race' ) {

			const place = dnf ? this.racers.length + 1 : this.place;
			reward = dnf ? 0 : Math.round( def.reward * PLACE_REWARD[ place - 1 ] * ( prev?.wins ? 0.6 : 1 ) );
			ctx.career.data.stats.races ++;
			if ( place === 1 && ! dnf ) ctx.career.data.stats.wins ++;
			newBest = ! dnf && ctx.career.submit( def.id, this.time, true, 4 - place, place === 1 );
			medal = dnf ? 0 : Math.max( 0, 4 - place );
			this.place = place;

		} else {

			const m = def.medals!;
			medal = dnf ? 0 : this.time <= m[ 0 ] ? 3 : this.time <= m[ 1 ] ? 2 : this.time <= m[ 2 ] ? 1 : 0;
			const frac = [ 0.15, 0.35, 0.6, 1 ][ medal ];
			const improved = medal > ( prev?.medal ?? 0 );
			reward = dnf ? 0 : Math.round( def.reward * frac * ( improved ? 1 : 0.3 ) );
			newBest = ! dnf && ctx.career.submit( def.id, this.time, true, medal );

		}

		this.gate.hide();
		this.nextGate.hide();
		ctx.sound( dnf ? 'fail' : 'cash' );
		ctx.hud.showBanner( dnf ? 'DNF' : this.kind === 'race' ? ( this.place === 1 ? 'YOU WIN' : `P${this.place}` ) : 'FINISH', fmtTime( this.time ), 2.2, dnf ? '#ff5a6a' : '#39ff7a' );
		setTimeout( () => ctx.finish( { spot: this.spot, kind: this.kind, place: this.place, racers: this.racers.length + 1, time: this.time, medal, reward, newBest, dnf } ), 2400 );

	}

	markers(): MinimapMarker[] {

		const r = this.route;
		const cp = r.points[ r.checkpoints[ Math.min( this.tracker.nextCheckpoint, r.checkpoints.length - 1 ) ] ];
		const m: MinimapMarker[] = [ { x: cp.x, z: cp.z, color: this.kind === 'race' ? '#ff2d95' : '#2ee6ff', size: 7 } ];
		for ( const rc of this.racers ) m.push( { x: rc.car.vehicle.position.x, z: rc.car.vehicle.position.z, color: '#ffd23b', size: 4.5 } );
		return m;

	}

	/** Route polyline for the minimap. */
	drawRoute( ctx: CanvasRenderingContext2D, toScreen: ( x: number, z: number ) => [ number, number ] ): void {

		ctx.strokeStyle = this.kind === 'race' ? 'rgba(255,45,149,.75)' : 'rgba(46,230,255,.75)';
		ctx.lineWidth = 4;
		ctx.beginPath();
		this.route.points.forEach( ( p, i ) => {

			if ( i % 3 ) return;
			const [ x, y ] = toScreen( p.x, p.z );
			if ( i === 0 ) ctx.moveTo( x, y );
			else ctx.lineTo( x, y );

		} );
		if ( this.route.closed ) ctx.closePath();
		ctx.stroke();

	}

	cars(): DriveCar[] {

		return this.racers.map( ( r ) => r.car );

	}

	resetPoint() {

		return { pos: this.lastCheckpointPos, heading: this.lastCheckpointHeading };

	}

	end(): void {

		for ( const r of this.racers ) r.car.dispose();
		this.racers.length = 0;
		this.ctx.carAudioRacer( null );
		this.gate.dispose();
		this.nextGate.dispose();
		this.line.removeFromParent();
		this.line.geometry.dispose();
		this.ctx.traffic.setActiveCount( 1 );
		this.ctx.player().vehicle.inputEnabled = true;

	}

}

// -------------------------------------------------- Drift challenge

export class DriftChallenge implements GameMode {

	readonly kind = 'drift';
	readonly spot: EventSpot;
	readonly scorer = new DriftScorer();
	readonly targets: [ number, number, number ];
	private ctx: ModeContext;
	private time = 60;
	private score = 0;
	private countdown = 3.6;
	private lastBeep = 4;
	private started = false;
	private done = false;
	private border: Mesh;
	private outside = 0;

	constructor( ctx: ModeContext, spot: EventSpot ) {

		this.ctx = ctx;
		this.spot = spot;
		const z = spot.zone!;
		this.targets = [ 3000, 7000, 12000 ].map( ( x ) => Math.round( x * ( 1 + ( spot.reward - 2000 ) / 4000 ) / 100 ) * 100 ) as [ number, number, number ];
		const half = z.size / 2 + 2;
		this.border = new Mesh( new RingGeometry( half * 1.3, half * 1.3 + 0.6, 4, 1 ).rotateX( - Math.PI / 2 ).rotateY( Math.PI / 4 ), new MeshBasicMaterial( { color: 0xffd23b, transparent: true, opacity: 0.8, blending: AdditiveBlending, depthWrite: false } ) );
		this.border.position.set( z.x, 0.06, z.z );
		ctx.scene.add( this.border );
		ctx.teleportPlayer( new Vector3( z.x, 0.6, z.z + z.size * 0.25 ), Math.PI );
		ctx.player().vehicle.inputEnabled = false;
		ctx.traffic.setActiveCount( 0.6 );
		this.scorer.onBank = ( points, kept ) => {

			if ( kept ) {

				this.score += points;
				ctx.hud.popup( `+${Math.round( points ).toLocaleString( 'en-US' )}`, '#ffd23b' );
				ctx.sound( 'combo', 0.6 );

			} else {

				ctx.hud.popup( 'CHAIN LOST', '#ff5a6a' );
				ctx.sound( 'fail', 0.5 );

			}

		};

		ctx.hud.showBanner( spot.name.toUpperCase(), `Gold ${this.targets[ 2 ].toLocaleString( 'en-US' )} pts`, 2 );

	}

	fixedUpdate(): void { /* no AI */ }

	update( dt: number ): void {

		const ctx = this.ctx;
		if ( ! this.started ) {

			this.countdown -= dt;
			const n = Math.ceil( this.countdown );
			if ( n < this.lastBeep && n >= 1 && n <= 3 ) {

				this.lastBeep = n;
				ctx.hud.showBanner( String( n ), '', 0.6, '#ffd23b' );
				ctx.sound( 'beep' );

			}

			if ( this.countdown <= 0 ) {

				this.started = true;
				ctx.player().vehicle.inputEnabled = true;
				ctx.hud.showBanner( 'DRIFT!', '', 0.8, '#ffd23b' );
				ctx.sound( 'go' );

			}

			ctx.hud.setEventStats( this.stats() );
			return;

		}

		if ( this.done ) return;
		this.time -= dt;
		const z = this.spot.zone!;
		const p = ctx.player().vehicle.position;
		const inside = Math.abs( p.x - z.x ) < z.size / 2 + 18 && Math.abs( p.z - z.z ) < z.size / 2 + 18;
		if ( ! inside ) {

			this.outside += dt;
			if ( this.outside > 0.5 && this.scorer.active ) {

				this.scorer.reset();
				ctx.hud.popup( 'STAY IN THE ZONE', '#ff5a6a' );

			}

		} else {

			this.outside = 0;
			this.scorer.update( dt, ctx.player() );

		}

		ctx.hud.setDrift( this.scorer.active && this.scorer.chain > 30 ? this.scorer.chain : null, this.scorer.multiplier );
		ctx.hud.setEventStats( this.stats() );
		if ( this.time <= 0 ) {

			if ( this.scorer.active && this.scorer.chain > 50 ) this.score += this.scorer.chain;
			this.scorer.reset();
			this.finish();

		}

	}

	private stats() {

		const next = this.targets.find( ( t ) => this.score < t );
		return [
			{ label: 'Time', value: Math.max( 0, this.time ).toFixed( 1 ) },
			{ label: 'Score', value: Math.round( this.score ).toLocaleString( 'en-US' ) },
			{ label: next === this.targets[ 0 ] ? 'Bronze' : next === this.targets[ 1 ] ? 'Silver' : 'Gold', value: ( next ?? this.targets[ 2 ] ).toLocaleString( 'en-US' ) }
		];

	}

	private finish(): void {

		this.done = true;
		const ctx = this.ctx;
		ctx.player().vehicle.inputEnabled = false;
		ctx.hud.setDrift( null );
		const s = Math.round( this.score );
		const medal = s >= this.targets[ 2 ] ? 3 : s >= this.targets[ 1 ] ? 2 : s >= this.targets[ 0 ] ? 1 : 0;
		const prev = ctx.career.record( this.spot.id );
		const improved = medal > ( prev?.medal ?? 0 );
		const reward = Math.round( this.spot.reward * [ 0.1, 0.35, 0.6, 1 ][ medal ] * ( improved ? 1 : 0.3 ) + s / 40 );
		const newBest = ctx.career.submit( this.spot.id, s, false, medal );
		ctx.career.data.stats.driftPoints += s;
		ctx.sound( medal ? 'cash' : 'fail' );
		ctx.hud.showBanner( 'TIME!', `${s.toLocaleString( 'en-US' )} pts`, 2.2, '#ffd23b' );
		setTimeout( () => ctx.finish( { spot: this.spot, kind: 'drift', score: s, medal, reward, newBest } ), 2400 );

	}

	markers(): MinimapMarker[] {

		const z = this.spot.zone!;
		return [ { x: z.x, z: z.z, color: '#ffd23b', size: 8 } ];

	}

	cars(): DriveCar[] {

		return [];

	}

	resetPoint() {

		const z = this.spot.zone!;
		return { pos: new Vector3( z.x, 0.6, z.z ), heading: Math.PI };

	}

	end(): void {

		this.border.removeFromParent();
		this.ctx.hud.setDrift( null );
		this.ctx.traffic.setActiveCount( 1 );
		this.ctx.player().vehicle.inputEnabled = true;

	}

}

export { carById };
