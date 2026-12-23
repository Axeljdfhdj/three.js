import { h, segmented, slider, table, toggle } from '../dom.js';
import { frame } from '../frame.js';
import { ink } from '../Hud.js';
import { medalName } from './play.js';
import { ACTIONS, PROMPTS } from '../../input/bindings.js';
import { CAMERAS } from '../../render/CameraRig.js';
import { DIFFICULTIES } from '../../sim/Modes.js';
import { DRILLS } from '../../sim/rules/DrillRules.js';
import { ACHIEVEMENTS } from '../../career/Achievements.js';
import { averages, percent, performance, gradeFor, summarize } from '../../career/Progress.js';
import { nextEvent } from '../../career/Career.js';

const pct = v => `${ Math.round( v * 100 ) }%`;

export function settings( app, params, screens ) {

	const s = app.save.data.settings, volume = ( label, key ) => slider( label, { min: 0, max: 1, step: 0.05, value: s[ key ], format: pct }, v => app.set( key, v ) );

	return frame( screens, 'Settings', [
		h( 'h2', null, 'Play' ),
		segmented( 'Difficulty', Object.keys( DIFFICULTIES ).map( k => [ k, DIFFICULTIES[ k ].label ] ), s.difficulty, v => app.set( 'difficulty', v ) ),
		segmented( 'Shot timing', [[ 'manual', 'I release' ], [ 'assisted', 'Release for me' ]], s.timing, v => app.set( 'timing', v ) ),
		h( 'p.note', null, 'Assisted release uses the shooting rating for its timing. Your own timing can beat it.' ),
		toggle( 'Shot meter', s.meter, v => app.set( 'meter', v ) ),
		toggle( 'Defense reads', s.scouting, v => app.set( 'scouting', v ) ),
		toggle( 'Player and pass markers', s.markers, v => app.set( 'markers', v ) ),
		segmented( 'Automatic replays', [[ 'highlights', 'Highlights' ], [ 'off', 'Off' ]], s.replays, v => app.set( 'replays', v ) ),
		segmented( 'Touch controls', [[ 'auto', 'Automatic' ], [ 'on', 'On' ], [ 'off', 'Off' ]], s.touch, v => app.set( 'touch', v ) ),
		h( 'h2', null, 'Camera' ),
		segmented( 'View', Object.keys( CAMERAS ).map( k => [ k, CAMERAS[ k ].label ] ), s.camera, v => app.set( 'camera', v ) ),
		slider( 'Distance', { min: 0.65, max: 1.6, step: 0.05, value: s.zoom, format: pct }, v => app.set( 'zoom', v ) ),
		slider( 'Camera shake', { min: 0, max: 1, step: 0.1, value: s.shake, format: pct }, v => app.set( 'shake', v ) ),
		h( 'h2', null, 'Picture' ),
		segmented( 'Quality', [[ 'auto', 'Automatic' ], [ 'low', 'Low' ], [ 'medium', 'Medium' ], [ 'high', 'High' ]], s.quality, v => app.set( 'quality', v ) ),
		h( 'p.note', null, 'Player and crowd detail change when the next court loads.' ),
		document.fullscreenEnabled ? h( 'button', { onclick: () => {

			const done = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
			if ( done && done.catch ) done.catch( () => {} );

		} }, 'Toggle full screen' ) : null,
		h( 'h2', null, 'Sound' ),
		volume( 'Everything', 'master' ), volume( 'Court', 'effects' ), volume( 'Crowd', 'crowd' ), volume( 'Menu music', 'music' )
	] );

}

export function controls( app, params, screens ) {

	const devices = [[ 'keyboard', 'Keyboard' ], [ 'gamepad', 'Controller' ], [ 'touch', 'Touch' ]];
	const start = params.device || ( app.input.device in PROMPTS ? app.input.device : 'keyboard' ), p = PROMPTS[ start ];
	const line = ( id, label ) => p[ id ] ? h( 'tr', null, h( 'td', null, label || ACTIONS[ id ].label ), h( 'td', null, h( 'kbd', null, p[ id ] ), start === 'keyboard' && PROMPTS.mouse[ id ] && id !== 'camera' ? h( 'kbd', null, PROMPTS.mouse[ id ] ) : null ) ) : null;
	const group = ( title, ids ) => h( 'section', null, h( 'h2', null, title ), h( 'table.keys', null, h( 'tbody', null, ids.map( id => Array.isArray( id ) ? line( ...id ) : line( id ) ) ) ) );

	return frame( screens, 'Controls', [
		segmented( 'Device', devices, start, v => {

			params.device = v;
			screens.refresh();

		} ),
		h( 'div.columns', null,
			group( 'Movement', [[ 'move', 'Move' ], 'sprint', 'stance', 'jump' ] ),
			group( 'Offense', [ 'shoot', 'pass', 'bounce', 'lob', 'screen' ] ),
			group( 'Ball handling', [ 'crossover', 'hesitation', 'behind', 'between', 'spin', 'stepback' ] ),
			group( 'Defense', [ 'block', 'steal', 'switchPlayer' ] ),
			group( 'Match', [ 'camera', 'replay', 'pause' ] ),
			h( 'section', null, h( 'h2', null, 'Which shot you take' ), h( 'ul.tips', null,
				h( 'li', null, 'Tap shoot for a pump fake. Hold it to rise, and let go at the top of the arc.' ),
				h( 'li', null, 'Drive at the rim for a layup. Keep sprinting to dunk, if your build can.' ),
				h( 'li', null, 'Hold away from the basket for a fadeaway. Drive from further out for a floater.' ),
				h( 'li', null, 'Shoot from a post up for a hook. Shoot right after a step-back for a step-back jumper.' ),
				start === 'keyboard' ? h( 'li', null, 'Mouse wheel zooms, dragging with the middle button orbits the camera.' ) : null ) ) )
	], { side: 'left.wide' } );

}

