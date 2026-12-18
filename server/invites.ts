import { createHash, randomInt } from 'node:crypto';
import type { DB } from './db.ts';

/** Thrown for any unusable code. One message for all reasons, so a guesser learns nothing. */
export class InviteError extends Error {
  constructor() {
    super('That invite code isn’t valid. Ask for a new one.');
  }
}

// No 0/O/1/I/L, so a code read aloud or typed from a screenshot survives.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const GROUP = 5;
const GROUPS = 2; // 10 characters: about 50 bits

/** Case, spaces and dashes don't matter when typing a code. */
export const normalizeCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashCode = (code: string) => createHash('sha256').update(normalizeCode(code)).digest('hex');

export function generateCode(): string {
  const parts: string[] = [];
  for (let g = 0; g < GROUPS; g++) {
    let s = '';
    for (let i = 0; i < GROUP; i++) s += ALPHABET[randomInt(ALPHABET.length)];
    parts.push(s);
  }
  return parts.join('-');
}

export interface InviteOptions {
  label?: string;
  maxUses?: number;
  /** Days until it stops working; omit for no expiry. */
  days?: number;
  now?: Date;
}

/** Create an invite. The code is returned once and never stored in the clear. */
export function createInvite(db: DB, opts: InviteOptions = {}): { id: number; code: string; expiresAt: string | null } {
  const now = opts.now ?? new Date();
  const maxUses = opts.maxUses ?? 1;
  if (!Number.isInteger(maxUses) || maxUses < 1) throw new Error('Uses must be a whole number of at least 1');
  if (opts.days !== undefined && !(opts.days > 0)) throw new Error('Days must be more than 0');
  const expiresAt = opts.days ? new Date(now.getTime() + opts.days * 86_400_000).toISOString() : null;
  const code = generateCode();
  const row = db
    .prepare('INSERT INTO invites (code_hash, label, max_uses, created_at, expires_at) VALUES (?, ?, ?, ?, ?) RETURNING id')
    .get(hashCode(code), opts.label?.trim() || null, maxUses, now.toISOString(), expiresAt) as { id: number };
  return { id: row.id, code, expiresAt };
}

const USABLE = `revoked_at IS NULL AND uses < max_uses AND (expires_at IS NULL OR expires_at > ?)`;

/** Whether a code could be used right now (does not use it up). */
export function isInviteUsable(db: DB, code: string, now: Date): boolean {
  if (!normalizeCode(code)) return false;
  return Boolean(db.prepare(`SELECT 1 FROM invites WHERE code_hash = ? AND ${USABLE}`).get(hashCode(code), now.toISOString()));
}

/**
 * Use one use of a code, atomically (two people racing for a single-use code: exactly one wins).
 * Call inside the sign-up transaction so a failed sign-up doesn't burn the code.
 */
export function redeemInvite(db: DB, code: string, now: Date): number {
  const row = normalizeCode(code)
    ? (db
        .prepare(`UPDATE invites SET uses = uses + 1 WHERE code_hash = ? AND ${USABLE} RETURNING id`)
        .get(hashCode(code), now.toISOString()) as { id: number } | undefined)
    : undefined;
  if (!row) throw new InviteError();
  return row.id;
}

export interface InviteRow {
  id: number;
  label: string | null;
  uses: number;
  maxUses: number;
  createdAt: string;
  expiresAt: string | null;
  status: 'active' | 'used up' | 'expired' | 'revoked';
}

export function listInvites(db: DB, now = new Date()): InviteRow[] {
  const rows = db
    .prepare('SELECT id, label, uses, max_uses, created_at, expires_at, revoked_at FROM invites ORDER BY id')
    .all() as { id: number; label: string | null; uses: number; max_uses: number; created_at: string; expires_at: string | null; revoked_at: string | null }[];
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    uses: r.uses,
    maxUses: r.max_uses,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    status: r.revoked_at ? 'revoked' : r.expires_at && r.expires_at <= now.toISOString() ? 'expired' : r.uses >= r.max_uses ? 'used up' : 'active',
  }));
}

/** Stop a code from working. People who already signed up with it keep their accounts. */
export function revokeInvite(db: DB, id: number, now = new Date()): boolean {
  return db.prepare('UPDATE invites SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(now.toISOString(), id).changes > 0;
}
