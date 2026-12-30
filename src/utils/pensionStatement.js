const crypto = require('crypto');

/**
 * Pension Fund Annual & Full PDF Statement Parser, Dedup Importer & KPI Engine.
 * Supports multi-year annual tables, cumulative initial positions, detailed periodic operations,
 * and full Fondo Telemaco PDF statements (including Switch, LifeCycle, Prelievo spese,
 * Distribuzione avanzo, Anticipazione, Storno, Arretrato, Premio Produttivita, and IN CORSO rows).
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
    SELECT id, portfolio_id as portfolioId, op_type as opType, op_label as opLabel,
           employer, op_date as opDate, val_date as valDate, year, compartment, ticker,
           contr_lav as contrLav, contr_dat_lav as contrDatLav, tfr, altro,
           uscite, spese, invested_amount as investedAmount,
           unit_value as unitValue, units, action_type as actionType,
           status, is_pending as isPending, row_hash as rowHash,
           created_at as createdAt
    FROM pension_operations
    WHERE portfolio_id = ?
    ORDER BY val_date ASC, op_date ASC, id ASC
  `).all(portfolioId);
}

function getPensionStatementMeta(dbInstance, portfolioId) {
  if (!dbInstance) return null;
  try {
    const row = dbInstance.prepare(`
      SELECT portfolio_id as portfolioId,
             reported_position_value as reportedPositionValue,
             reported_nav_date as reportedNavDate,
             pdf_totals_json as pdfTotalsJson,
             updated_at as updatedAt
      FROM pension_statement_meta
      WHERE portfolio_id = ?
    `).get(portfolioId);
    if (!row) return null;
    let pdfTotals = null;
    if (row.pdfTotalsJson) {
      try { pdfTotals = JSON.parse(row.pdfTotalsJson); } catch {}
    }
    return {
      reportedPositionValue: row.reportedPositionValue !== null && row.reportedPositionValue !== undefined ? Number(row.reportedPositionValue) : null,
      reportedNavDate: row.reportedNavDate || null,
      pdfTotals,
      updatedAt: row.updatedAt || null
    };
  } catch {
    return null;
  }
}

function upsertPensionStatementMeta(dbInstance, portfolioId, meta = null) {
  if (!dbInstance || !meta) return;
  const repVal = meta.reportedPositionValue !== undefined && meta.reportedPositionValue !== null && isFinite(Number(meta.reportedPositionValue))
    ? Number(meta.reportedPositionValue)
    : null;
  const repDate = meta.reportedNavDate ? String(meta.reportedNavDate).trim() : null;
  const totalsJson = meta.pdfTotals ? JSON.stringify(meta.pdfTotals) : null;
  if (repVal === null && !repDate && !totalsJson) return;
  dbInstance.prepare(`
    INSERT INTO pension_statement_meta (portfolio_id, reported_position_value, reported_nav_date, pdf_totals_json, updated_at)
    VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(portfolio_id) DO UPDATE SET
      reported_position_value = COALESCE(excluded.reported_position_value, pension_statement_meta.reported_position_value),
      reported_nav_date = COALESCE(excluded.reported_nav_date, pension_statement_meta.reported_nav_date),
      pdf_totals_json = COALESCE(excluded.pdf_totals_json, pension_statement_meta.pdf_totals_json),
      updated_at = datetime('now')
  `).run(portfolioId, repVal, repDate, totalsJson);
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

function mapOperationLabelToCode(opLabel) {
  const lbl = String(opLabel || '').trim().toLowerCase();
  if (!lbl) return 'CT';
  if (/^switch\s+uscita/.test(lbl)) return 'SO';
  if (/^(switch\s+ingresso|attivazione\s+lifecycle)/.test(lbl)) return 'SIA+';
  if (/^prelievo\s+spese/.test(lbl)) return 'SP';
  if (/^distribuzione\s+avanzo/.test(lbl)) return 'RSDA';
  if (/^anticipazione/.test(lbl)) return 'ANT';
  if (/^storno/.test(lbl)) return 'ST';
  if (/^arretrato/.test(lbl)) return 'AR';
  if (/^premio\s+produttivit/.test(lbl)) return 'PP';
  if (/^contributo\s+volontario/.test(lbl)) return 'CV';
  if (/^contributo\s+una\s+tantum/.test(lbl)) return 'CU';
  if (/^contributo/.test(lbl)) return 'CT';
  return String(opLabel || 'CT').trim().toUpperCase().replace(/[^A-Z0-9+/_-]/g, '').slice(0, 12) || 'CT';
}

function isSwitchOutOp(op) {
  const t = String(op?.opType || '').trim().toUpperCase();
  const lbl = String(op?.opLabel || '').trim();
  return ['SO', 'SU', 'SWU', 'SWO'].includes(t) || /^switch\s+uscita$/i.test(lbl);
}

function isSwitchInOp(op) {
  const t = String(op?.opType || '').trim().toUpperCase();
  const lbl = String(op?.opLabel || '').trim();
  return /^(?:SIA\+?|SI|SWI|SC|SWITCH)/i.test(t) || /^(?:switch\s+ingresso|attivazione\s+lifecycle)$/i.test(lbl);
}

function isFeeUnitsOp(op) {
  const t = String(op?.opType || '').trim().toUpperCase();
  const lbl = String(op?.opLabel || '').trim();
  return t === 'SP' || /^prelievo\s+spese$/i.test(lbl);
}

function isFeeRebateOp(op) {
  const t = String(op?.opType || '').trim().toUpperCase();
  const lbl = String(op?.opLabel || '').trim();
  if (t === 'RSDA' || /^distribuzione\s+avanzo$/i.test(lbl)) return true;
  const contr = (Number(op?.contrLav) || 0) + (Number(op?.contrDatLav) || 0) + (Number(op?.tfr) || 0) + (Number(op?.altro) || 0);
  return Number(op?.spese) < 0 && Math.abs(contr) < 0.005 && !isSwitchOutOp(op) && !isSwitchInOp(op);
}

function isStornoOp(op) {
  const t = String(op?.opType || '').trim().toUpperCase();
  const lbl = String(op?.opLabel || '').trim();
  return t === 'ST' || /^storno$/i.test(lbl);
}

function isAnticipazioneOp(op) {
  const t = String(op?.opType || '').trim().toUpperCase();
  const lbl = String(op?.opLabel || '').trim();
  return t === 'ANT' || /^anticipazione$/i.test(lbl);
}

function computePensionRowBaseKey(op) {
  const unitsSigned = (String(op.actionType || '').toUpperCase() === 'SELL' ? -1 : 1) * (Number(op.units) || 0);
  return [
    String(op.opType || 'CT').trim().toUpperCase(),
    String(op.opDate || ''),
    op.isPending ? 'IN_CORSO' : String(op.valDate || ''),
    normalizeCompartmentName(op.compartment || ''),
    Number(op.contrLav || 0).toFixed(2),
    Number(op.contrDatLav || 0).toFixed(2),
    Number(op.tfr || 0).toFixed(2),
    Number(op.altro || 0).toFixed(2),
    Number(op.spese || 0).toFixed(2),
    Number(op.investedAmount || 0).toFixed(2),
    Number(op.unitValue || 0).toFixed(6),
    Number(unitsSigned).toFixed(6)
  ].join('|');
}

function computePensionPendingSignature(op) {
  return [
    String(op.opType || 'CU').trim().toUpperCase(),
    String(op.opDate || ''),
    Number(op.contrLav || 0).toFixed(2),
    Number(op.contrDatLav || 0).toFixed(2),
    Number(op.tfr || 0).toFixed(2),
    Number(op.investedAmount || 0).toFixed(2)
  ].join('|');
}

function assignRowHashes(ops = [], existingHashesCountMap = null) {
  const seen = existingHashesCountMap ? new Map(existingHashesCountMap) : new Map();
  return ops.map(op => {
    const base = computePensionRowBaseKey(op);
    const idx = (seen.get(base) || 0) + 1;
    seen.set(base, idx);
    const hash = crypto.createHash('sha1').update(`${base}#${idx}`).digest('hex').slice(0, 24);
    return { ...op, baseKey: base, occurrenceIdx: idx, rowHash: hash };
  });
}

function classifyOperationAction(opType, uscite, investedAmount, units = 0) {
  const cleanType = String(opType || '').trim().toUpperCase();
  if (Number(uscite) !== 0 || Number(investedAmount) < 0 || Number(units) < 0) return 'SELL';
  if (['SU', 'SO', 'SWU', 'SWO', 'LIQ', 'ANT', 'USC', 'SP', 'ST'].includes(cleanType)) return 'SELL';
  return 'BUY';
}

/**
 * Parses full Fondo Telemaco PDF ("Dettaglio operazioni") text lines and metadata.
 */
function getPensionOpPhaseRank(op) {
  if (isSwitchInOp(op)) return 3;
  if (isSwitchOutOp(op)) return 2;
  if (op?.actionType === 'SELL') return 1;
  return 0;
}

function comparePensionOpsChronologically(a, b) {
  const da = a?.valDate || a?.opDate || '';
  const db = b?.valDate || b?.opDate || '';
  if (da !== db) return da.localeCompare(db);
  const pa = getPensionOpPhaseRank(a);
  const pb = getPensionOpPhaseRank(b);
  if (pa !== pb) return pa - pb;
  const oa = a?.opDate || '';
  const ob = b?.opDate || '';
  if (oa !== ob) return oa.localeCompare(ob);
  return (a?.id || 0) - (b?.id || 0);
}

