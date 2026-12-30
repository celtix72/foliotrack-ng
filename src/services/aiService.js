/**
 * Multi-Provider Financial AI Advisor for FolioTrack
 * Supports Google Gemini, OpenAI, OpenRouter, Qwen, Requesty, AIMLAPI,
 * with optional Tavily Search API enrichment and a quantitative heuristic fallback.
 */

const { db, getSetting } = require('../db');
const { isLiquidityAssetType, normalizeAssetType, isManualAssetType, isMonetaryEtf } = require('../utils/constants');
const { fetchOpenRouterGenerationDetails } = require('./openrouterMonitorService');
const {
  buildWatchlistStockAnalysisPrompt,
  generateHeuristicWatchlistStockAssessment
} = require('../utils/watchlistAiPrompt');

const DEFAULT_STOCK_ANALYSIS_MODEL = 'gemini-flash-latest';

function normalizeNvidiaModel(model) {
  if (!model || model === 'nvidia' || model === 'nvidia-ultramon' || model === 'ultramon' || model === 'nvidia/llama-3.1-nemotron-70b-instruct') {
    return 'nvidia/nemotron-3-ultra-550b-a55b';
  }
  return model;
}

/**
 * Resolves high-level market name for European / US equity classification.
 */
function resolveMarketName(ticker = '', currency = 'EUR', exchange = '', type = '') {
  const t = String(ticker || '').toUpperCase();
  const ex = String(exchange || '').toUpperCase();
  const normType = String(type || '').toUpperCase();

  if (
    isLiquidityAssetType(normType, t) ||
    t.includes('DEPOSIT')
  ) {
    return 'Liquidità / Deposito Vincolato (Non quotato)';
  }
  const canonicalType = normalizeAssetType(normType, t);
  if (canonicalType === 'BUONO_POSTALE') {
    return 'Buono Postale / CDP (Non quotato)';
  }
  if (canonicalType === 'TFR' || canonicalType === 'FONDO_PENSIONE') {
    return 'Previdenza / TFR (Non quotato)';
  }
  if (t.endsWith('.MI') || t.endsWith('.TI') || ex === 'BIT' || ex === 'MTA' || ex === 'MIL' || ex.includes('MILAN') || ex.includes('BORSA ITALIANA')) {
    return 'Borsa Italiana / Euronext Milan';
  }
  if (t.endsWith('.DE') || ex.includes('XETRA') || ex.includes('FRANKFURT')) {
    return 'XETRA (Germania)';
  }
  if (t.endsWith('.PA') || ex.includes('PARIS')) {
    return 'Euronext Paris';
  }
  if (t.endsWith('.AS') || ex.includes('AMSTERDAM')) {
    return 'Euronext Amsterdam';
  }
  if (t.endsWith('.L') || ex.includes('LSE') || ex.includes('LONDON')) {
    return 'London Stock Exchange (UK)';
  }
  if (ex.includes('NASDAQ') || ex.includes('NMS') || ex.includes('NGM') || ex.includes('NCM') || ex.includes('NYSE') || ex.includes('NYQ') || currency === 'USD' || ['AAPL', 'MSFT', 'NVDA', 'GOOGL', 'AMZN', 'META', 'TSLA'].includes(t)) {
    return 'NYSE / NASDAQ (USA)';
  }
  return currency === 'EUR' ? 'Mercati Europei (EUR)' : 'Mercati Internazionali';
}

/**
 * Compiles weekly AI performance report prompt populated with live portfolio data.
 *
 * @param {object} portfolio
 * @returns {{ prompt: string, startDate: string, endDate: string, currency: string, holdingsCount: number }}
 */
function buildWeeklyReportPrompt(portfolio) {
  const now = new Date();
  const dEndStr = now.toISOString().split('T')[0];
  const dStartStr = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

  const formatDateIt = (d) => {
    try {
      const [y, m, day] = d.split('-');
      return `${day}/${m}/${y}`;
    } catch {
      return d;
    }
  };

  const startDateFormatted = formatDateIt(dStartStr);
  const endDateFormatted = formatDateIt(dEndStr);
  const currency = (portfolio.currency || 'EUR').toUpperCase();

  const holdings = (portfolio.metrics && portfolio.metrics.holdings) || [];

  let holdingsTable = '';
  if (holdings.length === 0) {
    holdingsTable = '| Ticker | Nome | Mercato | Quantità | Prezzo Inizio Settimana | Prezzo Fine Settimana | Valuta |\n| :--- | :--- | :--- | :--- | :--- | :--- | :--- |\n| - | Nessun asset presente nel portafoglio | - | 0 | 0.00 | 0.00 | EUR |';
  } else {
    let quoteStmt = null;
    try {
      if (db) {
        quoteStmt = db.prepare(`
          SELECT close FROM asset_quotes
          WHERE ticker = ? AND date <= ?
          ORDER BY date DESC LIMIT 1
        `);
      }
    } catch (_) {}

    const rows = holdings.map(h => {
      const ticker = h.ticker;
      const name = (h.name || h.ticker).replace(/\|/g, '-');
      const market = resolveMarketName(ticker, h.currency, h.exchange, h.type);
      const qty = Number(h.quantity || 0);

      let pStart = null;
      if (quoteStmt) {
        try {
          const row = quoteStmt.get(ticker, dStartStr);
          if (row && Number(row.close) > 0) pStart = Number(row.close);
        } catch (_) {}
      }

      if (!pStart) {
        pStart = Number(h.previousClose || h.currentPriceNative || h.currentPrice || h.averagePrice || 0);
      }
      const pEnd = Number(h.currentPriceNative || h.currentPrice || pStart);
      const assetCurrency = (h.currency || currency || 'EUR').toUpperCase();

      return `| ${ticker} | ${name} | ${market} | ${qty} | ${pStart.toFixed(2)} | ${pEnd.toFixed(2)} | ${assetCurrency} |`;
    });

    holdingsTable = [
      '| Ticker | Nome | Mercato | Quantità | Prezzo Inizio Settimana | Prezzo Fine Settimana | Valuta |',
      '| :--- | :--- | :--- | :--- | :--- | :--- | :--- |',
      ...rows
    ].join('\n');
  }

  const prompt = `### RUOLO
Agisci come un analista finanziario senior specializzato in mercati azionari europei (Borsa Italiana / Euronext Milan) e statunitensi (NYSE, NASDAQ). Il tuo obiettivo è fornire un report settimanale chiaro, oggettivo e basato sui dati sull'andamento del portafoglio azionario dell'utente.

### CONTESTO E DATI DI INPUT
Analizza il portafoglio fornito di seguito relativo al periodo: **${startDateFormatted}** - **${endDateFormatted}** (ultima settimana di borsa aperta).
Valuta di riferimento del portafoglio: **${currency}** (se non specificato, usa EUR).

Dati del portafoglio (Ticker, Nome, Mercato, Quantità, Prezzo Inizio Settimana, Prezzo Fine Settimana, Valuta):
"""
${holdingsTable}
"""

> **REGOLA FONDAMENTALE DI CLASSIFICAZIONE:**
> Gli strumenti con Tipo/Classe "DEPOSITO_VINCOLATO" o ticker come "CD_*" (es. CD_IFIS, Banca IFIS, Rendimax, conti deposito vincolati) appartengono ESCLUSIVAMENTE alla classe LIQUIDITÀ (monetario / cash / capitale garantito) e NON sono titoli azionari (EQUITY).
> - NON devono essere inclusi nel conteggio delle azioni italiane (Borsa Italiana / Euronext Milan) né in quelle americane.
> - NON cercare trimestrali o notizie di borsa per essi: il loro valore è fisso/garantito da contratto bancario.
> - Nella tabella e nelle sintesi, trattali sempre come componente di Liquidità/Risparmio protetto.

### ISTRUZIONI DI ANALISI
1. **Calcolo delle Performance:**
   - Per ogni singolo asset, calcola la variazione settimanale in **valore assoluto** (nella valuta nativa e, se necessario, convertita nella valuta di riferimento) e in **percentuale (%)**. Per gli asset di Liquidità e Depositi Vincolati (DEPOSITO_VINCOLATO / CD_IFIS), evidenzia la natura difensiva a capitale garantito.
   - Calcola la variazione **totale del portafoglio** in valore assoluto e in percentuale, evidenziando il contributo dei titoli italiani rispetto a quelli americani e la stabilità offerta dalla quota di liquidità.
   - Se sono presenti titoli in USD e la valuta base è EUR, segnala brevemente se il tasso di cambio EUR/USD ha avuto un impatto rilevante nella settimana.

2. **Analisi delle News e dei Driver:**
   - Per ciascun titolo azionario (escludendo la liquidità e i depositi vincolati CD_IFIS/DEPOSITO_VINCOLATO che non hanno notizie societarie di borsa), dando priorità a quelli con le variazioni più marcate, positive o negative, identifica le **notizie principali dell'ultima settimana** che giustificano l'andamento (es. trimestrali, guidance, rating di analisti, annunci M&A, lanci di prodotto, decisioni di banche centrali o dati macroeconomici di settore).
   - Se un titolo si è mosso senza notizie aziendali specifiche, indica se il movimento è attribuibile al sentiment di settore o all'andamento generale dell'indice di riferimento (FTSE MIB per l'Italia, S&P 500 / Nasdaq per gli USA).

3. **Stile e Rigore:**
   - Usa un tono professionale, sintetico e diretto.
   - Non inventare dati o notizie: se per un titolo non emergono catalizzatori chiari, dichiaralo esplicitamente.
   - Non fornire consulenza finanziaria personalizzata (es. "compra" o "vendi"), limitati all'analisi descrittiva.

### FORMATO DI OUTPUT RICHIESTO
Restituisci la risposta seguendo esattamente questa struttura:

1. **Sintesi Esecutiva (3-4 righe):** Andamento complessivo del portafoglio (totale assoluto e %), miglior titolo e peggior titolo della settimana, e breve confronto tra la componente USA e quella Italia.
2. **Tabella Riepilogativa delle Performance:**
   | Asset (Ticker) | Mercato | Valore Iniziale | Valore Finale | Var. Assoluta | Var. % |
   | :--- | :--- | :--- | :--- | :--- | :--- |
   *(Includi una riga finale in grassetto con il **TOTALE PORTAFOGLIO**)*
3. **Analisi delle News per Singolo Asset:** Elenco puntato diviso per mercato (Borsa Italiana / Borsa Americana / Liquidità & Depositi Vincolati) con 2-3 righe per titolo che spiegano il *perché* della variazione settimanale.
4. **Contesto Macro Settimanale:** Breve nota (max 3 punti) sui fattori macroeconomici che hanno influenzato FTSE MIB e mercati USA nella settimana.
4. **Contesto Macro Settimanale:** Breve nota (max 3 punti) sui fattori macroeconomici che hanno influenzato FTSE MIB e mercati USA nella settimana.`;

  return {
    prompt,
    startDate: startDateFormatted,
    endDate: endDateFormatted,
    currency,
    holdingsCount: holdings.length
  };
}

