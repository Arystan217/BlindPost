import { useState } from 'react';
import { bytes, credentialSchema, importPublicKey, MAX_CREDENTIAL_BYTES, MAX_MESSAGE_BYTES, parsePrepared, RSA_BYTES, sameScope, suite, utf8 } from '../shared/protocol.ts';
import type { Credential, PublicConfig } from '../shared/protocol.ts';
import { api, errorText } from './api.ts';
import { Alert, Button, HowItWorks } from './ui.tsx';

async function validate(raw: string, config: PublicConfig): Promise<Credential> {
  if (utf8.encode(raw).length > MAX_CREDENTIAL_BYTES) throw new Error('Credit JSON must be 4 KB or smaller.');
  let credential: Credential;
  try {
    credential = credentialSchema.parse(JSON.parse(raw));
    bytes(credential.keyId, 32);
    bytes(credential.preparedMessage);
    bytes(credential.signature, RSA_BYTES);
  } catch { throw new Error('Malformed credit. Import the JSON file as it was saved.'); }
  if (credential.keyId !== config.keyId) throw new Error('Credit belongs to a different issuer, inbox, epoch or mode.');
  if (Date.now() >= config.validUntil) throw new Error('This credit campaign has expired.');
  const key = await importPublicKey(config);
  const prepared = bytes(credential.preparedMessage);
  if (!(await suite.verify(key, bytes(credential.signature, RSA_BYTES), prepared))) throw new Error('Invalid credit signature.');
  try {
    if (!sameScope(parsePrepared(prepared).scope, config)) throw new Error('wrong scope');
  } catch { throw new Error('The signed credit has an invalid scope or format.'); }
  return credential;
}

export function Redeem({ config }: { config: PublicConfig }) {
  const [raw, setRaw] = useState('');
  const [text, setText] = useState('');
  const [credit, setCredit] = useState<Credential | null>(null);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [receipt, setReceipt] = useState('');
  const count = utf8.encode(text).length;

  async function load(value: string) {
    setError('');
    setCredit(null);
    setWorking(true);
    try { setCredit(await validate(value, config)); }
    catch (failure) { setError(errorText(failure)); }
    finally { setWorking(false); }
  }

  return <main className="page subpage">
    <div className="task-head"><h1>Send a message.</h1>
      <p className="intro">Use a saved credit to send one message to Research Q&amp;A.</p></div>
    <section className="card form-card">
      {receipt ? <div className="sent">
        <Alert success>Message sent. Your credit has been used.</Alert>
        <p>The inbox only needs the message and proof of a valid credit.</p>
        <p><a href="/redeem">Send with another credit</a> <span aria-hidden="true">·</span> <a href="/">Get a credit</a></p>
      </div> : <form className="composer" onSubmit={async event => {
        event.preventDefault();
        if (!credit || working) return;
        setError('');
        setWorking(true);
        try {
          const result = await api<{ receipt: string }>('/api/messages/redeem', { credential: credit, text });
          setReceipt(result.receipt);
          setText('');
          setRaw('');
          setCredit(null);
        } catch (failure) { setError(errorText(failure)); }
        finally { setWorking(false); }
      }}>
        <section className="credit-side" aria-labelledby="import-credit">
          <h2 id="import-credit">1. Attach a credit</h2>
          <label className="field-label" htmlFor="credit-file">Credit JSON file</label>
          <input id="credit-file" type="file" accept=".json,application/json" disabled={working} onChange={async event => {
            const file = event.currentTarget.files?.[0];
            if (!file) return;
            setRaw('');
            if (file.size > MAX_CREDENTIAL_BYTES) {
              setCredit(null);
              setError('Credit JSON must be 4 KB or smaller.');
              return;
            }
            try {
              await load(await file.text());
            } catch { setCredit(null); setError('Could not read the credit file.'); }
          }} />
          <details className="paste"><summary>Paste credit JSON</summary>
            <label className="sr-only" htmlFor="credit-json">Credit JSON</label>
            <textarea id="credit-json" spellCheck={false} autoComplete="off" rows={4} disabled={working}
              maxLength={MAX_CREDENTIAL_BYTES} value={raw} onChange={event => { setRaw(event.target.value); setCredit(null); }} />
            <button type="button" className="button secondary" disabled={working || !raw.trim()} onClick={() => load(raw)}>Validate credit</button>
          </details>
          {credit && <div className="validated" role="status">✓ Credit verified · {config.mode === 'demo' ? 'Demo' : 'Testnet'} · {config.inbox}</div>}
          <p className="local-note">File validation happens in your browser.</p>
        </section>
        <section className="message-side" aria-labelledby="write-message">
          <h2 id="write-message">2. Write your question</h2>
          <div className="message-title"><label className="field-label" htmlFor="message">Your message</label><span id="byte-count">{count.toLocaleString()} / 2,000 bytes</span></div>
          <textarea id="message" aria-describedby="byte-count" rows={6} maxLength={MAX_MESSAGE_BYTES} value={text}
            onChange={event => setText(event.target.value)} placeholder="What question would you like to ask?" />
          {error && <Alert>{error}</Alert>}
          <Button type="submit" disabled={!credit || !text.trim() || count > MAX_MESSAGE_BYTES || working}>
            {working ? 'Working…' : 'Send message'}
          </Button>
        </section>
      </form>}
    </section>
    <HowItWorks />
  </main>;
}
