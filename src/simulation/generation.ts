import {
  GEOLOGY_HARDNESS,
  SIMULATION_DEFAULTS,
  ZEPHYR_7_CONFIG,
  type GeologyLayerType,
  type ParcelBiome,
} from './constants';
import { randomBetween, seededRandom } from './random';
import type {
  Aquifer,
  DrilledFieldHistoryEntry,
  FaultHint,
  FaultObstacle,
  FaultSeverity,
  GeologyLayer,
  MineralDeposit,
  Parcel,
  ParcelPublicClues,
  ParcelSurfaceFeatures,
  PlanetConfig,
  Reservoir,
  StableGroundZone,
  ThermalHotspot,
  WaterPoolFeature,
} from './types';

const BIOME_NAMES: Record<ParcelBiome, string> = {
  volcanic: 'Ignis Caldera (Volcanic)',
  ice: 'Glacial Rift (Ice)',
  forest: 'Sylvan Canopy Fissure (Forest)',
  crystal: 'Prismatic Quartz Shallows (Crystal)',
  desert: 'Dune Caldera Basin (Desert)',
  basalt: 'Obsidian Basalt Monolith (Basalt)',
};

const BIOME_DESCRIPTIONS: Record<ParcelBiome, string> = {
  volcanic: 'Hyperactive magmatic plume beneath porous ashstone and basalt crust. Extreme surface heat.',
  ice: 'Glacial permafrost cap over fractured sedimentary strata and pressurized meltwater zones.',
  forest: 'Stable tectonic bedrock with temperate surface fissures and mineralized shallow crust.',
  crystal: 'Crystalline quartz bedrock with strong piezoelectric readings and mineral veins.',
  desert: 'Arid sandstone dunes over saline sediment and deep insulating basaltic rock.',
  basalt: 'Dense columnar basalt with high structural stability and deep heat retention.',
};

interface LayerBlueprint {
  type: GeologyLayerType;
  top: number;
  bottom: number;
  name: string;
  color: string;
}

/**
 * Compute finite thermal capacity (TH) from a reservoir's visual radius (`∝ radius²`),
 * so larger subterranean chambers drain noticeably more slowly than small pockets.
 */
export function computeReservoirCapacityTH(
  radius: number,
  densityFactor = 1,
  heatPerRadiusSq = 11,
): number {
  const r = Math.max(1, radius);
  return Math.round(r * r * heatPerRadiusSq * Math.max(0.1, densityFactor));
}

/**
 * Estimate gross thermal + diamond credit potential of a parcel for post-round map intelligence.
 */
export function estimateParcelCreditPotential(parcel: Parcel): number {
  const thermalHeat = parcel.reservoirs.reduce(
    (sum, r) => sum + (r.initialHeat ?? 0) * ((r.initialTemperature ?? r.temperature ?? 280) / 360),
    0,
  );
  const mineralCredits = (parcel.minerals ?? []).reduce(
    (sum, m) => sum + (m.bonusCash ?? 0) * 0.4 + m.value * 0.5,
    0,
  );
  return Math.max(250, Math.round(thermalHeat * 0.36 + mineralCredits));
}

/**
 * Evaluate a continuous 2D spatial thermal belt score (0.12..0.98) across the
 * 6x4 planet sector map so adjacent sectors form coherent magma belts and cooler basins.
 */
function computeSpatialThermalBeltScores(
  planetSeed: number,
  count: number,
  cols: number = SIMULATION_DEFAULTS.parcelGridCols,
  rows: number = SIMULATION_DEFAULTS.parcelGridRows,
): number[] {
  const beltRng = seededRandom((Math.imul(planetSeed ^ 0x51f23c1b, 2246822519) >>> 0) || 1);
  // 2 main thermal plumes + 1 secondary rift ridge connecting across nearby sectors
  const plumeCount = 2 + (beltRng() > 0.45 ? 1 : 0);
  const plumes = Array.from({ length: plumeCount }, () => ({
    x: randomBetween(beltRng, 0.5, cols - 1.5),
    y: randomBetween(beltRng, 0.4, rows - 1.4),
    sigmaX: randomBetween(beltRng, 1.05, 1.75),
    sigmaY: randomBetween(beltRng, 0.85, 1.45),
    strength: randomBetween(beltRng, 0.65, 1.0),
  }));

  return Array.from({ length: count }, (_, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    let signal = 0;
    for (const p of plumes) {
      const dx = (col - p.x) / p.sigmaX;
      const dy = (row - p.y) / p.sigmaY;
      signal = Math.max(signal, p.strength * Math.exp(-0.5 * (dx * dx + dy * dy)));
    }
    const micro = randomBetween(beltRng, -0.06, 0.08);
    return Math.round(clamp(signal * 0.9 + micro, 0.12, 0.98) * 100) / 100;
  });
}

