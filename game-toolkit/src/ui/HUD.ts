import { gsap } from 'gsap';
import { h } from './dom.ts';

export interface MinimapMarker {
	x: number;
	z: number;
	color: string;
	size?: number;
	/** Draw as triangle pointing along `yaw` (player). */
	yaw?: number;
}

/** Circular canvas minimap that rotates with the camera. */
export class Minimap {

	readonly canvas: HTMLCanvasElement;
	/** World meters from center to edge. */
	range = 40;
	private ctx: CanvasRenderingContext2D;

	constructor() {

		this.canvas = h( 'canvas', { class: 'gtk-minimap', width: 320, height: 320 } );
		this.ctx = this.canvas.getContext( '2d' )!;

	}

	draw( center: { x: number; z: number }, cameraYaw: number, markers: MinimapMarker[], background?: ( ctx: CanvasRenderingContext2D, toScreen: ( x: number, z: number ) => [ number, number ] ) => void ): void {

		const ctx = this.ctx, w = this.canvas.width, r = w / 2, scale = r / this.range;
		const cos = Math.cos( cameraYaw ), sin = Math.sin( cameraYaw );
		// Rotate so camera forward (-Z rotated by yaw) points up.
		const toScreen = ( x: number, z: number ): [ number, number ] => {

			const dx = x - center.x, dz = z - center.z;
			const rx = dx * cos - dz * sin;
			const rz = dx * sin + dz * cos;
			return [ r + rx * scale, r + rz * scale ];

		};

		ctx.clearRect( 0, 0, w, w );
		background?.( ctx, toScreen );
		ctx.strokeStyle = 'rgba(255,255,255,.08)';
		ctx.lineWidth = 2;
		for ( let i = 1; i <= 3; i ++ ) {

			ctx.beginPath();
			ctx.arc( r, r, ( r * i ) / 3, 0, Math.PI * 2 );
			ctx.stroke();

		}

		for ( const m of markers ) {

			const [ sx, sy ] = toScreen( m.x, m.z );
			if ( Math.hypot( sx - r, sy - r ) > r - 4 ) continue;
			const s = ( m.size ?? 5 ) * 2;
			ctx.fillStyle = m.color;
			ctx.beginPath();
			if ( m.yaw !== undefined ) {

				const a = - ( m.yaw - cameraYaw ) - Math.PI / 2;
				ctx.moveTo( sx + Math.cos( a ) * s * 1.4, sy + Math.sin( a ) * s * 1.4 );
				ctx.lineTo( sx + Math.cos( a + 2.5 ) * s, sy + Math.sin( a + 2.5 ) * s );
				ctx.lineTo( sx + Math.cos( a - 2.5 ) * s, sy + Math.sin( a - 2.5 ) * s );

			} else ctx.arc( sx, sy, s / 2, 0, Math.PI * 2 );
			ctx.fill();

		}

	}

}

/**
 * Heads-up display widgets: stat bars, crosshair, interaction prompt, toasts, hotbar,
 * minimap and a debug text panel. Each widget is created lazily on first use.
 */
export class HUD {

	readonly root: HTMLDivElement;
	private bars = new Map<string, HTMLDivElement>();
	private barsBox?: HTMLDivElement;
	private crosshairEl?: HTMLDivElement;
	private promptEl?: HTMLDivElement;
	private toastBox?: HTMLDivElement;
	private hotbarEl?: HTMLDivElement;
	private debugEl?: HTMLDivElement;
	private _minimap?: Minimap;

	constructor() {

		this.root = h( 'div', { class: 'gtk-hud' } );

	}

	show(): void {

		this.root.style.display = '';

	}

	hide(): void {

		this.root.style.display = 'none';

	}

	/** Stat bar; call `setBar(id, 0..1)` to update. */
	addBar( id: string, label: string, color = 'linear-gradient(90deg,#ff5a6a,#ff9a6a)' ): void {

		if ( ! this.barsBox ) this.root.append( this.barsBox = h( 'div', { class: 'gtk-bars' } ) );
		const fill = h( 'div', { style: { background: color } } );
		this.barsBox.append( h( 'div', null, h( 'div', { class: 'gtk-bar-label' }, label ), h( 'div', { class: 'gtk-bar' }, fill ) ) );
		this.bars.set( id, fill );

	}

	setBar( id: string, ratio: number ): void {

		const fill = this.bars.get( id );
		if ( fill ) fill.style.transform = `scaleX(${Math.max( 0, Math.min( 1, ratio ) )})`;

	}

	setCrosshair( visible: boolean, active = false ): void {

		if ( ! this.crosshairEl ) this.root.append( this.crosshairEl = h( 'div', { class: 'gtk-crosshair' } ) );
		this.crosshairEl.style.display = visible ? '' : 'none';
		this.crosshairEl.classList.toggle( 'gtk-active', active );

	}

	/** Show "[E] Open chest"; pass null to hide. */
	setPrompt( text: string | null, key?: string ): void {

		if ( ! this.promptEl ) this.root.append( this.promptEl = h( 'div', { class: 'gtk-prompt' } ) );
		if ( ! text ) {

			this.promptEl.style.display = 'none';
			return;

		}

		this.promptEl.replaceChildren( ...( key ? [ h( 'span', { class: 'gtk-kbd' }, key ) ] : [] ), text );
		this.promptEl.style.display = 'block';

	}

	get promptText(): string {

		return this.promptEl?.style.display === 'block' ? this.promptEl.textContent ?? '' : '';

	}

	toast( text: string, type: 'info' | 'success' | 'danger' = 'info', duration = 2.6 ): HTMLDivElement {

		if ( ! this.toastBox ) this.root.append( this.toastBox = h( 'div', { class: 'gtk-toasts' } ) );
		const t = h( 'div', { class: `gtk-toast gtk-${type}` }, text );
		this.toastBox.append( t );
		gsap.fromTo( t, { x: 40, opacity: 0 }, { x: 0, opacity: 1, duration: 0.3, ease: 'power2.out' } );
		gsap.to( t, { opacity: 0, x: 20, delay: duration, duration: 0.35, onComplete: () => t.remove() } );
		while ( this.toastBox.children.length > 5 ) this.toastBox.firstChild!.remove();
		return t;

	}

	/** Render hotbar slots: icon, count, key label. */
	setHotbar( slots: ( { icon?: string; count?: number; rarity?: string } | null )[], selected = - 1 ): void {

		if ( ! this.hotbarEl ) this.root.append( this.hotbarEl = h( 'div', { class: 'gtk-hotbar' } ) );
		this.hotbarEl.replaceChildren( ...slots.map( ( s, i ) => h( 'div', { class: `gtk-slot${i === selected ? ' gtk-selected' : ''}${s?.rarity ? ' gtk-rarity-' + s.rarity : ''}` },
			h( 'span', { class: 'gtk-key' }, String( i + 1 ) ),
			s?.icon ?? '',
			s && ( s.count ?? 1 ) > 1 ? h( 'span', { class: 'gtk-count' }, String( s.count ) ) : null
		) ) );

	}

	get minimap(): Minimap {

		if ( ! this._minimap ) {

			this._minimap = new Minimap();
			this.root.append( this._minimap.canvas );

		}

		return this._minimap;

	}

	setDebug( text: string | null ): void {

		if ( ! this.debugEl ) this.root.append( this.debugEl = h( 'div', { class: 'gtk-debug' } ) );
		this.debugEl.style.display = text ? '' : 'none';
		if ( text ) this.debugEl.textContent = text;

	}

}
