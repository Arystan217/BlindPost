import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { finalizeCredit, orderRequest, prepareCredit } from '../shared/credit.ts';
import type { PendingCredit } from '../shared/credit.ts';
import type { Credential, Invoice, OrderStatus, PublicConfig } from '../shared/protocol.ts';
import { api, errorText, RequestError } from './api.ts';
import { Alert, Button, Copy, PrivacyBoundary } from './ui.tsx';

const SESSION = 'blindpost.pending.v1';
type PurchaseState = { pending: PendingCredit; invoice: Invoice };

function restore(config: PublicConfig): PurchaseState | null {
  try {
    const state = JSON.parse(sessionStorage.getItem(SESSION) ?? 'null') as PurchaseState | null;
    if (!state) return null;
    if (state.pending.config.keyId !== config.keyId) {
      return null;
    }
    return state;
  } catch { return null; }
}
function cache(state: PurchaseState | null) {
  try {
    if (state) sessionStorage.setItem(SESSION, JSON.stringify(state));
    else sessionStorage.removeItem(SESSION);
  } catch {
    // The live flow still works if the browser declines session storage.
  }
}
function auth(state: PurchaseState) {
  return { orderId: state.invoice.orderId, recoverySecret: state.pending.secret };
}
function readPendingMismatch(config: PublicConfig) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(SESSION) ?? 'null') as PurchaseState | null;
    return Boolean(saved && saved.pending.config.keyId !== config.keyId);
  } catch { return false; }
}