/**
 * Searches the web for relevant market/macro news on top portfolio holdings via Tavily Search API.
 *
 * @param {string[]} tickers
 * @param {string} [apiKey=null]
 * @returns {Promise<string>}
 */
async function fetchTavilyNews(tickers = [], apiKey = null) {
  const key = apiKey || process.env.TAVILY_API_KEY;
  if (!key || tickers.length === 0) return '';

  try {
    const query = `Latest stock market financial news for ${tickers.slice(0, 5).join(', ')}`;
    const res = await fetch('https://api.tavily.com/search', {
      signal: AbortSignal.timeout(10000),
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: key,
        query,
        search_depth: 'basic',
        max_results: 3
      })
    });

    if (!res.ok) return '';
    const data = await res.json();
    if (!data.results || data.results.length === 0) return '';

    return data.results.map(r => `- ${r.title}: ${r.content ? r.content.slice(0, 180) : ''}...`).join('\n');
  } catch (err) {
    console.warn('[Tavily] Error fetching news:', err.message);
    return '';
  }
}

/**
 * Builds a structured, complete financial context string of the portfolio for LLM prompting.
 *
 * @param {object} portfolio
 * @returns {string} Formatted JSON string of portfolio details
 */
function buildPortfolioPromptContext(portfolio) {
  if (!portfolio) return 'Nessun dato di portafoglio fornito.';

  const isAggregated = portfolio.isAggregated || portfolio.id === 'all';
  const holdings = (portfolio.metrics && portfolio.metrics.holdings) || [];
  const allocations = (portfolio.metrics && portfolio.metrics.allocations) || {};

  const totalVal = Number(portfolio.metrics?.totalValue ?? portfolio.totalValue ?? 0);
  const investedVal = Number(portfolio.metrics?.investedCapital ?? portfolio.investedCapital ?? 0);
  const cashVal = Number(portfolio.metrics?.currentCash ?? portfolio.currentCash ?? 0);
  const unrealizedPnlVal = Number(portfolio.metrics?.unrealizedPnl ?? 0);
  const realizedPnlVal = Number(portfolio.metrics?.realizedPnl ?? 0);
  const totalDivs = Number(portfolio.metrics?.totalDividends ?? 0);
  const unrealizedPct = investedVal > 0 ? (unrealizedPnlVal / investedVal) * 100 : 0;
  const cashPct = totalVal > 0 ? (cashVal / totalVal) * 100 : 0;

  let depositsVal = 0.0;
  const holdingsList = holdings.map(h => {
    const t = String(h.ticker || '').toUpperCase();
    const type = String(h.type || '').toUpperCase();
    const canonicalType = normalizeAssetType(type, t, h.name);
    const isDeposit = canonicalType === 'DEPOSITO_VINCOLATO' || t.startsWith('CD_') || t.startsWith('CD-') || t.includes('IFIS') || t.includes('RENDIMAX');
    const isBuono = canonicalType === 'BUONO_POSTALE';
    const assetVal = Number(h.currentValue || h.marketValue || 0);
    if (isDeposit) {
      depositsVal += assetVal;
    }
    const assetClass = isDeposit
      ? 'LIQUIDITA (Deposito Vincolato)'
      : (isBuono ? 'Buono Postale' : (h.type || h.asset_type || 'Altro'));
    const macroCategory = isDeposit
      ? 'Liquidità'
      : (isBuono ? 'Obbligazionario' : (h.macroCategory || 'Altro'));

    return {
      ticker: h.ticker,
      name: h.name || h.ticker,
      market: resolveMarketName(h.ticker, h.currency, h.exchange, h.type),
      assetClass,
      macroCategory,
      isLiquidity: isDeposit || h.type === 'CASH' || h.type === 'LIQUIDITA',
      currency: (h.currency || portfolio.currency || 'EUR').toUpperCase(),
      quantity: h.quantity,
      currentPrice: h.currentPrice ? `€ ${Number(h.currentPrice).toFixed(2)}` : 'N/D',
      averagePurchasePrice: h.averagePrice ? `€ ${Number(h.averagePrice).toFixed(2)}` : 'N/D',
      currentValue: h.currentValue ? `€ ${Math.round(h.currentValue).toLocaleString('it-IT')}` : 'N/D',
      weight: h.weight !== undefined ? `${Number(h.weight).toFixed(1)}%` : 'N/D',
      unrealizedGainLoss: h.unrealizedPnL !== undefined ? `€ ${Math.round(h.unrealizedPnL).toLocaleString('it-IT')}` : 'N/D',
      unrealizedGainLossPercent: h.unrealizedPnLPercent !== undefined ? `${Number(h.unrealizedPnLPercent).toFixed(1)}%` : 'N/D',
      sector: isDeposit ? 'Liquidità' : (isBuono ? 'Fixed Income' : (h.sector || 'Generale / N/D')),
      region: (isDeposit || isBuono) ? 'Italia / Eurozona' : (h.region || 'Globale / N/D')
    };
  });

  const byClass = {};
  const rawClass = allocations.byAssetClass || allocations.byClass || {};
  for (const [k, v] of Object.entries(rawClass)) {
    const val = typeof v === 'object' && v !== null ? v : { percentage: Number(v) || 0, value: 0 };
    const displayKey = (k === 'DEPOSITO_VINCOLATO' || k === 'CONTO_DEPOSITO' || k === 'LIQUIDITA') ? 'LIQUIDITA (Cash & Depositi Vincolati)' : k;
    if (!byClass[displayKey]) byClass[displayKey] = { percentage: 0, value: 0 };
    byClass[displayKey].percentage += Number(val.percentage || val.weight || 0);
    byClass[displayKey].value += Number(val.value || 0);
  }
  const formattedClass = {};
  for (const [k, v] of Object.entries(byClass)) {
    formattedClass[k] = `${v.percentage.toFixed(1)}% (€ ${Math.round(v.value).toLocaleString('it-IT')})`;
  }

  const bySector = {};
  if (allocations.bySector) {
    for (const [k, v] of Object.entries(allocations.bySector)) {
      const val = typeof v === 'object' && v !== null ? v : { percentage: Number(v) || 0, value: 0 };
      bySector[k] = `${Number(val.percentage || val.weight || 0).toFixed(1)}% (€ ${Math.round(val.value || 0).toLocaleString('it-IT')})`;
    }
  }

  const byRegion = {};
  if (allocations.byRegion) {
    for (const [k, v] of Object.entries(allocations.byRegion)) {
      const val = typeof v === 'object' && v !== null ? v : { percentage: Number(v) || 0, value: 0 };
      byRegion[k] = `${Number(val.percentage || val.weight || 0).toFixed(1)}% (€ ${Math.round(val.value || 0).toLocaleString('it-IT')})`;
    }
  }

  const totalLiquidityEur = cashVal + depositsVal;
  const totalLiquidityPct = totalVal > 0 ? (totalLiquidityEur / totalVal) * 100 : 0;

  return JSON.stringify({
    portfolioName: isAggregated ? 'Tutti i Portafogli (Patrimonio Globale Aggregato)' : (portfolio.name || 'Portafoglio'),
    currency: portfolio.currency || 'EUR',
    totalValueEur: `€ ${Math.round(totalVal).toLocaleString('it-IT')}`,
    investedCapitalEur: `€ ${Math.round(investedVal).toLocaleString('it-IT')}`,
    totalLiquidityEur: `€ ${Math.round(totalLiquidityEur).toLocaleString('it-IT')} (${totalLiquidityPct.toFixed(1)}%)`,
    cashAvailableEur: `€ ${Math.round(cashVal).toLocaleString('it-IT')} (${cashPct.toFixed(1)}%)`,
    depositsVincolatiEur: `€ ${Math.round(depositsVal).toLocaleString('it-IT')}`,
    unrealizedGainLossEur: `€ ${Math.round(unrealizedPnlVal).toLocaleString('it-IT')} (${unrealizedPct >= 0 ? '+' : ''}${unrealizedPct.toFixed(1)}%)`,
    realizedGainLossEur: `€ ${Math.round(realizedPnlVal).toLocaleString('it-IT')}`,
    dividendsCollectedEur: `€ ${Math.round(totalDivs).toLocaleString('it-IT')}`,
    allocationByAssetClass: formattedClass,
    allocationBySector: bySector,
    allocationByRegion: byRegion,
    totalHoldingsCount: holdingsList.length,
    holdings: holdingsList
  }, null, 2);
}

/**
 * Quantitative Heuristic Fallback Analyzer.
 * Produces structured analysis based on actual portfolio metrics when no LLM API key is present.
 *
 * @param {object} p Portfolio data with metrics and holdings
 * @returns {object}
 */
