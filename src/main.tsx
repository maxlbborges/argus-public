import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/rajdhani/500.css';
import '@fontsource/rajdhani/600.css';
import '@fontsource/rajdhani/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/700.css';
import '@fontsource/noto-sans-jp/500.css';
import '@fontsource/noto-sans-jp/900.css';
import './styles/theme.css';
import './styles/effects.css';
import './styles/layout.css';
import { StoreProvider } from './store.tsx';
import { applyTheme, currentTheme } from './theme.ts';
import { App } from './App.tsx';

applyTheme(currentTheme());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StoreProvider>
      <App />
    </StoreProvider>
  </StrictMode>,
);
