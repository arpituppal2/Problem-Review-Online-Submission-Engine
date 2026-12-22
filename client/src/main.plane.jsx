import React from 'react';
import ReactDOM from 'react-dom/client';
import { initClientSentry } from './lib/sentry.js';
import { applyScoutChatWidth } from './v2/scoutChatWidth.js';

// Phase 9 cutover: V2 is the only app.
import V2App from './v2/App.jsx';
import './styles/index.css';
import './styles/animations.css';
import './styles/toast.css';
import './styles/button-system.css';

// Sentry browser SDK — loads its own lazy chunk only when VITE_SENTRY_DSN is set.
applyScoutChatWidth();
void initClientSentry();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode><V2App /></React.StrictMode>
);