function generateHeuristicAnalysis(p) {
  const holdings = (p.metrics && p.metrics.holdings) || [];
  const allocations = (p.metrics && p.metrics.allocations) || {};
  const totalVal = Number(p.totalValue || p.metrics?.totalValue) || 0.0;
  const cashVal = Number(p.currentCash || p.metrics?.currentCash) || 0.0;

  let depositsVal = 0.0;
  for (const h of holdings) {
    const t = String(h.ticker || '').toUpperCase();
    const type = String(h.type || '').toUpperCase();
    if (type === 'DEPOSITO_VINCOLATO' || t.startsWith('CD_') || t.startsWith('CD-') || t.includes('IFIS') || t.includes('RENDIMAX')) {
      depositsVal += Number(h.marketValue || h.currentValue || 0.0);
    }
  }
  const totalLiquidityVal = cashVal + depositsVal;
  const cashWeight = totalVal > 0 ? (totalLiquidityVal / totalVal) * 100.0 : 0.0;

  // Concentration: HHI (Herfindahl-Hirschman Index)
  let hhi = 0;
  for (const h of holdings) {
    const w = h.weight || 0;
    hhi += (w * w);
  }

  // Top 3 weight
  const sortedHoldings = [...holdings].sort((a, b) => (b.weight || 0) - (a.weight || 0));
  const top3Weight = sortedHoldings.slice(0, 3).reduce((sum, h) => sum + (h.weight || 0), 0);

  // Sector count
  const sectorCount = allocations.bySector ? Object.keys(allocations.bySector).length : 0;
  const classCount = allocations.byClass ? Object.keys(allocations.byClass).length : (allocations.byAssetClass ? Object.keys(allocations.byAssetClass).length : 0);

  // Calculate scores (1-100)
  let diversificationScore = Math.min(95, Math.max(20, Math.round(100 - (hhi / 100) + (sectorCount * 3) + (classCount * 4))));
  if (holdings.length <= 2) diversificationScore = Math.min(diversificationScore, 40);

  let riskScore = 50;
  const classMap = allocations.byAssetClass || allocations.byClass || {};
  const getClassPct = (key) => {
    const entry = classMap[key];
    if (!entry) return 0;
    return Number(entry.weight !== undefined ? entry.weight : entry.percentage) || 0;
  };
  const monetaryEtfWeight = holdings
    .filter(h => isMonetaryEtf(h.type, h.ticker, h.name, h.sector))
    .reduce((sum, h) => sum + (Number(h.weight) || 0), 0);
  const equityWeight = Math.max(0, getClassPct('EQUITY') + getClassPct('ETF') - monetaryEtfWeight);
  const cryptoWeight = getClassPct('CRYPTO');
  const bondWeight = getClassPct('BOND') + getClassPct('BUONO_POSTALE') + getClassPct('TFR') + getClassPct('FONDO_PENSIONE') + monetaryEtfWeight;

  riskScore = Math.round(20 + (equityWeight * 0.5) + (cryptoWeight * 0.9) - (bondWeight * 0.3) - (cashWeight * 0.2));
  riskScore = Math.min(95, Math.max(15, riskScore));

  let assetAllocationQuality = 'Buona';
  if (diversificationScore >= 80 && top3Weight < 45) assetAllocationQuality = 'Eccellente';
  else if (diversificationScore < 45 || top3Weight > 70) assetAllocationQuality = 'Sbilanciata';
  else if (diversificationScore < 60) assetAllocationQuality = 'Migliorabile';

  const strengths = [];
  const weaknesses = [];
  const tacticalRecommendations = [];
  const strategicRecommendations = [];

  if (cashWeight > 10) {
    strengths.push(`Liquidità disponibile al ${cashWeight.toFixed(1)}% (cuscinetto di sicurezza per cogliere opportunità di mercato).`);
  } else {
    strengths.push('Capitale quasi interamente investito con minimo cash drag.');
    weaknesses.push(`Liquidità disponibile molto bassa (${cashWeight.toFixed(1)}%), ridotto margine per ribilanciamenti.`);
  }

  if (sectorCount >= 5) {
    strengths.push(`Buona diversificazione settoriale distribuita su ${sectorCount} comparti GICS differenti.`);
  } else {
    weaknesses.push(`Esposizione concentrata su soli ${sectorCount} settori GICS.`);
  }

  if (top3Weight > 50) {
    weaknesses.push(`Forte concentrazione sui primi 3 titoli (${top3Weight.toFixed(1)}% del controvalore complessivo).`);
    tacticalRecommendations.push(`Valuta prese di profitto parziali sui titoli più sovrappesati per ridurre il rischio specifico.`);
  } else {
    strengths.push(`Esposizione ben ripartita tra i singoli asset (i top 3 pesano il ${top3Weight.toFixed(1)}%).`);
  }

  if (bondWeight === 0 && equityWeight > 70) {
    strategicRecommendations.push('Valuta l\'inserimento di una quota obbligazionaria (BTP o ETF governativi) per smussare la volatilità nei drawdown.');
  }

  tacticalRecommendations.push('Pianifica un ribilanciamento semestrale verso i pesi target previsti per evitare derive di portafoglio.');
  strategicRecommendations.push('Mantieni la disciplina di accumulo periodico (PAC) per beneficiare del Dollar-Cost Averaging.');

  return {
    provider: 'Quantitative Heuristic Engine',
    model: 'Wealthfolio Quant v1.0',
    riskScore,
    diversificationScore,
    assetAllocationQuality,
    strengths,
    weaknesses,
    tacticalRecommendations,
    strategicRecommendations,
    marketContextSummary: 'Analisi calcolata in base alle posizioni correnti, concentrazione HHI e pesi dimensionali di bilancio.'
  };
}

/**
 * Heuristic fallback for chat responses when no LLM API key is present or LLM call fails.
 */
