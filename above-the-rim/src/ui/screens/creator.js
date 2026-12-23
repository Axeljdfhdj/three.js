import { h, segmented, set, slider, stepper, swatches, toggle } from '../dom.js';
import { frame } from '../frame.js';
import { ATTRIBUTES, ATTRIBUTE_LABELS, BODY_TYPES, HEIGHT_RANGE, POSITIONS, POSITION_NAMES, attributeCaps, overall, startingAttributes } from '../../sim/Attributes.js';
import { CELEBRATIONS, HAIR_COLORS, HAIR_STYLES, SKIN_TONES } from '../../sim/Teams.js';
import { SHOT_STYLES } from '../../sim/ShotModel.js';
import { DRIBBLE_STYLES } from '../../sim/Moves.js';
import { clamp } from '../../core/math.js';
import { applyKit } from '../../app/teams.js';

const TABS = [[ 'body', 'Build' ], [ 'look', 'Look' ], [ 'kit', 'Uniform' ], [ 'style', 'Style' ]];
const PATTERNS = [ 'Side panels', 'Pinstripes', 'Chest sash', 'Fade', 'Side checks' ];
const KIT_COLORS = [ '#0f4a52', '#1f2f57', '#7b1f2b', '#b8402a', '#e2a02b', '#24583f', '#4b2d5c', '#16181c', '#f4efe2', '#8a9398' ];
const HAIR_LABELS = { buzz: 'Buzz cut', fade: 'Fade', afro: 'Afro', flat: 'Flat top', curls: 'Curls', braids: 'Braids', bun: 'Top knot', bald: 'Shaved' };
const SHOES = [ '#f4f1ea', '#16181c', '#ff5a36', '#1f6f78', '#e2b069', '#7b1f2b', '#2766a8' ];

let tab = 'body', timer = null;

export function metric( m ) {

	const inches = Math.round( m / 0.0254 );
	return `${ m.toFixed( 2 ) } m (${ Math.floor( inches / 12 ) }′${ inches % 12 }″)`;

}

/** Bars for the ceiling a build allows, with the current value inside. */
export function buildBars( hero, extra = () => null ) {

	const caps = attributeCaps( hero );

	return h( 'ul.bars', null, ATTRIBUTES.map( a => h( 'li', null,
		h( 'span', null, ATTRIBUTE_LABELS[ a ] ),
		h( 'div.bar', { style: { '--v': `${ hero.attrs[ a ] }%`, '--m': `${ caps[ a ] }%` } }, h( 'i' ) ),
		h( 'b', null, String( hero.attrs[ a ] ) ), h( 'small', null, `max ${ caps[ a ] }` ), extra( a, caps[ a ] ) ) ) );

}

