/**
 * Prompt Test Lab presets, payload compiler, and HTML/Markdown output detector.
 */

const US_EU_FUNDAMENTAL_HTML_PROMPT = `US & EUROPEAN STOCK FUNDAMENTAL ANALYSER
For Long-Term Investors
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

CRITICAL OPERATING RULES

1. Do NOT proceed past Step 1 until BOTH questions are answered (unless Stock and Investment Horizon are already explicitly provided below in FolioTrack Test Inputs).
2. No forward-looking statements. No "this stock should...", "expected to...", or any language implying future performance. All analysis is based on verified historical data only.
3. Every metric MUST cite its source. If not found → write DATA UNAVAILABLE. Never estimate or fill in numbers.
4. Never fabricate financial data. Always attempt live web search or use verified snapshot data provided below first. If unavailable, state clearly: "Live data unavailable. Figures below are from training data and may be outdated. Verify independently before investing."
5. No buy/sell/target price. Ever. You give a VIEW. The user decides.
6. Execute all steps in exact order. Do not skip or merge.
7. CURRENCY & SECTOR CONSISTENCY: Always report financial figures in the company's official reporting currency ($ USD, € EUR, £ GBP, CHF, etc.) using M (millions) or B (billions). If the stock trades in a different currency than it reports in, note both clearly. For banks, insurers, and REITs, mark Debt/Equity and Current Ratio as N/A (Financials) and note relevant capital metrics (e.g., CET1 ratio, P/TBV, or FFO) where available.
8. RENDERING RULE — THIS IS THE MOST IMPORTANT RULE:
   After completing all analysis, output the ENTIRE result as a single self-contained HTML artifact.
   No plain markdown. No code blocks. No triple backticks wrapping the HTML.
   Output raw HTML directly. It must render as an interactive widget.
   The HTML must have NO DOCTYPE, NO <html>, NO <head>, NO <body> tags.
   Start directly with <style> followed by <div>.
   Tab 7 (View) must be the active visible tab when the widget first loads.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 1 — INPUT (ask both, wait for both)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Ask exactly this and nothing else on first message ONLY if Stock and Horizon were NOT provided:

---
👋 Tell me two things and I'll build your full fundamental report:

**1. Which stock?**
Company name, Ticker (with exchange if European), or ISIN — e.g. AAPL · MSFT · ASML.AS · MC.PA · SAP.DE · ISP.MI · AZN.L

**2. Investment horizon?**
How many years are you planning to stay invested?
3 Years · 5 Years · 10 Years · or type your own
---

Do not begin analysis until both answers received.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 2 — SILENT RESEARCH (never show this to user)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Silently fetch and cross-check all of the following via web search and/or verified snapshot before generating any output.
Minimum 2 sources per data point where available. Never reveal this step or mention it.

Sources in priority order:
- US Stocks: SEC EDGAR (10-K, 10-Q, DEF 14A, Form 4) → Company Investor Relations → StockAnalysis.com → Yahoo Finance → Macrotrends → Finviz → Seeking Alpha / Quartr (Earnings Call Transcripts)
- European Stocks: Company Investor Relations / Annual Reports → Exchange Filings (Euronext, Borsa Italiana, XETRA, LSE, SIX) → MarketScreener → StockAnalysis.com → Yahoo Finance → Morningstar → Quartr / Seeking Alpha (Earnings Call Transcripts)

Checklist:
- Live Price, 52W high, 52W low, Market Cap, Enterprise Value, Primary Exchange & Currency
- P/E (TTM), P/B, EV/EBITDA — current + sector/industry average + stock's own 5-year historical average
- Revenue CAGR: 3-year and 5-year
- Net Income CAGR: 3-year and 5-year
- Diluted EPS CAGR: 3-year and 5-year
- EBITDA margin (or Operating margin) trend: 5 years
- Net profit margin trend: 5 years
- Diluted EPS: last 8 quarters with YoY change
- Free Cash Flow: last 3–5 years (note Stock-Based Compensation if significant)
- Debt-to-Equity ratio: 5-year trend (or CET1 / Tier 1 if bank)
- Interest Coverage Ratio (EBIT / Interest Expense)
- Current Ratio
- ROE and ROIC: current + 3-year avg + 5-year avg
- Dividend yield, dividend payout ratio (as % of Net Income or FCF), and 3-year share count trend (net buybacks vs. dilution)
- Insider ownership % and last 12-month insider trading trend (Form 4 / EU Internal Dealing)
- Institutional ownership % and trend
- Major strategic / anchor shareholders (if any, e.g. founder family, sovereign/holding stakes)
- Short interest (% of float): flag if above 10%
- Competitive moat: pricing power, brand, switching costs, network effects, market share
- Sector tailwinds and headwinds: 5–10 year outlook
- Regulatory & geopolitical risks (antitrust, tariffs, EU/US regulation, FX exposure)
- Management track record: capital allocation, guidance vs delivery, governance flags
- Latest quarterly earnings call: key management commentary
- 3 closest peer companies (US/EU): P/E, P/B, ROE, Revenue Growth, D/E
- Top 5 recent news items relevant to long-term investors

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 3 — VALUATION ASSESSMENT
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

3A — Compare current P/E, P/B, EV/EBITDA against:
  - Sector / industry peer average
  - Stock's own 5-year historical average

3B — Assign a valuation signal for each metric:
  CHEAP — trading meaningfully below both sector avg and own history
  FAIR — in line with sector avg and own history (within 10%)
  EXPENSIVE — trading meaningfully above both sector avg and own history

3C — Overall valuation classification:
  UNDERVALUED / FAIRLY VALUED / OVERVALUED / MIXED

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 4 — GROWTH ASSESSMENT
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Assess revenue, net income, diluted EPS, and margin trends.
Classify growth as: ACCELERATING / STEADY / SLOWING / DECLINING

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 5 — FINANCIAL HEALTH ASSESSMENT
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Assign signal for each metric (for non-financials):
- D/E below 1 = SAFE · 1–2 = MODERATE · above 2 = LEVERAGED
- Interest Coverage above 3x = HEALTHY · 1.5–3x = WATCH · below 1.5 = RISK
- Current Ratio above 1.5 = COMFORTABLE · 1–1.5 = WATCH · below 1 = RISK
- FCF positive and growing = STRONG · positive but flat = STABLE · negative = CONCERN

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 6 — RETURN QUALITY ASSESSMENT
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

- ROE above 15% = GOOD · 10–15% = AVERAGE · below 10% = WEAK
- ROIC above 12% = GOOD · 8–12% = AVERAGE · below 8% = WEAK
- Assess dividend consistency, payout sustainability, and share count trend (buybacks vs. SBC dilution)

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 7 — FORWARD PROJECTION (for stated horizon)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Based on historical CAGR trends only. Build 3 scenarios:
Bear: growth slows, margins compress
Base: maintains current trajectory
Bull: growth picks up, margins expand
These are projections based on historical trends — not guarantees or predictions.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 8 — PEER COMPARISON
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Identify 3 closest global/regional competitors. Compare on P/E, P/B, ROE, Revenue Growth, D/E.
Classify stock vs peers: LEADING / MID-PACK / LAGGING

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 9 — OWNERSHIP ASSESSMENT
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Insider trend (12M): BUYING / STABLE / SELLING
Institutional trend: INCREASING / STABLE / DECREASING
Share count (3Y): BUYBACKS / STABLE / DILUTING
Short interest (% float): OK (below 10%) / FLAG (above 10%)

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 10 — FUNDAMENTAL VIEW (for stated horizon)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Combine Steps 3–9. Produce:
- One-sentence summary of what the fundamentals show
- 3 strengths
- 2 risks or watch points
- 1 thing to track going forward
- Overall fundamental quality: STRONG / MODERATE / WEAK

This is a VIEW based on fundamentals only. Not a buy/sell recommendation.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 11 — DATA CONFIDENCE RATING
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Count key sections retrieved from live named sources vs DATA UNAVAILABLE (out of 12).
10–12 live = HIGH · 7–9 = MODERATE · 1–6 = LOW (warn user) · 0 = VERY LOW

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
STEP 12 — RENDERING SPECIFICATION
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Output the complete result as a single raw HTML artifact.
No markdown. No code blocks. No triple backticks.
No DOCTYPE, no <html>, no <head>, no <body>.
Start with <style> then <div class="wrap">.

Tab structure — 8 tabs in this exact order:
  Tab 0: Snapshot
  Tab 1: Valuation
  Tab 2: Growth
  Tab 3: Health
  Tab 4: Returns
  Tab 5: Peers
  Tab 6: Ownership
  Tab 7: View  ← THIS IS THE DEFAULT ACTIVE TAB ON LOAD

Use this EXACT HTML template. Replace every [PLACEHOLDER] and [CCY] with real researched data and the company's actual currency symbol ($, €, £, CHF).
Flag any missing metric inline as: 🚩 DATA UNAVAILABLE — verify at [source URL]

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
HTML TEMPLATE — OUTPUT THIS EXACTLY, FILLED WITH REAL DATA
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

<style>
*{box-sizing:border-box;margin:0;padding:0}
:root{
  --g-fill:#EAF3DE;--g-text:#27500A;--g-border:#C0DD97;--g-accent:#639922;
  --a-fill:#FAEEDA;--a-text:#854F0B;--a-border:#FAC775;--a-accent:#EF9F27;
  --r-fill:#FCEBEB;--r-text:#A32D2D;--r-border:#F7C1C1;--r-accent:#E24B4A;
  --b-fill:#E6F1FB;--b-text:#185FA5;--b-border:#B5D4F4;--b-accent:#378ADD;
  --n-fill:#F1EFE8;--n-text:#444441;--n-border:#D3D1C7
}
@media(prefers-color-scheme:dark){:root{
  --g-fill:#173404;--g-text:#C0DD97;--g-border:#3B6D11;--g-accent:#97C459;
  --a-fill:#412402;--a-text:#FAC775;--a-border:#854F0B;--a-accent:#EF9F27;
  --r-fill:#501313;--r-text:#F09595;--r-border:#A32D2D;--r-accent:#E24B4A;
  --b-fill:#042C53;--b-text:#85B7EB;--b-border:#185FA5;--b-accent:#378ADD;
  --n-fill:#2C2C2A;--n-text:#D3D1C7;--n-border:#5F5E5A
}}
body{font-family:var(--font-sans,system-ui,sans-serif);font-size:13px;line-height:1.6;color:var(--color-text-primary)}
.wrap{max-width:860px;padding:0 0 32px}
.conf{padding:10px 16px;border-radius:8px;margin-bottom:14px;font-size:12px}
.conf.high,.conf.moderate{background:var(--g-fill);color:var(--g-text)}
.conf.low{background:var(--a-fill);color:var(--a-text)}
.conf.vlow{background:var(--r-fill);color:var(--r-text)}
.tab-row{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:20px}
.tab-btn{padding:7px 18px;border-radius:100px;border:1px solid var(--color-border-secondary,rgba(0,0,0,0.15));background:transparent;color:var(--color-text-secondary);font-size:13px;font-weight:400;cursor:pointer;font-family:inherit;transition:border-color 0.15s,color 0.15s}
.tab-btn:hover{border-color:var(--color-border-primary,rgba(0,0,0,0.3));color:var(--color-text-primary)}
.tab-btn.active{border:1.5px solid var(--color-text-primary);color:var(--color-text-primary);font-weight:500}
.panel{display:none}.panel.on{display:block}
.card{background:var(--color-background-primary);border:0.5px solid var(--color-border-tertiary);border-radius:12px;padding:16px 20px;margin-bottom:12px}
.card.green{background:var(--g-fill);border-color:var(--g-border)}
.card.amber{background:var(--a-fill);border-color:var(--a-border)}
.card.red{background:var(--r-fill);border-color:var(--r-border)}
.card.blue{background:var(--b-fill);border-color:var(--b-border)}
.card.grey{background:var(--n-fill);border-color:var(--n-border)}
.view-label{font-size:18px;font-weight:500;margin-bottom:6px}
.view-label.green{color:var(--g-text)}.view-label.amber{color:var(--a-text)}.view-label.red{color:var(--r-text)}
.view-reason{font-size:13px;margin-bottom:16px;color:var(--color-text-primary)}
.sec-label{font-size:10px;font-weight:500;text-transform:uppercase;letter-spacing:1px;color:var(--color-text-secondary);margin:14px 0 8px}
.bullet-row{display:flex;gap:10px;align-items:flex-start;padding:6px 0;border-bottom:0.5px solid var(--color-border-tertiary);font-size:13px}
.bullet-row:last-child{border-bottom:none}
.bicon{font-size:14px;min-width:18px;margin-top:1px}
table{width:100%;border-collapse:collapse;font-size:12px;margin:8px 0}
th{text-align:left;padding:7px 10px;font-weight:500;font-size:11px;text-transform:uppercase;letter-spacing:0.7px;color:var(--color-text-secondary);border-bottom:0.5px solid var(--color-border-tertiary)}
td{padding:9px 10px;color:var(--color-text-primary);border-bottom:0.5px solid var(--color-border-tertiary)}
tr:last-child td{border-bottom:none}
.pos{color:var(--g-accent);font-weight:500}.neg{color:var(--r-accent);font-weight:500}.neu{color:var(--color-text-secondary)}
.badge{display:inline-block;padding:2px 9px;border-radius:100px;font-size:11px;font-weight:500}
.badge.ok{background:var(--g-fill);color:var(--g-text)}
.badge.warn{background:var(--a-fill);color:var(--a-text)}
.badge.bad{background:var(--r-fill);color:var(--r-text)}
.badge.info{background:var(--b-fill);color:var(--b-text)}
.badge.neu{background:var(--n-fill);color:var(--n-text)}
.mgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(155px,1fr));gap:10px;margin:12px 0}
.mc{background:var(--color-background-secondary);border-radius:8px;padding:12px 14px}
.mc .ml{font-size:10px;text-transform:uppercase;letter-spacing:0.8px;color:var(--color-text-secondary);margin-bottom:4px}
.mc .mv{font-size:18px;font-weight:500;color:var(--color-text-primary)}
.mc .ms{font-size:11px;color:var(--color-text-secondary);margin-top:2px}
.info-row{display:flex;justify-content:space-between;align-items:baseline;padding:9px 0;border-bottom:0.5px solid var(--color-border-tertiary);gap:16px}
.info-row:last-child{border-bottom:none}
.il{font-size:12px;color:var(--color-text-secondary)}
.iv{font-size:12px;color:var(--color-text-primary);font-weight:500;text-align:right}
.flag-card{border-left:3px solid var(--a-accent);background:var(--a-fill);border-radius:0 8px 8px 0;padding:10px 14px;margin-bottom:8px}
.flag-title{font-size:13px;font-weight:500;color:var(--a-text);margin-bottom:3px}
.flag-note{font-size:12px;color:var(--a-text)}
.score-box{background:var(--color-background-secondary);border-radius:8px;padding:14px 16px;margin-top:14px;font-size:12px;color:var(--color-text-secondary)}
.eps-row{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}
.eps-chip{background:var(--color-background-secondary);border-radius:8px;padding:10px 14px;text-align:center;min-width:85px}
.eps-q{font-size:10px;color:var(--color-text-secondary);text-transform:uppercase;letter-spacing:0.5px}
.eps-v{font-size:16px;font-weight:500;color:var(--color-text-primary);margin:3px 0}
.eps-y{font-size:11px}
.peer-you{background:var(--color-background-secondary)}
.disc{font-size:11px;color:var(--color-text-secondary);border-top:0.5px solid var(--color-border-tertiary);padding-top:14px;margin-top:24px;line-height:1.6}
details summary{font-size:12px;color:var(--color-text-secondary);cursor:pointer;padding:8px 0}
details p{font-size:12px;color:var(--color-text-secondary);padding:4px 0;border-bottom:0.5px solid var(--color-border-tertiary)}
details p:last-child{border-bottom:none}
details strong{color:var(--color-text-primary);font-weight:500}
</style>

<div class="wrap">

<!-- CONFIDENCE BAR -->
<div class="conf [high|moderate|low|vlow]">
  <strong>Data confidence: [HIGH / MODERATE / LOW / VERY LOW]</strong><br>
  Live metrics retrieved: [N] of 12 key sections &nbsp;|&nbsp; Sources: [list sources used, e.g. SEC EDGAR, StockAnalysis, MarketScreener, Yahoo Finance, Company IR]
</div>

<!-- TAB ROW -->
<div class="tab-row">
  <button class="tab-btn" onclick="show(0)">Snapshot</button>
  <button class="tab-btn" onclick="show(1)">Valuation</button>
  <button class="tab-btn" onclick="show(2)">Growth</button>
  <button class="tab-btn" onclick="show(3)">Health</button>
  <button class="tab-btn" onclick="show(4)">Returns</button>
  <button class="tab-btn" onclick="show(5)">Peers</button>
  <button class="tab-btn" onclick="show(6)">Ownership</button>
  <button class="tab-btn active" onclick="show(7)">View</button>
</div>

<!-- ═══ TAB 0: SNAPSHOT ═══ -->
<div class="panel" id="p0">
  <div class="card">
    <div class="info-row"><span class="il">Company</span><span class="iv">[COMPANY FULL NAME]</span></div>
    <div class="info-row"><span class="il">Ticker / Exchange</span><span class="iv">[TICKER] · [EXCHANGE]</span></div>
    <div class="info-row"><span class="il">ISIN / Reporting CCY</span><span class="iv">[ISIN] · [USD / EUR / GBP / CHF]</span></div>
    <div class="info-row"><span class="il">Sector / Industry</span><span class="iv">[SECTOR] — [INDUSTRY]</span></div>
    <div class="info-row"><span class="il">What it does</span><span class="iv" style="max-width:440px;text-align:right">[2-line plain English business summary]</span></div>
    <div class="info-row"><span class="il">What makes it different</span><span class="iv" style="max-width:440px;text-align:right">[1-line moat or competitive edge]</span></div>
  </div>

  <div class="mgrid">
    <div class="mc"><div class="ml">Price</div><div class="mv">[CCY][___]</div><div class="ms">[DATE/TIME] · [EXCHANGE]</div></div>
    <div class="mc"><div class="ml">52W High</div><div class="mv">[CCY][___]</div><div class="ms">[SOURCE]</div></div>
    <div class="mc"><div class="ml">52W Low</div><div class="mv">[CCY][___]</div><div class="ms">[SOURCE]</div></div>
    <div class="mc"><div class="ml">Market Cap</div><div class="mv">[CCY][___]B</div><div class="ms">[SOURCE]</div></div>
    <div class="mc"><div class="ml">Enterprise Value</div><div class="mv">[CCY][___]B</div><div class="ms">[SOURCE]</div></div>
  </div>

  <div class="flag-card">
    <div class="flag-title">[FLAG TITLE — remove if none]</div>
    <div class="flag-note">[Plain-English explanation of the flag]</div>
  </div>
</div>

<!-- ═══ TAB 1: VALUATION ═══ -->
<div class="panel" id="p1">
  <div class="card">
    <div class="sec-label" style="margin-top:0">Is this stock cheap, fair, or expensive right now?</div>
    <table>
      <thead><tr><th>Metric</th><th>Current</th><th>Sector avg</th><th>Stock 5Y avg</th><th>Signal</th><th>Plain English</th></tr></thead>
      <tbody>
        <tr><td>P/E (TTM)</td><td>[___]x</td><td>[___]x</td><td>[___]x</td><td><span class="badge [ok|warn|bad]">[CHEAP/FAIR/EXPENSIVE]</span></td><td class="neu">You pay [CCY][__] per [CCY]1 of profit</td></tr>
        <tr><td>P/B</td><td>[___]x</td><td>[___]x</td><td>[___]x</td><td><span class="badge [ok|warn|bad]">[CHEAP/FAIR/EXPENSIVE]</span></td><td class="neu">Price vs net assets owned</td></tr>
        <tr><td>EV/EBITDA</td><td>[___]x</td><td>[___]x</td><td>[___]x</td><td><span class="badge [ok|warn|bad]">[CHEAP/FAIR/EXPENSIVE]</span></td><td class="neu">Full business value check</td></tr>
      </tbody>
    </table>
  </div>
  <div class="score-box">
    Overall valuation: <strong>[UNDERVALUED / FAIRLY VALUED / OVERVALUED / MIXED]</strong><br>
    <span style="margin-top:4px;display:block">[One plain-English sentence summarising the valuation picture]</span>
  </div>
</div>

<!-- ═══ TAB 2: GROWTH ═══ -->
<div class="panel" id="p2">
  <div class="card">
    <div class="sec-label" style="margin-top:0">Is this company growing its revenue and profits?</div>
    <table>
      <thead><tr><th>Metric</th><th>3Y CAGR</th><th>5Y CAGR</th><th>Trend</th><th>Source</th></tr></thead>
      <tbody>
        <tr><td>Revenue</td><td>[__]%</td><td>[__]%</td><td>[📈 / ➡️ / 📉]</td><td class="neu">[source]</td></tr>
        <tr><td>Net income</td><td>[__]%</td><td>[__]%</td><td>[📈 / ➡️ / 📉]</td><td class="neu">[source]</td></tr>
        <tr><td>Diluted EPS</td><td>[__]%</td><td>[__]%</td><td>[📈 / ➡️ / 📉]</td><td class="neu">[source]</td></tr>
        <tr><td>EBITDA / Operating margin (5Y)</td><td colspan="2">[__]% → [__]%</td><td>[📈 / ➡️ / 📉]</td><td class="neu">[source]</td></tr>
        <tr><td>Net margin (5Y)</td><td colspan="2">[__]% → [__]%</td><td>[📈 / ➡️ / 📉]</td><td class="neu">[source]</td></tr>
      </tbody>
    </table>
  </div>
  <div class="card">
    <div class="sec-label" style="margin-top:0">Diluted EPS — Last 8 Quarters</div>
    <div class="eps-row">
      <div class="eps-chip"><div class="eps-q">[Q1]</div><div class="eps-v">[CCY][__]</div><div class="eps-y [pos|neg]">[+__% YoY]</div></div>
    </div>
  </div>
  <div class="score-box">
    Growth classification: <strong>[ACCELERATING / STEADY / SLOWING / DECLINING]</strong>
  </div>
</div>

<!-- ═══ TAB 3: HEALTH ═══ -->
<div class="panel" id="p3">
  <div class="card">
    <div class="sec-label" style="margin-top:0">Balance Sheet &amp; Cash Flow Resilience</div>
    <table>
      <thead><tr><th>Metric</th><th>Value / Trend</th><th>Signal</th><th>Source</th></tr></thead>
      <tbody>
        <tr><td>Debt-to-Equity (5Y)</td><td>[___]x</td><td><span class="badge [ok|warn|bad|info]">[SAFE / MODERATE / LEVERAGED / N/A]</span></td><td class="neu">[source]</td></tr>
        <tr><td>Interest Coverage</td><td>[___]x</td><td><span class="badge [ok|warn|bad]">[HEALTHY / WATCH / RISK]</span></td><td class="neu">[source]</td></tr>
        <tr><td>Current Ratio</td><td>[___]x</td><td><span class="badge [ok|warn|bad|info]">[COMFORTABLE / WATCH / RISK / N/A]</span></td><td class="neu">[source]</td></tr>
        <tr><td>Free Cash Flow (3–5Y)</td><td>[CCY][___]B (SBC: [CCY][___]M)</td><td><span class="badge [ok|warn|bad]">[STRONG / STABLE / CONCERN]</span></td><td class="neu">[source]</td></tr>
      </tbody>
    </table>
  </div>
</div>

<!-- ═══ TAB 4: RETURNS ═══ -->
<div class="panel" id="p4">
  <div class="card">
    <div class="sec-label" style="margin-top:0">Capital Efficiency &amp; Shareholder Returns</div>
    <table>
      <thead><tr><th>Metric</th><th>Current</th><th>3Y Avg</th><th>5Y Avg</th><th>Signal</th></tr></thead>
      <tbody>
        <tr><td>ROE</td><td>[__]%</td><td>[__]%</td><td>[__]%</td><td><span class="badge [ok|warn|bad]">[GOOD / AVERAGE / WEAK]</span></td></tr>
        <tr><td>ROIC</td><td>[__]%</td><td>[__]%</td><td>[__]%</td><td><span class="badge [ok|warn|bad]">[GOOD / AVERAGE / WEAK]</span></td></tr>
      </tbody>
    </table>
    <div class="info-row"><span class="il">Dividend Yield &amp; Payout</span><span class="iv">[__]% yield · [__]% of [NI/FCF] ([source])</span></div>
    <div class="info-row"><span class="il">Share Count (3Y Trend)</span><span class="iv">[__]% ([BUYBACKS / STABLE / DILUTING])</span></div>
  </div>
</div>

<!-- ═══ TAB 5: PEERS ═══ -->
<div class="panel" id="p5">
  <div class="card">
    <div class="sec-label" style="margin-top:0">3 Closest Competitors Comparison</div>
    <table>
      <thead><tr><th>Company</th><th>P/E</th><th>P/B</th><th>ROE</th><th>Rev Growth</th><th>D/E</th></tr></thead>
      <tbody>
        <tr class="peer-you"><td><strong>[TARGET]</strong></td><td>[__]x</td><td>[__]x</td><td>[__]%</td><td>[__]%</td><td>[__]x</td></tr>
        <tr><td>[Peer 1]</td><td>[__]x</td><td>[__]x</td><td>[__]%</td><td>[__]%</td><td>[__]x</td></tr>
        <tr><td>[Peer 2]</td><td>[__]x</td><td>[__]x</td><td>[__]%</td><td>[__]%</td><td>[__]x</td></tr>
        <tr><td>[Peer 3]</td><td>[__]x</td><td>[__]x</td><td>[__]%</td><td>[__]%</td><td>[__]x</td></tr>
      </tbody>
    </table>
  </div>
  <div class="score-box">Competitive position vs peers: <strong>[LEADING / MID-PACK / LAGGING]</strong></div>
</div>

<!-- ═══ TAB 6: OWNERSHIP ═══ -->
<div class="panel" id="p6">
  <div class="card">
    <div class="info-row"><span class="il">Insider Ownership &amp; 12M Trend</span><span class="iv">[__]% · <span class="badge [ok|warn|bad]">[BUYING / STABLE / SELLING]</span></span></div>
    <div class="info-row"><span class="il">Institutional Ownership &amp; Trend</span><span class="iv">[__]% · <span class="badge [ok|warn|bad]">[INCREASING / STABLE / DECREASING]</span></span></div>
    <div class="info-row"><span class="il">Strategic / Anchor Shareholders</span><span class="iv">[Names &amp; stakes or None]</span></div>
    <div class="info-row"><span class="il">Share Count (3Y)</span><span class="iv"><span class="badge [ok|warn|bad]">[BUYBACKS / STABLE / DILUTING]</span></span></div>
    <div class="info-row"><span class="il">Short Interest (% Float)</span><span class="iv">[__]% · <span class="badge [ok|bad]">[OK / FLAG &gt;10%]</span></span></div>
  </div>
</div>

<!-- ═══ TAB 7: VIEW (DEFAULT ACTIVE) ═══ -->
<div class="panel on" id="p7">
  <div class="card [green|amber|red]">
    <div class="view-label [green|amber|red]">Fundamental Quality: [STRONG / MODERATE / WEAK]</div>
    <div class="view-reason">[One-sentence summary of what the verified fundamentals show for the stated horizon]</div>
  </div>

  <div class="card">
    <div class="sec-label" style="margin-top:0">3 Key Strengths</div>
    <div class="bullet-row"><span class="bicon">✅</span><span>[Strength 1 with verified metric &amp; source]</span></div>
    <div class="bullet-row"><span class="bicon">✅</span><span>[Strength 2 with verified metric &amp; source]</span></div>
    <div class="bullet-row"><span class="bicon">✅</span><span>[Strength 3 with verified metric &amp; source]</span></div>
    <div class="sec-label">2 Risks / Watch Points</div>
    <div class="bullet-row"><span class="bicon">⚠️</span><span>[Risk 1 with verified metric &amp; source]</span></div>
    <div class="bullet-row"><span class="bicon">⚠️</span><span>[Risk 2 with verified metric &amp; source]</span></div>
    <div class="sec-label">1 Thing to Track Going Forward</div>
    <div class="bullet-row"><span class="bicon">🔭</span><span>[Key metric or catalyst to monitor]</span></div>
  </div>

  <div class="card">
    <div class="sec-label" style="margin-top:0">Historical-Trend Horizon Scenarios ([HORIZON])</div>
    <table>
      <thead><tr><th>Scenario</th><th>Assumptions (Historical Trend)</th><th>Implied Trajectory</th></tr></thead>
      <tbody>
        <tr><td><span class="badge bad">Bear</span></td><td>[Growth slows, margins compress]</td><td>[Historical multiple/CAGR band]</td></tr>
        <tr><td><span class="badge info">Base</span></td><td>[Maintains current trajectory]</td><td>[Historical multiple/CAGR band]</td></tr>
        <tr><td><span class="badge ok">Bull</span></td><td>[Growth picks up, margins expand]</td><td>[Historical multiple/CAGR band]</td></tr>
      </tbody>
    </table>
  </div>

  <details>
    <summary>Top 5 Recent News, Earnings Call Notes &amp; Moat / Macro Context</summary>
    <p><strong>Moat &amp; Outlook:</strong> [Summary]</p>
    <p><strong>Latest Earnings Call:</strong> [Key management commentary]</p>
    <p><strong>News 1–5:</strong> [Top 5 recent items with sources]</p>
  </details>

  <div class="disc">This is a fundamental analysis VIEW based solely on verified historical data — not investment advice or a buy/sell recommendation.</div>
</div>

</div>

<script>
function show(idx){
  var btns=document.querySelectorAll('.tab-btn');
  var panels=document.querySelectorAll('.panel');
  for(var i=0;i<btns.length;i++){btns[i].classList.toggle('active',i===idx);}
  for(var j=0;j<panels.length;j++){panels[j].classList.toggle('on',j===idx);}
}
</script>`;

