// Dribble moves. `side` is the push across the body and `forward` the push along
// it, both in m/s; `burst` is the speed bonus once the move is finished cleanly.
// `guard` lowers steal risk during the move.

export const MOVES = {
	crossover: { label: 'Crossover', duration: 0.32, side: 3.7, forward: 0.8, switchHand: true, guard: - 0.1, cost: 0.03, burst: 0.12, deceive: 1 },
	hesitation: { label: 'Hesitation', duration: 0.4, side: 0, forward: 0, switchHand: false, guard: 0.02, cost: 0.02, burst: 0.22, deceive: 0.9, stall: 0.24 },
	behind: { label: 'Behind the back', duration: 0.42, side: 3.4, forward: 1.8, switchHand: true, guard: 0.14, cost: 0.036, burst: 0.1, deceive: 0.85 },
	between: { label: 'Between the legs', duration: 0.36, side: 2.4, forward: 0.2, switchHand: true, guard: 0.1, cost: 0.024, burst: 0.08, deceive: 0.75 },
	spin: { label: 'Spin move', duration: 0.54, side: 3.1, forward: 3.0, switchHand: true, guard: 0.12, cost: 0.055, burst: 0.08, deceive: 1.05, spin: true },
	stepback: { label: 'Step-back', duration: 0.42, side: 0, forward: - 4.4, switchHand: false, guard: 0.08, cost: 0.045, burst: 0, deceive: 0.95 }
};

export const DRIBBLE_STYLES = {
	street: { label: 'Street', note: 'Wide, low and flashy', wide: 1.18, height: 0.9, tempo: 1.06, combo: 1.15 },
	control: { label: 'Control', note: 'Tight handle, hard to strip', wide: 0.88, height: 0.95, tempo: 1.04, guard: 0.05 },
	power: { label: 'Power', note: 'Heavy dribble, drives through contact', wide: 1, height: 1.08, tempo: 0.94, drive: 1.15 },
	smooth: { label: 'Smooth', note: 'Long strides and hesitations', wide: 1.05, height: 1, tempo: 0.98, hesi: 1.25 }
};

export function dribbleStyle( p ) {

	return DRIBBLE_STYLES[ p.profile.dribbleStyle ] || DRIBBLE_STYLES.control;

}
