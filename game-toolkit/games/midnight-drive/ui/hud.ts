/**
 * Driving HUD (DOM + one canvas gauge): speedometer with RPM arc + redline, digital speed,
 * gear, nitro and damage meters, money, minimap (toolkit Minimap, restyled), event info
 * (position / lap / time / checkpoints / drift score), centre banners and score popups.
 */
import { gsap } from 'gsap';
import { h, Minimap, type MinimapMarker } from '@gtk/ui';
import type { Vehicle } from '../vehicles/Vehicle.ts';

const CSS = /* css */`
.md-hud { position: absolute; inset: 0; pointer-events: none; font-family: "Trebuchet MS", "Segoe UI", system-ui, sans-serif; color: #fff; }
.md-hud.md-hidden { display: none; }
.md-gauge { position: absolute; right: max(18px, env(safe-area-inset-right)); bottom: 14px; width: 230px; height: 230px; }
.md-gauge canvas { width: 100%; height: 100%; }
.md-mapwrap { position: absolute; left: max(18px, env(safe-area-inset-left)); bottom: 18px; width: 190px; height: 190px; border-radius: 50%; overflow: hidden;
	background: rgba(6,8,18,.72); border: 2px solid rgba(255,45,149,.55); box-shadow: 0 0 18px rgba(255,45,149,.35), inset 0 0 22px rgba(0,0,0,.8); }
.md-mapwrap canvas { width: 100%; height: 100%; display: block; }
.md-money { position: absolute; top: max(14px, env(safe-area-inset-top)); right: max(18px, env(safe-area-inset-right)); font-size: 22px; font-weight: 800; letter-spacing: .04em;
	color: #7dffb0; text-shadow: 0 0 10px rgba(60,255,150,.55); font-variant-numeric: tabular-nums; }
.md-money small { display: block; text-align: right; font-size: 11px; color: #9aa6bd; letter-spacing: .14em; text-shadow: none; }
.md-event { position: absolute; top: max(14px, env(safe-area-inset-top)); left: 50%; transform: translateX(-50%); display: flex; gap: 18px; align-items: flex-end;
	background: linear-gradient(180deg, rgba(10,12,26,.78), rgba(10,12,26,.45)); border: 1px solid rgba(46,230,255,.35); border-radius: 12px; padding: 8px 18px; }
.md-event:empty { display: none; }
.md-stat { text-align: center; }
.md-stat b { display: block; font-size: 26px; line-height: 1; font-variant-numeric: tabular-nums; text-shadow: 0 0 10px rgba(46,230,255,.6); }
.md-stat span { font-size: 10px; letter-spacing: .18em; color: #9aa6bd; text-transform: uppercase; }
.md-banner { position: absolute; top: 30%; left: 0; right: 0; text-align: center; font-size: clamp(44px, 10vw, 110px); font-weight: 900; font-style: italic; letter-spacing: .04em;
	color: #fff; text-shadow: 0 0 24px #ff2d95, 0 0 48px #ff2d95; opacity: 0; }
.md-sub { position: absolute; top: calc(30% + clamp(56px, 12vw, 130px)); left: 0; right: 0; text-align: center; font-size: 18px; letter-spacing: .2em; text-transform: uppercase; color: #2ee6ff; opacity: 0; text-shadow: 0 0 10px rgba(46,230,255,.7); }
.md-drift { position: absolute; top: 18%; left: 0; right: 0; text-align: center; opacity: 0; }
.md-drift b { font-size: 40px; font-weight: 900; font-style: italic; color: #ffd23b; text-shadow: 0 0 16px rgba(255,180,40,.8); font-variant-numeric: tabular-nums; }
.md-drift span { display: block; font-size: 15px; letter-spacing: .3em; color: #fff; }
.md-pops { position: absolute; top: 40%; left: 0; right: 0; display: flex; flex-direction: column; align-items: center; gap: 4px; }
.md-pop { font-size: 18px; font-weight: 800; letter-spacing: .08em; color: #7dffb0; text-shadow: 0 0 10px rgba(60,255,150,.7); }
.md-prompt { position: absolute; bottom: 26%; left: 50%; transform: translateX(-50%); background: rgba(10,12,26,.82); border: 1px solid #ff2d95; border-radius: 10px;
	padding: 10px 18px; font-size: 15px; pointer-events: auto; cursor: pointer; box-shadow: 0 0 18px rgba(255,45,149,.4); display: none; white-space: nowrap; }
.md-prompt kbd { background: #ff2d95; color: #12051a; border-radius: 5px; padding: 1px 7px; margin-right: 8px; font: 800 13px system-ui; }
.md-hudbtns { position: absolute; top: max(12px, env(safe-area-inset-top)); left: max(14px, env(safe-area-inset-left)); display: flex; gap: 8px; pointer-events: auto; }
.md-hudbtns button { width: 42px; height: 42px; border-radius: 10px; border: 1px solid rgba(255,255,255,.3); background: rgba(10,12,26,.6); color: #fff; font: 700 17px system-ui; }
.md-damage { position: absolute; right: max(18px, env(safe-area-inset-right)); bottom: 250px; width: 120px; font-size: 10px; letter-spacing: .16em; color: #9aa6bd; text-align: right; }
.md-damage div { height: 5px; margin-top: 3px; background: rgba(255,255,255,.12); border-radius: 3px; overflow: hidden; }
.md-damage i { display: block; height: 100%; width: 0; background: linear-gradient(90deg, #ffb21a, #ff3b3b); }
.md-touch .md-gauge { right: auto; left: 50%; transform: translateX(-50%); bottom: auto; top: max(4px, env(safe-area-inset-top)); width: 150px; height: 150px; }
.md-touch .md-mapwrap { left: auto; right: max(14px, env(safe-area-inset-right)); bottom: auto; top: max(50px, calc(env(safe-area-inset-top) + 40px)); width: 120px; height: 120px; }
.md-touch .md-money { top: auto; bottom: auto; right: auto; left: max(14px, env(safe-area-inset-left)); top: max(62px, calc(env(safe-area-inset-top) + 52px)); font-size: 17px; }
.md-touch .md-money small { text-align: left; }
.md-touch .md-event { top: auto; bottom: 8px; padding: 5px 12px; gap: 12px; }
.md-touch .md-stat b { font-size: 19px; }
.md-touch .md-damage { right: auto; left: max(14px, env(safe-area-inset-left)); bottom: auto; top: max(108px, calc(env(safe-area-inset-top) + 98px)); text-align: left; }
.md-touch .md-banner { top: 24%; }
@media (orientation: landscape) and (max-height: 500px) {
	.md-touch .md-mapwrap { top: max(8px, env(safe-area-inset-top)); width: 100px; height: 100px; }
}
@media (orientation: portrait) {
	.md-touch .md-gauge { width: 128px; height: 128px; left: 42%; }
	.md-touch .md-mapwrap { width: 104px; height: 104px; top: max(46px, calc(env(safe-area-inset-top) + 36px)); }
}
.gtk-touch-btn[data-touch-id] { font: 800 13px system-ui, sans-serif !important; letter-spacing: .06em; text-shadow: 0 0 8px rgba(0,0,0,.6); -webkit-user-select: none; user-select: none; }
.gtk-touch-btn[data-touch-id=gas] { border-color: rgba(57,255,122,.75) !important; color: #b8ffd0 !important; font-size: 17px !important; box-shadow: 0 0 16px rgba(57,255,122,.25); }
.gtk-touch-btn[data-touch-id=brake] { border-color: rgba(255,70,100,.75) !important; color: #ffc4cf !important; box-shadow: 0 0 14px rgba(255,70,100,.22); }
.gtk-touch-btn[data-touch-id=nitro] { border-color: rgba(46,230,255,.8) !important; color: #c4f6ff !important; box-shadow: 0 0 14px rgba(46,230,255,.25); }
.gtk-touch-btn[data-touch-id=hb] { border-color: rgba(255,210,59,.75) !important; color: #ffe9a8 !important; font-size: 24px !important; }
.gtk-touch-btn[data-touch-id=reset] { font-size: 20px !important; opacity: .8; }
.md-touch .md-prompt { bottom: auto; top: 36%; }
@media (max-width: 700px) { .md-gauge { width: 170px; height: 170px; } .md-mapwrap { width: 140px; height: 140px; } }
`;

