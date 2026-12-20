import { useState } from 'react';
import type { ReactNode } from 'react';
import type { PublicConfig } from '../shared/protocol.ts';

export function Header({ config, path }: { config: PublicConfig | null; path: string }) {
  return <header className="topbar"><div className="topbar-inner">
    <a className="wordmark" href="/" aria-label="BlindPost home"><span className="brand-mark" aria-hidden="true">bp</span>BlindPost</a>
    <nav aria-label="Main">
      <a href="/" aria-current={path === '/' ? 'page' : undefined}>Get a credit</a>
      <a href="/redeem" aria-current={path === '/redeem' ? 'page' : undefined}>Send a message</a>
      <a className="operator-link" href="/inbox" aria-current={path === '/inbox' ? 'page' : undefined}>Inbox</a>
    </nav>
    {config && <span className={'mode ' + config.mode}>{config.mode === 'demo' ? 'Demo mode' : 'Zcash testnet'}</span>}
  </div></header>;
}
export function Footer() {
  return <footer className="footer"><span>BlindPost</span><span>Zcash Build Weekend</span></footer>;
}
export function Button({ children, ...props }: React.ComponentProps<'button'>) {
  return <button className="button primary" {...props}>{children}</button>;
}
export function Alert({ children, success = false }: { children: ReactNode; success?: boolean }) {
  return <div className={'alert ' + (success ? 'positive' : 'negative')} role={success ? 'status' : 'alert'}>{children}</div>;
}
export function Copy({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState('Copy');
  return <button type="button" className="copy" aria-label={'Copy ' + label} onClick={async () => {
    try {
      await navigator.clipboard.writeText(value);
      setState('Copied');
    } catch {
      setState('Select to copy');
    }
  }}>{state}</button>;
}
export function HowItWorks() {
  return <details className="privacy">
    <summary>Read the privacy details</summary>
    <div className="privacy-body">
      <p>Your browser blinds a random credit before purchase. After a confirmed payment, BlindPost signs the blinded credit. Your browser finalizes it and saves it locally. The inbox verifies the resulting signature when you send a message.</p>
      <p>The issuer sees a payment and a blinded credit. The inbox sees the signed credit and your message. The shared key ID identifies the campaign. Timing, IP addresses, and browser metadata can still reveal a connection.</p>
    </div>
  </details>;
}

export function PrivacyBoundary() {
  return <aside className="boundary" aria-labelledby="boundary-title">
    <h2 id="boundary-title">What each step receives</h2>
    <dl className="record-path">
      <div className="record">
        <dt>Payment verifier</dt>
        <dd><span>Amount</span><span>Invoice memo</span></dd>
      </div>
      <div className="record">
        <dt>Recipient inbox</dt>
        <dd><span>Signed credit</span><span>Your message</span></dd>
      </div>
    </dl>
    <p className="record-detail">The signed credit carries no payment reference.</p>
    <HowItWorks />
  </aside>;
}
