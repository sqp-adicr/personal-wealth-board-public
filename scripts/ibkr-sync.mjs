import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IBApi, EventName } from '@stoqey/ib';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.resolve(scriptDir, '..');
const dataDir = process.env.PWB_DATA_DIR || path.join(projectDir, 'data');
const configFile = process.env.IBKR_CONFIG_FILE || path.join(dataDir, 'ibkr-config.json');
const cacheFile = process.env.IBKR_CACHE_FILE || path.join(dataDir, 'ibkr-portfolio.json');
const statusFile = process.env.IBKR_STATUS_FILE || path.join(dataDir, 'ibkr-status.json');
const connectionLogFile = process.env.IBKR_CONNECTION_LOG_FILE || path.join(dataDir, 'ibkr-connection.log');
const requestFile = process.env.IBKR_REFRESH_REQUEST_FILE || path.join(dataDir, 'ibkr-sync-request.json');

const readJson = async (file) => {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
};

const writeJsonAtomic = async (file, value) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporaryFile = `${file}.tmp`;
  await fs.writeFile(temporaryFile, JSON.stringify(value, null, 2), 'utf8');
  await fs.rename(temporaryFile, file);
};

const appendConnectionEvent = async (message) => {
  await fs.mkdir(path.dirname(connectionLogFile), { recursive: true });
  await fs.appendFile(connectionLogFile, `[${new Date().toISOString()}] ${message}\n`, 'utf8');
};

const compactError = (error) => {
  const message = error instanceof Error ? error.message : String(error || 'Unknown IBKR sync failure');
  const codeMatch = message.match(/\b(E[A-Z]+|IBKR_[A-Z_]+)\b/);
  return {
    code: codeMatch?.[1] || 'IBKR_SYNC_FAILED',
    message: message.slice(0, 300)
  };
};

const finiteNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const requestSnapshot = (config) => new Promise((resolve, reject) => {
  const host = String(config.host || '127.0.0.1');
  const port = Number(config.port || 4001);
  const clientId = Number(config.clientId ?? 17);
  const timeoutMs = Math.min(60000, Math.max(5000, Number(config.timeoutMs || 20000)));
  const configuredAccount = String(config.account || '').trim();
  const ib = new IBApi({ host, port, maxReqPerSec: 10 });
  const positions = [];
  const accountValues = [];
  let selectedAccount = '';
  let settled = false;

  const cleanup = () => {
    clearTimeout(timeout);
    try {
      if (selectedAccount) ib.reqAccountUpdates(false, selectedAccount);
    } catch {
      // The socket may already be closed.
    }
    try {
      ib.disconnect();
    } catch {
      // Nothing else to clean up.
    }
    ib.removeAllListeners();
  };

  const finish = (error, value) => {
    if (settled) return;
    settled = true;
    cleanup();
    if (error) reject(error);
    else resolve(value);
  };

  const timeout = setTimeout(() => {
    finish(new Error(`连接 IB Gateway 超时（${host}:${port}）。请确认 Gateway 已登录并开启 Socket API。`));
  }, timeoutMs);

  ib.on(EventName.error, (error, code) => {
    const numericCode = Number(code);
    const informationalCodes = new Set([
      1101, 1102, 2103, 2104, 2105, 2106, 2107, 2108, 2119, 2158
    ]);
    if (informationalCodes.has(numericCode)) return;
    const message = error?.message || String(error || `IBKR API 错误 ${numericCode}`);
    if (!selectedAccount || !Number.isFinite(numericCode) || numericCode < 1000 || numericCode === 1100 || numericCode === 1300) {
      finish(new Error(`${message}${Number.isFinite(numericCode) ? `（代码 ${numericCode}）` : ''}`));
    }
  });

  ib.on(EventName.managedAccounts, (accountsList) => {
    const accounts = String(accountsList || '')
      .split(',')
      .map((account) => account.trim())
      .filter(Boolean);
    if (accounts.length === 0) {
      finish(new Error('IB Gateway 未返回可读取的账户。'));
      return;
    }
    if (configuredAccount && !accounts.includes(configuredAccount)) {
      finish(new Error(`配置的账户 ${configuredAccount} 不在当前 IB Gateway 登录用户的账户列表中。`));
      return;
    }
    if (!configuredAccount && accounts.length > 1) {
      finish(new Error('当前登录用户可访问多个 IBKR 账户，请在 ibkr-config.json 中指定 account。'));
      return;
    }
    selectedAccount = configuredAccount || accounts[0];
    ib.reqAccountUpdates(true, selectedAccount);
  });

  ib.on(
    EventName.updatePortfolio,
    (contract, position, marketPrice, marketValue, averageCost, unrealizedPnL, realizedPnL, accountName) => {
      if (accountName && selectedAccount && accountName !== selectedAccount) return;
      positions.push({
        key: `${accountName || selectedAccount}:${contract.conId || contract.localSymbol || contract.symbol}`,
        account: accountName || selectedAccount,
        conId: contract.conId || null,
        symbol: contract.symbol || contract.localSymbol || '',
        localSymbol: contract.localSymbol || contract.symbol || '',
        securityType: contract.secType || '',
        currency: contract.currency || '',
        exchange: contract.exchange || '',
        primaryExchange: contract.primaryExch || '',
        multiplier: finiteNumber(contract.multiplier),
        quantity: finiteNumber(position) ?? 0,
        averageCost: finiteNumber(averageCost),
        marketPrice: finiteNumber(marketPrice),
        marketValue: finiteNumber(marketValue),
        unrealizedPnL: finiteNumber(unrealizedPnL),
        realizedPnL: finiteNumber(realizedPnL)
      });
    }
  );

  ib.on(EventName.updateAccountValue, (key, value, currency, accountName) => {
    if (accountName && selectedAccount && accountName !== selectedAccount) return;
    accountValues.push({
      key,
      value,
      numericValue: finiteNumber(value),
      currency,
      account: accountName || selectedAccount
    });
  });

  ib.on(EventName.accountDownloadEnd, (account) => {
    if (selectedAccount && account !== selectedAccount) return;
    const uniquePositions = Array.from(new Map(
      positions
        .filter((position) => position.quantity !== 0)
        .map((position) => [position.key, position])
    ).values());
    finish(null, {
      account: selectedAccount || account,
      positions: uniquePositions,
      accountValues
    });
  });

  try {
    ib.connect(clientId);
  } catch (error) {
    finish(error instanceof Error ? error : new Error(String(error)));
  }
});

