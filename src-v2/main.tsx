import React from 'react';
import { createRoot } from 'react-dom/client';
import { ReactFlowProvider } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import '../src/composition.css';
import '../src/canvas-menu.css';
import '../src/shortcuts.css';
import './styles/theme-v2.css';
import './styles/studio-v2.css';
import { App } from './App';
import { api } from './api';

const hasNativeControls = Boolean(api?.windowChrome?.nativeControls);
document.documentElement.dataset.nativeControls = hasNativeControls ? '1' : '0';

createRoot(document.getElementById('root')!).render(
  <ReactFlowProvider>
    <App />
  </ReactFlowProvider>
);
