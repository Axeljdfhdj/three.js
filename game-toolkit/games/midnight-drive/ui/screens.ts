/**
 * Midnight Drive menus built on the toolkit Screen stack: animated main menu, garage
 * (cars, upgrades, paint, rims, underglow, repair), event browser, event intro, pause,
 * results and controls help. Styling: neon synthwave on top of the toolkit theme.
 */
import { Screen, h } from '@gtk/ui';
import { CARS, GLOWS, PAINTS, RIMS, UPGRADES, carById, type CarSpec } from '../vehicles/specs.ts';
import { Career } from '../game/profile.ts';
import { fmtTime, MEDAL_NAMES, type EventResult, type EventSpot } from '../game/modes.ts';

export const THEME = {
	accent: '#ff2d95', accent2: '#2ee6ff', text: '#f4f2ff', muted: '#a49dc4', panel: 'rgba(12, 8, 28, 0.86)', panelBorder: 'rgba(255, 45, 149, 0.28)',
	font: '"Trebuchet MS", "Segoe UI", system-ui, -apple-system, sans-serif', radius: '16px'
};

const CSS = /* css */`
.gtk-screen.md-menu { position: absolute; inset: 0; display: flex; flex-direction: column; justify-content: center; align-items: flex-start; padding: 0 max(6vw, env(safe-area-inset-left)); pointer-events: auto;
	background: linear-gradient(90deg, rgba(6,3,18,.92) 0%, rgba(6,3,18,.55) 42%, rgba(6,3,18,0) 70%); }
.md-logo { font-size: clamp(42px, 8.5vw, 104px); font-weight: 900; font-style: italic; line-height: .9; letter-spacing: .02em; margin: 0 0 8px; color: #fff;
	text-shadow: 0 0 12px #ff2d95, 0 0 32px #ff2d95, 0 0 64px #b0127a; animation: md-flicker 6s infinite; }
.md-logo span { display: block; color: #2ee6ff; text-shadow: 0 0 12px #2ee6ff, 0 0 30px #1aa3ff; font-size: .62em; letter-spacing: .32em; font-style: normal; animation: md-flicker 7.3s infinite 1.2s; }
@keyframes md-in { from { opacity: 0; transform: translateX(-60px) } to { opacity: 1; transform: none } }
.md-anim { animation: md-in .55s cubic-bezier(.2,.8,.2,1) both; }
@keyframes md-flicker { 0%, 18%, 22%, 25%, 53%, 57%, 100% { opacity: 1 } 20%, 24%, 55% { opacity: .45 } }
.md-tag { color: #a49dc4; letter-spacing: .3em; font-size: 12px; text-transform: uppercase; margin: 6px 0 28px; }
.md-items { display: flex; flex-direction: column; gap: 10px; width: min(340px, 80vw); }
.md-item { appearance: none; text-align: left; border: 0; border-left: 3px solid transparent; background: linear-gradient(90deg, rgba(255,255,255,.06), rgba(255,255,255,0)); color: #f4f2ff;
	font: 800 20px var(--gtk-font); letter-spacing: .12em; text-transform: uppercase; padding: 12px 18px; cursor: pointer; transition: all .15s; display: flex; justify-content: space-between; align-items: center; }
.md-item small { font: 600 11px var(--gtk-font); letter-spacing: .16em; color: #a49dc4; }
.md-item:hover, .md-item.gtk-focus { border-left-color: #ff2d95; background: linear-gradient(90deg, rgba(255,45,149,.35), rgba(255,45,149,0)); padding-left: 26px; text-shadow: 0 0 12px rgba(255,45,149,.8); }
.md-item.md-primary { color: #2ee6ff; }
.md-foot { position: absolute; bottom: max(16px, env(safe-area-inset-bottom)); left: max(6vw, env(safe-area-inset-left)); color: #a49dc4; font-size: 12px; letter-spacing: .14em; }
.md-grid { position: absolute; left: 0; right: 0; bottom: 0; height: 34vh; pointer-events: none; perspective: 300px; overflow: hidden; opacity: .55; mask-image: linear-gradient(transparent, #000 60%); -webkit-mask-image: linear-gradient(transparent, #000 60%); }
.md-grid::before { content: ''; position: absolute; left: -50%; right: -50%; top: 0; bottom: -100%; transform: rotateX(62deg);
	background-image: linear-gradient(rgba(255,45,149,.7) 2px, transparent 2px), linear-gradient(90deg, rgba(255,45,149,.7) 2px, transparent 2px); background-size: 60px 60px; animation: md-grid 1.2s linear infinite; }
@keyframes md-grid { from { background-position: 0 0 } to { background-position: 0 60px } }
.md-side { position: absolute; top: 0; bottom: 0; left: 0; width: min(440px, 100vw); padding: max(18px, env(safe-area-inset-top)) 20px 18px max(20px, env(safe-area-inset-left)); pointer-events: auto;
	background: linear-gradient(90deg, rgba(8,5,22,.95), rgba(8,5,22,.82)); border-right: 1px solid rgba(255,45,149,.3); overflow-y: auto; display: flex; flex-direction: column; gap: 10px; }
.md-h { font: 900 italic 30px var(--gtk-font); margin: 0; color: #fff; text-shadow: 0 0 14px rgba(255,45,149,.8); letter-spacing: .04em; }
.md-cash { color: #7dffb0; font-weight: 800; font-size: 18px; }
.md-tabs { display: flex; gap: 6px; flex-wrap: wrap; }
.md-tab { appearance: none; border: 1px solid rgba(255,255,255,.16); background: rgba(255,255,255,.04); color: #cfc8ee; padding: 7px 11px; border-radius: 8px; font: 700 12px var(--gtk-font); letter-spacing: .1em; cursor: pointer; }
.md-tab.md-on { background: #ff2d95; border-color: #ff2d95; color: #160418; }
.md-tab.gtk-focus { outline: 2px solid #2ee6ff; }
.md-list { display: flex; flex-direction: column; gap: 8px; }
.md-card { appearance: none; text-align: left; border: 1px solid rgba(255,255,255,.12); background: rgba(255,255,255,.04); border-radius: 12px; padding: 10px 12px; color: #f4f2ff; cursor: pointer; font: 14px var(--gtk-font); }
.md-card:hover, .md-card.gtk-focus { border-color: #2ee6ff; background: rgba(46,230,255,.1); }
.md-card.md-sel { border-color: #ff2d95; box-shadow: 0 0 0 1px #ff2d95 inset; }
.md-card b { font-size: 16px; letter-spacing: .04em; }
.md-card .md-r { float: right; font-weight: 700; color: #a49dc4; }
.md-card .md-r.md-ok { color: #7dffb0; }
.md-card p { margin: 4px 0 0; color: #a49dc4; font-size: 12px; }
.md-statrow { display: grid; grid-template-columns: 76px 1fr; align-items: center; gap: 8px; font-size: 11px; letter-spacing: .14em; color: #a49dc4; }
.md-statbar { height: 7px; background: rgba(255,255,255,.1); border-radius: 4px; overflow: hidden; }
.md-statbar i { display: block; height: 100%; background: linear-gradient(90deg, #2ee6ff, #ff2d95); border-radius: 4px; transition: width .35s; }
.md-pips { display: inline-flex; gap: 4px; margin-left: 8px; vertical-align: middle; }
.md-pips i { width: 14px; height: 6px; border-radius: 2px; background: rgba(255,255,255,.15); }
.md-pips i.md-on { background: #2ee6ff; box-shadow: 0 0 6px #2ee6ff; }
.md-swatches { display: flex; flex-wrap: wrap; gap: 8px; }
.md-sw { width: 40px; height: 40px; border-radius: 50%; border: 2px solid rgba(255,255,255,.25); cursor: pointer; }
.md-sw.md-sel, .md-sw.gtk-focus { border-color: #fff; box-shadow: 0 0 0 3px #ff2d95; }
.md-btn { appearance: none; border: 0; border-radius: 10px; padding: 12px 16px; font: 800 15px var(--gtk-font); letter-spacing: .12em; text-transform: uppercase; cursor: pointer;
	background: linear-gradient(90deg, #ff2d95, #b02dff); color: #fff; }
.md-btn.md-ghost { background: rgba(255,255,255,.07); border: 1px solid rgba(255,255,255,.2); }
.md-btn:disabled { opacity: .4; cursor: default; }
.md-btn.gtk-focus { outline: 2px solid #2ee6ff; outline-offset: 2px; }
.md-row2 { display: flex; gap: 8px; margin-top: auto; padding-top: 8px; }
.md-row2 > * { flex: 1; }
.md-center { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: auto; }
.md-panel { background: rgba(12,8,28,.9); border: 1px solid rgba(255,45,149,.35); border-radius: 18px; padding: 24px 28px; width: min(520px, 92vw); max-height: 92vh; overflow-y: auto;
	box-shadow: 0 0 40px rgba(255,45,149,.2); display: flex; flex-direction: column; gap: 10px; }
.md-big { font: 900 italic clamp(34px, 7vw, 60px) var(--gtk-font); text-align: center; margin: 0; color: #fff; text-shadow: 0 0 18px #ff2d95; }
.md-kv { display: flex; justify-content: space-between; border-bottom: 1px solid rgba(255,255,255,.08); padding: 7px 2px; font-size: 15px; }
.md-kv span:first-child { color: #a49dc4; }
.md-medal { display: inline-block; width: 12px; height: 12px; border-radius: 50%; margin-right: 6px; vertical-align: -1px; }
.md-kbd { display: inline-block; min-width: 26px; text-align: center; padding: 2px 7px; border-radius: 6px; background: rgba(255,255,255,.12); border: 1px solid rgba(255,255,255,.25); font: 700 12px system-ui; margin: 0 2px; }
@media (max-width: 600px) and (orientation: portrait) {
	.md-side { top: auto; bottom: 0; height: 56vh; width: 100vw; border-right: 0; border-top: 1px solid rgba(255,45,149,.3); padding: 14px 16px max(14px, env(safe-area-inset-bottom)); border-radius: 18px 18px 0 0; }
	.gtk-screen.md-menu { justify-content: flex-end; padding-bottom: max(54px, env(safe-area-inset-bottom)); background: linear-gradient(0deg, rgba(6,3,18,.95) 0%, rgba(6,3,18,.6) 55%, rgba(6,3,18,0) 80%); }
	.md-logo { font-size: 56px; }
	.md-items { width: 100%; }
}
@media (max-height: 480px) { .md-foot { display: none; } .gtk-screen.md-menu { justify-content: flex-start; padding-top: max(14px, env(safe-area-inset-top)); } .md-item { padding: 7px 16px; font-size: 15px; } .md-items { gap: 6px; } .md-logo { font-size: 44px; } .md-tag { margin-bottom: 10px; } .md-side { width: min(380px, 56vw); padding-top: max(10px, env(safe-area-inset-top)); gap: 7px; } .md-h { font-size: 22px; } .md-card { padding: 7px 10px; } .md-panel { padding: 14px 18px; gap: 6px; } .md-kv { padding: 4px 2px; font-size: 13px; } .md-btn { padding: 9px 12px; } }
`;

