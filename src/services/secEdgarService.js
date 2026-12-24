const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { getSetting } = require('../db');

const EDGAR_SCRIPT_PATH = path.resolve(__dirname, '../../scripts/edgar_fundamentals.py');
const VENV_PYTHON_PATH = path.resolve(__dirname, '../../.venv-edgar/bin/python');

const EDGAR_CACHE_TTL_HOURS = 12;
const TICKER_CIK_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

let tickerCikMemoryCache = {
  fetchedAt: 0,
  byTicker: null
};

const NON_US_EXCHANGE_SUFFIX_RE = /\.(MI|DE|PA|AS|MC|BR|LS|SW|L|CO|HE|ST|OL|HK|T|TO|V|AX|NS|BO|KS|KQ|TW|TWO|SA|MX|SI|SG|VI|PR|WA|AT|IS|JK|BK)$/i;
const CRYPTO_OR_BOND_SUFFIX_RE = /-(USD|EUR|GBP|BTC|ETH)$/i;

const ANNUAL_FORMS = new Set(['10-K', '10-K/A', '20-F', '20-F/A']);
const ALLOWED_FORMS = new Set(['10-K', '10-K/A', '10-Q', '10-Q/A', '20-F', '20-F/A', '6-K', '6-K/A']);

const CONCEPT_GROUPS = {
  revenue: [
    'RevenueFromContractWithCustomerExcludingAssessedTax',
    'RevenueFromContractWithCustomerIncludingAssessedTax',
    'Revenues',
    'SalesRevenueNet',
    'SalesRevenueServicesNet',
    'InterestAndDividendIncomeOperating'
  ],
  operatingIncome: [
    'OperatingIncomeLoss',
    'IncomeLossFromContinuingOperationsBeforeInterestAndTaxes'
  ],
  pretaxIncome: [
    'IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest',
    'IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments'
  ],
  taxExpense: ['IncomeTaxExpenseBenefit'],
  interestExpense: [
    'InterestExpenseNonoperating',
    'InterestExpenseDebt',
    'InterestExpense',
    'InterestAndDebtExpense'
  ],
  netIncome: ['NetIncomeLoss', 'ProfitLoss'],
  grossProfit: ['GrossProfit'],
  ocf: [
    'NetCashProvidedByUsedInOperatingActivities',
    'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations'
  ],
  capex: [
    'PaymentsToAcquirePropertyPlantAndEquipment',
    'PaymentsToAcquireProductiveAssets',
    'PaymentsToAcquireOtherPropertyPlantAndEquipment',
    'PaymentsForCapitalImprovements',
    'PaymentsToAcquirePropertyPlantAndEquipmentAndIntangibleAssets'
  ],
  sbc: [
    'ShareBasedCompensation',
    'AllocatedShareBasedCompensationExpense',
    'AdjustmentsToAdditionalPaidInCapitalSharebasedCompensationRequisiteServicePeriodRecognitionValue'
  ],
  dilutedShares: [
    'WeightedAverageNumberOfDilutedSharesOutstanding',
    'WeightedAverageNumberOfSharesOutstandingDiluted',
    'WeightedAverageNumberOfShareOutstandingBasicAndDiluted'
  ],
  debtTotalDirect: ['DebtAndCapitalLeaseObligations', 'LongTermDebtAndCapitalLeaseObligations'],
  debtLongTermAll: ['LongTermDebt'],
  debtLongTermNoncurrent: ['LongTermDebtNoncurrent', 'LongTermDebtAndCapitalLeaseObligationsNoncurrent'],
  debtCurrent: ['LongTermDebtCurrent', 'ShortTermBorrowings', 'DebtCurrent', 'LongTermDebtAndCapitalLeaseObligationsCurrent', 'SeniorNotesCurrent'],
  debtSpecializedNoncurrent: ['LongTermLoansFromBank', 'SeniorLongTermNotes', 'ConvertibleDebtNoncurrent', 'ConvertibleNotesPayable', 'UnsecuredLongTermDebt'],
  cash: ['CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents', 'Cash'],
  shortTermInvestments: ['ShortTermInvestments', 'MarketableSecuritiesCurrent', 'AvailableForSaleSecuritiesDebtSecuritiesCurrent'],
  equity: ['StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest']
};

/**
 * Checks whether a ticker is eligible for SEC EDGAR (US-listed equities and SEC-filing ADRs).
 */
function isSecEdgarEligible(ticker, country = null, currency = null) {
  const clean = String(ticker || '').trim().toUpperCase();
  if (!clean) return false;
  if (clean.startsWith('^') || clean.includes('=')) return false;
  if (CRYPTO_OR_BOND_SUFFIX_RE.test(clean)) return false;
  if (NON_US_EXCHANGE_SUFFIX_RE.test(clean)) return false;

  // US-style symbol: e.g. PYPL, CRM, BABA, JD, MELI, META, NVDA, BA, SOFI, BRK-B, BRK.B
  const looksUsSymbol = /^[A-Z0-9]{1,5}(?:[.-][A-Z])?$/.test(clean);
  if (!looksUsSymbol) return false;

  const cur = String(currency || '').trim().toUpperCase();
  if (cur && cur !== 'USD' && cur !== 'N/D') return false;

  return true;
}

/**
 * Resolves the SEC Fair Access User-Agent identity ("Name email@domain.com") for set_identity().
 */
function resolveEdgarIdentity(dbInstance = null, userId = null) {
  try {
    if (dbInstance && userId) {
      const configured = getSetting(userId, 'edgar_identity', false);
      if (configured && String(configured).trim()) {
        const s = String(configured).trim();
        return /@/.test(s) ? s : `FolioTrackNG ${s}@foliotrack.local`;
      }
    }
  } catch {}

  if (process.env.SEC_EDGAR_IDENTITY && String(process.env.SEC_EDGAR_IDENTITY).trim()) {
    return String(process.env.SEC_EDGAR_IDENTITY).trim();
  }

  try {
    if (dbInstance) {
      const row = userId
        ? dbInstance.prepare('SELECT username, email FROM users WHERE id = ?').get(userId)
        : dbInstance.prepare("SELECT username, email FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1").get();
      if (row?.email && /@/.test(String(row.email))) {
        return `FolioTrackNG ${String(row.email).trim()}`;
      }
    }
  } catch {}

  return 'FolioTrackNG admin@foliotrack.local';
}

function findEdgarPythonExecutable() {
  if (process.env.EDGAR_PYTHON_PATH && fs.existsSync(process.env.EDGAR_PYTHON_PATH)) {
    return process.env.EDGAR_PYTHON_PATH;
  }
  if (fs.existsSync(VENV_PYTHON_PATH)) {
    return VENV_PYTHON_PATH;
  }
  return null;
}