export interface EventStat { label: string; value: string }

export class DriveHUD {

	readonly root: HTMLDivElement;
	readonly minimap = new Minimap();
	readonly prompt: HTMLDivElement;
	readonly pauseButton: HTMLButtonElement;
	readonly cameraButton: HTMLButtonElement;
	private gauge: HTMLCanvasElement;
	private g: CanvasRenderingContext2D;
	private money: HTMLDivElement;
	private moneyValue = - 1;
	private event: HTMLDivElement;
	private banner: HTMLDivElement;
	private sub: HTMLDivElement;
	private drift: HTMLDivElement;
	private pops: HTMLDivElement;
	private damageBar: HTMLElement;
	private eventKey = '';
	private lastGauge = '';

	constructor( parent: HTMLElement, touch: boolean ) {

		if ( ! document.getElementById( 'md-hud-css' ) ) document.head.append( h( 'style', { id: 'md-hud-css' }, CSS ) );
		this.gauge = h( 'canvas', { width: 460, height: 460 } );
		this.g = this.gauge.getContext( '2d' )!;
		this.minimap.canvas.className = '';
		this.minimap.range = 220;
		this.money = h( 'div', { class: 'md-money' } );
		this.event = h( 'div', { class: 'md-event' } );
		this.banner = h( 'div', { class: 'md-banner' } );
		this.sub = h( 'div', { class: 'md-sub' } );
		this.drift = h( 'div', { class: 'md-drift' } );
		this.pops = h( 'div', { class: 'md-pops' } );
		this.prompt = h( 'div', { class: 'md-prompt' } );
		this.damageBar = h( 'i' );
		this.pauseButton = h( 'button', { title: 'Pause' }, 'II' );
		this.cameraButton = h( 'button', { title: 'Camera' }, '◎' );
		this.root = h( 'div', { class: 'md-hud md-hidden' + ( touch ? ' md-touch' : '' ) },
			h( 'div', { class: 'md-mapwrap' }, this.minimap.canvas ),
			h( 'div', { class: 'md-gauge' }, this.gauge ),
			this.money, this.event, this.banner, this.sub, this.drift, this.pops, this.prompt,
			h( 'div', { class: 'md-damage' }, 'DAMAGE', h( 'div', null, this.damageBar ) ),
			h( 'div', { class: 'md-hudbtns' }, this.pauseButton, this.cameraButton )
		);
		parent.append( this.root );

	}

