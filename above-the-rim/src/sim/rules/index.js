import { GameRules } from './GameRules.js';
import { PracticeRules } from './PracticeRules.js';
import { ContestRules } from './ContestRules.js';
import { createDrill } from './DrillRules.js';

export function createRules( match ) {

	switch ( match.config.rules ) {

		case 'practice': return new PracticeRules( match );
		case 'contest': return new ContestRules( match );
		case 'drill': return createDrill( match );
		default: return new GameRules( match );

	}

}
