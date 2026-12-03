// SPDX-License-Identifier: AGPL-3.0-only
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'highlight.js/styles/github.css';
import './styles/app.css';
import { App } from './App';
import { migrateLegacyStorage } from './lib/migrate-storage';

// OpenCorpoChat is now OpenChat: carry this browser's saved settings over.
migrateLegacyStorage();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
