import { h, segmented, table } from '../dom.js';
import { frame } from '../frame.js';
import { ink } from '../Hud.js';
import { buildBars, metric } from './creator.js';
import { eventTitle } from './play.js';
import { overall, upgradeCost } from '../../sim/Attributes.js';
import { DRILLS } from '../../sim/rules/DrillRules.js';
import { teamRating, teamRoster } from '../../sim/Teams.js';
import { VENUES } from '../../render/Venue.js';
import { acceptOffer, chapterOf, nextEvent, objectivesFor, ranking, startCareer, venueFor } from '../../career/Career.js';
import { CHAPTERS, PATH, PHILOSOPHY, careerTeam, coachOf } from '../../career/Story.js';
import { averages, levelProgress, upgrade } from '../../career/Progress.js';
import { unlock } from '../../career/Achievements.js';

let tab = 'next', confirming = false;

export function career( app, params, screens ) {

	const save = app.save.data;

	if ( ! params.seen ) {

		params.seen = true;
		tab = 'next';
		confirming = false;

	}

	return save.career ? hub( app, screens, save, save.career ) : intro( app, screens, save );

}

function intro( app, screens, save ) {

	const hero = save.hero;
	let minutes = save.settings.minutes;

	return frame( screens, 'Career', [
		h( 'p.lede', null, `${ hero.name } is ${ metric( hero.height ) } tall and nobody has heard of them yet. Win on the neighborhood court, earn an academy place, carry a school, survive the amateur circuit and chase a championship.` ),
		segmented( 'Quarter length', [[ 1, '1 min' ], [ 2, '2 min' ], [ 3, '3 min' ], [ 5, '5 min' ]], minutes, v => minutes = v ),
		h( 'p.note', null, 'Height, wingspan, body type and position are locked once the career starts.' ),
		h( 'div.row', null,
			h( 'button.primary', { data: { first: '' }, onclick: () => {

				save.career = startCareer( hero, Math.floor( Math.random() * 1e9 ) + 1, minutes );
				app.persist();
				tab = 'next';
				screens.refresh();

			} }, 'Start career' ),
			h( 'button', { onclick: () => screens.open( 'creator' ) }, 'Edit player' ) )
	] );

}

function hub( app, screens, save, c ) {

	const hero = save.hero, team = careerTeam( c.teamId ), coach = coachOf( team ), chapter = chapterOf( c );
	const inFinals = c.schedule.some( e => e.stage === 'championship' ), step = inFinals ? 5 : c.chapter;
	const offers = c.phase === 'offers';
	if ( offers && tab === 'next' ) tab = 'offers';
	if ( ! offers && tab === 'offers' ) tab = 'next';
	const tabs = [ offers ? [ 'offers', 'Offers' ] : [ 'next', 'Next' ], [ 'improve', c.sp ? `Improve (${ c.sp })` : 'Improve' ], [ 'season', 'Season' ], [ 'story', 'Story' ]];
	const pages = { next: nextPage, offers: offersPage, improve: improvePage, season: seasonPage, story: storyPage };

	return frame( screens, team.name, [
		h( 'ol.path', { 'aria-label': 'Career path' }, PATH.map( ( name, i ) => h( i < step ? 'li.done' : i === step ? 'li.now' : 'li', null, name ) ) ),
		h( 'div.status', null,
			h( 'div', null, h( 'b', null, String( overall( hero.attrs, hero.position ) ) ), h( 'span', null, `${ hero.position } overall` ) ),
			h( 'div', null, h( 'b', null, `Level ${ c.level }` ), h( 'i.meterbar', { style: { '--v': levelProgress( c ) } } ) ),
			h( 'div', null, h( 'b', null, coach.street ? 'Reggie' : `Coach ${ coach.name.split( ' ' ).pop() }` ), h( 'i.meterbar.trust', { style: { '--v': c.trust / 100 }, title: `Trust ${ c.trust } of 100` } ) ),
			chapter.goal ? h( 'div', null, h( 'b', null, `${ c.reputation } of ${ chapter.goal }` ), h( 'span', null, 'Reputation' ) ) : h( 'div', null, h( 'b', null, `Season ${ c.season }` ), h( 'span', null, `${ c.titles.length } ${ c.titles.length === 1 ? 'title' : 'titles' }` ) ) ),
		h( 'div.tabs', { role: 'tablist' }, tabs.map( ( [ id, label ] ) => h( 'button', { role: 'tab', 'aria-selected': String( tab === id ), data: { key: `tab-${ id }` }, onclick: () => {

			tab = id;
			confirming = false;
			screens.refresh();

		} }, label ) ) ),
		h( 'div.page', null, pages[ tab ]( app, screens, save, c ) )
	], { side: 'left.wide' } );

}