function parseTelemacoDetailOperationsText(cleanText) {
  const rawLines = String(cleanText || '').split(/\r?\n/).map(l => l.trim().replace(/\s+/g, ' ')).filter(Boolean);
  let reportedPositionValue = null;
  let reportedNavDate = null;
  let pdfTotals = null;

  const operations = [];
  const warnings = [];
  const knownOpPrefixRe = /^(Contributo(?:\s+una\s+tantum|\s+volontario)?|Arretrato|Premio\s+Produttivit[aà']*|Prelievo\s+spese|Distribuzione\s+avanzo|Storno|Anticipazione|Switch\s+uscita|Switch\s+ingresso|Attivazione\s+LifeCycle)\s+(\d{2}\/\d{2}\/\d{4})\s+(.+)$/i;

  for (const line of rawLines) {
    const valPosMatch = line.match(/Valore\s+Posizione:\s*(-?\d[\d.]*(?:,\d+)?)\s*€?/i);
    if (valPosMatch) {
      const parsedVal = parseItalianOrDecimalNumber(valPosMatch[1]);
      if (parsedVal !== null) reportedPositionValue = Number(parsedVal.toFixed(2));
    }
    const navDateMatch = line.match(/Data\s+Valore\s+Quota:\s*(\d{2}\/\d{2}\/\d{4})/i);
    if (navDateMatch) {
      const isoNav = normalizeItalianDateToIso(navDateMatch[1]);
      if (isoNav) reportedNavDate = isoNav;
    }

    const totMatch = line.match(/^Totale\s+(.+)$/i);
    if (totMatch) {
      const nums = totMatch[1].trim().split(/\s+/).map(parseItalianOrDecimalNumber).filter(n => n !== null);
      if (nums.length >= 6) {
        pdfTotals = {
          aderente: Number(nums[0].toFixed(2)),
          azienda: Number(nums[1].toFixed(2)),
          tfr: Number(nums[2].toFixed(2)),
          altro: Number(nums[3].toFixed(2)),
          spese: Number(nums[4].toFixed(2)),
          netto: Number(nums[5].toFixed(2))
        };
      }
      continue;
    }

    const m = line.match(knownOpPrefixRe);
    if (!m) continue;

    const opLabel = m[1].trim();
    const opDateIso = normalizeItalianDateToIso(m[2]);
    if (!opDateIso) continue;

    const body = m[3].trim().replace(/\s+(?:Abbinato|Attenzione|Ristoro(?:\s+Posizione)?)$/i, '').trim();
    const tailMatch = body.match(/^(.*?)\s+(-?\d[\d.]*(?:,\d+)?)\s+(-?\d[\d.]*(?:,\d+)?)\s*€?\s+(\d{2}\/\d{2}\/\d{4}|IN\s+CORSO)$/i);
    if (!tailMatch) continue;

    const leftPart = tailMatch[1].trim();
    const unitsVal = parseItalianOrDecimalNumber(tailMatch[2]);
    const unitVal = parseItalianOrDecimalNumber(tailMatch[3]);
    const rawValDate = tailMatch[4].trim();
    const isPending = /^IN\s+CORSO$/i.test(rawValDate);
    const valDateIso = isPending ? opDateIso : (normalizeItalianDateToIso(rawValDate) || opDateIso);
    const statoMatch = m[3].trim().match(/\b(Abbinato|Attenzione|Ristoro(?:\s+Posizione)?)$/i);
    const status = isPending ? 'IN_CORSO' : (statoMatch ? statoMatch[1] : 'Abbinato');

    if (unitsVal === null || unitVal === null) continue;

    const tokens = leftPart.split(/\s+/).filter(Boolean);
    const numericIndices = [];
    for (let i = 0; i < tokens.length; i++) {
      if (/^-?\d[\d.]*(?:,\d+)?€?$/.test(tokens[i])) {
        numericIndices.push(i);
      }
    }
    if (numericIndices.length < 6) continue;

    let moneyStartIdx = -1;
    for (let k = numericIndices.length - 6; k >= 0; k--) {
      if (numericIndices[k + 5] - numericIndices[k] === 5) {
        moneyStartIdx = numericIndices[k];
        break;
      }
    }
    if (moneyStartIdx === -1) continue;

    const employer = tokens.slice(0, moneyStartIdx).join(' ').trim() || null;
    const rawCompTokens = tokens.slice(moneyStartIdx + 6);
    const compartment = rawCompTokens.length > 0
      ? normalizeCompartmentName(rawCompTokens.join(' '))
      : (isPending ? 'IN_CORSO' : 'UNICO');

    const aderente = parseItalianOrDecimalNumber(tokens[moneyStartIdx]) ?? 0;
    const azienda = parseItalianOrDecimalNumber(tokens[moneyStartIdx + 1]) ?? 0;
    const tfr = parseItalianOrDecimalNumber(tokens[moneyStartIdx + 2]) ?? 0;
    const altro = parseItalianOrDecimalNumber(tokens[moneyStartIdx + 3]) ?? 0;
    const spese = parseItalianOrDecimalNumber(tokens[moneyStartIdx + 4]) ?? 0;
    const netto = parseItalianOrDecimalNumber(tokens[moneyStartIdx + 5]) ?? 0;

    const opType = mapOperationLabelToCode(opLabel);
    const isOut = unitsVal < 0 || netto < 0 || ['SO', 'SP', 'ST', 'ANT'].includes(opType);
    const actionType = isOut ? 'SELL' : 'BUY';
    const year = parseInt(valDateIso.slice(0, 4), 10) || parseInt(opDateIso.slice(0, 4), 10);

    operations.push({
      opType,
      opLabel,
      employer,
      opDate: opDateIso,
      valDate: valDateIso,
      year,
      compartment,
      contrLav: Number(aderente.toFixed(2)),
      contrDatLav: Number(azienda.toFixed(2)),
      tfr: Number(tfr.toFixed(2)),
      altro: Number(altro.toFixed(2)),
      uscite: isOut ? Number(Math.abs(netto).toFixed(2)) : 0,
      spese: Number(spese.toFixed(2)),
      investedAmount: Number(Math.abs(netto).toFixed(2)),
      unitValue: Number(Math.abs(unitVal).toFixed(6)),
      units: Number(Math.abs(unitsVal).toFixed(6)),
      actionType,
      status,
      isPending
    });
  }

  if (operations.length === 0) return null;

  operations.sort(comparePensionOpsChronologically);

  const hashedOps = assignRowHashes(operations);

  if (pdfTotals) {
    const sumAd = hashedOps.reduce((s, o) => s + o.contrLav, 0);
    const sumAz = hashedOps.reduce((s, o) => s + o.contrDatLav, 0);
    const sumTfr = hashedOps.reduce((s, o) => s + o.tfr, 0);
    const sumAltro = hashedOps.reduce((s, o) => s + o.altro, 0);
    const sumSpese = hashedOps.reduce((s, o) => s + o.spese, 0);
    const sumNetto = hashedOps.reduce((s, o) => s + (o.actionType === 'SELL' ? -o.investedAmount : o.investedAmount), 0);

    if (Math.abs(sumAd - pdfTotals.aderente) > 0.5) warnings.push(`Totale Aderente estratto (€ ${sumAd.toFixed(2)}) diverso da PDF (€ ${pdfTotals.aderente.toFixed(2)}).`);
    if (Math.abs(sumAz - pdfTotals.azienda) > 0.5) warnings.push(`Totale Azienda estratto (€ ${sumAz.toFixed(2)}) diverso da PDF (€ ${pdfTotals.azienda.toFixed(2)}).`);
    if (Math.abs(sumTfr - pdfTotals.tfr) > 0.5) warnings.push(`Totale TFR estratto (€ ${sumTfr.toFixed(2)}) diverso da PDF (€ ${pdfTotals.tfr.toFixed(2)}).`);
    if (Math.abs(sumAltro - pdfTotals.altro) > 0.5) warnings.push(`Totale Altro estratto (€ ${sumAltro.toFixed(2)}) diverso da PDF (€ ${pdfTotals.altro.toFixed(2)}).`);
    if (Math.abs(sumSpese - pdfTotals.spese) > 0.5) warnings.push(`Totale Spese estratto (€ ${sumSpese.toFixed(2)}) diverso da PDF (€ ${pdfTotals.spese.toFixed(2)}).`);
    if (Math.abs(sumNetto - pdfTotals.netto) > 0.5) warnings.push(`Totale Netto estratto (€ ${sumNetto.toFixed(2)}) diverso da PDF (€ ${pdfTotals.netto.toFixed(2)}).`);
  }

  const years = [...new Set(hashedOps.map(o => o.year))].sort((a, b) => a - b);
  return {
    success: true,
    format: 'TELEMACO_PDF',
    years,
    operations: hashedOps,
    totalsByCompartment: {},
    statementMeta: {
      reportedPositionValue,
      reportedNavDate,
      pdfTotals
    },
    warnings
  };
}

/**
 * Extracts text row-by-row from a PDF buffer and parses Telemaco detailed operations.
 */
async function parseTelemacoPdfBuffer(buffer) {
  if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { success: false, error: 'File PDF vuoto o non valido.', operations: [], warnings: [] };
  }
  const pdfParse = require('pdf-parse');
  // Copy into a standalone Uint8Array so pdfjs-dist never reads from a pooled Node Buffer slab with byteOffset > 0
  const parsedPdf = await pdfParse(Uint8Array.from(buffer), {
    pagerender: async (pageData) => {
      const rotate = ((Number(pageData.rotate || 0) % 360) + 360) % 360;
      const textContent = await pageData.getTextContent({ normalizeWhitespace: true });
      const items = (textContent.items || [])
        .filter(it => it && String(it.str || '').trim() !== '')
        .map(it => {
          const x = Number(it.transform?.[4] || 0);
          const y = Number(it.transform?.[5] || 0);
          let col = x;
          let rowDesc = y;
          if (rotate === 90) {
            rowDesc = -x;
            col = y;
          } else if (rotate === 180) {
            rowDesc = -y;
            col = -x;
          } else if (rotate === 270) {
            rowDesc = x;
            col = -y;
          }
          return {
            str: String(it.str).trim(),
            col,
            rowDesc
          };
        });
      items.sort((a, b) => (Math.abs(b.rowDesc - a.rowDesc) > 3 ? b.rowDesc - a.rowDesc : a.col - b.col));
      const lines = [];
      let curLine = [];
      let curRow = null;
      for (const item of items) {
        if (curRow === null || Math.abs(item.rowDesc - curRow) <= 3) {
          curLine.push(item);
          if (curRow === null) curRow = item.rowDesc;
        } else {
          curLine.sort((a, b) => a.col - b.col);
          lines.push(curLine.map(i => i.str).join(' '));
          curLine = [item];
          curRow = item.rowDesc;
        }
      }
      if (curLine.length > 0) {
        curLine.sort((a, b) => a.col - b.col);
        lines.push(curLine.map(i => i.str).join(' '));
      }
      return lines.join('\n') + '\n';
    }
  });

  const result = parsePensionOperationsText(parsedPdf.text || '');
  if (!result.success) {
    return {
      ...result,
      error: result.error || 'Nessuna operazione riconosciuta nel PDF allegato.'
    };
  }
  return result;
}

/**
 * Parses detailed monthly/quarterly or full Telemaco PDF operations text.
 */
function parsePensionOperationsText(rawText) {
  const cleanText = String(rawText || '').trim();
  if (!cleanText) {
    return { success: false, error: 'Incolla la tabella dei movimenti dettagliati o carica il PDF.', operations: [], totalsByCompartment: {}, warnings: [] };
  }

  const telemacoParsed = parseTelemacoDetailOperationsText(cleanText);
  if (telemacoParsed && telemacoParsed.operations.length > 0) {
    return telemacoParsed;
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
  const statementMeta = getPensionStatementMeta(dbInstance, portfolioId);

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

    if (initialPositions.length === 0 && snapshots.length === 0 && operations.length === 0) {
      dbInstance.prepare(`DELETE FROM assets WHERE ticker LIKE ?`).run(`FP_${portfolioId}_%`);
      return;
    }

    // 2. Determine chronologically latest valuation date & unitValue per ticker across all three sources
    const latestByTicker = {};
    const considerQuote = (ticker, compartment, qDate, unitValue) => {
      const uv = Number(unitValue) || 0;
      if (!ticker || !qDate || uv <= 0 || compartment === 'IN_CORSO') return;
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
      insertTxStmt.run(
        portfolioId,
        'SELL',
        oldTicker,
        bridgeDate,
        qty,
        Number(uv.toFixed(6)),
        0,
        amount,
        `[FP_OP_${yrLabel}][FP_SWITCH_OUT] Cambio nome/comparto ${oldComp} -> ${newComp}`
      );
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
        `[FP_OP_${yrLabel}][FP_SWITCH_IN] Cambio nome/comparto ${oldComp} -> ${newComp}`
      );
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
        // Sort by valuation date ascending: regular contributions (BUY) -> deductions (SELL) -> Switch Out -> Switch In
        const orderedOps = [...opsForYear].sort(comparePensionOpsChronologically);

        // Bridge known renamed compartments entering this year (e.g. Telemaco YELLOW -> DINAMICO)
        const seenYearTickers = new Set();
        for (const op of orderedOps) {
          if (op.isPending || op.compartment === 'IN_CORSO' || seenYearTickers.has(op.ticker)) continue;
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

        let activeSwitchOutPool = 0;

        // Year has detailed monthly/periodic operations -> replay exact operations on valuation dates
        for (const op of orderedOps) {
          const txDate = op.valDate || op.opDate;
          const uv = Number(op.unitValue) || 0;
          const qty = Number(op.units) || 0;
          const spese = Number(op.spese) || 0;
          const inv = Number(op.investedAmount) || 0;
          const contrLav = Number(op.contrLav) || 0;
          const contrDatLav = Number(op.contrDatLav) || 0;
          const tfr = Number(op.tfr) || 0;
          const altro = Number(op.altro) || 0;
          const labelPrefix = op.opLabel || op.opType;
          if (uv > 0 && !op.isPending && op.compartment !== 'IN_CORSO') {
            lastUnitValueByTicker[op.ticker] = uv;
          }

          // 1. Pending "IN CORSO" contribution (cash deposited, awaiting unit allocation)
          if (op.isPending || (qty === 0 && uv === 0 && inv > 0)) {
            const pendingAmt = inv > 0 ? inv : Number((contrLav + contrDatLav + tfr + altro).toFixed(2));
            if (pendingAmt > 0) {
              insertTxStmt.run(
                portfolioId,
                'DEPOSIT',
                null,
                txDate,
                0,
                0,
                0,
                pendingAmt,
                `[FP_OP_${yr}][FP_PENDING] ${labelPrefix} IN CORSO (Comp ${op.opDate})`
              );
              simCash += pendingAmt;
            }
            continue;
          }

          // 2. Fee-eaten 0-unit contribution (e.g. 30/11/2000: 4.65+4.65=9.30 absorbed by 9.30 spese)
          if (qty === 0 && spese > 0) {
            const grossFeeContr = Number((contrLav + contrDatLav + tfr + altro).toFixed(2));
            if (grossFeeContr > 0) {
              insertTxStmt.run(
                portfolioId,
                'DEPOSIT',
                null,
                txDate,
                0,
                0,
                0,
                grossFeeContr,
                `[FP_OP_${yr}] Vers. ${labelPrefix} ${op.compartment}`
              );
              simCash += grossFeeContr;
            }
            insertTxStmt.run(
              portfolioId,
              'FEE',
              null,
              txDate,
              0,
              0,
              0,
              Number(spese.toFixed(2)),
              `[FP_OP_${yr}][FP_FEE_CASH] Spese ${labelPrefix} ${op.compartment}`
            );
            simCash -= Number(spese.toFixed(2));
            continue;
          }

          // 3. Fee deduction in units ("Prelievo spese"): subtract units + book FEE without realized capital gain
          if (isFeeUnitsOp(op)) {
            const curQty = Number(currentUnitsByTicker[op.ticker] || 0);
            const deductQty = curQty > 0 ? Math.min(qty, curQty) : qty;
            const feeAmt = inv > 0 ? inv : (spese > 0 ? spese : Number((deductQty * uv).toFixed(2)));
            insertTxStmt.run(
              portfolioId,
              'SELL',
              op.ticker,
              txDate,
              Number(deductQty.toFixed(6)),
              Number(uv.toFixed(6)),
              0,
              feeAmt,
              `[FP_OP_${yr}][FP_FEE_UNITS] ${labelPrefix} ${op.compartment} (Comp ${op.opDate})`
            );
            insertTxStmt.run(
              portfolioId,
              'FEE',
              null,
              txDate,
              0,
              0,
              0,
              feeAmt,
              `[FP_OP_${yr}][FP_FEE_UNITS] Spese gestione ${op.compartment}`
            );
            currentUnitsByTicker[op.ticker] = Math.max(0, Number((curQty - deductQty).toFixed(6)));
            continue;
          }

          // 4. Fee rebate in units ("Distribuzione avanzo"): NO dividends, credit free units and reduce fees
          if (isFeeRebateOp(op)) {
            const rebateAmt = inv > 0 ? inv : Number((qty * uv).toFixed(2));
            insertTxStmt.run(
              portfolioId,
              'BUY',
              op.ticker,
              txDate,
              Number(qty.toFixed(6)),
              Number(uv.toFixed(6)),
              0,
              rebateAmt,
              `[FP_OP_${yr}][FP_REBATE_UNITS] ${labelPrefix} ${op.compartment} (Comp ${op.opDate})`
            );
            currentUnitsByTicker[op.ticker] = (currentUnitsByTicker[op.ticker] || 0) + qty;
            continue;
          }

          // 5. Employer/TFR reversal ("Storno") or Early Withdrawal ("Anticipazione")
          if (isStornoOp(op) || isAnticipazioneOp(op)) {
            const curQty = Number(currentUnitsByTicker[op.ticker] || 0);
            const outQty = curQty > 0 ? Math.min(qty, curQty) : qty;
            const outAmt = inv > 0 ? inv : Number((outQty * uv).toFixed(2));
            const tag = isStornoOp(op) ? '[FP_STORNO]' : '[FP_ANTICIPAZIONE]';
            insertTxStmt.run(
              portfolioId,
              'SELL',
              op.ticker,
              txDate,
              Number(outQty.toFixed(6)),
              Number(uv.toFixed(6)),
              0,
              outAmt,
              `[FP_OP_${yr}]${tag} ${labelPrefix} ${op.compartment} (Comp ${op.opDate})`
            );
            insertTxStmt.run(
              portfolioId,
              'WITHDRAWAL',
              null,
              txDate,
              0,
              0,
              0,
              outAmt,
              `[FP_OP_${yr}]${tag} ${isStornoOp(op) ? 'Rettifica storno' : 'Anticipazione'} ${op.compartment}`
            );
            currentUnitsByTicker[op.ticker] = Math.max(0, Number((curQty - outQty).toFixed(6)));
            continue;
          }

          // 6. Switch Out ("Switch uscita" / SO): pure compartment transfer, 0 tax, 0 realized gain, 0 cash
          if (isSwitchOutOp(op) || op.actionType === 'SELL') {
            let curQty = Number(currentUnitsByTicker[op.ticker] || 0);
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

            let sellQty = qty;
            if (curQty > 0 && (Math.abs(curQty - qty) <= 0.05 || qty > curQty + 0.05)) {
              sellQty = Number(curQty.toFixed(6));
            }
            const outProceeds = inv > 0 ? inv : Number((sellQty * uv).toFixed(2));
            insertTxStmt.run(
              portfolioId,
              'SELL',
              op.ticker,
              txDate,
              Number(sellQty.toFixed(6)),
              Number(uv.toFixed(6)),
              0,
              outProceeds,
              `[FP_OP_${yr}][FP_SWITCH_OUT] ${labelPrefix} ${op.compartment} (Comp ${op.opDate})`
            );
            activeSwitchOutPool += outProceeds;
            currentUnitsByTicker[op.ticker] = Math.max(0, Number((curQty - sellQty).toFixed(6)));
            continue;
          }

          // 7. Switch In ("Switch ingresso" / "Attivazione LifeCycle" / SIA+): carries historical cost basis, 0 cash, 0 new deposit
          const totalBuyCost = Number(((inv > 0 ? inv : qty * uv) + Math.max(0, spese)).toFixed(2));
          const looksLikeSwitchIn = isSwitchInOp(op)
            || (altro > 0 && contrLav === 0 && contrDatLav === 0 && tfr === 0 && activeSwitchOutPool >= Math.max(1, totalBuyCost - 1.0));

          if (looksLikeSwitchIn) {
            const switchAmt = inv > 0 ? inv : Number((qty * uv).toFixed(2));
            insertTxStmt.run(
              portfolioId,
              'BUY',
              op.ticker,
              txDate,
              Number(qty.toFixed(6)),
              Number(uv.toFixed(6)),
              0,
              switchAmt,
              `[FP_OP_${yr}][FP_SWITCH_IN] ${labelPrefix} ${op.compartment} (Comp ${op.opDate})`
            );
            activeSwitchOutPool = Math.max(0, activeSwitchOutPool - switchAmt);
            currentUnitsByTicker[op.ticker] = (currentUnitsByTicker[op.ticker] || 0) + qty;
            continue;
          }

          // 8. Standard settled contributions
          const grossInflow = contrLav + contrDatLav + tfr + altro;
          const posCommission = Math.max(0, spese);
          if (grossInflow > 0) {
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
              `[FP_OP_${yr}] Vers. ${labelPrefix} ${op.compartment}${breakdownParts.length ? ' (' + breakdownParts.join(', ') + ')' : ''}`
            );
            simCash += depositAmt;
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
              `[FP_OP_${yr}] Vers. ${labelPrefix} ${op.compartment}`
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
            `[FP_OP_${yr}] ${labelPrefix} ${op.compartment} (Comp ${op.opDate})`
          );
          simCash -= totalBuyCost;
          currentUnitsByTicker[op.ticker] = (currentUnitsByTicker[op.ticker] || 0) + qty;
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

    // 4. If PDF statement reports a newer overall NAV ("Valore Posizione" at "Data Valore Quota")
    // and there is a single active compartment holding units, align its latest quote to the official NAV.
    if (statementMeta?.reportedPositionValue > 0 && statementMeta?.reportedNavDate) {
      const activeOpenTickers = Object.entries(currentUnitsByTicker).filter(([, q]) => Number(q) > 0.001);
      if (activeOpenTickers.length === 1) {
        const [activeTkr, activeQty] = activeOpenTickers[0];
        const latestInfo = latestByTicker[activeTkr];
        if (!latestInfo || statementMeta.reportedNavDate >= latestInfo.quoteDate) {
          const impliedNav = Number((Number(statementMeta.reportedPositionValue) / Number(activeQty)).toFixed(6));
          if (impliedNav > 0) {
            upsertQuoteStmt.run(activeTkr, statementMeta.reportedNavDate, impliedNav);
            const compName = latestInfo?.compartment || compartmentByTicker[activeTkr] || activeTkr.replace(/^FP_\d+_/, '');
            upsertAssetStmt.run(
              activeTkr,
              `${portfolio.name} - ${compName}`,
              currency,
              impliedNav,
              impliedNav,
              statementMeta.reportedNavDate
            );
          }
        }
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

function normalizeOperationRecord(raw, portfolioId) {
  const opLabel = raw.opLabel ? String(raw.opLabel).trim().slice(0, 80) : null;
  const employer = raw.employer ? String(raw.employer).trim().slice(0, 120) : null;
  const opType = String(raw.opType || mapOperationLabelToCode(opLabel) || 'CT').trim().toUpperCase().slice(0, 12) || 'CT';
  const opDate = normalizeItalianDateToIso(raw.opDate) || String(raw.opDate || '').trim();
  const isPending = Boolean(raw.isPending || String(raw.status || '').toUpperCase() === 'IN_CORSO' || String(raw.valDate || '').toUpperCase() === 'IN CORSO');
  const valDate = isPending
    ? opDate
    : (normalizeItalianDateToIso(raw.valDate) || resolveValuationDateIso(raw.valDate, opDate) || opDate);
  const year = parseInt(raw.year || (valDate ? valDate.slice(0, 4) : ''), 10);
  const compartment = normalizeCompartmentName(raw.compartment || (isPending ? 'IN_CORSO' : 'UNICO'));
  const contrLav = Number(raw.contrLav) || 0;
  const contrDatLav = Number(raw.contrDatLav) || 0;
  const tfr = Number(raw.tfr) || 0;
  const altro = Number(raw.altro) || 0;
  const uscite = Number(raw.uscite) || 0;
  const spese = Number(raw.spese) || 0;
  const units = Number(raw.units) || 0;
  const unitValue = Number(raw.unitValue) || 0;
  const investedAmount = (raw.investedAmount !== undefined && raw.investedAmount !== null && isFinite(Number(raw.investedAmount)))
    ? Number(raw.investedAmount)
    : Number((units * unitValue).toFixed(2));
  const status = isPending ? 'IN_CORSO' : String(raw.status || 'Abbinato').trim().slice(0, 40);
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
  if (!isFinite(units)) {
    throw new Error(`Numero quote non valido per ${compartment} del ${opDate}.`);
  }
  if (!isPending && units === 0 && spese <= 0 && (contrLav + contrDatLav + tfr) <= 0) {
    throw new Error(`Numero quote mancante per ${compartment} del ${opDate}.`);
  }
  if (!isPending && units !== 0 && (!isFinite(unitValue) || unitValue <= 0)) {
    throw new Error(`Valore quota non valido per ${compartment} del ${opDate}.`);
  }

  return {
    opType,
    opLabel,
    employer,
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
    unitValue: Number(Math.abs(unitValue).toFixed(6)),
    units: Number(Math.abs(units).toFixed(6)),
    actionType,
    status,
    isPending: isPending ? 1 : 0,
    rowHash: raw.rowHash || null
  };
}

function upsertAndSyncPensionOperations({ dbInstance, portfolioId, operations = [], replaceExistingForYears = true, statementMeta = null }) {
  if (!Array.isArray(operations) || operations.length === 0) {
    throw new Error('Inserisci almeno un movimento operativo valido.');
  }

  const normalizedBase = operations.map(raw => normalizeOperationRecord(raw, portfolioId));
  const normalized = assignRowHashes(normalizedBase);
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
        portfolio_id, op_type, op_label, employer, op_date, val_date, year, compartment, ticker,
        contr_lav, contr_dat_lav, tfr, altro, uscite, spese, invested_amount,
        unit_value, units, action_type, status, is_pending, row_hash
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const o of normalized) {
      insStmt.run(
        portfolioId,
        o.opType,
        o.opLabel,
        o.employer,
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
        o.actionType,
        o.status,
        o.isPending,
        o.rowHash
      );
    }

    if (statementMeta) {
      upsertPensionStatementMeta(dbInstance, portfolioId, statementMeta);
    }
  })();

  syncPensionAnnualTransactions(dbInstance, portfolioId);
  return getPensionOperations(dbInstance, portfolioId);
}

/**
 * Preview deduplication status before importing a PDF ("append" vs "reset").
 */
function previewPensionImportDedup(dbInstance, portfolioId, parsedOperations = []) {
  const existing = getPensionOperations(dbInstance, portfolioId);
  const existingHashed = assignRowHashes(existing.map(e => ({ ...e })));
  const existingHashes = new Set(existingHashed.map(e => e.rowHash));
  const pendingRows = existingHashed.filter(e => Boolean(e.isPending));
  const pendingSigMap = new Map();
  for (const p of pendingRows) {
    const sig = computePensionPendingSignature(p);
    if (!pendingSigMap.has(sig)) pendingSigMap.set(sig, []);
    pendingSigMap.get(sig).push(p);
  }

  const incomingHashed = assignRowHashes(parsedOperations.map(o => ({ ...o })));
  let newCount = 0;
  let duplicateCount = 0;
  let upgradeCount = 0;

  for (const op of incomingHashed) {
    if (existingHashes.has(op.rowHash)) {
      duplicateCount++;
      continue;
    }
    if (!op.isPending) {
      const sig = computePensionPendingSignature(op);
      const pendingList = pendingSigMap.get(sig);
      if (pendingList && pendingList.length > 0) {
        pendingList.shift();
        upgradeCount++;
        continue;
      }
    }
    newCount++;
  }

  return {
    existingCount: existing.length,
    incomingCount: incomingHashed.length,
    newCount,
    upgradeCount,
    duplicateCount
  };
}

/**
 * Imports parsed pension operations in either:
 * - mode='reset' ("Riparti da 0"): clears ALL prior pension snapshots, initial positions, operations, meta & transactions for this portfolio.
 * - mode='append' ("Aggiorna / Aggiungi solo nuovi"): inserts new rows, upgrades previously IN CORSO rows once settled, and skips duplicates.
 */
function importPensionOperations({ dbInstance, portfolioId, operations = [], statementMeta = null, mode = 'append' }) {
  if (!Array.isArray(operations) || operations.length === 0) {
    throw new Error('Nessuna operazione da importare.');
  }

  const normalizedIncoming = operations.map(raw => normalizeOperationRecord(raw, portfolioId));
  let insertedCount = 0;
  let upgradedCount = 0;
  let skippedCount = 0;

  dbInstance.transaction(() => {
    const insStmt = dbInstance.prepare(`
      INSERT INTO pension_operations (
        portfolio_id, op_type, op_label, employer, op_date, val_date, year, compartment, ticker,
        contr_lav, contr_dat_lav, tfr, altro, uscite, spese, invested_amount,
        unit_value, units, action_type, status, is_pending, row_hash
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    if (mode === 'reset') {
      dbInstance.prepare('DELETE FROM pension_operations WHERE portfolio_id = ?').run(portfolioId);
      dbInstance.prepare('DELETE FROM pension_annual_snapshots WHERE portfolio_id = ?').run(portfolioId);
      dbInstance.prepare('DELETE FROM pension_initial_positions WHERE portfolio_id = ?').run(portfolioId);
      dbInstance.prepare('DELETE FROM pension_statement_meta WHERE portfolio_id = ?').run(portfolioId);
      dbInstance.prepare('DELETE FROM transactions WHERE portfolioId = ?').run(portfolioId);
      dbInstance.prepare('DELETE FROM assets WHERE ticker LIKE ?').run(`FP_${portfolioId}_%`);
      dbInstance.prepare('UPDATE portfolios SET initialCash = 0, currentCash = 0 WHERE id = ?').run(portfolioId);

      const hashed = assignRowHashes(normalizedIncoming);
      for (const o of hashed) {
        insStmt.run(
          portfolioId, o.opType, o.opLabel, o.employer, o.opDate, o.valDate, o.year, o.compartment, o.ticker,
          o.contrLav, o.contrDatLav, o.tfr, o.altro, o.uscite, o.spese, o.investedAmount,
          o.unitValue, o.units, o.actionType, o.status, o.isPending, o.rowHash
        );
        insertedCount++;
      }
    } else {
      const existing = getPensionOperations(dbInstance, portfolioId);
      const existingRehashed = assignRowHashes(existing);
      const existingHashSet = new Set(existingRehashed.map(e => e.rowHash));
      const pendingBySig = new Map();
      const updHashStmt = dbInstance.prepare('UPDATE pension_operations SET row_hash = ? WHERE id = ?');

      for (const e of existingRehashed) {
        if (e.rowHash !== existing.find(x => x.id === e.id)?.rowHash) {
          updHashStmt.run(e.rowHash, e.id);
        }
        if (e.isPending) {
          const sig = computePensionPendingSignature(e);
          if (!pendingBySig.has(sig)) pendingBySig.set(sig, []);
          pendingBySig.get(sig).push(e);
        }
      }

      const updPendingStmt = dbInstance.prepare(`
        UPDATE pension_operations
        SET val_date = ?, year = ?, compartment = ?, ticker = ?,
            uscite = ?, spese = ?, invested_amount = ?, unit_value = ?, units = ?,
            action_type = ?, status = ?, is_pending = ?, row_hash = ?
        WHERE id = ?
      `);

      const incomingHashed = assignRowHashes(normalizedIncoming);
      for (const o of incomingHashed) {
        if (existingHashSet.has(o.rowHash)) {
          skippedCount++;
          continue;
        }
        if (!o.isPending) {
          const sig = computePensionPendingSignature(o);
          const pendingMatches = pendingBySig.get(sig);
          if (pendingMatches && pendingMatches.length > 0) {
            const targetRow = pendingMatches.shift();
            updPendingStmt.run(
              o.valDate, o.year, o.compartment, o.ticker,
              o.uscite, o.spese, o.investedAmount, o.unitValue, o.units,
              o.actionType, o.status, 0, o.rowHash,
              targetRow.id
            );
            existingHashSet.add(o.rowHash);
            upgradedCount++;
            continue;
          }
        }
        insStmt.run(
          portfolioId, o.opType, o.opLabel, o.employer, o.opDate, o.valDate, o.year, o.compartment, o.ticker,
          o.contrLav, o.contrDatLav, o.tfr, o.altro, o.uscite, o.spese, o.investedAmount,
          o.unitValue, o.units, o.actionType, o.status, o.isPending, o.rowHash
        );
        existingHashSet.add(o.rowHash);
        insertedCount++;
      }
    }

    if (statementMeta) {
      upsertPensionStatementMeta(dbInstance, portfolioId, statementMeta);
    }
  })();

  syncPensionAnnualTransactions(dbInstance, portfolioId);
  return {
    operations: getPensionOperations(dbInstance, portfolioId),
    statementMeta: getPensionStatementMeta(dbInstance, portfolioId),
    counts: { inserted: insertedCount, upgraded: upgradedCount, skipped: skippedCount }
  };
}

/**
 * Builds rich year-by-year Pension Fund KPIs & overall summary directly from operations,
 * excluding internal compartment switches from cash contributions/realized taxes,
 * separating Anticipazioni, Spese (incl. Prelievo spese - Avanzo), and In Corso amounts.
 */
function buildPensionYearlyKpis(dbInstance, portfolioId) {
  const operations = getPensionOperations(dbInstance, portfolioId);
  const statementMeta = getPensionStatementMeta(dbInstance, portfolioId);
  if (!operations || operations.length === 0) {
    return { summary: null, yearly: [], meta: statementMeta };
  }

  const ordered = [...operations].sort((a, b) => {
    const da = a.valDate || a.opDate || '';
    const db = b.valDate || b.opDate || '';
    if (da !== db) return da.localeCompare(db);
    const sa = (a.actionType === 'SELL' || isSwitchOutOp(a)) ? 0 : (isSwitchInOp(a) ? 2 : 1);
    const sb = (b.actionType === 'SELL' || isSwitchOutOp(b)) ? 0 : (isSwitchInOp(b) ? 2 : 1);
    if (sa !== sb) return sa - sb;
    return (a.id || 0) - (b.id || 0);
  });

  const byYear = new Map();
  let cumAderente = 0;
  let cumAzienda = 0;
  let cumTfr = 0;
  let cumAltro = 0;
  let cumSpese = 0;
  let cumInCorso = 0;

  const ensureYearBucket = (yr) => {
    if (!byYear.has(yr)) {
      byYear.set(yr, {
        year: yr,
        opsCount: 0,
        compartments: [],
        switches: [],
        aderente: 0,
        azienda: 0,
        tfr: 0,
        altro: 0,
        spese: 0,
        nettoVersatoAnno: 0,
        inCorsoAnno: 0,
        unitsDelta: 0,
        endUnitValue: 0
      });
    }
    return byYear.get(yr);
  };

  for (const op of ordered) {
    const yr = Number(op.year);
    const b = ensureYearBucket(yr);
    b.opsCount += 1;

    if (op.compartment && op.compartment !== 'IN_CORSO' && !b.compartments.includes(op.compartment)) {
      b.compartments.push(op.compartment);
    }

    const uv = Number(op.unitValue) || 0;
    const qty = Number(op.units) || 0;
    const speseVal = Number(op.spese) || 0;
    const inv = Number(op.investedAmount) || 0;

    if (op.isPending) {
      b.aderente += Number(op.contrLav) || 0;
      b.azienda += Number(op.contrDatLav) || 0;
      b.tfr += Number(op.tfr) || 0;
      b.inCorsoAnno += inv;
      b.nettoVersatoAnno += inv;
      cumAderente += Number(op.contrLav) || 0;
      cumAzienda += Number(op.contrDatLav) || 0;
      cumTfr += Number(op.tfr) || 0;
      cumInCorso += inv;
      continue;
    }

    if (uv > 0 && op.compartment !== 'IN_CORSO') {
      b.endUnitValue = uv;
    }

    const signedUnits = (op.actionType === 'SELL' ? -1 : 1) * qty;
    if (op.compartment !== 'IN_CORSO') {
      b.unitsDelta += signedUnits;
    }

    if (isSwitchOutOp(op)) {
      b.switches.push({ dir: 'OUT', compartment: op.compartment, amount: inv, units: qty });
      continue;
    }
    if (isSwitchInOp(op)) {
      b.switches.push({ dir: 'IN', compartment: op.compartment, amount: inv, units: qty });
      continue;
    }

    if (isFeeUnitsOp(op)) {
      const feeAmt = speseVal > 0 ? speseVal : inv;
      b.spese += feeAmt;
      b.nettoVersatoAnno -= feeAmt;
      cumSpese += feeAmt;
      continue;
    }

    if (isFeeRebateOp(op)) {
      b.spese += speseVal;
      b.nettoVersatoAnno -= speseVal;
      cumSpese += speseVal;
      continue;
    }

    const ad = Number(op.contrLav) || 0;
    const az = Number(op.contrDatLav) || 0;
    const tfrVal = Number(op.tfr) || 0;
    const altVal = Number(op.altro) || 0;

    b.aderente += ad;
    b.azienda += az;
    b.tfr += tfrVal;
    b.altro += altVal;
    b.spese += speseVal;
    const rowNet = (op.actionType === 'SELL' ? -inv : inv);
    b.nettoVersatoAnno += rowNet;

    cumAderente += ad;
    cumAzienda += az;
    cumTfr += tfrVal;
    cumAltro += altVal;
    cumSpese += speseVal;
  }

  const sortedYears = [...byYear.keys()].sort((a, b) => a - b);
  const runningCompUnits = {};
  const runningLastUv = {};
  let runCumNetto = 0;
  let runCumInCorso = 0;
  let prevEndPosVal = 0;

  const opsByYear = new Map();
  for (const op of ordered) {
    if (!opsByYear.has(op.year)) opsByYear.set(op.year, []);
    opsByYear.get(op.year).push(op);
  }

  const yearly = [];
  const latestStatementYear = sortedYears[sortedYears.length - 1];

  for (const yr of sortedYears) {
    const b = byYear.get(yr);
    for (const op of (opsByYear.get(yr) || [])) {
      if (op.isPending) continue;
      if (op.unitValue > 0 && op.compartment !== 'IN_CORSO') {
        runningLastUv[op.compartment] = Number(op.unitValue);
      }
      const signedQ = (op.actionType === 'SELL' ? -1 : 1) * (Number(op.units) || 0);
      runningCompUnits[op.compartment] = Number(((runningCompUnits[op.compartment] || 0) + signedQ).toFixed(6));
      if (Math.abs(runningCompUnits[op.compartment]) <= 0.05 && isSwitchOutOp(op)) {
        runningCompUnits[op.compartment] = 0;
      }
    }

    let endUnitsTotal = 0;
    let endPosVal = 0;
    const activeCompsAtEnd = [];
    for (const [comp, q] of Object.entries(runningCompUnits)) {
      if (q > 0.001) {
        activeCompsAtEnd.push(comp);
        endUnitsTotal += q;
        endPosVal += q * (runningLastUv[comp] || 0);
      }
    }

    if (yr === latestStatementYear && statementMeta?.reportedPositionValue > 0 && activeCompsAtEnd.length === 1 && endUnitsTotal > 0) {
      const latestNavDate = (opsByYear.get(yr) || []).filter(o => !o.isPending).map(o => o.valDate).sort().pop() || '';
      if (!statementMeta.reportedNavDate || statementMeta.reportedNavDate >= latestNavDate) {
        endPosVal = Number(statementMeta.reportedPositionValue);
        b.endUnitValue = Number((endPosVal / endUnitsTotal).toFixed(6));
      }
    }

    runCumNetto += b.nettoVersatoAnno;
    runCumInCorso += b.inCorsoAnno;
    const investedInUnitsCum = runCumNetto - runCumInCorso;
    const netFlowsInUnitsYear = b.nettoVersatoAnno - b.inCorsoAnno;
    const cumGain = endPosVal - investedInUnitsCum;
    const cumReturnPct = investedInUnitsCum > 0 ? (cumGain / investedInUnitsCum) * 100 : 0;
    const yearGain = (endPosVal - prevEndPosVal) - netFlowsInUnitsYear;
    prevEndPosVal = endPosVal;

    const switchSummary = b.switches.length > 0
      ? `${b.switches.filter(s => s.dir === 'OUT').map(s => s.compartment).join('+')} → ${b.switches.filter(s => s.dir === 'IN').map(s => s.compartment).join('+')}`
      : null;

    yearly.push({
      year: yr,
      opsCount: b.opsCount,
      compartments: activeCompsAtEnd.length > 0 ? activeCompsAtEnd : b.compartments,
      switchSummary,
      aderente: Number(b.aderente.toFixed(2)),
      azienda: Number(b.azienda.toFixed(2)),
      tfr: Number(b.tfr.toFixed(2)),
      altro: Number(b.altro.toFixed(2)),
      spese: Number(b.spese.toFixed(2)),
      nettoVersatoAnno: Number(b.nettoVersatoAnno.toFixed(2)),
      inCorsoAnno: Number(b.inCorsoAnno.toFixed(2)),
      unitsDelta: Number(b.unitsDelta.toFixed(3)),
      endUnits: Number(endUnitsTotal.toFixed(3)),
      endUnitValue: Number((b.endUnitValue || (endUnitsTotal > 0 ? endPosVal / endUnitsTotal : 0)).toFixed(4)),
      endPositionValue: Number(endPosVal.toFixed(2)),
      cumNettoInvestito: Number(runCumNetto.toFixed(2)),
      cumNettoInQuote: Number(investedInUnitsCum.toFixed(2)),
      cumGain: Number(cumGain.toFixed(2)),
      cumReturnPct: Number(cumReturnPct.toFixed(2)),
      yearGain: Number(yearGain.toFixed(2))
    });
  }

  const lastYearRow = yearly[yearly.length - 1];
  const grossContributed = Number((cumAderente + cumAzienda + cumTfr).toFixed(2));
  const nettoTotale = Number((grossContributed + cumAltro - cumSpese).toFixed(2));
  const nettoInQuote = Number((nettoTotale - cumInCorso).toFixed(2));
  const valorePosizioneQuote = lastYearRow ? lastYearRow.endPositionValue : 0;
  const rendimentoNetto = Number((valorePosizioneQuote - nettoInQuote).toFixed(2));
  const rendimentoPct = nettoInQuote > 0 ? Number(((rendimentoNetto / nettoInQuote) * 100).toFixed(2)) : 0;
  const valoreComplessivo = Number((valorePosizioneQuote + cumInCorso).toFixed(2));
  const portfolioRow = dbInstance.prepare('SELECT * FROM portfolios WHERE id = ?').get(portfolioId);
  const taxation = portfolioRow
    ? calculatePensionComposedTaxation(dbInstance, portfolioRow, { totalValue: valoreComplessivo })
    : null;

  return {
    meta: statementMeta,
    summary: {
      aderente: Number(cumAderente.toFixed(2)),
      azienda: Number(cumAzienda.toFixed(2)),
      tfr: Number(cumTfr.toFixed(2)),
      lordoVersato: grossContributed,
      anticipazioniAltro: Number(cumAltro.toFixed(2)),
      speseNette: Number(cumSpese.toFixed(2)),
      nettoTotale,
      inCorso: Number(cumInCorso.toFixed(2)),
      nettoInQuote,
      valorePosizioneQuote,
      valoreComplessivo,
      rendimentoNetto,
      rendimentoPct,
      quoteTotali: lastYearRow ? lastYearRow.endUnits : 0,
      reportedNavDate: statementMeta?.reportedNavDate || (ordered.filter(o => !o.isPending).map(o => o.valDate).pop() || null),
      totalOperations: operations.length,
      yearsCount: yearly.length
    },
    taxation,
    yearly
  };
}

/**
 * Calculates Italian complementary pension fund composed taxation:
 * - Pre-2007 tranche (up to 2006-12-31): separate IRPEF average rate (default 25%, typically 23%-27%) on net contributed capital (excluding already-taxed yields).
 * - Post-2007 tranche (from 2007-01-01): D.Lgs. 252/2005 rate 15% reduced by 0.30% per participation year after year 15 down to 9% (e.g. 2000->2026 = 11.70%, 2035 = 9.00%) on net contributed capital (excluding already-taxed yields).
 * Returns { isComposed: false } when no detailed operations exist so cash-only portfolios keep legacy flat fallback.
 */
function calculatePensionComposedTaxation(dbInstance, portfolio, { totalValue = 0, referenceYear = null } = {}) {
  if (!dbInstance || !portfolio || portfolio.type !== 'Pensione') {
    return { isComposed: false };
  }
  const ops = getPensionOperations(dbInstance, portfolio.id);
  if (!ops || ops.length === 0) {
    return { isComposed: false };
  }

  let preNet = 0.0;
  let postNet = 0.0;
  let earliestOpDate = '';

  for (const op of ops) {
    const compDate = String(op.opDate || op.valDate || '').slice(0, 10);
    if (compDate && (!earliestOpDate || compDate < earliestOpDate)) {
      earliestOpDate = compDate;
    }
    if (isSwitchOutOp(op) || isSwitchInOp(op)) continue;

    let netDelta = 0.0;
    if (isFeeUnitsOp(op)) {
      const feeAmt = Number(op.spese) > 0 ? Number(op.spese) : Number(op.investedAmount) || 0;
      netDelta = -feeAmt;
    } else if (isFeeRebateOp(op)) {
      netDelta = -(Number(op.spese) || 0);
    } else {
      const gross = (Number(op.contrLav) || 0) + (Number(op.contrDatLav) || 0) + (Number(op.tfr) || 0) + (Number(op.altro) || 0);
      const speseVal = Number(op.spese) || 0;
      netDelta = gross - speseVal;
    }

    if (compDate && compDate <= '2006-12-31') {
      preNet += netDelta;
    } else {
      postNet += netDelta;
    }
  }

  // If post-2007 withdrawals/anticipazioni ever exceeded post-2007 net capital, spill excess over to pre-2007
  if (postNet < 0) {
    preNet += postNet;
    postNet = 0;
  }
  preNet = Math.max(0, Number(preNet.toFixed(2)));
  postNet = Math.max(0, Number(postNet.toFixed(2)));

  const explicitEnroll = parseInt(portfolio.pensionEnrollmentYear, 10);
  const inferredEnroll = earliestOpDate ? parseInt(earliestOpDate.slice(0, 4), 10) : NaN;
  const fallbackStart = portfolio.startDate ? parseInt(String(portfolio.startDate).slice(0, 4), 10) : NaN;
  const refYear = Number.isInteger(referenceYear) ? referenceYear : new Date().getFullYear();
  const enrollmentYear = (Number.isInteger(explicitEnroll) && explicitEnroll >= 1970 && explicitEnroll <= 2100)
    ? explicitEnroll
    : ((Number.isInteger(inferredEnroll) && inferredEnroll >= 1970) ? inferredEnroll : (Number.isInteger(fallbackStart) ? fallbackStart : refYear));

  const participationYears = Math.max(0, refYear - enrollmentYear);
  const discountYears = Math.max(0, participationYears - 15);
  const post2007RatePct = Math.max(9.0, Math.min(15.0, Number((15.0 - discountYears * 0.30).toFixed(2))));

  const rawIrpef = portfolio.pensionIrpefRate;
  const pre2007RatePct = (rawIrpef !== undefined && rawIrpef !== null && rawIrpef !== '' && !isNaN(Number(rawIrpef)))
    ? Math.max(0.0, Math.min(60.0, Number(Number(rawIrpef).toFixed(2))))
    : 25.0;

  const preTax = Number((preNet * (pre2007RatePct / 100.0)).toFixed(2));
  const postTax = Number((postNet * (post2007RatePct / 100.0)).toFixed(2));
  const totalEstimatedTax = Number((preTax + postTax).toFixed(2));

  const navVal = Number(totalValue) || 0.0;
  const totalTaxableCapital = Number((preNet + postNet).toFixed(2));
  const alreadyTaxedYields = Number(Math.max(0.0, navVal - totalTaxableCapital).toFixed(2));
  const netValue = Number(Math.max(0.0, navVal - totalEstimatedTax).toFixed(2));
  const effectiveRateOnTaxablePct = totalTaxableCapital > 0
    ? Number(((totalEstimatedTax / totalTaxableCapital) * 100.0).toFixed(2))
    : 0.0;
  const effectiveRateOnNavPct = navVal > 0
    ? Number(((totalEstimatedTax / navVal) * 100.0).toFixed(2))
    : post2007RatePct;
  const postMinTax = Number((postNet * 0.09).toFixed(2));
  const projectedTotalMinTax = Number((preTax + postMinTax).toFixed(2));
  const fullDiscountYear = enrollmentYear + 35;

  const postFmt = `${post2007RatePct.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
  const preFmt = `${pre2007RatePct.toLocaleString('it-IT', { maximumFractionDigits: 2 })}%`;
  const navPctFmt = `${effectiveRateOnNavPct.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;

  return {
    isPension: true,
    isComposed: true,
    enrollmentYear,
    enrollmentDate: earliestOpDate || `${enrollmentYear}-01-01`,
    referenceYear: refYear,
    participationYears,
    fullDiscountYear,
    pre2007: {
      label: `${earliestOpDate ? earliestOpDate.split('-').reverse().join('/') : 'Ante-2007'} – 31/12/2006 (Tass. Separata IRPEF)`,
      taxableCapital: preNet,
      ratePct: pre2007RatePct,
      estimatedTax: preTax
    },
    post2007: {
      label: 'Dal 01/01/2007 (D.Lgs. 252/2005: 15%→9%)',
      taxableCapital: postNet,
      ratePct: post2007RatePct,
      minRatePct: 9.0,
      projectedMinYear: fullDiscountYear,
      projectedMinTax: postMinTax,
      estimatedTax: postTax
    },
    totalTaxableCapital,
    alreadyTaxedYields,
    totalEstimatedTax,
    projectedTotalMinTax,
    grossValue: navVal,
    netValue,
    effectiveRateOnTaxablePct,
    effectiveRateOnNavPct,
    taxRate: effectiveRateOnNavPct,
    taxRateFormatted: preNet > 0
      ? `${postFmt} Post-07 / ${preFmt} IRPEF (${navPctFmt} su NAV)`
      : `${postFmt} su cap. (${navPctFmt} su NAV)`
  };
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

/**
 * Extracts historical annual contribution baseline (ordinary vs voluntary/una-tantum)
 * plus current composed tax state for the Pension Projection Simulator.
 */
function analyzePensionContributionBaseline(dbInstance, portfolioId) {
  const portfolio = dbInstance.prepare('SELECT * FROM portfolios WHERE id = ?').get(portfolioId);
  if (!portfolio) return null;

  const ops = getPensionOperations(dbInstance, portfolioId);
  const kpis = buildPensionYearlyKpis(dbInstance, portfolioId);
  const summary = kpis?.summary || {};
  const composed = kpis?.taxation?.isComposed
    ? kpis.taxation
    : calculatePensionComposedTaxation(dbInstance, portfolio, { totalValue: Number(summary.valoreComplessivo || portfolio.totalValue || 0) });

  const byYear = new Map();
  for (const op of ops) {
    if (isSwitchOutOp(op) || isSwitchInOp(op)) continue;
    const yr = Number(op.year);
    if (!Number.isInteger(yr)) continue;
    if (!byYear.has(yr)) {
      byYear.set(yr, {
        year: yr,
        ordinaryAderente: 0,
        ordinaryAzienda: 0,
        ordinaryTfr: 0,
        ordinarySpese: 0,
        voluntaryNet: 0,
        anticipazioniAltro: 0
      });
    }
    const b = byYear.get(yr);
    const code = String(op.opType || '').toUpperCase();
    const isVoluntary = code === 'CU' || code === 'CV' || /una\s*tantum|volontari/i.test(op.opLabel || '');
    if (isFeeUnitsOp(op)) {
      b.ordinarySpese += Number(op.spese) > 0 ? Number(op.spese) : (Number(op.investedAmount) || 0);
    } else if (isFeeRebateOp(op)) {
      b.ordinarySpese += Number(op.spese) || 0;
    } else if (isVoluntary) {
      b.voluntaryNet += (Number(op.contrLav) || 0) + (Number(op.contrDatLav) || 0) + (Number(op.tfr) || 0) - (Number(op.spese) || 0);
    } else if (isAnticipazioneOp(op) || isStornoOp(op)) {
      b.anticipazioniAltro += Number(op.altro) || 0;
    } else {
      b.ordinaryAderente += Number(op.contrLav) || 0;
      b.ordinaryAzienda += Number(op.contrDatLav) || 0;
      b.ordinaryTfr += Number(op.tfr) || 0;
      b.ordinarySpese += Number(op.spese) || 0;
    }
  }

  const yearlyBreakdown = [...byYear.values()]
    .sort((a, b) => a.year - b.year)
    .map(b => {
      const ordinaryNet = Number((b.ordinaryAderente + b.ordinaryAzienda + b.ordinaryTfr - b.ordinarySpese).toFixed(2));
      const ordinaryDeductible = Number(Math.max(0, b.ordinaryAderente + b.ordinaryAzienda).toFixed(2));
      const voluntaryNet = Number(Math.max(0, b.voluntaryNet).toFixed(2));
      return {
        year: b.year,
        ordinaryAderente: Number(b.ordinaryAderente.toFixed(2)),
        ordinaryAzienda: Number(b.ordinaryAzienda.toFixed(2)),
        ordinaryTfr: Number(b.ordinaryTfr.toFixed(2)),
        ordinarySpese: Number(b.ordinarySpese.toFixed(2)),
        ordinaryNet,
        ordinaryDeductible,
        voluntaryNet,
        totalContributionNet: Number((ordinaryNet + voluntaryNet).toFixed(2))
      };
    });

  const avgLast = (n) => {
    const slice = yearlyBreakdown.slice(-n);
    if (slice.length === 0) return { years: [], count: 0, ordinaryNet: 0, ordinaryDeductible: 0, voluntaryNet: 0, totalNet: 0 };
    const sumOrd = slice.reduce((s, r) => s + r.ordinaryNet, 0);
    const sumDed = slice.reduce((s, r) => s + r.ordinaryDeductible, 0);
    const sumVol = slice.reduce((s, r) => s + r.voluntaryNet, 0);
    return {
      years: slice.map(r => r.year),
      count: slice.length,
      ordinaryNet: Number((sumOrd / slice.length).toFixed(2)),
      ordinaryDeductible: Number((sumDed / slice.length).toFixed(2)),
      voluntaryNet: Number((sumVol / slice.length).toFixed(2)),
      totalNet: Number(((sumOrd + sumVol) / slice.length).toFixed(2))
    };
  };

  const volActiveRows = yearlyBreakdown.filter(r => r.voluntaryNet > 0);
  const avgVoluntaryActive = volActiveRows.length > 0
    ? Number((volActiveRows.reduce((s, r) => s + r.voluntaryNet, 0) / volActiveRows.length).toFixed(2))
    : 0;

  // Estimate geometric annual return over recent years from NAV progression if available
  const yRows = kpis?.yearly || [];
  let estReturnPct = 4.0;
  if (yRows.length >= 2) {
    const recent = yRows.slice(-Math.min(10, yRows.length));
    const rates = [];
    for (let i = 1; i < recent.length; i++) {
      const prevVal = Number(recent[i - 1].endPositionValue) || 0;
      const curGain = Number(recent[i].yearGain) || 0;
      const curFlow = (Number(recent[i].nettoVersatoAnno) || 0) - (Number(recent[i].inCorsoAnno) || 0);
      const base = prevVal + curFlow * 0.5;
      if (base > 100) {
        const yrRate = (curGain / base) * 100;
        if (yrRate > -25 && yrRate < 35) rates.push(yrRate);
      }
    }
    if (rates.length > 0) {
      const mean = rates.reduce((a, b) => a + b, 0) / rates.length;
      estReturnPct = Number(Math.max(1.5, Math.min(8.5, mean)).toFixed(2));
    }
  }

  const currentGrossValue = Number((summary.valoreComplessivo ?? portfolio.totalValue ?? 0).toFixed(2));
  const currentYear = yRows.length > 0 ? Math.max(new Date().getFullYear(), yRows[yRows.length - 1].year) : new Date().getFullYear();

  return {
    portfolioId: portfolio.id,
    portfolioName: portfolio.name,
    currency: portfolio.currency || 'EUR',
    currentYear,
    currentGrossValue,
    currentQuoteValue: Number((summary.valorePosizioneQuote || currentGrossValue).toFixed(2)),
    currentInCorso: Number((summary.inCorso || 0).toFixed(2)),
    pre2007Capital: composed?.isComposed ? Number(composed.pre2007.taxableCapital.toFixed(2)) : 0,
    post2007Capital: composed?.isComposed
      ? Number(composed.post2007.taxableCapital.toFixed(2))
      : Number(Math.max(0, summary.nettoTotale || currentGrossValue).toFixed(2)),
    alreadyTaxedYields: composed?.isComposed
      ? Number(composed.alreadyTaxedYields.toFixed(2))
      : Number(Math.max(0, summary.rendimentoNetto || 0).toFixed(2)),
    enrollmentYear: composed?.isComposed
      ? composed.enrollmentYear
      : (portfolio.pensionEnrollmentYear || (yearlyBreakdown[0]?.year || currentYear)),
    pre2007RatePct: composed?.isComposed
      ? composed.pre2007.ratePct
      : (portfolio.pensionIrpefRate ?? 25.0),
    post2007RatePct: composed?.isComposed
      ? composed.post2007.ratePct
      : (portfolio.taxRate ?? 15.0),
    estimatedHistoricalReturnPct: estReturnPct,
    yearlyHistory: yearlyBreakdown.slice(-10),
    presets: {
      last1Y: avgLast(1),
      avg2Y: avgLast(2),
      avg3Y: avgLast(3),
      avg5Y: avgLast(5),
      avgVoluntaryActive
    }
  };
}

/**
 * Simulates year-by-year pension fund growth comparing Ordinary-only contributions vs Ordinary + Voluntary,
 * applying two-tier Italian pension fund taxation (Pre-2007 IRPEF separata + Post-2007 15%->9% on net contributed capital).
 */
function simulatePensionProjection(params = {}) {
  const startYear = parseInt(params.startYear, 10) || new Date().getFullYear();
  const horizonYears = Math.max(1, Math.min(45, parseInt(params.horizonYears, 10) || 10));
  const enrollmentYear = Math.max(1970, Math.min(2100, parseInt(params.enrollmentYear, 10) || startYear));

  const currentGross = Math.max(0, Number(params.currentGrossValue) || 0);
  const pre2007Cap = Math.max(0, Number(params.pre2007Capital) || 0);
  const post2007CapInit = Math.max(0, Number(params.post2007Capital) || 0);
  const preRatePct = Math.max(0, Math.min(60, Number(params.pre2007RatePct ?? 25.0)));

  const annualOrdinary = Math.max(0, Number(params.annualOrdinary) || 0);
  const annualVoluntary = Math.max(0, Number(params.annualVoluntary) || 0);
  const annualOrdinaryDeductible = params.annualOrdinaryDeductible !== undefined && params.annualOrdinaryDeductible !== null
    ? Math.max(0, Number(params.annualOrdinaryDeductible) || 0)
    : Number((annualOrdinary * 0.85).toFixed(2));

  const rPct = Math.max(-5, Math.min(20, Number(params.expectedReturnPct ?? 4.0)));
  const r = rPct / 100.0;
  const marginalIrpefPct = Math.max(0, Math.min(50, Number(params.marginalIrpefPct ?? 35.0)));
  const deductionCapEur = Math.max(0, Number(params.deductionCapEur ?? 5164.57));

  const computePostRate = (yr) => {
    const yrsIn = Math.max(0, yr - enrollmentYear);
    return Math.max(9.0, Math.min(15.0, Number((15.0 - Math.max(0, yrsIn - 15) * 0.30).toFixed(2))));
  };

  const preTaxFixed = Number((pre2007Cap * (preRatePct / 100.0)).toFixed(2));
  const evalScenarioState = (yr, grossVal, postCapVal) => {
    const postRatePct = computePostRate(yr);
    const postTax = Number((postCapVal * (postRatePct / 100.0)).toFixed(2));
    const totalTax = Number((preTaxFixed + postTax).toFixed(2));
    const netVal = Number(Math.max(0, grossVal - totalTax).toFixed(2));
    const yieldsExempt = Number(Math.max(0, grossVal - pre2007Cap - postCapVal).toFixed(2));
    return {
      gross: Number(grossVal.toFixed(2)),
      post2007Cap: Number(postCapVal.toFixed(2)),
      post2007RatePct: postRatePct,
      estimatedTax: totalTax,
      net: netVal,
      alreadyTaxedYields: yieldsExempt
    };
  };

  const roomForVoluntary = Math.max(0, deductionCapEur - annualOrdinaryDeductible);
  const deductibleVolPerYear = Math.min(annualVoluntary, roomForVoluntary);
  const annualIrpefSavingVol = Number((deductibleVolPerYear * (marginalIrpefPct / 100.0)).toFixed(2));

  let grossNoVol = currentGross;
  let postNoVol = post2007CapInit;
  let grossWithVol = currentGross;
  let postWithVol = post2007CapInit;

  const schedule = [{
    year: startYear,
    step: 0,
    seniorityYears: Math.max(0, startYear - enrollmentYear),
    post2007RatePct: computePostRate(startYear),
    withoutVoluntary: evalScenarioState(startYear, grossNoVol, postNoVol),
    withVoluntary: evalScenarioState(startYear, grossWithVol, postWithVol),
    cumVoluntaryContributed: 0,
    cumIrpefSavingVoluntary: 0,
    deltaGross: 0,
    deltaNet: 0
  }];

  for (let i = 1; i <= horizonYears; i++) {
    const yr = startYear + i;
    grossNoVol = (grossNoVol * (1 + r)) + annualOrdinary;
    postNoVol += annualOrdinary;

    grossWithVol = (grossWithVol * (1 + r)) + annualOrdinary + annualVoluntary;
    postWithVol += annualOrdinary + annualVoluntary;

    const noVolState = evalScenarioState(yr, grossNoVol, postNoVol);
    const withVolState = evalScenarioState(yr, grossWithVol, postWithVol);
    const cumVol = Number((annualVoluntary * i).toFixed(2));
    const cumIrpefSave = Number((annualIrpefSavingVol * i).toFixed(2));

    schedule.push({
      year: yr,
      step: i,
      seniorityYears: Math.max(0, yr - enrollmentYear),
      post2007RatePct: noVolState.post2007RatePct,
      withoutVoluntary: noVolState,
      withVoluntary: withVolState,
      cumVoluntaryContributed: cumVol,
      cumIrpefSavingVoluntary: cumIrpefSave,
      deltaGross: Number((withVolState.gross - noVolState.gross).toFixed(2)),
      deltaNet: Number((withVolState.net - noVolState.net).toFixed(2))
    });
  }

  const finalRow = schedule[schedule.length - 1];
  const cumVolContributed = finalRow.cumVoluntaryContributed;
  const cumIrpefSaving = finalRow.cumIrpefSavingVoluntary;
  const netOutOfPocket = Number(Math.max(0, cumVolContributed - cumIrpefSaving).toFixed(2));
  const deltaNet = finalRow.deltaNet;
  const deltaGross = finalRow.deltaGross;

  return {
    inputs: {
      startYear,
      targetYear: startYear + horizonYears,
      horizonYears,
      enrollmentYear,
      currentGross: Number(currentGross.toFixed(2)),
      pre2007Capital: Number(pre2007Cap.toFixed(2)),
      post2007Capital: Number(post2007CapInit.toFixed(2)),
      pre2007RatePct: preRatePct,
      annualOrdinary: Number(annualOrdinary.toFixed(2)),
      annualVoluntary: Number(annualVoluntary.toFixed(2)),
      annualOrdinaryDeductible: Number(annualOrdinaryDeductible.toFixed(2)),
      expectedReturnPct: rPct,
      marginalIrpefPct,
      deductionCapEur
    },
    schedule,
    summary: {
      baseYear: startYear,
      targetYear: startYear + horizonYears,
      targetPost2007RatePct: finalRow.post2007RatePct,
      withoutVoluntary: finalRow.withoutVoluntary,
      withVoluntary: finalRow.withVoluntary,
      deltaGross,
      deltaNet,
      deltaContributions: cumVolContributed,
      deltaTax: Number((finalRow.withVoluntary.estimatedTax - finalRow.withoutVoluntary.estimatedTax).toFixed(2)),
      extraYieldsGenerated: Number((deltaGross - cumVolContributed).toFixed(2)),
      annualIrpefSavingVoluntary: annualIrpefSavingVol,
      cumIrpefSavingVoluntary: cumIrpefSaving,
      netOutOfPocketVoluntary: netOutOfPocket,
      netAdvantageVsPocketPct: netOutOfPocket > 0 ? Number((((deltaNet - netOutOfPocket) / netOutOfPocket) * 100).toFixed(1)) : 0
    }
  };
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
  parseTelemacoDetailOperationsText,
  parseTelemacoPdfBuffer,
  getPensionAnnualSnapshots,
  getPensionOperations,
  getPensionInitialPositions,
  getPensionStatementMeta,
  upsertPensionStatementMeta,
  previewPensionImportDedup,
  importPensionOperations,
  buildPensionYearlyKpis,
  calculatePensionComposedTaxation,
  analyzePensionContributionBaseline,
  simulatePensionProjection,
  syncPensionAnnualTransactions,
  upsertAndSyncPensionAnnualSnapshots,
  deletePensionAnnualYear,
  upsertAndSyncPensionOperations,
  deletePensionOperationsYear,
  upsertAndSyncPensionInitialPositions,
  deletePensionInitialPosition,
  healOutdatedPensionSwitchPortfolios
};