type ExtraPocketTier = 'small' | 'medium' | 'large';

/**
 * Deterministic PRNG for extra subterranean lava pockets and conserved baseline heat calculation.
 */
function createExtraReservoirRng(seed: number, parcelIndex: number): () => number {
  return seededRandom(
    (Math.imul(seed ^ 0x9e3779b9, 2654435761) + (parcelIndex + 1) * 1013904223) >>> 0,
  );
}

/**
 * Select the size tier ('small' | 'medium' | 'large') for an extra subterranean lava pocket.
 */
function pickExtraPocketTier(
  rng: () => number,
  rIdx: number,
  thermalBeltScore: number,
): ExtraPocketTier {
  if (rIdx === 2) {
    return 'small';
  }
  if (rIdx === 3) {
    const roll = rng();
    return roll < (thermalBeltScore >= 0.6 ? 0.65 : 0.4) ? 'large' : 'small';
  }
  const roll = rng();
  return thermalBeltScore >= 0.6
    ? roll < 0.25
      ? 'small'
      : roll < 0.6
        ? 'medium'
        : 'large'
    : roll < 0.55
      ? 'small'
      : roll < 0.85
        ? 'medium'
        : 'large';
}

/**
 * Compute the conserved baseline parcel thermal inventory (TH) using the previous 4-8
 * reservoir count and unscaled pocket radii so 6-12 pockets redistribute the same total lava.
 */
export function computeBaselineParcelHeatTH(
  seed: number,
  parcelIndex: number,
  thermalBeltScore: number,
  rawPrimaryRadius: number,
  primaryDensity: number,
  rawSecondaryRadius: number,
  secondaryDensity: number,
): number {
  const baselineRng = createExtraReservoirRng(seed, parcelIndex);
  const oldBeltBonus =
    thermalBeltScore >= 0.72
      ? 2 + Math.floor(baselineRng() * 3)
      : thermalBeltScore >= 0.45
        ? 1 + Math.floor(baselineRng() * 3)
        : Math.floor(baselineRng() * 2);
  const baselineCount = clamp(4 + oldBeltBonus, 4, 8);

  let totalHeat =
    computeReservoirCapacityTH(rawPrimaryRadius, primaryDensity, 11) +
    computeReservoirCapacityTH(rawSecondaryRadius, secondaryDensity, 10);

  for (let rIdx = 2; rIdx < baselineCount; rIdx += 1) {
    const sizeTier = pickExtraPocketTier(baselineRng, rIdx, thermalBeltScore);
    const radius =
      sizeTier === 'small'
        ? Math.round(randomBetween(baselineRng, 4, 6))
        : sizeTier === 'medium'
          ? Math.round(randomBetween(baselineRng, 7, 10))
          : Math.round(randomBetween(baselineRng, 11, 14));
    const heatPerRadiusSq = sizeTier === 'small' ? 10 : sizeTier === 'medium' ? 10.5 : 11;
    const density = randomBetween(baselineRng, 0.88, 1.08) * (0.85 + thermalBeltScore * 0.28);
    totalHeat += computeReservoirCapacityTH(radius, density, heatPerRadiusSq);
  }

  return totalHeat;
}

/**
 * Generate deterministic parcels for any PlanetConfig using Mulberry32 PRNG.
 * Produces underground geology (6-12 varied reservoirs correlated to spatial thermal belts
 * with conserved total parcel heat, layers, aquifers, faults, minerals) and correlated 2D
 * top-down surfaceFeatures without leaking exact subsurface reservoir geometry in publicClues.
 */