function nextPage( app, screens, save, c ) {

	const e = nextEvent( c ), chapter = chapterOf( c );
	const goals = objectivesFor( c, save.hero, e ), coach = coachOf( careerTeam( c.teamId ) );
	const rival = e.type === 'game' ? careerTeam( e.opponent ) : null;

	return [
		h( 'div.event', { style: rival ? { '--c': rival.colors.primary, '--i': ink( rival.colors.primary ) } : { '--c': '#e2b069', '--i': '#0c1f22' } },
			h( 'span', null, `${ e.label }. ${ VENUES[ e.type === 'drill' ? 'academy' : venueFor( c, e ) ].label }` ),
			h( 'h2', null, eventTitle( e ) ),
			rival ? h( 'p', null, `${ teamRating( teamRoster( rival, 5 ) ) } overall. ${ PHILOSOPHY[ rival.style ].label }: ${ rival.style === 'stars' ? 'they live off one scorer.' : { balanced: 'no obvious weakness.', spacing: 'do not lose their shooters.', inside: 'box out or suffer.', pickroll: 'talk through the screens.', pressure: 'protect your dribble.' }[ rival.style ] }` ) : h( 'p', null, `${ DRILLS[ e.drill ].text }.` ),
			goals.length ? h( 'div.asks', null, h( 'b', null, `${ coach.street ? 'Reggie' : 'Coach' } wants` ), h( 'ul', null, goals.map( g => h( 'li', null, g.text ) ) ) ) : null ),
		h( 'button.primary', { data: { first: '' }, onclick: () => app.playCareer( e ) }, e.type === 'drill' ? 'Start training' : 'Play game' ),
		h( 'p.note', null, chapter.text )
	];

}

function offersPage( app, screens, save, c ) {

	return [
		h( 'p.lede', null, c.chapter === 4 ? 'Pick the club you want to play for next season.' : 'Pick your next team. Stronger teams win more, weaker teams pay more in training time.' ),
		h( 'div.offers', null, c.offers.map( ( o, i ) => {

			const t = careerTeam( o.teamId ), coach = coachOf( t );
			return h( 'button.offer', { data: i ? {} : { first: '' }, style: { '--c': t.colors.primary, '--i': ink( t.colors.primary ) }, onclick: () => {

				acceptOffer( save, o.teamId );
				for ( const a of unlock( { save } ) ) app.toast( a.title, a.text, true );
				app.persist();
				app.audio.play( 'reward', { gain: 0.5, steady: true } );
				tab = 'next';
				screens.refresh();
				if ( app.backdrop && app.backdrop.kind === 'hero' ) app.backdrop.refresh( save.hero, t );

			} },
			h( 'i', null, t.abbr ),
			h( 'div', null, h( 'b', null, o.teamId === c.teamId ? `Stay with ${ t.name }` : t.name ), h( 'span', null, `${ teamRating( teamRoster( t, 5 ) ) } overall. Coach ${ coach.name }` ), h( 'span', null, `${ PHILOSOPHY[ coach.style ].label }: ${ PHILOSOPHY[ coach.style ].note }` ) ),
			h( 'em', null, `+${ o.bonus } skill points` ) );

		} ) )
	];

}

