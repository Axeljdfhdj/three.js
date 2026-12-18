import { h } from './dom.ts';
import { Screen } from './Screen.ts';
import type { Settings } from './Settings.ts';
import type { Inventory } from '../gameplay/Inventory.ts';

export interface MenuItem {
	label: string;
	action: () => void;
	primary?: boolean;
	danger?: boolean;
	disabled?: boolean;
	/** Small right-aligned text (e.g. a key hint or "NEW"). */
	hint?: string;
}

/** Title + vertical button list. Used for main menu, pause menu, game over... */
export class MenuScreen extends Screen {

	constructor( public title: string, public items: MenuItem[], public options: { subtitle?: string; footer?: string; pauseGame?: boolean; dim?: boolean; canGoBack?: boolean; onBack?: () => void } = {} ) {

		super();
		this.pauseGame = options.pauseGame ?? true;
		this.dim = options.dim ?? true;

	}

	build(): HTMLElement {

		return h( 'div', null, h( 'div', { class: 'gtk-panel' },
			h( 'h1', { class: 'gtk-title' }, this.title ),
			this.options.subtitle ? h( 'p', { class: 'gtk-subtitle' }, this.options.subtitle ) : null,
			h( 'div', { class: 'gtk-menu' }, this.items.map( ( item ) => h( 'button', {
				class: `gtk-btn${item.primary ? ' gtk-primary' : ''}${item.danger ? ' gtk-danger' : ''}`,
				disabled: item.disabled, tabIndex: - 1, dataset: { nav: '' }, onclick: () => item.action()
			}, h( 'span', null, item.label ), item.hint ? h( 'span', { style: { opacity: '.6', fontSize: '12px' } }, item.hint ) : null ) ) ),
			this.options.footer ? h( 'p', { class: 'gtk-hint' }, this.options.footer ) : null
		) );

	}

	override onBack(): void {

		if ( this.options.onBack ) this.options.onBack();
		else if ( this.options.canGoBack !== false ) this.ui.pop();

	}

}

export type SettingField<T> =
	| { type: 'slider'; key: keyof T & string; label: string; min: number; max: number; step?: number; format?: ( v: number ) => string }
	| { type: 'toggle'; key: keyof T & string; label: string }
	| { type: 'select'; key: keyof T & string; label: string; options: { value: string; label: string }[] }
	| { type: 'header'; label: string };

/** Auto-generated settings form bound to a {@link Settings} store. Changes apply live. */
export class SettingsScreen<T extends Record<string, number | boolean | string>> extends Screen {

	constructor( public settings: Settings<Record<string, number | boolean | string>, T>, public fields: SettingField<T>[], public title = 'Settings' ) {

		super();

	}

