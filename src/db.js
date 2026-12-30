const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const { encrypt, decrypt } = require('./crypto');

let dbInstance = null;
let currentDbPath = null;

/**
 * Returns the current active database instance, initializing it if necessary.
 * @returns {Database.Database}
 */
function getDb() {
  if (!dbInstance || !dbInstance.open) {
    initDb(currentDbPath);
  }
  return dbInstance;
}

/**
 * Initializes and returns the SQLite database connection.
 * @param {string} [customPath] - Optional override for DB path (useful for testing)
 * @returns {Database.Database}
 */
function initDb(customPath = null) {
  if (dbInstance && dbInstance.open) {
    if (customPath && customPath !== currentDbPath) {
      closeDb();
    } else {
      return dbInstance;
    }
  }

  const dbPath = customPath || process.env.DB_PATH || path.join(__dirname, '..', 'data', 'foliotrack.db');
  currentDbPath = dbPath;

  // Ensure the directory exists if not an in-memory database
  if (dbPath !== ':memory:') {
    const dbDir = path.dirname(path.resolve(dbPath));
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }
  }

  dbInstance = new Database(dbPath);

  // Enable WAL mode for high concurrency and Foreign Keys enforcement
  dbInstance.pragma('journal_mode = WAL');
  dbInstance.pragma('foreign_keys = ON');

  // Create tables schema
  createSchema(dbInstance);

  // Seed initial admin user if table is empty
  seedInitialAdmin(dbInstance);

  return dbInstance;
}

/**
 * Creates the complete DDL schema for Phase 1.
 * @param {Database.Database} database
 */
