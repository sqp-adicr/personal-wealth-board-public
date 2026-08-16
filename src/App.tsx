import React, { useMemo, useState, useEffect, useRef } from 'react';
import { 
  PieChart, Pie, Cell, 
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ReferenceLine,
  AreaChart, Area
} from 'recharts';
import { TrendingUp, TrendingDown, DollarSign, Wallet, Activity, Briefcase, LayoutDashboard, Settings, RefreshCw, Plus, Minus, X, Check, ArrowUpDown, ArrowUp, ArrowDown, History, Trash2, Edit2, Tag, Percent, ChevronDown, ChevronUp, WifiOff } from 'lucide-react';

// --- Hardcoded Data ---
type Currency = 'USD' | 'HKD' | 'CNY' | 'GBP';
type InstrumentType = 'STOCK' | 'OPTION';

interface Asset {
  id: string;
  name: string;
  ticker: string;
  market: string;
  sector: string;
  platform: string;
  quantity: number;
  costPrice: number;
  currency: Currency;
  realizedPnL?: number;
  instrumentType?: InstrumentType;
  multiplier?: number;
  isReadOnly?: boolean;
  syncSource?: 'IBKR';
  syncedPrice?: number | null;
  ibkrQuantity?: number;
  localQuantity?: number;
  externalIntegratedAt?: string | null;
}

export interface Transaction {
  id: string;
  timestamp: number;
  type: 'buy' | 'sell' | 'ex-rights';
  assetId: string;
  assetName: string;
  qty: number;
  price: number;
  currency: Currency;
  realizedPnL: number;
  oldCostPrice: number;
  oldQuantity: number;
  isUndone: boolean;
  multiplier?: number;
  cashFxRate?: number;
  cashImpactCNY?: number;
  exShareX?: number;
  exShareY?: number;
  exCashA?: number;
  exCashB?: number;
}

interface CashAdjustment {
  id: string;
  timestamp: number;
  cashImpactCNY: number;
  type: 'deposit' | 'withdraw';
  source: 'manual' | 'IBKR';
  description?: string;
  originalAmount?: number;
  originalCurrency?: Currency;
  cashFxRate?: number;
}

interface CashLedger {
  version: number;
  timezone: string;
  baselineAt: string;
  baselineCashCNY: number;
  adjustments: CashAdjustment[];
}

interface DailyPnLRecord {
  date: string;
  dailyPnLCNY: number;
  dailyReturnPercent: number;
  portfolioValue: number;
  securitiesValueCNY?: number;
  cashValueCNY?: number;
  updatedAt: number;
  isEstimated?: boolean;
  isDeleted?: boolean;
  details?: unknown[];
  calculationVersion?: number;
  ledgerFingerprint?: string;
}

interface SkhyPremiumPoint {
  date: string;
  premiumPercent: number;
  adrCloseUsd: number;
  koreanCloseKrw: number;
  usdKrw: number;
  theoreticalAdrUsd: number;
}

interface SkhyPremiumHistory {
  updatedAt: string;
  listingDate: string;
  adsPerOrdinaryShare: number;
  points: SkhyPremiumPoint[];
}

interface PersistedData {
  version?: number;
  exportedAt?: string;
  updatedAt?: string;
  portfolio?: Asset[];
  cashCNY?: number;
  bankCashCNY?: number;
  cashManagementMode?: 'manual' | 'broker' | 'ledger';
  cashLedger?: CashLedger | null;
  matrixportCashSnapshot?: MatrixportCashSnapshot | null;
  transactions?: Transaction[];
  globalRealizedPnL?: number;
  dailyPnLHistory?: DailyPnLRecord[];
  ibkrIntegratedAt?: string;
  [key: string]: unknown;
}

interface IbkrPosition {
  key: string;
  conId: number | null;
  symbol: string;
  localSymbol: string;
  securityType: string;
  currency: string;
  exchange: string;
  primaryExchange: string;
  quantity: number;
  averageCost: number | null;
  marketPrice: number | null;
  marketValue: number | null;
  unrealizedPnL: number | null;
  realizedPnL: number | null;
}

interface IbkrAccountValue {
  key: string;
  value: string;
  numericValue: number | null;
  currency: string;
}

interface IbkrSnapshot {
  success: boolean;
  updatedAt: string;
  lastAttemptAt: string;
  accountMasked: string | null;
  positions: IbkrPosition[];
  accountValues: IbkrAccountValue[];
  accountSummary?: {
    baseCurrency: string | null;
    netLiquidation: number | null;
    totalCash: number | null;
    availableCash: number | null;
    grossPositionValue: number | null;
  };
  stale?: boolean;
}

interface IbkrConnectionStatus {
  enabled: boolean;
  connected: boolean;
  state: string;
  alert: boolean;
  checkedAt: string | null;
  lastConnectedAt: string | null;
  disconnectedAt: string | null;
  recoveredAt?: string | null;
  lastOutageSeconds?: number | null;
  consecutiveFailures: number;
  error: string | null;
  monitorIntervalSeconds: number;
}

interface MatrixportCashSnapshot {
  source: string;
  currency: Currency;
  totalCash: number;
  totalAvailableCash: number;
  totalWithdrawCash: number | null;
  updatedAt: string;
  stale?: boolean;
}

const INITIAL_PORTFOLIO: Asset[] = [];

const COLORS = ['#3b82f6', '#ef4444', '#eab308', '#22c55e', '#a855f7', '#ec4899', '#14b8a6'];

const getOptionContract = (ticker: string) => {
  const normalized = String(ticker || '').trim().toUpperCase();
  const match = normalized.match(/^([A-Z0-9]{1,6})(\d{6})([CP])(\d{1,8})$/);
  if (!match) return null;
  const [, underlying, expiry, callOrPut, strike] = match;
  return {
    underlying,
    expiry,
    callOrPut,
    strike,
    yahooTicker: `${underlying}${expiry}${callOrPut}${strike.padStart(8, '0')}`,
  };
};

const inferInstrument = (ticker: string) => getOptionContract(ticker)
  ? { instrumentType: 'OPTION' as InstrumentType, multiplier: 100 }
  : { instrumentType: 'STOCK' as InstrumentType, multiplier: 1 };

const DAILY_PNL_CALCULATION_VERSION = 6;
const CASH_LEDGER_TIMEZONE = 'Asia/Shanghai';

const hashHistoryInputs = (value: unknown) => {
  const text = JSON.stringify(value);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `v${DAILY_PNL_CALCULATION_VERSION}-${(hash >>> 0).toString(16)}`;
};

const getAssetMultiplier = (asset: Pick<Asset, 'ticker' | 'instrumentType' | 'multiplier'>) => {
  const explicitMultiplier = Number(asset.multiplier);
  if (Number.isFinite(explicitMultiplier) && explicitMultiplier > 0) return explicitMultiplier;
  if (asset.instrumentType === 'OPTION' || getOptionContract(asset.ticker)) return 100;
  return 1;
};

const getCashLedgerDate = (timestamp: number, timezone = CASH_LEDGER_TIMEZONE) => {
  try {
    return new Date(timestamp).toLocaleDateString('sv-SE', { timeZone: timezone });
  } catch {
    return new Date(timestamp).toISOString().slice(0, 10);
  }
};

const getTransactionCashImpactCNY = (
  transaction: Transaction,
  exchangeRates: Record<string, number>,
) => {
  const savedImpact = Number(transaction.cashImpactCNY);
  if (Number.isFinite(savedImpact)) return savedImpact;

  const savedRate = Number(transaction.cashFxRate);
  const rate = Number.isFinite(savedRate)
    ? savedRate
    : (exchangeRates[transaction.currency] || 1);
  if (transaction.type === 'ex-rights') {
    return transaction.oldQuantity * transaction.price * rate;
  }

  const grossCNY = transaction.qty * transaction.price * (transaction.multiplier || 1) * rate;
  return transaction.type === 'buy' ? -grossCNY : grossCNY;
};

const normalizeAssetInstrument = (asset: Asset): Asset => {
  const inferred = inferInstrument(asset.ticker);
  return {
    ...asset,
    instrumentType: asset.instrumentType || inferred.instrumentType,
    multiplier: getAssetMultiplier(asset),
  };
};

const canonicalTicker = (ticker: string) => {
  const normalized = String(ticker || '').trim().toUpperCase();
  if (normalized === 'AXT') return 'AXTI';
  if (normalized === 'PAGX') return 'PAXG';
  return normalized;
};

const toSupportedCurrency = (currency: string): Currency => {
  const normalized = String(currency || '').toUpperCase();
  return ['USD', 'HKD', 'CNY', 'GBP'].includes(normalized)
    ? normalized as Currency
    : 'USD';
};

const formatCurrency = (val: number, currency: string = 'CNY') => {
  return new Intl.NumberFormat('zh-CN', { style: 'currency', currency, maximumFractionDigits: 0 }).format(val);
};

const formatPercent = (val: number) => {
  return `${val > 0 ? '+' : ''}${val.toFixed(2)}%`;
};

