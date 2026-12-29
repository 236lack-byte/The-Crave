import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import ErrorBoundary from './components/ErrorBoundary.tsx';
import './index.css';

if ('serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    // Start registration immediately so the worker can cache images before the
    // first menu finishes loading.
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.log('Service worker registration notice:', err);
    });
  } else {
    // Unregister stale service workers in dev mode to prevent cached Vite module errors.
    navigator.serviceWorker.getRegistrations().then((registrations) => {
      for (const registration of registrations) registration.unregister();
    });
  }
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
