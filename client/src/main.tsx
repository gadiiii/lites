import '@fontsource-variable/instrument-sans/wdth.css';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.js';
import { applyTheme } from './theme.js';

applyTheme();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
