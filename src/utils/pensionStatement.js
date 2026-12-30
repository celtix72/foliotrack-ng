/**
 * Pension Fund Annual Statement Parser & Transaction/Quotes Synchronizer.
 * Parses multi-year Italian pension fund statements (Comparto, Quota %, N. quote, Valore quota, Valore posizione individuale),
 * including compartment switches across years resolved via TOTALE row matching,
 * and reconciles FONDO_PENSIONE assets, year-end asset_quotes, and deterministic [FP_ANNUAL_YYYY] transactions.
 */

function parseItalianOrDecimalNumber(raw) {
  if (raw === undefined || raw === null) return null;
  let s = String(raw).trim();
  if (!s) return null;
  s = s.replace(/[€$%\s]/g, '');
  if (!s) return null;

  const hasComma = s.includes(',');
  const hasDot = s.includes('.');

  if (hasComma && hasDot) {
    // Whichever separator appears last is decimal
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (hasComma) {
    s = s.replace(',', '.');
  } else if (hasDot) {
    const parts = s.split('.');
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3 && Math.abs(Number(parts[0])) >= 1)) {
      // e.g. 1.314 or 32.539
      s = s.replace(/\./g, '');
    }
  }

  const num = Number(s);
  return Number.isFinite(num) ? num : null;
}

function normalizeCompartmentName(raw) {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

function buildPensionCompartmentTicker(portfolioId, compartment) {
  const cleanComp = normalizeCompartmentName(compartment)
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 18) || 'COMP';
  return `FP_${portfolioId}_${cleanComp}`;
}

function extractYearsFromText(rawText) {
  const text = String(rawText || '');
  const years = [];
  const pushYear = (y) => {
    const yr = parseInt(y, 10);
    if (yr >= 1990 && yr <= 2100 && !years.includes(yr)) {
      years.push(yr);
    }
  };

  // Primary: "Posizione individuale a fine 2021" or "fine 2024" / "al 31/12/2024"
  const fineRegex = /(?:posizione\s+individuale\s+a\s+fine|a\s+fine|31\/12\/|al\s+fine)\s*((?:19|20)\d{2})/gi;
  let m;
  while ((m = fineRegex.exec(text)) !== null) {
    pushYear(m[1]);
  }
  if (years.length > 0) return years;

  // Fallback: inspect header lines above first data/percentage line for standalone 4-digit years
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    if (/\d+,\d+%/.test(line) || /^\s*TOTALE\b/i.test(line)) break;
    const yrMatches = line.match(/\b((?:19|20)\d{2})\b/g);
    if (yrMatches) {
      yrMatches.forEach(pushYear);
    }
  }
  return years;
}

const HEADER_LINE_RE = /^(?:\(valori\s+in\s+euro\)|posizione\s+individuale|comparto(?:\s+quota)?|quota|%|n\.|quote|valore|posizione|individuale|a\s+fine)$/i;

/**
 * Splits multi-line PDF paste into logical row strings anchored by compartment labels
 * or TOTALE rows, discarding multi-line table column headers.
 */
function preprocessStatementLines(rawText) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);

  // Locate where the header block ends: skip known header fragments / year header lines
  let startIdx = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const isPercentRow = /\d+(?:[.,]\d+)?%/.test(line);
    const isMultiNumRow = /^[A-Za-zÀ-ÿ].*\d+(?:[.,]\d+)?\s+\d+(?:[.,]\d+)?/.test(line) && !/posizione\s+individuale/i.test(line);
    const isTotalRow = /^TOTALE\b/i.test(line);
    if (isPercentRow || isMultiNumRow || isTotalRow) {
      startIdx = i;
      break;
    }
    // Also detect standalone compartment label followed soon by percentages
    if (/^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9\s\-/&().]{1,40}$/.test(line) &&
        !HEADER_LINE_RE.test(line) &&
        !/posizione\s+individuale/i.test(line) &&
        !/valori\s+in\s+euro/i.test(line) &&
        !/^comparto\b/i.test(line) &&
        !/^valore\b/i.test(line) &&
        !/^quota\b/i.test(line) &&
        !/^n\.\s*quote$/i.test(line)) {
      startIdx = i;
      break;
    }
  }

  const logicalRows = [];
  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i];
    if (HEADER_LINE_RE.test(line) || /posizione\s+individuale\s+a\s+fine/i.test(line) || /^\(valori\s+in\s+euro\)/i.test(line)) {
      continue;
    }
    const startsWithLabel = /^[A-Za-zÀ-ÿ]/.test(line);
    const isPureNumericContinuation = /^[\d.,%\s€$]+$/.test(line);
    if (isPureNumericContinuation && logicalRows.length > 0) {
      logicalRows[logicalRows.length - 1] += ' ' + line;
    } else if (startsWithLabel) {
      logicalRows.push(line);
    }
  }
  return logicalRows;
}

/**
 * Parses numeric tokens after a compartment label into blocks of
 * [quotaPct, units, unitValue, positionValue] (supporting both "100,00%" and "100,00" without %),
 * or 3-number blocks [units, unitValue, positionValue] when percentage is omitted.
 */
function parseCompartmentBlocks(tokens) {
  const blocks = [];
  let i = 0;

  while (i < tokens.length) {
    const t0 = tokens[i];
    // Case A: explicit percentage token starts a 4-field block: pct, units, unitValue, positionValue
    if (t0.includes('%')) {
      const pct = parseItalianOrDecimalNumber(t0);
      const units = parseItalianOrDecimalNumber(tokens[i + 1]);
      const unitValue = parseItalianOrDecimalNumber(tokens[i + 2]);
      const positionValue = parseItalianOrDecimalNumber(tokens[i + 3]);
      if (pct !== null && units !== null && unitValue !== null && positionValue !== null) {
        blocks.push({ quotaPct: pct, units, unitValue, positionValue });
        i += 4;
        continue;
      }
      if (pct !== null && units !== null && tokens[i + 2] === undefined) {
        blocks.push({ quotaPct: pct, units: null, unitValue: null, positionValue: units });
        i += 2;
        continue;
      }
    }

    const n0 = parseItalianOrDecimalNumber(tokens[i]);
    const n1 = parseItalianOrDecimalNumber(tokens[i + 1]);
    const n2 = parseItalianOrDecimalNumber(tokens[i + 2]);
    const n3 = parseItalianOrDecimalNumber(tokens[i + 3]);

    // Case B: 4-number block without % (quotaPct <= 100.01, units, unitValue, positionValue where units * unitValue ≈ positionValue)
    if (n0 !== null && n1 !== null && n2 !== null && n3 !== null && n0 >= 0 && n0 <= 100.01 && n1 > 0 && n2 > 0 && n3 > 0) {
      const expectedPos = n1 * n2;
      const tol = Math.max(1.0, expectedPos * 0.02);
      if (Math.abs(expectedPos - n3) <= tol) {
        blocks.push({ quotaPct: n0, units: n1, unitValue: n2, positionValue: n3 });
        i += 4;
        continue;
      }
    }

    // Case C: 3 numeric tokens without quotaPct (units, unitValue, positionValue)
    if (n0 !== null && n1 !== null && n2 !== null) {
      blocks.push({ quotaPct: 100.0, units: n0, unitValue: n1, positionValue: n2 });
      i += 3;
      continue;
    }

    i++;
  }

  return blocks;
}

/**
 * Parses TOTALE row tokens into ordered year totals (handles both "100,00% 24.993,04" and "100,00 24.993,04").
 */
function parseTotalRowValues(tokens) {
  const hasExplicitPct = tokens.some(t => String(t).includes('%'));
  if (hasExplicitPct) {
    const totals = [];
    let i = 0;
    while (i < tokens.length) {
      const tok = tokens[i];
      if (tok.includes('%')) {
        const val = parseItalianOrDecimalNumber(tokens[i + 1]);
        if (val !== null) {
          totals.push(val);
          i += 2;
          continue;
        }
      } else {
        const val = parseItalianOrDecimalNumber(tok);
        if (val !== null) totals.push(val);
      }
      i++;
    }
    return totals;
  }

  const nums = tokens.map(parseItalianOrDecimalNumber).filter(n => n !== null);
  // Check paired format: [pct1 (<= 100.01), total1, pct2 (<= 100.01), total2, ...]
  if (nums.length >= 2 && nums.length % 2 === 0) {
    let allOddArePct = true;
    for (let k = 0; k < nums.length; k += 2) {
      if (nums[k] < 0 || nums[k] > 100.01) {
        allOddArePct = false;
        break;
      }
    }
    if (allOddArePct) {
      const paired = [];
      for (let k = 1; k < nums.length; k += 2) paired.push(nums[k]);
      return paired;
    }
  }
  return nums;
}

