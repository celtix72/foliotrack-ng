/**
 * Shared horizontal mouse drag-to-select date range controller & Chart.js plugin
 * for FolioTrack performance charts.
 */
(function (global) {
  function pixelToSeriesIndex(chart, pixelX, seriesLen) {
    if (!chart || !seriesLen || seriesLen < 2) return 0;
    const xScale = chart.scales && chart.scales.x;
    if (xScale && typeof xScale.getValueForPixel === 'function') {
      const val = Math.round(Number(xScale.getValueForPixel(pixelX)));
      if (!isNaN(val)) {
        return Math.max(0, Math.min(seriesLen - 1, val));
      }
    }
    const area = chart.chartArea;
    if (!area || area.right <= area.left) return 0;
    const ratio = (pixelX - area.left) / (area.right - area.left);
    return Math.max(0, Math.min(seriesLen - 1, Math.round(ratio * (seriesLen - 1))));
  }

  function createBrushPlugin(state) {
    return {
      id: 'foliotrackRangeBrush',
      afterDraw(chart) {
        if (!state || !state.dragging || !chart.chartArea) return;
        const area = chart.chartArea;
        const x1 = Math.max(area.left, Math.min(area.right, Math.min(state.startX, state.curX)));
        const x2 = Math.max(area.left, Math.min(area.right, Math.max(state.startX, state.curX)));
        if (x2 - x1 < 2) return;

        const ctx = chart.ctx;
        ctx.save();
        ctx.fillStyle = 'rgba(16, 185, 129, 0.14)';
        ctx.fillRect(x1, area.top, x2 - x1, area.bottom - area.top);

        ctx.strokeStyle = '#10b981';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(x1, area.top);
        ctx.lineTo(x1, area.bottom);
        ctx.moveTo(x2, area.top);
        ctx.lineTo(x2, area.bottom);
        ctx.stroke();
        ctx.setLineDash([]);

        const series = typeof state.getSeries === 'function' ? state.getSeries() : [];
        if (Array.isArray(series) && series.length >= 2) {
          const i1 = pixelToSeriesIndex(chart, x1, series.length);
          const i2 = pixelToSeriesIndex(chart, x2, series.length);
          const d1 = series[Math.min(i1, i2)]?.date || '';
          const d2 = series[Math.max(i1, i2)]?.date || '';
          if (d1 && d2) {
            const labelText = `${d1} → ${d2}`;
            ctx.font = 'bold 10px "JetBrains Mono", monospace';
            const pillW = ctx.measureText(labelText).width + 14;
            const pillH = 20;
            const centerX = (x1 + x2) / 2;
            const pillX = Math.max(area.left + 2, Math.min(area.right - pillW - 2, centerX - pillW / 2));
            const pillY = area.top + 6;

            ctx.fillStyle = 'rgba(16, 185, 129, 0.95)';
            ctx.beginPath();
            if (typeof ctx.roundRect === 'function') {
              ctx.roundRect(pillX, pillY, pillW, pillH, 5);
            } else {
              ctx.rect(pillX, pillY, pillW, pillH);
            }
            ctx.fill();

            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(labelText, pillX + pillW / 2, pillY + pillH / 2);
          }
        }
        ctx.restore();
      }
    };
  }

  /**
   * Attaches non-duplicating mouse drag selection handlers onto a chart canvas.
   * Returns a Chart.js plugin to pass into the chart instance's plugins array.
   */
  function attach(canvas, config) {
    if (!canvas) return null;

    if (!canvas._ftBrushController) {
      const state = {
        dragging: false,
        startX: 0,
        curX: 0,
        getChart: config.getChart,
        getSeries: config.getSeries,
        onSelectRange: config.onSelectRange,
        onResetRange: config.onResetRange
      };

      canvas.style.cursor = 'crosshair';
      if (!canvas.getAttribute('title')) {
        canvas.setAttribute('title', 'Trascina con il mouse per selezionare un periodo; doppio clic per ripristinare');
      }

      const toCanvasX = (clientX) => {
        const rect = canvas.getBoundingClientRect();
        return clientX - rect.left;
      };

      canvas.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        const chart = typeof state.getChart === 'function' ? state.getChart() : null;
        const series = typeof state.getSeries === 'function' ? state.getSeries() : [];
        if (!chart || !chart.chartArea || !Array.isArray(series) || series.length < 2) return;

        const x = toCanvasX(e.clientX);
        const y = e.clientY - canvas.getBoundingClientRect().top;
        const area = chart.chartArea;
        if (x < area.left || x > area.right || y < area.top || y > area.bottom) return;

        e.preventDefault();
        state.dragging = true;
        state.startX = x;
        state.curX = x;
        chart.draw();
      });

      global.addEventListener('mousemove', (e) => {
        if (!state.dragging) return;
        const chart = typeof state.getChart === 'function' ? state.getChart() : null;
        if (!chart || !chart.chartArea) return;
        const area = chart.chartArea;
        state.curX = Math.max(area.left, Math.min(area.right, toCanvasX(e.clientX)));
        chart.draw();
      });

      global.addEventListener('mouseup', () => {
        if (!state.dragging) return;
        state.dragging = false;
        const chart = typeof state.getChart === 'function' ? state.getChart() : null;
        const series = typeof state.getSeries === 'function' ? state.getSeries() : [];
        const dx = Math.abs(state.curX - state.startX);

        if (chart) chart.draw();

        if (dx >= 10 && chart && Array.isArray(series) && series.length >= 2) {
          const i1 = pixelToSeriesIndex(chart, state.startX, series.length);
          const i2 = pixelToSeriesIndex(chart, state.curX, series.length);
          const startIdx = Math.min(i1, i2);
          const endIdx = Math.max(i1, i2);
          if (endIdx > startIdx && series[startIdx]?.date && series[endIdx]?.date) {
            if (typeof state.onSelectRange === 'function') {
              state.onSelectRange(series[startIdx].date, series[endIdx].date);
            }
          }
        }
      });

      canvas.addEventListener('dblclick', () => {
        if (typeof state.onResetRange === 'function') {
          state.onResetRange();
        }
      });

      canvas._ftBrushController = {
        state,
        plugin: createBrushPlugin(state)
      };
    } else {
      const st = canvas._ftBrushController.state;
      st.getChart = config.getChart;
      st.getSeries = config.getSeries;
      st.onSelectRange = config.onSelectRange;
      st.onResetRange = config.onResetRange;
    }

    return canvas._ftBrushController.plugin;
  }

  global.FolioTrackChartBrush = { attach, pixelToSeriesIndex };
})(typeof window !== 'undefined' ? window : globalThis);
