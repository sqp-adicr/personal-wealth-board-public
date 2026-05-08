import React, { useMemo, useState, useEffect } from 'react';
import { 
  PieChart, Pie, Cell, 
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ReferenceLine
} from 'recharts';
import { TrendingUp, TrendingDown, DollarSign, Wallet, Activity, Briefcase, LayoutDashboard, Settings, RefreshCw, Plus, Minus, X, ArrowUpDown, ArrowUp, ArrowDown, History, Trash2, Edit2, Tag, LogOut } from 'lucide-react';
import { auth, db, loginWithGoogle, logout, handleFirestoreError, OperationType } from './firebase';
import { onAuthStateChanged, User } from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';

// --- Hardcoded Data ---
type Currency = 'USD' | 'HKD' | 'CNY';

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
}

export interface Transaction {
  id: string;
  timestamp: number;
  type: 'buy' | 'sell';
  assetId: string;
  assetName: string;
  qty: number;
  price: number;
  currency: Currency;
  realizedPnL: number;
  oldCostPrice: number;
  oldQuantity: number;
  isUndone: boolean;
}

const INITIAL_PORTFOLIO: Asset[] = [];

const COLORS = ['#3b82f6', '#ef4444', '#eab308', '#22c55e', '#a855f7', '#ec4899', '#14b8a6'];

const formatCurrency = (val: number, currency: string = 'CNY') => {
  return new Intl.NumberFormat('zh-CN', { style: 'currency', currency, maximumFractionDigits: 0 }).format(val);
};

const formatPercent = (val: number) => {
  return `${val > 0 ? '+' : ''}${val.toFixed(2)}%`;
};

