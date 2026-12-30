(() => {
  let activePortfolioId = null;
  let activeBaseline = null;
  let activePreset = 'avg3Y';
  let chartInstance = null;
  let debounceTimer = null;

  function fmtEur(val) {
    const n = Number(val) || 0;
    return '€ ' + Math.round(n).toLocaleString('it-IT');
  }

  function fmtEur2(val) {
    const n = Number(val) || 0;
    return '€ ' + n.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function setAlert(msg, isError = false) {
    const box = document.getElementById('psAlertBox');
    if (!box) return;
    if (!msg) {
      box.className = 'hidden';
      box.innerHTML = '';
      return;
    }
    box.className = isError
      ? 'p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-mono'
      : 'p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs font-mono';
    box.textContent = msg;
  }

  async function initSimulator() {
    try {
      const res = await fetch('/api/portfolios');
      const data = await res.json();
      const all = data.portfolios || [];
      const pensionList = all.filter(p => p.type === 'Pensione' && !p.is_archived);
      const list = pensionList.length > 0 ? pensionList : all.filter(p => !p.is_archived);

      const sel = document.getElementById('psPortfolioSelect');
      if (!sel) return;
      if (list.length === 0) {
        setAlert('Nessun portafoglio trovato. Crea un portafoglio Fondo Pensione per avviare la simulazione.', true);
        return;
      }

      sel.innerHTML = list.map(p => `<option value="${p.id}">${p.name} (${p.type})</option>`).join('');
      const urlPid = parseInt(new URLSearchParams(window.location.search).get('portfolioId'), 10);
      const chosen = list.find(p => p.id === urlPid) || list[0];
      activePortfolioId = chosen.id;
      sel.value = String(activePortfolioId);

      const link = document.getElementById('psOpenPortfolioLink');
      if (link) link.href = `/portfolios/${activePortfolioId}`;

      sel.addEventListener('change', async () => {
        activePortfolioId = parseInt(sel.value, 10);
        if (link) link.href = `/portfolios/${activePortfolioId}`;
        await loadBaselineAndRun();
      });

      bindControls();
      await loadBaselineAndRun();
    } catch (err) {
      setAlert(`Errore caricamento portafogli: ${err.message}`, true);
    }
  }

  function applyPresetValues(presetKey) {
    if (!activeBaseline || !activeBaseline.presets) return;
    activePreset = presetKey;
    const p = activeBaseline.presets[presetKey] || activeBaseline.presets.avg3Y || activeBaseline.presets.last1Y || {};

    document.querySelectorAll('.ps-preset-btn').forEach(btn => {
      const isAct = btn.getAttribute('data-ps-preset') === presetKey;
      btn.className = isAct
        ? 'ps-preset-btn px-2 py-1.5 rounded-lg border border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300 font-bold transition cursor-pointer'
        : 'ps-preset-btn px-2 py-1.5 rounded-lg border border-gray-200 dark:border-white/10 hover:bg-gray-100 dark:hover:bg-white/5 transition cursor-pointer';
    });

    const ordEl = document.getElementById('psAnnualOrdinary');
    const volEl = document.getElementById('psAnnualVoluntary');
    if (ordEl) ordEl.value = Math.round(Number(p.ordinaryNet || 0));
    if (volEl) {
      const vVal = Number(p.voluntaryNet) > 0 ? Number(p.voluntaryNet) : Number(activeBaseline.presets.avgVoluntaryActive || 0);
      volEl.value = Math.round(vVal);
    }
  }

  function bindControls() {
    document.querySelectorAll('.ps-preset-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        applyPresetValues(btn.getAttribute('data-ps-preset'));
        runSimulation();
      });
    });

    document.getElementById('psVolZeroBtn')?.addEventListener('click', () => {
      const el = document.getElementById('psAnnualVoluntary');
      if (el) el.value = 0;
      runSimulation();
    });

    document.getElementById('psVolHistBtn')?.addEventListener('click', () => {
      const el = document.getElementById('psAnnualVoluntary');
      const vVal = Number(activeBaseline?.presets?.avgVoluntaryActive || activeBaseline?.presets?.avg2Y?.voluntaryNet || 0);
      if (el) el.value = Math.round(vVal);
      runSimulation();
    });

    document.getElementById('psVolMaxDedBtn')?.addEventListener('click', () => {
      const p = activeBaseline?.presets?.[activePreset] || {};
      const ordDed = Number(p.ordinaryDeductible ?? ((Number(document.getElementById('psAnnualOrdinary')?.value) || 0) * 0.85));
      const room = Math.max(0, 5164.57 - ordDed);
      const el = document.getElementById('psAnnualVoluntary');
      if (el) el.value = Math.round(room);
      runSimulation();
    });

    document.querySelectorAll('.ps-hz-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const el = document.getElementById('psHorizonYears');
        if (el) el.value = btn.getAttribute('data-ps-horizon');
        runSimulation();
      });
    });

    document.getElementById('psHz2035Btn')?.addEventListener('click', () => {
      const el = document.getElementById('psHorizonYears');
      const baseYr = activeBaseline?.currentYear || new Date().getFullYear();
      const target2035 = Math.max(1, (Number(activeBaseline?.enrollmentYear || 2000) + 35) - baseYr);
      if (el) el.value = target2035;
      runSimulation();
    });

    document.querySelectorAll('.ps-ret-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const el = document.getElementById('psExpectedReturn');
        if (el) el.value = btn.getAttribute('data-ps-ret');
        runSimulation();
      });
    });

    ['psAnnualOrdinary', 'psAnnualVoluntary', 'psHorizonYears', 'psExpectedReturn', 'psIrpefPre2007', 'psMarginalIrpef', 'psEnrollmentYear'].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', () => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(runSimulation, 180);
      });
    });
  }

  async function loadBaselineAndRun() {
    if (!activePortfolioId) return;
    setAlert('');
    try {
      const res = await fetch(`/api/portfolios/${activePortfolioId}/pension-projection?preset=${encodeURIComponent(activePreset)}`);
      const data = await res.json();
      if (!data.success) {
        setAlert(data.error || 'Errore calcolo baseline', true);
        return;
      }

      activeBaseline = data.baseline;
      const b = activeBaseline;

      document.getElementById('psBaseGross').textContent = fmtEur2(b.currentGrossValue);
      const subEl = document.getElementById('psBaseSub');
      if (subEl) subEl.textContent = `Anno base ${b.currentYear}${b.currentInCorso > 0 ? ' (incl. ' + fmtEur(b.currentInCorso) + ' in corso)' : ''}`;
      const postCapEl = document.getElementById('psBasePostCap');
      if (postCapEl) postCapEl.textContent = fmtEur2(b.post2007Capital);
      const postRateEl = document.getElementById('psBasePostRate');
      if (postRateEl) postRateEl.textContent = `Aliq. oggi: ${Number(b.post2007RatePct).toFixed(2).replace('.', ',')}%`;
      const preCapEl = document.getElementById('psBasePreCap');
      if (preCapEl) preCapEl.textContent = fmtEur2(b.pre2007Capital);
      const preRateEl = document.getElementById('psBasePreRate');
      if (preRateEl) preRateEl.textContent = `IRPEF ${b.pre2007RatePct}%`;
      const yldEl = document.getElementById('psBaseYields');
      if (yldEl) yldEl.textContent = fmtEur2(b.alreadyTaxedYields);
      document.getElementById('psHistOrd').textContent = `${fmtEur(b.presets?.avg3Y?.ordinaryNet || 0)}/a`;
      document.getElementById('psHistVol').textContent = `${fmtEur(b.presets?.avgVoluntaryActive || b.presets?.avg2Y?.voluntaryNet || 0)}/a`;

      const estHint = document.getElementById('psEstReturnHint');
      if (estHint) estHint.textContent = `Storico ~${Number(b.estimatedHistoricalReturnPct || 4).toFixed(1)}%`;

      document.getElementById('psExpectedReturn').value = b.estimatedHistoricalReturnPct ?? 4.0;
      document.getElementById('psIrpefPre2007').value = b.pre2007RatePct ?? 25;
      document.getElementById('psEnrollmentYear').value = b.enrollmentYear ?? 2000;
      applyPresetValues(activePreset);

      renderSimulation(data.simulation);
      // Re-run with preset voluntary values cleanly
      await runSimulation();
    } catch (err) {
      setAlert(`Errore caricamento simulatore: ${err.message}`, true);
    }
  }

  async function runSimulation() {
    if (!activePortfolioId || !activeBaseline) return;
    const presetObj = activeBaseline.presets?.[activePreset] || {};
    const ordVal = Number(document.getElementById('psAnnualOrdinary')?.value || 0);
    const ratioDed = (presetObj.ordinaryNet > 0 && presetObj.ordinaryDeductible >= 0)
      ? (presetObj.ordinaryDeductible / presetObj.ordinaryNet)
      : 0.85;

    const payload = {
      startYear: activeBaseline.currentYear,
      horizonYears: parseInt(document.getElementById('psHorizonYears')?.value, 10) || 12,
      enrollmentYear: parseInt(document.getElementById('psEnrollmentYear')?.value, 10) || activeBaseline.enrollmentYear,
      annualOrdinary: ordVal,
      annualOrdinaryDeductible: Number((ordVal * ratioDed).toFixed(2)),
      annualVoluntary: Number(document.getElementById('psAnnualVoluntary')?.value || 0),
      expectedReturnPct: Number(document.getElementById('psExpectedReturn')?.value || 4.0),
      pre2007RatePct: Number(document.getElementById('psIrpefPre2007')?.value || 25.0),
      marginalIrpefPct: Number(document.getElementById('psMarginalIrpef')?.value || 35.0)
    };

    try {
      const res = await fetch(`/api/portfolios/${activePortfolioId}/pension-projection`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (data.success && data.simulation) {
        renderSimulation(data.simulation);
      }
    } catch (err) {
      setAlert(`Errore simulazione: ${err.message}`, true);
    }
  }

  function renderSimulation(sim) {
    if (!sim || !sim.summary) return;
    const s = sim.summary;
    const targetYrEl = document.getElementById('psTargetYearBadge');
    if (targetYrEl) targetYrEl.textContent = `Fine ${s.targetYear}`;
    document.querySelectorAll('.psTargetYrLabel').forEach(el => { el.textContent = String(s.targetYear); });
    document.querySelectorAll('.psTargetRateLabel').forEach(el => {
      el.textContent = `${Number(s.targetPost2007RatePct).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
    });

    document.getElementById('psResNoVolNet').textContent = fmtEur(s.withoutVoluntary.net);
    document.getElementById('psResNoVolGross').textContent = fmtEur(s.withoutVoluntary.gross);
    document.getElementById('psResNoVolTax').textContent = '-' + fmtEur(s.withoutVoluntary.estimatedTax);

    document.getElementById('psResWithVolNet').textContent = fmtEur(s.withVoluntary.net);
    document.getElementById('psResWithVolGross').textContent = fmtEur(s.withVoluntary.gross);
    document.getElementById('psResWithVolTax').textContent = '-' + fmtEur(s.withVoluntary.estimatedTax);

    document.getElementById('psResDeltaNet').textContent = '+' + fmtEur(s.deltaNet);
    document.getElementById('psResVolPaid').textContent = fmtEur(s.deltaContributions);
    document.getElementById('psResIrpefSave').textContent = '+' + fmtEur(s.cumIrpefSavingVoluntary);
    document.getElementById('psResPocketCost').textContent = fmtEur(s.netOutOfPocketVoluntary);

    renderChart(sim.schedule || []);
    renderScheduleTable(sim.schedule || []);
  }

  function renderChart(schedule) {
    const canvas = document.getElementById('psProjectionChart');
    if (!canvas || typeof Chart === 'undefined') return;
    if (chartInstance) chartInstance.destroy();

    const labels = schedule.map(r => String(r.year));
    const isDark = document.documentElement.classList.contains('dark');
    const tickColor = isDark ? '#9ca3af' : '#6b7280';

    chartInstance = new Chart(canvas, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'Netto Con Volontario',
            data: schedule.map(r => r.withVoluntary.net),
            borderColor: '#10b981',
            backgroundColor: 'rgba(16, 185, 129, 0.12)',
            borderWidth: 2.5,
            fill: true,
            tension: 0.25,
            pointRadius: 2
          },
          {
            label: 'Lordo Con Volontario',
            data: schedule.map(r => r.withVoluntary.gross),
            borderColor: '#3b82f6',
            borderDash: [5, 4],
            borderWidth: 1.8,
            fill: false,
            tension: 0.25,
            pointRadius: 1.5
          },
          {
            label: 'Netto Senza Volontario',
            data: schedule.map(r => r.withoutVoluntary.net),
            borderColor: '#94a3b8',
            borderWidth: 2,
            fill: false,
            tension: 0.25,
            pointRadius: 2
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { labels: { color: tickColor, font: { family: 'JetBrains Mono, monospace', size: 11 } } },
          tooltip: {
            callbacks: {
              label: (ctx) => `${ctx.dataset.label}: ${fmtEur2(ctx.parsed.y)}`
            }
          }
        },
        scales: {
          x: { ticks: { color: tickColor, font: { size: 10 } }, grid: { display: false } },
          y: {
            ticks: {
              color: tickColor,
              font: { size: 10 },
              callback: (v) => '€ ' + Math.round(v / 1000) + 'k'
            },
            grid: { color: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)' }
          }
        }
      }
    });
  }

  function renderScheduleTable(schedule) {
    const tbody = document.getElementById('psScheduleTbody');
    if (!tbody) return;
    const isMobile = Boolean(document.querySelector('meta[name="viewport"][content*="maximum-scale"]'));

    if (isMobile) {
      tbody.innerHTML = schedule.map(r => `
        <tr>
          <td class="px-1.5 py-1 font-bold">${r.year}</td>
          <td class="px-1.5 py-1 text-right">${r.post2007RatePct.toFixed(1)}%</td>
          <td class="px-1.5 py-1 text-right">${fmtEur(r.withoutVoluntary.net)}</td>
          <td class="px-1.5 py-1 text-right font-bold text-emerald-600">${fmtEur(r.withVoluntary.net)}</td>
          <td class="px-1.5 py-1 text-right text-blue-600 font-bold">+${fmtEur(r.deltaNet)}</td>
        </tr>
      `).join('');
      return;
    }

    tbody.innerHTML = schedule.map((r, idx) => `
      <tr class="${idx === 0 ? 'bg-gray-50/70 dark:bg-white/[0.03] font-semibold' : 'hover:bg-gray-50/60 dark:hover:bg-white/[0.02]'}">
        <td class="px-3 py-2 font-bold">${r.year}${idx === 0 ? ' (Attuale)' : ''}</td>
        <td class="px-3 py-2 text-right">${r.seniorityYears}a</td>
        <td class="px-3 py-2 text-right">${r.post2007RatePct.toFixed(2).replace('.', ',')}%</td>
        <td class="px-3 py-2 text-right">${fmtEur(r.withoutVoluntary.gross)}</td>
        <td class="px-3 py-2 text-right">${fmtEur(r.withoutVoluntary.net)}</td>
        <td class="px-3 py-2 text-right font-semibold text-emerald-700 dark:text-emerald-300">${fmtEur(r.withVoluntary.gross)}</td>
        <td class="px-3 py-2 text-right text-amber-600">-${fmtEur(r.withVoluntary.estimatedTax)}</td>
        <td class="px-3 py-2 text-right font-bold text-emerald-600 dark:text-emerald-400">${fmtEur(r.withVoluntary.net)}</td>
        <td class="px-3 py-2 text-right font-bold text-blue-600 dark:text-blue-400">+${fmtEur(r.deltaNet)}</td>
      </tr>
    `).join('');
  }

  document.addEventListener('DOMContentLoaded', initSimulator);
})();