function improvePage( app, screens, save, c ) {

	return [
		h( 'p.lede', null, c.sp ? `${ c.sp } skill points to spend. Higher ratings cost more, and your build sets the ceiling.` : 'Earn skill points from games, training and coach goals.' ),
		buildBars( save.hero, ( a, cap ) => {

			const v = save.hero.attrs[ a ], cost = upgradeCost( v );
			return h( 'button.plus', { data: { key: `up-${ a }` }, disabled: v >= cap || c.sp < cost, 'aria-label': `Improve ${ a } for ${ cost } skill points`, onclick: () => {

				if ( ! upgrade( save.hero, c, a ) ) return;
				app.persist();
				screens.refresh();

			} }, v >= cap ? 'Max' : `+1 for ${ cost }` );

		} )
	];

}

function seasonPage( app, screens, save, c ) {

	const out = [];

	if ( c.standings ) {

		const order = ranking( c.standings );
		out.push( h( 'h3', null, 'Standings' ), table( [ 'Team', 'W', 'L', 'Diff' ], order.map( id => {

			const t = c.standings[ id ], d = t.pf - t.pa;
			return [ careerTeam( id ).name, t.w, t.l, d > 0 ? `+${ d }` : d ];

		} ), { highlight: order.indexOf( c.teamId ) } ) );

	}

	if ( c.bracket ) out.push( h( 'h3', null, c.chapter === 4 ? 'Playoffs' : 'Bracket' ), h( 'div.bracket', null, c.bracket.rounds.map( r => h( 'div', null, r.map( m => {

		const line = ( id, k ) => h( id === c.teamId ? 'span.me' : 'span', null, careerTeam( id ).name, h( 'b', null, m.score ? String( m.score[ k ] ) : '' ) );
		return h( 'div.tie', { data: { won: m.score ? m.score[ 0 ] > m.score[ 1 ] ? 'a' : 'b' : '' } }, line( m.a, 0 ), line( m.b, 1 ) );

	} ) ) ) ) );

	out.push( h( 'h3', null, 'Schedule' ), h( 'ul.schedule', null, c.schedule.map( e => h( 'li', null,
		h( 'span', null, e.label ), h( 'b', null, eventTitle( e ) ),
		h( e.result ? e.type === 'drill' ? 'em' : e.result.won ? 'em.won' : 'em.lost' : 'em', null, ! e.result ? '' : e.type === 'drill' ? [ 'No medal', 'Bronze', 'Silver', 'Gold' ][ e.result.medal ] : `${ e.result.won ? 'W' : 'L' } ${ e.result.score.join( ' – ' ) }  ${ e.result.grade }` ) ) ) ) );
	return out;

}

function storyPage( app, screens, save, c ) {

	const seasons = c.log.concat( c.seasonTotals.games ? [ { chapter: c.chapter, season: c.season, teamId: c.teamId, totals: c.seasonTotals } ] : [] );

	return [
		c.titles.length ? h( 'ul.titles', null, c.titles.map( t => h( 'li', null, `${ t.name }, season ${ t.season }` ) ) ) : null,
		h( 'h3', null, 'Lately' ),
		h( 'ul.news', null, c.news.map( n => h( 'li', null, n ) ) ),
		seasons.length ? [ h( 'h3', null, 'By season' ), table( [ 'Season', 'G', 'PTS', 'REB', 'AST', 'FG%', '3P%' ], seasons.map( s => {

			const a = averages( s.totals );
			return [ `${ careerTeam( s.teamId ).abbr } ${ CHAPTERS[ s.chapter ].title } ${ s.season }`, s.totals.games, a.pts, a.reb, a.ast, a.fg, a.tp ];

		} ) ) ] : null,
		h( 'div.danger', null, confirming
			? [ h( 'p', null, 'This deletes the career and every skill point spent. Records and achievements stay.' ), h( 'div.row', null,
				h( 'button.warn', { onclick: () => {

					save.career = null;
					confirming = false;
					tab = 'next';
					app.persist();
					screens.refresh();

				} }, 'Delete career' ), h( 'button', { onclick: () => {

					confirming = false;
					screens.refresh();

				} }, 'Keep it' ) ) ]
			: h( 'button', { onclick: () => {

				confirming = true;
				screens.refresh();

			} }, 'Start over' ) )
	];

}
