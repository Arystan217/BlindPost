import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { b64 } from '../shared/protocol.ts';
import type { Payment, PaymentOrder } from './payments.ts';

export type Order = PaymentOrder & {
  id: string;
  recoveryHash: string;
  blinded: string;
  state: 'awaiting' | 'confirmed' | 'expired' | 'issued';
  blindSignature: string | null;
  confirmations: number;
  createdAt: number;
};
export type Message = { id: string; text: string; createdAt: number; credited: 1 };
export type Stats = { awaiting: number; confirmed: number; issued: number; redeemed: number };

export class Storage {
  readonly db: DatabaseSync;

  constructor(directory: string) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(join(directory, 'inbox.sqlite'));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS deployment (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        key_id TEXT NOT NULL,
        valid_until INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS issuance_orders (
        id TEXT PRIMARY KEY,
        recoveryHash TEXT NOT NULL,
        blinded TEXT NOT NULL,
        address TEXT NOT NULL,
        memo TEXT NOT NULL UNIQUE,
        amount INTEGER NOT NULL,
        height INTEGER NOT NULL,
        createdAt INTEGER NOT NULL,
        expiresAt INTEGER NOT NULL,
        state TEXT NOT NULL DEFAULT 'awaiting' CHECK (state IN ('awaiting', 'confirmed', 'expired', 'issued')),
        blindSignature TEXT,
        confirmations INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      CREATE TABLE IF NOT EXISTS received_payments (
        network TEXT NOT NULL,
        txid TEXT NOT NULL,
        pool TEXT NOT NULL,
        output_index INTEGER NOT NULL,
        order_id TEXT NOT NULL UNIQUE REFERENCES issuance_orders(id),
        amount INTEGER NOT NULL,
        height INTEGER NOT NULL,
        confirmations INTEGER NOT NULL,
        PRIMARY KEY (network, txid, pool, output_index)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS spent_credits (
        fingerprint TEXT PRIMARY KEY,
        spent_at INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        inbox TEXT NOT NULL,
        text TEXT NOT NULL,
        createdAt INTEGER NOT NULL,
        credited INTEGER NOT NULL DEFAULT 1 CHECK (credited = 1)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS messages_latest ON messages(createdAt DESC, id DESC);
    `);
  }

  private atomic<T>(action: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  bindDeployment(keyId: string, validUntil: number) {
    this.db.prepare('INSERT OR IGNORE INTO deployment VALUES (1, ?, ?)').run(keyId, validUntil);
    const bound = this.db.prepare('SELECT key_id, valid_until FROM deployment WHERE singleton = 1').get();
    if (!bound || bound.key_id !== keyId || bound.valid_until !== validUntil) {
      throw new Error('The stored key or validity differs. Restore the original settings or use a new epoch.');
    }
  }

  create(order: Omit<Order, 'state' | 'blindSignature' | 'confirmations'>) {
    this.db.prepare(`
      INSERT INTO issuance_orders (id,recoveryHash,blinded,address,memo,amount,height,createdAt,expiresAt)
      VALUES (?,?,?,?,?,?,?,?,?)
    `).run(order.id, order.recoveryHash, order.blinded, order.address, order.memo,
      order.amount, order.height, order.createdAt, order.expiresAt);
  }

  order(id: string) {
    return this.db.prepare('SELECT * FROM issuance_orders WHERE id=?').get(id) as Order | undefined;
  }

  expire(id: string, now: number) {
    this.db.prepare("UPDATE issuance_orders SET state='expired' WHERE id=? AND state='awaiting' AND expiresAt<=?").run(id, now);
  }

  recordPayment(order: Order, payment: Payment, now: number) {
    return this.atomic(() => {
      const current = this.order(order.id);
      if (current?.state !== 'awaiting' || current.expiresAt <= now) return false;
      const inserted = this.db.prepare(`
        INSERT INTO received_payments VALUES (?,?,?,?,?,?,?,?)
        ON CONFLICT DO NOTHING
      `).run(payment.network, payment.txid, payment.pool, payment.index, order.id,
        payment.amount, payment.height, payment.confirmations);
      if (!inserted.changes) return false;
      this.db.prepare("UPDATE issuance_orders SET state='confirmed',confirmations=? WHERE id=?").run(payment.confirmations, order.id);
      return true;
    });
  }

  matchesReceipt(id: string, payment: Payment) {
    return Boolean(this.db.prepare(`
      SELECT 1 FROM received_payments WHERE order_id=? AND network=? AND txid=? AND pool=? AND output_index=?
    `).get(id, payment.network, payment.txid, payment.pool, payment.index));
  }

  saveSignature(id: string, signature: string) {
    return this.atomic(() => {
      this.db.prepare("UPDATE issuance_orders SET state='issued',blindSignature=? WHERE id=? AND state='confirmed'").run(signature, id);
      return this.order(id)?.blindSignature;
    });
  }

  redeem(fingerprint: string, inbox: string, text: string, now: number) {
    return this.atomic(() => {
      const insert = this.db.prepare('INSERT INTO spent_credits VALUES (?,?) ON CONFLICT DO NOTHING').run(fingerprint, now);
      if (!insert.changes) return null;
      const id = b64(randomBytes(18));
      this.db.prepare('INSERT INTO messages (id,inbox,text,createdAt) VALUES (?,?,?,?)').run(id, inbox, text, now);
      return id;
    });
  }

  messages() {
    return this.db.prepare('SELECT id,text,createdAt,credited FROM messages ORDER BY createdAt DESC,id DESC LIMIT 200').all() as Message[];
  }

  stats(): Stats {
    const counts = this.db.prepare(`
      SELECT count(*) FILTER (WHERE state='awaiting' AND expiresAt>?) AS awaiting,
             count(*) FILTER (WHERE state='confirmed') AS confirmed,
             count(*) FILTER (WHERE state='issued') AS issued
      FROM issuance_orders
    `).get(Date.now());
    const row = this.db.prepare('SELECT count(*) AS count FROM messages').get();
    return { awaiting: Number(counts?.awaiting), confirmed: Number(counts?.confirmed),
      issued: Number(counts?.issued), redeemed: Number(row?.count) };
  }

  close() { this.db.close(); }
}