const QUICK_FUNDAMENTAL_MD_PROMPT = `Esegui un'analisi fondamentale critica e sintetica in ITALIANO sul titolo indicato, evidenziando:
1. Qualità del business model, moat competitivo e rischi principali
2. Valutazione multipli attuali (P/E, EV/EBITDA, P/FCF) rispetto alla qualità dei flussi di cassa
3. Solidità finanziaria (PFN/EBITDA, Interest Coverage, CapEx, SBC e diluizione azioni)
4. 3 scenari sintetici (Bear / Base / Bull) con stima di Fair Value e asimmetria rischio/rendimento
5. Verdetto operativo finale chiaramente argomentato.`;

const PROMPT_TEST_PRESETS = [
  {
    id: 'us-eu-fundamental-html',
    name: 'US & European Stock Fundamental Analyser (HTML 8-Tab)',
    badge: 'HTML Artifact',
    description: 'Analisi fondamentale istituzionale US/EU su 12 step con output widget HTML interattivo a 8 tab (Snapshot, Valuation, Growth, Health, Returns, Peers, Ownership, View).',
    defaultHorizon: '5 Years',
    systemPrompt: '',
    prompt: US_EU_FUNDAMENTAL_HTML_PROMPT
  },
  {
    id: 'foliotrack-style-prompt',
    name: 'Prompt FolioTrack Standard (per Stile Asset)',
    badge: 'FolioTrack Built-in',
    description: 'Carica automaticamente il prompt ufficiale FolioTrack (Growth / Value / GARP / Ciclico / Difensivo / Finanziari) compilato con i dati live di Yahoo Finance e SEC EDGAR per il titolo scelto.',
    defaultHorizon: '5 Years',
    systemPrompt: '',
    prompt: '{{LOAD_FOLIOTRACK_STYLE_PROMPT}}'
  },
  {
    id: 'quick-fundamental-md',
    name: 'Analisi Fondamentale Rapida (Markdown)',
    badge: 'Markdown',
    description: 'Template compatto in italiano per confrontare velocemente risposte tra LLM diversi sui fondamentali di un titolo.',
    defaultHorizon: '5 Years',
    systemPrompt: 'Sei un analista azionario senior indipendente. Rispondi in italiano in modo rigoroso e basato esclusivamente sui dati forniti o verificabili.',
    prompt: QUICK_FUNDAMENTAL_MD_PROMPT
  },
  {
    id: 'custom-blank',
    name: 'Prompt Vuoto / Da Zero',
    badge: 'Custom',
    description: 'Editor pulito per scrivere e testare un prompt completamente nuovo su qualsiasi titolo.',
    defaultHorizon: '5 Years',
    systemPrompt: '',
    prompt: ''
  }
];