let styled = false;
function style(): void {

	if ( styled ) return;
	styled = true;
	document.head.append( h( 'style', null, CSS ) );

}

const MEDAL_COLORS = [ '#555', '#cd7f32', '#c0c0c0', '#ffd700' ];
const money = ( n: number ) => '$' + Math.round( n ).toLocaleString( 'en-US' );
const hex = ( n: number ) => '#' + n.toString( 16 ).padStart( 6, '0' );

/** Hooks the screens use to talk to the game. */
export interface MenuAPI {
	career: Career;
	play(): void;
	openEvents(): void;
	openGarage(): void;
	openSettings(): void;
	openControls(): void;
	startEvent( spot: EventSpot ): void;
	spots: EventSpot[];
	sound( id: string ): void;
	/** garage preview */
	preview( specId: string ): void;
	garageClosed(): void;
	resetCar(): void;
	quitEvent(): void;
	restartEvent(): void;
	toMainMenu(): void;
	inEvent(): boolean;
	resetProgress(): void;
	units(): 'kmh' | 'mph';
}

// ------------------------------------------------------------------ main menu

export class MainMenu extends Screen {

	constructor( private api: MenuAPI ) {

		super();
		this.pauseGame = false;
		this.dim = false;
		style();

	}

	build(): HTMLElement {

		const a = this.api;
		const c = a.career.data;
		const item = ( label: string, hint: string, action: () => void, primary = false ) => h( 'button', { class: 'md-item' + ( primary ? ' md-primary' : '' ), dataset: { nav: '' }, tabIndex: - 1, onclick: () => {

			a.sound( 'click' );
			action();

		} }, h( 'span', null, label ), h( 'small', null, hint ) );
		const el = h( 'div', { class: 'md-menu' },
			h( 'div', { class: 'md-grid' } ),
			h( 'h1', { class: 'md-logo' }, 'MIDNIGHT', h( 'span', null, 'DRIVE' ) ),
			h( 'p', { class: 'md-tag' }, 'Open-world street racing · after dark' ),
			h( 'div', { class: 'md-items' },
				item( c.stats.distanceKm > 0.2 ? 'Continue' : 'Free Roam', carById( c.selected ).name, () => a.play(), true ),
				item( 'Events', `${a.spots.length} events`, () => a.openEvents() ),
				item( 'Garage', money( c.money ), () => a.openGarage() ),
				item( 'Settings', '', () => a.openSettings() ),
				item( 'Controls', '', () => a.openControls() )
			),
			h( 'div', { class: 'md-foot' }, `${c.owned.length}/${CARS.length} CARS · ${c.stats.wins} WINS · ${c.stats.distanceKm.toFixed( 1 )} KM DRIVEN` )
		);
		el.querySelectorAll<HTMLElement>( '.md-item, .md-tag, .md-logo' ).forEach( ( e, i ) => {

			e.classList.add( 'md-anim' );
			e.style.animationDelay = `${i * 0.06}s`;

		} );
		return el;

	}

