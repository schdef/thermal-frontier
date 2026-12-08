import { PLANET_CONFIGS, PLANET_CONFIG_MAP, ZEPHYR_7_CONFIG } from './constants';
import type { PlanetConfig } from './types';

/** Return all configured planets in display order (playable and locked previews). */
export function listPlanets(): PlanetConfig[] {
  return PLANET_CONFIGS.map((planet) => ({ ...planet }));
}

/** Look up a planet configuration by id, optionally marking unlocked planets playable. */
export function getPlanetConfig(
  id?: string | null,
  unlockedPlanetIds?: string[],
): PlanetConfig {
  const base = !id ? ZEPHYR_7_CONFIG : (PLANET_CONFIG_MAP[id] ?? ZEPHYR_7_CONFIG);
  if (unlockedPlanetIds?.includes(base.id) && (!base.unlocked || !base.playable)) {
    return {
      ...base,
      unlocked: true,
      playable: true,
      subtitle:
        base.id === 'frost-3'
          ? 'Cryo-Shelf · Unlocked Sector'
          : base.id === 'magma-9'
            ? 'Core Rift · Unlocked Sector'
            : base.subtitle,
    };
  }
  return base;
}

/** Return true only if the planet exists, is unlocked, and is marked playable. */
export function isPlanetPlayable(
  id?: string | null,
  unlockedPlanetIds?: string[],
): boolean {
  if (!id) return false;
  const planet = PLANET_CONFIG_MAP[id];
  if (!planet) return false;
  if (unlockedPlanetIds?.includes(planet.id)) return true;
  return Boolean(planet.unlocked && planet.playable);
}
