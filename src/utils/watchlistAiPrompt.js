/**
 * Watchlist Stock AI Prompt & Context Builder for FolioTrack
 * Builds style-specific AI prompts (GROWTH, VALUE, CICLICO, DIFENSIVO) enriched with:
 * - Complete fundamental metrics
 * - Multi-year financial & price history
 * - Latest quarterly results & post-earnings price performance
 * - Today's live price & technical/target positioning
 */

const crypto = require('crypto');
const { isEquityAssetType, resolveEffectiveEquityCategory } = require('./equityStyle');
const { calculateHoldingsAndMetrics, getCurrencyRate } = require('./finance');

const PROMPT_VERSION_PREFIX = {
  GROWTH: 'Growth',
  VALUE: 'Value',
  FINANCIAL_SERVICES: 'FinancialServices',
  CICLICO: 'Ciclico',
  DIFENSIVO: 'Difensivo',
  GARP_QUALITY: 'GarpQuality',
  FALLBACK: 'Stock'
};

const PROMPT_BASE_VERSIONS = {
  GROWTH: 1,
  VALUE: 1,
  FINANCIAL_SERVICES: 1,
  CICLICO: 1,
  DIFENSIVO: 1,
  GARP_QUALITY: 1,
  FALLBACK: 1
};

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
      '**Sensibilità Bear / Base / Bull & Timing Operativo:** Verifica Asimmetria Bull/Bear e Valore Atteso Ponderato (25% Bear / 50% Base / 25% Bull) separando il rating fondamentale dal piano d\'ingresso tecnico rispetto a SMA 50/200gg.'
    ]
  },
  FINANCIAL_SERVICES: {
    label: 'Financial Services',
    badge: '🏦 Financial Services',
    roleFocus: 'analista azionario senior istituzionale specializzato in titoli **FINANCIAL SERVICES** (banche commerciali/d\'investimento, assicurazioni, asset manager, reti di pagamento e società finanziarie: esperto in P/TBV, P/B vs ROE/ROTCE, margine d\'interesse NIM, CET1/Solvency II, Cost/Income e Costo del Rischio)',
    evaluationCriteria: [
      '**Redditività del Capitale & Multiplo Patrimoniale (ROE vs P/B):** Nel settore finanziario il valore dipende dallo spread tra **ROE/ROTCE** e Costo del Capitale (Ke). Analizza P/B e P/E rispetto al ROE attuale e normalizzato.',
      '**Sensibilità ai Tassi & Qualità del Credito (NIM & CoR):** Esamina l\'esposizione a tagli dei tassi d\'interesse (compressione Net Interest Margin), crescita delle commissioni (fee/AuM) e possibili perdite su crediti (NPL / accantonamenti).',
      '**Solidità Patrimoniale & Remunerazione (CET1 / Payout):** Ricorda che **EV** e **Debt/Equity** tradizionali non si applicano alle banche (i depositi sono raccolta operativa). Verifica sostenibilità di dividendi e buyback in base al capitale regolamentare (CET1 / Solvency II).',
      '**Lettura Critica dell\'Ultima Trimestrale:** Confronta risultati trimestrali, sorpresa EPS e reazione post-trimestrale per individuare segnali su margine d\'interesse, qualità dell\'attivo o guidance.',
      '**Matrice Bear / Base / Bull (Gordon Growth P/B & P/E Normalizzato):** Applica stress test ribassisti con compressione NIM / aumento costo del credito.'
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
  },
  GARP_QUALITY: {
    label: 'GARP / Quality',
    badge: '🌟 Azionario GARP / Quality Compounder',
    roleFocus: 'analista azionario senior istituzionale specializzato in titoli **GARP (Growth at a Reasonable Price) e Quality Compounder**: moat competitivo durevole, ROIC strutturalmente elevato, alta conversione in FCF, capital allocation e disciplina valutativa sul rendimento atteso',
    evaluationCriteria: [
      '**Moat, ROIC & Conversione Cash Flow:** Analizza la tenuta di Gross/Operating Margin, ROIC e FCF Conversion (>80-85%) distinguendo tra business capital-light (inclusi circuiti pagamenti/borse/rating) e cicli di CapEx.',
      '**Test GARP & IRR a 5 Anni:** Confronta P/E e P/FCF con lo storico pluriennale, calcola il PEG/PEGY su crescita EPS sostenibile e scomponi l\'IRR atteso (`FCF Yield + CAGR EPS +/- variazione multiplo`).',
      '**Capital Allocation & Diluizione SBC:** Valuta buyback netti rispetto a eventuale diluizione azionaria da Stock-Based Compensation.',
      '**Neutralità su Decelerazione & Rischi di Moat:** Indaga eventuali segnali di maturità, pressione regolatoria/antitrust o competizione strutturale.',
      '**Matrice Bear / Base / Bull GARP:** Verifica il criterio *Reasonable Price* integrando il contesto tecnico rispetto a SMA 50/200gg.'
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
 * Extracts strictly the first canonical rating token in left-to-right order of appearance,
 * avoiding false positives from narrative words like "sopravvalutato", "attendere", "accumulare".
 */
function extractExactCanonicalRatingToken(raw) {
  if (!raw) return null;
  const cleaned = String(raw)
    .replace(/~~[^~]*~~/g, ' ')
    .toUpperCase()
    .replace(/[*_`[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  // Ignore unedited prompt template placeholders listing multiple options separated by pipes
  if (/STRONG[\s_-]*BUY\s*\|\s*BUY\s*\|/.test(cleaned)) return null;
  const m = cleaned.match(/\b(STRONG[\s_-]*BUY|BUY|ACCUMULATE|HOLD|WATCHLIST|SELL)\b/);
  if (!m) return null;
  const tok = m[1].replace(/[\s_-]+/g, ' ').trim();
  return tok === 'STRONG BUY' ? 'STRONG BUY' : tok;
}

/**
 * Parses a rating field value, checking the head token before any dash/colon explanation first.
 */
function parseRatingCandidateText(rawValue) {
  if (!rawValue) return null;
  const str = String(rawValue).trim();
  if (!str) return null;
  const head = str.split(/\s+[—–-]\s+|\s*[:|]\s*/)[0].trim();
  return extractExactCanonicalRatingToken(head)
    || normalizeStockRating(head)
    || extractExactCanonicalRatingToken(str);
}

function extractRatingSummaryText(rawValue, nextLine = '') {
  const str = String(rawValue || '').trim();
  const afterDash = str.split(/\s+[—–-]\s+/);
  let summary = '';
  if (afterDash.length > 1) {
    summary = afterDash.slice(1).join(' — ').trim();
  } else {
    summary = str
      .replace(/^\[?\s*(STRONG[\s_-]+BUY|BUY|ACCUMULATE|HOLD|WATCHLIST|SELL)\s*\]?[:.\s—–-]*/i, '')
      .trim();
  }
  if (!summary && nextLine && !/^(?:#|[-•\d.\s]*[A-Za-zÀ-ÿ\s]+\s*:)/.test(nextLine)) {
    summary = String(nextLine).trim();
  }
  return summary;
}

function stripMdForRating(s) {
  return String(s || '')
    .replace(/~~[^~]*~~/g, ' ')
    .replace(/[*_`#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extracts explicit operational rating from Section 5 ("Verdetto Finale & Sintesi Operativa")
 * or explicit `Rating Operativo` / `Sintesi Operativa / Rating` lines.
 * Returns null if no explicit operational rating marker is found.
 */
function extractExplicitSection5Verdict(responseText) {
  const text = String(responseText || '');
  if (!text) return null;
  const rawLines = text.split(/\r?\n/);
  const lines = rawLines.map(stripMdForRating).filter(Boolean);
  if (lines.length === 0) return null;

  // Locate Section 5 slice ("5. Verdetto Finale & Sintesi Operativa" up to Section 6)
  let sec5Start = -1;
  let sec5End = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (sec5Start < 0 && /^(?:5\.?\s*)?(?:Verdetto\s+Finale(?:\s*&\s*Sintesi\s+Operativa)?|Verdetto\s*&\s*Sintesi\s+Operativa|Rating\s+Operativo\s+Finale)\b/i.test(l)) {
      sec5Start = i;
      continue;
    }
    if (sec5Start >= 0 && i > sec5Start && /^(?:6\.?\s*Verifiche\s+Critiche|Disclaimer\b)/i.test(l)) {
      sec5End = i;
      break;
    }
  }
  const section5Lines = sec5Start >= 0 ? lines.slice(sec5Start, sec5End) : [];

  const explicitOpRatingRegex = /^(?:[-•\d.)\s]*)?(?:Sintesi\s+Operativa(?:\s*\/\s*Rating(?:\s+Operativo)?)?|Rating\s+Operativo(?:\s+Finale)?|Verdetto\s+Operativo|Raccomandazione\s+Operativa)\s*(?::|\s+[—–-])\s*(.*)$/i;
  const genericRatingRegex = /^(?:[-•\d.)\s]*)?(?:Rating|Verdetto|Raccomandazione)\s*:\s*(.+)$/i;

  const tryExtractFromList = (targetLines, regex, { skipConsenso = true, reverse = false } = {}) => {
    const indices = targetLines.map((_, i) => i);
    if (reverse) indices.reverse();
    for (const idx of indices) {
      const line = targetLines[idx];
      if (skipConsenso && /\bconsenso\b/i.test(line)) continue;
      const m = line.match(regex);
      if (!m) continue;
      let val = String(m[1] || '').trim();
      let candidate = parseRatingCandidateText(val);
      let usedNextLine = false;
      if (!candidate && targetLines[idx + 1]) {
        const nextL = targetLines[idx + 1];
        candidate = parseRatingCandidateText(nextL);
        if (candidate) {
          val = nextL;
          usedNextLine = true;
        }
      }
      if (candidate) {
        const afterNext = targetLines[idx + (usedNextLine ? 2 : 1)] || '';
        let summary = extractRatingSummaryText(val, afterNext);
        if (summary.length > 180) summary = summary.slice(0, 177).trim() + '...';
        return { verdict: candidate, verdictSummary: summary };
      }
    }
    return null;
  };

  // Pass 1: Section 5 explicit `Rating Operativo` line
  if (section5Lines.length > 0) {
    const s5Explicit = tryExtractFromList(section5Lines, explicitOpRatingRegex, { skipConsenso: true })
      || tryExtractFromList(section5Lines, genericRatingRegex, { skipConsenso: true, reverse: true });
    if (s5Explicit) return s5Explicit;

    // Pass 1b: Section 5 canonical token on lines other than "Giudizio sul Prezzo", "Modalità di Esecuzione", or rubric instructions
    for (const line of section5Lines) {
      if (/^[-•*\s]*(?:Giudizio|Modalità)\b/i.test(line)) continue;
      if (/^[-•*\s]*(?:STRONG[\s_-]*BUY|BUY|ACCUMULATE|HOLD|WATCHLIST|SELL)\s*:\s*Upside/i.test(line)) continue;
      if (/^[-•*\s]*\(?Nota:|Regola\s+Anti-Paralisi|Rubrica\s+Obbligatoria/i.test(line)) continue;
      const tok = extractExactCanonicalRatingToken(line);
      if (tok) {
        let summary = extractRatingSummaryText(line);
        if (summary.length > 180) summary = summary.slice(0, 177).trim() + '...';
        return { verdict: tok, verdictSummary: summary };
      }
    }
  }

  // Pass 2: Explicit operational rating anywhere in report (last occurrence wins if executive summary + final section both exist)
  const anyExplicit = tryExtractFromList(lines, explicitOpRatingRegex, { skipConsenso: true, reverse: true });
  if (anyExplicit) return anyExplicit;

  // Pass 3: Generic Rating / Verdetto / Raccomandazione (excluding Consenso, bottom-to-top)
  const anyGeneric = tryExtractFromList(lines, genericRatingRegex, { skipConsenso: true, reverse: true });
  if (anyGeneric) return anyGeneric;

  return null;
}

/**
 * Extracts structured rating (`verdict`) and 1-line summary (`verdictSummary`)
 * from an AI or heuristic stock analysis markdown text.
 */
function extractStockAnalysisVerdict(responseText, stockContext = null) {
  const text = String(responseText || '');
  const lines = text.split(/\r?\n/).map(stripMdForRating).filter(Boolean);

  const explicit = extractExplicitSection5Verdict(text);
  let verdict = explicit ? explicit.verdict : null;
  let verdictSummary = explicit ? explicit.verdictSummary : '';

  // Priority 2: Giudizio Esplicito / Giudizio sul Prezzo / Giudizio Quantitativo / Verdetto Rapido
  if (!verdict) {
    const judgRegex = /(?:Giudizio\s+(?:Esplicito\s+)?(?:sul\s+Prezzo)?|Giudizio\s+Quantitativo|Verdetto\s+Rapido)\s*:\s*(.+)$/i;
    for (const line of [...lines].reverse()) {
      const m = line.match(judgRegex);
      if (m && m[1]) {
        const candidate = parseRatingCandidateText(m[1]);
        if (candidate) {
          verdict = candidate;
          if (!verdictSummary) verdictSummary = m[1].trim();
          break;
        }
      }
    }
  }

  // Priority 3: Scan any line mentioning canonical rating tokens cleanly (excluding snapshot headers & consensus)
  if (!verdict) {
    for (const line of [...lines].reverse()) {
      if (/\b(?:Consenso\s+Analisti|Livelli\s+Watchlist|Analisi\s+AI)\b/i.test(line)) continue;
      const tok = extractExactCanonicalRatingToken(line);
      if (tok) {
        verdict = tok;
        if (!verdictSummary) verdictSummary = line;
        break;
      }
    }
  }

  // Priority 4: Fallback from price/valuation keywords or context
  if (!verdict) {
    const upperAll = stripMdForRating(text).toUpperCase();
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
      w.analysisUrl,
      w.equityCategory as watchlistEquityCategory,
      COALESCE(w.manualOverride, 0) as manualOverride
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
 * Formats user position state into `{ status, detail }` for prompts without ever exposing
 * share quantity or total portfolio monetary value (privacy safeguard).
 */
function formatPositionContext({
  currentPrice,
  currency = 'USD',
  quantity = null,
  avgCost = null,
  portfolioWeightPct = null
} = {}) {
  const qtyNum = Number(quantity);
  if (!quantity || !isFinite(qtyNum) || qtyNum <= 0) {
    return { status: 'NON DETENUTO', detail: 'Solo in osservazione' };
  }

  const curUpper = String(currency || 'USD').trim().toUpperCase();
  const sym = curUpper === 'USD' ? '$' : (curUpper === 'EUR' ? '€' : curUpper);
  const parts = [];
  const avgNum = Number(avgCost);
  const pxNum = Number(currentPrice);

  if (avgCost !== null && avgCost !== undefined && isFinite(avgNum) && avgNum > 0) {
    parts.push(`PMC: ${sym} ${fmtNum(avgNum, 2)}`);
    if (currentPrice !== null && currentPrice !== undefined && isFinite(pxNum) && pxNum > 0) {
      const pnlPct = ((pxNum / avgNum) - 1.0) * 100.0;
      parts.push(`P&L Latente: ${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(2)}%`);
    }
  } else {
    parts.push('PMC: N/D');
  }

  if (portfolioWeightPct !== null && portfolioWeightPct !== undefined && isFinite(Number(portfolioWeightPct))) {
    parts.push(`Peso Portafoglio: ${Number(portfolioWeightPct).toFixed(1)}%`);
  }

  return { status: 'IN PORTAFOGLIO', detail: parts.join(' | ') };
}

/**
 * Computes aggregated user position status (held flag, native weighted PMC, portfolio weight %)
 * across accessible portfolios included in totals, never returning share count or absolute EUR value.
 */
function resolveUserPositionForTicker(dbInstance, ticker, userId = null) {
  const cleanTicker = String(ticker || '').trim().toUpperCase();
  if (!dbInstance || !cleanTicker) {
    return { isHeld: false, avgCost: null, portfolioWeightPct: null };
  }

  try {
    let portfolios = [];
    let isAdmin = false;
    if (userId !== null && userId !== undefined) {
      try {
        const uRow = dbInstance.prepare('SELECT role FROM users WHERE id = ?').get(userId);
        isAdmin = uRow && uRow.role === 'admin';
      } catch {}
    } else {
      isAdmin = true;
    }

    if (isAdmin) {
      portfolios = dbInstance.prepare('SELECT * FROM portfolios WHERE (include_in_totals = 1 OR include_in_totals IS NULL) ORDER BY id ASC').all();
    } else {
      portfolios = dbInstance.prepare(`
        SELECT p.* FROM portfolios p
        JOIN portfolio_users pu ON p.id = pu.portfolio_id
        WHERE pu.user_id = ? AND (p.include_in_totals = 1 OR p.include_in_totals IS NULL)
        ORDER BY p.id ASC
      `).all(userId);
    }

    if (!portfolios.length) {
      return { isHeld: false, avgCost: null, portfolioWeightPct: null };
    }

    const assetsRows = dbInstance.prepare('SELECT * FROM assets').all();
    const assetsMap = {};
    for (const a of assetsRows) {
      assetsMap[String(a.ticker || '').trim().toUpperCase()] = a;
    }

    const currencyRatesMap = {};
    try {
      const rateRows = dbInstance.prepare('SELECT pair, rate FROM currency_rates').all();
      for (const r of rateRows) currencyRatesMap[r.pair] = Number(r.rate);
    } catch {}

    let grandTotalEur = 0;
    let totalQty = 0;
    let weightedPmcSum = 0;
    let pmcQtyWeight = 0;
    let tickerMarketValueEur = 0;

    for (const p of portfolios) {
      const txs = dbInstance.prepare('SELECT * FROM transactions WHERE portfolioId = ? ORDER BY date ASC, id ASC').all(p.id);
      const hasInitialDepositTx = txs.some(t => t.type === 'DEPOSIT' && t.notes === 'Deposito iniziale');
      const startingCash = hasInitialDepositTx ? 0.0 : (Number(p.initialCash) || 0.0);
      const pCurr = String(p.currency || 'EUR').toUpperCase();
      const fxToEur = getCurrencyRate(pCurr, 'EUR', currencyRatesMap);

      const metrics = calculateHoldingsAndMetrics(
        txs,
        assetsMap,
        startingCash,
        p.costBasisMethod || 'WAC',
        pCurr,
        currencyRatesMap
      );
      grandTotalEur += (Number(metrics?.totalValue) || 0) * fxToEur;

      for (const h of (metrics?.holdings || [])) {
        if (String(h.ticker || '').trim().toUpperCase() !== cleanTicker) continue;
        const qty = Number(h.quantity) || 0;
        if (qty <= 1e-6) continue;
        totalQty += qty;
        const pmcNat = Number(h.pmcNative ?? h.pmc);
        if (isFinite(pmcNat) && pmcNat > 0) {
          weightedPmcSum += qty * pmcNat;
          pmcQtyWeight += qty;
        }
        tickerMarketValueEur += (Number(h.marketValue ?? h.currentValue) || 0) * fxToEur;
      }
    }

    if (totalQty <= 1e-6) {
      return { isHeld: false, avgCost: null, portfolioWeightPct: null };
    }

    const avgCost = pmcQtyWeight > 0 ? Number((weightedPmcSum / pmcQtyWeight).toFixed(4)) : null;
    const portfolioWeightPct = grandTotalEur > 0 ? Number(((tickerMarketValueEur / grandTotalEur) * 100).toFixed(2)) : null;
    return { isHeld: true, avgCost, portfolioWeightPct };
  } catch {
    return { isHeld: false, avgCost: null, portfolioWeightPct: null };
  }
}

/**
 * Compiles comprehensive stock context (fundamentals, multi-year history, quarterly performance, live price).
 */
async function buildWatchlistStockContext({ dbInstance, ticker, yahooFinance, marketService, secEdgarService = null, userId = null, skipLive = false }) {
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

  // Normalize ADR / dual-currency fundamentals if cached without FX conversion (e.g. BABA USD/CNY, NOV.DE EUR/DKK)
  let adrFxRate = Number(fundamentals?.fxRateToTradingCurrency) || 1;
  if (fundamentals && fundamentals.financialCurrency && fundamentals.currency &&
      String(fundamentals.financialCurrency).toUpperCase() !== String(fundamentals.currency).toUpperCase() &&
      !fundamentals.fxNormalized && yahooFinance?.normalizeAdrFinancialCurrencies) {
    let fxRate = null;
    if (!skipLive && yahooFinance?.getFxConversionRate) {
      try {
        fxRate = await yahooFinance.getFxConversionRate(fundamentals.financialCurrency, fundamentals.currency);
      } catch {}
    }
    if (fxRate && Number(fxRate) > 0) adrFxRate = Number(fxRate);
    fundamentals = yahooFinance.normalizeAdrFinancialCurrencies(fundamentals, fxRate);
    if (fundamentals.fxNormalized && cachedFundRow) {
      try {
        dbInstance.prepare(`UPDATE analysis_fundamentals_cache SET data = ?, updatedAt = datetime('now') WHERE ticker = ?`)
          .run(JSON.stringify(fundamentals), cleanTicker);
      } catch {}
    }
  }

  // Enrich US equities & SEC ADRs with official GAAP/IFRS XBRL facts (edgartools / SEC CompanyFacts)
  if (fundamentals && !fundamentals.edgar) {
    try {
      const edgarSvc = secEdgarService || require('../services/secEdgarService');
      const targetCountry = fundamentals.country || asset.country;
      const targetCurrency = fundamentals.currency || asset.currency;
      if (edgarSvc.isSecEdgarEligible(cleanTicker, targetCountry, targetCurrency)) {
        const edgarData = await edgarSvc.getSecEdgarFundamentals({
          ticker: cleanTicker,
          dbInstance,
          userId,
          country: targetCountry,
          currency: targetCurrency,
          skipLive
        });
        if (edgarData) {
          fundamentals = edgarSvc.mergeSecEdgarIntoFundamentals(fundamentals, edgarData, { fxRate: adrFxRate });
          try {
            dbInstance.prepare(`
              INSERT INTO analysis_fundamentals_cache (ticker, data, updatedAt)
              VALUES (?, ?, datetime('now'))
              ON CONFLICT(ticker) DO UPDATE SET
                data = excluded.data,
                updatedAt = datetime('now')
            `).run(cleanTicker, JSON.stringify(fundamentals));
          } catch {}
        }
      }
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

  // Resolve effective style category (respecting manual overrides from either assets or watchlist)
  const effectiveSourceAsset = (watchRow && Number(watchRow.manualOverride) === 1 && watchRow.equityCategory)
    ? { ...asset, equityCategory: watchRow.equityCategory, equityCategorySource: 'MANUAL', manualOverride: 1 }
    : asset;
  const styleInfo = resolveEffectiveEquityCategory(effectiveSourceAsset, fundamentals, { numSessions: quotes.length });

  // Sync refined sector/industry/AUTO category back to DB if asset exists
  if (asset.id && fundamentals && effectiveSourceAsset.equityCategorySource !== 'MANUAL') {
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
      if (watchRow && Number(watchRow.manualOverride) === 0 && styleInfo.equityCategory) {
        dbInstance.prepare('UPDATE analysis_watchlist SET equityCategory = ?, manualOverride = 0 WHERE ticker = ?').run(styleInfo.equityCategory, cleanTicker);
      }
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

  const stockContextObj = {
    ticker: cleanTicker,
    name: f.companyName || asset.name || watchRow?.name || cleanTicker,
    currency,
    sector: (f.sector && f.sector !== 'N/D') ? f.sector : (asset.sector || 'N/D'),
    industry: (f.industry && f.industry !== 'N/D') ? f.industry : (asset.industry || 'N/D'),
    country: (f.country && f.country !== 'N/D') ? f.country : (asset.country || 'N/D'),
    equityCategory: styleInfo.equityCategory || 'VALUE',
    equityCategorySource: styleInfo.equityCategorySource || 'AUTO',
    equityCategoryReason: styleInfo.equityCategoryReason || '',
    equityCategoryFlags: styleInfo.equityCategoryFlags || [],
    fundamentalsSource,
    asset,
    watchlist: watchRow || null,
    position: resolveUserPositionForTicker(dbInstance, cleanTicker, userId),
    fundamentals: f,
    priceContext,
    historicalPeriods,
    yearlyPriceHistory,
    quarterlyPerformance,
    quotesCount: quotes.length
  };
  if (dbInstance) {
    Object.defineProperty(stockContextObj, '_dbInstance', {
      value: dbInstance,
      enumerable: false,
      configurable: true
    });
  }
  return stockContextObj;
}

/**
 * Resolves jurisdiction-appropriate regulatory filing references for N/D hints and Rule 5 citations.
 */
function resolveRegulatoryFilingRef(country, ticker) {
  const c = String(country || '').trim().toLowerCase();
  const t = String(ticker || '').trim().toUpperCase();
  const isEuIt = /^(italy|italia|germany|germania|france|francia|spain|spagna|netherlands|olanda|paesi bassi|belgium|belgio|portugal|portogallo|switzerland|svizzera|united kingdom|uk|regno unito|ireland|irlanda|austria|sweden|svezia|norway|norvegia|denmark|danimarca|finland|finlandia|luxembourg|lussemburgo|poland|polonia|greece|grecia|czech republic|hungary)$/i.test(c)
    || /\.(MI|PA|DE|AS|MC|BR|LS|SW|L|CO|HE|ST|OL)$/i.test(t);
  if (isEuIt) {
    return {
      jurisdiction: 'EU_IT',
      docFull: 'Relazione Finanziaria Trimestrale/Annuale',
      docShort: 'Relazione Finanziaria / Earnings Call',
      ndHint: 'N/D (verificare su Relazione Finanziaria)'
    };
  }
  const isUs = /^(united states|united states of america|usa|u\.s\.|u\.s\.a\.|us|stati uniti)$/i.test(c);
  if (c && c !== 'n/d' && !isUs) {
    return {
      jurisdiction: 'FPI',
      docFull: 'Form 20-F / 6-K',
      docShort: 'Form 20-F / 6-K / Earnings Call',
      ndHint: 'N/D (verificare su Form 20-F / 6-K)'
    };
  }
  return {
    jurisdiction: 'US',
    docFull: 'Form 10-Q / 10-K',
    docShort: 'Form 10-Q / Earnings Call',
    ndHint: 'N/D (verificare su Form 10-Q / 10-K)'
  };
}

function buildPromptSnapshotMetrics(ctx, { f, pc, qp, cur, acctCur, acctSym, hasCurrencyMismatch, sym, w, revHistLines }) {
  const filingRef = resolveRegulatoryFilingRef(ctx?.country, ctx?.ticker);
  const effectiveAcctCur = acctCur || cur;
  const effectiveAcctSym = acctSym || (effectiveAcctCur === 'USD' ? '$' : (effectiveAcctCur === 'EUR' ? '€' : effectiveAcctCur));
  const todayStr = pc.quoteDate || new Date().toISOString().split('T')[0];
  let classNote = ctx.equityCategorySource === 'MANUAL'
    ? 'Manuale utente'
    : (ctx.equityCategoryReason && /^(Automatica|Override)/i.test(ctx.equityCategoryReason)
      ? ctx.equityCategoryReason
      : `Automatica${ctx.equityCategoryReason ? ` — ${ctx.equityCategoryReason}` : ''}`);
  if (Array.isArray(ctx.equityCategoryFlags) && ctx.equityCategoryFlags.includes('is_reit_use_ffo_warning') && !/FFO\/AFFO/i.test(classNote)) {
    classNote += ' — ⚠️ REIT: verifica FFO/AFFO';
  }

  const finCur = f?.financialCurrency ? String(f.financialCurrency).trim().toUpperCase() : cur;
  let currencyContextNote = '';
  if (f?.fxNormalized && finCur && finCur !== cur && f?.fxRateToTradingCurrency) {
    currencyContextNote = ` | Valuta Bilancio: ${finCur} convertita in ${cur} (FX ${f.fxRateToTradingCurrency})`;
  } else if (hasCurrencyMismatch) {
    currencyContextNote = ` | ⚠️ Valuta Quotazione (${cur}) ≠ Valuta Bilancio (${finCur}) — voci contabili in ${finCur}`;
  }

  const stopLossStr = (w && w.stopLoss) ? `${sym} ${fmtNum(w.stopLoss)}` : 'N/D';
  const takeProfitStr = (w && w.takeProfit) ? `${sym} ${fmtNum(w.takeProfit)}` : 'N/D';
  const alertStr = (w && w.alertType && w.alertPrice) ? `${w.alertType} @ ${sym} ${fmtNum(w.alertPrice)}` : 'Nessuno';
  const watchlistNotesLine = (w && w.notes) ? `\n- Note Tesi Utente: "${w.notes}"` : '';

  const posObj = ctx?.position || {};
  const posHeldQty = posObj.isHeld ? 1 : (Number(ctx?.quantity) > 0 ? Number(ctx.quantity) : 0);
  const posFormatted = formatPositionContext({
    currentPrice: pc.currentPrice,
    currency: cur,
    quantity: posHeldQty,
    avgCost: posObj.avgCost ?? ctx?.avgCost ?? null,
    portfolioWeightPct: posObj.portfolioWeightPct ?? ctx?.portfolioWeightPct ?? null
  });
  const positionStatus = posFormatted.status;
  const positionDetail = posFormatted.detail;

  const evFcfRatio = hasCurrencyMismatch
    ? `N/A (valuta mista ${cur}/${effectiveAcctCur})`
    : ((f.enterpriseValue && f.freeCashflow)
      ? (Number(f.freeCashflow) > 0 ? `${fmtNum(Number(f.enterpriseValue) / Number(f.freeCashflow), 2)}x` : 'N/A (FCF negativo)')
      : 'N/D');

  const pFcfRatio = hasCurrencyMismatch
    ? `N/A (valuta mista ${cur}/${effectiveAcctCur})`
    : ((f.marketCap && f.freeCashflow)
      ? (Number(f.freeCashflow) > 0 ? `${fmtNum(Number(f.marketCap) / Number(f.freeCashflow), 2)}x` : 'N/A (FCF negativo)')
      : 'N/D');

  const fcfMarginVal = (f.freeCashflow !== null && f.freeCashflow !== undefined && Number(f.totalRevenue) > 0)
    ? fmtRatioPct(Number(f.freeCashflow) / Number(f.totalRevenue))
    : 'N/D';

  let revGrowthYoY = 'N/D';
  if (f.revenueGrowth !== null && f.revenueGrowth !== undefined && isFinite(Number(f.revenueGrowth))) {
    revGrowthYoY = fmtRatioPct(f.revenueGrowth);
  } else if (Array.isArray(f.revenueHistory) && f.revenueHistory.length >= 2) {
    const validRev = f.revenueHistory.filter(r => r && Number(r.revenue) > 0);
    if (validRev.length >= 2) {
      const prev = validRev[validRev.length - 2];
      const last = validRev[validRev.length - 1];
      const yoy = ((Number(last.revenue) - Number(prev.revenue)) / Number(prev.revenue)) * 100;
      revGrowthYoY = `${fmtPct(yoy)} (da serie annuale ${prev.year}->${last.year})`;
    }
  }

  const isFyLaggingTtm = Boolean(f?.edgar?.is20fStaleVsYfTtm);
  const fyTag = (isFyLaggingTtm && f?.edgar?.periodEndDate)
    ? ` [FY ${f.edgar.periodEndDate} · ${f.edgar.form || '20-F'}]`
    : '';

  let roicVal = 'N/D';
  if (f.returnOnInvestedCapital !== null && f.returnOnInvestedCapital !== undefined) {
    const rc = f.roicComponents;
    if (rc && rc.investedCapital > 0) {
      const cashNote = rc.includesShortTermInvestments ? 'netto cassa+inv. ST' : 'netto cassa';
      const icNote = `IC ${fmtBigMoney(rc.investedCapital, rc.unit || effectiveAcctCur)}, ${cashNote}`;
      roicVal = isFyLaggingTtm
        ? `${fmtRatioPct(f.returnOnInvestedCapital)} [${rc.form || '20-F'} ${rc.periodEnd || f.edgar.periodEndDate} · ${icNote}]`
        : `${fmtRatioPct(f.returnOnInvestedCapital)} (${icNote})`;
    } else {
      roicVal = `${fmtRatioPct(f.returnOnInvestedCapital)}${fyTag}`;
    }
  }

  const shareDilutionVal = (f.shareDilutionYoY !== null && f.shareDilutionYoY !== undefined)
    ? `${fmtPct(f.shareDilutionYoY)}${fyTag}`
    : filingRef.ndHint;

  let sbcStr = filingRef.ndHint;
  if (f.stockBasedCompensation !== null && f.stockBasedCompensation !== undefined && isFinite(Number(f.stockBasedCompensation))) {
    const sbcVal = Number(f.stockBasedCompensation);
    const revN = Number(f.totalRevenue);
    const ocfN = Number(f.operatingCashflow);
    const parts = [];
    if (!isFyLaggingTtm) {
      if (revN > 0) parts.push(`${fmtNum((sbcVal / revN) * 100, 1)}% Ricavi`);
      if (ocfN > 0) parts.push(`${fmtNum((sbcVal / ocfN) * 100, 1)}% OCF`);
    }
    sbcStr = parts.length
      ? `${fmtBigMoney(sbcVal, effectiveAcctCur)} (${parts.join(' | ')})`
      : `${fmtBigMoney(sbcVal, effectiveAcctCur)}${fyTag}`;
  }

  const interestExpenseStr = (f.interestExpense !== null && f.interestExpense !== undefined && isFinite(Number(f.interestExpense)))
    ? `${fmtBigMoney(Math.abs(Number(f.interestExpense)), effectiveAcctCur)}${fyTag}`
    : 'N/D';

  const qRevYoYStr = (qp && qp.gaapRevenueYoY !== null && qp.gaapRevenueYoY !== undefined && isFinite(Number(qp.gaapRevenueYoY)))
    ? ` | GAAP YoY: ${fmtPct(qp.gaapRevenueYoY)}`
    : '';

  const hasEffectiveEdgar = Boolean(
    f?.edgar && f.edgar.form && (
      (Array.isArray(f.edgar.metricsApplied) && f.edgar.metricsApplied.length > 0)
      || (f.edgar.fyReference && ['operatingCashflow', 'capitalExpenditures', 'operatingIncome', 'interestExpense', 'stockBasedCompensation', 'returnOnInvestedCapital']
        .some(k => f.edgar.fyReference[k] !== null && f.edgar.fyReference[k] !== undefined))
    )
  );

  let edgarProvenanceLine = '';
  if (hasEffectiveEdgar) {
    edgarProvenanceLine = `\n- Fonte Contabile SEC EDGAR (${f.edgar.engine || 'edgartools'}): **Form ${f.edgar.form}** (Chiusura ${f.edgar.periodEndDate || 'N/D'} | Pubb. ${f.edgar.filingDate || 'N/D'} | CIK ${f.edgar.cik || 'N/D'})${Array.isArray(f.edgar.metricsApplied) && f.edgar.metricsApplied.length ? ` — Campi GAAP: ${f.edgar.metricsApplied.join(', ')}` : ''}`;
    if (f.edgar.annualRevenueYoY && f.edgar.annualRevenueYoY.yoyPct !== null) {
      const ann = f.edgar.annualRevenueYoY;
      edgarProvenanceLine += `\n- Crescita Ricavi ${ann.periodKind || 'FY'} GAAP (${ann.form || f.edgar.form} al ${ann.periodEnd || f.edgar.periodEndDate}): **${fmtPct(ann.yoyPct)}**`;
    }
    if (f.edgar.fyReference) {
      const ref = f.edgar.fyReference;
      const refParts = [];
      if (ref.operatingCashflow !== null && ref.operatingCashflow !== undefined) refParts.push(`OCF ${fmtBigMoney(ref.operatingCashflow, effectiveAcctCur)}`);
      if (ref.capitalExpenditures !== null && ref.capitalExpenditures !== undefined) refParts.push(`CapEx ${fmtBigMoney(ref.capitalExpenditures, effectiveAcctCur)}`);
      if (ref.operatingIncome !== null && ref.operatingIncome !== undefined) refParts.push(`EBIT ${fmtBigMoney(ref.operatingIncome, effectiveAcctCur)}`);
      if (ref.interestExpense !== null && ref.interestExpense !== undefined) refParts.push(`Interessi ${fmtBigMoney(ref.interestExpense, effectiveAcctCur)}`);
      if (ref.interestCoverage !== null && ref.interestCoverage !== undefined) refParts.push(`Coverage ${fmtNum(ref.interestCoverage, 2)}x`);
      if (refParts.length > 0) {
        edgarProvenanceLine += `\n- Riferimento Comparativo Form ${ref.form || '20-F'} (FY ${ref.periodEndDate || 'N/D'}${ref.lagDaysVsYfTtm ? `, sfalsato di ${ref.lagDaysVsYfTtm}gg rispetto al TTM Yahoo` : ''}): ${refParts.join(' | ')} *(flusso TTM Yahoo preservato senza mix di periodi su OCF/CapEx/FCF)*`;
      }
    }
  }

  const netDebtVal = (f.totalDebt !== null && f.totalDebt !== undefined && f.totalCash !== null && f.totalCash !== undefined)
    ? (Number(f.totalDebt) - Number(f.totalCash))
    : null;
  const netDebtStr = netDebtVal !== null
    ? `${fmtBigMoney(netDebtVal, effectiveAcctCur)} (${netDebtVal < 0 ? 'Cassa Netta' : 'Debito Netto'})`
    : 'N/D';

  const sameCashFlowWindow = !f.operatingCashflowPeriod || !f.freeCashflowPeriod || f.operatingCashflowPeriod === f.freeCashflowPeriod;
  const derivedCapex = (f.capitalExpenditures !== null && f.capitalExpenditures !== undefined)
    ? Number(f.capitalExpenditures)
    : ((sameCashFlowWindow && f.operatingCashflow !== null && f.operatingCashflow !== undefined && f.freeCashflow !== null && f.freeCashflow !== undefined)
      ? Math.max(0, Number(f.operatingCashflow) - Number(f.freeCashflow))
      : null);
  const capexStr = derivedCapex !== null
    ? (f.capitalExpenditures !== null && f.capitalExpenditures !== undefined
      ? fmtBigMoney(derivedCapex, effectiveAcctCur)
      : `${fmtBigMoney(derivedCapex, effectiveAcctCur)} (stim. OCF-FCF)`)
    : 'N/D';

  let fcfConversionStr = 'N/D';
  if (f.freeCashflow !== null && f.freeCashflow !== undefined && f.netIncome !== null && f.netIncome !== undefined) {
    if (Number(f.netIncome) > 0) {
      fcfConversionStr = `${fmtNum((Number(f.freeCashflow) / Number(f.netIncome)) * 100, 1)}%`;
    } else {
      fcfConversionStr = 'N/A (Utile <= 0)';
    }
  }

  const debtYoYStr = (f.debtGrowthYoY !== null && f.debtGrowthYoY !== undefined)
    ? `${fmtPct(f.debtGrowthYoY)}${f?.edgar?.fieldMeta?.debtYoY ? ` [${f.edgar.fieldMeta.debtYoY}]` : fyTag}`
    : filingRef.ndHint;

  const inventoryTrendStr = f.inventoryTrend
    ? String(f.inventoryTrend)
    : filingRef.ndHint;

  const fcfYieldStr = hasCurrencyMismatch
    ? `N/A (valuta mista ${cur}/${effectiveAcctCur})`
    : ((f.freeCashflow !== null && f.freeCashflow !== undefined && Number(f.marketCap) > 0)
      ? `${fmtNum((Number(f.freeCashflow) / Number(f.marketCap)) * 100, 2)}%`
      : 'N/D');

  const netDebtEbitdaStr = (netDebtVal !== null && f.ebitda !== null && f.ebitda !== undefined)
    ? (Number(f.ebitda) > 0 ? `${fmtNum(netDebtVal / Number(f.ebitda), 2)}x` : 'N/A (EBITDA <= 0)')
    : 'N/D';

  let payoutFcfStr = 'N/D';
  if (f.dividendRate && f.sharesOutstanding && f.freeCashflow !== null && f.freeCashflow !== undefined) {
    if (Number(f.freeCashflow) > 0) {
      const totalDivCost = Number(f.dividendRate) * Number(f.sharesOutstanding);
      payoutFcfStr = `${fmtNum((totalDivCost / Number(f.freeCashflow)) * 100, 1)}%`;
    } else {
      payoutFcfStr = 'N/A (FCF <= 0)';
    }
  }

  const yield5yStr = f.fiveYearAvgDividendYield ? `${fmtNum(f.fiveYearAvgDividendYield, 2)}%` : 'N/D';
  const indicatedPayoutPct = (f.dividendRate && Number(f.dividendRate) > 0 && f.trailingEps && Number(f.trailingEps) > 0 && !hasCurrencyMismatch)
    ? (Number(f.dividendRate) / Number(f.trailingEps)) * 100
    : null;
  const feedPayoutPct = (f.payoutRatio !== null && f.payoutRatio !== undefined && isFinite(Number(f.payoutRatio)))
    ? Number(f.payoutRatio)
    : null;
  const hasPayoutWindowDivergence = Boolean(
    feedPayoutPct !== null && indicatedPayoutPct !== null && Math.abs(feedPayoutPct - indicatedPayoutPct) > 10
  );
  const payoutSummaryStr = hasPayoutWindowDivergence
    ? `${fmtNum(feedPayoutPct, 1)}% (TTM yF) / ${fmtNum(indicatedPayoutPct, 1)}% (Indicato Rate/EPS)`
    : (feedPayoutPct !== null
      ? `${fmtNum(feedPayoutPct, 1)}%`
      : (indicatedPayoutPct !== null ? `${fmtNum(indicatedPayoutPct, 1)}% (Rate/EPS)` : 'N/D'));
  const ptbvStr = (f.priceToTangibleBook !== null && f.priceToTangibleBook !== undefined)
    ? `${fmtNum(f.priceToTangibleBook, 2)}x`
    : 'N/D';
  const roteStr = (f.returnOnTangibleEquity !== null && f.returnOnTangibleEquity !== undefined)
    ? fmtRatioPct(f.returnOnTangibleEquity)
    : 'N/D';
  const formatOptionalFinancialKpi = (val) => {
    if (val === null || val === undefined || val === '') return 'N/D';
    if (typeof val === 'number' && isFinite(val)) return `${fmtNum(val, 2)}%`;
    return String(val);
  };
  const capitalRatioStr = formatOptionalFinancialKpi(f.capitalRatio ?? f.cet1Ratio ?? f.solvencyRatio);
  const efficiencyRatioStr = formatOptionalFinancialKpi(f.efficiencyRatio ?? f.costToIncomeRatio ?? f.combinedRatio);
  const creditQualityStr = formatOptionalFinancialKpi(f.creditQuality ?? f.nplRatio ?? f.costOfRisk);
  const covSuffix = f?.edgar?.fieldMeta?.interestCoverage ? ` [${f.edgar.fieldMeta.interestCoverage}]` : '';
  const interestCoverageStr = (f.interestCoverage !== null && f.interestCoverage !== undefined && isFinite(Number(f.interestCoverage)))
    ? `${fmtNum(f.interestCoverage, 2)}x${covSuffix}`
    : ((f.operatingIncome !== null && f.operatingIncome !== undefined && f.interestExpense && Number(f.interestExpense) !== 0)
      ? `${fmtNum(Math.abs(Number(f.operatingIncome) / Number(f.interestExpense)), 2)}x`
      : 'N/D');
  const divGrowth5yRaw = f.dividendGrowth5Y ?? f.fiveYearDividendGrowth;
  const divGrowth5yStr = (divGrowth5yRaw !== null && divGrowth5yRaw !== undefined && divGrowth5yRaw !== '')
    ? (typeof divGrowth5yRaw === 'number' && isFinite(divGrowth5yRaw) ? fmtPct(divGrowth5yRaw) : String(divGrowth5yRaw))
    : 'N/D';

  const runRateRev = (qp && qp.revenue && Number(qp.revenue) > 0) ? Number(qp.revenue) * 4 : null;
  const hp = ctx.historicalPeriods || {};

  const annualSeriesTable = [
    '| Anno | Ricavi | Utile Netto | Profit Margin |',
    '| :--- | :--- | :--- | :--- |',
    revHistLines
  ].join('\n');

  return {
    todayStr,
    classNote,
    currencyContextNote,
    effectiveAcctCur,
    effectiveAcctSym,
    stopLossStr,
    takeProfitStr,
    alertStr,
    watchlistNotesLine,
    positionStatus,
    positionDetail,
    evFcfRatio,
    pFcfRatio,
    fcfYieldStr,
    fcfMarginVal,
    revGrowthYoY,
    roicVal,
    shareDilutionVal,
    sbcStr,
    interestExpenseStr,
    qRevYoYStr,
    edgarProvenanceLine,
    netDebtStr,
    netDebtEbitdaStr,
    payoutFcfStr,
    payoutSummaryStr,
    indicatedPayoutPct,
    hasPayoutWindowDivergence,
    hasEffectiveEdgar,
    yield5yStr,
    ptbvStr,
    roteStr,
    capitalRatioStr,
    efficiencyRatioStr,
    creditQualityStr,
    interestCoverageStr,
    divGrowth5yStr,
    capexStr,
    fcfConversionStr,
    debtYoYStr,
    inventoryTrendStr,
    runRateRev,
    hp,
    annualSeriesTable,
    filingRef
  };
}

/**
 * Builds the single consolidated formatting guidance placed immediately above every sensitivity matrix table.
 */
function buildSensitivityTableFormatNote(sym) {
  return `*(Regola tabella: mantieni esattamente le 5 colonne (\`Scenario\`, \`Assunzioni Chiave\`, \`Multiplo Target\`, \`Fair Value Stimato\`, \`Scarto vs ...\`) e i nomi \`Bear Case\`, \`Base Case\`, \`Bull Case\`; nella colonna \`Fair Value Stimato\` scrivi esclusivamente il singolo valore numerico con valuta (es. \`${sym} 149,00\`), spostando eventuali calcoli o note sotto la tabella ed evitando \`~\`, \`≈\`, parentesi o formule; in \`Scarto\` usa SEMPRE e SOLO il meno ASCII \`-\` per i negativi es. \`-30,05%\` e \`+\` per i positivi es. \`+9,89%\`, MAI \`−\`, \`–\`, \`~\`, \`≈\` o parentesi.)*`;
}

/**
 * Builds the Anti-Anchoring & Position-Status Discipline rule added across all prompt templates.
 */
function buildRule6PositionAntiAnchoring(ruleNum = 6, positionStatus = 'NON DETENUTO') {
  return `${ruleNum}. **Indipendenza dal PMC & Coerenza sullo Stato Posizione:**
   Il Fair Value, la Matrice di Sensibilità e il Giudizio sul Prezzo devono dipendere **esclusivamente dai fondamentali e dal prezzo odierno**, mai dal Prezzo Medio di Carico (PMC): vieta qualsiasi logica di *"attesa del pareggio"* o *"mediazione al ribasso solo per abbassare il PMC"*.
   Usa \`${positionStatus}\`, P&L latente e peso in portafoglio **solo nelle Sezioni 4 e 5** per:
   - Distinguere con precisione \`HOLD\` (solo se **\`IN PORTAFOGLIO\`**) da \`WATCHLIST\` (solo se **\`NON DETENUTO\`**).
   - Calibrare la gestione operativa (dimensione dell'eventuale incremento rispetto al peso attuale, trailing stop / presa di profitto parziale se in forte guadagno, revisione tesi / riduzione esposizione se in perdita con fondamentali deteriorati).`;
}

/**
 * Builds Section 5 Verdetto Finale & Sintesi Operativa for each style, enforcing HOLD/WATCHLIST separation by position status.
 */
function buildSection5VerdictBlock(category = 'VALUE', positionStatus = 'NON DETENUTO') {
  const cat = String(category || 'VALUE').trim().toUpperCase();
  const statusTag = String(positionStatus || 'NON DETENUTO').trim().toUpperCase();
  const holdRule = `* **HOLD *(applicabile solo se \`IN PORTAFOGLIO\`)*:** Upside Base tra \`-10%\` e \`+10%\` (**Prezzo Equo**) su azienda sana, oppure titolo già detenuto con sconto moderato/red flag da monitorare ma non tali da imporre la vendita.`;
  const watchlistRule = `* **WATCHLIST *(applicabile solo se \`NON DETENUTO\`)*:** Titolo non idoneo a un nuovo ingresso oggi per prezzo equo (\`-10% / +10%\`), sopravvalutazione moderata nella fascia cuscinetto, oppure per red flag fondamentali / anomalie contabili ancora irrisolte.`;
  const tailLines = (extraPriceNote = '', tacticTail = `coerente con \`${statusTag}\`, peso in portafoglio, SMA valide e livelli Watchlist.`) => `- **Giudizio sul Prezzo:** **[SOTTOVALUTATO | PREZZO EQUO (FAIR) | SOPRAVVALUTATO]** — Riporta esplicitamente lo scarto Base Case, il **Valore Ponderato (25/50/25)**${extraPriceNote ? `, ${extraPriceNote}` : ' e il rapporto di **Asimmetria Bull/Bear**.'}
- **Rating Operativo:** **[STRONG BUY | BUY | ACCUMULATE | HOLD | WATCHLIST | SELL]** — Motivazione secca in 2-3 frasi basata sui criteri della rubrica.
- **Modalità di Esecuzione Tecnica:** **[INGRESSO GRADUALE (TRANCHE/PAC) | INGRESSO DIRETTO | INCREMENTO GRADUALE | ATTESA SUPPORTO / CONFERMA | MANTENIMENTO | ALLEGGERIMENTO / CHIUSURA | NESSUNA OPERAZIONE]** — Specifica in 1 frase il piano tattico ${tacticTail}`;

  if (cat === 'GROWTH') {
    return `#### 5. Verdetto Finale & Sintesi Operativa (Derivato dai Punti 1–4)
*Calcola prima il **Valore Atteso Ponderato** (\`25% Bear + 50% Base + 25% Bull\`) e il rapporto di **Asimmetria** (\`Upside Bull / |Downside Bear|\`), poi assegna il rating usando rigidamente la rubrica sotto.*

* **Rubrica Obbligatoria di Rating Fondamentale — Stile GROWTH (separata dal timing tecnico):**
  * **STRONG BUY:** Upside Base \`>= +30%\`, Valore Ponderato \`>= +20%\`, Asimmetria \`>= 1.8x\`, crescita organica robusta, traiettoria margini/unit economics sana (o percorso credibile a FCF positivo), bilancio solido e diluizione SBC contenuta.
  * **BUY:** Upside Base tra \`+15%\` e \`+30%\` (o Valore Ponderato \`>= +12%\`), Asimmetria \`>= 1.4x\`, motore di crescita intatto, margini stabili o in espansione e cassa/runway adeguati. *(Nota: un Bear Case negativo NON impedisce il rating \`BUY\`, purché il rischio di coda sia compensato dall'upside Base/Bull; allo stesso modo, un trend sotto SMA 200 influenza la **Modalità d'Ingresso**, non degrada automaticamente un \`BUY\` fondamentale a \`WATCHLIST\`).*
  * **ACCUMULATE:** Upside Base tra \`+10%\` e \`+15%\`, oppure \`>= +15%\` in presenza di **red flag Growth concreti** (decelerazione organica, margini in compressione, FCF negativo/distorto da verificare, leva elevata o rischio diluizione SBC).
  ${holdRule}
  ${watchlistRule}
  * **SELL:** Upside Base \`< -15%\` (**Sopravvalutazione marcata** con Asimmetria \`< 1.0x\`) oppure deterioramento strutturale confermato (brusca decelerazione organica, insostenibilità dei margini, cash burn critico o diluizione SBC distruttiva).
  * *Regola Anti-Paralisi da \`N/D\`:* non declassare il rating solo perché campi secondari dello snapshot risultano \`N/D\`, se i dati disponibili non mostrano anomalie gravi; sposta tali verifiche nella Sezione 6.

${tailLines('', `coerente con \`${statusTag}\`, peso in portafoglio, le sole SMA statisticamente valide e livelli Watchlist.`)}`;
  }

  if (cat === 'CICLICO') {
    return `#### 5. Verdetto Finale & Sintesi Operativa (Derivato dai Punti 1–4)
*Calcola prima il **Valore Atteso Ponderato** (\`25% Bear + 50% Base + 25% Bull\`) e il rapporto di **Asimmetria** (\`Upside Bull / |Downside Bear|\`), poi assegna il rating usando rigidamente la rubrica sotto.*

* **Rubrica Obbligatoria di Rating Fondamentale — Stile CICLICO (separata dal timing tecnico):**
  * **STRONG BUY:** Upside Base mid-cycle \`>= +30%\`, Valore Ponderato \`>= +20%\`, Asimmetria \`>= 1.8x\`, ingresso in fase di *trough* / inizio ripresa con bilancio solido (PFN industriale gestibile) e assenza di rischio picco ciclico.
  * **BUY:** Upside Base mid-cycle tra \`+15%\` e \`+30%\` (o Valore Ponderato \`>= +12%\`), Asimmetria \`>= 1.4x\`, posizione di ciclo favorevole (non su utili di picco), leva finanziaria sostenibile e cassa operativa sotto controllo. *(Nota: un Bear Case negativo NON impedisce il rating \`BUY\`, purché il rischio di coda sia compensato dall'upside Base/Bull; allo stesso modo, un trend sotto SMA 200 influenza la **Modalità d'Ingresso**, non degrada automaticamente un \`BUY\` fondamentale a \`WATCHLIST\`).*
  * **ACCUMULATE:** Upside Base mid-cycle tra \`+10%\` e \`+15%\`, oppure \`>= +15%\` in presenza di **red flag ciclici concreti** (leva operativa inversa ancora in atto, PFN industriale elevata, margini/volumi non ancora stabilizzati o visibilità bassa sul recupero).
  ${holdRule}
  ${watchlistRule}
  * **SELL:** Upside Base mid-cycle \`< -15%\` (**Sopravvalutazione marcata** con Asimmetria \`< 1.0x\`) oppure combinazione critica di **picco ciclico con multipli estesi**, leva operativa inversa severa, cash burn non sostenibile o rischio diluizione/aumento di capitale.
  * *Regola Anti-Paralisi da \`N/D\`:* non declassare il rating solo perché campi secondari dello snapshot (es. DIO/inventari) risultano \`N/D\`, se i dati disponibili non mostrano anomalie gravi; sposta tali verifiche nella Sezione 6.

${tailLines()}`;
  }

  if (cat === 'GARP_QUALITY') {
    return `#### 5. Verdetto Finale & Sintesi Operativa (Derivato dai Punti 1–4)
*Calcola prima il **Valore Atteso Ponderato** (\`25% Bear + 50% Base + 25% Bull\`) e il rapporto di **Asimmetria** (\`Upside Bull / |Downside Bear|\`), poi assegna il rating usando rigidamente la rubrica sotto (integrando l'IRR implicito a 5 anni della Sezione 3).*

* **Rubrica Obbligatoria di Rating Fondamentale — Stile GARP / QUALITY (separata dal timing tecnico):**
  * **STRONG BUY:** Upside Base \`>= +30%\`, Valore Ponderato \`>= +20%\`, Asimmetria \`>= 1.8x\` (con IRR atteso a 5 anni molto attraente), moat intatto, ROIC nettamente sopra il costo del capitale, alta FCF Conversion e assenza di rischio *Nifty Fifty*.
  * **BUY:** Upside Base tra \`+15%\` e \`+30%\` (o Valore Ponderato \`>= +12%\`), Asimmetria \`>= 1.4x\`, qualità del compounding confermata (moat solido, ROIC/margini resilienti, FCF Conversion sana). *(Nota: un Bear Case negativo NON impedisce il rating \`BUY\`, purché il rischio di coda sia compensato dall'upside Base/Bull; allo stesso modo, un pullback sotto SMA 50/200 influenza la **Modalità d'Ingresso**, non degrada automaticamente un \`BUY\` fondamentale a \`WATCHLIST\`).*
  * **ACCUMULATE:** Upside Base tra \`+10%\` e \`+15%\`, oppure \`>= +15%\` in presenza di **red flag Quality concreti** (FCF Conversion temporaneamente compressa da CapEx elevato, calo margini trimestrali, leva in aumento o ritorno del CapEx incrementale ancora da dimostrare).
  ${holdRule}
  ${watchlistRule}
  * **SELL:** Upside Base \`< -12%\` (**Rischio Nifty Fifty / multiplo tirato** con Asimmetria \`< 1.0x\` e IRR compresso) oppure deterioramento strutturale confermato del moat, del ROIC o della qualità degli utili.
  * *Regola Anti-Paralisi da \`N/D\`:* non declassare il rating solo perché campi secondari dello snapshot risultano \`N/D\`, se i dati disponibili non mostrano anomalie gravi; sposta tali verifiche nella Sezione 6.

${tailLines('il rapporto di **Asimmetria Bull/Bear** e l\'**IRR Base a 5 anni**.', `coerente con \`${statusTag}\`, peso in portafoglio, SMA valide (evitando ingressi su estensioni paraboliche) e livelli Watchlist.`)}`;
  }

  if (cat === 'FINANCIAL_SERVICES') {
    return `#### 5. Verdetto Finale & Sintesi Operativa (Derivato dai Punti 1–4)
*Calcola prima il **Valore Atteso Ponderato** (\`25% Bear + 50% Base + 25% Bull\`) e il rapporto di **Asimmetria** (\`Upside Bull / |Downside Bear|\`), poi assegna il rating usando rigidamente la rubrica sotto.*

* **Rubrica Obbligatoria di Rating Fondamentale — Stile FINANCIAL SERVICES (separata dal timing tecnico):**
  * **STRONG BUY:** Upside Base \`>= +30%\`, Valore Ponderato \`>= +20%\`, Asimmetria \`>= 1.8x\`, forte sconto su \`P/B\` rispetto al \`ROE/RoTE\` normalizzato, solidità patrimoniale elevata e basso rischio di deterioramento credito/tassi.
  * **BUY:** Upside Base tra \`+15%\` e \`+30%\` (o Valore Ponderato \`>= +12%\`), Asimmetria \`>= 1.4x\`, \`ROE/RoTE\` sostenibile superiore al costo dell'equity (\`Ke\`), remunerazione (dividendo/buyback) ben coperta dagli utili normalizzati e profilo di rischio bilanciato. *(Nota: un Bear Case negativo NON impedisce il rating \`BUY\`, purché il rischio di coda sia contenuto e compensato dall'upside Base/Bull; allo stesso modo, un trend sotto SMA 200 influenza la **Modalità d'Ingresso**, non degrada automaticamente un \`BUY\` fondamentale a \`WATCHLIST\`).*
  * **ACCUMULATE:** Upside Base tra \`+10%\` e \`+15%\`, oppure \`>= +15%\` in presenza di **red flag finanziari concreti** (rischio picco ciclo tassi sul NII, segnali di normalizzazione/salita del Costo del Rischio o NPL, payout tirato o visibilità limitata sul capitale regolamentare).
  ${holdRule}
  ${watchlistRule}
  * **SELL:** Upside Base \`< -10%\` (**Sopravvalutato** rispetto al \`P/B\` giustificato dal \`ROE\` mid-cycle, con Asimmetria \`< 1.0x\`) oppure deterioramento strutturale confermato della qualità dell'attivo, del capitale regolamentare o della sostenibilità del dividendo.
  * *Regola Anti-Paralisi da \`N/D\`:* non declassare il rating solo perché KPI regolamentari (es. CET1, Cost/Income, NPL, CoR) risultano \`N/D\` nello snapshot, se gli indicatori di redditività e bilancio disponibili sono sani; elenca sempre tali verifiche nella Sezione 6.

${tailLines('', `coerente con \`${statusTag}\`, peso in portafoglio, SMA valide, calendario stacco cedola e livelli Watchlist.`)}`;
  }

  if (cat === 'DIFENSIVO') {
    return `#### 5. Verdetto Finale & Sintesi Operativa (Derivato dai Punti 1–4)
*Calcola prima il **Valore Atteso Ponderato** (\`25% Bear + 50% Base + 25% Bull\`) e il rapporto di **Asimmetria** (\`Upside Bull / |Downside Bear|\`), poi assegna il rating usando rigidamente la rubrica sotto.*

* **Rubrica Obbligatoria di Rating Fondamentale — Stile DIFENSIVO (separata dal timing tecnico):**
  * **STRONG BUY:** Upside Base \`>= +30%\`, Valore Ponderato \`>= +20%\`, Asimmetria \`>= 1.8x\`, forte visibilità di ricavi/utili, bilancio solido e dividendo ampiamente coperto dal FCF (nessun rischio *Dividend Trap* o *bond-proxy* tirato).
  * **BUY:** Upside Base tra \`+15%\` e \`+30%\` (o Valore Ponderato \`>= +12%\`), Asimmetria \`>= 1.4x\`, flussi di cassa stabili, dividendo sostenibile su FCF e leva finanziaria gestibile anche in scenario di tassi alti. *(Nota: un Bear Case negativo NON impedisce il rating \`BUY\`, purché il rischio di coda sia contenuto e compensato dall'upside Base/Bull; allo stesso modo, un trend sotto SMA 200 influenza la **Modalità d'Ingresso**, non degrada automaticamente un \`BUY\` fondamentale a \`WATCHLIST\`).*
  * **ACCUMULATE:** Upside Base tra \`+10%\` e \`+15%\`, oppure \`>= +15%\` in presenza di **red flag difensivi concreti** (payout su FCF tirato, leva elevata sensibile ai tassi, pressione regolatoria/tariffaria o scadenze brevettuali/volumi in lieve calo).
  ${holdRule}
  ${watchlistRule}
  * **SELL:** Upside Base \`< -10%\` (**Sopravvalutato** con Asimmetria \`< 1.0x\`, tipico di multipli *bond-proxy* eccessivi) oppure deterioramento strutturale confermato (taglio dividendo probabile, perdita brevetti/concessioni non compensata o leva insostenibile).
  * *Regola Anti-Paralisi da \`N/D\`:* non declassare il rating solo perché campi secondari dello snapshot risultano \`N/D\`, se i dati disponibili non mostrano anomalie gravi; sposta tali verifiche nella Sezione 6.

${tailLines('', `coerente con \`${statusTag}\`, peso in portafoglio, SMA valide, stacco cedola e livelli Watchlist.`)}`;
  }

  return `#### 5. Verdetto Finale & Sintesi Operativa (Derivato dai Punti 1–4)
*Calcola prima il **Valore Atteso Ponderato** (\`25% Bear + 50% Base + 25% Bull\`) e il rapporto di **Asimmetria** (\`Upside Bull / |Downside Bear|\`), poi assegna il rating usando rigidamente la rubrica sotto.*

* **Rubrica Obbligatoria di Rating Fondamentale — Stile VALUE Corporate (separata dal timing tecnico):**
  * **STRONG BUY:** Upside Base \`>= +30%\`, Valore Ponderato \`>= +20%\`, Asimmetria \`>= 1.8x\`, bilancio solido, generazione di FCF robusta e rischio Value Trap basso.
  * **BUY:** Upside Base tra \`+15%\` e \`+30%\` (o Valore Ponderato \`>= +12%\`), Asimmetria \`>= 1.4x\`, fondamentali e generazione di Free Cash Flow sani (dividendo e debito ben coperti anche in stress). *(Nota: un Bear Case negativo NON impedisce il rating \`BUY\`, purché il rischio di coda sia contenuto e compensato dall'upside Base/Bull; allo stesso modo, un trend sotto SMA 200 influenza la **Modalità d'Ingresso**, non degrada automaticamente un \`BUY\` fondamentale a \`WATCHLIST\`).*
  * **ACCUMULATE:** Upside Base tra \`+10%\` e \`+15%\`, oppure \`>= +15%\` in presenza di **red flag Value concreti** (margini in contrazione, FCF negativo/incerto, leva elevata o dividendo non coperto dal FCF).
  ${holdRule}
  ${watchlistRule}
  * **SELL:** Upside Base \`< -10%\` (**Sopravvalutato** con Asimmetria \`< 1.0x\`) oppure deterioramento strutturale confermato (Value Trap conclamata o insostenibilità di debito e flussi di cassa).
  * *Regola Anti-Paralisi da \`N/D\`:* non declassare il rating solo perché campi secondari dello snapshot risultano \`N/D\`, se i dati disponibili non mostrano anomalie gravi; sposta tali verifiche nella Sezione 6.

${tailLines()}`;
}

const SECTION_5_VERDICT_BLOCKS = {
  GROWTH: buildSection5VerdictBlock('GROWTH', 'NON DETENUTO'),
  CICLICO: buildSection5VerdictBlock('CICLICO', 'NON DETENUTO'),
  GARP_QUALITY: buildSection5VerdictBlock('GARP_QUALITY', 'NON DETENUTO'),
  VALUE: buildSection5VerdictBlock('VALUE', 'NON DETENUTO'),
  FINANCIAL_SERVICES: buildSection5VerdictBlock('FINANCIAL_SERVICES', 'NON DETENUTO'),
  DIFENSIVO: buildSection5VerdictBlock('DIFENSIVO', 'NON DETENUTO')
};

const SECTION_5_VERDICT_BLOCK = SECTION_5_VERDICT_BLOCKS.VALUE;

function buildGrowthWatchlistPrompt(ctx, base) {
  const { f, pc, qp, cur, acctCur, sym, peTrail, peFwd, divYield, beta, peHistLines } = base;
  const s = buildPromptSnapshotMetrics(ctx, base);
  const ac = acctCur || cur;
  const pubDate = qp ? (qp.reportedDate || qp.periodEndDate || 'N/D') : 'N/D';

  return `### RUOLO SPECIALISTICO (Azionario Growth)
Agisci come un analista azionario senior istituzionale (buy-side) specializzato in titoli **GROWTH** (crescita organica dei ricavi, traiettoria dei margini, Rule of 40, efficienza del capitale, moat competitivo e disciplina valutativa).
Mantieni un approccio rigorosamente empirico e **simmetricamente neutrale**: evita sia il bias rialzista/euforico sia lo scetticismo forzato non supportato dai dati.

Analizza il titolo **${ctx.ticker}** (**${ctx.name}**) — Classificazione: **GROWTH** (${s.classNote}).

---

### DATI IN INGRESSO (SNAPSHOT AL ${s.todayStr})

#### 1. PREZZO, POSIZIONAMENTO & CONTESTO TECNICO
- Prezzo Odierno: **${sym} ${fmtNum(pc.currentPrice)}** (Var. 1D: ${fmtPct(pc.dayChangePercent)} | Chiusura prec.: ${sym} ${fmtNum(pc.previousClose)})
- Range 52 Settimane: Min ${pc.fiftyTwoWeekLow ? `${sym} ${fmtNum(pc.fiftyTwoWeekLow)}` : 'N/D'} (${fmtPct(pc.pctAbove52wLow)}) | Max ${pc.fiftyTwoWeekHigh ? `${sym} ${fmtNum(pc.fiftyTwoWeekHigh)}` : 'N/D'} (${fmtPct(pc.pctFrom52wHigh)})
- Storico Disponibile in DB: **${ctx.quotesCount} sedute**
- Medie Mobili: SMA 50gg = ${pc.fiftyDayAverage ? `${sym} ${fmtNum(pc.fiftyDayAverage)}` : 'N/D'} (${fmtPct(pc.pctVsSma50)}) | SMA 200gg = ${pc.twoHundredDayAverage ? `${sym} ${fmtNum(pc.twoHundredDayAverage)}` : 'N/D'} (${fmtPct(pc.pctVsSma200)})
- Livelli Watchlist Utente: Stop Loss = ${s.stopLossStr} | Take Profit = ${s.takeProfitStr} | Alert = ${s.alertStr}${s.watchlistNotesLine}
- Stato Posizione Utente: **${s.positionStatus}** (${s.positionDetail})

#### 2. FONDAMENTALI & CONSENSO
- Profilo: Settore **${ctx.sector}** | Industria **${ctx.industry}** | Paese **${ctx.country}**${s.currencyContextNote}${s.edgarProvenanceLine}
- Dimensione: Market Cap = **${fmtBigMoney(f.marketCap, cur)}** | Enterprise Value = **${fmtBigMoney(f.enterpriseValue, cur)}**
- Multipli: P/E Trailing = ${fmtNum(peTrail, 2)}x | P/E Forward = ${fmtNum(peFwd, 2)}x | PEG = ${fmtNum(f.pegRatio, 2)}x (${f.pegSource || 'N/D'}) | P/S = ${fmtNum(f.priceToSales, 2)}x | EV/Revenue = ${fmtNum(f.enterpriseToRevenue, 2)}x | EV/EBITDA = ${fmtNum(f.enterpriseToEbitda, 2)}x | EV/FCF = ${s.evFcfRatio}
- Crescita & Redditività (TTM): Ricavi YoY = ${s.revGrowthYoY} | Gross Margin = ${fmtRatioPct(f.grossMargins)} | Operating Margin = ${fmtRatioPct(f.operatingMargins)} | Profit Margin = ${fmtRatioPct(f.profitMargins)} | FCF Margin = ${s.fcfMarginVal} | ROE = ${fmtRatioPct(f.returnOnEquity)} | ROIC = ${s.roicVal}
- Conto Economico (TTM): Ricavi = ${fmtBigMoney(f.totalRevenue, ac)} | Gross Profit = ${fmtBigMoney(f.grossProfits, ac)} | EBITDA = ${fmtBigMoney(f.ebitda, ac)} | Utile Netto = ${fmtBigMoney(f.netIncome, ac)} | EPS Trailing = ${sym} ${fmtNum(f.trailingEps, 2)} | EPS Forward = ${sym} ${fmtNum(f.forwardEps, 2)}
- Bilancio, Cassa & Diluizione: Cassa = ${fmtBigMoney(f.totalCash, ac)} | Debito Totale = ${fmtBigMoney(f.totalDebt, ac)} (Var. YoY: ${s.debtYoYStr}) | PFN = ${s.netDebtStr} | Debt/Equity = ${fmtNum(f.debtToEquity, 2)} | Interessi Passivi = ${s.interestExpenseStr} | OCF = ${fmtBigMoney(f.operatingCashflow, ac)} | CapEx = ${s.capexStr} | FCF = ${fmtBigMoney(f.freeCashflow, ac)} (FCF Conversion: ${s.fcfConversionStr}) | SBC = ${s.sbcStr} | Var. Azioni Diluite YoY = ${s.shareDilutionVal}
- Rischio & Dividendi: Beta = ${fmtNum(beta, 2)} | Dividend Yield = ${divYield ? fmtPct(divYield, false) : '0.00%'} (Rate: ${f.dividendRate ? `${sym} ${fmtNum(f.dividendRate, 2)}` : 'N/D'} | Payout: ${s.payoutSummaryStr} | Media Yield 5Y: ${s.yield5yStr})
- Consenso Analisti: Rating = **${(f.recommendationKey || 'N/D').toUpperCase()}** (${f.numberOfAnalystOpinions || 0} analisti) | Target Medio = **${pc.targetMeanPrice ? `${sym} ${fmtNum(pc.targetMeanPrice)}` : 'N/D'}** (${fmtPct(pc.upsideToMeanTargetPct)}) | Range = ${pc.targetLowPrice ? `${sym} ${fmtNum(pc.targetLowPrice)}` : 'N/D'} – ${pc.targetHighPrice ? `${sym} ${fmtNum(pc.targetHighPrice)}` : 'N/D'}

#### 3. ULTIMA TRIMESTRALE
- Periodo: **${qp ? (qp.quarter || 'N/D') : 'N/D'}** (Chiusura contabile: ${qp ? (qp.periodEndDate || 'N/D') : 'N/D'} | Pubblicazione: ${pubDate})
- EPS Q: Effettivo = ${qp && qp.epsActual !== null ? `${sym} ${fmtNum(qp.epsActual, 3)}` : 'N/D'} vs Stimato = ${qp && qp.epsEstimate !== null ? `${sym} ${fmtNum(qp.epsEstimate, 3)}` : 'N/D'} (Sorpresa: ${qp ? fmtPct(qp.surprisePercent) : 'N/D'})
- Ricavi & Margini Q: Ricavi = ${qp ? fmtBigMoney(qp.revenue, ac) : 'N/D'}${s.qRevYoYStr} (Run-rate annualizzato: ${s.runRateRev ? fmtBigMoney(s.runRateRev, ac) : 'N/D'}) | Utile Netto Q = ${qp ? fmtBigMoney(qp.earnings, ac) : 'N/D'} | Profit Margin Q = ${qp && qp.profitMargin !== null && qp.profitMargin !== undefined ? `${fmtNum(qp.profitMargin, 2)}%` : 'N/D'}
- Reazione Post-Trimestrale: Prezzo al ${qp ? (qp.priceDateUsed || pubDate) : 'N/D'} = ${qp && qp.priceAtReport ? `${sym} ${fmtNum(qp.priceAtReport)}` : 'N/D'} -> Oggi = ${sym} ${fmtNum(pc.currentPrice)} (Var.: ${qp ? fmtPct(qp.changeSinceQuarterPct) : 'N/D'} | vs Pre-trimestrale: ${qp ? fmtPct(qp.preToNowPct) : 'N/D'})
- Prossima Trimestrale attesa: ${qp && qp.nextEarningsDate ? qp.nextEarningsDate : 'N/D'}

#### 4. STORICO MULTI-PERIODO
- Performance Prezzo: 1W: ${fmtPct(s.hp['1W']?.changePct)} | 1M: ${fmtPct(s.hp['1M']?.changePct)} | 3M: ${fmtPct(s.hp['3M']?.changePct)} | 6M: ${fmtPct(s.hp['6M']?.changePct)} | 1Y: ${fmtPct(s.hp['1Y']?.changePct)} | 2Y: ${fmtPct(s.hp['2Y']?.changePct)} | 3Y: ${fmtPct(s.hp['3Y']?.changePct)} | 5Y: ${fmtPct(s.hp['5Y']?.changePct)}
- Storico Multiplo P/E: ${peHistLines}
- Serie Annuale (Ricavi, Utili & Margini):
${s.annualSeriesTable}

---

### DISCIPLINA METODOLOGICA OBBLIGATORIA

1. **Step 0 — Audit Preliminare dei Dati & Sanity Check Contabile (Priorità Assoluta):**
   Prima di ogni valutazione, verifica la coerenza aritmetica dello snapshot:
   - **Coerenza EV & Debito:** controlla \`EV ≈ Market Cap + Debito Totale - Cassa\` (rispettando il segno del delta: se l'EV dello snapshot è *inferiore* al calcolo, non attribuirlo a minority interest) e verifica la scala di \`Debt/Equity\` (intercettando valori in \`%\` senza simbolo).
   - **Coerenza Margini & Multipli:** verifica \`Utile Netto / Ricavi\` vs \`Profit Margin\` (segnala eventuali troncamenti a \`0.00%\` del provider) e scarta \`PEG Ratio\` matematicamente privi di senso (es. PEG positivo con Forward P/E negativo, o PEG incompatibile con la crescita EPS implicita dal consenso).
   - **Sanity Check su CapEx Implicito (\`OCF - FCF\`) per Ibridi Tech/Fintech:** se \`OCF - FCF\` supera il **25% dei ricavi** su aziende tech, e-commerce o con braccio fintech/credito, NON attribuire automaticamente l'intero scarto a CapEx fisico/logistico: segnala una probabile distorsione contabile del feed legata a erogazione prestiti, fondi clienti in transito o acquisto titoli a breve, da verificare sul Rendiconto Finanziario ufficiale.
   - **Validità SMA:** se \`${ctx.quotesCount}\` è inferiore a 50 o 200, dichiara le rispettive SMA statisticamente non affidabili (es. IPO recente) e non basarci strategie di trend.
   Segnala in apertura ogni anomalia, scarta i dati corrotti ed esplicita la base dati coerente usata nei calcoli.

2. **Allineamento Fiscale (FY vs CY):**
   Esplicita l'eventuale sfasamento tra Anno Fiscale aziendale e Anno Solare nelle serie annuali. Non confrontare mai un singolo trimestre o il suo run-rate annualizzato con l'intero anno precedente senza dichiararlo chiaramente.

3. **Neutralità Simmetrica & Analisi Contraria:**
   - Se il titolo è sceso dopo la trimestrale o tratta a multipli compressi, non liquidare il movimento come "semplice sentiment": indaga cause fondamentali plausibili (decelerazione ordini, compressione margini, guidance cauta).
   - Se il titolo è in forte rally o tratta a multipli estremi, non dare per scontata la realizzazione lineare del consenso: stressa la valutazione su scenari di normalizzazione della crescita e dei margini.

4. **Regola Valutativa Adattiva (Pre-Profit vs Profitable Growth):**
   Scegli il metodo coerente con la maturità del titolo nella Matrice di Sensibilità:
   - **Azienda profittevole (EPS Forward > 0 e margini maturi):** usa **EPS Normalizzato × P/E Target** oppure **FCF/azione × P/FCF Target**.
   - **Azienda in perdita o iper-crescita (EPS ≤ 0 o margini non ancora a regime):** NON inventare un EPS fittizio. Usa **Ricavi NTM / Run-Rate × EV/Sales Target** (o **Gross Profit × EV/Gross Profit**), esplicitando il *Steady-State Operating Margin* implicito necessario a giustificare quel multiplo e ricavando l'Equity Value (EV - Debito + Cassa) prima del Fair Value per azione (o scarto % diretto rispetto alla Market Cap/EV coerente).

5. **Divieto di Allucinazione (Verifiche su ${s.filingRef.docFull}):**
   Calcola metriche come la **Rule of 40** (Crescita Ricavi YoY % + FCF Margin %) solo se gli input sono presenti o derivabili dai dati forniti. Per voci non incluse nello snapshot (impegni off-balance-sheet, data center/supply commitments, diluizione da SBC, concentrazione clienti, guidance margini), **non inventare cifre**: elencale come **verifiche critiche** rimandando ai documenti della giurisdizione (\`Relazione Finanziaria\` per EU/IT; \`Form 20-F / 6-K\` per Foreign Private Issuer extra-UE/ADR; \`Form 10-Q / 10-K\` per US).

${buildRule6PositionAntiAnchoring(6, s.positionStatus)}

---

### FORMATO DI OUTPUT OBBLIGATORIO (ORDINE SEQUENZIALE RIGIDO)
*Esegui l'analisi e i calcoli PRIMA di formulare il rating finale, affinché il verdetto derivi dai numeri e non viceversa.*

#### 1. Audit Dati & Affidabilità dello Snapshot
- Elenca in 2-4 bullet sintetici eventuali anomalie contabili/feed rilevate nello Step 0 (o conferma la coerenza dei dati), l'allineamento FY/CY e la validità statistica dello storico prezzi/SMA.

#### 2. Analisi Fondamentale Growth, Trimestrale & Red Flag
- **Motore di Crescita & Qualità:** Traiettoria ricavi (incluso run-rate trimestrale vs storico), Rule of 40 (se calcolabile), sostenibilità del Gross/Operating Margin.
- **Bilancio, Cassa & Diluizione:** Generazione di OCF/FCF, peso del Debito Totale e della PFN, rischio diluizione azionaria.
- **Lettura del Mercato:** Confronto equilibrato tra tesi fondamentale (Bull) e rischi reali prezzati o ignorati dal mercato (Bear), inclusa l'analisi della reazione post-trimestrale (se disponibile).

#### 3. Valutazione al Prezzo Odierno (${sym} ${fmtNum(pc.currentPrice)}) — Matrice di Sensibilità Adattiva
*Dichiara in una riga il metodo adottato (EV/Sales, EV/Gross Profit, P/E o P/FCF) in base alla regola adattiva, inserendo eventuali passaggi intermedi EV/Equity Value nelle Assunzioni Chiave e sempre lo scarto % nell'ultima colonna.*
${buildSensitivityTableFormatNote(sym)}

| Scenario | Assunzioni Chiave (Crescita / Margini / Base Calcolo) | Multiplo Target | Fair Value Stimato | Scarto vs ${sym} ${fmtNum(pc.currentPrice)} |
| :--- | :--- | :--- | :--- | :--- |
| **Bear Case (Stress)** | *(es. decelerazione crescita / compressione margini)* | ...x | ${sym} ... | -...% |
| **Base Case** | *(scenario centrale normalizzato)* | ...x | ${sym} ... | ...% |
| **Bull Case** | *(piena esecuzione / espansione margini)* | ...x | ${sym} ... | +...% |

#### 4. Contesto Tecnico & Operatività Watchlist
- Posizionamento rispetto alle sole medie mobili statisticamente valide (evitando ingressi all-in in downtrend o su estensioni paraboliche; valuta ingressi a tranche/PAC o attesa di conferma).
- Coerenza operativa dei livelli Watchlist impostati (Stop Loss, Take Profit, Alert) rispetto al profilo di volatilità e agli scenari della matrice. Calibra la gestione operativa sullo stato **${s.positionStatus}** (evitando di suggerire 'nuove aperture' se già detenuto o 'mantenimenti' se non detenuto).

${buildSection5VerdictBlock('GROWTH', s.positionStatus)}

#### 6. Verifiche Critiche (${s.filingRef.docShort}) & Disclaimer
- Elenca **3-4 verifiche puntuali** indispensabili prima di allocare capitale (es. capex/lease commitments, breakdown SBC, concentrazione clienti, guidance margini).
- Breve disclaimer finale (analisi a scopo informativo ed educativo, non costituisce consulenza finanziaria personalizzata).`;
}

function buildCyclicalWatchlistPrompt(ctx, base) {
  const { f, pc, qp, cur, acctCur, sym, peTrail, peFwd, divYield, beta, peHistLines } = base;
  const s = buildPromptSnapshotMetrics(ctx, base);
  const ac = acctCur || cur;

  const pubDate = qp ? (qp.reportedDate || qp.periodEndDate || 'N/D') : 'N/D';
  const grossMarginQ = (qp && qp.grossMargin !== null && qp.grossMargin !== undefined)
    ? `${fmtNum(qp.grossMargin, 2)}%`
    : 'N/D';

  return `### RUOLO SPECIALISTICO (Azionario Ciclico)
Agisci come un analista azionario senior istituzionale (buy-side) specializzato in titoli **CICLICI** (semiconduttori, industriali, materie prime, auto, consumi discrezionali).
Applica una disciplina **simmetricamente neutrale** sul ciclo:
- Evita l'euforia al picco (trappola del P/E apparentemente basso su utili massimi insostenibili e leva operativa inversa).
- Evita il pessimismo automatico al ribasso (riconosci quando il prezzo sconta già una contrazione severa offrendo asimmetria favorevole).

Analizza il titolo **${ctx.ticker}** (**${ctx.name}**) — Classificazione: **CICLICO** (${s.classNote}).

---

### DATI IN INGRESSO (SNAPSHOT AL ${s.todayStr})

#### 1. PREZZO, POSIZIONAMENTO & CONTESTO TECNICO
- Prezzo Odierno: **${sym} ${fmtNum(pc.currentPrice)}** (Var. 1D: ${fmtPct(pc.dayChangePercent)} | Chiusura prec.: ${sym} ${fmtNum(pc.previousClose)})
- Range 52 Settimane: Min ${pc.fiftyTwoWeekLow ? `${sym} ${fmtNum(pc.fiftyTwoWeekLow)}` : 'N/D'} (${fmtPct(pc.pctAbove52wLow)}) | Max ${pc.fiftyTwoWeekHigh ? `${sym} ${fmtNum(pc.fiftyTwoWeekHigh)}` : 'N/D'} (${fmtPct(pc.pctFrom52wHigh)})
- Storico Disponibile in DB: **${ctx.quotesCount} sedute**
- Medie Mobili: SMA 50gg = ${pc.fiftyDayAverage ? `${sym} ${fmtNum(pc.fiftyDayAverage)}` : 'N/D'} (${fmtPct(pc.pctVsSma50)}) | SMA 200gg = ${pc.twoHundredDayAverage ? `${sym} ${fmtNum(pc.twoHundredDayAverage)}` : 'N/D'} (${fmtPct(pc.pctVsSma200)})
- Livelli Watchlist Utente: Stop Loss = ${s.stopLossStr} | Take Profit = ${s.takeProfitStr} | Alert = ${s.alertStr}${s.watchlistNotesLine}
- Stato Posizione Utente: **${s.positionStatus}** (${s.positionDetail})

#### 2. FONDAMENTALI, QUALITÀ CASSA & CONSENSO
- Profilo: Settore **${ctx.sector}** | Industria **${ctx.industry}** | Paese **${ctx.country}**${s.currencyContextNote}${s.edgarProvenanceLine}
- Dimensione: Market Cap = **${fmtBigMoney(f.marketCap, cur)}** | Enterprise Value = **${fmtBigMoney(f.enterpriseValue, cur)}**
- Multipli: P/E Trailing = ${fmtNum(peTrail, 2)}x | P/E Forward = ${fmtNum(peFwd, 2)}x | PEG = ${fmtNum(f.pegRatio, 2)}x (${f.pegSource || 'N/D'}) | P/B = ${fmtNum(f.priceToBook, 2)}x | P/S = ${fmtNum(f.priceToSales, 2)}x | EV/EBITDA = ${fmtNum(f.enterpriseToEbitda, 2)}x | EV/Revenue = ${fmtNum(f.enterpriseToRevenue, 2)}x | P/FCF = ${s.pFcfRatio}
- Margini & Ritorni (TTM): Gross Margin = ${fmtRatioPct(f.grossMargins)} | Operating Margin = ${fmtRatioPct(f.operatingMargins)} | Profit Margin = ${fmtRatioPct(f.profitMargins)} | ROE = ${fmtRatioPct(f.returnOnEquity)} | ROA = ${fmtRatioPct(f.returnOnAssets)} | ROIC = ${s.roicVal}
- Conto Economico (TTM): Ricavi = ${fmtBigMoney(f.totalRevenue, ac)} | Gross Profit = ${fmtBigMoney(f.grossProfits, ac)} | EBITDA = ${fmtBigMoney(f.ebitda, ac)} | Utile Netto = ${fmtBigMoney(f.netIncome, ac)} | EPS Trailing = ${sym} ${fmtNum(f.trailingEps, 2)} | EPS Forward = ${sym} ${fmtNum(f.forwardEps, 2)}
- Bilancio, Cassa & Ciclo Capitale Circolante: Cassa = ${fmtBigMoney(f.totalCash, ac)} | Debito Totale = ${fmtBigMoney(f.totalDebt, ac)} (Var. YoY: ${s.debtYoYStr}) | PFN (Debito - Cassa) = ${s.netDebtStr} | Debt/Equity Ratio = ${fmtNum(f.debtToEquity, 2)} | Interessi Passivi = ${s.interestExpenseStr} (Coverage: ${s.interestCoverageStr}) | OCF = ${fmtBigMoney(f.operatingCashflow, ac)} | CapEx = ${s.capexStr} | FCF = ${fmtBigMoney(f.freeCashflow, ac)} (FCF Conversion: ${s.fcfConversionStr}) | Inventari YoY / DIO = ${s.inventoryTrendStr}
- Rischio & Dividendi: Beta = ${fmtNum(beta, 2)} | Dividend Yield = ${divYield ? fmtPct(divYield, false) : '0.00%'} (Rate: ${f.dividendRate ? `${sym} ${fmtNum(f.dividendRate, 2)}` : 'N/D'} | Payout: ${s.payoutSummaryStr} | Media Yield 5Y: ${s.yield5yStr})
- Consenso Analisti: Rating = **${(f.recommendationKey || 'N/D').toUpperCase()}** (${f.numberOfAnalystOpinions || 0} analisti) | Target Medio = **${pc.targetMeanPrice ? `${sym} ${fmtNum(pc.targetMeanPrice)}` : 'N/D'}** (${fmtPct(pc.upsideToMeanTargetPct)}) | Range = ${pc.targetLowPrice ? `${sym} ${fmtNum(pc.targetLowPrice)}` : 'N/D'} – ${pc.targetHighPrice ? `${sym} ${fmtNum(pc.targetHighPrice)}` : 'N/D'}

#### 3. ULTIMA TRIMESTRALE
- Periodo: **${qp ? (qp.quarter || 'N/D') : 'N/D'}** (Chiusura contabile: ${qp ? (qp.periodEndDate || 'N/D') : 'N/D'} | Pubblicazione: ${pubDate})
- EPS Q: Effettivo = ${qp && qp.epsActual !== null ? `${sym} ${fmtNum(qp.epsActual, 3)}` : 'N/D'} vs Stimato = ${qp && qp.epsEstimate !== null ? `${sym} ${fmtNum(qp.epsEstimate, 3)}` : 'N/D'} (Sorpresa: ${qp ? fmtPct(qp.surprisePercent) : 'N/D'})
- Risultati Q: Ricavi = ${qp ? fmtBigMoney(qp.revenue, ac) : 'N/D'}${s.qRevYoYStr} (Run-rate annualizzato: ${s.runRateRev ? fmtBigMoney(s.runRateRev, ac) : 'N/D'}) | Gross Margin Q = ${grossMarginQ} | Utile Netto Q = ${qp ? fmtBigMoney(qp.earnings, ac) : 'N/D'} | Profit Margin Q = ${qp && qp.profitMargin !== null && qp.profitMargin !== undefined ? `${fmtNum(qp.profitMargin, 2)}%` : 'N/D'}
- Reazione Post-Trimestrale: Prezzo al ${qp ? (qp.priceDateUsed || pubDate) : 'N/D'} = ${qp && qp.priceAtReport ? `${sym} ${fmtNum(qp.priceAtReport)}` : 'N/D'} -> Oggi = ${sym} ${fmtNum(pc.currentPrice)} (Var.: ${qp ? fmtPct(qp.changeSinceQuarterPct) : 'N/D'} | vs Pre-trimestrale: ${qp ? fmtPct(qp.preToNowPct) : 'N/D'})
- Prossima Trimestrale attesa: ${qp && qp.nextEarningsDate ? qp.nextEarningsDate : 'N/D'}

#### 4. STORICO MULTI-PERIODO
- Performance Prezzo: 1W: ${fmtPct(s.hp['1W']?.changePct)} | 1M: ${fmtPct(s.hp['1M']?.changePct)} | 3M: ${fmtPct(s.hp['3M']?.changePct)} | 6M: ${fmtPct(s.hp['6M']?.changePct)} | 1Y: ${fmtPct(s.hp['1Y']?.changePct)} | 3Y: ${fmtPct(s.hp['3Y']?.changePct)} | 5Y: ${fmtPct(s.hp['5Y']?.changePct)}
- Storico Multiplo P/E: ${peHistLines}
- Serie Annuale (Ricavi, Margini & Utili):
${s.annualSeriesTable}

---

### DISCIPLINA METODOLOGICA OBBLIGATORIA

1. **Step 0 — Audit Preliminare dei Dati (Priorità Assoluta):**
   Verifica prima di tutto la coerenza aritmetica dello snapshot:
   - Controlla **EV ≈ Market Cap + Debito - Cassa** (segnala EV stantii o segni PFN invertiti).
   - Controlla la scala di **Debt/Equity** (verifica contro **Debito / (Market Cap / P/B)** per intercettare valori espressi in **%** senza simbolo).
   - Verifica la coerenza tra **Profit Margin Q** vs **Profit Margin TTM**, la **FCF Conversion** (**FCF / Utile Netto**) e la validità statistica delle SMA rispetto a **Storico Disponibile in DB (${ctx.quotesCount} sedute)**.
   Segnala in apertura ogni anomalia, scarta i multipli corrotti ed esplicita i valori coerenti usati.

2. **Allineamento Fiscale (FY vs CY) & Posizione nel Ciclo:**
   Chiarisci esplicitamente l'allineamento tra Anno Fiscale (FY) delle serie annuali e data contabile dell'ultima trimestrale prima di calcolare tassi di crescita o confrontare il run-rate. Identifica la fase ciclica (*trough/ripresa, espansione, picco/late-cycle, contrazione/destocking*).

3. **Divieto di Ragionamento Circolare ("Trappola del P/E Invertito"):**
   - NON usare mai un **Forward P/E** o un **PEG** bassi calcolati su EPS di consenso di picco come prova di sottovalutazione: nei ciclici gli utili di picco precedono spesso la contrazione.
   - Allo stesso modo, non liquidare un calo post-trimestrale come "semplice sentiment": testa prima le spiegazioni fondamentali (compressione margini sequenziale, dipendenza da capex clienti, picco ordini), poi verifica se il mercato stia già prezzando eccessivamente lo scenario negativo.

4. **Ancoraggio Obbligatorio della Valutazione Mid-Cycle:**
   Nella Matrice di Sensibilità, costruisci i tre scenari ancorando esplicitamente l'**EPS Normalizzato (o EBITDA/FCF mid-cycle)** a parametri trasparenti:
   - **Bear Case (Contrazione ciclica):** applica una contrazione esplicita dei ricavi e/o un ritorno dei margini verso la media storica di metà/basso ciclo (leva operativa inversa), usando un multiplo difensivo (**EV/EBITDA**, **P/E mid-cycle** o **P/B** coerente con ROE normalizzato).
   - **Base Case (Mid-Cycle):** margini normalizzati sostenibili oltre il picco e crescita moderata.
   - **Bull Case (Estensione del ciclo):** tenuta o espansione dei margini e conferma della traiettoria di consenso.

5. **Divieto di Allucinazione (Verifiche su ${s.filingRef.docFull}):**
   Non inventare trend storici assenti nello snapshot (es. variazione storica del debito, ordini in portafoglio, impegni *take-or-pay* / supply commitments, garanzie capex, concentrazione clienti, breakdown inventari): segnalali come **verifiche critiche** rimandando ai documenti della giurisdizione (\`Relazione Finanziaria\` per EU/IT; \`Form 20-F / 6-K\` per Foreign Private Issuer extra-UE/ADR; \`Form 10-Q / 10-K\` per US).

${buildRule6PositionAntiAnchoring(6, s.positionStatus)}

---

### FORMATO DI OUTPUT OBBLIGATORIO (ORDINE SEQUENZIALE RIGIDO)
*Completa analisi, audit e matrice PRIMA di formulare il rating, affinché il verdetto discenda dai calcoli.*

#### 1. Audit Dati & Allineamento FY/CY
- Elenca in 2-4 bullet sintetici eventuali incongruenze rilevate nello Step 0 (EV, D/E, FCF Conversion, discrepanze FY/CY) e conferma la base dati adottata per l'analisi.

#### 2. Fase del Ciclo, Qualità degli Utili & Red Flag
- **Posizionamento nel Ciclo & Trimestrale:** Evoluzione pluriennale (FY allineato), dinamica di **Profit/Gross Margin** nell'ultimo trimestre vs TTM e lettura della reazione post-trimestrale.
- **Qualità Cassa & Bilancio:** Analisi di OCF, FCF, FCF Conversion, PFN/Debito e segnali di leva operativa o capitale circolante (inventari, se presenti).
- **Tesi Bull vs Scetticismo Bear:** Confronto equilibrato tra ciò che sostiene il ciclo e i rischi reali prezzati dal mercato.

#### 3. Valutazione al Prezzo Odierno (${sym} ${fmtNum(pc.currentPrice)}) — Matrice di Sensibilità Mid-Cycle
*Specifica il multiplo adottato (P/E mid-cycle, EV/EBITDA o P/FCF) e il metodo di normalizzazione dei margini.*
${buildSensitivityTableFormatNote(sym)}

| Scenario | Assunzioni Chiave (Ricavi / Margine Normalizzato / EPS o FCF) | Multiplo Target | Fair Value Stimato | Scarto vs ${sym} ${fmtNum(pc.currentPrice)} |
| :--- | :--- | :--- | :--- | :--- |
| **Bear Case (Contrazione)** | *(es. leva operativa inversa / ritorno a margini storici)* | ...x | ${sym} ... | -...% |
| **Base Case (Mid-Cycle)** | *(scenario centrale normalizzato)* | ...x | ${sym} ... | ...% |
| **Bull Case (Estensione Ciclo)** | *(esecuzione consenso / tenuta margini)* | ...x | ${sym} ... | +...% |

#### 4. Contesto Tecnico & Disciplina Operativa
- Valuta autonomamente il regime tecnico rispetto a SMA 50gg e SMA 200gg (se statisticamente valide): se il titolo è sotto entrambe le medie, gestisci il rischio di ingresso prematuro (tranche/PAC o attesa di stabilizzazione/inversione) senza dogmatismi.
- Valuta l'adeguatezza dei livelli Watchlist (Stop Loss, Take Profit, Alert) rispetto al Beta (${fmtNum(beta, 2)}) e ai livelli Bear/Base. Calibra la gestione operativa sullo stato **${s.positionStatus}** (evitando di suggerire 'nuove aperture' se già detenuto o 'mantenimenti' se non detenuto).

${buildSection5VerdictBlock('CICLICO', s.positionStatus)}

#### 6. Verifiche Critiche (${s.filingRef.docShort}) & Disclaimer
- **3-4 verifiche puntuali** (es. supply/capex commitments off-balance-sheet, concentrazione top clienti, dinamica inventari/backlog, guidance Gross Margin prossimo trimestre).
- Breve disclaimer finale (scopo informativo ed educativo, non consulenza finanziaria personalizzata).`;
}

function buildFinancialServicesWatchlistPrompt(ctx, base) {
  const { f, pc, qp, cur, acctCur, sym, peTrail, peFwd, divYield, beta, peHistLines } = base;
  const s = buildPromptSnapshotMetrics(ctx, base);
  const ac = acctCur || cur;

  const pubDate = qp ? (qp.reportedDate || qp.periodEndDate || 'N/D') : 'N/D';

  return `### RUOLO SPECIALISTICO (Azionario Financial Services)
Agisci come un analista azionario senior istituzionale (buy-side) specializzato in **Banche, Assicurazioni e Servizi Finanziari** (valutazione \`P/B\` vs \`ROE/RoTE\`, solidità patrimoniale regolamentare, qualità del credito/sottoscrizione, sensibilità al ciclo dei tassi d'interesse e sostenibilità del Total Shareholder Return).
Mantieni una postura **simmetricamente neutrale**: evita l'illusione di multipli bassi al picco del ciclo dei tassi o prima di un deterioramento del credito, ma riconosci quando il mercato sconta uno stress eccessivo su istituti ben capitalizzati e profittevoli.

Analizza il titolo **${ctx.ticker}** (**${ctx.name}**) — Classificazione: **FINANCIAL SERVICES** (${s.classNote}).

---

### DATI IN INGRESSO (SNAPSHOT AL ${s.todayStr})

#### 1. PREZZO, POSIZIONAMENTO & CONTESTO TECNICO
- Prezzo Odierno: **${sym} ${fmtNum(pc.currentPrice)}** (Var. 1D: ${fmtPct(pc.dayChangePercent)} | Chiusura prec.: ${sym} ${fmtNum(pc.previousClose)})
- Range 52 Settimane: Min ${pc.fiftyTwoWeekLow ? `${sym} ${fmtNum(pc.fiftyTwoWeekLow)}` : 'N/D'} (${fmtPct(pc.pctAbove52wLow)}) | Max ${pc.fiftyTwoWeekHigh ? `${sym} ${fmtNum(pc.fiftyTwoWeekHigh)}` : 'N/D'} (${fmtPct(pc.pctFrom52wHigh)})
- Storico Disponibile in DB: **${ctx.quotesCount} sedute**
- Medie Mobili: SMA 50gg = ${pc.fiftyDayAverage ? `${sym} ${fmtNum(pc.fiftyDayAverage)}` : 'N/D'} (${fmtPct(pc.pctVsSma50)}) | SMA 200gg = ${pc.twoHundredDayAverage ? `${sym} ${fmtNum(pc.twoHundredDayAverage)}` : 'N/D'} (${fmtPct(pc.pctVsSma200)})
- Livelli Watchlist Utente: Stop Loss = ${s.stopLossStr} | Take Profit = ${s.takeProfitStr} | Alert = ${s.alertStr}${s.watchlistNotesLine}
- Stato Posizione Utente: **${s.positionStatus}** (${s.positionDetail})

#### 2. FONDAMENTALI FINANZIARI, REMUNERAZIONE & CONSENSO
- Profilo: Settore **${ctx.sector}** | Industria **${ctx.industry}** | Paese **${ctx.country}**${s.currencyContextNote}
- Dimensione: Market Cap = **${fmtBigMoney(f.marketCap, cur)}**
- Multipli Pertinenti: P/E Trailing = ${fmtNum(peTrail, 2)}x | P/E Forward = ${fmtNum(peFwd, 2)}x | Price/Book (P/B) = ${fmtNum(f.priceToBook, 2)}x | Price/TBV = ${s.ptbvStr} | PEG = ${fmtNum(f.pegRatio, 2)}x (${f.pegSource || 'N/D'})
- Redditività & Efficienza (TTM): ROE = ${fmtRatioPct(f.returnOnEquity)} | RoTE = ${s.roteStr} | ROA = ${fmtRatioPct(f.returnOnAssets)} | Operating Margin = ${fmtRatioPct(f.operatingMargins)} | Profit Margin = ${fmtRatioPct(f.profitMargins)}
- Conto Economico (TTM): Ricavi / Margine di Intermediazione = ${fmtBigMoney(f.totalRevenue, ac)} | Utile Netto = ${fmtBigMoney(f.netIncome, ac)} | EPS Trailing = ${sym} ${fmtNum(f.trailingEps, 2)} | EPS Forward = ${sym} ${fmtNum(f.forwardEps, 2)}
- KPI Regolamentari & Qualità Attivo *(se disponibili)*: CET1 / Solvency II = ${s.capitalRatioStr} | Cost/Income o Combined Ratio = ${s.efficiencyRatioStr} | NPL Ratio / Costo del Rischio = ${s.creditQualityStr}
- Remunerazione Azionisti & Rischio: Dividend Yield = **${divYield ? fmtPct(divYield, false) : '0.00%'}** (Rate: ${f.dividendRate ? `${sym} ${fmtNum(f.dividendRate, 2)}` : 'N/D'} | Payout Ratio: ${s.payoutSummaryStr} | Media Yield 5Y: ${s.yield5yStr}) | Var. Azioni Diluite YoY (Buyback) = ${s.shareDilutionVal} | Beta = ${fmtNum(beta, 2)}
- Consenso Analisti: Rating = **${(f.recommendationKey || 'N/D').toUpperCase()}** (${f.numberOfAnalystOpinions || 0} analisti) | Target Medio = **${pc.targetMeanPrice ? `${sym} ${fmtNum(pc.targetMeanPrice)}` : 'N/D'}** (${fmtPct(pc.upsideToMeanTargetPct)}) | Range = ${pc.targetLowPrice ? `${sym} ${fmtNum(pc.targetLowPrice)}` : 'N/D'} – ${pc.targetHighPrice ? `${sym} ${fmtNum(pc.targetHighPrice)}` : 'N/D'}

#### 3. ULTIMA TRIMESTRALE
- Periodo: **${qp ? (qp.quarter || 'N/D') : 'N/D'}** (Chiusura contabile: ${qp ? (qp.periodEndDate || 'N/D') : 'N/D'} | Pubblicazione: ${pubDate})
- EPS Q: Effettivo = ${qp && qp.epsActual !== null ? `${sym} ${fmtNum(qp.epsActual, 3)}` : 'N/D'} vs Stimato = ${qp && qp.epsEstimate !== null ? `${sym} ${fmtNum(qp.epsEstimate, 3)}` : 'N/D'} (Sorpresa: ${qp ? fmtPct(qp.surprisePercent) : 'N/D'})
- Risultati Q: Ricavi / Margine Int. Q = ${qp ? fmtBigMoney(qp.revenue, ac) : 'N/D'} (Run-rate annualizzato: ${s.runRateRev ? fmtBigMoney(s.runRateRev, ac) : 'N/D'}) | Utile Netto Q = ${qp ? fmtBigMoney(qp.earnings, ac) : 'N/D'} | Profit Margin Q = ${qp && qp.profitMargin !== null && qp.profitMargin !== undefined ? `${fmtNum(qp.profitMargin, 2)}%` : 'N/D'}
- Reazione Post-Trimestrale: Prezzo al ${qp ? (qp.priceDateUsed || pubDate) : 'N/D'} = ${qp && qp.priceAtReport ? `${sym} ${fmtNum(qp.priceAtReport)}` : 'N/D'} -> Oggi = ${sym} ${fmtNum(pc.currentPrice)} (Var.: ${qp ? fmtPct(qp.changeSinceQuarterPct) : 'N/D'} | vs Pre-trimestrale: ${qp ? fmtPct(qp.preToNowPct) : 'N/D'})
- Prossima Trimestrale attesa: ${qp && qp.nextEarningsDate ? qp.nextEarningsDate : 'N/D'}

#### 4. STORICO MULTI-PERIODO
- Performance Prezzo: 1W: ${fmtPct(s.hp['1W']?.changePct)} | 1M: ${fmtPct(s.hp['1M']?.changePct)} | 3M: ${fmtPct(s.hp['3M']?.changePct)} | 6M: ${fmtPct(s.hp['6M']?.changePct)} | 1Y: ${fmtPct(s.hp['1Y']?.changePct)} | 2Y: ${fmtPct(s.hp['2Y']?.changePct)} | 3Y: ${fmtPct(s.hp['3Y']?.changePct)} | 5Y: ${fmtPct(s.hp['5Y']?.changePct)}
- Storico Multiplo P/E: ${peHistLines}
- Serie Annuale (Ricavi, Utili & Margini):
${s.annualSeriesTable}

---

### DISCIPLINA METODOLOGICA OBBLIGATORIA

1. **Step 0 — Audit Dati & Perimetro Contabile Finanziario (Priorità Assoluta):**
   - **Esclusione metriche industriali:** NON utilizzare né richiedere \`Enterprise Value\`, \`EV/EBITDA\`, \`Gross Margin\`, \`Free Cash Flow\`, \`PFN\` o \`Debito Totale\` (non significativi per banche e assicurazioni).
   - **Adattamento per sotto-settore (${ctx.industry}):** calibra i driver su **Banche** (NII vs Commissioni, Cost/Income, Costo del Rischio/NPL, CET1), **Assicurazioni** (Combined Ratio, rendimento portafoglio investimenti, Solvency II) oppure **Asset Manager** (masse in gestione AUM, raccolta netta, margine commissionale).
   - **Audit numerico:** verifica \`Dividend Rate / EPS\` vs \`Payout Ratio\`, segnala \`PEG Ratio\` distorti da base storica anomala (es. balzo utili da rialzo tassi), chiarisci l'allineamento **FY vs CY** e controlla la validità statistica delle SMA rispetto a ${ctx.quotesCount} sedute.

2. **Sostenibilità della Redditività nel Ciclo dei Tassi e del Credito:**
   Un \`P/E\` a singola cifra o un \`Dividend Yield\` elevato possono nascondere un **picco ciclico di redditività** (es. picco del Margine di Interesse NII prima di tagli dei tassi o costo del rischio artificialmente basso). Verifica se l'evoluzione pluriennale di ricavi, \`ROE\` e \`Profit Margin\` rifletta un miglioramento strutturale (commissioni, wealth management, tagli costi) o una coda favorevole dei tassi.

3. **Ancoraggio Matematico Obbligatorio (\`P/B vs ROE\` + \`P/E\`):**
   Nella valutazione incrocia sempre due metodologie coerenti:
   - **Controllo Gordon / Residual Income sul Book Value:** calcola il \`P/B\` teorico giustificato come \`P/B equo ≈ (ROE Normalizzato - g) / (Ke - g)\` (esplicitando i parametri \`ROE\`, crescita \`g\` e costo dell'equity \`Ke\` coerente con ${ctx.country} e \`Beta\`).
   - **Valutazione su Utili Normalizzati:** \`EPS Normalizzato × P/E Target\` (stressando gli utili nel Bear Case per calo tassi / compressione NII o aumento rettifiche su crediti / sinistralità).

4. **Total Shareholder Return & Buffer Patrimoniale:**
   Valuta la sostenibilità del dividendo e di eventuali buyback non solo rispetto al \`Payout Ratio\` attuale, ma rispetto alla capacità di generare capitale organico in uno scenario avverso (tenuta del Payout anche con calo utili del 15-25%).

5. **Divieto di Allucinazione & Fonti Regolamentari Coerenti con ${ctx.country}:**
   Non inventare mai \`CET1\`, \`NPL\`, \`Cost/Income\`, \`Combined Ratio\` o \`Solvency II\` se risultano \`N/D\` nello snapshot. Elencali come **verifiche critiche** rimandando ai documenti ufficiali della giurisdizione (\`Relazione Finanziaria Trimestrale/Semestrale, Informativa Pillar 3 / Solvency II SFCR e Presentazione Risultati\` per EU/IT; \`Form 20-F / 6-K\` per Foreign Private Issuer; \`Form 10-Q / 10-K / FFIEC Call Report\` per US).

${buildRule6PositionAntiAnchoring(6, s.positionStatus)}

---

### FORMATO DI OUTPUT OBBLIGATORIO (ORDINE SEQUENZIALE RIGIDO)
*Completa audit, analisi e calcoli PRIMA del rating finale, affinché il verdetto discenda dai numeri.*

#### 1. Audit Dati, Sotto-Settore & Allineamento FY/CY
- Conferma il sotto-settore finanziario (**Banca / Assicurazione / Asset Manager**), segnala in 2-4 bullet eventuali anomalie dello snapshot (Payout vs Rate/EPS, PEG distorto, FY/CY, validità SMA) ed esplicita eventuali KPI regolamentari mancanti (\`N/D\`).

#### 2. Analisi Fondamentale Finanziaria, Ciclo Tassi/Credito & Remunerazione
- **Traiettoria Utili, ROE & Trimestrale:** Lettura dello storico pluriennale e dell'ultima trimestrale; distingui tra redditività strutturale e componenti sensibili ai tassi/ciclo.
- **Analisi \`P/B vs ROE\` & Remunerazione:** Confronta il \`P/B\` attuale (${fmtNum(f.priceToBook, 2)}x) con il \`ROE\` (${fmtRatioPct(f.returnOnEquity)}) usando la formula \`P/B equo\`, e valuta la tenuta del Dividend Yield (${divYield ? fmtPct(divYield, false) : '0.00%'}) e di eventuali buyback.
- **Tesi Costruttiva vs Scetticismo del Mercato:** Confronto equilibrato tra sconto valutativo/remunerazione e rischi reali prezzati (normalizzazione NII, costo del rischio, tasse bancarie/regolamentazione).

#### 3. Valutazione al Prezzo Odierno (${sym} ${fmtNum(pc.currentPrice)}) — Matrice di Sensibilità
*Incrocia \`EPS Normalizzato × P/E Target\` con la verifica di coerenza \`P/B Giustificato ≈ (ROE - g) / (Ke - g)\`.*
${buildSensitivityTableFormatNote(sym)}

| Scenario | Assunzioni Chiave (EPS Normalizzato / ROE Stress / Ciclo Tassi-Credito) | Multiplo Target (P/E e P/B implicito) | Fair Value Stimato | Scarto vs ${sym} ${fmtNum(pc.currentPrice)} |
| :--- | :--- | :--- | :--- | :--- |
| **Bear Case (Stress)** | *(es. compressione NII / aumento CoR o Combined Ratio -> ROE ridotto)* | ...x P/E (...x P/B) | ${sym} ... | -...% |
| **Base Case** | *(ROE normalizzato sostenibile mid-cycle)* | ...x P/E (...x P/B) | ${sym} ... | ...% |
| **Bull Case** | *(tenuta ROE / crescita commissioni / re-rating multiplo)* | ...x P/E (...x P/B) | ${sym} ... | +...% |

#### 4. Contesto Tecnico & Disciplina d'Ingresso
- Valuta proporzionalmente il posizionamento rispetto a SMA 50gg e SMA 200gg (distinguendo tra normale consolidamento/pullback e downtrend strutturale) e definisci la strategia d'ingresso (tranche/PAC vs attesa supporti/conferme).
- Commenta la gestione dei livelli Watchlist (Stop Loss, Take Profit, Alert) tenendo conto del Beta (${fmtNum(beta, 2)}) e dello stacco cedola (Dividend Yield ${divYield ? fmtPct(divYield, false) : '0.00%'}). Calibra la gestione operativa sullo stato **${s.positionStatus}** (evitando di suggerire 'nuove aperture' se già detenuto o 'mantenimenti' se non detenuto).

${buildSection5VerdictBlock('FINANCIAL_SERVICES', s.positionStatus)}

#### 6. Verifiche Critiche (Bilancio / Pillar 3 / Guidance) & Disclaimer
- **3-4 verifiche puntuali** calibrate sul sotto-settore (es. per Banche: CET1 Ratio fully loaded, Cost/Income, Costo del Rischio e NPL Ratio, sensibilità NII a -100 bps di tassi, autorizzazioni BCE su buyback; per Assicurazioni: Solvency II, Combined Ratio, duration bond portfolio).
- Breve disclaimer finale (scopo informativo ed educativo, non consulenza finanziaria personalizzata).`;
}

function buildValueWatchlistPrompt(ctx, base) {
  const { f, pc, qp, cur, acctCur, sym, peTrail, peFwd, divYield, beta, peHistLines } = base;
  const s = buildPromptSnapshotMetrics(ctx, base);
  const ac = acctCur || cur;

  const pubDate = qp ? (qp.reportedDate || qp.periodEndDate || 'N/D') : 'N/D';

  return `### RUOLO SPECIALISTICO (Azionario Value — Corporate)
Agisci come un analista azionario senior istituzionale (buy-side) specializzato in titoli **VALUE non finanziari** (valore intrinseco, generazione di Free Cash Flow, margine di sicurezza, allocazione del capitale e diagnosi rigorosa delle **Value Trap**).
Mantieni una postura **simmetricamente neutrale**: diffida dei multipli apparentemente bassi su business in erosione strutturale, ma riconosci quando il mercato sta prezzando uno scenario eccessivamente pessimistico offrendo un margine di sicurezza reale.

Analizza il titolo **${ctx.ticker}** (**${ctx.name}**) — Classificazione: **VALUE (Corporate)** (${s.classNote}).

---

### DATI IN INGRESSO (SNAPSHOT AL ${s.todayStr})

#### 1. PREZZO, POSIZIONAMENTO & CONTESTO TECNICO
- Prezzo Odierno: **${sym} ${fmtNum(pc.currentPrice)}** (Var. 1D: ${fmtPct(pc.dayChangePercent)} | Chiusura prec.: ${sym} ${fmtNum(pc.previousClose)})
- Range 52 Settimane: Min ${pc.fiftyTwoWeekLow ? `${sym} ${fmtNum(pc.fiftyTwoWeekLow)}` : 'N/D'} (${fmtPct(pc.pctAbove52wLow)}) | Max ${pc.fiftyTwoWeekHigh ? `${sym} ${fmtNum(pc.fiftyTwoWeekHigh)}` : 'N/D'} (${fmtPct(pc.pctFrom52wHigh)})
- Storico Disponibile in DB: **${ctx.quotesCount} sedute**
- Medie Mobili: SMA 50gg = ${pc.fiftyDayAverage ? `${sym} ${fmtNum(pc.fiftyDayAverage)}` : 'N/D'} (${fmtPct(pc.pctVsSma50)}) | SMA 200gg = ${pc.twoHundredDayAverage ? `${sym} ${fmtNum(pc.twoHundredDayAverage)}` : 'N/D'} (${fmtPct(pc.pctVsSma200)})
- Livelli Watchlist Utente: Stop Loss = ${s.stopLossStr} | Take Profit = ${s.takeProfitStr} | Alert = ${s.alertStr}${s.watchlistNotesLine}
- Stato Posizione Utente: **${s.positionStatus}** (${s.positionDetail})

#### 2. FONDAMENTALI, FLUSSI DI CASSA & CONSENSO
- Profilo: Settore **${ctx.sector}** | Industria **${ctx.industry}** | Paese **${ctx.country}**${s.currencyContextNote}${s.edgarProvenanceLine}
- Dimensione: Market Cap = **${fmtBigMoney(f.marketCap, cur)}** | Enterprise Value = **${fmtBigMoney(f.enterpriseValue, cur)}**
- Multipli: P/E Trailing = ${fmtNum(peTrail, 2)}x | P/E Forward = ${fmtNum(peFwd, 2)}x | PEG = ${fmtNum(f.pegRatio, 2)}x (${f.pegSource || 'N/D'}) | P/B = ${fmtNum(f.priceToBook, 2)}x | P/S = ${fmtNum(f.priceToSales, 2)}x | EV/EBITDA = ${fmtNum(f.enterpriseToEbitda, 2)}x | EV/Revenue = ${fmtNum(f.enterpriseToRevenue, 2)}x | P/FCF = ${s.pFcfRatio} | FCF Yield = ${s.fcfYieldStr}
- Margini & Ritorni (TTM): Gross Margin = ${fmtRatioPct(f.grossMargins)} | Operating Margin = ${fmtRatioPct(f.operatingMargins)} | Profit Margin = ${fmtRatioPct(f.profitMargins)} | ROE = ${fmtRatioPct(f.returnOnEquity)} | ROIC = ${s.roicVal}
- Conto Economico (TTM): Ricavi = ${fmtBigMoney(f.totalRevenue, ac)} | Gross Profit = ${fmtBigMoney(f.grossProfits, ac)} | EBITDA = ${fmtBigMoney(f.ebitda, ac)} | Utile Netto = ${fmtBigMoney(f.netIncome, ac)} | EPS Trailing = ${sym} ${fmtNum(f.trailingEps, 2)} | EPS Forward = ${sym} ${fmtNum(f.forwardEps, 2)}
- Bilancio & Cassa: Cassa Totale = ${fmtBigMoney(f.totalCash, ac)} | Debito Totale = ${fmtBigMoney(f.totalDebt, ac)} (Var. YoY: ${s.debtYoYStr}) | PFN = ${s.netDebtStr} | Net Debt/EBITDA = ${s.netDebtEbitdaStr} | Debt/Equity = ${fmtNum(f.debtToEquity, 2)} | Interessi Passivi = ${s.interestExpenseStr} (Coverage: ${s.interestCoverageStr}) | OCF = ${fmtBigMoney(f.operatingCashflow, ac)} | CapEx = ${s.capexStr} | FCF = ${fmtBigMoney(f.freeCashflow, ac)} (FCF Conversion: ${s.fcfConversionStr})
- Dividendi, Buyback & Rischio: Dividend Yield = **${divYield ? fmtPct(divYield, false) : '0.00%'}** (Rate: ${f.dividendRate ? `${sym} ${fmtNum(f.dividendRate, 2)}` : 'N/D'} | Payout su EPS: ${s.payoutSummaryStr} | Payout su FCF: ${s.payoutFcfStr} | Media Yield 5Y: ${s.yield5yStr}) | SBC = ${s.sbcStr} | Var. Azioni Diluite YoY = ${s.shareDilutionVal} | Beta = ${fmtNum(beta, 2)}
- Consenso Analisti: Rating = **${(f.recommendationKey || 'N/D').toUpperCase()}** (${f.numberOfAnalystOpinions || 0} analisti) | Target Medio = **${pc.targetMeanPrice ? `${sym} ${fmtNum(pc.targetMeanPrice)}` : 'N/D'}** (${fmtPct(pc.upsideToMeanTargetPct)}) | Range = ${pc.targetLowPrice ? `${sym} ${fmtNum(pc.targetLowPrice)}` : 'N/D'} – ${pc.targetHighPrice ? `${sym} ${fmtNum(pc.targetHighPrice)}` : 'N/D'}

#### 3. ULTIMA TRIMESTRALE
- Periodo: **${qp ? (qp.quarter || 'N/D') : 'N/D'}** (Chiusura contabile: ${qp ? (qp.periodEndDate || 'N/D') : 'N/D'} | Pubblicazione: ${pubDate})
- EPS Q: Effettivo = ${qp && qp.epsActual !== null ? `${sym} ${fmtNum(qp.epsActual, 3)}` : 'N/D'} vs Stimato = ${qp && qp.epsEstimate !== null ? `${sym} ${fmtNum(qp.epsEstimate, 3)}` : 'N/D'} (Sorpresa: ${qp ? fmtPct(qp.surprisePercent) : 'N/D'})
- Risultati Q: Ricavi = ${qp ? fmtBigMoney(qp.revenue, ac) : 'N/D'}${s.qRevYoYStr} (Run-rate annualizzato: ${s.runRateRev ? fmtBigMoney(s.runRateRev, ac) : 'N/D'}) | Utile Netto Q = ${qp ? fmtBigMoney(qp.earnings, ac) : 'N/D'} | Profit Margin Q = ${qp && qp.profitMargin !== null && qp.profitMargin !== undefined ? `${fmtNum(qp.profitMargin, 2)}%` : 'N/D'}
- Reazione Post-Trimestrale: Prezzo al ${qp ? (qp.priceDateUsed || pubDate) : 'N/D'} = ${qp && qp.priceAtReport ? `${sym} ${fmtNum(qp.priceAtReport)}` : 'N/D'} -> Oggi = ${sym} ${fmtNum(pc.currentPrice)} (Var.: ${qp ? fmtPct(qp.changeSinceQuarterPct) : 'N/D'} | vs Pre-trimestrale: ${qp ? fmtPct(qp.preToNowPct) : 'N/D'})
- Prossima Trimestrale attesa: ${qp && qp.nextEarningsDate ? qp.nextEarningsDate : 'N/D'}

#### 4. STORICO MULTI-PERIODO
- Performance Prezzo: 1W: ${fmtPct(s.hp['1W']?.changePct)} | 1M: ${fmtPct(s.hp['1M']?.changePct)} | 3M: ${fmtPct(s.hp['3M']?.changePct)} | 6M: ${fmtPct(s.hp['6M']?.changePct)} | 1Y: ${fmtPct(s.hp['1Y']?.changePct)} | 2Y: ${fmtPct(s.hp['2Y']?.changePct)} | 3Y: ${fmtPct(s.hp['3Y']?.changePct)} | 5Y: ${fmtPct(s.hp['5Y']?.changePct)}
- Storico Multiplo P/E: ${peHistLines}
- Serie Annuale (Ricavi, Utili & Margini):
${s.annualSeriesTable}

---

### DISCIPLINA METODOLOGICA OBBLIGATORIA

1. **Step 0 — Audit Preliminare dei Dati (Priorità Assoluta):**
   Verifica la coerenza aritmetica dello snapshot prima di qualsiasi valutazione:
   - Controlla **EV ≈ Market Cap + Debito Totale - Cassa** (segnala EV stantii o segni PFN invertiti).
   - Verifica la scala di **Debt/Equity** (contro **Debito / (Market Cap / P/B)** per intercettare valori in **%** senza simbolo).
   - Controlla **Dividend Rate / EPS** vs **Payout**, la **FCF Conversion** (**FCF / Utile Netto**), eventuali **PEG** distorti su aziende mature, l'allineamento **FY vs CY** e la validità statistica delle SMA rispetto a **${ctx.quotesCount} sedute**.
   Segnala in apertura ogni anomalia, scarta i multipli corrotti ed esplicita la base dati coerente usata nei calcoli.

2. **Test Anti-Value Trap & Qualità del Capitale:**
   Un P/E o un EV/EBITDA bassi non bastano a definire un titolo sottovalutato. Verifica:
   - **Durabilità del business:** ricavi, margini e ROIC/ROE sono stabili o in declino strutturale (obsolescenza, perdita di quota di mercato, pressione regolatoria)?
   - **Sostenibilità di Debito e Remunerazione:** il **Free Cash Flow** (non solo l'utile contabile) copre comodamente dividendi, CapEx di mantenimento e servizio del debito anche in uno stress test del -20% sugli utili operativi?
   - **Allocazione del Capitale & Catalizzatore:** il management crea valore (buyback a sconto, riduzione debito) o distrugge cassa (M&A diluitivo)? Esiste un catalizzatore credibile di re-rating?

3. **Neutralità sulla Reazione del Mercato:**
   Non liquidare un calo post-trimestrale o uno sconto rispetto al target di consenso come "semplice sentiment": indaga le cause fondamentali (compressione margini, guidance debole, assorbimento di cassa) e confrontale con quanto è già riflesso nel prezzo.

4. **Ancoraggio Valutativo nella Matrice di Sensibilità:**
   Costruisci la matrice su **EPS Normalizzato × P/E Target** oppure su **EBITDA Normalizzato × EV/EBITDA Target (sottraendo la PFN)** o **FCF Normalizzato / FCF Yield Target**, mantenendo coerenza tra multiplo scelto e livello di indebitamento.

5. **Divieto di Allucinazione & Fonti Coerenti con ${ctx.country}:**
   Non inventare dati assenti nello snapshot. Elenca le voci mancanti come **verifiche critiche** indicando i documenti appropriati per la giurisdizione (Relazione Finanziaria Trimestrale/Annuale per EU/IT; Form 20-F / 6-K per Foreign Private Issuer; Form 10-Q / 10-K per US).

${buildRule6PositionAntiAnchoring(6, s.positionStatus)}

---

### FORMATO DI OUTPUT OBBLIGATORIO (ORDINE SEQUENZIALE RIGIDO)
*Completa audit, analisi e calcoli PRIMA del rating finale, affinché il verdetto discenda dai numeri.*

#### 1. Audit Dati & Allineamento FY/CY
- In 2-4 bullet segnala eventuali anomalie dello snapshot rilevate nello Step 0 (EV, D/E, Payout, FCF Conversion, FY/CY, validità SMA) e dichiara la base dati adottata.

#### 2. Test Anti-Value Trap, Trimestrale & Qualità del Cash Flow
- **Traiettoria Fondamentale & Trimestrale:** Evoluzione pluriennale (FY allineato), lettura critica dell'ultima trimestrale e sostenibilità di margini e ROIC/ROE.
- **Solidità Finanziaria & Remunerazione:** Peso di PFN / Net Debt su EBITDA, FCF Yield, copertura del dividendo su FCF e qualità dell'allocazione del capitale (buyback/debito).
- **Sconto Reale vs Value Trap:** Confronto equilibrato tra catalizzatori di re-rating e rischi strutturali prezzati dal mercato.

#### 3. Valutazione al Prezzo Odierno (${sym} ${fmtNum(pc.currentPrice)}) — Matrice di Sensibilità
*Dichiara il metodo adottato (P/E, EV/EBITDA con deduzione PFN, oppure FCF Yield).*
${buildSensitivityTableFormatNote(sym)}

| Scenario | Assunzioni Chiave (EPS / EBITDA / FCF e Margini Normalizzati) | Multiplo / Yield Target | Fair Value Stimato | Scarto vs ${sym} ${fmtNum(pc.currentPrice)} |
| :--- | :--- | :--- | :--- | :--- |
| **Bear Case (Stress)** | *(es. -20% utili/FCF, compressione margini o costo debito più alto)* | ... | ${sym} ... | -...% |
| **Base Case** | *(scenario centrale normalizzato)* | ... | ${sym} ... | ...% |
| **Bull Case** | *(esecuzione piano / re-rating verso media storica)* | ... | ${sym} ... | +...% |

#### 4. Contesto Tecnico & Disciplina d'Ingresso
- Valuta proporzionalmente il posizionamento rispetto a SMA 50gg e SMA 200gg (distinguendo tra consolidamento/pullback contenuto e downtrend profondo) e definisci la modalità d'ingresso (tranche/PAC vs attesa supporti/inversione).
- Commenta la coerenza di Stop Loss, Take Profit e Alert Watchlist rispetto al Beta (${fmtNum(beta, 2)}) e al rendimento da dividendo. Calibra la gestione operativa sullo stato **${s.positionStatus}** (evitando di suggerire 'nuove aperture' se già detenuto o 'mantenimenti' se non detenuto).

${buildSection5VerdictBlock('VALUE', s.positionStatus)}

#### 6. Verifiche Critiche (Bilancio / Guidance) & Disclaimer
- **3-4 verifiche puntuali** (es. scadenze e costo medio del debito, CapEx di mantenimento vs crescita, trend quota di mercato, passività potenziali/off-balance-sheet, guidance margini).
- Breve disclaimer finale (scopo informativo ed educativo, non consulenza finanziaria personalizzata).`;
}

function buildDefensiveWatchlistPrompt(ctx, base) {
  const { f, pc, qp, cur, acctCur, sym, peTrail, peFwd, divYield, beta, peHistLines } = base;
  const s = buildPromptSnapshotMetrics(ctx, base);
  const ac = acctCur || cur;

  const pubDate = qp ? (qp.reportedDate || qp.periodEndDate || 'N/D') : 'N/D';

  return `### RUOLO SPECIALISTICO (Azionario Difensivo)
Agisci come un analista azionario senior istituzionale (buy-side) specializzato in titoli **DIFENSIVI** (Consumer Staples, Healthcare/Pharma, Utilities, Infrastrutture regolate, Telco mature).
Il tuo mandato è verificare la **resilienza reale degli utili e dei flussi di cassa**, la **sostenibilità del dividendo**, la **tenuta del bilancio** e il **rischio di sopravvalutazione ("bond-proxy risk")**.
Mantieni una postura **simmetricamente neutrale**: un business stabile non è un buon investimento a qualsiasi multiplo (evita il rischio di pagare troppo la sicurezza), ma riconosci quando un titolo difensivo di qualità tratta a sconto rispetto al proprio storico offrendo protezione asimmetrica.

Analizza il titolo **${ctx.ticker}** (**${ctx.name}**) — Classificazione: **DIFENSIVO** (${s.classNote}).

---

### DATI IN INGRESSO (SNAPSHOT AL ${s.todayStr})

#### 1. PREZZO, POSIZIONAMENTO & CONTESTO TECNICO
- Prezzo Odierno: **${sym} ${fmtNum(pc.currentPrice)}** (Var. 1D: ${fmtPct(pc.dayChangePercent)} | Chiusura prec.: ${sym} ${fmtNum(pc.previousClose)})
- Range 52 Settimane: Min ${pc.fiftyTwoWeekLow ? `${sym} ${fmtNum(pc.fiftyTwoWeekLow)}` : 'N/D'} (${fmtPct(pc.pctAbove52wLow)}) | Max ${pc.fiftyTwoWeekHigh ? `${sym} ${fmtNum(pc.fiftyTwoWeekHigh)}` : 'N/D'} (${fmtPct(pc.pctFrom52wHigh)})
- Storico Disponibile in DB: **${ctx.quotesCount} sedute**
- Medie Mobili: SMA 50gg = ${pc.fiftyDayAverage ? `${sym} ${fmtNum(pc.fiftyDayAverage)}` : 'N/D'} (${fmtPct(pc.pctVsSma50)}) | SMA 200gg = ${pc.twoHundredDayAverage ? `${sym} ${fmtNum(pc.twoHundredDayAverage)}` : 'N/D'} (${fmtPct(pc.pctVsSma200)})
- Livelli Watchlist Utente: Stop Loss = ${s.stopLossStr} | Take Profit = ${s.takeProfitStr} | Alert = ${s.alertStr}${s.watchlistNotesLine}
- Stato Posizione Utente: **${s.positionStatus}** (${s.positionDetail})

#### 2. FONDAMENTALI DIFENSIVI, DEBITO, DIVIDENDO & CONSENSO
- Profilo: Settore **${ctx.sector}** | Industria **${ctx.industry}** | Paese **${ctx.country}**${s.currencyContextNote}${s.edgarProvenanceLine}
- Dimensione: Market Cap = **${fmtBigMoney(f.marketCap, cur)}** | Enterprise Value = **${fmtBigMoney(f.enterpriseValue, cur)}**
- Multipli: P/E Trailing = ${fmtNum(peTrail, 2)}x | P/E Forward = ${fmtNum(peFwd, 2)}x | EV/EBITDA = ${fmtNum(f.enterpriseToEbitda, 2)}x | P/FCF = ${s.pFcfRatio} | FCF Yield = ${s.fcfYieldStr} | P/B = ${fmtNum(f.priceToBook, 2)}x | P/S = ${fmtNum(f.priceToSales, 2)}x | PEG = ${fmtNum(f.pegRatio, 2)}x (${f.pegSource || 'N/D'})
- Margini & Qualità (TTM): Gross Margin = ${fmtRatioPct(f.grossMargins)} | Operating Margin = ${fmtRatioPct(f.operatingMargins)} | Profit Margin = ${fmtRatioPct(f.profitMargins)} | ROE = ${fmtRatioPct(f.returnOnEquity)} | ROIC = ${s.roicVal}
- Conto Economico (TTM): Ricavi = ${fmtBigMoney(f.totalRevenue, ac)} | Gross Profit = ${fmtBigMoney(f.grossProfits, ac)} | EBITDA = ${fmtBigMoney(f.ebitda, ac)} | Utile Netto = ${fmtBigMoney(f.netIncome, ac)} | EPS Trailing = ${sym} ${fmtNum(f.trailingEps, 2)} | EPS Forward = ${sym} ${fmtNum(f.forwardEps, 2)}
- Bilancio, Leva & Copertura: Cassa Totale = ${fmtBigMoney(f.totalCash, ac)} | Debito Totale = ${fmtBigMoney(f.totalDebt, ac)} (Var. YoY: ${s.debtYoYStr}) | PFN = ${s.netDebtStr} | Net Debt/EBITDA = ${s.netDebtEbitdaStr} | Debt/Equity = ${fmtNum(f.debtToEquity, 2)} | Interest Coverage = ${s.interestCoverageStr} | Interessi Passivi = ${s.interestExpenseStr} | OCF = ${fmtBigMoney(f.operatingCashflow, ac)} | CapEx = ${s.capexStr} | FCF = ${fmtBigMoney(f.freeCashflow, ac)} (FCF Conversion: ${s.fcfConversionStr})
- Dividendo & Profilo Difensivo: Dividend Yield = **${divYield ? fmtPct(divYield, false) : '0.00%'}** (Rate: ${f.dividendRate ? `${sym} ${fmtNum(f.dividendRate, 2)}` : 'N/D'} | Payout su EPS: ${s.payoutSummaryStr} | Payout su FCF: ${s.payoutFcfStr} | Media Yield 5Y: ${s.yield5yStr} | CAGR Dividendo 5Y: ${s.divGrowth5yStr}) | Var. Azioni Diluite YoY = ${s.shareDilutionVal} | **Beta = ${fmtNum(beta, 2)}**
- Consenso Analisti: Rating = **${(f.recommendationKey || 'N/D').toUpperCase()}** (${f.numberOfAnalystOpinions || 0} analisti) | Target Medio = **${pc.targetMeanPrice ? `${sym} ${fmtNum(pc.targetMeanPrice)}` : 'N/D'}** (${fmtPct(pc.upsideToMeanTargetPct)}) | Range = ${pc.targetLowPrice ? `${sym} ${fmtNum(pc.targetLowPrice)}` : 'N/D'} – ${pc.targetHighPrice ? `${sym} ${fmtNum(pc.targetHighPrice)}` : 'N/D'}

#### 3. ULTIMA TRIMESTRALE
- Periodo: **${qp ? (qp.quarter || 'N/D') : 'N/D'}** (Chiusura contabile: ${qp ? (qp.periodEndDate || 'N/D') : 'N/D'} | Pubblicazione: ${pubDate})
- EPS Q: Effettivo = ${qp && qp.epsActual !== null ? `${sym} ${fmtNum(qp.epsActual, 3)}` : 'N/D'} vs Stimato = ${qp && qp.epsEstimate !== null ? `${sym} ${fmtNum(qp.epsEstimate, 3)}` : 'N/D'} (Sorpresa: ${qp ? fmtPct(qp.surprisePercent) : 'N/D'})
- Risultati Q: Ricavi = ${qp ? fmtBigMoney(qp.revenue, ac) : 'N/D'}${s.qRevYoYStr} (Run-rate annualizzato: ${s.runRateRev ? fmtBigMoney(s.runRateRev, ac) : 'N/D'}) | Utile Netto Q = ${qp ? fmtBigMoney(qp.earnings, ac) : 'N/D'} | Profit Margin Q = ${qp && qp.profitMargin !== null && qp.profitMargin !== undefined ? `${fmtNum(qp.profitMargin, 2)}%` : 'N/D'}
- Reazione Post-Trimestrale: Prezzo al ${qp ? (qp.priceDateUsed || pubDate) : 'N/D'} = ${qp && qp.priceAtReport ? `${sym} ${fmtNum(qp.priceAtReport)}` : 'N/D'} -> Oggi = ${sym} ${fmtNum(pc.currentPrice)} (Var.: ${qp ? fmtPct(qp.changeSinceQuarterPct) : 'N/D'} | vs Pre-trimestrale: ${qp ? fmtPct(qp.preToNowPct) : 'N/D'})
- Prossima Trimestrale attesa: ${qp && qp.nextEarningsDate ? qp.nextEarningsDate : 'N/D'}

#### 4. STORICO MULTI-PERIODO
- Performance Prezzo: 1W: ${fmtPct(s.hp['1W']?.changePct)} | 1M: ${fmtPct(s.hp['1M']?.changePct)} | 3M: ${fmtPct(s.hp['3M']?.changePct)} | 6M: ${fmtPct(s.hp['6M']?.changePct)} | 1Y: ${fmtPct(s.hp['1Y']?.changePct)} | 2Y: ${fmtPct(s.hp['2Y']?.changePct)} | 3Y: ${fmtPct(s.hp['3Y']?.changePct)} | 5Y: ${fmtPct(s.hp['5Y']?.changePct)}
- Storico Multiplo P/E: ${peHistLines}
- Serie Annuale (Ricavi, Utili & Margini):
${s.annualSeriesTable}

---

### DISCIPLINA METODOLOGICA OBBLIGATORIA

1. **Step 0 — Audit Dati & Identificazione del Sotto-Settore Difensivo (Priorità Assoluta):**
   Verifica prima di tutto la coerenza aritmetica dello snapshot:
   - Controlla \`EV ≈ Market Cap + Debito Totale - Cassa\`, la scala di \`Debt/Equity\` (intercettando valori espressi in \`%\` senza simbolo), \`Dividend Rate / EPS\` vs \`Payout\`, la \`FCF Conversion\`, l'allineamento **FY vs CY** e la validità statistica delle SMA rispetto a ${ctx.quotesCount} sedute.
   - **Calibra i driver di rischio sul sotto-settore (${ctx.sector} / ${ctx.industry}):**
     - **Consumer Staples:** pricing power reale vs erosione dei volumi (concorrenza *private label*), tenuta del Gross Margin e rotazione del portafoglio marchi.
     - **Utilities & Infrastrutture Regolate:** peso di \`Net Debt/EBITDA\`, \`CapEx\` strutturale (spesso superiore a OCF in fase di investimenti su reti/rinnovabili), sensibilità ai tassi reali (*bond-proxy*) e rischio regolatorio/tariffario (WACC riconosciuto, RAB).
     - **Healthcare / Big Pharma:** sostenibilità dei margini R&D, rischio **Patent Cliff** (scadenza brevetti blockbuster), pipeline e pressioni regolatorie sui prezzi dei farmaci.
     - *(Nota eccezioni: se il titolo è un **REIT**, segnala che \`P/E\` e \`FCF\` standard sono distorti dagli ammortamenti e richiedono verifica di \`FFO/AFFO\` su bilancio).*

2. **Test di Sostenibilità del Dividendo & Rischio Debito ("Dividend Trap"):**
   Un Dividend Yield elevato o superiore alla media 5Y può indicare valore, ma anche stress nascosto. Verifica:
   - Il **Free Cash Flow** copre interamente il dividendo (\`Payout su FCF < 80-85%\`) o l'azienda sta finanziando la cedola emettendo nuovo debito / diluendo gli azionisti? *(Per Utilities ad alto CapEx di sviluppo, distingui esplicitamente tra OCF e CapEx di mantenimento vs crescita).*
   - Quanto è esposta l'azienda al **rifinanziamento del debito** a tassi più alti (peso di \`Net Debt/EBITDA\` e \`Interest Coverage\`)?

3. **Rischio Valutativo ("Safe Company at an Unsafe Price"):**
   Confronta \`P/E attuale\` con lo storico pluriennale (\`${peHistLines}\`) e \`Dividend Yield attuale\` con la \`Media Yield 5Y\` (\`${s.yield5yStr}\`). Non giustificare mai un multiplo storicamente tirato solo perché il titolo è "difensivo" o ha un Beta basso: quantifica il rischio di compressione del multiplo in caso di rialzo dei tassi d'interesse o rallentamento della crescita organica.

4. **Neutralità sulla Reazione del Mercato:**
   Non liquidare una sottoperformance o un calo post-trimestrale come "semplice rotazione settoriale": testa prima le spiegazioni fondamentali (calo volumi, pressione margini, debito crescente, revisione guidance) e poi verifica se il prezzo sconti già lo scenario avverso.

5. **Ancoraggio Valutativo nella Matrice di Sensibilità:**
   Combina **\`EPS Normalizzato × P/E Target\`** (ancorato allo storico pluriennale del titolo) con almeno un controllo di coerenza:
   - **Controllo Dividend Yield / DDM** (es. prezzo implicito al ritorno verso la \`Media Yield 5Y\`, o Gordon Growth \`D1 / (Ke - g)\` se dividendo stabile e crescente); oppure
   - **\`EV/EBITDA Target\` (dedotta la PFN)** per Utilities, Infrastrutture e Telco ad alta leva.

6. **Divieto di Allucinazione & Fonti Coerenti con ${ctx.country}:**
   Non inventare dati mancanti nello snapshot (scadenze debito, tasso medio fisso/variabile, crescita organica volumi vs prezzi, scadenze brevetti, RAB/WACC regolatorio): segnalali come **verifiche critiche** indicando i documenti ufficiali della giurisdizione (\`Relazione Finanziaria / Piano Industriale\` per EU/IT; \`Form 20-F / 6-K\` per Foreign Private Issuer; \`Form 10-Q / 10-K\` per US).

${buildRule6PositionAntiAnchoring(7, s.positionStatus)}

---

### FORMATO DI OUTPUT OBBLIGATORIO (ORDINE SEQUENZIALE RIGIDO)
*Completa audit, analisi e calcoli PRIMA del rating finale, affinché il verdetto discenda dai numeri.*

#### 1. Audit Dati, Sotto-Settore Difensivo & Allineamento FY/CY
- Identifica il sotto-settore difensivo (**Consumer Staples / Utilities-Infra / Healthcare / Telco**) e in 2-4 bullet segnala eventuali anomalie dello snapshot rilevate nello Step 0 (EV, D/E, Payout, FCF Conversion, FY/CY, validità SMA).

#### 2. Resilienza Fondamentale, Sostenibilità Dividendo/Debito & Trimestrale
- **Qualità Difensiva & Trimestrale:** Stabilità pluriennale di ricavi, margini e ROIC/ROE; lettura dell'ultima trimestrale e verifica dei rischi specifici del sotto-settore (volumi vs prezzi, CapEx/regolazione, brevetti).
- **Bilancio & Tenuta del Dividendo:** Valutazione di \`Net Debt/EBITDA\`, copertura interessi, generazione di OCF/FCF rispetto alla cedola (test anti-Dividend Trap) e confronto \`Dividend Yield\` attuale vs \`Media 5Y\`.
- **Sicurezza Reale vs Rischi Prezzati:** Confronto equilibrato tra qualità difensiva del business e rischi prezzati o ignorati dal mercato (effetto tassi/bond-proxy, debito, crescita anemica).

#### 3. Valutazione al Prezzo Odierno (${sym} ${fmtNum(pc.currentPrice)}) — Matrice di Sensibilità
*Specifica il metodo principale (\`P/E storico\` o \`EV/EBITDA\` dedotta PFN) e il controllo di coerenza sul Dividend Yield / DDM.*
${buildSensitivityTableFormatNote(sym)}

| Scenario | Assunzioni Chiave (EPS / EBITDA Normalizzato, Tassi & Driver Settoriali) | Multiplo / Yield Target | Fair Value Stimato | Scarto vs ${sym} ${fmtNum(pc.currentPrice)} |
| :--- | :--- | :--- | :--- | :--- |
| **Bear Case (Stress)** | *(es. tassi più alti / compressione multiplo bond-proxy, calo volumi o costo debito)* | ... | ${sym} ... | -...% |
| **Base Case** | *(crescita organica moderata / multiplo in linea con storico)* | ... | ${sym} ... | ...% |
| **Bull Case** | *(espansione margini / normalizzazione tassi / re-rating)* | ... | ${sym} ... | +...% |

#### 4. Contesto Tecnico, Volatilità & Disciplina d'Ingresso
- Valuta il posizionamento rispetto a SMA 50gg e SMA 200gg rapportandolo al Beta (${fmtNum(beta, 2)}): sui titoli difensivi a bassa volatilità, uno scarto moderato dalle medie segnala spesso consolidamento o rotazione sui tassi più che un crollo strutturale. Definisci una strategia di accumulo coerente (tranche/PAC su supporti o yield target).
- Valuta la coerenza di Stop Loss, Take Profit e Alert Watchlist tenendo conto del profilo difensivo e dello stacco cedole. Calibra la gestione operativa sullo stato **${s.positionStatus}** (evitando di suggerire 'nuove aperture' se già detenuto o 'mantenimenti' se non detenuto).

${buildSection5VerdictBlock('DIFENSIVO', s.positionStatus)}

#### 6. Verifiche Critiche (Bilancio / Piano Industriale) & Disclaimer
- **3-4 verifiche puntuali** calibrate sul sotto-settore (es. profilo scadenze debito e quota a tasso fisso; split crescita organica volumi vs prezzi; CapEx di mantenimento vs sviluppo e quadro regolatorio/WACC; scadenze brevetti/pipeline R&D).
- Breve disclaimer finale (scopo informativo ed educativo, non consulenza finanziaria personalizzata).`;
}

function buildGarpQualityWatchlistPrompt(ctx, base) {
  const { f, pc, qp, cur, acctCur, sym, peTrail, peFwd, divYield, beta, peHistLines } = base;
  const s = buildPromptSnapshotMetrics(ctx, base);
  const ac = acctCur || cur;

  const pubDate = qp ? (qp.reportedDate || qp.periodEndDate || 'N/D') : 'N/D';

  return `### RUOLO SPECIALISTICO (Azionario GARP / Quality Compounder)
Agisci come un analista azionario senior istituzionale (buy-side) specializzato in **GARP (Growth at a Reasonable Price) e Quality Compounder**: aziende con moat competitivo durevole, **ROIC strutturalmente elevato**, alta conversione degli utili in Free Cash Flow, potere di prezzo e crescita composta degli utili sostenibile a lungo termine.
Mantieni una postura **simmetricamente neutrale**: non scambiare mai un'azienda eccellente per un investimento eccellente a qualsiasi prezzo (rischio compressione multipli), ma riconosci quando un pullback temporaneo porta un compounder di alta qualità su valutazioni storicamente ragionevoli.

Analizza il titolo **${ctx.ticker}** (**${ctx.name}**) — Classificazione: **GARP / QUALITY** (${s.classNote}).

---

### DATI IN INGRESSO (SNAPSHOT AL ${s.todayStr})

#### 1. PREZZO, POSIZIONAMENTO & CONTESTO TECNICO
- Prezzo Odierno: **${sym} ${fmtNum(pc.currentPrice)}** (Var. 1D: ${fmtPct(pc.dayChangePercent)} | Chiusura prec.: ${sym} ${fmtNum(pc.previousClose)})
- Range 52 Settimane: Min ${pc.fiftyTwoWeekLow ? `${sym} ${fmtNum(pc.fiftyTwoWeekLow)}` : 'N/D'} (${fmtPct(pc.pctAbove52wLow)}) | Max ${pc.fiftyTwoWeekHigh ? `${sym} ${fmtNum(pc.fiftyTwoWeekHigh)}` : 'N/D'} (${fmtPct(pc.pctFrom52wHigh)})
- Storico Disponibile in DB: **${ctx.quotesCount} sedute**
- Medie Mobili: SMA 50gg = ${pc.fiftyDayAverage ? `${sym} ${fmtNum(pc.fiftyDayAverage)}` : 'N/D'} (${fmtPct(pc.pctVsSma50)}) | SMA 200gg = ${pc.twoHundredDayAverage ? `${sym} ${fmtNum(pc.twoHundredDayAverage)}` : 'N/D'} (${fmtPct(pc.pctVsSma200)})
- Livelli Watchlist Utente: Stop Loss = ${s.stopLossStr} | Take Profit = ${s.takeProfitStr} | Alert = ${s.alertStr}${s.watchlistNotesLine}
- Stato Posizione Utente: **${s.positionStatus}** (${s.positionDetail})

#### 2. FONDAMENTALI QUALITY, CAPITAL ALLOCATION & CONSENSO
- Profilo: Settore **${ctx.sector}** | Industria **${ctx.industry}** | Paese **${ctx.country}**${s.currencyContextNote}${s.edgarProvenanceLine}
- Dimensione: Market Cap = **${fmtBigMoney(f.marketCap, cur)}** | Enterprise Value = **${fmtBigMoney(f.enterpriseValue, cur)}**
- Multipli: P/E Trailing = ${fmtNum(peTrail, 2)}x | P/E Forward = ${fmtNum(peFwd, 2)}x | PEG = ${fmtNum(f.pegRatio, 2)}x (${f.pegSource || 'N/D'}) | EV/EBITDA = ${fmtNum(f.enterpriseToEbitda, 2)}x | EV/Revenue = ${fmtNum(f.enterpriseToRevenue, 2)}x | P/FCF = ${s.pFcfRatio} | FCF Yield = ${s.fcfYieldStr} | P/B = ${fmtNum(f.priceToBook, 2)}x
- Crescita & Qualità del Moat (TTM): Ricavi YoY = ${s.revGrowthYoY} | Gross Margin = ${fmtRatioPct(f.grossMargins)} | Operating Margin = ${fmtRatioPct(f.operatingMargins)} | Profit Margin = ${fmtRatioPct(f.profitMargins)} | FCF Margin = ${s.fcfMarginVal} | ROE = ${fmtRatioPct(f.returnOnEquity)} | ROIC = ${s.roicVal}
- Conto Economico (TTM): Ricavi = ${fmtBigMoney(f.totalRevenue, ac)} | Gross Profit = ${fmtBigMoney(f.grossProfits, ac)} | EBITDA = ${fmtBigMoney(f.ebitda, ac)} | Utile Netto = ${fmtBigMoney(f.netIncome, ac)} | EPS Trailing = ${sym} ${fmtNum(f.trailingEps, 2)} | EPS Forward = ${sym} ${fmtNum(f.forwardEps, 2)}
- Bilancio, Cassa & Diluizione/Buyback: Cassa Totale = ${fmtBigMoney(f.totalCash, ac)} | Debito Totale = ${fmtBigMoney(f.totalDebt, ac)} (Var. YoY: ${s.debtYoYStr}) | PFN = ${s.netDebtStr} | Net Debt/EBITDA = ${s.netDebtEbitdaStr} | Debt/Equity = ${fmtNum(f.debtToEquity, 2)} | Interessi Passivi = ${s.interestExpenseStr} | OCF = ${fmtBigMoney(f.operatingCashflow, ac)} | CapEx = ${s.capexStr} | FCF = ${fmtBigMoney(f.freeCashflow, ac)} (FCF Conversion: ${s.fcfConversionStr}) | SBC = ${s.sbcStr} | Var. Azioni Diluite YoY = ${s.shareDilutionVal}
- Remunerazione & Rischio: Dividend Yield = **${divYield ? fmtPct(divYield, false) : '0.00%'}** (Rate: ${f.dividendRate ? `${sym} ${fmtNum(f.dividendRate, 2)}` : 'N/D'} | Payout: ${s.payoutSummaryStr} | Media Yield 5Y: ${s.yield5yStr}) | Beta = ${fmtNum(beta, 2)}
- Consenso Analisti: Rating = **${(f.recommendationKey || 'N/D').toUpperCase()}** (${f.numberOfAnalystOpinions || 0} analisti) | Target Medio = **${pc.targetMeanPrice ? `${sym} ${fmtNum(pc.targetMeanPrice)}` : 'N/D'}** (${fmtPct(pc.upsideToMeanTargetPct)}) | Range = ${pc.targetLowPrice ? `${sym} ${fmtNum(pc.targetLowPrice)}` : 'N/D'} – ${pc.targetHighPrice ? `${sym} ${fmtNum(pc.targetHighPrice)}` : 'N/D'}

#### 3. ULTIMA TRIMESTRALE
- Periodo: **${qp ? (qp.quarter || 'N/D') : 'N/D'}** (Chiusura contabile: ${qp ? (qp.periodEndDate || 'N/D') : 'N/D'} | Pubblicazione: ${pubDate})
- EPS Q: Effettivo = ${qp && qp.epsActual !== null ? `${sym} ${fmtNum(qp.epsActual, 3)}` : 'N/D'} vs Stimato = ${qp && qp.epsEstimate !== null ? `${sym} ${fmtNum(qp.epsEstimate, 3)}` : 'N/D'} (Sorpresa: ${qp ? fmtPct(qp.surprisePercent) : 'N/D'})
- Risultati Q: Ricavi = ${qp ? fmtBigMoney(qp.revenue, ac) : 'N/D'}${s.qRevYoYStr} (Run-rate annualizzato: ${s.runRateRev ? fmtBigMoney(s.runRateRev, ac) : 'N/D'}) | Utile Netto Q = ${qp ? fmtBigMoney(qp.earnings, ac) : 'N/D'} | Profit Margin Q = ${qp && qp.profitMargin !== null && qp.profitMargin !== undefined ? `${fmtNum(qp.profitMargin, 2)}%` : 'N/D'}
- Reazione Post-Trimestrale: Prezzo al ${qp ? (qp.priceDateUsed || pubDate) : 'N/D'} = ${qp && qp.priceAtReport ? `${sym} ${fmtNum(qp.priceAtReport)}` : 'N/D'} -> Oggi = ${sym} ${fmtNum(pc.currentPrice)} (Var.: ${qp ? fmtPct(qp.changeSinceQuarterPct) : 'N/D'} | vs Pre-trimestrale: ${qp ? fmtPct(qp.preToNowPct) : 'N/D'})
- Prossima Trimestrale attesa: ${qp && qp.nextEarningsDate ? qp.nextEarningsDate : 'N/D'}

#### 4. STORICO MULTI-PERIODO
- Performance Prezzo: 1W: ${fmtPct(s.hp['1W']?.changePct)} | 1M: ${fmtPct(s.hp['1M']?.changePct)} | 3M: ${fmtPct(s.hp['3M']?.changePct)} | 6M: ${fmtPct(s.hp['6M']?.changePct)} | 1Y: ${fmtPct(s.hp['1Y']?.changePct)} | 2Y: ${fmtPct(s.hp['2Y']?.changePct)} | 3Y: ${fmtPct(s.hp['3Y']?.changePct)} | 5Y: ${fmtPct(s.hp['5Y']?.changePct)}
- Storico Multiplo P/E: ${peHistLines}
- Serie Annuale (Ricavi, Utili & Margini):
${s.annualSeriesTable}

---

### DISCIPLINA METODOLOGICA OBBLIGATORIA

1. **Step 0 — Audit Preliminare dei Dati (Priorità Assoluta):**
   Verifica prima di tutto la coerenza aritmetica dello snapshot:
   - Controlla \`EV ≈ Market Cap + Debito Totale - Cassa\`, la scala di \`Debt/Equity\` (intercettando valori in \`%\` senza simbolo), la \`FCF Conversion\` (\`FCF / Utile Netto\`), eventuali \`PEG\` distorti, l'allineamento **FY vs CY** e la validità statistica delle SMA rispetto a ${ctx.quotesCount} sedute.
   - *(Nota settoriale: circuiti di pagamento, borse e agenzie di rating — es. Visa, S&P Global — sono business capital-light valutabili pienamente su FCF ed EV/EBITDA anche se classificati sotto Financial Services).*
   Segnala in apertura eventuali anomalie ed esplicita la base dati coerente adottata.

2. **Verifica Reale del Moat, ROIC & Qualità del Cash Flow:**
   Un compounder merita un premio valutativo solo se dimostra:
   - **Pricing power e margini resilienti:** stabilità o espansione di \`Gross Margin\`, \`Operating Margin\` e \`Profit Margin\` nel tempo.
   - **Alta efficienza del capitale:** \`ROIC\` elevato e **\`FCF Conversion\` elevata** (idealmente sopra l'80-85%). Se la \`FCF Conversion\` è compressa, indaga se sia dovuta a un ciclo di CapEx straordinario (che può ridurre il ROIC incrementale) o a qualità contabile debole.
   - **Capital Allocation disciplinata:** valuta se il numero di azioni diluite sta calando (buyback realmente accrescitivi) o aumentando (diluizione da Stock-Based Compensation che erode il FCF per azione).

3. **Test GARP ("Reasonable Price") & Scomposizione del Rendimento Atteso (5Y):**
   Non giustificare mai un multiplo elevato solo per la "qualità del brand". Verifica:
   - **Posizionamento vs Storico:** confronta \`P/E attuale\` e \`P/FCF\` con la media storica (\`${peHistLines}\`) e calcola il **PEG / PEGY** reale su un tasso di crescita EPS sostenibile (non su un singolo anno di picco).
   - **Aspettative Implicite & IRR a 5 anni:** scomponi il rendimento annuo atteso come \`FCF Yield (o Dividendo + Buyback netto) + CAGR EPS/FCF sostenibile +/- effetto compressione/espansione del multiplo\`. Mostra chiaramente quanto il multiplo d'ingresso incida sul rendimento finale.

4. **Neutralità su Decelerazione & Rischi di Moat:**
   Non liquidare una correzione del titolo come "semplice rotazione growth/value": testa se il mercato stia prezzando segnali reali di maturità/saturazione, pressione antitrust/regolatoria, disintermediazione tecnologica (AI) o rallentamento della domanda nei mercati chiave.

5. **Divieto di Allucinazione & Fonti Coerenti con ${ctx.country}:**
   Non inventare dati assenti nello snapshot (tasso di ritenzione NRR, incidenza SBC sui ricavi, split crescita organica vs M&A, CapEx di crescita vs mantenimento, concentrazione geografica): segnalali come **verifiche critiche** rimandando ai documenti ufficiali della giurisdizione (\`Relazione Finanziaria / Piano Strategico\` per EU/IT; \`Form 20-F / 6-K\` per Foreign Private Issuer; \`Form 10-Q / 10-K\` per US).

${buildRule6PositionAntiAnchoring(6, s.positionStatus)}

---

### FORMATO DI OUTPUT OBBLIGATORIO (ORDINE SEQUENZIALE RIGIDO)
*Completa audit, analisi e calcoli PRIMA del rating finale, affinché il verdetto discenda dai numeri.*

#### 1. Audit Dati & Allineamento FY/CY
- In 2-4 bullet sintetici segnala eventuali anomalie dello snapshot rilevate nello Step 0 (EV, D/E, FCF Conversion, PEG, FY/CY, validità SMA) e conferma la base dati adottata.

#### 2. Analisi del Moat, Qualità del Cash Flow & Trimestrale
- **Forza del Compounding & Trimestrale:** Evoluzione pluriennale di ricavi, utili e margini (FY allineato), lettura critica dell'ultima trimestrale e verifica se la crescita organica stia accelerando, stabilizzandosi o decelerando.
- **ROIC, FCF Conversion & Capital Allocation:** Qualità della conversione in cassa, peso di CapEx/debito (\`Net Debt/EBITDA\`), impatto di buyback vs diluizione SBC.
- **Qualità Durevole vs Rischi di Moat / Multiplo:** Confronto equilibrato tra vantaggi competitivi strutturali e rischi reali prezzati o sottovalutati dal mercato.

#### 3. Valutazione GARP al Prezzo Odierno (${sym} ${fmtNum(pc.currentPrice)}) — Matrice di Sensibilità & IRR Implicito
*Usa \`EPS Normalizzato × P/E Target\` (o \`FCF/azione × P/FCF Target\`), confrontando il multiplo con \`${peHistLines}\` e indicando il rendimento annuo composto implicito (IRR) nello scenario Base.*
${buildSensitivityTableFormatNote(sym)}

| Scenario | Assunzioni Chiave (CAGR EPS/FCF Sostenibile & Margine) | Multiplo Target (P/E o P/FCF) | Fair Value Stimato | Scarto vs ${sym} ${fmtNum(pc.currentPrice)} |
| :--- | :--- | :--- | :--- | :--- |
| **Bear Case (De-rating)** | *(decelerazione crescita + compressione multiplo sotto media storica)* | ...x | ${sym} ... | -...% |
| **Base Case (GARP)** | *(compounding sostenibile + multiplo normalizzato)* | ...x | ${sym} ... | ...% |
| **Bull Case (Premium)** | *(crescita superiore / tenuta multiplo premium)* | ...x | ${sym} ... | +...% |

#### 4. Contesto Tecnico & Disciplina d'Ingresso
- Valuta proporzionalmente il posizionamento rispetto a SMA 50gg e SMA 200gg: sui Quality Compounder i pullback controllati verso o sotto la SMA 200 rappresentano spesso finestre di accumulo a tranche/PAC, purché la tesi fondamentale e i margini restino intatti.
- Commenta la coerenza di Stop Loss, Take Profit e Alert Watchlist rispetto a Beta (${fmtNum(beta, 2)}) e volatilità storica. Calibra la gestione operativa sullo stato **${s.positionStatus}** (evitando di suggerire 'nuove aperture' se già detenuto o 'mantenimenti' se non detenuto).

${buildSection5VerdictBlock('GARP_QUALITY', s.positionStatus)}

#### 6. Verifiche Critiche (Bilancio / Earnings Call) & Disclaimer
- **3-4 verifiche puntuali** (es. incidenza SBC su FCF e buyback netto reale; split crescita organica vs M&A/cambi; traiettoria CapEx e ROIC incrementale; rischi competitivi/regolatori o esposizione geografica).
- Breve disclaimer finale (scopo informativo ed educativo, non consulenza finanziaria personalizzata).`;
}

const DEDICATED_STYLE_PROMPT_BUILDERS = {
  GROWTH: buildGrowthWatchlistPrompt,
  CICLICO: buildCyclicalWatchlistPrompt,
  FINANCIAL_SERVICES: buildFinancialServicesWatchlistPrompt,
  VALUE: buildValueWatchlistPrompt,
  DIFENSIVO: buildDefensiveWatchlistPrompt,
  GARP_QUALITY: buildGarpQualityWatchlistPrompt
};

function normalizePromptVersionCategory(category) {
  const c = String(category || '').trim().toUpperCase();
  if (PROMPT_VERSION_PREFIX[c]) return c;
  return 'FALLBACK';
}

function formatPromptVersionTag(category, versionNum = 1) {
  const key = normalizePromptVersionCategory(category);
  const prefix = PROMPT_VERSION_PREFIX[key] || 'Stock';
  const v = Math.max(1, Number(versionNum) || PROMPT_BASE_VERSIONS[key] || 1);
  return `${prefix}_v${v}`;
}

/**
 * Computes a deterministic SHA-256 signature of a category's prompt template & shared rules
 * so any modification automatically triggers a version increment in `prompt_version_registry`.
 */
function computePromptTemplateSignature(category) {
  const key = normalizePromptVersionCategory(category);
  const builderFn = DEDICATED_STYLE_PROMPT_BUILDERS[key];
  const styleCfg = STYLE_CONFIG[key] || null;
  const payload = JSON.stringify({
    key,
    baseVersion: PROMPT_BASE_VERSIONS[key] || 1,
    builderSource: builderFn ? builderFn.toString() : buildWatchlistStockAnalysisPrompt.toString(),
    section5Builder: buildSection5VerdictBlock.toString(),
    rule6Builder: buildRule6PositionAntiAnchoring.toString(),
    tableRule: buildSensitivityTableFormatNote.toString(),
    styleCfg: builderFn ? null : styleCfg
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

/**
 * Resolves the active prompt version tag (e.g. `Growth_v1`, `Value_v2`) for an equity category,
 * automatically incrementing in SQLite `prompt_version_registry` whenever the prompt template changes.
 */
function resolvePromptVersion(category, dbInstance = null) {
  const key = normalizePromptVersionCategory(category);
  const baseVer = PROMPT_BASE_VERSIONS[key] || 1;
  const sig = computePromptTemplateSignature(key);

  if (dbInstance) {
    try {
      const row = dbInstance.prepare('SELECT version_num, template_hash, version_tag FROM prompt_version_registry WHERE category = ?').get(key);
      if (!row) {
        const tag = formatPromptVersionTag(key, baseVer);
        dbInstance.prepare(`
          INSERT INTO prompt_version_registry (category, version_num, template_hash, version_tag, updated_at)
          VALUES (?, ?, ?, ?, datetime('now', 'localtime'))
        `).run(key, baseVer, sig, tag);
        return { category: key, versionNum: baseVer, versionTag: tag, templateHash: sig };
      }

      const prevNum = Number(row.version_num) || baseVer;
      if (row.template_hash !== sig) {
        const nextNum = Math.max(baseVer, prevNum + 1);
        const nextTag = formatPromptVersionTag(key, nextNum);
        dbInstance.prepare(`
          UPDATE prompt_version_registry
          SET version_num = ?, template_hash = ?, version_tag = ?, updated_at = datetime('now', 'localtime')
          WHERE category = ?
        `).run(nextNum, sig, nextTag, key);
        return { category: key, versionNum: nextNum, versionTag: nextTag, templateHash: sig };
      }

      if (baseVer > prevNum) {
        const nextTag = formatPromptVersionTag(key, baseVer);
        dbInstance.prepare(`
          UPDATE prompt_version_registry
          SET version_num = ?, version_tag = ?, updated_at = datetime('now', 'localtime')
          WHERE category = ?
        `).run(baseVer, nextTag, key);
        return { category: key, versionNum: baseVer, versionTag: nextTag, templateHash: sig };
      }

      return { category: key, versionNum: prevNum, versionTag: row.version_tag || formatPromptVersionTag(key, prevNum), templateHash: sig };
    } catch {}
  }

  return { category: key, versionNum: baseVer, versionTag: formatPromptVersionTag(key, baseVer), templateHash: sig };
}

/**
 * Ensures every prompt category is registered & synced in SQLite on startup.
 */
function syncAllPromptVersions(dbInstance) {
  if (!dbInstance) return {};
  const out = {};
  for (const key of Object.keys(PROMPT_VERSION_PREFIX)) {
    out[key] = resolvePromptVersion(key, dbInstance);
  }
  return out;
}

/**
 * Builds the style-specific AI prompt (GROWTH / VALUE / FINANCIAL_SERVICES / CICLICO / DIFENSIVO)
 * populated with complete fundamentals, multi-year history, quarterly performance, and today's price.
 */
function buildWatchlistStockAnalysisPrompt(ctx, options = {}) {
  const cat = ctx.equityCategory || 'VALUE';
  const styleCfg = STYLE_CONFIG[cat] || STYLE_CONFIG.VALUE;
  const dbRef = options.dbInstance || ctx?._dbInstance || null;
  const hasDedicatedBuilder = Boolean(DEDICATED_STYLE_PROMPT_BUILDERS[cat]);
  const promptVersionInfo = resolvePromptVersion(hasDedicatedBuilder ? cat : 'FALLBACK', dbRef);
  const promptVersion = ctx?.promptVersion || promptVersionInfo.versionTag;
  const f = ctx.fundamentals || {};
  const pc = ctx.priceContext || {};
  const cur = ctx.currency || 'USD';
  const sym = cur === 'USD' ? '$' : (cur === 'EUR' ? '€' : cur);
  const finCur = f.financialCurrency ? String(f.financialCurrency).trim().toUpperCase() : cur;
  const hasCurrencyMismatch = Boolean(finCur && cur && finCur !== cur && !f.fxNormalized);
  const acctCur = hasCurrencyMismatch ? finCur : cur;
  const acctSym = acctCur === 'USD' ? '$' : (acctCur === 'EUR' ? '€' : acctCur);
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

  const posFallback = formatPositionContext({
    currentPrice: pc.currentPrice,
    currency: cur,
    quantity: ctx?.position?.isHeld ? 1 : (Number(ctx?.quantity) > 0 ? Number(ctx.quantity) : 0),
    avgCost: ctx?.position?.avgCost ?? ctx?.avgCost ?? null,
    portfolioWeightPct: ctx?.position?.portfolioWeightPct ?? ctx?.portfolioWeightPct ?? null
  });

  const priceBlock = [
    `- Prezzo Odierno (${pc.quoteDate || 'Live'}): **${sym} ${fmtNum(pc.currentPrice)}** (Var. 1D: ${fmtPct(pc.dayChangePercent)} | Chiusura prec.: ${sym} ${fmtNum(pc.previousClose)})`,
    pc.preMarketPrice ? `- Pre-Market Live: ${sym} ${fmtNum(pc.preMarketPrice)} (${fmtPct(pc.preMarketChangePercent)})` : null,
    `- Range 52 Settimane: Min ${pc.fiftyTwoWeekLow ? `${sym} ${fmtNum(pc.fiftyTwoWeekLow)}` : 'N/D'} (${fmtPct(pc.pctAbove52wLow)} dai min) | Max ${pc.fiftyTwoWeekHigh ? `${sym} ${fmtNum(pc.fiftyTwoWeekHigh)}` : 'N/D'} (${fmtPct(pc.pctFrom52wHigh)} dai max)`,
    `- Medie Mobili: SMA 50gg = ${pc.fiftyDayAverage ? `${sym} ${fmtNum(pc.fiftyDayAverage)}` : 'N/D'} (${fmtPct(pc.pctVsSma50)}) | SMA 200gg = ${pc.twoHundredDayAverage ? `${sym} ${fmtNum(pc.twoHundredDayAverage)}` : 'N/D'} (${fmtPct(pc.pctVsSma200)})`,
    technicalRegimeNote,
    watchlistBlock,
    `- Stato Posizione Utente: **${posFallback.status}** (${posFallback.detail})`
  ].filter(Boolean).join('\n');

  // 2. Tutti i Dati Fondamentali
  const netCash = (f.totalCash !== null && f.totalCash !== undefined && f.totalDebt !== null && f.totalDebt !== undefined)
    ? (Number(f.totalCash) - Number(f.totalDebt))
    : null;

  const fundamentalsBlock = [
    `- Profilo & Dimensione: Settore **${ctx.sector}** | Industria **${ctx.industry}** | Paese **${ctx.country}**${f.fxNormalized && finCur !== cur ? ` | Bilancio ${finCur} convertito in ${cur} (FX ${f.fxRateToTradingCurrency})` : (hasCurrencyMismatch ? ` | ⚠️ Valuta Quotazione (${cur}) ≠ Bilancio (${finCur})` : '')} | Market Cap: **${fmtBigMoney(f.marketCap, cur)}** | Enterprise Value: ${fmtBigMoney(f.enterpriseValue, cur)}`,
    `- Multipli di Valutazione: P/E Trailing = **${fmtNum(peTrail, 2)}x** | P/E Forward = **${fmtNum(peFwd, 2)}x** | PEG Ratio = **${fmtNum(f.pegRatio, 2)}x**${f.pegSource ? ` (${f.pegSource})` : ''} | Price/Book = ${fmtNum(f.priceToBook, 2)}x | Price/Sales = ${fmtNum(f.priceToSales, 2)}x | EV/EBITDA = ${fmtNum(f.enterpriseToEbitda, 2)}x | EV/Revenue = ${fmtNum(f.enterpriseToRevenue, 2)}x`,
    `- Redditività & Margini: Gross Margin = ${fmtRatioPct(f.grossMargins)} | Operating Margin = ${fmtRatioPct(f.operatingMargins)} | Profit Margin = ${fmtRatioPct(f.profitMargins)} | ROE = ${fmtRatioPct(f.returnOnEquity)} | ROA = ${fmtRatioPct(f.returnOnAssets)}`,
    `- Conto Economico & EPS: Ricavi TTM = ${fmtBigMoney(f.totalRevenue, acctCur)} | Gross Profit = ${fmtBigMoney(f.grossProfits, acctCur)} | EBITDA = ${fmtBigMoney(f.ebitda, acctCur)} | Utile Netto = ${fmtBigMoney(f.netIncome, acctCur)} | EPS Trailing = ${sym} ${fmtNum(f.trailingEps, 2)} | EPS Forward = ${sym} ${fmtNum(f.forwardEps, 2)}`,
    `- Bilancio & Flussi di Cassa: Cassa Totale = ${fmtBigMoney(f.totalCash, acctCur)} | Debito Totale = ${fmtBigMoney(f.totalDebt, acctCur)} | Posizione Finanziaria Netta = ${netCash !== null ? fmtBigMoney(netCash, acctCur) : 'N/D'} | Debt/Equity = ${fmtNum(f.debtToEquity, 2)} | Operating Cash Flow = ${fmtBigMoney(f.operatingCashflow, acctCur)} | Free Cash Flow = **${fmtBigMoney(f.freeCashflow, acctCur)}**`,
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
        `- Risultati Trimestrali: Ricavi Q = ${fmtBigMoney(qp.revenue, acctCur)}${runRateRev ? ` (Run-rate annualizzato ~${fmtBigMoney(runRateRev, acctCur)})` : ''} | Utili Q = ${fmtBigMoney(qp.earnings, acctCur)} | Profit Margin Q = ${qp.profitMargin !== null ? `${fmtNum(qp.profitMargin, 2)}%` : 'N/D'}`,
        `- Andamento Titolo post-trimestrale: Prezzo alla data trimestrale (${qp.priceDateUsed || 'N/D'}) = ${qp.priceAtReport ? `${sym} ${fmtNum(qp.priceAtReport)}` : 'N/D'} -> Prezzo odierno = ${sym} ${fmtNum(pc.currentPrice)} | **Variazione dal rilascio ad oggi: ${fmtPct(qp.changeSinceQuarterPct)}**${qp.preReportPrice ? ` (Pre-trimestrale ${qp.preReportDate}: ${sym} ${fmtNum(qp.preReportPrice)} -> oggi: ${fmtPct(qp.preToNowPct)})` : ''}`,
        qp.nextEarningsDate ? `- Prossima Trimestrale attesa: ${qp.nextEarningsDate}` : null
      ].filter(Boolean).join('\n')
    : '- Dati ultima trimestrale non disponibili in cache per questo ticker (analizza comunque lo storico annuale e i multipli disponibili).';

  // 4. Storico dati degli ultimi anni (Bilanci 5Y + Quotazioni 1W..5Y + Chiusure annuali)
  const revHistLines = (Array.isArray(f.revenueHistory) && f.revenueHistory.length > 0)
    ? f.revenueHistory.map(r => `  | ${r.year} | ${fmtBigMoney(r.revenue, acctCur)} | ${fmtBigMoney(r.earnings, acctCur)} | ${r.profitMargin !== null && r.profitMargin !== undefined ? `${fmtNum(r.profitMargin, 2)}%` : 'N/D'} |`).join('\n')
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

  const inputSnapshot = buildStockInputSnapshot(ctx, { f, pc, qp, cur, acctCur, acctSym, hasCurrencyMismatch, sym, w, peTrail, peFwd, divYield, beta, revHistLines, peHistLines, promptVersion });

  const dedicatedBuilder = DEDICATED_STYLE_PROMPT_BUILDERS[cat];
  if (dedicatedBuilder) {
    const dedicatedPrompt = dedicatedBuilder(ctx, { f, pc, qp, cur, acctCur, acctSym, hasCurrencyMismatch, sym, w, peTrail, peFwd, divYield, beta, revHistLines, peHistLines });
    return {
      prompt: dedicatedPrompt,
      inputSnapshot,
      ticker: ctx.ticker,
      name: ctx.name,
      currency: cur,
      equityCategory: cat,
      equityCategorySource: ctx.equityCategorySource,
      styleLabel: styleCfg.label,
      promptVersion
    };
  }

  const filingRef = resolveRegulatoryFilingRef(ctx?.country, ctx?.ticker);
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
- **Red Flag, Guidance Margini & Bilancio / Off-Balance-Sheet:** Controlla sempre eventuale compressione di Gross/Operating Margin rispetto allo storico, aumento del **Debito Totale** (**${fmtBigMoney(f.totalDebt, cur)}**) e possibili rischi di bilancio/fuori bilancio (guidance margine prossimo trimestre, impegni di fornitura/supply commitments, garanzie capex/data center, diluizione o concentrazione clienti). Se non presenti nello snapshot sopra, NON inventare cifre: segnalali come **verifiche critiche** rimandando ai documenti della giurisdizione (\`Relazione Finanziaria\` per EU/IT; \`Form 20-F / 6-K\` per Foreign Private Issuer; \`Form 10-Q / 10-K\` per US).
- **Allineamento Anno Fiscale (FY) vs Anno Solare (CY):** Esplicita l'eventuale sfasamento fiscale tra il periodo dell'ultima trimestrale e le chiusure annuali storiche, evitando di confrontare impropriamente un singolo trimestre (o il suo run-rate) con l'intero anno precedente.
- **Rischio Tecnico & Disciplina d'Ingresso:** Valuta il divario da SMA 50gg (${fmtPct(pc.pctVsSma50)}) e SMA 200gg (${fmtPct(pc.pctVsSma200)}). Se il titolo scambia sotto entrambe le medie, segnala il rischio di *"afferrare un coltello che cade"* e preferisci ingressi graduali a tranche/PAC o attesa di conferma tecnica rispetto a un ingresso all-in.
- ${buildRule6PositionAntiAnchoring(6, posFallback.status)}

### FORMATO DI OUTPUT RICHIESTO (MARKDOWN)
1. **Sintesi Operativa / Rating:** **[STRONG BUY | BUY | ACCUMULATE | HOLD | WATCHLIST | SELL]** — Riassumi in una frase secca il rating, tenendo conto anche del rischio tecnico e dello scenario Bear al prezzo odierno (${sym} ${fmtNum(pc.currentPrice)}).
2. **Sintesi Profilo (${styleCfg.badge}) & Tesi vs Scetticismo del Mercato:** In 4-5 righe confronta la tesi fondamentale con ciò che il mercato sta effettivamente prezzando al ribasso (red flag reali vs eccessi).
3. **Analisi Fondamentale Specifica (${styleCfg.label}) & Red Flag di Bilancio/Guidance:** Valuta multipli (su EPS/FCF normalizzati vs consenso), evoluzione margini, FCF, variazione del **Debito Totale** e punti di attenzione da verificare su ${filingRef.docFull} / guidance.
4. **Lettura Storico Pluriennale (FY vs CY) & Ultima Trimestrale:** Analizza l'evoluzione pluriennale chiarendo l'allineamento fiscale FY/CY (incluso il run-rate attuale) e l'andamento del prezzo post-trimestrale (${qp && qp.changeSinceQuarterPct !== null ? fmtPct(qp.changeSinceQuarterPct) : 'N/D'}).
5. **VALUTAZIONE DEL PREZZO ODIERNO (${sym} ${fmtNum(pc.currentPrice)}) — MATRICE DI SENSIBILITÀ OBBLIGATORIA:**
   ${buildSensitivityTableFormatNote(sym)}
   - **Tabella Scenari Bear / Base / Bull:**
     | Scenario | Assunzioni Chiave (EPS Normalizzato / Margini / Crescita) | Multiplo Target | Fair Value Stimato | Scarto vs ${sym} ${fmtNum(pc.currentPrice)} |
     | :--- | :--- | :--- | :--- | :--- |
     | **🐻 Bear Case (Stress)** | *(es. rallentamento capex / compressione margini)* | ...x | ${sym} ... | -...% |
     | **⚖️ Base Case** | *(scenario centrale normalizzato)* | ...x | ${sym} ... | ...% |
     | **🐂 Bull Case** | *(piena esecuzione stime consenso)* | ...x | ${sym} ... | +...% |
   - **Esecuzione Tecnica & Livelli Watchlist:** Commenta il posizionamento rispetto a SMA 50/200gg (eventuale strategia PAC/tranche vs attesa inversione) e la coerenza di Stop Loss, Take Profit e Alert Watchlist. Calibra la gestione operativa sullo stato **${posFallback.status}** (evitando di suggerire 'nuove aperture' se già detenuto o 'mantenimenti' se non detenuto).

${buildSection5VerdictBlock('VALUE', posFallback.status)}

#### 6. Rischi Principali & Verifiche (${filingRef.docFull} / Guidance — 3-4 punti concreti) & Disclaimer
- Breve disclaimer finale (scopo illustrativo ed educativo, non consulenza finanziaria personalizzata).`;

  return {
    prompt,
    inputSnapshot,
    ticker: ctx.ticker,
    name: ctx.name,
    currency: cur,
    equityCategory: cat,
    equityCategorySource: ctx.equityCategorySource,
    styleLabel: styleCfg.label,
    promptVersion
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
  } else if (cat === 'FINANCIAL_SERVICES') {
    const roePct = f.returnOnEquity !== null && f.returnOnEquity !== undefined
      ? (Math.abs(Number(f.returnOnEquity)) <= 2 ? Number(f.returnOnEquity) * 100 : Number(f.returnOnEquity))
      : null;
    if (f.priceToBook && f.priceToBook <= 1.15) {
      score += 1; valuationReasons.push(`P/B finanziario contenuto (${fmtNum(f.priceToBook, 2)}x)`);
    } else if (f.priceToBook && f.priceToBook >= 2.6) {
      score -= 1; valuationReasons.push(`P/B elevato per il comparto finanziario (${fmtNum(f.priceToBook, 2)}x)`);
    }
    if (roePct !== null && roePct >= 12) {
      score += 1; valuationReasons.push(`ROE solido (${fmtNum(roePct, 1)}%)`);
    }
    if (effectivePe) {
      if (effectivePe <= 10.5) { score += 1; valuationReasons.push(`P/E contenuto (${fmtNum(effectivePe, 1)}x)`); }
      else if (effectivePe >= 22) { score -= 1; valuationReasons.push(`Multiplo P/E elevato (${fmtNum(effectivePe, 1)}x)`); }
    }
    if (divYield >= 4.0) {
      score += 1; valuationReasons.push(`Dividend Yield attrattivo (${fmtPct(divYield, false)})`);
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
  } else if (cat === 'GARP_QUALITY') {
    if (peg !== null) {
      if (peg <= 1.35) { score += 2; valuationReasons.push(`PEG GARP favorevole (${fmtNum(peg)}x)`); }
      else if (peg > 2.2) { score -= 1; valuationReasons.push(`PEG tirato (${fmtNum(peg)}x)`); }
    }
    if (effectivePe) {
      if (effectivePe <= 24) { score += 1; valuationReasons.push(`Multiplo ragionevole per un Compounder (${fmtNum(effectivePe, 1)}x)`); }
      else if (effectivePe > 38) { score -= 2; valuationReasons.push(`P/E elevato (${fmtNum(effectivePe, 1)}x — rischio compressione multipli)`); }
    }
    if (f.freeCashflow && f.netIncome && Number(f.netIncome) > 0 && (Number(f.freeCashflow) / Number(f.netIncome)) >= 0.85) {
      score += 1; valuationReasons.push('Alta conversione FCF (>85%)');
    }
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
    : cat === 'FINANCIAL_SERVICES' ? { bear: 7, base: 10, bull: 13 }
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
  const heuristicFilingRef = resolveRegulatoryFilingRef(ctx?.country, ctx?.ticker);
  const debtNote = (f.totalDebt && Number(f.totalDebt) > 0)
    ? `Debito Totale ${fmtBigMoney(f.totalDebt, cur)} (Debt/Equity ${fmtNum(f.debtToEquity, 1)}) — verificare nuove emissioni o impegni fuori bilancio su ${heuristicFilingRef.docFull}.`
    : `Verificare eventuali impegni di fornitura/capex fuori bilancio (${heuristicFilingRef.docFull}) non visibili dallo snapshot sintetico.`;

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
- **Controllo Debito / ${heuristicFilingRef.docFull} / Guidance:** ${debtNote}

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

/**
 * Extracts the Bear / Base / Bull sensitivity matrix from an AI stock analysis markdown (or TSV) table.
 * Returns { referenceLabel, rows: [{ key, label, assumptions, multiple, fairValue, delta }] } or null.
 */
function extractStockSensitivityMatrix(markdownText) {
  const raw = String(markdownText || '');
  if (!raw) return null;

  const lines = raw.split(/\r?\n/);
  const stripMdCell = (s) => String(s || '')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  let referenceLabel = 'Scarto %';
  const rows = [];
  const seenKeys = new Set();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    let cells = [];
    if (line.includes('|')) {
      cells = line
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map(stripMdCell);
    } else if (line.includes('\t')) {
      cells = line.split('\t').map(stripMdCell);
    } else {
      continue;
    }

    if (cells.length < 3) continue;
    // Skip markdown alignment separator lines (| :--- | :--- | ...)
    if (cells.every(c => /^:?-{2,}:?$/.test(c) || c === '')) continue;

    const firstLower = cells[0].toLowerCase();
    // Capture table header Scarto label (e.g. "Scarto vs $ 136,64")
    if (firstLower.includes('scenario') && cells.some(c => /scarto|delta|var/i.test(c))) {
      const scartoHeader = [...cells].reverse().find(c => /scarto|delta|vs\b/i.test(c));
      if (scartoHeader) referenceLabel = scartoHeader;
      continue;
    }

    let key = null;
    if (/\bbear\b/i.test(firstLower)) key = 'BEAR';
    else if (/\bbase\b/i.test(firstLower)) key = 'BASE';
    else if (/\bbull\b/i.test(firstLower)) key = 'BULL';
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);

    let assumptions = '';
    let multiple = '';
    let fairValue = '';
    let delta = '';

    if (cells.length >= 5) {
      assumptions = cells[1];
      multiple = cells[2];
      fairValue = cells[3];
      delta = cells[4];
    } else if (cells.length === 4) {
      assumptions = cells[1];
      // Could be [Scenario, Multiple, FairValue, Scarto] or [Scenario, Assumptions, FairValue, Scarto]
      if (/^[\d.,]+x\b|^n\/d$/i.test(cells[1])) {
        multiple = cells[1];
        assumptions = '';
      }
      fairValue = cells[2];
      delta = cells[3];
    } else {
      fairValue = cells[1];
      delta = cells[2];
    }

    rows.push({
      key,
      label: cells[0],
      assumptions,
      multiple: multiple || '-',
      fairValue: fairValue || '-',
      delta: delta || '-'
    });
  }

  if (rows.length === 0) return null;

  const orderMap = { BEAR: 0, BASE: 1, BULL: 2 };
  rows.sort((a, b) => (orderMap[a.key] ?? 9) - (orderMap[b.key] ?? 9));

  return {
    referenceLabel,
    rows
  };
}

function resolvePriceSourceLabel(asset) {
  const ds = String(asset?.dataSource || 'YAHOO').trim().toUpperCase();
  if (ds === 'BORSA_ITALIANA') return 'Borsa Italiana';
  if (ds === 'GOOGLE_FINANCE') return 'Google Finance';
  if (ds === 'MANUAL') return 'Manuale DB';
  return 'yF (Yahoo Finance)';
}

function resolveFundamentalsSourceLabel(ctx, f) {
  const src = String(ctx?.fundamentalsSource || 'NONE').trim().toUpperCase();
  let label = 'yF (Yahoo Finance)';
  if (src === 'LIVE') label = 'yF (Yahoo Finance Live)';
  else if (src === 'CACHE') label = 'yF (Yahoo Finance Cache)';
  else if (src === 'STALE_CACHE') label = 'yF (Yahoo Finance Cache)';
  else if (src === 'NONE') label = 'DB Locale';
  const hasEffectiveEdgar = Boolean(
    f?.edgar && f.edgar.form && (
      (Array.isArray(f.edgar.metricsApplied) && f.edgar.metricsApplied.length > 0)
      || (f.edgar.fyReference && ['operatingCashflow', 'capitalExpenditures', 'operatingIncome', 'interestExpense', 'stockBasedCompensation', 'returnOnInvestedCapital']
        .some(k => f.edgar.fyReference[k] !== null && f.edgar.fyReference[k] !== undefined))
    )
  );
  if (hasEffectiveEdgar) {
    label += ` + SEC EDGAR (${f.edgar.form} · ${f.edgar.engine || 'edgartools'})`;
  }
  if (f?.fxNormalized && f?.financialCurrency && f?.currency) {
    label += ` • FX ${f.financialCurrency}→${f.currency}`;
  }
  return label;
}

function resolvePegSourceTag(f) {
  const raw = String(f?.pegSource || '').trim();
  if (!raw) return f?.pegRatio !== null && f?.pegRatio !== undefined ? 'yF' : 'N/D';
  if (/finviz/i.test(raw)) return 'Finviz';
  if (/lynch|formula/i.test(raw)) return 'Calc (Peter Lynch da yF)';
  if (/yahoo/i.test(raw)) return 'yF (Key Stats)';
  return raw;
}

/**
 * Builds a complete, audited snapshot of every input datum used to construct the AI stock prompt
 * together with its explicit origin source (`yF`, `Finviz`, `Borsa Italiana`, `DB`, `Calc`).
 */
function buildStockInputSnapshot(ctx, base) {
  const { f = {}, pc = {}, qp = null, cur = 'USD', acctCur, hasCurrencyMismatch, sym = '$', peTrail, peFwd, divYield, beta, peHistLines, promptVersion = null } = base || {};
  const s = buildPromptSnapshotMetrics(ctx, base || {});
  const ac = acctCur || cur;
  const priceSrc = resolvePriceSourceLabel(ctx?.asset);
  const fundSrc = resolveFundamentalsSourceLabel(ctx, f);
  const dbQuotesSrc = ctx?.asset?.dataSource === 'BORSA_ITALIANA' ? 'DB (asset_quotes da Borsa Italiana)' : 'DB (asset_quotes da yF)';
  const pegSrc = resolvePegSourceTag(f);

  const periodsSummary = Object.entries(ctx?.historicalPeriods || {})
    .map(([lbl, info]) => `${lbl}: ${fmtPct(info.changePct)}${info.refPrice ? ` (${sym} ${fmtNum(info.refPrice)})` : ''}`)
    .join(' | ') || 'N/D';

  const yearlyQuoteLines = (Array.isArray(ctx?.yearlyPriceHistory) && ctx.yearlyPriceHistory.length > 0)
    ? ctx.yearlyPriceHistory.map(y => `${y.year} (${y.date}): ${sym} ${fmtNum(y.close)} (${fmtPct(y.yoyPct)})`).join(' • ')
    : 'N/D';

  const revHistRows = (Array.isArray(f.revenueHistory) && f.revenueHistory.length > 0)
    ? f.revenueHistory.map(r => `${r.year}: Ricavi ${fmtBigMoney(r.revenue, ac)} | Utile ${fmtBigMoney(r.earnings, ac)} | Margine ${r.profitMargin !== null && r.profitMargin !== undefined ? `${fmtNum(r.profitMargin, 2)}%` : 'N/D'}`).join(' • ')
    : 'N/D';

  return {
    generatedAt: s.todayStr,
    ticker: ctx?.ticker || '-',
    promptVersion: promptVersion || ctx?.promptVersion || null,
    currency: cur,
    accountingCurrency: ac,
    priceSource: priceSrc,
    fundamentalsSource: fundSrc,
    sourcesLegend: [
      { code: 'yF', label: 'Yahoo Finance (quotazioni live, fondamentali, trimestrali, bilanci, consenso analisti)' },
      ...(s.hasEffectiveEdgar ? [{ code: 'SEC EDGAR', label: `SEC EDGAR XBRL (${f.edgar.engine || 'edgartools'} — Form ${f.edgar.form || '10-K/10-Q/20-F'}: OCF, CapEx, FCF, SBC, Diluizione, Debito YoY, Interessi, ROIC, Ricavi Q GAAP)` }] : []),
      { code: 'Finviz', label: 'Finviz Quote (fallback consenso Wall Street per PEG Ratio)' },
      { code: 'DB', label: 'Database locale FolioTrack (serie storiche sedute, livelli Watchlist, classificazione)' },
      { code: 'Calc', label: 'Metrica derivata/normalizzata localmente dai dati yF/EDGAR/DB' }
    ],
    sections: [
      {
        title: '1. Prezzo, Posizionamento & Contesto Tecnico',
        rows: [
          { field: `Prezzo Odierno (${s.todayStr})`, value: `${sym} ${fmtNum(pc.currentPrice)} (1D: ${fmtPct(pc.dayChangePercent)} | Prec: ${sym} ${fmtNum(pc.previousClose)})`, source: priceSrc },
          { field: 'Range 52 Settimane', value: `Min ${pc.fiftyTwoWeekLow ? `${sym} ${fmtNum(pc.fiftyTwoWeekLow)}` : 'N/D'} (${fmtPct(pc.pctAbove52wLow)}) | Max ${pc.fiftyTwoWeekHigh ? `${sym} ${fmtNum(pc.fiftyTwoWeekHigh)}` : 'N/D'} (${fmtPct(pc.pctFrom52wHigh)})`, source: 'yF + Calc' },
          { field: 'Medie Mobili (SMA 50gg / 200gg)', value: `SMA50 ${pc.fiftyDayAverage ? `${sym} ${fmtNum(pc.fiftyDayAverage)}` : 'N/D'} (${fmtPct(pc.pctVsSma50)}) | SMA200 ${pc.twoHundredDayAverage ? `${sym} ${fmtNum(pc.twoHundredDayAverage)}` : 'N/D'} (${fmtPct(pc.pctVsSma200)})`, source: 'yF + Calc' },
          { field: 'Storico Sedute Disponibile in DB', value: `${ctx?.quotesCount || 0} sedute`, source: dbQuotesSrc },
          { field: 'Livelli Watchlist (SL / TP / Alert)', value: `SL: ${s.stopLossStr} | TP: ${s.takeProfitStr} | Alert: ${s.alertStr}`, source: 'DB (Watchlist Utente)' },
          { field: 'Stato Posizione Utente', value: `${s.positionStatus} (${s.positionDetail})`, source: 'DB (Portafoglio Utente — solo PMC/P&L%/Peso%)' }
        ]
      },
      {
        title: '2. Fondamentali, Multipli & Consenso Analisti',
        rows: [
          { field: 'Profilo & Settore', value: `${ctx?.sector || 'N/D'} | ${ctx?.industry || 'N/D'} | ${ctx?.country || 'N/D'}`, source: fundSrc },
          { field: 'Classificazione Azionaria', value: `${ctx?.equityCategory || 'VALUE'} (${s.classNote})`, source: ctx?.equityCategorySource === 'MANUAL' ? 'DB (Manuale Utente)' : 'Algoritmo Cascata + yF' },
          { field: 'Market Cap & Enterprise Value', value: `MCap ${fmtBigMoney(f.marketCap, cur)} | EV ${fmtBigMoney(f.enterpriseValue, cur)}`, source: fundSrc },
          { field: 'Multipli P/E & P/B & P/S', value: `P/E TTM ${fmtNum(peTrail, 2)}x | P/E Fwd ${fmtNum(peFwd, 2)}x | P/B ${fmtNum(f.priceToBook, 2)}x | P/S ${fmtNum(f.priceToSales, 2)}x`, source: fundSrc },
          { field: 'PEG Ratio', value: `${fmtNum(f.pegRatio, 2)}x${f.pegSource ? ` (${f.pegSource})` : ''}`, source: pegSrc },
          { field: 'Multipli EV & Cash Flow', value: `EV/EBITDA ${fmtNum(f.enterpriseToEbitda, 2)}x | EV/Rev ${fmtNum(f.enterpriseToRevenue, 2)}x | EV/FCF ${s.evFcfRatio} | P/FCF ${s.pFcfRatio} | FCF Yield ${s.fcfYieldStr}`, source: 'yF + Calc' },
          { field: 'Crescita & Margini (TTM)', value: `Ricavi YoY ${s.revGrowthYoY} | Gross ${fmtRatioPct(f.grossMargins)} | Op ${fmtRatioPct(f.operatingMargins)} | Profit ${fmtRatioPct(f.profitMargins)} | FCF Margin ${s.fcfMarginVal}`, source: 'yF + Calc' },
          { field: 'Ritorni sul Capitale & Beta', value: `ROE ${fmtRatioPct(f.returnOnEquity)} | ROA ${fmtRatioPct(f.returnOnAssets)} | ROIC ${s.roicVal} | Beta ${fmtNum(beta, 2)}`, source: (f?.edgar?.metricsApplied || []).includes('ROIC') ? `${fundSrc} (ROIC SEC EDGAR)` : fundSrc },
          { field: 'Dividendi & Remunerazione', value: `Yield ${divYield ? fmtPct(divYield, false) : '0.00%'} | Rate ${f.dividendRate ? `${sym} ${fmtNum(f.dividendRate, 2)}` : 'N/D'} | Payout ${s.payoutSummaryStr} | Payout FCF ${s.payoutFcfStr} | Avg 5Y ${s.yield5yStr}`, source: 'yF + Calc' },
          { field: 'Consenso Analisti', value: `${(f.recommendationKey || 'N/D').toUpperCase()} (${f.numberOfAnalystOpinions || 0} analisti) | Target ${pc.targetMeanPrice ? `${sym} ${fmtNum(pc.targetMeanPrice)} (${fmtPct(pc.upsideToMeanTargetPct)})` : 'N/D'} | Range ${pc.targetLowPrice ? `${sym} ${fmtNum(pc.targetLowPrice)}` : 'N/D'}–${pc.targetHighPrice ? `${sym} ${fmtNum(pc.targetHighPrice)}` : 'N/D'}`, source: fundSrc }
        ]
      },
      {
        title: '3. Conto Economico, Bilancio & Ultima Trimestrale',
        rows: [
          { field: `Conto Economico TTM (${ac})`, value: `Ricavi ${fmtBigMoney(f.totalRevenue, ac)} | Gross Profit ${fmtBigMoney(f.grossProfits, ac)} | EBITDA ${fmtBigMoney(f.ebitda, ac)} | Utile Netto ${fmtBigMoney(f.netIncome, ac)} | EPS TTM ${sym} ${fmtNum(f.trailingEps, 2)} | EPS Fwd ${sym} ${fmtNum(f.forwardEps, 2)}${hasCurrencyMismatch ? ' (valuta bilancio separata)' : ''}`, source: fundSrc },
          { field: `Bilancio & Cassa (${ac})`, value: `Cassa ${fmtBigMoney(f.totalCash, ac)} | Debito Tot ${fmtBigMoney(f.totalDebt, ac)} (YoY ${s.debtYoYStr}) | PFN ${s.netDebtStr} | D/E ${fmtNum(f.debtToEquity, 2)} | NetDebt/EBITDA ${s.netDebtEbitdaStr}`, source: f?.edgar?.metricsApplied?.includes('Debito YoY') ? `SEC EDGAR (${f.edgar.form}) + yF + Calc` : 'yF + Calc' },
          { field: `Flussi di Cassa (${ac})`, value: `OCF ${fmtBigMoney(f.operatingCashflow, ac)} | CapEx ${s.capexStr} | FCF ${fmtBigMoney(f.freeCashflow, ac)} | FCF Conv ${s.fcfConversionStr}`, source: (f?.edgar?.metricsApplied?.includes('OCF') || f?.edgar?.metricsApplied?.includes('CapEx')) ? `SEC EDGAR (${f.edgar.form || 'XBRL'}) + Calc` : 'yF + Calc' },
          { field: `SBC, Diluizione & Debito (${ac})`, value: `SBC ${s.sbcStr} | Diluizione Azioni YoY ${s.shareDilutionVal} | Interessi Passivi ${s.interestExpenseStr} | Coverage ${s.interestCoverageStr}`, source: (s.hasEffectiveEdgar && Array.isArray(f?.edgar?.metricsApplied) && ['SBC', 'Azioni Diluite YoY', 'Interessi Passivi', 'Operating Income'].some(k => f.edgar.metricsApplied.includes(k))) ? `SEC EDGAR (${f.edgar.form || 'XBRL'})` : 'yF + Calc' },
          { field: 'Ultima Trimestrale (Periodo & EPS)', value: qp ? `${qp.quarter || 'N/D'} (chius. ${qp.periodEndDate || 'N/D'}, pubb. ${qp.reportedDate || 'N/D'}) | EPS ${qp.epsActual ?? 'N/D'} vs stima ${qp.epsEstimate ?? 'N/D'} (${fmtPct(qp.surprisePercent)})` : 'N/D', source: fundSrc },
          { field: 'Risultati Q & Reazione Mercato', value: qp ? `Ricavi Q ${fmtBigMoney(qp.revenue, ac)}${s.qRevYoYStr} (Run-rate ${s.runRateRev ? fmtBigMoney(s.runRateRev, ac) : 'N/D'}) | Utile Q ${fmtBigMoney(qp.earnings, ac)} | Reazione post-Q (${qp.priceDateUsed || 'N/D'}): ${qp.priceAtReport ? `${sym} ${fmtNum(qp.priceAtReport)}` : 'N/D'} → ${sym} ${fmtNum(pc.currentPrice)} (${fmtPct(qp.changeSinceQuarterPct)})` : 'N/D', source: f?.edgar?.metricsApplied?.some(x => x.includes('Ricavi')) ? `SEC EDGAR (${f.edgar.form}) + yF + DB + Calc` : 'yF + DB + Calc' }
        ]
      },
      {
        title: '4. Storico Multi-Periodo & Bilanci Annuali',
        rows: [
          { field: 'Performance Prezzo Multi-Periodo', value: periodsSummary, source: `${dbQuotesSrc} + Calc` },
          { field: 'Chiusure Annuali Storiche', value: yearlyQuoteLines, source: dbQuotesSrc },
          { field: 'Storico Multiplo P/E', value: peHistLines || 'N/D', source: fundSrc },
          { field: 'Serie Annuale Ricavi & Utili', value: revHistRows, source: fundSrc }
        ]
      }
    ]
  };
}

/**
 * Fallback input reconstructor for historical ai_reports archived before `metadata.inputSnapshot` existed.
 * Parses the snapshot sections directly from the stored prompt text and tags provenance (`yF`, `Finviz`, `DB`, `Calc`).
 */
function extractInputSnapshotFromPromptText(promptText, reportRow = null) {
  const raw = String(promptText || '');
  if (!raw.trim()) return null;

  const stripMd = (s) => String(s || '')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const dateMatch = raw.match(/SNAPSHOT\s+AL\s+([^\s)]+)/i);
  const generatedAt = dateMatch ? dateMatch[1] : (reportRow?.created_at || '');

  const hasEdgarInPrompt = /Fonte Contabile SEC EDGAR[^\n]*(?:Campi GAAP:|Crescita Ricavi (?:FY|6M|Q) GAAP)|Crescita Ricavi (?:FY|6M|Q) GAAP/i.test(raw);
  const edgarFormMatch = raw.match(/Fonte Contabile SEC EDGAR\s*\([^)]*\):\s*\*{0,2}Form\s+([A-Z0-9/-]+)/i);
  const edgarFormTag = edgarFormMatch ? `Form ${edgarFormMatch[1]}` : 'XBRL';

  const inferSourceFromLine = (field, val) => {
    const fLow = field.toLowerCase();
    const vLow = val.toLowerCase();
    if (/fonte contabile sec edgar/i.test(fLow)) return `SEC EDGAR (${edgarFormTag})`;
    if (hasEdgarInPrompt && (/\bsbc\s*=|\bdiluizione|\binteressi passivi/i.test(vLow) || /\broic\s*=|flussi|bilancio|sbc|ricavi/i.test(fLow))) {
      return `SEC EDGAR (${edgarFormTag}) + yF`;
    }
    if (/finviz/i.test(vLow)) return 'Finviz (PEG) / yF';
    if (/peter lynch/i.test(vLow)) return 'Calc (da yF)';
    if (/watchlist|stop loss|take profit|alert utente|note tesi/i.test(fLow)) return 'DB (Watchlist Utente)';
    if (/sedute|storico disponibile/i.test(fLow)) return 'DB (asset_quotes da yF)';
    if (/performance|chiusure annuali|reazione post-trimestrale/i.test(fLow)) return 'DB (asset_quotes da yF) + Calc';
    if (/fcf|pfn|ev\/|p\/fcf|medie mobili|range 52|crescita|margini/i.test(fLow)) return 'yF + Calc';
    return 'yF (Yahoo Finance)';
  };

  const sectionMatchers = [
    { title: '1. Prezzo, Posizionamento & Contesto Tecnico', re: /####?\s*1\.\s*PREZZO[^\n]*\n([\s\S]*?)(?=\n####?\s*2\.|\n###\s|$)/i },
    { title: '2. Fondamentali, Multipli & Consenso', re: /####?\s*2\.\s*FONDAMENTALI[^\n]*\n([\s\S]*?)(?=\n####?\s*3\.|\n###\s|$)/i },
    { title: '3. Ultima Trimestrale', re: /####?\s*3\.\s*(?:ULTIMA TRIMESTRALE|ANDAMENTO RISPETTO)[^\n]*\n([\s\S]*?)(?=\n####?\s*4\.|\n###\s|$)/i },
    { title: '4. Storico Multi-Periodo & Bilanci Annuali', re: /####?\s*4\.\s*STORICO[^\n]*\n([\s\S]*?)(?=\n---\n|\n###\s|$)/i }
  ];

  const sections = [];
  for (const sm of sectionMatchers) {
    const m = raw.match(sm.re);
    if (!m || !m[1]) continue;
    const blockLines = m[1].split(/\r?\n/);
    const rows = [];
    const tableLines = [];

    for (const line of blockLines) {
      const t = line.trim();
      if (!t) continue;
      if (t.startsWith('|')) {
        if (!/^\|[\s:|-]+\|$/.test(t)) tableLines.push(t);
        continue;
      }
      if (t.startsWith('- ')) {
        const clean = stripMd(t.slice(2));
        const colonIdx = clean.indexOf(':');
        if (colonIdx > 0) {
          const field = clean.slice(0, colonIdx).trim();
          const value = clean.slice(colonIdx + 1).trim();
          if (field && value) {
            rows.push({ field, value, source: inferSourceFromLine(field, value) });
          }
        }
      }
    }

    if (tableLines.length > 1) {
      const parsedAnnual = tableLines.slice(1).map(rowLine => {
        const cells = rowLine.replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => stripMd(c));
        return cells.length >= 4 ? `${cells[0]}: Ricavi ${cells[1]} | Utile ${cells[2]} | Margine ${cells[3]}` : cells.join(' | ');
      }).join(' • ');
      if (parsedAnnual) {
        rows.push({ field: 'Serie Annuale Ricavi & Utili', value: parsedAnnual, source: 'yF (Yahoo Finance)' });
      }
    }

    if (rows.length > 0) {
      sections.push({ title: sm.title, rows });
    }
  }

  if (sections.length === 0) return null;

  return {
    generatedAt,
    ticker: reportRow?.ticker || '',
    reconstructedFromPrompt: true,
    sourcesLegend: [
      { code: 'yF', label: 'Yahoo Finance (quotazioni live, fondamentali, trimestrali, bilanci, consenso analisti)' },
      ...(hasEdgarInPrompt ? [{ code: 'SEC EDGAR', label: `SEC EDGAR XBRL (${edgarFormTag} — OCF, CapEx, FCF, SBC, Diluizione YoY, Debito YoY, Interessi, ROIC, Ricavi Q GAAP)` }] : []),
      { code: 'Finviz', label: 'Finviz Quote (fallback consenso Wall Street per PEG Ratio)' },
      { code: 'DB', label: 'Database locale FolioTrack (serie storiche sedute, livelli Watchlist)' },
      { code: 'Calc', label: 'Metrica derivata/normalizzata localmente dai dati yF/DB' }
    ],
    sections
  };
}

/**
 * Parses a formatted Fair Value cell (e.g. "$ 185,40", "€ 1.250,50", "$1,250.50", "€ 40 - € 45")
 * into a finite positive numeric price and detected currency code.
 *
 * @param {string} rawStr
 * @returns {{ value: number, currency: string|null }|null}
 */
function parseNumericFairValue(rawStr) {
  const s = String(rawStr || '').trim();
  if (!s || /^n\/d$/i.test(s) || s === '-') return null;

  let currency = null;
  if (/€|\bEUR\b/i.test(s)) currency = 'EUR';
  else if (/\$|\bUSD\b/i.test(s)) currency = 'USD';
  else if (/£|\bGBP\b/i.test(s)) currency = 'GBP';
  else if (/\bCHF\b/i.test(s)) currency = 'CHF';
  else if (/\bJPY\b|¥/i.test(s)) currency = 'JPY';

  const parseToken = (tok) => {
    const cleaned = String(tok || '').replace(/[^\d.,]/g, '');
    if (!cleaned || !/\d/.test(cleaned)) return null;
    const hasComma = cleaned.includes(',');
    const hasDot = cleaned.includes('.');
    let normalized = cleaned;
    if (hasComma && hasDot) {
      if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
        normalized = cleaned.replace(/\./g, '').replace(',', '.');
      } else {
        normalized = cleaned.replace(/,/g, '');
      }
    } else if (hasComma) {
      if (/^\d{1,3}(,\d{3})+$/.test(cleaned)) {
        normalized = cleaned.replace(/,/g, '');
      } else {
        normalized = cleaned.replace(',', '.');
      }
    } else if (hasDot) {
      if (/^\d{1,3}(\.\d{3}){2,}$/.test(cleaned)) {
        normalized = cleaned.replace(/\./g, '');
      }
    }
    const num = Number(normalized);
    return Number.isFinite(num) && num > 0 ? num : null;
  };

  // Support explicit value ranges like "$ 140 - $ 160" -> midpoint 150
  const rangeMatch = s.match(/([\d.,]+)\s*(?:[-–—]|to|\/)\s*[^\d\n]*?([\d.,]+)/i);
  if (rangeMatch) {
    const n1 = parseToken(rangeMatch[1]);
    const n2 = parseToken(rangeMatch[2]);
    if (n1 && n2) {
      return { value: Number(((n1 + n2) / 2).toFixed(4)), currency };
    }
  }

  const singleMatch = s.match(/\d[\d.,]*/);
  if (!singleMatch) return null;
  const val = parseToken(singleMatch[0]);
  return val ? { value: val, currency } : null;
}

/**
 * Retrieves the latest executed WATCHLIST_STOCK_ANALYSIS report for `ticker`
 * (scoped to `userId` when provided) that contains all 3 Fair Value scenarios (Bear, Base, Bull).
 *
 * @param {object} dbInstance
 * @param {string} ticker
 * @param {number|null} userId
 * @param {string} [assetCurrency='EUR']
 * @returns {object|null}
 */
function extractLatestStockAiFairValues(dbInstance, ticker, userId, assetCurrency = 'EUR') {
  if (!dbInstance || !ticker || !userId) return null;
  const cleanTicker = String(ticker).trim().toUpperCase();
  if (!cleanTicker) return null;

  try {
    const rows = dbInstance.prepare(`
      SELECT id, ticker, verdict, verdict_summary, model, provider, prompt_version, equity_category, content, metadata, created_at
      FROM ai_reports
      WHERE user_id = ?
        AND report_type = 'WATCHLIST_STOCK_ANALYSIS'
        AND UPPER(TRIM(ticker)) = ?
        AND content IS NOT NULL
      ORDER BY created_at DESC, id DESC
      LIMIT 10
    `).all(userId, cleanTicker);

    for (const row of rows) {
      const matrix = extractStockSensitivityMatrix(row.content);
      if (!matrix || !Array.isArray(matrix.rows) || matrix.rows.length < 3) continue;

      const bearRow = matrix.rows.find(r => r.key === 'BEAR');
      const baseRow = matrix.rows.find(r => r.key === 'BASE');
      const bullRow = matrix.rows.find(r => r.key === 'BULL');
      if (!bearRow || !baseRow || !bullRow) continue;

      const bearParsed = parseNumericFairValue(bearRow.fairValue);
      const baseParsed = parseNumericFairValue(baseRow.fairValue);
      const bullParsed = parseNumericFairValue(bullRow.fairValue);
      if (!bearParsed || !baseParsed || !bullParsed) continue;

      let parsedMeta = null;
      if (row.metadata) {
        try { parsedMeta = JSON.parse(row.metadata); } catch {}
      }
      const explicit = extractExplicitSection5Verdict(row.content);
      const cleanVerdict = normalizeStockRating(explicit?.verdict || row.verdict) || String(row.verdict || '').trim().toUpperCase() || '-';
      const promptVersion = row.prompt_version
        || parsedMeta?.promptVersion
        || (row.equity_category ? formatPromptVersionTag(row.equity_category, 1) : null);

      const executionDate = row.created_at ? String(row.created_at).slice(0, 10) : null;
      const detectedCurrency = baseParsed.currency || bearParsed.currency || bullParsed.currency || String(assetCurrency || 'EUR').toUpperCase();

      return {
        reportId: row.id,
        ticker: cleanTicker,
        executionDate,
        createdAt: row.created_at || null,
        verdict: cleanVerdict,
        verdictSummary: explicit?.verdictSummary || row.verdict_summary || '',
        model: row.model || '',
        provider: row.provider || '',
        promptVersion,
        equityCategory: row.equity_category || null,
        currency: detectedCurrency,
        bear: {
          value: bearParsed.value,
          formatted: bearRow.fairValue,
          delta: bearRow.delta || '-',
          multiple: bearRow.multiple || '-',
          assumptions: bearRow.assumptions || ''
        },
        base: {
          value: baseParsed.value,
          formatted: baseRow.fairValue,
          delta: baseRow.delta || '-',
          multiple: baseRow.multiple || '-',
          assumptions: baseRow.assumptions || ''
        },
        bull: {
          value: bullParsed.value,
          formatted: bullRow.fairValue,
          delta: bullRow.delta || '-',
          multiple: bullRow.multiple || '-',
          assumptions: bullRow.assumptions || ''
        }
      };
    }
  } catch (err) {
    console.warn('[AI Fair Value Extract Warning]', err.message);
  }
  return null;
}

module.exports = {
  STYLE_CONFIG,
  STOCK_RATINGS,
  PROMPT_VERSION_PREFIX,
  PROMPT_BASE_VERSIONS,
  formatPromptVersionTag,
  computePromptTemplateSignature,
  resolvePromptVersion,
  syncAllPromptVersions,
  normalizeStockRating,
  extractExplicitSection5Verdict,
  extractStockAnalysisVerdict,
  extractStockSensitivityMatrix,
  parseNumericFairValue,
  extractLatestStockAiFairValues,
  formatPositionContext,
  resolveUserPositionForTicker,
  getWatchlistEquitiesList,
  buildWatchlistStockContext,
  buildWatchlistStockAnalysisPrompt,
  buildStockInputSnapshot,
  extractInputSnapshotFromPromptText,
  generateHeuristicWatchlistStockAssessment
};