	override onBack(): void { /* root menu */ }

}

// ------------------------------------------------------------------ garage

type GarageTab = 'cars' | 'tune' | 'paint' | 'rims' | 'glow' | 'repair';

export class GarageScreen extends Screen {

	private tab: GarageTab = 'cars';
	private browsing: string;
	private body!: HTMLDivElement;
	private cash!: HTMLSpanElement;

	constructor( private api: MenuAPI ) {

		super();
		this.pauseGame = false;
		this.dim = false;
		this.browsing = api.career.data.selected;
		style();

	}

	build(): HTMLElement {

		this.cash = h( 'span', { class: 'md-cash' } );
		this.body = h( 'div', { class: 'md-list' } );
		const tabs = h( 'div', { class: 'md-tabs' } );
		const tabDefs: [ GarageTab, string ][] = [ [ 'cars', 'Cars' ], [ 'tune', 'Tuning' ], [ 'paint', 'Paint' ], [ 'rims', 'Rims' ], [ 'glow', 'Underglow' ], [ 'repair', 'Repair' ] ];
		for ( const [ id, label ] of tabDefs ) {

			tabs.append( h( 'button', { class: 'md-tab' + ( id === this.tab ? ' md-on' : '' ), dataset: { nav: '', tab: id }, tabIndex: - 1, onclick: () => {

				this.tab = id;
				if ( id !== 'cars' ) this.browsing = this.api.career.data.selected;
				this.api.preview( this.browsing );
				tabs.querySelectorAll( '.md-tab' ).forEach( ( t ) => t.classList.toggle( 'md-on', ( t as HTMLElement ).dataset.tab === id ) );
				this.refresh();
				this.api.sound( 'click' );

			} }, label ) );

		}

		const el = h( 'div', null, h( 'div', { class: 'md-side' },
			h( 'div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' } }, h( 'h2', { class: 'md-h' }, 'GARAGE' ), this.cash ),
			tabs, this.body,
			h( 'div', { class: 'md-row2' }, h( 'button', { class: 'md-btn md-ghost', dataset: { nav: '' }, tabIndex: - 1, onclick: () => this.onBack() }, 'Back' ) )
		) );
		this.refresh();
		this.api.preview( this.browsing );
		return el;

	}

	override onBack(): void {

		this.ui.pop();
		this.api.garageClosed();

	}

	private refresh(): void {

		const career = this.api.career;
		this.cash.textContent = money( career.money );
		const sel = career.data.selected;
		const spec = carById( this.tab === 'cars' ? this.browsing : sel );
		const nodes: HTMLElement[] = [];
		const statRows = ( s: CarSpec ) => h( 'div', { style: { display: 'grid', gap: '6px', margin: '4px 0 6px' } },
			...( [ [ 'Speed', s.stats.speed ], [ 'Accel', s.stats.accel ], [ 'Handling', s.stats.handling ], [ 'Drift', s.stats.drift ] ] as const ).map( ( [ k, v ] ) =>
				h( 'div', { class: 'md-statrow' }, k.toUpperCase(), h( 'div', { class: 'md-statbar' }, h( 'i', { style: { width: `${Math.round( v * 100 )}%` } } ) ) ) ) );
		const action = ( label: string, fn: () => void, disabled = false ) => h( 'button', { class: 'md-btn', dataset: { nav: '' }, tabIndex: - 1, disabled, onclick: fn }, label );
		const result = ( r: string, ok = 'Done' ) => {

			if ( r === 'funds' ) {

				this.ui.toast( 'Not enough cash', 'danger' );
				this.api.sound( 'fail' );

			} else if ( r === 'ok' ) {

				this.ui.toast( ok, 'success' );
				this.api.sound( 'cash' );

			}

			this.api.preview( this.tab === 'cars' ? this.browsing : career.data.selected );
			this.refresh();

		};

		if ( this.tab === 'cars' ) {

			for ( const c of CARS ) {

				const owned = career.owns( c.id );
				nodes.push( h( 'button', { class: 'md-card' + ( c.id === this.browsing ? ' md-sel' : '' ), dataset: { nav: '' }, tabIndex: - 1, onclick: () => {

					this.browsing = c.id;
					this.api.preview( c.id );
					this.api.sound( 'hover' );
					this.refresh();

				} }, h( 'span', { class: 'md-r' + ( owned ? ' md-ok' : '' ) }, c.id === sel ? 'DRIVING' : owned ? 'OWNED' : money( c.price ) ), h( 'b', null, c.name ), h( 'p', null, `${c.drive} · ${c.engine.cylinders} cyl · ${c.tagline}` ) ) );

			}

			nodes.push( statRows( spec ) );
			const owned = career.owns( spec.id );
			if ( owned ) nodes.push( action( spec.id === sel ? 'Selected' : 'Drive this car', () => result( career.select( spec.id ) ? 'ok' : 'x', `${spec.name} selected` ), spec.id === sel ) );
			else nodes.push( action( `Buy · ${money( spec.price )}`, () => {

				const r = career.buyCar( spec.id );
				if ( r === 'ok' ) career.select( spec.id );
				result( r, `${spec.name} purchased!` );

			}, career.money < spec.price ) );

		} else if ( this.tab === 'tune' ) {

			const ups = career.upgrades( sel );
			for ( const u of UPGRADES ) {

				const price = career.upgradePrice( sel, u.kind );
				const lvl = ups[ u.kind ];
				nodes.push( h( 'button', { class: 'md-card', dataset: { nav: '' }, tabIndex: - 1, onclick: () => result( career.buyUpgrade( sel, u.kind ), `${u.name} level ${lvl + 1}` ) },
					h( 'span', { class: 'md-r' + ( price === null ? ' md-ok' : '' ) }, price === null ? 'MAX' : money( price ) ),
					h( 'b', null, u.name ), h( 'span', { class: 'md-pips' }, ...[ 0, 1, 2 ].map( ( i ) => h( 'i', { class: i < lvl ? 'md-on' : '' } ) ) ),
					h( 'p', null, u.describe ) ) );

			}

			nodes.push( statRows( spec ) );

		} else if ( this.tab === 'paint' || this.tab === 'rims' || this.tab === 'glow' ) {

			const look = career.look( sel );
			const sw = ( color: number, selected: boolean, onPick: () => void, label = '' ) => h( 'button', { class: 'md-sw' + ( selected ? ' md-sel' : '' ), title: label, dataset: { nav: '' }, tabIndex: - 1, style: { background: color ? hex( color ) : 'repeating-linear-gradient(45deg,#333 0 6px,#111 6px 12px)' }, onclick: onPick } );
			if ( this.tab === 'paint' ) {

				nodes.push( h( 'p', { class: 'md-tag', style: { margin: '4px 0' } }, `Paint · ${money( Career.LOOK_PRICES.paint )}` ) );
				nodes.push( h( 'div', { class: 'md-swatches' }, ...PAINTS.map( ( p ) => sw( p, look.paint === p, () => result( career.setLook( sel, 'paint', p ), 'Fresh paint!' ) ) ) ) );

			} else if ( this.tab === 'rims' ) {

				nodes.push( h( 'p', { class: 'md-tag', style: { margin: '4px 0' } }, `Rim style · ${money( Career.LOOK_PRICES.rimStyle )}` ) );
				nodes.push( h( 'div', { class: 'md-tabs' }, ...[ 'Five', 'Six', 'Mesh', 'Seven', 'Twelve' ].map( ( n, i ) => h( 'button', { class: 'md-tab' + ( look.rimStyle === i ? ' md-on' : '' ), dataset: { nav: '' }, tabIndex: - 1, onclick: () => result( career.setLook( sel, 'rimStyle', i ), 'New rims fitted' ) }, n ) ) ) );
				nodes.push( h( 'p', { class: 'md-tag', style: { margin: '10px 0 4px' } }, `Rim colour · ${money( Career.LOOK_PRICES.rimColor )}` ) );
				nodes.push( h( 'div', { class: 'md-swatches' }, ...RIMS.map( ( p ) => sw( p, look.rimColor === p, () => result( career.setLook( sel, 'rimColor', p ), 'Rims refinished' ) ) ) ) );

			} else {

				nodes.push( h( 'p', { class: 'md-tag', style: { margin: '4px 0' } }, `Underglow · ${money( Career.LOOK_PRICES.glow )}` ) );
				nodes.push( h( 'div', { class: 'md-swatches' }, ...GLOWS.map( ( p ) => sw( p, look.glow === p, () => result( career.setLook( sel, 'glow', p ), p ? 'Underglow installed' : 'Underglow removed' ), p ? '' : 'None' ) ) ) );

			}

		} else {

			const dmg = career.damage( sel ), cost = career.repairCost( sel );
			nodes.push( h( 'div', { class: 'md-kv' }, h( 'span', null, 'Body damage' ), h( 'span', null, `${Math.round( dmg * 100 )}%` ) ) );
			nodes.push( h( 'p', { class: 'md-tag', style: { margin: '4px 0', letterSpacing: '.08em', textTransform: 'none' } }, 'Damage costs engine power and grip. Repairs restore the body shape and paint finish.' ) );
			nodes.push( action( cost > 0 ? `Repair · ${money( cost )}` : 'No damage', () => result( career.repair( sel ), 'Car repaired' ), cost <= 0 || career.money < cost ) );

		}

		this.body.replaceChildren( ...nodes );

	}

}

