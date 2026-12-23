import { clamp, clamp01 } from '../core/math.js';
import { hoopDistance } from '../sim/constants.js';
import { measureContest, perfectWindow } from '../sim/ShotModel.js';
import { h, svg } from './dom.js';

const R = 46, C = 60;

function point( deg ) {

	const a = deg * Math.PI / 180;
	return `${ ( C + Math.cos( a ) * R ).toFixed( 2 ) } ${ ( C - Math.sin( a ) * R ).toFixed( 2 ) }`;

}

/** Arc between two angles, drawn clockwise from the left. */
function arc( from, to ) {

	return `M ${ point( from ) } A ${ R } ${ R } 0 0 1 ${ point( to ) }`;

}

/**
 * Release meter shaped like a shot: it rises from the left, the perfect release is
 * the top of the arc, and everything past the top is late.
 */
export class ShotMeter {

	constructor( root ) {

		this.track = svg( 'path', { class: 'track', d: arc( 180, 35 ) } );
		this.sweet = svg( 'path', { class: 'sweet' } );
		this.fill = svg( 'path', { class: 'fill' } );
		this.dot = svg( 'circle', { class: 'dot', r: 6.5 } );
		this.svg = svg( 'svg', { viewBox: '0 0 120 70' }, this.track, this.sweet, this.fill, this.dot );
		this.label = h( 'b' );
		this.detail = h( 'span' );
		this.el = h( 'div.meter', { hidden: true }, this.svg, h( 'p', null, this.label, this.detail ) );
		root.append( this.el );
		this.hold = 0;
		this.window = 0.04;
		this.at = { x: 0, y: 0 };

	}

	/** Shows how the release went for a moment. */
	result( shot ) {

		const off = shot.timing, w = shot.window, late = off > 0;
		const grade = shot.perfect ? 'perfect' : Math.abs( off ) < w * 2.4 ? 'near' : 'far';
		this.label.textContent = shot.kind === 'dunk' ? '' : grade === 'perfect' ? 'Perfect' : grade === 'near' ? late ? 'Slightly late' : 'Slightly early' : late ? 'Late' : 'Early';
		this.detail.textContent = shot.kind === 'freethrow' || shot.kind === 'dunk' ? '' : shot.contest > 0.62 ? 'Smothered' : shot.contest > 0.3 ? 'Contested' : shot.contest > 0.12 ? 'Bothered' : 'Open';
		this.el.dataset.grade = grade;
		this.el.classList.add( 'done' );
		this.hold = 1.15;

	}

	draw( p ) {

		const deg = clamp( 180 - p * 90, 35, 179.5 );
		this.fill.setAttribute( 'd', arc( 180, deg ) );
		const [ x, y ] = point( deg ).split( ' ' );
		this.dot.setAttribute( 'cx', x );
		this.dot.setAttribute( 'cy', y );

	}

	update( dt, match, view, enabled ) {

		const u = match.user, a = u && u.action;
		const live = enabled && a && a.type === 'shot' && ! a.released && a.kind !== 'dunk';

		if ( live ) {

			const contest = a.kind === 'freethrow' ? 0 : measureContest( u, match.players, a.side, match.ball.body.y ).value;
			this.window = perfectWindow( u, a.kind, hoopDistance( a.side, u.x, u.z ), contest, match.config.leniency );
			const w = clamp01( this.window / a.ideal ) * 90;
			this.sweet.setAttribute( 'd', arc( 90 + w, 90 - w ) );
			this.draw( a.t / a.ideal );
			this.el.classList.remove( 'done' );
			this.hold = 0;
			delete this.el.dataset.grade;

		} else if ( this.hold > 0 ) this.hold -= dt;

		const visible = live || enabled && this.hold > 0;

		if ( visible && u ) {

			const r = view.athletes[ u.index ].animator.root;
			const s = view.project( r.x, r.y + u.profile.height * 1.02 + 0.5, r.z, this.at );
			if ( s ) this.el.style.transform = `translate(${ Math.round( clamp( s.x, 80, view.stage.width - 80 ) ) }px, ${ Math.round( clamp( s.y, 70, view.stage.height - 60 ) ) }px)`;

		}

		if ( this.el.hidden === visible ) this.el.hidden = ! visible;

	}

}
