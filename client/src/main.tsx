import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.js';
import './index.css';
import { installApiDeviceHeader } from './lib/http.js';

installApiDeviceHeader();

// Handle Vite preload errors caused by stale asset hashes after a new deployment
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  try {
    const key = 'bankiq_chunk_reload_at';
    const last = Number(window.sessionStorage.getItem(key) || '0');
    if (!last || Date.now() - last > 15_000) {
      window.sessionStorage.setItem(key, String(Date.now()));
      window.location.reload();
    }
  } catch {
    window.location.reload();
  }
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
