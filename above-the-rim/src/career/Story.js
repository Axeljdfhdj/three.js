import { TEAMS, teamById } from '../sim/Teams.js';

/** The road from an empty court to the championship. `goal` is the reputation that brings offers. */
export const CHAPTERS = [
	{ id: 'streets', tier: 1, title: 'Neighborhood courts', venue: 'cage', goal: 60, text: 'Nobody knows your name on Dyer Street. Win some games and people will start talking.' },
	{ id: 'academy', tier: 2, title: 'Academy', venue: 'academy', goal: 130, text: 'Real coaching at last. Train, scrimmage and earn a place on a school team.' },
	{ id: 'school', tier: 3, title: 'School season', venue: 'school', goal: 220, text: 'Five league games. The top two schools play for the title.' },
	{ id: 'amateur', tier: 4, title: 'Amateur circuit', venue: 'hall', goal: 330, text: 'Eight clubs, one bracket. Lose and you go home.' },
	{ id: 'pro', tier: 5, title: 'Continental League', venue: 'arena', goal: 0, text: 'Eight professional clubs. Finish in the top four and play for the championship.' }
];

/** Steps shown on the career path. Championship games are the last part of the league. */
export const PATH = [ 'Neighborhood', 'Academy', 'School', 'Amateur', 'Pro league', 'Championship' ];

export const PICKUP = {
	id: 'upstarts', city: 'Dyer Street', nick: 'Upstarts', name: 'Dyer Street Upstarts', abbr: 'UPS',
	colors: { primary: '#0f4a52', secondary: '#f4efe2', accent: '#ff5a36' }, style: 'balanced', tier: 1, level: 0.34, seed: 4242
};

const COACH_NAMES = [
	'Marta Oyelaran', 'Desh Kincaid', 'Paulo Brandt', 'Ines Takahashi', 'Rufus Delacroix', 'Ngozi Fairweather', 'Tomas Lindqvist', 'Bea Montrose', 'Kwame Aldridge',
	'Sunniva Rask', 'Otis Verhoeven', 'Leila Marchand', 'Gus Petrakis', 'Hana Whitcombe', 'Iver Castellanos', 'Dot Hargreave', 'Emil Osei', 'Carla Nyberg',
	'Winston Adeyemi', 'Petra Holloran', 'Joss Belmonte', 'Aria Sandoval', 'Mack Ferreira', 'Yvonne Strand', 'Teo Blackwood', 'Runa Eze'
];

export const PHILOSOPHY = {
	balanced: { label: 'Balance', note: 'Take what the defense gives you.' },
	spacing: { label: 'Spacing', note: 'Drive, kick and shoot the open three.' },
	inside: { label: 'Inside first', note: 'Feed the post and own the glass.' },
	pickroll: { label: 'Pick and roll', note: 'Two-man game until they break.' },
	pressure: { label: 'Pressure', note: 'Win it with steals and stops.' },
	stars: { label: 'Star freedom', note: 'Beat your man. I will live with the results.' }
};

export function coachOf( team ) {

	if ( team.id === PICKUP.id ) return { name: 'Old Reggie', style: 'balanced', street: true };
	const i = TEAMS.findIndex( t => t.id === team.id );
	return { name: COACH_NAMES[ i % COACH_NAMES.length ], style: team.style };

}

export function careerTeam( id ) {

	return id === PICKUP.id ? PICKUP : teamById( id );

}

export function tierTeams( tier ) {

	return TEAMS.filter( t => t.tier === tier );

}

/** Objectives a coach can set. `per` is the target per 12 minutes of full court play. */
export const OBJECTIVES = {
	ast: { text: n => `Get ${ n } ${ n === 1 ? 'assist' : 'assists' }`, per: 3, value: s => s.ast },
	reb: { text: n => `Grab ${ n } ${ n === 1 ? 'rebound' : 'rebounds' }`, per: 4, value: s => s.reb },
	tpm: { text: n => `Make ${ n } ${ n === 1 ? 'three' : 'threes' }`, per: 2, value: s => s.tpm },
	pts: { text: n => `Score ${ n }`, per: 9, value: s => s.pts },
	stops: { text: n => `Force ${ n } ${ n === 1 ? 'steal or block' : 'steals and blocks' }`, per: 2, value: s => s.stl + s.blk },
	contests: { text: n => `Contest ${ n } shots`, per: 4, value: s => s.contests },
	care: { text: n => `Commit ${ n } or fewer turnovers`, per: 2, value: s => s.tov, most: true },
	percent: { text: n => `Shoot ${ n }% or better`, fixed: 45, value: s => s.fga ? Math.round( s.fgm / s.fga * 100 ) : 0 },
	margin: { text: () => 'Outscore them while you play', fixed: 1, value: s => s.plusMinus }
};

export const STYLE_OBJECTIVES = {
	balanced: [ 'percent', 'margin', 'ast' ], spacing: [ 'tpm', 'ast', 'percent' ], inside: [ 'reb', 'percent', 'pts' ],
	pickroll: [ 'ast', 'care', 'pts' ], pressure: [ 'stops', 'contests', 'margin' ], stars: [ 'pts', 'pts', 'percent' ]
};

export const POSITION_OBJECTIVES = {
	PG: [ 'ast', 'care' ], SG: [ 'tpm', 'pts' ], SF: [ 'pts', 'contests' ], PF: [ 'reb', 'contests' ], C: [ 'reb', 'stops' ]
};
