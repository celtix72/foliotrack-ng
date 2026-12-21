/**
 * Watchlist Stock AI Prompt & Context Builder for FolioTrack
 * Builds style-specific AI prompts (GROWTH, VALUE, CICLICO, DIFENSIVO) enriched with:
 * - Complete fundamental metrics
 * - Multi-year financial & price history
 * - Latest quarterly results & post-earnings price performance
 * - Today's live price & technical/target positioning
 */

const { isEquityAssetType, resolveEffectiveEquityCategory } = require('./equityStyle');

const STYLE_CONFIG = {
  GROWTH: {
    label: 'Growth',
    badge: '🚀 Azionario Growth',
    roleFocus: 'analista azionario senior istituzionale specializzato in titoli **GROWTH** (crescita ricavi, sostenibilità dei margini, rule of 40, PEG di Peter Lynch normalizzato, moat competitivo e ritorno sul capitale investito), rigorosamente neutrale e privo di bias rialzista',
    evaluationCriteria: [
      '**Dinamica di Crescita Pluriennale & Decelerazione:** Analizza il trend e il CAGR di ricavi, utili e EPS negli ultimi anni (chiarendo sempre eventuale sfasamento Anno Fiscale FY vs Anno Solare CY). La crescita organica sta accelerando o rallentando? Quanto dipende da capex concentrati o pochi grandi clienti?',
      '**Qualità dei Multipli (Attenzione al Bias sulle Stime Forward):** Valuta `Forward P/E`, `Trailing P/E`, `Price/Sales` e `PEG Ratio`. Non dare per scontato che le stime consenso (`Forward EPS`) si realizzino linearmente: verifica cosa succede al multiplo se la crescita rallenta o i margini si comprimono (scenario Bear/normalizzato).',
      '**Marginalità, Debito & Impegni di Capitale:** Esamina Gross/Operating/Profit Margin (cercando segnali di compressione sequenziale o pressioni competitive/ramp-up), generazione di Free Cash Flow, aumento del debito e possibili impegni fuori bilancio (capex/lease/SBC dilution).',
      '**Tesi Contraria sul Post-Trimestrale:** Confronta risultati dell\'ultima trimestrale e reazione del mercato dal rilascio ad oggi. Se il titolo è sceso dopo i conti, non liquidare il calo come "semplice sentiment": analizza i possibili motivi fondamentali (guidance cauta, margini in calo, rallentamento ordini) prima di difendere la tesi.',
      '**Valutazione per Scenari (Bear / Base / Bull) & Tecnica:** Costruisci la matrice di sensibilità su multipli ed EPS normalizzati e integra il contesto tecnico rispetto a SMA 50/200gg (evitando ingressi aggressivi in downtrend senza tranche/conferme).'
    ]
  },
  VALUE: {
    label: 'Value',
    badge: '💎 Azionario Value',
    roleFocus: 'analista azionario senior istituzionale specializzato in titoli **VALUE** (valore intrinseco, sconto su multipli P/E normalizzato, P/B, EV/EBITDA, generazione di FCF, margine di sicurezza e individuazione rigorosa delle Value Trap)',
    evaluationCriteria: [
      '**Prevenzione Value Trap vs Sconto Reale:** Analizza `Trailing/Forward P/E`, `Price/Book (P/B)`, `EV/EBITDA` e `Price/Sales` rispetto allo storico pluriennale (allineando FY vs CY). Un titolo "a sconto" può esserlo a ragione se ROE, margini e quota di mercato sono in erosione strutturale: verifica prima l\'ipotesi ribassista.',
      '**Struttura Finanziaria, Debito & Off-Balance-Sheet:** Valuta Posizione Finanziaria Netta, trend del `Debito Totale` (eventuali nuove emissioni o rifinanziamenti a tassi più alti), `Debt/Equity`, ROE/ROA e potenziali passività o impegni fuori bilancio / capex di mantenimento.',
      '**Sostenibilità del Cash Flow & Remunerazione:** Esamina `Operating Cash Flow`, `Free Cash Flow`, `Dividend Yield` e `Payout Ratio`. Il FCF copre dividendi, buyback e servizio del debito anche in uno scenario operativo più debole (-20% utili)?',
      '**Lettura Critica dell\'Ultima Trimestrale:** Confronta ricavi, margini, sorpresa EPS e andamento post-trimestrale. Identifica eventuali red flag (compressione margini, guidance debole, svalutazioni) che spiegano la diffidenza del mercato.',
      '**Sensibilità Bear / Base / Bull & Timing Operativo:** Verifica se il prezzo odierno offre un reale Margine di Sicurezza anche nello scenario Bear e definisci un piano d\'ingresso prudente in base al trend rispetto a SMA 50/200gg.'
    ]
  },
  CICLICO: {
    label: 'Ciclico',
    badge: '🔄 Azionario Ciclico',
    roleFocus: 'analista azionario senior istituzionale specializzato in titoli **CICLICI** (semiconduttori, industriali, materie prime, auto, consumi ciclici): rigorosamente critico contro la trappola del ciclo al picco, la leva operativa inversa e l\'euforia sul consenso',
    evaluationCriteria: [
      '**Posizionamento nel Ciclo & Coerenza FY/CY:** Ricostruisci ricavi, margini e utili degli ultimi 4-5 anni allineando con precisione Anno Fiscale (FY) e Anno Solare (CY) rispetto al run-rate dell\'ultima trimestrale. In quale fase siamo (ripresa iniziale, espansione, picco/late-cycle o contrazione/destocking)?',
      '**Divieto di Ragionamento Circolare sulla "Trappola del P/E Invertito":** NON usare mai un `Forward P/E` o un `PEG` bassi calcolati su un `Forward EPS` di picco per sostenere che gli utili non siano al massimo ciclico! Nei ciclici gli analisti estrapolano la crescita recente proprio poco prima dell\'inversione. Valuta invece i multipli su **EPS normalizzato mid-cycle**, `EV/Sales`, `P/B` e `EV/EBITDA`.',
      '**Tre Red Flag Ciclici Obbligatori (Margini, Off-Balance-Sheet, Debito):** Verifica segnali di compressione del Gross/Operating Margin (costi di ramp-up nuove piattaforme, mix sfavorevole o pressione prezzi), crescita del `Debito Totale` nonostante la cassa netta positiva, e impegni fuori bilancio ad alto rischio fisso (supply commitments, garanzie capex/data center o contratti take-or-pay) in caso di frenata del ciclo.',
      '**Perché il Mercato Sta Vendendo? (Scepsi Fondata vs Sentiment):** Confronta la reazione post-trimestrale e la distanza da SMA 50/200gg: assumi per ipotesi che lo scetticismo del mercato sull\'inversione/sostenibilità dell\'EPS 2027-2028 abbia basi concrete (guidance margini, dipendenza da capex clienti) e confutalo solo con dati solidi, non definendolo "semplice sentiment".',
      '**Matrice Bear / Base / Bull & Rischio Tecnico ("Falling Knife"):** Quantifica il Fair Value in uno scenario Bear con contrazione di EPS/margini normalizzati e specifica regole operative prudenti (tranche/PAC o attesa di conferma sopra livelli/medie chiave) se il titolo è sotto SMA 50 e SMA 200.'
    ]
  },
  DIFENSIVO: {
    label: 'Difensivo',
    badge: '🛡️ Azionario Difensivo',
    roleFocus: 'analista azionario senior istituzionale specializzato in titoli **DIFENSIVI** (utilities, consumer staples, healthcare maturo, infrastrutture regolate): attento a sostenibilità del dividendo, debito regolato, rischio tassi e valutazione "bond proxy"',
    evaluationCriteria: [
      '**Resilienza Reale & Coerenza FY/CY:** Esamina la stabilità di ricavi, EBITDA e margini negli ultimi 4-5 anni (allineando FY e CY) e il profilo di volatilità (`Beta`). Esistono erosioni silenziose dei margini operativi o pressioni regolatorie/inflattive sui costi?',
      '**Sostenibilità del Dividendo & Capex:** Confronta `Dividend Yield` attuale con la `Media 5 Anni`, `Payout Ratio`, `Operating Cash Flow` e soprattutto `Free Cash Flow` netto dopo gli investimenti (capex). Il dividendo è finanziato dalla cassa o da nuovo debito?',
      '**Debito Totale, Rifinanziamento & Impegni:** Nei titoli difensivi/utilities un aumento del `Debito Totale` o un elevato `Debt/Equity` espone al rischio tassi d\'interesse e a possibili impegni capex pluriennali. Analizza l\'impatto degli oneri finanziari sull\'utile netto.',
      '**Verifica Critica dell\'Ultima Trimestrale:** Confronta risultati trimestrali, margini e andamento post-trimestrale: se il mercato penalizza il titolo nonostante la natura difensiva, cerca le cause reali (taglio guidance, capex superiori alle attese, pressione regolatoria).',
      '**Matrice Bear / Base / Bull & Premio Difensivo:** Verifica con la tabella di sensibilità se il titolo non sia scambiato a multipli troppo cari ("bond proxy" sopravvalutato) rispetto al rendimento offerto, definendo ingressi scaglionati se sotto SMA 50/200gg.'
    ]
  }
};

