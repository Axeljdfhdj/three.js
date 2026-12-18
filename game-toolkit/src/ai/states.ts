import { Vector3 } from 'three';
import { State } from 'yuka';
import type { NPC } from './NPC.ts';

/** Base class giving states a `name` (shown in debug UI and NPC `state` events). */
export abstract class NPCState extends State<NPC> {

	abstract readonly name: string;

}

/** Stand still for a random duration, then go to `next`. */
export class IdleState extends NPCState {

	readonly name = 'idle';
	constructor( public next = 'patrol', public duration: [ number, number ] = [ 1.5, 3.5 ] ) {

		super();

	}

	private wait = 0;
	override enter( npc: NPC ): void {

		npc.stop();
		this.wait = this.duration[ 0 ] + Math.random() * ( this.duration[ 1 ] - this.duration[ 0 ] );

	}

	override execute( npc: NPC ): void {

		if ( npc.canSeeTarget && npc.brain.states.has( 'chase' ) ) npc.brain.changeTo( 'chase' );
		else if ( npc.stateTime > this.wait ) npc.brain.changeTo( this.next );

	}

}

/**
 * Visit waypoints in order (or random navmesh points near home if `randomPoint` is given),
 * idling briefly at each. Switches to `chase` on sight.
 */
export class PatrolState extends NPCState {

	readonly name = 'patrol';
	private index = 0;
	constructor( public waypoints: Vector3[] = [], public randomPoint?: ( around: Vector3 ) => Vector3 | null, public radius = 12 ) {

		super();

	}

	override enter( npc: NPC ): void {

		npc.maxSpeed = ( npc.blackboard.walkSpeed as number ) ?? 2;
		this.goNext( npc );

	}

	private goNext( npc: NPC ): void {

		let target: Vector3 | null = null;
		if ( this.waypoints.length ) {

			target = this.waypoints[ this.index % this.waypoints.length ];
			this.index ++;

		} else if ( this.randomPoint ) target = this.randomPoint( npc.home );
		if ( ! target || ! npc.moveTo( target ) ) npc.startWander();

	}

	override execute( npc: NPC ): void {

		if ( npc.canSeeTarget && npc.brain.states.has( 'chase' ) ) return void npc.brain.changeTo( 'chase' );
		if ( npc.hasArrived ) npc.brain.changeTo( npc.brain.states.has( 'idle' ) ? 'idle' : 'patrol' );
		// Wandering fallback: re-plan periodically.
		if ( npc.wander.active && npc.stateTime > 5 ) this.goNext( npc );

	}

}

/** Follow the target using the navmesh, re-planning periodically. */
export class ChaseState extends NPCState {

	readonly name = 'chase';
	private replan = 0;
	constructor( public attackRange = 1.8, public giveUpAfter = 2.5 ) {

		super();

	}

	override enter( npc: NPC ): void {

		npc.maxSpeed = ( npc.blackboard.runSpeed as number ) ?? 4.5;
		this.replan = 0;

	}

	override execute( npc: NPC ): void {

		if ( ! npc.target ) return void npc.brain.changeTo( 'patrol' );
		if ( npc.targetDistance <= this.attackRange && npc.canSeeTarget && npc.brain.states.has( 'attack' ) ) return void npc.brain.changeTo( 'attack' );
		if ( npc.timeSinceSeen > this.giveUpAfter ) return void npc.brain.changeTo( npc.brain.states.has( 'search' ) ? 'search' : 'patrol' );
		this.replan -= npc.delta;
		if ( this.replan <= 0 || npc.hasArrived ) {

			this.replan = 0.4;
			if ( ! npc.moveTo( npc.lastKnownTargetPosition ) ) npc.seekPoint( npc.lastKnownTargetPosition );

		}

	}

}

/** Stop, face the target and call `onAttack` every `cooldown` seconds while in range. */
export class AttackState extends NPCState {

