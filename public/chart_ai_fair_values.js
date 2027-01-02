/**
 * Shared helper for displaying AI Fair Value horizontal dashed lines (Bear / Base / Bull),
 * a compact verdict-only capsule on the AI execution date, and a distinctly styled floating
 * AI Analysis hover card (completely distinct from standard BUY/SELL/DIV transaction tooltips).
 */
(function (global) {
  const TOOLTIP_ELEMENT_ID = 'ft-ai-chart-tooltip';

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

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

  function getVerdictTheme(verdict) {
    const v = String(verdict || '').toUpperCase().trim();
    if (v === 'STRONG BUY') {
      return { dot: '#10b981', badgeBg: '#059669', badgeText: '#ffffff', label: 'STRONG BUY' };
    }
    if (v === 'BUY') {
      return { dot: '#34d399', badgeBg: '#10b981', badgeText: '#ffffff', label: 'BUY' };
    }
    if (v === 'ACCUMULATE') {
      return { dot: '#fbbf24', badgeBg: '#d97706', badgeText: '#ffffff', label: 'ACCUMULATE' };
    }
    if (v === 'HOLD') {
      return { dot: '#38bdf8', badgeBg: '#0284c7', badgeText: '#ffffff', label: 'HOLD' };
    }
    if (v === 'WATCHLIST') {
      return { dot: '#94a3b8', badgeBg: '#475569', badgeText: '#ffffff', label: 'WATCHLIST' };
    }
    if (v === 'SELL') {
      return { dot: '#fb7185', badgeBg: '#e11d48', badgeText: '#ffffff', label: 'SELL' };
    }
    return { dot: '#c4b5fd', badgeBg: '#6d28d9', badgeText: '#ffffff', label: v || 'IA' };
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

  function getOrCreateFloatingTooltip() {
    if (typeof document === 'undefined' || !document.body) return null;
    let el = document.getElementById(TOOLTIP_ELEMENT_ID);
    if (!el) {
      el = document.createElement('div');
      el.id = TOOLTIP_ELEMENT_ID;
      el.setAttribute('role', 'tooltip');
      el.style.cssText = [
        'position:fixed',
        'z-index:9999',
        'pointer-events:none',
        'display:none',
        'min-width:250px',
        'max-width:320px',
        'border-radius:12px',
        'overflow:hidden',
        'box-shadow:0 18px 40px -10px rgba(76, 29, 149, 0.45), 0 4px 12px rgba(0,0,0,0.2)',
        'font-family:Inter,system-ui,-apple-system,sans-serif',
        'transition:opacity 0.12s ease'
      ].join(';');
      document.body.appendChild(el);
    }
    return el;
  }

  function hideFloatingTooltip() {
    if (typeof document === 'undefined') return;
    const el = document.getElementById(TOOLTIP_ELEMENT_ID);
    if (el) {
      el.style.display = 'none';
      el.innerHTML = '';
    }
  }

  function renderFloatingTooltipHtml(aiFairValue, effCurrency, isDark) {
    const vTheme = getVerdictTheme(aiFairValue.verdict);
    const execDate = aiFairValue.executionDate
      ? `${aiFairValue.executionDate.slice(8, 10)}/${aiFairValue.executionDate.slice(5, 7)}/${aiFairValue.executionDate.slice(0, 4)}`
      : '-';
    const promptVer = aiFairValue.promptVersion
      ? `<span style="padding:1px 6px;border-radius:999px;background:rgba(255,255,255,0.18);color:#ede9fe;font-size:9px;font-weight:700;font-family:'JetBrains Mono',monospace;">${escapeHtml(aiFairValue.promptVersion)}</span>`
      : '';

    const cardBg = isDark ? '#181424' : '#ffffff';
    const cardBorder = isDark ? 'rgba(139, 92, 246, 0.45)' : 'rgba(109, 40, 217, 0.28)';
    const textMain = isDark ? '#f3f4f6' : '#111827';
    const textMuted = isDark ? '#a1a1aa' : '#6b7280';
    const boxBg = isDark ? 'rgba(255,255,255,0.04)' : '#f8fafc';
    const boxBorder = isDark ? 'rgba(255,255,255,0.08)' : '#e2e8f0';

    const fvCards = [
      {
        title: 'BEAR',
        accent: '#f97316',
        val: aiFairValue.bear?.formatted || formatShortPrice(aiFairValue.bear?.value, effCurrency),
        delta: aiFairValue.bear?.delta && aiFairValue.bear.delta !== '-' ? aiFairValue.bear.delta : '',
        mult: aiFairValue.bear?.multiple && aiFairValue.bear.multiple !== '-' ? aiFairValue.bear.multiple : ''
      },
      {
        title: 'BASE',
        accent: '#0ea5e9',
        val: aiFairValue.base?.formatted || formatShortPrice(aiFairValue.base?.value, effCurrency),
        delta: aiFairValue.base?.delta && aiFairValue.base.delta !== '-' ? aiFairValue.base.delta : '',
        mult: aiFairValue.base?.multiple && aiFairValue.base.multiple !== '-' ? aiFairValue.base.multiple : ''
      },
      {
        title: 'BULL',
        accent: '#10b981',
        val: aiFairValue.bull?.formatted || formatShortPrice(aiFairValue.bull?.value, effCurrency),
        delta: aiFairValue.bull?.delta && aiFairValue.bull.delta !== '-' ? aiFairValue.bull.delta : '',
        mult: aiFairValue.bull?.multiple && aiFairValue.bull.multiple !== '-' ? aiFairValue.bull.multiple : ''
      }
    ].map((c) => `
      <div style="background:${boxBg};border:1px solid ${boxBorder};border-top:2.5px solid ${c.accent};border-radius:8px;padding:5px 6px;min-width:0;text-align:center;">
        <div style="font-size:8.5px;font-weight:800;letter-spacing:0.06em;color:${c.accent};font-family:'JetBrains Mono',monospace;">${c.title}</div>
        <div style="font-size:11px;font-weight:800;color:${textMain};font-family:'JetBrains Mono',monospace;margin-top:2px;white-space:nowrap;">${escapeHtml(c.val)}</div>
        ${c.delta ? `<div style="font-size:9px;font-weight:700;color:${textMuted};font-family:'JetBrains Mono',monospace;margin-top:1px;">${escapeHtml(c.delta)}</div>` : ''}
        ${c.mult ? `<div style="font-size:8px;color:${textMuted};font-family:'JetBrains Mono',monospace;">${escapeHtml(c.mult)}</div>` : ''}
      </div>
    `).join('');

    const summaryText = aiFairValue.verdictSummary ? String(aiFairValue.verdictSummary).trim() : '';
    const shortSummary = summaryText.length > 140 ? `${summaryText.slice(0, 137)}...` : summaryText;
    const modelStr = aiFairValue.model ? String(aiFairValue.model).trim() : '';

    return `
      <div style="background:${cardBg};border:1.5px solid ${cardBorder};border-radius:12px;overflow:hidden;">
        <div style="background:linear-gradient(135deg,#4c1d95 0%,#6d28d9 100%);padding:7px 10px;display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <div style="display:flex;align-items:center;gap:6px;min-width:0;">
            <span style="font-size:12px;line-height:1;">🤖</span>
            <div style="min-width:0;">
              <div style="font-size:9.5px;font-weight:800;letter-spacing:0.06em;color:#ffffff;font-family:'JetBrains Mono',monospace;text-transform:uppercase;">Analisi IA · Fair Value</div>
              <div style="font-size:9px;color:#ddd6fe;font-family:'JetBrains Mono',monospace;">Eseguita il ${escapeHtml(execDate)}</div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:4px;flex-shrink:0;">
            ${promptVer}
            <span style="padding:2px 7px;border-radius:999px;background:${vTheme.badgeBg};color:${vTheme.badgeText};font-size:9.5px;font-weight:800;letter-spacing:0.04em;font-family:'JetBrains Mono',monospace;border:1px solid rgba(255,255,255,0.35);">${escapeHtml(vTheme.label)}</span>
          </div>
        </div>
        <div style="padding:8px 10px;display:flex;flex-direction:column;gap:7px;">
          <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;">
            ${fvCards}
          </div>
          ${shortSummary ? `
            <div style="font-size:10.5px;line-height:1.35;color:${textMain};padding:5px 7px;border-radius:7px;background:${boxBg};border-left:2.5px solid #7c3aed;">
              ${escapeHtml(shortSummary)}
            </div>
          ` : ''}
          ${modelStr ? `
            <div style="display:flex;align-items:center;justify-content:space-between;font-size:9px;color:${textMuted};font-family:'JetBrains Mono',monospace;padding-top:2px;border-top:1px solid ${boxBorder};">
              <span>Modello: ${escapeHtml(modelStr)}</span>
              <span>3 Scenari FV</span>
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }

  function showFloatingTooltipAt(canvas, hitbox, aiFairValue, effCurrency, isDark) {
    const el = getOrCreateFloatingTooltip();
    if (!el || !canvas || !hitbox) return;

    el.innerHTML = renderFloatingTooltipHtml(aiFairValue, effCurrency, isDark);
    el.style.display = 'block';

    const rect = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
    const anchorClientX = rect.left + hitbox.x + hitbox.w / 2;
    const anchorTopClientY = rect.top + hitbox.y;
    const anchorBottomClientY = rect.top + hitbox.y + hitbox.h;

    const tipRect = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 280, height: 150 };
    const tipW = tipRect.width || 280;
    const tipH = tipRect.height || 150;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 768;

    let left = anchorClientX - tipW / 2;
    left = Math.max(8, Math.min(vw - tipW - 8, left));

    let top = anchorTopClientY - tipH - 10;
    if (top < 8) {
      top = Math.min(vh - tipH - 8, anchorBottomClientY + 10);
    }

    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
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
      hideFloatingTooltip();
      return {
        active: false,
        matchIndex: -1,
        dataset: null,
        linesPlugin: null,
        pillPlugin: null,
        scaleBounds: null,
        isPointerOverAiTarget: () => false
      };
    }

    const effCurrency = aiFairValue.currency || currency || 'EUR';
    const matchIndex = matchExecutionDateIndex(points, aiFairValue.executionDate);
    const vTheme = getVerdictTheme(aiFairValue.verdict);

    // Expand Y bounds cleanly so all 3 dashed Fair Value lines remain visible on the chart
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

    const markerData = points.map((_, idx) => {
      if (idx !== matchIndex) return null;
      let y = Number(points[idx]?.close);
      if (!Number.isFinite(y) || y <= 0) y = baseVal;
      return y;
    });

    const dataset = matchIndex >= 0
      ? {
          _isAiAnalysisMarker: true,
          label: 'Analisi IA',
          data: markerData,
          borderColor: 'transparent',
          borderWidth: 0,
          showLine: false,
          pointRadius: markerData.map((v) => (v !== null ? 7 : 0)),
          pointHoverRadius: 10,
          pointBackgroundColor: '#6d28d9',
          pointBorderColor: '#ffffff',
          pointBorderWidth: 2,
          pointStyle: 'rectRot',
          order: 0
        }
      : null;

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

    let activePointerOverAi = false;

    const isInsideAiHitbox = (chart, mx, my) => {
      const hb = chart?._aiFvHitbox;
      if (!hb) return false;
      const inPill = mx >= hb.x - 5 && mx <= hb.x + hb.w + 5 && my >= hb.y - 5 && my <= hb.y + hb.h + 5;
      const dx = mx - hb.pointX;
      const dy = my - hb.pointY;
      const nearPoint = (dx * dx + dy * dy) <= 16 * 16;
      return inPill || nearPoint;
    };

    const pillPlugin = {
      id: 'aiFairValuePillPlugin',
      afterInit(chart) {
        const canvas = chart.canvas;
        if (!canvas || typeof canvas.addEventListener !== 'function') return;

        const onMouseMove = (evt) => {
          const rect = canvas.getBoundingClientRect();
          const mx = evt.clientX - rect.left;
          const my = evt.clientY - rect.top;
          const hit = isInsideAiHitbox(chart, mx, my);

          if (hit) {
            if (!activePointerOverAi) {
              activePointerOverAi = true;
              canvas.style.cursor = 'pointer';
              if (chart.tooltip && typeof chart.tooltip.setActiveElements === 'function') {
                chart.tooltip.setActiveElements([], { x: mx, y: my });
                chart.update('none');
              }
            }
            showFloatingTooltipAt(canvas, chart._aiFvHitbox, aiFairValue, effCurrency, isDark);
          } else if (activePointerOverAi) {
            activePointerOverAi = false;
            canvas.style.cursor = '';
            hideFloatingTooltip();
          }
        };

        const onMouseLeave = () => {
          if (activePointerOverAi) {
            activePointerOverAi = false;
            canvas.style.cursor = '';
            hideFloatingTooltip();
          }
        };

        const onClick = (evt) => {
          const rect = canvas.getBoundingClientRect();
          const mx = evt.clientX - rect.left;
          const my = evt.clientY - rect.top;
          if (isInsideAiHitbox(chart, mx, my)) {
            activePointerOverAi = true;
            showFloatingTooltipAt(canvas, chart._aiFvHitbox, aiFairValue, effCurrency, isDark);
          } else if (activePointerOverAi) {
            activePointerOverAi = false;
            hideFloatingTooltip();
          }
        };

        canvas.addEventListener('mousemove', onMouseMove);
        canvas.addEventListener('mouseleave', onMouseLeave);
        canvas.addEventListener('click', onClick);
        chart._aiFvCleanup = () => {
          canvas.removeEventListener('mousemove', onMouseMove);
          canvas.removeEventListener('mouseleave', onMouseLeave);
          canvas.removeEventListener('click', onClick);
          activePointerOverAi = false;
          canvas.style.cursor = '';
          hideFloatingTooltip();
        };
      },
      beforeDestroy(chart) {
        if (typeof chart._aiFvCleanup === 'function') {
          chart._aiFvCleanup();
          delete chart._aiFvCleanup;
        }
        delete chart._aiFvHitbox;
      },
      afterDatasetsDraw(chart) {
        const yScale = chart.scales?.y;
        const area = chart.chartArea;
        if (!yScale || !area) return;
        const ctx = chart.ctx;

        ctx.save();

        // A) Draw compact FV price tags on right edge of each dashed horizontal line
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

        // B) Draw compact verdict-only capsule on the AI execution date (details appear only on hover)
        if (matchIndex >= 0) {
          const dsIndex = chart.data.datasets.findIndex((d) => d._isAiAnalysisMarker);
          const meta = dsIndex >= 0 ? chart.getDatasetMeta(dsIndex) : null;
          const el = meta?.data?.[matchIndex];
          const pos = el
            ? (el.tooltipPosition ? el.tooltipPosition() : { x: el.x, y: el.y })
            : null;

          if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
            const labelText = `IA · ${vTheme.label}`;
            ctx.font = 'bold 9.5px "JetBrains Mono", monospace';
            const textW = ctx.measureText(labelText).width;
            const dotRadius = 3;
            const dotGap = 5;
            const padX = 7;
            const pillW = Math.min(area.width - 12, padX * 2 + dotRadius * 2 + dotGap + textW);
            const pillH = 18;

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
            const offsetDist = hasTxOnSameDay ? 18 : 15;
            const rawPillY = placeBelow ? pos.y + offsetDist : pos.y - offsetDist - pillH;
            const pillY = Math.max(area.top + 3, Math.min(area.bottom - pillH - 3, rawPillY));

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

            // Stadium capsule with violet background & bright border (distinct from rectangular BUY/SELL pills)
            ctx.fillStyle = isDark ? '#3b0764' : '#4c1d95';
            ctx.strokeStyle = '#c4b5fd';
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            if (typeof ctx.roundRect === 'function') {
              ctx.roundRect(pillX, pillY, pillW, pillH, pillH / 2);
            } else {
              ctx.rect(pillX, pillY, pillW, pillH);
            }
            ctx.fill();
            ctx.stroke();

            // Colored verdict dot
            const dotX = pillX + padX + dotRadius;
            const dotY = pillY + pillH / 2;
            ctx.fillStyle = vTheme.dot;
            ctx.beginPath();
            if (typeof ctx.arc === 'function') {
              ctx.arc(dotX, dotY, dotRadius, 0, Math.PI * 2);
            } else {
              ctx.rect(dotX - dotRadius, dotY - dotRadius, dotRadius * 2, dotRadius * 2);
            }
            ctx.fill();

            // Verdict text only
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(labelText, dotX + dotRadius + dotGap, dotY);

            chart._aiFvHitbox = {
              x: pillX,
              y: pillY,
              w: pillW,
              h: pillH,
              pointX: pos.x,
              pointY: pos.y
            };
          }
        } else {
          delete chart._aiFvHitbox;
        }

        ctx.restore();
      }
    };

    return {
      active: true,
      matchIndex,
      aiFairValue,
      dataset,
      linesPlugin,
      pillPlugin,
      scaleBounds,
      isPointerOverAiTarget: () => activePointerOverAi,
      renderFloatingTooltipHtml: () => renderFloatingTooltipHtml(aiFairValue, effCurrency, isDark),
      hideFloatingTooltip
    };
  }

  const exported = {
    buildOverlay,
    matchExecutionDateIndex,
    formatShortPrice,
    renderFloatingTooltipHtml,
    hideFloatingTooltip
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  if (global) {
    global.FolioTrackAiFairValues = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