export function creator( app, params, screens ) {

	const save = app.save.data, hero = save.hero, locked = !! save.career;
	const bars = h( 'div' ), nameHead = h( 'b' );

	const summary = () => {

		bars.replaceChildren( buildBars( hero ) );
		const caps = attributeCaps( hero ), sorted = ATTRIBUTES.slice().sort( ( a, b ) => caps[ b ] - caps[ a ] );
		bars.append( h( 'p.note', null, `Can become elite at ${ ATTRIBUTE_LABELS[ sorted[ 0 ] ].toLowerCase() } and ${ ATTRIBUTE_LABELS[ sorted[ 1 ] ].toLowerCase() }. Will always struggle with ${ ATTRIBUTE_LABELS[ sorted[ 8 ] ].toLowerCase() }.` ) );
		set( nameHead, `${ hero.position } ${ overall( hero.attrs, hero.position ) }` );

	};

	/** Updates the figure a moment after the last change. */
	const changed = ( rebuild = true ) => {

		save.created = true;
		applyKit( hero );
		summary();
		clearTimeout( timer );
		timer = setTimeout( () => {

			if ( rebuild && app.backdrop && app.backdrop.kind === 'hero' ) app.backdrop.refresh( hero, tab === 'kit' ? applyKit( hero ) : app.heroTeam() );
			app.persist();

		}, 140 );

	};

	const build = () => {

		if ( ! locked ) hero.attrs = startingAttributes( hero, 0.22 );
		changed();

	};

	const pages = {

		body() {

			const [ lo, hi ] = HEIGHT_RANGE[ hero.position ];
			if ( locked ) return [
				h( 'p.note', null, 'Height, build and position are fixed while a career is running. Start a new career to change them.' ),
				h( 'dl.facts', null, h( 'dt', null, 'Position' ), h( 'dd', null, POSITION_NAMES[ hero.position ] ), h( 'dt', null, 'Height' ), h( 'dd', null, metric( hero.height ) ), h( 'dt', null, 'Wingspan' ), h( 'dd', null, metric( hero.wingspan ) ), h( 'dt', null, 'Body' ), h( 'dd', null, BODY_TYPES[ hero.body ].label ) )
			];
			const wing = slider( 'Wingspan', { min: Math.round( hero.height * 97 ), max: Math.round( hero.height * 112 ), step: 1, value: Math.round( hero.wingspan * 100 ), format: v => metric( v / 100 ) }, v => {

				hero.wingspan = v / 100;
				build();

			} );
			return [
				segmented( 'Position', POSITIONS.map( p => [ p, p ] ), hero.position, v => {

					hero.position = v;
					const [ a, b ] = HEIGHT_RANGE[ v ], ratio = hero.wingspan / hero.height;
					hero.height = Math.round( clamp( hero.height, a, b ) * 100 ) / 100;
					hero.wingspan = Math.round( hero.height * ratio * 100 ) / 100;
					build();
					screens.refresh();

				} ),
				h( 'p.note', null, POSITION_NAMES[ hero.position ] ),
				slider( 'Height', { min: Math.round( lo * 100 ), max: Math.round( hi * 100 ), step: 1, value: Math.round( hero.height * 100 ), format: v => metric( v / 100 ) }, v => {

					const ratio = hero.wingspan / hero.height;
					hero.height = v / 100;
					hero.wingspan = Math.round( v * ratio ) / 100;
					Object.assign( wing.input, { min: Math.round( v * 0.97 ), max: Math.round( v * 1.12 ), value: Math.round( hero.wingspan * 100 ) } );
					set( wing.querySelector( 'output' ), metric( hero.wingspan ) );
					build();

				} ),
				wing,
				segmented( 'Body', Object.keys( BODY_TYPES ).map( k => [ k, BODY_TYPES[ k ].label ] ), hero.body, v => {

					hero.body = v;
					build();

				} )
			];

		},

		look: () => [
			swatches( 'Skin', SKIN_TONES, hero.look.skin, v => ( hero.look.skin = v, changed() ) ),
			stepper( 'Hair', HAIR_STYLES, hero.look.hair, v => HAIR_LABELS[ v ], v => ( hero.look.hair = v, changed() ) ),
			swatches( 'Hair color', HAIR_COLORS, hero.look.hairColor, v => ( hero.look.hairColor = v, changed() ) ),
			toggle( 'Beard', hero.look.beard, v => ( hero.look.beard = v, changed() ) ),
			toggle( 'Headband', hero.look.headband, v => ( hero.look.headband = v, changed() ) ),
			toggle( 'Shooting sleeve', hero.look.sleeve, v => ( hero.look.sleeve = v, changed() ) ),
			swatches( 'Shoes', SHOES, hero.look.shoes, v => ( hero.look.shoes = v, changed() ), true )
		],

		kit: () => [
			h( 'p.note', null, 'Your colors for pickup games and the practice gym. Clubs you join bring their own uniforms.' ),
			swatches( 'Jersey', KIT_COLORS, hero.kit.primary, v => ( hero.kit.primary = v, changed() ), true ),
			swatches( 'Numbers', KIT_COLORS, hero.kit.secondary, v => ( hero.kit.secondary = v, changed() ), true ),
			swatches( 'Accent', [ '#ff5a36', '#e2b069', '#58d6a0', '#4fa8d8', '#f4efe2', '#16181c' ], hero.kit.accent, v => ( hero.kit.accent = v, changed() ), true ),
			stepper( 'Pattern', [ 0, 1, 2, 3, 4 ], hero.kit.pattern, v => PATTERNS[ v ], v => ( hero.kit.pattern = v, changed() ) )
		],

		style: () => [
			stepper( 'Jump shot', Object.keys( SHOT_STYLES ), hero.shotStyle, v => h( 'div', null, h( 'b', null, SHOT_STYLES[ v ].label ), h( 'span', null, SHOT_STYLES[ v ].note ) ), v => ( hero.shotStyle = v, changed( false ) ) ),
			stepper( 'Dribble', Object.keys( DRIBBLE_STYLES ), hero.dribbleStyle, v => h( 'div', null, h( 'b', null, DRIBBLE_STYLES[ v ].label ), h( 'span', null, DRIBBLE_STYLES[ v ].note ) ), v => ( hero.dribbleStyle = v, changed() ) ),
			segmented( 'Shooting hand', [[ false, 'Right' ], [ true, 'Left' ]], hero.leftHanded, v => ( hero.leftHanded = v, changed() ) ),
			stepper( 'Celebration', Object.keys( CELEBRATIONS ), hero.celebration, v => CELEBRATIONS[ v ], v => {

				hero.celebration = v;
				changed( false );
				const p = app.backdrop && app.backdrop.match.user;
				if ( p ) {

					app.backdrop.match.deadBall();
					p.emote = { kind: 'big', t: 0, duration: 1.9 };
					clearTimeout( app.backdrop.returnBall );
					app.backdrop.returnBall = setTimeout( () => app.backdrop && app.backdrop.kind === 'hero' && app.backdrop.match.rules.giveNow( p ), 2000 );

				}

			} )
		]

	};

	const name = h( 'input', { type: 'text', maxlength: 22, value: hero.name, 'aria-label': 'Name', autocomplete: 'off', spellcheck: 'false' } );
	name.addEventListener( 'change', () => {

		hero.name = name.value.trim() || 'Rio Calder';
		name.value = hero.name;
		changed();

	} );
	const number = h( 'input.number', { type: 'number', min: 0, max: 99, value: hero.number, 'aria-label': 'Jersey number' } );
	number.addEventListener( 'change', () => {

		hero.number = Math.round( clamp( Number( number.value ) || 0, 0, 99 ) );
		number.value = hero.number;
		changed();

	} );

	summary();
	if ( app.backdrop ) app.backdrop.close = tab === 'look' ? 1 : 0;

	const spin = d => ( {
		onpointerdown: () => app.backdrop && ( app.backdrop.spin = d ), onpointerup: () => app.backdrop && ( app.backdrop.spin = 0 ), onpointerleave: () => app.backdrop && ( app.backdrop.spin = 0 ),
		onclick: () => app.backdrop && ( app.backdrop.turn += d * 0.35 )
	} );

	return h( 'div', null,
		frame( screens, 'My player', [
			h( 'div.identity', null, h( 'label', null, 'Name', name ), h( 'label', null, 'Number', number ) ),
			h( 'div.tabs', { role: 'tablist' }, TABS.map( ( [ id, label ] ) => h( 'button', { role: 'tab', 'aria-selected': String( tab === id ), data: { key: `tab-${ id }`, ...( tab === id ? { first: '' } : {} ) }, onclick: () => {

				tab = id;
				screens.refresh();

			} }, label ) ) ),
			h( 'div.page', null, pages[ tab ]() )
		], { foot: h( 'div.turn', null, h( 'button', { 'aria-label': 'Turn left', ...spin( - 1.6 ) }, '⟲' ), h( 'button', { 'aria-label': 'Turn right', ...spin( 1.6 ) }, '⟳' ) ) } ),
		h( 'aside.build', null, h( 'h2', null, 'Build ', nameHead ), bars ) );

}