	readonly name = 'attack';
	private timer = 0;
	constructor( public onAttack: ( npc: NPC ) => void, public range = 2.2, public cooldown = 1.2 ) {

		super();

	}

	override enter( npc: NPC ): void {

		npc.stop();
		this.timer = 0.3;

	}

	override execute( npc: NPC ): void {

		if ( ! npc.target || npc.targetDistance > this.range || ! npc.canSeeTarget ) return void npc.brain.changeTo( 'chase' );
		npc.faceTowards( npc.target.position );
		this.timer -= npc.delta;
		if ( this.timer <= 0 ) {

			this.timer = this.cooldown;
			this.onAttack( npc );

		}

	}

}

/** Go to the last known target position and look around before giving up. */
export class SearchState extends NPCState {

	readonly name = 'search';
	constructor( public duration = 6 ) {

		super();

	}

	override enter( npc: NPC ): void {

		npc.maxSpeed = ( npc.blackboard.walkSpeed as number ) ?? 2;
		npc.moveTo( npc.lastKnownTargetPosition );

	}

	override execute( npc: NPC ): void {

		if ( npc.canSeeTarget ) return void npc.brain.changeTo( 'chase' );
		if ( npc.hasArrived && ! npc.wander.active ) npc.startWander();
		if ( npc.stateTime > this.duration ) npc.brain.changeTo( 'patrol' );

	}

}

/** Run away from the target until far enough, then return to `next`. */
export class FleeState extends NPCState {

	readonly name = 'flee';
	constructor( public safeDistance = 18, public next = 'patrol' ) {

		super();

	}

	override enter( npc: NPC ): void {

		npc.maxSpeed = ( npc.blackboard.runSpeed as number ) ?? 5;

	}

	override execute( npc: NPC ): void {

		if ( ! npc.target || npc.targetDistance > this.safeDistance ) return void npc.brain.changeTo( this.next );
		npc.fleeFrom( npc.target.position );

	}

}

/** Aimless wandering (ambient wildlife, villagers). Switches to `flee` on sight if available. */
export class WanderState extends NPCState {

	readonly name = 'wander';
	override enter( npc: NPC ): void {

		npc.maxSpeed = ( npc.blackboard.walkSpeed as number ) ?? 1.5;
		npc.startWander();

	}

	override execute( npc: NPC ): void {

		if ( npc.canSeeTarget && npc.targetDistance < 6 && npc.brain.states.has( 'flee' ) ) npc.brain.changeTo( 'flee' );
		// Leash: return home when straying too far.
		if ( npc.getPosition().distanceTo( npc.home ) > ( ( npc.blackboard.leash as number ) ?? 15 ) ) npc.moveTo( npc.home );
		else if ( npc.hasArrived && ! npc.wander.active ) npc.startWander();

	}

}

/**
 * Wire a classic guard: patrol ⇄ idle → chase → attack → search → patrol.
 */
export function createGuardBrain( npc: NPC, options: { waypoints?: Vector3[]; randomPoint?: ( around: Vector3 ) => Vector3 | null; onAttack: ( npc: NPC ) => void; attackRange?: number } ): void {

	const b = npc.brain;
	b.add( 'idle', new IdleState( 'patrol' ) );
	b.add( 'patrol', new PatrolState( options.waypoints, options.randomPoint ) );
	b.add( 'chase', new ChaseState( ( options.attackRange ?? 1.8 ) - 0.2 ) );
	b.add( 'attack', new AttackState( options.onAttack, options.attackRange ?? 1.8 ) );
	b.add( 'search', new SearchState() );
	b.changeTo( 'patrol' );

}

/** Wire a skittish animal / villager: wander → flee when the target is close. */
export function createCritterBrain( npc: NPC ): void {

	npc.brain.add( 'wander', new WanderState() );
	npc.brain.add( 'flee', new FleeState( 14, 'wander' ) );
	npc.brain.changeTo( 'wander' );

}
