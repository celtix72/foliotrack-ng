/**
 * Shared helper for displaying DEPOSIT, WITHDRAWAL, and TRANSFER markers & tooltips
 * along portfolio value (NAV) Chart.js line charts.
 */
(function (global) {
  function fmtEurValue(val) {
    return new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(Number(val) || 0);
  }

  function indexCashFlows(series, cashFlows) {
    const byIdx = {};
    if (!Array.isArray(series) || series.length === 0) return byIdx;

    const idxByDate = {};
    series.forEach((s, idx) => {
      if (s && s.date) idxByDate[s.date] = idx;
      if (s && Array.isArray(s.cashFlows) && s.cashFlows.length > 0) {
        byIdx[idx] = s.cashFlows.slice();
      }
    });

    if (Object.keys(byIdx).length === 0 && Array.isArray(cashFlows)) {
      cashFlows.forEach((cf) => {
        if (!cf || !cf.date) return;
        let idx = idxByDate[cf.date];
        if (idx === undefined) {
          idx = series.findIndex((s) => s.date >= cf.date);
          if (idx < 0) idx = series.length - 1;
        }
        if (idx >= 0) {
          if (!byIdx[idx]) byIdx[idx] = [];
          byIdx[idx].push(cf);
        }
      });
    }
    return byIdx;
  }

  function buildOverlay(series, cashFlows, options = {}) {
    const isMobile = Boolean(options.isMobile);
    const byIdx = indexCashFlows(series, cashFlows);
    const hasMarkers = Object.keys(byIdx).length > 0;
    const dataPoints = [];
    const pointColors = [];
    const pointRadii = [];

    if (hasMarkers) {
      const dotR = isMobile ? 4.5 : 5.5;
      for (let i = 0; i < series.length; i++) {
        const list = byIdx[i];
        if (list && list.length > 0) {
          dataPoints.push(series[i].totalValue);
          pointRadii.push(dotR);
          const hasTransfer = list.some((x) => x.type === 'TRANSFER');
          const hasDep = list.some((x) => x.type === 'DEPOSIT');
          const hasWdr = list.some((x) => x.type === 'WITHDRAWAL');
          if (hasTransfer || (hasDep && hasWdr)) {
            pointColors.push('#8b5cf6');
          } else if (hasDep) {
            pointColors.push('#0ea5e9');
          } else {
            pointColors.push('#f97316');
          }
        } else {
          dataPoints.push(null);
          pointRadii.push(0);
          pointColors.push('transparent');
        }
      }
    }

    const dataset = hasMarkers
      ? {
          _isCashFlowOverlay: true,
          label: 'Depositi / Prelievi / Trasferimenti',
          data: dataPoints,
          yAxisID: options.yAxisID || 'y',
          borderColor: 'transparent',
          borderWidth: 0,
          showLine: false,
          pointRadius: pointRadii,
          pointHoverRadius: 8,
          pointBackgroundColor: pointColors,
          pointBorderColor: '#ffffff',
          pointBorderWidth: 2,
          pointStyle: 'circle',
          order: 0
        }
      : null;

    const formatBadge = (list) => {
      const net = list.reduce((sum, x) => sum + (Number(x.signedAmount) || 0), 0);
      const abs = Math.abs(net);
      const hasTransfer = list.some((x) => x.type === 'TRANSFER');
      const hasDep = list.some((x) => x.type === 'DEPOSIT');
      const hasWdr = list.some((x) => x.type === 'WITHDRAWAL');
      const valStr = abs >= 1000
        ? `${(abs / 1000).toFixed(abs >= 10000 ? 0 : 1)}k`
        : `${Math.round(abs)}`;
      if (hasTransfer || (hasDep && hasWdr)) {
        const sign = net > 0 ? '+' : (net < 0 ? '-' : '');
        return `⇄ ${sign}€${valStr}`;
      }
      return `${net >= 0 ? '+' : '-'}€${valStr}`;
    };

    const plugin = {
      id: 'foliotrackNavCashFlowMarkers',
      afterDatasetsDraw(chart) {
        if (!hasMarkers) return;
        const dsIndex = chart.data.datasets.findIndex((d) => d._isCashFlowOverlay);
        if (dsIndex < 0) return;
        const meta = chart.getDatasetMeta(dsIndex);
        if (!meta || !meta.data) return;

        const ctx = chart.ctx;
        const area = chart.chartArea;
        const minGap = isMobile ? 56 : 50;
        let lastDrawnX = -Infinity;

        ctx.save();
        ctx.font = `bold ${isMobile ? 8 : 9}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        meta.data.forEach((element, idx) => {
          const list = byIdx[idx];
          if (!list || list.length === 0) return;
          const pos = element.tooltipPosition ? element.tooltipPosition() : { x: element.x, y: element.y };
          if (!pos || isNaN(pos.x) || isNaN(pos.y)) return;
          if (Math.abs(pos.x - lastDrawnX) < minGap) return;

          const text = formatBadge(list);
          const pillW = ctx.measureText(text).width + 8;
          const pillH = isMobile ? 13 : 15;
          const rawX = Math.max(area.left + pillW / 2 + 2, Math.min(area.right - pillW / 2 - 2, pos.x));
          const placeBelow = (pos.y - area.top) < 24;
          const pillY = placeBelow ? pos.y + 14 : pos.y - 14;

          ctx.fillStyle = pointColors[idx] || '#0ea5e9';
          ctx.beginPath();
          if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(rawX - pillW / 2, pillY - pillH / 2, pillW, pillH, 4);
          } else {
            ctx.rect(rawX - pillW / 2, pillY - pillH / 2, pillW, pillH);
          }
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1;
          ctx.stroke();

          ctx.fillStyle = '#ffffff';
          ctx.fillText(text, rawX, pillY);
          lastDrawnX = rawX;
        });

        ctx.restore();
      }
    };

    const formatTooltipLines = (idx, showPortfolioName) => {
      const list = byIdx[idx];
      if (!list || list.length === 0) return null;
      return list.map((cf) => {
        const icon = cf.type === 'DEPOSIT' ? '📥' : (cf.type === 'WITHDRAWAL' ? '📤' : '🔄');
        const label = cf.type === 'DEPOSIT' ? 'Deposito' : (cf.type === 'WITHDRAWAL' ? 'Prelievo' : 'Trasferimento');
        const signStr = cf.signedAmount >= 0 ? `+${fmtEurValue(cf.amount)}` : `-${fmtEurValue(cf.amount)}`;
        const portTag = showPortfolioName && cf.portfolioName ? ` [${cf.portfolioName}]` : '';
        const noteTag = cf.notes ? ` — ${String(cf.notes).slice(0, 32)}` : '';
        return ` ${icon} ${label}: ${signStr}${portTag}${noteTag}`;
      });
    };

    return { hasMarkers, dataset, plugin, formatTooltipLines };
  }

  global.FolioTrackCashFlows = { buildOverlay };
})(typeof window !== 'undefined' ? window : globalThis);