const STOCK_RATINGS = ['STRONG BUY', 'BUY', 'ACCUMULATE', 'HOLD', 'WATCHLIST', 'SELL'];

/**
 * Normalizes a free-form rating/verdict phrase into one of the canonical stock ratings:
 * STRONG BUY, BUY, ACCUMULATE, HOLD, WATCHLIST, SELL.
 */
function normalizeStockRating(raw) {
  if (!raw) return null;
  const cleaned = String(raw)
    .toUpperCase()
    .replace(/[*_`[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;

  if (/\bSTRONG[\s_-]*BUY\b|\bFORTE\s+ACQUISTO\b|\bACQUISTO\s+FORTE\b/.test(cleaned)) return 'STRONG BUY';
  if (/\bSTRONG[\s_-]*SELL\b|\bSELL\b|\bVENDI\b|\bVENDITA\b|\bREDUCE\b|\bALLEGGER\w*\b|\bRIDU\w*\b|\bSOPRAVVALUTATO\b/.test(cleaned)) return 'SELL';
  if (/\bACCUMULATE\b|\bACCUMUL\w*\b|\bBUY\s+ON\s+DIP\b|\bINGRESSO\s+GRADUALE\b/.test(cleaned)) return 'ACCUMULATE';
  if (/\bWATCHLIST\b|\bOSSERV\w*\b|\bMONITOR\w*\b|\bATTENDERE\b|\bWAIT\b|\bWATCH\b/.test(cleaned)) return 'WATCHLIST';
  if (/\bBUY\b|\bACQUIST\w*\b|\bSOTTOVALUTATO\b|\bOUTPERFORM\b/.test(cleaned)) return 'BUY';
  if (/\bHOLD\b|\bMANTIEN\w*\b|\bMANTENERE\b|\bNEUTRAL\w*\b|\bPREZZO\s+EQUO\b|\bFAIR(?:\s+VALUE)?\b|\bEQUILIBRATO\b/.test(cleaned)) return 'HOLD';

  return null;
}

/**
 * Extracts structured rating (`verdict`) and 1-line summary (`verdictSummary`)
 * from an AI or heuristic stock analysis markdown text.
 */
function extractStockAnalysisVerdict(responseText, stockContext = null) {
  const text = String(responseText || '');
  const stripMd = (s) => String(s || '').replace(/[*_`#]/g, '').replace(/\s+/g, ' ').trim();
  const lines = text.split(/\r?\n/).map(stripMd).filter(Boolean);

  let verdict = null;
  let verdictSummary = '';

  // Priority 1: Explicit Sintesi Operativa / Rating / Raccomandazione / Verdetto lines
  const ratingLineRegex = /^(?:[-•\d.)\s]*)?(?:Sintesi\s+Operativa(?:\s*\/\s*Rating)?|Rating(?:\s+Operativo)?|Verdetto\s+Operativo|Raccomandazione(?:\s+Operativa)?)\s*:\s*(.+)$/i;
  for (const line of lines) {
    const m = line.match(ratingLineRegex);
    if (m && m[1]) {
      const candidate = normalizeStockRating(m[1]);
      if (candidate) {
        verdict = candidate;
        const afterDash = m[1].split(/\s+[—–-]\s+/);
        if (afterDash.length > 1) {
          verdictSummary = afterDash.slice(1).join(' — ').trim();
        } else {
          verdictSummary = m[1]
            .replace(/^(STRONG\s+BUY|BUY|ACCUMULATE|HOLD|WATCHLIST|SELL)\b[:\s—–-]*/i, '')
            .trim();
        }
        break;
      }
    }
  }

  // Priority 2: Giudizio Esplicito / Giudizio Quantitativo / Verdetto Rapido
  if (!verdict) {
    const judgRegex = /(?:Giudizio\s+Esplicito(?:\s+sul\s+Prezzo)?|Giudizio\s+Quantitativo|Verdetto\s+Rapido)\s*:\s*(.+)$/i;
    for (const line of lines) {
      const m = line.match(judgRegex);
      if (m && m[1]) {
        const candidate = normalizeStockRating(m[1]);
        if (candidate) {
          verdict = candidate;
          if (!verdictSummary) verdictSummary = m[1].trim();
          break;
        }
      }
    }
  }

  // Priority 3: Scan any line mentioning canonical rating tokens cleanly
  if (!verdict) {
    for (const line of lines) {
      const tokMatch = line.match(/\b(STRONG\s+BUY|ACCUMULATE|WATCHLIST|SELL|BUY|HOLD)\b/i);
      if (tokMatch) {
        verdict = normalizeStockRating(tokMatch[1]);
        if (verdict && !verdictSummary) {
          verdictSummary = line;
        }
        if (verdict) break;
      }
    }
  }

  // Priority 4: Fallback from price/valuation keywords or context
  if (!verdict) {
    const upperAll = stripMd(text).toUpperCase();
    if (upperAll.includes('SOTTOVALUTAT')) verdict = 'BUY';
    else if (upperAll.includes('SOPRAVVALUTAT')) verdict = 'SELL';
    else if (upperAll.includes('PREZZO EQUO') || upperAll.includes('FAIR VALUE')) verdict = 'HOLD';
    else if (stockContext?.watchlist) verdict = 'WATCHLIST';
    else verdict = 'HOLD';
  }

  // Build concise verdictSummary if still empty
  if (!verdictSummary) {
    const driverLine = lines.find(l => /Driver\s+Principali\s*:/i.test(l));
    if (driverLine) {
      verdictSummary = driverLine.replace(/^[-•\s]*Driver\s+Principali\s*:\s*/i, '').trim();
    } else {
      const fallbackLine = lines.find(l =>
        !/^Analisi AI Titolo/i.test(l) &&
        !/^Categoria Azionaria/i.test(l) &&
        !/^⚠️/.test(l) &&
        l.length >= 20
      );
      verdictSummary = fallbackLine || `${verdict} su analisi fondamentale e valutazione prezzo`;
    }
  }

  verdictSummary = verdictSummary.replace(/\s+/g, ' ').trim();
  if (verdictSummary.length > 180) {
    verdictSummary = verdictSummary.slice(0, 177).trim() + '...';
  }

  return { verdict, verdictSummary };
}

function fmtNum(val, decimals = 2) {
  const n = Number(val);
  if (val === null || val === undefined || !isFinite(n)) return 'N/D';
  return n.toLocaleString('it-IT', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function fmtPct(val, includeSign = true) {
  const n = Number(val);
  if (val === null || val === undefined || !isFinite(n)) return 'N/D';
  const sign = includeSign && n > 0 ? '+' : '';
  return `${sign}${n.toFixed(2)}%`;
}

function fmtBigMoney(val, currency = 'EUR') {
  const n = Number(val);
  if (val === null || val === undefined || !isFinite(n) || n === 0) return 'N/D';
  const abs = Math.abs(n);
  const sym = currency === 'USD' ? '$' : (currency === 'EUR' ? '€' : currency);
  if (abs >= 1e12) return `${sym} ${(n / 1e12).toFixed(2)} T`;
  if (abs >= 1e9) return `${sym} ${(n / 1e9).toFixed(2)} B`;
  if (abs >= 1e6) return `${sym} ${(n / 1e6).toFixed(2)} M`;
  if (abs >= 1e3) return `${sym} ${(n / 1e3).toFixed(1)} K`;
  return `${sym} ${n.toFixed(2)}`;
}

function fmtRatioPct(decimalOrPct) {
  const n = Number(decimalOrPct);
  if (decimalOrPct === null || decimalOrPct === undefined || !isFinite(n)) return 'N/D';
  // Yahoo financialData margins/ROE/ROA arrive as decimals (e.g. 0.245 -> 24.50%)
  const pct = Math.abs(n) <= 2 ? n * 100 : n;
  return `${pct.toFixed(2)}%`;
}

/**
 * Returns selectable equity stocks for AI Watchlist Analysis.
 * Strictly excludes non-equity instruments (ETF, BOND, CRYPTO, CASH, Depositi, etc.).
 * Prioritizes explicit watchlist stocks first, followed by portfolio open/closed equities.
 */
function getWatchlistEquitiesList(dbInstance, userId, userRole) {
  const isAdmin = userRole === 'admin';
  const scopeSql = isAdmin
    ? ''
    : 'AND t.portfolioId IN (SELECT portfolio_id FROM portfolio_users WHERE user_id = ?)';
  const params = isAdmin ? [] : [userId];

  const watchlistRows = dbInstance.prepare(`
    SELECT
      TRIM(UPPER(w.ticker)) as ticker,
      COALESCE(a.name, w.name, TRIM(UPPER(w.ticker))) as name,
      COALESCE(a.type, 'EQUITY') as type,
      COALESCE(a.currency, 'USD') as currency,
      COALESCE(a.currentPrice, 0.0) as currentPrice,
      a.sector,
      a.industry,
      a.pe,
      a.forwardPE,
      a.beta,
      a.dividendYield,
      a.equityCategory,
      a.equityCategorySource,
      w.stopLoss,
      w.takeProfit,
      w.alertType,
      w.alertPrice,
      w.notes,
      w.analysisUrl
    FROM analysis_watchlist w
    LEFT JOIN assets a ON TRIM(UPPER(w.ticker)) = TRIM(UPPER(a.ticker))
  `).all();

  const portfolioRows = dbInstance.prepare(`
    SELECT
      TRIM(UPPER(t.assetTicker)) as ticker,
      COALESCE(MAX(a.name), TRIM(UPPER(t.assetTicker))) as name,
      COALESCE(MAX(a.type), 'EQUITY') as type,
      COALESCE(MAX(a.currency), 'USD') as currency,
      COALESCE(MAX(a.currentPrice), 0.0) as currentPrice,
      MAX(a.sector) as sector,
      MAX(a.industry) as industry,
      MAX(a.pe) as pe,
      MAX(a.forwardPE) as forwardPE,
      MAX(a.beta) as beta,
      MAX(a.dividendYield) as dividendYield,
      MAX(a.equityCategory) as equityCategory,
      MAX(a.equityCategorySource) as equityCategorySource,
      SUM(CASE WHEN t.type = 'BUY' THEN t.quantity WHEN t.type = 'SELL' THEN -t.quantity ELSE 0 END) as netQty
    FROM transactions t
    LEFT JOIN assets a ON TRIM(UPPER(t.assetTicker)) = TRIM(UPPER(a.ticker))
    WHERE t.assetTicker IS NOT NULL
      AND TRIM(t.assetTicker) != ''
      ${scopeSql}
    GROUP BY TRIM(UPPER(t.assetTicker))
    HAVING SUM(CASE WHEN t.type = 'BUY' THEN t.quantity WHEN t.type = 'SELL' THEN -t.quantity ELSE 0 END) > 1e-6
       OR COUNT(CASE WHEN t.type IN ('BUY', 'SELL') THEN 1 END) > 0
  `).all(...params);

  const fundMap = new Map();
  try {
    const cacheRows = dbInstance.prepare('SELECT ticker, data FROM analysis_fundamentals_cache').all();
    for (const r of cacheRows) {
      try { fundMap.set(String(r.ticker || '').toUpperCase(), JSON.parse(r.data)); } catch {}
    }
  } catch {}

  const map = new Map();

  for (const w of watchlistRows) {
    const sym = String(w.ticker || '').toUpperCase();
    if (!sym || !isEquityAssetType(w.type, sym, w.name)) continue;
    const fund = fundMap.get(sym) || null;
    const style = resolveEffectiveEquityCategory(w, fund);
    map.set(sym, {
      ticker: sym,
      name: w.name,
      type: w.type || 'EQUITY',
      currency: (w.currency || 'USD').toUpperCase(),
      currentPrice: Number(w.currentPrice) || 0,
      sector: (fund?.sector && fund.sector !== 'N/D') ? fund.sector : (w.sector || null),
      industry: (fund?.industry && fund.industry !== 'N/D') ? fund.industry : (w.industry || null),
      equityCategory: style.equityCategory,
      equityCategorySource: style.equityCategorySource,
      inWatchlist: true,
      origin: 'WATCHLIST',
      stopLoss: w.stopLoss !== null ? Number(w.stopLoss) : null,
      takeProfit: w.takeProfit !== null ? Number(w.takeProfit) : null,
      alertType: w.alertType || null,
      alertPrice: w.alertPrice !== null ? Number(w.alertPrice) : null,
      notes: w.notes || null,
      analysisUrl: w.analysisUrl || null
    });
  }

  for (const p of portfolioRows) {
    const sym = String(p.ticker || '').toUpperCase();
    if (!sym || !isEquityAssetType(p.type, sym, p.name)) continue;
    const isOpen = (Number(p.netQty) || 0) > 1e-6;
    if (map.has(sym)) {
      const existing = map.get(sym);
      existing.origin = isOpen ? 'OPEN' : 'CLOSE';
      existing.inPortfolio = isOpen;
      continue;
    }
    const fund = fundMap.get(sym) || null;
    const style = resolveEffectiveEquityCategory(p, fund);
    map.set(sym, {
      ticker: sym,
      name: p.name,
      type: p.type || 'EQUITY',
      currency: (p.currency || 'USD').toUpperCase(),
      currentPrice: Number(p.currentPrice) || 0,
      sector: (fund?.sector && fund.sector !== 'N/D') ? fund.sector : (p.sector || null),
      industry: (fund?.industry && fund.industry !== 'N/D') ? fund.industry : (p.industry || null),
      equityCategory: style.equityCategory,
      equityCategorySource: style.equityCategorySource,
      inWatchlist: false,
      origin: isOpen ? 'OPEN' : 'CLOSE',
      inPortfolio: isOpen
    });
  }

  const items = Array.from(map.values()).sort((a, b) => {
    if (a.inWatchlist !== b.inWatchlist) return a.inWatchlist ? -1 : 1;
    const prio = { WATCHLIST: 1, OPEN: 2, CLOSE: 3 };
    const pDiff = (prio[a.origin] || 4) - (prio[b.origin] || 4);
    if (pDiff !== 0) return pDiff;
    return a.ticker.localeCompare(b.ticker);
  });

  return {
    items,
    watchlistCount: items.filter(i => i.inWatchlist).length,
    portfolioCount: items.filter(i => !i.inWatchlist).length
  };
}

function findQuoteOnOrBefore(quotes, targetDateStr) {
  if (!Array.isArray(quotes) || quotes.length === 0 || !targetDateStr) return null;
  let match = null;
  for (let i = quotes.length - 1; i >= 0; i--) {
    if (quotes[i].date <= targetDateStr && Number(quotes[i].close) > 0) {
      match = quotes[i];
      break;
    }
  }
  return match;
}

/**
 * Compiles comprehensive stock context (fundamentals, multi-year history, quarterly performance, live price).
 */
async function buildWatchlistStockContext({ dbInstance, ticker, yahooFinance, marketService, skipLive = false }) {
  const cleanTicker = String(ticker || '').trim().toUpperCase();
  if (!cleanTicker) {
    const err = new Error('Ticker azionario obbligatorio.');
    err.statusCode = 400;
    throw err;
  }

  let asset = dbInstance.prepare('SELECT * FROM assets WHERE ticker = ?').get(cleanTicker);
  const watchRow = dbInstance.prepare('SELECT * FROM analysis_watchlist WHERE ticker = ?').get(cleanTicker);

  if (!asset && !watchRow) {
    if (skipLive || !marketService) {
      const err = new Error(`Titolo '${cleanTicker}' non trovato in watchlist o nel catalogo.`);
      err.statusCode = 404;
      throw err;
    }
  }

  if (asset && !isEquityAssetType(asset.type, asset.ticker, asset.name)) {
    const err = new Error(`'${cleanTicker}' (${asset.type}) non è un titolo azionario: l'analisi Growth/Value/Ciclico/Difensivo è riservata alle sole azioni.`);
    err.statusCode = 400;
    throw err;
  }

  if (!skipLive && marketService && (!asset || !(Number(asset.currentPrice) > 0))) {
    try {
      await marketService.fetchUnifiedQuote(cleanTicker);
      asset = dbInstance.prepare('SELECT * FROM assets WHERE ticker = ?').get(cleanTicker);
    } catch {}
  }

  if (!asset && watchRow) {
    asset = {
      ticker: cleanTicker,
      name: watchRow.name || cleanTicker,
      type: 'EQUITY',
      currency: 'USD',
      currentPrice: 0.0,
      dataSource: 'YAHOO'
    };
  }

  if (!asset) {
    const err = new Error(`Titolo '${cleanTicker}' non trovato.`);
    err.statusCode = 404;
    throw err;
  }

  // Fundamentals lookup (cache < 4h -> live Yahoo -> stale cache)
  let fundamentals = null;
  let fundamentalsSource = 'NONE';
  let cachedFundRow = null;
  try {
    cachedFundRow = dbInstance.prepare(`
      SELECT data, updatedAt, ((julianday('now') - julianday(updatedAt)) * 24) as ageHours
      FROM analysis_fundamentals_cache
      WHERE ticker = ?
    `).get(cleanTicker);
  } catch {}

  if (cachedFundRow && cachedFundRow.data && cachedFundRow.ageHours < 4) {
    try {
      fundamentals = JSON.parse(cachedFundRow.data);
      fundamentalsSource = 'CACHE';
    } catch {}
  }

  if (!fundamentals && !skipLive && yahooFinance) {
    try {
      const liveFund = await yahooFinance.getFundamentals(cleanTicker);
      if (liveFund) {
        fundamentals = liveFund;
        fundamentalsSource = 'LIVE';
        try {
          dbInstance.prepare(`
            INSERT INTO analysis_fundamentals_cache (ticker, data, updatedAt)
            VALUES (?, ?, datetime('now'))
            ON CONFLICT(ticker) DO UPDATE SET
              data = excluded.data,
              updatedAt = datetime('now')
          `).run(cleanTicker, JSON.stringify(liveFund));
        } catch {}
      }
    } catch {}
  }

  if (!fundamentals && cachedFundRow && cachedFundRow.data) {
    try {
      fundamentals = JSON.parse(cachedFundRow.data);
      fundamentalsSource = 'STALE_CACHE';
    } catch {}
  }

  // Resolve effective style category
  const styleInfo = resolveEffectiveEquityCategory(asset, fundamentals);

  // Sync refined sector/industry/AUTO category back to DB if asset exists
  if (asset.id && fundamentals && asset.equityCategorySource !== 'MANUAL') {
    try {
      const nextSec = (fundamentals.sector && fundamentals.sector !== 'N/D' && yahooFinance?.normalizeGicsSector)
        ? yahooFinance.normalizeGicsSector(fundamentals.sector, fundamentals.industry)
        : asset.sector;
      const nextInd = (fundamentals.industry && fundamentals.industry !== 'N/D') ? fundamentals.industry : asset.industry;
      dbInstance.prepare(`
        UPDATE assets
        SET sector = COALESCE(?, sector),
            industry = COALESCE(?, industry),
            beta = COALESCE(?, beta),
            equityCategory = COALESCE(?, equityCategory),
            equityCategorySource = 'AUTO',
            updatedAt = datetime('now')
        WHERE id = ?
      `).run(
        (nextSec && nextSec !== 'Unclassified') ? nextSec : null,
        nextInd || null,
        fundamentals.beta ?? null,
        styleInfo.equityCategory,
        asset.id
      );
    } catch {}
  }

  // Historical quotes from asset_quotes (fetch 5Y if sparse & live allowed)
  let quotes = dbInstance.prepare(`
    SELECT date, close, volume
    FROM asset_quotes
    WHERE ticker = ?
    ORDER BY date ASC
  `).all(cleanTicker);

  if (quotes.length < 10 && !skipLive && marketService && asset.dataSource !== 'MANUAL') {
    try {
      await marketService.fetchUnifiedHistorical(cleanTicker, '5Y');
      quotes = dbInstance.prepare(`
        SELECT date, close, volume
        FROM asset_quotes
        WHERE ticker = ?
        ORDER BY date ASC
      `).all(cleanTicker);
    } catch {}
  }

  const latestQuote = quotes.length > 0 ? quotes[quotes.length - 1] : null;
  const currentPrice = Number(asset.currentPrice) > 0
    ? Number(asset.currentPrice)
    : (Number(fundamentals?.currentPrice) > 0 ? Number(fundamentals.currentPrice) : (Number(latestQuote?.close) || 0));

  const prevClose = Number(asset.previousClose) > 0
    ? Number(asset.previousClose)
    : (quotes.length >= 2 ? Number(quotes[quotes.length - 2].close) : currentPrice);

  const dayChangePercent = (prevClose > 0 && currentPrice > 0)
    ? Number((((currentPrice - prevClose) / prevClose) * 100).toFixed(2))
    : (Number(asset.changePercent) || 0);

  const currency = (asset.currency || fundamentals?.currency || 'USD').toUpperCase();

  // Multi-period historical changes
  const now = new Date();
  const periodDays = [
    ['1W', 7],
    ['1M', 30],
    ['3M', 90],
    ['6M', 180],
    ['1Y', 365],
    ['2Y', 730],
    ['3Y', 1095],
    ['5Y', 1825]
  ];
  const historicalPeriods = {};
  for (const [label, days] of periodDays) {
    const dStr = new Date(now.getTime() - days * 86400000).toISOString().split('T')[0];
    const q = findQuoteOnOrBefore(quotes, dStr);
    if (q && q.close > 0 && currentPrice > 0) {
      historicalPeriods[label] = {
        refDate: q.date,
        refPrice: Number(q.close),
        changePct: Number((((currentPrice - q.close) / q.close) * 100).toFixed(2))
      };
    } else {
      historicalPeriods[label] = { refDate: null, refPrice: null, changePct: null };
    }
  }

  // Year-end closes (up to last 5 calendar years)
  const yearLastMap = new Map();
  for (const q of quotes) {
    if (!q.date || !(Number(q.close) > 0)) continue;
    const yr = String(q.date).slice(0, 4);
    yearLastMap.set(yr, { year: yr, date: q.date, close: Number(q.close) });
  }
  const sortedYears = Array.from(yearLastMap.values())
    .sort((a, b) => a.year.localeCompare(b.year))
    .slice(-6);
  const yearlyPriceHistory = [];
  for (let i = 0; i < sortedYears.length; i++) {
    const cur = sortedYears[i];
    const prev = i > 0 ? sortedYears[i - 1] : null;
    const yoyPct = (prev && prev.close > 0) ? Number((((cur.close - prev.close) / prev.close) * 100).toFixed(2)) : null;
    yearlyPriceHistory.push({ year: cur.year, date: cur.date, close: cur.close, yoyPct });
  }

  // Performance since latest quarterly report
  const lq = fundamentals?.latestQuarter || null;
  let quarterlyPerformance = null;
  if (lq) {
    const refDate = lq.reportedDate || lq.periodEndDate || null;
    const qReportQuote = refDate ? findQuoteOnOrBefore(quotes, refDate) : null;
    let preReportQuote = null;
    if (refDate) {
      const preDateObj = new Date(refDate);
      if (!isNaN(preDateObj.getTime())) {
        preDateObj.setDate(preDateObj.getDate() - 7);
        preReportQuote = findQuoteOnOrBefore(quotes, preDateObj.toISOString().split('T')[0]);
      }
    }
    const priceAtReport = qReportQuote ? Number(qReportQuote.close) : null;
    const changeSinceQuarterPct = (priceAtReport && priceAtReport > 0 && currentPrice > 0)
      ? Number((((currentPrice - priceAtReport) / priceAtReport) * 100).toFixed(2))
      : null;
    const preReportPrice = preReportQuote ? Number(preReportQuote.close) : null;
    const preToNowPct = (preReportPrice && preReportPrice > 0 && currentPrice > 0)
      ? Number((((currentPrice - preReportPrice) / preReportPrice) * 100).toFixed(2))
      : null;

    quarterlyPerformance = {
      ...lq,
      priceDateUsed: qReportQuote?.date || refDate,
      priceAtReport,
      changeSinceQuarterPct,
      preReportDate: preReportQuote?.date || null,
      preReportPrice,
      preToNowPct
    };
  }

  const f = fundamentals || {};
  const high52 = Number(f.fiftyTwoWeekHigh) > 0 ? Number(f.fiftyTwoWeekHigh) : null;
  const low52 = Number(f.fiftyTwoWeekLow) > 0 ? Number(f.fiftyTwoWeekLow) : null;
  const sma50 = Number(f.fiftyDayAverage) > 0 ? Number(f.fiftyDayAverage) : null;
  const sma200 = Number(f.twoHundredDayAverage) > 0 ? Number(f.twoHundredDayAverage) : null;
  const targetMean = Number(f.targetMeanPrice) > 0 ? Number(f.targetMeanPrice) : null;

  const relPct = (base) => (base && base > 0 && currentPrice > 0)
    ? Number((((currentPrice - base) / base) * 100).toFixed(2))
    : null;

  const priceContext = {
    currentPrice,
    previousClose: prevClose,
    dayChangePercent,
    quoteDate: asset.quoteDate || latestQuote?.date || null,
    preMarketPrice: asset.preMarketPrice ? Number(asset.preMarketPrice) : null,
    preMarketChangePercent: asset.preMarketChangePercent !== null && asset.preMarketChangePercent !== undefined ? Number(asset.preMarketChangePercent) : null,
    fiftyTwoWeekHigh: high52,
    fiftyTwoWeekLow: low52,
    pctFrom52wHigh: relPct(high52),
    pctAbove52wLow: relPct(low52),
    fiftyDayAverage: sma50,
    twoHundredDayAverage: sma200,
    pctVsSma50: relPct(sma50),
    pctVsSma200: relPct(sma200),
    targetMeanPrice: targetMean,
    targetMedianPrice: Number(f.targetMedianPrice) > 0 ? Number(f.targetMedianPrice) : null,
    targetLowPrice: Number(f.targetLowPrice) > 0 ? Number(f.targetLowPrice) : null,
    targetHighPrice: Number(f.targetHighPrice) > 0 ? Number(f.targetHighPrice) : null,
    upsideToMeanTargetPct: (targetMean && currentPrice > 0) ? Number((((targetMean - currentPrice) / currentPrice) * 100).toFixed(2)) : null
  };

  return {
    ticker: cleanTicker,
    name: f.companyName || asset.name || watchRow?.name || cleanTicker,
    currency,
    sector: (f.sector && f.sector !== 'N/D') ? f.sector : (asset.sector || 'N/D'),
    industry: (f.industry && f.industry !== 'N/D') ? f.industry : (asset.industry || 'N/D'),
    country: (f.country && f.country !== 'N/D') ? f.country : (asset.country || 'N/D'),
    equityCategory: styleInfo.equityCategory || 'VALUE',
    equityCategorySource: styleInfo.equityCategorySource || 'AUTO',
    equityCategoryReason: styleInfo.equityCategoryReason || '',
    fundamentalsSource,
    asset,
    watchlist: watchRow || null,
    fundamentals: f,
    priceContext,
    historicalPeriods,
    yearlyPriceHistory,
    quarterlyPerformance,
    quotesCount: quotes.length
  };
}

/**
 * Builds the style-specific AI prompt (GROWTH / VALUE / CICLICO / DIFENSIVO)
 * populated with complete fundamentals, multi-year history, quarterly performance, and today's price.
 */
function buildWatchlistStockAnalysisPrompt(ctx) {
  const cat = ctx.equityCategory || 'VALUE';
  const styleCfg = STYLE_CONFIG[cat] || STYLE_CONFIG.VALUE;
  const f = ctx.fundamentals || {};
  const pc = ctx.priceContext || {};
  const cur = ctx.currency || 'USD';
  const sym = cur === 'USD' ? '$' : (cur === 'EUR' ? '€' : cur);
  const w = ctx.watchlist;

  const peTrail = f.trailingPE ?? ctx.asset?.pe ?? null;
  const peFwd = f.forwardPE ?? ctx.asset?.forwardPE ?? null;
  const divYield = f.dividendYield ?? (ctx.asset?.dividendYield > 0 ? ctx.asset.dividendYield : null);
  const beta = f.beta ?? ctx.asset?.beta ?? null;

  // 1. Prezzo odierno & Watchlist
  const watchlistBlock = w
    ? [
        `- Livelli Watchlist Utente:`,
        `  • Stop Loss: ${w.stopLoss ? `${sym} ${fmtNum(w.stopLoss)}` : 'N/D'} | Take Profit: ${w.takeProfit ? `${sym} ${fmtNum(w.takeProfit)}` : 'N/D'}`,
        `  • Alert Impostato: ${w.alertType && w.alertPrice ? `${w.alertType} @ ${sym} ${fmtNum(w.alertPrice)}` : 'Nessuno'}`,
        w.notes ? `  • Note Tesi Utente: "${w.notes}"` : null
      ].filter(Boolean).join('\n')
    : '- Stato Watchlist: Titolo azionario presente in analisi (nessun target SL/TP impostato)';

  const technicalRegimeNote = (pc.pctVsSma50 !== null && pc.pctVsSma50 <= -3 && pc.pctVsSma200 !== null && pc.pctVsSma200 <= -3)
    ? `- ⚠️ Regime Tecnico Ribassista ("Falling Knife" Risk): Prezzo sotto entrambe le medie (${fmtPct(pc.pctVsSma50)} vs SMA50, ${fmtPct(pc.pctVsSma200)} vs SMA200) — privilegiare PAC/tranche o conferme d'inversione`
    : (pc.pctVsSma200 !== null
      ? `- Regime Tecnico vs SMA200: ${pc.pctVsSma200 >= 0 ? 'Sopra la media a 200gg' : 'Sotto la media a 200gg'} (${fmtPct(pc.pctVsSma200)})`
      : null);

  const priceBlock = [
    `- Prezzo Odierno (${pc.quoteDate || 'Live'}): **${sym} ${fmtNum(pc.currentPrice)}** (Var. 1D: ${fmtPct(pc.dayChangePercent)} | Chiusura prec.: ${sym} ${fmtNum(pc.previousClose)})`,
    pc.preMarketPrice ? `- Pre-Market Live: ${sym} ${fmtNum(pc.preMarketPrice)} (${fmtPct(pc.preMarketChangePercent)})` : null,
    `- Range 52 Settimane: Min ${pc.fiftyTwoWeekLow ? `${sym} ${fmtNum(pc.fiftyTwoWeekLow)}` : 'N/D'} (${fmtPct(pc.pctAbove52wLow)} dai min) | Max ${pc.fiftyTwoWeekHigh ? `${sym} ${fmtNum(pc.fiftyTwoWeekHigh)}` : 'N/D'} (${fmtPct(pc.pctFrom52wHigh)} dai max)`,
    `- Medie Mobili: SMA 50gg = ${pc.fiftyDayAverage ? `${sym} ${fmtNum(pc.fiftyDayAverage)}` : 'N/D'} (${fmtPct(pc.pctVsSma50)}) | SMA 200gg = ${pc.twoHundredDayAverage ? `${sym} ${fmtNum(pc.twoHundredDayAverage)}` : 'N/D'} (${fmtPct(pc.pctVsSma200)})`,
    technicalRegimeNote,
    watchlistBlock
  ].filter(Boolean).join('\n');

  // 2. Tutti i Dati Fondamentali
  const netCash = (f.totalCash !== null && f.totalCash !== undefined && f.totalDebt !== null && f.totalDebt !== undefined)
    ? (Number(f.totalCash) - Number(f.totalDebt))
    : null;

  const fundamentalsBlock = [
    `- Profilo & Dimensione: Settore **${ctx.sector}** | Industria **${ctx.industry}** | Paese **${ctx.country}** | Market Cap: **${fmtBigMoney(f.marketCap, cur)}** | Enterprise Value: ${fmtBigMoney(f.enterpriseValue, cur)}`,
    `- Multipli di Valutazione: P/E Trailing = **${fmtNum(peTrail, 2)}x** | P/E Forward = **${fmtNum(peFwd, 2)}x** | PEG Ratio = **${fmtNum(f.pegRatio, 2)}x**${f.pegSource ? ` (${f.pegSource})` : ''} | Price/Book = ${fmtNum(f.priceToBook, 2)}x | Price/Sales = ${fmtNum(f.priceToSales, 2)}x | EV/EBITDA = ${fmtNum(f.enterpriseToEbitda, 2)}x | EV/Revenue = ${fmtNum(f.enterpriseToRevenue, 2)}x`,
    `- Redditività & Margini: Gross Margin = ${fmtRatioPct(f.grossMargins)} | Operating Margin = ${fmtRatioPct(f.operatingMargins)} | Profit Margin = ${fmtRatioPct(f.profitMargins)} | ROE = ${fmtRatioPct(f.returnOnEquity)} | ROA = ${fmtRatioPct(f.returnOnAssets)}`,
    `- Conto Economico & EPS: Ricavi TTM = ${fmtBigMoney(f.totalRevenue, cur)} | Gross Profit = ${fmtBigMoney(f.grossProfits, cur)} | EBITDA = ${fmtBigMoney(f.ebitda, cur)} | Utile Netto = ${fmtBigMoney(f.netIncome, cur)} | EPS Trailing = ${sym} ${fmtNum(f.trailingEps, 2)} | EPS Forward = ${sym} ${fmtNum(f.forwardEps, 2)}`,
    `- Bilancio & Flussi di Cassa: Cassa Totale = ${fmtBigMoney(f.totalCash, cur)} | Debito Totale = ${fmtBigMoney(f.totalDebt, cur)} | Posizione Finanziaria Netta = ${netCash !== null ? fmtBigMoney(netCash, cur) : 'N/D'} | Debt/Equity = ${fmtNum(f.debtToEquity, 2)} | Operating Cash Flow = ${fmtBigMoney(f.operatingCashflow, cur)} | Free Cash Flow = **${fmtBigMoney(f.freeCashflow, cur)}**`,
    `- Dividendi & Rischio: Dividend Yield = **${divYield ? fmtPct(divYield, false) : '0.00%'}** (Rate: ${f.dividendRate ? `${sym} ${fmtNum(f.dividendRate, 2)}` : 'N/D'} | Payout Ratio: ${f.payoutRatio ? `${fmtNum(f.payoutRatio, 1)}%` : 'N/D'} | Media Yield 5Y: ${f.fiveYearAvgDividendYield ? `${fmtNum(f.fiveYearAvgDividendYield, 2)}%` : 'N/D'}) | **Beta = ${fmtNum(beta, 2)}**`,
    `- Consenso Analisti: Raccomandazione = **${(f.recommendationKey || 'N/D').toUpperCase()}** (${f.numberOfAnalystOpinions || 0} analisti) | Target Price Medio = ${pc.targetMeanPrice ? `**${sym} ${fmtNum(pc.targetMeanPrice)}** (Upside implicito: ${fmtPct(pc.upsideToMeanTargetPct)})` : 'N/D'} | Range Target: ${pc.targetLowPrice ? `${sym} ${fmtNum(pc.targetLowPrice)}` : 'N/D'} - ${pc.targetHighPrice ? `${sym} ${fmtNum(pc.targetHighPrice)}` : 'N/D'}`
  ].join('\n');

  // 3. Andamento rispetto all'ultima trimestrale
  const qp = ctx.quarterlyPerformance;
  const runRateRev = (qp && qp.revenue && Number(qp.revenue) > 0) ? Number(qp.revenue) * 4 : null;
  const quarterlyBlock = qp
    ? [
        `- Trimestre di riferimento: **${qp.quarter || 'N/D'}**${qp.periodEndDate ? ` (Chiusura periodo contabile: ${qp.periodEndDate})` : ''}${qp.reportedDate ? ` | Pubblicazione: **${qp.reportedDate}**` : ''} — *(Nota FY vs CY: verifica l'eventuale sfasamento tra Anno Fiscale aziendale e Anno Solare delle serie annuali in Sez. 4)*`,
        `- EPS Trimestrale: Effettivo = **${qp.epsActual !== null ? `${sym} ${fmtNum(qp.epsActual, 3)}` : 'N/D'}** vs Stimato = ${qp.epsEstimate !== null ? `${sym} ${fmtNum(qp.epsEstimate, 3)}` : 'N/D'} | Sorpresa EPS = **${fmtPct(qp.surprisePercent)}**`,
        `- Risultati Trimestrali: Ricavi Q = ${fmtBigMoney(qp.revenue, cur)}${runRateRev ? ` (Run-rate annualizzato ~${fmtBigMoney(runRateRev, cur)})` : ''} | Utili Q = ${fmtBigMoney(qp.earnings, cur)} | Profit Margin Q = ${qp.profitMargin !== null ? `${fmtNum(qp.profitMargin, 2)}%` : 'N/D'}`,
        `- Andamento Titolo post-trimestrale: Prezzo alla data trimestrale (${qp.priceDateUsed || 'N/D'}) = ${qp.priceAtReport ? `${sym} ${fmtNum(qp.priceAtReport)}` : 'N/D'} -> Prezzo odierno = ${sym} ${fmtNum(pc.currentPrice)} | **Variazione dal rilascio ad oggi: ${fmtPct(qp.changeSinceQuarterPct)}**${qp.preReportPrice ? ` (Pre-trimestrale ${qp.preReportDate}: ${sym} ${fmtNum(qp.preReportPrice)} -> oggi: ${fmtPct(qp.preToNowPct)})` : ''}`,
        qp.nextEarningsDate ? `- Prossima Trimestrale attesa: ${qp.nextEarningsDate}` : null
      ].filter(Boolean).join('\n')
    : '- Dati ultima trimestrale non disponibili in cache per questo ticker (analizza comunque lo storico annuale e i multipli disponibili).';

  // 4. Storico dati degli ultimi anni (Bilanci 5Y + Quotazioni 1W..5Y + Chiusure annuali)
  const revHistLines = (Array.isArray(f.revenueHistory) && f.revenueHistory.length > 0)
    ? f.revenueHistory.map(r => `  | ${r.year} | ${fmtBigMoney(r.revenue, cur)} | ${fmtBigMoney(r.earnings, cur)} | ${r.profitMargin !== null && r.profitMargin !== undefined ? `${fmtNum(r.profitMargin, 2)}%` : 'N/D'} |`).join('\n')
    : '  | - | Storico ricavi annuali non disponibile | - | - |';

  const peHistLines = (Array.isArray(f.peHistory) && f.peHistory.length > 0)
    ? f.peHistory.map(p => `${p.year}: ${fmtNum(p.pe, 1)}x (${sym} ${fmtNum(p.price)} / EPS ${fmtNum(p.eps)})`).join(' • ')
    : 'Non disponibile';

  const periodsSummary = Object.entries(ctx.historicalPeriods || {})
    .map(([lbl, info]) => `${lbl}: **${fmtPct(info.changePct)}**${info.refPrice ? ` (${sym} ${fmtNum(info.refPrice)})` : ''}`)
    .join(' | ');

  const yearlyQuoteLines = (Array.isArray(ctx.yearlyPriceHistory) && ctx.yearlyPriceHistory.length > 0)
    ? ctx.yearlyPriceHistory.map(y => `${y.year} (${y.date}): ${sym} ${fmtNum(y.close)} (${fmtPct(y.yoyPct)})`).join(' • ')
    : 'Serie storica prezzi non ancora scaricata';

  const historyBlock = [
    `- Performance Quotazioni Multi-Periodo: ${periodsSummary}`,
    `- Chiusure Annuali Storiche (${ctx.quotesCount} sedute in DB): ${yearlyQuoteLines}`,
    `- Storico Multiplo P/E degli ultimi anni: ${peHistLines}`,
    `- Storico Ricavi & Utili Annuali (ultimi anni):\n  | Anno | Ricavi | Utile Netto | Profit Margin |\n  | :--- | :--- | :--- | :--- |\n${revHistLines}`
  ].join('\n');

  const prompt = `### RUOLO SPECIALISTICO (${styleCfg.badge})
Agisci come un ${styleCfg.roleFocus}.
Il titolo sotto esame appartiene alla categoria azionaria: **${cat}** (${styleCfg.label} — classificazione: ${ctx.equityCategorySource === 'MANUAL' ? 'Manuale utente' : `Automatica${ctx.equityCategoryReason ? `: ${ctx.equityCategoryReason}` : ''}`}).

Analizza il titolo **${ctx.ticker}** (**${ctx.name}**) utilizzando rigorosamente i criteri propri dello stile **${styleCfg.label.toUpperCase()}**.

---

### 1. PREZZO ODIERNO & POSIZIONAMENTO DI MERCATO / WATCHLIST
${priceBlock}

### 2. TUTTI I DATI FONDAMENTALI
${fundamentalsBlock}

### 3. ANDAMENTO RISPETTO ALL'ULTIMA TRIMESTRALE
${quarterlyBlock}

### 4. STORICO DATI DEGLI ULTIMI ANNI
${historyBlock}

---

### ISTRUZIONI DI ANALISI SPECIFICHE PER CATEGORIA **${styleCfg.label.toUpperCase()}**
${styleCfg.evaluationCriteria.map((c, idx) => `${idx + 1}. ${c}`).join('\n')}

### DISCIPLINA METODOLOGICA OBBLIGATORIA (ANTI-BIAS & RIGORE ISTITUZIONALE)
- **No Bias Rialzista / No Ragionamento Circolare:** Non liquidare mai un calo post-trimestrale o multipli compressi come semplice *"sentiment"* o *"prese di beneficio"*. Nel caso di ciclici/growth ad alto multiplo, non usare un **Forward P/E** o **PEG** basso basato sull'EPS di consenso di picco per escludere un picco degli utili: argomenta come potrebbero comprimersi stime ed EPS in uno scenario di rallentamento.
- **Red Flag, Guidance Margini & Bilancio / Off-Balance-Sheet:** Controlla sempre eventuale compressione di Gross/Operating Margin rispetto allo storico, aumento del **Debito Totale** (**${fmtBigMoney(f.totalDebt, cur)}**) e possibili rischi di bilancio/fuori bilancio (guidance margine prossimo trimestre, impegni di fornitura/supply commitments, garanzie capex/data center, diluizione o concentrazione clienti). Se non presenti nello snapshot sopra, NON inventare cifre: segnalali come **verifiche critiche da confermare su Form 10-Q / Earnings Call**.
- **Allineamento Anno Fiscale (FY) vs Anno Solare (CY):** Esplicita l'eventuale sfasamento fiscale tra il periodo dell'ultima trimestrale e le chiusure annuali storiche, evitando di confrontare impropriamente un singolo trimestre (o il suo run-rate) con l'intero anno precedente.
- **Rischio Tecnico & Disciplina d'Ingresso:** Valuta il divario da SMA 50gg (${fmtPct(pc.pctVsSma50)}) e SMA 200gg (${fmtPct(pc.pctVsSma200)}). Se il titolo scambia sotto entrambe le medie, segnala il rischio di *"afferrare un coltello che cade"* e preferisci ingressi graduali a tranche/PAC o attesa di conferma tecnica rispetto a un ingresso all-in.

### FORMATO DI OUTPUT RICHIESTO (MARKDOWN)
1. **Sintesi Operativa / Rating:** **[STRONG BUY | BUY | ACCUMULATE | HOLD | WATCHLIST | SELL]** — Riassumi in una frase secca il rating, tenendo conto anche del rischio tecnico e dello scenario Bear al prezzo odierno (${sym} ${fmtNum(pc.currentPrice)}).
2. **Sintesi Profilo (${styleCfg.badge}) & Tesi vs Scetticismo del Mercato:** In 4-5 righe confronta la tesi fondamentale con ciò che il mercato sta effettivamente prezzando al ribasso (red flag reali vs eccessi).
3. **Analisi Fondamentale Specifica (${styleCfg.label}) & Red Flag di Bilancio/Guidance:** Valuta multipli (su EPS/FCF normalizzati vs consenso), evoluzione margini, FCF, variazione del **Debito Totale** e punti di attenzione da verificare su 10-Q / guidance.
4. **Lettura Storico Pluriennale (FY vs CY) & Ultima Trimestrale:** Analizza l'evoluzione pluriennale chiarendo l'allineamento fiscale FY/CY (incluso il run-rate attuale) e l'andamento del prezzo post-trimestrale (${qp && qp.changeSinceQuarterPct !== null ? fmtPct(qp.changeSinceQuarterPct) : 'N/D'}).
5. **VALUTAZIONE DEL PREZZO ODIERNO (${sym} ${fmtNum(pc.currentPrice)}) — MATRICE DI SENSIBILITÀ OBBLIGATORIA:**
   - **Tabella Scenari Bear / Base / Bull:**
     | Scenario | Assunzioni Chiave (EPS Normalizzato / Margini / Crescita) | Multiplo Target | Fair Value Stimato | Scarto vs Prezzo Odierno |
     | :--- | :--- | :--- | :--- | :--- |
     | **🐻 Bear Case (Stress)** | *(es. rallentamento capex / compressione margini)* | ...x | ${sym} ... | ...% |
     | **⚖️ Base Case** | *(scenario centrale normalizzato)* | ...x | ${sym} ... | ...% |
     | **🐂 Bull Case** | *(piena esecuzione stime consenso)* | ...x | ${sym} ... | ...% |
   - **Giudizio Esplicito sul Prezzo:** **[SOTTOVALUTATO / PREZZO EQUO (FAIR) / SOPRAVVALUTATO]** — Spiega chiaramente se a ${sym} ${fmtNum(pc.currentPrice)} il titolo è sottovalutato *solo* nel Base/Bull oppure anche nello stress test Bear.
   - **Esecuzione Tecnica & Livelli Watchlist:** Commenta il posizionamento rispetto a SMA 50/200gg (eventuale strategia PAC/tranche vs attesa inversione) e la coerenza di Stop Loss, Take Profit e Alert Watchlist.
6. **Rischi Principali & Verifiche 10-Q/Guidance (3-4 punti concreti)** & breve disclaimer finale (scopo illustrativo ed educativo, non consulenza finanziaria personalizzata).`;

  return {
    prompt,
    ticker: ctx.ticker,
    name: ctx.name,
    currency: cur,
    equityCategory: cat,
    equityCategorySource: ctx.equityCategorySource,
    styleLabel: styleCfg.label
  };
}

/**
 * Quantitative heuristic fallback when no external AI key is configured or provider fails.
 */
function generateHeuristicWatchlistStockAssessment(ctx) {
  const cat = ctx.equityCategory || 'VALUE';
  const styleCfg = STYLE_CONFIG[cat] || STYLE_CONFIG.VALUE;
  const f = ctx.fundamentals || {};
  const pc = ctx.priceContext || {};
  const qp = ctx.quarterlyPerformance;
  const cur = ctx.currency || 'USD';
  const sym = cur === 'USD' ? '$' : (cur === 'EUR' ? '€' : cur);

  const peTrail = f.trailingPE ?? ctx.asset?.pe ?? null;
  const peFwd = f.forwardPE ?? ctx.asset?.forwardPE ?? null;
  const effectivePe = (peFwd && peFwd > 0) ? peFwd : (peTrail && peTrail > 0 ? peTrail : null);
  const peg = f.pegRatio && f.pegRatio > 0 ? Number(f.pegRatio) : null;
  const divYield = f.dividendYield ?? (ctx.asset?.dividendYield > 0 ? ctx.asset.dividendYield : 0);

  // Quantitative valuation score relative to style
  let score = 0; // positive -> undervalued, negative -> overvalued
  const valuationReasons = [];

  if (cat === 'GROWTH') {
    if (peg !== null) {
      if (peg < 1.1) { score += 2; valuationReasons.push(`PEG Ratio attraente (${fmtNum(peg)}x < 1.1) rispetto alla crescita attesa`); }
      else if (peg > 1.8) { score -= 2; valuationReasons.push(`PEG Ratio tirato (${fmtNum(peg)}x > 1.8)`); }
      else { valuationReasons.push(`PEG Ratio equilibrato (${fmtNum(peg)}x)`); }
    }
    if (effectivePe) {
      if (effectivePe > 40) { score -= 1; valuationReasons.push(`Forward/Trailing P/E elevato (${fmtNum(effectivePe, 1)}x)`); }
      else if (effectivePe < 24) { score += 1; valuationReasons.push(`Multiplo P/E contenuto per un Growth (${fmtNum(effectivePe, 1)}x)`); }
    }
  } else if (cat === 'VALUE') {
    if (effectivePe) {
      if (effectivePe <= 13) { score += 2; valuationReasons.push(`P/E a sconto (${fmtNum(effectivePe, 1)}x)`); }
      else if (effectivePe > 20) { score -= 2; valuationReasons.push(`P/E sopra la soglia Value tipica (${fmtNum(effectivePe, 1)}x)`); }
    }
    if (f.priceToBook && f.priceToBook <= 1.5) {
      score += 1; valuationReasons.push(`Price/Book contenuto (${fmtNum(f.priceToBook, 2)}x)`);
    }
  } else if (cat === 'CICLICO') {
    if (f.priceToBook && f.priceToBook <= 1.6) { score += 1; valuationReasons.push(`P/B ciclico moderato (${fmtNum(f.priceToBook, 2)}x)`); }
    else if (f.priceToBook && f.priceToBook >= 4.5) { score -= 1; valuationReasons.push(`P/B elevato per un titolo ciclico (${fmtNum(f.priceToBook, 2)}x)`); }
    if (pc.pctFrom52wHigh !== null && pc.pctFrom52wHigh <= -20) {
      score += 1; valuationReasons.push(`Correzione significativa dai massimi 52w (${fmtPct(pc.pctFrom52wHigh)})`);
    } else if (pc.pctFrom52wHigh !== null && pc.pctFrom52wHigh >= -3) {
      score -= 1; valuationReasons.push(`Quotazione sui massimi 52w (${fmtPct(pc.pctFrom52wHigh)})`);
    }
  } else if (cat === 'DIFENSIVO') {
    if (divYield >= 3.5) { score += 1; valuationReasons.push(`Dividend Yield generoso (${fmtPct(divYield, false)})`); }
    if (effectivePe && effectivePe <= 18) { score += 1; valuationReasons.push(`P/E difensivo ragionevole (${fmtNum(effectivePe, 1)}x)`); }
    else if (effectivePe && effectivePe > 26) { score -= 2; valuationReasons.push(`Premio eccessivo sul P/E difensivo (${fmtNum(effectivePe, 1)}x)`); }
  }

  if (pc.upsideToMeanTargetPct !== null) {
    if (pc.upsideToMeanTargetPct >= 15) { score += 1; valuationReasons.push(`Upside vs target medio analisti pari a ${fmtPct(pc.upsideToMeanTargetPct)}`); }
    else if (pc.upsideToMeanTargetPct <= -5) { score -= 1; valuationReasons.push(`Prezzo sopra il target medio analisti (${fmtPct(pc.upsideToMeanTargetPct)})`); }
  }

  const isBelowBothSmas = (pc.pctVsSma50 !== null && pc.pctVsSma50 <= -3 && pc.pctVsSma200 !== null && pc.pctVsSma200 <= -3);
  if (isBelowBothSmas) {
    valuationReasons.push(`Rischio tecnico "falling knife": sotto SMA50 (${fmtPct(pc.pctVsSma50)}) e SMA200 (${fmtPct(pc.pctVsSma200)})`);
  }

  let verdict = 'PREZZO EQUO (FAIR)';
  if (score >= 2) verdict = 'POTENZIALMENTE SOTTOVALUTATO';
  else if (score <= -2) verdict = 'POTENZIALMENTE SOPRAVVALUTATO';

  let operationalRating = 'HOLD';
  let ratingNote = 'Valutazione equilibrata rispetto ai multipli correnti';
  if (score >= 3 && !isBelowBothSmas) {
    operationalRating = 'STRONG BUY';
    ratingNote = 'Multipli a forte sconto rispetto ai fondamentali e al consenso';
  } else if (score >= 2) {
    operationalRating = isBelowBothSmas ? 'ACCUMULATE' : 'BUY';
    ratingNote = isBelowBothSmas
      ? 'Valutazione attraente ma trend tecnico ribassista: preferire ingressi scaglionati (PAC/tranche)'
      : 'Rapporto rischio/rendimento favorevole al prezzo odierno';
  } else if (score === 1) {
    operationalRating = 'ACCUMULATE';
    ratingNote = 'Profilo interessante per ingressi graduali / PAC';
  } else if (score === -1) {
    operationalRating = 'WATCHLIST';
    ratingNote = 'Monitorare in attesa di un ritracciamento verso prezzi migliori';
  } else if (score <= -2) {
    operationalRating = 'SELL';
    ratingNote = 'Multipli tirati / premio eccessivo rispetto ai fondamentali';
  }

  // Bear / Base / Bull Sensitivity Matrix
  const epsRef = (f.forwardEps && f.forwardEps > 0) ? Number(f.forwardEps) : ((f.trailingEps && f.trailingEps > 0) ? Number(f.trailingEps) : null);
  const styleMult = cat === 'GROWTH' ? { bear: 18, base: 24, bull: 30 }
    : cat === 'CICLICO' ? { bear: 11, base: 14, bull: 17 }
    : cat === 'DIFENSIVO' ? { bear: 13, base: 16, bull: 19 }
    : { bear: 10, base: 13, bull: 16 };

  const curPx = Number(pc.currentPrice) || 0;
  let sensitivityRows = '';
  if (epsRef && curPx > 0) {
    const epsBear = epsRef * 0.72;
    const epsBase = epsRef * 0.92;
    const epsBull = epsRef * 1.05;
    const fvBear = epsBear * styleMult.bear;
    const fvBase = epsBase * styleMult.base;
    const fvBull = epsBull * styleMult.bull;
    const diffPct = (fv) => fmtPct(((fv - curPx) / curPx) * 100);
    sensitivityRows = `| **🐻 Bear Case (Stress)** | EPS normalizzato -28% (${sym} ${fmtNum(epsBear, 2)}) | ${styleMult.bear}x | **${sym} ${fmtNum(fvBear)}** | ${diffPct(fvBear)} |
| **⚖️ Base Case** | EPS prudenziale (${sym} ${fmtNum(epsBase, 2)}) | ${styleMult.base}x | **${sym} ${fmtNum(fvBase)}** | ${diffPct(fvBase)} |
| **🐂 Bull Case** | Piena esecuzione (${sym} ${fmtNum(epsBull, 2)}) | ${styleMult.bull}x | **${sym} ${fmtNum(fvBull)}** | ${diffPct(fvBull)} |`;
  } else if (curPx > 0) {
    const fvBear = curPx * 0.80;
    const fvBase = pc.targetMeanPrice || curPx;
    const fvBull = pc.targetHighPrice || (curPx * 1.20);
    const diffPct = (fv) => fmtPct(((fv - curPx) / curPx) * 100);
    sensitivityRows = `| **🐻 Bear Case (Stress)** | Compressione margini/domanda (-20%) | N/D | **${sym} ${fmtNum(fvBear)}** | ${diffPct(fvBear)} |
| **⚖️ Base Case** | Scenario centrale normalizzato | N/D | **${sym} ${fmtNum(fvBase)}** | ${diffPct(fvBase)} |
| **🐂 Bull Case** | Espansione multipli / consenso alto | N/D | **${sym} ${fmtNum(fvBull)}** | ${diffPct(fvBull)} |`;
  }

  const y1 = ctx.historicalPeriods?.['1Y']?.changePct;
  const y3 = ctx.historicalPeriods?.['3Y']?.changePct;
  const debtNote = (f.totalDebt && Number(f.totalDebt) > 0)
    ? `Debito Totale ${fmtBigMoney(f.totalDebt, cur)} (Debt/Equity ${fmtNum(f.debtToEquity, 1)}) — verificare nuove emissioni o impegni fuori bilancio su Form 10-Q.`
    : 'Verificare eventuali impegni di fornitura/capex fuori bilancio (10-Q) non visibili dallo snapshot sintetico.';

  return `## 🔎 Analisi AI Titolo in Watchlist — ${ctx.ticker} (${ctx.name})

**Categoria Azionaria:** ${styleCfg.badge} *(Sorgente: ${ctx.equityCategorySource === 'MANUAL' ? 'Manuale' : 'Automatica'})*
**Sintesi Operativa / Rating:** **${operationalRating}** — ${ratingNote} (${valuationReasons[0] || verdict})

### 1. Sintesi Profilo, Prezzo & Rischio Tecnico
- **Prezzo Odierno:** **${sym} ${fmtNum(pc.currentPrice)}** (1D: ${fmtPct(pc.dayChangePercent)})
- **Posizionamento Tecnico:** ${pc.pctFrom52wHigh !== null ? `${fmtPct(pc.pctFrom52wHigh)} dai massimi 52w` : 'N/D'} | vs SMA50: ${fmtPct(pc.pctVsSma50)} | vs SMA200: ${fmtPct(pc.pctVsSma200)}${isBelowBothSmas ? ' — ⚠️ *Rischio "falling knife": preferire PAC/tranche o attesa conferma*' : ''}
- **Storico Multi-Anno:** 1Y: **${fmtPct(y1)}** | 3Y: **${fmtPct(y3)}** | Market Cap: ${fmtBigMoney(f.marketCap, cur)}

### 2. Analisi Specifica (${styleCfg.label}) & Red Flag da Verificare
- **Multipli:** P/E Trailing ${fmtNum(peTrail, 1)}x | P/E Forward ${fmtNum(peFwd, 1)}x *(cautela su possibili picchi EPS di consenso)* | PEG ${fmtNum(peg, 2)}x | P/B ${fmtNum(f.priceToBook, 2)}x | EV/EBITDA ${fmtNum(f.enterpriseToEbitda, 2)}x
- **Redditività, Cassa & Bilancio:** Gross Margin ${fmtRatioPct(f.grossMargins)} | Operating Margin ${fmtRatioPct(f.operatingMargins)} | Profit Margin ${fmtRatioPct(f.profitMargins)} | ROE ${fmtRatioPct(f.returnOnEquity)} | FCF ${fmtBigMoney(f.freeCashflow, cur)} | Beta ${fmtNum(f.beta ?? ctx.asset?.beta, 2)} | Dividend Yield ${divYield ? fmtPct(divYield, false) : '0.00%'}
- **Controllo Debito / 10-Q / Guidance:** ${debtNote}

### 3. Andamento Rispetto all'Ultima Trimestrale (FY vs CY)
- ${qp ? `**${qp.quarter || 'Ultima Trimestrale'}** (chiusura ${qp.periodEndDate || 'N/D'}, pubb. ${qp.reportedDate || 'N/D'} — allineare eventuale sfasamento FY/CY con lo storico annuale): EPS ${qp.epsActual ?? 'N/D'} vs stima ${qp.epsEstimate ?? 'N/D'} (Sorpresa **${fmtPct(qp.surprisePercent)}**). Dal rilascio ad oggi il titolo ha registrato **${fmtPct(qp.changeSinceQuarterPct)}**.` : 'Dati trimestrali non ancora disponibili in cache.'}

### 4. Valutazione del Prezzo Odierno — Matrice Bear / Base / Bull
- **Giudizio Quantitativo:** **${verdict}**
${sensitivityRows ? `| Scenario | Assunzioni Chiave | Multiplo Target | Fair Value Stimato | Scarto vs Prezzo |
| :--- | :--- | :--- | :--- | :--- |
${sensitivityRows}` : ''}
- **Driver Principali:** ${valuationReasons.length > 0 ? valuationReasons.join('; ') : 'Valutazione neutrale in assenza di multipli estremi.'}
- **Riferimento Consenso Analisti:** ${pc.targetMeanPrice ? `Target medio ${sym} ${fmtNum(pc.targetMeanPrice)} (${fmtPct(pc.upsideToMeanTargetPct)} rispetto al prezzo odierno)` : 'Target analisti non disponibile.'}

*Le analisi fornite hanno scopo illustrativo ed educativo e non costituiscono consulenza finanziaria personalizzata.*`;
}

module.exports = {
  STYLE_CONFIG,
  STOCK_RATINGS,
  normalizeStockRating,
  extractStockAnalysisVerdict,
  getWatchlistEquitiesList,
  buildWatchlistStockContext,
  buildWatchlistStockAnalysisPrompt,
  generateHeuristicWatchlistStockAssessment
};