	build(): HTMLElement {

		const s = this.settings;
		const rows = this.fields.map( ( f ) => {

			if ( f.type === 'header' ) return h( 'div', { class: 'gtk-bar-label', style: { marginTop: '14px' } }, f.label );
			if ( f.type === 'slider' ) {

				const fmt = f.format ?? ( ( v: number ) => ( f.max <= 1 ? Math.round( v * 100 ) + '%' : String( v ) ) );
				const value = h( 'span', { class: 'gtk-value' }, fmt( s.get( f.key ) as number ) );
				const input = h( 'input', { class: 'gtk-range', type: 'range', min: f.min, max: f.max, step: f.step ?? 0.05, value: s.get( f.key ) as number,
					oninput: ( e: Event ) => {

						const v = Number( ( e.target as HTMLInputElement ).value );
						s.set( f.key, v as T[ typeof f.key ] );
						value.textContent = fmt( v );

					} } );
				return h( 'div', { class: 'gtk-row', dataset: { nav: '' } }, h( 'label', null, f.label ), h( 'div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } }, input, value ) );

			}

			if ( f.type === 'toggle' ) {

				const btn = h( 'button', { class: `gtk-toggle${s.get( f.key ) ? ' gtk-on' : ''}`, tabIndex: - 1, onclick: ( e: Event ) => {

					e.stopPropagation();
					const v = ! s.get( f.key );
					s.set( f.key, v as T[ typeof f.key ] );
					btn.classList.toggle( 'gtk-on', v );

				} } );
				const row = h( 'div', { class: 'gtk-row', dataset: { nav: '' }, onclick: () => btn.click() }, h( 'label', null, f.label ), btn );
				return row;

			}

			const select = h( 'select', { class: 'gtk-select', onchange: ( e: Event ) => s.set( f.key, ( e.target as HTMLSelectElement ).value as T[ typeof f.key ] ) },
				f.options.map( ( o ) => h( 'option', { value: o.value, selected: s.get( f.key ) === o.value }, o.label ) ) );
			return h( 'div', { class: 'gtk-row', dataset: { nav: '' } }, h( 'label', null, f.label ), select );

		} );

		return h( 'div', null, h( 'div', { class: 'gtk-panel', style: { minWidth: 'min(480px, 92vw)' } },
			h( 'h2', { class: 'gtk-h2' }, this.title ),
			...rows,
			h( 'div', { class: 'gtk-btn-row', style: { marginTop: '22px' } },
				h( 'button', { class: 'gtk-btn', tabIndex: - 1, dataset: { nav: '' }, onclick: () => {

					s.reset();
					this.ui.pop();
					this.ui.push( new SettingsScreen( this.settings, this.fields, this.title ) );

				} }, 'Reset' ),
				h( 'button', { class: 'gtk-btn gtk-primary', tabIndex: - 1, dataset: { nav: '' }, onclick: () => this.ui.pop() }, 'Done' ) )
		) );

	}

}

/** Modal yes / no dialog. Use `ConfirmDialog.ask( ui, ... )` for a promise. */
export class ConfirmDialog extends Screen {

	private resolve!: ( v: boolean ) => void;
	readonly result: Promise<boolean>;

	constructor( public title: string, public text: string, public labels: { confirm?: string; cancel?: string; danger?: boolean } = {} ) {

		super();
		this.result = new Promise( ( r ) => ( this.resolve = r ) );

	}

	static ask( ui: { push( s: Screen ): Screen }, title: string, text: string, labels?: ConfirmDialog[ 'labels' ] ): Promise<boolean> {

		const d = new ConfirmDialog( title, text, labels );
		ui.push( d );
		return d.result;

	}

	build(): HTMLElement {

		const done = ( v: boolean ) => {

			this.ui.pop( this );
			this.resolve( v );

		};

		return h( 'div', null, h( 'div', { class: 'gtk-panel' },
			h( 'h2', { class: 'gtk-h2' }, this.title ),
			h( 'p', { class: 'gtk-dialog-text' }, this.text ),
			h( 'div', { class: 'gtk-btn-row' },
				h( 'button', { class: 'gtk-btn', tabIndex: - 1, dataset: { nav: '' }, onclick: () => done( false ) }, this.labels.cancel ?? 'Cancel' ),
				h( 'button', { class: `gtk-btn ${this.labels.danger ? 'gtk-danger' : 'gtk-primary'}`, tabIndex: - 1, dataset: { nav: '' }, onclick: () => done( true ) }, this.labels.confirm ?? 'OK' ) )
		) );

	}

	override onBack(): void {

		this.ui.pop( this );
		this.resolve( false );

	}

}

/** Loading screen with progress bar and rotating tips. */
export class LoadingScreen extends Screen {

	override dim = false;
	private bar!: HTMLDivElement;
	private label!: HTMLParagraphElement;
	private tipEl!: HTMLParagraphElement;
	private tipTimer = 0;
	private tipIndex = 0;

	constructor( public title = 'Loading', public tips: string[] = [] ) {

		super();

	}

	build(): HTMLElement {

		this.bar = h( 'div' );
		this.label = h( 'p', { class: 'gtk-subtitle', style: { margin: '0' } }, '0%' );
		this.tipEl = h( 'p', { class: 'gtk-hint', style: { maxWidth: '520px' } }, this.tips[ 0 ] ?? '' );
		return h( 'div', { class: 'gtk-loading' }, h( 'h1', { class: 'gtk-title' }, this.title ), h( 'div', { class: 'gtk-progress' }, this.bar ), this.label, this.tipEl );

	}

	setProgress( ratio: number, text?: string ): void {

		this.bar.style.width = `${Math.round( Math.max( 0, Math.min( 1, ratio ) ) * 100 )}%`;
		this.label.textContent = text ?? `${Math.round( ratio * 100 )}%`;

	}

	override update( dt: number ): void {

		if ( this.tips.length < 2 ) return;
		this.tipTimer += dt;
		if ( this.tipTimer > 4 ) {

			this.tipTimer = 0;
			this.tipIndex = ( this.tipIndex + 1 ) % this.tips.length;
			this.tipEl.textContent = this.tips[ this.tipIndex ];

		}

	}

	override onBack(): void { /* not closable */ }

}

/**
 * Grid inventory with drag & drop (mouse / touch), keyboard / gamepad navigation, tooltips,
 * sort and a "use" callback (click / Enter on a slot).
 */
export class InventoryScreen extends Screen {

	private grid!: HTMLDivElement;
	private tooltip!: HTMLDivElement;
	private unsubscribe?: () => void;
	private dragFrom = - 1;

	constructor( public inventory: Inventory, public options: { title?: string; columns?: number; onUse?: ( index: number ) => void } = {} ) {

		super();
		this.navColumns = options.columns ?? 6;

	}

	build(): HTMLElement {

		this.grid = h( 'div', { class: 'gtk-grid', style: `--gtk-cols: ${this.options.columns ?? 6}` } );
		this.tooltip = h( 'div', { class: 'gtk-tooltip' }, 'Select an item' );
		const weight = this.inventory.maxWeight < Infinity;
		const header = h( 'div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' } },
			h( 'h2', { class: 'gtk-h2', style: { margin: '0' } }, this.options.title ?? 'Inventory' ),
			h( 'button', { class: 'gtk-btn', style: { padding: '6px 12px', fontSize: '13px' }, tabIndex: - 1, onclick: () => this.inventory.sort() }, 'Sort' ) );
		const el = h( 'div', null, h( 'div', { class: 'gtk-panel' }, header, this.grid, this.tooltip,
			weight ? h( 'p', { class: 'gtk-hint', dataset: { weight: '' } } ) : null,
			h( 'p', { class: 'gtk-hint' }, 'Drag to move · Click / Enter to use · Esc / B to close' ) ) );
		this.render();
		this.unsubscribe = this.inventory.events.on( 'changed', () => this.render() );
		return el;

	}

