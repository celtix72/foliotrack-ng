/**
 * Shared horizontal drag-to-select date range & pinch-zoom controller + Chart.js plugin
 * for FolioTrack performance charts (Desktop mouse, Touch/Mobile, Trackpad pinch).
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
   * Attaches non-duplicating mouse, touch, and pinch/ctrl+wheel selection handlers onto a chart canvas.
   * Returns a Chart.js plugin to pass into the chart instance's plugins array.
   */
  function attach(canvas, config) {
    if (!canvas) return null;

    if (!canvas._ftBrushController) {
      const state = {
        dragging: false,
        startX: 0,
        curX: 0,
        touchCandidate: false,
        touchStartX: 0,
        touchStartY: 0,
        lastTapAt: 0,
        wheelTimer: null,
        getChart: config.getChart,
        getSeries: config.getSeries,
        onSelectRange: config.onSelectRange,
        onResetRange: config.onResetRange
      };

      if (canvas.style) {
        canvas.style.cursor = 'crosshair';
        canvas.style.touchAction = 'pan-y';
      }
      if (!canvas.getAttribute('title')) {
        canvas.setAttribute('title', 'Trascina con il mouse per selezionare un periodo; doppio clic per ripristinare');
      }

      const toCanvasPoint = (clientX, clientY) => {
        const rect = canvas.getBoundingClientRect();
        return {
          x: clientX - rect.left,
          y: clientY - rect.top
        };
      };

      const isNearPlotArea = (x, y, area) => {
        if (!area) return false;
        const tolX = 14;
        const tolY = 10;
        return x >= area.left - tolX && x <= area.right + tolX && y >= area.top - tolY && y <= area.bottom + tolY;
      };

      const clampPlotX = (x, area) => Math.max(area.left, Math.min(area.right, x));

      const safeRedraw = (chart) => {
        if (!chart) return;
        try {
          chart.draw();
        } catch (_) {
          // Ignore transient draw calls during chart teardown/resize
        }
      };

      const commitSelection = () => {
        if (!state.dragging) return;
        state.dragging = false;
        const chart = typeof state.getChart === 'function' ? state.getChart() : null;
        const series = typeof state.getSeries === 'function' ? state.getSeries() : [];
        const dx = Math.abs(state.curX - state.startX);

        safeRedraw(chart);

        if (dx >= 8 && chart && Array.isArray(series) && series.length >= 2) {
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
      };

      canvas.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        const chart = typeof state.getChart === 'function' ? state.getChart() : null;
        const series = typeof state.getSeries === 'function' ? state.getSeries() : [];
        if (!chart || !chart.chartArea || !Array.isArray(series) || series.length < 2) return;

        const pt = toCanvasPoint(e.clientX, e.clientY);
        const area = chart.chartArea;
        if (!isNearPlotArea(pt.x, pt.y, area)) return;

        e.preventDefault();
        e.stopPropagation();
        const clampedX = clampPlotX(pt.x, area);
        state.dragging = true;
        state.startX = clampedX;
        state.curX = clampedX;
        safeRedraw(chart);
      });

      const onGlobalMouseMove = (e) => {
        if (!state.dragging) return;
        if (canvas.isConnected === false) {
          state.dragging = false;
          return;
        }
        const chart = typeof state.getChart === 'function' ? state.getChart() : null;
        if (!chart || !chart.chartArea) return;
        const pt = toCanvasPoint(e.clientX, e.clientY);
        state.curX = clampPlotX(pt.x, chart.chartArea);
        safeRedraw(chart);
      };

      const onGlobalMouseUp = () => {
        if (!state.dragging) return;
        if (canvas.isConnected === false) {
          state.dragging = false;
          return;
        }
        commitSelection();
      };

      const onGlobalKeyDown = (e) => {
        if (e.key === 'Escape' && state.dragging) {
          state.dragging = false;
          state.touchCandidate = false;
          const chart = typeof state.getChart === 'function' ? state.getChart() : null;
          safeRedraw(chart);
        }
      };

      global.addEventListener('mousemove', onGlobalMouseMove);
      global.addEventListener('mouseup', onGlobalMouseUp);
      if (typeof global.addEventListener === 'function') {
        global.addEventListener('keydown', onGlobalKeyDown);
      }

      // Touch support (mobile / tablet horizontal swipe to select range, double-tap to reset)
      canvas.addEventListener('touchstart', (e) => {
        if (!e.touches || e.touches.length !== 1) return;
        const chart = typeof state.getChart === 'function' ? state.getChart() : null;
        const series = typeof state.getSeries === 'function' ? state.getSeries() : [];
        if (!chart || !chart.chartArea || !Array.isArray(series) || series.length < 2) return;

        const t = e.touches[0];
        const pt = toCanvasPoint(t.clientX, t.clientY);
        const area = chart.chartArea;
        if (!isNearPlotArea(pt.x, pt.y, area)) return;

        state.touchCandidate = true;
        state.touchStartX = clampPlotX(pt.x, area);
        state.touchStartY = pt.y;
      }, { passive: true });

      canvas.addEventListener('touchmove', (e) => {
        if ((!state.touchCandidate && !state.dragging) || !e.touches || e.touches.length !== 1) return;
        const chart = typeof state.getChart === 'function' ? state.getChart() : null;
        if (!chart || !chart.chartArea) return;

        const t = e.touches[0];
        const pt = toCanvasPoint(t.clientX, t.clientY);
        const dx = pt.x - state.touchStartX;
        const dy = pt.y - state.touchStartY;

        if (!state.dragging) {
          if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
            state.touchCandidate = false;
            return;
          }
          if (Math.abs(dx) >= 8 && Math.abs(dx) >= Math.abs(dy)) {
            state.dragging = true;
            state.startX = state.touchStartX;
            state.curX = clampPlotX(pt.x, chart.chartArea);
            if (typeof e.preventDefault === 'function') e.preventDefault();
            if (typeof e.stopPropagation === 'function') e.stopPropagation();
            safeRedraw(chart);
          }
        } else {
          if (typeof e.preventDefault === 'function') e.preventDefault();
          if (typeof e.stopPropagation === 'function') e.stopPropagation();
          state.curX = clampPlotX(pt.x, chart.chartArea);
          safeRedraw(chart);
        }
      }, { passive: false });

      canvas.addEventListener('touchend', () => {
        const wasCandidate = state.touchCandidate;
        state.touchCandidate = false;
        if (state.dragging) {
          commitSelection();
          return;
        }
        if (wasCandidate) {
          const now = Date.now();
          if (now - state.lastTapAt < 320) {
            state.lastTapAt = 0;
            if (typeof state.onResetRange === 'function') state.onResetRange();
          } else {
            state.lastTapAt = now;
          }
        }
      });

      canvas.addEventListener('touchcancel', () => {
        state.touchCandidate = false;
        if (state.dragging) {
          state.dragging = false;
          const chart = typeof state.getChart === 'function' ? state.getChart() : null;
          safeRedraw(chart);
        }
      });

      // Pinch-to-zoom (trackpad ctrlKey/metaKey + wheel) centered at cursor X
      canvas.addEventListener('wheel', (e) => {
        if (!e.ctrlKey && !e.metaKey) return;
        const chart = typeof state.getChart === 'function' ? state.getChart() : null;
        const series = typeof state.getSeries === 'function' ? state.getSeries() : [];
        if (!chart || !chart.chartArea || !Array.isArray(series) || series.length < 3) return;

        const pt = toCanvasPoint(e.clientX, e.clientY);
        const area = chart.chartArea;
        if (!isNearPlotArea(pt.x, pt.y, area)) return;

        e.preventDefault();
        e.stopPropagation();

        if (state.wheelTimer) return;
        state.wheelTimer = setTimeout(() => { state.wheelTimer = null; }, 120);

        if (e.deltaY < 0) {
          const centerIdx = pixelToSeriesIndex(chart, clampPlotX(pt.x, area), series.length);
          const span = series.length - 1;
          const newSpan = Math.max(2, Math.round(span * 0.65));
          const ratio = span > 0 ? centerIdx / span : 0.5;
          let startIdx = Math.round(centerIdx - newSpan * ratio);
          startIdx = Math.max(0, Math.min(series.length - 1 - newSpan, startIdx));
          const endIdx = Math.min(series.length - 1, startIdx + newSpan);
          if (endIdx > startIdx && series[startIdx]?.date && series[endIdx]?.date) {
            if (typeof state.onSelectRange === 'function') {
              state.onSelectRange(series[startIdx].date, series[endIdx].date);
            }
          }
        } else if (e.deltaY > 0) {
          if (typeof state.onResetRange === 'function') {
            state.onResetRange();
          }
        }
      }, { passive: false });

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
