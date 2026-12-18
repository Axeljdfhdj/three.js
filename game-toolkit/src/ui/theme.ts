export interface UITheme {
	accent: string;
	accent2: string;
	text: string;
	muted: string;
	panel: string;
	panelBorder: string;
	danger: string;
	success: string;
	font: string;
	radius: string;
}

export const DEFAULT_THEME: UITheme = {
	accent: '#6aa8ff',
	accent2: '#b56bff',
	text: '#eef2fa',
	muted: '#9aa6bd',
	panel: 'rgba(14, 18, 30, 0.78)',
	panelBorder: 'rgba(255, 255, 255, 0.12)',
	danger: '#ff5a6a',
	success: '#4fe08a',
	font: '"Inter", "Segoe UI", system-ui, -apple-system, sans-serif',
	radius: '14px'
};

let injected: HTMLStyleElement | null = null;

/** Injects the toolkit stylesheet once. Theme values become CSS variables (override any time). */
export function injectStyles( theme: UITheme = DEFAULT_THEME ): void {

	const vars = Object.entries( theme ).map( ( [ k, v ] ) => `--gtk-${k.replace( /[A-Z]/g, ( m ) => '-' + m.toLowerCase() )}: ${v};` ).join( '\n' );
	if ( ! injected ) {

		injected = document.createElement( 'style' );
		injected.id = 'gtk-ui-styles';
		document.head.appendChild( injected );

	}

	injected.textContent = `:root { ${vars} }\n${CSS}`;

}

