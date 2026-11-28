# Thermal Frontier

**Dig. Harness. Prosper.**

Thermal Frontier is a playful, sci-fi geothermal energy management and subterranean exploration game built with React, TypeScript, and Vite. Players prospect alien worlds—starting on **Zephyr-7**—through a unified *Turmoil*-style **4-stage loop**: **Planet Intro → Land Auction → Live Operations → Round Report**.

---

## Project Structure

```text
thermal-frontier-repo/
├── index.html                  # App entry HTML & viewport/theme configuration
├── package.json                # Dependencies and npm scripts
├── src/
│   ├── App.tsx                 # Top-level game shell, HUD, 20fps live-ops sim loop, and 4-stage router
│   ├── main.tsx                # Stylesheet imports and React root mount
│   ├── simulation/             # Pure, deterministic TypeScript simulation engine
│   │   ├── constants.ts        # Central balancing config (drill/depot/rover tiers, dual markets, planets)
│   │   ├── types.ts            # Shared simulation contracts (WellRecord, ScanCarEntity, TransportRoverEntity, MarketExchangeHub, PlantChainState)
│   │   ├── planets.ts          # Planet registry helpers (listPlanets, getPlanetConfig, isPlanetPlayable)
│   │   ├── random.ts           # Deterministic Mulberry32 PRNG
│   │   ├── generation.ts       # Seeded 6-parcel generation (layers, reservoirs, faults, minerals, 2D surface clues)
│   │   ├── auction.ts          # 6-parcel ascending auction, 3 rival AI companies, escrow & anti-sniping
│   │   ├── survey.ts           # 2D top-down surface scanning (never leaks hidden reservoirs)
│   │   ├── drilling.ts         # Progressive live drilling, mid-pipe branching, Snap-to-Layer, echo scans
│   │   ├── reservoir.ts        # Analytical finite thermal extraction & non-compounding temperature decline
│   │   ├── pipes.ts            # Geothermal circulation network (hot pipe, exchanger, return-fluid loop)
│   │   ├── market.ts           # Dual oscillating West/East market hub pricing & MWh/revenue math
│   │   ├── update.ts           # Sub-stepped updateSimulation(deltaTime, state) driving live drilling, scan cars, depot & rovers
│   │   ├── settlement.ts       # Real auditable round financial, resource depletion, & ROI settlement
│   │   └── index.ts            # Public simulation barrel exports
│   ├── game/                   # Session state reducer & browser persistence
│   │   ├── types.ts            # GameState, LedgerEntry, SaveSlotInfo, schema version contracts
│   │   ├── session.ts          # Phase transitions, live scan-car/drill/depot/rover actions, ledger & campaign progression
│   │   ├── storage.ts          # SaveSystem (localStorage persistence, v1/partial-v2 migration, New/Continue/Reset)
│   │   └── index.ts
│   ├── components/             # Zero-scroll 100dvh React UI screens & compact HUD widgets
│   │   ├── PlanetSelectScreen.tsx
│   │   ├── LandAuctionScreen.tsx / AuctionBoard.tsx
│   │   ├── LiveOperationScreen.tsx   # Unified 2D living-world SVG + Turmoil-style bottom action dock
│   │   ├── SurfaceSurveyScreen.tsx / TurmoilDrillingScreen.tsx / ProductionSetupScreen.tsx (legacy compatible)
│   │   ├── RoundReportScreen.tsx
│   │   └── ResourceBar.tsx / PhaseRail.tsx / OperatingControls.tsx / NextActionCard.tsx
│   └── styles/                 # Modular CSS tokens, zero-scroll shell, and per-screen responsive styles
│       ├── tokens.css
│       ├── shell.css
│       ├── planet-report.css
│       ├── auction.css
│       ├── live-ops.css
│       ├── survey.css
│       ├── drilling.css
│       └── production.css
└── tests/
    ├── simulation/             # Deterministic unit tests for every simulation module
    ├── game/                   # Session reducer, campaign progression, live-ops loop, and SaveSystem tests
    └── *.test.tsx              # UI screen & app integration tests
```

---

## Setup, Development & Verification

```bash
# Install dependencies
npm install

# Start Vite development server
npm run dev

# Run TypeScript typechecking
npm run typecheck

# Run full Vitest test suite
npm test

# Run quick UI smoke test
npm run test:smoke

# Typecheck and build production bundle (dist/)
npm run build
```

---

## Gameplay Systems

### 1. PlanetSystem (`src/simulation/planets.ts`, `constants.ts`)
- Data-driven `PlanetConfig` definitions control planet palettes, default geological layers, thermal/mineral potential ranges, fault frequency, ground stability, rival competition, starting cash, and round duration.
- **Zephyr-7** (`ZEPHYR_7_CONFIG`) is unlocked and playable; **Frost-3** (`FROST_3_CONFIG`) and **Magma-9** (`MAGMA_9_CONFIG`) are configured as locked preview worlds.

