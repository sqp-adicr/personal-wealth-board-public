import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  Building2,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  Clock3,
  FileCheck2,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import './watchlist.css';

type Company = {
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

type Fund = {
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
  sourceAsOf: string;
  generatedAt: string;
  lastCheckedAt: string | null;
  lastCheckSummary?: {
    checked: number;
    newlyPublished: number;
    newlyEvaluated?: number;
    needsConfirmation: number;
    errors: number;
  } | null;
  companies: Company[];
  funds: Fund[];
};

type DateSort = 'none' | 'asc' | 'desc';

const ratingTone = (rating: string) => {
  if (rating.includes('大幅超出')) return 'rating rating--great';
  if (rating.includes('小幅超出')) return 'rating rating--positive';
  if (rating.includes('符合预期')) return 'rating rating--meet';
  if (rating.includes('大幅低于')) return 'rating rating--bad';
  if (rating.includes('小幅低于')) return 'rating rating--warning';
  if (rating.includes('待确认') || rating.includes('待评价')) return 'rating rating--attention';
  return 'rating rating--pending';
};

const statusTone = (status: string) => {
  if (status.includes('已发布')) return 'status status--released';
  if (status.includes('已确认')) return 'status status--confirmed';
  if (status.includes('待确认')) return 'status status--attention';
  if (status.includes('市场排期')) return 'status status--scheduled';
  return 'status status--neutral';
};

const formatDateTime = (value: string | null) => {
  if (!value) return '尚未自动核对';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
};

const isUpcoming = (company: Company, days = 7) => {
  if (!company.scheduledDate || company.status.includes('已发布')) return false;
  const target = new Date(`${company.scheduledDate}T23:59:59+08:00`).getTime();
  const now = Date.now();
  return target >= now - 24 * 60 * 60 * 1000 && target <= now + days * 24 * 60 * 60 * 1000;
};

const SourceLink = ({ href, children }: { href: string; children: string }) => {
  if (!href || !/^https?:\/\//i.test(href)) return null;
  return (
    <a href={href} target="_blank" rel="noreferrer" className="source-link">
      {children}<ArrowUpRight size={13} aria-hidden="true" />
    </a>
  );
};

export default function WatchlistPage() {
  const [data, setData] = useState<WatchlistData | null>(null);
  const [activeTab, setActiveTab] = useState<'companies' | 'funds'>('companies');
  const [search, setSearch] = useState('');
  const [ratingFilter, setRatingFilter] = useState('全部评价');
  const [statusFilter, setStatusFilter] = useState('全部状态');
  const [dateSort, setDateSort] = useState<DateSort>('none');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    const response = await fetch('/api/watchlist', { cache: 'no-store' });
    if (!response.ok) throw new Error('暂时无法读取财报 Watchlist。');
    setData(await response.json());
  };

  useEffect(() => {
    load()
      .catch((err) => setError(err instanceof Error ? err.message : '加载失败'))
      .finally(() => setLoading(false));
  }, []);

  const refresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      const response = await fetch('/api/watchlist/refresh', { method: 'POST' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '自动核对失败。');
      setData(result.data ?? result);
    } catch (err) {
      setError(err instanceof Error ? err.message : '自动核对失败。');
    } finally {
      setRefreshing(false);
    }
  };

  const ratingOptions = useMemo(() => {
    const values = Array.from(new Set((data?.companies ?? []).map((item) => item.rating).filter(Boolean)));
    return ['全部评价', ...values];
  }, [data]);

  const statusOptions = useMemo(() => {
    const values = Array.from(new Set((data?.companies ?? []).map((item) => item.status).filter(Boolean)));
    return ['全部状态', ...values];
  }, [data]);

  const visibleCompanies = useMemo(() => {
    const term = search.trim().toLowerCase();
    const filtered = (data?.companies ?? []).filter((company) => {
      const matchesTerm = !term || [company.ticker, company.name, company.business]
        .some((value) => value.toLowerCase().includes(term));
      const matchesRating = ratingFilter === '全部评价' || company.rating === ratingFilter;
      const matchesStatus = statusFilter === '全部状态' || company.status === statusFilter;
      return matchesTerm && matchesRating && matchesStatus;
    });

    return filtered
      .map((company, originalIndex) => ({ company, originalIndex }))
      .sort((left, right) => {
        const leftReleased = left.company.status.includes('已发布');
        const rightReleased = right.company.status.includes('已发布');
        if (leftReleased !== rightReleased) return leftReleased ? -1 : 1;
        if (dateSort === 'none') return left.originalIndex - right.originalIndex;

        const leftDate = left.company.scheduledDate
          ? Date.parse(`${left.company.scheduledDate}T12:00:00Z`)
          : Number.NaN;
        const rightDate = right.company.scheduledDate
          ? Date.parse(`${right.company.scheduledDate}T12:00:00Z`)
          : Number.NaN;
        if (!Number.isFinite(leftDate) && !Number.isFinite(rightDate)) return left.originalIndex - right.originalIndex;
        if (!Number.isFinite(leftDate)) return 1;
        if (!Number.isFinite(rightDate)) return -1;

        const dateDifference = dateSort === 'asc'
          ? leftDate - rightDate
          : rightDate - leftDate;
        return dateDifference || left.originalIndex - right.originalIndex;
      })
      .map(({ company }) => company);
  }, [data, search, ratingFilter, statusFilter, dateSort]);

  const cycleDateSort = () => {
    setDateSort((current) => current === 'none' ? 'asc' : current === 'asc' ? 'desc' : 'none');
  };

  const dateSortLabel = dateSort === 'asc'
    ? '发布日期：早到晚'
    : dateSort === 'desc'
      ? '发布日期：晚到早'
      : '发布日期：初始顺序';

  const dateSortIcon = dateSort === 'asc'
    ? <ArrowUp size={13} aria-hidden="true" />
    : dateSort === 'desc'
      ? <ArrowDown size={13} aria-hidden="true" />
      : <ArrowUpDown size={13} aria-hidden="true" />;

  const visibleFunds = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (data?.funds ?? []).filter((fund) => !term || [fund.ticker, fund.name, fund.business]
      .some((value) => value.toLowerCase().includes(term)));
  }, [data, search]);

  const summary = useMemo(() => {
    const companies = data?.companies ?? [];
    return {
      released: companies.filter((item) => item.status.includes('已发布')).length,
      upcoming: companies.filter((item) => isUpcoming(item)).length,
      waiting: companies.filter((item) => item.rating.includes('待发布') || item.rating.includes('待评价')).length,
      attention: companies.filter((item) => item.status.includes('待确认')).length,
    };
  }, [data]);

  return (
    <div className="watchlist-page">
      <div className="watchlist-shell">
        <nav className="watchlist-nav" aria-label="主导航">
          <div className="watchlist-brand">
            <span className="watchlist-brand__mark"><FileCheck2 size={19} /></span>
            <span>Earnings Watchlist</span>
          </div>
          <div className="watchlist-nav__actions">
            <span className="private-badge"><ShieldCheck size={14} /> Mac mini 私有看板</span>
          </div>
        </nav>

        <header className="watchlist-hero">
          <div>
            <p className="eyebrow">EARNINGS INTELLIGENCE</p>
            <h1>财报 Watchlist</h1>
            <p className="watchlist-hero__copy">
              把公司业务、财报排期、结果评价和判断依据集中到一个持续更新的视图。
            </p>
          </div>
          <div className="refresh-panel">
            <div>
              <span className="refresh-panel__label">最近自动核对</span>
              <strong>{formatDateTime(data?.lastCheckedAt ?? null)}</strong>
              <small>系统每 24 小时自动运行一次</small>
            </div>
            <button type="button" onClick={refresh} disabled={refreshing || loading} className="refresh-button">
              <RefreshCw size={17} className={refreshing ? 'is-spinning' : ''} />
              {refreshing ? '正在核对' : '立即核对'}
            </button>
          </div>
        </header>

        {error && <div className="watchlist-error" role="alert">{error}</div>}

        <section className="summary-grid" aria-label="财报摘要">
          <article className="summary-card summary-card--blue">
            <span className="summary-card__icon"><FileCheck2 size={20} /></span>
            <div><strong>{summary.released}</strong><span>已发布财报</span></div>
          </article>
          <article className="summary-card summary-card--amber">
            <span className="summary-card__icon"><CalendarClock size={20} /></span>
            <div><strong>{summary.upcoming}</strong><span>未来 7 天</span></div>
          </article>
          <article className="summary-card summary-card--slate">
            <span className="summary-card__icon"><Clock3 size={20} /></span>
            <div><strong>{summary.waiting}</strong><span>等待发布/评价</span></div>
          </article>
          <article className="summary-card summary-card--rose">
            <span className="summary-card__icon"><CheckCircle2 size={20} /></span>
            <div><strong>{summary.attention}</strong><span>需要确认</span></div>
          </article>
        </section>

        <section className="watchlist-panel">
          <div className="watchlist-toolbar">
            <div className="watchlist-tabs" role="tablist" aria-label="Watchlist 类型">
              <button type="button" className={activeTab === 'companies' ? 'is-active' : ''} onClick={() => setActiveTab('companies')}>
                公司 <span>{data?.companies.length ?? 0}</span>
              </button>
              <button type="button" className={activeTab === 'funds' ? 'is-active' : ''} onClick={() => setActiveTab('funds')}>
                ETF 与基金 <span>{data?.funds.length ?? 0}</span>
              </button>
            </div>
            <div className="watchlist-filters">
              <label className="search-box">
                <Search size={16} aria-hidden="true" />
                <span className="sr-only">搜索公司或代码</span>
                <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索代码、公司或业务" />
              </label>
              {activeTab === 'companies' && (
                <>
                  <label className="select-box">
                    <span className="sr-only">筛选评价</span>
                    <select value={ratingFilter} onChange={(event) => setRatingFilter(event.target.value)}>
                      {ratingOptions.map((option) => <option key={option}>{option}</option>)}
                    </select>
                    <ChevronDown size={15} aria-hidden="true" />
                  </label>
                  <label className="select-box">
                    <span className="sr-only">筛选状态</span>
                    <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                      {statusOptions.map((option) => <option key={option}>{option}</option>)}
                    </select>
                    <ChevronDown size={15} aria-hidden="true" />
                  </label>
                  <button type="button" className="mobile-date-sort" onClick={cycleDateSort} aria-label={dateSortLabel}>
                    {dateSortIcon}<span>{dateSortLabel}</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {loading ? (
            <div className="watchlist-loading"><RefreshCw size={22} className="is-spinning" />正在读取 Watchlist…</div>
          ) : activeTab === 'companies' ? (
            <>
              <div className="watchlist-table-wrap">
                <table className="watchlist-table">
                  <thead>
                    <tr>
                      <th>代码 / 公司</th>
                      <th>主要业务</th>
                      <th aria-sort={dateSort === 'asc' ? 'ascending' : dateSort === 'desc' ? 'descending' : 'none'}>
                        <button type="button" className="date-sort-button" onClick={cycleDateSort} title={dateSortLabel}>
                          <span>最近 / 下一次财报</span>{dateSortIcon}
                        </button>
                      </th>
                      <th>本次财报评价</th>
                      <th>判定依据</th>
                      <th>状态</th>
                      <th>来源</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleCompanies.map((company) => (
                      <tr key={company.ticker}>
                        <td><div className="company-cell"><b>{company.ticker}</b><span>{company.name}</span></div></td>
                        <td className="business-cell">{company.business}</td>
                        <td><div className="earnings-cell"><CalendarClock size={15} />{company.earningsDisplay}</div></td>
                        <td><span className={ratingTone(company.rating)}>{company.rating}</span></td>
                        <td className="basis-cell">{company.basis}</td>
                        <td><span className={statusTone(company.status)}>{company.status}</span></td>
                        <td><div className="source-stack"><SourceLink href={company.source}>财报日历</SourceLink><SourceLink href={company.ratingSource}>评价依据</SourceLink></div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="watchlist-cards">
                {visibleCompanies.map((company) => (
                  <article className="company-card" key={company.ticker}>
                    <div className="company-card__head">
                      <div><b>{company.ticker}</b><span>{company.name}</span></div>
                      <span className={ratingTone(company.rating)}>{company.rating}</span>
                    </div>
                    <p>{company.business}</p>
                    <div className="company-card__meta"><CalendarClock size={15} />{company.earningsDisplay}</div>
                    <div className="company-card__basis"><span>判定依据</span>{company.basis}</div>
                    <div className="company-card__foot">
                      <span className={statusTone(company.status)}>{company.status}</span>
                      <div className="source-stack"><SourceLink href={company.source}>财报日历</SourceLink><SourceLink href={company.ratingSource}>评价依据</SourceLink></div>
                    </div>
                  </article>
                ))}
              </div>
            </>
          ) : (
            <div className="fund-grid">
              {visibleFunds.map((fund) => (
                <article className="fund-card" key={fund.ticker}>
                  <div className="fund-card__top"><span className="fund-card__ticker">{fund.ticker}</span><span className="status status--neutral">{fund.status}</span></div>
                  <h2>{fund.name}</h2>
                  <p>{fund.business}</p>
                  <div className="fund-card__tracking"><Building2 size={15} />{fund.earningsDisplay}</div>
                  <SourceLink href={fund.source}>产品来源</SourceLink>
                </article>
              ))}
            </div>
          )}

          {!loading && ((activeTab === 'companies' && visibleCompanies.length === 0) || (activeTab === 'funds' && visibleFunds.length === 0)) && (
            <div className="empty-state">没有符合当前筛选条件的项目。</div>
          )}
        </section>

        <footer className="watchlist-footer">
          <span>初始数据来自 Excel（截至 {data?.sourceAsOf || '—'}）</span>
          <span>自动评价按 EPS 惊喜度分档：≥10% 大幅超出，2%–10% 小幅超出，±2% 符合预期，-10%–-2% 小幅低于，≤-10% 大幅低于。</span>
          <span>营收与管理层指引不纳入自动档位，原有人工评价不会被覆盖。</span>
        </footer>
      </div>
    </div>
  );
}
