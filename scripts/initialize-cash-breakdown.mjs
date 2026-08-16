import fs from 'node:fs/promises';
import path from 'node:path';

const [dataFile, ...rawArgs] = process.argv.slice(2);
const shouldApply = rawArgs.includes('--apply');

const readNumberArg = (name) => {
  const prefix = `--${name}=`;
  const raw = rawArgs.find((item) => item.startsWith(prefix))?.slice(prefix.length);
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new Error(`Missing or invalid ${prefix}<number>`);
  }
  return value;
};

if (!dataFile) {
  console.error(
    'Usage: node initialize-cash-breakdown.mjs <data.json> '
      + '--ibkr-cash=<amount> --ibkr-rate=<CNY-rate> '
      + '--bit-cash=<amount> --bit-rate=<CNY-rate> [--apply]',
  );
  process.exit(1);
}

const ibkrCash = readNumberArg('ibkr-cash');
const ibkrRate = readNumberArg('ibkr-rate');
const bitCash = readNumberArg('bit-cash');
const bitRate = readNumberArg('bit-rate');

const absoluteDataFile = path.resolve(dataFile);
const data = JSON.parse(await fs.readFile(absoluteDataFile, 'utf8'));
const currentTotalCashCNY = Number(data.cashCNY);

if (!Number.isFinite(currentTotalCashCNY)) {
  throw new Error('The data file does not contain a valid cashCNY value.');
}

const ibkrCashCNY = ibkrCash * ibkrRate;
const bitCashCNY = bitCash * bitRate;
const bankCashCNY = currentTotalCashCNY - ibkrCashCNY - bitCashCNY;
const initializedAt = new Date().toISOString();

const report = {
  mode: shouldApply ? 'apply' : 'dry-run',
  dataFile: absoluteDataFile,
  totalCashCNYBefore: currentTotalCashCNY,
  components: {
    ibkrCash,
    ibkrRate,
    ibkrCashCNY,
    bitCash,
    bitRate,
    bitCashCNY,
    bankCashCNY,
  },
  reconstructedTotalCashCNY: bankCashCNY + ibkrCashCNY + bitCashCNY,
};

if (shouldApply) {
  const timestamp = initializedAt.replace(/[:.]/g, '-');
  const backupFile = `${absoluteDataFile}.before-cash-breakdown-${timestamp}.bak`;
  const tempFile = `${absoluteDataFile}.cash-breakdown.tmp`;

  data.bankCashCNY = bankCashCNY;
  data.cashBreakdownInitializedAt = initializedAt;
  data.cashBreakdownInitialization = report.components;
  data.updatedAt = initializedAt;

  await fs.copyFile(absoluteDataFile, backupFile);
  await fs.writeFile(tempFile, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  await fs.rename(tempFile, absoluteDataFile);
  report.backupFile = backupFile;
}

console.log(JSON.stringify(report, null, 2));