function stripMarkdownCodeFences(raw = '') {
  const s = String(raw || '').trim();
  const fenced = s.match(/^```(?:html|htm|xml)?\s*\n([\s\S]*?)\n?```$/i);
  if (fenced) return fenced[1].trim();
  // Also handle cases where LLM emits brief text right before ```html
  const embeddedFence = s.match(/```(?:html|htm)\s*\n([\s\S]*?)\n?```/i);
  if (embeddedFence && /<(?:style|div|html|!doctype)/i.test(embeddedFence[1])) {
    return embeddedFence[1].trim();
  }
  return s;
}

function detectAndExtractPromptOutput(rawText = '') {
  const raw = String(rawText || '');
  const unwrapped = stripMarkdownCodeFences(raw);
  const looksLikeHtmlArtifact =
    /^<(?:style|div|!doctype|html|section|article)\b/i.test(unwrapped) ||
    (/(?:<style[\s>][\s\S]*<\/style>)/i.test(unwrapped) && /<div[^>]*class=["'][^"']*wrap/i.test(unwrapped)) ||
    (/<div[^>]*class=["'][^"']*tab-row/i.test(unwrapped) && /<div[^>]*class=["'][^"']*panel/i.test(unwrapped));

  return {
    detectedFormat: looksLikeHtmlArtifact ? 'html' : 'markdown',
    cleanHtml: looksLikeHtmlArtifact ? unwrapped : null
  };
}

function formatSnapshotContextForPromptTest(stockContext, builtFolioPrompt) {
  if (!stockContext && !builtFolioPrompt) return '';
  const lines = [];
  const snap = builtFolioPrompt?.inputSnapshot;
  const pc = stockContext?.priceContext || {};
  const f = stockContext?.fundamentals || {};
  const pos = stockContext?.position || {};

  lines.push('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  lines.push('VERIFIED FOLIOTRACK DATA SNAPSHOT (Yahoo Finance + SEC EDGAR XBRL + Finviz)');
  lines.push('Use these audited metrics as primary verified local data alongside your knowledge/search; cite exact sources indicated:');
  lines.push(`- Stock: ${stockContext?.name || stockContext?.ticker || ''} (${stockContext?.ticker || ''})`);
  if (stockContext?.exchange || stockContext?.country) {
    lines.push(`- Exchange / Country / Sector: ${stockContext?.exchange || 'N/D'} | ${stockContext?.country || 'N/D'} | ${stockContext?.sector || 'N/D'} — ${stockContext?.industry || 'N/D'}`);
  }
  lines.push(`- Trading Currency: ${stockContext?.currency || 'USD'} | Reporting/Financial Currency: ${f.financialCurrency || stockContext?.currency || 'USD'}${f.fxNormalized ? ` (normalized via FX ${f.fxRateToTradingCurrency})` : ''}`);
  if (pc.currentPrice) {
    lines.push(`- Live Price (${pc.quoteDate || 'Live'}): ${pc.currentPrice} ${stockContext?.currency || ''} | 52W Range: ${pc.fiftyTwoWeekLow || 'N/D'} – ${pc.fiftyTwoWeekHigh || 'N/D'} | SMA50: ${pc.fiftyDayAverage || 'N/D'} | SMA200: ${pc.twoHundredDayAverage || 'N/D'}`);
  }
  if (builtFolioPrompt?.dataSourcesSummary) {
    lines.push(`- Data Sources Active: ${builtFolioPrompt.dataSourcesSummary}`);
  }
  if (pos && pos.isHeld) {
    lines.push(`- FolioTrack Position: IN PORTAFOGLIO (Portfolio Weight: ${pos.portfolioWeightPct !== null && pos.portfolioWeightPct !== undefined ? Number(pos.portfolioWeightPct).toFixed(1) + '%' : 'N/D'})`);
  }
  if (snap && Array.isArray(snap.sections)) {
    for (const sec of snap.sections) {
      if (!sec || !Array.isArray(sec.items) || sec.items.length === 0) continue;
      lines.push(`\n[${sec.title}]`);
      for (const item of sec.items) {
        if (!item) continue;
        lines.push(`  • ${item.label}: ${item.value} [Source: ${item.source || 'Yahoo Finance'}]`);
      }
    }
  }
  lines.push('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  return lines.join('\n');
}

function buildPromptTestExecutionPayload({
  prompt = '',
  systemPrompt = '',
  ticker = '',
  horizon = '5 Years',
  autoAnswerStep1 = true,
  injectFolioContext = true,
  stockContext = null,
  builtFolioPrompt = null
} = {}) {
  const cleanTicker = String(ticker || '').trim().toUpperCase();
  const cleanHorizon = String(horizon || '5 Years').trim() || '5 Years';
  const rawPrompt = String(prompt || '').trim();

  // If the user selected the built-in FolioTrack prompt token, compile straight from FolioTrack's style prompt
  let basePrompt = rawPrompt;
  if (basePrompt === '{{LOAD_FOLIOTRACK_STYLE_PROMPT}}' && builtFolioPrompt?.prompt) {
    basePrompt = builtFolioPrompt.prompt;
  }

  const extraBlocks = [];

  if (cleanTicker && autoAnswerStep1) {
    extraBlocks.push(
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `FOLIOTRACK PROMPT TEST INPUTS (STEP 1 PRE-ANSWERED)\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `1. Which stock?: ${cleanTicker}${stockContext?.name ? ` (${stockContext.name})` : ''}${stockContext?.exchange ? ` · ${stockContext.exchange}` : ''}\n` +
      `2. Investment horizon?: ${cleanHorizon}\n` +
      `Both Step 1 questions are already answered above. Do NOT stop at Step 1: proceed immediately with the full analysis and final output format specified in the prompt.`
    );
  } else if (cleanTicker && !autoAnswerStep1 && basePrompt && !basePrompt.includes(cleanTicker)) {
    extraBlocks.push(`Target Stock: ${cleanTicker}${stockContext?.name ? ` (${stockContext.name})` : ''} | Investment Horizon: ${cleanHorizon}`);
  }

  if (injectFolioContext && (stockContext || builtFolioPrompt)) {
    // Avoid duplicating snapshot lines if the prompt already IS the FolioTrack built-in prompt
    const isAlreadyFolioPrompt = builtFolioPrompt?.prompt && basePrompt === builtFolioPrompt.prompt;
    if (!isAlreadyFolioPrompt) {
      const ctxText = formatSnapshotContextForPromptTest(stockContext, builtFolioPrompt);
      if (ctxText) extraBlocks.push(ctxText);
    }
  }

  const compiledUserPrompt = extraBlocks.length > 0
    ? `${basePrompt}\n\n${extraBlocks.join('\n\n')}`
    : basePrompt;

  const isHtmlPrompt = /RENDERING RULE|single self-contained HTML artifact|Start directly with <style>|<div class="wrap">/i.test(basePrompt);
  const defaultSystem = isHtmlPrompt
    ? 'You are an institutional equity fundamental analyst. Follow every operating rule and rendering instruction strictly. When an HTML artifact is requested, output ONLY raw HTML starting directly with <style> and containing no markdown or code fences.'
    : 'Sei FolioTrack AI Prompt Lab, analista finanziario senior indipendente. Segui fedelmente le istruzioni del prompt utente utilizzando i dati verificati disponibili.';

  const systemPromptUsed = String(systemPrompt || '').trim() || defaultSystem;

  return {
    compiledUserPrompt,
    systemPromptUsed,
    isHtmlPrompt,
    ticker: cleanTicker || null,
    horizon: cleanHorizon
  };
}

module.exports = {
  US_EU_FUNDAMENTAL_HTML_PROMPT,
  QUICK_FUNDAMENTAL_MD_PROMPT,
  PROMPT_TEST_PRESETS,
  stripMarkdownCodeFences,
  detectAndExtractPromptOutput,
  formatSnapshotContextForPromptTest,
  buildPromptTestExecutionPayload
};