// ------------------------------------------------------------------ events

export class EventsScreen extends Screen {

	constructor( private api: MenuAPI ) {

		super();
		this.pauseGame = true;
		style();

	}

	build(): HTMLElement {

		const a = this.api;
		const groups: [ string, EventSpot[ 'kind' ] ][] = [ [ 'Street races', 'race' ], [ 'Time trials', 'trial' ], [ 'Drift zones', 'drift' ] ];
		const list = h( 'div', { class: 'md-list' } );
		for ( const [ title, kind ] of groups ) {

			list.append( h( 'p', { class: 'md-tag', style: { margin: '10px 0 0' } }, title ) );
			for ( const s of a.spots.filter( ( x ) => x.kind === kind ) ) {

				const rec = a.career.record( s.id );
				const best = rec ? ( kind === 'drift' ? `${Math.round( rec.best ).toLocaleString( 'en-US' )} pts` : fmtTime( rec.best ) ) : '—';
				list.append( h( 'button', { class: 'md-card', dataset: { nav: '' }, tabIndex: - 1, onclick: () => {

					a.sound( 'click' );
					this.ui.pop();
					a.startEvent( s );

				} },
				h( 'span', { class: 'md-r md-ok' }, money( s.reward ) ),
				h( 'b', null, rec?.medal ? h( 'span', { class: 'md-medal', style: { background: MEDAL_COLORS[ Math.min( 3, rec.medal ) ] } } ) : null, s.name ),
				h( 'p', null, `${s.description}` ),
				h( 'p', null, `Best: ${best}${s.route?.medals ? ` · Gold ${fmtTime( s.route.medals[ 0 ] )}` : ''}${s.route && s.kind === 'race' ? ` · ${s.route.laps} lap${s.route.laps > 1 ? 's' : ''}` : ''}` ) ) );

			}

		}

		return h( 'div', { class: 'md-center' }, h( 'div', { class: 'md-panel' }, h( 'h2', { class: 'md-h' }, 'EVENTS' ),
			h( 'p', { class: 'md-tag', style: { margin: '0', letterSpacing: '.08em', textTransform: 'none' } }, 'Pick an event to drive there now — or find the glowing beacons around the city in free roam.' ),
			list, h( 'div', { class: 'md-row2' }, h( 'button', { class: 'md-btn md-ghost', dataset: { nav: '' }, tabIndex: - 1, onclick: () => this.ui.pop() }, 'Back' ) ) ) );

	}

}

