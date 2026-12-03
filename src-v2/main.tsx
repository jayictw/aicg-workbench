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
import { ui } from '../shared/ui-locale.mjs';

const hasNativeControls = Boolean(api?.windowChrome?.nativeControls);
document.documentElement.dataset.nativeControls = hasNativeControls ? '1' : '0';

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: String(error?.message ?? '') };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 12,
            minHeight: '100vh',
            padding: 24,
            background: 'var(--v2-bg, #0d1016)',
            color: 'var(--v2-ink, #f3f6fb)'
          }}
        >
          <strong style={{ fontSize: 16 }}>{ui('界面遇到意外错误')}</strong>
          {this.state.message && (
            <code style={{ fontSize: 12, opacity: 0.78, maxWidth: 560, textAlign: 'center', wordBreak: 'break-word' }}>
              {this.state.message}
            </code>
          )}
          <button type="button" className="v2-primary" onClick={() => window.location.reload()}>
            {ui('刷新恢复工作台')}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <ReactFlowProvider>
      <App />
    </ReactFlowProvider>
  </AppErrorBoundary>
);
