import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import fs from "fs/promises";
import crypto from "crypto";
import dotenv from "dotenv";

dotenv.config();

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT || 3000);

  app.use(express.json({ limit: '50mb' }));

  const DATA_FILE = process.env.DATA_FILE || path.join(process.cwd(), 'data.json');
  const MARKET_CACHE_FILE = process.env.MARKET_CACHE_FILE || path.join(path.dirname(DATA_FILE), 'market-cache.json');
  const IBKR_CONFIG_FILE = process.env.IBKR_CONFIG_FILE || path.join(path.dirname(DATA_FILE), 'ibkr-config.json');
  const IBKR_CACHE_FILE = process.env.IBKR_CACHE_FILE || path.join(path.dirname(DATA_FILE), 'ibkr-portfolio.json');
  const IBKR_STATUS_FILE = process.env.IBKR_STATUS_FILE || path.join(path.dirname(DATA_FILE), 'ibkr-status.json');
  const IBKR_REFRESH_REQUEST_FILE = process.env.IBKR_REFRESH_REQUEST_FILE || path.join(path.dirname(DATA_FILE), 'ibkr-sync-request.json');
  const MATRIXPORT_BALANCE_CACHE_FILE = process.env.MATRIXPORT_BALANCE_CACHE_FILE || path.join(path.dirname(DATA_FILE), 'matrixport-balance.json');
  const SKHY_PREMIUM_CACHE_FILE = process.env.SKHY_PREMIUM_CACHE_FILE || path.join(path.dirname(DATA_FILE), 'skhy-premium-history.json');
  const SKHY_PREMIUM_CACHE_MINUTES = Math.max(5, Number(process.env.SKHY_PREMIUM_CACHE_MINUTES || 30) || 30);
  const WATCHLIST_FILE = process.env.WATCHLIST_FILE || path.join(path.dirname(DATA_FILE), 'watchlist.json');
  const WATCHLIST_SEED_FILE = process.env.WATCHLIST_SEED_FILE || path.join(process.cwd(), 'watchlist.seed.json');
  const WATCHLIST_REFRESH_INTERVAL_HOURS = Math.max(1, Number(process.env.WATCHLIST_REFRESH_INTERVAL_HOURS || 24));
  const WATCHLIST_AUTO_REFRESH = process.env.WATCHLIST_AUTO_REFRESH !== 'false';
  const WATCHLIST_SEC_USER_AGENT = process.env.WATCHLIST_SEC_USER_AGENT || 'Personal Wealth Board/1.0 local watchlist';

  type MarketPrice = {
    price: number;
    previousClose: number;
    regularMarketTime?: number;
    timezone?: string;
    history?: { date: string, close: number }[];
  };
  type MarketCache = {
    version: 1;
    updatedAt: string;
    prices: Record<string, MarketPrice>;
  };

  type DailyClosePoint = {
    date: string;
    close: number;
  };

  type SkhyPremiumPoint = {
    date: string;
    premiumPercent: number;
    adrCloseUsd: number;
    koreanCloseKrw: number;
    usdKrw: number;
    theoreticalAdrUsd: number;
  };

  type SkhyPremiumHistory = {
    version: 1;
    symbol: 'SKHY';
    underlying: '000660.KS';
    listingDate: '2026-07-10';
    adsPerOrdinaryShare: 10;
    updatedAt: string;
    methodology: string;
    points: SkhyPremiumPoint[];
  };

  let marketCache: MarketCache | null = null;
  let marketCacheWriteQueue: Promise<void> = Promise.resolve();

  const readMarketCache = async (): Promise<MarketCache | null> => {
    if (marketCache) return marketCache;
    try {
      const raw = await fs.readFile(MARKET_CACHE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as MarketCache;
      if (!parsed || typeof parsed !== 'object' || !parsed.prices) return null;
      marketCache = parsed;
      return marketCache;
    } catch (error: any) {
      if (error.code !== 'ENOENT') console.error('Failed to read market cache', error);
      return null;
    }
  };

  const writeMarketCache = (prices: Record<string, MarketPrice>) => {
    const persist = async () => {
      const existing = await readMarketCache();
      const payload: MarketCache = {
        version: 1,
        updatedAt: new Date().toISOString(),
        prices: { ...(existing?.prices || {}), ...prices }
      };
      const tempFile = `${MARKET_CACHE_FILE}.tmp`;
      await fs.mkdir(path.dirname(MARKET_CACHE_FILE), { recursive: true });
      await fs.writeFile(tempFile, JSON.stringify(payload, null, 2), 'utf-8');
      await fs.rename(tempFile, MARKET_CACHE_FILE);
      marketCache = payload;
    };
    marketCacheWriteQueue = marketCacheWriteQueue.then(persist, persist);
    return marketCacheWriteQueue;
  };

  const mergeAxtHoldings = (data: any) => {
    if (!data || !Array.isArray(data.portfolio)) return data;
    const aliases = data.portfolio.filter((asset: any) => {
      const ticker = String(asset?.ticker || '').toUpperCase();
      return ticker === 'AXT' || ticker === 'AXTI';
    });
    if (aliases.length === 0) return data;

    const canonical = aliases.find((asset: any) => String(asset.ticker).toUpperCase() === 'AXTI') || aliases[0];
    const aliasIds = new Set(aliases.map((asset: any) => asset.id));
    const totalQuantity = aliases.reduce((sum: number, asset: any) => sum + Number(asset.quantity || 0), 0);
    const totalCost = aliases.reduce(
      (sum: number, asset: any) => sum + Number(asset.quantity || 0) * Number(asset.costPrice || 0),
      0
    );
    const sectors = aliases.map((asset: any) => asset.sector).filter(Boolean);
    const preferredSector = sectors.find((sector: string) => sector !== '未分类') || canonical.sector || '未分类';
    const platforms = Array.from(new Set(aliases.map((asset: any) => asset.platform).filter(Boolean)));
    const mergedAsset = {
      ...canonical,
      ticker: 'AXTI',
      name: 'AXTI',
      quantity: totalQuantity,
      costPrice: totalQuantity > 0 ? totalCost / totalQuantity : Number(canonical.costPrice || 0),
      realizedPnL: aliases.reduce((sum: number, asset: any) => sum + Number(asset.realizedPnL || 0), 0),
      sector: preferredSector,
      platform: platforms.join(' + ') || canonical.platform
    };

    const firstAliasIndex = data.portfolio.findIndex((asset: any) => aliasIds.has(asset.id));
    const portfolio = data.portfolio.filter((asset: any) => !aliasIds.has(asset.id));
    portfolio.splice(firstAliasIndex, 0, mergedAsset);
    const transactions = Array.isArray(data.transactions)
      ? data.transactions.map((transaction: any) => aliasIds.has(transaction.assetId)
        ? { ...transaction, assetId: canonical.id, assetName: 'AXTI' }
        : transaction)
      : data.transactions;
    return { ...data, portfolio, transactions };
  };

  const normalizePersistedData = (data: any) => {
    if (!data || !Array.isArray(data.portfolio)) return data;
    const paxGoldNormalized = {
      ...data,
      portfolio: data.portfolio.map((asset: any) =>
        String(asset?.ticker || '').toUpperCase() === 'PAGX'
          ? { ...asset, ticker: 'PAXG', name: asset.name || 'PAX GOLD' }
          : asset
      )
    };
    return mergeAxtHoldings(paxGoldNormalized);
  };

  app.get("/api/health", (_req, res) => {
    res.json({ status: 'ok' });
  });

  const readJsonFile = async (file: string) => {
    try {
      return JSON.parse(await fs.readFile(file, 'utf-8'));
    } catch (error: any) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  };

  type WatchlistCompany = {
    ticker: string;
    name: string;
    business: string;
    earningsDisplay: string;
    rating: string;
    basis: string;
    status: string;
    source: string;
    ratingSource: string;
    scheduledDate?: string | null;
    autoUpdatedAt?: string | null;
  };

  type WatchlistFund = {
    ticker: string;
    name: string;
    business: string;
    earningsDisplay: string;
    status: string;
    source: string;
  };

  type WatchlistData = {
    version: number;
    title: string;
    sourceWorkbook?: string;
    sourceAsOf: string;
    generatedAt: string;
    lastCheckedAt: string | null;
    lastCheckSummary: {
      checked: number;
      newlyPublished: number;
      newlyEvaluated?: number;
      needsConfirmation: number;
      errors: number;
    } | null;
    companies: WatchlistCompany[];
    funds: WatchlistFund[];
  };

  const readWatchlist = async (): Promise<WatchlistData> => {
    const persisted = await readJsonFile(WATCHLIST_FILE);
    if (persisted) return persisted as WatchlistData;

    const seed = await readJsonFile(WATCHLIST_SEED_FILE);
    if (!seed) throw new Error(`Watchlist seed not found: ${WATCHLIST_SEED_FILE}`);
    await fs.mkdir(path.dirname(WATCHLIST_FILE), { recursive: true });
    await fs.writeFile(WATCHLIST_FILE, JSON.stringify(seed, null, 2), 'utf-8');
    return seed as WatchlistData;
  };

  const writeWatchlist = async (data: WatchlistData) => {
    await fs.mkdir(path.dirname(WATCHLIST_FILE), { recursive: true });
    const tempFile = `${WATCHLIST_FILE}.${process.pid}.tmp`;
    await fs.writeFile(tempFile, JSON.stringify(data, null, 2), 'utf-8');
    await fs.rename(tempFile, WATCHLIST_FILE);
  };

  const yahooHistoryHeaders = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36',
    Accept: 'application/json, text/plain, */*',
  };

  const fetchYahooDailyCloses = async (symbol: string): Promise<DailyClosePoint[]> => {
    // Start a few days before the ADR listing so holidays/weekends can use the
    // most recent Korean close and FX fixing on or before each US trading date.
    const period1 = Math.floor(Date.parse('2026-07-01T00:00:00Z') / 1000);
    const period2 = Math.floor(Date.now() / 1000) + 24 * 60 * 60;
    const query = new URLSearchParams({
      interval: '1d',
      period1: String(period1),
      period2: String(period2),
      events: 'history',
      includeAdjustedClose: 'true',
    });
    let response: Response | null = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const host = attempt % 2 === 0 ? 'query1.finance.yahoo.com' : 'query2.finance.yahoo.com';
      response = await fetch(
        `https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?${query}`,
        { headers: yahooHistoryHeaders, signal: AbortSignal.timeout(20_000) },
      );
      if (response.ok) break;
      if (response.status !== 429 || attempt === 3) {
        throw new Error(`Yahoo history returned ${response.status} for ${symbol}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 700 * (attempt + 1)));
    }
    if (!response?.ok) throw new Error(`Yahoo history is unavailable for ${symbol}`);
    const payload = await response.json() as any;
    const result = payload?.chart?.result?.[0];
    const timestamps = result?.timestamp;
    const closes = result?.indicators?.quote?.[0]?.close;
    if (!Array.isArray(timestamps) || !Array.isArray(closes)) {
      throw new Error(`Yahoo history is unavailable for ${symbol}`);
    }

    const timezone = result?.meta?.exchangeTimezoneName || 'UTC';
    const byDate = new Map<string, number>();
    timestamps.forEach((timestamp: number, index: number) => {
      const close = Number(closes[index]);
      if (!Number.isFinite(close) || close <= 0) return;
      const date = new Date(timestamp * 1000).toLocaleDateString('sv-SE', { timeZone: timezone });
      if (date >= '2026-07-01') byDate.set(date, close);
    });
    return Array.from(byDate, ([date, close]) => ({ date, close }))
      .sort((left, right) => left.date.localeCompare(right.date));
  };

  const calculateSkhyPremiumHistory = async (): Promise<SkhyPremiumHistory> => {
    const adrSeries = await fetchYahooDailyCloses('SKHY');
    await new Promise((resolve) => setTimeout(resolve, 350));
    const koreanSeries = await fetchYahooDailyCloses('000660.KS');
    await new Promise((resolve) => setTimeout(resolve, 350));
    const usdKrwSeries = await fetchYahooDailyCloses('KRW=X');

    let koreanIndex = -1;
    let fxIndex = -1;
    const points: SkhyPremiumPoint[] = [];
    for (const adr of adrSeries.filter((point) => point.date >= '2026-07-10')) {
      while (koreanIndex + 1 < koreanSeries.length && koreanSeries[koreanIndex + 1].date <= adr.date) koreanIndex += 1;
      while (fxIndex + 1 < usdKrwSeries.length && usdKrwSeries[fxIndex + 1].date <= adr.date) fxIndex += 1;
      if (koreanIndex < 0 || fxIndex < 0) continue;

      const koreanCloseKrw = koreanSeries[koreanIndex].close;
      const usdKrw = usdKrwSeries[fxIndex].close;
      const theoreticalAdrUsd = koreanCloseKrw / 10 / usdKrw;
      if (!Number.isFinite(theoreticalAdrUsd) || theoreticalAdrUsd <= 0) continue;
      points.push({
        date: adr.date,
        premiumPercent: ((adr.close / theoreticalAdrUsd) - 1) * 100,
        adrCloseUsd: adr.close,
        koreanCloseKrw,
        usdKrw,
        theoreticalAdrUsd,
      });
    }
    if (points.length === 0) throw new Error('No aligned SKHY premium history is available');

    return {
      version: 1,
      symbol: 'SKHY',
      underlying: '000660.KS',
      listingDate: '2026-07-10',
      adsPerOrdinaryShare: 10,
      updatedAt: new Date().toISOString(),
      methodology: 'Premium = SKHY USD close / ((000660.KS KRW close / 10) / USDKRW) - 1; Korean and FX closes use the latest value on or before each US trading date.',
      points,
    };
  };

  let skhyPremiumRefreshInFlight: Promise<SkhyPremiumHistory> | null = null;

  const refreshSkhyPremiumHistory = (force = false): Promise<SkhyPremiumHistory> => {
    if (skhyPremiumRefreshInFlight) return skhyPremiumRefreshInFlight;
    skhyPremiumRefreshInFlight = (async () => {
      const cached = await readJsonFile(SKHY_PREMIUM_CACHE_FILE) as SkhyPremiumHistory | null;
      const cacheAgeMs = cached?.updatedAt ? Date.now() - Date.parse(cached.updatedAt) : Number.POSITIVE_INFINITY;
      if (!force && cached?.points?.length && cacheAgeMs < SKHY_PREMIUM_CACHE_MINUTES * 60 * 1000) return cached;

      try {
        const fresh = await calculateSkhyPremiumHistory();
        await fs.mkdir(path.dirname(SKHY_PREMIUM_CACHE_FILE), { recursive: true });
        const tempFile = `${SKHY_PREMIUM_CACHE_FILE}.${process.pid}.tmp`;
        await fs.writeFile(tempFile, JSON.stringify(fresh, null, 2), 'utf-8');
        await fs.rename(tempFile, SKHY_PREMIUM_CACHE_FILE);
        return fresh;
      } catch (error) {
        if (cached?.points?.length) return cached;
        throw error;
      }
    })().finally(() => {
      skhyPremiumRefreshInFlight = null;
    });
    return skhyPremiumRefreshInFlight;
  };

  app.get('/api/skhy-premium-history', async (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    try {
      const force = req.query.refresh === '1';
      const data = await refreshSkhyPremiumHistory(force);
      return res.json(data);
    } catch (error: any) {
      console.error('Failed to refresh SKHY premium history', error);
      return res.status(502).json({ error: error?.message || 'Unable to calculate SKHY premium history' });
    }
  });

  const isoDateToMs = (value: string) => Date.parse(`${value}T12:00:00Z`);

  const reportedDateToIso = (value: unknown) => {
    const text = String(value || '').trim();
    const slashDate = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (slashDate) {
      const [, month, day, year] = slashDate;
      return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    }
    const parsed = Date.parse(text);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(0, 10) : null;
  };

  const nasdaqSymbol = (ticker: string) => {
    const aliases: Record<string, string> = {
      IFNNF: 'IFNNY',
      'IFNNY/IFNNF': 'IFNNY',
    };
    const normalized = ticker.trim().toUpperCase();
    return aliases[normalized] || normalized;
  };

  type ReportedEarnings = {
    date: string;
    eps: number | null;
    consensus: number | null;
    surprisePercent: number | null;
  };

  type PublicationEvidence = {
    date: string;
    source: string;
    description: string;
  };

  // Corrections are deliberately conditional so a later, already-updated quarter is never
  // overwritten by an old calendar fix when the service restarts.
  const watchlistScheduleCorrections: Record<string, {
    fromScheduledDate: string;
    update: Partial<WatchlistCompany>;
  }> = {
    NBIS: {
      fromScheduledDate: '2026-08-06',
      update: {
        scheduledDate: '2026-08-12',
        earningsDisplay: '2026-08-12 盘前',
        status: '已确认',
        source: 'https://nebius.com/newsroom/nebius-group-announces-date-of-second-quarter-2026-results-and-conference-call',
        ratingSource: '以公司投资者关系页面或已列财报日历来源为准',
      },
    },
  };

  // Nasdaq does not support these OTC symbols. Keep official release evidence as a fallback;
  // the date-window check below prevents an old report from matching a future quarter.
  const confirmedOfficialReleases: Record<string, PublicationEvidence> = {
    'IFNNY/IFNNF': {
      date: '2026-08-05',
      source: 'https://www.infineon.com/about/press/press-releases',
      description: 'Infineon 官方季度报告',
    },
    SIEGY: {
      date: '2026-08-06',
      source: 'https://press.siemens.com/global/en/event/third-quarter-results-fy-2026',
      description: 'Siemens 官方季度报告',
    },
  };

  const applyWatchlistScheduleCorrection = (company: WatchlistCompany): WatchlistCompany => {
    const correction = watchlistScheduleCorrections[company.ticker.trim().toUpperCase()];
    if (!correction || company.scheduledDate !== correction.fromScheduledDate) return company;
    return { ...company, ...correction.update };
  };

  const parseNasdaqNumber = (value: unknown): number | null => {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    const text = String(value ?? '').trim();
    if (!text || /^(?:n\/?a|--|-|null)$/i.test(text)) return null;
    const negative = /^\(.+\)$/.test(text);
    const parsed = Number(text.replace(/[,$%()]/g, ''));
    if (!Number.isFinite(parsed)) return null;
    return negative ? -parsed : parsed;
  };

  const fetchReportedEarnings = async (ticker: string): Promise<ReportedEarnings[]> => {
    const symbol = encodeURIComponent(nasdaqSymbol(ticker));
    const response = await fetch(`https://api.nasdaq.com/api/company/${symbol}/earnings-surprise`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/127 Safari/537.36',
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        Origin: 'https://www.nasdaq.com',
        Referer: 'https://www.nasdaq.com/',
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Nasdaq returned ${response.status} for ${ticker}`);
    const payload = await response.json() as any;
    const rows = payload?.data?.earningsSurpriseTable?.rows;
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((row: any) => {
      const date = reportedDateToIso(row?.dateReported);
      if (!date) return [];
      const eps = parseNasdaqNumber(row?.eps);
      const consensus = parseNasdaqNumber(row?.consensusForecast);
      let surprisePercent = parseNasdaqNumber(row?.percentageSurprise);
      if (surprisePercent === null && eps !== null && consensus !== null) {
        surprisePercent = consensus === 0
          ? (eps === 0 ? 0 : null)
          : ((eps - consensus) / Math.abs(consensus)) * 100;
      }
      return [{ date, eps, consensus, surprisePercent }];
    });
  };

  let secTickerMapPromise: Promise<Map<string, string>> | null = null;

  const getSecTickerMap = () => {
    if (!secTickerMapPromise) {
      secTickerMapPromise = (async () => {
        const response = await fetch('https://www.sec.gov/files/company_tickers.json', {
          headers: {
            'User-Agent': WATCHLIST_SEC_USER_AGENT,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) throw new Error(`SEC ticker directory returned ${response.status}`);
        const payload = await response.json() as Record<string, { ticker?: string; cik_str?: number }>;
        const result = new Map<string, string>();
        for (const entry of Object.values(payload)) {
          if (!entry?.ticker || !Number.isFinite(Number(entry.cik_str))) continue;
          result.set(entry.ticker.toUpperCase(), String(entry.cik_str).padStart(10, '0'));
        }
        return result;
      })();
    }
    return secTickerMapPromise;
  };

  const fetchSecPublicationEvidence = async (
    ticker: string,
    scheduledMs: number,
    todayMs: number,
  ): Promise<PublicationEvidence | null> => {
    const symbol = nasdaqSymbol(ticker);
    const tickerMap = await getSecTickerMap();
    const cik = tickerMap.get(symbol);
    if (!cik) return null;

    const response = await fetch(`https://data.sec.gov/submissions/CIK${cik}.json`, {
      headers: {
        'User-Agent': WATCHLIST_SEC_USER_AGENT,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`SEC submissions returned ${response.status} for ${ticker}`);
    const payload = await response.json() as any;
    const recent = payload?.filings?.recent;
    if (!recent || !Array.isArray(recent.form)) return null;

    const dayMs = 24 * 60 * 60 * 1000;
    const acceptedForms = new Set(['10-Q', '10-Q/A', '10-K', '10-K/A', '20-F', '20-F/A', '40-F', '40-F/A']);
    for (let index = 0; index < recent.form.length; index += 1) {
      const form = String(recent.form[index] || '').toUpperCase();
      if (!acceptedForms.has(form)) continue;
      const filingDate = reportedDateToIso(recent.filingDate?.[index]);
      const filingMs = filingDate ? isoDateToMs(filingDate) : Number.NaN;
      if (!filingDate || filingMs < scheduledMs - 7 * dayMs || filingMs > todayMs + dayMs) continue;

      const accession = String(recent.accessionNumber?.[index] || '').replace(/-/g, '');
      const primaryDocument = String(recent.primaryDocument?.[index] || '');
      if (!accession || !primaryDocument) continue;
      return {
        date: filingDate,
        source: `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession}/${primaryDocument}`,
        description: `SEC ${form} 申报`,
      };
    }
    return null;
  };

  const classifyEarnings = (surprisePercent: number) => {
    if (surprisePercent >= 10) return '大幅超出';
    if (surprisePercent > 2) return '小幅超出';
    if (surprisePercent >= -2) return '符合预期';
    if (surprisePercent > -10) return '小幅低于预期';
    return '大幅低于预期';
  };

  const formatSignedPercent = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;

  const automaticEvaluationBasis = (report: ReportedEarnings) => {
    const eps = report.eps === null ? '暂无' : `${report.eps.toFixed(2)} 美元`;
    const consensus = report.consensus === null ? '暂无' : `${report.consensus.toFixed(2)} 美元`;
    const surprise = report.surprisePercent === null ? '无法计算' : formatSignedPercent(report.surprisePercent);
    return `自动评价（EPS）：实际 ${eps} vs 一致预期 ${consensus}，惊喜度 ${surprise}。自动档位仅按 EPS 惊喜度计算；营收和管理层指引留作人工复核。`;
  };

  const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));
  let watchlistRefreshInFlight: Promise<WatchlistData> | null = null;

  const refreshWatchlist = (force = false): Promise<WatchlistData> => {
    if (watchlistRefreshInFlight) return watchlistRefreshInFlight;

    watchlistRefreshInFlight = (async () => {
      const data = await readWatchlist();
      const previousCheckMs = Date.parse(data.lastCheckedAt || '');
      const minimumGapMs = WATCHLIST_REFRESH_INTERVAL_HOURS * 60 * 60 * 1000 * 0.9;
      if (!force && Number.isFinite(previousCheckMs) && Date.now() - previousCheckMs < minimumGapMs) return data;

      const now = new Date();
      const nowIso = now.toISOString();
      const todayMs = isoDateToMs(nowIso.slice(0, 10));
      const dayMs = 24 * 60 * 60 * 1000;
      const summary = { checked: 0, newlyPublished: 0, newlyEvaluated: 0, needsConfirmation: 0, errors: 0 };
      const companies = data.companies.map((company) => applyWatchlistScheduleCorrection({ ...company }));

      for (const company of companies) {
        const pendingEvaluation = company.rating === '待发布'
          || company.rating === '待确认'
          || company.rating === '待评价';
        if (!company.scheduledDate || company.rating === '不适用') continue;
        if (company.status.includes('已发布') && !pendingEvaluation) continue;
        const scheduledMs = isoDateToMs(company.scheduledDate);
        if (!Number.isFinite(scheduledMs) || scheduledMs > todayMs + dayMs || scheduledMs < todayMs - 35 * dayMs) continue;

        summary.checked += 1;
        try {
          const reportedEarnings = await fetchReportedEarnings(company.ticker);
          const matchingReport = reportedEarnings
            .filter((report) => isoDateToMs(report.date) >= scheduledMs - 7 * dayMs)
            .sort((left, right) => left.date.localeCompare(right.date))
            .at(-1);

          if (matchingReport) {
            const wasPublished = company.status.includes('已发布');
            company.earningsDisplay = `${matchingReport.date} 已发布；下一次日期待更新`;
            company.basis = automaticEvaluationBasis(matchingReport);
            company.ratingSource = `https://www.nasdaq.com/market-activity/stocks/${nasdaqSymbol(company.ticker).toLowerCase()}/earnings`;
            company.autoUpdatedAt = nowIso;
            if (matchingReport.surprisePercent === null) {
              company.status = '已发布；评价待确认';
              company.rating = '待评价';
            } else {
              company.status = '已发布；自动评价';
              company.rating = classifyEarnings(matchingReport.surprisePercent);
              summary.newlyEvaluated += 1;
            }
            if (!wasPublished) summary.newlyPublished += 1;
          } else {
            const officialEvidence = confirmedOfficialReleases[company.ticker.trim().toUpperCase()];
            const officialEvidenceMs = officialEvidence ? isoDateToMs(officialEvidence.date) : Number.NaN;
            const validOfficialEvidence = officialEvidence
              && officialEvidenceMs >= scheduledMs - 7 * dayMs
              && officialEvidenceMs <= todayMs + dayMs
              ? officialEvidence
              : null;
            const publicationEvidence = validOfficialEvidence
              || (scheduledMs <= todayMs
                ? await fetchSecPublicationEvidence(company.ticker, scheduledMs, todayMs)
                : null);

            if (publicationEvidence) {
              const wasPublished = company.status.includes('已发布');
              company.earningsDisplay = `${publicationEvidence.date} 已发布；下一次日期待更新`;
              company.basis = `已通过${publicationEvidence.description}确认本季度财报发布；实际 EPS 与一致预期尚待可靠行情源补齐后自动评价。`;
              company.ratingSource = publicationEvidence.source;
              company.autoUpdatedAt = nowIso;
              company.status = '已发布；评价待确认';
              company.rating = '待评价';
              if (!wasPublished) summary.newlyPublished += 1;
            } else if (scheduledMs < todayMs - dayMs) {
              company.status = '待确认';
              summary.needsConfirmation += 1;
            }
          }
        } catch (error) {
          summary.errors += 1;
          console.error(`Watchlist refresh failed for ${company.ticker}`, error);
        }
        await wait(400);
      }

      const next: WatchlistData = {
        ...data,
        companies,
        lastCheckedAt: nowIso,
        lastCheckSummary: summary,
      };
      await writeWatchlist(next);
      return next;
    })().finally(() => {
      watchlistRefreshInFlight = null;
    });

    return watchlistRefreshInFlight;
  };

  app.get('/api/watchlist', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    try {
      return res.json(await readWatchlist());
    } catch (error: any) {
      console.error('Failed to read watchlist', error);
      return res.status(500).json({ error: error?.message || 'Unable to read watchlist' });
    }
  });

  app.post('/api/watchlist/refresh', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    try {
      return res.json(await refreshWatchlist(true));
    } catch (error: any) {
      console.error('Failed to refresh watchlist', error);
      return res.status(502).json({ error: error?.message || 'Unable to refresh watchlist' });
    }
  });

  const maskIbkrAccount = (account: unknown) => {
    const value = String(account || '');
    if (!value) return null;
    if (value.length <= 4) return '****';
    return `${value.slice(0, 2)}***${value.slice(-4)}`;
  };

  app.get("/api/ibkr-status", async (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    try {
      const config = await readJsonFile(IBKR_CONFIG_FILE);
      if (!config?.enabled) {
        return res.json({
          enabled: false,
          connected: false,
          state: 'disabled',
          alert: false,
          checkedAt: null,
          lastConnectedAt: null,
          disconnectedAt: null,
          consecutiveFailures: 0,
          error: null,
          monitorIntervalSeconds: 1800
        });
      }

      const status = await readJsonFile(IBKR_STATUS_FILE);
      if (!status) {
        return res.json({
          enabled: true,
          connected: false,
          state: 'starting',
          alert: false,
          checkedAt: null,
          lastConnectedAt: null,
          disconnectedAt: null,
          consecutiveFailures: 0,
          error: null,
          monitorIntervalSeconds: 1800
        });
      }

      const checkedAtMs = Date.parse(status.checkedAt || '');
      const monitorStale = !Number.isFinite(checkedAtMs) || Date.now() - checkedAtMs > 90 * 60 * 1000;
      const state = monitorStale ? 'monitor-stale' : String(status.state || 'starting');
      const alert = monitorStale || Boolean(status.alert);
      const errorCode = String(status.error?.code || '');
      const error = monitorStale
        ? 'IB Gateway 后台同步状态已超过 90 分钟没有更新。'
        : errorCode === 'ECONNREFUSED'
          ? 'IB Gateway 未监听 API 端口，程序可能已退出或登录会话已经结束。'
          : errorCode === 'ETIMEDOUT'
            ? '连接 IB Gateway API 端口超时。'
            : status.error?.message || null;

      return res.json({
        enabled: true,
        connected: Boolean(status.connected) && !monitorStale,
        state,
        alert,
        checkedAt: status.checkedAt || null,
        lastConnectedAt: status.lastConnectedAt || null,
        disconnectedAt: status.disconnectedAt || null,
        recoveredAt: status.recoveredAt || null,
        lastOutageSeconds: Number.isFinite(Number(status.lastOutageSeconds)) ? Number(status.lastOutageSeconds) : null,
        consecutiveFailures: Number(status.consecutiveFailures || 0),
        error,
        monitorIntervalSeconds: 1800
      });
    } catch (error) {
      console.error('Failed to read IBKR connection status', error);
      return res.status(500).json({
        enabled: true,
        connected: false,
        state: 'monitor-error',
        alert: true,
        error: '无法读取 IB Gateway 后台监听状态。',
        monitorIntervalSeconds: 1800
      });
    }
  });

  app.get("/api/ibkr-portfolio", async (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    try {
      const config = await readJsonFile(IBKR_CONFIG_FILE);
      if (!config?.enabled) {
        return res.status(503).json({
          success: false,
          setupRequired: true,
          error: 'IBKR 本机只读同步尚未启用。请先安装并登录 IB Gateway，然后完成 Socket API 设置。'
        });
      }

      const cached = await readJsonFile(IBKR_CACHE_FILE);
      if (!cached) {
        return res.status(503).json({
          success: false,
          setupRequired: false,
          awaitingGateway: true,
          error: '尚未读取到 IBKR 持仓。请确认 IB Gateway 已登录并开启只读 Socket API。'
        });
      }

      const updatedAtMs = Date.parse(cached.updatedAt || '');
      const stale = !Number.isFinite(updatedAtMs) || Date.now() - updatedAtMs > 45 * 60 * 1000;
      const sanitizedPositions = Array.isArray(cached.positions)
        ? cached.positions.map((position: any) => {
            const { account: _account, key: _key, ...safePosition } = position;
            const safeKey = position.conId
              ? `ibkr:${position.conId}`
              : `ibkr:${position.localSymbol || position.symbol || 'position'}`;
            return { ...safePosition, key: safeKey };
          })
        : [];
      const rawAccountValues = Array.isArray(cached.accountValues) ? cached.accountValues : [];
      const baseNetLiquidation = rawAccountValues.find((entry: any) =>
        entry?.key === 'NetLiquidation'
        && entry?.currency
        && entry.currency !== 'BASE'
        && Number.isFinite(Number(entry.numericValue))
      );
      const baseCurrency = baseNetLiquidation?.currency || null;
      const baseCash = rawAccountValues.find((entry: any) =>
        entry?.key === 'TotalCashBalance'
        && entry?.currency === 'BASE'
        && Number.isFinite(Number(entry.numericValue))
      ) || rawAccountValues.find((entry: any) =>
        entry?.key === 'TotalCashValue'
        && entry?.currency === baseCurrency
        && Number.isFinite(Number(entry.numericValue))
      );
      const baseSettledCash = rawAccountValues.find((entry: any) =>
        entry?.key === 'SettledCash'
        && entry?.currency === baseCurrency
        && Number.isFinite(Number(entry.numericValue))
      );
      const baseGrossPositionValue = rawAccountValues.find((entry: any) =>
        entry?.key === 'GrossPositionValue'
        && entry?.currency === baseCurrency
        && Number.isFinite(Number(entry.numericValue))
      );
      const sanitized = {
        ...cached,
        account: undefined,
        accountMasked: maskIbkrAccount(cached.account),
        positions: sanitizedPositions,
        accountSummary: {
          baseCurrency,
          netLiquidation: baseNetLiquidation ? Number(baseNetLiquidation.numericValue) : null,
          totalCash: baseCash ? Number(baseCash.numericValue) : null,
          availableCash: baseSettledCash ? Number(baseSettledCash.numericValue) : (baseCash ? Number(baseCash.numericValue) : null),
          grossPositionValue: baseGrossPositionValue ? Number(baseGrossPositionValue.numericValue) : null
        },
        // Account values stay in the host-only cache. The browser preview does not
        // need them, and some TWS fields repeat the complete account identifier.
        accountValues: []
      };
      return res.status(cached.success ? 200 : 503).json({
        success: Boolean(cached.success),
        setupRequired: false,
        stale,
        data: sanitized,
        error: cached.error || null
      });
    } catch (error) {
      console.error('Failed to read IBKR portfolio cache', error);
      return res.status(500).json({ success: false, error: '读取 IBKR 本地持仓缓存失败。' });
    }
  });

  app.post("/api/ibkr-refresh", async (_req, res) => {
    try {
      const config = await readJsonFile(IBKR_CONFIG_FILE);
      if (!config?.enabled) {
        return res.status(503).json({
          success: false,
          setupRequired: true,
          error: 'IBKR 本机只读同步尚未启用。'
        });
      }

      const requestedAt = new Date().toISOString();
      await fs.mkdir(path.dirname(IBKR_REFRESH_REQUEST_FILE), { recursive: true });
      await fs.writeFile(
        IBKR_REFRESH_REQUEST_FILE,
        JSON.stringify({ requestedAt }, null, 2),
        'utf-8'
      );
      return res.status(202).json({ success: true, requestedAt });
    } catch (error) {
      console.error('Failed to request IBKR refresh', error);
      return res.status(500).json({ success: false, error: '无法启动 IBKR 本地同步。' });
    }
  });

  app.get("/api/market-cache", async (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const cached = await readMarketCache();
    res.json(cached || { version: 1, updatedAt: null, prices: {} });
  });

  // API Route to read local data
  app.get("/api/data", async (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    try {
      const data = await fs.readFile(DATA_FILE, 'utf-8');
      res.json(JSON.parse(data));
    } catch (error: any) {
      if (error.code === 'ENOENT') {
        res.json(null); // File doesn't exist yet
      } else {
        res.status(500).json({ error: 'Failed to read data' });
      }
    }
  });

  // API Route to save local data
  app.post("/api/data", async (req, res) => {
    try {
      const normalizedData = normalizePersistedData(req.body);
      const tempFile = `${DATA_FILE}.tmp`;
      await fs.mkdir(path.dirname(DATA_FILE), { recursive: true });
      await fs.writeFile(tempFile, JSON.stringify(normalizedData, null, 2), 'utf-8');
      await fs.rename(tempFile, DATA_FILE);
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to save data' });
    }
  });

  const toYahooOptionTicker = (ticker: string) => {
    const normalized = String(ticker || '').trim().toUpperCase();
    const match = normalized.match(/^([A-Z0-9]{1,6})(\d{6})([CP])(\d{1,8})$/);
    if (!match) return null;
    const [, underlying, expiry, callOrPut, strike] = match;
    return `${underlying}${expiry}${callOrPut}${strike.padStart(8, '0')}`;
  };

  // API Route to fetch live prices from Yahoo Finance
  app.get("/api/portfolio-market-quotes", async (req, res) => {
    const tickers = req.query.tickers as string;
    if (!tickers) {
      return res.json({});
    }
    
    const normalizedTickers = tickers.split(',').map(t => t.trim()).map(originalTicker => {
      let yahooTicker = toYahooOptionTicker(originalTicker) || originalTicker;
      // Auto-append .SZ for Shenzhen stocks (starting with 00 or 300) if missing
      if (yahooTicker === originalTicker && /^(00\d{4}|300\d{3})$/.test(originalTicker)) {
        yahooTicker = `${originalTicker}.SZ`;
      }
      // Auto-append .SS for Shanghai stocks (starting with 60 or 688) if missing
      else if (yahooTicker === originalTicker && /^(60\d{4}|688\d{3})$/.test(originalTicker)) {
        yahooTicker = `${originalTicker}.SS`;
      }
      // Auto-append .HK for Hong Kong stocks (5 digits starting with 0, e.g., 07709 -> 7709.HK)
      else if (yahooTicker === originalTicker && /^0\d{4}$/.test(originalTicker)) {
        yahooTicker = `${originalTicker.substring(1)}.HK`;
      }
      // Auto-append .HK for 4 digit HK stocks (e.g., 0700 -> 0700.HK)
      else if (yahooTicker === originalTicker && /^\d{4}$/.test(originalTicker)) {
        yahooTicker = `${originalTicker}.HK`;
      }
      // Auto-correct AXT to AXTI (AXT Inc.)
      else if (yahooTicker === originalTicker && /^AXT$/i.test(originalTicker)) {
        yahooTicker = 'AXTI';
      }
      // Auto-correct PAXG or PAGX (typo) to PAXG-USD
      else if (yahooTicker === originalTicker && /^(PAXG|PAGX)$/i.test(originalTicker)) {
        yahooTicker = 'PAXG-USD';
      }
      // Auto-append -USD for common cryptos if missing
      else if (yahooTicker === originalTicker && /^(BTC|ETH|SOL|BNB|XRP|ADA|DOGE|USDT|USDC)$/i.test(originalTicker)) {
        yahooTicker = `${originalTicker.toUpperCase()}-USD`;
      }
      return { originalTicker, yahooTicker };
    });
    const tickerGroups = Array.from(
      normalizedTickers.reduce((groups, { originalTicker, yahooTicker }) => {
        const originals = groups.get(yahooTicker) || [];
        originals.push(originalTicker);
        groups.set(yahooTicker, originals);
        return groups;
      }, new Map<string, string[]>())
    ).map(([yahooTicker, originalTickers]) => ({ yahooTicker, originalTickers }));
    const results: Record<string, MarketPrice> = {};

    // Fetch in batches of 5 to avoid rate limits
    const batchSize = 5;
    for (let i = 0; i < tickerGroups.length; i += batchSize) {
      const batch = tickerGroups.slice(i, i + batchSize);
      await Promise.all(batch.map(async ({ originalTickers, yahooTicker }) => {
        try {
          // Fetch range=1d for the most accurate live quote and a six-month
          // daily series for History v2. The longer series lets persisted P&L
          // rows be recalculated from the actual closes instead of falling
          // back to today's price.
          const headers = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
          };
          const [res1d, res5d] = await Promise.all([
            fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooTicker)}?interval=1d&range=1d`, { headers }).catch(() => null),
            fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooTicker)}?interval=1d&range=6mo`, { headers }).catch(() => null)
          ]);

          let price: number | undefined = undefined;
          let officialPreviousClose: number | undefined = undefined;
          let regularMarketTime: number | undefined = undefined;
          let timezone = 'America/New_York';

          if (res1d && res1d.ok) {
            try {
              const data1d = await res1d.json();
              const meta1d = data1d?.chart?.result?.[0]?.meta;
              price = meta1d?.regularMarketPrice;
              officialPreviousClose = meta1d?.chartPreviousClose || meta1d?.previousClose;
              regularMarketTime = meta1d?.regularMarketTime;
              timezone = meta1d?.exchangeTimezoneName || 'America/New_York';
            } catch (err) {
              console.error(`Failed to parse 1d response for ${yahooTicker}`, err);
            }
          }

          let historyList: { date: string, close: number }[] = [];
          
          if (res5d && res5d.ok) {
            try {
              const data5d = await res5d.json();
              const meta5d = data5d?.chart?.result?.[0]?.meta;
              
              if (!price) price = meta5d?.regularMarketPrice;
              if (!regularMarketTime) regularMarketTime = meta5d?.regularMarketTime;
              if (meta5d?.exchangeTimezoneName) timezone = meta5d.exchangeTimezoneName;
              if (!officialPreviousClose) {
                officialPreviousClose = meta5d?.chartPreviousClose || meta5d?.previousClose;
              }

              const timestamps = data5d?.chart?.result?.[0]?.timestamp || [];
              const closes = data5d?.chart?.result?.[0]?.indicators?.quote?.[0]?.close || [];

              // To patch missing/null prices (e.g. holiday or data holes on yesterday),
              // we identify the latest timestamp that falls before today's date.
              const todayDateStr = regularMarketTime 
                ? new Date(regularMarketTime * 1000).toLocaleDateString('sv-SE', { timeZone: timezone })
                : '';

              let lastPreTodayIdx = -1;
              timestamps.forEach((ts: number, idx: number) => {
                try {
                  const dateStr = new Date(ts * 1000).toLocaleDateString('sv-SE', { timeZone: timezone });
                  if (todayDateStr && dateStr < todayDateStr) {
                    lastPreTodayIdx = idx;
                  }
                } catch (e) {}
              });

              timestamps.forEach((ts: number, idx: number) => {
                let closeVal = closes[idx];
                
                // If a close is null but it corresponds to yesterday (last trading day before today),
                // we patch it with the official previous close price we got from the 1d query!
                if ((closeVal === null || closeVal === undefined) && idx === lastPreTodayIdx && officialPreviousClose) {
                  closeVal = officialPreviousClose;
                }

                if (closeVal !== null && closeVal !== undefined) {
                  try {
                    const dateStr = new Date(ts * 1000).toLocaleDateString('sv-SE', { timeZone: timezone });
                    historyList.push({ date: dateStr, close: closeVal });
                  } catch (e) {
                    const dateStr = new Date(ts * 1000).toLocaleDateString('sv-SE');
                    historyList.push({ date: dateStr, close: closeVal });
                  }
                }
              });
            } catch (err) {
              console.error(`Failed to parse 5d response for ${yahooTicker}`, err);
            }
          }

          let previousClose = officialPreviousClose || price;

          // Fallback algorithm if 1d officialPreviousClose is unavailable
          if (!officialPreviousClose && historyList.length > 0 && regularMarketTime) {
            try {
              const livePriceDateStr = new Date(regularMarketTime * 1000).toLocaleDateString('sv-SE', { timeZone: timezone });
              const matchIdx = historyList.findIndex(h => h.date === livePriceDateStr);
              if (matchIdx !== -1) {
                if (matchIdx > 0) {
                  previousClose = historyList[matchIdx - 1].close;
                }
              } else {
                previousClose = historyList[historyList.length - 1].close;
              }
            } catch (err) {
              console.error("Failed to compute previousClose dynamically", err);
            }
          }

          if (price) {
            originalTickers.forEach(originalTicker => {
              results[originalTicker] = {
                price,
                previousClose: previousClose || price,
                regularMarketTime,
                timezone,
                history: historyList
              };
            });
          }
        } catch (e) {
          console.error(`Failed to fetch ${yahooTicker}`, e);
        }
      }));
      // Small delay between batches
      if (i + batchSize < tickerGroups.length) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }

    if (Object.keys(results).length > 0) {
      try {
        await writeMarketCache(results);
      } catch (error) {
        console.error('Failed to persist market cache', error);
      }
    }

    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json(results);
  });

  // API Route to fetch live exchange rates from Yahoo Finance
  app.get("/api/portfolio-exchange-rates", async (req, res) => {
    try {
      const tickers = ['CNY=X', 'HKDCNY=X', 'GBPCNY=X']; // USD, HKD and GBP to CNY
      const rates = { USD: 6.83, HKD: 0.88, GBP: 9.1, CNY: 1 }; // sensible defaults
      
      await Promise.all(tickers.map(async (ticker) => {
        try {
          const response = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?interval=1d&range=1d`, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
            }
          });
          if (response.ok) {
            const data = await response.json();
            const price = data?.chart?.result?.[0]?.meta?.regularMarketPrice;
            if (price) {
               if (ticker === 'CNY=X') rates.USD = price;
               if (ticker === 'HKDCNY=X') rates.HKD = price;
               if (ticker === 'GBPCNY=X') rates.GBP = price;
            }
          }
        } catch (e) {
          console.error(`Failed to fetch rate ${ticker}`);
        }
      }));
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.json(rates);
    } catch (e) {
      res.json({ USD: 6.83, HKD: 0.88, GBP: 9.1, CNY: 1 });
    }
  });

  // BIT/Matrixport exposes the stock account cash balance separately from
  // positions and orders. Keep a host-side snapshot so the dashboard can use
  // the broker as the source of truth even during a temporary network outage.
  app.get("/api/matrixport-balance", async (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

    let apiKey = process.env.MATRIXPORT_API_KEY || "";
    let secretKey = process.env.MATRIXPORT_SECRET_KEY || "";

    if (!apiKey || !secretKey) {
      try {
        const secretsPath = path.join(process.cwd(), 'matrixport-secrets.json');
        const fileContent = await fs.readFile(secretsPath, 'utf-8');
        const json = JSON.parse(fileContent);
        if (json.MATRIXPORT_API_KEY) apiKey = json.MATRIXPORT_API_KEY;
        if (json.MATRIXPORT_SECRET_KEY) secretKey = json.MATRIXPORT_SECRET_KEY;
      } catch {
        // The environment variables remain the primary production source.
      }
    }

    if (!apiKey || !secretKey) {
      const cached = await readJsonFile(MATRIXPORT_BALANCE_CACHE_FILE);
      if (cached) {
        return res.json({ success: true, stale: true, data: cached, error: 'BIT API credentials are currently unavailable.' });
      }
      return res.status(503).json({
        success: false,
        setupRequired: true,
        error: 'Missing BIT/Matrixport Stock API credentials.'
      });
    }

    try {
      const timestamp = Date.now().toString();
      const apiPath = "/stock/v1/balance";
      const signature = crypto
        .createHmac("sha256", secretKey)
        .update(timestamp + "GET" + apiPath + "&")
        .digest("hex");

      const response = await fetch("https://mapi.matrixport.com" + apiPath, {
        method: "GET",
        headers: {
          "X-MatrixPort-Access-Key": apiKey,
          "X-Signature": signature,
          "X-Timestamp": timestamp,
          "X-Auth-Version": "v2",
          "Content-Type": "application/json"
        }
      });

      if (!response.ok) {
        throw new Error(`BIT balance API returned status ${response.status}`);
      }

      const result: any = await response.json();
      if (Number(result?.code) !== 0 || !result?.data) {
        throw new Error(result?.message || 'BIT balance API returned an invalid response');
      }

      const totalCash = Number(result.data.total_cash);
      const totalAvailableCash = Number(result.data.total_available_cash);
      const totalWithdrawCash = Number(result.data.total_withdraw_cash);
      if (!Number.isFinite(totalCash) || !Number.isFinite(totalAvailableCash)) {
        throw new Error('BIT balance API did not return numeric cash balances');
      }

      const snapshot = {
        source: 'BIT Stock API',
        currency: 'USD',
        totalCash,
        totalAvailableCash,
        totalWithdrawCash: Number.isFinite(totalWithdrawCash) ? totalWithdrawCash : null,
        updatedAt: new Date().toISOString()
      };
      const tempFile = `${MATRIXPORT_BALANCE_CACHE_FILE}.tmp`;
      await fs.mkdir(path.dirname(MATRIXPORT_BALANCE_CACHE_FILE), { recursive: true });
      await fs.writeFile(tempFile, JSON.stringify(snapshot, null, 2), 'utf-8');
      await fs.rename(tempFile, MATRIXPORT_BALANCE_CACHE_FILE);
      return res.json({ success: true, stale: false, data: snapshot });
    } catch (error: any) {
      console.error('BIT balance API request failed:', error?.message || error);
      const cached = await readJsonFile(MATRIXPORT_BALANCE_CACHE_FILE);
      if (cached) {
        return res.json({ success: true, stale: true, data: cached, error: error?.message || 'BIT balance refresh failed.' });
      }
      return res.status(502).json({
        success: false,
        error: error?.message || 'Unable to read BIT cash balance.'
      });
    }
  });

  // API Route to fetch positions from Matrixport
  app.get("/api/matrixport-positions", async (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    
    let apiKey = process.env.MATRIXPORT_API_KEY || "";
    let secretKey = process.env.MATRIXPORT_SECRET_KEY || "";

    // If environment variables are empty, try to load from local matrixport-secrets.json
    if (!apiKey || !secretKey) {
      try {
        const secretsPath = path.join(process.cwd(), 'matrixport-secrets.json');
        const fileContent = await fs.readFile(secretsPath, 'utf-8');
        const json = JSON.parse(fileContent);
        if (json.MATRIXPORT_API_KEY) apiKey = json.MATRIXPORT_API_KEY;
        if (json.MATRIXPORT_SECRET_KEY) secretKey = json.MATRIXPORT_SECRET_KEY;
      } catch (err) {
        // Secrets file doesn't exist or is invalid JSON; ignore and keep empty
      }
    }

    if (!apiKey || !secretKey) {
      return res.json({
        success: false,
        setupRequired: true,
        error: "Missing MatrixPort Stock API credentials. Please set MATRIXPORT_API_KEY and MATRIXPORT_SECRET_KEY in your .env file or create a 'matrixport-secrets.json' in the root of the project."
      });
    }

    try {
      const timestamp = Date.now().toString();
      const API_PATH = "/stock/v1/positions";
      const method = "GET";
      const body = ""; // positions endpoint has no query params

      // Pattern: {timestamp}GET/stock/v1/positions&
      const prehash = timestamp + method + API_PATH + "&" + body;
      
      const signature = crypto
        .createHmac("sha256", secretKey)
        .update(prehash)
        .digest("hex");

      const response = await fetch("https://mapi.matrixport.com" + API_PATH, {
        method: "GET",
        headers: {
          "X-MatrixPort-Access-Key": apiKey,
          "X-Signature": signature,
          "X-Timestamp": timestamp,
          "X-Auth-Version": "v2",
          "Content-Type": "application/json"
        }
      });

      if (!response.ok) {
        const text = await response.text();
        return res.json({
          success: false,
          error: `MatrixPort API error (Status ${response.status})`,
          details: text
        });
      }

      const result = await response.json();
      return res.json({
        success: true,
        ...result
      });
    } catch (e: any) {
      console.error("MatrixPort API request failed:", e);
      return res.status(500).json({
        success: false,
        error: e?.message || "Internal server error"
      });
    }
  });

  // API Route to fetch orders/trades from Matrixport
  app.get("/api/matrixport-orders", async (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

    let apiKey = process.env.MATRIXPORT_API_KEY || "";
    let secretKey = process.env.MATRIXPORT_SECRET_KEY || "";

    // Load from local config if env variables are empty
    if (!apiKey || !secretKey) {
      try {
        const secretsPath = path.join(process.cwd(), 'matrixport-secrets.json');
        const fileContent = await fs.readFile(secretsPath, 'utf-8');
        const json = JSON.parse(fileContent);
        if (json.MATRIXPORT_API_KEY) apiKey = json.MATRIXPORT_API_KEY;
        if (json.MATRIXPORT_SECRET_KEY) secretKey = json.MATRIXPORT_SECRET_KEY;
      } catch (err) {
        // Ignore files errors if vacant
      }
    }

    if (!apiKey || !secretKey) {
      return res.json({
        success: false,
        setupRequired: true,
        error: "Missing MatrixPort Stock API credentials. Please set up 'matrixport-secrets.json' in the root of the project with your API key and Secret key."
      });
    }

    try {
      const queryObj: Record<string, string> = {};
      if (req.query.symbol) queryObj.symbol = String(req.query.symbol);
      if (req.query.side) queryObj.side = String(req.query.side);
      if (req.query.start_at) queryObj.start_at = String(req.query.start_at);
      if (req.query.end_at) queryObj.end_at = String(req.query.end_at);
      if (req.query.order_id) queryObj.order_id = String(req.query.order_id);

      // Matrixport requires at least one parameter to prevent a 400 error.
      // If none provided, default to starting 30 days ago to fetch recent active order history.
      if (Object.keys(queryObj).length === 0) {
        const thirtyDaysAgoSec = Math.floor((Date.now() - 30 * 24 * 60 * 60 * 1000) / 1000);
        queryObj.start_at = String(thirtyDaysAgoSec);
      }

      // Format query string
      const params = new URLSearchParams(queryObj);
      const queryString = params.toString();

      const timestamp = Date.now().toString();
      const API_PATH = "/stock/v1/orders";
      const method = "GET";

      // Pattern: {timestamp}GET/stock/v1/orders&query_string
      const prehash = timestamp + method + API_PATH + "&" + queryString;
      
      const signature = crypto
        .createHmac("sha256", secretKey)
        .update(prehash)
        .digest("hex");

      const targetUrl = `https://mapi.matrixport.com${API_PATH}?${queryString}`;

      const response = await fetch(targetUrl, {
        method: "GET",
        headers: {
          "X-MatrixPort-Access-Key": apiKey,
          "X-Signature": signature,
          "X-Timestamp": timestamp,
          "X-Auth-Version": "v2",
          "Content-Type": "application/json"
        }
      });

      if (!response.ok) {
        const text = await response.text();
        return res.json({
          success: false,
          error: `MatrixPort API error (Status ${response.status})`,
          details: text
        });
      }

      const result = await response.json();
      return res.json({
        success: true,
        ...result
      });
    } catch (e: any) {
      console.error("MatrixPort Orders API request failed:", e);
      return res.status(500).json({
        success: false,
        error: e?.message || "Internal server error"
      });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });

  if (WATCHLIST_AUTO_REFRESH) {
    void refreshWatchlist(false).catch((error) => console.error('Initial watchlist refresh failed', error));
    const refreshTimer = setInterval(() => {
      void refreshWatchlist(false).catch((error) => console.error('Scheduled watchlist refresh failed', error));
    }, WATCHLIST_REFRESH_INTERVAL_HOURS * 60 * 60 * 1000);
    refreshTimer.unref();
  }
}

startServer();