/** Confirm starting an event found in the world. */
export class EventIntro extends Screen {

	constructor( private api: MenuAPI, private spot: EventSpot ) {

		super();
		style();

	}

	build(): HTMLElement {

		const s = this.spot, rec = this.api.career.record( s.id );
		const kindName = { race: 'Street race', trial: 'Time trial', drift: 'Drift challenge' }[ s.kind ];
		return h( 'div', { class: 'md-center' }, h( 'div', { class: 'md-panel' },
			h( 'p', { class: 'md-tag', style: { margin: '0' } }, kindName ),
			h( 'h2', { class: 'md-big', style: { fontSize: '40px' } }, s.name ),
			h( 'p', { style: { color: '#cfc8ee', margin: '0 0 6px' } }, s.description ),
			h( 'div', { class: 'md-kv' }, h( 'span', null, 'Reward' ), h( 'span', { class: 'md-cash' }, money( s.reward ) ) ),
			s.route?.medals ? h( 'div', { class: 'md-kv' }, h( 'span', null, 'Gold / Silver / Bronze' ), h( 'span', null, s.route.medals.map( fmtTime ).join( ' / ' ) ) ) : null,
			h( 'div', { class: 'md-kv' }, h( 'span', null, 'Your best' ), h( 'span', null, rec ? ( s.kind === 'drift' ? `${Math.round( rec.best ).toLocaleString( 'en-US' )} pts` : fmtTime( rec.best ) ) : '—' ) ),
			h( 'div', { class: 'md-row2' },
				h( 'button', { class: 'md-btn md-ghost', dataset: { nav: '' }, tabIndex: - 1, onclick: () => this.ui.pop() }, 'Not now' ),
				h( 'button', { class: 'md-btn', dataset: { nav: '' }, tabIndex: - 1, onclick: () => {

					this.ui.pop();
					this.api.startEvent( s );

				} }, 'Start' ) ) ) );

	}

