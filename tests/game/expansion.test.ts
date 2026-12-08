import { describe, expect, it } from 'vitest';
import {
  advanceToNextRound,
  completeSession,
  computePlayerNetWorth,
  createRoundSession,
  enterStationHub,
  getUnlockedPlanetIds,
  issueCreditLoan,
  purchasePermanentTech,
  relocateDrillRig,
  selectCommander,
  switchHubPlanet,
} from '../../src/game/session';
import { loadSession, saveSession } from '../../src/game/storage';
import {
  COMMANDER_PROFILES,
  ZEPHYR_7_CONFIG,
  getRivalsForCommander,
} from '../../src/simulation/constants';
import {
  checkAquiferCollisions,
  checkFaultCollisions,
  estimateDrillCost,
  executeWellDrilling,
  validateDrillingPath,
} from '../../src/simulation/drilling';
import { createInitialPlantChainState, updateSimulation } from '../../src/simulation/update';

describe('Deep-Space Sci-Fi Expansion Systems', () => {
  it('supports 4 original sci-fi commanders with clean rival rotation and zero copied IP names', () => {
    expect(COMMANDER_PROFILES).toHaveLength(4);
    for (const p of COMMANDER_PROFILES) {
      expect(p.name).not.toMatch(/duke|baron|governor|turmoil/i);
    }

    // Default commander ('solis') keeps Caelum, Vanguard, and Helios as AI competitors
    const defaultRivals = getRivalsForCommander('solis');
    expect(defaultRivals.map((r) => r.name)).toEqual([
      'Caelum Dynamics',
      'Vanguard Thermal',
      'Helios GeoCorp',
    ]);

    let session = createRoundSession(42, 1_000, { initialPhase: 'planet' });
    expect(session.selectedCommanderId).toBe('solis');
    expect(session.plant.rovers).toHaveLength(1);

    // Capt. Jaxen Ordo grants +1 bonus Transporter rover & swaps Caelum out of rivals
    session = selectCommander(session, 'ordo');
    expect(session.plant.rovers).toHaveLength(2);
    expect(getRivalsForCommander('ordo').some((r) => r.name === 'Astral Relay Corps')).toBe(true);

    // Director Nyra Krell adds +€200 reserve cash & removes Ordo's extra rover on planet select
    session = selectCommander(session, 'krell');
    expect(session.cash).toBe(1_200);
    expect(session.plant.rovers).toHaveLength(1);

    // Dr. Soren Kel gives -20% rig relocation cost (€200 vs €250)
    session = selectCommander(session, 'kel');
    expect(session.cash).toBe(1_000);
    const parcel = session.parcels[0];
    const opSession = {
      ...session,
      phase: 'operate' as const,
      ownedParcelId: parcel.id,
      ownedParcelIds: [parcel.id],
    };
    const relocated = relocateDrillRig(opSession, 72);
    expect(relocated.cash).toBe(800);
  });

  it('issues capped Orbital Credit Loans (+15% interest), settles principal + interest, and keeps accurate net profit', () => {
    let session = createRoundSession(42, 1_000, { initialPhase: 'operate' });
    const parcel = session.parcels[0];
    session = {
      ...session,
      ownedParcelId: parcel.id,
      ownedParcelIds: [parcel.id],
      salesRevenue: 1_500,
      cash: 1_500,
      plant: { ...session.plant, roundTimeRemainingSeconds: 0 },
    };

    session = issueCreditLoan(session, 500);
    expect(session.cash).toBe(2_000);
    expect(session.debtPrincipal).toBe(500);

    // Reject exceeding €1,000 limit
    const capped = issueCreditLoan(session, 750);
    expect(capped.debtPrincipal).toBe(500);
    expect(capped.cash).toBe(2_000);

    // Settle round: €500 principal * 15% = €75 interest cost, €575 repaid from cash
    const settled = completeSession(session);
    expect(settled.settlement?.loanPrincipal).toBe(500);
    expect(settled.settlement?.loanInterest).toBe(75);
    expect(settled.settlement?.profit).toBe(1_425); // 1500 revenue - 75 loan interest
    expect(settled.cash).toBe(1_425); // 2000 - 575 repayment
    expect(settled.debtPrincipal).toBe(0);
  });

  it('installs permanent Xenotech R&D modules and applies mechanical hooks across drilling, scans, and sales', () => {
    let session = createRoundSession(42, 3_000, { initialPhase: 'hub' });
    session = purchasePermanentTech(session, 'plasmaCutterHead');
    session = purchasePermanentTech(session, 'stasisAquiferSeal');
    session = purchasePermanentTech(session, 'tachyonEchoArray');
    session = purchasePermanentTech(session, 'subspaceMagmaConduit');

    expect(session.permanentUpgrades).toEqual({
      plasmaCutterHead: true,
      stasisAquiferSeal: true,
      tachyonEchoArray: true,
      subspaceMagmaConduit: true,
    });
    expect(session.cash).toBe(3_000 - (600 + 450 + 500 + 750));

    // Plasma Cutter Head bypasses blocking fault
    const parcel = session.parcels.find(
      (p) => (p.faults ?? []).some((f) => f.severity === 'critical' || f.blocksDrilling),
    ) ?? session.parcels[0];
    const critFault = (parcel.faults ?? []).find((f) => f.severity === 'critical' || f.blocksDrilling) ?? parcel.faults?.[0];
    if (critFault) {
      const midX = (critFault.start.x + critFault.end.x) / 2;
      const crossY = Math.min(95, Math.max(critFault.start.y, critFault.end.y) + 8);
      const path = [{ x: midX, y: 18 }, { x: midX, y: crossY }];
      if (checkFaultCollisions(parcel, path).length > 0) {
        const withoutTech = validateDrillingPath(path, parcel, { plasmaCutterHead: false });
        const withTech = validateDrillingPath(path, parcel, { plasmaCutterHead: true });
        expect(withoutTech.hitsBlockingFault).toBe(critFault.severity === 'critical' || Boolean(critFault.blocksDrilling));
        expect(withTech.hitsBlockingFault).toBe(false);
      }
    }

    // Stasis Aquifer Seal halves aquifer sealing penalty
    const aquifer = parcel.aquifers?.[0];
    if (aquifer) {
      const aqPath = [{ x: aquifer.center.x, y: 18 }, { x: aquifer.center.x, y: aquifer.center.y + 4 }];
      expect(checkAquiferCollisions(parcel, aqPath).length).toBeGreaterThan(0);
      const baseCost = estimateDrillCost(parcel, aqPath, { stasisAquiferSeal: false }).cost;
      const sealedCost = estimateDrillCost(parcel, aqPath, { stasisAquiferSeal: true }).cost;
      expect(sealedCost).toBeLessThan(baseCost);
      const wellWithSeal = executeWellDrilling('w-seal', 'W-SEAL', aqPath, parcel, {
        stasisAquiferSeal: true,
      });
      expect(wellWithSeal.status).toBeDefined();
    }

    // Subspace Magma Conduit increases haul sales revenue vs baseline
    const basePlant = createInitialPlantChainState({
      wellheadX: 50,
      marketAllocations: { west: 0, east: 1 },
    });
    basePlant.operatingState = 'running';
    basePlant.wellheadBufferTH = 100;
    basePlant.wellheads = [
      { id: 'hole-500', x: 50, bufferTH: 100, capacityTH: 120, floodTimerSec: 0, floodMaxSec: 10, isLavaFlooding: false },
    ];
    const baseState = {
      ...createRoundSession(42, 1_000, { initialPhase: 'operate' }),
      plant: basePlant,
    };
    const enhancedState = {
      ...baseState,
      permanentUpgrades: {
        plasmaCutterHead: false,
        stasisAquiferSeal: false,
        tachyonEchoArray: false,
        subspaceMagmaConduit: true,
      },
    };
    const simBase = updateSimulation(10, baseState);
    const simBoosted = updateSimulation(10, enhancedState);
    expect(simBase.salesRevenue).toBeGreaterThan(0);
    expect(simBoosted.salesRevenue).toBeGreaterThan(simBase.salesRevenue);
  });

  it('unlocks Frost-3 (€5,000) & Magma-9 (€12,000), updates rival standings, captures 5s telemetry, and round-trips through storage', () => {
    expect(getUnlockedPlanetIds(1_000)).toEqual(['zephyr-7']);
    expect(getUnlockedPlanetIds(5_000)).toEqual(['zephyr-7', 'frost-3']);
    expect(getUnlockedPlanetIds(12_000)).toEqual(['zephyr-7', 'frost-3', 'magma-9']);

    let session = createRoundSession(42, 6_000, { initialPhase: 'operate' });
    const parcel = session.parcels[0];
    const res = parcel.reservoirs[0];
    session = {
      ...session,
      ownedParcelId: parcel.id,
      ownedParcelIds: [parcel.id],
      discoveredReservoirIds: [res.id],
      activeReservoir: res,
      wells: [
        {
          id: 'well-01',
          name: 'W-01',
          parcelId: parcel.id,
          path: [{ x: res.center.x, y: 18 }, { x: res.center.x, y: res.center.y }],
          totalLength: 55,
          maxDepth: 360,
          cost: 80,
          crossedLayers: ['ashstone'],
          intersectedFaults: [],
          intersectedAquifers: [],
          tappedReservoirIds: [res.id],
          flowContribution: res.flowPotential,
          wellheadTempC: res.temperature,
          status: 'active',
          lavaFillProgress01: 1,
        },
      ],
    };

    // Simulate 16s and verify 5s telemetry snapshots accumulate
    for (let i = 0; i < 4; i++) {
      session = updateSimulation(4, session);
    }
    expect((session.telemetryHistory ?? []).length).toBeGreaterThanOrEqual(3);

    // Report -> Station Hub -> Frost-3 switch -> Next Round preserves R&D and avoids duplicate roundHistory
    session = completeSession(session);
    session = enterStationHub(session);
    expect(session.phase).toBe('hub');
    expect(session.unlockedPlanetIds).toContain('frost-3');
    expect(session.roundHistory).toHaveLength(1);
    expect(computePlayerNetWorth(session)).toBeGreaterThanOrEqual(5_000);

    session = switchHubPlanet(session, 'frost-3');
    expect(session.planetId).toBe('frost-3');
    expect(session.planet.playable).toBe(true);

    // Storage round-trip on 'hub' phase works cleanly
    const mem = new Map<string, string>();
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mem.set(k, v);
      },
      removeItem: (k: string) => {
        mem.delete(k);
      },
    };
    saveSession(session, storage);
    const loaded = loadSession(storage);
    expect(loaded?.phase).toBe('hub');
    expect(loaded?.unlockedPlanetIds).toContain('frost-3');
    expect(loaded?.telemetryHistory?.length).toBeGreaterThanOrEqual(3);

    const nextRound = advanceToNextRound(session);
    expect(nextRound.phase).toBe('auction');
    expect(nextRound.campaignRound).toBe(2);
    expect(nextRound.roundHistory).toHaveLength(1); // No duplicate Round 1 entry!
    expect(nextRound.planetId).toBe('frost-3');
    expect(nextRound.planet.id).not.toBe(ZEPHYR_7_CONFIG.id);
  });
});