	override onHide(): void {

		this.unsubscribe?.();

	}

	private render(): void {

		const inv = this.inventory;
		const focusedIndex = this.ui?.focusedElement?.dataset.slot;
		this.grid.replaceChildren( ...inv.slots.map( ( s, i ) => {

			const def = s ? inv.registry.get( s.id ) : null;
			const slot = h( 'div', {
				class: `gtk-slot${def?.rarity ? ' gtk-rarity-' + def.rarity : ''}`, draggable: !! s, dataset: { nav: '', slot: String( i ) },
				onclick: () => {

					if ( s ) this.options.onUse?.( i );

				},
				onmouseenter: () => this.showTooltip( i ),
				ondragstart: () => ( this.dragFrom = i ),
				ondragover: ( e: DragEvent ) => {

					e.preventDefault();
					slot.classList.add( 'gtk-drag-over' );

				},
				ondragleave: () => slot.classList.remove( 'gtk-drag-over' ),
				ondrop: ( e: DragEvent ) => {

					e.preventDefault();
					if ( this.dragFrom >= 0 ) inv.move( this.dragFrom, i );
					this.dragFrom = - 1;

				}
			}, def?.icon ?? '', s && s.count > 1 ? h( 'span', { class: 'gtk-count' }, String( s.count ) ) : null );
			return slot;

		} ) );
		const w = this.el?.querySelector<HTMLElement>( '[data-weight]' );
		if ( w ) w.textContent = `Weight ${inv.totalWeight.toFixed( 1 )} / ${inv.maxWeight}`;
		if ( focusedIndex ) this.grid.querySelector( `[data-slot="${focusedIndex}"]` )?.classList.add( 'gtk-focus' );

	}

	private showTooltip( i: number ): void {

		const s = this.inventory.slots[ i ];
		if ( ! s ) {

			this.tooltip.textContent = 'Empty slot';
			return;

		}

		const d = this.inventory.registry.get( s.id );
		this.tooltip.replaceChildren( h( 'b', null, `${d.icon ?? ''} ${d.name}` ), s.count > 1 ? ` ×${s.count}` : '', h( 'br' ),
			d.rarity ? h( 'span', { style: { textTransform: 'capitalize' } }, d.rarity + ' · ' ) : '', d.category ?? '', h( 'br' ), d.description ?? '' );

	}

	override update(): void {

		const el = this.ui.focusedElement;
		if ( el?.dataset.slot ) this.showTooltip( Number( el.dataset.slot ) );

	}

}