	override focusables(): HTMLElement[] {

		return super.focusables().reverse();

	}

}

// ------------------------------------------------------------------ pause / results / controls

export class PauseScreen extends Screen {

	constructor( private api: MenuAPI ) {

		super();
		style();

	}

	build(): HTMLElement {

		const a = this.api;
		const btn = ( label: string, fn: () => void, ghost = true ) => h( 'button', { class: 'md-btn' + ( ghost ? ' md-ghost' : '' ), dataset: { nav: '' }, tabIndex: - 1, onclick: () => {

			a.sound( 'click' );
			fn();

		} }, label );
		const inEvent = a.inEvent();
		return h( 'div', { class: 'md-center' }, h( 'div', { class: 'md-panel', style: { width: 'min(380px, 92vw)' } },
			h( 'h2', { class: 'md-big' }, 'PAUSED' ),
			btn( 'Resume', () => this.ui.pop(), false ),
			btn( 'Reset car', () => {

				this.ui.pop();
				a.resetCar();

			} ),
			inEvent ? btn( 'Restart event', () => {

				this.ui.pop();
				a.restartEvent();

			} ) : btn( 'Events', () => a.openEvents() ),
			inEvent ? btn( 'Quit event', () => {

				this.ui.pop();
				a.quitEvent();

			} ) : btn( 'Garage', () => {

				this.ui.pop();
				a.openGarage();

			} ),
			btn( 'Settings', () => a.openSettings() ),
			btn( 'Controls', () => a.openControls() ),
			btn( 'Main menu', () => {

				this.ui.pop();
				a.toMainMenu();

			} ) ) );

	}

}

