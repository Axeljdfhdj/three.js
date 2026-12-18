/**
 * DriveCar = physics Vehicle + detailed CarModel + CarFX, with crash handling (body dents,
 * sparks, sounds, camera shake). Used for the player and the AI racers.
 */
import { Vector3, type Scene } from 'three';
import type { PhysicsWorld } from '@gtk/physics';
import type { ParticleSystem } from '@gtk/effects';
import { Vehicle } from '../vehicles/Vehicle.ts';
import { CarModel, groundOffset } from '../vehicles/carModel.ts';
import type { CarSpec, UpgradeLevels } from '../vehicles/specs.ts';
import { CarFX, type SkidMarks } from './fx.ts';
import type { CarLookData } from './profile.ts';

const _p = new Vector3(), _d = new Vector3();

export interface CarDeps {
	scene: Scene;
	physics: PhysicsWorld;
	particles: ParticleSystem;
	skids: SkidMarks | null;
	detail: number;
	/** sound hook: (id, volume, position) */
	sound?: ( id: string, volume: number, at: Vector3 ) => void;
	shake?: ( amount: number ) => void;
}

export class DriveCar {

	readonly vehicle: Vehicle;
	readonly model: CarModel;
	readonly fx: CarFX;
	readonly isPlayer: boolean;
	/** seconds since the last impact (near-miss validation, drift chain breaks) */
	sinceImpact = 99;
	lastImpact = 0;
	private deps: CarDeps;

	constructor( deps: CarDeps, spec: CarSpec, look: CarLookData, upgrades: UpgradeLevels, pos: Vector3, heading: number, isPlayer: boolean, damage = 0 ) {

		this.deps = deps;
		this.isPlayer = isPlayer;
		this.vehicle = new Vehicle( deps.physics, spec, pos, heading, upgrades );
		this.vehicle.damage = damage;
		this.model = new CarModel( spec, { paint: look.paint, rim: look.rimStyle, glow: look.glow }, { headlight: isPlayer } );
		this.model.setRims( look.rimStyle, look.rimColor );
		this.vehicle.object.add( this.model.root );
		deps.scene.add( this.vehicle.object );
		this.fx = new CarFX( deps.particles, this.vehicle, this.model, deps.skids, deps.detail );
		if ( damage > 0.05 ) this.applyStoredDamage( damage );
		this.vehicle.events.on( 'impact', ( { strength, dir } ) => this.onImpact( strength, dir ) );
		this.vehicle.events.on( 'landed', ( { airTime } ) => {

			if ( airTime > 0.35 ) deps.sound?.( 'bump', Math.min( 1, airTime ), this.vehicle.position );

		} );

	}

	private applyStoredDamage( d: number ): void {

		// re-create visible dents for a damaged car loaded from the save
		const L = this.vehicle.spec.body.length;
		const pts = [ [ 0, 0.5, L * 0.45 ], [ 0.7, 0.5, - L * 0.2 ], [ - 0.7, 0.6, L * 0.1 ], [ 0, 0.5, - L * 0.45 ] ];
		for ( let i = 0; i < Math.ceil( d * 6 ); i ++ ) {

			const [ x, y, z ] = pts[ i % pts.length ];
			this.model.dent( _p.set( x, y + groundOffset( this.vehicle.spec ), z ), _d.set( - x, 0, - z ).normalize(), 12 );

		}

	}

	private onImpact( strength: number, dir: Vector3 ): void {

		this.sinceImpact = 0;
		this.lastImpact = strength;
		const v = this.vehicle, spec = v.spec;
		// contact point: opposite to the velocity change, on the body surface
		const local = _p.set( - dir.x * spec.body.width * 0.5, 0.55 + groundOffset( spec ) + 0.4, - dir.z * spec.body.length * 0.5 );
		this.model.dent( local, _d.copy( dir ).normalize(), strength );
		const world = v.object.localToWorld( local.clone() );
		if ( strength > 4 ) this.fx.sparks( world, strength );
		const vol = Math.min( 1, strength / 18 );
		if ( strength > 9 ) {

			this.deps.sound?.( 'crash', vol, world );
			if ( strength > 14 ) this.deps.sound?.( 'glass', vol * 0.8, world );

		} else this.deps.sound?.( strength > 5 ? 'bump' : 'scrape', Math.max( 0.25, vol ), world );
		if ( this.isPlayer ) this.deps.shake?.( Math.min( 0.7, strength / 22 ) );

	}

	update( dt: number, camQuat: { x: number; y: number; z: number; w: number }, time: number ): void {

		this.sinceImpact += dt;
		this.model.update( this.vehicle, camQuat, time );
		this.fx.update( dt );

	}

	dispose(): void {

		this.fx.dispose();
		this.vehicle.object.removeFromParent();
		this.vehicle.dispose();
		this.model.dispose();

	}

}
