# AGENTS.md — Thermal Frontier Engineering & Simulation Rules

This document defines the critical gameplay invariants, simulation mechanics, and verification commands for **Thermal Frontier**. All agents modifying simulation, drilling, or game-state code must preserve these rules.

---

## 1. Unassigned Transporter → Depot Rule (CRUCIAL)

Whenever one or more transporters are assigned to a resource market exchange (`west` / `east`) and other transporters are unassigned (`duty === 'depot'` via `reconcileRoverDuties` in `src/simulation/update.ts`):

1. **Strict Hole → Depot Routing:** Every unassigned transporter (`duty === 'depot'`) MUST strictly receive `routeRole: 'hole_to_depot'` in `assignTransporterFleet` and transport lava from active drill holes to the depot (`depotX`) whenever depot capacity is available (`storageCapacityTH - tankTH > 1e-6`). When no depot is built or depot storage is full, unassigned transporters park cleanly at `depotX` instead of camping on drill holes.
2. **No Drill-Hole Spout Starvation:** In `stepTransportRovers`, single-bay spout pre-claiming (`preClaimedSpoutRoverByHoleId`) collects all eligible partially loaded idle rovers at `hole.x` and selects the rover with the **highest `cargoTH`** (tie-breaking by array order). An arriving lower-cargo vehicle must never steal the spout from a vehicle already filling at the hole.
3. **Avoid Tiny Depot-Crumb Shuttles:** Under active reservoir supply (`params.hasActiveSupply`), the first `depot_to_market` shuttle threshold (`firstShuttleMinTH`) requires at least `ROVER_MIN_DISPATCH_LOAD_FRACTION` (25% of tier capacity) in `storageTankTH` so tiny depot leftovers cannot bounce a market rover through `depotX` and back to contend for the drill-hole spout.
4. **Mid-Haul Unassignment Diverts to Depot:** If an `outbound` market rover is unassigned mid-haul (`duty === 'depot'`) while depot storage space is available (`storageCapacityTH - tankTH > 1e-6`), it MUST divert immediately via `moveAndStoreAtDepot` to `to_depot_store` and deposit its cargo into `storageTankTH` instead of completing a market sale. (When `storageCapacityTH <= 0`, i.e., no depot built, `outbound` finishes as before.)

---

## 2. Transporter Capacity Tiers

Defined in `ROVER_UPGRADE_TIERS` (`src/simulation/constants.ts`) at 30% capacities across Mk I–IV:

| Tier | Name | Capacity (`capacityTH`) | Speed (`speedUnitsPerSec`) | Upgrade Cost |
| :--- | :--- | :---: | :---: | :---: |
| Mk I (Level 1) | Rover Chassis Mk I | `24` TH | `16` u/s | `0` |
| Mk II (Level 2) | Rover Chassis Mk II | `39` TH | `21` u/s | `95` |
| Mk III (Level 3) | Rover Chassis Mk III | `57` TH | `27` u/s | `180` |
| Mk IV (Level 4) | Rover Chassis Mk IV | `84` TH | `34` u/s | `290` |

Minimum dispatch load fraction when active supply remains is `ROVER_MIN_DISPATCH_LOAD_FRACTION = 0.25`.

---

## 3. Connected Drilled Pipes

Handled in `src/simulation/drilling.ts` and `src/simulation/update.ts`:

- **Start & Endpoint Connections:** Drilled pipes can branch from an existing pipe at their start (`parentWellId`) and/or connect into an existing pipe at their endpoint (`connectedWellId`) via `findPipeConnectionTarget`.
- **Network Propagation Without Double-Extraction:** `propagateConnectedPipeNetwork` builds undirected connected components across `parentWellId` and `connectedWellId` edges (`getConnectedWellComponents`):
  - Any `'dry'` pipe connected to at least one `'active'` reservoir-tapping well becomes `'active'` with `flowContribution: 0` (preventing double reservoir heat extraction) and `lavaFillProgress01: 0`.
  - When all reservoir-tapping wells in a component become `'depleted'`, connected non-tapping active pipes transition to `'depleted'`.
  - Surface outflow in `updateSimulation` splits component flow across connected active surface exits (`!w.parentWellId` at surface `y <= DEFAULT_SURFACE_MAX_Y`).

---

## 4. Subsurface Lava Fields (`6–12` Per Parcel, Conserved Total Lava)

Handled in `src/simulation/generation.ts` (`generatePlanetParcels`, `pickExtraPocketTier`, `computeBaselineParcelHeatTH`):

- **Reservoir Count Bounds (`6–12`):** Each parcel generates `6–12` subterranean reservoirs correlated to `thermalBeltScore`:
  - `thermalBeltScore >= 0.72`: `9–12` reservoirs (`6 + 3 + Math.floor(extraRng() * 4)`)
  - `thermalBeltScore >= 0.45`: `7–10` reservoirs (`6 + 1 + Math.floor(extraRng() * 4)`)
  - `thermalBeltScore < 0.45`: `6–8` reservoirs (`6 + Math.floor(extraRng() * 3)`)