export default function App() {
  const [livePrices, setLivePrices] = useState<Record<string, { price: number, previousClose: number, regularMarketTime?: number, timezone?: string, history?: { date: string, close: number }[] }>>({});
  const [isLoading, setIsLoading] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [selectedSector, setSelectedSector] = useState<string>('All');
  const [pnlChartType, setPnlChartType] = useState<'daily' | 'total' | 'history' | 'balance' | 'skhyPremium'>('daily');
  const [historyPointWidth, setHistoryPointWidth] = useState(28);
  const [isHistoryChartDragging, setIsHistoryChartDragging] = useState(false);
  const historyChartDragRef = useRef<{ pointerId: number, startX: number, scrollLeft: number } | null>(null);
  const historyChartViewportRef = useRef<HTMLDivElement | null>(null);
  const historyPointWidthRef = useRef(28);
  const [skhyPremiumHistory, setSkhyPremiumHistory] = useState<SkhyPremiumHistory | null>(null);
  const [skhyPremiumLoading, setSkhyPremiumLoading] = useState(false);
  const [skhyPremiumError, setSkhyPremiumError] = useState<string | null>(null);
  const skhyPremiumRequestRef = useRef<Promise<void> | null>(null);
  const [allocationView, setAllocationView] = useState<'sector' | 'currency'>('sector');

  const [portfolio, setPortfolio] = useState<Asset[]>([]);
  const [exchangeRates, setExchangeRates] = useState<Record<string, number>>({ USD: 6.83, HKD: 0.88, GBP: 9.1, CNY: 1 });
  const [cashCNY, setCashCNY] = useState<number>(0);
  const [bankCashCNY, setBankCashCNY] = useState<number | null>(null);
  const [cashManagementMode, setCashManagementMode] = useState<'manual' | 'broker' | 'ledger'>('ledger');
  const [cashLedger, setCashLedger] = useState<CashLedger | null>(null);
  const [matrixportCashSnapshot, setMatrixportCashSnapshot] = useState<MatrixportCashSnapshot | null>(null);
  const [matrixportCashError, setMatrixportCashError] = useState<string | null>(null);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [globalRealizedPnL, setGlobalRealizedPnL] = useState<number>(0);
  const [ibkrIntegratedAt, setIbkrIntegratedAt] = useState<string | null>(null);
  const [isDataLoaded, setIsDataLoaded] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [dataLoadError, setDataLoadError] = useState<string | null>(null);
  const [dataSaveError, setDataSaveError] = useState<string | null>(null);
  const [hasFreshMarketPrices, setHasFreshMarketPrices] = useState(false);
  const [liveQuoteGeneration, setLiveQuoteGeneration] = useState(0);
  const persistedDataRef = useRef<PersistedData>({ version: 1 });
  const skipInitialSaveRef = useRef(true);

  // Matrixport Synchronization States
  const [matrixportSyncing, setMatrixportSyncing] = useState(false);
  const [matrixportError, setMatrixportError] = useState<string | null>(null);
  const [matrixportConfigModalOpen, setMatrixportConfigModalOpen] = useState(false);
  const [matrixportSuccessOpen, setMatrixportSuccessOpen] = useState(false);
  const [matrixportSyncSummary, setMatrixportSyncSummary] = useState<{ updated: string[], added: string[] }>({ updated: [], added: [] });
  
  // Matrixport Interactive Preview States
  const [matrixportFetchedPositions, setMatrixportFetchedPositions] = useState<any[]>([]);
  const [matrixportPreviewOpen, setMatrixportPreviewOpen] = useState(false);
  const [selectedSyncMode, setSelectedSyncMode] = useState<'quantity_only' | 'full'>('quantity_only');

  // Matrixport Incremental Orders Sync States
  const [matrixportSelectionModalOpen, setMatrixportSelectionModalOpen] = useState(false);
  const [matrixportOrdersModalOpen, setMatrixportOrdersModalOpen] = useState(false);
  const [matrixportOrders, setMatrixportOrders] = useState<any[]>([]);
  const [matrixportOrdersLoading, setMatrixportOrdersLoading] = useState(false);
  const [matrixportOrdersError, setMatrixportOrdersError] = useState<string | null>(null);
  const [matrixportSelectedOrderIds, setMatrixportSelectedOrderIds] = useState<Record<string, boolean>>({});
  const [orderLookbackDays, setOrderLookbackDays] = useState<number>(30);
  const [matrixportOrdersSuccessOpen, setMatrixportOrdersSuccessOpen] = useState(false);
  const [matrixportOrdersSyncSummary, setMatrixportOrdersSyncSummary] = useState<{ importedCount: number, detail: string[] }>({ importedCount: 0, detail: [] });

  // IBKR stays read-only in the browser, but its latest host snapshot is merged
  // into the computed holdings so it never overwrites manually maintained data.
  const [ibkrModalOpen, setIbkrModalOpen] = useState(false);
  const [ibkrLoading, setIbkrLoading] = useState(false);
  const [ibkrSetupRequired, setIbkrSetupRequired] = useState(false);
  const [ibkrError, setIbkrError] = useState<string | null>(null);
  const [ibkrSnapshot, setIbkrSnapshot] = useState<IbkrSnapshot | null>(null);
  const [ibkrConnectionStatus, setIbkrConnectionStatus] = useState<IbkrConnectionStatus | null>(null);

  const combinedPortfolio = useMemo<Asset[]>(() => {
    const next = portfolio.map(asset => ({
      ...asset,
      ticker: canonicalTicker(asset.ticker)
    }));
    if (!ibkrSnapshot || !Array.isArray(ibkrSnapshot.positions)) return next;

    const indexByTicker = new Map<string, number>();
    next.forEach((asset, index) => indexByTicker.set(canonicalTicker(asset.ticker), index));

    ibkrSnapshot.positions.forEach(position => {
      const quantity = Number(position.quantity || 0);
      if (!Number.isFinite(quantity) || quantity === 0) return;

      const ticker = canonicalTicker(position.localSymbol || position.symbol);
      if (!ticker) return;
      const currency = toSupportedCurrency(position.currency);
      const averageCost = Number.isFinite(Number(position.averageCost)) ? Number(position.averageCost) : 0;
      const realizedPnL = Number.isFinite(Number(position.realizedPnL)) ? Number(position.realizedPnL) : 0;
      const syncedPrice = Number.isFinite(Number(position.marketPrice)) ? Number(position.marketPrice) : null;
      const matchIndex = indexByTicker.get(ticker);

      if (matchIndex !== undefined && next[matchIndex].currency === currency) {
        const existing = next[matchIndex];
        const localQuantity = existing.localQuantity ?? existing.quantity;
        const previousIbkrQuantity = existing.ibkrQuantity || 0;
        const totalQuantity = existing.quantity + quantity;
        const totalCost = (existing.quantity * existing.costPrice) + (quantity * averageCost);
        const platforms = Array.from(new Set(
          `${existing.platform || ''} + IBKR`.split('+').map(value => value.trim()).filter(Boolean)
        ));

        next[matchIndex] = {
          ...existing,
          name: ticker,
          ticker,
          quantity: totalQuantity,
          costPrice: totalQuantity !== 0 ? totalCost / totalQuantity : 0,
          realizedPnL: (existing.realizedPnL || 0) + realizedPnL,
          platform: platforms.join(' + '),
          isReadOnly: true,
          syncSource: 'IBKR',
          syncedPrice,
          localQuantity,
          ibkrQuantity: previousIbkrQuantity + quantity,
          externalIntegratedAt: ibkrIntegratedAt
        };
        return;
      }

      const newAsset: Asset = {
        id: `ibkr-${position.conId || ticker}`,
        name: ticker,
        ticker,
        market: 'US',
        sector: '未分类',
        platform: 'IBKR',
        quantity,
        costPrice: averageCost,
        currency,
        realizedPnL,
        isReadOnly: true,
        syncSource: 'IBKR',
        syncedPrice,
        localQuantity: 0,
        ibkrQuantity: quantity,
        externalIntegratedAt: ibkrIntegratedAt
      };
      indexByTicker.set(ticker, next.length);
      next.push(newAsset);
    });

    return next;
  }, [portfolio, ibkrSnapshot, ibkrIntegratedAt]);

  const ibkrCashCNY = useMemo(() => {
    const baseCurrency = ibkrSnapshot?.accountSummary?.baseCurrency;
    const totalCash = ibkrSnapshot?.accountSummary?.totalCash;
    if (!baseCurrency || !Number.isFinite(Number(totalCash))) return 0;
    return Number(totalCash) * (exchangeRates[baseCurrency] || 1);
  }, [ibkrSnapshot, exchangeRates]);

  const ibkrAvailableCashCNY = useMemo(() => {
    const baseCurrency = ibkrSnapshot?.accountSummary?.baseCurrency;
    const availableCash = ibkrSnapshot?.accountSummary?.availableCash;
    if (!baseCurrency || !Number.isFinite(Number(availableCash))) return ibkrCashCNY;
    return Number(availableCash) * (exchangeRates[baseCurrency] || 1);
  }, [ibkrSnapshot, exchangeRates, ibkrCashCNY]);

  const matrixportCashCNY = useMemo(() => {
    if (!matrixportCashSnapshot || !Number.isFinite(Number(matrixportCashSnapshot.totalCash))) return 0;
    return Number(matrixportCashSnapshot.totalCash) * (exchangeRates[matrixportCashSnapshot.currency] || 1);
  }, [matrixportCashSnapshot, exchangeRates]);

  const matrixportAvailableCashCNY = useMemo(() => {
    if (!matrixportCashSnapshot || !Number.isFinite(Number(matrixportCashSnapshot.totalAvailableCash))) return 0;
    return Number(matrixportCashSnapshot.totalAvailableCash) * (exchangeRates[matrixportCashSnapshot.currency] || 1);
  }, [matrixportCashSnapshot, exchangeRates]);

  const requestFreshIbkrSnapshot = async () => {
    const refreshResponse = await fetch('/api/ibkr-refresh', { method: 'POST' });
    const refreshResult = await refreshResponse.json();
    if (!refreshResponse.ok || !refreshResult.success) {
      const error: any = new Error(refreshResult.error || '无法启动 IBKR 本机同步。');
      error.setupRequired = Boolean(refreshResult.setupRequired);
      throw error;
    }

    const requestedAt = Date.parse(refreshResult.requestedAt || new Date().toISOString());
    for (let attempt = 0; attempt < 25; attempt += 1) {
      await new Promise(resolve => window.setTimeout(resolve, 800));
      const portfolioResponse = await fetch('/api/ibkr-portfolio', { cache: 'no-store' });
      const portfolioResult = await portfolioResponse.json();
      const lastAttemptAt = Date.parse(portfolioResult.data?.lastAttemptAt || '');
      if (!Number.isFinite(lastAttemptAt) || lastAttemptAt < requestedAt) continue;

      if (!portfolioResponse.ok || !portfolioResult.success) {
        const error: any = new Error(portfolioResult.error || 'IB Gateway 暂时无法返回持仓。');
        error.setupRequired = Boolean(portfolioResult.setupRequired);
        throw error;
      }

      return { ...portfolioResult.data, stale: Boolean(portfolioResult.stale) } as IbkrSnapshot;
    }
    throw new Error('等待 IB Gateway 返回持仓超时。请确认 Gateway 已登录，并检查 Socket API 端口。');
  };

  const refreshIbkrPortfolio = async () => {
    setIbkrModalOpen(true);
    setIbkrLoading(true);
    setIbkrSetupRequired(false);
    setIbkrError(null);

    try {
      setIbkrSnapshot(await requestFreshIbkrSnapshot());
    } catch (error: any) {
      setIbkrSetupRequired(Boolean(error?.setupRequired));
      setIbkrError(error?.message || 'IBKR 持仓读取失败。');
    } finally {
      setIbkrLoading(false);
    }
  };

  const loadCachedIbkrPortfolio = async () => {
    try {
      const response = await fetch('/api/ibkr-portfolio', { cache: 'no-store' });
      const result = await response.json();
      if (result.data?.accountSummary || result.data?.positions?.length) {
        setIbkrSnapshot({ ...result.data, stale: Boolean(result.stale) } as IbkrSnapshot);
      }
      if (response.ok && result.success) {
        setIbkrError(null);
        setIbkrSetupRequired(false);
      }
    } catch (error) {
      console.warn('Failed to load cached IBKR portfolio', error);
    }
  };

  const refreshIbkrPortfolioSilently = async () => {
    try {
      setIbkrSnapshot(await requestFreshIbkrSnapshot());
      setIbkrError(null);
      setIbkrSetupRequired(false);
    } catch (error) {
      console.warn('Background IBKR refresh failed', error);
      await loadCachedIbkrPortfolio();
    }
  };

  const loadIbkrConnectionStatus = async () => {
    try {
      const response = await fetch('/api/ibkr-status', { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'IB Gateway 监听状态读取失败。');
      setIbkrConnectionStatus(result as IbkrConnectionStatus);
    } catch (error) {
      console.warn('Failed to load IBKR connection status', error);
    }
  };

  useEffect(() => {
    if (!isDataLoaded) return;
    void loadCachedIbkrPortfolio();
    const interval = window.setInterval(() => {
      void refreshIbkrPortfolioSilently();
    }, 1800000);
    return () => window.clearInterval(interval);
  }, [isDataLoaded]);

  useEffect(() => {
    if (!isDataLoaded) return;
    void loadIbkrConnectionStatus();
    const interval = window.setInterval(() => {
      void loadIbkrConnectionStatus();
    }, 1800000);
    return () => window.clearInterval(interval);
  }, [isDataLoaded]);

  const loadMatrixportBalance = async () => {
    try {
      const response = await fetch('/api/matrixport-balance', { cache: 'no-store' });
      const result = await response.json();
      if (result.data) {
        setMatrixportCashSnapshot({
          ...result.data,
          currency: toSupportedCurrency(result.data.currency || 'USD'),
          stale: Boolean(result.stale)
        } as MatrixportCashSnapshot);
      }
      if (!response.ok || !result.success) {
        throw new Error(result.error || 'BIT 现金余额读取失败。');
      }
      setMatrixportCashError(result.stale ? (result.error || 'BIT 现金余额暂时使用缓存。') : null);
    } catch (error: any) {
      setMatrixportCashError(error?.message || 'BIT 现金余额读取失败。');
    }
  };

  useEffect(() => {
    if (!isDataLoaded) return;
    void loadMatrixportBalance();
    const interval = window.setInterval(() => {
      void loadMatrixportBalance();
    }, 1800000);
    return () => window.clearInterval(interval);
  }, [isDataLoaded]);

  // Older data files only stored one combined cash number. Once both broker
  // snapshots are available, derive the bank component without changing the
  // total shown before this migration.
  useEffect(() => {
    if (!isDataLoaded || bankCashCNY !== null) return;
    if (!ibkrSnapshot?.accountSummary || !matrixportCashSnapshot) return;
    setBankCashCNY(cashCNY - ibkrAvailableCashCNY - matrixportAvailableCashCNY);
  }, [
    isDataLoaded,
    bankCashCNY,
    cashCNY,
    ibkrSnapshot?.accountSummary,
    matrixportCashSnapshot,
    ibkrAvailableCashCNY,
    matrixportAvailableCashCNY,
  ]);

  const parseMatrixportSymbol = (symbol: string) => {
    const parts = symbol.split('.');
    let ticker = parts[0];
    let market = 'US';
    if (parts.length > 1) {
      const suffix = parts[1].toUpperCase();
      if (suffix === 'US') {
        market = 'US';
        ticker = parts[0];
      } else if (suffix === 'HK') {
        market = 'HK';
        const pure = parts[0];
        ticker = pure.length === 4 ? '0' + pure : pure;
      }
    }
    return { ticker, market, ...inferInstrument(ticker) };
  };

  const syncMatrixportPositions = async () => {
    setMatrixportSyncing(true);
    setMatrixportError(null);
    try {
      const response = await fetch('/api/matrixport-positions');
      const res = await response.json();
      
      if (res.setupRequired) {
        setMatrixportConfigModalOpen(true);
        setMatrixportSyncing(false);
        return;
      }
      
      if (!res.success) {
        setMatrixportError(res.error || "同步失败，请检查 API 配置或密钥是否正确。");
        setMatrixportSyncing(false);
        return;
      }

      const mPositions = res.data?.positions || [];
      if (mPositions.length === 0) {
        setMatrixportError("同步到的持仓信息为空，请确认 Matrixport 股票账户中有持仓股票。");
        setMatrixportSyncing(false);
        return;
      }

      // Instead of applying immediately, save the raw positions and show preview dialog for options
      setMatrixportFetchedPositions(mPositions);
      setMatrixportPreviewOpen(true);
    } catch (err: any) {
      console.error(err);
      setMatrixportError(err.message || "网络请求失败，请稍后重试。");
    } finally {
      setMatrixportSyncing(false);
    }
  };

  const confirmApplyMatrixportSync = () => {
    const updatedList: string[] = [];
    const addedList: string[] = [];

    setPortfolio(prev => {
      const nextPortfolio = [...prev];
      matrixportFetchedPositions.forEach((pos: any) => {
        const { ticker, market, instrumentType, multiplier } = parseMatrixportSymbol(pos.symbol);
        const totalQty = parseFloat(pos.total_qty || '0');
        const avgCost = parseFloat(pos.average_cost_price || '0');
        const ccy = pos.ccy || 'USD';

        const matchIndex = nextPortfolio.findIndex(a => a.ticker.toUpperCase() === ticker.toUpperCase());

        if (matchIndex >= 0) {
          // Sync options:
          const existing = nextPortfolio[matchIndex];
          nextPortfolio[matchIndex] = {
            ...existing,
            quantity: totalQty,
            // If quantity_only, we keep original costPrice, otherwise overwrite with Matrixport cost price
            costPrice: selectedSyncMode === 'quantity_only' ? existing.costPrice : avgCost,
            currency: ccy as Currency,
            platform: existing.platform || 'Matrixport',
            instrumentType,
            multiplier
          };
          updatedList.push(ticker);
        } else {
          // If brand new asset, we have no previous cost, so we must use Matrixport's avgCost
          const newAsset: Asset = {
            id: Date.now().toString() + '_' + Math.random().toString(36).substring(2, 9),
            name: ticker,
            ticker: ticker,
            market: market,
            sector: '未分类',
            platform: 'Matrixport',
            quantity: totalQty,
            costPrice: avgCost,
            currency: ccy as Currency,
            realizedPnL: 0,
            instrumentType,
            multiplier
          };
          nextPortfolio.push(newAsset);
          addedList.push(ticker);
        }
      });

      return nextPortfolio;
    });

    setMatrixportSyncSummary({ updated: updatedList, added: addedList });
    setMatrixportPreviewOpen(false);
    setMatrixportSuccessOpen(true);
    void loadMatrixportBalance();
    
    setTimeout(() => {
      fetchPrices();
    }, 300);
  };

  const fetchMatrixportOrders = async () => {
    setMatrixportOrdersLoading(true);
    setMatrixportOrdersError(null);
    setMatrixportOrders([]);
    void loadMatrixportBalance();
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const startAtSec = nowSec - (orderLookbackDays * 24 * 60 * 60);
      const response = await fetch(`/api/matrixport-orders?start_at=${startAtSec}`);
      const res = await response.json();

      if (res.setupRequired) {
        setMatrixportConfigModalOpen(true);
        setMatrixportOrdersModalOpen(false);
        return;
      }

      if (!res.success) {
        setMatrixportOrdersError(res.error || "获取交易记录失败，请检查 API 配置或重试。");
        return;
      }

      const orders = res.data || [];
      setMatrixportOrders(orders);

      // Pre-select non-imported filled orders automatically
      const selectMap: Record<string, boolean> = {};
      orders.forEach((ord: any) => {
        const isFilled = ord.status === "FilledStatus";
        const alreadyImported = transactions.some(t => t.id === 'matrixport_' + ord.order_id);
        if (isFilled && !alreadyImported) {
          selectMap[ord.order_id] = true;
        }
      });
      setMatrixportSelectedOrderIds(selectMap);

    } catch (err: any) {
      console.error(err);
      setMatrixportOrdersError(err.message || "获取交易记录网络异常，请重试。");
    } finally {
      setMatrixportOrdersLoading(false);
    }
  };

  const importSelectedMatrixportOrders = () => {
    const selectedOrders = matrixportOrders.filter(ord => matrixportSelectedOrderIds[ord.order_id]);
    if (selectedOrders.length === 0) return;

    let nextPortfolio = [...portfolio];
    let nextTransactions = [...transactions];
    let cashChangeCNY = 0;
    const importedDetail: string[] = [];

    // Chronological order (earlier orders first)
    const sortedOrders = [...selectedOrders].sort((a, b) => {
      const ta = parseFloat(a.submitted_at || '0');
      const tb = parseFloat(b.submitted_at || '0');
      return ta - tb;
    });

    sortedOrders.forEach((ord: any) => {
      const txId = `matrixport_${ord.order_id}`;
      // Skip if already imported
      if (nextTransactions.some(t => t.id === txId)) {
        return;
      }

      const { ticker, market, instrumentType, multiplier } = parseMatrixportSymbol(ord.symbol);
      const qty = parseFloat(ord.executed_qty || '0');
      const price = parseFloat(ord.executed_price || '0');
      if (qty <= 0 || price <= 0) return;

      const currency = ord.symbol.toUpperCase().endsWith('.HK') ? 'HKD' : 'USD';
      const side = ord.side.toLowerCase(); // 'buy' or 'sell'
      const cashFxRate = exchangeRates[currency] || 1;
      const grossCashCNY = qty * price * multiplier * cashFxRate;
      const cashImpactCNY = side === 'buy' ? -grossCashCNY : grossCashCNY;

      let assetIndex = nextPortfolio.findIndex(a => a.ticker.toUpperCase() === ticker.toUpperCase());
      let assetId = '';
      let oldCostPrice = 0;
      let oldQuantity = 0;
      let realizedPnL = 0;

      if (assetIndex >= 0) {
        const existing = { ...nextPortfolio[assetIndex] };
        assetId = existing.id;
        oldCostPrice = existing.costPrice;
        oldQuantity = existing.quantity;
        existing.instrumentType = instrumentType;
        existing.multiplier = multiplier;

        if (side === 'buy') {
          const totalCost = (existing.quantity * existing.costPrice) + (qty * price);
          existing.quantity += qty;
          existing.costPrice = totalCost / existing.quantity;
        } else {
          const sellQty = Math.min(qty, existing.quantity);
          realizedPnL = (price - existing.costPrice) * sellQty * multiplier;
          existing.realizedPnL = (existing.realizedPnL || 0) + realizedPnL;
          existing.quantity = Math.max(0, existing.quantity - sellQty);
          if (existing.quantity === 0) {
            existing.costPrice = 0;
          }
        }
        nextPortfolio[assetIndex] = existing;
      } else {
        assetId = `custom-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
        const newAsset: Asset = {
          id: assetId,
          name: ticker,
          ticker: ticker,
          market: market,
          sector: '未分类',
          platform: 'Matrixport',
          quantity: side === 'buy' ? qty : 0,
          costPrice: side === 'buy' ? price : 0,
          currency: currency as Currency,
          realizedPnL: side === 'sell' ? (price * qty * multiplier) : 0,
          instrumentType,
          multiplier
        };

        if (side !== 'buy') {
          realizedPnL = price * qty * multiplier;
        }
        nextPortfolio.push(newAsset);
      }

      const transaction: Transaction = {
        id: txId,
        timestamp: parseFloat(ord.submitted_at || ord.updated_at || '0') * 1000,
        type: side === 'buy' ? 'buy' : 'sell',
        assetId: assetId,
        assetName: ticker,
        qty: qty,
        price: price,
        currency: currency as Currency,
        realizedPnL: realizedPnL,
        oldCostPrice: oldCostPrice,
        oldQuantity: oldQuantity,
        isUndone: false,
        multiplier,
        cashFxRate,
        cashImpactCNY,
      };

      nextTransactions = [transaction, ...nextTransactions];
      cashChangeCNY += cashImpactCNY;
      importedDetail.push(`${ticker} (${side === 'buy' ? '买入' : '卖出'} ${qty} ${instrumentType === 'OPTION' ? '张' : '股'} @ ${price})`);
    });

    setPortfolio(nextPortfolio);
    setTransactions(nextTransactions);
    if (cashChangeCNY !== 0) setCashCNY(previous => previous + cashChangeCNY);
    setCashManagementMode('ledger');
    void loadMatrixportBalance();

    setMatrixportOrdersSyncSummary({
      importedCount: importedDetail.length,
      detail: importedDetail
    });

    setMatrixportOrdersModalOpen(false);
    setMatrixportOrdersSuccessOpen(true);

    setTimeout(() => {
      fetchPrices();
    }, 300);
  };
  const [dailyPnLHistory, setDailyPnLHistory] = useState<DailyPnLRecord[]>([]);

  const historyLedgerFingerprint = useMemo(() => hashHistoryInputs({
    transactions: transactions
      .map(transaction => ({
        id: transaction.id,
        timestamp: transaction.timestamp,
        type: transaction.type,
        assetId: transaction.assetId,
        qty: transaction.qty,
        price: transaction.price,
        currency: transaction.currency,
        multiplier: transaction.multiplier || 1,
        cashFxRate: transaction.cashFxRate,
        cashImpactCNY: transaction.cashImpactCNY,
        isUndone: transaction.isUndone,
        exShareX: transaction.exShareX,
        exShareY: transaction.exShareY,
        exCashA: transaction.exCashA,
        exCashB: transaction.exCashB,
      }))
      .sort((left, right) => `${left.timestamp}:${left.id}`.localeCompare(`${right.timestamp}:${right.id}`)),
    portfolio: portfolio
      .map(asset => ({
        id: asset.id,
        ticker: canonicalTicker(asset.ticker),
        quantity: asset.quantity,
        currency: asset.currency,
        multiplier: getAssetMultiplier(asset),
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
    ibkrPositions: (ibkrSnapshot?.positions || [])
      .map(position => ({
        conId: position.conId,
        ticker: canonicalTicker(position.localSymbol || position.symbol),
        quantity: position.quantity,
        currency: position.currency,
      }))
      .sort((left, right) => `${left.conId}:${left.ticker}`.localeCompare(`${right.conId}:${right.ticker}`)),
    cash: {
      mode: 'transaction-ledger',
      ledger: cashLedger,
      fallbackAvailableCashCNY: cashLedger ? undefined : cashCNY,
      ibkrIntegratedAt,
    },
  }), [
    transactions,
    portfolio,
    ibkrSnapshot?.positions,
    ibkrSnapshot?.accountSummary?.totalCash,
    ibkrSnapshot?.accountSummary?.baseCurrency,
    cashManagementMode,
    cashLedger,
    cashCNY,
    matrixportCashSnapshot?.totalCash,
    matrixportCashSnapshot?.currency,
    ibkrIntegratedAt,
  ]);

  const paddedDailyPnLHistory = useMemo(() => {
    const activeHistory = dailyPnLHistory.filter(r => !r.isDeleted);
    if (activeHistory.length === 0) return [];
    const sorted = [...activeHistory].sort((a, b) => a.date.localeCompare(b.date));
    if (sorted.length < 30) {
      const emptyCount = 30 - sorted.length;
      const padding = Array.from({ length: emptyCount }, (_, i) => ({
        date: `PADDING_${i}`,
        dailyPnLCNY: 0,
        dailyReturnPercent: 0,
        portfolioValue: 0,
        isEmpty: true
      }));
      return [...padding, ...sorted];
    }
    return sorted;
  }, [dailyPnLHistory]);

  const activeBalanceHistory = useMemo(() => {
    return dailyPnLHistory
      .filter(r => !r.isDeleted)
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [dailyPnLHistory]);

  useEffect(() => {
    const fetchRates = async () => {
      try {
        const res = await fetch('/api/portfolio-exchange-rates');
        if (res.ok) {
          const data = await res.json();
          setExchangeRates(data);
          setFetchError(null);
        } else {
          console.warn('Failed to parse exchange rates from API, status:', res.status);
        }
      } catch (e) {
        console.warn('Network issue fetching exchange rates', e);
      }
    };
    fetchRates();

    const loadMarketCache = async () => {
      try {
        const response = await fetch('/api/market-cache', { cache: 'no-store' });
        if (!response.ok) return;
        const cached = await response.json() as {
          updatedAt: string | null;
          prices: Record<string, { price: number, previousClose: number, regularMarketTime?: number, timezone?: string, history?: { date: string, close: number }[] }>;
        };
        if (cached.prices) setLivePrices(cached.prices);
        if (cached.updatedAt) setLastUpdated(new Date(cached.updatedAt));
      } catch (e) {
        console.warn('Failed to load cached market prices', e);
      }
    };
    loadMarketCache();

    const loadData = async () => {
      try {
        const response = await fetch('/api/data', { cache: 'no-store' });
        if (!response.ok) throw new Error(`Data server returned ${response.status}`);
        const dataToSet = await response.json() as PersistedData | null;

        if (dataToSet) {
           const normalizedPortfolio = (dataToSet.portfolio || INITIAL_PORTFOLIO).map(normalizeAssetInstrument);
           const multiplierByAssetId = new Map(normalizedPortfolio.map(asset => [asset.id, getAssetMultiplier(asset)]));
           const normalizedTransactions = (dataToSet.transactions || []).map(transaction => ({
             ...transaction,
             multiplier: transaction.multiplier || multiplierByAssetId.get(transaction.assetId) || 1,
           }));
           persistedDataRef.current = {
             ...dataToSet,
             portfolio: normalizedPortfolio,
             transactions: normalizedTransactions,
           };
           setPortfolio(normalizedPortfolio);
           setCashCNY(dataToSet.cashCNY !== undefined ? dataToSet.cashCNY : 0);
           setBankCashCNY(Number.isFinite(Number(dataToSet.bankCashCNY)) ? Number(dataToSet.bankCashCNY) : null);
           setCashManagementMode(dataToSet.cashManagementMode === 'broker' ? 'broker' : (dataToSet.cashManagementMode || 'ledger'));
           setCashLedger(dataToSet.cashLedger || null);
           setMatrixportCashSnapshot(dataToSet.matrixportCashSnapshot || null);
           setTransactions(normalizedTransactions);
           setGlobalRealizedPnL(dataToSet.globalRealizedPnL || 0);
           setIbkrIntegratedAt(dataToSet.ibkrIntegratedAt || null);
           setDailyPnLHistory((dataToSet.dailyPnLHistory || []).sort((a, b) => a.date.localeCompare(b.date)));
        } else {
           setPortfolio(INITIAL_PORTFOLIO);
           setCashCNY(0);
           setBankCashCNY(0);
           setCashManagementMode('ledger');
           setCashLedger(null);
           setMatrixportCashSnapshot(null);
           setTransactions([]);
           setGlobalRealizedPnL(0);
           setIbkrIntegratedAt(null);
           setDailyPnLHistory([]);
        }

        setIsDataLoaded(true);
      } catch (e) {
        console.error('Failed to load local wealth data', e);
        setDataLoadError(e instanceof Error ? e.message : String(e));
      }
    };
    loadData();
  }, []);

  useEffect(() => {
    if (!isDataLoaded) return;
    if (skipInitialSaveRef.current) {
      skipInitialSaveRef.current = false;
      return;
    }
    
    const saveData = async () => {
      try {
        const payload: PersistedData = {
          ...persistedDataRef.current,
          version: persistedDataRef.current.version || 1,
          updatedAt: new Date().toISOString(),
          portfolio,
          cashCNY,
          bankCashCNY: bankCashCNY ?? undefined,
          cashManagementMode,
          cashLedger,
          matrixportCashSnapshot,
          transactions,
          globalRealizedPnL,
          ibkrIntegratedAt: ibkrIntegratedAt || undefined,
          dailyPnLHistory
        };
        const response = await fetch('/api/data', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (!response.ok) throw new Error(`Data server returned ${response.status}`);
        persistedDataRef.current = payload;
        setDataSaveError(null);
      } catch (e) {
        console.error('Failed to save local wealth data', e);
        setDataSaveError(e instanceof Error ? e.message : String(e));
      }
    };
    saveData();
  }, [portfolio, cashCNY, bankCashCNY, cashManagementMode, cashLedger, matrixportCashSnapshot, transactions, globalRealizedPnL, ibkrIntegratedAt, dailyPnLHistory, isDataLoaded]);
  const [tradeModal, setTradeModal] = useState<{isOpen: boolean, type: 'buy'|'sell', assetId: string | null}>({isOpen: false, type: 'buy', assetId: null});
  const [tradeQty, setTradeQty] = useState<string>('');
  const [tradePrice, setTradePrice] = useState<string>('');
  const [cashModal, setCashModal] = useState<{isOpen: boolean, type: 'deposit'|'withdraw'}>({isOpen: false, type: 'deposit'});
  const [cashAmount, setCashAmount] = useState<string>('');
  const [sortConfig, setSortConfig] = useState<{ key: string; direction: 'asc' | 'desc' } | null>(null);
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [isDailyPnLHistoryModalOpen, setIsDailyPnLHistoryModalOpen] = useState(false);
  const [expandedLedgerDate, setExpandedLedgerDate] = useState<string | null>(null);
  const [newAssetModal, setNewAssetModal] = useState(false);
  const [clearDataModal, setClearDataModal] = useState(false);
  const [pnlModal, setPnlModal] = useState<{isOpen: boolean, assetId: string | null, type: 'add'|'subtract'}>({isOpen: false, assetId: null, type: 'add'});
  const [pnlAmount, setPnlAmount] = useState<string>('');
  const [sectorModal, setSectorModal] = useState<{isOpen: boolean, assetId: string | null}>({isOpen: false, assetId: null});
  const [newSectorName, setNewSectorName] = useState<string>('');
  const [exModal, setExModal] = useState<{isOpen: boolean, assetId: string | null}>({isOpen: false, assetId: null});
  const [exBonusBase, setExBonusBase] = useState<string>('10');
  const [exBonusGiven, setExBonusGiven] = useState<string>('0');
  const [exDividendBase, setExDividendBase] = useState<string>('10');
  const [exDividendAmount, setExDividendAmount] = useState<string>('0');
  const [newAssetData, setNewAssetData] = useState({
    ticker: '',
    name: '',
    quantity: '',
    price: '',
    currency: 'USD' as Currency,
    platform: '',
    sector: '',
    market: ''
  });

  const selectedExAsset = useMemo(() => portfolio.find(a => a.id === exModal.assetId), [portfolio, exModal.assetId]);
  const previewData = useMemo(() => {
    if (!selectedExAsset) return null;
    const oldQty = selectedExAsset.quantity;
    const oldCost = selectedExAsset.costPrice;
    
    const bonusX = parseFloat(exBonusBase) || 0;
    const bonusY = parseFloat(exBonusGiven) || 0;
    const divA = parseFloat(exDividendBase) || 0;
    const divB = parseFloat(exDividendAmount) || 0;
    
    const dps = (divA > 0 && divB >= 0) ? (divB / divA) : 0;
    const bonusRatio = (bonusX > 0 && bonusY >= 0) ? (bonusY / bonusX) : 0;
    
    const newQty = oldQty * (1 + bonusRatio);
    let newCost = (oldCost - dps) / (1 + bonusRatio);
    if (newCost < 0) newCost = 0;
    
    const totalDiv = oldQty * dps;
    const totalDivCNY = totalDiv * (exchangeRates[selectedExAsset.currency] || 1);
    
    return {
      oldQty,
      oldCost,
      newQty,
      newCost,
      totalDiv,
      totalDivCNY
    };
  }, [exModal.assetId, exBonusBase, exBonusGiven, exDividendBase, exDividendAmount, selectedExAsset, exchangeRates]);

  const marketTickerKey = useMemo(() => Array.from(new Set(
    combinedPortfolio.map(asset => asset.ticker).filter(Boolean)
  )).join(','), [combinedPortfolio]);

  const sectors = useMemo(
    () => ['All', ...Array.from(new Set(combinedPortfolio.map(asset => asset.sector)))],
    [combinedPortfolio]
  );

  const loadSkhyPremiumHistory = (force = false) => {
    if (skhyPremiumRequestRef.current) return skhyPremiumRequestRef.current;
    setSkhyPremiumLoading(true);
    setSkhyPremiumError(null);
    const request = (async () => {
      try {
        const response = await fetch(`/api/skhy-premium-history${force ? '?refresh=1' : ''}`, { cache: 'no-store' });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload?.error || 'SKHY 溢价历史加载失败');
        setSkhyPremiumHistory(payload);
      } catch (error: any) {
        setSkhyPremiumError(error?.message || 'SKHY 溢价历史加载失败');
      } finally {
        setSkhyPremiumLoading(false);
      }
    })();
    skhyPremiumRequestRef.current = request.finally(() => {
      skhyPremiumRequestRef.current = null;
    });
    return skhyPremiumRequestRef.current;
  };

  useEffect(() => {
    if (pnlChartType !== 'skhyPremium') return;
    void loadSkhyPremiumHistory(false);
    const interval = window.setInterval(() => void loadSkhyPremiumHistory(false), 30 * 60 * 1000);
    return () => window.clearInterval(interval);
  }, [pnlChartType]);

  useEffect(() => {
    if (pnlChartType !== 'history' && pnlChartType !== 'balance' && pnlChartType !== 'skhyPremium') return;

    const viewport = historyChartViewportRef.current;
    if (!viewport) return;

    const handleWheel = (event: WheelEvent) => {
      if (event.deltaY === 0) return;
      event.preventDefault();
      event.stopPropagation();

      const currentWidth = historyPointWidthRef.current;
      const viewportRect = viewport.getBoundingClientRect();
      const pointerOffset = event.clientX - viewportRect.left;
      const contentPosition = viewport.scrollLeft + pointerOffset;
      const scale = event.deltaY < 0 ? 1.14 : 0.88;
      const nextWidth = Math.min(80, Math.max(8, Math.round(currentWidth * scale)));
      if (nextWidth === currentWidth) return;

      historyPointWidthRef.current = nextWidth;
      setHistoryPointWidth(nextWidth);
      window.requestAnimationFrame(() => {
        viewport.scrollLeft = Math.max(0, contentPosition * (nextWidth / currentWidth) - pointerOffset);
      });
    };

    viewport.addEventListener('wheel', handleWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', handleWheel);
  }, [pnlChartType, dailyPnLHistory.length, skhyPremiumHistory?.points.length]);

  const handleHistoryChartPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    historyChartDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      scrollLeft: event.currentTarget.scrollLeft
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsHistoryChartDragging(true);
  };

  const handleHistoryChartPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = historyChartDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.currentTarget.scrollLeft = drag.scrollLeft - (event.clientX - drag.startX);
  };

  const stopHistoryChartDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = historyChartDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    historyChartDragRef.current = null;
    setIsHistoryChartDragging(false);
  };

  const fetchPrices = async (showLoading = true) => {
    if (showLoading) setIsLoading(true);
    try {
      const tickers = marketTickerKey;
      if (!tickers) {
        if (showLoading) setIsLoading(false);
        return;
      }
      const response = await fetch(`/api/portfolio-market-quotes?tickers=${encodeURIComponent(tickers)}`);
      if (response.ok) {
        const data = await response.json() as Record<string, { price: number, previousClose: number, regularMarketTime?: number, timezone?: string, history?: { date: string, close: number }[] }>;
        const quoteCount = Object.keys(data).length;

        if (quoteCount === 0) {
          setHasFreshMarketPrices(false);
          setFetchError("实时行情暂时不可用，已继续显示最近一次缓存；网络恢复后会自动刷新并重新核算历史记录。");
          return;
        }

        setLivePrices(previous => ({ ...previous, ...data }));
        setLastUpdated(new Date());
        setFetchError(null);

        const activeTickers: string[] = Array.from(new Set<string>(
          combinedPortfolio.filter(asset => asset.quantity > 0).map(asset => asset.ticker)
        ));
        const hasCompleteActiveCoverage = activeTickers.every(ticker => Boolean(data[ticker]));
        setHasFreshMarketPrices(hasCompleteActiveCoverage);
        if (hasCompleteActiveCoverage) {
          setLiveQuoteGeneration(generation => generation + 1);
        }
      } else {
        setHasFreshMarketPrices(false);
        console.warn("Failed to fetch prices from API, status:", response.status);
        setFetchError("实时行情服务故障或网络受限，请稍后刷新。已为您使用部分缓存。");
      }
    } catch (error) {
      setHasFreshMarketPrices(false);
      console.warn("Failed to fetch live prices due to connection", error);
      setFetchError("行情数据由于网络原因或被广告拦截插件阻止导致暂时无法加载。已为您显示买一价/成本均价。");
    } finally {
      if (showLoading) setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isDataLoaded) {
      void fetchPrices(false);
      const interval = setInterval(() => {
        void fetchPrices(false);
      }, 1800000); // Refresh every 30 minutes in the background
      return () => clearInterval(interval);
    }
  }, [isDataLoaded, marketTickerKey]);

  const processedData = useMemo(() => {
    let totalCost = 0;
    let totalValue = 0;
    let totalDailyPnL = 0;
    let totalPreviousValue = 0;
    let totalRealizedPnL = 0;

    const assets = combinedPortfolio.map(asset => {
      const rate = exchangeRates[asset.currency] || 1;
      const marketData = livePrices[asset.ticker];
      const multiplier = getAssetMultiplier(asset);
      
      // Use live price if available, otherwise fallback to cost price
      const currentPrice = marketData?.price || asset.syncedPrice || asset.costPrice;
      const previousClose = marketData?.previousClose || marketData?.price || asset.syncedPrice || asset.costPrice;
      
      const costValueCNY = asset.quantity * asset.costPrice * multiplier * rate;
      const currentValueCNY = asset.quantity * currentPrice * multiplier * rate;
      const previousValueCNY = asset.quantity * previousClose * multiplier * rate;
      
      const unrealizedPnLCNY = currentValueCNY - costValueCNY;
      const realizedPnLCNY = (asset.realizedPnL || 0) * rate;
      const pnlCNY = unrealizedPnLCNY; // Do not include realized PnL
      
      const pnlPercent = asset.quantity > 0 && costValueCNY > 0 ? (unrealizedPnLCNY / costValueCNY) * 100 : 0;
      
      // Determine if the market has not opened on today's calendar session yet
      let isMarketNotOpenedToday = false;
      if (marketData && marketData.regularMarketTime && marketData.timezone) {
        try {
          const nowLocalDateStr = new Date().toLocaleDateString('sv-SE', { timeZone: marketData.timezone });
          const quoteLocalDateStr = new Date(marketData.regularMarketTime * 1000).toLocaleDateString('sv-SE', { timeZone: marketData.timezone });

          // Calculate Shanghai's current state (standard reference for the whole dashboard's new day start)
          const shanghaiTimeNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }));
          const shanghaiTodayStr = shanghaiTimeNow.toLocaleDateString('sv-SE'); // 'YYYY-MM-DD'
          const shanghaiDayOfWeek = shanghaiTimeNow.toLocaleDateString('en-US', { weekday: 'short' });
          const isShanghaiWeekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].includes(shanghaiDayOfWeek);
          const currentShanghaiHour = shanghaiTimeNow.getHours();
          const currentShanghaiMinute = shanghaiTimeNow.getMinutes();
          const currentShanghaiTimeInMinutes = currentShanghaiHour * 60 + currentShanghaiMinute;
          const shanghaiOpenTimeInMinutes = 9 * 60 + 30; // 09:30 AM

          // Today's trading active in A-share if it is Monday to Friday, and it is past 09:30 AM in Shanghai
          const isNewTradingDayActive = isShanghaiWeekday && (currentShanghaiTimeInMinutes >= shanghaiOpenTimeInMinutes);

          if (isNewTradingDayActive) {
            // A new trading day is active. Any quote date that is older than today's reference date in Shanghai 
            // should be cleared (i.e. isMarketNotOpenedToday = true) until it gets updated with today's fresh quote.
            if (quoteLocalDateStr < shanghaiTodayStr) {
              isMarketNotOpenedToday = true;
            } else {
              isMarketNotOpenedToday = false;
            }
          } else {
            // It is either a weekend, a holiday, or before 09:30 AM on a weekday.
            // Keep the previous trading day's columns visible and active!
            isMarketNotOpenedToday = false;
          }
        } catch (e) {
          console.warn('Error computing market open state for', asset.ticker, e);
        }
      }

      const dailyPnLCNY = asset.quantity > 0 && !isMarketNotOpenedToday ? currentValueCNY - previousValueCNY : 0;
      const dailyReturnPercent = asset.quantity > 0 && previousValueCNY > 0 && !isMarketNotOpenedToday ? (dailyPnLCNY / previousValueCNY) * 100 : 0;

      totalCost += costValueCNY;
      totalValue += currentValueCNY;
      totalDailyPnL += dailyPnLCNY;
      totalPreviousValue += previousValueCNY;
      totalRealizedPnL += realizedPnLCNY;

      return {
        ...asset,
        multiplier,
        currentPrice,
        previousClose,
        costValueCNY,
        currentValueCNY,
        previousValueCNY,
        pnlCNY,
        pnlPercent,
        dailyPnLCNY,
        dailyReturnPercent,
        realizedPnLCNY,
        unrealizedPnLCNY,
        isMarketNotOpenedToday
      };
    });

    totalRealizedPnL += globalRealizedPnL;

    const activeAssets = assets.filter(a => a.quantity > 0);

    const totalPnl = totalValue - totalCost; // Do not include realized PnL
    const totalPnlPercent = totalCost > 0 ? (totalPnl / totalCost) * 100 : 0;
    const totalDailyReturnPercent = totalPreviousValue > 0 ? (totalDailyPnL / totalPreviousValue) * 100 : 0;

    // Sector Allocation
    const sectorAllocationMap = activeAssets.reduce((acc, asset) => {
      if (!acc[asset.sector]) {
        acc[asset.sector] = { value: 0, cost: 0, pnl: 0 };
      }
      acc[asset.sector].value += asset.currentValueCNY;
      acc[asset.sector].cost += asset.costValueCNY;
      acc[asset.sector].pnl += asset.pnlCNY;
      return acc;
    }, {} as Record<string, { value: number, cost: number, pnl: number }>);

    // Current cash is a transparent sum of the two broker API balances and
    // the user-maintained bank balance. Legacy files fall back to their saved
    // combined cash until the bank component has been derived once.
    const totalCashCNY = bankCashCNY === null
      ? cashCNY
      : bankCashCNY + ibkrAvailableCashCNY + matrixportAvailableCashCNY;
    const totalAvailableCashCNY = totalCashCNY;

    const sectorAllocation = (Object.entries(sectorAllocationMap) as [string, { value: number, cost: number, pnl: number }][])
      .map(([name, data]) => ({ 
        name, 
        value: data.value,
        cost: data.cost,
        pnl: data.pnl,
        pnlPercent: data.cost > 0 ? (data.pnl / data.cost) * 100 : 0
      }));

    if (totalCashCNY > 0) {
      sectorAllocation.push({
        name: 'Cash',
        value: totalCashCNY,
        cost: totalCashCNY,
        pnl: 0,
        pnlPercent: 0
      });
    }

    sectorAllocation.sort((a, b) => b.value - a.value);

    // Currency / Asset Class Allocation
    const currencyAllocationMap = activeAssets.reduce((acc, asset) => {
      const category = asset.sector === '贵金属' ? '金属' : asset.currency;
      if (!acc[category]) {
        acc[category] = { value: 0, cost: 0, pnl: 0 };
      }
      acc[category].value += asset.currentValueCNY;
      acc[category].cost += asset.costValueCNY;
      acc[category].pnl += asset.pnlCNY;
      return acc;
    }, {} as Record<string, { value: number, cost: number, pnl: number }>);

    const currencyAllocation = (Object.entries(currencyAllocationMap) as [string, { value: number, cost: number, pnl: number }][])
      .map(([name, data]) => ({ 
        name, 
        value: data.value,
        cost: data.cost,
        pnl: data.pnl,
        pnlPercent: data.cost > 0 ? (data.pnl / data.cost) * 100 : 0
      }))
      .sort((a, b) => b.value - a.value);

    // Platform Allocation
    const platformAllocationMap = activeAssets.reduce((acc, asset) => {
      acc[asset.platform] = (acc[asset.platform] || 0) + asset.currentValueCNY;
      return acc;
    }, {} as Record<string, number>);

    const platformAllocation = (Object.entries(platformAllocationMap) as [string, number][])
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);

    return {
      assets,
      activeAssets,
      totalCost,
      totalValue,
      totalCashCNY,
      totalAvailableCashCNY,
      bankCashCNY: bankCashCNY ?? cashCNY,
      ibkrCashCNY,
      ibkrAvailableCashCNY,
      matrixportCashCNY,
      matrixportAvailableCashCNY,
      totalValueWithCash: totalValue + totalCashCNY,
      totalPnl,
      totalPnlPercent,
      totalDailyPnL,
      totalDailyReturnPercent,
      totalRealizedPnL,
      sectorAllocation,
      currencyAllocation,
      platformAllocation
    };
  }, [
    livePrices,
    combinedPortfolio,
    cashCNY,
    bankCashCNY,
    cashManagementMode,
    ibkrCashCNY,
    ibkrAvailableCashCNY,
    matrixportCashCNY,
    matrixportAvailableCashCNY,
    exchangeRates,
    globalRealizedPnL
  ]);

  const getTargetTradingDate = () => {
    try {
      const formatter = new Intl.DateTimeFormat("en-US", {
        timeZone: "America/New_York",
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        hour12: false
      });
      const parts = formatter.formatToParts(new Date());
      const hash = parts.reduce((acc, part) => {
        acc[part.type] = part.value;
        return acc;
      }, {} as Record<string, string>);
      
      const year = parseInt(hash.year);
      const month = parseInt(hash.month) - 1; // 0-indexed month
      const day = parseInt(hash.day);
      const hour = parseInt(hash.hour);

      const weekdayFormatter = new Intl.DateTimeFormat("en-US", {
        timeZone: "America/New_York",
        weekday: "long"
      });
      const weekday = weekdayFormatter.format(new Date());
      const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
      const dayOfWeek = weekdays.indexOf(weekday);

      const nyDate = new Date(year, month, day, 12, 0, 0);

      if (dayOfWeek === 0) { // Sunday
        nyDate.setDate(nyDate.getDate() - 2); 
      } else if (dayOfWeek === 6) { // Saturday
        nyDate.setDate(nyDate.getDate() - 1);
      } else {
        // Mon-Fri: If it's before 4:00 PM (16:00) New York time, today's session is not complete.
        if (hour < 16) {
          if (dayOfWeek === 1) { // Monday before 4 PM NY time -> last complete was Friday (3 days ago)
            nyDate.setDate(nyDate.getDate() - 3);
          } else {
            nyDate.setDate(nyDate.getDate() - 1);
          }
        }
      }
      
      const y = nyDate.getFullYear();
      const m = String(nyDate.getMonth() + 1).padStart(2, '0');
      const d = String(nyDate.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    } catch (e) {
      console.warn('Error computing target trading date', e);
      return new Date().toLocaleDateString("sv-SE");
    }
  };
  
  const calculateDailyPnLForDate = (targetDateStr: string) => {
    let targetDailyPnLCNY = 0;
    let targetPreviousValueCNY = 0;
    const includeIbkrForTarget = Boolean(
      ibkrIntegratedAt && targetDateStr >= ibkrIntegratedAt.slice(0, 10)
    );
    
    // Rebuild cash from the dated ledger so every historical point reflects
    // trades and one-off transfers that had actually happened by that day.
    // Older snapshots before the ledger baseline retain their saved totals.
    let targetCashCNY = cashCNY;
    if (cashLedger) {
      const baselineTimestamp = Date.parse(cashLedger.baselineAt);
      const baselineDate = getCashLedgerDate(baselineTimestamp, cashLedger.timezone);
      if (targetDateStr >= baselineDate) {
        targetCashCNY = cashLedger.baselineCashCNY;
        transactions.forEach(transaction => {
          if (transaction.isUndone || transaction.timestamp <= baselineTimestamp) return;
          const transactionDate = getCashLedgerDate(transaction.timestamp, cashLedger.timezone);
          if (transactionDate <= targetDateStr) {
            targetCashCNY += getTransactionCashImpactCNY(transaction, exchangeRates);
          }
        });
        cashLedger.adjustments.forEach(adjustment => {
          const adjustmentDate = getCashLedgerDate(adjustment.timestamp, cashLedger.timezone);
          if (adjustment.timestamp > baselineTimestamp && adjustmentDate <= targetDateStr) {
            targetCashCNY += adjustment.cashImpactCNY;
          }
        });
      }
    }

    let totalValueWithCash = targetCashCNY;
    let totalSecuritiesValueCNY = 0;
    let totalNetInflowCNY = 0;
    const details: any[] = [];

    processedData.assets.forEach(asset => {
      const rate = exchangeRates[asset.currency] || 1;
      const marketData = livePrices[asset.ticker];
      const multiplier = getAssetMultiplier(asset);
      
      // Resolve historical price specifically if history is available
      let currentPrice = marketData?.price || asset.syncedPrice || asset.costPrice;
      let previousClose = marketData?.previousClose || marketData?.price || asset.syncedPrice || asset.costPrice;
      let isAssetClosedBeforeTarget = false;

      let quoteLocalDateStr = '';
      if (marketData && marketData.regularMarketTime && marketData.timezone) {
        try {
          quoteLocalDateStr = new Date(marketData.regularMarketTime * 1000).toLocaleDateString('sv-SE', { timeZone: marketData.timezone });
        } catch (e) {}
      }

      // 1. If targetDateStr matches the live quote's local date, we should use the live prices directly!
      if (quoteLocalDateStr && quoteLocalDateStr === targetDateStr) {
        currentPrice = marketData?.price || asset.syncedPrice || asset.costPrice;
        previousClose = marketData?.previousClose || currentPrice;
        isAssetClosedBeforeTarget = false;
      } 
      // 2. Otherwise, check the historical chart data
      else if (marketData && marketData.history && marketData.history.length > 0) {
        const historyList = marketData.history;
        const targetIdx = historyList.findIndex(h => h.date === targetDateStr);
        
        if (targetIdx !== -1) {
          // targetDateStr matched a real historical trading day!
          currentPrice = historyList[targetIdx].close;
          if (targetIdx > 0) {
            previousClose = historyList[targetIdx - 1].close;
          } else {
            // First item in our historical list
            previousClose = marketData.previousClose || currentPrice;
          }
          isAssetClosedBeforeTarget = false;
        } else {
          // targetDateStr did not trade (weekend, holiday, suspended, or quote date is in the past)
          if (quoteLocalDateStr && quoteLocalDateStr < targetDateStr) {
            isAssetClosedBeforeTarget = true;
          } else {
            // It is a past date (e.g. weekend or holiday) that is not in the history points
            // Find the last trading day that is before targetDateStr
            const pastHistory = historyList.filter(h => h.date < targetDateStr);
            if (pastHistory.length > 0) {
              const lastTrade = pastHistory[pastHistory.length - 1];
              currentPrice = lastTrade.close;
              previousClose = lastTrade.close; // PnL is 0
            } else {
              currentPrice = marketData?.price || asset.syncedPrice || asset.costPrice;
              previousClose = currentPrice;
            }
            isAssetClosedBeforeTarget = false;
          }
        }
      } else {
        // Fallback if no history exists at all
        if (quoteLocalDateStr && quoteLocalDateStr < targetDateStr) {
          isAssetClosedBeforeTarget = true;
        } else {
          currentPrice = marketData?.price || asset.syncedPrice || asset.costPrice;
          previousClose = marketData?.previousClose || currentPrice;
        }
      }

      // Calculate the ending quantity at targetDateStr specifically by filtering post-transactions
      const currentQty = asset.ibkrQuantity && !includeIbkrForTarget
        ? (asset.localQuantity || 0)
        : asset.quantity;
      const afterTxList = transactions.filter(tx => {
        if (tx.assetId !== asset.id || tx.isUndone) return false;
        try {
          const txDate = new Date(tx.timestamp).toLocaleDateString('sv-SE', { 
            timeZone: marketData?.timezone || 'America/New_York' 
          });
          return txDate > targetDateStr;
        } catch (e) {
          return false;
        }
      });
      
      let endingQty = currentQty;
      afterTxList.forEach(tx => {
        if (tx.type === 'buy' || tx.type === 'ex-rights') {
          endingQty -= tx.qty;
        } else if (tx.type === 'sell') {
          endingQty += tx.qty;
        }
      });
      endingQty = Math.max(0, endingQty);

      // Filter transactions that occurred on targetDateStr to get net quantity change on that day
      const assetTxList = transactions.filter(tx => {
        if (tx.assetId !== asset.id || tx.isUndone) return false;
        try {
          const txDate = new Date(tx.timestamp).toLocaleDateString('sv-SE', { 
            timeZone: marketData?.timezone || 'America/New_York' 
          });
          return txDate === targetDateStr;
        } catch (e) {
          return false;
        }
      });

      let buyAmt = 0;
      let buyQty = 0;
      let sellAmt = 0;
      let sellQty = 0;
      let divAmt = 0;
      let exShareQty = 0;

      assetTxList.forEach(tx => {
        if (tx.type === 'buy') {
          buyAmt += tx.qty * tx.price * multiplier;
          buyQty += tx.qty;
        } else if (tx.type === 'sell') {
          sellAmt += tx.qty * tx.price * multiplier;
          sellQty += tx.qty;
        } else if (tx.type === 'ex-rights') {
          exShareQty += tx.qty;
          divAmt += tx.price * tx.oldQuantity; // price contains dividend per share
        }
      });

      const netQtyChange = buyQty - sellQty + exShareQty;
      const netInflowCur = buyAmt - sellAmt - divAmt;
      const netInflowCNY = netInflowCur * rate;
      totalNetInflowCNY += netInflowCNY;

      const startingQty = Math.max(0, endingQty - netQtyChange);

      const endingValueCNY = endingQty * currentPrice * multiplier * rate;
      const startingValueCNY = startingQty * previousClose * multiplier * rate;

      totalValueWithCash += endingValueCNY;
      totalSecuritiesValueCNY += endingValueCNY;

      let assetDailyPnLCNY = 0;
      let assetPreviousValueCNY = 0;

      if (isAssetClosedBeforeTarget) {
        // Asset didn't trade on targetDateStr (holiday or closed), so day PnL is 0
        assetDailyPnLCNY = 0;
        assetPreviousValueCNY = endingValueCNY;
      } else {
        assetDailyPnLCNY = endingValueCNY - startingValueCNY - netInflowCNY;
        assetPreviousValueCNY = startingValueCNY;
      }

      targetDailyPnLCNY += assetDailyPnLCNY;
      targetPreviousValueCNY += assetPreviousValueCNY;

      if (endingQty > 0 || startingQty > 0 || netQtyChange !== 0) {
        details.push({
          ticker: asset.ticker,
          name: asset.name,
          currency: asset.currency,
          rate,
          multiplier,
          currentQty: endingQty, // show the quantity on that target date
          startingQty,
          netQtyChange,
          currentPrice,
          previousClose,
          netInflowCNY,
          assetDailyPnLCNY,
          isAssetClosedBeforeTarget
        });
      }
    });

    const previousTotalValue = targetPreviousValueCNY + targetCashCNY + totalNetInflowCNY;
    const targetDailyReturnPercent = previousTotalValue > 0 ? (targetDailyPnLCNY / previousTotalValue) * 100 : 0;

    return {
      date: targetDateStr,
      dailyPnLCNY: targetDailyPnLCNY,
      dailyReturnPercent: targetDailyReturnPercent,
      portfolioValue: totalValueWithCash,
      securitiesValueCNY: totalSecuritiesValueCNY,
      cashValueCNY: targetCashCNY,
      updatedAt: Date.now(),
      details,
      calculationVersion: DAILY_PNL_CALCULATION_VERSION,
      ledgerFingerprint: historyLedgerFingerprint,
    };
  };

  // History rows are persisted snapshots. Recalculate them whenever the
  // calculation version or the underlying ledger fingerprint changes so a
  // transaction correction cannot leave valid-looking but stale P&L behind.
  // Estimated/legacy-zero rows are also repaired when quote history becomes
  // available.
  useEffect(() => {
    if (!isDataLoaded || !hasFreshMarketPrices || liveQuoteGeneration === 0) return;

    const coveredDates = new Set<string>();
    Object.keys(livePrices).forEach(ticker => {
      livePrices[ticker].history?.forEach(point => coveredDates.add(point.date));
    });
    if (coveredDates.size === 0) return;

    setDailyPnLHistory(previous => {
      let changed = false;
      const repaired = previous.map(record => {
        if (record.isDeleted || !coveredDates.has(record.date)) return record;

        const isUnverifiedZero = record.isEstimated === undefined
          && Math.abs(record.dailyPnLCNY) < 0.005
          && Math.abs(record.dailyReturnPercent) < 0.000005;
        const needsMigration = record.calculationVersion !== DAILY_PNL_CALCULATION_VERSION
          || record.ledgerFingerprint !== historyLedgerFingerprint;
        if (!needsMigration && record.isEstimated !== true && !isUnverifiedZero) return record;

        const calculated = calculateDailyPnLForDate(record.date);
        // v2-v4 snapshots used incompatible broker-cash formulas. From v6,
        // post-baseline snapshots are rebuilt from the dated cash ledger;
        // older snapshots keep their historically saved total asset values.
        const shouldRemoveDuplicateBrokerCash = record.calculationVersion === 2
          || record.calculationVersion === 3
          || record.calculationVersion === 4;
        const ledgerBaselineDate = cashLedger
          ? getCashLedgerDate(Date.parse(cashLedger.baselineAt), cashLedger.timezone)
          : null;
        const shouldRebuildLedgerCash = Boolean(ledgerBaselineDate && record.date >= ledgerBaselineDate);
        const savedPortfolioValue = shouldRemoveDuplicateBrokerCash || shouldRebuildLedgerCash
          ? calculated.portfolioValue
          : record.portfolioValue;
        const recalculated = {
          ...calculated,
          portfolioValue: savedPortfolioValue,
          cashValueCNY: savedPortfolioValue - calculated.securitiesValueCNY,
          isEstimated: false,
        };
        const valuesChanged =
          Math.abs(recalculated.dailyPnLCNY - record.dailyPnLCNY) >= 0.005
          || Math.abs(recalculated.dailyReturnPercent - record.dailyReturnPercent) >= 0.000005
          || Math.abs(recalculated.portfolioValue - record.portfolioValue) >= 0.005;
        const metadataChanged = record.calculationVersion !== recalculated.calculationVersion
          || record.ledgerFingerprint !== recalculated.ledgerFingerprint
          || record.isEstimated !== false
          || !Array.isArray(record.details)
          || !Number.isFinite(Number(record.securitiesValueCNY))
          || !Number.isFinite(Number(record.cashValueCNY));

        if (!valuesChanged && !metadataChanged) return record;
        changed = true;
        return recalculated;
      });

      return changed ? repaired.sort((a, b) => a.date.localeCompare(b.date)) : previous;
    });
  }, [
    liveQuoteGeneration,
    historyLedgerFingerprint,
    hasFreshMarketPrices,
    isDataLoaded,
  ]);

  // Auto-save daily P&L when US market is closed for the latest trading date
  useEffect(() => {
    if (!isDataLoaded || isLoading || !processedData.assets || processedData.assets.length === 0) return;
    if (processedData.totalValueWithCash <= 0) return;

    const targetDate = getTargetTradingDate();
    const alreadySaved = dailyPnLHistory.some(r => r.date === targetDate);
    
    if (!alreadySaved) {
      const saveDailyRecord = async () => {
        try {
          const record = {
            ...calculateDailyPnLForDate(targetDate),
            isEstimated: !hasFreshMarketPrices
          };

          setDailyPnLHistory(prev => {
            const index = prev.findIndex(r => r.date === targetDate);
            let updated = [...prev];
            if (index >= 0) {
              updated[index] = record;
            } else {
              updated.push(record);
            }
            updated.sort((a, b) => a.date.localeCompare(b.date));
            return updated;
          });
        } catch (e) {
          console.warn('Auto-saving daily PnL history failed:', e);
        }
      };
      saveDailyRecord();
    }
  }, [
    processedData.totalDailyPnL, 
    processedData.totalDailyReturnPercent, 
    processedData.totalValueWithCash, 
    processedData.assets,
    dailyPnLHistory, 
    isDataLoaded, 
    isLoading,
    exchangeRates,
    livePrices,
    hasFreshMarketPrices,
    cashCNY,
    cashManagementMode,
    cashLedger,
    ibkrCashCNY,
    matrixportCashCNY,
    transactions
  ]);

  const openTradeModal = (type: 'buy' | 'sell', assetId: string) => {
    setTradeModal({ isOpen: true, type, assetId });
    setTradeQty('');
    setTradePrice('');
  };

  const openCashModal = (type: 'deposit' | 'withdraw') => {
    setCashModal({ isOpen: true, type });
    setCashAmount('');
  };

  const handleCashSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseFloat(cashAmount);
    if (isNaN(amount) || amount <= 0) return;

    const timestamp = Date.now();
    const cashImpactCNY = cashModal.type === 'deposit' ? amount : -amount;
    const adjustment: CashAdjustment = {
      id: `manual-cash-${timestamp}`,
      timestamp,
      cashImpactCNY,
      type: cashModal.type,
      source: 'manual',
      description: cashModal.type === 'deposit' ? 'Manual bank cash deposit' : 'Manual bank cash withdrawal',
      originalAmount: amount,
      originalCurrency: 'CNY',
      cashFxRate: 1,
    };
    setCashLedger(previous => {
      const ledger = previous || {
        version: 1,
        timezone: CASH_LEDGER_TIMEZONE,
        baselineAt: new Date(timestamp - 1).toISOString(),
        baselineCashCNY: cashCNY,
        adjustments: [],
      };
      return { ...ledger, adjustments: [...ledger.adjustments, adjustment] };
    });
    setCashManagementMode('ledger');
    setBankCashCNY(previous => (previous ?? 0) + cashImpactCNY);
    setCashCNY(previous => previous + cashImpactCNY);
    setCashModal({isOpen: false, type: 'deposit'});
    setCashAmount('');
  };

  const handleTradeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const qty = parseFloat(tradeQty);
    const price = parseFloat(tradePrice);
    if (isNaN(qty) || isNaN(price) || qty <= 0 || price < 0) return;

    const asset = portfolio.find(a => a.id === tradeModal.assetId);
    if (!asset) return;
    const multiplier = getAssetMultiplier(asset);
    const cashFxRate = exchangeRates[asset.currency] || 1;

    let newPortfolio = [...portfolio];
    const assetIndex = newPortfolio.findIndex(a => a.id === tradeModal.assetId);
    let updatedAsset = { ...asset };

    const transaction: Transaction = {
      id: Date.now().toString(),
      timestamp: Date.now(),
      type: tradeModal.type,
      assetId: updatedAsset.id,
      assetName: updatedAsset.name,
      qty: tradeModal.type === 'sell' ? Math.min(qty, updatedAsset.quantity) : qty,
      price: price,
      currency: updatedAsset.currency,
      realizedPnL: 0,
      oldCostPrice: updatedAsset.costPrice,
      oldQuantity: updatedAsset.quantity,
      isUndone: false,
      multiplier,
      cashFxRate,
      cashImpactCNY: (tradeModal.type === 'buy' ? -1 : 1)
        * (tradeModal.type === 'sell' ? Math.min(qty, updatedAsset.quantity) : qty)
        * price
        * multiplier
        * cashFxRate,
    };

    if (tradeModal.type === 'buy') {
      const totalCost = (updatedAsset.quantity * updatedAsset.costPrice) + (qty * price);
      updatedAsset.quantity += qty;
      updatedAsset.costPrice = totalCost / updatedAsset.quantity;
      
    } else {
      const sellQty = transaction.qty;
      const realized = (price - updatedAsset.costPrice) * sellQty * multiplier;
      transaction.realizedPnL = realized;
      updatedAsset.realizedPnL = (updatedAsset.realizedPnL || 0) + realized;
      updatedAsset.quantity -= sellQty;
      
      if (updatedAsset.quantity === 0) {
        updatedAsset.costPrice = 0;
      }

    }

    newPortfolio[assetIndex] = updatedAsset;
    setPortfolio(newPortfolio);
    setTransactions(prev => [transaction, ...prev]);
    setCashManagementMode('ledger');
    setCashCNY(previous => previous + (transaction.cashImpactCNY || 0));
    setTradeModal({isOpen: false, type: 'buy', assetId: null});
    setTradeQty('');
    setTradePrice('');
  };

  const handleNewAssetSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const qty = parseFloat(newAssetData.quantity);
    const price = parseFloat(newAssetData.price);
    if (isNaN(qty) || isNaN(price) || qty <= 0 || price < 0) return;
    if (!newAssetData.ticker || !newAssetData.name || !newAssetData.sector || !newAssetData.platform || !newAssetData.market) return;

    const inputTicker = newAssetData.ticker.toUpperCase().trim();
    const inferredInstrument = inferInstrument(inputTicker);
    const existingAssetIndex = portfolio.findIndex(a => a.ticker.toUpperCase() === inputTicker);

    let transaction: Transaction;
    let costInCNY = 0;
    let newPortfolio = [...portfolio];

    if (existingAssetIndex >= 0) {
      // Merge with existing asset
      const updatedAsset = { ...newPortfolio[existingAssetIndex] };
      const multiplier = getAssetMultiplier(updatedAsset);
      const cashFxRate = exchangeRates[updatedAsset.currency] || 1;
      updatedAsset.instrumentType = updatedAsset.instrumentType || inferredInstrument.instrumentType;
      updatedAsset.multiplier = multiplier;
      
      transaction = {
        id: Date.now().toString(),
        timestamp: Date.now(),
        type: 'buy',
        assetId: updatedAsset.id,
        assetName: updatedAsset.name,
        qty: qty,
        price: price,
        currency: updatedAsset.currency,
        realizedPnL: 0,
        oldCostPrice: updatedAsset.costPrice,
        oldQuantity: updatedAsset.quantity,
        isUndone: false,
        multiplier,
        cashFxRate,
        cashImpactCNY: -(qty * price * multiplier * cashFxRate),
      };

      const totalCost = (updatedAsset.quantity * updatedAsset.costPrice) + (qty * price);
      updatedAsset.quantity += qty;
      updatedAsset.costPrice = totalCost / updatedAsset.quantity;
      
      costInCNY = qty * price * multiplier * (exchangeRates[updatedAsset.currency] || 1);
      newPortfolio[existingAssetIndex] = updatedAsset;
    } else {
      // Create new asset
      const newAsset: Asset = {
        id: `custom-${Date.now()}`,
        name: newAssetData.name,
        ticker: inputTicker,
        market: newAssetData.market,
        sector: newAssetData.sector,
        platform: newAssetData.platform,
        quantity: qty,
        costPrice: price,
        currency: newAssetData.currency,
        realizedPnL: 0,
        ...inferredInstrument
      };
      const cashFxRate = exchangeRates[newAsset.currency] || 1;

      transaction = {
        id: Date.now().toString(),
        timestamp: Date.now(),
        type: 'buy',
        assetId: newAsset.id,
        assetName: newAsset.name,
        qty: qty,
        price: price,
        currency: newAsset.currency,
        realizedPnL: 0,
        oldCostPrice: 0,
        oldQuantity: 0,
        isUndone: false,
        multiplier: inferredInstrument.multiplier,
        cashFxRate,
        cashImpactCNY: -(qty * price * inferredInstrument.multiplier * cashFxRate),
      };

      costInCNY = qty * price * inferredInstrument.multiplier * (exchangeRates[newAsset.currency] || 1);
      newPortfolio.push(newAsset);
    }

    setCashManagementMode('ledger');
    setCashCNY(previous => previous - costInCNY);
    setPortfolio(newPortfolio);
    setTransactions(prev => [transaction, ...prev]);
    setNewAssetModal(false);
    setNewAssetData({
      ticker: '',
      name: '',
      quantity: '',
      price: '',
      currency: 'USD',
      platform: '',
      sector: '',
      market: ''
    });
    // Fetch prices for the new asset
    setTimeout(fetchPrices, 100);
  };

  const handleExSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!exModal.assetId || !previewData || !selectedExAsset) return;

    const oldQuantity = selectedExAsset.quantity;
    const oldCostPrice = selectedExAsset.costPrice;
    
    const bonusX = parseFloat(exBonusBase) || 10;
    const bonusY = parseFloat(exBonusGiven) || 0;
    const divA = parseFloat(exDividendBase) || 10;
    const divB = parseFloat(exDividendAmount) || 0;
    const cashFxRate = exchangeRates[selectedExAsset.currency] || 1;

    const transaction: Transaction = {
      id: Date.now().toString(),
      timestamp: Date.now(),
      type: 'ex-rights',
      assetId: selectedExAsset.id,
      assetName: selectedExAsset.name,
      qty: previewData.newQty - oldQuantity, // share difference
      price: (divA > 0) ? (divB / divA) : 0, // dividend per share
      currency: selectedExAsset.currency,
      realizedPnL: 0,
      oldCostPrice: oldCostPrice,
      oldQuantity: oldQuantity,
      isUndone: false,
      cashFxRate,
      cashImpactCNY: previewData.totalDivCNY,
      exShareX: bonusX,
      exShareY: bonusY,
      exCashA: divA,
      exCashB: divB
    };

    // Add generated Cash dividends (converted to CNY)
    if (previewData.totalDivCNY > 0) {
      setCashCNY(prev => prev + previewData.totalDivCNY);
      setCashManagementMode('ledger');
    }

    const newPortfolio = portfolio.map(a => {
      if (a.id === selectedExAsset.id) {
        return {
          ...a,
          quantity: previewData.newQty,
          costPrice: previewData.newCost
        };
      }
      return a;
    });

    setPortfolio(newPortfolio);
    setTransactions(prev => [transaction, ...prev]);
    
    setExModal({ isOpen: false, assetId: null });
    setExBonusBase('10');
    setExBonusGiven('0');
    setExDividendBase('10');
    setExDividendAmount('0');
  };

  const handleUndoTransaction = (txId: string) => {
    const tx = transactions.find(t => t.id === txId);
    if (!tx || tx.isUndone) return;

    const asset = portfolio.find(a => a.id === tx.assetId);
    if (!asset) return;

    let newPortfolio = [...portfolio];
    const assetIndex = newPortfolio.findIndex(a => a.id === tx.assetId);
    let updatedAsset = { ...asset };

    if (tx.type === 'buy') {
      // Reverse BUY
      const totalCost = (updatedAsset.quantity * updatedAsset.costPrice) - (tx.qty * tx.price);
      updatedAsset.quantity = Math.max(0, updatedAsset.quantity - tx.qty);
      updatedAsset.costPrice = updatedAsset.quantity > 0 ? totalCost / updatedAsset.quantity : 0;
      
    } else if (tx.type === 'sell') {
      // Reverse SELL
      updatedAsset.quantity += tx.qty;
      if (updatedAsset.quantity === tx.qty) {
        updatedAsset.costPrice = tx.oldCostPrice;
      }
      updatedAsset.realizedPnL = (updatedAsset.realizedPnL || 0) - tx.realizedPnL;

    } else if (tx.type === 'ex-rights') {
      // Reverse EX-RIGHTS
      updatedAsset.quantity = tx.oldQuantity;
      updatedAsset.costPrice = tx.oldCostPrice;

    }

    newPortfolio[assetIndex] = updatedAsset;
    setPortfolio(newPortfolio);
    setTransactions(prev => prev.map(t => t.id === txId ? { ...t, isUndone: true } : t));
    setCashManagementMode('ledger');
    setCashCNY(previous => previous - getTransactionCashImpactCNY(tx, exchangeRates));
  };

  const [deleteAssetModal, setDeleteAssetModal] = useState<{isOpen: boolean, assetId: string | null}>({isOpen: false, assetId: null});

  const handleDeleteAsset = (assetId: string) => {
    setDeleteAssetModal({isOpen: true, assetId});
  };

  const confirmDeleteAsset = () => {
    if (deleteAssetModal.assetId) {
      setPortfolio(prev => prev.filter(a => a.id !== deleteAssetModal.assetId));
    }
    setDeleteAssetModal({isOpen: false, assetId: null});
  };

  const handleSectorChangeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!sectorModal.assetId || !newSectorName.trim()) return;

    setPortfolio(prev => prev.map(a => {
      if (a.id === sectorModal.assetId) {
        return { ...a, sector: newSectorName.trim() };
      }
      return a;
    }));

    setSectorModal({isOpen: false, assetId: null});
    setNewSectorName('');
  };

  const submitAdjustPnL = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pnlModal.assetId) return;
    const amount = parseFloat(pnlAmount);
    if (isNaN(amount) || amount <= 0) return;
    
    const finalAmount = pnlModal.type === 'add' ? amount : -amount;
    const adjustedAsset = pnlModal.assetId === 'global'
      ? null
      : portfolio.find(a => a.id === pnlModal.assetId) || null;
    const adjustmentCurrency: Currency = adjustedAsset?.currency || 'CNY';
    const adjustmentFxRate = exchangeRates[adjustmentCurrency] || 1;
    const cashImpactCNY = finalAmount * adjustmentFxRate;
    
    if (pnlModal.assetId === 'global') {
      setGlobalRealizedPnL(prev => prev + finalAmount);
    } else {
      setPortfolio(prev => prev.map(a => {
        if (a.id === pnlModal.assetId) {
          return { ...a, realizedPnL: (a.realizedPnL || 0) + finalAmount };
        }
        return a;
      }));
    }

    const timestamp = Date.now();
    const adjustment: CashAdjustment = {
      id: `manual-pnl-${timestamp}`,
      timestamp,
      cashImpactCNY,
      type: cashImpactCNY >= 0 ? 'deposit' : 'withdraw',
      source: 'manual',
      description: pnlModal.assetId === 'global'
        ? 'Manual global realized P&L adjustment'
        : `Manual realized P&L adjustment: ${adjustedAsset?.ticker || pnlModal.assetId}`,
      originalAmount: finalAmount,
      originalCurrency: adjustmentCurrency,
      cashFxRate: adjustmentFxRate,
    };
    setCashLedger(previous => {
      const ledger = previous || {
        version: 1,
        timezone: CASH_LEDGER_TIMEZONE,
        baselineAt: new Date(timestamp - 1).toISOString(),
        baselineCashCNY: cashCNY,
        adjustments: [],
      };
      return { ...ledger, adjustments: [...ledger.adjustments, adjustment] };
    });
    setCashManagementMode('ledger');
    setCashCNY(previous => previous + cashImpactCNY);
    
    setPnlModal({isOpen: false, assetId: null, type: 'add'});
    setPnlAmount('');
  };

  const handleSort = (key: string) => {
    let direction: 'asc' | 'desc' = 'asc';
    if (sortConfig && sortConfig.key === key && sortConfig.direction === 'asc') {
      direction = 'desc';
    }
    setSortConfig({ key, direction });
  };

  const sortedAssets = useMemo(() => {
    let sortableAssets = [...processedData.assets];
    if (sortConfig !== null) {
      sortableAssets.sort((a: any, b: any) => {
        if (a[sortConfig.key] < b[sortConfig.key]) {
          return sortConfig.direction === 'asc' ? -1 : 1;
        }
        if (a[sortConfig.key] > b[sortConfig.key]) {
          return sortConfig.direction === 'asc' ? 1 : -1;
        }
        return 0;
      });
    }
    return sortableAssets;
  }, [processedData.assets, sortConfig]);

  const renderSortIcon = (key: string) => {
    if (sortConfig?.key !== key) return <ArrowUpDown className="w-3 h-3 ml-1 opacity-50" />;
    return sortConfig.direction === 'asc' ? <ArrowUp className="w-3 h-3 ml-1" /> : <ArrowDown className="w-3 h-3 ml-1" />;
  };

  const renderCustomTooltip = ({ active, payload }: any) => {
    if (active && payload && payload.length) {
      const data = payload[0].payload;
      const percent = ((data.value / processedData.totalValueWithCash) * 100).toFixed(1);
      return (
        <div className="bg-gray-800 border border-gray-700 p-4 rounded-lg shadow-xl min-w-[200px]">
          <p className="text-gray-200 font-medium mb-2 pb-2 border-b border-gray-700">{data.name}</p>
          <div className="space-y-1.5">
            <div className="flex justify-between items-center">
              <span className="text-gray-400 text-sm">Value:</span>
              <span className="text-blue-400 font-bold">{formatCurrency(data.value)}</span>
            </div>
            {data.pnl !== undefined && (
              <>
                <div className="flex justify-between items-center">
                  <span className="text-gray-400 text-sm">PnL:</span>
                  <span className={`font-medium ${data.pnl >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                    {data.pnl > 0 ? '+' : ''}{formatCurrency(data.pnl)}
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-gray-400 text-sm">Return:</span>
                  <span className={`font-medium ${data.pnlPercent >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                    {formatPercent(data.pnlPercent)}
                  </span>
                </div>
              </>
            )}
            <div className="flex justify-between items-center pt-1.5 border-t border-gray-700 mt-1.5">
              <span className="text-gray-400 text-sm">Weight:</span>
              <span className="text-gray-300 text-sm">{percent}% of Portfolio</span>
            </div>
          </div>
        </div>
      );
    }
    return null;
  };

  if (dataLoadError) {
    return (
      <div className="min-h-screen bg-[#0B1120] text-slate-300 font-sans flex items-center justify-center">
        <div className="bg-[#111827] border border-red-900/60 rounded-xl p-8 max-w-lg w-full text-center shadow-2xl">
          <h1 className="text-xl font-bold text-red-400 mb-3">Unable to load local wealth data</h1>
          <p className="text-gray-400 mb-6">{dataLoadError}</p>
          <button onClick={() => window.location.reload()} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg">
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!isDataLoaded) {
    return (
      <div className="min-h-screen bg-[#0B1120] text-slate-300 font-sans flex items-center justify-center">
        <RefreshCw className="w-8 h-8 animate-spin text-blue-500" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0B1120] text-slate-300 font-sans p-4 md:p-6 lg:p-8">
      {/* Header */}
      <header className="flex flex-col md:flex-row md:items-center justify-between mb-8 pb-4 border-b border-gray-800 gap-4">
        <div className="flex items-center space-x-3">
          <div className="p-2 bg-blue-500/10 rounded-lg">
            <LayoutDashboard className="w-6 h-6 text-blue-500" />
          </div>
          <h1 className="text-2xl font-bold text-gray-100 tracking-tight">Personal Wealth Dashboard</h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {dataSaveError && (
            <span className="text-xs text-red-400" title={dataSaveError}>Local save failed</span>
          )}
          <button
            onClick={refreshIbkrPortfolio}
            disabled={ibkrLoading}
            className="text-sm text-cyan-400 hover:text-cyan-300 flex items-center px-3 py-1.5 border border-cyan-900/50 hover:bg-cyan-950/40 rounded-lg transition-colors disabled:opacity-50"
            title="Read portfolio from the local IB Gateway (read-only)"
          >
            <Briefcase className="w-4 h-4 mr-2" />
            {ibkrLoading ? 'Reading IBKR...' : 'IBKR Portfolio'}
          </button>
          <button 
            onClick={() => {
              setMatrixportOrdersModalOpen(true);
              fetchMatrixportOrders();
            }}
            className="text-sm text-yellow-400 hover:text-yellow-300 flex items-center px-3 py-1.5 border border-yellow-900/50 hover:bg-yellow-950/40 rounded-lg transition-colors"
            title="Sync trade orders directly from BIT / Matrixport"
          >
            <RefreshCw className="w-4 h-4 mr-2" />
            Sync BIT Orders
          </button>
          <button 
            onClick={() => setNewAssetModal(true)}
            className="text-sm text-green-400 hover:text-green-300 flex items-center px-3 py-1.5 border border-green-900/50 hover:bg-green-900/20 rounded-lg transition-colors"
          >
            <Plus className="w-4 h-4 mr-2" />
            Add New Asset
          </button>
          <button 
            onClick={() => setIsHistoryModalOpen(true)}
            className="text-sm text-blue-400 hover:text-blue-300 flex items-center px-3 py-1.5 border border-blue-900/50 hover:bg-blue-900/20 rounded-lg transition-colors"
          >
            <History className="w-4 h-4 mr-2" />
            Transaction History
          </button>
          <div className="text-sm text-gray-500 flex items-center">
            {isLoading ? (
              <span className="flex items-center"><RefreshCw className="w-4 h-4 mr-2 animate-spin" /> Updating prices...</span>
            ) : (
              <span>Last updated: {lastUpdated ? lastUpdated.toLocaleTimeString() : 'Never'}</span>
            )}
          </div>
          <button 
            onClick={() => fetchPrices(true)}
            disabled={isLoading}
            className="p-2 text-gray-400 hover:text-gray-200 hover:bg-gray-800 rounded-lg transition-colors disabled:opacity-50"
            title="Refresh Prices"
          >
            <RefreshCw className={`w-5 h-5 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
          <button 
            onClick={() => setClearDataModal(true)}
            className="p-2 text-red-400 hover:text-red-300 hover:bg-gray-800 rounded-lg transition-colors"
            title="Clear All Data"
          >
            <Trash2 className="w-5 h-5" />
          </button>
          <button className="p-2 text-gray-400 hover:text-gray-200 hover:bg-gray-800 rounded-lg transition-colors">
            <Settings className="w-5 h-5" />
          </button>
        </div>
      </header>

      {ibkrConnectionStatus?.alert && (
        <div
          role="alert"
          className="mb-6 flex flex-col gap-4 rounded-xl border border-red-800/70 bg-red-950/40 p-4 shadow-lg shadow-red-950/20 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 items-start gap-3">
            <div className="mt-0.5 rounded-lg bg-red-500/10 p-2 text-red-400">
              <WifiOff className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="font-semibold text-red-300">
                {ibkrConnectionStatus.state === 'monitor-stale' || ibkrConnectionStatus.state === 'monitor-error'
                  ? 'IB Gateway 后台监听器异常'
                  : 'IB Gateway 已断开'}
              </div>
              <p className="mt-1 text-sm leading-relaxed text-red-100/80">
                {ibkrConnectionStatus.error || '最近一次 IBKR 同步无法连接 Gateway API。'}
                {' '}当前持仓和现金会继续显示最后一次成功同步的数据，不会被清空。
              </p>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-red-200/60">
                {ibkrConnectionStatus.disconnectedAt && (
                  <span>首次断线：{new Date(ibkrConnectionStatus.disconnectedAt).toLocaleString()}</span>
                )}
                {ibkrConnectionStatus.lastConnectedAt && (
                  <span>最后在线：{new Date(ibkrConnectionStatus.lastConnectedAt).toLocaleString()}</span>
                )}
                {ibkrConnectionStatus.checkedAt && (
                  <span>最近检测：{new Date(ibkrConnectionStatus.checkedAt).toLocaleString()}</span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadIbkrConnectionStatus()}
            className="flex shrink-0 items-center justify-center rounded-lg border border-red-700/70 bg-red-900/30 px-3 py-2 text-sm font-medium text-red-200 transition-colors hover:bg-red-900/50"
          >
            <RefreshCw className="mr-2 h-4 w-4" />
            刷新状态
          </button>
        </div>
      )}

      {fetchError && (
        <div className="mb-6 p-4 bg-yellow-500/10 border border-yellow-500/20 rounded-xl flex items-center justify-between text-yellow-500 text-sm shadow-lg max-w-7xl mx-auto backdrop-blur-sm animate-pulse-subtle">
          <div className="flex items-center space-x-3">
            <span className="text-base">⚠️</span>
            <span>{fetchError}</span>
          </div>
          <button 
            onClick={() => setFetchError(null)} 
            className="text-yellow-500/50 hover:text-yellow-500 transition-colors text-xs ml-4 px-2 py-1 rounded bg-yellow-500/10 hover:bg-yellow-500/20 font-medium"
          >
            我知道了 (Dismiss)
          </button>
        </div>
      )}

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 md:gap-6 mb-8">
        <div className="bg-[#111827] border border-gray-800 rounded-xl p-5 flex flex-col justify-between shadow-sm">
          <div className="flex justify-between items-start mb-4">
            <h3 className="text-gray-400 text-sm font-medium">Total Assets (CNY)</h3>
            <div className="p-2 bg-blue-500/10 rounded-lg">
              <Wallet className="w-5 h-5 text-blue-500" />
            </div>
          </div>
          <div>
            <div className="text-3xl font-bold text-gray-100">{formatCurrency(processedData.totalValueWithCash)}</div>
          </div>
        </div>

        <div className="bg-[#111827] border border-gray-800 rounded-xl p-5 flex flex-col justify-between shadow-sm">
          <div className="flex justify-between items-start mb-4">
            <h3 className="text-gray-400 text-sm font-medium">Total Cost (CNY)</h3>
            <div className="p-2 bg-gray-800 rounded-lg">
              <Briefcase className="w-5 h-5 text-gray-400" />
            </div>
          </div>
          <div>
            <div className="text-3xl font-bold text-gray-100">{formatCurrency(processedData.totalCost)}</div>
          </div>
        </div>

        <div className="bg-[#111827] border border-gray-800 rounded-xl p-5 flex flex-col justify-between shadow-sm">
          <div className="flex justify-between items-start mb-4">
            <h3 className="text-gray-400 text-sm font-medium">Total PnL (CNY)</h3>
            <div className="p-2 bg-gray-800 rounded-lg">
              <DollarSign className={`w-5 h-5 ${processedData.totalPnl >= 0 ? 'text-green-500' : 'text-red-500'}`} />
            </div>
          </div>
          <div>
            <div className={`text-3xl font-bold ${processedData.totalPnl >= 0 ? 'text-green-500' : 'text-red-500'}`}>
              {processedData.totalPnl > 0 ? '+' : ''}{formatCurrency(processedData.totalPnl)}
            </div>
          </div>
        </div>

        <div className="bg-[#111827] border border-gray-800 rounded-xl p-5 flex flex-col justify-between shadow-sm">
          <div className="flex justify-between items-start mb-4">
            <h3 className="text-gray-400 text-sm font-medium">Total Return</h3>
            <div className="p-2 bg-gray-800 rounded-lg">
              <Activity className={`w-5 h-5 ${processedData.totalPnlPercent >= 0 ? 'text-green-500' : 'text-red-500'}`} />
            </div>
          </div>
          <div>
            <div className={`text-3xl font-bold flex items-center ${processedData.totalPnlPercent >= 0 ? 'text-green-500' : 'text-red-500'}`}>
              {processedData.totalPnlPercent >= 0 ? <TrendingUp className="w-6 h-6 mr-2" /> : <TrendingDown className="w-6 h-6 mr-2" />}
              {formatPercent(processedData.totalPnlPercent)}
            </div>
          </div>
        </div>

        <div className="bg-[#111827] border border-gray-800 rounded-xl p-5 flex flex-col justify-between shadow-sm">
          <div className="flex justify-between items-start mb-4">
            <h3 className="text-gray-400 text-sm font-medium">Daily PnL (CNY)</h3>
            <div className="p-2 bg-gray-800 rounded-lg">
              <DollarSign className={`w-5 h-5 ${processedData.totalDailyPnL >= 0 ? 'text-green-500' : 'text-red-500'}`} />
            </div>
          </div>
          <div>
            <div className={`text-3xl font-bold ${processedData.totalDailyPnL >= 0 ? 'text-green-500' : 'text-red-500'}`}>
              {processedData.totalDailyPnL > 0 ? '+' : ''}{formatCurrency(processedData.totalDailyPnL)}
            </div>
          </div>
        </div>

        <div className="bg-[#111827] border border-gray-800 rounded-xl p-5 flex flex-col justify-between shadow-sm">
          <div className="flex justify-between items-start mb-4">
            <h3 className="text-gray-400 text-sm font-medium">Daily Return</h3>
            <div className="p-2 bg-gray-800 rounded-lg">
              <Activity className={`w-5 h-5 ${processedData.totalDailyReturnPercent >= 0 ? 'text-green-500' : 'text-red-500'}`} />
            </div>
          </div>
          <div>
            <div className={`text-3xl font-bold flex items-center ${processedData.totalDailyReturnPercent >= 0 ? 'text-green-500' : 'text-red-500'}`}>
              {processedData.totalDailyReturnPercent >= 0 ? <TrendingUp className="w-6 h-6 mr-2" /> : <TrendingDown className="w-6 h-6 mr-2" />}
              {formatPercent(processedData.totalDailyReturnPercent)}
            </div>
          </div>
        </div>

        <div className="bg-[#111827] border border-gray-800 rounded-xl p-5 flex flex-col justify-between shadow-sm group relative">
          <div className="flex justify-between items-start mb-3">
            <h3 className="text-gray-400 text-sm font-medium">Available Cash (CNY)</h3>
            <div className="p-2 bg-gray-800 rounded-lg hidden sm:block">
              <Wallet className="w-5 h-5 text-gray-400" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4 flex-1 items-stretch">
            <div className="min-w-0 flex items-end">
              <div className="text-3xl font-bold text-gray-100 break-words">
                {formatCurrency(processedData.totalAvailableCashCNY)}
              </div>
            </div>
            <div className="border-l border-gray-800 pl-4 space-y-3 text-xs min-w-0 flex flex-col justify-center">
              <div className="flex items-center justify-between gap-2">
                <span className="text-gray-400">IBKR</span>
                <span className="font-mono text-cyan-300 text-right">
                  {ibkrSnapshot?.accountSummary ? formatCurrency(processedData.ibkrAvailableCashCNY) : '读取中…'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-gray-400">BIT</span>
                <span className="font-mono text-cyan-300 text-right">
                  {matrixportCashSnapshot ? formatCurrency(processedData.matrixportAvailableCashCNY) : '读取中…'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  <span className="text-gray-400">银行</span>
                  <button onClick={() => openCashModal('deposit')} className="p-1 bg-green-500/10 text-green-500 rounded hover:bg-green-500/20 transition-colors" title="增加银行现金">
                    <Plus className="w-3 h-3" />
                  </button>
                  <button onClick={() => openCashModal('withdraw')} className="p-1 bg-red-500/10 text-red-500 rounded hover:bg-red-500/20 transition-colors" title="减少银行现金">
                    <Minus className="w-3 h-3" />
                  </button>
                </div>
                <span className="font-mono text-cyan-300 text-right">
                  {formatCurrency(processedData.bankCashCNY)}
                </span>
              </div>
            </div>
          </div>
          {matrixportCashError && <div className="text-[11px] text-amber-400/80 mt-2">BIT: {matrixportCashError}</div>}
        </div>

        <div className="bg-[#111827] border border-gray-800 rounded-xl p-5 flex flex-col justify-between shadow-sm group">
          <div className="flex justify-between items-start mb-4">
            <div className="flex items-center">
              <h3 className="text-gray-400 text-sm font-medium">Realized PnL</h3>
              <div className="flex space-x-1 ml-3 opacity-100 md:opacity-0 group-hover:opacity-100 transition-opacity">
                <button onClick={() => setPnlModal({isOpen: true, assetId: 'global', type: 'add'})} className="p-1 bg-green-500/10 text-green-500 rounded hover:bg-green-500/20 transition-colors" title="Add Realized PnL">
                  <Plus className="w-3.5 h-3.5" />
                </button>
                <button onClick={() => setPnlModal({isOpen: true, assetId: 'global', type: 'subtract'})} className="p-1 bg-red-500/10 text-red-500 rounded hover:bg-red-500/20 transition-colors" title="Subtract Realized PnL">
                  <Minus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div className="p-2 bg-gray-800 rounded-lg hidden sm:block">
              <DollarSign className={`w-5 h-5 ${processedData.totalRealizedPnL >= 0 ? 'text-green-500' : 'text-red-500'}`} />
            </div>
          </div>
          <div>
            <div className={`text-3xl font-bold ${processedData.totalRealizedPnL >= 0 ? 'text-green-500' : 'text-red-500'}`}>
              {processedData.totalRealizedPnL > 0 ? '+' : ''}{formatCurrency(processedData.totalRealizedPnL)}
            </div>
          </div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 md:gap-6 mb-8">
        {/* PnL by Asset Bar Chart */}
        <div className="bg-[#111827] border border-gray-800 rounded-xl p-6 shadow-sm">
          <div className="relative mb-6 min-h-8">
            <h3 className="text-lg font-semibold text-gray-200 sm:pr-[300px]">
              {pnlChartType === 'daily' && 'PnL by Asset (Daily P&L)'}
              {pnlChartType === 'total' && 'PnL by Asset (Total P&L)'}
              {pnlChartType === 'history' && 'Daily P&L History'}
              {pnlChartType === 'balance' && 'Total Assets History (Balance)'}
              {pnlChartType === 'skhyPremium' && 'SK hynix ADR Premium History'}
            </h3>
            <div className="mt-3 flex w-fit max-w-full bg-gray-800 rounded-lg p-1 overflow-x-auto sm:absolute sm:right-0 sm:top-0 sm:mt-0">
              <button
                onClick={() => setPnlChartType('daily')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${pnlChartType === 'daily' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:text-gray-200'}`}
              >
                Daily
              </button>
              <button
                onClick={() => setPnlChartType('total')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${pnlChartType === 'total' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:text-gray-200'}`}
              >
                Total
              </button>
              <button
                onClick={() => setPnlChartType('history')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${pnlChartType === 'history' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:text-gray-200'}`}
              >
                History
              </button>
              <button
                onClick={() => setPnlChartType('balance')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${pnlChartType === 'balance' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:text-gray-200'}`}
              >
                Balance
              </button>
              <button
                onClick={() => setPnlChartType('skhyPremium')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${pnlChartType === 'skhyPremium' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:text-gray-200'}`}
              >
                SKHY
              </button>
            </div>
          </div>

          {(pnlChartType === 'history' || pnlChartType === 'balance') && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-2 mb-4 bg-gray-900/50 border border-gray-800 rounded-lg text-xs">
              <span className="text-gray-400">
                最新交易日: <strong className="text-gray-200 font-mono">{getTargetTradingDate()}</strong>
              </span>
              <div className="flex items-center space-x-2">
                {dailyPnLHistory.some(r => r.date === getTargetTradingDate() && !r.isDeleted) ? (
                  <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-green-500/10 text-green-400">
                    ✓ 已自动保存
                  </span>
                ) : (
                  <button
                    onClick={async () => {
                      try {
                        const targetDate = getTargetTradingDate();
                        const record = calculateDailyPnLForDate(targetDate);

                        setDailyPnLHistory(prev => {
                          const index = prev.findIndex(r => r.date === targetDate);
                          let updated = [...prev];
                          if (index >= 0) {
                            updated[index] = { ...record, isDeleted: false };
                          } else {
                            updated.push({ ...record, isDeleted: false });
                          }
                          updated.sort((a,b) => a.date.localeCompare(b.date));
                          return updated;
                        });
                      } catch (e) {
                        console.error('Failed to save daily history record', e);
                      }
                    }}
                    className="px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded text-[11px] font-medium transition-colors"
                  >
                    立即保存
                  </button>
                )}
                <button
                  onClick={() => setIsDailyPnLHistoryModalOpen(true)}
                  className="px-2 py-1 bg-gray-850 hover:bg-gray-800 text-gray-300 rounded text-[11px] font-medium transition-colors flex items-center space-x-1 border border-gray-700/85"
                >
                  <span>管理记录 ({dailyPnLHistory.filter(r => !r.isDeleted).length})</span>
                </button>
              </div>
            </div>
          )}

          {pnlChartType === 'skhyPremium' && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-2 mb-4 bg-gray-900/50 border border-gray-800 rounded-lg text-[11px]">
              <div className="text-gray-400">
                <span className="text-gray-300 font-medium">10 ADR = 1 股韩股</span>
                <span className="mx-2 text-gray-600">·</span>
                溢价 = SKHY ÷ 韩股折算美元价值 − 1
              </div>
              <div className="flex items-center gap-2">
                {skhyPremiumHistory?.points?.length ? (
                  <span className="text-gray-400">
                    最新 <strong className={`font-mono ${skhyPremiumHistory.points.at(-1)!.premiumPercent >= 0 ? 'text-amber-400' : 'text-cyan-400'}`}>
                      {formatPercent(skhyPremiumHistory.points.at(-1)!.premiumPercent)}
                    </strong>
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={() => void loadSkhyPremiumHistory(true)}
                  disabled={skhyPremiumLoading}
                  className="px-2 py-0.5 rounded border border-gray-700 text-gray-300 hover:border-gray-600 hover:text-gray-100 disabled:opacity-50 transition-colors"
                >
                  {skhyPremiumLoading ? '更新中…' : '刷新'}
                </button>
              </div>
            </div>
          )}

          {(pnlChartType === 'history' || pnlChartType === 'balance' || pnlChartType === 'skhyPremium') && (
            <div className="flex items-center justify-between gap-3 mb-3 text-[11px] text-gray-400">
              <span>鼠标滚轮缩放 · 按住图表左右拖动浏览</span>
              <div className="flex items-center gap-2 whitespace-nowrap">
                <span data-testid="history-chart-zoom">缩放 {Math.round((historyPointWidth / 28) * 100)}%</span>
                <button
                  type="button"
                  onClick={() => {
                    historyPointWidthRef.current = 28;
                    setHistoryPointWidth(28);
                  }}
                  className="px-2 py-0.5 rounded border border-gray-700 hover:border-gray-600 hover:text-gray-200 transition-colors"
                >
                  重置
                </button>
              </div>
            </div>
          )}

          <div className="h-[300px]">
            {pnlChartType === 'skhyPremium' ? (
              skhyPremiumHistory?.points?.length ? (
                <div
                  ref={historyChartViewportRef}
                  data-testid="history-chart-viewport"
                  data-chart-type="skhy-premium"
                  onPointerDown={handleHistoryChartPointerDown}
                  onPointerMove={handleHistoryChartPointerMove}
                  onPointerUp={stopHistoryChartDrag}
                  onPointerCancel={stopHistoryChartDrag}
                  className={`h-full overflow-x-auto overflow-y-hidden select-none ${isHistoryChartDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
                  style={{ touchAction: 'pan-y', overscrollBehaviorX: 'contain' }}
                >
                  <div
                    className="h-full"
                    data-testid="history-chart-content"
                    data-point-width={historyPointWidth}
                    style={{ width: `max(100%, ${Math.max(560, skhyPremiumHistory.points.length * historyPointWidth)}px)` }}
                  >
                    <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 560, height: 300 }}>
                      <AreaChart data={skhyPremiumHistory.points} margin={{ top: 10, right: 12, left: 0, bottom: 20 }}>
                        <defs>
                          <linearGradient id="skhyPremiumGradient" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.32}/>
                            <stop offset="95%" stopColor="#f59e0b" stopOpacity={0.02}/>
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
                        <XAxis
                          dataKey="date"
                          stroke="#9CA3AF"
                          tick={{ fill: '#9CA3AF', fontSize: 11 }}
                        />
                        <YAxis
                          stroke="#9CA3AF"
                          tick={{ fill: '#9CA3AF', fontSize: 11 }}
                          tickFormatter={(value) => `${Number(value) > 0 ? '+' : ''}${Number(value).toFixed(0)}%`}
                          domain={['auto', 'auto']}
                        />
                        <Tooltip
                          cursor={{ stroke: '#f59e0b', strokeWidth: 1 }}
                          content={({ active, payload }) => {
                            if (!active || !payload?.length) return null;
                            const data = payload[0].payload as SkhyPremiumPoint;
                            return (
                              <div className="bg-[#1f2937] border border-gray-700 p-3 rounded-lg shadow-xl text-xs text-gray-200 min-w-[215px]">
                                <p className="font-bold text-gray-100 font-mono mb-2">{data.date}</p>
                                <p className="flex justify-between gap-4">
                                  <span className="text-gray-400">ADR 溢价率</span>
                                  <span className={`font-mono font-bold ${data.premiumPercent >= 0 ? 'text-amber-400' : 'text-cyan-400'}`}>
                                    {formatPercent(data.premiumPercent)}
                                  </span>
                                </p>
                                <p className="flex justify-between gap-4 mt-1">
                                  <span className="text-gray-400">SKHY 收盘</span>
                                  <span className="font-mono">${data.adrCloseUsd.toFixed(2)}</span>
                                </p>
                                <p className="flex justify-between gap-4 mt-1">
                                  <span className="text-gray-400">韩股收盘</span>
                                  <span className="font-mono">₩{Math.round(data.koreanCloseKrw).toLocaleString('zh-CN')}</span>
                                </p>
                                <p className="flex justify-between gap-4 mt-1">
                                  <span className="text-gray-400">理论 ADR 价值</span>
                                  <span className="font-mono">${data.theoreticalAdrUsd.toFixed(2)}</span>
                                </p>
                                <p className="flex justify-between gap-4 mt-1">
                                  <span className="text-gray-400">USD/KRW</span>
                                  <span className="font-mono">{data.usdKrw.toFixed(2)}</span>
                                </p>
                              </div>
                            );
                          }}
                        />
                        <ReferenceLine y={0} stroke="#6b7280" strokeDasharray="4 4" />
                        <Area
                          type="monotone"
                          dataKey="premiumPercent"
                          name="ADR Premium"
                          stroke="#f59e0b"
                          strokeWidth={2.25}
                          fill="url(#skhyPremiumGradient)"
                          fillOpacity={1}
                          dot={false}
                          activeDot={{ r: 4, fill: '#fbbf24', stroke: '#111827', strokeWidth: 2 }}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              ) : (
                <div className="h-full flex flex-col items-center justify-center border border-dashed border-gray-800 rounded-xl bg-gray-900/10 p-6 text-center text-gray-400">
                  <Activity className={`w-8 h-8 text-amber-500/70 mb-2 ${skhyPremiumLoading ? 'animate-pulse' : ''}`} />
                  <p className="text-xs font-medium">{skhyPremiumLoading ? '正在计算 SKHY 历史溢价…' : '暂无 SKHY 溢价数据'}</p>
                  <p className={`text-[10px] mt-1 max-w-sm ${skhyPremiumError ? 'text-red-400' : 'text-gray-500'}`}>
                    {skhyPremiumError || '数据会按需加载，后台缓存 30 分钟，不影响页面首次打开速度。'}
                  </p>
                </div>
              )
            ) : pnlChartType === 'balance' ? (
              dailyPnLHistory.filter(r => !r.isDeleted).length > 0 ? (
                <div
                  ref={historyChartViewportRef}
                  data-testid="history-chart-viewport"
                  data-chart-type="balance"
                  onPointerDown={handleHistoryChartPointerDown}
                  onPointerMove={handleHistoryChartPointerMove}
                  onPointerUp={stopHistoryChartDrag}
                  onPointerCancel={stopHistoryChartDrag}
                  className={`h-full overflow-x-auto overflow-y-hidden select-none ${isHistoryChartDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
                  style={{ touchAction: 'pan-y', overscrollBehaviorX: 'contain' }}
                >
                  <div
                    className="h-full"
                    data-testid="history-chart-content"
                    data-point-width={historyPointWidth}
                    style={{ width: `max(100%, ${Math.max(560, activeBalanceHistory.length * historyPointWidth)}px)` }}
                  >
                    <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 560, height: 300 }}>
                      <AreaChart data={activeBalanceHistory} margin={{ top: 10, right: 10, left: 0, bottom: 20 }}>
                    <defs>
                      <linearGradient id="balanceGradient" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.3}/>
                        <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.01}/>
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
                    <XAxis 
                      dataKey="date" 
                      stroke="#9CA3AF" 
                      tick={{fill: '#9CA3AF', fontSize: 11}} 
                    />
                    <YAxis 
                      stroke="#9CA3AF" 
                      tick={{fill: '#9CA3AF', fontSize: 11}}
                      tickFormatter={(val) => `¥${(val/1000).toFixed(0)}k`}
                      domain={['auto', 'auto']}
                    />
                    <Tooltip 
                      cursor={{stroke: '#3b82f6', strokeWidth: 1}}
                      content={({ active, payload }) => {
                        if (active && payload && payload.length) {
                          const data = payload[0].payload;
                          return (
                            <div className="bg-[#1f2937] border border-gray-700 p-3 rounded-lg shadow-xl text-xs text-gray-200">
                              <p className="font-bold text-gray-100 font-mono mb-1">{data.date}</p>
                              <p className="text-gray-300">
                                总资产余额: <span className="font-mono font-bold text-blue-400">
                                  {formatCurrency(data.portfolioValue)}
                                </span>
                              </p>
                              <p className="text-[10px] mt-1 font-mono text-gray-400">
                                当日盈亏: <span className={`font-semibold ${data.dailyPnLCNY >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                                  {data.dailyPnLCNY >= 0 ? '+' : ''}{formatCurrency(data.dailyPnLCNY)}
                                </span>
                              </p>
                            </div>
                          );
                        }
                        return null;
                      }}
                    />
                    <Area 
                      type="monotone" 
                      dataKey="portfolioValue" 
                      stroke="#3b82f6" 
                      strokeWidth={2}
                      fillOpacity={1} 
                      fill="url(#balanceGradient)" 
                    />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              ) : (
                <div className="h-full flex flex-col items-center justify-center border border-dashed border-gray-800 rounded-xl bg-gray-900/10 p-6 text-center text-gray-400">
                  <Activity className="w-8 h-8 text-gray-600 mb-2 animate-pulse" />
                  <p className="text-xs font-medium">暂无历史总资产数据记录</p>
                  <p className="text-[10px] text-gray-500 mt-1 max-w-sm">数据将在美股收盘后自动同步，您也可以通过右上角 [立即保存] 手动备份。</p>
                </div>
              )
            ) : pnlChartType === 'history' ? (
              dailyPnLHistory.filter(r => !r.isDeleted).length > 0 ? (
                <div
                  ref={historyChartViewportRef}
                  data-testid="history-chart-viewport"
                  data-chart-type="history"
                  onPointerDown={handleHistoryChartPointerDown}
                  onPointerMove={handleHistoryChartPointerMove}
                  onPointerUp={stopHistoryChartDrag}
                  onPointerCancel={stopHistoryChartDrag}
                  className={`h-full overflow-x-auto overflow-y-hidden select-none ${isHistoryChartDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
                  style={{ touchAction: 'pan-y', overscrollBehaviorX: 'contain' }}
                >
                  <div
                    className="h-full"
                    data-testid="history-chart-content"
                    data-point-width={historyPointWidth}
                    style={{ width: `max(100%, ${Math.max(560, paddedDailyPnLHistory.length * historyPointWidth)}px)` }}
                  >
                    <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 560, height: 300 }}>
                      <BarChart data={paddedDailyPnLHistory} margin={{ top: 10, right: 10, left: 0, bottom: 20 }} barCategoryGap="18%">
                    <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
                    <XAxis 
                      dataKey="date" 
                      stroke="#9CA3AF" 
                      tick={{fill: '#9CA3AF', fontSize: 11}} 
                      tickFormatter={(val) => val.startsWith('PADDING_') ? '' : val}
                    />
                    <YAxis 
                      stroke="#9CA3AF" 
                      tick={{fill: '#9CA3AF', fontSize: 11}}
                      tickFormatter={(val) => `¥${(val/1000).toFixed(1)}k`}
                    />
                    <Tooltip 
                      cursor={{fill: '#1F2937'}}
                      content={({ active, payload }) => {
                        if (active && payload && payload.length) {
                          const data = payload[0].payload;
                          if (data.isEmpty) return null;
                          return (
                            <div className="bg-[#1f2937] border border-gray-700 p-3 rounded-lg shadow-xl text-xs text-gray-200">
                              <p className="font-bold text-gray-100 font-mono mb-1">{data.date}</p>
                              <p className="text-gray-300">
                                每日盈亏: <span className={`font-mono font-bold ${data.dailyPnLCNY >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                                  {data.dailyPnLCNY >= 0 ? '+' : ''}{formatCurrency(data.dailyPnLCNY)}
                                </span>
                              </p>
                              <p className="text-[10px] mt-1 font-mono text-gray-400">
                                收益率: {data.dailyReturnPercent >= 0 ? '+' : ''}{data.dailyReturnPercent.toFixed(2)}% | 账户总值: {formatCurrency(data.portfolioValue)}
                              </p>
                            </div>
                          );
                        }
                        return null;
                      }}
                    />
                    <ReferenceLine y={0} stroke="#4B5563" />
                    <Bar dataKey="dailyPnLCNY">
                      {paddedDailyPnLHistory.map((entry, index) => (
                        <Cell 
                          key={`hist-${index}`} 
                          fill={entry.isEmpty ? 'transparent' : entry.dailyPnLCNY >= 0 ? '#22c55e' : '#ef4444'} 
                        />
                      ))}
                    </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              ) : (
                <div className="h-full flex flex-col items-center justify-center border border-dashed border-gray-800 rounded-xl bg-gray-900/10 p-6 text-center text-gray-400">
                  <Activity className="w-8 h-8 text-gray-600 mb-2 animate-pulse" />
                  <p className="text-xs font-medium">暂无历史 Daily P&L 数据记录</p>
                  <p className="text-[10px] text-gray-500 mt-1 max-w-sm">数据将在美股收盘后自动同步，您也可以通过右上角 [立即保存] 手动备份。</p>
                </div>
              )
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={processedData.activeAssets} margin={{ top: 10, right: 10, left: 0, bottom: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
                  <XAxis 
                    dataKey="name" 
                    stroke="#9CA3AF" 
                    tick={{fill: '#9CA3AF', fontSize: 12}} 
                    angle={-45} 
                    textAnchor="end"
                    height={60}
                  />
                  <YAxis 
                    stroke="#9CA3AF" 
                    tick={{fill: '#9CA3AF', fontSize: 12}} 
                    tickFormatter={(val) => `¥${(val/1000).toFixed(0)}k`} 
                  />
                  <Tooltip 
                    cursor={{fill: '#1F2937'}}
                    contentStyle={{ backgroundColor: '#1F2937', borderColor: '#374151', borderRadius: '0.5rem' }}
                    itemStyle={{ color: '#E5E7EB' }}
                    labelStyle={{ color: '#F9FAFB', fontWeight: 'bold', paddingBottom: '4px' }}
                    formatter={(value: number) => [formatCurrency(value), pnlChartType === 'daily' ? 'Daily PnL' : 'Total PnL']}
                  />
                  <ReferenceLine y={0} stroke="#4B5563" />
                  <Bar dataKey={pnlChartType === 'daily' ? 'dailyPnLCNY' : 'pnlCNY'} radius={[4, 4, 0, 0]}>
                    {processedData.activeAssets.map((entry, index) => {
                      const pnlValue = pnlChartType === 'daily' ? entry.dailyPnLCNY : entry.pnlCNY;
                      return <Cell key={`cell-${index}`} fill={pnlValue >= 0 ? '#22c55e' : '#ef4444'} />;
                    })}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Asset Allocation Donut Chart */}
        <div className="bg-[#111827] border border-gray-800 rounded-xl p-6 shadow-sm">
          <div className="flex justify-between items-center mb-6">
            <h3 className="text-lg font-semibold text-gray-200">Asset Allocation</h3>
            <div className="flex bg-gray-800 rounded-lg p-1">
              <button
                onClick={() => setAllocationView('sector')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                  allocationView === 'sector' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:text-gray-200'
                }`}
              >
                Sector
              </button>
              <button
                onClick={() => setAllocationView('currency')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                  allocationView === 'currency' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:text-gray-200'
                }`}
              >
                Currency
              </button>
            </div>
          </div>
          <div className="h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={allocationView === 'sector' ? processedData.sectorAllocation : processedData.currencyAllocation}
                  cx="50%"
                  cy="50%"
                  innerRadius={80}
                  outerRadius={110}
                  paddingAngle={5}
                  dataKey="value"
                  stroke="none"
                  onClick={(entry) => {
                    if (allocationView === 'sector') {
                      setSelectedSector(entry.name);
                    }
                  }}
                  label={({ cx, cy, midAngle, outerRadius, percent }) => {
                    const RADIAN = Math.PI / 180;
                    const radius = outerRadius + 15;
                    const x = cx + radius * Math.cos(-midAngle * RADIAN);
                    const y = cy + radius * Math.sin(-midAngle * RADIAN);
                    
                    if (percent < 0.02) return null;

                    return (
                      <text 
                        x={x} 
                        y={y} 
                        fill="#9CA3AF" 
                        textAnchor={x > cx ? 'start' : 'end'} 
                        dominantBaseline="central" 
                        className="text-xs pointer-events-none"
                      >
                        {`${(percent * 100).toFixed(1)}%`}
                      </text>
                    );
                  }}
                >
                  {(allocationView === 'sector' ? processedData.sectorAllocation : processedData.currencyAllocation).map((entry, index) => (
                    <Cell 
                      key={`cell-${index}`} 
                      fill={COLORS[index % COLORS.length]} 
                      className={allocationView === 'sector' ? "cursor-pointer hover:opacity-80 transition-opacity" : "hover:opacity-80 transition-opacity"}
                    />
                  ))}
                </Pie>
                <Tooltip content={renderCustomTooltip} />
                <Legend 
                  verticalAlign="bottom" 
                  height={36} 
                  iconType="circle" 
                  wrapperStyle={{ fontSize: '12px', color: '#9CA3AF', paddingTop: '20px' }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>



      {/* Detailed Holdings Table */}
      <div className="bg-[#111827] border border-gray-800 rounded-xl shadow-sm overflow-hidden">
        <div className="p-6 border-b border-gray-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h3 className="text-lg font-semibold text-gray-200">Detailed Holdings</h3>
            <p className="text-sm text-gray-500 mt-1">
              Manual holdings and IBKR positions are merged by ticker. IBKR rows are read-only and refresh every 30 minutes.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {sectors.map(sector => (
              <button
                key={sector}
                onClick={() => setSelectedSector(sector)}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                  selectedSector === sector 
                    ? 'bg-blue-600 text-white' 
                    : 'bg-gray-800 text-gray-400 hover:bg-gray-700 hover:text-gray-200'
                }`}
              >
                {sector}
              </button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto -mx-4 md:mx-0">
          <div className="inline-block min-w-full align-middle">
            <table className="min-w-full text-sm text-left text-gray-400">
              <thead className="text-xs text-gray-500 uppercase bg-[#1F2937] border-b border-gray-800">
                <tr>
                  <th className="px-2 md:px-3 py-4 cursor-pointer hover:text-gray-300 transition-colors whitespace-nowrap" onClick={() => handleSort('name')}>
                    <div className="flex items-center">Asset {renderSortIcon('name')}</div>
                  </th>
                  <th className="px-2 md:px-3 py-4 cursor-pointer hover:text-gray-300 transition-colors whitespace-nowrap" onClick={() => handleSort('sector')}>
                    <div className="flex items-center">Sector {renderSortIcon('sector')}</div>
                  </th>
                  <th className="px-2 md:px-3 py-4 text-right cursor-pointer hover:text-gray-300 transition-colors whitespace-nowrap" onClick={() => handleSort('quantity')}>
                    <div className="flex items-center justify-end">Qty {renderSortIcon('quantity')}</div>
                  </th>
                  <th className="px-2 md:px-3 py-4 text-right cursor-pointer hover:text-gray-300 transition-colors whitespace-nowrap" onClick={() => handleSort('costPrice')}>
                    <div className="flex items-center justify-end">Cost {renderSortIcon('costPrice')}</div>
                  </th>
                  <th className="px-2 md:px-3 py-4 text-right cursor-pointer hover:text-gray-300 transition-colors whitespace-nowrap" onClick={() => handleSort('currentPrice')}>
                    <div className="flex items-center justify-end">Price {renderSortIcon('currentPrice')}</div>
                  </th>
                  <th className="px-2 md:px-3 py-4 text-right cursor-pointer hover:text-gray-300 transition-colors whitespace-nowrap" onClick={() => handleSort('costValueCNY')}>
                    <div className="flex items-center justify-end">Cost (¥) {renderSortIcon('costValueCNY')}</div>
                  </th>
                  <th className="px-2 md:px-3 py-4 text-right cursor-pointer hover:text-gray-300 transition-colors whitespace-nowrap" onClick={() => handleSort('currentValueCNY')}>
                    <div className="flex items-center justify-end">Value (¥) {renderSortIcon('currentValueCNY')}</div>
                  </th>
                  <th className="px-2 md:px-3 py-4 text-right cursor-pointer hover:text-gray-300 transition-colors whitespace-nowrap" onClick={() => handleSort('dailyPnLCNY')}>
                    <div className="flex items-center justify-end">Day PnL (¥) {renderSortIcon('dailyPnLCNY')}</div>
                  </th>
                  <th className="px-2 md:px-3 py-4 text-right cursor-pointer hover:text-gray-300 transition-colors whitespace-nowrap" onClick={() => handleSort('dailyReturnPercent')}>
                    <div className="flex items-center justify-end">Day % {renderSortIcon('dailyReturnPercent')}</div>
                  </th>
                  <th className="px-2 md:px-3 py-4 text-right cursor-pointer hover:text-gray-300 transition-colors whitespace-nowrap" onClick={() => handleSort('unrealizedPnLCNY')}>
                    <div className="flex items-center justify-end">Unrlz PnL (¥) {renderSortIcon('unrealizedPnLCNY')}</div>
                  </th>
                  <th className="px-2 md:px-3 py-4 text-right cursor-pointer hover:text-gray-300 transition-colors whitespace-nowrap" onClick={() => handleSort('pnlPercent')}>
                    <div className="flex items-center justify-end">Unrlz % {renderSortIcon('pnlPercent')}</div>
                  </th>
                  <th className="px-2 md:px-3 py-4 text-right cursor-pointer hover:text-gray-300 transition-colors whitespace-nowrap" onClick={() => handleSort('realizedPnLCNY')}>
                    <div className="flex items-center justify-end pr-6">Rlz PnL (¥) {renderSortIcon('realizedPnLCNY')}</div>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedAssets
                  .filter(asset => selectedSector === 'All' || asset.sector === selectedSector)
                  .map((asset) => (
                  <tr key={asset.id} className="border-b border-gray-800 hover:bg-gray-800/50 transition-colors group">
                    <td className="px-2 md:px-3 py-4 font-medium text-gray-200 whitespace-nowrap">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center space-x-3">
                          <div className="w-8 h-8 rounded-full bg-gray-800 flex items-center justify-center text-xs font-bold text-gray-400 border border-gray-700">
                            {asset.ticker.substring(0, 2)}
                          </div>
                          <div>
                            <div className="text-gray-200">{asset.name}</div>
                            <div className="flex items-center gap-1.5 text-xs text-gray-500">
                              <span>{asset.ticker} · {asset.platform}</span>
                              {asset.multiplier > 1 && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20 text-[9px] font-semibold">
                                  OPTION ×{asset.multiplier}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        {asset.isReadOnly ? (
                          <span className="ml-4 px-2 py-1 rounded-full text-[10px] font-semibold bg-cyan-950/60 text-cyan-300 border border-cyan-900/60">
                            IBKR AUTO
                          </span>
                        ) : (
                        <div className="flex space-x-1 ml-4 opacity-100 md:opacity-0 group-hover:opacity-100 transition-opacity">
                          <button onClick={() => openTradeModal('buy', asset.id)} className="p-2 md:p-1 bg-green-500/10 text-green-500 rounded hover:bg-green-500/20 transition-colors" title="Buy">
                            <Plus className="w-4 h-4" />
                          </button>
                          <button onClick={() => openTradeModal('sell', asset.id)} className="p-2 md:p-1 bg-red-500/10 text-red-500 rounded hover:bg-red-500/20 transition-colors disabled:opacity-50 disabled:cursor-not-allowed" disabled={asset.quantity === 0} title="Sell">
                            <Minus className="w-4 h-4" />
                          </button>
                          {asset.quantity > 0 && (
                            <button 
                              onClick={() => {
                                setExModal({ isOpen: true, assetId: asset.id });
                                setExBonusBase('10');
                                setExBonusGiven('0');
                                setExDividendBase('10');
                                setExDividendAmount('0');
                              }} 
                              className="p-2 md:p-1 bg-purple-500/10 text-purple-400 rounded hover:bg-purple-500/20 transition-colors" 
                              title="除权除息"
                            >
                              <Percent className="w-4 h-4" />
                            </button>
                          )}
                          {asset.quantity === 0 && (
                            <button onClick={() => handleDeleteAsset(asset.id)} className="p-2 md:p-1 bg-gray-500/10 text-gray-400 rounded hover:bg-red-500/20 hover:text-red-500 transition-colors" title="Delete Asset">
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                        )}
                      </div>
                    </td>
                    <td className="px-2 md:px-3 py-4 whitespace-nowrap">
                      {asset.isReadOnly ? (
                        <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-gray-800 text-gray-300 border border-gray-700">
                          {asset.sector}
                        </span>
                      ) : (
                      <button 
                        onClick={() => {
                          setSectorModal({ isOpen: true, assetId: asset.id });
                          setNewSectorName(asset.sector);
                        }}
                        className="px-2.5 py-1 rounded-full text-xs font-medium bg-gray-800 text-gray-300 border border-gray-700 hover:bg-gray-700 hover:text-white transition-colors flex items-center group/sector"
                        title="Change Sector"
                      >
                        {asset.sector}
                        <Edit2 className="w-3 h-3 ml-1.5 opacity-0 group-hover/sector:opacity-100 transition-opacity" />
                      </button>
                      )}
                    </td>
                    <td className="px-2 md:px-3 py-4 text-right font-medium whitespace-nowrap">
                      {asset.quantity === 0 ? '0' : asset.quantity}
                      {asset.quantity !== 0 && asset.multiplier > 1 && <span className="ml-1 text-[10px] text-gray-500">张</span>}
                    </td>
                    <td className="px-2 md:px-3 py-4 text-right whitespace-nowrap">{asset.quantity === 0 ? 'N/A' : `${asset.costPrice.toFixed(2)} `}<span className="text-xs text-gray-500">{asset.quantity === 0 ? '' : asset.currency}</span></td>
                    <td className="px-2 md:px-3 py-4 text-right whitespace-nowrap">{asset.quantity === 0 ? 'N/A' : `${asset.currentPrice.toFixed(2)} `}<span className="text-xs text-gray-500">{asset.quantity === 0 ? '' : asset.currency}</span></td>
                    <td className="px-2 md:px-3 py-4 text-right text-gray-200 font-medium whitespace-nowrap">{asset.quantity === 0 ? '0.00' : formatCurrency(asset.costValueCNY)}</td>
                    <td className="px-2 md:px-3 py-4 text-right text-gray-200 font-medium whitespace-nowrap">{asset.quantity === 0 ? '0.00' : formatCurrency(asset.currentValueCNY)}</td>
                    <td className={`px-2 md:px-3 py-4 text-right font-medium whitespace-nowrap ${asset.isMarketNotOpenedToday ? 'text-gray-500' : asset.dailyPnLCNY >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                      {asset.quantity === 0 ? '0.00' : asset.isMarketNotOpenedToday ? '0.00' : `${asset.dailyPnLCNY > 0 ? '+' : ''}${formatCurrency(asset.dailyPnLCNY)}`}
                    </td>
                    <td className={`px-2 md:px-3 py-4 text-right font-medium whitespace-nowrap ${asset.isMarketNotOpenedToday ? 'text-gray-500' : asset.dailyReturnPercent >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                      {asset.quantity === 0 ? 'N/A' : asset.isMarketNotOpenedToday ? '— (未开盘)' : formatPercent(asset.dailyReturnPercent)}
                    </td>
                    <td className={`px-2 md:px-3 py-4 text-right font-medium whitespace-nowrap ${asset.unrealizedPnLCNY >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                      {asset.unrealizedPnLCNY > 0 ? '+' : ''}{formatCurrency(asset.unrealizedPnLCNY)}
                    </td>
                    <td className={`px-2 md:px-3 py-4 text-right font-medium whitespace-nowrap ${asset.pnlPercent >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                      {asset.quantity === 0 ? 'N/A' : formatPercent(asset.pnlPercent)}
                    </td>
                    <td className="relative px-2 md:px-3 py-4 text-right font-medium whitespace-nowrap">
                      <span className={`block min-w-[6rem] pr-6 text-right tabular-nums ${asset.realizedPnLCNY >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                        {asset.realizedPnLCNY > 0 ? '+' : ''}{formatCurrency(asset.realizedPnLCNY)}
                      </span>
                      {!asset.isReadOnly && (
                        <div className="absolute right-2 md:right-3 top-1/2 -translate-y-1/2 flex flex-col space-y-1 opacity-100 md:opacity-0 group-hover:opacity-100 transition-opacity">
                          <button onClick={() => setPnlModal({isOpen: true, assetId: asset.id, type: 'add'})} className="text-gray-400 hover:text-green-400 bg-gray-800 rounded p-0.5" title="Add Realized PnL">
                            <Plus className="w-3 h-3" />
                          </button>
                          <button onClick={() => setPnlModal({isOpen: true, assetId: asset.id, type: 'subtract'})} className="text-gray-400 hover:text-red-400 bg-gray-800 rounded p-0.5" title="Subtract Realized PnL">
                            <Minus className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Transaction History Modal */}
      {isHistoryModalOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-[#1F2937] border border-gray-700 rounded-xl p-6 w-full max-w-4xl shadow-2xl max-h-[80vh] flex flex-col">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-xl font-bold text-gray-100">Transaction History</h3>
              <button onClick={() => setIsHistoryModalOpen(false)} className="text-gray-400 hover:text-gray-200 transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="overflow-auto flex-1">
              {transactions.length > 0 ? (
                <table className="w-full text-sm text-left">
                  <thead className="text-xs text-gray-400 uppercase bg-gray-800/50 sticky top-0">
                    <tr>
                      <th className="px-6 py-4">Time</th>
                      <th className="px-6 py-4">Asset</th>
                      <th className="px-6 py-4">Type</th>
                      <th className="px-6 py-4 text-right">Quantity</th>
                      <th className="px-6 py-4 text-right">Price</th>
                      <th className="px-6 py-4 text-right">Total</th>
                      <th className="px-6 py-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-800">
                    {transactions.map(tx => (
                      <tr key={tx.id} className={`hover:bg-gray-800/30 transition-colors ${tx.isUndone ? 'opacity-50' : ''}`}>
                        <td className="px-6 py-4 text-gray-300">
                          {new Date(tx.timestamp).toLocaleString()}
                        </td>
                        <td className="px-6 py-4">
                          <div className="font-medium text-gray-200">{tx.assetName}</div>
                        </td>
                        <td className="px-6 py-4">
                          <span className={`px-2 py-1 rounded-full text-xs font-medium ${tx.type === 'buy' ? 'bg-green-500/10 text-green-400' : tx.type === 'sell' ? 'bg-red-500/10 text-red-400' : 'bg-purple-500/10 text-purple-400'}`}>
                            {tx.type === 'ex-rights' ? '除权除息' : tx.type.toUpperCase()}
                          </span>
                        </td>
                        <td className="px-6 py-4 text-right text-gray-300">
                          {tx.type === 'ex-rights' ? (tx.exShareY && tx.exShareY > 0 ? `送转: 每${tx.exShareX}股赠${tx.exShareY}股` : '—') : tx.qty}
                        </td>
                        <td className="px-6 py-4 text-right text-gray-300">
                          {tx.type === 'ex-rights' ? (tx.exCashB && tx.exCashB > 0 ? `派息: 每${tx.exCashA}股派${tx.exCashB}${tx.currency}` : '—') : formatCurrency(tx.price, tx.currency)}
                        </td>
                        <td className="px-6 py-4 text-right text-gray-300 font-mono">
                          {tx.type === 'ex-rights' ? (tx.exCashB && tx.exCashB > 0 ? `分红: +${formatCurrency(tx.oldQuantity * (tx.exCashB || 0) / (tx.exCashA || 10), tx.currency)}` : '—') : formatCurrency(tx.qty * tx.price, tx.currency)}
                        </td>
                        <td className="px-6 py-4 text-right">
                          {tx.isUndone ? (
                            <span className="text-gray-500 text-xs italic">Undone</span>
                          ) : (
                            <button 
                              onClick={() => handleUndoTransaction(tx.id)}
                              className="text-red-400 hover:text-red-300 text-xs font-medium px-3 py-1 border border-red-900/50 hover:bg-red-900/20 rounded transition-colors"
                            >
                              Undo
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="text-center text-gray-500 py-8">No transactions yet.</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Ex-Rights / Ex-Dividend Modal */}
      {exModal.isOpen && selectedExAsset && previewData && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-[#1F2937] border border-gray-700 rounded-xl p-6 w-full max-w-md shadow-2xl overflow-y-auto max-h-[90vh]">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-xl font-bold text-gray-100 flex items-center gap-2">
                <Percent className="w-5 h-5 text-purple-400" />
                资产除权除息 ({selectedExAsset.name})
              </h3>
              <button 
                onClick={() => setExModal({ isOpen: false, assetId: null })} 
                className="text-gray-400 hover:text-gray-200 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleExSubmit} className="space-y-6">
              {/* Info holding card */}
              <div className="p-3.5 bg-[#111827] border border-gray-800 rounded-lg space-y-1.5 text-xs text-gray-400">
                <div className="flex justify-between">
                  <span>当前持仓股数 (Current Shares):</span>
                  <span className="font-semibold text-gray-200">{previewData.oldQty} 股</span>
                </div>
                <div className="flex justify-between">
                  <span>当前持仓成本 (Current Cost):</span>
                  <span className="font-semibold text-gray-200">{previewData.oldCost.toFixed(2)} {selectedExAsset.currency}</span>
                </div>
              </div>

              {/* Bonus / Splits input */}
              <div className="space-y-3">
                <h4 className="text-sm font-semibold text-purple-400 flex items-center gap-1.5 border-b border-gray-800 pb-1.5">
                  1. 送转股 (Bonus/Split Shares)
                </h4>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-gray-400 mb-1">基准股数 (每多少股)</label>
                    <input 
                      type="number" 
                      value={exBonusBase} 
                      onChange={e => setExBonusBase(e.target.value)}
                      className="w-full bg-[#111827] border border-gray-700 rounded-lg px-4 py-2 text-gray-100 focus:outline-none focus:border-blue-500"
                      placeholder="e.g. 10"
                      required
                      min="0.01"
                      step="any"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-400 mb-1">送转股数 (送转多少股)</label>
                    <input 
                      type="number" 
                      value={exBonusGiven} 
                      onChange={e => setExBonusGiven(e.target.value)}
                      className="w-full bg-[#111827] border border-gray-700 rounded-lg px-4 py-2 text-gray-100 focus:outline-none focus:border-blue-500"
                      placeholder="e.g. 4"
                      required
                      min="0"
                      step="any"
                    />
                  </div>
                </div>
                <p className="text-[11px] text-gray-500">
                  * 提示：如果是 10 送转 4，则填 10 和 4。如无送转，股数填 0。
                </p>
              </div>

              {/* Cash Dividend input */}
              <div className="space-y-3">
                <h4 className="text-sm font-semibold text-purple-400 flex items-center gap-1.5 border-b border-gray-800 pb-1.5">
                  2. 现金分红 (Cash Dividend)
                </h4>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-gray-400 mb-1">基准股数 (每多少股)</label>
                    <input 
                      type="number" 
                      value={exDividendBase} 
                      onChange={e => setExDividendBase(e.target.value)}
                      className="w-full bg-[#111827] border border-gray-700 rounded-lg px-4 py-2 text-gray-100 focus:outline-none focus:border-blue-500"
                      placeholder="e.g. 10"
                      required
                      min="0.01"
                      step="any"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-400 mb-1">红利金额 (派息多少元)</label>
                    <input 
                      type="number" 
                      value={exDividendAmount} 
                      onChange={e => setExDividendAmount(e.target.value)}
                      className="w-full bg-[#111827] border border-gray-700 rounded-lg px-4 py-2 text-gray-100 focus:outline-none focus:border-blue-500"
                      placeholder="e.g. 2.5"
                      required
                      min="0"
                      step="any"
                    />
                  </div>
                </div>
                <p className="text-[11px] text-gray-500">
                  * 提示：金额币种默认与该股交易币种 ({selectedExAsset.currency}) 一致，分红将折算为人民币自动充入现金余额。
                </p>
              </div>

              {/* Real-time calculated Preview */}
              <div className="p-4 bg-purple-950/20 border border-purple-900/30 rounded-xl space-y-2.5">
                <h5 className="text-xs font-semibold text-purple-300 uppercase tracking-wider">
                  除权除息后预估变化 (Real-time Preview)
                </h5>
                <div className="grid grid-cols-2 gap-y-2 text-xs">
                  <div className="text-gray-400">调整后持仓数量:</div>
                  <div className="text-right font-semibold text-purple-300">
                    {previewData.oldQty.toFixed(4).replace(/\.?0+$/, '')} 股 &rarr; <span className="text-green-400 font-bold">{previewData.newQty.toFixed(4).replace(/\.?0+$/, '')} 股</span>
                  </div>
                  
                  <div className="text-gray-400">调整后持仓均价:</div>
                  <div className="text-right font-semibold text-purple-300">
                    {previewData.oldCost.toFixed(2)} &rarr; <span className="text-green-400 font-bold">{previewData.newCost.toFixed(2)}</span> {selectedExAsset.currency}
                  </div>

                  <div className="text-gray-400">应收红利总金额:</div>
                  <div className="text-right font-semibold text-emerald-400 font-mono">
                    +{previewData.totalDiv.toFixed(2)} {selectedExAsset.currency} 
                    {selectedExAsset.currency !== 'CNY' && ` (约 +¥${previewData.totalDivCNY.toFixed(2)} CNY)`}
                  </div>
                </div>
              </div>

              <button 
                type="submit" 
                className="w-full py-2.5 bg-purple-600 hover:bg-purple-700 text-white font-medium rounded-lg shadow-lg hover:shadow-purple-500/10 transition-all flex items-center justify-center gap-2"
              >
                实施除权除息 (Apply Ex-Rights)
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Trade Modal */}
      {tradeModal.isOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="bg-[#1F2937] border border-gray-700 rounded-xl p-6 w-full max-w-md shadow-2xl">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-xl font-bold text-gray-100">
                {tradeModal.type === 'buy' ? 'Buy' : 'Sell'} {portfolio.find(a => a.id === tradeModal.assetId)?.name}
              </h3>
              <button onClick={() => setTradeModal({isOpen: false, type: 'buy', assetId: null})} className="text-gray-400 hover:text-gray-200 transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleTradeSubmit}>
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-400 mb-1">Quantity</label>
                  <input 
                    type="number" 
                    value={tradeQty} 
                    onChange={e => setTradeQty(e.target.value)}
                    className="w-full bg-[#111827] border border-gray-700 rounded-lg px-4 py-2 text-gray-100 focus:outline-none focus:border-blue-500"
                    placeholder="e.g. 100"
                    required
                    min="0"
                    step="any"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-400 mb-1">Price</label>
                  <input 
                    type="number" 
                    value={tradePrice} 
                    onChange={e => setTradePrice(e.target.value)}
                    className="w-full bg-[#111827] border border-gray-700 rounded-lg px-4 py-2 text-gray-100 focus:outline-none focus:border-blue-500"
                    placeholder="e.g. 35.4"
                    required
                    min="0.01"
                    step="any"
                  />
                </div>
                <button 
                  type="submit" 
                  className={`w-full py-2.5 mt-2 rounded-lg font-medium transition-colors ${
                    tradeModal.type === 'buy' ? 'bg-green-600 hover:bg-green-700 text-white' : 'bg-red-600 hover:bg-red-700 text-white'
                  }`}
                >
                  Confirm {tradeModal.type === 'buy' ? 'Buy' : 'Sell'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Cash Modal */}
      {cashModal.isOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="bg-[#1F2937] border border-gray-700 rounded-xl p-6 w-full max-w-md shadow-2xl">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-xl font-bold text-gray-100">
                {cashModal.type === 'deposit' ? '增加' : '减少'} Bank Cash (CNY)
              </h3>
              <button onClick={() => setCashModal({isOpen: false, type: 'deposit'})} className="text-gray-400 hover:text-gray-200 transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCashSubmit}>
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-400 mb-1">银行现金变动金额</label>
                  <input 
                    type="number" 
                    value={cashAmount} 
                    onChange={e => setCashAmount(e.target.value)}
                    className="w-full bg-[#111827] border border-gray-700 rounded-lg px-4 py-2 text-gray-100 focus:outline-none focus:border-blue-500"
                    placeholder="e.g. 1000"
                    required
                    min="0.01"
                    step="any"
                  />
                </div>
                <button 
                  type="submit" 
                  className={`w-full py-2.5 mt-2 rounded-lg font-medium transition-colors ${
                    cashModal.type === 'deposit' ? 'bg-green-600 hover:bg-green-700 text-white' : 'bg-red-600 hover:bg-red-700 text-white'
                  }`}
                >
                  Confirm {cashModal.type === 'deposit' ? 'Deposit' : 'Withdraw'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* IBKR read-only portfolio synchronization */}
      {ibkrModalOpen && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-md flex items-center justify-center z-50 overflow-y-auto p-4 sm:p-6">
          <div className="bg-[#1F2937] border border-cyan-900/50 rounded-xl p-6 w-full max-w-4xl shadow-2xl my-auto">
            <div className="flex justify-between items-center mb-5 border-b border-gray-700/60 pb-4">
              <div>
                <h3 className="text-xl font-bold text-gray-100 flex items-center">
                  <Briefcase className="w-5 h-5 text-cyan-400 mr-2" />
                  IBKR Portfolio（自动同步）
                </h3>
                <p className="text-xs text-gray-500 mt-1">只读持仓会按代码合并到 Detailed Holdings，不保存密码、不请求下单权限。</p>
              </div>
              <button
                onClick={() => setIbkrModalOpen(false)}
                className="text-gray-400 hover:text-gray-200 transition-colors"
                aria-label="Close IBKR portfolio"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {ibkrLoading ? (
              <div className="py-16 flex flex-col items-center justify-center text-gray-400">
                <RefreshCw className="w-8 h-8 text-cyan-400 animate-spin mb-4" />
                <p className="text-sm font-medium">正在等待 Mac mini 上的 IB Gateway 返回持仓…</p>
                <p className="text-xs text-gray-500 mt-2">首次连接可能需要在 IB Gateway 中确认 API 连接。</p>
              </div>
            ) : ibkrSnapshot ? (
              <div className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="bg-[#111827] border border-gray-800 rounded-lg p-3">
                    <div className="text-[10px] uppercase tracking-wider text-gray-500">总持仓市值（USD）</div>
                    <div className="font-mono text-gray-100 text-lg mt-1">
                      {ibkrSnapshot.positions
                        .filter(position => position.currency === 'USD')
                        .reduce((total, position) => total + Number(position.marketValue || 0), 0)
                        .toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD
                    </div>
                  </div>
                  <div className="bg-[#111827] border border-gray-800 rounded-lg p-3">
                    <div className="text-[10px] uppercase tracking-wider text-gray-500">总未实现盈亏（USD）</div>
                    {(() => {
                      const totalUnrealizedPnL = ibkrSnapshot.positions
                        .filter(position => position.currency === 'USD')
                        .reduce((total, position) => total + Number(position.unrealizedPnL || 0), 0);
                      return (
                        <div className={`font-mono text-lg mt-1 ${totalUnrealizedPnL >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                          {totalUnrealizedPnL >= 0 ? '+' : ''}{totalUnrealizedPnL.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD
                        </div>
                      );
                    })()}
                  </div>
                  <div className="bg-[#111827] border border-gray-800 rounded-lg p-3">
                    <div className="text-[10px] uppercase tracking-wider text-gray-500">读取时间</div>
                    <div className="font-mono text-gray-300 text-xs mt-1">{new Date(ibkrSnapshot.updatedAt).toLocaleString()}</div>
                  </div>
                </div>

                <div className="border border-gray-800 rounded-xl overflow-hidden max-h-[360px] overflow-y-auto custom-scrollbar">
                  <table className="w-full text-xs text-left text-gray-400">
                    <thead className="bg-[#111827] text-gray-300 sticky top-0 z-10">
                      <tr>
                        <th className="px-3 py-2.5">资产</th>
                        <th className="px-3 py-2.5 text-right">数量</th>
                        <th className="px-3 py-2.5 text-right">平均成本</th>
                        <th className="px-3 py-2.5 text-right">市场价值</th>
                        <th className="px-3 py-2.5 text-right">未实现盈亏</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-800/70">
                      {ibkrSnapshot.positions.map(position => (
                        <tr key={position.key} className="hover:bg-gray-800/30">
                          <td className="px-3 py-2.5">
                            <div className="font-semibold text-gray-100">{position.localSymbol || position.symbol}</div>
                            <div className="text-[10px] text-gray-500">{position.securityType} · {position.currency} · {position.primaryExchange || position.exchange || 'IBKR'}</div>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-gray-200">{position.quantity}</td>
                          <td className="px-3 py-2.5 text-right font-mono">
                            {position.averageCost === null ? '—' : position.averageCost.toFixed(2)} {position.currency}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono">
                            {position.marketValue === null ? '—' : position.marketValue.toLocaleString(undefined, { maximumFractionDigits: 2 })} {position.currency}
                          </td>
                          <td className={`px-3 py-2.5 text-right font-mono ${(position.unrealizedPnL || 0) >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                            {position.unrealizedPnL === null ? '—' : `${position.unrealizedPnL >= 0 ? '+' : ''}${position.unrealizedPnL.toLocaleString(undefined, { maximumFractionDigits: 2 })}`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="bg-cyan-950/20 border border-cyan-900/40 rounded-lg p-3 text-xs text-cyan-200/80 leading-relaxed">
                  已自动合并进 Detailed Holdings。同代码资产会合并数量与加权成本，平台标记包含 IBKR；这些行保持只读，不会覆盖 BIT、Matrixport、汇丰或手工资产原始记录。
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className={`rounded-lg border p-4 ${ibkrSetupRequired ? 'border-cyan-900/50 bg-cyan-950/20' : 'border-red-900/50 bg-red-950/20'}`}>
                  <h4 className={`font-semibold text-sm ${ibkrSetupRequired ? 'text-cyan-300' : 'text-red-300'}`}>
                    {ibkrSetupRequired ? '需要完成一次 IB Gateway 设置' : '暂时无法读取 IBKR'}
                  </h4>
                  <p className="text-xs text-gray-300 mt-2 leading-relaxed">{ibkrError || 'IBKR 本机同步尚未准备完成。'}</p>
                </div>
                <ol className="list-decimal list-inside space-y-2 text-sm text-gray-300 bg-[#111827] border border-gray-800 rounded-lg p-4">
                  <li>在 Mac mini 安装并打开 IB Gateway，使用你自己的 IBKR 用户名、密码和 2FA 登录。</li>
                  <li>进入 Configure → Settings → API → Settings。</li>
                  <li>勾选 Enable ActiveX and Socket Clients，并保持 Read-Only API 为开启状态。</li>
                  <li>实盘 Gateway 使用端口 4001；模拟账户使用端口 4002。</li>
                </ol>
                <p className="text-xs text-yellow-300/80">TWS API 没有 API Key。请不要向任何人提供 IBKR 密码或 2FA 验证码。</p>
              </div>
            )}

            <div className="flex justify-end gap-3 border-t border-gray-700/60 mt-5 pt-4">
              <button
                type="button"
                onClick={() => setIbkrModalOpen(false)}
                className="px-4 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-lg text-xs transition-colors"
              >
                关闭
              </button>
              {!ibkrLoading && (
                <button
                  type="button"
                  onClick={refreshIbkrPortfolio}
                  className="px-4 py-2 bg-cyan-700 hover:bg-cyan-600 text-white rounded-lg text-xs font-semibold transition-colors"
                >
                  重新读取
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Matrixport Interactive Sync Preview Modal */}
      {matrixportPreviewOpen && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-md flex items-center justify-center z-50 overflow-y-auto py-8 px-4">
          <div className="bg-[#1F2937] border border-gray-700 rounded-xl p-6 w-full max-w-2xl shadow-2xl my-auto">
            <div className="flex justify-between items-center mb-5 border-b border-gray-700/60 pb-4">
              <h3 className="text-xl font-bold text-gray-100 flex items-center">
                <RefreshCw className="w-5 h-5 text-yellow-500 mr-2 animate-pulse" />
                Matrixport 持仓比对与同步设置
              </h3>
              <button 
                onClick={() => setMatrixportPreviewOpen(false)} 
                className="text-gray-400 hover:text-gray-200 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-sm text-gray-300 mb-5 leading-relaxed">
              已成功从 Matrixport 获取到您的最新 API 持仓。系统检测到部分股票在 Dashboard 已存在，为避免破坏您手动维护的交易成本、历史变动、实现盈亏及浮动收益，请选择合适的同步策略：
            </p>

            {/* Sync Mode Toggle Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
              <button
                type="button"
                onClick={() => setSelectedSyncMode('quantity_only')}
                className={`p-4 rounded-xl border text-left transition-all ${
                  selectedSyncMode === 'quantity_only'
                    ? 'border-yellow-500 bg-yellow-500/10 shadow-lg shadow-yellow-500/5'
                    : 'border-gray-800 bg-gray-900/40 hover:bg-gray-900/60'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-sm font-bold text-yellow-400">模式一：仅同步股票数量 (推荐 ⭐️)</span>
                  <div className={`w-4 h-4 rounded-full border flex items-center justify-center ${selectedSyncMode === 'quantity_only' ? 'border-yellow-400 bg-yellow-400' : 'border-gray-600'}`}>
                    {selectedSyncMode === 'quantity_only' && <div className="w-2 h-2 bg-[#1F2937] rounded-full" />}
                  </div>
                </div>
                <p className="text-xs text-gray-400 leading-relaxed">
                  仅同步实时的【持股数量】。您原本在网页上【手动录入的成本价、已实现盈亏】将<strong>完好保留</strong>。完美保持您在 Dashboard 的账博逻辑与持仓历史。
                </p>
              </button>

              <button
                type="button"
                onClick={() => setSelectedSyncMode('full')}
                className={`p-4 rounded-xl border text-left transition-all ${
                  selectedSyncMode === 'full'
                    ? 'border-red-500 bg-red-500/10 shadow-lg shadow-red-500/5'
                    : 'border-gray-800 bg-gray-900/40 hover:bg-gray-900/60'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-sm font-bold text-red-400">模式二：同步数量 + 成本均价</span>
                  <div className={`w-4 h-4 rounded-full border flex items-center justify-center ${selectedSyncMode === 'full' ? 'border-red-400 bg-red-400' : 'border-gray-600'}`}>
                    {selectedSyncMode === 'full' && <div className="w-2 h-2 bg-[#1F2937] rounded-full" />}
                  </div>
                </div>
                <p className="text-xs text-gray-400 leading-relaxed">
                  将【持股数】与【平均持仓均价】<strong>全部覆写</strong>为 API 自动返回的数据。如果您的买入均价单纯归属于此账户，并希望两端一键对齐，可选择此模式。
                </p>
              </button>
            </div>

            {/* Comparison Live Preview table */}
            <h4 className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-2 flex items-center">
              <span>持仓同步情况对比预览</span>
              <span className="ml-auto text-[10px] text-gray-500 capitalize">模式：{selectedSyncMode === 'quantity_only' ? '保留网页成本' : '覆写网页成本'}</span>
            </h4>
            <div className="bg-[#111827] border border-gray-800 rounded-xl overflow-hidden mb-6 max-h-[220px] overflow-y-auto custom-scrollbar">
              <table className="w-full text-xs text-left text-gray-400">
                <thead className="bg-[#1F2937]/50 text-gray-300 border-b border-gray-800">
                  <tr>
                    <th className="px-3 py-2">代码 (市场/币种)</th>
                    <th className="px-3 py-2 text-right">持股数变化</th>
                    <th className="px-3 py-2 text-right">{selectedSyncMode === 'quantity_only' ? '建仓成本 (保留原样)' : '建仓成本 (API 覆写)'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-800/50">
                  {matrixportFetchedPositions.map((pos: any) => {
                    const { ticker, market } = parseMatrixportSymbol(pos.symbol);
                    const totalQty = parseFloat(pos.total_qty || '0');
                    const avgCost = parseFloat(pos.average_cost_price || '0');
                    const ccy = pos.ccy || 'USD';

                    // Find if exists in portfolio
                    const existing = portfolio.find(a => a.ticker.toUpperCase() === ticker.toUpperCase());

                    return (
                      <tr key={pos.symbol} className="hover:bg-gray-800/30">
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-gray-200">{ticker}</div>
                          <div className="text-[10px] text-gray-500">{market} · {ccy}</div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono">
                          {existing ? (
                            <div>
                              <span className="text-gray-500">{existing.quantity}</span>
                              <span className="text-gray-400 mx-1.5">➔</span>
                              <span className="text-green-400 font-bold">{totalQty}</span>
                            </div>
                          ) : (
                            <span className="bg-blue-900/30 text-blue-400 px-1.5 py-0.5 rounded text-[10px] font-medium border border-blue-800/30">添加: {totalQty}</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono">
                          {existing ? (
                            <div>
                              {selectedSyncMode === 'quantity_only' ? (
                                <div>
                                  <span className="text-green-400 font-bold" title="保留原有的 Dashboard 成本均价">
                                    {existing.costPrice.toFixed(2)}
                                  </span>
                                  <div className="text-[10px] text-gray-600 line-through">
                                    API: {avgCost.toFixed(2)}
                                  </div>
                                </div>
                              ) : (
                                <div>
                                  <span className="text-gray-500">{existing.costPrice.toFixed(2)}</span>
                                  <span className="text-gray-400 mx-1.5">➔</span>
                                  <span className="text-red-400 font-bold">{avgCost.toFixed(2)}</span>
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-gray-300 font-bold">{avgCost.toFixed(2)}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end space-x-3 border-t border-gray-700/60 pt-4">
              <button
                type="button"
                onClick={() => setMatrixportPreviewOpen(false)}
                className="px-4 py-2 hover:bg-gray-800 text-gray-300 font-medium rounded-lg transition-colors text-xs"
              >
                取消
              </button>
              <button
                type="button"
                onClick={confirmApplyMatrixportSync}
                className={`px-5 py-2 rounded-lg font-bold transition-colors text-xs text-white ${
                  selectedSyncMode === 'quantity_only'
                    ? 'bg-yellow-600 hover:bg-yellow-700'
                    : 'bg-red-600 hover:bg-red-700'
                }`}
              >
                确认开始同步
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Matrixport API Configuration Modal */}
      {matrixportConfigModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 overflow-y-auto py-8">
          <div className="bg-[#1F2937] border border-gray-700 rounded-xl p-6 w-full max-w-lg shadow-2xl my-auto">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-xl font-bold text-gray-100 flex items-center">
                <Settings className="w-5 h-5 text-yellow-500 mr-2" />
                配置 Matrixport Stock API 密钥
              </h3>
              <button 
                onClick={() => setMatrixportConfigModalOpen(false)} 
                className="text-gray-400 hover:text-gray-200 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="space-y-4 text-gray-300 text-sm">
              <p>为了保障您的资金以及密钥安全，API 秘钥存放在服务端保存，您可以选择以下<strong>两种之一</strong>的方式配置：</p>
              
              <div className="bg-[#111827] border border-gray-800 rounded-lg p-4 space-y-2">
                <h4 className="font-semibold text-yellow-400 flex items-center">方式一：创建本地配置文件 (最推荐 ⭐️)</h4>
                <p>在项目的<strong>根目录</strong>下创建一个名为 <code className="text-blue-400 font-mono">matrixport-secrets.json</code> 的文件，把您的 API 密钥填入其中：</p>
                <pre className="bg-black/50 p-3 rounded text-xs text-gray-400 font-mono whitespace-pre-wrap select-all">
{`{
  "MATRIXPORT_API_KEY": "你的_api_key",
  "MATRIXPORT_SECRET_KEY": "你的_secret_key"
}`}
                </pre>
                <p className="text-xs text-gray-500">提示：这个文件已被写入了 <code className="text-gray-400 font-mono">.gitignore</code>，绝不会被意外上传或提交到公开仓库，是非常安全和直接的方法。</p>
              </div>

              <div className="bg-[#111827] border border-gray-800 rounded-lg p-4 space-y-1">
                <h4 className="font-semibold text-blue-400">方式二：配置环境变量</h4>
                <p>在项目根目录的 <code className="text-gray-400 font-mono">.env</code> 文件中，追加配置：</p>
                <pre className="bg-black/50 p-2.5 rounded text-xs text-gray-400 font-mono whitespace-pre-wrap select-all">
{`MATRIXPORT_API_KEY="你的_api_key"
MATRIXPORT_SECRET_KEY="你的_secret_key"`}
                </pre>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  onClick={() => setMatrixportConfigModalOpen(false)}
                  className="bg-yellow-600 hover:bg-yellow-700 text-white font-medium px-5 py-2 rounded-lg transition-colors"
                >
                  我知道了，去配置文件
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Matrixport Sync Error Alert */}
      {matrixportError && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 overflow-y-auto py-8">
          <div className="bg-[#1F2937] border border-red-900/50 rounded-xl p-6 w-full max-w-md shadow-2xl my-auto">
            <div className="flex items-start mb-4">
              <div className="p-2 bg-red-900/20 rounded-full mr-3">
                <X className="w-6 h-6 text-red-500" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-gray-100 mb-1">同步失败</h3>
                <p className="text-sm text-gray-400">{matrixportError}</p>
              </div>
            </div>
            <div className="flex justify-end space-x-3 mt-6">
              <button
                onClick={() => setMatrixportError(null)}
                className="px-4 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 font-medium rounded-lg transition-colors text-sm"
              >
                关闭
              </button>
              <button
                onClick={() => {
                  setMatrixportError(null);
                  setMatrixportConfigModalOpen(true);
                }}
                className="px-4 py-2 bg-yellow-600 hover:bg-yellow-700 text-white font-medium rounded-lg transition-colors text-sm"
              >
                如何配置文件？
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Matrixport Sync Success Modal */}
      {matrixportSuccessOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 overflow-y-auto py-8">
          <div className="bg-[#1F2937] border border-green-900/50 rounded-xl p-6 w-full max-w-md shadow-2xl my-auto">
            <div className="flex items-center mb-6">
              <div className="p-2 bg-green-900/20 rounded-full mr-3">
                <RefreshCw className="w-6 h-6 text-green-500" />
              </div>
              <h3 className="text-xl font-bold text-gray-100">
                Matrixport 持仓同步成功！
              </h3>
            </div>
            
            <div className="space-y-4">
              <p className="text-sm text-gray-300">
                已顺利连接 Matrixport 股票 API，并实时更新您的 Wealth Dashboard 持仓数据。
              </p>

              {(matrixportSyncSummary.updated.length > 0 || matrixportSyncSummary.added.length > 0) ? (
                <div className="bg-[#111827] border border-gray-800 rounded-lg p-4 space-y-3">
                  {matrixportSyncSummary.updated.length > 0 && (
                    <div>
                      <h4 className="text-xs font-semibold text-green-500 uppercase tracking-wider mb-1">更新的持仓</h4>
                      <div className="flex flex-wrap gap-1.5">
                        {matrixportSyncSummary.updated.map(ticker => (
                          <span key={ticker} className="text-xs font-mono font-medium bg-green-500/15 text-green-400 px-2 py-0.5 rounded border border-green-500/20">{ticker}</span>
                        ))}
                      </div>
                    </div>
                  )}

                  {matrixportSyncSummary.added.length > 0 && (
                    <div>
                      <h4 className="text-xs font-semibold text-blue-500 uppercase tracking-wider mb-1">新增的持仓</h4>
                      <div className="flex flex-wrap gap-1.5">
                        {matrixportSyncSummary.added.map(ticker => (
                          <span key={ticker} className="text-xs font-mono font-medium bg-blue-500/15 text-blue-400 px-2 py-0.5 rounded border border-blue-500/20">{ticker}</span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="bg-[#111827] border border-gray-800 rounded-lg p-4 text-center text-gray-400 text-xs">
                  由于暂无有效持仓信息或数据无更新，未对资产列表进行修改。
                </div>
              )}

              <div className="flex justify-end pt-2">
                <button
                  onClick={() => setMatrixportSuccessOpen(false)}
                  className="bg-green-600 hover:bg-green-700 text-white font-medium px-5 py-2 rounded-lg transition-colors text-sm"
                >
                  太棒了，完成同步
                </button>
              </div>
            </div>
          </div>
        </div>
      )}



      {/* Matrixport Orders Sync Modal */}
      {matrixportOrdersModalOpen && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-md flex items-center justify-center z-50 overflow-y-auto p-4 sm:p-6">
          <div className="bg-[#1F2937] border border-gray-700 rounded-xl p-6 w-full max-w-3xl shadow-2xl my-auto">
            <div className="flex justify-between items-center mb-4 pb-3 border-b border-gray-800">
              <div className="flex items-center space-x-2">
                <History className="w-5 h-5 text-yellow-500 animate-pulse" />
                <div>
                  <h3 className="text-lg font-bold text-gray-100">
                    BIT 订单交易记录同步
                  </h3>
                  <p className="text-[11px] text-gray-400">从 BIT Exchange API 动态拉取买卖订单，精准导入为 Dashboard 的交易事务流水</p>
                </div>
              </div>
              <button 
                onClick={() => setMatrixportOrdersModalOpen(false)} 
                className="text-gray-400 hover:text-gray-200 transition-colors"
                id="close-matrixport-orders-sync"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Range Selection Bar */}
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 bg-[#111827] border border-gray-800 rounded-lg p-3.5 mb-4">
              <div className="flex items-center space-x-2.5">
                <span className="text-xs font-semibold text-gray-400">查询时间范围:</span>
                <div className="flex rounded-md bg-gray-800 p-0.5 border border-gray-700">
                  {[3, 7, 30, 90].map((days) => (
                    <button
                      key={days}
                      onClick={() => setOrderLookbackDays(days)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-all ${
                        orderLookbackDays === days
                          ? 'bg-yellow-600 text-white shadow-sm'
                          : 'text-gray-400 hover:text-gray-200'
                      }`}
                    >
                      {days}天
                    </button>
                  ))}
                </div>
              </div>
              <button
                onClick={fetchMatrixportOrders}
                disabled={matrixportOrdersLoading}
                className="w-full sm:w-auto px-4 py-1.5 bg-yellow-600 hover:bg-yellow-700 text-white font-bold text-xs rounded-md transition-all disabled:opacity-50 flex items-center justify-center"
              >
                <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${matrixportOrdersLoading ? 'animate-spin' : ''}`} />
                {matrixportOrdersLoading ? '正在读取...' : '重新获取订单'}
              </button>
            </div>

            {matrixportOrdersError && (
              <div className="bg-red-900/10 border border-red-900/40 text-red-400 text-xs p-3.5 rounded-lg mb-4 flex items-start space-x-2.5">
                <span className="font-semibold text-red-500">⚠</span>
                <span>{matrixportOrdersError}</span>
              </div>
            )}

            {/* Orders Table rendering */}
            <div className="border border-gray-800 rounded-xl overflow-hidden max-h-[300px] overflow-y-auto custom-scrollbar bg-[#111827] mb-5">
              {matrixportOrdersLoading ? (
                <div className="py-12 text-center text-gray-500 text-xs">
                  <RefreshCw className="w-7 h-7 mx-auto text-yellow-500/50 animate-spin mb-2" />
                  正在为您连接 Matrixport Stock Exchange API 查询最近成交列表，请稍候...
                </div>
              ) : matrixportOrders.length === 0 ? (
                <div className="py-12 text-center text-gray-500 text-xs">
                  暂无匹配的订单记录。请尝试切换更长的时间范围（如 90天）。
                </div>
              ) : (
                <table className="w-full text-xs text-left text-gray-400 border-collapse">
                  <thead className="bg-[#1F2937]/80 text-gray-300 border-b border-gray-800 font-medium tracking-tight">
                    <tr>
                      <th className="px-3.5 py-2.5 w-10">选择</th>
                      <th className="px-3.5 py-2.5">股票代码/交易所</th>
                      <th className="px-3.5 py-2.5 text-center">买卖</th>
                      <th className="px-3.5 py-2.5 text-right">成交数量</th>
                      <th className="px-3.5 py-2.5 text-right">平均成交价</th>
                      <th className="px-3.5 py-2.5 text-right">金额</th>
                      <th className="px-3.5 py-2.5 text-center">状态</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-800/40">
                    {matrixportOrders.map((ord: any) => {
                      const { ticker, market } = parseMatrixportSymbol(ord.symbol);
                      const isBuy = ord.side.toUpperCase() === 'BUY';
                      const isFilled = ord.status === 'FilledStatus';
                      const qty = parseFloat(ord.executed_qty || '0');
                      const price = parseFloat(ord.executed_price || '0');
                      const value = qty * price;
                      
                      // Check dynamic duplication
                      const txId = `matrixport_${ord.order_id}`;
                      const isDuplicated = transactions.some(t => t.id === txId);

                      return (
                        <tr key={ord.order_id} className={`hover:bg-gray-800/20 transition-colors ${!isFilled ? 'opacity-50' : ''}`}>
                          <td className="px-3.5 py-2.5">
                            {isDuplicated ? (
                              <span className="text-[10px] bg-gray-800 text-gray-500 font-medium px-1.5 py-0.5 rounded border border-gray-700">已导入</span>
                            ) : !isFilled ? (
                              <span className="text-[10px] text-gray-600">未满</span>
                            ) : (
                              <input
                                type="checkbox"
                                checked={!!matrixportSelectedOrderIds[ord.order_id]}
                                onChange={(e) => {
                                  setMatrixportSelectedOrderIds(prev => ({
                                    ...prev,
                                    [ord.order_id]: e.target.checked
                                  }));
                                }}
                                className="w-4 h-4 text-yellow-500 bg-gray-900 border-gray-700 rounded focus:ring-yellow-500/50"
                              />
                            )}
                          </td>
                          <td className="px-3.5 py-2.5">
                            <div className="font-semibold text-gray-100">{ticker}</div>
                            <div className="text-[10px] text-gray-500">{market} · {ord.symbol}</div>
                          </td>
                          <td className="px-3.5 py-2.5 text-center">
                            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                              isBuy 
                                ? 'bg-green-500/10 text-green-400 border border-green-500/20' 
                                : 'bg-red-500/10 text-red-400 border border-red-500/20'
                            }`}>
                              {isBuy ? '买入' : '卖出'}
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono text-gray-200">{qty}</td>
                          <td className="px-3.5 py-2.5 text-right font-mono text-gray-200">
                            {price > 0 ? `$${price.toFixed(3)}` : '-'}
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono font-semibold text-gray-100">
                            {value > 0 ? `$${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '-'}
                          </td>
                          <td className="px-3.5 py-2.5 text-center font-mono text-[10px]">
                            {isFilled ? (
                              <span className="text-green-500">完全成交</span>
                            ) : (
                              <span className="text-gray-500">{ord.status}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* Cash Impact Summary logic */}
            <div className="bg-[#111827] border border-gray-800 rounded-xl p-4 mb-5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
              <div className="space-y-1.5">
                <div className="text-xs text-gray-400 flex items-center">
                  <span className="w-2 h-2 rounded-full bg-green-500 mr-2" />
                  已选中交易: <span className="text-gray-200 font-bold ml-1 font-mono">{Object.values(matrixportSelectedOrderIds).filter(Boolean).length} 笔</span>
                </div>
                <p className="text-[11px] text-gray-500 leading-relaxed">
                  交易记录用于更新仓位、成本和盈亏台账；可用现金不再按成交额估算，而会从 BIT 账户余额接口重新读取。
                </p>
              </div>
              <button
                type="button"
                onClick={importSelectedMatrixportOrders}
                disabled={Object.values(matrixportSelectedOrderIds).filter(Boolean).length === 0}
                className="w-full sm:w-auto px-6 py-2.5 bg-yellow-500 hover:bg-yellow-600 disabled:bg-gray-800 disabled:text-gray-600 text-gray-900 font-bold rounded-lg transition-all text-xs disabled:cursor-not-allowed flex items-center justify-center shadow-lg shadow-yellow-500/5 hover:shadow-yellow-500/10"
              >
                一键导入选中订单 ({Object.values(matrixportSelectedOrderIds).filter(Boolean).length})
              </button>
            </div>

            <div className="flex justify-between items-center border-t border-gray-800 pt-4">
              <button
                type="button"
                onClick={() => {
                  setMatrixportOrdersModalOpen(false);
                  setMatrixportConfigModalOpen(true);
                }}
                className="text-xs text-gray-400 hover:text-yellow-400 font-medium transition-colors flex items-center"
              >
                <Settings className="w-3.5 h-3.5 mr-1" />
                API 密钥配置
              </button>
              <button
                type="button"
                onClick={() => setMatrixportOrdersModalOpen(false)}
                className="px-4 py-2 hover:bg-gray-800 text-gray-400 font-medium rounded-lg text-xs transition-colors"
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Matrixport Orders Sync Success Alert */}
      {matrixportOrdersSuccessOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-[#1F2937] border border-green-900/50 rounded-xl p-6 w-full max-w-md shadow-2xl my-auto">
            <div className="flex items-center mb-4">
              <div className="p-2.5 bg-green-950/40 text-green-400 rounded-full mr-3 border border-green-900/40">
                <Check className="w-5.5 h-5.5" />
              </div>
              <h3 className="text-lg font-bold text-gray-100">
                交易记录流水导入成功！
              </h3>
            </div>

            <div className="space-y-4">
              <p className="text-xs text-gray-400 leading-relaxed">
                已顺利从 BIT 股票交易所接口导入并落地 <strong>{matrixportOrdersSyncSummary.importedCount} 笔</strong> 成交流水订单：
              </p>

              <div className="bg-[#111827] border border-gray-800 rounded-lg p-3 max-h-[160px] overflow-y-auto custom-scrollbar space-y-1.5 font-mono text-[11px] text-gray-300">
                {matrixportOrdersSyncSummary.detail.map((line, idx) => (
                  <div key={idx} className="flex items-center space-x-2 py-0.5 border-b border-gray-800/40 last:border-0">
                    <span className="text-green-500">✔</span>
                    <span>{line}</span>
                  </div>
                ))}
              </div>

              <p className="text-[11px] text-gray-500">
                可用现金已从 BIT 账户余额接口重新读取；选中交易仅用于更新仓位、成本和盈亏台账。
              </p>

              <div className="flex justify-end pt-2">
                <button
                  onClick={() => setMatrixportOrdersSuccessOpen(false)}
                  className="bg-green-600 hover:bg-green-700 text-white font-bold px-5 py-2 rounded-lg text-xs transition-all shadow-md shadow-green-600/10"
                >
                  太棒了，完成导入
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      
      {/* New Asset Modal */}
      {newAssetModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 overflow-y-auto py-8">
          <div className="bg-[#1F2937] border border-gray-700 rounded-xl p-6 w-full max-w-md shadow-2xl my-auto">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-xl font-bold text-gray-100">
                Add New Asset
              </h3>
              <button onClick={() => setNewAssetModal(false)} className="text-gray-400 hover:text-gray-200 transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleNewAssetSubmit}>
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-400 mb-1">Ticker</label>
                    <input 
                      type="text" 
                      value={newAssetData.ticker} 
                      onChange={e => setNewAssetData({...newAssetData, ticker: e.target.value.toUpperCase()})}
                      className="w-full bg-[#111827] border border-gray-700 rounded-lg px-4 py-2 text-gray-100 focus:outline-none focus:border-blue-500"
                      placeholder="e.g. AAPL"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-400 mb-1">Name</label>
                    <input 
                      type="text" 
                      value={newAssetData.name} 
                      onChange={e => setNewAssetData({...newAssetData, name: e.target.value})}
                      className="w-full bg-[#111827] border border-gray-700 rounded-lg px-4 py-2 text-gray-100 focus:outline-none focus:border-blue-500"
                      placeholder="e.g. Apple Inc."
                      required
                    />
                  </div>
                </div>
                
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-400 mb-1">Market</label>
                    <input 
                      type="text" 
                      value={newAssetData.market} 
                      onChange={e => setNewAssetData({...newAssetData, market: e.target.value})}
                      className="w-full bg-[#111827] border border-gray-700 rounded-lg px-4 py-2 text-gray-100 focus:outline-none focus:border-blue-500"
                      placeholder="e.g. US Stock"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-400 mb-1">Sector</label>
                    <input 
                      type="text" 
                      value={newAssetData.sector} 
                      onChange={e => setNewAssetData({...newAssetData, sector: e.target.value})}
                      className="w-full bg-[#111827] border border-gray-700 rounded-lg px-4 py-2 text-gray-100 focus:outline-none focus:border-blue-500"
                      placeholder="e.g. Technology"
                      required
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-400 mb-1">Platform</label>
                    <input 
                      type="text" 
                      value={newAssetData.platform} 
                      onChange={e => setNewAssetData({...newAssetData, platform: e.target.value})}
                      className="w-full bg-[#111827] border border-gray-700 rounded-lg px-4 py-2 text-gray-100 focus:outline-none focus:border-blue-500"
                      placeholder="e.g. Interactive Brokers"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-400 mb-1">Currency</label>
                    <select 
                      value={newAssetData.currency} 
                      onChange={e => setNewAssetData({...newAssetData, currency: e.target.value as Currency})}
                      className="w-full bg-[#111827] border border-gray-700 rounded-lg px-4 py-2 text-gray-100 focus:outline-none focus:border-blue-500"
                      required
                    >
                      <option value="USD">USD</option>
                      <option value="HKD">HKD</option>
                      <option value="CNY">CNY</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-400 mb-1">Quantity</label>
                    <input 
                      type="number" 
                      value={newAssetData.quantity} 
                      onChange={e => setNewAssetData({...newAssetData, quantity: e.target.value})}
                      className="w-full bg-[#111827] border border-gray-700 rounded-lg px-4 py-2 text-gray-100 focus:outline-none focus:border-blue-500"
                      placeholder="e.g. 100"
                      required
                      min="0.01"
                      step="any"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-400 mb-1">Cost Price</label>
                    <input 
                      type="number" 
                      value={newAssetData.price} 
                      onChange={e => setNewAssetData({...newAssetData, price: e.target.value})}
                      className="w-full bg-[#111827] border border-gray-700 rounded-lg px-4 py-2 text-gray-100 focus:outline-none focus:border-blue-500"
                      placeholder="e.g. 150.5"
                      required
                      min="0.01"
                      step="any"
                    />
                  </div>
                </div>

                <button 
                  type="submit" 
                  className="w-full py-2.5 mt-4 bg-green-600 hover:bg-green-700 text-white rounded-lg font-medium transition-colors"
                >
                  Add Asset
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Clear Data Modal */}
      {clearDataModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-[#1f2937] rounded-xl p-6 w-full max-w-md border border-gray-700 shadow-2xl">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-xl font-bold text-gray-100 flex items-center">
                <Trash2 className="w-6 h-6 mr-2 text-red-500" />
                Clear All Data
              </h2>
              <button onClick={() => setClearDataModal(false)} className="text-gray-400 hover:text-gray-200">
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="mb-6">
              <p className="text-gray-300">
                Are you absolutely sure you want to clear all data?
              </p>
              <p className="text-red-400 text-sm mt-2 font-medium">
                This action cannot be undone. All your portfolio assets, cash balance, and transaction history will be permanently deleted.
              </p>
            </div>

            <div className="flex gap-3">
              <button 
                onClick={() => setClearDataModal(false)}
                className="flex-1 py-2.5 bg-gray-700 hover:bg-gray-600 text-gray-200 rounded-lg font-medium transition-colors"
              >
                Cancel
              </button>
              <button 
                onClick={() => {
                  persistedDataRef.current = { version: 1, dailyPnLHistory: [] };
                  setPortfolio([]);
                  setCashCNY(0);
                  setBankCashCNY(0);
                  setCashManagementMode('ledger');
                  setCashLedger(null);
                  setMatrixportCashSnapshot(null);
                  setTransactions([]);
                  setGlobalRealizedPnL(0);
                  setDailyPnLHistory([]);
                  setClearDataModal(false);
                }}
                className="flex-1 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-lg font-medium transition-colors"
              >
                Yes, Clear Data
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Change Sector Modal */}
      {sectorModal.isOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-[#1f2937] rounded-xl p-6 w-full max-w-sm border border-gray-700 shadow-2xl">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-xl font-bold text-gray-100 flex items-center">
                <Tag className="w-5 h-5 mr-2 text-blue-500" />
                Change Sector
              </h2>
              <button onClick={() => setSectorModal({isOpen: false, assetId: null})} className="text-gray-400 hover:text-gray-200">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSectorChangeSubmit}>
              <div className="mb-4">
                <label className="block text-sm font-medium text-gray-400 mb-1">
                  Sector Name
                </label>
                <input
                  type="text"
                  value={newSectorName}
                  onChange={e => setNewSectorName(e.target.value)}
                  list="existing-sectors"
                  className="w-full bg-[#111827] border border-gray-700 rounded-lg px-4 py-2 text-gray-100 focus:outline-none focus:border-blue-500"
                  placeholder="e.g. Technology"
                  required
                  autoFocus
                />
                <datalist id="existing-sectors">
                  {sectors.filter(s => s !== 'All').map(sector => (
                    <option key={sector} value={sector} />
                  ))}
                </datalist>
              </div>
              <button
                type="submit"
                className="w-full py-2.5 mt-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium transition-colors"
              >
                Save
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Adjust PnL Modal */}
      {pnlModal.isOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-[#1f2937] rounded-xl p-6 w-full max-w-sm border border-gray-700 shadow-2xl">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-xl font-bold text-gray-100 flex items-center">
                {pnlModal.type === 'add' ? <Plus className="w-5 h-5 mr-2 text-green-500" /> : <Minus className="w-5 h-5 mr-2 text-red-500" />}
                {pnlModal.type === 'add' ? 'Add' : 'Subtract'} Realized PnL
              </h2>
              <button onClick={() => setPnlModal({isOpen: false, assetId: null, type: 'add'})} className="text-gray-400 hover:text-gray-200">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={submitAdjustPnL}>
              <div className="mb-4">
                <label className="block text-sm font-medium text-gray-400 mb-1">
                  Amount ({pnlModal.assetId === 'global' ? 'CNY' : portfolio.find(a => a.id === pnlModal.assetId)?.currency})
                </label>
                <input 
                  type="number" 
                  value={pnlAmount} 
                  onChange={e => setPnlAmount(e.target.value)}
                  className="w-full bg-[#111827] border border-gray-700 rounded-lg px-4 py-2 text-gray-100 focus:outline-none focus:border-blue-500"
                  placeholder="e.g. 500"
                  required
                  min="0.01"
                  step="any"
                  autoFocus
                />
              </div>
              <button 
                type="submit" 
                className={`w-full py-2.5 mt-2 text-white rounded-lg font-medium transition-colors ${pnlModal.type === 'add' ? 'bg-green-600 hover:bg-green-700' : 'bg-red-600 hover:bg-red-700'}`}
              >
                Confirm
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Delete Asset Modal */}
      {deleteAssetModal.isOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-[#1f2937] rounded-xl p-6 w-full max-w-sm border border-gray-700 shadow-2xl">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-xl font-bold text-gray-100 flex items-center">
                <Trash2 className="w-5 h-5 mr-2 text-red-500" />
                Delete Asset
              </h2>
              <button onClick={() => setDeleteAssetModal({isOpen: false, assetId: null})} className="text-gray-400 hover:text-gray-200">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="mb-6">
              <p className="text-gray-300">
                Are you sure you want to remove this asset from your portfolio?
              </p>
            </div>
            <div className="flex gap-3">
              <button 
                onClick={() => setDeleteAssetModal({isOpen: false, assetId: null})}
                className="flex-1 py-2.5 bg-gray-700 hover:bg-gray-600 text-gray-200 rounded-lg font-medium transition-colors"
              >
                Cancel
              </button>
              <button 
                onClick={confirmDeleteAsset}
                className="flex-1 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-lg font-medium transition-colors"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Daily PnL History Ledger Modal */}
      {isDailyPnLHistoryModalOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-[#1f2937] border border-gray-700 rounded-xl p-6 w-full max-w-3xl shadow-2xl flex flex-col max-h-[85vh]">
            <div className="flex justify-between items-center mb-6 border-b border-gray-800 pb-3">
              <div>
                <h3 className="text-xl font-bold text-gray-100 flex items-center">
                  <Activity className="w-5 h-5 mr-2 text-blue-500" />
                  每日盈亏历史台账
                </h3>
                <p className="text-xs text-gray-400 mt-1">
                  Daily P&L History Ledger ({dailyPnLHistory.length} records)
                </p>
              </div>
              <button 
                onClick={() => setIsDailyPnLHistoryModalOpen(false)} 
                className="text-gray-400 hover:text-gray-200 transition-colors p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 pr-1 scrollbar-thin">
              {dailyPnLHistory.length > 0 ? (
                [...dailyPnLHistory].reverse().map(record => {
                  const isDeleted = record.isDeleted === true;
                  const isExpanded = !isDeleted && expandedLedgerDate === record.date;
                  const detailsList = record.details || calculateDailyPnLForDate(record.date).details || [];

                  return (
                    <div 
                      key={record.date} 
                      className={`p-3 rounded-lg border transition-all text-xs flex flex-col ${
                        isDeleted 
                          ? 'bg-gray-950/20 border-dashed border-gray-850/80 opacity-60' 
                          : 'bg-gray-900 border-gray-800 hover:border-gray-700/60'
                      }`}
                    >
                      <div 
                        onClick={() => {
                          if (isDeleted) return;
                          setExpandedLedgerDate(isExpanded ? null : record.date);
                        }}
                        className={`flex justify-between items-center select-none ${isDeleted ? 'cursor-default' : 'cursor-pointer'}`}
                      >
                        <div className="flex items-center space-x-2.5">
                          {!isDeleted ? (
                            isExpanded ? <ChevronUp className="w-4 h-4 text-blue-400 flex-shrink-0" /> : <ChevronDown className="w-4 h-4 text-gray-500 flex-shrink-0" />
                          ) : (
                            <span className="w-2 h-2 rounded-full bg-red-500/40 flex-shrink-0" />
                          )}
                          <div>
                            <div className={`font-semibold text-sm font-mono ${isDeleted ? 'text-gray-500 line-through' : 'text-gray-200'}`}>{record.date}</div>
                            <div className="text-[10px] text-gray-400 mt-0.5">
                              {isDeleted ? (
                                <span className="text-red-400/80 font-medium">已删除该日历史交易，直方图中已将其剔除</span>
                              ) : (
                                <>账户总值 (附带现金): <span className="font-semibold text-gray-300 font-mono">{formatCurrency(record.portfolioValue)}</span></>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center space-x-4 text-right">
                          <span className={`font-semibold text-sm ${isDeleted ? 'text-gray-500 line-through' : record.dailyPnLCNY >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                            {record.dailyPnLCNY >= 0 ? '+' : ''}{record.dailyPnLCNY.toFixed(2)}
                            <div className="text-[10px] font-normal text-gray-400 text-right mt-0.5">
                              {record.dailyReturnPercent >= 0 ? '+' : ''}{record.dailyReturnPercent.toFixed(2)}%
                            </div>
                          </span>
                          {isDeleted ? (
                            <button
                              onClick={async (e) => {
                                e.stopPropagation();
                                try {
                                  setDailyPnLHistory(prev => {
                                    const updated = prev.map(r => r.date === record.date ? { ...r, isDeleted: false } : r);
                                    return updated;
                                  });
                                } catch (err) {
                                  console.error("Undo restore failed:", err);
                                }
                              }}
                              className="px-2.5 py-1.5 bg-blue-600/20 hover:bg-blue-600/35 border border-blue-500/30 hover:border-blue-500/50 text-blue-400 rounded text-[11px] font-semibold transition-colors flex items-center space-x-1"
                              title="Undo Delete"
                            >
                              <RefreshCw className="w-3 h-3 text-blue-400" />
                              <span>撤销</span>
                            </button>
                          ) : (
                            <button
                              onClick={async (e) => {
                                e.stopPropagation();
                                try {
                                  setDailyPnLHistory(prev => {
                                    const updated = prev.map(r => r.date === record.date ? { ...r, isDeleted: true } : r);
                                    return updated;
                                  });
                                  if (isExpanded) setExpandedLedgerDate(null);
                                } catch (e) {
                                  console.error('Failed to delete history record', e);
                                }
                              }}
                              className="p-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 hover:text-red-300 rounded transition-colors flex-shrink-0"
                              title="Delete Record"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="mt-4 p-3 bg-gray-950/40 border border-gray-800/80 rounded-lg space-y-3 pt-4">
                          <div className="flex justify-between items-center pb-2 border-b border-gray-800/70">
                            <span className="text-gray-300 font-semibold text-xs">单只股票当日盈亏计算明细：</span>
                            <button
                              onClick={async (e) => {
                                e.stopPropagation();
                                try {
                                  const calculated = calculateDailyPnLForDate(record.date);
                                  const freshRecord = {
                                    ...calculated,
                                    portfolioValue: record.portfolioValue,
                                    cashValueCNY: record.portfolioValue - calculated.securitiesValueCNY,
                                    isEstimated: false,
                                  };
                                  setDailyPnLHistory(prev => prev.map(r => r.date === record.date ? freshRecord : r));
                                } catch(err) {
                                  console.error(err);
                                }
                              }}
                              className="px-2 py-1 bg-blue-600/20 hover:bg-blue-600/35 text-blue-400 border border-blue-500/30 hover:border-blue-500/50 rounded text-[10px] font-medium transition-all"
                            >
                              重算盈亏明细（保留总资产）
                            </button>
                          </div>
                          
                          <div className="text-[10px] text-gray-400 space-y-1 bg-gray-900/30 p-2 rounded border border-gray-800/40">
                            <p>公式: <code className="text-yellow-500/90 font-mono">股票当日盈亏 = (结算数量 × 今收盘价 × 汇率) - (起始数量 × 昨收盘价 × 汇率) - 当日净买入流出</code></p>
                            <p className="text-gray-500">注：若昨收价缺失(或未获取)，系统会自动默认取用最新行情价作为昨收基准(使该股日盈亏置0)，从而杜绝错用历史买入成本价计算日盈亏而引发的虚假数字跳跃问题。</p>
                          </div>

                          <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse text-[10.5px]">
                              <thead>
                                <tr className="border-b border-gray-800/60 text-gray-400 font-medium">
                                  <th className="py-1.5 px-1 whitespace-nowrap">股票代码/名称</th>
                                  <th className="py-1.5 px-1 text-right whitespace-nowrap">交易日仓位分布</th>
                                  <th className="py-1.5 px-1 text-right whitespace-nowrap">昨收盘价</th>
                                  <th className="py-1.5 px-1 text-right whitespace-nowrap">结算单价</th>
                                  <th className="py-1.5 px-1 text-right whitespace-nowrap">日净买入价额</th>
                                  <th className="py-1.5 px-1 text-right whitespace-nowrap">外汇比率</th>
                                  <th className="py-1.5 px-1 text-right text-gray-200 font-semibold whitespace-nowrap animate-pulse">当日贡献(CNY)</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-gray-800/30">
                                {detailsList.map((detail: any, i: number) => {
                                  const isClosed = detail.isAssetClosedBeforeTarget;
                                  return (
                                    <tr key={i} className="hover:bg-gray-850/50 transition-colors">
                                      <td className="py-2 px-1 font-medium text-gray-300">
                                        <div className="font-mono text-xs">{detail.ticker}</div>
                                        <div className="text-[9.5px] text-gray-500 truncate max-w-[110px]">{detail.name}</div>
                                      </td>
                                      <td className="py-2 px-1 text-right text-gray-400 font-mono">
                                        {detail.startingQty} ➔ {detail.currentQty}
                                        {detail.netQtyChange !== 0 && (
                                          <span className="text-[9px] text-blue-400 ml-1 font-sans">
                                            ({detail.netQtyChange > 0 ? '+' : ''}{detail.netQtyChange})
                                          </span>
                                        )}
                                      </td>
                                      <td className="py-2 px-1 text-right text-gray-400 font-mono">
                                        {detail.currency} {detail.previousClose.toFixed(2)}
                                      </td>
                                      <td className="py-2 px-1 text-right text-gray-400 font-mono">
                                        {detail.currency} {detail.currentPrice.toFixed(2)}
                                      </td>
                                      <td className="py-2 px-1 text-right text-gray-400 font-mono">
                                        {detail.netInflowCNY !== 0 ? (
                                          <span className="text-amber-500/80">
                                            {detail.netInflowCNY > 0 ? '+' : ''}{(detail.netInflowCNY).toFixed(2)}
                                          </span>
                                        ) : '0.00'}
                                      </td>
                                      <td className="py-2 px-1 text-right text-gray-400 font-mono">
                                        {detail.rate.toFixed(4)}
                                      </td>
                                      <td className={`py-2 px-1 text-right font-bold font-mono ${detail.assetDailyPnLCNY >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                                        {isClosed ? (
                                          <span className="text-gray-500 text-[9.5px] font-normal">休市休交易 (0.00)</span>
                                        ) : (
                                          <>
                                            {detail.assetDailyPnLCNY >= 0 ? '+' : ''}
                                            {detail.assetDailyPnLCNY.toFixed(2)}
                                          </>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              ) : (
                <div className="text-center py-12 text-xs text-gray-500">
                  暂无历史数据纪录
                </div>
              )}
            </div>

            <div className="mt-6 border-t border-gray-800 pt-4 flex justify-end">
              <button
                onClick={() => setIsDailyPnLHistoryModalOpen(false)}
                className="px-5 py-2 bg-gray-700 hover:bg-gray-600 text-gray-200 rounded-lg text-sm font-medium transition-colors"
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