export function box( summary ) {

	return summary.teams.filter( t => t.players.length ).map( ( t, i ) => h( 'section.box', { style: { '--c': t.colors.primary, '--i': ink( t.colors.primary ) } },
		h( 'h3', null, t.name, h( 'b', null, summary.mode in { practice: 1, drill: 1 } ? '' : String( summary.score[ i ] ) ) ),
		table( [ 'Player', 'PTS', 'REB', 'AST', 'STL', 'BLK', 'TO', 'FG', '3P', 'FT', '+/−' ], t.players.map( p => {

			const s = p.stats;
			return [ `${ p.number } ${ p.name }`, s.pts, s.reb, s.ast, s.stl, s.blk, s.tov, `${ s.fgm }-${ s.fga }`, `${ s.tpm }-${ s.tpa }`, `${ s.ftm }-${ s.fta }`, s.plusMinus > 0 ? `+${ s.plusMinus }` : s.plusMinus ];

		} ), { highlight: summary.user && summary.user.team === i ? summary.user.slot : - 1 } ) ) );

}

export function pause( app, params, screens ) {

	const s = app.session, m = s.match, game = m.config.rules === 'game';

	return h( 'div', null,
		frame( screens, 'Paused', h( 'nav.menu.small', null,
			h( 'button', { data: { first: '' }, onclick: () => app.resume() }, h( 'b', null, 'Resume' ) ),
			h( 'button', { onclick: () => {

				app.resume();
				s.replay();

			} }, h( 'b', null, 'Instant replay' ) ),
			h( 'button', { onclick: () => screens.open( 'controls' ) }, h( 'b', null, 'Controls' ) ),
			h( 'button', { onclick: () => screens.open( 'settings' ) }, h( 'b', null, 'Settings' ) ),
			app.current && app.current.again ? h( 'button', { onclick: () => app.restart() }, h( 'b', null, 'Restart' ) ) : null,
			h( 'button', { onclick: () => app.quit() }, h( 'b', null, m.config.rules === 'practice' ? 'Leave gym' : 'Leave game' ), app.current && app.current.event ? h( 'span', null, 'You can play this game again later' ) : null ) ), { back: false } ),
		game ? h( 'aside.build.boxes', null, box( summarize( m ) ) ) : null );

}

export function results( app, { summary, report, options }, screens ) {

	const u = summary.user, mode = summary.mode, stats = u && u.locked ? summary.teams[ u.team ].players[ u.slot ].stats : null;
	const drill = mode === 'drill' ? summary.result : null, spec = drill && DRILLS[ drill.drill ];
	const isCareer = !! options.event, ratio = stats && ! drill ? performance( summary, stats ) : 0;
	leaveWith( screens, () => app.quit() );
	const title = drill ? medalName( drill.medal ) : report && report.title ? report.title : summary.won ? 'Win' : 'Loss';

	const top = drill
		? h( 'div.final', null, h( 'i.medal.large', { data: { medal: drill.medal } } ), h( 'div', null, h( 'b', null, `${ spec.lower ? drill.value.toFixed( 1 ) : drill.value } ${ spec.unit }` ), h( 'span', null, drill.medal < 3 ? `${ medalName( drill.medal + 1 ) } needs ${ spec.goals[ drill.medal ] }${ spec.lower ? ' or less' : '' }` : 'Top target reached' ) ) )
		: h( 'div.final', null, summary.teams.map( ( t, i ) => h( 'div.score', { style: { '--c': t.colors.primary, '--i': ink( t.colors.primary ) } }, h( 'span', null, t.abbr ), h( 'b', null, String( summary.score[ i ] ) ) ) ),
			stats ? h( 'div.grade', null, h( 'b', null, report ? report.grade : gradeFor( ratio ) ), h( 'span', null, 'Your game' ) ) : null );

	const gains = report ? h( 'div.gains', null,
		h( 'p', null, h( 'b', null, `+${ report.sp }` ), ' skill points' ), h( 'p', null, h( 'b', null, `+${ report.xp }` ), report.levels ? ` experience, level ${ app.save.data.career.level }` : ' experience' ),
		h( 'p', null, h( 'b', null, `+${ report.rep }` ), ' reputation' ), h( 'p', null, h( 'b', null, `${ report.trust >= 0 ? '+' : '−' }${ Math.abs( report.trust ) }` ), ' coach trust' ) ) : null;
	const c = app.save.data.career;

	const next = async () => {

		await app.showHero( c.chapter ? 'academy' : 'cage' );
		screens.reset( 'career' );

	};

	return frame( screens, title, [
		top,
		report && report.objectives ? h( 'ul.asks', null, report.objectives.map( o => h( o.met ? 'li.met' : 'li', null, o.text ) ) ) : null,
		gains,
		report && report.news.length ? h( 'ul.news', null, report.news.map( n => h( 'li', null, n ) ) ) : null,
		drill ? null : box( summary )
	], { side: 'left.wide', back: false, foot: h( 'div.row', null,
		isCareer ? h( 'button.primary', { data: { first: '' }, onclick: next }, c && ! nextEvent( c ) ? 'See offers' : 'Continue' ) : h( 'button.primary', { data: { first: '' }, onclick: () => app.restart() }, drill ? 'Try again' : 'Rematch' ),
		isCareer ? null : h( 'button', { onclick: () => app.quit() }, 'Done' ),
		h( 'button', { onclick: () => {

			screens.close();
			app.session.replay();
			const wait = setInterval( () => {

				if ( app.session && app.view.replay && app.view.replay.active ) return;
				clearInterval( wait );
				if ( app.session ) screens.open( 'results', { summary, report, options } );

			}, 200 );

		} }, 'Watch last play' ) ) } );

}

