import { AnimationMixer, LoopOnce, LoopRepeat, type AnimationAction, type AnimationClip, type Object3D, type Bone } from 'three';
import { EventBus } from '../core/EventBus.ts';

export interface LocomotionSet {
	idle: string;
	walk?: string;
	run?: string;
	/** Speed ratio (0..1) at which walk is fully weighted. Default 0.45. */
	walkAt?: number;
}

export interface OverrideOptions {
	/** Loop the clip (default false = play once). */
	loop?: boolean;
	/** Cross-fade time in seconds. Default: animator.defaultFade. */
	fade?: number;
	timeScale?: number;
	/** Hold the last frame when a one-shot ends (e.g. death). Default false. */
	hold?: boolean;
	/** Called when a one-shot finishes. */
	onDone?: () => void;
}

/**
 * High level animation controller around three's AnimationMixer:
 *
 * - **Locomotion blend**: idle / walk / run weighted by a 0..1 speed, phase-synced.
 * - **Overrides**: one-shot or looping clips (jump, attack, wave, death) that cross-fade over
 *   locomotion and return to it automatically.
 * - Every weight change is eased over time, so transitions never pop.
 *
 * Clip names are matched case-insensitively; `aliases` maps your names to the asset's.
 */
export class CharacterAnimator {

	readonly mixer: AnimationMixer;
	readonly actions = new Map<string, AnimationAction>();
	readonly events = new EventBus<{ finished: string }>();
	defaultFade = 0.25;
	locomotion: LocomotionSet | null = null;
	speed = 0;
	private targetWeights = new Map<AnimationAction, number>();
	private weights = new Map<AnimationAction, number>();
	private fadeTimes = new Map<AnimationAction, number>();
	private override: { action: AnimationAction; options: OverrideOptions; name: string } | null = null;
	private aliases: Record<string, string>;
	private root: Object3D;

	constructor( root: Object3D, clips: AnimationClip[], options: { aliases?: Record<string, string>; defaultFade?: number } = {} ) {

		this.root = root;
		this.mixer = new AnimationMixer( root );
		this.aliases = Object.fromEntries( Object.entries( options.aliases ?? {} ).map( ( [ k, v ] ) => [ k.toLowerCase(), v.toLowerCase() ] ) );
		this.defaultFade = options.defaultFade ?? 0.25;
		for ( const clip of clips ) {

			const action = this.mixer.clipAction( clip );
			action.enabled = true;
			action.setEffectiveWeight( 0 );
			this.actions.set( clip.name.toLowerCase(), action );
			this.weights.set( action, 0 );

		}

		this.mixer.addEventListener( 'finished', ( e ) => {

			const action = e.action as AnimationAction;
			if ( this.override?.action === action ) {

				const { options, name } = this.override;
				if ( ! options.hold ) this.override = null;
				this.refreshTargets( options.fade );
				options.onDone?.();
				this.events.emit( 'finished', name );

			}

		} );

	}

	/** Names of all clips (lowercase). */
	get clipNames(): string[] {

		return [ ...this.actions.keys() ];

	}

	has( name: string ): boolean {

		return this.get( name ) !== undefined;

	}

	get( name: string ): AnimationAction | undefined {

		const n = name.toLowerCase();
		return this.actions.get( this.aliases[ n ] ?? n );

	}

	/** Enable the locomotion blend tree. Call `setSpeed` every frame. */
	setLocomotion( set: LocomotionSet ): void {

		this.locomotion = set;
		for ( const n of [ set.idle, set.walk, set.run ] ) {

			const a = n ? this.get( n ) : undefined;
			if ( a ) {

				a.setLoop( LoopRepeat, Infinity );
				a.play();

			}

		}

		this.refreshTargets();

	}

	/** 0 = idle, ~0.5 = walk, 1 = run. */
	setSpeed( speedRatio: number ): void {

		this.speed = Math.max( 0, Math.min( 1, speedRatio ) );
		if ( ! this.override ) this.refreshTargets();

	}

