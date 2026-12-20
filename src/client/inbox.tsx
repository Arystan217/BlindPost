import { useState } from 'react';
import type { Message, Stats } from '../server/storage.ts';
import { api, errorText, RequestError } from './api.ts';
import { Alert, Button } from './ui.tsx';

export function Inbox() {
  const [secret, setSecret] = useState('');
  const [session, setSession] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);

  async function read(password: string) {
    setWorking(true);
    setError('');
    try {
      const [list, summary] = await Promise.all([
        api<{ messages: Message[] }>('/api/admin/messages', undefined, password),
        api<Stats>('/api/admin/stats', undefined, password),
      ]);
      setMessages(list.messages);
      setStats(summary);
      setSession(password);
      setSecret('');
    } catch (failure) {
      if (failure instanceof RequestError && failure.status === 401) {
        setSession('');
        setMessages([]);
        setStats(null);
      }
      setError(errorText(failure));
    } finally { setWorking(false); }
  }
  return <main className="page subpage">
    <div className="task-head"><h1>Research inbox.</h1>
      <p className="intro">Operator view for credited questions and aggregate activity.</p></div>
    {!session ? <form className="card form-card inbox-signin" onSubmit={event => { event.preventDefault(); void read(secret.trim()); }}>
      <h2>Sign in to the inbox</h2>
      <label className="field-label" htmlFor="operator">Operator secret</label>
      <input id="operator" type="password" autoComplete="off" value={secret} maxLength={512} onChange={event => setSecret(event.target.value)} />
      {error && <Alert>{error}</Alert>}
      <Button type="submit" disabled={!secret.trim() || working}>{working ? 'Checking…' : 'Open inbox'}</Button>
    </form> : <>
      <div className="inbox-actions">
        <button className="button secondary" disabled={working} onClick={() => read(session)}>Refresh inbox</button>
        <button className="button secondary" disabled={working} onClick={() => { setSession(''); setStats(null); setMessages([]); }}>Sign out</button>
      </div>
      {error && <Alert>{error}</Alert>}
      {stats && <dl className="stats">
        <div><dt>Awaiting</dt><dd>{stats.awaiting}</dd></div><div><dt>Confirmed</dt><dd>{stats.confirmed}</dd></div>
        <div><dt>Issued</dt><dd>{stats.issued}</dd></div><div><dt>Redeemed</dt><dd>{stats.redeemed}</dd></div>
      </dl>}
      <section className="card inbox-list" aria-labelledby="messages">
        <h2 id="messages">Received messages</h2>
        {messages.length === 0 && <p>New questions appear here after a visitor uses a valid credit.</p>}
        {messages.map(message => <article key={message.id}>
          <div className="message-meta"><strong>Anonymous sender</strong><time dateTime={new Date(message.createdAt).toISOString()}>{new Date(message.createdAt).toLocaleString()}</time><span>✓ Valid credit</span></div>
          <p>{message.text}</p>
        </article>)}
      </section>
    </>}
  </main>;
}