/** Back on a results screen leaves the match instead of returning to it. */
function leaveWith( screens, fn ) {

	const top = screens.stack[ screens.stack.length - 1 ];
	if ( top ) top.params.leave = fn;

}

export function contest( app, { contest: c }, screens ) {

	leaveWith( screens, () => app.quit() );
	const final = c.round === 1, list = final ? c.finalists.slice().sort( ( a, b ) => b.scores[ 1 ] - a.scores[ 1 ] || ( a.me ? - 1 : 1 ) ) : c.field.slice().sort( ( a, b ) => b.scores[ 0 ] - a.scores[ 0 ] || ( a.me ? - 1 : 1 ) );
	const place = list.findIndex( f => f.me ) + 1, best = final && place === 1;
	const title = final ? best ? 'Contest won' : 'Final standings' : c.through ? 'Into the final' : 'First round';

	return frame( screens, title, [
		h( 'p.lede', null, final ? best ? 'Nobody shot it better tonight.' : `You finish ${ [ '', 'first', 'second', 'third' ][ place ] }.` : c.through ? 'Top three. The scores reset and everyone shoots once more.' : 'The top three go through to the final.' ),
		table( [ 'Shooter', 'Team', 'Score' ], list.map( f => [ f.name, f.team, f.scores[ c.round ] ] ), { highlight: place - 1 } )
	], { back: false, foot: h( 'div.row', null,
		! final && c.through ? h( 'button.primary', { data: { first: '' }, onclick: () => {

			c.round = 1;
			app.playContestRound();

		} }, 'Shoot the final' ) : h( 'button.primary', { data: { first: '' }, onclick: () => app.startContest() }, 'Enter again' ),
		h( 'button', { onclick: () => app.quit() }, 'Done' ) ) } );

}

export function records( app, params, screens ) {

	const { totals: t, records: r, achievements: got } = app.save.data, a = averages( t ), n = ACHIEVEMENTS.filter( x => got[ x.id ] ).length;
	const fact = ( v, label ) => h( 'div', null, h( 'b', null, String( v ) ), h( 'span', null, label ) );

	return frame( screens, 'Records', [
		h( 'h2', null, 'Your player' ),
		h( 'div.status.four', null, fact( t.games, 'Games' ), fact( `${ percent( t.wins, t.games ) }%`, 'Won' ), fact( a.pts, 'Points per game' ), fact( a.reb, 'Rebounds' ), fact( a.ast, 'Assists' ), fact( `${ a.fg }%`, 'Field goals' ), fact( `${ a.tp }%`, 'Threes' ), fact( t.dunks, 'Dunks' ) ),
		h( 'h2', null, 'Bests' ),
		h( 'div.status.four', null, fact( r.highs.pts, 'Points' ), fact( r.highs.reb, 'Rebounds' ), fact( r.highs.ast, 'Assists' ), fact( r.highs.tpm, 'Threes made' ), fact( r.highs.stl, 'Steals' ), fact( r.highs.blk, 'Blocks' ), fact( r.contest, 'Contest round' ), fact( r.streak, 'Practice streak' ) ),
		Object.keys( r.modes ).length ? table( [ 'Mode', 'Played', 'Won' ], Object.keys( r.modes ).map( k => [ k, r.modes[ k ].played, r.modes[ k ].won ] ) ) : null,
		h( 'h2', null, `Achievements, ${ n } of ${ ACHIEVEMENTS.length }` ),
		h( 'ul.achievements', null, ACHIEVEMENTS.map( x => h( got[ x.id ] ? 'li.got' : 'li', null, h( 'b', null, x.title ), h( 'span', null, x.text ) ) ) )
	], { side: 'left.wide' } );

}
