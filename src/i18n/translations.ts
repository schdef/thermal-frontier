export type Language = 'de' | 'en';

export const LANGUAGE_STORAGE_KEY = 'thermal-frontier-lang';

export function detectInitialLanguage(): Language {
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage?.getItem(LANGUAGE_STORAGE_KEY);
      if (saved === 'de' || saved === 'en') {
        return saved;
      }
    } catch {
      // Ignore storage access failures in restricted environments.
    }
    const navLang =
      typeof navigator !== 'undefined' ? navigator.language?.toLowerCase() ?? '' : '';
    if (navLang.startsWith('de')) {
      return 'de';
    }
  }
  return 'en';
}

export function formatEuro(amount: number, lang: Language = 'en'): string {
  const rounded = Math.round(amount);
  const locale = lang === 'de' ? 'de-DE' : 'en-US';
  const formatted = Math.abs(rounded).toLocaleString(locale);
  return rounded < 0 ? `−€${formatted}` : `€${formatted}`;
}

export function formatSignedEuro(amount: number, lang: Language = 'en'): string {
  const rounded = Math.round(amount);
  const locale = lang === 'de' ? 'de-DE' : 'en-US';
  const formatted = Math.abs(rounded).toLocaleString(locale);
  if (rounded > 0) return `+€${formatted}`;
  if (rounded < 0) return `−€${formatted}`;
  return '€0';
}

export function formatCompactEuro(amount: number, lang: Language = 'en'): string {
  const rounded = Math.round(amount);
  if (Math.abs(rounded) >= 1000) {
    const k = (Math.abs(rounded) / 1000).toFixed(1).replace(/\.0$/, '');
    const formatted = lang === 'de' ? k.replace('.', ',') : k;
    return rounded < 0 ? `−€${formatted}k` : `€${formatted}k`;
  }
  return formatEuro(rounded, lang);
}

const BIOME_NAMES_DE: Record<string, string> = {
  'Basalt Plains': 'Basaltebene',
  'Cinder Dunes': 'Aschedünen',
  'Sulfur Flats': 'Schwefelflachland',
  'Obsidian Ridge': 'Obsidiankamm',
  'Magma Rift': 'Magmagraben',
  'Ash Caldera': 'Aschekaldera',
};

export function localizeBiome(biome: string, lang: Language): string {
  if (lang === 'de') {
    return BIOME_NAMES_DE[biome] ?? biome;
  }
  return biome;
}