### 2. Seeded 6-Parcel Geology (`src/simulation/generation.ts`)
- `generatePlanetParcels(planet, seed)` deterministically generates 6 distinct biome parcels (`volcanic`, `ice`, `forest`, `crystal`, `desert`, `basalt`) using Mulberry32 (`seededRandom`).
- Each parcel includes multi-strata `layers` (`0–500m`), **at least 2 finite thermal reservoirs** (`initialTemperature`, `initialHeat`, `flowPotential`, `maxExtractionRate`), `FaultObstacle[]` hazards, `Aquifer[]` zones, `MineralDeposit[]` veins, and correlated 2D top-down `surfaceFeatures` (`0..100` map space).
- `publicClues` expose only surface-observable indicators (surface temperature, market distance, visible fissures, risk/stability hints) without leaking hidden reservoir positions or heat inventory.

### 3. Live Multi-Parcel Land Auction (`src/simulation/auction.ts`)
- Simultaneous ascending auctions across all 6 parcels against **3 seeded rival companies** (`RIVAL_COMPANIES`):
  - **Caelum Dynamics** (`analytical`, $620 starting budget, prefers `crystal`/`forest`/`ice`)
  - **Vanguard Thermal** (`aggressive`, $760 starting budget, prefers `volcanic`/`basalt`)
  - **Helios GeoCorp** (`opportunist`, $540 starting budget, prefers `desert`/`volcanic`/`crystal`)
- **Escrow & Validation**: `committedByBidder` tracks active bids across all 6 lots so outbid funds are immediately returned to available cash and only winning bidders pay `finalPrice` on close.
- **Anti-Sniping**: Valid bids placed at or below `antiSnipeThresholdSeconds` (`5s`) extend the parcel clock by `antiSnipeExtensionSeconds` (`5s`), up to `maxAuctionExtensions` (`6`) times.

### 4. Unified Live Operations (`src/components/LiveOperationScreen.tsx`, `src/simulation/drilling.ts`, `market.ts`, `update.ts`)
Once a parcel is won in auction, `proceedToOperations` opens the unified *Turmoil*-style **Live Operations** view where surface scouting, directional drilling, thermal storage, and market hauling happen simultaneously on one living 2D cross-section:

- **Free-Roaming Surface Scan Cars**:
  - `dispatchScanCar(session, targetX, patrol?)` deploys up to `maxScanCars = 3` surface rovers (`$35` deploy cost, free retargeting for idle/patrolling cars) that drive along the surface or sweep in continuous **Patrol** mode.
  - Each sweep emits expanding sonar pulses and records approximate `EchoPing[]` halos (`thermal`, `mineral`, `fault`) via `performUndergroundEchoScan` without exposing exact hidden reservoir coordinates.
- **Slower Progressive & Branching Drilling**:
  - Interactive pointer/touch plotting from the surface rig **or mid-pipe branching** snapped (`<= 4` units via `findBranchSnapTarget`) onto any completed parent borehole (`parentWellId`, `branchFromPoint`).
  - `createLiveWellOrder` and `advanceWellDrilling` animate the rotating/vibrating drill bit (`getRevealedWellHeadState` / `getDrillHeadStateAtProgress`) at `BASE_DRILL_SPEED_UNITS_PER_SEC = 3.6` modulated by crossed rock hardness (`GEOLOGY_HARDNESS`) and **Mk I–IV Drill Speed Upgrades** (`1.0x`, `1.7x`, `2.6x`, `3.8x`).
  - Snap-to-Layer, turn-angle validation (`>= 30°`), critical fault blocking, and aquifer/fault surcharges remain enforced.
- **Thermal Depot, Transport Rovers & Dual Dynamic Market Exchanges**:
  - Active wells feed thermal output through the hot pipe and heat exchanger into the central **Thermal Depot Silo** (`x = 50`, `DEPOT_UPGRADE_TIERS` Mk I `500 TH` → Mk IV `2,200 TH`, tracking `overflowTH` if full—never instant auto-sold).
  - **Transport Rovers** (`ROVER_FLEET_COSTS` up to `4` haulers; `ROVER_UPGRADE_TIERS` Mk I–IV capacity & speed) load thermal canisters at the depot and drive back and forth along the surface road under the active `DispatchPolicy` (`'auto' | 'west' | 'east' | 'hold'`).
  - **Dual Dynamic Markets** (`evaluateDualMarkets`): **West Rim Exchange** (`x = 6`) and **East Basin Exchange** (`x = 94`) oscillate independently with live `$/MWh` pricing and `rising` / `falling` / `steady` trend indicators, creating real-time arbitrage decisions.
  - `updateSimulation(deltaTime, state)` sub-steps at `<= 0.25s` for deterministic, frame-rate-independent execution across speed multipliers (`0 | 1 | 2 | 3`) and pause/resume.