export class ResultsScreen extends Screen {

	constructor( private r: EventResult, private onRetry: () => void, private onContinue: () => void ) {

		super();
		style();

	}

	build(): HTMLElement {

		const r = this.r;
		const ord = ( n: number ) => n + ( [ 'th', 'st', 'nd', 'rd' ][ ( n % 100 > 10 && n % 100 < 14 ) ? 0 : n % 10 < 4 ? n % 10 : 0 ] ?? 'th' );
		const title = r.dnf ? 'DID NOT FINISH' : r.kind === 'race' ? `${ord( r.place! )} PLACE` : r.medal ? `${MEDAL_NAMES[ r.medal ].toUpperCase()} MEDAL` : 'NO MEDAL';
		const rows: [ string, string ][] = [];
		if ( r.time !== undefined ) rows.push( [ 'Time', fmtTime( r.time ) ] );
		if ( r.score !== undefined ) rows.push( [ 'Score', `${r.score.toLocaleString( 'en-US' )} pts` ] );
		if ( r.kind === 'race' ) rows.push( [ 'Position', `${r.place} of ${r.racers}` ] );
		rows.push( [ 'Reward', money( r.reward ) ] );
		if ( r.newBest ) rows.push( [ 'Personal best', 'NEW RECORD!' ] );
		const el = h( 'div', { class: 'md-center' }, h( 'div', { class: 'md-panel' },
			h( 'p', { class: 'md-tag', style: { margin: '0', textAlign: 'center' } }, r.spot.name ),
			h( 'h2', { class: 'md-big', style: { textShadow: `0 0 18px ${r.dnf ? '#ff5a6a' : MEDAL_COLORS[ Math.min( 3, r.medal ) ] === '#555' ? '#ff2d95' : MEDAL_COLORS[ Math.min( 3, r.medal ) ]}` } }, title ),
			...rows.map( ( [ k, v ] ) => h( 'div', { class: 'md-kv' }, h( 'span', null, k ), h( 'span', { class: k === 'Reward' ? 'md-cash' : '' }, v ) ) ),
			h( 'div', { class: 'md-row2' },
				h( 'button', { class: 'md-btn md-ghost', dataset: { nav: '' }, tabIndex: - 1, onclick: () => {

					this.ui.pop();
					this.onRetry();

				} }, 'Retry' ),
				h( 'button', { class: 'md-btn', dataset: { nav: '' }, tabIndex: - 1, onclick: () => {

					this.ui.pop();
					this.onContinue();

				} }, 'Continue' ) ) ) );
		el.querySelectorAll<HTMLElement>( '.md-kv' ).forEach( ( e, i ) => {

			e.classList.add( 'md-anim' );
			e.style.animationDelay = `${0.25 + i * 0.1}s`;

		} );
		return el;

	}