export interface TranslationDictionary {
  common: {
    credits: string;
    round: string;
    menu: string;
    closeMenu: string;
    language: string;
    german: string;
    english: string;
    back: string;
    cancel: string;
    player: string;
    lavaFields: string;
  };
  phases: {
    planet: string;
    auction: string;
    liveOps: string;
    report: string;
    hub: string;
  };
  nextAction: {
    planet: string;
    auctionOpen: string;
    auctionDone: string;
    liveOps: string;
    report: string;
    hub: string;
  };
  resourceBar: {
    stats: string;
    cash: string;
    roundLabel: string;
    actions: string;
    switchPlanet: string;
    resetCampaign: string;
    resetHint: string;
  };
  planetSelect: {
    kicker: string;
    title: string;
    subtitle: string;
    availableCash: string;
    activeCampaign: string;
    continueRound: string;
    startNewRound: string;
    resetCampaign: string;
    lavaRichness: string;
    startingBudget: string;
    roundLength: string;
    selectPlanet: string;
    selected: string;
    secondsShort: string;
  };
  auction: {
    title: string;
    subtitle: string;
    availableFieldsAria: string;
    timeRemaining: string;
    availableCash: string;
    yourReserve: string;
    securedParcel: string;
    noneYet: string;
    biddingOpen: string;
    biddingPaused: string;
    allSecuredBanner: string;
    allSecuredDesc: string;
    proceedToOps: string;
    retryAuction: string;
    stepBidLabel: string;
    customBid: string;
    placeBid: string;
    withdrawBid: string;
    leading: string;
    outbid: string;
    noBids: string;
    ended: string;
    wonBy: string;
    unsold: string;
    alreadyDrilled: string;
    alreadyDrilledBadge: string;
    nearRichField: string;
    thermalBeltRich: string;
    thermalBeltModerate: string;
    thermalBeltCool: string;
    inspectField: string;
    sectorCode: string;
    openingBid: string;
    currentBid: string;
    nextMinBid: string;
    topBidder: string;
    size: string;
    depth: string;
    beltSignal: string;
    previousDrilling: string;
    previousRound: string;
    discoveredFields: string;
    creditPotential: string;
    earnedByPlayer: string;
    drilledByPlayer: string;
    drilledByRival: string;
    rivalOperators: string;
    budgetLeft: string;
    secured: string;
    active: string;
    legendDrilled: string;
    legendHotspot: string;
    legendLeading: string;
    legendLeadingYou: string;
    cannotAfford: string;
    alreadyWonAnother: string;
  };
  liveOps: {
    modeSelect: string;
    modeScan: string;
    modeDrill: string;
    modeRelocateRig: string;
    scanCarsLabel: string;
    buyScanCar: string;
    deployScan: string;
    relocateRig: string;
    relocateCostHint: string;
    stopDrill: string;
    retractPipe: string;
    fleetTransporters: string;
    buyTransporter: string;
    sellAllStorage: string;
    completeShift: string;
    activeHoles: string;
    depotLabel: string;
    exchangeLabel: string;
    storageLabel: string;
    creditsLabel: string;
    spillPenaltyLabel: string;
    diamondBonusLabel: string;
    marketPriceLabel: string;
    surfaceModeHint: string;
    undergroundTitle: string;
    depthLabel: string;
    tempLabel: string;
    pressureLabel: string;
    shiftTimeLeft: string;
    routeSplitLabel: string;
    routeHoleDepot: string;
    routeHoleExchange: string;
    routeDepotExchange: string;
    overflowWarning: string;
  };
  report: {
    kicker: string;
    title: string;
    subtitle: string;
    roundSummary: string;
    netResult: string;
    grossRevenue: string;
    operatingCosts: string;
    endingCash: string;
    reservoirDepletion: string;
    lavaExtracted: string;
    lavaFieldsCount: string;
    potentialCredits: string;
    ledgerTitle: string;
    noTransactions: string;
    nextRoundButton: string;
    newCampaignButton: string;
    switchPlanetButton: string;
    roundHistoryTitle: string;
    roundCol: string;
    parcelCol: string;
    profitCol: string;
    cashCol: string;
  };
}

