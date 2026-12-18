export interface LightingPreset {
	sunColor: number;
	sunIntensity: number;
	/** Sun elevation in degrees above the horizon. */
	sunElevation: number;
	/** Sun azimuth in degrees (0 = +Z, 90 = +X). */
	sunAzimuth: number;
	skyColor: number;
	groundColor: number;
	hemiIntensity: number;
	fogColor: number;
	fogDensity: number;
	exposure: number;
	envIntensity: number;
}

export const LIGHTING_PRESETS = {
	day: { sunColor: 0xfff4e0, sunIntensity: 3.0, sunElevation: 55, sunAzimuth: 35, skyColor: 0xbfd8ff, groundColor: 0x6b5a45, hemiIntensity: 0.9, fogColor: 0xbcd3ea, fogDensity: 0.006, exposure: 1.0, envIntensity: 0.6 },
	sunset: { sunColor: 0xffa060, sunIntensity: 2.4, sunElevation: 8, sunAzimuth: 250, skyColor: 0xff9e7a, groundColor: 0x3a2a30, hemiIntensity: 0.6, fogColor: 0xe89a78, fogDensity: 0.009, exposure: 1.1, envIntensity: 0.4 },
	night: { sunColor: 0x8aa8ff, sunIntensity: 0.45, sunElevation: 40, sunAzimuth: 120, skyColor: 0x1a2440, groundColor: 0x080810, hemiIntensity: 0.35, fogColor: 0x0b1020, fogDensity: 0.012, exposure: 1.2, envIntensity: 0.15 },
	overcast: { sunColor: 0xdde4ee, sunIntensity: 1.2, sunElevation: 60, sunAzimuth: 0, skyColor: 0xc8d0da, groundColor: 0x5a5a5a, hemiIntensity: 1.4, fogColor: 0xb8c0c8, fogDensity: 0.015, exposure: 1.0, envIntensity: 0.7 },
	indoor: { sunColor: 0xffe8c8, sunIntensity: 1.2, sunElevation: 70, sunAzimuth: 20, skyColor: 0xfff0dd, groundColor: 0x403830, hemiIntensity: 0.5, fogColor: 0x202020, fogDensity: 0.0, exposure: 1.0, envIntensity: 1.0 }
} satisfies Record<string, LightingPreset>;

export type LightingPresetName = keyof typeof LIGHTING_PRESETS;
