export type QualityLevel = 'low' | 'medium' | 'high' | 'ultra';

export interface QualityPreset {
	/** Multiplier on device pixel ratio (render resolution). */
	pixelRatio: number;
	maxPixelRatio: number;
	shadows: 'off' | 'low' | 'medium' | 'high' | 'ultra';
	postProcessing: boolean;
	bloom: boolean;
	/** Particle emission multiplier. */
	particleDensity: number;
	/** Vegetation / scatter density multiplier. */
	detailDensity: number;
	/** Camera far plane / fog-friendly draw distance. */
	drawDistance: number;
	antialias: boolean;
}

export const QUALITY_PRESETS: Record<QualityLevel, QualityPreset> = {
	low: { pixelRatio: 0.7, maxPixelRatio: 1, shadows: 'off', postProcessing: false, bloom: false, particleDensity: 0.35, detailDensity: 0.35, drawDistance: 120, antialias: false },
	medium: { pixelRatio: 0.85, maxPixelRatio: 1.5, shadows: 'low', postProcessing: true, bloom: false, particleDensity: 0.6, detailDensity: 0.6, drawDistance: 220, antialias: false },
	high: { pixelRatio: 1, maxPixelRatio: 2, shadows: 'medium', postProcessing: true, bloom: true, particleDensity: 1, detailDensity: 1, drawDistance: 400, antialias: true },
	ultra: { pixelRatio: 1, maxPixelRatio: 2.5, shadows: 'ultra', postProcessing: true, bloom: true, particleDensity: 1.3, detailDensity: 1.5, drawDistance: 800, antialias: true }
};

/**
 * Best-guess starting quality from device hints. Always let players override it in settings.
 */
export function detectQuality(): QualityLevel {

	if ( typeof navigator === 'undefined' ) return 'high';
	const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test( navigator.userAgent ) || ( navigator.maxTouchPoints > 1 && /Macintosh/.test( navigator.userAgent ) );
	const cores = navigator.hardwareConcurrency ?? 4;
	const memory = ( navigator as Navigator & { deviceMemory?: number } ).deviceMemory ?? 8;
	if ( mobile ) return memory >= 6 && cores >= 8 ? 'medium' : 'low';
	if ( cores <= 2 || memory <= 2 ) return 'low';
	if ( cores <= 4 || memory <= 4 ) return 'medium';
	return 'high';

}
