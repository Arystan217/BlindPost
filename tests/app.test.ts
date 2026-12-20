import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/server/app.ts';
import { settings } from '../src/server/settings.ts';
import { finalizeCredit, orderRequest, prepareCredit } from '../src/shared/credit.ts';
import { b64, bytes, INVOICE_TTL, random, suite, importPublicKey } from '../src/shared/protocol.ts';
import type { Credential, Invoice, PublicConfig } from '../src/shared/protocol.ts';
import type { Storage } from '../src/server/storage.ts';

const secret = 'fixture-operator-secret-24+-characters';
type Claim = { orderId: string; recoverySecret: string };
type ApiResponse = { status: number; headers: Headers; body: Record<string, unknown> };

test('BlindPost HTTP protocol with a real issuer and SQLite', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'blindpost-test-'));
  const env = { DATA_DIR: directory, CREDIT_VALID_UNTIL: '2090-01-01T00:00:00Z', ADMIN_SECRET: secret };
  let currentTime = Date.now();
  const launch = async (mode: 'demo' | 'testnet') => {
    const instance = await createApp(settings(env, mode), () => currentTime);
    const server = instance.app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    const port = (server.address() as AddressInfo).port;
    return {
      ...instance,
      async request(path: string, body?: unknown, headers?: HeadersInit, raw = false): Promise<ApiResponse> {
        const requestHeaders = new Headers(headers);
        if (body !== undefined) requestHeaders.set('Content-Type', 'application/json');
        const response = await fetch(`http://127.0.0.1:${port}/api${path}`, {
          method: body === undefined ? 'GET' : 'POST', headers: requestHeaders,
          body: body === undefined ? undefined : raw ? String(body) : JSON.stringify(body),
        });
        return { status: response.status, headers: response.headers, body: await response.json() };
      },
      async close() {
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
        instance.store.close();
      },
    };
  };

  let demo = await launch('demo');
  t.after(async () => {
    try {
      await demo.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
  const create = async (config: PublicConfig = demo.config) => {
    const pending = await prepareCredit(config);
    const result = await demo.request('/issuance/orders', await orderRequest(pending));
    assert.equal(result.status, 201, JSON.stringify(result.body));
    const invoice = result.body as unknown as Invoice;
    const claim: Claim = { orderId: invoice.orderId, recoverySecret: pending.secret };
    return { pending, invoice, claim };
  };
  const confirm = (claim: Claim) => demo.request('/demo/confirm', claim);
  const sign = (claim: Claim) => demo.request('/issuance/sign', claim);
  const redeem = (credential: unknown, text = 'How do you test research prototypes?') =>
    demo.request('/messages/redeem', { credential, text });
  const mint = async (config?: PublicConfig) => {
    const order = await create(config);
    assert.equal((await confirm(order.claim)).status, 200);
    const issued = await sign(order.claim);
    assert.equal(issued.status, 200, JSON.stringify(issued.body));
    return { ...order, credential: await finalizeCredit(order.pending, String(issued.body.blindSignature)) };
  };

  let first: Awaited<ReturnType<typeof create>>;
  let settledSig: string;
  let credit: Credential;
  const admin = { Authorization: 'Bearer ' + secret };
  await t.test('public config and independent invoice/serial values with no cookies', async () => {
    const configResponse = await demo.request('/config');
    const health = await demo.request('/health');
    assert.equal(configResponse.status, 200);
    assert.deepEqual(health.body, { mode: 'demo', ready: true });
    assert.equal(configResponse.headers.get('set-cookie'), null);
    assert.equal(configResponse.headers.get('cache-control'), 'no-store');
    assert.match(configResponse.headers.get('content-security-policy')!, /script-src 'self'/);
    assert.equal(configResponse.headers.get('referrer-policy'), 'no-referrer');
    assert(!JSON.stringify({ configResponse, health }).includes(secret));
    first = await create();
    const other = await create();
    assert.notEqual(first.invoice.memo, other.invoice.memo);
    assert.notEqual(first.claim.orderId, other.claim.orderId);
    assert.notEqual(first.pending.prepared, other.pending.prepared);
    assert.notEqual(first.pending.blinded, other.pending.blinded);
    assert.notEqual(first.pending.secret, other.pending.secret);
    assert.equal(first.invoice.amount, '0.001');
    // Windows uses ACLs rather than POSIX owner/group permission bits.
    if (process.platform !== 'win32') {
      assert.equal(statSync(join(settings(env, 'demo').directory, 'issuer.pkcs8')).mode & 0o777, 0o600);
    }
  });

  await t.test('unpaid, unauthorized and changed-input requests do not sign', async () => {
    assert.deepEqual((await demo.request('/issuance/status', first.claim)).body, { state: 'awaiting', confirmations: 0 });
    assert.equal((await sign(first.claim)).status, 409);
    assert.equal((await sign({ ...first.claim, recoverySecret: b64(random(32)) })).status, 404);
    assert.equal((await demo.request('/issuance/sign', { orderId: first.claim.orderId, memo: first.invoice.memo })).status, 400);
    assert.equal((await confirm({ ...first.claim, recoverySecret: b64(random(32)) })).status, 404);
    assert.equal((await demo.request('/issuance/sign', { ...first.claim, blinded: first.pending.blinded })).status, 400);
    assert.equal(demo.store.order(first.claim.orderId)?.blinded, first.pending.blinded);
  });

  await t.test('concurrent issuance retries return the one persisted blind signature', async () => {
    const simulated = await Promise.all([confirm(first.claim), confirm(first.claim)]);
    assert(simulated.every(result => result.status === 200 && result.body.state === 'confirmed'));
    const results = await Promise.all(Array.from({ length: 5 }, () => sign(first.claim)));
    assert(results.every(result => result.status === 200));
    settledSig = String(results[0].body.blindSignature);
    assert(results.every(result => result.body.blindSignature === settledSig));
    assert.equal(demo.store.order(first.claim.orderId)?.blindSignature, settledSig);
    credit = await finalizeCredit(first.pending, settledSig);
    assert.deepEqual(Object.keys(credit).sort(), ['keyId', 'preparedMessage', 'signature', 'version']);
    for (const value of [first.invoice.orderId, first.invoice.memo, first.pending.secret, first.pending.blinded]) {
      assert(!JSON.stringify(credit).includes(value));
    }
    assert.equal(await suite.verify(await importPublicKey(demo.config), bytes(credit.signature), bytes(credit.preparedMessage)), true);
  });

  await t.test('altered prepared prefix, serial, signature, wrong key and malformed formats are rejected', async () => {
    const prepared = bytes(credit.preparedMessage);
    const modifiedPrefix = prepared.slice();
    modifiedPrefix[0] ^= 1;
    const modifiedSerial = prepared.slice();
    modifiedSerial[modifiedSerial.length - 10] ^= 1;
    const modifiedSignature = bytes(credit.signature);
    modifiedSignature[150] ^= 1;
    for (const altered of [
      { ...credit, preparedMessage: b64(modifiedPrefix) },
      { ...credit, preparedMessage: b64(modifiedSerial) },
      { ...credit, signature: b64(modifiedSignature) },
      { ...credit, keyId: b64(random(32)) },
    ]) assert.equal((await redeem(altered)).status, 422);
    for (const malformed of [
      { ...credit, signature: 'x' }, { ...credit, version: 2 },
      { ...credit, preparedMessage: credit.preparedMessage + '=' },
      { ...credit, preparedMessage: 'AA' }, { ...credit, txid: 'unused' },
    ]) assert.equal((await redeem(malformed)).status, 400);
  });

  await t.test('a correctly signed message still has to match issuer, inbox, epoch and mode', async () => {
    for (const scope of [{ issuer: 'other' }, { inbox: 'other' }, { epoch: 'other' }, { mode: 'testnet' } as const]) {
      const minted = await mint({ ...demo.config, ...scope });
      const result = await redeem(minted.credential);
      assert.equal(result.status, 422);
      assert.match(String(result.body.error), /different issuer/i);
    }
  });

  await t.test('atomic redemption race persists one credit and one independent plaintext message', async () => {
    const message = '<script>alert("fiction")</script>';
    const results = await Promise.all([redeem(credit, message), redeem(credit, message)]);
    assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
    assert.deepEqual(Object.keys(results.find(result => result.status === 201)!.body), ['receipt']);
    assert.equal((await redeem(credit)).status, 409);
    assert.equal((await demo.request('/admin/messages')).status, 401);
    assert.equal((await demo.request('/admin/stats', undefined, { Authorization: 'Bearer wrong' })).status, 401);
    const list = await demo.request('/admin/messages', undefined, admin);
    const rows = list.body.messages as Array<Record<string, unknown>>;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].text, message);
    assert.deepEqual(Object.keys(rows[0]).sort(), ['createdAt', 'credited', 'id', 'text']);
    assert.equal(demo.store.db.prepare('SELECT count(*) AS count FROM spent_credits').get()?.count, 1);
    assert.equal(demo.store.db.prepare("PRAGMA foreign_key_list('messages')").all().length, 0);
  });

  await t.test('same serial with a separately prepared RFC 9474 signature stays spent', async () => {
    const message = bytes(credit.preparedMessage).slice(32);
    const prepared = suite.prepare(message);
    const key = await importPublicKey(demo.config);
    const blinded = await suite.blind(key, prepared);
    const pending = { config: demo.config, prepared: b64(prepared), inverse: b64(blinded.inv), blinded: b64(blinded.blindedMsg), secret: b64(random(32)) };
    const creation = await demo.request('/issuance/orders', await orderRequest(pending));
    assert.equal(creation.status, 201);
    const claim = { orderId: String(creation.body.orderId), recoverySecret: pending.secret };
    assert.equal((await confirm(claim)).status, 200);
    const issued = await sign(claim);
    const sameSerial = await finalizeCredit(pending, String(issued.body.blindSignature));
    assert.notEqual(sameSerial.preparedMessage, credit.preparedMessage);
    assert.equal((await redeem(sameSerial)).status, 409);
  });

  await t.test('validation and SQLite rollback leave the credit unspent when saving the message fails', async () => {
    const minted = await mint();
    assert.equal((await redeem(minted.credential, 'é'.repeat(1001))).status, 400);
    assert.equal((await redeem(minted.credential, '  ')).status, 400);
    assert.equal((await demo.request('/messages/redeem', { credential: minted.credential, text: 'hello', invoice: 'forbidden' })).status, 400);
    assert.equal((await demo.request('/messages/redeem', '{', undefined, true)).status, 400);
    assert.equal((await demo.request('/messages/redeem', { text: 'z'.repeat(14_000) })).status, 413);
    assert.equal((await demo.request('/messages/redeem', { credential: minted.credential, text: 'hello' }, { Origin: 'https://untrusted.example' })).status, 403);
    demo.store.db.exec("CREATE TRIGGER test_insert_failure BEFORE INSERT ON messages BEGIN SELECT RAISE(ABORT, 'test'); END;");
    assert.equal((await redeem(minted.credential)).status, 500);
    demo.store.db.exec('DROP TRIGGER test_insert_failure');
    assert.equal((await redeem(minted.credential, 'é'.repeat(1000))).status, 201);
  });

  await t.test('a wallet output cannot fund two orders', async () => {
    const a = await create();
    const b = await create();
    const evidence = { network: 'demo', txid: '9'.repeat(64), pool: 'orchard', index: 1, amount: 100_000, height: 2, confirmations: 1 } as const;
    const storage: Storage = demo.store;
    assert(storage.recordPayment(storage.order(a.claim.orderId)!, evidence, currentTime));
    assert(!storage.recordPayment(storage.order(b.claim.orderId)!, evidence, currentTime));
    assert.equal((await sign(b.claim)).status, 409);
  });

  await t.test('invoice and campaign expiry are enforced', async () => {
    const order = await create();
    const original = currentTime;
    try {
      currentTime += INVOICE_TTL + 1;
      assert.equal((await demo.request('/issuance/status', order.claim)).body.state, 'expired');
      assert.equal((await confirm(order.claim)).status, 410);
      assert.equal((await sign(order.claim)).status, 410);
      currentTime = demo.config.validUntil + 1;
      assert.equal((await redeem(credit)).status, 410);
    } finally { currentTime = original; }
  });

  await t.test('testnet scope uses separate storage and cannot simulate or auto-fallback', async () => {
    const live = await launch('testnet');
    try {
      assert.notEqual(live.config.keyId, demo.config.keyId);
      assert.equal((await live.request('/demo/confirm', first.claim)).status, 404);
      assert.equal((await live.request('/messages/redeem', { credential: credit, text: 'hello' })).status, 422);
      const health = await live.request('/health');
      assert.equal(health.status, 503);
      assert.equal(health.body.mode, 'testnet');
      assert.equal(health.body.ready, false);
      assert.equal((await live.request('/issuance/orders', await orderRequest(await prepareCredit(live.config)))).status, 503);
      assert.equal((await live.request('/admin/messages', undefined, admin)).status, 200);
      assert.equal(live.store.stats().issued, 0);
    } finally { await live.close(); }
  });

  await t.test('restart retains key, blind signature, messages and replay state', async () => {
    const previous = demo.config.keyId;
    await demo.close();
    demo = await launch('demo');
    assert.equal(demo.config.keyId, previous);
    assert.equal((await sign(first.claim)).body.blindSignature, settledSig);
    assert.equal((await redeem(credit)).status, 409);
    assert(demo.store.stats().redeemed > 0);
  });
});