	set visible( v: boolean ) {

		this.root.classList.toggle( 'md-hidden', ! v );

	}

	setMoney( m: number ): void {

		if ( m === this.moneyValue ) return;
		const from = { v: this.moneyValue < 0 ? m : this.moneyValue };
		this.moneyValue = m;
		gsap.to( from, { v: m, duration: 0.6, ease: 'power2.out', onUpdate: () => {

			this.money.innerHTML = `$${Math.round( from.v ).toLocaleString( 'en-US' )}<small>CASH</small>`;

		} } );

	}

	setEventStats( stats: EventStat[] ): void {

		const key = stats.map( ( s ) => s.label + s.value ).join( '|' );
		if ( key === this.eventKey ) return;
		this.eventKey = key;
		this.event.replaceChildren( ...stats.map( ( s ) => h( 'div', { class: 'md-stat' }, h( 'b', null, s.value ), h( 'span', null, s.label ) ) ) );

	}

	showBanner( text: string, sub = '', duration = 1.2, color = '#ff2d95' ): void {

		this.banner.textContent = text;
		this.banner.style.textShadow = `0 0 24px ${color}, 0 0 48px ${color}`;
		this.sub.textContent = sub;
		gsap.killTweensOf( [ this.banner, this.sub ] );
		gsap.fromTo( this.banner, { opacity: 0, scale: 1.6 }, { opacity: 1, scale: 1, duration: 0.25, ease: 'back.out(2)' } );
		gsap.to( this.banner, { opacity: 0, duration: 0.35, delay: duration } );
		if ( sub ) {

			gsap.fromTo( this.sub, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.3, delay: 0.1 } );
			gsap.to( this.sub, { opacity: 0, duration: 0.35, delay: duration } );

		} else this.sub.style.opacity = '0';

	}

	/** Live drift combo display; pass null to hide. */
	setDrift( score: number | null, multiplier = 1, label = 'DRIFT' ): void {

		if ( score === null ) {

			if ( this.drift.style.opacity !== '0' ) gsap.to( this.drift, { opacity: 0, duration: 0.4 } );
			return;

		}

		gsap.killTweensOf( this.drift );
		this.drift.style.opacity = '1';
		this.drift.innerHTML = `<b>${Math.round( score ).toLocaleString( 'en-US' )}</b><span>${label} ×${multiplier}</span>`;

	}

	popup( text: string, color = '#7dffb0' ): void {

		const el = h( 'div', { class: 'md-pop', style: { color } }, text );
		this.pops.append( el );
		gsap.fromTo( el, { opacity: 0, y: 16, scale: 0.8 }, { opacity: 1, y: 0, scale: 1, duration: 0.25, ease: 'back.out(2)' } );
		gsap.to( el, { opacity: 0, y: - 20, duration: 0.5, delay: 1.3, onComplete: () => el.remove() } );
		while ( this.pops.children.length > 4 ) this.pops.firstElementChild!.remove();

	}

	showPrompt( html: string | null, onClick?: () => void ): void {

		if ( ! html ) {

			this.prompt.style.display = 'none';
			return;

		}

		if ( this.prompt.innerHTML !== html ) this.prompt.innerHTML = html;
		this.prompt.style.display = 'block';
		this.prompt.onclick = onClick ? () => onClick() : null;

	}

	drawGauge( v: Vehicle, kmhUnits = true ): void {

		const speed = kmhUnits ? v.kmh : v.kmh * 0.621371;
		const rpmFrac = Math.min( 1.05, v.rpm / v.spec.engine.redline );
		const key = `${Math.round( speed )}|${Math.round( rpmFrac * 120 )}|${v.gear}|${Math.round( v.nitro * 60 )}|${v.nitroActive}`;
		if ( key === this.lastGauge ) return;
		this.lastGauge = key;
		const g = this.g, W = 460, c = W / 2;
		g.clearRect( 0, 0, W, W );
		// backing disc
		const bg = g.createRadialGradient( c, c, 40, c, c, c );
		bg.addColorStop( 0, 'rgba(8,10,22,.86)' );
		bg.addColorStop( 1, 'rgba(8,10,22,.35)' );
		g.fillStyle = bg;
		g.beginPath();
		g.arc( c, c, c - 6, 0, Math.PI * 2 );
		g.fill();
		const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
		const R = c - 34;
		// ticks
		g.lineCap = 'round';
		for ( let i = 0; i <= 10; i ++ ) {

			const a = a0 + ( a1 - a0 ) * i / 10;
			const red = i >= 9;
			g.strokeStyle = red ? 'rgba(255,60,80,.9)' : 'rgba(255,255,255,.5)';
			g.lineWidth = i % 2 ? 3 : 5;
			g.beginPath();
			g.moveTo( c + Math.cos( a ) * ( R - 22 ), c + Math.sin( a ) * ( R - 22 ) );
			g.lineTo( c + Math.cos( a ) * ( R - ( i % 2 ? 10 : 4 ) ), c + Math.sin( a ) * ( R - ( i % 2 ? 10 : 4 ) ) );
			g.stroke();

		}

		// rpm arc
		g.lineWidth = 16;
		g.strokeStyle = 'rgba(255,255,255,.08)';
		g.beginPath();
		g.arc( c, c, R + 12, a0, a1 );
		g.stroke();
		const grad = g.createLinearGradient( 0, W, W, 0 );
		grad.addColorStop( 0, '#2ee6ff' );
		grad.addColorStop( 0.7, '#ff2d95' );
		grad.addColorStop( 1, '#ff3b3b' );
		g.strokeStyle = grad;
		g.shadowColor = rpmFrac > 0.9 ? '#ff3b3b' : '#ff2d95';
		g.shadowBlur = 18;
		g.beginPath();
		g.arc( c, c, R + 12, a0, a0 + ( a1 - a0 ) * Math.min( 1, rpmFrac ) );
		g.stroke();
		g.shadowBlur = 0;
		// nitro arc (inner)
		g.lineWidth = 9;
		g.strokeStyle = 'rgba(255,255,255,.08)';
		g.beginPath();
		g.arc( c, c, R - 40, Math.PI * 0.85, Math.PI * 0.15, true );
		g.stroke();
		g.strokeStyle = v.nitroActive ? '#9fd8ff' : '#3b8dff';
		g.shadowColor = '#3b8dff';
		g.shadowBlur = v.nitroActive ? 20 : 8;
		g.beginPath();
		g.arc( c, c, R - 40, Math.PI * 0.85, Math.PI * 0.85 - ( Math.PI * 0.7 ) * v.nitro, true );
		g.stroke();
		g.shadowBlur = 0;
		// digital speed + gear
		g.fillStyle = '#fff';
		g.textAlign = 'center';
		g.textBaseline = 'middle';
		g.font = '900 italic 104px "Trebuchet MS", system-ui, sans-serif';
		g.fillText( String( Math.round( speed ) ), c, c - 6 );
		g.font = '700 22px system-ui, sans-serif';
		g.fillStyle = '#9aa6bd';
		g.fillText( kmhUnits ? 'KM/H' : 'MPH', c, c + 50 );
		const gear = v.gear === - 1 ? 'R' : Math.abs( v.speed ) < 0.5 && v.controls.throttle < 0.05 ? 'N' : String( v.gear );
		g.font = '900 54px "Trebuchet MS", system-ui, sans-serif';
		g.fillStyle = rpmFrac > 0.92 ? '#ff3b3b' : '#2ee6ff';
		g.fillText( gear, c, c + 112 );
		g.font = '700 16px system-ui, sans-serif';
		g.fillStyle = '#3b8dff';
		g.fillText( 'N₂O', c - 112, c + 150 );

	}

	setDamage( d: number ): void {

		this.damageBar.style.width = `${Math.round( d * 100 )}%`;

	}

	drawMinimap( center: { x: number; z: number }, yaw: number, markers: MinimapMarker[], background: ( ctx: CanvasRenderingContext2D, toScreen: ( x: number, z: number ) => [ number, number ] ) => void ): void {

		this.minimap.draw( center, yaw, markers, background );

	}

}