export function generatePlanetParcels(
  planet: PlanetConfig,
  seed: number,
  count = SIMULATION_DEFAULTS.parcelCount,
  options?: {
    idPrefix?: string;
    planetSeed?: number;
    drilledHistoryByCell?: Record<number, DrilledFieldHistoryEntry>;
  },
): Parcel[] {
  const random = seededRandom(seed);
  const planetSeed = options?.planetSeed ?? seed;
  const cols = SIMULATION_DEFAULTS.parcelGridCols;
  const rows = Math.max(1, Math.ceil(count / cols));
  const beltScores = computeSpatialThermalBeltScores(planetSeed, count, cols, rows);
  const templates = planet.biomeTemplates.length > 0 ? planet.biomeTemplates : ZEPHYR_7_CONFIG.biomeTemplates;
  const [minThermalC, maxThermalC] = planet.thermalPotentialRange;
  const [minMineralVal, maxMineralVal] = planet.mineralPotentialRange;
  const [minStability, maxStability] = planet.groundStabilityRange;
  const idPrefix = options?.idPrefix ?? planet.id;

  return Array.from({ length: count }, (_, parcelIndex) => {
    const col = parcelIndex % cols;
    const row = Math.floor(parcelIndex / cols);
    const thermalBeltScore = beltScores[parcelIndex] ?? 0.5;
    const previousRoundInfo = options?.drilledHistoryByCell?.[parcelIndex];
    const biome = templates[parcelIndex % templates.length];
    const name = BIOME_NAMES[biome];
    const parcelId = `${idPrefix}-parcel-${parcelIndex + 1}`;

    const layerBlueprints = getBiomeLayers(biome, planet, random);
    const layers: GeologyLayer[] = layerBlueprints.map((blueprint) => ({
      type: blueprint.type,
      top: blueprint.top,
      bottom: blueprint.bottom,
      hardness: GEOLOGY_HARDNESS[blueprint.type],
      name: blueprint.name,
      depthStartMeters: Math.round(blueprint.top * 5),
      depthEndMeters: Math.round(blueprint.bottom * 5),
      color: blueprint.color,
      thermalConductivity: blueprint.type === 'insulating' ? 0.7 : blueprint.type === 'obsidian' ? 1.25 : 1.0,
    }));

    // Primary & secondary reservoirs preserve core seed geometry, plus 4-10 extra pockets -> 6-12 total reservoirs per parcel
    const primaryY = randomBetween(random, 62, 86);
    const primaryX = randomBetween(random, 22, 78);
    const primaryTemp = Math.round(clamp(getBiomeReservoirTemp(biome, random), minThermalC, maxThermalC));
    const rawPrimaryRadius = Math.round(randomBetween(random, 9, 14));
    const primaryRadius = Math.max(7, Math.round(rawPrimaryRadius * 0.82));
    const primaryDensity = randomBetween(random, 0.92, 1.08);
    const primaryInitialHeat = computeReservoirCapacityTH(primaryRadius, primaryDensity, 11);
    const primaryFlow = Math.round(randomBetween(random, 8, 14));

    const secondarySideRight = primaryX < 50;
    const secondaryX = secondarySideRight
      ? randomBetween(random, 58, 84)
      : randomBetween(random, 16, 42);
    const secondaryY = randomBetween(random, 48, 72);
    const secondaryTemp = Math.round(
      clamp(primaryTemp * randomBetween(random, 0.72, 0.88), minThermalC * 0.8, maxThermalC),
    );
    const rawSecondaryRadius = Math.round(randomBetween(random, 7, 11));
    const secondaryRadius = Math.max(5, Math.round(rawSecondaryRadius * 0.82));
    const secondaryDensity = randomBetween(random, 0.92, 1.08);
    const secondaryInitialHeat = computeReservoirCapacityTH(secondaryRadius, secondaryDensity, 10);
    const secondaryFlow = Math.round(randomBetween(random, 5, 10));

    const isMagmaBiome = biome === 'volcanic' || biome === 'desert' || biome === 'basalt';
    const reservoirs: Reservoir[] = [
      {
        id: `${parcelId}-reservoir-1`,
        center: { x: Math.round(primaryX), y: Math.round(primaryY) },
        radius: primaryRadius,
        initialTemperature: primaryTemp,
        temperature: primaryTemp,
        pressure: Math.round(randomBetween(random, 70, 110)),
        flowPotential: primaryFlow,
        maxExtractionRate: primaryFlow + 2,
        remainingHeat: primaryInitialHeat,
        initialHeat: primaryInitialHeat,
        name: isMagmaBiome ? 'Primary Magma Chamber' : 'Primary Hydrothermal Reservoir',
        type: isMagmaBiome ? 'magma' : 'hydrothermal',
        depthMeters: Math.round(primaryY * 5),
      },
      {
        id: `${parcelId}-reservoir-2`,
        center: { x: Math.round(secondaryX), y: Math.round(secondaryY) },
        radius: secondaryRadius,
        initialTemperature: secondaryTemp,
        temperature: secondaryTemp,
        pressure: Math.round(randomBetween(random, 48, 82)),
        flowPotential: secondaryFlow,
        maxExtractionRate: secondaryFlow + 2,
        remainingHeat: secondaryInitialHeat,
        initialHeat: secondaryInitialHeat,
        name: 'Secondary Thermal Pocket',
        type: biome === 'crystal' ? 'deep-mantle' : 'hydrothermal',
        depthMeters: Math.round(secondaryY * 5),
      },
    ];

    const extraRng = createExtraReservoirRng(seed, parcelIndex);
    // Spatially connected thermal belts yield 9-12 reservoirs; moderate belts 7-10; cooler basins 6-8.
    const beltBonusCount =
      thermalBeltScore >= 0.72
        ? 3 + Math.floor(extraRng() * 4) // 9-12 total
        : thermalBeltScore >= 0.45
          ? 1 + Math.floor(extraRng() * 4) // 7-10 total
          : Math.floor(extraRng() * 3); // 6-8 total
    const totalReservoirCount = clamp(6 + beltBonusCount, 6, 12);

    for (let rIdx = 2; rIdx < totalReservoirCount; rIdx += 1) {
      const sizeTier = pickExtraPocketTier(extraRng, rIdx, thermalBeltScore);

      const radius =
        sizeTier === 'small'
          ? Math.round(randomBetween(extraRng, 3, 5))
          : sizeTier === 'medium'
            ? Math.round(randomBetween(extraRng, 5, 8))
            : Math.round(randomBetween(extraRng, 8, 11));
      const flowPotential =
        sizeTier === 'small'
          ? Math.round(randomBetween(extraRng, 4, 7))
          : sizeTier === 'medium'
            ? Math.round(randomBetween(extraRng, 6, 10))
            : Math.round(randomBetween(extraRng, 9, 14));
      const heatPerRadiusSq = sizeTier === 'small' ? 10 : sizeTier === 'medium' ? 10.5 : 11;

      const xMin = Math.max(10, radius + 2);
      const xMax = Math.min(90, 98 - radius);
      const yMin = Math.max(30, 23 + radius);
      const yMax = Math.min(89, 98 - radius * 0.72);

      let chosenX = Math.round(randomBetween(extraRng, xMin, xMax));
      let chosenY = Math.round(randomBetween(extraRng, yMin, yMax));
      let bestClearance = -Infinity;

      for (let attempt = 0; attempt < 32; attempt += 1) {
        const candX = Math.round(randomBetween(extraRng, xMin, xMax));
        const candY = Math.round(randomBetween(extraRng, yMin, yMax));
        const clearOfPrimaryShaft =
          Math.abs(candX - reservoirs[0].center.x) >= radius + 2.5 ||
          candY > reservoirs[0].center.y + 1;

        let minMargin = clearOfPrimaryShaft ? Infinity : -8;
        for (const existing of reservoirs) {
          const dist = Math.hypot(candX - existing.center.x, candY - existing.center.y);
          const minAllowed = (radius + existing.radius) * 0.92 + 2;
          minMargin = Math.min(minMargin, dist - minAllowed);
        }
        if (minMargin >= 0) {
          chosenX = candX;
          chosenY = candY;
          break;
        }
        if (minMargin > bestClearance) {
          bestClearance = minMargin;
          chosenX = candX;
          chosenY = candY;
        }
      }

      const depthFactor = 0.7 + ((chosenY - 30) / 60) * 0.25;
      const temp = Math.round(
        clamp(
          primaryTemp * clamp(depthFactor + randomBetween(extraRng, -0.08, 0.08), 0.65, 1.05),
          minThermalC * 0.75,
          maxThermalC,
        ),
      );
      const density = randomBetween(extraRng, 0.88, 1.08) * (0.85 + thermalBeltScore * 0.28);
      const initialHeat = computeReservoirCapacityTH(radius, density, heatPerRadiusSq);
      const resType: Reservoir['type'] =
        biome === 'crystal' && chosenY > 68
          ? 'deep-mantle'
          : isMagmaBiome && (sizeTier === 'large' || chosenY > 64)
            ? 'magma'
            : chosenY > 74
              ? 'deep-mantle'
              : 'hydrothermal';
      const label =
        sizeTier === 'small'
          ? chosenY < 50
            ? 'Shallow Heat Lens'
            : 'Minor Thermal Pocket'
          : sizeTier === 'medium'
            ? 'Secondary Thermal Pocket'
            : chosenY > 68
              ? 'Deep Magma Vein'
              : 'Major Magma Chamber';

      reservoirs.push({
        id: `${parcelId}-reservoir-${rIdx + 1}`,
        center: { x: chosenX, y: chosenY },
        radius,
        initialTemperature: temp,
        temperature: temp,
        pressure: Math.round(clamp(40 + chosenY * 0.6 + randomBetween(extraRng, -10, 15), 35, 115)),
        flowPotential,
        maxExtractionRate: flowPotential + 2,
        remainingHeat: initialHeat,
        initialHeat,
        name: label,
        type: resType,
        depthMeters: Math.round(chosenY * 5),
      });
    }

    // Conserve exact total lava heat per parcel relative to the 4-8 reservoir baseline.
    const targetTotalHeatTH = computeBaselineParcelHeatTH(
      seed,
      parcelIndex,
      thermalBeltScore,
      rawPrimaryRadius,
      primaryDensity,
      rawSecondaryRadius,
      secondaryDensity,
    );
    const rawTotalHeatTH = reservoirs.reduce((sum, r) => sum + r.initialHeat, 0);
    if (rawTotalHeatTH > 0) {
      const scale = targetTotalHeatTH / rawTotalHeatTH;
      for (const r of reservoirs) {
        const scaledHeat = Math.max(40, Math.round(r.initialHeat * scale));
        r.initialHeat = scaledHeat;
        r.remainingHeat = scaledHeat;
      }
      const scaledSum = reservoirs.reduce((sum, r) => sum + r.initialHeat, 0);
      const remainder = targetTotalHeatTH - scaledSum;
      if (remainder !== 0 && reservoirs.length > 0) {
        let largestIdx = 0;
        for (let i = 1; i < reservoirs.length; i += 1) {
          if (reservoirs[i].initialHeat > reservoirs[largestIdx].initialHeat) {
            largestIdx = i;
          }
        }
        const adjusted = Math.max(40, reservoirs[largestIdx].initialHeat + remainder);
        reservoirs[largestIdx].initialHeat = adjusted;
        reservoirs[largestIdx].remainingHeat = adjusted;
      }
    }

    // Subterranean Aquifer
    const aquiferY = randomBetween(random, 28, 48);
    const aquiferX = randomBetween(random, 20, 80);
    const aquifer: Aquifer = {
      id: `${parcelId}-aquifer-1`,
      center: { x: Math.round(aquiferX), y: Math.round(aquiferY) },
      radiusX: Math.round(randomBetween(random, 13, 20)),
      radiusY: Math.round(randomBetween(random, 5, 9)),
      depthMeters: Math.round(aquiferY * 5),
      waterVolume: Math.round(randomBetween(random, 500, 1_200)),
      hazardLevel: biome === 'ice' || biome === 'desert' ? 'high' : 'moderate',
    };

    // Subterranean Faults / Rock Obstacles scaled by planet.faultFrequency
    const faultCount = random() < planet.faultFrequency ? 2 : 1;
    const faults: FaultObstacle[] = Array.from({ length: faultCount }, (_, fIdx) => {
      const startX = Math.round(randomBetween(random, 18, 76));
      const startY = Math.round(randomBetween(random, 30 + fIdx * 16, 48 + fIdx * 18));
      const deltaX = Math.round(randomBetween(random, -14, 14));
      const deltaY = Math.round(randomBetween(random, 8, 16));
      const severityRoll = random();
      const severity: FaultSeverity =
        severityRoll > 0.78 ? 'critical' : severityRoll > 0.4 ? 'major' : 'minor';
      return {
        id: `${parcelId}-fault-${fIdx + 1}`,
        start: { x: clamp(startX, 10, 90), y: clamp(startY, 24, 82) },
        end: { x: clamp(startX + deltaX, 10, 90), y: clamp(startY + deltaY, 30, 92) },
        thickness: severity === 'critical' ? 4 : severity === 'major' ? 3 : 2,
        depthMeters: Math.round(startY * 5),
        severity,
        costPenalty: severity === 'critical' ? 90 : severity === 'major' ? SIMULATION_DEFAULTS.faultPenaltyCost : 30,
        blocksDrilling: severity === 'critical',
        label:
          severity === 'critical'
            ? 'Impenetrable Shear Fault'
            : severity === 'major'
              ? 'Dense Basalt Fracture'
              : 'Minor Slip Seam',
        revealed: false,
      };
    });

    // Mineral Deposits (with both subsurface position and 2D top-down surfacePosition)
    const minerals: MineralDeposit[] = [
      {
        id: `mineral-${parcelIndex}-1`,
        type: biome === 'crystal' ? 'quartz' : biome === 'ice' ? 'lithium' : 'rare-earth',
        name:
          biome === 'crystal'
            ? 'High-Purity Quartz'
            : biome === 'ice'
              ? 'Lithium Brine'
              : 'Rare-Earth Silicates',
        position: { x: Math.round(randomBetween(random, 16, 46)), y: Math.round(randomBetween(random, 30, 65)) },
        surfacePosition: { x: Math.round(randomBetween(random, 16, 46)), y: Math.round(randomBetween(random, 18, 82)) },
        depthMeters: Math.round(randomBetween(random, 150, 320)),
        abundance: Math.round(randomBetween(random, 35, 78)),
        value: Math.round(randomBetween(random, minMineralVal, maxMineralVal)),
        depletedAmount: 0,
      },
      {
        id: `mineral-${parcelIndex}-2`,
        type: biome === 'desert' ? 'copper' : 'silica',
        name: biome === 'desert' ? 'Native Copper Vein' : 'Silica Matrix',
        position: { x: Math.round(randomBetween(random, 54, 84)), y: Math.round(randomBetween(random, 40, 75)) },
        surfacePosition: { x: Math.round(randomBetween(random, 54, 84)), y: Math.round(randomBetween(random, 18, 82)) },
        depthMeters: Math.round(randomBetween(random, 200, 380)),
        abundance: Math.round(randomBetween(random, 25, 65)),
        value: Math.round(randomBetween(random, minMineralVal * 0.8, maxMineralVal * 0.85)),
        depletedAmount: 0,
      },
    ];

    // Subsurface diamond veins (1-2 per parcel, awarding $1,000 or $2,000 instant bonus when drilled)
    const diamondRng = seededRandom(
      (Math.imul(seed ^ 0x517cc1b7, 2654435761) + (parcelIndex + 1) * 1597334677) >>> 0,
    );
    const diamondCount = 1 + (diamondRng() < 0.5 ? 1 : 0);
    for (let dIdx = 0; dIdx < diamondCount; dIdx += 1) {
      let dx = Math.round(randomBetween(diamondRng, 14, 86));
      let dy = Math.round(randomBetween(diamondRng, 30, 84));
      for (let attempt = 0; attempt < 24; attempt += 1) {
        const candX = Math.round(randomBetween(diamondRng, 14, 86));
        const candY = Math.round(randomBetween(diamondRng, 30, 84));
        const clearOfPrimaryShaft =
          Math.abs(candX - reservoirs[0].center.x) >= 9 ||
          candY > reservoirs[0].center.y + 4;
        const clearOfOtherMinerals = minerals.every(
          (m) => Math.hypot(candX - m.position.x, candY - m.position.y) >= 12,
        );
        if (clearOfPrimaryShaft && clearOfOtherMinerals) {
          dx = candX;
          dy = candY;
          break;
        }
      }
      const bonusCash = diamondRng() < 0.5 ? 1_000 : 2_000;
      minerals.push({
        id: `diamond-${parcelIndex}-${dIdx + 1}`,
        type: 'diamond',
        name: bonusCash >= 2_000 ? 'Flawless Diamond Vein' : 'Diamond Deposit',
        position: { x: dx, y: dy },
        surfacePosition: {
          x: clamp(Math.round(dx + randomBetween(diamondRng, -5, 5)), 12, 88),
          y: Math.round(randomBetween(diamondRng, 18, 82)),
        },
        depthMeters: Math.round(dy * 5),
        abundance: bonusCash >= 2_000 ? 95 : 75,
        value: bonusCash,
        bonusCash,
        depletedAmount: 0,
      });
    }

    // 2D Top-Down Stable Ground Zones
    const stableGround: StableGroundZone[] = [
      {
        id: `stable-zone-${parcelIndex}-1`,
        x: Math.round(randomBetween(random, 12, 40)),
        y: Math.round(randomBetween(random, 16, 52)),
        width: Math.round(randomBetween(random, 24, 34)),
        height: Math.round(randomBetween(random, 22, 32)),
        stabilityScore: Math.round(randomBetween(random, minStability + 6, maxStability)),
        label: 'Primary Bedrock Ridge',
      },
      {
        id: `stable-zone-${parcelIndex}-2`,
        x: Math.round(randomBetween(random, 54, 72)),
        y: Math.round(randomBetween(random, 46, 70)),
        width: Math.round(randomBetween(random, 18, 26)),
        height: Math.round(randomBetween(random, 18, 26)),
        stabilityScore: Math.round(randomBetween(random, minStability, maxStability - 4)),
        label: 'Secondary Foundation Shelf',
      },
    ];

    // Correlated 2D Top-Down Surface Features (x, y in 0..100)
    const surfaceTemp = Math.round(getBiomeSurfaceTemp(biome, random));
    const hotspots: ThermalHotspot[] = [
      {
        id: `hotspot-${parcelIndex}-1`,
        position: {
          x: clamp(Math.round(primaryX + randomBetween(random, -8, 8)), 12, 88),
          y: Math.round(randomBetween(random, 18, 78)),
        },
        surfaceTemperature: Math.round(surfaceTemp + randomBetween(random, 20, 45)),
        intensity: Math.round(randomBetween(random, 65, 95)),
        type: biome === 'volcanic' ? 'fumarole' : 'vent',
      },
      {
        id: `hotspot-${parcelIndex}-2`,
        position: {
          x: clamp(Math.round(secondaryX + randomBetween(random, -10, 10)), 12, 88),
          y: Math.round(randomBetween(random, 20, 82)),
        },
        surfaceTemperature: Math.round(surfaceTemp + randomBetween(random, 10, 30)),
        intensity: Math.round(randomBetween(random, 45, 78)),
        type: 'thermal-anomaly',
      },
    ];

    const faultMarkers: FaultHint[] = faults.map((fault, fIdx) => {
      const midX = Math.round((fault.start.x + fault.end.x) / 2);
      return {
        id: `${parcelId}-fault-hint-${fIdx + 1}`,
        faultId: fault.id,
        position: {
          x: clamp(midX, 12, 88),
          y: Math.round(randomBetween(random, 18, 82)),
        },
        severity: fault.severity,
        label: fault.severity === 'critical' ? 'Major Surface Crack' : 'Seismic Fracture Trace',
      };
    });

    const waterPools: WaterPoolFeature[] = [
      {
        id: `${parcelId}-pool-1`,
        position: {
          x: clamp(Math.round(aquifer.center.x + randomBetween(random, -6, 6)), 14, 86),
          y: Math.round(randomBetween(random, 20, 80)),
        },
        radius: Math.round(randomBetween(random, 8, 13)),
        depthHintMeters: aquifer.depthMeters,
      },
    ];

    const surfaceFeatures: ParcelSurfaceFeatures = {
      hotspots,
      mineralHints: minerals,
      faultMarkers,
      stableZones: stableGround,
      waterPools,
    };

    const avgStability =
      stableGround.reduce((sum, z) => sum + z.stabilityScore, 0) / Math.max(1, stableGround.length);

    // Public clues: strictly surface-observable signals, NEVER exact reservoir coords/temp/heat
    const publicClues: ParcelPublicClues = {
      surfaceTemperature: surfaceTemp,
      marketDistance: Math.round(randomBetween(random, 12, 68)),
      visibleFissures: Math.floor(randomBetween(random, 1, 5)),
      estimatedThermalPurity: Math.round(randomBetween(random, 70, 95)) / 100,
      subsurfaceDescription: BIOME_DESCRIPTIONS[biome],
      riskFactor:
        faults.some((f) => f.severity === 'critical') || biome === 'volcanic'
          ? 'high'
          : biome === 'desert' || biome === 'ice'
            ? 'moderate'
            : 'low',
      surfaceHeatSignal: surfaceTemp >= 85 ? 'high' : surfaceTemp >= 35 ? 'moderate' : 'low',
      mineralHint: minerals[0]?.name,
      stabilityHint: avgStability >= 76 ? 'stable' : avgStability >= 62 ? 'moderate' : 'unstable',
    };

    return {
      id: parcelId,
      name,
      planetId: planet.id,
      biome,
      mapPosition: { col, row, cellIndex: parcelIndex },
      thermalBeltScore,
      alreadyDrilled: Boolean(previousRoundInfo),
      ...(previousRoundInfo ? { previousRoundInfo } : {}),
      publicClues,
      surfaceFeatures,
      layers,
      reservoirs,
      aquifers: [aquifer],
      faults,
      minerals,
      stableGround,
      hotspots,
    };
  });
}