/**
 * Assigns single-block (1-year-only) compartment rows to exact header years
 * by matching row positionValues against parsed TOTALE column sums (or fallback order).
 */
function assignSingleBlockRowsToYears(ambiguousRows, years, yearTotals, alreadyAssignedTotalsByYearIdx) {
  const k = ambiguousRows.length;
  const numYears = years.length;
  if (k === 0 || numYears === 0) return [];
  if (numYears === 1) {
    return ambiguousRows.map(() => 0);
  }

  const hasValidTotals = Array.isArray(yearTotals) && yearTotals.length === numYears;

  if (hasValidTotals && k <= 12) {
    // Remaining target per year after subtracting multi-column rows
    const targets = yearTotals.map((tot, idx) => Math.max(0, (Number(tot) || 0) - (alreadyAssignedTotalsByYearIdx[idx] || 0)));
    let bestErr = Infinity;
    let bestAssignment = null;

    const current = new Array(k).fill(0);
    const sums = new Array(numYears).fill(0);

    function search(idx) {
      if (idx === k) {
        let err = 0;
        for (let y = 0; y < numYears; y++) {
          err += Math.abs(sums[y] - targets[y]);
        }
        // Slight tie-breaker favoring chronological appearance (earlier row -> earlier year)
        let orderPenalty = 0;
        for (let a = 1; a < k; a++) {
          if (current[a] < current[a - 1]) orderPenalty += 0.0001;
        }
        const totalScore = err + orderPenalty;
        if (totalScore < bestErr) {
          bestErr = totalScore;
          bestAssignment = [...current];
        }
        return;
      }

      const val = Number(ambiguousRows[idx].block.positionValue) || 0;
      for (let y = 0; y < numYears; y++) {
        current[idx] = y;
        sums[y] += val;
        search(idx + 1);
        sums[y] -= val;
      }
    }

    search(0);
    if (bestAssignment) return bestAssignment;
  }

  // Fallback when TOTALE is missing: distribute sequentially in reading order
  return ambiguousRows.map((_, idx) => Math.min(idx, numYears - 1));
}

/**
 * Parses raw copied text from an Italian pension fund annual or initial position statement table.
 * Supports single-year or multi-year tables (with or without explicit YYYY in header via fallbackYears).
 */
function parsePensionAnnualText(rawText, options = {}) {
  const cleanText = String(rawText || '').trim();
  if (!cleanText) {
    return { success: false, error: 'Incolla i dati del prospetto del fondo pensione.', years: [], entries: [], totalsByYear: {}, warnings: [] };
  }

  const logicalRows = preprocessStatementLines(cleanText);
  let rawTotalValues = [];
  const parsedCompartments = [];

  for (const row of logicalRows) {
    // Match first numeric or percentage token to split label from numeric values
    const firstNumMatch = row.match(/\s(\d[\d.]*(?:,\d+)?%?)/);
    if (!firstNumMatch) continue;
    const labelPart = normalizeCompartmentName(row.slice(0, firstNumMatch.index));
    const numericPart = row.slice(firstNumMatch.index).trim();
    const tokens = numericPart.split(/\s+/).filter(Boolean);

    if (!labelPart) continue;
    if (/^TOTALE\b/i.test(labelPart)) {
      rawTotalValues = parseTotalRowValues(tokens);
      continue;
    }

    const blocks = parseCompartmentBlocks(tokens);
    if (blocks.length > 0) {
      parsedCompartments.push({ compartment: labelPart, blocks });
    }
  }

  if (parsedCompartments.length === 0) {
    return {
      success: false,
      error: 'Nessuna riga comparto valida trovata nel testo incollato.',
      years: [],
      entries: [],
      totalsByYear: {},
      warnings: []
    };
  }

  const maxBlocks = Math.max(...parsedCompartments.map(c => c.blocks.length), rawTotalValues.length, 1);

  let years = extractYearsFromText(cleanText);
  if (years.length === 0 && options && options.fallbackYears) {
    const rawFb = Array.isArray(options.fallbackYears)
      ? options.fallbackYears
      : String(options.fallbackYears).split(/[\s,;]+/).filter(Boolean);
    const parsedFb = rawFb
      .map(y => parseInt(y, 10))
      .filter(y => Number.isInteger(y) && y >= 1990 && y <= 2100);
    if (parsedFb.length > 0) {
      years = parsedFb.slice(0, maxBlocks);
    }
  }

  if (years.length === 0) {
    return {
      success: false,
      needsYears: true,
      detectedColumnsCount: maxBlocks,
      error: `Tabella riconosciuta (${maxBlocks} ${maxBlocks === 1 ? 'colonna' : 'colonne'}), ma gli anni mancano dall'intestazione: specifica ${maxBlocks === 1 ? "l'anno" : 'gli anni'} di riferimento (es. ${maxBlocks === 2 ? '2019, 2020' : '2020'}).`,
      years: [],
      entries: [],
      totalsByYear: {},
      warnings: []
    };
  }

  const entries = [];
  const warnings = [];
  const alreadyAssignedTotalsByYearIdx = new Array(years.length).fill(0);
  const ambiguousRows = [];

  for (const comp of parsedCompartments) {
    if (comp.blocks.length >= years.length) {
      for (let yIdx = 0; yIdx < years.length; yIdx++) {
        const b = comp.blocks[yIdx];
        alreadyAssignedTotalsByYearIdx[yIdx] += Number(b.positionValue) || 0;
        entries.push({
          year: years[yIdx],
          compartment: comp.compartment,
          quotaPct: b.quotaPct,
          units: b.units,
          unitValue: b.unitValue,
          positionValue: b.positionValue
        });
      }
    } else if (comp.blocks.length === 1) {
      ambiguousRows.push({ compartment: comp.compartment, block: comp.blocks[0] });
    } else {
      // Partial blocks (>1 but < years.length): map sequentially from end or start
      for (let bIdx = 0; bIdx < comp.blocks.length; bIdx++) {
        const yIdx = Math.min(bIdx, years.length - 1);
        const b = comp.blocks[bIdx];
        alreadyAssignedTotalsByYearIdx[yIdx] += Number(b.positionValue) || 0;
        entries.push({
          year: years[yIdx],
          compartment: comp.compartment,
          quotaPct: b.quotaPct,
          units: b.units,
          unitValue: b.unitValue,
          positionValue: b.positionValue
        });
      }
    }
  }

  if (ambiguousRows.length > 0) {
    const assignments = assignSingleBlockRowsToYears(ambiguousRows, years, rawTotalValues, alreadyAssignedTotalsByYearIdx);
    ambiguousRows.forEach((item, idx) => {
      const yIdx = assignments[idx] ?? 0;
      const b = item.block;
      entries.push({
        year: years[yIdx],
        compartment: item.compartment,
        quotaPct: b.quotaPct,
        units: b.units,
        unitValue: b.unitValue,
        positionValue: b.positionValue
      });
    });
  }

  entries.sort((a, b) => (a.year - b.year) || a.compartment.localeCompare(b.compartment));

  const totalsByYear = {};
  if (rawTotalValues.length === years.length) {
    years.forEach((y, idx) => {
      totalsByYear[y] = Number(rawTotalValues[idx].toFixed(2));
    });
  } else {
    for (const e of entries) {
      totalsByYear[e.year] = Number(((totalsByYear[e.year] || 0) + (Number(e.positionValue) || 0)).toFixed(2));
    }
  }

  // Cross-check parsed compartment sums vs TOTALE row
  for (const y of years) {
    const sumEntries = entries
      .filter(e => e.year === y)
      .reduce((s, e) => s + (Number(e.positionValue) || 0), 0);
    if (totalsByYear[y] !== undefined && Math.abs(sumEntries - totalsByYear[y]) > 1.0) {
      warnings.push(`Anno ${y}: somma comparti (€ ${sumEntries.toFixed(2)}) diversa dal TOTALE (€ ${totalsByYear[y].toFixed(2)}).`);
    }
  }

  return {
    success: true,
    years,
    entries,
    totalsByYear,
    warnings
  };
}

function getPensionAnnualSnapshots(dbInstance, portfolioId) {
  return dbInstance.prepare(`
    SELECT id, portfolio_id as portfolioId, year, compartment, ticker,
           quota_pct as quotaPct, units, unit_value as unitValue,
           position_value as positionValue, updated_at as updatedAt
    FROM pension_annual_snapshots
    WHERE portfolio_id = ?
    ORDER BY year ASC, compartment ASC
  `).all(portfolioId);
}

