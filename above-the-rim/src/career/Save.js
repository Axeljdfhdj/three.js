import { ATTRIBUTES, BODY_TYPES, HEIGHT_RANGE, POSITIONS, attributeCaps, startingAttributes } from '../sim/Attributes.js';
import { CELEBRATIONS, HAIR_COLORS, HAIR_STYLES, SKIN_TONES } from '../sim/Teams.js';
import { SHOT_STYLES } from '../sim/ShotModel.js';
import { DRIBBLE_STYLES } from '../sim/Moves.js';
import { clamp } from '../core/math.js';

const KEY = 'above-the-rim';
export const SAVE_VERSION = 1;

export const DEFAULT_SETTINGS = {
	quality: 'auto', camera: 'action', zoom: 1, shake: 1, difficulty: 'rookie', timing: 'manual', minutes: 2, replays: 'highlights',
	master: 0.8, effects: 0.9, crowd: 0.7, music: 0.5, meter: true, scouting: true, markers: true, touch: 'auto'
};

export function defaultHero() {

	const build = { position: 'SG', height: 1.93, wingspan: 2.01, body: 'athletic' };

	return Object.assign( {
		name: 'Rio Calder', number: 7, leftHanded: false, shotStyle: 'classic', dribbleStyle: 'control', celebration: 'pump',
		attrs: startingAttributes( build, 0.22 ),
		look: { skin: SKIN_TONES[ 3 ], hair: 'fade', hairColor: HAIR_COLORS[ 0 ], beard: false, headband: false, sleeve: false, shoes: '#f4f1ea' },
		kit: { primary: '#0f4a52', secondary: '#f4efe2', accent: '#ff5a36', pattern: 0 }
	}, build );

}

export function emptyTotals() {

	return { games: 0, wins: 0, pts: 0, reb: 0, ast: 0, stl: 0, blk: 0, tov: 0, fgm: 0, fga: 0, tpm: 0, tpa: 0, ftm: 0, fta: 0, dunks: 0, perfect: 0 };

}

export function defaultSave() {

	return {
		version: SAVE_VERSION,
		settings: Object.assign( {}, DEFAULT_SETTINGS ),
		hero: defaultHero(),
		created: false, // true once the player has been through the creator
		career: null,
		records: { contest: 0, streak: 0, drills: {}, highs: { pts: 0, reb: 0, ast: 0, stl: 0, blk: 0, tpm: 0 }, modes: {} },
		totals: emptyTotals(),
		achievements: {}
	};

}

const text = ( v, fallback, max ) => typeof v === 'string' && v.trim() ? v.trim().slice( 0, max ) : fallback;
const number = ( v, fallback, lo, hi ) => Number.isFinite( v ) ? clamp( v, lo, hi ) : fallback;
const oneOf = ( v, list, fallback ) => list.includes( v ) ? v : fallback;
const color = ( v, fallback ) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test( v ) ? v : fallback;

/** Returns a profile that is always safe to play with, whatever was stored. */
export function cleanHero( raw ) {

	const d = defaultHero(), h = raw && typeof raw === 'object' ? raw : {}, look = h.look || {}, kit = h.kit || {};
	const position = oneOf( h.position, POSITIONS, d.position );
	const [ lo, hi ] = HEIGHT_RANGE[ position ];
	const height = Math.round( number( h.height, ( lo + hi ) / 2, lo, hi ) * 100 ) / 100;
	const wingspan = Math.round( number( h.wingspan, height * 1.04, height * 0.97, height * 1.12 ) * 100 ) / 100;
	const build = { position, height, wingspan, body: oneOf( h.body, Object.keys( BODY_TYPES ), d.body ) };
	const caps = attributeCaps( build ), base = startingAttributes( build, 0.22 ), attrs = {};
	for ( const a of ATTRIBUTES ) attrs[ a ] = Math.round( number( h.attrs && h.attrs[ a ], base[ a ], 25, caps[ a ] ) );

	return Object.assign( {
		name: text( h.name, d.name, 22 ), number: Math.round( number( h.number, d.number, 0, 99 ) ), leftHanded: !! h.leftHanded,
		shotStyle: oneOf( h.shotStyle, Object.keys( SHOT_STYLES ), d.shotStyle ),
		dribbleStyle: oneOf( h.dribbleStyle, Object.keys( DRIBBLE_STYLES ), d.dribbleStyle ),
		celebration: oneOf( h.celebration, Object.keys( CELEBRATIONS ), d.celebration ),
		attrs,
		look: {
			skin: color( look.skin, d.look.skin ), hair: oneOf( look.hair, HAIR_STYLES, d.look.hair ), hairColor: color( look.hairColor, d.look.hairColor ),
			beard: !! look.beard, headband: !! look.headband, sleeve: !! look.sleeve, shoes: color( look.shoes, d.look.shoes )
		},
		kit: { primary: color( kit.primary, d.kit.primary ), secondary: color( kit.secondary, d.kit.secondary ), accent: color( kit.accent, d.kit.accent ), pattern: Math.round( number( kit.pattern, 0, 0, 4 ) ) }
	}, build );

}

function merge( base, over ) {

	if ( ! over || typeof over !== 'object' ) return base;
	const out = Object.assign( {}, base );

	for ( const k in base ) {

		if ( over[ k ] === undefined ) continue;
		const a = base[ k ], b = over[ k ];
		if ( a && typeof a === 'object' && ! Array.isArray( a ) ) out[ k ] = Object.keys( a ).length ? merge( a, b ) : b && typeof b === 'object' ? b : a;
		else if ( a === null || typeof a === typeof b ) out[ k ] = b;

	}

	return out;

}

/** Reads a stored save. Anything missing or damaged falls back to defaults. */
export function restore( json ) {

	const base = defaultSave();
	let data;

	try {

		data = typeof json === 'string' ? JSON.parse( json ) : json;

	} catch {

		return base;

	}

	if ( ! data || typeof data !== 'object' || data.version > SAVE_VERSION ) return base;
	const save = merge( base, data );
	save.version = SAVE_VERSION;
	save.hero = cleanHero( data.hero );
	const c = data.career;
	save.career = c && typeof c === 'object' && Array.isArray( c.schedule ) && Number.isInteger( c.chapter ) ? c : null;
	return save;

}

/** Local storage wrapper. Private windows and embedded pages may refuse storage. */
export class SaveFile {

	constructor( storage ) {

		this.storage = storage;
		this.available = true;
		let raw = null;

		try {

			raw = storage ? storage.getItem( KEY ) : null;

		} catch {

			this.available = false;

		}

		this.data = restore( raw );
		if ( ! storage ) this.available = false;

	}

	write() {

		try {

			this.storage.setItem( KEY, JSON.stringify( this.data ) );
			this.available = true;

		} catch {

			this.available = false;

		}

		return this.available;

	}

	reset() {

		const settings = this.data.settings;
		this.data = defaultSave();
		this.data.settings = settings;
		return this.write();

	}

}