const CSS = /* css */`
.gtk-ui { position: fixed; inset: 0; pointer-events: none; z-index: 30; font-family: var(--gtk-font); color: var(--gtk-text); -webkit-font-smoothing: antialiased; user-select: none; }
.gtk-ui * { box-sizing: border-box; }
.gtk-layer { position: absolute; inset: 0; pointer-events: none; }
.gtk-screen { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: auto; }
.gtk-screen.gtk-dim { background: radial-gradient(ellipse at center, rgba(6,10,22,.55), rgba(2,4,10,.85)); backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); }
.gtk-panel { background: var(--gtk-panel); border: 1px solid var(--gtk-panel-border); border-radius: var(--gtk-radius); box-shadow: 0 20px 60px rgba(0,0,0,.45), inset 0 1px 0 rgba(255,255,255,.06); padding: 28px 32px; min-width: min(360px, 92vw); max-width: 92vw; max-height: 90vh; overflow: auto; }
.gtk-title { font-size: clamp(28px, 5vw, 52px); font-weight: 800; letter-spacing: .02em; margin: 0 0 4px; text-align: center; background: linear-gradient(90deg, var(--gtk-accent), var(--gtk-accent2)); -webkit-background-clip: text; background-clip: text; color: transparent; }
.gtk-subtitle { text-align: center; color: var(--gtk-muted); margin: 0 0 22px; font-size: 14px; letter-spacing: .08em; text-transform: uppercase; }
.gtk-h2 { font-size: 22px; font-weight: 700; margin: 0 0 18px; }
.gtk-menu { display: flex; flex-direction: column; gap: 10px; }
.gtk-btn { appearance: none; border: 1px solid var(--gtk-panel-border); background: rgba(255,255,255,.05); color: var(--gtk-text); font: 600 16px var(--gtk-font); padding: 13px 20px; border-radius: 10px; cursor: pointer; transition: background .15s, border-color .15s, transform .1s; text-align: left; display: flex; justify-content: space-between; align-items: center; outline: none; }
.gtk-btn:hover, .gtk-btn:focus-visible, .gtk-btn.gtk-focus { background: linear-gradient(90deg, rgba(106,168,255,.28), rgba(181,107,255,.18)); border-color: var(--gtk-accent); }
.gtk-btn:active { transform: scale(.98); }
.gtk-btn:disabled { opacity: .4; cursor: default; }
.gtk-btn.gtk-primary { background: linear-gradient(90deg, var(--gtk-accent), var(--gtk-accent2)); border-color: transparent; color: #071022; }
.gtk-btn.gtk-danger:hover, .gtk-btn.gtk-danger.gtk-focus { border-color: var(--gtk-danger); background: rgba(255,90,106,.18); }
.gtk-row { display: flex; align-items: center; justify-content: space-between; gap: 18px; padding: 10px 4px; border-bottom: 1px solid rgba(255,255,255,.06); }
.gtk-row label { color: var(--gtk-text); font-size: 15px; }
.gtk-row .gtk-value { color: var(--gtk-muted); font-variant-numeric: tabular-nums; min-width: 42px; text-align: right; font-size: 13px; }
.gtk-row.gtk-focus { background: rgba(106,168,255,.1); border-radius: 8px; }
.gtk-range { -webkit-appearance: none; appearance: none; width: 180px; height: 6px; border-radius: 3px; background: rgba(255,255,255,.15); outline: none; }
.gtk-range::-webkit-slider-thumb { -webkit-appearance: none; width: 18px; height: 18px; border-radius: 50%; background: var(--gtk-accent); border: 2px solid #fff; cursor: pointer; }
.gtk-range::-moz-range-thumb { width: 16px; height: 16px; border-radius: 50%; background: var(--gtk-accent); border: 2px solid #fff; }
.gtk-select { background: rgba(255,255,255,.06); color: var(--gtk-text); border: 1px solid var(--gtk-panel-border); border-radius: 8px; padding: 6px 10px; font: 14px var(--gtk-font); }
.gtk-select option { background: #141a2a; }
.gtk-toggle { width: 46px; height: 26px; border-radius: 13px; background: rgba(255,255,255,.15); position: relative; cursor: pointer; border: none; transition: background .2s; }
.gtk-toggle::after { content: ''; position: absolute; top: 3px; left: 3px; width: 20px; height: 20px; border-radius: 50%; background: #fff; transition: transform .2s; }
.gtk-toggle.gtk-on { background: var(--gtk-accent); }
.gtk-toggle.gtk-on::after { transform: translateX(20px); }
.gtk-hint { color: var(--gtk-muted); font-size: 12px; text-align: center; margin-top: 18px; }
.gtk-kbd { display: inline-block; min-width: 24px; padding: 2px 7px; border-radius: 6px; background: rgba(255,255,255,.14); border: 1px solid rgba(255,255,255,.25); border-bottom-width: 3px; font: 700 12px var(--gtk-font); text-align: center; margin-right: 8px; }
/* HUD */
.gtk-hud { position: absolute; inset: 0; pointer-events: none; }
.gtk-bar { width: 220px; height: 12px; border-radius: 6px; background: rgba(0,0,0,.45); border: 1px solid rgba(255,255,255,.15); overflow: hidden; }
.gtk-bar > div { height: 100%; width: 100%; transform-origin: left; transition: transform .25s ease-out; }
.gtk-bars { position: absolute; left: 20px; bottom: 20px; display: flex; flex-direction: column; gap: 8px; }
.gtk-bar-label { font: 700 11px var(--gtk-font); letter-spacing: .08em; color: var(--gtk-muted); text-transform: uppercase; margin-bottom: 2px; }
.gtk-crosshair { position: absolute; left: 50%; top: 50%; width: 6px; height: 6px; margin: -3px 0 0 -3px; border-radius: 50%; background: rgba(255,255,255,.9); box-shadow: 0 0 0 2px rgba(0,0,0,.35); transition: transform .12s; }
.gtk-crosshair.gtk-active { transform: scale(1.8); background: var(--gtk-accent); }
.gtk-prompt { position: absolute; left: 50%; bottom: 22%; transform: translateX(-50%); background: var(--gtk-panel); border: 1px solid var(--gtk-panel-border); padding: 9px 16px; border-radius: 10px; font: 600 15px var(--gtk-font); display: none; white-space: nowrap; }
.gtk-toasts { position: absolute; right: 20px; top: 20px; display: flex; flex-direction: column; gap: 8px; align-items: flex-end; }
.gtk-toast { background: var(--gtk-panel); border: 1px solid var(--gtk-panel-border); border-left: 3px solid var(--gtk-accent); padding: 10px 16px; border-radius: 10px; font: 500 14px var(--gtk-font); box-shadow: 0 8px 24px rgba(0,0,0,.3); }
.gtk-toast.gtk-success { border-left-color: var(--gtk-success); }
.gtk-toast.gtk-danger { border-left-color: var(--gtk-danger); }
.gtk-hotbar { position: absolute; left: 50%; bottom: 18px; transform: translateX(-50%); display: flex; gap: 6px; }
.gtk-slot { position: relative; width: 58px; height: 58px; border-radius: 10px; background: rgba(10,14,24,.7); border: 1px solid rgba(255,255,255,.14); display: flex; align-items: center; justify-content: center; font-size: 28px; pointer-events: auto; }
.gtk-slot.gtk-selected { border-color: var(--gtk-accent); box-shadow: 0 0 0 2px rgba(106,168,255,.35); }
.gtk-slot .gtk-count { position: absolute; right: 5px; bottom: 3px; font: 700 12px var(--gtk-font); text-shadow: 0 1px 2px #000; }
.gtk-slot .gtk-key { position: absolute; left: 5px; top: 3px; font: 700 10px var(--gtk-font); color: var(--gtk-muted); }
.gtk-slot.gtk-rarity-uncommon { border-color: #4fe08a88; } .gtk-slot.gtk-rarity-rare { border-color: #6aa8ffaa; } .gtk-slot.gtk-rarity-epic { border-color: #b56bffaa; } .gtk-slot.gtk-rarity-legendary { border-color: #ffb347cc; }
.gtk-grid { display: grid; grid-template-columns: repeat(var(--gtk-cols, 6), 58px); gap: 6px; }
.gtk-slot.gtk-drag-over { border-color: var(--gtk-accent2); background: rgba(181,107,255,.2); }
.gtk-slot.gtk-focus { border-color: var(--gtk-accent); }
.gtk-tooltip { margin-top: 14px; min-height: 64px; padding: 10px 12px; border-radius: 10px; background: rgba(255,255,255,.04); font-size: 13px; color: var(--gtk-muted); }
.gtk-tooltip b { color: var(--gtk-text); font-size: 15px; }
.gtk-loading { flex-direction: column; gap: 18px; background: radial-gradient(ellipse at center, #121a30, #05070d); }
.gtk-progress { width: min(420px, 80vw); height: 6px; border-radius: 3px; background: rgba(255,255,255,.1); overflow: hidden; }
.gtk-progress > div { height: 100%; width: 0; background: linear-gradient(90deg, var(--gtk-accent), var(--gtk-accent2)); transition: width .2s; }
.gtk-minimap { position: absolute; right: 20px; bottom: 20px; width: 160px; height: 160px; border-radius: 50%; overflow: hidden; border: 2px solid rgba(255,255,255,.25); background: rgba(10,14,24,.55); box-shadow: 0 8px 24px rgba(0,0,0,.35); }
.gtk-debug { position: absolute; left: 12px; top: 12px; font: 12px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace; background: rgba(0,0,0,.55); padding: 8px 10px; border-radius: 8px; white-space: pre; color: #cfe3ff; }
.gtk-dialog-text { color: var(--gtk-muted); margin: 0 0 20px; line-height: 1.5; max-width: 420px; }
.gtk-btn-row { display: flex; gap: 10px; justify-content: flex-end; }
.gtk-btn-row .gtk-btn { justify-content: center; min-width: 110px; }
@media (max-width: 640px) { .gtk-panel { padding: 20px; } .gtk-slot { width: 48px; height: 48px; font-size: 22px; } .gtk-grid { grid-template-columns: repeat(var(--gtk-cols, 6), 48px); } .gtk-bars { bottom: 230px; } .gtk-minimap { display: none; } }
`;