function getPensionOperations(dbInstance, portfolioId) {
  return dbInstance.prepare(`
    SELECT id, portfolio_id as portfolioId, op_type as opType, op_date as opDate,
           val_date as valDate, year, compartment, ticker,
           contr_lav as contrLav, contr_dat_lav as contrDatLav, tfr, altro,
           uscite, spese, invested_amount as investedAmount,
           unit_value as unitValue, units, action_type as actionType, created_at as createdAt
    FROM pension_operations
    WHERE portfolio_id = ?
    ORDER BY val_date ASC, op_date ASC, id ASC
  `).all(portfolioId);
}

function getPensionInitialPositions(dbInstance, portfolioId) {
  return dbInstance.prepare(`
    SELECT id, portfolio_id as portfolioId, position_date as positionDate,
           compartment, ticker, units, unit_value as unitValue,
           position_value as positionValue, cost_basis as costBasis, updated_at as updatedAt
    FROM pension_initial_positions
    WHERE portfolio_id = ?
    ORDER BY position_date ASC, compartment ASC
  `).all(portfolioId);
}

function normalizeItalianDateToIso(rawDate) {
  const s = String(rawDate || '').trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!m) return null;
  const dd = m[1].padStart(2, '0');
  const mm = m[2].padStart(2, '0');
  let yy = parseInt(m[3], 10);
  if (m[3].length === 2) {
    yy = yy <= 70 ? 2000 + yy : 1900 + yy;
  }
  const monthNum = parseInt(mm, 10);
  const dayNum = parseInt(dd, 10);
  if (monthNum < 1 || monthNum > 12 || dayNum < 1 || dayNum > 31) return null;
  return `${yy}-${mm}-${dd}`;
}

function resolveValuationDateIso(rawValDate, opDateIso) {
  const clean = String(rawValDate || '').trim();
  if (!clean) return opDateIso;
  const fullIso = normalizeItalianDateToIso(clean);
  if (fullIso) return fullIso;

  const shortMatch = clean.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (!shortMatch || !opDateIso) return opDateIso;

  const opParts = opDateIso.split('-').map(Number);
  const opYear = opParts[0];
  const opMonth = opParts[1];
  const valDay = parseInt(shortMatch[1], 10);
  const valMonth = parseInt(shortMatch[2], 10);
  if (valMonth < 1 || valMonth > 12 || valDay < 1 || valDay > 31) return opDateIso;

  // Handle Dec operation valuing in early Jan of next year
  const valYear = (opMonth === 12 && valMonth <= 2) ? (opYear + 1) : opYear;
  return `${valYear}-${String(valMonth).padStart(2, '0')}-${String(valDay).padStart(2, '0')}`;
}

function classifyOperationAction(opType, uscite, investedAmount, units = 0) {
  const cleanType = String(opType || '').trim().toUpperCase();
  if (Number(uscite) !== 0 || Number(investedAmount) < 0 || Number(units) < 0) return 'SELL';
  if (['SU', 'SO', 'SWU', 'SWO', 'LIQ', 'ANT', 'USC'].includes(cleanType)) return 'SELL';
  return 'BUY';
}

/**
 * Parses detailed monthly/quarterly pension fund operations table (Tipo Ope, Data Ope, Comparto,
 * Entrate [Contr. lav, Contr. dat. lav, TFR, Altro], Uscite, Spese, Ammontare investito/disinvestito,
 * Data val. quota, Val. quota, N. quota).
 */
function parsePensionOperationsText(rawText) {
  const cleanText = String(rawText || '').trim();
  if (!cleanText) {
    return { success: false, error: 'Incolla la tabella dei movimenti dettagliati del fondo pensione.', operations: [], totalsByCompartment: {}, warnings: [] };
  }

  const rawLines = cleanText
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);

  // Merge wrapped lines (e.g. when PDF copy wraps numbers after an operation or TOTALE line)
  const logicalRows = [];
  const opStartRe = /^[A-Z0-9+/_-]{1,12}\s+(?:\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2})\b/i;
  const totalStartRe = /^TOTALE\b/i;
  for (const line of rawLines) {
    if (opStartRe.test(line) || totalStartRe.test(line)) {
      logicalRows.push(line);
    } else if (logicalRows.length > 0 && /^[\d.,/\-\s€$]+$/.test(line)) {
      logicalRows[logicalRows.length - 1] += ' ' + line;
    }
  }

  const operations = [];
  const totalsByCompartment = {};
  const warnings = [];

  for (const row of logicalRows) {
    if (totalStartRe.test(row)) {
      const rest = row.replace(/^TOTALE\s*/i, '').trim();
      const firstNum = rest.search(/(?:^|\s)-?\d[\d.]*(?:,\d+)?(?:\s|$)/);
      const compName = firstNum > 0 ? normalizeCompartmentName(rest.slice(0, firstNum)) : 'TOTALE';
      const numTokens = (firstNum >= 0 ? rest.slice(firstNum) : rest).trim().split(/\s+/).map(parseItalianOrDecimalNumber).filter(n => n !== null);
      if (numTokens.length >= 2) {
        // Grand TOTALE row across compartments has 7 columns (ends with Ammon. investito/disinvestito, no N. quota)
        const isGrandTotalNoUnits = (compName || 'TOTALE') === 'TOTALE' && numTokens.length === 7;
        totalsByCompartment[compName || 'TOTALE'] = {
          rawNumbers: numTokens,
          units: isGrandTotalNoUnits ? null : numTokens[numTokens.length - 1],
          investedAmount: isGrandTotalNoUnits ? numTokens[numTokens.length - 1] : numTokens[numTokens.length - 2]
        };
      }
      continue;
    }

    const opMatch = row.match(/^([A-Z0-9+/_-]{1,12})\s+(\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2})\s+(.+)$/i);
    if (!opMatch) continue;

    const opType = opMatch[1].toUpperCase().trim();
    const opDateIso = normalizeItalianDateToIso(opMatch[2]);
    if (!opDateIso) continue;

    const rest = opMatch[3].trim();
    // Compartment label ends at the first numeric/date token
    const splitMatch = rest.match(/\s+(-?\d[\d.,/]*)$|\s+(-?\d[\d.]*(?:,\d+)?)\s+/);
    if (!splitMatch) continue;

    const compartment = normalizeCompartmentName(rest.slice(0, splitMatch.index));
    const tokens = rest.slice(splitMatch.index).trim().split(/\s+/).filter(Boolean);
    if (!compartment || tokens.length < 3) continue;

    // Anchor on Data val. quota (DD/MM or DD/MM/YY) right before Val. quota and N. quota
    const dateTokenRe = /^\d{1,2}\/\d{1,2}(?:\/\d{2,4})?$/;
    let valDateIdx = -1;
    for (let i = tokens.length - 1; i >= 0; i--) {
      if (dateTokenRe.test(tokens[i])) {
        valDateIdx = i;
        break;
      }
    }

    let valDateIso = opDateIso;
    let unitValue = null;
    let units = null;
    let preNumbers = [];

    if (valDateIdx !== -1 && tokens[valDateIdx + 1] !== undefined && tokens[valDateIdx + 2] !== undefined) {
      valDateIso = resolveValuationDateIso(tokens[valDateIdx], opDateIso);
      unitValue = parseItalianOrDecimalNumber(tokens[valDateIdx + 1]);
      units = parseItalianOrDecimalNumber(tokens[valDateIdx + 2]);
      preNumbers = tokens.slice(0, valDateIdx).map(parseItalianOrDecimalNumber).filter(n => n !== null);
    } else {
      const nums = tokens.map(parseItalianOrDecimalNumber).filter(n => n !== null);
      if (nums.length >= 3) {
        units = nums[nums.length - 1];
        unitValue = nums[nums.length - 2];
        preNumbers = nums.slice(0, nums.length - 2);
      }
    }

    if (unitValue === null || units === null || unitValue <= 0 || units === 0) {
      continue;
    }

    const len = preNumbers.length;
    const investedAmount = len >= 1 ? preNumbers[len - 1] : Number((units * unitValue).toFixed(2));
    const spese = len >= 2 ? preNumbers[len - 2] : 0;
    const uscite = len >= 3 ? preNumbers[len - 3] : 0;
    const prefix = len >= 3 ? preNumbers.slice(0, len - 3) : [];
    const contrLav = prefix[0] ?? 0;
    const contrDatLav = prefix[1] ?? 0;
    const tfr = prefix[2] ?? 0;
    const altro = prefix[3] ?? 0;

    const year = parseInt(valDateIso.slice(0, 4), 10) || parseInt(opDateIso.slice(0, 4), 10);
    const actionType = classifyOperationAction(opType, uscite, investedAmount, units);

    operations.push({
      opType,
      opDate: opDateIso,
      valDate: valDateIso,
      year,
      compartment,
      contrLav: Number(contrLav.toFixed(2)),
      contrDatLav: Number(contrDatLav.toFixed(2)),
      tfr: Number(tfr.toFixed(2)),
      altro: Number(altro.toFixed(2)),
      uscite: Number(Math.abs(uscite).toFixed(2)),
      spese: Number(spese.toFixed(2)),
      investedAmount: Number(Math.abs(investedAmount).toFixed(2)),
      unitValue: Number(unitValue.toFixed(6)),
      units: Number(Math.abs(units).toFixed(6)),
      actionType
    });
  }

  if (operations.length === 0) {
    return {
      success: false,
      error: 'Nessuna riga operativa valida trovata (formato atteso es: "CT 17/01/22 YELLOW ... 173,94 31/01 24,278 7,165").',
      operations: [],
      totalsByCompartment: {},
      warnings: []
    };
  }

  // Verify against any TOTALE rows parsed (using signed inflows/outflows)
  for (const [comp, tot] of Object.entries(totalsByCompartment)) {
    const matching = comp === 'TOTALE' ? operations : operations.filter(o => o.compartment === comp);
    if (matching.length > 0) {
      const sumInv = matching.reduce((s, o) => s + (o.actionType === 'SELL' ? -o.investedAmount : o.investedAmount), 0);
      const sumUnits = matching.reduce((s, o) => s + (o.actionType === 'SELL' ? -o.units : o.units), 0);
      if (tot.investedAmount !== null && tot.investedAmount !== undefined && Math.abs(sumInv - tot.investedAmount) > 0.5) {
        warnings.push(`${comp}: somma investito (€ ${sumInv.toFixed(2)}) diversa da TOTALE (€ ${tot.investedAmount.toFixed(2)}).`);
      }
      if (tot.units !== null && tot.units !== undefined && Math.abs(sumUnits - tot.units) > 0.05) {
        warnings.push(`${comp}: somma quote (${sumUnits.toFixed(3)}) diversa da TOTALE (${tot.units.toFixed(3)}).`);
      }
    }
  }

  const years = [...new Set(operations.map(o => o.year))].sort((a, b) => a - b);
  return {
    success: true,
    years,
    operations,
    totalsByCompartment,
    warnings
  };
}