	override focusables(): HTMLElement[] {

		return super.focusables().reverse();

	}

	override onBack(): void {

		this.ui.pop();
		this.onContinue();

	}

}

export class ControlsScreen extends Screen {

	constructor() {

		super();
		style();

	}

	build(): HTMLElement {

		const k = ( ...keys: string[] ) => h( 'span', null, ...keys.map( ( x ) => h( 'span', { class: 'md-kbd' }, x ) ) );
		const row = ( label: string, kb: HTMLElement, pad: string ) => h( 'div', { class: 'md-kv' }, h( 'span', null, label ), h( 'span', null, kb, h( 'span', { style: { color: '#a49dc4', marginLeft: '10px', fontSize: '12px' } }, pad ) ) );
		return h( 'div', { class: 'md-center' }, h( 'div', { class: 'md-panel' },
			h( 'h2', { class: 'md-h' }, 'CONTROLS' ),
			row( 'Accelerate', k( 'W', '↑' ), 'RT' ),
			row( 'Brake / reverse', k( 'S', '↓' ), 'LT' ),
			row( 'Steer', k( 'A', 'D' ), 'Left stick' ),
			row( 'Handbrake', k( 'Space' ), 'A / ✕' ),
			row( 'Nitro', k( 'Shift' ), 'B / ○' ),
			row( 'Change camera', k( 'C' ), 'Y / △' ),
			row( 'Look back', k( 'Q' ), 'LB' ),
			row( 'Horn', k( 'H' ), 'L3' ),
			row( 'Reset car', k( 'R' ), 'Back' ),
			row( 'Start event (at beacon)', k( 'E', 'Enter' ), 'X / □' ),
			row( 'Pause', k( 'Esc', 'P' ), 'Start' ),
			h( 'p', { class: 'md-tag', style: { margin: '8px 0 0', textTransform: 'none', letterSpacing: '.04em' } }, 'Touch: drag anywhere on the left to steer; GAS, BRAKE, HANDBRAKE and NITRO pedals on the right. Tap ◎ for the camera and II to pause.' ),
			h( 'div', { class: 'md-row2' }, h( 'button', { class: 'md-btn', dataset: { nav: '' }, tabIndex: - 1, onclick: () => this.ui.pop() }, 'Got it' ) ) ) );

	}

}