- **Scaled Pocket Radii:** Primary (`>= 7`, `0.82x` raw) and secondary (`>= 5`, `0.82x` raw) chambers plus extra pockets (`small: 3–5`, `medium: 5–8`, `large: 8–11`) fit cleanly across the subsurface grid while preserving both small (`<= 5`) and large (`>= 11`) pocket variety.
- **Exact Total Lava Conservation:** Every parcel's total `initialHeat` (and `remainingHeat`) sum is conserved to match the `4–8` reservoir baseline (`computeBaselineParcelHeatTH`, averaging `~4,200–4,400 TH` across Zephyr-7 parcels) by proportionally scaling each reservoir (`min 40 TH`) and applying any integer rounding remainder to the largest-heat reservoir. Main parcel `random` call order is preserved so aquifers, faults, minerals, stable ground, hotspots, and `publicClues` remain unchanged.

---

## 5. Ground Fog of War (Drilling-Only Subsurface Reveal)

Handled in `src/components/LiveOperationScreen.tsx` (`#liveGroundFogMask` + `.tf-ground-fog-of-war`):

- During live operations (`!isShiftRevealActive`), an SVG fog overlay masks the subsurface below `WORLD_SURFACE_Y`, keeping un-drilled strata bands, hardness multipliers, and layer snap guides hidden until explored.
- Only wells that have started/completed drilling (`well.status !== 'planned'`) punch circular/corridor visibility cutouts into `#liveGroundFogMask` (live `drilling` wells clear fog strictly up to their active drill bit progress).
- Surface assets, depth ticks, Scan Car sonar cones, and fuzzy echo pings remain rendered above the fog mask so players still scout targets with Scan Cars before drilling.

---

## 6. Remaining-Time Finish Bonus (`100` Credits / Min)

Handled in `src/simulation/settlement.ts` (`TIME_BONUS_CREDITS_PER_MINUTE = 100`, `computeTimeBonusCredits`, `settleRound`, `settleGameState`) and `src/game/session.ts` (`completeSession`, `settleSession`):

- Finishing a level early via `completeSession` awards `Math.round((remainingSeconds / 60) * 100)` bonus credits (`0` when `remainingSeconds <= 0`).
- Credits `timeBonus` to `cash` with a `'revenue' / 'grant'` ledger entry, adds `timeBonus` to `settlement.profit`, and displays the bonus row (`Time bonus (time left)` / `Zeitbonus (Restzeit)`) in `RoundReportScreen`. `completeSession` is idempotent once `phase === 'settled'`.

---

## 7. Point-to-Point Pipe Widening (Wide-Bore Reamer)

Handled in `src/simulation/types.ts`, `src/simulation/drilling.ts`, `src/simulation/reservoir.ts`, `src/simulation/pipes.ts`, `src/simulation/update.ts`, `src/game/session.ts`, `src/components/LiveOperationScreen.tsx`, and `src/App.tsx`:

- **Pre-Drill Ream Tool (`Widen Pipe` / `Rohr aufweiten`):** Players toggle the ream tool before selecting Point A -> Point B along any completed borehole (`active | dry | depleted`, `!activeReam`, min span `MIN_REAM_SPAN_FRACTION = 0.03`).
- **Live Re-Drilling & Flow Boost:** Confirming dispatches `startLiveWellReaming` (`startWellReamJob`), animates the rotary reamer bit along `slicePolylineByFraction`, merges widened fractions into `well.wideSpans` (`mergeWidePipeSpans`), and scales well throughput up to `WIDE_PIPE_MAX_FLOW_MULTIPLIER = 1.65` across reservoir extraction (`maxExtractionMultiplier`) and hot-pipe circulation capacity (`hotPipeCapacityMultiplier`).

---

## 8. Stock Exchange Dynamics & `"Auto"` Tracking

Handled in `src/simulation/market.ts`, `src/simulation/update.ts`, `src/game/session.ts`, `src/game/storage.ts`, and `src/components/LiveOperationScreen.tsx`:

- **Dynamic `"Auto"` Market Dispatch:** Setting `setDispatchPolicy(session, 'auto')` sets `autoFollowBestMarket: true`, preserves total market-assigned transporters (or allocates all rovers if `0`), and dynamically rebalances `marketAllocations` + non-outbound rover duties tick-by-tick (`stepOperateSingle`) toward whichever exchange (`west` or `east`) pays more.
- **Independent Seeded Random Walks:** With per-hub `marketSeed` (`cloneSeededDualMarkets`), West and East oscillate via smooth frame-rate-independent seeded piecewise cosine walks that can **rise or fall in parallel**. When both exchanges trend down together, storing lava in the Depot (`Hold`) preserves output for higher prices.

---

## 9. Single-Field Auction Bids & Animated Alien Characters

- **1 Active Bid Per Field Rule (`src/simulation/auction.ts`, `src/game/session.ts`, `src/components/LandAuctionScreen.tsx`):** Neither the player nor any rival opponent can actively lead/bid on more than one open parcel at a time (`getLeadingOpenParcelIdForBidder`). Bidders can place a bid on another field only after being outbid or withdrawing.
- **Animated Alien Avatars (`src/components/AlienAvatar.tsx`):** Player commanders (`solis`, `ordo`, `kel`, `krell`) and rival opponents render as custom CSS-animated SVG alien characters across Character Select (`PlanetSelectScreen`), Live Auction (`LandAuctionScreen`), and Round End (`RoundReportScreen`).

---

## 10. Verification Commands

Run all checks before concluding any task:

```bash
npm run typecheck
npm test -- --run
npm run build
```
