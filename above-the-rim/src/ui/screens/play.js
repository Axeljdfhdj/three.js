import { h, segmented, stepper, toggle } from '../dom.js';
import { frame } from '../frame.js';
import { ink } from '../Hud.js';
import { DIFFICULTIES, MODES } from '../../sim/Modes.js';
import { DRILLS } from '../../sim/rules/DrillRules.js';
import { overall } from '../../sim/Attributes.js';
import { teamRating, teamRoster } from '../../sim/Teams.js';
import { VENUES } from '../../render/Venue.js';
import { chapterOf, nextEvent } from '../../career/Career.js';
import { PHILOSOPHY, careerTeam } from '../../career/Story.js';
import { EXHIBITION_TEAMS, exhibitionTeam } from '../../app/teams.js';

export function eventTitle( e ) {

	return e.type === 'drill' ? DRILLS[ e.drill ].title : `${ e.mode } vs ${ careerTeam( e.opponent ).name }`;

}

export function home( app, params, screens ) {

	const save = app.save.data, c = save.career, medals = Object.values( save.records.drills ).reduce( ( n, d ) => n + d.medal, 0 );
	const next = c ? c.phase === 'offers' ? 'You have offers to answer' : `Next: ${ eventTitle( nextEvent( c ) ) }` : 'From an empty court to a championship';
	const item = ( title, note, go, first ) => h( 'button', { onclick: go, data: first ? { first: '' } : {} }, h( 'b', null, title ), h( 'span', null, note ) );

	return h( 'div', null,
		h( 'div.title', null, h( 'h1', null, h( 'span', null, 'Above' ), h( 'span', null, 'the rim' ) ) ),
		h( 'nav.menu', { 'aria-label': 'Main menu' },
			item( 'Career', next, async () => {

				await app.showHero( c ? chapterOf( c ).venue === 'cage' ? 'cage' : 'academy' : 'cage' );
				screens.open( 'career' );

			}, true ),
			item( 'Quick game', '1v1, 2v2, 3v3 or 5v5', () => screens.open( 'quick' ) ),
			item( 'Shooting', 'Practice gym and three-point contest', () => screens.open( 'shooting' ) ),
			item( 'Academy', `Seven drills, ${ medals } of 21 medals`, () => screens.open( 'academy' ) ),
			item( 'My player', `${ save.hero.name }, ${ overall( save.hero.attrs, save.hero.position ) } overall`, async () => {

				await app.showHero( 'academy' );
				screens.open( 'creator' );

			} ),
			h( 'div.minor', null,
				h( 'button', { onclick: () => screens.open( 'records' ) }, 'Records' ),
				h( 'button', { onclick: () => screens.open( 'controls' ) }, 'Controls' ),
				h( 'button', { onclick: () => screens.open( 'settings' ) }, 'Settings' ) ) ) );

}

function teamLine( t, size ) {

	return h( 'div.teamline', { style: { '--c': t.colors.primary, '--i': ink( t.colors.primary ) } },
		h( 'i', null, t.abbr ), h( 'div', null, h( 'b', null, t.name ), h( 'span', null, `${ teamRating( teamRoster( t, size ) ) } overall. ${ PHILOSOPHY[ t.style ].label }` ) ) );

}

const choice = { mode: '3v3', home: 'solara', away: 'kingsport', venue: 'auto', hero: false };