/** Known Italian pension fund compartment renames (newName -> legacyNames). */
const PENSION_COMPARTMENT_RENAMES = {
  DINAMICO: ['YELLOW', 'GIALLO'],
  PRUDENTE: ['GREEN', 'VERDE'],
  GARANTITO: ['WHITE', 'BIANCO']
};

/**
 * Rebuilds FONDO_PENSIONE assets, historical asset_quotes, and deterministic
 * [FP_ANNUAL_YYYY] / [FP_OP_YYYY] transactions from both pension_annual_snapshots
 * and detailed pension_operations without double-counting years with detailed rows.
 */
function syncPensionAnnualTransactions(dbInstance, portfolioId) {
  const portfolio = dbInstance.prepare('SELECT * FROM portfolios WHERE id = ?').get(portfolioId);
  if (!portfolio) throw new Error('Portafoglio non trovato.');
  const currency = (portfolio.currency || 'EUR').toUpperCase();

  const initialPositions = getPensionInitialPositions(dbInstance, portfolioId);
  const snapshots = getPensionAnnualSnapshots(dbInstance, portfolioId);
  const operations = getPensionOperations(dbInstance, portfolioId);

  // Preserve non-pension-sync user transactions, calculate baseline cash prior to synced entries
  const existingTxs = dbInstance.prepare(`
    SELECT * FROM transactions
    WHERE portfolioId = ?
      AND (notes IS NULL OR (notes NOT LIKE '[FP_INIT_%' AND notes NOT LIKE '[FP_ANNUAL_%' AND notes NOT LIKE '[FP_OP_%'))
    ORDER BY date ASC, id ASC
  `).all(portfolioId);

  const hasInitialDepositTx = existingTxs.some(t => t.type === 'DEPOSIT' && t.notes === 'Deposito iniziale');
  let baselineCash = hasInitialDepositTx ? 0.0 : (Number(portfolio.initialCash) || 0.0);
  const manualUnitsByTicker = {};

  for (const tx of existingTxs) {
    const qty = Number(tx.quantity) || 0;
    const prc = Number(tx.price) || 0;
    const comm = Number(tx.commission) || 0;
    const tax = Number(tx.tax) || 0;
    const fx = Number(tx.exchangeRate) > 0 ? Number(tx.exchangeRate) : 1.0;
    const amt = Number(tx.amount) || 0;
    const tkr = tx.assetTicker ? tx.assetTicker.toUpperCase().trim() : null;

    if (tx.type === 'DEPOSIT') baselineCash += amt;
    else if (tx.type === 'WITHDRAWAL') baselineCash -= amt;
    else if (tx.type === 'TRANSFER') baselineCash += amt;
    else if (tx.type === 'DIVIDEND' || tx.type === 'INTEREST') baselineCash += (amt > 0 ? amt : ((qty * prc - comm) / fx - tax));
    else if (tx.type === 'BUY') {
      baselineCash -= ((amt > 0 ? amt : qty * prc / fx) + comm + tax);
      if (tkr) manualUnitsByTicker[tkr] = (manualUnitsByTicker[tkr] || 0) + qty;
    } else if (tx.type === 'SELL') {
      baselineCash += ((amt > 0 ? amt : qty * prc / fx) - comm - tax);
      if (tkr) manualUnitsByTicker[tkr] = Math.max(0, (manualUnitsByTicker[tkr] || 0) - qty);
    }
  }

  dbInstance.transaction(() => {
    // 1. Remove previously synthesized pension transactions
    dbInstance.prepare(`
      DELETE FROM transactions
      WHERE portfolioId = ? AND (notes LIKE '[FP_INIT_%' OR notes LIKE '[FP_ANNUAL_%' OR notes LIKE '[FP_OP_%')
    `).run(portfolioId);

    if (initialPositions.length === 0 && snapshots.length === 0 && operations.length === 0) return;

    // 2. Determine chronologically latest valuation date & unitValue per ticker across all three sources
    const latestByTicker = {};
    const considerQuote = (ticker, compartment, qDate, unitValue) => {
      const uv = Number(unitValue) || 0;
      if (!ticker || !qDate || uv <= 0) return;
      const prev = latestByTicker[ticker];
      if (!prev || qDate >= prev.quoteDate) {
        latestByTicker[ticker] = { ticker, compartment, quoteDate: qDate, unitValue: uv };
      }
    };

    for (const init of initialPositions) {
      considerQuote(init.ticker, init.compartment, init.positionDate, init.unitValue);
    }
    for (const s of snapshots) {
      considerQuote(s.ticker, s.compartment, `${s.year}-12-31`, s.unitValue);
    }
    for (const o of operations) {
      considerQuote(o.ticker, o.compartment, o.valDate || o.opDate, o.unitValue);
    }

    const upsertAssetStmt = dbInstance.prepare(`
      INSERT INTO assets (
        ticker, name, type, exchange, currency, currentPrice, previousClose,
        quoteDate, dataSource, riskCategory, updatedAt
      ) VALUES (?, ?, 'FONDO_PENSIONE', 'MANUAL', ?, ?, ?, ?, 'MANUAL', 'LOW', datetime('now'))
      ON CONFLICT(ticker) DO UPDATE SET
        name = excluded.name,
        type = 'FONDO_PENSIONE',
        currency = excluded.currency,
        currentPrice = excluded.currentPrice,
        previousClose = COALESCE(assets.currentPrice, excluded.previousClose),
        quoteDate = excluded.quoteDate,
        dataSource = 'MANUAL',
        riskCategory = 'LOW',
        updatedAt = datetime('now')
    `);

    const upsertQuoteStmt = dbInstance.prepare(`
      INSERT INTO asset_quotes (ticker, date, close, volume, source, updatedAt)
      VALUES (?, ?, ?, 0, 'MANUAL', datetime('now'))
      ON CONFLICT(ticker, date) DO UPDATE SET
        close = excluded.close,
        source = 'MANUAL',
        updatedAt = datetime('now')
    `);

    for (const [ticker, latest] of Object.entries(latestByTicker)) {
      const assetName = `${portfolio.name} - ${latest.compartment}`;
      upsertAssetStmt.run(
        ticker,
        assetName,
        currency,
        latest.unitValue,
        latest.unitValue,
        latest.quoteDate
      );
    }

    for (const init of initialPositions) {
      const uv = Number(init.unitValue) || 0;
      if (uv > 0 && init.positionDate) upsertQuoteStmt.run(init.ticker, init.positionDate, uv);
    }
    for (const s of snapshots) {
      const uv = Number(s.unitValue) || 0;
      if (uv > 0) upsertQuoteStmt.run(s.ticker, `${s.year}-12-31`, uv);
    }
    for (const o of operations) {
      const uv = Number(o.unitValue) || 0;
      const qDate = o.valDate || o.opDate;
      if (uv > 0 && qDate) upsertQuoteStmt.run(o.ticker, qDate, uv);
    }

    const insertTxStmt = dbInstance.prepare(`
      INSERT INTO transactions (
        portfolioId, type, assetTicker, date, quantity, price,
        commission, tax, exchangeRate, amount, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0.0, 1.0, ?, ?)
    `);

    const currentUnitsByTicker = { ...manualUnitsByTicker };
    const lastUnitValueByTicker = {};
    const compartmentByTicker = {};
    for (const init of initialPositions) compartmentByTicker[init.ticker] = init.compartment;
    for (const s of snapshots) compartmentByTicker[s.ticker] = s.compartment;
    for (const o of operations) compartmentByTicker[o.ticker] = o.compartment;
    let simCash = baselineCash;

    const bridgeCompartmentRename = (oldTicker, oldComp, newTicker, newComp, bridgeDate, yrLabel, explicitPrice = 0) => {
      const curOld = Number(currentUnitsByTicker[oldTicker] || 0);
      if (curOld <= 1e-6 || oldTicker === newTicker) return false;
      const uv = explicitPrice > 0
        ? Number(explicitPrice)
        : (Number(lastUnitValueByTicker[oldTicker]) || Number(lastUnitValueByTicker[newTicker]) || 0);
      if (uv <= 0) return false;
      const qty = Number(curOld.toFixed(6));
      const amount = Number((qty * uv).toFixed(2));
      const cleanNote = `[FP_OP_${yrLabel}] Cambio nome/comparto ${oldComp} -> ${newComp}`;
      insertTxStmt.run(
        portfolioId,
        'SELL',
        oldTicker,
        bridgeDate,
        qty,
        Number(uv.toFixed(6)),
        0,
        amount,
        cleanNote
      );
      simCash += amount;
      currentUnitsByTicker[oldTicker] = 0;

      insertTxStmt.run(
        portfolioId,
        'BUY',
        newTicker,
        bridgeDate,
        qty,
        Number(uv.toFixed(6)),
        0,
        amount,
        cleanNote
      );
      simCash -= amount;
      currentUnitsByTicker[newTicker] = Number(((currentUnitsByTicker[newTicker] || 0) + qty).toFixed(6));
      lastUnitValueByTicker[newTicker] = Number(uv.toFixed(6));
      return true;
    };

    const isTickerDormantFrom = (tkr, minYear, minDate = null) => {
      const hasOps = operations.some(o => o.ticker === tkr && (minDate ? (o.valDate || o.opDate || '') >= minDate : o.year >= minYear));
      const hasSnaps = snapshots.some(s => s.ticker === tkr && s.year >= minYear);
      return !hasOps && !hasSnaps;
    };

    // 2b. Apply initial cumulative positions (for all prior periods without detailed breakdown)
    for (const init of initialPositions) {
      const qty = Number(init.units) || 0;
      const uv = Number(init.unitValue) || 0;
      const posVal = (Number(init.positionValue) || 0) > 0
        ? Number(init.positionValue)
        : Number((qty * uv).toFixed(2));
      if (qty <= 0 || uv <= 0) continue;

      const costTotal = (init.costBasis !== null && init.costBasis !== undefined && isFinite(Number(init.costBasis)) && Number(init.costBasis) > 0)
        ? Number(Number(init.costBasis).toFixed(2))
        : Number(posVal.toFixed(2));

      const depositShortfall = Math.max(0, Number((costTotal - simCash).toFixed(2)));
      if (depositShortfall > 0.009) {
        insertTxStmt.run(
          portfolioId,
          'DEPOSIT',
          null,
          init.positionDate,
          0,
          0,
          0,
          depositShortfall,
          `[FP_INIT_${init.positionDate}] Capitale iniziale ${init.compartment}`
        );
        simCash += depositShortfall;
      }

      insertTxStmt.run(
        portfolioId,
        'BUY',
        init.ticker,
        init.positionDate,
        Number(qty.toFixed(6)),
        Number(uv.toFixed(6)),
        0,
        costTotal,
        `[FP_INIT_${init.positionDate}] Posizione iniziale cumulata ${init.compartment}`
      );
      simCash -= costTotal;
      currentUnitsByTicker[init.ticker] = (currentUnitsByTicker[init.ticker] || 0) + qty;
      lastUnitValueByTicker[init.ticker] = uv;
    }

    // 3. Reconstruct chronological transactions year by year
    const maxInitDateByTicker = {};
    let globalMaxInitDate = '';
    for (const init of initialPositions) {
      if (init.positionDate) {
        if (!maxInitDateByTicker[init.ticker] || init.positionDate > maxInitDateByTicker[init.ticker]) {
          maxInitDateByTicker[init.ticker] = init.positionDate;
        }
        if (init.positionDate > globalMaxInitDate) globalMaxInitDate = init.positionDate;
      }
    }

    const byAnnualYear = new Map();
    for (const s of snapshots) {
      const snapCutoff = maxInitDateByTicker[s.ticker] || globalMaxInitDate;
      if (snapCutoff && `${s.year}-12-31` <= snapCutoff) continue;
      if (!byAnnualYear.has(s.year)) byAnnualYear.set(s.year, []);
      byAnnualYear.get(s.year).push(s);
    }

    const byOpsYear = new Map();
    for (const o of operations) {
      const opCutoff = maxInitDateByTicker[o.ticker] || globalMaxInitDate;
      const opDt = o.valDate || o.opDate || '';
      if (opCutoff && opDt && opDt <= opCutoff) continue;
      if (!byOpsYear.has(o.year)) byOpsYear.set(o.year, []);
      byOpsYear.get(o.year).push(o);
    }

    const allYears = [...new Set([
      ...byAnnualYear.keys(),
      ...byOpsYear.keys()
    ])].sort((a, b) => a - b);

    for (const yr of allYears) {
      const opsForYear = byOpsYear.get(yr);

      if (opsForYear && opsForYear.length > 0) {
        // Sort by valuation date ascending, and execute SELL before BUY on the same date (e.g. SO -> SIA+ switch)
        const orderedOps = [...opsForYear].sort((a, b) => {
          const da = a.valDate || a.opDate || '';
          const db = b.valDate || b.opDate || '';
          if (da !== db) return da.localeCompare(db);
          const sa = a.actionType === 'SELL' ? 0 : 1;
          const sb = b.actionType === 'SELL' ? 0 : 1;
          if (sa !== sb) return sa - sb;
          return (a.id || 0) - (b.id || 0);
        });

        // Bridge known renamed compartments entering this year (e.g. Telemaco YELLOW -> DINAMICO)
        const seenYearTickers = new Set();
        for (const op of orderedOps) {
          if (seenYearTickers.has(op.ticker)) continue;
          seenYearTickers.add(op.ticker);
          const curNewQty = Number(currentUnitsByTicker[op.ticker] || 0);
          if (curNewQty <= 0.05) {
            const legacyNames = PENSION_COMPARTMENT_RENAMES[op.compartment] || [];
            for (const oldComp of legacyNames) {
              const oldTicker = buildPensionCompartmentTicker(portfolioId, oldComp);
              const curOldQty = Number(currentUnitsByTicker[oldTicker] || 0);
              if (curOldQty > 0.05 && isTickerDormantFrom(oldTicker, yr)) {
                bridgeCompartmentRename(
                  oldTicker,
                  oldComp,
                  op.ticker,
                  op.compartment,
                  `${yr - 1}-12-31`,
                  yr,
                  Number(lastUnitValueByTicker[oldTicker]) || Number(op.unitValue) || 0
                );
              }
            }
          }
        }

        // Year has detailed monthly/periodic operations -> replay exact operations on valuation dates
        for (const op of orderedOps) {
          const txDate = op.valDate || op.opDate;
          const uv = Number(op.unitValue) || 0;
          const qty = Number(op.units) || 0;
          const spese = Number(op.spese) || 0;
          const inv = Number(op.investedAmount) || 0;
          if (uv > 0) lastUnitValueByTicker[op.ticker] = uv;

          if (op.actionType === 'SELL') {
            let curQty = Number(currentUnitsByTicker[op.ticker] || 0);
            // If SELL needs more units than currently held in op.ticker, check for an un-bridged dormant predecessor compartment matching the deficit
            if (qty - curQty > 0.05) {
              const deficit = qty - curQty;
              for (const predTicker of Object.keys(currentUnitsByTicker)) {
                if (predTicker === op.ticker) continue;
                const predQty = Number(currentUnitsByTicker[predTicker] || 0);
                if (predQty <= 0.05) continue;
                if (!isTickerDormantFrom(predTicker, yr, txDate)) continue;
                if (Math.abs(predQty - deficit) <= Math.max(0.5, deficit * 0.005)) {
                  const predComp = compartmentByTicker[predTicker] || predTicker.replace(/^FP_\d+_/, '');
                  bridgeCompartmentRename(
                    predTicker,
                    predComp,
                    op.ticker,
                    op.compartment,
                    txDate,
                    yr,
                    Number(lastUnitValueByTicker[predTicker]) || uv
                  );
                  curQty = Number(currentUnitsByTicker[op.ticker] || 0);
                  break;
                }
              }
            }

            // Clamp tiny statement rounding residual dust (<= 0.05 units) when exiting a compartment completely
            let sellQty = qty;
            if (curQty > 0 && Math.abs(curQty - qty) <= 0.05) {
              sellQty = Number(curQty.toFixed(6));
            } else if (curQty > 0 && qty > curQty + 0.05) {
              sellQty = Number(curQty.toFixed(6));
            }
            const grossProceeds = inv > 0 ? inv : Number((sellQty * uv).toFixed(2));
            const outCommission = Math.max(0, spese);
            const netProceeds = Math.max(0, Number((grossProceeds - outCommission).toFixed(2)));
            insertTxStmt.run(
              portfolioId,
              'SELL',
              op.ticker,
              txDate,
              Number(sellQty.toFixed(6)),
              Number(uv.toFixed(6)),
              outCommission,
              netProceeds,
              `[FP_OP_${yr}] ${op.opType} ${op.compartment} (Ope ${op.opDate})`
            );
            simCash += netProceeds;
            currentUnitsByTicker[op.ticker] = Math.max(0, Number((curQty - sellQty).toFixed(6)));
          } else {
            const contrLav = Number(op.contrLav) || 0;
            const contrDatLav = Number(op.contrDatLav) || 0;
            const tfr = Number(op.tfr) || 0;
            const altro = Number(op.altro) || 0;
            const grossInflow = contrLav + contrDatLav + tfr + altro;
            const investedGross = inv > 0 ? inv : Number((qty * uv).toFixed(2));
            const posCommission = Math.max(0, spese);
            const totalBuyCost = Number((investedGross + posCommission).toFixed(2));

            // Negative spese (e.g. RSDA administrative surplus distribution) rebates/credits units without user cash deposit
            const isFeeRebateCredit = spese < 0 && grossInflow === 0;
            const isSwitchInOp = /^(?:SIA\+?|SI|SWI|SC|SWITCH)/i.test(String(op.opType || '').trim())
              || (altro > 0 && contrLav === 0 && contrDatLav === 0 && tfr === 0 && simCash >= Math.max(1, totalBuyCost - 1.0));

            if (isFeeRebateCredit) {
              const creditAmt = totalBuyCost;
              insertTxStmt.run(
                portfolioId,
                'INTEREST',
                op.ticker,
                txDate,
                0,
                0,
                0,
                creditAmt,
                `[FP_OP_${yr}] Avanzo/Rimborso ${op.opType} ${op.compartment} (Ope ${op.opDate})`
              );
              simCash += creditAmt;
            } else if (grossInflow > 0 && !isSwitchInOp) {
              if (spese < 0) {
                const rebateAmt = Number(Math.abs(spese).toFixed(2));
                const depositAmt = Math.max(0, Number((totalBuyCost - rebateAmt).toFixed(2)));
                if (depositAmt > 0) {
                  insertTxStmt.run(
                    portfolioId,
                    'DEPOSIT',
                    null,
                    txDate,
                    0,
                    0,
                    0,
                    depositAmt,
                    `[FP_OP_${yr}] Vers. ${op.opType} ${op.compartment}`
                  );
                  simCash += depositAmt;
                }
                if (rebateAmt > 0) {
                  insertTxStmt.run(
                    portfolioId,
                    'INTEREST',
                    op.ticker,
                    txDate,
                    0,
                    0,
                    0,
                    rebateAmt,
                    `[FP_OP_${yr}] Rimborso spese ${op.opType} ${op.compartment}`
                  );
                  simCash += rebateAmt;
                }
              } else {
                const depositAmt = totalBuyCost;
                const breakdownParts = [];
                if (contrLav > 0) breakdownParts.push(`Lav ${contrLav}`);
                if (contrDatLav > 0) breakdownParts.push(`Dat ${contrDatLav}`);
                if (tfr > 0) breakdownParts.push(`TFR ${tfr}`);
                if (altro > 0) breakdownParts.push(`Altro ${altro}`);
                insertTxStmt.run(
                  portfolioId,
                  'DEPOSIT',
                  null,
                  txDate,
                  0,
                  0,
                  0,
                  depositAmt,
                  `[FP_OP_${yr}] Vers. ${op.opType} ${op.compartment}${breakdownParts.length ? ' (' + breakdownParts.join(', ') + ')' : ''}`
                );
                simCash += depositAmt;
              }
            } else if (simCash < totalBuyCost - 0.009) {
              const shortfall = Number((totalBuyCost - simCash).toFixed(2));
              insertTxStmt.run(
                portfolioId,
                'DEPOSIT',
                null,
                txDate,
                0,
                0,
                0,
                shortfall,
                `[FP_OP_${yr}] Vers. ${op.opType} ${op.compartment}`
              );
              simCash += shortfall;
            }

            insertTxStmt.run(
              portfolioId,
              'BUY',
              op.ticker,
              txDate,
              Number(qty.toFixed(6)),
              Number(uv.toFixed(6)),
              posCommission,
              totalBuyCost,
              `[FP_OP_${yr}] ${op.opType} ${op.compartment} (Ope ${op.opDate})`
            );
            simCash -= totalBuyCost;
            currentUnitsByTicker[op.ticker] = (currentUnitsByTicker[op.ticker] || 0) + qty;
          }
        }

        // If this year ALSO has a year-end annual snapshot showing a renamed/switched compartment mismatch
        // (e.g. YELLOW ops during the year, DINAMICO in the year-end snapshot), allow year-end reconciliation.
        const yearSnapsAfterOps = byAnnualYear.get(yr) || [];
        const snapTickerSet = new Set(yearSnapsAfterOps.map(r => r.ticker));
        const hasVanishedHeldTicker = yearSnapsAfterOps.length > 0 && Object.entries(currentUnitsByTicker).some(
          ([tkr, q]) => Number(q || 0) > 0.05 && !snapTickerSet.has(tkr)
        );
        const hasAddedSnapTicker = yearSnapsAfterOps.some(
          r => (Number(r.units) || 0) - Number(currentUnitsByTicker[r.ticker] || 0) > 0.05
        );
        if (!hasVanishedHeldTicker || !hasAddedSnapTicker) {
          continue;
        }
      }

      // Annual summary snapshot reconciliation (used for years without detailed ops, or year-end compartment switch/rename)
      const txDate = `${yr}-12-31`;
      const yearRows = byAnnualYear.get(yr) || [];
      if (yearRows.length === 0) continue;
      const targetByTicker = new Map();

      for (const r of yearRows) {
        targetByTicker.set(r.ticker, {
          ticker: r.ticker,
          compartment: r.compartment,
          units: Number(r.units) || 0,
          unitValue: Number(r.unitValue) || 0,
          positionValue: Number(r.positionValue) || 0
        });
        if (r.unitValue > 0) lastUnitValueByTicker[r.ticker] = Number(r.unitValue);
      }

      const allTrackedTickers = new Set([
        ...Object.keys(currentUnitsByTicker),
        ...targetByTicker.keys()
      ]);

      const sells = [];
      const buys = [];

      for (const tkr of allTrackedTickers) {
        const curQty = Number(currentUnitsByTicker[tkr] || 0);
        const target = targetByTicker.get(tkr);
        const tgtQty = target ? target.units : 0;
        const delta = tgtQty - curQty;

        if (delta < -1e-6) {
          const sellQty = Math.abs(delta);
          let sellPrice = (target && target.unitValue > 0)
            ? target.unitValue
            : (lastUnitValueByTicker[tkr] || 0);
          // If a vanished compartment was renamed/converted 1:1 into a new year-end compartment, value the exit at the target's year-end NAV
          if (!target) {
            const matchingAddedTarget = yearRows.find(
              r => Math.abs((Number(r.units) || 0) - Number(currentUnitsByTicker[r.ticker] || 0) - sellQty) <= 0.1 && Number(r.unitValue) > 0
            );
            if (matchingAddedTarget) sellPrice = Number(matchingAddedTarget.unitValue);
          }
          sells.push({
            ticker: tkr,
            compartment: target?.compartment || compartmentByTicker[tkr] || tkr,
            qty: Number(sellQty.toFixed(6)),
            price: Number(sellPrice.toFixed(6)),
            proceeds: Number((sellQty * sellPrice).toFixed(2))
          });
        } else if (delta > 1e-6 && target) {
          const buyQty = delta;
          const buyPrice = target.unitValue > 0
            ? target.unitValue
            : (target.positionValue > 0 && buyQty > 0 ? target.positionValue / buyQty : 0);
          buys.push({
            ticker: tkr,
            compartment: target.compartment,
            qty: Number(buyQty.toFixed(6)),
            price: Number(buyPrice.toFixed(6)),
            cost: Number((buyQty * buyPrice).toFixed(2))
          });
        }
      }

      for (const s of sells) {
        insertTxStmt.run(
          portfolioId,
          'SELL',
          s.ticker,
          txDate,
          s.qty,
          s.price,
          0,
          s.proceeds,
          `[FP_ANNUAL_${yr}] Switch / riscatto ${s.compartment} ${yr}`
        );
        simCash += s.proceeds;
        currentUnitsByTicker[s.ticker] = Math.max(0, (currentUnitsByTicker[s.ticker] || 0) - s.qty);
      }

      const totalBuysCost = buys.reduce((sum, b) => sum + b.cost, 0);
      const netDepositNeeded = Math.max(0, Number((totalBuysCost - simCash).toFixed(2)));
      if (netDepositNeeded > 0.009) {
        insertTxStmt.run(
          portfolioId,
          'DEPOSIT',
          null,
          txDate,
          0,
          0,
          0,
          netDepositNeeded,
          `[FP_ANNUAL_${yr}] Contribuzione / saldo posizione ${yr}`
        );
        simCash += netDepositNeeded;
      }

      for (const b of buys) {
        insertTxStmt.run(
          portfolioId,
          'BUY',
          b.ticker,
          txDate,
          b.qty,
          b.price,
          0,
          b.cost,
          `[FP_ANNUAL_${yr}] Posizione ${b.compartment} ${yr}`
        );
        simCash -= b.cost;
        currentUnitsByTicker[b.ticker] = (currentUnitsByTicker[b.ticker] || 0) + b.qty;
      }
    }
  })();

  return getPensionAnnualSnapshots(dbInstance, portfolioId);
}