const EN_TRANSLATIONS: TranslationDictionary = {
  common: {
    credits: 'Credits',
    round: 'Round',
    menu: 'Menu',
    closeMenu: 'Close menu',
    language: 'Language',
    german: 'DE',
    english: 'EN',
    back: 'Back',
    cancel: 'Cancel',
    player: 'You',
    lavaFields: 'Lava fields',
  },
  phases: {
    planet: 'Planet',
    auction: 'Auction',
    liveOps: 'Live Ops',
    report: 'Report',
    hub: 'Station',
  },
  nextAction: {
    planet: 'Select a commander & planet to start.',
    auctionOpen: 'Inspect the 24-sector map and win a parcel in the auction.',
    auctionDone: 'Land secured — enter live drilling & extraction operations.',
    liveOps: 'Scan for reservoirs, drill pipes, and haul lava to market.',
    report: 'Review round earnings and dock at the Orbital Station Hub.',
    hub: 'Install Xenotech R&D, unlock new worlds, or launch the next auction.',
  },
  resourceBar: {
    stats: 'Status',
    cash: 'Cash',
    roundLabel: 'Round',
    actions: 'Campaign',
    switchPlanet: 'Change Planet',
    resetCampaign: 'Reset Campaign',
    resetHint: 'Starts a fresh campaign at €1,000',
  },
  planetSelect: {
    kicker: 'THERMAL FRONTIER',
    title: 'Choose Your Geothermal Frontier',
    subtitle: 'Survey thermal belts, outsmart rival rigs, and extract deep lava energy.',
    availableCash: 'Available Budget',
    activeCampaign: 'Active Campaign',
    continueRound: 'Continue Campaign',
    startNewRound: 'Start Frontier Auction',
    resetCampaign: 'Reset Campaign',
    lavaRichness: 'Geothermal Yield',
    startingBudget: 'Starting Capital',
    roundLength: 'Shift Duration',
    selectPlanet: 'Select Planet',
    selected: 'Selected',
    secondsShort: 's',
  },
  auction: {
    title: 'Sector Map & Land Auction',
    subtitle: '24 survey sectors across connected thermal belts. Bid calmly or pick an adjacent neighbor near high-yield drilled ground.',
    availableFieldsAria: 'Available land parcels',
    timeRemaining: 'Auction Timer',
    availableCash: 'Credits',
    yourReserve: 'Bid Power',
    securedParcel: 'Secured Sector',
    noneYet: 'None yet',
    biddingOpen: 'Auction Open',
    biddingPaused: 'Settled',
    allSecuredBanner: 'All Operators Secured Land',
    allSecuredDesc: 'All active operators have secured a sector. Continue directly to operations.',
    proceedToOps: 'Start Drilling Ops',
    retryAuction: 'Re-open Auction',
    stepBidLabel: 'Bid Step',
    customBid: 'Bid',
    placeBid: 'Place Bid',
    withdrawBid: 'Withdraw',
    leading: 'Leading',
    outbid: 'Outbid',
    noBids: 'Open',
    ended: 'Closed',
    wonBy: 'Won by',
    unsold: 'Unsold',
    alreadyDrilled: 'Drilled',
    alreadyDrilledBadge: 'Drilled',
    nearRichField: 'Near high-yield sector',
    thermalBeltRich: 'High Thermal Belt',
    thermalBeltModerate: 'Warm Margin',
    thermalBeltCool: 'Low-Heat Basin',
    inspectField: 'Sector Details',
    sectorCode: 'Sector',
    openingBid: 'Opening Bid',
    currentBid: 'Current Bid',
    nextMinBid: 'Min Next Bid',
    topBidder: 'Top Bidder',
    size: 'Footprint',
    depth: 'Max Depth',
    beltSignal: 'Belt Reading',
    previousDrilling: 'Previous Exploration Data',
    previousRound: 'Drilled in Round',
    discoveredFields: 'Lava Fields',
    creditPotential: 'Credit Potential',
    earnedByPlayer: 'Your Earned Credits',
    drilledByPlayer: 'You drilled this sector',
    drilledByRival: 'Drilled by rival company',
    rivalOperators: 'Rival Operators',
    budgetLeft: 'Budget',
    secured: 'Secured',
    active: 'Bidding',
    legendDrilled: 'Previously Drilled',
    legendHotspot: 'Adjacent to High Yield',
    legendLeading: 'Your Lead / Won',
    legendLeadingYou: 'Your Lead',
    cannotAfford: 'Insufficient credits for next bid',
    alreadyWonAnother: 'Already won another sector',
  },
  liveOps: {
    modeSelect: 'Inspect',
    modeScan: 'Deploy Scan Car',
    modeDrill: 'Drill Rig',
    modeRelocateRig: 'Move Rig (€250)',
    scanCarsLabel: 'Scan Cars',
    buyScanCar: 'Buy Scan Car',
    deployScan: 'Send Scan Car',
    relocateRig: 'Move Drill Point (€250)',
    relocateCostHint: 'Moving the fixed drill base costs €250.',
    stopDrill: 'Stop Drill',
    retractPipe: 'Pull Pipe',
    fleetTransporters: 'Transporters',
    buyTransporter: 'Buy Transporter',
    sellAllStorage: 'Sell Depot Lava',
    completeShift: 'End Shift & Report',
    activeHoles: 'Active Holes',
    depotLabel: 'Depot',
    exchangeLabel: 'Market',
    storageLabel: 'Stored Lava',
    creditsLabel: 'Credits',
    spillPenaltyLabel: 'Spill Penalty',
    diamondBonusLabel: 'Diamond Bonus',
    marketPriceLabel: 'Market Price',
    surfaceModeHint: 'Survey, drill holes, and organize lava transporters',
    undergroundTitle: 'Subsurface Telemetry',
    depthLabel: 'Depth',
    tempLabel: 'Temp',
    pressureLabel: 'Pressure',
    shiftTimeLeft: 'Shift Left',
    routeSplitLabel: 'Fleet Split',
    routeHoleDepot: 'Hole → Depot',
    routeHoleExchange: 'Hole → Market',
    routeDepotExchange: 'Depot → Market',
    overflowWarning: 'Hole unguarded — overflow penalty imminent!',
  },
  report: {
    kicker: 'SHIFT SETTLEMENT',
    title: 'Round Report',
    subtitle: 'Financial summary and subsurface reservoir evaluation for this sector.',
    roundSummary: 'Sector Summary',
    netResult: 'Net Profit / Loss',
    grossRevenue: 'Gross Revenue',
    operatingCosts: 'Expenses & Penalties',
    endingCash: 'Ending Credits',
    reservoirDepletion: 'Reservoir Extraction',
    lavaExtracted: 'Extracted Lava',
    lavaFieldsCount: 'Lava Fields Discovered',
    potentialCredits: 'Sector Credit Value',
    ledgerTitle: 'Transaction Ledger',
    noTransactions: 'No transactions recorded this round.',
    nextRoundButton: 'Next Round Auction',
    newCampaignButton: 'New Game',
    switchPlanetButton: 'Select Planet',
    roundHistoryTitle: 'Campaign History',
    roundCol: 'Round',
    parcelCol: 'Sector',
    profitCol: 'Net',
    cashCol: 'Balance',
  },
};