function createSchema(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      email TEXT UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('admin', 'user', 'viewer')),
      createdAt TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS settings (
      user_id INTEGER NOT NULL,
      key TEXT NOT NULL,
      value TEXT,
      PRIMARY KEY (user_id, key),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_sessions (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      token_hash TEXT,
      ip_address TEXT,
      user_agent TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_invite_tokens (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      label TEXT NOT NULL,
      token_prefix TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      allowed_uses INTEGER DEFAULT NULL,
      use_count INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT DEFAULT NULL,
      last_used_at TEXT DEFAULT NULL,
      last_used_ip TEXT DEFAULT NULL,
      revoked_at TEXT DEFAULT NULL,
      created_by INTEGER DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_user_invite_tokens_user ON user_invite_tokens(user_id);
    CREATE INDEX IF NOT EXISTS idx_user_invite_tokens_hash ON user_invite_tokens(token_hash);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      action TEXT NOT NULL,
      details TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS failed_logins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ip_address TEXT NOT NULL,
      username TEXT,
      attempted_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS portfolios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'Investimento' CHECK(type IN ('Investimento', 'Pensione', 'TFR', 'Trading', 'Liquidità')),
      currency TEXT NOT NULL DEFAULT 'EUR',
      costBasisMethod TEXT NOT NULL DEFAULT 'WAC' CHECK(costBasisMethod IN ('WAC', 'FIFO')),
      startDate TEXT,
      initialCash REAL NOT NULL DEFAULT 0.0,
      currentCash REAL NOT NULL DEFAULT 0.0,
      totalValue REAL NOT NULL DEFAULT 0.0,
      netValue REAL NOT NULL DEFAULT 0.0,
      estimatedTax REAL NOT NULL DEFAULT 0.0,
      performance1D REAL NOT NULL DEFAULT 0.0,
      performance1DPrePost REAL NOT NULL DEFAULT 0.0,
      totalDividends REAL NOT NULL DEFAULT 0.0,
      investedCapital REAL NOT NULL DEFAULT 0.0,
      assetCount INTEGER NOT NULL DEFAULT 0,
      color TEXT DEFAULT '#4f6b92',
      include_in_totals INTEGER NOT NULL DEFAULT 1,
      is_archived INTEGER NOT NULL DEFAULT 0,
      archivedAt TEXT DEFAULT NULL,
      taxRate REAL DEFAULT NULL,
      pensionIrpefRate REAL NOT NULL DEFAULT 25.0,
      pensionEnrollmentYear INTEGER DEFAULT NULL,
      tfrAvgSalary REAL NOT NULL DEFAULT 35000.0,
      createdAt TEXT NOT NULL DEFAULT (datetime('now')),
      updatedAt TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS portfolio_users (
      portfolio_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      role TEXT NOT NULL DEFAULT 'owner' CHECK(role IN ('owner', 'viewer')),
      PRIMARY KEY (portfolio_id, user_id),
      FOREIGN KEY (portfolio_id) REFERENCES portfolios(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticker TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      type TEXT DEFAULT 'EQUITY',
      exchange TEXT,
      currency TEXT NOT NULL DEFAULT 'EUR',
      currentPrice REAL NOT NULL DEFAULT 0.0,
      changePercent REAL DEFAULT 0.0,
      changeValue REAL DEFAULT 0.0,
      pe REAL,
      forwardPE REAL,
      eps REAL,
      beta REAL,
      dividendYield REAL DEFAULT 0.0,
      country TEXT,
      region TEXT,
      sector TEXT,
      industry TEXT DEFAULT NULL,
      equityCategory TEXT DEFAULT NULL CHECK(equityCategory IS NULL OR equityCategory IN ('DIFENSIVO', 'GROWTH', 'VALUE', 'FINANCIAL_SERVICES', 'GARP_QUALITY', 'CICLICO')),
      equityCategorySource TEXT NOT NULL DEFAULT 'AUTO' CHECK(equityCategorySource IN ('AUTO', 'MANUAL')),
      riskCategory TEXT DEFAULT 'MEDIUM' CHECK(riskCategory IN ('LOW', 'MEDIUM', 'HIGH')),
      targetPrice REAL,
      stopLoss REAL,
      openPrice REAL DEFAULT 0.0,
      highPrice REAL DEFAULT 0.0,
      lowPrice REAL DEFAULT 0.0,
      previousClose REAL DEFAULT 0.0,
      dataSource TEXT DEFAULT 'YAHOO' CHECK(dataSource IN ('YAHOO', 'BORSA_ITALIANA', 'GOOGLE', 'MANUAL', 'DELISTED')),
      quoteDate TEXT,
      marketState TEXT,
      regularMarketTime TEXT,
      preMarketPrice REAL DEFAULT NULL,
      preMarketChange REAL DEFAULT NULL,
      preMarketChangePercent REAL DEFAULT NULL,
      preMarketTime TEXT DEFAULT NULL,
      postMarketPrice REAL DEFAULT NULL,
      postMarketChange REAL DEFAULT NULL,
      postMarketChangePercent REAL DEFAULT NULL,
      postMarketTime TEXT DEFAULT NULL,
      lastSyncStatus TEXT DEFAULT 'OK',
      lastSyncError TEXT,
      lastSyncAt TEXT,
      historicalSyncStatus TEXT,
      historicalSyncError TEXT,
      historicalSyncAt TEXT,
      updatedAt TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      portfolioId INTEGER NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('BUY', 'SELL', 'DIVIDEND', 'INTEREST', 'DEPOSIT', 'WITHDRAWAL', 'TRANSFER', 'SPLIT', 'FEE', 'TAX')),
      assetTicker TEXT,
      date TEXT NOT NULL,
      quantity REAL NOT NULL DEFAULT 0.0,
      price REAL NOT NULL DEFAULT 0.0,
      commission REAL NOT NULL DEFAULT 0.0,
      tax REAL NOT NULL DEFAULT 0.0,
      exchangeRate REAL NOT NULL DEFAULT 1.0,
      amount REAL NOT NULL DEFAULT 0.0,
      notes TEXT,
      linkedTransactionId INTEGER,
      createdAt TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (portfolioId) REFERENCES portfolios(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS asset_quotes (
      ticker TEXT NOT NULL COLLATE NOCASE,
      date TEXT NOT NULL,
      close REAL NOT NULL,
      volume REAL,
      source TEXT NOT NULL,
      updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (ticker, date)
    );

    CREATE TABLE IF NOT EXISTS dividend_projections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      portfolioId INTEGER NOT NULL,
      assetTicker TEXT NOT NULL COLLATE NOCASE,
      projectedAnnualIncome REAL NOT NULL DEFAULT 0.0,
      projectedMonthlyIncome REAL NOT NULL DEFAULT 0.0,
      dividendYield REAL DEFAULT 0.0,
      sharesHeld REAL NOT NULL DEFAULT 0.0,
      currentPrice REAL NOT NULL DEFAULT 0.0,
      currency TEXT NOT NULL DEFAULT 'EUR',
      source TEXT DEFAULT 'AUTO',
      providerYield REAL DEFAULT 0.0,
      portfolioYield REAL DEFAULT 0.0,
      manualYield REAL DEFAULT NULL,
      isConfirmed INTEGER DEFAULT 0,
      notes TEXT DEFAULT NULL,
      calculatedAt TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(portfolioId, assetTicker),
      FOREIGN KEY (portfolioId) REFERENCES portfolios(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS portfolio_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      portfolioId INTEGER NOT NULL,
      date TEXT NOT NULL,
      totalValue REAL NOT NULL,
      cashValue REAL NOT NULL,
      assetValue REAL NOT NULL,
      netDeposits REAL NOT NULL,
      equityValue REAL NOT NULL DEFAULT 0.0,
      equityNetDeposits REAL NOT NULL DEFAULT 0.0,
      user_id INTEGER,
      createdAt TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(portfolioId, date),
      FOREIGN KEY (portfolioId) REFERENCES portfolios(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS portfolio_losses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      portfolioId INTEGER NOT NULL,
      year INTEGER NOT NULL,
      amount REAL NOT NULL,
      residualAmount REAL NOT NULL,
      expiryDate TEXT NOT NULL,
      notes TEXT,
      assetType TEXT NOT NULL DEFAULT 'EQUITY',
      taxRate REAL NOT NULL DEFAULT 0.26,
      createdAt TEXT NOT NULL DEFAULT (datetime('now')),
      updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (portfolioId) REFERENCES portfolios(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS currency_rates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pair TEXT NOT NULL UNIQUE,
      fromCurrency TEXT NOT NULL,
      toCurrency TEXT NOT NULL,
      rate REAL NOT NULL,
      source TEXT DEFAULT 'YAHOO',
      updatedAt TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS rebalance_targets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      portfolio_id INTEGER,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'ASSET_CLASS' CHECK(type IN ('ASSET_CLASS', 'HOLDING')),
      toleranceBand REAL NOT NULL DEFAULT 2.0,
      rebalanceMode TEXT NOT NULL DEFAULT 'CASH_FIRST' CHECK(rebalanceMode IN ('CASH_FIRST', 'FULL_REBALANCE')),
      allowFractional INTEGER NOT NULL DEFAULT 0,
      minTradeSize REAL NOT NULL DEFAULT 25.0,
      cashBuffer REAL NOT NULL DEFAULT 0.0,
      allocations TEXT NOT NULL,
      createdAt TEXT NOT NULL DEFAULT (datetime('now')),
      updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (portfolio_id) REFERENCES portfolios(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS portfolio_news (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticker TEXT NOT NULL COLLATE NOCASE,
      title TEXT NOT NULL,
      link TEXT NOT NULL UNIQUE,
      publisher TEXT,
      pubDate TEXT NOT NULL,
      summary TEXT,
      source TEXT DEFAULT 'GOOGLE_NEWS',
      createdAt TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS asset_important_news (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticker TEXT NOT NULL COLLATE NOCASE,
      rank INTEGER NOT NULL DEFAULT 1,
      title TEXT NOT NULL,
      summary TEXT,
      link TEXT NOT NULL,
      publisher TEXT,
      pubDate TEXT,
      category TEXT,
      sentiment TEXT,
      source TEXT DEFAULT 'AI_SEARCH',
      aiModel TEXT,
      aiProvider TEXT,
      userId INTEGER,
      updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(ticker, rank)
    );

    CREATE TABLE IF NOT EXISTS analysis_watchlist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticker TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT,
      stopLoss REAL DEFAULT NULL,
      takeProfit REAL DEFAULT NULL,
      notes TEXT DEFAULT NULL,
      equityCategory TEXT DEFAULT NULL,
      manualOverride INTEGER NOT NULL DEFAULT 0,
      isMonitored INTEGER DEFAULT 1,
      createdAt TEXT NOT NULL DEFAULT (datetime('now')),
      updatedAt TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS analysis_fundamentals_cache (
      ticker TEXT PRIMARY KEY COLLATE NOCASE,
      data TEXT NOT NULL,
      updatedAt TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sec_edgar_cache (
      ticker TEXT PRIMARY KEY COLLATE NOCASE,
      data TEXT NOT NULL,
      updatedAt TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS dashboard_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL DEFAULT 1,
      portfolio_id INTEGER DEFAULT NULL,
      ticker TEXT NOT NULL COLLATE NOCASE,
      type TEXT NOT NULL CHECK(type IN ('EARNINGS', 'DIVIDEND')),
      event_date TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      details TEXT,
      is_acknowledged INTEGER NOT NULL DEFAULT 0,
      acknowledged_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, ticker, type, event_date)
    );

    CREATE TABLE IF NOT EXISTS ai_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      portfolio_id TEXT NOT NULL DEFAULT 'all',
      portfolio_name TEXT DEFAULT 'Tutti i Portafogli',
      report_type TEXT NOT NULL DEFAULT 'REPORT_SETTIMANALE',
      report_title TEXT NOT NULL,
      ticker TEXT DEFAULT NULL,
      equity_category TEXT DEFAULT NULL,
      verdict TEXT DEFAULT NULL,
      verdict_summary TEXT DEFAULT NULL,
      prompt_version TEXT DEFAULT NULL,
      model TEXT NOT NULL,
      provider TEXT NOT NULL,
      prompt TEXT NOT NULL,
      content TEXT NOT NULL,
      metadata TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS prompt_version_registry (
      category TEXT PRIMARY KEY,
      version_num INTEGER NOT NULL,
      template_hash TEXT NOT NULL,
      version_tag TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE INDEX IF NOT EXISTS idx_ai_reports_user_created ON ai_reports(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_ai_reports_portfolio ON ai_reports(portfolio_id);

    CREATE TABLE IF NOT EXISTS ai_stock_schedules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      ticker TEXT NOT NULL,
      frequency TEXT NOT NULL DEFAULT 'ONCE' CHECK(frequency IN ('ONCE', 'DAILY', 'WEEKLY', 'MONTHLY')),
      run_hour INTEGER NOT NULL DEFAULT 22,
      run_minute INTEGER NOT NULL DEFAULT 0,
      day_of_week INTEGER DEFAULT NULL,
      provider TEXT NOT NULL DEFAULT 'gemini',
      model TEXT NOT NULL DEFAULT 'gemini-flash-latest',
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'RUNNING', 'COMPLETED', 'RETRY_WAIT', 'FAILED', 'PAUSED')),
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      next_run_at TEXT NOT NULL,
      last_run_at TEXT DEFAULT NULL,
      last_report_id INTEGER DEFAULT NULL,
      last_verdict TEXT DEFAULT NULL,
      last_error TEXT DEFAULT NULL,
      batch_job_id INTEGER DEFAULT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_ai_stock_schedules_due ON ai_stock_schedules(enabled, status, next_run_at);
    CREATE INDEX IF NOT EXISTS idx_ai_stock_schedules_user ON ai_stock_schedules(user_id, ticker);

    CREATE TABLE IF NOT EXISTS ai_batch_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      provider TEXT NOT NULL DEFAULT 'openrouter',
      model TEXT NOT NULL,
      external_batch_id TEXT DEFAULT NULL,
      status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK(status IN ('SUBMITTED', 'VALIDATING', 'IN_PROGRESS', 'COMPLETED', 'FAILED', 'EXPIRED', 'CANCELLED')),
      request_count INTEGER NOT NULL DEFAULT 0,
      items_json TEXT DEFAULT NULL,
      last_error TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      completed_at TEXT DEFAULT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_ai_batch_jobs_user_status ON ai_batch_jobs(user_id, status);

    CREATE TABLE IF NOT EXISTS openrouter_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      report_id INTEGER DEFAULT NULL,
      batch_job_id INTEGER DEFAULT NULL,
      generation_id TEXT DEFAULT NULL,
      ticker TEXT DEFAULT NULL,
      operation_type TEXT NOT NULL DEFAULT 'STOCK_ANALYSIS',
      requested_model TEXT NOT NULL,
      served_model TEXT DEFAULT NULL,
      upstream_provider TEXT DEFAULT NULL,
      requested_tier TEXT DEFAULT NULL,
      served_tier TEXT DEFAULT NULL,
      is_discounted INTEGER NOT NULL DEFAULT 0,
      discount_note TEXT DEFAULT NULL,
      prompt_tokens INTEGER DEFAULT NULL,
      completion_tokens INTEGER DEFAULT NULL,
      reasoning_tokens INTEGER DEFAULT NULL,
      cached_tokens INTEGER DEFAULT NULL,
      total_tokens INTEGER DEFAULT NULL,
      cost_usd REAL DEFAULT NULL,
      upstream_inference_cost REAL DEFAULT NULL,
      standard_estimated_cost_usd REAL DEFAULT NULL,
      estimated_savings_usd REAL DEFAULT NULL,
      estimated_savings_pct REAL DEFAULT NULL,
      status TEXT NOT NULL DEFAULT 'COMPLETED',
      latency_ms INTEGER DEFAULT NULL,
      raw_usage_json TEXT DEFAULT NULL,
      error_message TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS pension_annual_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      portfolio_id INTEGER NOT NULL,
      year INTEGER NOT NULL,
      compartment TEXT NOT NULL,
      ticker TEXT NOT NULL,
      quota_pct REAL DEFAULT 100.0,
      units REAL NOT NULL DEFAULT 0,
      unit_value REAL NOT NULL DEFAULT 0,
      position_value REAL NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(portfolio_id, year, compartment),
      FOREIGN KEY (portfolio_id) REFERENCES portfolios(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_pension_annual_port_year ON pension_annual_snapshots(portfolio_id, year);

    CREATE TABLE IF NOT EXISTS pension_operations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      portfolio_id INTEGER NOT NULL,
      op_type TEXT NOT NULL DEFAULT 'CT',
      op_label TEXT DEFAULT NULL,
      employer TEXT DEFAULT NULL,
      op_date TEXT NOT NULL,
      val_date TEXT NOT NULL,
      year INTEGER NOT NULL,
      compartment TEXT NOT NULL,
      ticker TEXT NOT NULL,
      contr_lav REAL NOT NULL DEFAULT 0,
      contr_dat_lav REAL NOT NULL DEFAULT 0,
      tfr REAL NOT NULL DEFAULT 0,
      altro REAL NOT NULL DEFAULT 0,
      uscite REAL NOT NULL DEFAULT 0,
      spese REAL NOT NULL DEFAULT 0,
      invested_amount REAL NOT NULL DEFAULT 0,
      unit_value REAL NOT NULL DEFAULT 0,
      units REAL NOT NULL DEFAULT 0,
      action_type TEXT NOT NULL DEFAULT 'BUY',
      status TEXT NOT NULL DEFAULT 'Abbinato',
      is_pending INTEGER NOT NULL DEFAULT 0,
      row_hash TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (portfolio_id) REFERENCES portfolios(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_pension_ops_port_year ON pension_operations(portfolio_id, year, val_date);

    CREATE TABLE IF NOT EXISTS pension_statement_meta (
      portfolio_id INTEGER PRIMARY KEY,
      reported_position_value REAL DEFAULT NULL,
      reported_nav_date TEXT DEFAULT NULL,
      pdf_totals_json TEXT DEFAULT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (portfolio_id) REFERENCES portfolios(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS pension_initial_positions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      portfolio_id INTEGER NOT NULL,
      position_date TEXT NOT NULL,
      compartment TEXT NOT NULL,
      ticker TEXT NOT NULL,
      units REAL NOT NULL DEFAULT 0,
      unit_value REAL NOT NULL DEFAULT 0,
      position_value REAL NOT NULL DEFAULT 0,
      cost_basis REAL DEFAULT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(portfolio_id, compartment),
      FOREIGN KEY (portfolio_id) REFERENCES portfolios(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_pension_init_port ON pension_initial_positions(portfolio_id, position_date);

    CREATE INDEX IF NOT EXISTS idx_or_tx_user_created ON openrouter_transactions(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_or_tx_report ON openrouter_transactions(report_id);
    CREATE INDEX IF NOT EXISTS idx_or_tx_ticker ON openrouter_transactions(user_id, ticker);

    CREATE INDEX IF NOT EXISTS idx_dashboard_alerts_user_ack ON dashboard_alerts(user_id, is_acknowledged, event_date);
    CREATE INDEX IF NOT EXISTS idx_dashboard_alerts_ticker ON dashboard_alerts(ticker);

    CREATE INDEX IF NOT EXISTS idx_portfolio_news_ticker ON portfolio_news(ticker);
    CREATE INDEX IF NOT EXISTS idx_portfolio_news_pubDate ON portfolio_news(pubDate DESC);
    CREATE INDEX IF NOT EXISTS idx_asset_important_news_ticker ON asset_important_news(ticker, rank);

    CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON user_sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at ON user_sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_user_id ON audit_logs(user_id);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_failed_logins_ip_time ON failed_logins(ip_address, attempted_at);
    CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id ON push_subscriptions(user_id);
    CREATE INDEX IF NOT EXISTS idx_portfolios_name ON portfolios(name);
    CREATE INDEX IF NOT EXISTS idx_portfolio_users_user ON portfolio_users(user_id);
    CREATE INDEX IF NOT EXISTS idx_transactions_portfolio ON transactions(portfolioId);
    CREATE INDEX IF NOT EXISTS idx_transactions_portfolio_date_id ON transactions(portfolioId, date, id);
    CREATE INDEX IF NOT EXISTS idx_transactions_portfolio_ticker ON transactions(portfolioId, assetTicker);
    CREATE INDEX IF NOT EXISTS idx_transactions_ticker ON transactions(assetTicker);
    CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date);
    CREATE INDEX IF NOT EXISTS idx_asset_quotes_date ON asset_quotes(date);
    CREATE INDEX IF NOT EXISTS idx_dividend_projections_port ON dividend_projections(portfolioId);
    CREATE INDEX IF NOT EXISTS idx_rebalance_targets_user ON rebalance_targets(user_id);
    CREATE INDEX IF NOT EXISTS idx_rebalance_targets_port ON rebalance_targets(portfolio_id);
  `);

  // Safe migration checks for existing databases
  try {
    database.exec("ALTER TABLE assets ADD COLUMN dataSource TEXT DEFAULT 'YAHOO'");
    // Sync prompt version registry and backfill prompt_version on historical WATCHLIST_STOCK_ANALYSIS reports
    const { syncAllPromptVersions, formatPromptVersionTag } = require('./utils/watchlistAiPrompt');
    syncAllPromptVersions(database);
    const missingVerRows = database.prepare(`
      SELECT id, equity_category, metadata
      FROM ai_reports
      WHERE report_type = 'WATCHLIST_STOCK_ANALYSIS'
        AND (prompt_version IS NULL OR TRIM(prompt_version) = '')
    `).all();
    const updPromptVerStmt = database.prepare('UPDATE ai_reports SET prompt_version = ? WHERE id = ?');
    for (const r of missingVerRows) {
      let meta = {};
      try { if (r.metadata) meta = JSON.parse(r.metadata); } catch {}
      const vTag = meta.promptVersion || meta.inputSnapshot?.promptVersion || formatPromptVersionTag(r.equity_category, 1);
      updPromptVerStmt.run(vTag, r.id);
    }
  } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN lastSyncStatus TEXT DEFAULT 'OK'"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN lastSyncError TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN lastSyncAt TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN historicalSyncStatus TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN historicalSyncError TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN historicalSyncAt TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN openPrice REAL DEFAULT 0.0"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN highPrice REAL DEFAULT 0.0"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN lowPrice REAL DEFAULT 0.0"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN previousClose REAL DEFAULT 0.0"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN marketState TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN regularMarketTime TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN preMarketPrice REAL DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN preMarketChange REAL DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN preMarketChangePercent REAL DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN preMarketTime TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN postMarketPrice REAL DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN postMarketChange REAL DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN postMarketChangePercent REAL DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN postMarketTime TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN taxRate REAL DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN taxCategory TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE portfolio_losses ADD COLUMN assetType TEXT DEFAULT 'EQUITY'"); } catch {}
  try { database.exec("ALTER TABLE portfolio_losses ADD COLUMN taxRate REAL DEFAULT 0.26"); } catch {}
  try { database.exec("CREATE INDEX IF NOT EXISTS idx_portfolio_losses_port_type_exp ON portfolio_losses(portfolioId, assetType, expiryDate)"); } catch {}
  try { database.exec("ALTER TABLE portfolios ADD COLUMN netValue REAL DEFAULT 0.0"); } catch {}
  try { database.exec("ALTER TABLE portfolios ADD COLUMN estimatedTax REAL DEFAULT 0.0"); } catch {}
  try { database.exec("ALTER TABLE portfolios ADD COLUMN taxRate REAL DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE portfolios ADD COLUMN pensionIrpefRate REAL NOT NULL DEFAULT 25.0"); } catch {}
  try { database.exec("ALTER TABLE portfolios ADD COLUMN pensionEnrollmentYear INTEGER DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE portfolios ADD COLUMN tfrAvgSalary REAL NOT NULL DEFAULT 35000.0"); } catch {}

  // Upgrade existing portfolios CHECK constraint to include 'TFR' and normalize legacy TFR portfolios
  try {
    const portSchemaRow = database.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='portfolios'").get();
    if (portSchemaRow && portSchemaRow.sql && portSchemaRow.sql.includes('CHECK') && !portSchemaRow.sql.includes("'TFR'")) {
      database.pragma('foreign_keys = OFF');
      database.exec(`
        BEGIN TRANSACTION;
        CREATE TABLE portfolios_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          type TEXT NOT NULL DEFAULT 'Investimento' CHECK(type IN ('Investimento', 'Pensione', 'TFR', 'Trading', 'Liquidità')),
          currency TEXT NOT NULL DEFAULT 'EUR',
          costBasisMethod TEXT NOT NULL DEFAULT 'WAC' CHECK(costBasisMethod IN ('WAC', 'FIFO')),
          startDate TEXT,
          initialCash REAL NOT NULL DEFAULT 0.0,
          currentCash REAL NOT NULL DEFAULT 0.0,
          totalValue REAL NOT NULL DEFAULT 0.0,
          netValue REAL NOT NULL DEFAULT 0.0,
          estimatedTax REAL NOT NULL DEFAULT 0.0,
          performance1D REAL NOT NULL DEFAULT 0.0,
          performance1DPrePost REAL NOT NULL DEFAULT 0.0,
          totalDividends REAL NOT NULL DEFAULT 0.0,
          investedCapital REAL NOT NULL DEFAULT 0.0,
          assetCount INTEGER NOT NULL DEFAULT 0,
          color TEXT DEFAULT '#4f6b92',
          include_in_totals INTEGER NOT NULL DEFAULT 1,
          is_archived INTEGER NOT NULL DEFAULT 0,
          archivedAt TEXT DEFAULT NULL,
          taxRate REAL DEFAULT NULL,
          pensionIrpefRate REAL NOT NULL DEFAULT 25.0,
          pensionEnrollmentYear INTEGER DEFAULT NULL,
          tfrAvgSalary REAL NOT NULL DEFAULT 35000.0,
          createdAt TEXT NOT NULL DEFAULT (datetime('now')),
          updatedAt TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
      const oldPortCols = new Set(database.prepare('PRAGMA table_info(portfolios)').all().map(c => c.name));
      const newPortCols = database.prepare('PRAGMA table_info(portfolios_new)').all().map(c => c.name);
      const commonPortCols = newPortCols.filter(c => oldPortCols.has(c));
      if (commonPortCols.length > 0) {
        const colSql = commonPortCols.join(', ');
        database.exec(`INSERT INTO portfolios_new (${colSql}) SELECT ${colSql} FROM portfolios;`);
      }
      database.exec(`
        DROP TABLE portfolios;
        ALTER TABLE portfolios_new RENAME TO portfolios;
        COMMIT;
      `);
      database.pragma('foreign_keys = ON');
    }
    database.exec(`
      UPDATE portfolios
      SET type = 'TFR',
          taxRate = NULL,
          tfrAvgSalary = COALESCE(tfrAvgSalary, 35000.0)
      WHERE type = 'Pensione'
        AND (UPPER(TRIM(name)) = 'TFR' OR UPPER(name) LIKE '%TRATTAMENTO FINE RAPPORTO%');
    `);
  } catch (migErr) {
    try { database.exec('ROLLBACK'); } catch {}
    try { database.pragma('foreign_keys = ON'); } catch {}
    console.warn('[DB Migration] Impossibile aggiornare CHECK portfolios.type (TFR):', migErr.message);
  }
  try { database.exec("ALTER TABLE portfolios ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0"); } catch {}
  try { database.exec("ALTER TABLE portfolios ADD COLUMN archivedAt TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE dividend_projections ADD COLUMN source TEXT DEFAULT 'AUTO'"); } catch {}
  try { database.exec("ALTER TABLE dividend_projections ADD COLUMN providerYield REAL DEFAULT 0.0"); } catch {}
  try { database.exec("ALTER TABLE dividend_projections ADD COLUMN portfolioYield REAL DEFAULT 0.0"); } catch {}
  try { database.exec("ALTER TABLE dividend_projections ADD COLUMN manualYield REAL DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE dividend_projections ADD COLUMN isConfirmed INTEGER DEFAULT 0"); } catch {}
  try { database.exec("ALTER TABLE dividend_projections ADD COLUMN notes TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE portfolio_history ADD COLUMN equityValue REAL NOT NULL DEFAULT 0.0"); } catch {}
  try { database.exec("ALTER TABLE portfolio_history ADD COLUMN equityNetDeposits REAL NOT NULL DEFAULT 0.0"); } catch {}

  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS analysis_watchlist (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ticker TEXT NOT NULL UNIQUE COLLATE NOCASE,
        name TEXT,
        stopLoss REAL DEFAULT NULL,
        takeProfit REAL DEFAULT NULL,
        alertType TEXT DEFAULT NULL,
        alertPrice REAL DEFAULT NULL,
        alertBaselinePrice REAL DEFAULT NULL,
        analysisUrl TEXT DEFAULT NULL,
        notes TEXT DEFAULT NULL,
        isMonitored INTEGER DEFAULT 1,
        createdAt TEXT NOT NULL DEFAULT (datetime('now')),
        updatedAt TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS analysis_fundamentals_cache (
        ticker TEXT PRIMARY KEY COLLATE NOCASE,
        data TEXT NOT NULL,
        updatedAt TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS sec_edgar_cache (
        ticker TEXT PRIMARY KEY COLLATE NOCASE,
        data TEXT NOT NULL,
        updatedAt TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS dashboard_alerts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL DEFAULT 1,
        portfolio_id INTEGER DEFAULT NULL,
        ticker TEXT NOT NULL COLLATE NOCASE,
        type TEXT NOT NULL CHECK(type IN ('EARNINGS', 'DIVIDEND', 'WATCHLIST_BUY', 'WATCHLIST_SELL')),
        event_date TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        details TEXT,
        is_acknowledged INTEGER NOT NULL DEFAULT 0,
        acknowledged_at TEXT DEFAULT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(user_id, ticker, type, event_date)
      );
      CREATE INDEX IF NOT EXISTS idx_dashboard_alerts_user_ack ON dashboard_alerts(user_id, is_acknowledged, event_date);
      CREATE INDEX IF NOT EXISTS idx_dashboard_alerts_ticker ON dashboard_alerts(ticker);
      CREATE INDEX IF NOT EXISTS idx_analysis_watchlist_ticker ON analysis_watchlist(ticker);
    `);
    // Sync prompt version registry and backfill prompt_version on historical WATCHLIST_STOCK_ANALYSIS reports
    const { syncAllPromptVersions, formatPromptVersionTag } = require('./utils/watchlistAiPrompt');
    syncAllPromptVersions(database);
    const missingVerRows = database.prepare(`
      SELECT id, equity_category, metadata
      FROM ai_reports
      WHERE report_type = 'WATCHLIST_STOCK_ANALYSIS'
        AND (prompt_version IS NULL OR TRIM(prompt_version) = '')
    `).all();
    const updPromptVerStmt = database.prepare('UPDATE ai_reports SET prompt_version = ? WHERE id = ?');
    for (const r of missingVerRows) {
      let meta = {};
      try { if (r.metadata) meta = JSON.parse(r.metadata); } catch {}
      const vTag = meta.promptVersion || meta.inputSnapshot?.promptVersion || formatPromptVersionTag(r.equity_category, 1);
      updPromptVerStmt.run(vTag, r.id);
    }
  } catch {}

  try { database.exec("ALTER TABLE analysis_watchlist ADD COLUMN alertType TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE analysis_watchlist ADD COLUMN alertPrice REAL DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE analysis_watchlist ADD COLUMN alertBaselinePrice REAL DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE analysis_watchlist ADD COLUMN analysisUrl TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE analysis_watchlist ADD COLUMN equityCategory TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE analysis_watchlist ADD COLUMN manualOverride INTEGER NOT NULL DEFAULT 0"); } catch {}

  // Safe migration for existing DBs where dashboard_alerts had strict CHECK(type IN ('EARNINGS', 'DIVIDEND'))
  try {
    const schemaRow = database.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='dashboard_alerts'").get();
    if (schemaRow && schemaRow.sql && !schemaRow.sql.includes('WATCHLIST_BUY')) {
      database.exec(`
        BEGIN TRANSACTION;
        ALTER TABLE dashboard_alerts RENAME TO dashboard_alerts_old;
        CREATE TABLE dashboard_alerts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL DEFAULT 1,
          portfolio_id INTEGER DEFAULT NULL,
          ticker TEXT NOT NULL COLLATE NOCASE,
          type TEXT NOT NULL CHECK(type IN ('EARNINGS', 'DIVIDEND', 'WATCHLIST_BUY', 'WATCHLIST_SELL')),
          event_date TEXT NOT NULL,
          title TEXT NOT NULL,
          message TEXT NOT NULL,
          details TEXT,
          is_acknowledged INTEGER NOT NULL DEFAULT 0,
          acknowledged_at TEXT DEFAULT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE(user_id, ticker, type, event_date)
        );
        INSERT INTO dashboard_alerts (id, user_id, portfolio_id, ticker, type, event_date, title, message, details, is_acknowledged, acknowledged_at, created_at)
        SELECT id, user_id, portfolio_id, ticker, type, event_date, title, message, details, is_acknowledged, acknowledged_at, created_at FROM dashboard_alerts_old;
        DROP TABLE dashboard_alerts_old;
        CREATE INDEX IF NOT EXISTS idx_dashboard_alerts_user_ack ON dashboard_alerts(user_id, is_acknowledged, event_date);
        CREATE INDEX IF NOT EXISTS idx_dashboard_alerts_ticker ON dashboard_alerts(ticker);
        COMMIT;
      `);
    }
    // Sync prompt version registry and backfill prompt_version on historical WATCHLIST_STOCK_ANALYSIS reports
    const { syncAllPromptVersions, formatPromptVersionTag } = require('./utils/watchlistAiPrompt');
    syncAllPromptVersions(database);
    const missingVerRows = database.prepare(`
      SELECT id, equity_category, metadata
      FROM ai_reports
      WHERE report_type = 'WATCHLIST_STOCK_ANALYSIS'
        AND (prompt_version IS NULL OR TRIM(prompt_version) = '')
    `).all();
    const updPromptVerStmt = database.prepare('UPDATE ai_reports SET prompt_version = ? WHERE id = ?');
    for (const r of missingVerRows) {
      let meta = {};
      try { if (r.metadata) meta = JSON.parse(r.metadata); } catch {}
      const vTag = meta.promptVersion || meta.inputSnapshot?.promptVersion || formatPromptVersionTag(r.equity_category, 1);
      updPromptVerStmt.run(vTag, r.id);
    }
  } catch {}

  // Safe migration: fix manual non-equity instruments (Conto Deposito, Buono Postale, TFR, Fondo Pensione)
  try {
    database.exec(`
      UPDATE assets
      SET type = 'DEPOSITO_VINCOLATO',
          dataSource = 'MANUAL',
          riskCategory = 'LOW',
          sector = CASE WHEN sector IS NULL OR sector = '' OR sector = 'Unclassified' THEN 'Liquidità' ELSE sector END,
          region = CASE WHEN region IS NULL OR region = '' OR region = 'Global' THEN 'Europe' ELSE region END
      WHERE (ticker LIKE 'CD_%' OR ticker LIKE 'CD-%' OR ticker LIKE '%IFIS%' OR ticker LIKE '%RENDIMAX%' OR name LIKE '%Conto Deposito%' OR name LIKE '%Deposito Vincolato%' OR name LIKE '%IFIS%' OR name LIKE '%Rendimax%')
        AND (type = 'EQUITY' OR type = 'STOCK' OR type = 'CASH' OR type = 'DEPOSITO' OR type = 'DEPOSITO_VINCOLATO' OR type IS NULL);

      UPDATE assets
      SET type = 'BUONO_POSTALE',
          dataSource = 'MANUAL',
          riskCategory = 'LOW',
          sector = CASE WHEN sector IS NULL OR sector = '' OR sector = 'Unclassified' THEN 'Fixed Income' ELSE sector END,
          region = CASE WHEN region IS NULL OR region = '' OR region = 'Global' THEN 'Europe' ELSE region END
      WHERE (ticker LIKE 'BP_%' OR ticker LIKE 'BP-%' OR ticker LIKE 'BFP%' OR name LIKE '%Buon%Postal%')
        AND (type = 'EQUITY' OR type = 'STOCK' OR type = 'BOND' OR type = 'BUONO_POSTALE' OR type IS NULL);

      UPDATE assets
      SET type = 'TFR',
          dataSource = 'MANUAL',
          riskCategory = 'LOW'
      WHERE UPPER(ticker) = 'TFR'
        AND (type = 'EQUITY' OR type = 'TFR' OR type IS NULL);

      UPDATE assets
      SET type = 'FONDO_PENSIONE',
          dataSource = 'MANUAL',
          riskCategory = 'LOW'
      WHERE (name LIKE '%Fondo Pensione%' OR ticker LIKE '%PENS%')
        AND (type = 'EQUITY' OR type = 'FONDO_PENSIONE' OR type IS NULL);

      UPDATE assets
      SET riskCategory = 'LOW'
      WHERE type IN ('DEPOSITO_VINCOLATO', 'BUONO_POSTALE', 'TFR', 'FONDO_PENSIONE', 'CASH')
        AND (riskCategory IS NULL OR riskCategory = 'MEDIUM');
    `);
    // Sync prompt version registry and backfill prompt_version on historical WATCHLIST_STOCK_ANALYSIS reports
    const { syncAllPromptVersions, formatPromptVersionTag } = require('./utils/watchlistAiPrompt');
    syncAllPromptVersions(database);
    const missingVerRows = database.prepare(`
      SELECT id, equity_category, metadata
      FROM ai_reports
      WHERE report_type = 'WATCHLIST_STOCK_ANALYSIS'
        AND (prompt_version IS NULL OR TRIM(prompt_version) = '')
    `).all();
    const updPromptVerStmt = database.prepare('UPDATE ai_reports SET prompt_version = ? WHERE id = ?');
    for (const r of missingVerRows) {
      let meta = {};
      try { if (r.metadata) meta = JSON.parse(r.metadata); } catch {}
      const vTag = meta.promptVersion || meta.inputSnapshot?.promptVersion || formatPromptVersionTag(r.equity_category, 1);
      updPromptVerStmt.run(vTag, r.id);
    }
  } catch {}

  try { database.exec("ALTER TABLE assets ADD COLUMN industry TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN equityCategory TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE assets ADD COLUMN equityCategorySource TEXT NOT NULL DEFAULT 'AUTO'"); } catch {}
  try { database.exec("ALTER TABLE pension_operations ADD COLUMN op_label TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE pension_operations ADD COLUMN employer TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE pension_operations ADD COLUMN status TEXT NOT NULL DEFAULT 'Abbinato'"); } catch {}
  try { database.exec("ALTER TABLE pension_operations ADD COLUMN is_pending INTEGER NOT NULL DEFAULT 0"); } catch {}
  try { database.exec("ALTER TABLE pension_operations ADD COLUMN row_hash TEXT DEFAULT NULL"); } catch {}
  try { database.exec("CREATE INDEX IF NOT EXISTS idx_pension_ops_hash ON pension_operations(portfolio_id, row_hash)"); } catch {}

  // Upgrade existing assets CHECK constraint to include FINANCIAL_SERVICES and GARP_QUALITY when missing
  try {
    const assetsSchemaRow = database.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='assets'").get();
    if (assetsSchemaRow && assetsSchemaRow.sql && assetsSchemaRow.sql.includes('CHECK') && (!assetsSchemaRow.sql.includes('FINANCIAL_SERVICES') || !assetsSchemaRow.sql.includes('GARP_QUALITY'))) {
      database.pragma('foreign_keys = OFF');
      database.exec(`
        BEGIN TRANSACTION;
        CREATE TABLE assets_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ticker TEXT NOT NULL UNIQUE COLLATE NOCASE,
          name TEXT NOT NULL,
          type TEXT DEFAULT 'EQUITY',
          exchange TEXT,
          currency TEXT NOT NULL DEFAULT 'EUR',
          currentPrice REAL NOT NULL DEFAULT 0.0,
          changePercent REAL DEFAULT 0.0,
          changeValue REAL DEFAULT 0.0,
          pe REAL,
          forwardPE REAL,
          eps REAL,
          beta REAL,
          dividendYield REAL DEFAULT 0.0,
          country TEXT,
          region TEXT,
          sector TEXT,
          industry TEXT DEFAULT NULL,
          equityCategory TEXT DEFAULT NULL CHECK(equityCategory IS NULL OR equityCategory IN ('DIFENSIVO', 'GROWTH', 'VALUE', 'FINANCIAL_SERVICES', 'GARP_QUALITY', 'CICLICO')),
          equityCategorySource TEXT NOT NULL DEFAULT 'AUTO' CHECK(equityCategorySource IN ('AUTO', 'MANUAL')),
          riskCategory TEXT DEFAULT 'MEDIUM' CHECK(riskCategory IN ('LOW', 'MEDIUM', 'HIGH')),
          targetPrice REAL,
          stopLoss REAL,
          openPrice REAL DEFAULT 0.0,
          highPrice REAL DEFAULT 0.0,
          lowPrice REAL DEFAULT 0.0,
          previousClose REAL DEFAULT 0.0,
          dataSource TEXT DEFAULT 'YAHOO' CHECK(dataSource IN ('YAHOO', 'BORSA_ITALIANA', 'GOOGLE', 'MANUAL', 'DELISTED')),
          quoteDate TEXT,
          marketState TEXT,
          regularMarketTime TEXT,
          preMarketPrice REAL DEFAULT NULL,
          preMarketChange REAL DEFAULT NULL,
          preMarketChangePercent REAL DEFAULT NULL,
          preMarketTime TEXT DEFAULT NULL,
          postMarketPrice REAL DEFAULT NULL,
          postMarketChange REAL DEFAULT NULL,
          postMarketChangePercent REAL DEFAULT NULL,
          postMarketTime TEXT DEFAULT NULL,
          lastSyncStatus TEXT DEFAULT 'OK',
          lastSyncError TEXT,
          lastSyncAt TEXT,
          historicalSyncStatus TEXT,
          historicalSyncError TEXT,
          historicalSyncAt TEXT,
          taxRate REAL DEFAULT NULL,
          taxCategory TEXT DEFAULT NULL,
          updatedAt TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
      const oldCols = new Set(database.prepare('PRAGMA table_info(assets)').all().map(c => c.name));
      const newCols = database.prepare('PRAGMA table_info(assets_new)').all().map(c => c.name);
      const commonCols = newCols.filter(c => oldCols.has(c));
      if (commonCols.length > 0) {
        const colSql = commonCols.join(', ');
        database.exec(`INSERT INTO assets_new (${colSql}) SELECT ${colSql} FROM assets;`);
      }
      database.exec(`
        DROP TABLE assets;
        ALTER TABLE assets_new RENAME TO assets;
        COMMIT;
      `);
      database.pragma('foreign_keys = ON');
    }
  } catch (migErr) {
    try { database.exec('ROLLBACK'); } catch {}
    try { database.pragma('foreign_keys = ON'); } catch {}
    console.warn('[DB Migration] Impossibile aggiornare CHECK assets.equityCategory:', migErr.message);
  }

  // Ensure equityCategory is NULL for non-equity instruments and kept up-to-date automatically for AUTO equities
  try {
    const { isEquityAssetType, resolveEffectiveEquityCategory } = require('./utils/equityStyle');
    const allAssets = database.prepare('SELECT id, ticker, name, type, sector, industry, pe, forwardPE, beta, dividendYield, equityCategory, equityCategorySource FROM assets').all();
    const watchRows = database.prepare('SELECT id, ticker, equityCategory, COALESCE(manualOverride, 0) as manualOverride FROM analysis_watchlist').all();
    const watchMap = new Map(watchRows.map(w => [String(w.ticker || '').toUpperCase(), w]));
    const fundMap = new Map();
    try {
      const fRows = database.prepare('SELECT ticker, data FROM analysis_fundamentals_cache').all();
      for (const fr of fRows) {
        try { fundMap.set(String(fr.ticker || '').toUpperCase(), JSON.parse(fr.data)); } catch {}
      }
      // Sync prompt version registry and backfill prompt_version on historical WATCHLIST_STOCK_ANALYSIS reports
    const { syncAllPromptVersions, formatPromptVersionTag } = require('./utils/watchlistAiPrompt');
    syncAllPromptVersions(database);
    const missingVerRows = database.prepare(`
      SELECT id, equity_category, metadata
      FROM ai_reports
      WHERE report_type = 'WATCHLIST_STOCK_ANALYSIS'
        AND (prompt_version IS NULL OR TRIM(prompt_version) = '')
    `).all();
    const updPromptVerStmt = database.prepare('UPDATE ai_reports SET prompt_version = ? WHERE id = ?');
    for (const r of missingVerRows) {
      let meta = {};
      try { if (r.metadata) meta = JSON.parse(r.metadata); } catch {}
      const vTag = meta.promptVersion || meta.inputSnapshot?.promptVersion || formatPromptVersionTag(r.equity_category, 1);
      updPromptVerStmt.run(vTag, r.id);
    }
  } catch {}

    const clearNonEqStmt = database.prepare('UPDATE assets SET equityCategory = NULL WHERE id = ? AND equityCategory IS NOT NULL');
    const setAutoEqStmt = database.prepare("UPDATE assets SET equityCategory = ?, equityCategorySource = 'AUTO', industry = COALESCE(industry, ?) WHERE id = ?");
    const syncManualFromWatchStmt = database.prepare("UPDATE assets SET equityCategory = ?, equityCategorySource = 'MANUAL' WHERE id = ?");
    const syncWatchAutoStmt = database.prepare('UPDATE analysis_watchlist SET equityCategory = ?, manualOverride = 0 WHERE id = ?');

    for (const a of allAssets) {
      const cleanTicker = String(a.ticker || '').toUpperCase();
      const wRow = watchMap.get(cleanTicker);
      if (!isEquityAssetType(a.type, a.ticker, a.name)) {
        clearNonEqStmt.run(a.id);
      } else if (wRow && Number(wRow.manualOverride) === 1 && wRow.equityCategory) {
        if (a.equityCategory !== wRow.equityCategory || a.equityCategorySource !== 'MANUAL') {
          syncManualFromWatchStmt.run(wRow.equityCategory, a.id);
        }
      } else if (a.equityCategorySource !== 'MANUAL') {
        const fund = fundMap.get(cleanTicker) || null;
        const fundIndustry = (fund && fund.industry && fund.industry !== 'N/D') ? fund.industry : null;
        const resolved = resolveEffectiveEquityCategory(a, fund);
        if (resolved.equityCategory && (resolved.equityCategory !== a.equityCategory || (!a.industry && fundIndustry))) {
          setAutoEqStmt.run(resolved.equityCategory, fundIndustry, a.id);
        }
        if (wRow && Number(wRow.manualOverride) === 0 && resolved.equityCategory && wRow.equityCategory !== resolved.equityCategory) {
          syncWatchAutoStmt.run(resolved.equityCategory, wRow.id);
        }
      } else if (wRow && Number(wRow.manualOverride) === 0 && a.equityCategory) {
        database.prepare('UPDATE analysis_watchlist SET equityCategory = ?, manualOverride = 1 WHERE id = ?').run(a.equityCategory, wRow.id);
      }
    }
    // Sync prompt version registry and backfill prompt_version on historical WATCHLIST_STOCK_ANALYSIS reports
    const { syncAllPromptVersions, formatPromptVersionTag } = require('./utils/watchlistAiPrompt');
    syncAllPromptVersions(database);
    const missingVerRows = database.prepare(`
      SELECT id, equity_category, metadata
      FROM ai_reports
      WHERE report_type = 'WATCHLIST_STOCK_ANALYSIS'
        AND (prompt_version IS NULL OR TRIM(prompt_version) = '')
    `).all();
    const updPromptVerStmt = database.prepare('UPDATE ai_reports SET prompt_version = ? WHERE id = ?');
    for (const r of missingVerRows) {
      let meta = {};
      try { if (r.metadata) meta = JSON.parse(r.metadata); } catch {}
      const vTag = meta.promptVersion || meta.inputSnapshot?.promptVersion || formatPromptVersionTag(r.equity_category, 1);
      updPromptVerStmt.run(vTag, r.id);
    }
  } catch {}

  try { database.exec("ALTER TABLE ai_reports ADD COLUMN ticker TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE ai_reports ADD COLUMN equity_category TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE ai_reports ADD COLUMN verdict TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE ai_reports ADD COLUMN verdict_summary TEXT DEFAULT NULL"); } catch {}
  try { database.exec("ALTER TABLE ai_reports ADD COLUMN prompt_version TEXT DEFAULT NULL"); } catch {}
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS prompt_version_registry (
        category TEXT PRIMARY KEY,
        version_num INTEGER NOT NULL,
        template_hash TEXT NOT NULL,
        version_tag TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      )
    `);
  } catch {}
  try { database.exec("CREATE INDEX IF NOT EXISTS idx_ai_reports_ticker ON ai_reports(ticker)"); } catch {}
  try { database.exec("CREATE INDEX IF NOT EXISTS idx_ai_reports_type_verdict ON ai_reports(report_type, verdict)"); } catch {}

  // Backfill structured stock analysis metadata (ticker, equity_category, verdict, verdict_summary)
  try {
    const { extractStockAnalysisVerdict } = require('./utils/watchlistAiPrompt');
    const pendingRows = database.prepare(`
      SELECT id, portfolio_name, report_title, prompt, content, metadata, ticker, equity_category, verdict, verdict_summary
      FROM ai_reports
      WHERE report_type = 'WATCHLIST_STOCK_ANALYSIS'
        AND (ticker IS NULL OR verdict IS NULL OR verdict_summary IS NULL)
    `).all();
    const updStmt = database.prepare(`
      UPDATE ai_reports
      SET ticker = ?, equity_category = ?, verdict = ?, verdict_summary = ?
      WHERE id = ?
    `);
    for (const r of pendingRows) {
      let meta = {};
      try { if (r.metadata) meta = JSON.parse(r.metadata); } catch {}
      let resolvedTicker = r.ticker || meta.ticker || null;
      if (!resolvedTicker && r.portfolio_name) {
        const pm = String(r.portfolio_name).match(/Watchlist\s*\(([^)]+)\)/i);
        if (pm) resolvedTicker = pm[1].trim().toUpperCase();
      }
      if (!resolvedTicker && r.report_title) {
        const tm = String(r.report_title).match(/Analisi\s+AI(?:\s+Titolo)?[:\s]+([A-Z0-9._-]+)/i);
        if (tm) resolvedTicker = tm[1].trim().toUpperCase();
      }
      let resolvedCat = r.equity_category || meta.equityCategory || null;
      if (!resolvedCat && r.prompt) {
        const cm = String(r.prompt).match(/categoria\s+azionaria:\s*\*\*([A-Z]+)\*\*/i);
        if (cm) resolvedCat = cm[1].toUpperCase();
      }
      const parsed = extractStockAnalysisVerdict(r.content || '', null);
      updStmt.run(
        resolvedTicker,
        resolvedCat,
        r.verdict || parsed.verdict,
        r.verdict_summary || parsed.verdictSummary,
        r.id
      );
    }

    // Repair any WATCHLIST_STOCK_ANALYSIS rows whose stored verdict mismatches explicit Section 5 Rating Operativo
    const { extractExplicitSection5Verdict } = require('./utils/watchlistAiPrompt');
    const existingStockRows = database.prepare(`
      SELECT id, verdict, verdict_summary, content
      FROM ai_reports
      WHERE report_type = 'WATCHLIST_STOCK_ANALYSIS'
        AND content IS NOT NULL AND TRIM(content) <> ''
    `).all();
    const repairReportStmt = database.prepare(`UPDATE ai_reports SET verdict = ?, verdict_summary = ? WHERE id = ?`);
    const repairSchedStmt = database.prepare(`UPDATE ai_stock_schedules SET last_verdict = ? WHERE last_report_id = ?`);
    for (const r of existingStockRows) {
      const explicit = extractExplicitSection5Verdict(r.content);
      if (explicit && explicit.verdict && (explicit.verdict !== r.verdict || (!r.verdict_summary && explicit.verdictSummary))) {
        const nextSummary = explicit.verdictSummary || r.verdict_summary || null;
        repairReportStmt.run(explicit.verdict, nextSummary, r.id);
        repairSchedStmt.run(explicit.verdict, r.id);
      }
    }
    // Sync prompt version registry and backfill prompt_version on historical WATCHLIST_STOCK_ANALYSIS reports
    const { syncAllPromptVersions, formatPromptVersionTag } = require('./utils/watchlistAiPrompt');
    syncAllPromptVersions(database);
    const missingVerRows = database.prepare(`
      SELECT id, equity_category, metadata
      FROM ai_reports
      WHERE report_type = 'WATCHLIST_STOCK_ANALYSIS'
        AND (prompt_version IS NULL OR TRIM(prompt_version) = '')
    `).all();
    const updPromptVerStmt = database.prepare('UPDATE ai_reports SET prompt_version = ? WHERE id = ?');
    for (const r of missingVerRows) {
      let meta = {};
      try { if (r.metadata) meta = JSON.parse(r.metadata); } catch {}
      const vTag = meta.promptVersion || meta.inputSnapshot?.promptVersion || formatPromptVersionTag(r.equity_category, 1);
      updPromptVerStmt.run(vTag, r.id);
    }
  } catch {}

  // Recover any interrupted scheduled AI stock jobs after restart
  try { database.exec("ALTER TABLE ai_stock_schedules ADD COLUMN provider TEXT NOT NULL DEFAULT 'gemini'"); } catch {}
  try { database.exec("ALTER TABLE ai_stock_schedules ADD COLUMN batch_job_id INTEGER DEFAULT NULL"); } catch {}
  try {
    database.prepare(`
      UPDATE ai_stock_schedules
      SET status = 'PENDING', updated_at = datetime('now', 'localtime')
      WHERE status = 'RUNNING'
    `).run();
    // Sync prompt version registry and backfill prompt_version on historical WATCHLIST_STOCK_ANALYSIS reports
    const { syncAllPromptVersions, formatPromptVersionTag } = require('./utils/watchlistAiPrompt');
    syncAllPromptVersions(database);
    const missingVerRows = database.prepare(`
      SELECT id, equity_category, metadata
      FROM ai_reports
      WHERE report_type = 'WATCHLIST_STOCK_ANALYSIS'
        AND (prompt_version IS NULL OR TRIM(prompt_version) = '')
    `).all();
    const updPromptVerStmt = database.prepare('UPDATE ai_reports SET prompt_version = ? WHERE id = ?');
    for (const r of missingVerRows) {
      let meta = {};
      try { if (r.metadata) meta = JSON.parse(r.metadata); } catch {}
      const vTag = meta.promptVersion || meta.inputSnapshot?.promptVersion || formatPromptVersionTag(r.equity_category, 1);
      updPromptVerStmt.run(vTag, r.id);
    }
  } catch {}

  seedCurrencies(database);
}

/**
 * Seeds default admin user if users table is empty.
 * Never defaults to insecure "admin123" in production.
 * @param {Database.Database} database
 */
function seedInitialAdmin(database) {
  const row = database.prepare('SELECT COUNT(*) as count FROM users').get();
  if (row.count === 0) {
    const isTestEnv = process.env.NODE_ENV === 'test';
    const adminUsername = process.env.ADMIN_USERNAME || (isTestEnv ? 'admin' : 'foliotrack_admin');
    const adminEmail = process.env.ADMIN_EMAIL || 'admin@foliotrack.local';
    
    // In production or default mode, NEVER use "admin123"
    let adminPassword = process.env.ADMIN_PASSWORD;
    if (!adminPassword || (!isTestEnv && adminPassword === 'admin123')) {
      if (isTestEnv) {
        adminPassword = 'admin123';
      } else {
        const crypto = require('crypto');
        adminPassword = crypto.randomBytes(16).toString('hex');
        console.warn(`[Security Alert] Generated one-time strong admin password: "${adminPassword}". Change it immediately!`);
      }
    }

    const salt = bcrypt.genSaltSync(12);
    const passwordHash = bcrypt.hashSync(adminPassword, salt);

    const insertUser = database.prepare(`
      INSERT INTO users (username, email, password_hash, role)
      VALUES (?, ?, ?, 'admin')
    `);
    const info = insertUser.run(adminUsername, adminEmail, passwordHash);

    // Audit log
    const logSeed = database.prepare(`
      INSERT INTO audit_logs (user_id, action, details, ip_address)
      VALUES (?, 'SYSTEM_SEED', 'Created initial secure admin account', '127.0.0.1')
    `);
    logSeed.run(info.lastInsertRowid);

    console.log(`[Database Seed] Admin created: username="${adminUsername}", email="${adminEmail}".`);
  }
}

/**
 * Seeds default currency exchange rates if currency_rates table is empty.
 * @param {Database.Database} database
 */
function seedCurrencies(database) {
  const row = database.prepare('SELECT COUNT(*) as count FROM currency_rates').get();
  if (row.count === 0) {
    const defaultRates = [
      { pair: 'EUR/USD', from: 'EUR', to: 'USD', rate: 1.1194 },
      { pair: 'EUR/GBP', from: 'EUR', to: 'GBP', rate: 0.8344 },
      { pair: 'EUR/CHF', from: 'EUR', to: 'CHF', rate: 0.9188 },
      { pair: 'EUR/JPY', from: 'EUR', to: 'JPY', rate: 177.64 },
      { pair: 'USD/EUR', from: 'USD', to: 'EUR', rate: 0.8933 },
      { pair: 'GBP/EUR', from: 'GBP', to: 'EUR', rate: 1.1980 },
      { pair: 'CHF/EUR', from: 'CHF', to: 'EUR', rate: 1.0878 },
      { pair: 'JPY/EUR', from: 'JPY', to: 'EUR', rate: 0.00563 },
      { pair: 'USD/CHF', from: 'USD', to: 'CHF', rate: 0.8210 },
      { pair: 'GBP/USD', from: 'GBP', to: 'USD', rate: 1.3413 }
    ];

    const insert = database.prepare(`
      INSERT OR IGNORE INTO currency_rates (pair, fromCurrency, toCurrency, rate, source)
      VALUES (?, ?, ?, ?, 'DEFAULT')
    `);

    database.transaction(() => {
      for (const r of defaultRates) {
        insert.run(r.pair, r.from, r.to, r.rate);
      }
    })();
  }
}

/**
 * Retrieves a setting for a user.
 * Automatically decrypts if the value is encrypted.
 *
 * @param {number} userId
 * @param {string} key
 * @param {boolean} [shouldDecrypt=true]
 * @returns {string|null}
 */
function getSetting(userId, key, shouldDecrypt = true) {
  const activeDb = getDb();
  const statement = activeDb.prepare('SELECT value FROM settings WHERE user_id = ? AND key = ?');
  const row = statement.get(userId, key);
  if (!row || row.value === null) {
    return null;
  }
  if (!shouldDecrypt) {
    return row.value;
  }
  try {
    return decrypt(row.value);
  } catch (err) {
    console.warn(`[DB getSetting] Impossibile decifrare "${key}" per l'utente ${userId} (chiave modificata o dato non valido): ${err.message}`);
    return null;
  }
}

/**
 * Sets a setting for a user.
 * Optionally encrypts the value with AES-256-GCM.
 *
 * @param {number} userId
 * @param {string} key
 * @param {string|object} value
 * @param {boolean} [shouldEncrypt=false]
 */
function setSetting(userId, key, value, shouldEncrypt = false) {
  const activeDb = getDb();
  const valueToStore = shouldEncrypt ? encrypt(value) : (typeof value === 'object' ? JSON.stringify(value) : String(value));
  const statement = activeDb.prepare(`
    INSERT INTO settings (user_id, key, value)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value
  `);
  statement.run(userId, key, valueToStore);
}

/**
 * Retrieves a global system setting by key.
 * @param {string} key
 * @param {string|null} [defaultValue=null]
 * @returns {string|null}
 */
function getSystemSetting(key, defaultValue = null) {
  const activeDb = getDb();
  const row = activeDb.prepare('SELECT value FROM system_settings WHERE key = ?').get(key);
  if (!row || row.value === null || row.value === undefined) {
    return defaultValue;
  }
  return row.value;
}

/**
 * Persists a global system setting key/value pair.
 * @param {string} key
 * @param {string|number|boolean} value
 */
function setSystemSetting(key, value) {
  const activeDb = getDb();
  const strVal = typeof value === 'object' ? JSON.stringify(value) : String(value);
  activeDb.prepare(`
    INSERT INTO system_settings (key, value, updated_at)
    VALUES (?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
  `).run(key, strVal);
}

/**
 * Returns whether username/password authentication is currently enabled system-wide.
 * Enabled by default unless explicitly set to 'false' or '0'.
 * @returns {boolean}
 */
function isPasswordLoginEnabled() {
  const val = getSystemSetting('password_login_enabled', 'true');
  return val !== 'false' && val !== '0';
}

/**
 * Returns whether username/password authentication is restricted strictly to the local network (LAN/localhost).
 * Secure default: enabled ('true') unless explicitly disabled ('false' / '0') by an administrator.
 * @returns {boolean}
 */
function isPasswordLoginLanOnly() {
  const val = getSystemSetting('password_login_lan_only', 'true');
  return val !== 'false' && val !== '0';
}

/**
 * Safely closes the database connection.
 */
function closeDb() {
  if (dbInstance && dbInstance.open) {
    dbInstance.close();
  }
  dbInstance = null;
}

/**
 * Transparent proxy to the active database connection.
 * Solves module destructuring issues when db is re-opened.
 */
const db = new Proxy({}, {
  get(target, prop) {
    const activeDb = getDb();
    const val = activeDb[prop];
    return typeof val === 'function' ? val.bind(activeDb) : val;
  }
});

/**
 * Completely resets all financial data (transactions, portfolios, assets,
 * quotes, history, losses, dividend projections) starting completely empty,
 * while preserving users, settings, and currency rates.
 * Optionally creates an automatic safety backup before wiping.
 *
 * @param {object} [options]
 * @param {boolean} [options.createSafetyBackup=true]
 * @returns {Promise<{
 *   success: boolean,
 *   backup: object|null,
 *   deleted: {
 *     transactions: number,
 *     portfolio_losses: number,
 *     portfolio_history: number,
 *     dividend_projections: number,
 *     portfolio_users: number,
 *     portfolios: number,
 *     asset_quotes: number,
 *     assets: number
 *   }
 * }>}
 */
async function resetFinancialDatabase(options = {}) {
  const shouldBackup = options.createSafetyBackup !== false;
  let backupInfo = null;

  if (shouldBackup) {
    try {
      const { createBackup } = require('./backup_manager');
      backupInfo = await createBackup({ customPrefix: 'foliotrack_backup_pre_reset' });
    } catch (err) {
      console.warn('[DB Reset] Impossibile creare backup di sicurezza preventivo:', err.message);
    }
  }

  const database = getDb();

  const wipeAtomic = database.transaction(() => {
    // Disable foreign keys temporarily for clean cascade deletion
    database.pragma('foreign_keys = OFF');

    const delTransactions = database.prepare('DELETE FROM transactions').run().changes;
    const delLosses = database.prepare('DELETE FROM portfolio_losses').run().changes;
    const delHistory = database.prepare('DELETE FROM portfolio_history').run().changes;
    const delDividends = database.prepare('DELETE FROM dividend_projections').run().changes;
    const delPortfolioUsers = database.prepare('DELETE FROM portfolio_users').run().changes;
    const delPortfolios = database.prepare('DELETE FROM portfolios').run().changes;
    const delQuotes = database.prepare('DELETE FROM asset_quotes').run().changes;
    const delAssets = database.prepare('DELETE FROM assets').run().changes;
    try { database.prepare('DELETE FROM analysis_watchlist').run(); } catch {}
    try { database.prepare('DELETE FROM analysis_fundamentals_cache').run(); } catch {}
    try { database.prepare('DELETE FROM sec_edgar_cache').run(); } catch {}

    // Reset SQLite auto-increment sequences for wiped tables
    try {
      database.prepare(`
        DELETE FROM sqlite_sequence
        WHERE name IN ('transactions', 'portfolio_losses', 'portfolio_history', 'dividend_projections', 'portfolio_users', 'portfolios', 'assets', 'analysis_watchlist')
      `).run();
      // Sync prompt version registry and backfill prompt_version on historical WATCHLIST_STOCK_ANALYSIS reports
    const { syncAllPromptVersions, formatPromptVersionTag } = require('./utils/watchlistAiPrompt');
    syncAllPromptVersions(database);
    const missingVerRows = database.prepare(`
      SELECT id, equity_category, metadata
      FROM ai_reports
      WHERE report_type = 'WATCHLIST_STOCK_ANALYSIS'
        AND (prompt_version IS NULL OR TRIM(prompt_version) = '')
    `).all();
    const updPromptVerStmt = database.prepare('UPDATE ai_reports SET prompt_version = ? WHERE id = ?');
    for (const r of missingVerRows) {
      let meta = {};
      try { if (r.metadata) meta = JSON.parse(r.metadata); } catch {}
      const vTag = meta.promptVersion || meta.inputSnapshot?.promptVersion || formatPromptVersionTag(r.equity_category, 1);
      updPromptVerStmt.run(vTag, r.id);
    }
  } catch {}

    // Clean up portfolio pointers from settings
    try {
      database.prepare("DELETE FROM settings WHERE key IN ('default_portfolio_id', 'active_portfolio_id')").run();
      // Sync prompt version registry and backfill prompt_version on historical WATCHLIST_STOCK_ANALYSIS reports
    const { syncAllPromptVersions, formatPromptVersionTag } = require('./utils/watchlistAiPrompt');
    syncAllPromptVersions(database);
    const missingVerRows = database.prepare(`
      SELECT id, equity_category, metadata
      FROM ai_reports
      WHERE report_type = 'WATCHLIST_STOCK_ANALYSIS'
        AND (prompt_version IS NULL OR TRIM(prompt_version) = '')
    `).all();
    const updPromptVerStmt = database.prepare('UPDATE ai_reports SET prompt_version = ? WHERE id = ?');
    for (const r of missingVerRows) {
      let meta = {};
      try { if (r.metadata) meta = JSON.parse(r.metadata); } catch {}
      const vTag = meta.promptVersion || meta.inputSnapshot?.promptVersion || formatPromptVersionTag(r.equity_category, 1);
      updPromptVerStmt.run(vTag, r.id);
    }
  } catch {}

    database.pragma('foreign_keys = ON');

    return {
      transactions: delTransactions,
      portfolio_losses: delLosses,
      portfolio_history: delHistory,
      dividend_projections: delDividends,
      portfolio_users: delPortfolioUsers,
      portfolios: delPortfolios,
      asset_quotes: delQuotes,
      assets: delAssets
    };
  });

  const deletedCounts = wipeAtomic();

  // Clear in-memory caches
  try {
    const { clearCache } = require('./utils/viewRenderer');
    clearCache();
    // Sync prompt version registry and backfill prompt_version on historical WATCHLIST_STOCK_ANALYSIS reports
    const { syncAllPromptVersions, formatPromptVersionTag } = require('./utils/watchlistAiPrompt');
    syncAllPromptVersions(database);
    const missingVerRows = database.prepare(`
      SELECT id, equity_category, metadata
      FROM ai_reports
      WHERE report_type = 'WATCHLIST_STOCK_ANALYSIS'
        AND (prompt_version IS NULL OR TRIM(prompt_version) = '')
    `).all();
    const updPromptVerStmt = database.prepare('UPDATE ai_reports SET prompt_version = ? WHERE id = ?');
    for (const r of missingVerRows) {
      let meta = {};
      try { if (r.metadata) meta = JSON.parse(r.metadata); } catch {}
      const vTag = meta.promptVersion || meta.inputSnapshot?.promptVersion || formatPromptVersionTag(r.equity_category, 1);
      updPromptVerStmt.run(vTag, r.id);
    }
  } catch {}
  try {
    const { invalidateIndicesCache } = require('./services/marketService');
    invalidateIndicesCache();
    // Sync prompt version registry and backfill prompt_version on historical WATCHLIST_STOCK_ANALYSIS reports
    const { syncAllPromptVersions, formatPromptVersionTag } = require('./utils/watchlistAiPrompt');
    syncAllPromptVersions(database);
    const missingVerRows = database.prepare(`
      SELECT id, equity_category, metadata
      FROM ai_reports
      WHERE report_type = 'WATCHLIST_STOCK_ANALYSIS'
        AND (prompt_version IS NULL OR TRIM(prompt_version) = '')
    `).all();
    const updPromptVerStmt = database.prepare('UPDATE ai_reports SET prompt_version = ? WHERE id = ?');
    for (const r of missingVerRows) {
      let meta = {};
      try { if (r.metadata) meta = JSON.parse(r.metadata); } catch {}
      const vTag = meta.promptVersion || meta.inputSnapshot?.promptVersion || formatPromptVersionTag(r.equity_category, 1);
      updPromptVerStmt.run(vTag, r.id);
    }
  } catch {}

  // Compact database file
  try {
    database.exec('VACUUM');
    // Sync prompt version registry and backfill prompt_version on historical WATCHLIST_STOCK_ANALYSIS reports
    const { syncAllPromptVersions, formatPromptVersionTag } = require('./utils/watchlistAiPrompt');
    syncAllPromptVersions(database);
    const missingVerRows = database.prepare(`
      SELECT id, equity_category, metadata
      FROM ai_reports
      WHERE report_type = 'WATCHLIST_STOCK_ANALYSIS'
        AND (prompt_version IS NULL OR TRIM(prompt_version) = '')
    `).all();
    const updPromptVerStmt = database.prepare('UPDATE ai_reports SET prompt_version = ? WHERE id = ?');
    for (const r of missingVerRows) {
      let meta = {};
      try { if (r.metadata) meta = JSON.parse(r.metadata); } catch {}
      const vTag = meta.promptVersion || meta.inputSnapshot?.promptVersion || formatPromptVersionTag(r.equity_category, 1);
      updPromptVerStmt.run(vTag, r.id);
    }
  } catch {}

  return {
    success: true,
    backup: backupInfo,
    deleted: deletedCounts
  };
}

module.exports = {
  db,
  getDb,
  initDb,
  closeDb,
  encrypt,
  decrypt,
  getSetting,
  setSetting,
  getSystemSetting,
  setSystemSetting,
  isPasswordLoginEnabled,
  isPasswordLoginLanOnly,
  resetFinancialDatabase
};