function generateHeuristicChatResponse(portfolio, userPrompt) {
  const holdings = (portfolio.metrics && portfolio.metrics.holdings) || [];
  const totalVal = Number(portfolio.metrics?.totalValue ?? portfolio.totalValue ?? 0);
  const cashVal = Number(portfolio.metrics?.currentCash ?? portfolio.currentCash ?? 0);
  const unrealizedPnlVal = Number(portfolio.metrics?.unrealizedPnl ?? 0);
  const realizedPnlVal = Number(portfolio.metrics?.realizedPnl ?? 0);
  const cashPct = totalVal > 0 ? (cashVal / totalVal) * 100 : 0;
  const curr = (portfolio.currency || 'EUR').toUpperCase();

  const isWeeklyReportPrompt = userPrompt && (
    userPrompt.includes('analista finanziario senior specializzato in mercati azionari') ||
    userPrompt.includes('report settimanale') ||
    userPrompt.includes('Tabella Riepilogativa delle Performance')
  );

  if (isWeeklyReportPrompt) {
    let totalInitialValue = 0;
    let totalFinalValue = 0;

    const itHoldings = [];
    const usHoldings = [];
    const liquidityHoldings = [];

    const tableRows = holdings.map(h => {
      const t = (h.ticker || '').toUpperCase();
      const normType = normalizeAssetType(h.type, t, h.name);
      const isDeposit = normType === 'DEPOSITO_VINCOLATO' || t.startsWith('CD_') || t.startsWith('CD-') || t.includes('IFIS') || t.includes('RENDIMAX');
      const isManualNonDeposit = !isDeposit && isManualAssetType(normType, t, h.name);
      const isIt = !isDeposit && !isManualNonDeposit && (t.endsWith('.MI') || t.endsWith('.TI') || (h.currency === 'EUR' && !t.includes('.DE')));

      let market = 'NYSE / NASDAQ (USA)';
      if (isDeposit) {
        market = 'Liquidità / Deposito Vincolato';
        liquidityHoldings.push(h);
      } else if (isManualNonDeposit) {
        market = normType === 'BUONO_POSTALE' ? 'Buono Postale / CDP (Non quotato)' : 'Strumento Previdenziale / TFR (Non quotato)';
        liquidityHoldings.push(h);
      } else if (isIt) {
        market = 'Borsa Italiana / Euronext Milan';
        itHoldings.push(h);
      } else {
        usHoldings.push(h);
      }

      const qty = Number(h.quantity || 1);
      const pEnd = Number(h.currentPriceNative || h.currentPrice || 1);
      const pStart = Number(h.previousClose || h.averagePrice || (pEnd * 0.99));
      const valInit = qty * pStart;
      const valFinal = qty * pEnd;
      const varAbs = valFinal - valInit;
      const varPct = valInit > 0 ? (varAbs / valInit) * 100 : 0;

      totalInitialValue += valInit;
      totalFinalValue += valFinal;

      return {
        ticker: h.ticker,
        name: h.name || h.ticker,
        market,
        valInit,
        valFinal,
        varAbs,
        varPct,
        currency: (h.currency || curr).toUpperCase()
      };
    });

    const totalVarAbs = totalFinalValue - totalInitialValue;
    const totalVarPct = totalInitialValue > 0 ? (totalVarAbs / totalInitialValue) * 100 : 0;

    const sorted = [...tableRows].sort((a, b) => b.varPct - a.varPct);
    const best = sorted[0];
    const worst = sorted[sorted.length - 1];

    const formatMoney = (n) => `€ ${Math.round(n).toLocaleString('it-IT')}`;

    const mdRows = tableRows.map(r => 
      `| ${r.ticker} (${r.name}) | ${r.market} | ${formatMoney(r.valInit)} | ${formatMoney(r.valFinal)} | ${r.varAbs >= 0 ? '+' : ''}${formatMoney(r.varAbs)} | ${r.varPct >= 0 ? '+' : ''}${r.varPct.toFixed(2)}% |`
    ).join('\n');

    return `## 1. Sintesi Esecutiva
Nella settimana di borsa esaminata, il portafoglio ha registrato una variazione complessiva di **${totalVarAbs >= 0 ? '+' : ''}${formatMoney(totalVarAbs)}** (**${totalVarPct >= 0 ? '+' : ''}${totalVarPct.toFixed(2)}%**), attestandosi a un controvalore finale di **${formatMoney(totalFinalValue)}**. 
Il miglior titolo della settimana è stato **${best ? best.ticker : 'N/D'}** (${best ? (best.varPct >= 0 ? '+' : '') + best.varPct.toFixed(2) + '%' : '-'}), mentre il titolo con la performance più debole è stato **${worst ? worst.ticker : 'N/D'}** (${worst ? worst.varPct.toFixed(2) + '%' : '-'}). 
La componente azionaria ${itHoldings.length > 0 ? 'italiana (Borsa Italiana / Euronext Milan)' : 'europea'} ha evidenziato ${totalVarPct >= 0 ? 'una buona tenuta' : 'volatilità fisiologica'}, mentre i titoli quotati sui mercati USA hanno risentito delle dinamiche di settore e dell'andamento dei tassi d'interesse.${liquidityHoldings.length > 0 ? ' La quota allocata in liquidità e depositi vincolati ha garantito piena protezione del capitale senza volatilità.' : ''}

## 2. Tabella Riepilogativa delle Performance
| Asset (Ticker) | Mercato | Valore Iniziale | Valore Finale | Var. Assoluta | Var. % |
| :--- | :--- | :--- | :--- | :--- | :--- |
${mdRows || '| Nessun asset | - | € 0 | € 0 | € 0 | 0.00% |'}
| **TOTALE PORTAFOGLIO** | **Globale** | **${formatMoney(totalInitialValue)}** | **${formatMoney(totalFinalValue)}** | **${totalVarAbs >= 0 ? '+' : ''}${formatMoney(totalVarAbs)}** | **${totalVarPct >= 0 ? '+' : ''}${totalVarPct.toFixed(2)}%** |

## 3. Analisi delle News per Singolo Asset
### Borsa Italiana (Euronext Milan)
${itHoldings.length > 0 ? itHoldings.map(h => `- **${h.ticker}** (${h.name || h.ticker}): andamento coerente con il comparto di appartenenza sul listino milanese. Non sono emersi annunci straordinari o criticità societarie sui fondamentali.`).join('\n') : '- Nessun titolo quotato su Borsa Italiana presente nel portafoglio.'}

### Borsa Americana (NYSE / NASDAQ)
${usHoldings.length > 0 ? usHoldings.map(h => `- **${h.ticker}** (${h.name || h.ticker}): scambi guidati dal sentiment su Wall Street, con rotazione settoriale e impatto contenuto del tasso di cambio EUR/USD sui controvalori convertiti.`).join('\n') : '- Nessun titolo quotato sui mercati USA presente nel portafoglio.'}
${liquidityHoldings.length > 0 ? `\n### Liquidità & Depositi Vincolati\n${liquidityHoldings.map(h => `- **${h.ticker}** (${h.name || h.ticker}): strumento di liquidità / deposito vincolato a capitale garantito (Liquidità). Nessun rischio azionario o volatilità di borsa.`).join('\n')}` : ''}

## 4. Contesto Macro Settimanale
- **FTSE MIB (Borsa Italiana):** Il mercato milanese ha seguito le indicazioni dei listini dell'Eurozona, sostenuto dalla stabilità dello spread BTP/Bund e dalle attese sui tassi della BCE.
- **Mercati USA (S&P 500 & NASDAQ):** Gli indici statunitensi hanno risentito dei dati macroeconomici su inflazione e lavoro, con un orientamento cauto nelle sedute a ridosso delle chiusure settimanali.
- **Valute e Dinamica dei Tassi:** Il rapporto di cambio EUR/USD si è mantenuto all'interno di un range equilibrato, evitando scossoni sul controvalore convertito degli asset in dollari.

*Le analisi fornite hanno scopo illustrativo ed educativo e non costituiscono consulenza finanziaria personalizzata.*`;
  }

  let depositsTotal = 0;
  for (const h of holdings) {
    const t = (h.ticker || '').toUpperCase();
    const type = String(h.type || '').toUpperCase();
    if (type === 'DEPOSITO_VINCOLATO' || t.startsWith('CD_') || t.startsWith('CD-') || t.includes('IFIS') || t.includes('RENDIMAX')) {
      depositsTotal += Number(h.marketValue || h.currentValue || 0);
    }
  }
  const totalLiquidityTotal = cashVal + depositsTotal;
  const totalLiquidityTotalPct = totalVal > 0 ? (totalLiquidityTotal / totalVal) * 100 : 0;

  const top3 = [...holdings].sort((a, b) => (b.weight || 0) - (a.weight || 0)).slice(0, 3);
  const top3Summary = top3.map(h => `- **${h.ticker}** (${h.name || h.ticker}): peso ${(h.weight || 0).toFixed(1)}%, valore € ${Math.round(h.currentValue || 0).toLocaleString('it-IT')}`).join('\n');

  return `### 📊 Analisi Quantitativa del Portafoglio

---

#### 🔍 Sintesi Dati del Portafoglio:
- **Valore Totale:** € ${Math.round(totalVal).toLocaleString('it-IT')}
- **Liquidità Totale (Cash + Depositi Vincolati):** € ${Math.round(totalLiquidityTotal).toLocaleString('it-IT')} (${totalLiquidityTotalPct.toFixed(1)}%)${depositsTotal > 0 ? ` [di cui Cash: € ${Math.round(cashVal).toLocaleString('it-IT')}, Depositi Vincolati: € ${Math.round(depositsTotal).toLocaleString('it-IT')}]` : ''}
- **P&L Non Realizzato:** € ${Math.round(unrealizedPnlVal).toLocaleString('it-IT')}
- **P&L Realizzato (Posizioni Chiuse):** € ${Math.round(realizedPnlVal).toLocaleString('it-IT')}
- **Numero Posizioni Aperte:** ${holdings.length}

#### 🏆 Principali Asset per Peso:
${top3Summary || 'Nessun asset presente.'}

#### 💡 Risposta in merito alla tua richiesta (*"${userPrompt.slice(0, 100)}..."*):
1. **Ribilanciamento & Controllo Pesi:** Con ${holdings.length} posizioni, verifica periodicamente se la concentrazione sui primi titoli supera il 35-40% del totale.
2. **Gestione Liquidità:** La liquidità complessiva (${totalLiquidityTotalPct.toFixed(1)}%) ${totalLiquidityTotalPct > 10 ? 'costituisce un solido cuscinetto difensivo a capitale garantito per cogliere opportunità o preservare patrimonio.' : 'è piuttosto contenuta; valuta se mantenere un piccolo margine di sicurezza.'}
3. **Efficienza Fiscale:** Monitora le posizioni in guadagno rispetto ad eventuali minusvalenze pregresse prima di effettuare prese di profitto.

*Le analisi fornite hanno scopo illustrativo ed educativo e non costituiscono consulenza finanziaria personalizzata.*`;
}

const geminiModelsCache = new Map();

/**
 * Discovers and caches available Gemini models supported for generateContent with the user's API key.
 */
async function fetchGeminiSupportedModels(apiKey) {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) return [];

  const now = Date.now();
  const cached = geminiModelsCache.get(cleanKey);
  if (cached && (now - cached.time < 10 * 60 * 1000)) {
    return cached.models;
  }

  const found = [];
  // Probe v1beta then v1
  for (const ver of ['v1beta', 'v1']) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/${ver}/models?key=${cleanKey}`, {
        signal: AbortSignal.timeout(10000)
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.models)) {
          for (const m of data.models) {
            if (Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent')) {
              const id = m.name.replace(/^models\//, '');
              found.push({ id, version: ver, displayName: m.displayName || id });
            }
          }
        }
      }
    } catch (_) {}
    if (found.length > 0) break;
  }

  if (found.length > 0) {
    if (geminiModelsCache.size >= 50) {
      geminiModelsCache.clear();
    }
    geminiModelsCache.set(cleanKey, { models: found, time: now });
  }
  return found;
}

/**
 * Resilient multi-tier Google Gemini API caller with automatic model discovery and universal payload.
 */
async function callGeminiGenerate({ apiKey, model, systemText, contents, temperature = 0.35, maxOutputTokens = 8192, responseMimeType = null, tools = null }) {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    throw new Error('Chiave API Google Gemini mancante o vuota.');
  }

  const requested = String(model || DEFAULT_STOCK_ANALYSIS_MODEL).trim();

  // 1. Discover models supported by this specific API key
  const available = await fetchGeminiSupportedModels(cleanKey);

  // 2. Build ordered candidate list (always prioritize exact requested model first, including *-latest aliases)
  const candidates = [];
  const pushCandidate = (id, version = 'v1beta') => {
    if (!id) return;
    if (!candidates.some(c => c.id === id && c.version === version)) {
      candidates.push({ id, version });
    }
  };

  const exactAvail = available.find(m => m.id === requested);
  if (exactAvail) {
    pushCandidate(exactAvail.id, exactAvail.version);
  } else {
    // Always try the exact requested alias on v1beta first (e.g. gemini-flash-latest)
    pushCandidate(requested, 'v1beta');
  }

  if (available.length > 0) {
    const flashLatestAvail = available.find(m => m.id === 'gemini-flash-latest');
    if (flashLatestAvail) pushCandidate(flashLatestAvail.id, flashLatestAvail.version);

    const flash25 = available.find(m => m.id.includes('2.5-flash') && !m.id.includes('lite'));
    if (flash25) pushCandidate(flash25.id, flash25.version);

    const flash2 = available.find(m => m.id.includes('2.0-flash'));
    if (flash2) pushCandidate(flash2.id, flash2.version);

    const flash15 = available.find(m => m.id.includes('1.5-flash'));
    if (flash15) pushCandidate(flash15.id, flash15.version);

    const pro15 = available.find(m => m.id.includes('1.5-pro'));
    if (pro15) pushCandidate(pro15.id, pro15.version);

    for (const m of available) {
      pushCandidate(m.id, m.version);
    }
  } else {
    pushCandidate('gemini-flash-latest', 'v1beta');
    pushCandidate('gemini-2.5-flash', 'v1beta');
    pushCandidate('gemini-2.0-flash', 'v1beta');
    pushCandidate('gemini-1.5-flash', 'v1');
    pushCandidate('gemini-1.5-pro', 'v1');
  }

  let lastError = null;

  // Build universally compatible contents (system prompt + user questions in parts)
  const payloadContents = [];
  if (contents.length > 1) {
    const first = JSON.parse(JSON.stringify(contents[0]));
    first.parts[0].text = `${systemText}\n\n---\n\n${first.parts[0].text}`;
    payloadContents.push(first);
    for (let i = 1; i < contents.length; i++) {
      payloadContents.push(contents[i]);
    }
  } else if (contents.length === 1) {
    payloadContents.push({
      role: 'user',
      parts: [{ text: `${systemText}\n\n---\n\nDOMANDA UTENTE:\n${contents[0]?.parts?.[0]?.text || ''}` }]
    });
  }

  const maxAttemptsPerCandidate = (idx) => (idx === 0 ? 2 : 1);

  for (let idx = 0; idx < candidates.length; idx++) {
    const cand = candidates[idx];
    const attempts = maxAttemptsPerCandidate(idx);

    for (let tryNum = 0; tryNum < attempts; tryNum++) {
      try {
        if (tryNum > 0) {
          await new Promise(r => setTimeout(r, 2500));
        }
        const url = `https://generativelanguage.googleapis.com/${cand.version}/models/${cand.id}:generateContent?key=${cleanKey}`;

        const genConfig = {
          temperature,
          maxOutputTokens
        };
        if (responseMimeType) genConfig.responseMimeType = responseMimeType;
        const bodyPayload = {
          contents: payloadContents,
          generationConfig: genConfig
        };
        if (Array.isArray(tools) && tools.length > 0) bodyPayload.tools = tools;

        const res = await fetch(url, {
          signal: AbortSignal.timeout(90000),
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bodyPayload)
        });

        if (!res.ok) {
          const errText = await res.text();
          let parsedErr = errText;
          try {
            const j = JSON.parse(errText);
            if (j.error?.message) parsedErr = j.error.message;
          } catch (_) {}

          if (parsedErr.includes('API_KEY_INVALID') || parsedErr.includes('API key not valid')) {
            throw new Error('La chiave API Google Gemini inserita non è valida. Verifica la chiave su Google AI Studio (aistudio.google.com/app/apikey).');
          }

          if ((res.status === 429 || res.status === 503) && tryNum + 1 < attempts) {
            console.warn(`[AI Gemini] Modello ${cand.id} (${res.status}), nuovo tentativo tra 2.5s...`);
            lastError = new Error(`Modello ${cand.id} temporaneamente occupato (${parsedErr}).`);
            continue;
          }

          console.warn(`[AI Gemini] Modello ${cand.id} (${cand.version}) ha risposto con ${res.status}: ${parsedErr.slice(0, 120)}...`);
          lastError = new Error(`Modello ${cand.id} temporaneamente non disponibile (${parsedErr}).`);
          break;
        }

        const data = await res.json();
        const replyText = data.candidates?.[0]?.content?.parts?.[0]?.text;

        if (replyText && String(replyText).trim()) {
          return {
            model: cand.id,
            text: replyText,
            fallbackUsed: cand.id !== requested
          };
        }

        const finishReason = data.candidates?.[0]?.finishReason;
        throw new Error(`Google Gemini (${cand.id}) non ha restituito una risposta valida (${finishReason || 'risposta vuota'}).`);
      } catch (err) {
        if (err.message.includes('non è valida')) {
          throw err;
        }
        lastError = err;
        if (tryNum + 1 >= attempts) break;
      }
    }
  }

  throw lastError || new Error('Impossibile contattare i modelli Google Gemini. Riprova tra poco.');
}