/** Compatibility wrapper generating 6 parcels for Zephyr-7 / Caldera-7. */
export function generateCaldera7Parcels(
  seed: number,
  count = SIMULATION_DEFAULTS.parcelCount,
): Parcel[] {
  return generatePlanetParcels(ZEPHYR_7_CONFIG, seed, count, { idPrefix: 'caldera-7' });
}

function getBiomeLayers(
  biome: ParcelBiome,
  planet: PlanetConfig,
  random: () => number,
): LayerBlueprint[] {
  const palette = planet.palette;
  switch (biome) {
    case 'volcanic':
      return [
        { type: 'ashstone', top: 0, bottom: 25, name: 'Porous Ashstone Crust', color: '#4a3f35' },
        { type: random() > 0.4 ? 'fracture' : 'basalt', top: 25, bottom: 55, name: 'Fissured Volcanic Fracture', color: '#3b2f2f' },
        { type: 'obsidian', top: 55, bottom: 100, name: 'Deep Vitreous Obsidian', color: '#1f1b24' },
      ];
    case 'ice':
      return [
        { type: 'permafrost', top: 0, bottom: 25, name: 'Glacial Permafrost & Cryo-Ice', color: '#3a506b' },
        { type: random() > 0.45 ? 'sandstone' : 'crystal', top: 25, bottom: 55, name: 'Glacial Silt & Sedimentary', color: '#486581' },
        { type: 'insulating', top: 55, bottom: 100, name: 'Thermal Insulating Shale', color: '#243b53' },
      ];
    case 'forest':
      return [
        { type: 'sandstone', top: 0, bottom: 25, name: 'Humic Sandstone Overburden', color: '#3d4035' },
        { type: 'fracture', top: 25, bottom: 55, name: 'Hydraulic Fracture Zone', color: '#2b3a32' },
        { type: 'granite', top: 55, bottom: 100, name: 'Dense Tectonic Granite', color: '#1c2826' },
      ];
    case 'crystal':
      return [
        { type: 'ashstone', top: 0, bottom: 25, name: 'Fine Silica Silt', color: '#5b5468' },
        { type: 'crystal', top: 25, bottom: 55, name: 'Prismatic Quartz Strata', color: palette.mineralAccent || '#7b68ee' },
        { type: 'fracture', top: 55, bottom: 100, name: 'Piezoelectric Fault Fracture', color: '#4b3f72' },
      ];
    case 'desert':
      return [
        { type: 'sandstone', top: 0, bottom: 25, name: 'Aeolian Sandstone Dunes', color: '#6e543c' },
        { type: random() > 0.5 ? 'shale' : 'basalt', top: 25, bottom: 55, name: 'Saline Mudstone & Shale', color: '#4a3b32' },
        { type: 'insulating', top: 55, bottom: 100, name: 'Deep Insulating Basaltic Bedrock', color: '#2b231d' },
      ];
    case 'basalt':
      return [
        { type: 'ashstone', top: 0, bottom: 25, name: 'Basaltic Weathered Crust', color: '#383838' },
        { type: 'basalt', top: 25, bottom: 55, name: 'Columnar Dense Basalt', color: '#262626' },
        { type: 'granite', top: 55, bottom: 100, name: 'Plutonic Foundation Granite', color: '#171717' },
      ];
    default:
      return planet.defaultLayers.map((layer) => ({
        type: layer.type,
        top: layer.top,
        bottom: layer.bottom,
        name: layer.name,
        color: layer.color,
      }));
  }
}

function getBiomeSurfaceTemp(biome: ParcelBiome, random: () => number): number {
  switch (biome) {
    case 'volcanic':
      return randomBetween(random, 120, 195);
    case 'ice':
      return randomBetween(random, -35, 10);
    case 'forest':
      return randomBetween(random, 20, 42);
    case 'crystal':
      return randomBetween(random, 35, 65);
    case 'desert':
      return randomBetween(random, 40, 75);
    case 'basalt':
      return randomBetween(random, 45, 85);
  }
}

function getBiomeReservoirTemp(biome: ParcelBiome, random: () => number): number {
  switch (biome) {
    case 'volcanic':
      return randomBetween(random, 280, 360);
    case 'ice':
      return randomBetween(random, 160, 225);
    case 'forest':
      return randomBetween(random, 170, 245);
    case 'crystal':
      return randomBetween(random, 215, 295);
    case 'desert':
      return randomBetween(random, 255, 335);
    case 'basalt':
      return randomBetween(random, 270, 350);
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
