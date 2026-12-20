import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { configSchema } from '../shared/protocol.ts';
import type { PublicConfig } from '../shared/protocol.ts';
import { Purchase } from './purchase.tsx';
import { Redeem } from './redeem.tsx';
import { Inbox } from './inbox.tsx';
import { api, errorText } from './api.ts';
import { Alert, Footer, Header } from './ui.tsx';
import './style.css';

function App() {
  const path = window.location.pathname;
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api('/api/config').then(value => setConfig(configSchema.parse(value))).catch(failure => setError(errorText(failure)));
  }, []);
  return <><a className="skip" href="#content">Skip to content</a><Header path={path} config={config} />
    <div id="content" className="content">
      {config ? path === '/redeem' ? <Redeem config={config} /> : path === '/inbox' ? <Inbox /> : <Purchase config={config} />
        : <main className="page">{error ? <Alert>Could not load BlindPost. {error} <a href={path}>Try again</a>.</Alert> : <p role="status">Loading BlindPost…</p>}</main>}
    </div><Footer /></>;
}

createRoot(document.getElementById('root')!).render(<App />);
