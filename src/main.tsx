import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import WatchlistPage from './WatchlistPage.tsx';
import './index.css';

const page = import.meta.env.VITE_WATCHLIST_STANDALONE === 'true'
  || window.location.pathname.startsWith('/watchlist')
  ? <WatchlistPage />
  : <App />;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {page}
  </StrictMode>,
);