const DE_TRANSLATIONS: TranslationDictionary = {
  common: {
    credits: 'Guthaben',
    round: 'Runde',
    menu: 'Menü',
    closeMenu: 'Menü schließen',
    language: 'Sprache',
    german: 'DE',
    english: 'EN',
    back: 'Zurück',
    cancel: 'Abbrechen',
    player: 'Du',
    lavaFields: 'Lavafelder',
  },
  phases: {
    planet: 'Planet',
    auction: 'Auktion',
    liveOps: 'Betrieb',
    report: 'Bericht',
    hub: 'Station',
  },
  nextAction: {
    planet: 'Wähle Commander & Planet, um zu starten.',
    auctionOpen: 'Prüfe die 24-Felder-Karte und ersteigere ein Landfeld.',
    auctionDone: 'Land gesichert — starte jetzt Bohrung und Förderung.',
    liveOps: 'Scanne nach Reservoirs, bohre Leitungen und liefere Lava zum Markt.',
    report: 'Prüfe dein Ergebnis und fliege weiter zur Orbitalstation.',
    hub: 'Erforsche Xenotech-Upgrades, öffne neue Planeten oder starte die nächste Auktion.',
  },
  resourceBar: {
    stats: 'Status',
    cash: 'Guthaben',
    roundLabel: 'Runde',
    actions: 'Kampagne',
    switchPlanet: 'Planet wechseln',
    resetCampaign: 'Kampagne zurücksetzen',
    resetHint: 'Startet eine neue Kampagne mit €1.000',
  },
  planetSelect: {
    kicker: 'THERMAL FRONTIER',
    title: 'Wähle deinen Geothermie-Planeten',
    subtitle: 'Erkunde zusammenhängende Hitzegürtel, überliste Konkurrenten und fördere tiefe Lava-Energie.',
    availableCash: 'Verfügbares Guthaben',
    activeCampaign: 'Aktive Kampagne',
    continueRound: 'Kampagne fortsetzen',
    startNewRound: 'Auktion starten',
    resetCampaign: 'Kampagne zurücksetzen',
    lavaRichness: 'Lava-Vorkommen',
    startingBudget: 'Startkapital',
    roundLength: 'Schichtdauer',
    selectPlanet: 'Planet wählen',
    selected: 'Ausgewählt',
    secondsShort: 's',
  },
  auction: {
    title: 'Sektorkarte & Landauktion',
    subtitle: '24 Felder in zusammenhängenden Hitzegürteln. Biete entspannt oder wähle freie Felder neben ertragreichen Nachbarn.',
    availableFieldsAria: 'Verfügbare Landfelder',
    timeRemaining: 'Auktionszeit',
    availableCash: 'Guthaben',
    yourReserve: 'Bietrahmen',
    securedParcel: 'Gesichertes Feld',
    noneYet: 'Noch keines',
    biddingOpen: 'Auktion läuft',
    biddingPaused: 'Abgeschlossen',
    allSecuredBanner: 'Alle Betreiber haben Land gesichert',
    allSecuredDesc: 'Alle aktiven Firmen besitzen nun ein Feld. Starte direkt in den Bohrbetrieb.',
    proceedToOps: 'Bohrbetrieb starten',
    retryAuction: 'Auktion neu starten',
    stepBidLabel: 'Gebotsschritt',
    customBid: 'Gebot',
    placeBid: 'Bieten',
    withdrawBid: 'Zurückziehen',
    leading: 'Führend',
    outbid: 'Überboten',
    noBids: 'Frei',
    ended: 'Beendet',
    wonBy: 'Gewonnen:',
    unsold: 'Unverkauft',
    alreadyDrilled: 'Gebohrt',
    alreadyDrilledBadge: 'Bereits gebohrt',
    nearRichField: 'Nahe ertragreichem Feld',
    thermalBeltRich: 'Starker Hitzegürtel',
    thermalBeltModerate: 'Mittlere Wärme',
    thermalBeltCool: 'Kühles Becken',
    inspectField: 'Felddetails',
    sectorCode: 'Sektor',
    openingBid: 'Startgebot',
    currentBid: 'Aktuelles Gebot',
    nextMinBid: 'Nächstes Mindestgebot',
    topBidder: 'Höchstbietender',
    size: 'Fläche',
    depth: 'Max. Tiefe',
    beltSignal: 'Gürtel-Signal',
    previousDrilling: 'Daten aus Vorrunde',
    previousRound: 'Gebohrt in Runde',
    discoveredFields: 'Lavafelder',
    creditPotential: 'Kredit-Potenzial',
    earnedByPlayer: 'Dein Ertrag',
    drilledByPlayer: 'Von dir erbohrt',
    drilledByRival: 'Von Konkurrent gebohrt',
    rivalOperators: 'Konkurrenten',
    budgetLeft: 'Budget',
    secured: 'Gesichert',
    active: 'Bietet',
    legendDrilled: 'Bereits gebohrt',
    legendHotspot: 'Nachbar zu hohem Ertrag',
    legendLeading: 'Deine Führung / Gewonnen',
    legendLeadingYou: 'Deine Führung',
    cannotAfford: 'Nicht genug Guthaben für nächstes Gebot',
    alreadyWonAnother: 'Du hast bereits ein anderes Feld gewonnen',
  },
  liveOps: {
    modeSelect: 'Auswählen',
    modeScan: 'Scan-Fahrzeug',
    modeDrill: 'Bohranlage',
    modeRelocateRig: 'Bohrpunkt verlegen (€250)',
    scanCarsLabel: 'Scan-Autos',
    buyScanCar: 'Scan-Auto kaufen',
    deployScan: 'Scan starten',
    relocateRig: 'Bohrpunkt umsetzen (€250)',
    relocateCostHint: 'Das Versetzen des Startbohrpunkts kostet €250.',
    stopDrill: 'Bohrung stoppen',
    retractPipe: 'Rohr ziehen',
    fleetTransporters: 'Transporter',
    buyTransporter: 'Transporter kaufen',
    sellAllStorage: 'Depot verkaufen',
    completeShift: 'Schicht beenden',
    activeHoles: 'Aktive Bohrlöcher',
    depotLabel: 'Depot',
    exchangeLabel: 'Rohstoffbörse',
    storageLabel: 'Lagerbestand',
    creditsLabel: 'Guthaben',
    spillPenaltyLabel: 'Überlauf-Strafe',
    diamondBonusLabel: 'Diamant-Bonus',
    marketPriceLabel: 'Marktpreis',
    surfaceModeHint: 'Scannen, bohren und Transporter sauber auf Bohrlöcher verteilen',
    undergroundTitle: 'Untergrund-Telemetrie',
    depthLabel: 'Tiefe',
    tempLabel: 'Temp.',
    pressureLabel: 'Druck',
    shiftTimeLeft: 'Restzeit',
    routeSplitLabel: 'Routen',
    routeHoleDepot: 'Loch → Depot',
    routeHoleExchange: 'Loch → Börse',
    routeDepotExchange: 'Depot → Börse',
    overflowWarning: 'Bohrloch unbesetzt — Überlauf-Strafe droht!',
  },
  report: {
    kicker: 'SCHICHTABRECHNUNG',
    title: 'Rundenbericht',
    subtitle: 'Finanzabschluss und Auswertung der Lavafelder in diesem Sektor.',
    roundSummary: 'Sektor-Auswertung',
    netResult: 'Netto-Ergebnis',
    grossRevenue: 'Einnahmen',
    operatingCosts: 'Ausgaben & Strafen',
    endingCash: 'Endguthaben',
    reservoirDepletion: 'Reservoir-Ausschöpfung',
    lavaExtracted: 'Geförderte Lava',
    lavaFieldsCount: 'Entdeckte Lavafelder',
    potentialCredits: 'Kredit-Wert des Feldes',
    ledgerTitle: 'Buchungsjournal',
    noTransactions: 'Keine Buchungen in dieser Runde.',
    nextRoundButton: 'Nächste Auktion',
    newCampaignButton: 'Neue Kampagne',
    switchPlanetButton: 'Planet wechseln',
    roundHistoryTitle: 'Kampagnenverlauf',
    roundCol: 'Runde',
    parcelCol: 'Sektor',
    profitCol: 'Netto',
    cashCol: 'Guthaben',
  },
};

export function getTranslations(lang: Language): TranslationDictionary {
  return lang === 'de' ? DE_TRANSLATIONS : EN_TRANSLATIONS;
}
