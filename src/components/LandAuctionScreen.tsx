import { useEffect, useMemo, useState } from 'react';
import { AlienAvatar } from './AlienAvatar';
import { useI18n } from '../i18n/I18nContext';
import {
  COMMANDER_PROFILES,
  RIVAL_COMPANIES,
  SIMULATION_DEFAULTS,
  getCommanderProfile,
} from '../simulation/constants';
import type {
  AuctionState,
  BidderId,
  CommanderId,
  Parcel as SimParcel,
  RivalCompany,
} from '../simulation/types';
import type { Parcel as UiParcel } from '../ui/types';

export interface LandAuctionScreenProps {
  parcels: UiParcel[];
  rawParcels?: SimParcel[];
  auctions?: Record<string, AuctionState>;
  rivals?: RivalCompany[];
  selectedCommanderId?: CommanderId;
  budget: number;
  committedCash?: number;
  selectedParcelId?: string;
  currentBid?: number;
  timeRemainingSeconds?: number;
  isOpen?: boolean;
  auctionEnded?: boolean;
  playerWon?: boolean;
  highBidder?: BidderId | null;
  headingMode?: 'screen' | 'board';
  onSelectParcel: (parcel: UiParcel) => void;
  onBid: (parcel: UiParcel, customAmount?: number) => void;
  onPlaceBid?: (parcelId: string, amount: number) => void;
  onWithdraw: (parcel: UiParcel) => void;
  onWithdrawBid?: (parcelId: string) => void;
  onProceedToSurvey?: () => void;
  onProceedToOperations?: () => void;
}

interface SecuredParcelSummary {
  parcelId: string;
  parcelNumber: number;
  parcelName: string;
  price?: number | null;
}