function upsertAndSyncPensionAnnualSnapshots({ dbInstance, portfolioId, entries = [], replaceYears = [] }) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error('Inserisci almeno una riga annuale valida per il fondo pensione.');
  }

  const normalizedEntries = entries.map(raw => {
    const year = parseInt(raw.year, 10);
    const compartment = normalizeCompartmentName(raw.compartment || 'UNICO');
    const units = Number(raw.units);
    const unitValue = Number(raw.unitValue);
    const quotaPct = (raw.quotaPct !== undefined && raw.quotaPct !== null && isFinite(Number(raw.quotaPct)))
      ? Number(raw.quotaPct)
      : 100.0;
    let positionValue = (raw.positionValue !== undefined && raw.positionValue !== null && isFinite(Number(raw.positionValue)))
      ? Number(raw.positionValue)
      : Number((units * unitValue).toFixed(2));

    if (!Number.isInteger(year) || year < 1990 || year > 2100) {
      throw new Error(`Anno non valido: "${raw.year}".`);
    }
    if (!compartment) {
      throw new Error(`Nome comparto obbligatorio per l'anno ${year}.`);
    }
    if (!isFinite(units) || units < 0) {
      throw new Error(`Numero quote non valido per ${compartment} (${year}).`);
    }
    if (!isFinite(unitValue) || unitValue <= 0) {
      throw new Error(`Valore quota non valido per ${compartment} (${year}).`);
    }
    if (!isFinite(positionValue) || positionValue < 0) {
      positionValue = Number((units * unitValue).toFixed(2));
    }

    return {
      year,
      compartment,
      ticker: buildPensionCompartmentTicker(portfolioId, compartment),
      quotaPct: Number(quotaPct.toFixed(2)),
      units: Number(units.toFixed(6)),
      unitValue: Number(unitValue.toFixed(6)),
      positionValue: Number(positionValue.toFixed(2))
    };
  });

  const yearsInBatch = new Set(normalizedEntries.map(e => e.year));
  if (Array.isArray(replaceYears)) {
    for (const ry of replaceYears) {
      const yNum = parseInt(ry, 10);
      if (Number.isInteger(yNum)) yearsInBatch.add(yNum);
    }
  }

  dbInstance.transaction(() => {
    // Clear existing compartment rows for the target years so compartment switches replace cleanly
    const delYearStmt = dbInstance.prepare('DELETE FROM pension_annual_snapshots WHERE portfolio_id = ? AND year = ?');
    for (const y of yearsInBatch) {
      delYearStmt.run(portfolioId, y);
    }

    const upsertStmt = dbInstance.prepare(`
      INSERT INTO pension_annual_snapshots (
        portfolio_id, year, compartment, ticker, quota_pct, units, unit_value, position_value, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(portfolio_id, year, compartment) DO UPDATE SET
        ticker = excluded.ticker,
        quota_pct = excluded.quota_pct,
        units = excluded.units,
        unit_value = excluded.unit_value,
        position_value = excluded.position_value,
        updated_at = datetime('now')
    `);

    for (const e of normalizedEntries) {
      upsertStmt.run(
        portfolioId,
        e.year,
        e.compartment,
        e.ticker,
        e.quotaPct,
        e.units,
        e.unitValue,
        e.positionValue
      );
    }
  })();

  return syncPensionAnnualTransactions(dbInstance, portfolioId);
}

