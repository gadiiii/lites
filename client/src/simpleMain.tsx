import '@fontsource-variable/instrument-sans/wdth.css';
import React from 'react';
import { createRoot } from 'react-dom/client';
import SimplePage from './SimplePage.js';
import { applyTheme } from './theme.js';

applyTheme();

const root = document.getElementById('root');
if (root) createRoot(root).render(<SimplePage />);