export function Purchase({ config }: { config: PublicConfig }) {
  const [state, setState] = useState(() => restore(config));
  const [status, setStatus] = useState<OrderStatus>({ state: 'awaiting', confirmations: 0 });
  const [credential, setCredential] = useState<Credential | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState(() => readPendingMismatch(config) ? 'The issuer key changed. A saved invoice cannot be resumed with this key.' : '');
  const [qr, setQr] = useState('');
  const [time, setTime] = useState(Date.now());
  const [retry, setRetry] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const statusVersion = useRef(0);

  const poll = useCallback(async (live: PurchaseState, signal: () => boolean) => {
    const version = ++statusVersion.current;
    const next = await api<OrderStatus>('/api/issuance/status', auth(live));
    if (signal() && version === statusVersion.current) setStatus(next);
  }, []);
  const expired = status.state === 'expired';
  useEffect(() => {
    if (!state || credential || expired) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try { await poll(state, () => active); }
      catch (failure) { if (active) setError(errorText(failure)); }
      if (active) timer = setTimeout(tick, 5000);
    };
    void tick();
    return () => { active = false; clearTimeout(timer); };
  }, [state, credential, expired, poll, retry]);
  useEffect(() => {
    if (!state || credential) return;
    let active = true;
    QRCode.toDataURL(state.invoice.uri, { width: 236, margin: 4, errorCorrectionLevel: 'M' })
      .then(value => { if (active) setQr(value); })
      .catch(() => { if (active) setError('Could not render the QR code. Copy the payment link instead.'); });
    const clock = setInterval(() => setTime(Date.now()), 1000);
    return () => { active = false; clearInterval(clock); };
  }, [state, credential]);

  async function begin() {
    setWorking(true);
    setError('');
    setQr('');
    try {
      if (!crypto.subtle) throw new Error('Open BlindPost on localhost or over HTTPS to create a credit.');
      const pending = await prepareCredit(config);
      const invoice = await api<Invoice>('/api/issuance/orders', await orderRequest(pending));
      const next = { pending, invoice };
      cache(next);
      setTime(Date.now());
      ++statusVersion.current;
      setStatus({ state: 'awaiting', confirmations: 0 });
      setState(next);
    } catch (failure) { setError(errorText(failure)); }
    finally { setWorking(false); }
  }

  async function simulate() {
    if (!state) return;
    setWorking(true);
    setError('');
    try {
      const confirmed = await api<OrderStatus>('/api/demo/confirm', auth(state));
      ++statusVersion.current;
      setStatus(confirmed);
    }
    catch (failure) { setError(errorText(failure)); }
    finally { setWorking(false); }
  }

  async function finish() {
    if (!state) return;
    setWorking(true);
    setError('');
    try {
      const result = await api<{ blindSignature: string }>('/api/issuance/sign', auth(state));
      setCredential(await finalizeCredit(state.pending, result.blindSignature));
      cache(null);
      setState(null);
    } catch (failure) {
      setError(failure instanceof RequestError ? failure.message : 'The returned signature could not be finalized using your pinned key. Retry the claim.');
    } finally { setWorking(false); }
  }

  const readyToClaim = status.state === 'confirmed' || status.state === 'issued';
  const expiresIn = Math.max(0, Math.ceil(((state?.invoice.expiresAt ?? time) - time) / 1000));
  const json = credential ? JSON.stringify(credential, null, 2) : '';

  const stage = credential ? 3 : readyToClaim ? 2 : state ? 1 : 0;

  return <main className="page purchase-page">
    <div className="workbench">
      <section className="task" aria-labelledby="purchase-title">
        <header className="task-head">
          <h1 id="purchase-title">Send a question anonymously</h1>
          <p className="intro">Buy a single-use credit to send a question to the Research Q&amp;A inbox.</p>
        </header>

        <ol className="credit-progress" aria-label="Credit progress">
          {['Prepare', 'Confirm', 'Save'].map((label, index) => (
            <li key={label} aria-current={stage === index ? 'step' : undefined} className={stage > index ? 'complete' : undefined}>
              <span aria-hidden="true">{index + 1}</span>{label}
            </li>
          ))}
        </ol>

        <div className="purchase" aria-labelledby="purchase-heading">
          <div className="card-top">
            <h2 id="purchase-heading">{credential ? 'Anonymous credit ready' : state ? 'Confirm your payment' : 'Get a credit'}</h2>
            <div className="price"><strong>0.001 TAZ</strong><span>per message</span></div>
          </div>
          {error && <Alert>{error}</Alert>}
          {credential ? <>
            <Alert success>Your browser verified the credit. It can be used once.</Alert>
            <p>Save the JSON file somewhere private. Anyone with this file can send one message. Open the send page separately and import it when you’re ready.</p>
            <div className="actions">
              <Button onClick={() => {
                const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
                const link = document.createElement('a');
                link.href = url;
                link.download = 'blindpost-credit.json';
                link.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}>Save credit JSON</Button>
              <Copy value={json} label="credit JSON" />
              <a href="/redeem">Go to send a message</a>
            </div>
          </> : state ? <>
            <div className="invoice-state" role="status">
              <span className={'status-pill ' + status.state}>{statusLabel(status, config)}</span>
              {!readyToClaim && !expired && <span>{expiresIn > 0 ? `${Math.floor(expiresIn / 60)}:${String(expiresIn % 60).padStart(2, '0')} left` : 'Checking expiry…'}</span>}
            </div>
            {expired ? <>
              <p>The invoice has expired. Late payments require operator support and cannot issue a credit automatically.</p>
              <Button disabled={working} onClick={begin}>{working ? 'Preparing…' : 'Start a new invoice'}</Button>
            </> : <>
              {config.mode === 'demo' && <div className="demo-note"><strong>Payments are simulated.</strong> This request is an example. Do not send funds.</div>}
              {!readyToClaim && <>
                <div className="payment-layout">
                  {qr && <img className="qr" width="236" height="236" src={qr} alt="ZIP-321 payment request QR code" />}
                  <div className="payment-fields">
                    <PaymentValue label="Recipient address" value={state.invoice.address} />
                    <PaymentValue label="Amount (TAZ)" value={state.invoice.amount} />
                    <PaymentValue label="Payment memo" value={state.invoice.memo} />
                    <PaymentValue label="ZIP-321 payment link" value={state.invoice.uri} />
                  </div>
                </div>
                <p className="small-print">Use Zcash testnet and include the exact memo and amount. Payments observed after expiry require operator support.</p>
                {status.state === 'unavailable' && <Alert>The receiving wallet is unavailable. Check again before paying.</Alert>}
              </>}
              <div className="actions">
                {readyToClaim && <Button disabled={working} onClick={finish}>{working ? 'Finalizing…' : 'Claim anonymous credit'}</Button>}
                {!readyToClaim && config.mode === 'demo' && <Button disabled={working} onClick={simulate}>{working ? 'Confirming…' : 'Simulate confirmed test payment'}</Button>}
                {!readyToClaim && <button className="button secondary" disabled={refreshing} onClick={async () => {
                  setError('');
                  setRefreshing(true);
                  try { await poll(state, () => true); }
                  catch (failure) { setError(errorText(failure)); setRetry(value => value + 1); }
                  finally { setRefreshing(false); }
                }}>{refreshing ? 'Checking…' : 'Check payment'}</button>}
                {!readyToClaim && config.mode === 'testnet' && status.state !== 'unavailable' &&
                  <a className="button secondary" href={state.invoice.uri}>Open in wallet</a>}
              </div>
            </>}
          </> : <>
            {config.mode === 'demo' && <div className="demo-note"><strong>Payments are simulated.</strong> No wallet or funds needed.</div>}
            <div className="actions">
              <Button disabled={working} onClick={begin}>{working ? 'Preparing credit…' : 'Create payment request'}</Button>
              <a href="/redeem">I already have a credit</a>
            </div>
          </>}
        </div>
      </section>
      <PrivacyBoundary />
    </div>
  </main>;
}

function statusLabel(status: OrderStatus, config: PublicConfig) {
  switch (status.state) {
    case 'awaiting': return 'Awaiting payment';
    case 'confirming': return `Confirming · ${status.confirmations}/${config.minConfirmations}`;
    case 'confirmed': return 'Payment confirmed';
    case 'issued': return 'Credit ready to recover';
    case 'expired': return 'Expired';
    case 'unavailable': return 'Wallet unavailable';
  }
}

function PaymentValue({ label, value }: { label: string; value: string }) {
  return <div className="payment-value">
    <div><strong>{label}</strong><Copy value={value} label={label.toLowerCase()} /></div>
    <code tabIndex={0}>{value}</code>
  </div>;
}
