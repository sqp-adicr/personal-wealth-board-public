import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import fs from "fs/promises";

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '50mb' }));

  const DATA_FILE = path.join(process.cwd(), 'data.json');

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
      await fs.writeFile(DATA_FILE, JSON.stringify(req.body, null, 2), 'utf-8');
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to save data' });
    }
  });

  // API Route to fetch live prices from Yahoo Finance
  app.get("/api/prices", async (req, res) => {
    const tickers = req.query.tickers as string;
    if (!tickers) {
      return res.json({});
    }
    
    const tickerList = tickers.split(',').map(t => t.trim()).map(ticker => {
      // Auto-append .SZ for Shenzhen stocks (starting with 00 or 300) if missing
      if (/^(00\d{4}|300\d{3})$/.test(ticker)) {
        return `${ticker}.SZ`;
      }
      // Auto-append .SS for Shanghai stocks (starting with 60 or 688) if missing
      if (/^(60\d{4}|688\d{3})$/.test(ticker)) {
        return `${ticker}.SS`;
      }
      // Auto-append .HK for Hong Kong stocks (5 digits starting with 0, e.g., 00700 -> 700.HK)
      if (/^0\d{4}$/.test(ticker)) {
        return `${ticker.substring(1)}.HK`;
      }
      // Auto-append .HK for 4 digit HK stocks (e.g., 0700 -> 0700.HK)
      if (/^\d{4}$/.test(ticker)) {
        return `${ticker}.HK`;
      }
      // Auto-correct AXT to AXTI (AXT Inc.)
      if (/^AXT$/i.test(ticker)) {
        return 'AXTI';
      }
      // Auto-append -USD for common cryptos if missing
      if (/^(BTC|ETH|SOL|BNB|XRP|ADA|DOGE|USDT|USDC)$/i.test(ticker)) {
        return `${ticker.toUpperCase()}-USD`;
      }
      return ticker;
    });
    const results: Record<string, { price: number, previousClose: number }> = {};

    // Fetch in batches of 5 to avoid rate limits
    const batchSize = 5;
    for (let i = 0; i < tickerList.length; i += batchSize) {
      const batch = tickerList.slice(i, i + batchSize);
      await Promise.all(batch.map(async (ticker) => {
        try {
          const response = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=1d`, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
            }
          });
          if (response.ok) {
            const data = await response.json();
            const meta = data?.chart?.result?.[0]?.meta;
            const price = meta?.regularMarketPrice;
            const previousClose = meta?.chartPreviousClose || meta?.previousClose || price;
            if (price) {
              // Map back to the original ticker requested by the frontend
              const originalTicker = tickers.split(',')[tickerList.indexOf(ticker)];
              results[originalTicker] = { price, previousClose };
            }
          } else if (response.status !== 404) {
            console.error(`Failed to fetch ${ticker}, status: ${response.status}`);
          }
        } catch (e) {
          console.error(`Failed to fetch ${ticker}`, e);
        }
      }));
      // Small delay between batches
      if (i + batchSize < tickerList.length) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
    
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json(results);
  });

  // API Route to fetch live exchange rates from Yahoo Finance
  app.get("/api/rates", async (req, res) => {
    try {
      const tickers = ['CNY=X', 'HKDCNY=X']; // USD to CNY, HKD to CNY
      const rates = { USD: 6.83, HKD: 0.88, CNY: 1 }; // sensible defaults
      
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
            }
          }
        } catch (e) {
          console.error(`Failed to fetch rate ${ticker}`);
        }
      }));
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.json(rates);
    } catch (e) {
      res.json({ USD: 6.83, HKD: 0.88, CNY: 1 });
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
}

startServer();