function deletePensionAnnualYear(dbInstance, portfolioId, year) {
  const yr = parseInt(year, 10);
  if (!Number.isInteger(yr)) throw new Error('Anno non valido.');
  dbInstance.prepare('DELETE FROM pension_annual_snapshots WHERE portfolio_id = ? AND year = ?').run(portfolioId, yr);
  return syncPensionAnnualTransactions(dbInstance, portfolioId);
}

function upsertAndSyncPensionOperations({ dbInstance, portfolioId, operations = [], replaceExistingForYears = true }) {
  if (!Array.isArray(operations) || operations.length === 0) {
    throw new Error('Inserisci almeno un movimento operativo valido.');
  }

  const normalized = operations.map(raw => {
    const opType = String(raw.opType || 'CT').trim().toUpperCase().slice(0, 12) || 'CT';
    const opDate = normalizeItalianDateToIso(raw.opDate) || String(raw.opDate || '').trim();
    const valDate = normalizeItalianDateToIso(raw.valDate) || resolveValuationDateIso(raw.valDate, opDate) || opDate;
    const year = parseInt(raw.year || (valDate ? valDate.slice(0, 4) : ''), 10);
    const compartment = normalizeCompartmentName(raw.compartment || 'UNICO');
    const contrLav = Number(raw.contrLav) || 0;
    const contrDatLav = Number(raw.contrDatLav) || 0;
    const tfr = Number(raw.tfr) || 0;
    const altro = Number(raw.altro) || 0;
    const uscite = Number(raw.uscite) || 0;
    const spese = Number(raw.spese) || 0;
    const units = Number(raw.units);
    const unitValue = Number(raw.unitValue);
    let investedAmount = (raw.investedAmount !== undefined && raw.investedAmount !== null && isFinite(Number(raw.investedAmount)))
      ? Number(raw.investedAmount)
      : Number((units * unitValue).toFixed(2));
    const actionType = (String(raw.actionType || '').toUpperCase() === 'SELL' || classifyOperationAction(opType, uscite, investedAmount, units) === 'SELL')
      ? 'SELL'
      : 'BUY';

    if (!/^\d{4}-\d{2}-\d{2}$/.test(opDate) || !/^\d{4}-\d{2}-\d{2}$/.test(valDate)) {
      throw new Error(`Data operazione/valuta non valida per ${compartment}.`);
    }
    if (!Number.isInteger(year) || year < 1990 || year > 2100) {
      throw new Error(`Anno non valido per operazione ${opDate}.`);
    }
    if (!compartment) {
      throw new Error(`Comparto mancante nell'operazione del ${opDate}.`);
    }
    if (!isFinite(units) || units === 0) {
      throw new Error(`Numero quote non valido per ${compartment} del ${opDate}.`);
    }
    if (!isFinite(unitValue) || unitValue <= 0) {
      throw new Error(`Valore quota non valido per ${compartment} del ${opDate}.`);
    }

    return {
      opType,
      opDate,
      valDate,
      year,
      compartment,
      ticker: buildPensionCompartmentTicker(portfolioId, compartment),
      contrLav: Number(contrLav.toFixed(2)),
      contrDatLav: Number(contrDatLav.toFixed(2)),
      tfr: Number(tfr.toFixed(2)),
      altro: Number(altro.toFixed(2)),
      uscite: Number(Math.abs(uscite).toFixed(2)),
      spese: Number(spese.toFixed(2)),
      investedAmount: Number(Math.abs(investedAmount).toFixed(2)),
      unitValue: Number(unitValue.toFixed(6)),
      units: Number(Math.abs(units).toFixed(6)),
      actionType
    };
  });

  const yearsSet = new Set(normalized.map(o => o.year));

  dbInstance.transaction(() => {
    if (replaceExistingForYears) {
      const delStmt = dbInstance.prepare('DELETE FROM pension_operations WHERE portfolio_id = ? AND year = ?');
      for (const y of yearsSet) {
        delStmt.run(portfolioId, y);
      }
    }

    const insStmt = dbInstance.prepare(`
      INSERT INTO pension_operations (
        portfolio_id, op_type, op_date, val_date, year, compartment, ticker,
        contr_lav, contr_dat_lav, tfr, altro, uscite, spese, invested_amount,
        unit_value, units, action_type
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const o of normalized) {
      insStmt.run(
        portfolioId,
        o.opType,
        o.opDate,
        o.valDate,
        o.year,
        o.compartment,
        o.ticker,
        o.contrLav,
        o.contrDatLav,
        o.tfr,
        o.altro,
        o.uscite,
        o.spese,
        o.investedAmount,
        o.unitValue,
        o.units,
        o.actionType
      );
    }
  })();

  syncPensionAnnualTransactions(dbInstance, portfolioId);
  return getPensionOperations(dbInstance, portfolioId);
}

function deletePensionOperationsYear(dbInstance, portfolioId, year) {
  const yr = parseInt(year, 10);
  if (!Number.isInteger(yr)) throw new Error('Anno non valido.');
  dbInstance.prepare('DELETE FROM pension_operations WHERE portfolio_id = ? AND year = ?').run(portfolioId, yr);
  syncPensionAnnualTransactions(dbInstance, portfolioId);
  return getPensionOperations(dbInstance, portfolioId);
}

function upsertAndSyncPensionInitialPositions({ dbInstance, portfolioId, positions = [], replaceAll = true }) {
  if (!Array.isArray(positions) || positions.length === 0) {
    throw new Error('Inserisci almeno una posizione iniziale valida.');
  }

  const normalized = positions.map(raw => {
    const positionDate = normalizeItalianDateToIso(raw.positionDate) || String(raw.positionDate || '').trim();
    const compartment = normalizeCompartmentName(raw.compartment || 'UNICO');
    const units = Number(raw.units);
    const unitValue = Number(raw.unitValue);
    let positionValue = (raw.positionValue !== undefined && raw.positionValue !== null && isFinite(Number(raw.positionValue)))
      ? Number(raw.positionValue)
      : Number((units * unitValue).toFixed(2));
    const hasCostBasis = raw.costBasis !== undefined && raw.costBasis !== null && raw.costBasis !== '' && isFinite(Number(raw.costBasis)) && Number(raw.costBasis) > 0;
    const costBasis = hasCostBasis ? Number(Number(raw.costBasis).toFixed(2)) : null;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(positionDate)) {
      throw new Error(`Data posizione iniziale non valida: "${raw.positionDate}" (atteso YYYY-MM-DD).`);
    }
    if (!compartment) {
      throw new Error('Nome comparto obbligatorio per la posizione iniziale.');
    }
    if (!isFinite(units) || units <= 0) {
      throw new Error(`Numero quote non valido per ${compartment}.`);
    }
    if (!isFinite(unitValue) || unitValue <= 0) {
      throw new Error(`Valore quota non valido per ${compartment}.`);
    }
    if (!isFinite(positionValue) || positionValue <= 0) {
      positionValue = Number((units * unitValue).toFixed(2));
    }

    return {
      positionDate,
      compartment,
      ticker: buildPensionCompartmentTicker(portfolioId, compartment),
      units: Number(units.toFixed(6)),
      unitValue: Number(unitValue.toFixed(6)),
      positionValue: Number(positionValue.toFixed(2)),
      costBasis
    };
  });

  dbInstance.transaction(() => {
    if (replaceAll) {
      dbInstance.prepare('DELETE FROM pension_initial_positions WHERE portfolio_id = ?').run(portfolioId);
    }
    const upsertStmt = dbInstance.prepare(`
      INSERT INTO pension_initial_positions (
        portfolio_id, position_date, compartment, ticker, units, unit_value, position_value, cost_basis, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(portfolio_id, compartment) DO UPDATE SET
        position_date = excluded.position_date,
        ticker = excluded.ticker,
        units = excluded.units,
        unit_value = excluded.unit_value,
        position_value = excluded.position_value,
        cost_basis = excluded.cost_basis,
        updated_at = datetime('now')
    `);
    for (const p of normalized) {
      upsertStmt.run(
        portfolioId,
        p.positionDate,
        p.compartment,
        p.ticker,
        p.units,
        p.unitValue,
        p.positionValue,
        p.costBasis
      );
    }
  })();

  syncPensionAnnualTransactions(dbInstance, portfolioId);
  return getPensionInitialPositions(dbInstance, portfolioId);
}

function deletePensionInitialPosition(dbInstance, portfolioId, posIdOrAll) {
  if (String(posIdOrAll).toLowerCase() === 'all') {
    dbInstance.prepare('DELETE FROM pension_initial_positions WHERE portfolio_id = ?').run(portfolioId);
  } else {
    const id = parseInt(posIdOrAll, 10);
    if (!Number.isInteger(id)) throw new Error('ID posizione iniziale non valido.');
    dbInstance.prepare('DELETE FROM pension_initial_positions WHERE portfolio_id = ? AND id = ?').run(portfolioId, id);
  }
  syncPensionAnnualTransactions(dbInstance, portfolioId);
  return getPensionInitialPositions(dbInstance, portfolioId);
}

function healOutdatedPensionSwitchPortfolios(dbInstance, recalculatePortfolioFn = null) {
  if (!dbInstance) return [];
  const rows = dbInstance.prepare(`
    SELECT DISTINCT portfolioId FROM (
      SELECT t.portfolioId
      FROM transactions t
      WHERE t.type = 'SELL'
        AND t.notes LIKE '[FP_OP_%'
        AND t.price > 0
        AND ABS(t.quantity * t.price - t.amount) > MAX(5.0, t.amount * 0.05)
      UNION
      SELECT p.portfolio_id AS portfolioId
      FROM pension_operations p
      WHERE UPPER(p.compartment) IN ('DINAMICO', 'PRUDENTE', 'GARANTITO')
        AND EXISTS (
          SELECT 1 FROM transactions t
          WHERE t.portfolioId = p.portfolio_id
            AND t.assetTicker IN (
              'FP_' || p.portfolio_id || '_YELLOW',
              'FP_' || p.portfolio_id || '_GIALLO',
              'FP_' || p.portfolio_id || '_GREEN',
              'FP_' || p.portfolio_id || '_VERDE',
              'FP_' || p.portfolio_id || '_WHITE',
              'FP_' || p.portfolio_id || '_BIANCO'
            )
          GROUP BY t.assetTicker
          HAVING COALESCE(SUM(CASE WHEN t.type = 'BUY' THEN t.quantity WHEN t.type = 'SELL' THEN -t.quantity ELSE 0 END), 0) > 0.05
        )
    )
  `).all();

  const healed = [];
  for (const r of rows) {
    const pid = Number(r.portfolioId);
    if (!Number.isInteger(pid)) continue;
    syncPensionAnnualTransactions(dbInstance, pid);
    if (typeof recalculatePortfolioFn === 'function') {
      recalculatePortfolioFn(pid);
    }
    healed.push(pid);
  }
  return healed;
}

module.exports = {
  parseItalianOrDecimalNumber,
  normalizeCompartmentName,
  buildPensionCompartmentTicker,
  extractYearsFromText,
  parsePensionAnnualText,
  parsePensionOperationsText,
  getPensionAnnualSnapshots,
  getPensionOperations,
  getPensionInitialPositions,
  syncPensionAnnualTransactions,
  upsertAndSyncPensionAnnualSnapshots,
  deletePensionAnnualYear,
  upsertAndSyncPensionOperations,
  deletePensionOperationsYear,
  upsertAndSyncPensionInitialPositions,
  deletePensionInitialPosition,
  healOutdatedPensionSwitchPortfolios
};