### 5. Round Report, Credits Ledger & SaveSystem (`src/simulation/settlement.ts`, `src/game/session.ts`, `src/game/storage.ts`)
- Every credit inflow/outflow (`land`, `survey`, `drilling`, `pipes`, `upgrades`, `operating`, `sale`) is recorded in `state.ledger`.
- `settleGameState` / `settleRound` computes real profit, ROI %, thermal extraction & depletion %, discovered minerals %, ground stability score, rover trip totals, unsold/overflow TH, and exported MWh with zero hardcoded placeholders.
- `SaveSystem` (`saveSession`, `loadSession`, `hasSavedSession`, `getSaveSlotInfo`, `clearSavedSession`) persists `GameState` (`schemaVersion = 2`) in `localStorage` with migration for `v1` and partial `v2` saves, supporting **New Game**, **Continue**, and **Reset Game**.

---

## Central Balancing Configuration (`src/simulation/constants.ts`)

| Constant | Default | Description |
| --- | --- | --- |
| `parcelCount` | `6` | Parcels auctioned per round |
| `startingBudget` | `$1,000` | Default starting capital on Zephyr-7 |
| `roundDurationSeconds` | `240` | Live operation round duration (4 minutes) |
| `auctionOpeningBid` / `auctionMinimumIncrement` | `$50` / `$10` | Starting lot price and min raise |
| `auctionDurationSeconds` | `30` | Base countdown per parcel auction |
| `antiSnipeThresholdSeconds` / `Extension` | `5s` / `+5s` (max `6`) | Late-bid extension rules |
| `rivalCount` | `3` | AI competitor companies per auction |
| `scanCarDeployCost` / `maxScanCars` / `scanCarSpeedUnitsPerSec` | `$35` / `3` / `14 u/s` | Live surface Scan Car fleet & speed |
| `BASE_DRILL_SPEED_UNITS_PER_SEC` | `3.6 u/s` | Baseline Mk I drill rate (`DRILL_UPGRADE_TIERS`: `1.0x / 1.7x / 2.6x / 3.8x`) |
| `drillCostPerDistance` | `1.5` | Base cost multiplier per unit distance × rock hardness |
| `aquiferPenaltyCost` / `faultPenaltyCost` | `$40` / `$60` | Subsurface hazard sealing/drilling surcharges |
| `DEPOT_UPGRADE_TIERS` | `500 → 2,200 TH` | Thermal Depot capacity tiers (Mk I `$0`, Mk II `$90`, Mk III `$170`, Mk IV `$280`) |
| `ROVER_FLEET_COSTS` | `1–4` rovers | Commission additional haulers (`$0 / $85 / $135 / $195`) |
| `ROVER_UPGRADE_TIERS` | `40 → 140 TH`, `16 → 34 u/s` | Transport rover chassis upgrades (`$0 / $95 / $180 / $290`) |
| `DUAL_MARKET_DEFAULTS` | West `x=6` / East `x=94` | Independent oscillating exchange hubs (`West Rim` 95s cycle, `East Basin` 130s cycle) |
| `exchangerBaseEfficiency` | `0.94` | Base heat exchanger conversion efficiency |

---

## Known Limitations
- **Single Playable Planet**: Only **Zephyr-7** is playable; **Frost-3** and **Magma-9** are previewed as locked planets.
- **Local Persistence Only**: Progress is saved in browser `localStorage` (`thermal-frontier:round-session`) with no cloud sync or backend leaderboard.
- **Unified Surface Rig Visual**: While multiple surface and branched `WellRecord` boreholes drill and produce simultaneously, the surface derrick graphic represents the primary wellhead hub.

## Roadmap
- Unlock **Frost-3** (cryo-permafrost & lithium brines) and **Magma-9** (extreme seismic mantle plumes) with distinct gameplay modifiers.
- Mineral extraction side-contracts and automated cooling towers.
- Narrative campaign milestones, corporate reputation contracts, and cross-round rival standings.

---

## Hosting on Samsung Galaxy S10+ (Termux)

Thermal Frontier can be hosted directly from a Samsung Galaxy S10+ running **Termux** on port `11667` (avoiding Feeda's `11666` port).

### Option A: Clone and run directly on the S10+ (Termux)

```bash
pkg update && pkg install -y git nodejs termux-api
git clone <your-repo-url> ~/thermal-frontier
cd ~/thermal-frontier
npm install
npm run build
./scripts/start_s10.sh
```

`start_s10.sh` acquires `termux-wake-lock` (releasing it on exit), serves the built `dist/` SPA with `index.html` fallback on `0.0.0.0:${TF_PORT:-11667}`, and prints both the LAN and `localhost:11667` URLs.

### Option B: Build locally and deploy over SSH (`8022`)

From your workstation (requires `sshd` running on Termux, default port `8022`):

```bash
./scripts/deploy_s10.sh <user>@<phone_ip> 8022
```

This runs `npm ci` / `npm install` + `npm run build`, packages `dist/`, `scripts/`, `package.json`, and `README.md`, transfers the archive via `scp -P 8022`, extracts it into `~/thermal-frontier` on the S10+, and restarts `./scripts/start_s10.sh`. Omit the host argument (`./scripts/deploy_s10.sh`) to build a local tarball without transferring.
