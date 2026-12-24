import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './index.css';
import './idcard.css';
import './ui-redesign.css';
import './tactical-skin.css';
import './v5-final-overrides.css';

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}service-worker.js`).catch(() => {});
  });
}

ReactDOM.createRoot(document.getElementById('root')).render(<App />);