function execFileAsync(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 8 * 1024 * 1024, timeout: 25000, ...opts }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        return reject(err);
      }
      resolve({ stdout, stderr });
    });
  });
}

async function fetchViaPythonEdgartools(ticker, identity, { execFn = execFileAsync, pythonPath = findEdgarPythonExecutable() } = {}) {
  if (!pythonPath || !fs.existsSync(EDGAR_SCRIPT_PATH)) return null;
  const cleanTicker = String(ticker || '').trim().toUpperCase();
  const safeIdentity = String(identity || 'FolioTrackNG admin@foliotrack.local').trim();

  try {
    const { stdout } = await execFn(pythonPath, [
      EDGAR_SCRIPT_PATH,
      '--ticker', cleanTicker,
      '--identity', safeIdentity
    ], {
      env: { ...process.env, EDGAR_IDENTITY: safeIdentity }
    });
    const parsed = JSON.parse(String(stdout || '{}').trim());
    if (parsed && parsed.success) {
      return parsed;
    }
  } catch (err) {
    // Graceful fallback to pure-Node SEC XBRL client
  }
  return null;
}

function parseIsoDateMs(s) {
  if (!s) return null;
  const str = String(s).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return null;
  const ms = Date.parse(`${str}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : null;
}

function diffDays(endMs, startMs) {
  return Math.round((endMs - startMs) / 86400000);
}

function pickPreferredUnitRecords(records, preferredCurrency = 'USD', isShares = false) {
  if (!Array.isArray(records) || !records.length) return { records: [], unit: null };
  if (isShares) {
    const shareRecs = records.filter(r => /^(shares|share)$/i.test(String(r.unit || '')));
    return { records: shareRecs.length ? shareRecs : records, unit: 'shares' };
  }
  const byUnit = new Map();
  for (const r of records) {
    const u = String(r.unit || '').trim().toUpperCase();
    if (!u || u.includes('PER SHARE') || ['NUMBER', 'PURE', 'RATIO'].includes(u)) continue;
    if (!byUnit.has(u)) byUnit.set(u, []);
    byUnit.get(u).push(r);
  }
  if (!byUnit.size) return { records: [], unit: null };

  const pref = preferredCurrency.toUpperCase();
  if (byUnit.has(pref)) {
    const prefMax = byUnit.get(pref).reduce((m, r) => (r.endStr > m ? r.endStr : m), '');
    let allMax = '';
    for (const recs of byUnit.values()) {
      for (const r of recs) if (r.endStr > allMax) allMax = r.endStr;
    }
    if (prefMax >= allMax.slice(0, 4)) {
      return { records: byUnit.get(pref), unit: pref };
    }
  }

  let bestUnit = null;
  let bestKey = '';
  for (const [u, recs] of byUnit.entries()) {
    const maxEnd = recs.reduce((m, r) => (r.endStr > m ? r.endStr : m), '');
    if (maxEnd > bestKey || (maxEnd === bestKey && recs.length > (byUnit.get(bestUnit)?.length || 0))) {
      bestKey = maxEnd;
      bestUnit = u;
    }
  }
  return { records: byUnit.get(bestUnit) || [], unit: bestUnit };
}

function dedupDurationFacts(records) {
  const bySpan = new Map();
  for (const r of records) {
    if (!r.startMs || !r.endMs) continue;
    const dur = diffDays(r.endMs, r.startMs);
    if (dur <= 0) continue;
    const item = { ...r, dur };
    const key = `${r.startStr}|${r.endStr}`;
    const prev = bySpan.get(key);
    const curRank = (ANNUAL_FORMS.has(r.form) ? '1' : '0') + '|' + (r.filedStr || '1900-01-01');
    const prevRank = prev ? ((ANNUAL_FORMS.has(prev.form) ? '1' : '0') + '|' + (prev.filedStr || '1900-01-01')) : '';
    if (!prev || curRank >= prevRank) bySpan.set(key, item);
  }
  return Array.from(bySpan.values()).sort((a, b) =>
    a.endStr.localeCompare(b.endStr) || a.startStr.localeCompare(b.startStr) || a.filedStr.localeCompare(b.filedStr)
  );
}

function dedupInstantFacts(records) {
  const byEnd = new Map();
  for (const r of records) {
    if (!r.endMs) continue;
    const prev = byEnd.get(r.endStr);
    const curRank = (ANNUAL_FORMS.has(r.form) ? '1' : '0') + '|' + (r.filedStr || '1900-01-01');
    const prevRank = prev ? ((ANNUAL_FORMS.has(prev.form) ? '1' : '0') + '|' + (prev.filedStr || '1900-01-01')) : '';
    if (!prev || curRank >= prevRank) byEnd.set(r.endStr, r);
  }
  return Array.from(byEnd.values()).sort((a, b) =>
    a.endStr.localeCompare(b.endStr) || a.filedStr.localeCompare(b.filedStr)
  );
}

function computeTtmFromRecords(records) {
  const facts = dedupDurationFacts(records);
  if (!facts.length) return null;

  const annuals = facts.filter(r => r.dur >= 330 && r.dur <= 390);
  const latestFy = annuals.length ? annuals[annuals.length - 1] : null;
  const ytds = facts.filter(r => r.dur >= 140 && r.dur <= 300);
  const quarters = facts.filter(r => r.dur >= 70 && r.dur <= 115);

  if (latestFy) {
    const laterYtds = ytds.filter(r => r.endMs > latestFy.endMs && r.startMs >= latestFy.endMs);
    const laterQ1s = quarters.filter(r => r.endMs > latestFy.endMs && Math.abs(diffDays(r.startMs, latestFy.endMs)) <= 7);
    const ytdCandidates = [...laterYtds, ...laterQ1s].sort((a, b) => a.endStr.localeCompare(b.endStr) || a.dur - b.dur);
    if (ytdCandidates.length) {
      const curYtd = ytdCandidates[ytdCandidates.length - 1];
      const priorMatches = [...ytds, ...quarters].filter(r => {
        const endDiff = diffDays(curYtd.endMs, r.endMs);
        return endDiff >= 340 && endDiff <= 390 && Math.abs(curYtd.dur - r.dur) <= 15;
      });
      if (priorMatches.length) {
        const prevYtd = priorMatches[priorMatches.length - 1];
        return {
          value: latestFy.val + curYtd.val - prevYtd.val,
          method: 'FY+YTD-PriorYTD',
          periodEnd: curYtd.endStr,
          form: curYtd.form,
          filingDate: curYtd.filedStr
        };
      }
    }
  }

  if (quarters.length >= 4) {
    const seq = [];
    for (let i = quarters.length - 1; i >= 0; i--) {
      const r = quarters[i];
      if (!seq.length) {
        seq.push(r);
      } else {
        const gap = diffDays(seq[seq.length - 1].startMs, r.endMs);
        if (gap >= -5 && gap <= 7) {
          seq.push(r);
          if (seq.length === 4) break;
        }
      }
    }
    if (seq.length === 4) {
      const span = diffDays(seq[0].endMs, seq[3].startMs);
      if (span >= 340 && span <= 390) {
        return {
          value: seq.reduce((acc, q) => acc + q.val, 0),
          method: 'Sum4Q',
          periodEnd: seq[0].endStr,
          form: seq[0].form,
          filingDate: seq[0].filedStr
        };
      }
    }
  }

  if (latestFy) {
    return {
      value: latestFy.val,
      method: 'LatestFY',
      periodEnd: latestFy.endStr,
      form: latestFy.form,
      filingDate: latestFy.filedStr
    };
  }

  return null;
}

function deriveStandaloneQuarters(records) {
  const facts = dedupDurationFacts(records);
  const byEnd = new Map();
  for (const r of facts) {
    if (r.dur >= 70 && r.dur <= 115) byEnd.set(r.endStr, { ...r, derived: false });
  }
  const byStart = new Map();
  for (const r of facts) {
    if (!byStart.has(r.startStr)) byStart.set(r.startStr, []);
    byStart.get(r.startStr).push(r);
  }
  for (const r of facts) {
    if (r.dur < 140 || r.dur > 390) continue;
    const sameStart = (byStart.get(r.startStr) || []).slice().sort((a, b) => a.endStr.localeCompare(b.endStr));
    const candidates = sameStart.filter(p => {
      const d = diffDays(r.endMs, p.endMs);
      return p.endMs < r.endMs && d >= 70 && d <= 115;
    });
    if (candidates.length && !byEnd.has(r.endStr)) {
      const prevCum = candidates[candidates.length - 1];
      byEnd.set(r.endStr, {
        val: r.val - prevCum.val,
        startMs: prevCum.endMs,
        startStr: prevCum.endStr,
        endMs: r.endMs,
        endStr: r.endStr,
        dur: diffDays(r.endMs, prevCum.endMs),
        form: r.form,
        filedStr: r.filedStr,
        derived: true
      });
    }
  }
  return Array.from(byEnd.values()).sort((a, b) => a.endStr.localeCompare(b.endStr) || a.filedStr.localeCompare(b.filedStr));
}

function computeQuarterlyYoy(records) {
  const quarters = deriveStandaloneQuarters(records);
  if (!quarters.length) {
    const facts = dedupDurationFacts(records);
    if (!facts.length) return null;
    const latest = facts[facts.length - 1];
    const prior = facts.slice(0, -1).filter(r => {
      const ed = diffDays(latest.endMs, r.endMs);
      return ed >= 335 && ed <= 395 && Math.abs(latest.dur - r.dur) <= 15;
    });
    const prev = prior.length ? prior[prior.length - 1] : null;
    const yoy = (prev && prev.val !== 0) ? ((latest.val - prev.val) / Math.abs(prev.val)) * 100 : null;
    const periodKind = latest.dur >= 330 ? 'FY' : (latest.dur >= 165 && latest.dur <= 205 ? '6M' : 'OTHER');
    return {
      latestValue: latest.val,
      priorValue: prev ? prev.val : null,
      yoyPct: yoy !== null ? Number(yoy.toFixed(2)) : null,
      periodStart: latest.startStr,
      periodEnd: latest.endStr,
      durationDays: latest.dur,
      isQuarterly: false,
      periodKind,
      form: latest.form,
      filingDate: latest.filedStr,
      derived: false
    };
  }
  const latestQ = quarters[quarters.length - 1];
  const priorMatches = quarters.slice(0, -1).filter(q => {
    const ed = diffDays(latestQ.endMs, q.endMs);
    return ed >= 335 && ed <= 395;
  });
  const priorQ = priorMatches.length ? priorMatches[priorMatches.length - 1] : null;
  const yoy = (priorQ && priorQ.val !== 0) ? ((latestQ.val - priorQ.val) / Math.abs(priorQ.val)) * 100 : null;
  return {
    latestValue: latestQ.val,
    priorValue: priorQ ? priorQ.val : null,
    yoyPct: yoy !== null ? Number(yoy.toFixed(2)) : null,
    periodStart: latestQ.startStr,
    periodEnd: latestQ.endStr,
    durationDays: latestQ.dur,
    isQuarterly: true,
    periodKind: 'Q',
    form: latestQ.form,
    filingDate: latestQ.filedStr,
    derived: Boolean(latestQ.derived)
  };
}

/**
 * Pure JS SEC EDGAR XBRL CompanyFacts parser & TTM/YoY/ROIC extractor.
 * Mirrors `scripts/edgar_fundamentals.py` so the service works reliably even without Python/edgartools.
 */
function extractMetricsFromCompanyFactsJson(companyFactsJson, ticker) {
  const cleanTicker = String(ticker || '').trim().toUpperCase();
  const factsRoot = companyFactsJson?.facts || {};
  const tax = factsRoot['us-gaap'] || factsRoot['ifrs-full'] || {};
  const rows = [];

  for (const [concept, cObj] of Object.entries(tax)) {
    const unitsObj = cObj?.units || {};
    for (const [unit, entries] of Object.entries(unitsObj)) {
      if (!Array.isArray(entries)) continue;
      for (const e of entries) {
        const val = Number(e?.val);
        if (!Number.isFinite(val)) continue;
        const form = String(e?.form || '').toUpperCase();
        if (!ALLOWED_FORMS.has(form)) continue;
        const endStr = e?.end ? String(e.end).slice(0, 10) : null;
        const endMs = parseIsoDateMs(endStr);
        if (!endMs) continue;
        const startStr = e?.start ? String(e.start).slice(0, 10) : null;
        const startMs = parseIsoDateMs(startStr);
        const filedStr = e?.filed ? String(e.filed).slice(0, 10) : '1900-01-01';
        rows.push({
          concept,
          val,
          unit: String(unit || '').trim(),
          startMs,
          startStr,
          endMs,
          endStr,
          filedStr,
          form
        });
      }
    }
  }

  if (!rows.length) return null;
  const companyMaxMs = rows.reduce((m, r) => (r.endMs > m ? r.endMs : m), 0);
  const MAX_STALE_DAYS = 540;

  function extractGroupRecords(groupName, isShares = false) {
    const concepts = CONCEPT_GROUPS[groupName] || [];
    const candidates = [];
    concepts.forEach((concept, idx) => {
      const subset = rows.filter(r => r.concept === concept);
      if (!subset.length) return;
      const { records: picked, unit } = pickPreferredUnitRecords(subset, 'USD', isShares);
      if (!picked.length) return;
      const latestMs = picked.reduce((m, r) => (r.endMs > m ? r.endMs : m), 0);
      if (companyMaxMs && diffDays(companyMaxMs, latestMs) > MAX_STALE_DAYS) return;
      const latestStr = new Date(latestMs).toISOString().slice(0, 10);
      candidates.push({ idx, latestStr, unit, concept, picked });
    });
    if (!candidates.length) return { records: [], unit: null, concept: null };
    candidates.sort((a, b) =>
      b.latestStr.localeCompare(a.latestStr)
      || ((b.unit === 'USD' ? 1 : 0) - (a.unit === 'USD' ? 1 : 0))
      || (a.idx - b.idx)
    );
    return { records: candidates[0].picked, unit: candidates[0].unit, concept: candidates[0].concept };
  }

  function getTtm(groupName, absPositive = false) {
    const concepts = CONCEPT_GROUPS[groupName] || [];
    const candidates = [];
    concepts.forEach((concept, idx) => {
      const subset = rows.filter(r => r.concept === concept);
      if (!subset.length) return;
      const { records: picked, unit } = pickPreferredUnitRecords(subset, 'USD');
      if (!picked.length) return;
      const latestMs = picked.reduce((m, r) => (r.endMs > m ? r.endMs : m), 0);
      if (companyMaxMs && diffDays(companyMaxMs, latestMs) > MAX_STALE_DAYS) return;
      const latestStr = new Date(latestMs).toISOString().slice(0, 10);
      candidates.push({ idx, latestStr, unit, concept, picked });
    });
    candidates.sort((a, b) =>
      b.latestStr.localeCompare(a.latestStr)
      || ((b.unit === 'USD' ? 1 : 0) - (a.unit === 'USD' ? 1 : 0))
      || (a.idx - b.idx)
    );
    for (const c of candidates) {
      const res = computeTtmFromRecords(c.picked);
      if (res) {
        return {
          ...res,
          value: absPositive ? Math.abs(res.value) : res.value,
          unit: c.unit,
          concept: c.concept
        };
      }
    }
    return null;
  }

  function computeShareDilutionYoY() {
    for (const concept of CONCEPT_GROUPS.dilutedShares) {
      const subset = rows.filter(r => r.concept === concept);
      const { records } = pickPreferredUnitRecords(subset, 'USD', true);
      const facts = dedupDurationFacts(records);
      if (!facts.length) continue;
      const quarters = facts.filter(r => r.dur >= 70 && r.dur <= 115);
      if (quarters.length) {
        const latestQ = quarters[quarters.length - 1];
        const priorQ = quarters.filter(r => {
          const ed = diffDays(latestQ.endMs, r.endMs);
          return ed >= 335 && ed <= 395 && r.val > 0;
        });
        if (priorQ.length) {
          const p = priorQ[priorQ.length - 1];
          return {
            yoyPct: Number((((latestQ.val - p.val) / p.val) * 100).toFixed(2)),
            latestShares: latestQ.val,
            priorShares: p.val,
            periodEnd: latestQ.endStr,
            priorPeriodEnd: p.endStr,
            concept,
            form: latestQ.form
          };
        }
      }
      const ordered = facts.slice().sort((a, b) => b.endStr.localeCompare(a.endStr) || Math.abs(a.dur - 90) - Math.abs(b.dur - 90));
      for (const cur of ordered.slice(0, 4)) {
        const prior = facts.filter(r => {
          const ed = diffDays(cur.endMs, r.endMs);
          return ed >= 335 && ed <= 395 && Math.abs(cur.dur - r.dur) <= 15 && r.val > 0;
        });
        if (prior.length) {
          const p = prior[prior.length - 1];
          return {
            yoyPct: Number((((cur.val - p.val) / p.val) * 100).toFixed(2)),
            latestShares: cur.val,
            priorShares: p.val,
            periodEnd: cur.endStr,
            priorPeriodEnd: p.endStr,
            concept,
            form: cur.form
          };
        }
      }
    }
    return null;
  }

  function computeDebtSeries() {
    const getMap = (groupName) => {
      const allRecs = [];
      for (const concept of CONCEPT_GROUPS[groupName]) {
        const subset = rows.filter(r => r.concept === concept);
        if (!subset.length) continue;
        const { records: pickedC } = pickPreferredUnitRecords(subset, 'USD');
        if (!pickedC.length) continue;
        const cMax = pickedC.reduce((m, r) => (r.endMs > m ? r.endMs : m), 0);
        if (companyMaxMs && diffDays(companyMaxMs, cMax) > MAX_STALE_DAYS) continue;
        allRecs.push(...pickedC);
      }
      if (!allRecs.length) return { map: new Map(), unit: null };
      const { records: picked, unit } = pickPreferredUnitRecords(allRecs, 'USD');
      const dedup = dedupInstantFacts(picked);
      const map = new Map();
      for (const r of dedup) map.set(r.endStr, r);
      return { map, unit };
    };

    const direct = getMap('debtTotalDirect');
    const ltAll = getMap('debtLongTermAll');
    const ltNc = getMap('debtLongTermNoncurrent');
    const curr = getMap('debtCurrent');

    const specNcByConcept = new Map();
    const specDates = new Set();
    for (const concept of (CONCEPT_GROUPS.debtSpecializedNoncurrent || [])) {
      const subset = rows.filter(r => r.concept === concept);
      if (!subset.length) continue;
      const { records: pickedC, unit: unitC } = pickPreferredUnitRecords(subset, 'USD');
      if (!pickedC.length) continue;
      const cMax = pickedC.reduce((m, r) => (r.endMs > m ? r.endMs : m), 0);
      if (companyMaxMs && diffDays(companyMaxMs, cMax) > MAX_STALE_DAYS) continue;
      const dedupC = dedupInstantFacts(pickedC);
      const cmap = new Map();
      for (const r of dedupC) {
        cmap.set(r.endStr, r);
        specDates.add(r.endStr);
      }
      specNcByConcept.set(concept, { map: cmap, unit: unitC });
    }

    const allDates = Array.from(new Set([...direct.map.keys(), ...ltAll.map.keys(), ...ltNc.map.keys(), ...curr.map.keys(), ...specDates])).sort();
    if (!allDates.length) return null;

    const totals = new Map();
    for (const d of allDates) {
      if (direct.map.has(d)) {
        const r = direct.map.get(d);
        totals.set(d, { val: r.val, unit: direct.unit || 'USD', form: r.form, filedStr: r.filedStr, endMs: r.endMs });
      } else if (ltNc.map.has(d) && (ltNc.unit === curr.unit || !curr.map.has(d))) {
        const rNc = ltNc.map.get(d);
        const rC = curr.map.get(d);
        totals.set(d, { val: rNc.val + (rC ? rC.val : 0), unit: ltNc.unit || 'USD', form: rNc.form, filedStr: rNc.filedStr, endMs: rNc.endMs });
      } else if (ltAll.map.has(d) && (ltAll.unit === 'USD' || !specDates.has(d))) {
        const rLt = ltAll.map.get(d);
        const rC = (curr.unit === ltAll.unit) ? curr.map.get(d) : null;
        const extra = (rC && ['ShortTermBorrowings', 'DebtCurrent', 'SeniorNotesCurrent'].includes(rC.concept)) ? rC.val : 0;
        totals.set(d, { val: rLt.val + extra, unit: ltAll.unit || 'USD', form: rLt.form, filedStr: rLt.filedStr, endMs: rLt.endMs });
      } else if (specDates.has(d)) {
        let compSum = 0;
        let compCount = 0;
        let compUnit = null;
        let compForm = '20-F';
        let compFiled = '1900-01-01';
        let compEndMs = 0;
        for (const { map: cmap, unit: cu } of specNcByConcept.values()) {
          if (cmap.has(d) && (!compUnit || cu === compUnit)) {
            compUnit = cu;
            const r = cmap.get(d);
            compSum += r.val;
            compCount += 1;
            compForm = r.form;
            compEndMs = r.endMs;
            if (r.filedStr > compFiled) compFiled = r.filedStr;
          }
        }
        if (compCount > 0 && compUnit) {
          const rC = (curr.unit === compUnit) ? curr.map.get(d) : null;
          totals.set(d, { val: compSum + (rC ? rC.val : 0), unit: compUnit, form: compForm, filedStr: compFiled, endMs: compEndMs });
        }
      } else if (ltAll.map.has(d)) {
        const rLt = ltAll.map.get(d);
        const rC = (curr.unit === ltAll.unit) ? curr.map.get(d) : null;
        const extra = (rC && ['ShortTermBorrowings', 'DebtCurrent', 'SeniorNotesCurrent'].includes(rC.concept)) ? rC.val : 0;
        totals.set(d, { val: rLt.val + extra, unit: ltAll.unit || 'USD', form: rLt.form, filedStr: rLt.filedStr, endMs: rLt.endMs });
      } else if (curr.map.has(d)) {
        const rC = curr.map.get(d);
        totals.set(d, { val: rC.val, unit: curr.unit || 'USD', form: rC.form, filedStr: rC.filedStr, endMs: rC.endMs });
      }
    }
    const ordered = Array.from(totals.keys()).sort();
    if (!ordered.length) return null;
    const latestD = ordered[ordered.length - 1];
    const latest = totals.get(latestD);

    let priorD = null;
    for (let i = ordered.length - 2; i >= 0; i--) {
      const d = ordered[i];
      const item = totals.get(d);
      const dd = diffDays(latest.endMs, item.endMs);
      if (dd >= 330 && dd <= 400 && item.unit === latest.unit) {
        priorD = d;
        break;
      }
    }
    const priorVal = priorD ? totals.get(priorD).val : null;
    const yoy = (priorVal !== null && priorVal > 0) ? Number((((latest.val - priorVal) / priorVal) * 100).toFixed(2)) : null;

    return {
      totalDebt: latest.val,
      priorTotalDebt: priorVal,
      debtGrowthYoY: yoy,
      unit: latest.unit,
      periodEnd: latestD,
      priorPeriodEnd: priorD,
      form: latest.form,
      filingDate: latest.filedStr
    };
  }

  const ocf = getTtm('ocf');
  const capex = getTtm('capex', true);
  const sbc = getTtm('sbc', true);
  const interestExpense = getTtm('interestExpense', true);
  const operatingIncome = getTtm('operatingIncome');
  const pretax = getTtm('pretaxIncome');
  const taxExpense = getTtm('taxExpense');
  const revenueTTM = getTtm('revenue');
  const grossProfit = getTtm('grossProfit');
  const netIncome = getTtm('netIncome');

  const revGroup = extractGroupRecords('revenue');
  const quarterlyRevenue = revGroup.records.length ? { ...computeQuarterlyYoy(revGroup.records), unit: revGroup.unit, concept: revGroup.concept } : null;

  const shareDilutionYoY = computeShareDilutionYoY();
  const debt = computeDebtSeries();

  const cashGroup = extractGroupRecords('cash');
  const cashDedup = dedupInstantFacts(cashGroup.records);
  const cashLatest = cashDedup.length ? cashDedup[cashDedup.length - 1] : null;

  const stiGroup = extractGroupRecords('shortTermInvestments');
  const stiDedup = dedupInstantFacts(stiGroup.records);
  const stiLatest = stiDedup.length ? stiDedup[stiDedup.length - 1] : null;

  const eqGroup = extractGroupRecords('equity');
  const eqDedup = dedupInstantFacts(eqGroup.records);
  const eqLatest = eqDedup.length ? eqDedup[eqDedup.length - 1] : null;

  const freeCashflow = (ocf && capex && ocf.unit === capex.unit)
    ? { value: ocf.value - capex.value, unit: ocf.unit, method: `OCF(${ocf.method})-CapEx(${capex.method})` }
    : null;

  let roicVal = null;
  let roicComponents = null;
  if (operatingIncome && eqLatest && cashLatest && operatingIncome.unit && operatingIncome.unit === eqGroup.unit && operatingIncome.unit === cashGroup.unit) {
    const u = operatingIncome.unit;
    let effTax = 0.21;
    if (pretax && taxExpense && pretax.unit === u && taxExpense.unit === u && pretax.value > 0) {
      effTax = Math.max(0, Math.min(0.45, taxExpense.value / pretax.value));
    }
    const nopat = operatingIncome.value * (1 - effTax);
    const debtForIc = (debt && debt.unit === u) ? debt.totalDebt : 0;

    let stiForIc = 0;
    if (stiLatest && cashGroup.concept !== 'ShortTermInvestments') {
      if (stiGroup.unit === u) {
        stiForIc = stiLatest.val;
      } else if (stiGroup.unit && cashGroup.concept) {
        const sameEndLocal = rows.filter(r => r.concept === cashGroup.concept && r.unit === stiGroup.unit && r.endStr === cashLatest.endStr && r.val > 0);
        if (sameEndLocal.length) {
          const fxImplied = cashLatest.val / sameEndLocal[sameEndLocal.length - 1].val;
          stiForIc = stiLatest.val * fxImplied;
        }
      }
    }

    const totalCashDeducted = cashLatest.val + stiForIc;
    const investedCap = eqLatest.val + debtForIc - totalCashDeducted;
    if (investedCap > 0) {
      roicVal = Number((nopat / investedCap).toFixed(4));
      roicComponents = {
        nopat: Math.round(nopat),
        operatingIncome: Math.round(operatingIncome.value),
        effectiveTaxRate: Number(effTax.toFixed(4)),
        investedCapital: Math.round(investedCap),
        equity: Math.round(eqLatest.val),
        totalDebt: Math.round(debtForIc),
        cashAndStInvestments: Math.round(totalCashDeducted),
        includesShortTermInvestments: stiForIc > 0,
        unit: u,
        periodEnd: operatingIncome.periodEnd || null,
        form: operatingIncome.form || null
      };
    }
  }

  const filingCandidates = [ocf, capex, revenueTTM, quarterlyRevenue, debt]
    .filter(x => x && x.filingDate)
    .map(x => ({ form: x.form, filingDate: x.filingDate, periodEndDate: x.periodEnd }))
    .sort((a, b) => a.filingDate.localeCompare(b.filingDate) || (a.periodEndDate || '').localeCompare(b.periodEndDate || ''));

  const cikRaw = companyFactsJson?.cik !== undefined && companyFactsJson?.cik !== null
    ? String(companyFactsJson.cik).replace(/^0+/, '').padStart(10, '0')
    : null;

  return {
    success: true,
    engine: 'sec-edgar-xbrl-rest',
    ticker: cleanTicker,
    cik: cikRaw,
    companyName: companyFactsJson?.entityName || cleanTicker,
    latestFiling: filingCandidates.length ? filingCandidates[filingCandidates.length - 1] : null,
    metrics: {
      operatingCashflow: ocf,
      capitalExpenditures: capex,
      freeCashflow,
      stockBasedCompensation: sbc,
      shareDilutionYoY,
      debt,
      interestExpense,
      operatingIncome,
      revenueTTM,
      grossProfit,
      netIncome,
      quarterlyRevenue,
      cashAndEquivalents: cashLatest ? { value: cashLatest.val, unit: cashGroup.unit, periodEnd: cashLatest.endStr } : null,
      stockholdersEquity: eqLatest ? { value: eqLatest.val, unit: eqGroup.unit, periodEnd: eqLatest.endStr } : null,
      returnOnInvestedCapital: roicVal,
      roicComponents
    }
  };
}

async function resolveCikForTicker(ticker, identity, fetchFn = globalThis.fetch) {
  const clean = String(ticker || '').trim().toUpperCase();
  const candidates = [clean, clean.replace('.', '-')];
  const now = Date.now();

  if (!tickerCikMemoryCache.byTicker || (now - tickerCikMemoryCache.fetchedAt) > TICKER_CIK_CACHE_TTL_MS) {
    const res = await fetchFn('https://www.sec.gov/files/company_tickers.json', {
      headers: { 'User-Agent': identity, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) throw new Error(`SEC company_tickers HTTP ${res.status}`);
    const raw = await res.json();
    const map = new Map();
    for (const entry of Object.values(raw || {})) {
      if (entry?.ticker && entry?.cik_str !== undefined) {
        map.set(String(entry.ticker).toUpperCase(), String(entry.cik_str).padStart(10, '0'));
      }
    }
    tickerCikMemoryCache = { fetchedAt: now, byTicker: map };
  }

  for (const c of candidates) {
    const cik = tickerCikMemoryCache.byTicker.get(c);
    if (cik) return cik;
  }
  return null;
}

async function fetchViaSecCompanyFactsRest(ticker, identity, { fetchFn = globalThis.fetch } = {}) {
  const clean = String(ticker || '').trim().toUpperCase();
  const safeIdentity = String(identity || 'FolioTrackNG admin@foliotrack.local').trim();
  const cik = await resolveCikForTicker(clean, safeIdentity, fetchFn);
  if (!cik) return null;

  const res = await fetchFn(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`, {
    headers: { 'User-Agent': safeIdentity, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) return null;
  const json = await res.json();
  return extractMetricsFromCompanyFactsJson(json, clean);
}

/**
 * Retrieves cached or live SEC EDGAR fundamentals (`edgartools` Python primary, Node XBRL REST fallback).
 */
async function getSecEdgarFundamentals({
  ticker,
  dbInstance = null,
  userId = null,
  customIdentity = null,
  country = null,
  currency = null,
  skipLive = false,
  forceRefresh = false,
  pythonFetcher = null,
  restFetcher = null
} = {}) {
  const cleanTicker = String(ticker || '').trim().toUpperCase();
  if (!isSecEdgarEligible(cleanTicker, country, currency)) return null;

  if (!forceRefresh && dbInstance) {
    try {
      const row = dbInstance.prepare(`
        SELECT data, updatedAt, ((julianday('now') - julianday(updatedAt)) * 24) as ageHours
        FROM sec_edgar_cache
        WHERE ticker = ?
      `).get(cleanTicker);
      if (row && row.data && (skipLive || row.ageHours < EDGAR_CACHE_TTL_HOURS)) {
        const parsed = JSON.parse(row.data);
        if (parsed && parsed.success) return { ...parsed, fromCache: true, cachedAt: row.updatedAt };
      }
    } catch {}
  }

  if (skipLive) return null;

  const trimmedCustomId = customIdentity && String(customIdentity).trim() ? String(customIdentity).trim() : null;
  const identity = trimmedCustomId
    ? (/@/.test(trimmedCustomId) ? trimmedCustomId : `FolioTrackNG ${trimmedCustomId}@foliotrack.local`)
    : resolveEdgarIdentity(dbInstance, userId);
  let result = null;

  try {
    result = pythonFetcher
      ? await pythonFetcher(cleanTicker, identity)
      : await fetchViaPythonEdgartools(cleanTicker, identity);
  } catch {}

  if (!result) {
    try {
      result = restFetcher
        ? await restFetcher(cleanTicker, identity)
        : await fetchViaSecCompanyFactsRest(cleanTicker, identity);
    } catch {}
  }

  if (result && result.success) {
    if (dbInstance) {
      try {
        dbInstance.prepare(`
          INSERT INTO sec_edgar_cache (ticker, data, updatedAt)
          VALUES (?, ?, datetime('now'))
          ON CONFLICT(ticker) DO UPDATE SET
            data = excluded.data,
            updatedAt = datetime('now')
        `).run(cleanTicker, JSON.stringify(result));
      } catch {}
    }
    return { ...result, fromCache: false };
  }

  return null;
}

/**
 * Merges verified SEC EDGAR GAAP/IFRS XBRL metrics cleanly into Yahoo Finance fundamentals.
 * Preserves market/consensus metrics from yF and prevents mixed-currency overwrite.
 */
function mergeSecEdgarIntoFundamentals(yfFundamentals, edgarData, { fxRate = 1 } = {}) {
  if (!yfFundamentals || typeof yfFundamentals !== 'object') return yfFundamentals;
  if (!edgarData || !edgarData.success || !edgarData.metrics) return yfFundamentals;

  const m = edgarData.metrics;
  const out = { ...yfFundamentals };
  const targetCur = String(out.currency || 'USD').trim().toUpperCase();
  const finCur = String(out.financialCurrency || targetCur).trim().toUpperCase();
  const metricsApplied = [];
  const fieldMeta = {};

  const toTargetCurrency = (val, unit) => {
    if (val === null || val === undefined || !Number.isFinite(Number(val))) return null;
    const u = String(unit || '').trim().toUpperCase();
    if (!u || u === targetCur) return Number(val);
    if (u === finCur && Number(fxRate) > 0 && fxRate !== 1) return Number(val) * Number(fxRate);
    return null;
  };

  const edgarOcf = m.operatingCashflow ? toTargetCurrency(m.operatingCashflow.value, m.operatingCashflow.unit) : null;
  const edgarCapex = m.capitalExpenditures ? toTargetCurrency(m.capitalExpenditures.value, m.capitalExpenditures.unit) : null;
  const edgarOpInc = m.operatingIncome ? toTargetCurrency(m.operatingIncome.value, m.operatingIncome.unit) : null;
  const edgarSbc = m.stockBasedCompensation ? toTargetCurrency(m.stockBasedCompensation.value, m.stockBasedCompensation.unit) : null;
  const edgarInt = m.interestExpense ? toTargetCurrency(m.interestExpense.value, m.interestExpense.unit) : null;

  const yfQEndStr = out.latestQuarter?.periodEndDate ? String(out.latestQuarter.periodEndDate).slice(0, 10) : null;
  const yfQEndMs = parseIsoDateMs(yfQEndStr);
  const edgarOcfEndStr = m.operatingCashflow?.periodEnd || edgarData.latestFiling?.periodEndDate || null;
  const edgarOcfEndMs = parseIsoDateMs(edgarOcfEndStr);
  const edgarOcfMethod = m.operatingCashflow?.method || '';
  const isAnnualOnlyOcf = edgarOcfMethod === 'LatestFY';
  const lagDaysVsYfTtm = (yfQEndMs && edgarOcfEndMs) ? diffDays(yfQEndMs, edgarOcfEndMs) : 0;
  const is20fStaleVsYfTtm = isAnnualOnlyOcf && lagDaysVsYfTtm > 60;

  const edgarWindowTag = (item) => {
    if (!item) return null;
    const kind = item.method === 'LatestFY' ? 'FY' : 'TTM';
    const pe = item.periodEnd ? ` ${item.periodEnd}` : '';
    const fm = item.form ? ` · ${item.form}` : '';
    return `${kind}${pe}${fm}`.trim();
  };

  const prevYfFcf = Number(out.freeCashflow);
  const prevYfOcf = Number(out.operatingCashflow);
  const hasCompleteYfCashFlow = Number.isFinite(prevYfOcf) && Number.isFinite(prevYfFcf);
  const hadBrokenYfFcf = hasCompleteYfCashFlow && prevYfFcf > prevYfOcf;

  // Build explicit FY reference object when 20-F FY lags behind Yahoo TTM (or CapEx is missing)
  let fyReference = null;
  if (isAnnualOnlyOcf && (is20fStaleVsYfTtm || edgarCapex === null)) {
    const refCoverage = (edgarOpInc !== null && edgarInt && edgarInt > 0)
      ? Number((Math.abs(edgarOpInc) / Math.abs(edgarInt)).toFixed(2))
      : null;
    fyReference = {
      form: m.operatingCashflow?.form || edgarData.latestFiling?.form || '20-F',
      periodEndDate: edgarOcfEndStr,
      lagDaysVsYfTtm: lagDaysVsYfTtm > 0 ? lagDaysVsYfTtm : 0,
      operatingCashflow: edgarOcf !== null ? Math.round(edgarOcf) : null,
      capitalExpenditures: edgarCapex !== null ? Math.round(Math.abs(edgarCapex)) : null,
      freeCashflow: (edgarOcf !== null && edgarCapex !== null) ? Math.round(edgarOcf - Math.abs(edgarCapex)) : null,
      operatingIncome: edgarOpInc !== null ? Math.round(edgarOpInc) : null,
      interestExpense: edgarInt !== null ? Math.round(Math.abs(edgarInt)) : null,
      interestCoverage: refCoverage,
      stockBasedCompensation: edgarSbc !== null ? Math.round(Math.abs(edgarSbc)) : null,
      returnOnInvestedCapital: (m.returnOnInvestedCapital !== null && m.returnOnInvestedCapital !== undefined) ? Number(m.returnOnInvestedCapital) : null,
      roicComponents: m.roicComponents || null
    };
  }

  // Rule 1: Never overwrite newer Yahoo TTM OCF/FCF with stale FY 20-F OR overwrite OCF without CapEx when Yahoo has OCF+FCF
  if (!is20fStaleVsYfTtm && edgarOcf !== null && edgarCapex !== null) {
    out.operatingCashflow = Math.round(edgarOcf);
    out.capitalExpenditures = Math.round(Math.abs(edgarCapex));
    out.freeCashflow = Math.round(edgarOcf - Math.abs(edgarCapex));
    out.edgarFcfFixed = hadBrokenYfFcf || out.freeCashflow !== prevYfFcf;
    out.operatingCashflowPeriod = edgarWindowTag(m.operatingCashflow);
    out.freeCashflowPeriod = out.operatingCashflowPeriod;
    fieldMeta.ocf = out.operatingCashflowPeriod;
    fieldMeta.capex = out.operatingCashflowPeriod;
    fieldMeta.fcf = out.operatingCashflowPeriod;
    metricsApplied.push('OCF', 'CapEx', 'FCF (OCF-CapEx)');
  } else if (!is20fStaleVsYfTtm && edgarOcf !== null && edgarCapex === null && !hasCompleteYfCashFlow) {
    // Only fill missing OCF when Yahoo has no OCF/FCF pair to clash with; never subtract stale FCF from EDGAR OCF
    out.operatingCashflow = Math.round(edgarOcf);
    out.operatingCashflowPeriod = edgarWindowTag(m.operatingCashflow);
    if (!Number.isFinite(prevYfFcf)) out.freeCashflowPeriod = null;
    else out.freeCashflow = null;
    fieldMeta.ocf = out.operatingCashflowPeriod;
    metricsApplied.push('OCF');
  } else if (edgarCapex !== null && !is20fStaleVsYfTtm) {
    out.capitalExpenditures = Math.round(Math.abs(edgarCapex));
    fieldMeta.capex = edgarWindowTag(m.capitalExpenditures);
    metricsApplied.push('CapEx');
  }

  if (edgarSbc !== null) {
    out.stockBasedCompensation = Math.round(Math.abs(edgarSbc));
    fieldMeta.sbc = edgarWindowTag(m.stockBasedCompensation);
    metricsApplied.push('SBC');
  }

  if (m.shareDilutionYoY && m.shareDilutionYoY.yoyPct !== null && Number.isFinite(Number(m.shareDilutionYoY.yoyPct))) {
    out.shareDilutionYoY = Number(m.shareDilutionYoY.yoyPct);
    fieldMeta.shareDilution = `${m.shareDilutionYoY.periodEnd || ''} (${m.shareDilutionYoY.form || 'XBRL'})`.trim();
    metricsApplied.push('Azioni Diluite YoY');
  }

  if (m.debt && m.debt.debtGrowthYoY !== null && Number.isFinite(Number(m.debt.debtGrowthYoY))) {
    out.debtGrowthYoY = Number(m.debt.debtGrowthYoY);
    fieldMeta.debtYoY = `${m.debt.periodEnd || ''} vs ${m.debt.priorPeriodEnd || ''} (${m.debt.form || 'XBRL'})`.trim();
    metricsApplied.push('Debito YoY');
  }

  if (edgarInt !== null) {
    out.interestExpense = Math.round(Math.abs(edgarInt));
    fieldMeta.interestExpense = edgarWindowTag(m.interestExpense);
    metricsApplied.push('Interessi Passivi');
  }

  if (!is20fStaleVsYfTtm && edgarOpInc !== null) {
    out.operatingIncome = Math.round(edgarOpInc);
    fieldMeta.operatingIncome = edgarWindowTag(m.operatingIncome);
    metricsApplied.push('Operating Income');
    if (out.interestExpense > 0) {
      out.interestCoverage = Number((Math.abs(Number(out.operatingIncome)) / Number(out.interestExpense)).toFixed(2));
      fieldMeta.interestCoverage = fieldMeta.operatingIncome;
    }
  } else if (edgarOpInc !== null && out.interestExpense > 0 && (out.operatingIncome === null || out.operatingIncome === undefined)) {
    // When 20-F lags Yahoo TTM, compute Coverage strictly using same-period 20-F EBIT / 20-F Interest Expense and tag period explicitly
    out.interestCoverage = Number((Math.abs(edgarOpInc) / Number(out.interestExpense)).toFixed(2));
    fieldMeta.interestCoverage = edgarWindowTag(m.operatingIncome) + ' (EBIT/Interessi stesso periodo)';
  }

  if (m.returnOnInvestedCapital !== null && m.returnOnInvestedCapital !== undefined && Number.isFinite(Number(m.returnOnInvestedCapital))) {
    const eqRaw = m.stockholdersEquity?.value;
    if (eqRaw === undefined || eqRaw === null || Number(eqRaw) > 0) {
      out.returnOnInvestedCapital = Number(m.returnOnInvestedCapital);
      out.roicComponents = m.roicComponents || null;
      fieldMeta.roic = m.roicComponents?.periodEnd ? `${m.roicComponents.form || 'XBRL'} ${m.roicComponents.periodEnd} (al netto cassa)` : 'XBRL (al netto cassa)';
      metricsApplied.push('ROIC');
    }
  }

  let annualRevenueYoY = null;
  if (m.quarterlyRevenue && m.quarterlyRevenue.latestValue !== null) {
    const qRevTarget = toTargetCurrency(m.quarterlyRevenue.latestValue, m.quarterlyRevenue.unit);
    const revTtm = Number(out.totalRevenue);
    const passesSanity = qRevTarget !== null && qRevTarget > 0 && (!revTtm || qRevTarget >= (revTtm / 4) * 0.35);
    const durDays = Number(m.quarterlyRevenue.durationDays);
    const isTrueQuarterly = (m.quarterlyRevenue.isQuarterly === true) || (durDays >= 70 && durDays <= 115);

    if (isTrueQuarterly) {
      out.latestQuarter = {
        ...(out.latestQuarter || {}),
        gaapRevenue: passesSanity ? Math.round(qRevTarget) : (out.latestQuarter?.gaapRevenue || null),
        gaapRevenueYoY: (passesSanity && m.quarterlyRevenue.yoyPct !== null) ? Number(m.quarterlyRevenue.yoyPct) : null,
        edgarForm: m.quarterlyRevenue.form || edgarData.latestFiling?.form || null,
        edgarPeriodEndDate: m.quarterlyRevenue.periodEnd || edgarData.latestFiling?.periodEndDate || null,
        edgarFilingDate: m.quarterlyRevenue.filingDate || edgarData.latestFiling?.filingDate || null
      };
      if (passesSanity) {
        out.latestQuarter.revenue = Math.round(qRevTarget);
        metricsApplied.push('Ricavi Q GAAP YoY');
      }
    } else if (m.quarterlyRevenue.yoyPct !== null) {
      // Annual / Semi-annual YoY from Form 20-F must NEVER pollute Section 3 Latest Quarter
      annualRevenueYoY = {
        yoyPct: Number(m.quarterlyRevenue.yoyPct),
        periodKind: m.quarterlyRevenue.periodKind || (durDays >= 330 ? 'FY' : '6M'),
        periodEnd: m.quarterlyRevenue.periodEnd || null,
        form: m.quarterlyRevenue.form || edgarData.latestFiling?.form || null
      };
      metricsApplied.push(`Ricavi ${annualRevenueYoY.periodKind} GAAP YoY`);
    }
  }

  const hasFyRefNums = Boolean(
    fyReference && (
      fyReference.operatingCashflow !== null
      || fyReference.capitalExpenditures !== null
      || fyReference.operatingIncome !== null
      || fyReference.interestExpense !== null
      || fyReference.stockBasedCompensation !== null
      || fyReference.returnOnInvestedCapital !== null
    )
  );

  // Only mark SEC EDGAR as active when at least one numeric GAAP/IFRS fact was actually retrieved
  if (metricsApplied.length > 0 || hasFyRefNums) {
    out.edgar = {
      engine: edgarData.engine || 'edgartools',
      cik: edgarData.cik || null,
      companyName: edgarData.companyName || null,
      form: edgarData.latestFiling?.form || null,
      filingDate: edgarData.latestFiling?.filingDate || null,
      periodEndDate: edgarData.latestFiling?.periodEndDate || null,
      fromCache: Boolean(edgarData.fromCache),
      is20fStaleVsYfTtm,
      fieldMeta,
      fyReference,
      annualRevenueYoY,
      metricsApplied
    };
  } else {
    out.edgar = null;
  }

  return out;
}

module.exports = {
  isSecEdgarEligible,
  resolveEdgarIdentity,
  findEdgarPythonExecutable,
  extractMetricsFromCompanyFactsJson,
  fetchViaPythonEdgartools,
  fetchViaSecCompanyFactsRest,
  getSecEdgarFundamentals,
  mergeSecEdgarIntoFundamentals,
  __resetTickerCikMemoryCache: () => {
    tickerCikMemoryCache = { fetchedAt: 0, byTicker: null };
  }
};
