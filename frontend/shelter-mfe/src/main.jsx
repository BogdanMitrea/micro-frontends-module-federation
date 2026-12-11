// Standalone entry: lets the team develop this micro frontend in isolation (`npm run dev`).
// In production the shell imports ./App via Module Federation and passes the real props.
import { createRoot } from 'react-dom/client';
import App from './App.jsx';

const api = async (path, { method = 'GET', body } = {}) => {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
  return data;
};

createRoot(document.getElementById('root')).render(<App api={api} user={null} />);
