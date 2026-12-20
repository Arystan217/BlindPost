import { timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import {
  ALGORITHM, b64, bytes, credentialSchema, creditFingerprint, INVOICE_TTL, MAX_MESSAGE_BYTES,
  parsePrepared, PRICE_ZAT, random, RSA_BYTES, sameScope, sha256, suite, utf8,
} from '../shared/protocol.ts';
import type { Invoice, OrderStatus, PublicConfig } from '../shared/protocol.ts';
import { ApiError, input } from './errors.ts';
import { DemoPayments, formatAmount, paymentUri, ZecdPayments } from './payments.ts';
import type { PaymentSource } from './payments.ts';
import { loadIssuer } from './settings.ts';
import type { Settings } from './settings.ts';
import { Storage } from './storage.ts';
import type { Order } from './storage.ts';

const newOrder = z.strictObject({ keyId: z.string().length(43), blinded: z.string().length(512), recoveryHash: z.string().length(43) });
const claim = z.strictObject({ orderId: z.string().regex(/^[A-Za-z0-9_-]{32}$/), recoverySecret: z.string().length(43) });
const redemption = z.strictObject({ credential: credentialSchema, text: z.string().max(MAX_MESSAGE_BYTES) });
const walletUnavailable = 'Payment service unavailable. The operator must configure and sync the testnet receiving wallet.';

function decode(value: string, length?: number) {
  try { return bytes(value, length); }
  catch { throw new ApiError(400, 'Invalid base64url length or encoding'); }
}
function throttle(capacity: number, windowMs: number) {
  let tokens = capacity;
  let updated = Date.now();
  return (_req: Request, _res: Response, next: NextFunction) => {
    const now = Date.now();
    tokens = Math.min(capacity, tokens + (now - updated) * capacity / windowMs);
    updated = now;
    if (tokens < 1) return next(new ApiError(429, 'Too many requests. Try again in a few seconds.'));
    tokens--;
    next();
  };
}

export async function createApp(settings: Settings, now = Date.now) {
  const issuer = await loadIssuer(settings.directory, settings.scope, settings.adminSecret);
  const store = new Storage(settings.directory);
  try { store.bindDeployment(issuer.keyId, settings.validUntil); }
  catch (error) { store.close(); throw error; }
  const demo = settings.scope.mode === 'demo' ? new DemoPayments() : null;
  const payments: PaymentSource = demo ?? new ZecdPayments(settings.wallet);
  const config: PublicConfig = {
    ...issuer.scope, algorithm: ALGORITHM, keyId: issuer.keyId, publicKey: issuer.publicKey,
    validUntil: settings.validUntil, priceZat: PRICE_ZAT, invoiceMs: INVOICE_TTL,
    minConfirmations: settings.minConfirmations,
  };
  const adminHash = await sha256(utf8.encode(issuer.secret));
  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');
  app.use((_req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    });
    next();
  });
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.method === 'POST') {
      const origin = req.get('origin');
      if (origin && origin !== settings.origin) return next(new ApiError(403, 'Request origin is not allowed'));
      if (!req.is('application/json')) return next(new ApiError(415, 'Use application/json'));
    }
    next();
  });
  app.use('/api', express.json({ limit: '12kb', strict: true, inflate: false }));

  const ensureAcceptance = () => {
    if (now() >= config.validUntil) throw new ApiError(410, 'This credit campaign has expired');
  };

  async function authorized(req: Request) {
    const body = input(claim, req.body);
    const digest = await sha256(decode(body.recoverySecret, 32));
    const order = store.order(body.orderId);
    const expected = order ? bytes(order.recoveryHash, 32) : new Uint8Array(32);
    if (!timingSafeEqual(digest, expected) || !order) throw new ApiError(404, 'Issuance or recovery secret is invalid');
    return order;
  }

  async function refresh(order: Order): Promise<OrderStatus> {
    if (order.state === 'awaiting' && order.expiresAt <= now()) {
      store.expire(order.id, now());
      order = store.order(order.id) ?? order;
    }
    if (order.state !== 'awaiting') return { state: order.state, confirmations: order.confirmations };
    let payment;
    try { payment = await payments.inspect(order); }
    catch { return { state: 'unavailable', confirmations: 0 }; }
    if (payment && payment.confirmations >= config.minConfirmations) store.recordPayment(order, payment, now());
    store.expire(order.id, now());
    const current = store.order(order.id) ?? order;
    if (current.state !== 'awaiting') return { state: current.state, confirmations: current.confirmations };
    return { state: payment ? 'confirming' : 'awaiting', confirmations: payment?.confirmations ?? 0 };
  }

  app.get('/api/config', (_req, res) => { res.json(config); });
  app.get('/api/health', throttle(50, 10_000), async (_req, res) => {
    try {
      const target = await payments.target();
      res.json({ mode: config.mode, ready: true, ...(demo ? {} : { scannedHeight: target.height }) });
    } catch {
      res.status(503).json({ mode: config.mode, ready: false, error: walletUnavailable });
    }
  });

  app.post('/api/issuance/orders', throttle(30, 60_000), async (req, res) => {
    ensureAcceptance();
    const { keyId, blinded, recoveryHash } = input(newOrder, req.body);
    if (keyId !== config.keyId) throw new ApiError(409, 'Issuer key changed. Reload before creating another credit.');
    decode(blinded, RSA_BYTES);
    decode(recoveryHash, 32);
    let target;
    try { target = await payments.target(); }
    catch { throw new ApiError(503, walletUnavailable); }
    ensureAcceptance();
    const id = b64(random(24));
    const memo = 'BP1:' + b64(random(16));
    const createdAt = now();
    const expiresAt = Math.min(createdAt + INVOICE_TTL, config.validUntil);
    const uri = paymentUri(target.address, PRICE_ZAT, memo);
    store.create({ id, recoveryHash, blinded, address: target.address, memo, amount: PRICE_ZAT, height: target.height, createdAt, expiresAt });
    const invoice: Invoice = { orderId: id, address: target.address, amount: formatAmount(PRICE_ZAT), memo, uri, expiresAt };
    res.status(201).json(invoice);
  });

  app.post('/api/issuance/status', throttle(160, 10_000), async (req, res) => {
    res.json(await refresh(await authorized(req)));
  });

  app.post('/api/issuance/sign', throttle(45, 30_000), async (req, res) => {
    const order = await authorized(req);
    ensureAcceptance();
    const status = await refresh(order);
    const current = store.order(order.id) ?? order;
    if (current.blindSignature) {
      res.json({ blindSignature: current.blindSignature });
      return;
    }
    if (status.state === 'expired') throw new ApiError(410, 'Invoice expired');
    if (status.state === 'unavailable') throw new ApiError(503, walletUnavailable);
    if (current.state !== 'confirmed') throw new ApiError(409, 'Payment has not been confirmed');
    if (!demo) {
      let payment;
      try { payment = await payments.inspect(current); }
      catch { throw new ApiError(503, walletUnavailable); }
      if (!payment || payment.confirmations < config.minConfirmations || !store.matchesReceipt(current.id, payment)) {
        throw new ApiError(409, 'The recorded payment is awaiting wallet reconfirmation');
      }
    }
    let signature;
    try { signature = await suite.blindSign(issuer.key, bytes(current.blinded, RSA_BYTES)); }
    catch { throw new ApiError(422, 'The blinded request could not be signed'); }
    ensureAcceptance();
    const saved = store.saveSignature(current.id, b64(signature));
    if (!saved) throw new ApiError(409, 'The issuance state changed. Check the invoice again.');
    res.json({ blindSignature: saved });
  });

  if (demo) {
    app.post('/api/demo/confirm', throttle(45, 30_000), async (req, res) => {
      const order = await authorized(req);
      ensureAcceptance();
      const status = await refresh(order);
      if (status.state === 'expired') throw new ApiError(410, 'Invoice expired');
      if (status.state === 'awaiting') {
        const simulated = await demo.simulate(order, config.minConfirmations, Buffer.from(random(32)).toString('hex'), now());
        if (!simulated || !store.recordPayment(order, simulated, now())) {
          const current = store.order(order.id);
          if (current?.state !== 'confirmed' && current?.state !== 'issued') {
            throw new ApiError(409, 'The simulated payment could not be applied');
          }
        }
      }
      res.json(await refresh(store.order(order.id) ?? order));
    });
  }

  app.post('/api/messages/redeem', throttle(90, 30_000), async (req, res) => {
    ensureAcceptance();
    const { credential, text } = input(redemption, req.body, 'Invalid credential or message fields');
    if (!text.trim() || utf8.encode(text).length > MAX_MESSAGE_BYTES || text.includes('\x00')) {
      throw new ApiError(400, 'Enter a message between 1 and 2,000 UTF-8 bytes');
    }
    if (credential.keyId !== config.keyId) throw new ApiError(422, 'Credit belongs to a different issuer, inbox, epoch or mode');
    const prepared = decode(credential.preparedMessage);
    const signature = decode(credential.signature, RSA_BYTES);
    if (prepared.length < 80 || prepared.length > 280) throw new ApiError(400, 'Invalid prepared credit size');
    if (!(await suite.verify(issuer.verifyKey, signature, prepared))) throw new ApiError(422, 'Invalid credit signature');
    let parsed;
    try { parsed = parsePrepared(prepared); }
    catch { throw new ApiError(422, 'Invalid signed credit format'); }
    if (!sameScope(parsed.scope, config)) throw new ApiError(422, 'Credit belongs to a different issuer, inbox, epoch or mode');
    const fingerprint = b64(await creditFingerprint(config, parsed.serial));
    ensureAcceptance();
    const receipt = store.redeem(fingerprint, config.inbox, text, now());
    if (!receipt) throw new ApiError(409, 'This credit has already been used');
    res.status(201).json({ receipt });
  });

  app.use('/api/admin', throttle(50, 10_000), async (req, _res, next) => {
    const header = req.get('authorization');
    const secret = header?.startsWith('Bearer ') ? header.slice(7) : '';
    if (!secret || secret.length > 512 || !timingSafeEqual(await sha256(utf8.encode(secret)), adminHash)) {
      throw new ApiError(401, 'Operator access required');
    }
    next();
  });
  app.get('/api/admin/messages', (_req, res) => { res.json({ messages: store.messages() }); });
  app.get('/api/admin/stats', (_req, res) => { res.json(store.stats()); });
  app.use('/api', (_req, _res, next) => next(new ApiError(404, 'This endpoint is unavailable')));
  app.use(express.static(settings.dist, { index: false, dotfiles: 'ignore' }));
  app.get(['/', '/redeem', '/inbox'], (_req, res) => {
    res.set('Cache-Control', 'no-cache').sendFile(join(settings.dist, 'index.html'));
  });

  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(error);
    if (error instanceof ApiError) return res.status(error.status).json({ error: error.message });
    if (typeof error === 'object' && error && 'status' in error) {
      if (error.status === 413) return res.status(413).json({ error: 'Request is too large' });
      if (error.status === 400) return res.status(400).json({ error: 'Malformed JSON request' });
      if (error.status === 415) return res.status(415).json({ error: 'Unsupported request encoding' });
      if (error.status === 404) return res.status(404).json({ error: 'Page not found. Run npm run build first.' });
    }
    console.error('BlindPost request failed internally');
    return res.status(500).json({ error: 'The request could not be completed' });
  });

  return { app, store, config, secretPath: settings.adminSecret ? null : issuer.secretPath };
}