export function quick( app, params, screens ) {

	const s = app.save.data.settings, size = () => MODES[ choice.mode ].size, ids = EXHIBITION_TEAMS.map( t => t.id );
	const lines = [];
	const teamPicker = ( label, key ) => stepper( label, ids, choice[ key ], id => {

		const line = teamLine( exhibitionTeam( id ), size() );
		lines.push( line );
		return line;

	}, id => choice[ key ] = id );
	const minutes = segmented( 'Quarter length', [[ 1, '1 min' ], [ 2, '2 min' ], [ 3, '3 min' ], [ 5, '5 min' ]], s.minutes, v => app.set( 'minutes', v ) );
	minutes.hidden = choice.mode !== '5v5';
	const rule = h( 'p.note', null, MODES[ choice.mode ].note );

	const start = () => {

		let away = exhibitionTeam( choice.away );
		const first = exhibitionTeam( choice.home );
		if ( away === first ) away = exhibitionTeam( ids[ ( ids.indexOf( away.id ) + 1 ) % ids.length ] );
		const venue = choice.venue === 'auto' ? first.tier <= 1 || MODES[ choice.mode ].half && first.tier < 3 ? 'cage' : { 2: 'academy', 3: 'school', 4: 'hall', 5: 'arena' }[ first.tier ] : choice.venue;
		app.playQuick( { mode: choice.mode, home: first, away, venue, hero: choice.hero } );

	};

	return frame( screens, 'Quick game', [
		segmented( 'Players', Object.keys( MODES ).map( k => [ k, MODES[ k ].label ] ), choice.mode, v => {

			choice.mode = v;
			screens.refresh();

		} ),
		rule,
		segmented( 'Play as', [[ false, 'Whole team' ], [ true, 'My player' ]], choice.hero, v => choice.hero = v ),
		teamPicker( 'Your team', 'home' ),
		teamPicker( 'Opponent', 'away' ),
		stepper( 'Court', [ 'auto', ...Object.keys( VENUES ) ], choice.venue, v => v === 'auto' ? 'Home court' : VENUES[ v ].label, v => choice.venue = v ),
		segmented( 'Difficulty', Object.keys( DIFFICULTIES ).map( k => [ k, DIFFICULTIES[ k ].label ] ), s.difficulty, v => app.set( 'difficulty', v ) ),
		minutes
	], { foot: h( 'button.primary', { onclick: start, data: { first: '' } }, 'Tip off' ) } );

}

let defender = false;

export function shooting( app, params, screens ) {

	const save = app.save.data;

	return frame( screens, 'Shooting', [
		h( 'section.block', null, h( 'h2', null, 'Practice gym' ),
			h( 'p', null, `Shoot from anywhere. Every attempt is charted and the ball comes back to you. Best streak: ${ save.records.streak }.` ),
			toggle( 'Add a defender', defender, v => defender = v ),
			h( 'button.primary', { onclick: () => app.playPractice( defender ), data: { first: '' } }, 'Start shooting' ) ),
		h( 'section.block', null, h( 'h2', null, 'Three-point contest' ),
			h( 'p', null, `Five racks, 25 balls, 60 seconds. The top three of eight shoot again for the title. Best round: ${ save.records.contest }.` ),
			h( 'button.primary', { onclick: () => app.startContest() }, 'Enter contest' ) )
	] );

}

export function medalName( n ) {

	return [ 'No medal', 'Bronze', 'Silver', 'Gold' ][ n ];

}

export function academy( app, params, screens ) {

	const records = app.save.data.records.drills;

	return frame( screens, 'Academy', h( 'div.drills', null, Object.keys( DRILLS ).map( ( id, i ) => {

		const d = DRILLS[ id ], r = records[ id ];
		return h( 'button.drill', { onclick: () => app.playDrill( id ), data: i ? {} : { first: '' } },
			h( 'i.medal', { data: { medal: r ? r.medal : 0 }, title: medalName( r ? r.medal : 0 ) } ),
			h( 'div', null, h( 'b', null, d.title ), h( 'span', null, `${ d.text }.` ) ),
			h( 'div.goals', null, h( 'span', null, `${ d.lower ? 'Under ' : '' }${ d.goals.join( ' / ' ) } ${ d.unit }` ), r ? h( 'em', null, `Best ${ d.lower ? r.best.toFixed( 1 ) : r.best }` ) : null ) );

	} ) ), { note: 'Bronze, silver and gold targets are shown on the right.' } );

}
