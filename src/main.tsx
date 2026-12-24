import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles/app.css';
import { useAppStore } from './store/useAppStore';
import { isTauriRuntime } from './db/sqlite';
import { toast } from './store/toastStore';

async function bootstrap() {
  if (isTauriRuntime()) {
    try {
      await useAppStore.getState().hydrateFromSqlite();
    } catch (error) {
      console.error('[bootstrap] SQLite hydrate failed', error);
      toast(`SQLite 初始化失败：${error instanceof Error ? error.message : String(error)}`, { tone: 'danger' });
    }
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void bootstrap();