export default function App() {
  const [livePrices, setLivePrices] = useState<Record<string, { price: number, previousClose: number }>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [selectedSector, setSelectedSector] = useState<string>('All');
  const [pnlChartType, setPnlChartType] = useState<'daily' | 'total'>('daily');
  const [allocationView, setAllocationView] = useState<'sector' | 'currency'>('sector');

  const [portfolio, setPortfolio] = useState<Asset[]>([]);
  const [exchangeRates, setExchangeRates] = useState<Record<string, number>>({ USD: 6.83, HKD: 0.88, CNY: 1 });
  const [cashCNY, setCashCNY] = useState<number>(0);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [globalRealizedPnL, setGlobalRealizedPnL] = useState<number>(0);
  const [isDataLoaded, setIsDataLoaded] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authInitialized, setAuthInitialized] = useState(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthInitialized(true);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    const fetchRates = async () => {
      try {
        const res = await fetch('/api/rates');
        if (res.ok) {
          const data = await res.json();
          setExchangeRates(data);
        }
      } catch (e) {
        console.error('Failed to fetch exchange rates', e);
      }
    };
    fetchRates();

    const loadData = async () => {
      if (!authInitialized) return;
      
      if (!user) {
        setIsDataLoaded(false);
        return;
      }

      try {
        const userDocRef = doc(db, 'users', user.uid);
        const userDoc = await getDoc(userDocRef);
        
        let dataToSet = null;
        if (userDoc.exists()) {
           dataToSet = userDoc.data();
        } else {
           // Fallback to localStorage migration if backend is empty
           const savedPortfolio = localStorage.getItem('portfolio');
           const savedCash = localStorage.getItem('cashCNY');
           const savedTx = localStorage.getItem('transactions');
           const savedGlobalPnL = localStorage.getItem('globalRealizedPnL');
           
           if (savedPortfolio && savedCash) {
             dataToSet = {
               portfolio: JSON.parse(savedPortfolio),
               cashCNY: parseFloat(savedCash),
               transactions: savedTx ? JSON.parse(savedTx) : [],
               globalRealizedPnL: savedGlobalPnL ? parseFloat(savedGlobalPnL) : 0
             };
           }
        }

        if (dataToSet) {
           setPortfolio(dataToSet.portfolio || INITIAL_PORTFOLIO);
           setCashCNY(dataToSet.cashCNY !== undefined ? dataToSet.cashCNY : 0);
           setTransactions(dataToSet.transactions || []);
           setGlobalRealizedPnL(dataToSet.globalRealizedPnL || 0);
        } else {
           setPortfolio(INITIAL_PORTFOLIO);
           setCashCNY(0);
           setTransactions([]);
           setGlobalRealizedPnL(0);
        }
        setIsDataLoaded(true);
      } catch (e) {
         handleFirestoreError(e, OperationType.GET, `users/${user?.uid}`);
      }
    };
    loadData();
  }, [user, authInitialized]);

  useEffect(() => {
    if (!isDataLoaded || !user) return;
    
    // Save to Firebase backend
    const saveData = async () => {
      try {
        await setDoc(doc(db, 'users', user.uid), {
          portfolio,
          cashCNY,
          transactions,
          globalRealizedPnL
        });
      } catch (e) {
        handleFirestoreError(e, OperationType.UPDATE, `users/${user.uid}`);
      }
    };
    saveData();
    
    // Keep saving to localStorage as a backup
    localStorage.setItem('portfolio', JSON.stringify(portfolio));
    localStorage.setItem('cashCNY', cashCNY.toString());
    localStorage.setItem('transactions', JSON.stringify(transactions));
    localStorage.setItem('globalRealizedPnL', globalRealizedPnL.toString());
  }, [portfolio, cashCNY, transactions, globalRealizedPnL, isDataLoaded, user]);
  const [tradeModal, setTradeModal] = useState<{isOpen: boolean, type: 'buy'|'sell', assetId: string | null}>({isOpen: false, type: 'buy', assetId: null});
  const [tradeQty, setTradeQty] = useState<string>('');
  const [tradePrice, setTradePrice] = useState<string>('');
  const [cashModal, setCashModal] = useState<{isOpen: boolean, type: 'deposit'|'withdraw'}>({isOpen: false, type: 'deposit'});
  const [cashAmount, setCashAmount] = useState<string>('');
  const [sortConfig, setSortConfig] = useState<{ key: string; direction: 'asc' | 'desc' } | null>(null);
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [newAssetModal, setNewAssetModal] = useState(false);
  const [clearDataModal, setClearDataModal] = useState(false);
  const [pnlModal, setPnlModal] = useState<{isOpen: boolean, assetId: string | null, type: 'add'|'subtract'}>({isOpen: false, assetId: null, type: 'add'});
  const [pnlAmount, setPnlAmount] = useState<string>('');
  const [sectorModal, setSectorModal] = useState<{isOpen: boolean, assetId: string | null}>({isOpen: false, assetId: null});
  const [newSectorName, setNewSectorName] = useState<string>('');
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

  const sectors = useMemo(() => ['All', ...Array.from(new Set(portfolio.map(a => a.sector)))], [portfolio]);

  const fetchPrices = async () => {
    setIsLoading(true);
    try {
      const tickers = portfolio.map(a => a.ticker).join(',');
      if (!tickers) {
        setIsLoading(false);
        return;
      }
      const response = await fetch(`/api/prices?tickers=${encodeURIComponent(tickers)}`);
      if (response.ok) {
        const data = await response.json();
        setLivePrices(data);
        setLastUpdated(new Date());
      } else {
        console.error("Failed to fetch prices, status:", response.status);
      }
    } catch (error) {
      console.error("Failed to fetch live prices", error);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isDataLoaded) {
      fetchPrices();
      const interval = setInterval(fetchPrices, 3600000); // Refresh every hour (60 * 60 * 1000 ms)
      return () => clearInterval(interval);
    }
  }, [isDataLoaded]);

  const processedData = useMemo(() => {
    let totalCost = 0;
    let totalValue = 0;
    let totalDailyPnL = 0;
    let totalPreviousValue = 0;
    let totalRealizedPnL = 0;

    const assets = portfolio.map(asset => {
      const rate = exchangeRates[asset.currency] || 1;
      const marketData = livePrices[asset.ticker];
      
      // Use live price if available, otherwise fallback to cost price
      const currentPrice = marketData?.price || asset.costPrice;
      const previousClose = marketData?.previousClose || asset.costPrice;
      
      const costValueCNY = asset.quantity * asset.costPrice * rate;
      const currentValueCNY = asset.quantity * currentPrice * rate;
      const previousValueCNY = asset.quantity * previousClose * rate;
      
      const unrealizedPnLCNY = currentValueCNY - costValueCNY;
      const realizedPnLCNY = (asset.realizedPnL || 0) * rate;
      const pnlCNY = unrealizedPnLCNY; // Do not include realized PnL
      
      const pnlPercent = asset.quantity > 0 && costValueCNY > 0 ? (unrealizedPnLCNY / costValueCNY) * 100 : 0;
      
      const dailyPnLCNY = asset.quantity > 0 ? currentValueCNY - previousValueCNY : 0;
      const dailyReturnPercent = asset.quantity > 0 && previousValueCNY > 0 ? (dailyPnLCNY / previousValueCNY) * 100 : 0;

      totalCost += costValueCNY;
      totalValue += currentValueCNY;
      totalDailyPnL += dailyPnLCNY;
      totalPreviousValue += previousValueCNY;
      totalRealizedPnL += realizedPnLCNY;

      return {
        ...asset,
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
        unrealizedPnLCNY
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

    const totalCashCNY = cashCNY;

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
  }, [livePrices, portfolio, cashCNY]);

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

    setCashCNY(prev => cashModal.type === 'deposit' ? prev + amount : Math.max(0, prev - amount));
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
      isUndone: false
    };

    if (tradeModal.type === 'buy') {
      const totalCost = (updatedAsset.quantity * updatedAsset.costPrice) + (qty * price);
      updatedAsset.quantity += qty;
      updatedAsset.costPrice = totalCost / updatedAsset.quantity;
      
      const costInCNY = qty * price * (exchangeRates[updatedAsset.currency] || 1);
      setCashCNY(prev => prev - costInCNY);
      
    } else {
      const sellQty = transaction.qty;
      const realized = (price - updatedAsset.costPrice) * sellQty;
      transaction.realizedPnL = realized;
      updatedAsset.realizedPnL = (updatedAsset.realizedPnL || 0) + realized;
      updatedAsset.quantity -= sellQty;
      
      if (updatedAsset.quantity === 0) {
        updatedAsset.costPrice = 0;
      }

      const revenueInCNY = sellQty * price * (exchangeRates[updatedAsset.currency] || 1);
      setCashCNY(prev => prev + revenueInCNY);
    }

    newPortfolio[assetIndex] = updatedAsset;
    setPortfolio(newPortfolio);
    setTransactions(prev => [transaction, ...prev]);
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
    const existingAssetIndex = portfolio.findIndex(a => a.ticker.toUpperCase() === inputTicker);

    let transaction: Transaction;
    let costInCNY = 0;
    let newPortfolio = [...portfolio];

    if (existingAssetIndex >= 0) {
      // Merge with existing asset
      const updatedAsset = { ...newPortfolio[existingAssetIndex] };
      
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
        isUndone: false
      };

      const totalCost = (updatedAsset.quantity * updatedAsset.costPrice) + (qty * price);
      updatedAsset.quantity += qty;
      updatedAsset.costPrice = totalCost / updatedAsset.quantity;
      
      costInCNY = qty * price * (exchangeRates[updatedAsset.currency] || 1);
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
        realizedPnL: 0
      };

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
        isUndone: false
      };

      costInCNY = qty * price * (exchangeRates[newAsset.currency] || 1);
      newPortfolio.push(newAsset);
    }

    setCashCNY(prev => prev - costInCNY);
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
      
      const costInCNY = tx.qty * tx.price * (exchangeRates[updatedAsset.currency] || 1);
      setCashCNY(prev => prev + costInCNY);
    } else {
      // Reverse SELL
      updatedAsset.quantity += tx.qty;
      if (updatedAsset.quantity === tx.qty) {
        updatedAsset.costPrice = tx.oldCostPrice;
      }
      updatedAsset.realizedPnL = (updatedAsset.realizedPnL || 0) - tx.realizedPnL;

      const revenueInCNY = tx.qty * tx.price * (exchangeRates[updatedAsset.currency] || 1);
      setCashCNY(prev => prev - revenueInCNY);
    }

    newPortfolio[assetIndex] = updatedAsset;
    setPortfolio(newPortfolio);
    setTransactions(prev => prev.map(t => t.id === txId ? { ...t, isUndone: true } : t));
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
    
    if (pnlModal.assetId === 'global') {
      setGlobalRealizedPnL(prev => prev + finalAmount);
      setCashCNY(prev => prev + finalAmount);
    } else {
      const asset = portfolio.find(a => a.id === pnlModal.assetId);
      if (asset) {
        const rate = exchangeRates[asset.currency] || 1;
        setCashCNY(prev => prev + (finalAmount * rate));
      }
      setPortfolio(prev => prev.map(a => {
        if (a.id === pnlModal.assetId) {
          return { ...a, realizedPnL: (a.realizedPnL || 0) + finalAmount };
        }
        return a;
      }));
    }
    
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

  if (!authInitialized) {
    return (
      <div className="min-h-screen bg-[#0B1120] text-slate-300 font-sans flex items-center justify-center">
        <RefreshCw className="w-8 h-8 animate-spin text-blue-500" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-[#0B1120] text-slate-300 font-sans flex items-center justify-center">
        <div className="bg-[#111827] border border-gray-800 rounded-xl p-8 max-w-sm w-full text-center shadow-2xl">
          <div className="mx-auto w-16 h-16 bg-blue-500/10 rounded-full flex items-center justify-center mb-6">
            <LayoutDashboard className="w-8 h-8 text-blue-500" />
          </div>
          <h1 className="text-2xl font-bold text-gray-100 mb-2">Welcome Back</h1>
          <p className="text-gray-400 mb-8">Sign in to sync and protect your personal wealth dashboard.</p>
          <button 
            onClick={loginWithGoogle}
            className="w-full flex items-center justify-center py-3 bg-white text-gray-900 rounded-lg font-medium hover:bg-gray-100 transition-colors"
          >
            <svg className="w-5 h-5 mr-3" viewBox="0 0 24 24">
              <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
              <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
              <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
              <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
            </svg>
            Sign in with Google
          </button>
        </div>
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
        <div className="flex items-center space-x-4">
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
            onClick={fetchPrices}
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
          <button 
            onClick={logout}
            className="p-2 text-gray-400 hover:text-red-400 hover:bg-gray-800 rounded-lg transition-colors"
            title="Sign Out"
          >
            <LogOut className="w-5 h-5" />
          </button>
        </div>
      </header>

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
            <div className="text-3xl font-bold text-gray-100">{formatCurrency(processedData.totalValue)}</div>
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
          <div className="flex justify-between items-start mb-4">
            <h3 className="text-gray-400 text-sm font-medium">Available Cash (CNY)</h3>
            <div className="flex items-center space-x-2">
              <div className="flex space-x-1 opacity-100 md:opacity-0 group-hover:opacity-100 transition-opacity">
                <button onClick={() => openCashModal('deposit')} className="p-2 md:p-1 bg-green-500/10 text-green-500 rounded hover:bg-green-500/20 transition-colors" title="Deposit">
                  <Plus className="w-4 h-4" />
                </button>
                <button onClick={() => openCashModal('withdraw')} className="p-2 md:p-1 bg-red-500/10 text-red-500 rounded hover:bg-red-500/20 transition-colors" title="Withdraw">
                  <Minus className="w-4 h-4" />
                </button>
              </div>
              <div className="p-2 bg-gray-800 rounded-lg hidden sm:block">
                <Wallet className="w-5 h-5 text-gray-400" />
              </div>
            </div>
          </div>
          <div>
            <div className="text-3xl font-bold text-gray-100">{formatCurrency(cashCNY)}</div>
          </div>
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
          <div className="flex justify-between items-center mb-6">
            <h3 className="text-lg font-semibold text-gray-200">PnL by Asset (CNY)</h3>
            <div className="flex bg-gray-800 rounded-lg p-1">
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
            </div>
          </div>
          <div className="h-[300px]">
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
            <p className="text-sm text-gray-500 mt-1">Hardcoded cost basis and current market prices.</p>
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
                    <div className="flex items-center justify-end">Rlz PnL (¥) {renderSortIcon('realizedPnLCNY')}</div>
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
                            <div className="text-xs text-gray-500">{asset.ticker}</div>
                          </div>
                        </div>
                        <div className="flex space-x-1 ml-4 opacity-100 md:opacity-0 group-hover:opacity-100 transition-opacity">
                          <button onClick={() => openTradeModal('buy', asset.id)} className="p-2 md:p-1 bg-green-500/10 text-green-500 rounded hover:bg-green-500/20 transition-colors" title="Buy">
                            <Plus className="w-4 h-4" />
                          </button>
                          <button onClick={() => openTradeModal('sell', asset.id)} className="p-2 md:p-1 bg-red-500/10 text-red-500 rounded hover:bg-red-500/20 transition-colors disabled:opacity-50 disabled:cursor-not-allowed" disabled={asset.quantity === 0} title="Sell">
                            <Minus className="w-4 h-4" />
                          </button>
                          {asset.quantity === 0 && (
                            <button onClick={() => handleDeleteAsset(asset.id)} className="p-2 md:p-1 bg-gray-500/10 text-gray-400 rounded hover:bg-red-500/20 hover:text-red-500 transition-colors" title="Delete Asset">
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-2 md:px-3 py-4 whitespace-nowrap">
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
                    </td>
                    <td className="px-2 md:px-3 py-4 text-right font-medium whitespace-nowrap">{asset.quantity === 0 ? '0' : asset.quantity}</td>
                    <td className="px-2 md:px-3 py-4 text-right whitespace-nowrap">{asset.quantity === 0 ? 'N/A' : `${asset.costPrice.toFixed(2)} `}<span className="text-xs text-gray-500">{asset.quantity === 0 ? '' : asset.currency}</span></td>
                    <td className="px-2 md:px-3 py-4 text-right whitespace-nowrap">{asset.quantity === 0 ? 'N/A' : `${asset.currentPrice.toFixed(2)} `}<span className="text-xs text-gray-500">{asset.quantity === 0 ? '' : asset.currency}</span></td>
                    <td className="px-2 md:px-3 py-4 text-right text-gray-200 font-medium whitespace-nowrap">{asset.quantity === 0 ? '0.00' : formatCurrency(asset.costValueCNY)}</td>
                    <td className="px-2 md:px-3 py-4 text-right text-gray-200 font-medium whitespace-nowrap">{asset.quantity === 0 ? '0.00' : formatCurrency(asset.currentValueCNY)}</td>
                    <td className={`px-2 md:px-3 py-4 text-right font-medium whitespace-nowrap ${asset.dailyPnLCNY >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                      {asset.quantity === 0 ? '0.00' : `${asset.dailyPnLCNY > 0 ? '+' : ''}${formatCurrency(asset.dailyPnLCNY)}`}
                    </td>
                    <td className={`px-2 md:px-3 py-4 text-right font-medium whitespace-nowrap ${asset.dailyReturnPercent >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                      {asset.quantity === 0 ? 'N/A' : formatPercent(asset.dailyReturnPercent)}
                    </td>
                    <td className={`px-2 md:px-3 py-4 text-right font-medium whitespace-nowrap ${asset.unrealizedPnLCNY >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                      {asset.unrealizedPnLCNY > 0 ? '+' : ''}{formatCurrency(asset.unrealizedPnLCNY)}
                    </td>
                    <td className={`px-2 md:px-3 py-4 text-right font-medium whitespace-nowrap ${asset.pnlPercent >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                      {asset.quantity === 0 ? 'N/A' : formatPercent(asset.pnlPercent)}
                    </td>
                    <td className={`px-2 md:px-3 py-4 text-right font-medium whitespace-nowrap`}>
                      <div className="flex items-center justify-end space-x-2">
                        <span className={`${asset.realizedPnLCNY >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                          {asset.realizedPnLCNY > 0 ? '+' : ''}{formatCurrency(asset.realizedPnLCNY)}
                        </span>
                        <div className="flex flex-col space-y-1 opacity-100 md:opacity-0 group-hover:opacity-100 transition-opacity">
                          <button onClick={() => setPnlModal({isOpen: true, assetId: asset.id, type: 'add'})} className="text-gray-400 hover:text-green-400 bg-gray-800 rounded p-0.5" title="Add Realized PnL">
                            <Plus className="w-3 h-3" />
                          </button>
                          <button onClick={() => setPnlModal({isOpen: true, assetId: asset.id, type: 'subtract'})} className="text-gray-400 hover:text-red-400 bg-gray-800 rounded p-0.5" title="Subtract Realized PnL">
                            <Minus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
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
                          <span className={`px-2 py-1 rounded-full text-xs font-medium ${tx.type === 'buy' ? 'bg-green-500/10 text-green-400' : 'bg-red-500/10 text-red-400'}`}>
                            {tx.type.toUpperCase()}
                          </span>
                        </td>
                        <td className="px-6 py-4 text-right text-gray-300">
                          {tx.qty}
                        </td>
                        <td className="px-6 py-4 text-right text-gray-300">
                          {formatCurrency(tx.price, tx.currency)}
                        </td>
                        <td className="px-6 py-4 text-right text-gray-300">
                          {formatCurrency(tx.qty * tx.price, tx.currency)}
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
                    min="1"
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
                {cashModal.type === 'deposit' ? 'Deposit' : 'Withdraw'} CNY
              </h3>
              <button onClick={() => setCashModal({isOpen: false, type: 'deposit'})} className="text-gray-400 hover:text-gray-200 transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCashSubmit}>
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-400 mb-1">Amount</label>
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
                  setPortfolio([]);
                  setCashCNY(0);
                  setTransactions([]);
                  setGlobalRealizedPnL(0);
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

    </div>
  );
}
