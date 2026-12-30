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

const HEADER_LINE_RE = /^(?:\(valori\s+in\s+euro\)|posizione\s+individuale|comparto|quota|%|n\.|quote|valore|posizione|individuale|a\s+fine)$/i;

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
    const isTotalRow = /^TOTALE\b/i.test(line);
    if (isPercentRow || isTotalRow) {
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
 * [quotaPct, units, unitValue, positionValue] (or partial 3-number blocks without quotaPct).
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
      // Fallback: 2-field total style (pct, value)
      if (pct !== null && units !== null && tokens[i + 2] === undefined) {
        blocks.push({ quotaPct: pct, units: null, unitValue: null, positionValue: units });
        i += 2;
        continue;
      }
    }

    // Case B: 3 numeric tokens without % (units, unitValue, positionValue)
    const n0 = parseItalianOrDecimalNumber(tokens[i]);
    const n1 = parseItalianOrDecimalNumber(tokens[i + 1]);
    const n2 = parseItalianOrDecimalNumber(tokens[i + 2]);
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
 * Parses TOTALE row tokens into ordered year totals.
 */
function parseTotalRowValues(tokens) {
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
      if (val !== null) {
        totals.push(val);
      }
    }
    i++;
  }
  return totals;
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
 * Parses raw copied text from an Italian pension fund annual statement table.
 * Supports single-year or multi-year tables (e.g. 2021 vs 2022, 2024 vs 2025 with switches).
 */
function parsePensionAnnualText(rawText) {
  const cleanText = String(rawText || '').trim();
  if (!cleanText) {
    return { success: false, error: 'Incolla i dati del prospetto annuale del fondo pensione.', years: [], entries: [], totalsByYear: {}, warnings: [] };
  }

  const years = extractYearsFromText(cleanText);
  if (years.length === 0) {
    return {
      success: false,
      error: 'Nessun anno rilevato nell\'intestazione (es. "Posizione individuale a fine 2021" o "2024").',
      years: [],
      entries: [],
      totalsByYear: {},
      warnings: []
    };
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
      years,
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

/**
 * Rebuilds FONDO_PENSIONE assets, year-end asset_quotes, and deterministic [FP_ANNUAL_YYYY] transactions
 * for the given pension portfolio from all rows saved in pension_annual_snapshots.
 */
function syncPensionAnnualTransactions(dbInstance, portfolioId) {
  const portfolio = dbInstance.prepare('SELECT * FROM portfolios WHERE id = ?').get(portfolioId);
  if (!portfolio) throw new Error('Portafoglio non trovato.');
  const currency = (portfolio.currency || 'EUR').toUpperCase();

  const snapshots = getPensionAnnualSnapshots(dbInstance, portfolioId);

  // Preserve non-annual user transactions, calculate baseline cash prior to annual entries
  const existingTxs = dbInstance.prepare(`
    SELECT * FROM transactions
    WHERE portfolioId = ?
      AND (notes IS NULL OR notes NOT LIKE '[FP_ANNUAL_%')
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
    // 1. Remove previously synthesized annual pension transactions
    dbInstance.prepare(`
      DELETE FROM transactions
      WHERE portfolioId = ? AND notes LIKE '[FP_ANNUAL_%'
    `).run(portfolioId);

    if (snapshots.length === 0) return;

    // 2. Determine latest unit_value and year per compartment ticker
    const latestByTicker = {};
    for (const s of snapshots) {
      const prev = latestByTicker[s.ticker];
      if (!prev || s.year >= prev.year) {
        latestByTicker[s.ticker] = s;
      }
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
      const qDate = `${latest.year}-12-31`;
      upsertAssetStmt.run(
        ticker,
        assetName,
        currency,
        Number(latest.unitValue) || 0,
        Number(latest.unitValue) || 0,
        qDate
      );
    }

    for (const s of snapshots) {
      const qDate = `${s.year}-12-31`;
      const uv = Number(s.unitValue) || 0;
      if (uv > 0) {
        upsertQuoteStmt.run(s.ticker, qDate, uv);
      }
    }

    // 3. Reconstruct annual chronological deltas (buys, sells/switches, net annual deposit)
    const years = [...new Set(snapshots.map(s => s.year))].sort((a, b) => a - b);
    const byYear = new Map();
    for (const s of snapshots) {
      if (!byYear.has(s.year)) byYear.set(s.year, []);
      byYear.get(s.year).push(s);
    }

    const insertTxStmt = dbInstance.prepare(`
      INSERT INTO transactions (
        portfolioId, type, assetTicker, date, quantity, price,
        commission, tax, exchangeRate, amount, notes
      ) VALUES (?, ?, ?, ?, ?, ?, 0.0, 0.0, 1.0, ?, ?)
    `);

    const currentUnitsByTicker = { ...manualUnitsByTicker };
    const lastUnitValueByTicker = {};
    let simCash = baselineCash;

    for (const yr of years) {
      const txDate = `${yr}-12-31`;
      const yearRows = byYear.get(yr) || [];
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
          const sellPrice = (target && target.unitValue > 0)
            ? target.unitValue
            : (lastUnitValueByTicker[tkr] || 0);
          sells.push({
            ticker: tkr,
            compartment: target?.compartment || tkr,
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

      // Apply sells/switches out first so cash is available for incoming compartments
      for (const s of sells) {
        insertTxStmt.run(
          portfolioId,
          'SELL',
          s.ticker,
          txDate,
          s.qty,
          s.price,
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

module.exports = {
  parseItalianOrDecimalNumber,
  normalizeCompartmentName,
  buildPensionCompartmentTicker,
  extractYearsFromText,
  parsePensionAnnualText,
  getPensionAnnualSnapshots,
  syncPensionAnnualTransactions,
  upsertAndSyncPensionAnnualSnapshots,
  deletePensionAnnualYear
};
