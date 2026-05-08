# Personal Wealth Dashboard

A personal investment dashboard for tracking assets across markets and platforms. The app is built with React, Vite, Express, and Firebase. It supports Google sign-in, stores user portfolio data in Firestore, and fetches market prices and exchange rates through server-side API routes.

## Features

- Track stocks, funds, crypto assets, precious metals, and other holdings
- View allocation by asset, sector, currency, and platform
- Record buy and sell transactions
- Track realized and unrealized profit and loss
- Save portfolio data to Firebase Firestore
- Sign in with Google
- Fetch live prices and exchange rates through Yahoo Finance

## Tech Stack

- React 19
- Vite
- TypeScript
- Tailwind CSS
- Express
- Firebase Authentication
- Firebase Firestore

## Prerequisites

Before you start, make sure you have:

- Node.js 18 or later
- npm
- A Firebase project
- A Google account

## 1. Install Dependencies

```bash
npm install
```

## 2. Create a Firebase Project

1. Open [Firebase Console](https://console.firebase.google.com/)
2. Create a new Firebase project
3. Add a Web App to the project
4. Open Project settings and find the Firebase SDK configuration for your Web App

The configuration should look similar to this:

```js
const firebaseConfig = {
  apiKey: "xxx",
  authDomain: "xxx.firebaseapp.com",
  projectId: "xxx",
  storageBucket: "xxx.appspot.com",
  messagingSenderId: "xxx",
  appId: "xxx",
  measurementId: "xxx"
};
```

## 3. Configure Firebase

This project reads Firebase settings from `firebase-applet-config.json` in the project root.

Copy the example config file:

```bash
cp firebase-applet-config.example.json firebase-applet-config.json
```

Then fill in your Firebase parameters:

```json
{
  "projectId": "your-project-id",
  "appId": "your-app-id",
  "apiKey": "your-firebase-web-api-key",
  "authDomain": "your-project.firebaseapp.com",
  "firestoreDatabaseId": "(default)",
  "storageBucket": "your-project.appspot.com",
  "messagingSenderId": "your-sender-id",
  "measurementId": ""
}
```

Config fields:

| Field | Description |
| --- | --- |
| `projectId` | Your Firebase project ID |
| `appId` | Your Firebase Web App ID |
| `apiKey` | Your Firebase Web API key |
| `authDomain` | Firebase Authentication domain |
| `firestoreDatabaseId` | Firestore database ID, usually `(default)` |
| `storageBucket` | Firebase Storage bucket |
| `messagingSenderId` | Firebase messaging sender ID |
| `measurementId` | Google Analytics measurement ID. Leave it empty if Analytics is not enabled |

Do not commit your real `firebase-applet-config.json` when open-sourcing the project. Commit only `firebase-applet-config.example.json`.

## 4. Enable Google Sign-In

1. Open Authentication in Firebase Console
2. Click Get started
3. Open the Sign-in method tab
4. Enable Google sign-in
5. Set the Project support email
6. Save the configuration

If you deploy the app to a production domain, add that domain to the Authorized domains list in Firebase Authentication.

## 5. Create a Firestore Database

1. Open Firestore Database in Firebase Console
2. Click Create database
3. Choose either production mode or test mode. The rules in this repository can be published afterward
4. Select a database location
5. Create the database

If you use the default Firestore database, keep this value in `firebase-applet-config.json`:

```json
"firestoreDatabaseId": "(default)"
```

## 6. Configure Firestore Security Rules

This repository includes `firestore.rules`. The rules restrict each signed-in user to their own document:

```txt
users/{userId}
```

The `userId` must match the current Firebase Auth UID.

You can copy the contents of `firestore.rules` into the Firestore Rules page in Firebase Console and publish them manually.

You can also deploy the rules with Firebase CLI:

```bash
npm install -g firebase-tools
firebase login
firebase init firestore
firebase deploy --only firestore:rules
```

When `firebase init firestore` asks for the rules file path, choose:

```txt
firestore.rules
```

## 7. Run Locally

```bash
npm run dev
```

Then open:

```txt
http://localhost:3000
```

When the app opens, sign in with Google first. After sign-in, your data will be saved to the `users/{uid}` document in Firestore.

## 8. Add Your First Asset

After the app is deployed and you have signed in, the dashboard starts without any personal portfolio data.

Click the `Add New Asset` button in the top-right corner to add an asset. Fill in:

- Asset Name
- Ticker
- Sector
- Platform
- Currency
- Quantity
- Cost Price

After submitting the form, the asset will appear in the dashboard and will be saved to Firebase automatically.

Common ticker examples:

| Market | Examples |
| --- | --- |
| US stocks | `AAPL`, `MSFT`, `NVDA` |
| China A-shares | `600519`, `000001`, `300750` |
| Hong Kong stocks | `0700`, `9988` |
| Crypto | `BTC`, `ETH`, `SOL` |
| Gold ETF | `GLD` |

The backend will try to normalize some Yahoo Finance symbols automatically, such as `.SS` / `.SZ` for China A-shares, `.HK` for Hong Kong stocks, and `-USD` for crypto assets.

## 9. Build for Production

```bash
npm run build
```

The production build will be generated in the `dist` directory.

Preview the production build locally:

```bash
npm run preview
```

## 10. Deployment

This project includes an Express server. The server:

- Serves the frontend production build
- Provides the `/api/prices` endpoint for Yahoo Finance price data
- Provides the `/api/rates` endpoint for exchange rates

Deploy the app to a platform that supports Node.js services, such as:

- Render
- Railway
- Fly.io
- Google Cloud Run
- A self-hosted VPS

A typical deployment command sequence is:

```bash
npm install
npm run build
npm start
```

The server listens on:

```txt
3000
```

If your hosting provider requires the app to read the `PORT` environment variable, update the port configuration in `server.ts`.

## Troubleshooting

### Sign-in works, but data cannot be read or saved

Check that:

- `firebase-applet-config.json` contains the correct Firebase config
- Google sign-in is enabled in Firebase Authentication
- Your production domain is listed in Authorized domains
- Firestore Database has been created
- Firestore security rules have been published

### The console shows `Firebase client is offline`

This usually means the Firebase config is incorrect, the project ID is wrong, Firestore has not been created, or the app cannot connect to Firebase from the current network.

### Assets are added, but live prices do not update

Make sure the Express server is running. Live prices and exchange rates depend on:

```txt
/api/prices
/api/rates
```

If you deploy only the static frontend without the Express server, live price and exchange-rate fetching may not work.

## Data Model

User data is stored in Firestore at:

```txt
users/{uid}
```

Main fields:

```ts
{
  cashCNY: number;
  globalRealizedPnL: number;
  portfolio: Asset[];
  transactions: Transaction[];
}
```

Each signed-in user can only access their own document.