	/** Play a clip over locomotion. Returns false if the clip does not exist. */
	play( name: string, options: OverrideOptions = {} ): boolean {

		const action = this.get( name );
		if ( ! action ) return false;
		if ( this.override?.action === action && options.loop ) return true;
		action.reset();
		action.setLoop( options.loop ? LoopRepeat : LoopOnce, options.loop ? Infinity : 1 );
		action.clampWhenFinished = ! options.loop;
		action.timeScale = options.timeScale ?? 1;
		action.play();
		this.override = { action, options, name };
		this.refreshTargets( options.fade );
		return true;

	}

	/** Stop the current override and return to locomotion. */
	stop( fade = this.defaultFade ): void {

		this.override = null;
		this.refreshTargets( fade );

	}

	get current(): string | null {

		return this.override?.name ?? null;

	}

	private refreshTargets( fade = this.defaultFade ): void {

		for ( const a of this.actions.values() ) this.setTarget( a, 0, fade );
		if ( this.override ) {

			this.setTarget( this.override.action, 1, fade );
			return;

		}

		const set = this.locomotion;
		if ( ! set ) return;
		const idle = this.get( set.idle ), walk = set.walk ? this.get( set.walk ) : undefined, run = set.run ? this.get( set.run ) : undefined;
		const walkAt = set.walkAt ?? 0.45;
		const s = this.speed;
		let wi = 1, ww = 0, wr = 0;
		if ( walk && s > 0 ) {

			if ( s <= walkAt ) {

				ww = s / walkAt;
				wi = 1 - ww;

			} else if ( run ) {

				wr = ( s - walkAt ) / ( 1 - walkAt );
				ww = 1 - wr;
				wi = 0;

			} else {

				ww = 1;
				wi = 0;

			}

		}

		if ( idle ) this.setTarget( idle, wi, 0.15 );
		if ( walk ) this.setTarget( walk, ww, 0.15 );
		if ( run ) this.setTarget( run, wr, 0.15 );

	}

	private setTarget( action: AnimationAction, weight: number, fade: number ): void {

		this.targetWeights.set( action, weight );
		this.fadeTimes.set( action, Math.max( 1e-3, fade ) );
		if ( weight > 0 && ! action.isRunning() ) action.play();

	}

	update( dt: number ): void {

		for ( const [ action, target ] of this.targetWeights ) {

			let w = this.weights.get( action ) ?? 0;
			const step = dt / ( this.fadeTimes.get( action ) ?? this.defaultFade );
			w = w < target ? Math.min( target, w + step ) : Math.max( target, w - step );
			this.weights.set( action, w );
			action.setEffectiveWeight( w );
			if ( w === 0 && target === 0 && action !== this.override?.action && ! this.isLocomotion( action ) ) action.stop();

		}

		this.syncLocomotionPhase();
		this.mixer.update( dt );

	}

	private isLocomotion( action: AnimationAction ): boolean {

		const s = this.locomotion;
		if ( ! s ) return false;
		return [ s.idle, s.walk, s.run ].some( ( n ) => n && this.get( n ) === action );

	}

	/** Keep walk and run feet in phase so blending them never looks like skating. */
	private syncLocomotionPhase(): void {

		const s = this.locomotion;
		if ( ! s?.walk || ! s.run ) return;
		const walk = this.get( s.walk ), run = this.get( s.run );
		if ( ! walk || ! run ) return;
		const [ leader, follower ] = ( this.weights.get( walk ) ?? 0 ) >= ( this.weights.get( run ) ?? 0 ) ? [ walk, run ] : [ run, walk ];
		const phase = leader.time / leader.getClip().duration;
		follower.time = phase * follower.getClip().duration;

	}

	/** Find a bone by name (e.g. to attach a weapon to "Hand.R"). */
	findBone( name: string ): Bone | undefined {

		let found: Bone | undefined;
		this.root.traverse( ( o ) => {

			if ( ! found && ( o as Bone ).isBone && o.name.toLowerCase().includes( name.toLowerCase() ) ) found = o as Bone;

		} );
		return found;

	}

	attachToBone( boneName: string, object: Object3D ): boolean {

		const bone = this.findBone( boneName );
		if ( ! bone ) return false;
		bone.add( object );
		return true;

	}

	dispose(): void {

		this.mixer.stopAllAction();
		this.mixer.uncacheRoot( this.root );
		this.events.clear();

	}

}