/**
 * Generates AI portfolio assessment using Google Gemini, OpenAI, or compatible endpoints.
 *
 * @param {object} params
 * @param {object} params.portfolio Complete portfolio object with metrics
 * @param {string} [params.provider='auto'] 'gemini' | 'openai' | 'openrouter' | 'auto' | 'heuristic'
 * @param {string} [params.model] e.g. 'gemini-1.5-flash', 'gemini-1.5-pro', 'gpt-4o'
 * @param {string} [params.apiKey]
 * @param {string} [params.tavilyKey]
 * @param {string} [params.customBaseUrl]
 * @returns {Promise<object>}
 */
async function generatePortfolioAiAssessment({
  portfolio,
  provider = 'auto',
  model = null,
  apiKey = null,
  tavilyKey = null,
  customBaseUrl = null
}) {
  if (!portfolio) throw new Error('Dati portafoglio mancanti.');

  const holdings = (portfolio.metrics && portfolio.metrics.holdings) || [];
  const topTickers = holdings.slice(0, 5).map(h => h.ticker);

  // Determine active provider and credentials
  let selectedProvider = provider;
  let activeKey = apiKey ? String(apiKey).trim() : null;

  if (selectedProvider === 'auto') {
    if (activeKey) {
      selectedProvider = 'gemini';
    } else if (process.env.GEMINI_API_KEY) {
      selectedProvider = 'gemini';
      activeKey = process.env.GEMINI_API_KEY.trim();
    } else if (process.env.NVIDIA_API_KEY) {
      selectedProvider = 'nvidia';
      activeKey = process.env.NVIDIA_API_KEY.trim();
    } else if (process.env.OPENAI_API_KEY) {
      selectedProvider = 'openai';
      activeKey = process.env.OPENAI_API_KEY.trim();
    } else if (process.env.OPENROUTER_API_KEY) {
      selectedProvider = 'openrouter';
      activeKey = process.env.OPENROUTER_API_KEY.trim();
    } else {
      selectedProvider = 'heuristic';
    }
  }

  if (selectedProvider === 'heuristic' || !activeKey) {
    return generateHeuristicAnalysis(portfolio);
  }

  // Fetch optional market context via Tavily
  const marketNews = await fetchTavilyNews(topTickers, tavilyKey);

  // Build Structured Prompt
  const promptData = {
    portfolioName: portfolio.name,
    totalValue: portfolio.totalValue,
    currentCash: portfolio.currentCash,
    cashPercent: portfolio.totalValue > 0 ? (portfolio.currentCash / portfolio.totalValue) * 100 : 0,
    holdings: holdings.map(h => ({
      ticker: h.ticker,
      name: h.name,
      type: h.type,
      sector: h.sector,
      region: h.region,
      weight: (h.weight || 0).toFixed(2) + '%',
      unrealizedPnLPercent: (h.unrealizedPnLPercent || 0).toFixed(2) + '%'
    })),
    allocations: portfolio.metrics && portfolio.metrics.allocations,
    recentNewsContext: marketNews || 'Nessuna notizia rilevante disponibile.'
  };

  const systemInstruction = `Sei un Senior Quantitative Financial Advisor e Portfolio Manager.
Analizza in modo rigoroso, obiettivo ed elegante l'asset allocation del portafoglio fornito.
Devi restituire ESCLUSIVAMENTE un oggetto JSON valido (senza blocchi di codice markdown, backticks o testo prima/dopo) con la seguente struttura esatta:
{
  "riskScore": (numero intero da 1 a 100, dove 100 è rischio massimo),
  "diversificationScore": (numero intero da 1 a 100, dove 100 è diversificazione perfetta),
  "assetAllocationQuality": "Eccellente" | "Buona" | "Migliorabile" | "Sbilanciata",
  "strengths": [ "3-5 punti di forza concreti" ],
  "weaknesses": [ "3-5 criticità, concentrazioni o rischi specifici" ],
  "tacticalRecommendations": [ "3-5 suggerimenti tattici a breve termine" ],
  "strategicRecommendations": [ "3-5 raccomandazioni strategiche a lungo termine" ],
  "marketContextSummary": "sintesi del contesto macroeconomico e settoriale"
}`;

  try {
    let rawText = '';
    let usedModel = model;
    let portfolioTelemetry = null;

    if (selectedProvider === 'gemini') {
      const res = await callGeminiGenerate({
        apiKey: activeKey,
        model: model || 'gemini-1.5-flash',
        systemText: systemInstruction,
        contents: [{ role: 'user', parts: [{ text: `Dati Portafoglio:\n${JSON.stringify(promptData, null, 2)}` }] }],
        temperature: 0.2
      });
      usedModel = res.model;
      rawText = res.text;
    } else if (selectedProvider === 'nvidia') {
      usedModel = normalizeNvidiaModel(model);
      const baseUrl = customBaseUrl || 'https://integrate.api.nvidia.com/v1';

      const res = await fetch(`${baseUrl}/chat/completions`, {
        signal: AbortSignal.timeout(45000),
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${activeKey}`
        },
        body: JSON.stringify({
          model: usedModel,
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: `Dati Portafoglio:\n${JSON.stringify(promptData, null, 2)}` }
          ],
          temperature: 0.2
        })
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`NVIDIA NIM Error (${res.status}): ${errText}`);
      }

      const data = await res.json();
      rawText = data.choices?.[0]?.message?.content || '';
    } else {
      const baseUrl = customBaseUrl || (selectedProvider === 'openrouter' ? 'https://openrouter.ai/api/v1' : 'https://api.openai.com/v1');
      const chatRes = await callOpenAiCompatibleChat({
        provider: selectedProvider,
        baseUrl,
        apiKey: activeKey,
        model: model || (selectedProvider === 'openrouter' ? 'deepseek/deepseek-chat' : 'gpt-4o-mini'),
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: `Dati Portafoglio:\n${JSON.stringify(promptData, null, 2)}` }
        ],
        temperature: 0.2,
        timeoutMs: 45000,
        responseFormat: { type: 'json_object' },
        reasoningEffort: 'medium'
      });
      usedModel = chatRes.model;
      rawText = chatRes.text;
      if (selectedProvider === 'openrouter') portfolioTelemetry = chatRes;
    }

    const cleanJson = rawText.replace(/```json/g, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(cleanJson);

    return {
      provider: selectedProvider,
      model: usedModel,
      ...(portfolioTelemetry ? { telemetry: portfolioTelemetry } : {}),
      ...parsed
    };
  } catch (err) {
    console.warn('[AI Advisor] LLM call failed, falling back to heuristic engine:', err.message);
    const fallback = generateHeuristicAnalysis(portfolio);
    fallback.fallbackNotice = `Analisi euristica quantitativa (Chiamata ${selectedProvider} fallita: ${err.message})`;
    return fallback;
  }
}

/**
 * Interactive Free-Form Conversational Chat with Google Gemini Pro / LLM.
 * Feeds full real-time portfolio metrics, weights, and holdings to answer custom user prompts.
 *
 * @param {object} params
 * @param {object} params.portfolio Portfolio data (single or aggregated)
 * @param {string} params.userPrompt Custom prompt or question from user
 * @param {Array<{role: string, content: string}>} [params.chatHistory=[]] Conversation turns
 * @param {string} [params.model='gemini-1.5-flash']
 * @param {string} [params.apiKey]
 * @param {string} [params.provider='gemini']
 * @param {string} [params.customBaseUrl]
 * @returns {Promise<{provider: string, model: string, message: string}>}
 */
async function chatWithPortfolioAi({
  portfolio,
  userPrompt,
  chatHistory = [],
  model = 'gemini-1.5-flash',
  apiKey = null,
  provider = 'gemini',
  customBaseUrl = null
}) {
  if (!portfolio) throw new Error('Dati portafoglio mancanti.');
  if (!userPrompt || !userPrompt.trim()) throw new Error('Prompt utente mancante.');

  let selectedProvider = provider || 'gemini';
  let activeKey = apiKey ? String(apiKey).trim() : null;

  if (selectedProvider === 'auto') {
    if (activeKey) {
      selectedProvider = 'gemini';
    } else if (process.env.GEMINI_API_KEY) {
      selectedProvider = 'gemini';
      activeKey = process.env.GEMINI_API_KEY.trim();
    } else if (process.env.NVIDIA_API_KEY) {
      selectedProvider = 'nvidia';
      activeKey = process.env.NVIDIA_API_KEY.trim();
    } else if (process.env.OPENAI_API_KEY) {
      selectedProvider = 'openai';
      activeKey = process.env.OPENAI_API_KEY.trim();
    } else if (process.env.OPENROUTER_API_KEY) {
      selectedProvider = 'openrouter';
      activeKey = process.env.OPENROUTER_API_KEY.trim();
    } else {
      selectedProvider = 'heuristic';
    }
  }

  // If heuristic or no key provided
  if (selectedProvider === 'heuristic' || !activeKey) {
    return {
      provider: 'heuristic',
      model: 'motore-quantitativo-locale',
      message: generateHeuristicChatResponse(portfolio, userPrompt)
    };
  }

  const portfolioContext = buildPortfolioPromptContext(portfolio);

  const systemInstructionText = `Sei "FolioTrack AI Advisor", un Senior Portfolio Manager e Wealth Strategist quantitativo e indipendente di livello istituzionale.
Hai accesso completo in tempo reale ai dati contabili e all'asset allocation del portafoglio dell'utente forniti di seguito in formato JSON.

DATI COMPLETI DEL PORTAFOGLIO:
${portfolioContext}

LINEE GUIDA PER LE RISPOSTE:
1. Rispondi con grande rigore analitico, chiarezza finanziaria, professionalità ed eleganza espositiva in lingua ITALIANA.
2. REGOLA MANDATORIA DI CLASSIFICAZIONE ASSET: Gli strumenti contrassegnati come "DEPOSITO_VINCOLATO" o con ticker "CD_*" (es. CD_IFIS, Banca IFIS, Rendimax, depositi a risparmio vincolati) appartengono ESCLUSIVAMENTE alla macro-classe LIQUIDITÀ (capitale garantito, rischio azionario zero). NON devono MAI essere considerati Equity (Azioni) né inclusi tra i titoli di Borsa Italiana o mercati USA. Non associare loro notizie aziendali o trimestrali di borsa.
3. Fai riferimento concreto e specifico ai dati reali del portafoglio dell'utente (ticker effettivi, pesi percentuali, controvalore, liquidità totale comprensiva di cash e depositi vincolati, guadagni/perdite realizzati e non realizzati, allocazione geografica e settoriale).
4. Se l'utente chiede suggerimenti di ribilanciamento, acquisti o disinvestimenti, motiva le scelte analizzando rischio, rendimento atteso, diversificazione, decorrelazione ed efficienza fiscale (tassazione, minusvalenze compensabili).
5. Utilizza una formattazione Markdown strutturata ed elegante:
   - Titoli gerarchici con ## e ###
   - Elenchi puntati chiari e compatti
   - Grassetto per concetti chiave, ticker e valori numerici rilevanti
   - Tabelle Markdown comparative se utili per confrontare pesi target vs attuali o simulazioni
6. Termina con un brevissimo disclaimer etico standard ("Le analisi fornite hanno scopo illustrativo ed educativo e non costituiscono consulenza finanziaria personalizzata").`;

  if (selectedProvider === 'gemini') {
    const contents = [];

    if (Array.isArray(chatHistory) && chatHistory.length > 0) {
      for (const msg of chatHistory) {
        if (!msg.content || !msg.content.trim()) continue;
        const role = (msg.role === 'assistant' || msg.role === 'model') ? 'model' : 'user';
        if (contents.length > 0 && contents[contents.length - 1].role === role) {
          contents[contents.length - 1].parts[0].text += `\n\n${msg.content.trim()}`;
        } else {
          contents.push({
            role,
            parts: [{ text: msg.content.trim() }]
          });
        }
      }
    }

    // Ensure conversation starts with user
    if (contents.length > 0 && contents[0].role === 'model') {
      contents.shift();
    }

    // Append latest user prompt
    if (contents.length > 0 && contents[contents.length - 1].role === 'user') {
      contents[contents.length - 1].parts[0].text += `\n\n${userPrompt.trim()}`;
    } else {
      contents.push({
        role: 'user',
        parts: [{ text: userPrompt.trim() }]
      });
    }

    try {
      const res = await callGeminiGenerate({
        apiKey: activeKey,
        model: model || 'gemini-1.5-flash',
        systemText: systemInstructionText,
        contents,
        temperature: 0.35
      });

      let finalMessage = res.text;
      if (res.fallbackUsed) {
        finalMessage += `\n\n*(Nota: Analisi elaborata con il modello ${res.model})*`;
      }

      return {
        provider: 'gemini',
        model: res.model,
        message: finalMessage
      };
    } catch (err) {
      console.warn('[AI Advisor] Chiamata Gemini fallita, fallback su risposta euristica:', err.message);
      const heuristicMsg = generateHeuristicChatResponse(portfolio, userPrompt);
      return {
        provider: 'heuristic',
        model: 'motore-quantitativo-fallback',
        message: `⚠️ *(Chiamata a Google Gemini non riuscita: ${err.message}. Di seguito l'analisi calcolata dal motore quantitativo locale)*\n\n${heuristicMsg}`
      };
    }
  }

  // NVIDIA NIM / OpenAI / OpenRouter / Custom compatible API
  let defaultModel = 'gpt-4o';
  let defaultBaseUrl = 'https://api.openai.com/v1';

  if (selectedProvider === 'nvidia') {
    defaultModel = 'nvidia/nemotron-3-ultra-550b-a55b';
    defaultBaseUrl = 'https://integrate.api.nvidia.com/v1';
  } else if (selectedProvider === 'openrouter') {
    defaultModel = 'deepseek/deepseek-chat';
    defaultBaseUrl = 'https://openrouter.ai/api/v1';
  }

  const usedModel = (selectedProvider === 'nvidia' ? normalizeNvidiaModel(model) : model) || defaultModel;
  const baseUrl = customBaseUrl || defaultBaseUrl;

  const messages = [
    { role: 'system', content: systemInstructionText }
  ];

  if (Array.isArray(chatHistory)) {
    for (const msg of chatHistory) {
      if (!msg.content || !msg.content.trim()) continue;
      messages.push({
        role: (msg.role === 'model' || msg.role === 'assistant') ? 'assistant' : 'user',
        content: msg.content.trim()
      });
    }
  }

  messages.push({ role: 'user', content: userPrompt.trim() });

  try {
    const chatRes = await callOpenAiCompatibleChat({
      provider: selectedProvider,
      baseUrl,
      apiKey: activeKey,
      model: usedModel,
      messages,
      temperature: 0.35,
      timeoutMs: 45000,
      reasoningEffort: 'medium'
    });

    return {
      provider: selectedProvider,
      model: chatRes.model || usedModel,
      message: chatRes.text || 'Nessuna risposta ricevuta.',
      telemetry: selectedProvider === 'openrouter' ? chatRes : null
    };
  } catch (err) {
    console.warn(`[AI Advisor] Chiamata ${selectedProvider} fallita:`, err.message);
    const heuristicMsg = generateHeuristicChatResponse(portfolio, userPrompt);
    return {
      provider: 'heuristic',
      model: 'motore-quantitativo-fallback',
      message: `⚠️ *(Chiamata a ${selectedProvider.toUpperCase()} non riuscita: ${err.message}. Di seguito l'analisi calcolata dal motore quantitativo locale)*\n\n${heuristicMsg}`
    };
  }
}

/**
 * Resolves OpenRouter cost & reasoning parameters for chat/completions.
 * Uses `reasoning.effort: "medium"` by default to trim excessive reasoning tokens (~40-50%)
 * without sacrificing Sensitivity Matrix math accuracy, and uses `service_tier: "flex"`
 * for asynchronous/scheduled jobs (normalizing `:batch` suffixes for sync completions).
 */
const DEFAULT_OPENROUTER_MAX_TOKENS = 10000;

function buildOpenRouterRequestOptions({
  model,
  reasoningEffort = 'medium',
  serviceTier = null,
  isAsyncSchedule = false,
  maxTokens = DEFAULT_OPENROUTER_MAX_TOKENS,
  maxTokensCap = 12000
} = {}) {
  let cleanModel = String(model || 'deepseek/deepseek-chat').trim();
  let effectiveTier = serviceTier ? String(serviceTier).trim().toLowerCase() : (isAsyncSchedule ? 'flex' : null);
  if (cleanModel.endsWith(':batch')) {
    cleanModel = cleanModel.slice(0, -6);
    if (!effectiveTier) effectiveTier = 'flex';
  }
  const effort = reasoningEffort ? String(reasoningEffort).trim().toLowerCase() : 'medium';
  const rawMax = Number(maxTokens);
  const safeCap = (isFinite(Number(maxTokensCap)) && Number(maxTokensCap) >= 1024) ? Math.round(Number(maxTokensCap)) : 12000;
  const clampedMaxTokens = (isFinite(rawMax) && rawMax > 0)
    ? Math.min(safeCap, Math.max(1024, Math.round(rawMax)))
    : DEFAULT_OPENROUTER_MAX_TOKENS;
  return {
    model: cleanModel,
    reasoning: effort ? { effort } : null,
    serviceTier: effectiveTier || null,
    maxTokens: clampedMaxTokens
  };
}

/**
 * Shared OpenAI-compatible / OpenRouter chat completions client with safe fallback
 * when upstream endpoints reject optional tuning flags (`service_tier`, `reasoning`, `response_format`, `plugins`)
 * or return HTTP 402 due to overly high `max_tokens` credit pre-authorization.
 */
async function callOpenAiCompatibleChat({
  provider = 'openai',
  baseUrl = 'https://api.openai.com/v1',
  apiKey,
  model,
  messages,
  temperature = 0.3,
  timeoutMs = 45000,
  responseFormat = null,
  reasoningEffort = 'medium',
  serviceTier = null,
  isAsyncSchedule = false,
  maxTokens = DEFAULT_OPENROUTER_MAX_TOKENS,
  maxTokensCap = 12000,
  plugins = null
}) {
  const cleanProvider = String(provider || 'openai').trim().toLowerCase();
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`
  };
  if (cleanProvider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://foliotrack.app';
    headers['X-Title'] = 'FolioTrack NG';
  }

  const orOpts = cleanProvider === 'openrouter'
    ? buildOpenRouterRequestOptions({ model, reasoningEffort, serviceTier, isAsyncSchedule, maxTokens, maxTokensCap })
    : { model, reasoning: null, serviceTier: null, maxTokens: null };

  const payload = {
    model: orOpts.model,
    messages,
    temperature
  };
  if (orOpts.maxTokens) payload.max_tokens = orOpts.maxTokens;
  if (responseFormat) payload.response_format = responseFormat;
  if (orOpts.reasoning) payload.reasoning = orOpts.reasoning;
  if (orOpts.serviceTier) payload.service_tier = orOpts.serviceTier;
  if (cleanProvider === 'openrouter' && Array.isArray(plugins) && plugins.length > 0) payload.plugins = plugins;
  if (cleanProvider === 'openrouter') payload.usage = { include: true };

  const sendReq = (bodyObj) => fetch(`${baseUrl}/chat/completions`, {
    signal: AbortSignal.timeout(timeoutMs),
    method: 'POST',
    headers,
    body: JSON.stringify(bodyObj)
  });

  const startedAt = Date.now();
  let serviceTierFallback = false;
  let res = await sendReq(payload);

  // Graceful fallback cascade if OpenRouter/upstream rejects optional cost/format fields or 402 credit cap
  if (!res.ok && cleanProvider === 'openrouter') {
    if (res.status === 402) {
      const err402Text = await res.clone().text().catch(() => '');
      const affordMatch = err402Text.match(/can only afford\s+(\d+)/i);
      const affordable = affordMatch ? Number(affordMatch[1]) : null;
      const nextMax = (affordable && isFinite(affordable) && affordable >= 2500)
        ? Math.min(payload.max_tokens || 10000, Math.max(2048, affordable - 150))
        : (payload.max_tokens > 8192 ? 8192 : null);
      if (nextMax && nextMax < (payload.max_tokens || 65536)) {
        payload.max_tokens = nextMax;
        res = await sendReq(payload);
      }
    }
    if (!res.ok && payload.service_tier && [400, 404, 422, 429, 503].includes(res.status)) {
      serviceTierFallback = true;
      delete payload.service_tier;
      res = await sendReq(payload);
    }
    if (!res.ok && payload.usage && (res.status === 400 || res.status === 422)) {
      delete payload.usage;
      res = await sendReq(payload);
    }
    if (!res.ok && payload.reasoning && (res.status === 400 || res.status === 422)) {
      delete payload.reasoning;
      res = await sendReq(payload);
    }
    if (!res.ok && payload.plugins && (res.status === 400 || res.status === 404 || res.status === 422)) {
      delete payload.plugins;
      res = await sendReq(payload);
    }
    if (!res.ok && payload.response_format && res.status === 400) {
      delete payload.response_format;
      res = await sendReq(payload);
    }
  }

  if (!res.ok) {
    const errText = await res.text();
    let parsedErrMsg = errText;
    try {
      const j = JSON.parse(errText);
      if (j.error?.message) parsedErrMsg = j.error.message;
      else if (j.message) parsedErrMsg = j.message;
    } catch (_) {}
    const errObj = new Error(`${cleanProvider.toUpperCase()} (${res.status}): ${parsedErrMsg}`);
    errObj.openrouterTelemetry = cleanProvider === 'openrouter' ? {
      requestedModel: model,
      normalizedModel: orOpts.model,
      requestedServiceTier: orOpts.serviceTier || null,
      serviceTierFallback,
      latencyMs: Date.now() - startedAt
    } : null;
    throw errObj;
  }

  const data = await res.json();
  const replyContent = data.choices?.[0]?.message?.content || '';
  if (!String(replyContent).trim()) {
    throw new Error(`${cleanProvider.toUpperCase()}: Il modello ${orOpts.model} non ha restituito alcuna risposta.`);
  }

  let generationId = data.id || null;
  let servedModel = data.model || orOpts.model;
  let upstreamProvider = data.provider || null;
  let servedServiceTier = data.service_tier || (serviceTierFallback ? 'default' : null);
  let usageObj = data.usage || null;

  // Best-effort quick generation cost enrichment when OpenRouter didn't include inline cost (skipped in tests)
  if (cleanProvider === 'openrouter' && generationId && (usageObj?.cost === undefined || usageObj?.cost === null) && process.env.NODE_ENV !== 'test') {
    const genDetails = await fetchOpenRouterGenerationDetails({ apiKey, generationId }).catch(() => null);
    if (genDetails) {
      if (genDetails.servedModel) servedModel = genDetails.servedModel;
      if (genDetails.upstreamProvider) upstreamProvider = genDetails.upstreamProvider;
      if (genDetails.servedTier) servedServiceTier = genDetails.servedTier;
      usageObj = {
        ...(usageObj || {}),
        prompt_tokens: usageObj?.prompt_tokens ?? genDetails.promptTokens,
        completion_tokens: usageObj?.completion_tokens ?? genDetails.completionTokens,
        cost: genDetails.totalCostUsd ?? usageObj?.cost ?? null,
        cost_details: {
          ...(usageObj?.cost_details || {}),
          upstream_inference_cost: genDetails.upstreamInferenceCost ?? usageObj?.cost_details?.upstream_inference_cost ?? null
        },
        completion_tokens_details: {
          ...(usageObj?.completion_tokens_details || {}),
          reasoning_tokens: usageObj?.completion_tokens_details?.reasoning_tokens ?? genDetails.reasoningTokens ?? null
        },
        prompt_tokens_details: {
          ...(usageObj?.prompt_tokens_details || {}),
          cached_tokens: usageObj?.prompt_tokens_details?.cached_tokens ?? genDetails.cachedTokens ?? null
        }
      };
    }
  }

  return {
    model: servedModel,
    requestedModel: model,
    normalizedModel: orOpts.model,
    generationId,
    upstreamProvider,
    requestedServiceTier: orOpts.serviceTier || null,
    servedServiceTier,
    serviceTierFallback,
    latencyMs: Date.now() - startedAt,
    text: replyContent,
    usage: usageObj
  };
}

/**
 * Executes a single-stock style-specific AI analysis (GROWTH / VALUE / CICLICO / DIFENSIVO)
 * using the configured LLM provider. Does NOT fall back to the internal heuristic engine on error.
 */
async function analyzeWatchlistStockWithAi({
  stockContext,
  customPrompt = null,
  model = DEFAULT_STOCK_ANALYSIS_MODEL,
  apiKey = null,
  provider = 'gemini',
  customBaseUrl = null,
  allowHeuristicFallback = false,
  reasoningEffort = 'medium',
  serviceTier = null,
  isAsyncSchedule = false
}) {
  if (!stockContext) throw new Error('Contesto del titolo mancante.');

  const built = buildWatchlistStockAnalysisPrompt(stockContext, { dbInstance: stockContext?._dbInstance || null });
  const finalPrompt = (customPrompt && String(customPrompt).trim()) ? String(customPrompt).trim() : built.prompt;

  let selectedProvider = provider || 'gemini';
  let activeKey = apiKey ? String(apiKey).trim() : null;

  if (selectedProvider === 'auto') {
    if (activeKey) {
      selectedProvider = 'gemini';
    } else if (process.env.GEMINI_API_KEY) {
      selectedProvider = 'gemini';
      activeKey = process.env.GEMINI_API_KEY.trim();
    } else if (process.env.NVIDIA_API_KEY) {
      selectedProvider = 'nvidia';
      activeKey = process.env.NVIDIA_API_KEY.trim();
    } else if (process.env.OPENAI_API_KEY) {
      selectedProvider = 'openai';
      activeKey = process.env.OPENAI_API_KEY.trim();
    } else if (process.env.OPENROUTER_API_KEY) {
      selectedProvider = 'openrouter';
      activeKey = process.env.OPENROUTER_API_KEY.trim();
    } else {
      selectedProvider = 'heuristic';
    }
  } else if (selectedProvider === 'gemini' && !activeKey && process.env.GEMINI_API_KEY) {
    activeKey = process.env.GEMINI_API_KEY.trim();
  } else if (selectedProvider === 'nvidia' && !activeKey && process.env.NVIDIA_API_KEY) {
    activeKey = process.env.NVIDIA_API_KEY.trim();
  } else if (selectedProvider === 'openai' && !activeKey && process.env.OPENAI_API_KEY) {
    activeKey = process.env.OPENAI_API_KEY.trim();
  } else if (selectedProvider === 'openrouter' && !activeKey && process.env.OPENROUTER_API_KEY) {
    activeKey = process.env.OPENROUTER_API_KEY.trim();
  }

  if (selectedProvider === 'heuristic') {
    return {
      provider: 'heuristic',
      model: 'motore-quantitativo-locale',
      prompt: finalPrompt,
      message: generateHeuristicWatchlistStockAssessment(stockContext),
      usedFallback: false,
      ...built
    };
  }

  if (!activeKey) {
    if (!allowHeuristicFallback) {
      throw new Error(`Chiave API ${selectedProvider.toUpperCase()} mancante per eseguire analisi con ${model || DEFAULT_STOCK_ANALYSIS_MODEL}.`);
    }
    return {
      provider: 'heuristic',
      model: 'motore-quantitativo-locale',
      prompt: finalPrompt,
      message: generateHeuristicWatchlistStockAssessment(stockContext),
      usedFallback: true,
      ...built
    };
  }

  const systemText = `Sei "FolioTrack AI Advisor", analista azionario istituzionale senior indipendente e rigorosamente neutrale (privo di bias rialzista).
Esegui un'analisi fondamentale e valutativa bilanciata in lingua ITALIANA basandoti sui dati reali forniti nel prompt (fondamentali, storico pluriennale, ultima trimestrale e prezzo odierno), seguendo fedelmente stile (${built.equityCategory}) e disciplina anti-bias: evita ragionamenti circolari su P/E forward nei picchi di ciclo, verifica red flag reali su margini/debito/impegni, distingui FY e CY, includi obbligatoriamente una tabella di sensibilità Bear/Base/Bull e segnala i rischi tecnici se il titolo è sotto le medie mobili. Nella tabella di sensibilità mantieni esattamente le 5 colonne, scrivi in Fair Value Stimato solo la valuta seguita dal singolo valore numerico (senza ~, ≈, ca. o note) e negli scarti negativi usa sempre e solo il segno meno ASCII "-" attaccato alla cifra (es. -30,05%, mai − o ~). Non inventare numeri mancanti: segnala esplicitamente eventuali verifiche necessarie su 10-Q o guidance.`;

  if (selectedProvider === 'gemini') {
    try {
      const targetModel = model || DEFAULT_STOCK_ANALYSIS_MODEL;
      const res = await callGeminiGenerate({
        apiKey: activeKey,
        model: targetModel,
        systemText,
        contents: [{ role: 'user', parts: [{ text: finalPrompt }] }],
        temperature: 0.3
      });
      return {
        provider: 'gemini',
        model: res.model,
        prompt: finalPrompt,
        message: res.text,
        usedFallback: false,
        ...built
      };
    } catch (err) {
      if (!allowHeuristicFallback) {
        throw err;
      }
      console.warn('[AI Watchlist Stock] Gemini call failed, fallback heuristic:', err.message);
      return {
        provider: 'heuristic',
        model: 'motore-quantitativo-fallback',
        prompt: finalPrompt,
        message: `⚠️ *(Chiamata a Google Gemini non riuscita: ${err.message}. Di seguito l'analisi quantitativa locale)*\n\n${generateHeuristicWatchlistStockAssessment(stockContext)}`,
        usedFallback: true,
        errorMessage: err.message,
        ...built
      };
    }
  }

  let defaultModel = 'gpt-4o-mini';
  let defaultBaseUrl = 'https://api.openai.com/v1';
  if (selectedProvider === 'nvidia') {
    defaultModel = 'nvidia/nemotron-3-ultra-550b-a55b';
    defaultBaseUrl = 'https://integrate.api.nvidia.com/v1';
  } else if (selectedProvider === 'openrouter') {
    defaultModel = 'deepseek/deepseek-chat';
    defaultBaseUrl = 'https://openrouter.ai/api/v1';
  }

  const usedModel = (selectedProvider === 'nvidia' ? normalizeNvidiaModel(model) : model) || defaultModel;
  const baseUrl = customBaseUrl || defaultBaseUrl;

  try {
    const chatRes = await callOpenAiCompatibleChat({
      provider: selectedProvider,
      baseUrl,
      apiKey: activeKey,
      model: usedModel,
      messages: [
        { role: 'system', content: systemText },
        { role: 'user', content: finalPrompt }
      ],
      temperature: 0.3,
      timeoutMs: 90000,
      reasoningEffort,
      serviceTier,
      isAsyncSchedule
    });
    const replyText = chatRes.text || '';
    if (!String(replyText).trim()) {
      throw new Error(`${selectedProvider.toUpperCase()}: Risposta vuota ricevuta dal modello ${usedModel}.`);
    }
    return {
      provider: selectedProvider,
      model: chatRes.model || usedModel,
      requestedModel: usedModel,
      telemetry: selectedProvider === 'openrouter' ? chatRes : null,
      prompt: finalPrompt,
      message: replyText,
      usedFallback: false,
      ...built
    };
  } catch (err) {
    if (!allowHeuristicFallback) {
      throw err;
    }
    console.warn(`[AI Watchlist Stock] ${selectedProvider} call failed:`, err.message);
    return {
      provider: 'heuristic',
      model: 'motore-quantitativo-fallback',
      prompt: finalPrompt,
      message: `⚠️ *(Chiamata a ${selectedProvider.toUpperCase()} non riuscita: ${err.message}. Di seguito l'analisi quantitativa locale)*\n\n${generateHeuristicWatchlistStockAssessment(stockContext)}`,
      usedFallback: true,
      errorMessage: err.message,
      ...built
    };
  }
}

/**
 * Executes a free-form custom prompt test against the selected LLM provider (without saving to ai_reports).
 */
async function runCustomStockPromptTest({
  prompt,
  systemPrompt = '',
  provider = 'auto',
  model = null,
  apiKey = null,
  customBaseUrl = null,
  maxTokens = 12000,
  temperature = 0.3,
  enableWebSearch = false,
  reasoningEffort = 'medium'
}) {
  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) {
    throw new Error('Il testo del prompt di test è obbligatorio.');
  }

  let selectedProvider = String(provider || 'auto').trim().toLowerCase();
  let activeKey = apiKey ? String(apiKey).trim() : null;

  if (selectedProvider === 'auto') {
    if (activeKey) selectedProvider = 'gemini';
    else if (process.env.GEMINI_API_KEY) { selectedProvider = 'gemini'; activeKey = process.env.GEMINI_API_KEY.trim(); }
    else if (process.env.OPENROUTER_API_KEY) { selectedProvider = 'openrouter'; activeKey = process.env.OPENROUTER_API_KEY.trim(); }
    else if (process.env.NVIDIA_API_KEY) { selectedProvider = 'nvidia'; activeKey = process.env.NVIDIA_API_KEY.trim(); }
    else if (process.env.OPENAI_API_KEY) { selectedProvider = 'openai'; activeKey = process.env.OPENAI_API_KEY.trim(); }
    else throw new Error('Nessuna chiave API LLM configurata per eseguire il test del prompt.');
  } else if (selectedProvider === 'gemini' && !activeKey && process.env.GEMINI_API_KEY) {
    activeKey = process.env.GEMINI_API_KEY.trim();
  } else if (selectedProvider === 'nvidia' && !activeKey && process.env.NVIDIA_API_KEY) {
    activeKey = process.env.NVIDIA_API_KEY.trim();
  } else if (selectedProvider === 'openai' && !activeKey && process.env.OPENAI_API_KEY) {
    activeKey = process.env.OPENAI_API_KEY.trim();
  } else if (selectedProvider === 'openrouter' && !activeKey && process.env.OPENROUTER_API_KEY) {
    activeKey = process.env.OPENROUTER_API_KEY.trim();
  }

  if (selectedProvider === 'heuristic') {
    throw new Error('Seleziona un modello LLM esterno reale (OpenRouter, Gemini, OpenAI o NVIDIA) per testare prompt personalizzati.');
  }
  if (!activeKey) {
    throw new Error(`Chiave API ${selectedProvider.toUpperCase()} mancante per eseguire il test con ${model || 'il modello scelto'}.`);
  }

  const safeTemp = (isFinite(Number(temperature)) && Number(temperature) >= 0 && Number(temperature) <= 1.5)
    ? Number(temperature)
    : 0.3;
  const safeMax = (isFinite(Number(maxTokens)) && Number(maxTokens) >= 1024)
    ? Math.min(16000, Math.round(Number(maxTokens)))
    : 12000;
  const systemText = String(systemPrompt || '').trim()
    || 'Sei FolioTrack AI Prompt Lab, analista finanziario senior indipendente. Esegui esattamente le istruzioni del prompt utente.';

  const startedAt = Date.now();
  if (selectedProvider === 'gemini') {
    const targetModel = model || DEFAULT_STOCK_ANALYSIS_MODEL;
    const res = await callGeminiGenerate({
      apiKey: activeKey,
      model: targetModel,
      systemText,
      contents: [{ role: 'user', parts: [{ text: cleanPrompt }] }],
      temperature: safeTemp,
      maxOutputTokens: safeMax,
      tools: enableWebSearch ? [{ googleSearch: {} }] : null
    });
    return {
      provider: 'gemini',
      model: res.model || targetModel,
      requestedModel: targetModel,
      text: res.text,
      latencyMs: Date.now() - startedAt,
      telemetry: null
    };
  }

  let defaultModel = 'gpt-4o-mini';
  let defaultBaseUrl = 'https://api.openai.com/v1';
  if (selectedProvider === 'nvidia') {
    defaultModel = 'nvidia/nemotron-3-ultra-550b-a55b';
    defaultBaseUrl = 'https://integrate.api.nvidia.com/v1';
  } else if (selectedProvider === 'openrouter') {
    defaultModel = 'deepseek/deepseek-chat';
    defaultBaseUrl = 'https://openrouter.ai/api/v1';
  }

  const usedModel = (selectedProvider === 'nvidia' ? normalizeNvidiaModel(model) : model) || defaultModel;
  const baseUrl = customBaseUrl || defaultBaseUrl;
  const openrouterPlugins = (selectedProvider === 'openrouter' && enableWebSearch)
    ? [{ id: 'web', max_results: 5 }]
    : null;

  const chatRes = await callOpenAiCompatibleChat({
    provider: selectedProvider,
    baseUrl,
    apiKey: activeKey,
    model: usedModel,
    messages: [
      { role: 'system', content: systemText },
      { role: 'user', content: cleanPrompt }
    ],
    temperature: safeTemp,
    timeoutMs: 120000,
    reasoningEffort,
    maxTokens: safeMax,
    maxTokensCap: 16000,
    plugins: openrouterPlugins
  });

  return {
    provider: selectedProvider,
    model: chatRes.model || usedModel,
    requestedModel: usedModel,
    text: chatRes.text,
    latencyMs: chatRes.latencyMs || (Date.now() - startedAt),
    telemetry: selectedProvider === 'openrouter' ? chatRes : null
  };
}

module.exports = {
  DEFAULT_STOCK_ANALYSIS_MODEL,
  fetchTavilyNews,
  resolveMarketName,
  buildWeeklyReportPrompt,
  buildPortfolioPromptContext,
  generateHeuristicAnalysis,
  generateHeuristicChatResponse,
  generatePortfolioAiAssessment,
  chatWithPortfolioAi,
  analyzeWatchlistStockWithAi,
  runCustomStockPromptTest,
  buildOpenRouterRequestOptions,
  callOpenAiCompatibleChat,
  callGeminiGenerate,
  DEFAULT_OPENROUTER_MAX_TOKENS,
  fetchGeminiSupportedModels
};
