import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { UnitsProvider } from './units';
import { initializeDevelopmentWorkspace } from './storage';
import './styles/app.css';
import './styles/solidlocker/shell.css';
import './styles/solidlocker/pages.css';
import './styles/solidlocker/glass.css';
import './styles/shell.css';
import './styles/workspace.css';
import './styles/material-split.css';
import './styles/sheets.css';
import './styles/solidlocker/setup.css';
document.documentElement.dataset.platform = navigator.platform.startsWith('Win')
  ? 'windows'
  : navigator.platform.startsWith('Mac')
    ? 'macos'
    : 'linux';
initializeDevelopmentWorkspace()
  .catch((error) => console.error('Could not restore the development workspace:', error))
  .finally(() => {
    createRoot(document.getElementById('root')!).render(
      <React.StrictMode>
        <UnitsProvider>
          <App />
        </UnitsProvider>
      </React.StrictMode>
    );
  });