const main = async () => {
  const attemptedAt = new Date().toISOString();
  const config = await readJson(configFile);
  if (!config?.enabled) {
    await fs.rm(requestFile, { force: true });
    return;
  }

  try {
    const snapshot = await requestSnapshot(config);
    const updatedAt = new Date().toISOString();
    const previousStatus = await readJson(statusFile);
    await writeJsonAtomic(cacheFile, {
      version: 1,
      success: true,
      source: 'IBKR TWS API',
      updatedAt,
      lastAttemptAt: attemptedAt,
      ...snapshot
    });
    await writeJsonAtomic(statusFile, {
      version: 1,
      enabled: true,
      connected: true,
      state: 'connected',
      alert: false,
      checkedAt: updatedAt,
      lastConnectedAt: updatedAt,
      disconnectedAt: null,
      recoveredAt: previousStatus?.alert ? updatedAt : (previousStatus?.recoveredAt || null),
      consecutiveFailures: 0,
      error: null
    });
    if (previousStatus?.alert) {
      const outageSeconds = previousStatus.disconnectedAt
        ? Math.max(0, Math.round((Date.parse(updatedAt) - Date.parse(previousStatus.disconnectedAt)) / 1000))
        : null;
      await appendConnectionEvent(`RECOVERED during portfolio sync; outageSeconds=${outageSeconds ?? 'unknown'}`);
    }
  } catch (error) {
    const previous = await readJson(cacheFile);
    const previousStatus = await readJson(statusFile);
    const failedAt = new Date().toISOString();
    const failure = compactError(error);
    const continuingFailure = previousStatus?.connected === false && previousStatus?.state === 'disconnected';
    const disconnectedAt = continuingFailure && previousStatus?.disconnectedAt
      ? previousStatus.disconnectedAt
      : attemptedAt;
    await writeJsonAtomic(cacheFile, {
      ...(previous || {}),
      version: 1,
      success: false,
      source: 'IBKR TWS API',
      lastAttemptAt: attemptedAt,
      error: error instanceof Error ? error.message : String(error)
    });
    await writeJsonAtomic(statusFile, {
      version: 1,
      enabled: true,
      connected: false,
      state: 'disconnected',
      alert: true,
      checkedAt: failedAt,
      lastConnectedAt: previousStatus?.lastConnectedAt || previous?.updatedAt || null,
      disconnectedAt,
      recoveredAt: previousStatus?.recoveredAt || null,
      consecutiveFailures: continuingFailure ? Number(previousStatus?.consecutiveFailures || 0) + 1 : 1,
      error: failure
    });
    if (!previousStatus?.alert) {
      await appendConnectionEvent(`DISCONNECTED during portfolio sync; firstFailureAt=${disconnectedAt}; ${failure.code}: ${failure.message}`);
    }
    throw error;
  } finally {
    await fs.rm(requestFile, { force: true });
  }
};

main().catch((error) => {
  console.error(`[${new Date().toISOString()}] IBKR sync failed:`, error?.message || error);
  process.exitCode = 1;
});