function formatTimer(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `00:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function formatBidderName(
  bidderId: BidderId | string | null | undefined,
  rivals: Array<{ id: string; name: string }>,
): string {
  if (!bidderId || bidderId === 'none' || bidderId === '—') return 'None';
  if (bidderId === 'player' || bidderId === 'You') return 'You';
  const match = rivals.find((r) => r.id === bidderId);
  if (match) return match.name.split(' ')[0];
  if (bidderId === 'rival' || bidderId === 'Rival') return 'Rival AI';
  return String(bidderId);
}

export function LandAuctionScreen({
  parcels,
  rawParcels,
  auctions,
  rivals: propRivals,
  selectedCommanderId = 'solis',
  budget,
  committedCash = 0,
  selectedParcelId,
  currentBid: propCurrentBid,
  timeRemainingSeconds: propTimeRemaining,
  isOpen: propIsOpen,
  auctionEnded: propAuctionEnded,
  playerWon: propPlayerWon,
  highBidder: propHighBidder,
  headingMode = 'screen',
  onSelectParcel,
  onBid,
  onPlaceBid,
  onWithdraw,
  onWithdrawBid,
  onProceedToSurvey,
  onProceedToOperations,
}: LandAuctionScreenProps) {
  const { lang, money, compactMoney } = useI18n();
  const isDe = lang === 'de';
  const gridCols = SIMULATION_DEFAULTS.parcelGridCols;
  const playerProfile = getCommanderProfile(selectedCommanderId);

  const selectedParcel =
    parcels.find((p) => p.id === selectedParcelId) ??
    parcels.find((p) => {
      const rp = rawParcels?.find((r) => r.id === p.id);
      return !rp?.alreadyDrilled;
    }) ??
    parcels[0] ??
    ({} as UiParcel);

  const selectedRawParcel = rawParcels?.find((r) => r.id === selectedParcel.id);
  const isSelectedDrilled = Boolean(selectedRawParcel?.alreadyDrilled);

  const selectedAuction = auctions?.[selectedParcel.id];
  const currentBid =
    selectedAuction?.currentBid ?? propCurrentBid ?? selectedParcel.currentBid ?? 50;
  const minIncrement = selectedAuction?.minimumIncrement ?? 10;
  const baseNextBid = Math.max(
    selectedAuction?.nextMinimumBid ?? selectedParcel.nextBid ?? currentBid + minIncrement,
    currentBid + minIncrement,
  );
  const timeRemaining =
    selectedAuction?.timeRemainingSeconds ?? propTimeRemaining ?? 30;
  const activeHighBidder =
    selectedAuction?.highBidder !== undefined ? selectedAuction.highBidder : propHighBidder ?? null;
  const isOpen =
    selectedAuction ? selectedAuction.status === 'open' : (propIsOpen ?? true);
  const auctionEnded =
    selectedAuction ? selectedAuction.status !== 'open' : (propAuctionEnded ?? false);
  const extensionCount = selectedAuction?.extensionCount ?? 0;

  const displayRivals = useMemo(
    () =>
      (selectedAuction?.rivals as RivalCompany[] | undefined) ??
      propRivals ??
      RIVAL_COMPANIES.map((r) => ({
        ...r,
        budget: r.startingBudget,
        maxBid: r.startingBudget,
        aggressiveness: r.riskTolerance,
      })),
    [selectedAuction?.rivals, propRivals],
  );

  // Track which parcel each operator (You + 3 rivals) has secured under the 1-parcel-per-company rule
  const securedByCompany = useMemo(() => {
    const map: Record<string, SecuredParcelSummary> = {};
    const parcelMetaById = new Map<string, { num: number; name: string }>();

    parcels.forEach((p, idx) => {
      parcelMetaById.set(p.id, { num: idx + 1, name: p.name });
      const auc = auctions?.[p.id];
      if (auc && auc.status !== 'open' && auc.winnerId) {
        map[auc.winnerId] = {
          parcelId: p.id,
          parcelNumber: idx + 1,
          parcelName: p.name,
          price: auc.finalPrice ?? auc.currentBid,
        };
      }
    });

    const assignedMap = selectedAuction?.assignedParcelByCompany;
    if (assignedMap) {
      for (const [companyId, parcelId] of Object.entries(assignedMap)) {
        if (!map[companyId] && parcelId) {
          const meta = parcelMetaById.get(parcelId);
          if (meta) {
            map[companyId] = {
              parcelId,
              parcelNumber: meta.num,
              parcelName: meta.name,
              price: auctions?.[parcelId]?.finalPrice ?? auctions?.[parcelId]?.currentBid,
            };
          }
        }
      }
    }

    if (propPlayerWon && !map.player && selectedParcel.id) {
      const meta = parcelMetaById.get(selectedParcel.id);
      map.player = {
        parcelId: selectedParcel.id,
        parcelNumber: meta?.num ?? 1,
        parcelName: selectedParcel.name,
        price: currentBid,
      };
    }

    return map;
  }, [parcels, auctions, selectedAuction?.assignedParcelByCompany, propPlayerWon, selectedParcel.id, selectedParcel.name, currentBid]);

  const playerSecured = securedByCompany.player ?? null;
  const playerWon = Boolean(propPlayerWon || playerSecured);

  const allRivalsSecured = displayRivals
    .slice(0, 3)
    .every((rival) => Boolean(securedByCompany[rival.id]));
  const allAuctionsClosed = auctions
    ? Object.values(auctions).every((auc) => auc.status !== 'open')
    : false;
  const allOperatorsSecured = Boolean(
    playerWon && (allRivalsSecured || allAuctionsClosed || !auctions),
  );

  // Compute which open map cells neighbor high-credit previously drilled sectors
  const adjacentRichByParcelId = useMemo(() => {
    const result: Record<string, { creditValue: number; lavaFieldCount: number; neighborLabel: string }> = {};
    if (!rawParcels || rawParcels.length === 0) return result;
    const drilled = rawParcels
      .map((rp, idx) => {
        const info = rp.previousRoundInfo;
        if (!rp.alreadyDrilled || !info) return null;
        const creditValue = info.earnedCredits ?? info.potentialCredits;
        const col = rp.mapPosition?.col ?? idx % gridCols;
        const row = rp.mapPosition?.row ?? Math.floor(idx / gridCols);
        return {
          col,
          row,
          creditValue,
          lavaFieldCount: info.lavaFieldCount,
          label: `${String.fromCharCode(65 + col)}${row + 1}`,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    if (drilled.length === 0) return result;

    const maxCredit = Math.max(...drilled.map((d) => d.creditValue));
    const richThreshold = Math.max(900, maxCredit * 0.65);

    rawParcels.forEach((rp, idx) => {
      if (rp.alreadyDrilled) return;
      const col = rp.mapPosition?.col ?? idx % gridCols;
      const row = rp.mapPosition?.row ?? Math.floor(idx / gridCols);
      let best: { creditValue: number; lavaFieldCount: number; neighborLabel: string } | undefined;
      for (const d of drilled) {
        if (d.creditValue < richThreshold) continue;
        if (Math.abs(col - d.col) <= 1 && Math.abs(row - d.row) <= 1) {
          if (!best || d.creditValue > best.creditValue) {
            best = {
              creditValue: d.creditValue,
              lavaFieldCount: d.lavaFieldCount,
              neighborLabel: d.label,
            };
          }
        }
      }
      if (best) {
        result[rp.id] = best;
      }
    });
    return result;
  }, [rawParcels, gridCols]);

  // Enforce single active bid at a time: lock bidding on other parcels while player leads an open parcel
  const playerLeadingOtherParcelId = useMemo(() => {
    if (!auctions) return null;
    for (const [parcelId, auc] of Object.entries(auctions)) {
      if (
        auc &&
        auc.status === 'open' &&
        auc.highBidder === 'player' &&
        parcelId !== selectedParcel.id
      ) {
        return parcelId;
      }
    }
    return null;
  }, [auctions, selectedParcel.id]);

  const playerLeadingOtherParcelNumber = useMemo(() => {
    if (!playerLeadingOtherParcelId) return null;
    const idx = parcels.findIndex((p) => p.id === playerLeadingOtherParcelId);
    return idx >= 0 ? idx + 1 : null;
  }, [playerLeadingOtherParcelId, parcels]);

  const playerLockedByActiveBid = Boolean(playerLeadingOtherParcelId);

  // Disable bidding on other parcels once the player secures 1 parcel, leads another open bid, or if already drilled
  const canPlayerBidOnSelected =
    isOpen && !playerWon && !isSelectedDrilled && !playerLockedByActiveBid;

  const [bidBump, setBidBump] = useState<number>(0);
  useEffect(() => {
    setBidBump(0);
  }, [selectedParcel.id, baseNextBid]);

  const userBidAmount = baseNextBid + bidBump;

  const triggerBid = (amount: number) => {
    if (!canPlayerBidOnSelected) return;
    onBid(selectedParcel, amount);
    onPlaceBid?.(selectedParcel.id, amount);
  };

  const triggerWithdraw = () => {
    onWithdraw(selectedParcel);
    onWithdrawBid?.(selectedParcel.id);
  };

  const heading = playerWon
    ? isDe
      ? 'Sektor gesichert'
      : 'Parcel secured'
    : auctionEnded
      ? isDe
        ? 'Auktion beendet'
        : 'Auction ended'
      : headingMode === 'board'
        ? isDe
          ? 'Live-Sektorauktion'
          : 'Live parcel auction'
        : isDe
          ? 'Landauktion (24 Sektoren)'
          : 'Land Auction (24 Sectors)';

  const selectedAdjacentRich = selectedParcel.id
    ? adjacentRichByParcelId[selectedParcel.id]
    : undefined;

  return (
    <section
      className="tf-screen tf-auction-screen"
      aria-labelledby="auction-heading"
    >
      {/* Top Compact Auction Header */}
      <header className="tf-auction-header">
        <div className="tf-auction-header-left">
          <span className="tf-auction-icon" aria-hidden="true">
            🔨
          </span>
          <div className="tf-auction-title-wrap">
            {headingMode === 'board' ? (
              <h2 id="auction-heading">{heading}</h2>
            ) : (
              <h1 id="auction-heading">{heading}</h1>
            )}
            <span>
              {isDe
                ? '1 Sektor pro Firma · 4 Betreiber erhalten Land · Gebohrte Felder zeigen Lavafelder & Vorrunden-Kredite.'
                : '1 Parcel per Company · All 4 Operators Get Land · Public clues only — hidden heat stays unknown.'}
            </span>
          </div>
        </div>

        <div className="tf-auction-header-right">
          <span
            className="tf-auction-rule-pill"
            title={
              isDe
                ? 'Jeder Betreiber sichert pro Runde genau 1 Sektor'
                : 'Each operator secures exactly 1 parcel per round'
            }
          >
            {isDe ? '1 Sektor / Firma · 4 Betreiber' : '1 Parcel / Co · 4 Operators'}
          </span>
          {extensionCount > 0 && (
            <span className="tf-snipe-pill" title="Anti-sniping extension triggered">
              +{extensionCount * 5}s Ext
            </span>
          )}
          <div className="tf-pill tf-pill--timer" aria-label="Auction timer">
            <span aria-hidden="true">⏱</span>
            <strong>{formatTimer(timeRemaining)}</strong>
          </div>
          <div className="tf-pill tf-pill--cash" aria-label="Available capital">
            <span aria-hidden="true">⭐</span>
            <strong>{money(budget)}</strong>
            {committedCash > 0 && (
              <small title={isDe ? 'In aktiven Geboten gebunden' : 'Committed in active bids'}>
                ({money(committedCash)} {isDe ? 'geb.' : 'held'})
              </small>
            )}
          </div>
        </div>
      </header>

      {/* Main 2-Column Area: 6x4 Spatial Planet Sector Map + Right/Bottom Bidding Dock */}
      <div className="tf-auction-main-layout">
        <div
          className="tf-parcels-grid-2x3 tf-parcels-map-6x4"
          role="region"
          aria-label={isDe ? 'Verfügbare Landfelder' : 'Available land parcels'}
        >
          {parcels.slice(0, 24).map((parcel, index) => {
            const parcelAuction = auctions?.[parcel.id];
            const rawParcel = rawParcels?.find((r) => r.id === parcel.id);
            const parcelNumber = index + 1;
            const col = rawParcel?.mapPosition?.col ?? index % gridCols;
            const row = rawParcel?.mapPosition?.row ?? Math.floor(index / gridCols);
            const coordCode = `${String.fromCharCode(65 + col)}${row + 1}`;
            const isDrilled = Boolean(rawParcel?.alreadyDrilled && rawParcel.previousRoundInfo);
            const prevInfo = rawParcel?.previousRoundInfo;
            const adjacentRich = adjacentRichByParcelId[parcel.id];
            const isSelected = parcel.id === selectedParcel.id;
            const pCurrentBid = parcelAuction?.currentBid ?? parcel.currentBid;
            const pLeader = parcelAuction?.highBidder ?? parcel.bidder;
            const pOpen = !isDrilled && (parcelAuction ? parcelAuction.status === 'open' : isOpen);
            const pWinner = parcelAuction?.winnerId ?? (pOpen ? null : pLeader);
            const leaderName = formatBidderName(pWinner ?? pLeader, displayRivals);
            const isPlayerLead = (pWinner ?? pLeader) === 'player' || (pWinner ?? pLeader) === 'You';
            const isLockedForPlayer = pOpen && playerWon;

            // Strictly public clues — never leak hidden reservoir temp/depth/heat
            const surfaceTemp = rawParcel
              ? `${Math.round(rawParcel.publicClues.surfaceTemperature)}°C`
              : parcel.clue;
            const fissures = rawParcel
              ? `${rawParcel.publicClues.visibleFissures} fissures`
              : parcel.terrain.split('·')[0]?.trim() ?? parcel.terrain;
            const marketDist = rawParcel
              ? `${Math.round(rawParcel.publicClues.marketDistance)} km`
              : parcel.marketDistance;

            const artIndex =
              rawParcel?.biome === 'volcanic'
                ? 1
                : rawParcel?.biome === 'ice'
                  ? 2
                  : rawParcel?.biome === 'forest'
                    ? 3
                    : rawParcel?.biome === 'crystal'
                      ? 4
                      : rawParcel?.biome === 'desert'
                        ? 5
                        : rawParcel?.biome === 'basalt'
                          ? 6
                          : parcelNumber;

            return (
              <article
                key={parcel.id}
                className={`tf-isometric-parcel-card is-parcel-${parcelNumber} ${
                  isSelected ? 'is-selected' : ''
                } ${!pOpen && isPlayerLead ? 'is-won' : ''} ${
                  !pOpen ? 'is-closed' : ''
                } ${isDrilled ? 'is-drilled' : ''} ${
                  adjacentRich && !isDrilled ? 'is-near-rich' : ''
                } ${isLockedForPlayer ? 'is-bid-locked' : ''}`}
                onClick={() => onSelectParcel(parcel)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectParcel(parcel);
                  }
                }}
                tabIndex={0}
                role="button"
                aria-pressed={isSelected}
                aria-label={`Parcel #${parcelNumber} (${coordCode}): ${parcel.name}`}
              >
                <div className="tf-parcel-card-top">
                  <span className="tf-parcel-num-badge">
                    #{parcelNumber} · {coordCode}
                  </span>
                  <span
                    className={`tf-parcel-status-tag ${
                      isDrilled
                        ? 'is-drilled'
                        : !pOpen
                          ? isPlayerLead
                            ? 'is-player'
                            : 'is-ended'
                          : isPlayerLead
                            ? 'is-player'
                            : leaderName !== 'None'
                              ? 'is-rival'
                              : adjacentRich
                                ? 'is-hotspot'
                                : ''
                    }`}
                  >
                    {isDrilled && prevInfo
                      ? isDe
                        ? `GEBOHRT R${prevInfo.roundDrilled}`
                        : `DRILLED R${prevInfo.roundDrilled}`
                      : !pOpen
                        ? isPlayerLead
                          ? isDe
                            ? 'GESICHERT'
                            : 'SECURED · YOU'
                          : pWinner
                            ? leaderName
                            : isDe
                              ? 'FREI'
                              : 'UNCLAIMED'
                        : isPlayerLead
                          ? isDe
                            ? 'FÜHREND'
                            : 'LEADING'
                          : leaderName !== 'None'
                            ? leaderName
                            : adjacentRich
                              ? `★ ${compactMoney(adjacentRich.creditValue)}`
                              : isDe
                                ? 'FREI'
                                : 'OPEN'}
                  </span>
                </div>

                {/* Isometric Biome Artwork */}
                <div className="tf-parcel-isometric-art" aria-hidden="true">
                  <svg
                    viewBox="0 0 200 120"
                    className="tf-isometric-svg"
                    preserveAspectRatio="xMidYMid meet"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <polygon points="100,16 184,58 100,100 16,58" className="tf-iso-tile-base" />
                    <polygon points="16,58 100,100 100,112 16,70" className="tf-iso-extrude-left" />
                    <polygon points="100,100 184,58 184,70 100,112" className="tf-iso-extrude-right" />

                    {artIndex === 1 && (
                      <g className="tf-art-volcanic">
                        <polygon points="75,62 100,28 125,62" fill="#9a3412" />
                        <ellipse cx="100" cy="30" rx="10" ry="5" fill="#f97316" />
                        <ellipse cx="100" cy="30" rx="5" ry="2.5" fill="#fef08a" />
                        <path d="M 100 28 Q 92 15 98 7" stroke="#fdba74" strokeWidth="2.5" fill="none" strokeLinecap="round" />
                      </g>
                    )}

                    {artIndex === 2 && (
                      <g className="tf-art-ice">
                        <polygon points="65,62 80,26 95,62" fill="#7dd3fc" />
                        <polygon points="85,62 105,18 125,62" fill="#e0f2fe" />
                        <polygon points="115,62 130,32 145,62" fill="#38bdf8" />
                        <line x1="105" y1="18" x2="105" y2="62" stroke="#ffffff" strokeWidth="1.5" />
                      </g>
                    )}

                    {artIndex === 3 && (
                      <g className="tf-art-forest">
                        <ellipse cx="78" cy="60" rx="28" ry="15" fill="#16a34a" />
                        <ellipse cx="122" cy="60" rx="30" ry="16" fill="#15803d" />
                        <polygon points="72,50 78,34 84,50" fill="#4ade80" />
                        <polygon points="118,48 124,30 130,48" fill="#22c55e" />
                        <polygon points="98,56 103,40 108,56" fill="#34d399" />
                      </g>
                    )}

                    {artIndex === 4 && (
                      <g className="tf-art-crystal">
                        <polygon points="80,66 90,26 100,66" fill="#818cf8" />
                        <polygon points="95,66 110,16 122,66" fill="#a855f7" />
                        <polygon points="115,66 125,34 135,66" fill="#6366f1" />
                        <line x1="110" y1="16" x2="108" y2="66" stroke="#f3e8ff" strokeWidth="1.5" />
                      </g>
                    )}

                    {artIndex === 5 && (
                      <g className="tf-art-desert">
                        <path d="M 42 66 Q 82 46 122 66 Q 158 50 168 66" fill="#f59e0b" opacity="0.65" />
                        <path d="M 84 66 C 84 34, 120 34, 120 66" stroke="#d97706" strokeWidth="8" fill="none" strokeLinecap="round" />
                      </g>
                    )}

                    {artIndex === 6 && (
                      <g className="tf-art-basalt">
                        <rect x="75" y="40" width="14" height="24" fill="#334155" />
                        <rect x="92" y="30" width="16" height="34" fill="#475569" />
                        <rect x="110" y="42" width="14" height="22" fill="#1e293b" />
                        <path d="M 60 66 L 82 60 L 106 67 L 140 60" stroke="#f97316" strokeWidth="3" fill="none" />
                      </g>
                    )}
                  </svg>
                </div>

                {/* Public Clues / Post-Round Intelligence + Live Bid */}
                <div className="tf-parcel-info">
                  <h3 className="tf-parcel-card-title">{parcel.name}</h3>
                  {isDrilled && prevInfo ? (
                    <div className="tf-parcel-drilled-summary">
                      <span>🔥 {prevInfo.lavaFieldCount} {isDe ? 'Felder' : 'fields'}</span>
                      <strong>
                        {compactMoney(prevInfo.earnedCredits ?? prevInfo.potentialCredits)}
                      </strong>
                    </div>
                  ) : (
                    <>
                      <div className="tf-parcel-clues">
                        <span>🌋 {fissures}</span>
                        <span>📍 {marketDist}</span>
                        {rawParcel && <span>☀ {surfaceTemp}</span>}
                      </div>
                      <div className="tf-parcel-bid-row">
                        <strong>{money(pCurrentBid ?? 0)}</strong>
                        <span className="tf-parcel-bid-leader">
                          {leaderName === 'None'
                            ? isDe
                              ? 'Frei'
                              : 'No bids'
                            : `${isDe ? 'von' : 'by'} ${leaderName}`}
                        </span>
                      </div>
                    </>
                  )}
                </div>
              </article>
            );
          })}
        </div>

        {/* Right / Bottom Bidding Control Dock */}
        <aside className="tf-bidding-panel" aria-label={isDe ? 'Gebotssteuerung' : 'Bidding controls'}>
          <div className="tf-bid-panel-header">
            <span className="tf-kicker">
              {isDe ? 'Sektor' : 'Parcel'} #{selectedParcel.id?.split('-').pop() ?? '1'}
            </span>
            <h3 className="tf-bidding-target-title">{selectedParcel.name}</h3>
            <p className="tf-bidding-target-desc">{selectedParcel.terrain}</p>
            {selectedRawParcel?.previousRoundInfo && (
              <div className="tf-dock-history-note">
                <strong>
                  {isDe
                    ? `Vorrunde R${selectedRawParcel.previousRoundInfo.roundDrilled}: `
                    : `Previous R${selectedRawParcel.previousRoundInfo.roundDrilled}: `}
                  🔥 {selectedRawParcel.previousRoundInfo.lavaFieldCount}{' '}
                  {isDe ? 'Lavafelder' : 'lava fields'}
                </strong>
                <span>
                  {isDe ? 'Potenzial / Ertrag: ' : 'Credits: '}
                  {money(
                    selectedRawParcel.previousRoundInfo.earnedCredits ??
                      selectedRawParcel.previousRoundInfo.potentialCredits,
                  )}
                </span>
              </div>
            )}
            {!selectedRawParcel?.alreadyDrilled && selectedAdjacentRich && (
              <div className="tf-dock-hotspot-note">
                ★{' '}
                {isDe
                  ? `Nachbar von Sektor ${selectedAdjacentRich.neighborLabel} (${money(selectedAdjacentRich.creditValue)} · ${selectedAdjacentRich.lavaFieldCount} Felder)`
                  : `Borders sector ${selectedAdjacentRich.neighborLabel} (${money(selectedAdjacentRich.creditValue)} · ${selectedAdjacentRich.lavaFieldCount} fields)`}
              </div>
            )}
          </div>

          {/* All 4 Operators Strip (You + 3 Rival Companies) with Secured Parcel Badges */}
          <div className="tf-rivals-strip" aria-label="All 4 operators and secured parcels">
            <div
              className={`tf-rival-chip tf-rival-chip--player ${
                activeHighBidder === 'player' ? 'is-leading' : ''
              } ${playerSecured ? 'is-secured' : ''}`}
              style={{ '--rival-color': '#22c55e' } as React.CSSProperties}
              title={isDe ? 'Deine Firma (max. 1 Sektor)' : 'Your company (1 parcel max)'}
            >
              <div className="tf-rival-chip-top">
                <AlienAvatar
                  characterId={playerProfile.id}
                  size={24}
                  mood={
                    playerWon
                      ? 'happy'
                      : activeHighBidder === 'player'
                        ? 'competitive'
                        : 'idle'
                  }
                  accentColor="#22c55e"
                />
                <span className="tf-rival-name">{isDe ? 'Du' : 'You'}</span>
              </div>
              <div className="tf-rival-meta">
                {playerSecured ? (
                  <span className="tf-operator-parcel-badge is-player">
                    #{playerSecured.parcelNumber} {isDe ? 'Gew.' : 'Won'}
                  </span>
                ) : (
                  <span>
                    {activeHighBidder === 'player'
                      ? isDe
                        ? 'Führt'
                        : 'Lead'
                      : isDe
                        ? 'Bietet'
                        : 'Bidding'}
                  </span>
                )}
                <strong>{money(budget)}</strong>
              </div>
            </div>

            {displayRivals.slice(0, 3).map((rival) => {
              const rivalSecured = securedByCompany[rival.id];
              const isLeading = activeHighBidder === rival.id;
              const isDropped =
                !rivalSecured &&
                (selectedAuction?.withdrawnBidders?.includes(rival.id) ?? false);
              const rivalBudget =
                selectedAuction?.rivalBudgets?.[
                  displayRivals.findIndex((r) => r.id === rival.id)
                ] ?? rival.budget;
              const rivalProfile = COMMANDER_PROFILES.find(
                (p) => p.corporation === rival.name,
              );
              const rivalAvatarId = rivalProfile?.id ?? rival.id;

              return (
                <div
                  key={rival.id}
                  className={`tf-rival-chip ${isLeading ? 'is-leading' : ''} ${
                    isDropped ? 'is-dropped' : ''
                  } ${rivalSecured ? 'is-secured' : ''}`}
                  style={{ '--rival-color': rival.color } as React.CSSProperties}
                  title={`${rival.name} (${rival.personality})`}
                >
                  <div className="tf-rival-chip-top">
                    <AlienAvatar
                      characterId={rivalAvatarId}
                      size={22}
                      mood={
                        rivalSecured
                          ? 'happy'
                          : isLeading
                            ? 'competitive'
                            : isDropped
                              ? 'sad'
                              : 'idle'
                      }
                      accentColor={rival.color}
                    />
                    <span className="tf-rival-name">
                      {rival.name.split(' ')[0]}
                    </span>
                  </div>
                  <div className="tf-rival-meta">
                    {rivalSecured ? (
                      <span className="tf-operator-parcel-badge">
                        #{rivalSecured.parcelNumber} {isDe ? 'Gew.' : 'Won'}
                      </span>
                    ) : (
                      <span>
                        {isLeading
                          ? isDe
                            ? 'Führt'
                            : 'Lead'
                          : isDropped
                            ? isDe
                              ? 'Raus'
                              : 'Out'
                            : isDe
                              ? 'Bereit'
                              : 'Ready'}
                      </span>
                    )}
                    <strong>{money(rivalBudget)}</strong>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Current Bid + Stepped Your Bid */}
          <div className="tf-bid-display-cards">
            <div className="tf-bid-display-box">
              <span className="tf-bid-box-label">
                {isDe ? 'Aktuelles Gebot' : 'Current Bid'}
              </span>
              <div className="tf-bid-box-val">
                <span>⭐</span>
                <strong>{money(currentBid)}</strong>
              </div>
              <small className="tf-bid-box-sub">
                {isDe ? 'Führend: ' : 'Leader: '}
                <b>
                  {formatBidderName(activeHighBidder, displayRivals) === 'None'
                    ? isDe
                      ? 'Keine'
                      : 'None'
                    : formatBidderName(activeHighBidder, displayRivals) === 'You' && isDe
                      ? 'Du'
                      : formatBidderName(activeHighBidder, displayRivals)}
                </b>
              </small>
            </div>

            <div className="tf-bid-display-box">
              <span className="tf-bid-box-label">
                {isDe ? 'Dein Gebot' : 'Your Bid'}
              </span>
              <div className="tf-stepper-control">
                <span className="tf-stepper-number">{money(userBidAmount)}</span>
                <div className="tf-stepper-buttons">
                  <button
                    type="button"
                    className="tf-btn-step"
                    onClick={() => setBidBump((prev) => prev + 25)}
                    disabled={!canPlayerBidOnSelected}
                    aria-label={isDe ? 'Gebot erhöhen' : 'Increase bid increment'}
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    className="tf-btn-step"
                    onClick={() => setBidBump((prev) => Math.max(0, prev - 25))}
                    disabled={!canPlayerBidOnSelected || bidBump <= 0}
                    aria-label={isDe ? 'Gebot verringern' : 'Decrease bid increment'}
                  >
                    ▼
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Quick Increment Chips */}
          <div className="tf-bid-increment-chips">
            {[10, 25, 50, 100].map((inc) => (
              <button
                key={inc}
                type="button"
                className="tf-inc-chip"
                disabled={!canPlayerBidOnSelected || baseNextBid + inc > budget}
                onClick={() => setBidBump((prev) => prev + inc)}
              >
                +€{inc}
              </button>
            ))}
          </div>

          {/* Bid / Withdraw / Proceed Actions */}
          <div className="tf-bid-actions-stack">
            <div className="tf-bid-btn-row">
              <button
                type="button"
                className="tf-btn-place-bid"
                onClick={() => triggerBid(baseNextBid)}
                disabled={!canPlayerBidOnSelected || baseNextBid > budget}
              >
                {isDe ? 'Bieten ' : 'Bid '}
                {money(baseNextBid)}
              </button>

              <button
                type="button"
                className="tf-btn-quick-bid"
                onClick={() => triggerBid(userBidAmount)}
                disabled={!canPlayerBidOnSelected || userBidAmount > budget}
              >
                {isDe ? `Gebot (${money(userBidAmount)})` : `Place Bid (${money(userBidAmount)})`}
              </button>
            </div>

            {isOpen && !playerWon && !isSelectedDrilled && (
              <button
                type="button"
                className="tf-btn-withdraw-quiet"
                onClick={triggerWithdraw}
              >
                {isDe ? 'Zurückziehen' : 'Withdraw'}
              </button>
            )}

            {playerWon && (onProceedToOperations || onProceedToSurvey) && (
              <button
                type="button"
                className="tf-btn-proceed-survey"
                onClick={onProceedToOperations ?? onProceedToSurvey}
              >
                {allOperatorsSecured
                  ? isDe
                    ? 'Alle Betreiber haben Land — Bohrbetrieb starten ▶'
                    : 'All Operators Secured Land — Start Live Ops ▶'
                  : isDe
                    ? 'Sektor gesichert — Bohrbetrieb starten ▶'
                    : 'Parcel Secured — Start Live Ops ▶'}
              </button>
            )}
          </div>

          {/* Winner / Rival Status Feedback */}
          <div
            className={`tf-auction-status-box ${
              playerWon ? 'is-won' : auctionEnded ? 'is-lost' : ''
            }`}
          >
            <span className="tf-status-dot" />
            <span>
              {isSelectedDrilled && !playerWon
                ? isDe
                  ? 'Dieses Feld wurde bereits in einer Vorrunde gebohrt. Wähle ein angrenzendes freies Feld!'
                  : 'This sector was already drilled in an earlier round. Pick a neighboring open sector!'
                : playerWon
                  ? isDe
                    ? `Du hast Sektor #${playerSecured?.parcelNumber ?? 1} (${playerSecured?.parcelName ?? selectedParcel.name}) gesichert! 1-Sektor-Limit erreicht.`
                    : `You secured Parcel #${playerSecured?.parcelNumber ?? 1} (${playerSecured?.parcelName ?? selectedParcel.name})! 1-parcel limit reached — bidding on other parcels is locked.`
                  : playerLockedByActiveBid
                    ? isDe
                      ? `Aktives Gebot auf Sektor #${playerLeadingOtherParcelNumber ?? '?'} — erst überboten werden oder zurückziehen`
                      : `Active bid on Parcel #${playerLeadingOtherParcelNumber ?? '?'} — wait to be outbid or withdraw before bidding elsewhere`
                    : auctionEnded
                    ? isDe
                      ? `Konkurrenz hat diesen Sektor gewonnen (${formatBidderName(activeHighBidder, displayRivals)}). Wähle ein anderes freies Feld.`
                      : `The rivals won this parcel (${formatBidderName(activeHighBidder, displayRivals)}). Select another card to bid.`
                    : timeRemaining <= 5
                      ? isDe
                        ? 'Auktion endet gleich! Späte Gebote verlängern um +5s.'
                        : 'Closing soon! Late bids extend timer by +5s.'
                      : activeHighBidder === 'player'
                        ? isDe
                          ? 'Du bist Höchstbietender! Beobachte die Karte.'
                          : 'You hold the high bid! Watch rival counters.'
                        : isDe
                          ? 'Konkurrenten prüfen einige Top-Sektoren — viele andere Felder sind günstig zu haben.'
                          : 'Rivals focus on select hotspots — explore all 24 sectors for bargains.'}
            </span>
          </div>
        </aside>
      </div>

      {/* Slim Bottom Banner */}
      <footer className="tf-bottom-trophy-banner">
        <span>
          🏆{' '}
          {isDe ? (
            <>
              <strong>Höchstgebot gewinnt den Sektor!</strong> · 1 Sektor pro Firma · 24 vernetzte Hitzefelder
            </>
          ) : (
            <>
              <strong>Highest Bidder Gets the Parcel!</strong> · 1 parcel per company · 24 connected map sectors
            </>
          )}
        </span>
        <span>
          {isDe
            ? 'Alle 4 Firmen sichern Land · +5s Schutz gegen Last-Second-Gebote'
            : 'All 4 operators secure land · late bids +5s anti-snipe'}
        </span>
      </footer>
    </section>
  );
}
