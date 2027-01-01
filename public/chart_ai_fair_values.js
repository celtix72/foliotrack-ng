/**
 * Shared helper for displaying AI Fair Value horizontal dashed lines (Bear / Base / Bull)
 * and the AI analysis execution date marker & informational pill along individual asset price charts.
 */
(function (global) {
  function resolveCurrencySymbol(currency) {
    const c = String(currency || 'EUR').toUpperCase();
    if (c === 'USD') return '$';
    if (c === 'GBP') return '£';
    if (c === 'CHF') return 'CHF';
    if (c === 'JPY') return '¥';
    return '€';
  }

  function formatShortPrice(val, currency) {
    const num = Number(val);
    if (!Number.isFinite(num)) return '-';
    const sym = resolveCurrencySymbol(currency);
    const decimals = num >= 1000 ? 0 : (num >= 100 ? 1 : 2);
    return `${sym} ${num.toLocaleString('it-IT', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
  }

  function matchExecutionDateIndex(points, executionDate) {
    if (!Array.isArray(points) || points.length === 0 || !executionDate) return -1;
    const cleanExec = String(executionDate).slice(0, 10);
    const exactIdx = points.findIndex((p) => p && String(p.date || '').slice(0, 10) === cleanExec);
    if (exactIdx !== -1) return exactIdx;

    const minDate = String(points[0].date || '').slice(0, 10);
    const maxDate = String(points[points.length - 1].date || '').slice(0, 10);
    const targetTime = new Date(`${cleanExec}T12:00:00Z`).getTime();
    if (Number.isNaN(targetTime)) return -1;

    // Allow snapping within +/- 5 days (handles weekends, holidays, or today's bar)
    const minTime = new Date(`${minDate}T12:00:00Z`).getTime();
    const maxTime = new Date(`${maxDate}T12:00:00Z`).getTime();
    const FIVE_DAYS_MS = 5 * 24 * 60 * 60 * 1000;
    if (targetTime < minTime - FIVE_DAYS_MS || targetTime > maxTime + FIVE_DAYS_MS) {
      return -1;
    }

    let bestIdx = -1;
    let bestDist = Infinity;
    for (let i = 0; i < points.length; i++) {
      const pDate = String(points[i]?.date || '').slice(0, 10);
      if (!pDate) continue;
      const dist = Math.abs(new Date(`${pDate}T12:00:00Z`).getTime() - targetTime);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return bestDist <= FIVE_DAYS_MS ? bestIdx : -1;
  }

  function buildOverlay(options = {}) {
    const {
      points = [],
      aiFairValue = null,
      currency = 'EUR',
      txMapByPointIndex = {},
      isDark = false
    } = options;

    const bearVal = Number(aiFairValue?.bear?.value);
    const baseVal = Number(aiFairValue?.base?.value);
    const bullVal = Number(aiFairValue?.bull?.value);

    const hasThreeFairValues = Boolean(
      aiFairValue &&
      Number.isFinite(bearVal) && bearVal > 0 &&
      Number.isFinite(baseVal) && baseVal > 0 &&
      Number.isFinite(bullVal) && bullVal > 0
    );

    if (!hasThreeFairValues || !Array.isArray(points) || points.length === 0) {
      return {
        active: false,
        matchIndex: -1,
        dataset: null,
        linesPlugin: null,
        pillPlugin: null,
        scaleBounds: null,
        formatTooltipLines: () => null,
        getAfterLabelLines: () => []
      };
    }

    const effCurrency = aiFairValue.currency || currency || 'EUR';
    const matchIndex = matchExecutionDateIndex(points, aiFairValue.executionDate);

    // Compute suggested Y bounds so all 3 dashed FV lines remain cleanly visible on the chart
    const validPrices = points.map((p) => Number(p?.close)).filter((v) => Number.isFinite(v) && v > 0);
    const minPrice = validPrices.length > 0 ? Math.min(...validPrices) : bearVal;
    const maxPrice = validPrices.length > 0 ? Math.max(...validPrices) : bullVal;
    const fvValues = [bearVal, baseVal, bullVal].filter((v) => v >= minPrice * 0.2 && v <= maxPrice * 4.0);
    let scaleBounds = null;
    if (fvValues.length > 0 && validPrices.length > 0) {
      const combinedMin = Math.min(minPrice, ...fvValues);
      const combinedMax = Math.max(maxPrice, ...fvValues);
      const span = Math.max(combinedMax - combinedMin, combinedMax * 0.05);
      scaleBounds = {
        suggestedMin: Math.max(0, combinedMin - span * 0.08),
        suggestedMax: combinedMax + span * 0.14
      };
    }

    const fvLevels = [
      { key: 'BULL', label: 'FV Bull', value: bullVal, color: '#10b981', bg: isDark ? 'rgba(6, 78, 59, 0.92)' : 'rgba(236, 253, 245, 0.96)', text: isDark ? '#6ee7b7' : '#047857' },
      { key: 'BASE', label: 'FV Base', value: baseVal, color: '#0ea5e9', bg: isDark ? 'rgba(12, 74, 110, 0.92)' : 'rgba(240, 249, 255, 0.96)', text: isDark ? '#7dd3fc' : '#0369a1' },
      { key: 'BEAR', label: 'FV Bear', value: bearVal, color: '#f97316', bg: isDark ? 'rgba(124, 45, 18, 0.92)' : 'rgba(255, 247, 237, 0.96)', text: isDark ? '#fdba74' : '#c2410c' }
    ];

    // Scatter/Point overlay anchored on price curve at the AI analysis execution date
    const markerData = points.map((_, idx) => {
      if (idx !== matchIndex) return null;
      let y = Number(points[idx]?.close);
      if (!Number.isFinite(y) || y <= 0) {
        y = baseVal;
      }
      return y;
    });

    const dataset = matchIndex >= 0
      ? {
          _isAiAnalysisMarker: true,
          label: 'Analisi IA (Fair Value)',
          data: markerData,
          borderColor: 'transparent',
          borderWidth: 0,
          showLine: false,
          pointRadius: markerData.map((v) => (v !== null ? 7 : 0)),
          pointHoverRadius: 10,
          pointBackgroundColor: '#7c3aed',
          pointBorderColor: '#ffffff',
          pointBorderWidth: 2,
          pointStyle: 'rectRot',
          order: 0
        }
      : null;

    // 1. Horizontal dashed lines plugin (drawn before datasets so price & markers stay crisp on top)
    const linesPlugin = {
      id: 'aiFairValueHorizontalLines',
      beforeDatasetsDraw(chart) {
        const yScale = chart.scales?.y;
        const area = chart.chartArea;
        if (!yScale || !area) return;
        const ctx = chart.ctx;

        ctx.save();
        fvLevels.forEach((lvl) => {
          const yPx = yScale.getPixelForValue(lvl.value);
          if (!Number.isFinite(yPx) || yPx < area.top - 2 || yPx > area.bottom + 2) return;

          ctx.beginPath();
          ctx.setLineDash([6, 4]);
          ctx.lineWidth = lvl.key === 'BASE' ? 1.8 : 1.4;
          ctx.strokeStyle = lvl.color;
          ctx.moveTo(area.left, yPx);
          ctx.lineTo(area.right, yPx);
          ctx.stroke();
        });
        ctx.restore();
      }
    };

    // 2. Right-edge FV tags + AI execution date pill (drawn after datasets so labels stay sharp)
    const pillPlugin = {
      id: 'aiFairValuePillPlugin',
      afterDatasetsDraw(chart) {
        const yScale = chart.scales?.y;
        const area = chart.chartArea;
        if (!yScale || !area) return;
        const ctx = chart.ctx;

        ctx.save();

        // A) Draw compact FV price tags on right edge of each dashed horizontal line (with anti-collision)
        const tagPositions = fvLevels
          .map((lvl) => ({
            ...lvl,
            rawY: yScale.getPixelForValue(lvl.value),
            tagText: `${lvl.label}: ${formatShortPrice(lvl.value, effCurrency)}`
          }))
          .filter((t) => Number.isFinite(t.rawY) && t.rawY >= area.top - 2 && t.rawY <= area.bottom + 2)
          .sort((a, b) => a.rawY - b.rawY);

        ctx.font = 'bold 9px "JetBrains Mono", monospace';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'right';

        let lastTagBottom = -Infinity;
        tagPositions.forEach((t) => {
          const tagH = 14;
          let drawY = Math.max(area.top + tagH / 2 + 1, Math.min(area.bottom - tagH / 2 - 1, t.rawY));
          if (drawY - tagH / 2 < lastTagBottom + 2) {
            drawY = Math.min(area.bottom - tagH / 2 - 1, lastTagBottom + 2 + tagH / 2);
          }
          const textW = ctx.measureText(t.tagText).width;
          const padX = 5;
          const boxW = textW + padX * 2;
          const boxX = area.right - boxW - 3;
          const boxY = drawY - tagH / 2;

          ctx.fillStyle = t.bg;
          ctx.strokeStyle = t.color;
          ctx.lineWidth = 1;
          ctx.beginPath();
          if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(boxX, boxY, boxW, tagH, 3);
          } else {
            ctx.rect(boxX, boxY, boxW, tagH);
          }
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = t.text;
          ctx.fillText(t.tagText, area.right - padX - 3, drawY);
          lastTagBottom = boxY + tagH;
        });

        // B) Draw AI analysis execution point pillow at matchIndex
        if (matchIndex >= 0) {
          const dsIndex = chart.data.datasets.findIndex((d) => d._isAiAnalysisMarker);
          const meta = dsIndex >= 0 ? chart.getDatasetMeta(dsIndex) : null;
          const el = meta?.data?.[matchIndex];
          const pos = el
            ? (el.tooltipPosition ? el.tooltipPosition() : { x: el.x, y: el.y })
            : null;

          if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
            const verdict = String(aiFairValue.verdict || 'IA').toUpperCase();
            const verTag = aiFairValue.promptVersion ? ` · ${aiFairValue.promptVersion}` : '';
            const shortDate = aiFairValue.executionDate
              ? `${aiFairValue.executionDate.slice(8, 10)}/${aiFairValue.executionDate.slice(5, 7)}/${aiFairValue.executionDate.slice(2, 4)}`
              : '';
            const line1 = `🤖 ${verdict}${verTag}${shortDate ? ` (${shortDate})` : ''}`;
            const line2 = `Bear ${formatShortPrice(bearVal, effCurrency)} | Base ${formatShortPrice(baseVal, effCurrency)} | Bull ${formatShortPrice(bullVal, effCurrency)}`;

            ctx.font = 'bold 9px "JetBrains Mono", monospace';
            const w1 = ctx.measureText(line1).width;
            ctx.font = '600 8.5px "JetBrains Mono", monospace';
            const w2 = ctx.measureText(line2).width;

            const padX = 7;
            const padY = 4;
            const pillW = Math.min(area.width - 12, Math.max(w1, w2) + padX * 2);
            const pillH = 29;

            // Avoid colliding with BUY/SELL pill on the same day if present
            const hasTxOnSameDay = Boolean(txMapByPointIndex && txMapByPointIndex[matchIndex]?.length);
            const txOnSameDay = hasTxOnSameDay ? (txMapByPointIndex[matchIndex].find((x) => x.type === 'BUY' || x.type === 'SELL') || txMapByPointIndex[matchIndex][0]) : null;
            const txPlacedBelow = Boolean(txOnSameDay && String(txOnSameDay.type || '').toUpperCase() === 'SELL');

            let placeBelow = (pos.y - area.top) < (pillH + 18);
            if (hasTxOnSameDay) {
              placeBelow = !txPlacedBelow;
              if (placeBelow && pos.y + 18 + pillH > area.bottom) placeBelow = false;
              if (!placeBelow && pos.y - 18 - pillH < area.top) placeBelow = true;
            }

            const rawPillX = pos.x - pillW / 2;
            const pillX = Math.max(area.left + 4, Math.min(area.right - pillW - 4, rawPillX));
            const offsetDist = hasTxOnSameDay ? 18 : 16;
            const rawPillY = placeBelow ? pos.y + offsetDist : pos.y - offsetDist - pillH;
            const pillY = Math.max(area.top + 3, Math.min(area.bottom - pillH - 3, rawPillY));

            // Leader line from diamond point to pillow
            const anchorY = placeBelow ? pillY : (pillY + pillH);
            const anchorX = Math.max(pillX + 6, Math.min(pillX + pillW - 6, pos.x));
            ctx.beginPath();
            ctx.setLineDash([2, 2]);
            ctx.strokeStyle = '#7c3aed';
            ctx.lineWidth = 1.25;
            ctx.moveTo(pos.x, pos.y);
            ctx.lineTo(anchorX, anchorY);
            ctx.stroke();
            ctx.setLineDash([]);

            // Pillow card background
            ctx.fillStyle = isDark ? 'rgba(76, 29, 149, 0.94)' : 'rgba(109, 40, 217, 0.94)';
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            if (typeof ctx.roundRect === 'function') {
              ctx.roundRect(pillX, pillY, pillW, pillH, 6);
            } else {
              ctx.rect(pillX, pillY, pillW, pillH);
            }
            ctx.fill();
            ctx.stroke();

            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 9px "JetBrains Mono", monospace';
            ctx.fillText(line1, pillX + padX, pillY + padY + 5);

            ctx.fillStyle = '#ede9fe';
            ctx.font = '600 8.5px "JetBrains Mono", monospace';
            ctx.fillText(line2, pillX + padX, pillY + padY + 17);
          }
        }

        ctx.restore();
      }
    };

    const formatTooltipLines = () => {
      const modelTag = aiFairValue.model ? ` · ${aiFairValue.model}` : '';
      const verTag = aiFairValue.promptVersion ? ` [${aiFairValue.promptVersion}]` : '';
      const bearDelta = aiFairValue.bear.delta && aiFairValue.bear.delta !== '-' ? ` (${aiFairValue.bear.delta})` : '';
      const baseDelta = aiFairValue.base.delta && aiFairValue.base.delta !== '-' ? ` (${aiFairValue.base.delta})` : '';
      const bullDelta = aiFairValue.bull.delta && aiFairValue.bull.delta !== '-' ? ` (${aiFairValue.bull.delta})` : '';
      return [
        ` 🤖 Analisi IA (${aiFairValue.executionDate || '-'})${modelTag}`,
        ` Verdetto: ${aiFairValue.verdict || '-'}${verTag}`,
        ` FV Bear: ${aiFairValue.bear.formatted || formatShortPrice(bearVal, effCurrency)}${bearDelta}`,
        ` FV Base: ${aiFairValue.base.formatted || formatShortPrice(baseVal, effCurrency)}${baseDelta}`,
        ` FV Bull: ${aiFairValue.bull.formatted || formatShortPrice(bullVal, effCurrency)}${bullDelta}`
      ];
    };

    const getAfterLabelLines = () => {
      if (!aiFairValue.verdictSummary) return [];
      const sum = String(aiFairValue.verdictSummary).trim();
      return sum ? [` Sintesi IA: ${sum.length > 110 ? `${sum.slice(0, 107)}...` : sum}`] : [];
    };

    return {
      active: true,
      matchIndex,
      aiFairValue,
      dataset,
      linesPlugin,
      pillPlugin,
      scaleBounds,
      formatTooltipLines,
      getAfterLabelLines
    };
  }

  const exported = {
    buildOverlay,
    matchExecutionDateIndex,
    formatShortPrice
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  if (global) {
    global.FolioTrackAiFairValues = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
