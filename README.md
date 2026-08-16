# Personal Wealth Board

A self-hosted, single-user investment dashboard built with React, TypeScript,
Vite, and Express. Portfolio data stays in a local JSON data directory; no
personal holdings or broker credentials are included in this repository.

## Features

- Multi-market holdings with live prices and CNY conversion
- Daily, total, historical P&L, and total-assets charts
- Zoom and horizontal drag support for long history charts
- Read-only IBKR portfolio integration through the local TWS/Gateway API
- BIT/Matrixport position, order, and available-cash synchronization
- Cash breakdown for IBKR, BIT, and manually managed bank cash
- Automatic background refresh with cached-first page loading
- Option contract multipliers and merged holdings by canonical ticker
- Earnings watchlist and SK hynix ADR premium history
- Local transaction history, cash ledger, and historical recalculation tools

## Privacy model

The repository contains application code and empty configuration examples only.
The following stay local and are ignored by Git:

- `.env` and all real API credentials
- `data/`, including holdings, transaction history, balances, broker caches,
  account identifiers, and logs
- `watchlist.seed.json`, which may contain a personal watchlist
- machine-specific deployment files, reports, backups, and diagnostic output

Never put real keys or account identifiers into the tracked example files.

> [!WARNING]
> This is a single-user local service and does not include an application login
> layer. Do not expose it directly to the public Internet. Keep it behind a
> trusted LAN, VPN/Tailscale connection, or an authenticated reverse proxy.

## Requirements

- Node.js 22 or later
- npm
- Docker Desktop for the recommended self-hosted deployment
- Optional: IB Gateway or TWS for IBKR synchronization

## Local development

```bash
npm ci
cp .env.example .env
npm run dev
```

Open `http://localhost:3000`.

Useful checks:

```bash
npm run lint
npm run build
```

## Docker deployment

Copy `.env.example` to `.env`, add credentials only in the local `.env`, then
run:

```bash
docker compose up -d --build
```

The dashboard is available at `http://localhost:3100`. Persistent application
state is stored under `data/`, which is mounted into the container and excluded
from Git.

On macOS, the helper script performs the same build:

```bash
bash deploy/install-macos.sh
```

## BIT/Matrixport integration

Set the following values in the local `.env` file:

```dotenv
MATRIXPORT_API_KEY=
MATRIXPORT_SECRET_KEY=
```

The server signs requests locally. Credentials are never returned to the
browser or saved in portfolio data.

## IBKR integration

Copy the empty example into the ignored data directory:

```bash
mkdir -p data
cp ibkr-config.example.json data/ibkr-config.json
```

Enable the integration in the copied file after IB Gateway/TWS is running with
read-only Socket API access. The default live Gateway port is `4001`.

Run the synchronizer from the same machine as IB Gateway/TWS:

```bash
node scripts/ibkr-sync.mjs
```

Schedule that command with the operating system's service manager at the
desired interval. It writes only to the ignored `data/` directory. The web app
uses the cached snapshot immediately and refreshes broker state in the
background.

## Watchlist

`watchlist.seed.example.json` is intentionally empty. To provide a private seed,
copy it to `watchlist.seed.json` and populate that ignored file locally. Runtime
changes are saved to `data/watchlist.json`.

The standalone watchlist service can be started with:

```bash
docker compose -f compose.watchlist.yaml up -d --build
```

It is then available at `http://localhost:3200`.

## Data and backups

The main file is `data/data.json`. Broker caches, status files, watchlist data,
and logs live in the same ignored directory. Back up that directory separately
and never commit it to source control.

Writes to the main data API use a temporary file followed by an atomic rename
to reduce the chance of corruption during an interrupted save.
