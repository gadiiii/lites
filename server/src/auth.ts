/**
 * auth.ts — Password for the admin interface.
 *
 * The password comes from one of two places:
 *   - ADMIN_PASSWORD in the environment or .env. It wins, and can only be
 *     changed there.
 *   - Setup → Access, kept as a salted hash in access.json beside the show
 *     file. It isn't part of the show, so exports and backups never hold it.
 *     Deleting that file and restarting is the way back in for a lost password.
 * With neither, the admin interface is open to everyone on the network.
 *
 * Logging in returns a random token, sent as `Authorization: Bearer <token>`
 * or `?token=` on the WebSocket URL. Performer connections (?role=simple) need
 * none. With a password from Setup, tokens (hashed) survive a restart, so
 * restarting lites mid-show doesn't sign every iPad out.
 *
 * Optional API_KEY: a long-lived key for external controllers (Companion,
 * HTTP API). It is accepted anywhere a token is, and can also be used as the
 * login password to obtain a session token.
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';

const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_TOKENS = 500;
export const MIN_PASSWORD = 6;

interface Saved {
  salt: string;
  hash: string;
  /** Hash of each token → expiry epoch ms */
  tokens: Record<string, number>;
}

const scrypt = promisify(crypto.scrypt) as (password: string, salt: string, length: number) => Promise<Buffer>;
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const same = (a: string, b: string) => crypto.timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));

export class Auth {
  private tokens = new Map<string, number>();
  private saved: { salt: string; hash: string } | null = null;

  constructor(
    private readonly envPassword: string | null,
    private readonly apiKey: string | null = null,
    private readonly file: string | null = null,
  ) {
    if (!envPassword && file) this.load(file);
  }

  /** Whether a password is needed */
  get enabled(): boolean {
    return !!this.envPassword || this.saved !== null;
  }

  /** Set outside lites, so it can't be changed from Setup */
  get fromEnvironment(): boolean {
    return !!this.envPassword;
  }

  /** A fresh token, or null if the password is wrong. Without a password, always succeeds. */
  async login(attempt: string): Promise<string | null> {
    if (!this.enabled) return crypto.randomBytes(32).toString('hex'); // any token will do, so none is kept
    const ok = (!!this.apiKey && same(attempt, this.apiKey)) || await this.isPassword(attempt);
    return ok ? this.issue() : null;
  }

  /** Whether `attempt` is the password itself. The API key doesn't count. */
  async isPassword(attempt: string): Promise<boolean> {
    if (this.envPassword) return same(attempt, this.envPassword);
    if (!this.saved) return false;
    // Hashing takes a while on purpose; scryptSync would hold up the DMX output
    const { salt, hash } = this.saved;
    return same((await scrypt(attempt, salt, 32)).toString('hex'), hash);
  }

  /** True for a current token or the API key, and for anything when there's no password. */
  isValid(token: string): boolean {
    if (!this.enabled) return true;
    if (!token) return false;
    if (this.apiKey && same(token, this.apiKey)) return true;
    const exp = this.tokens.get(sha256(token));
    return exp !== undefined && Date.now() < exp;
  }

  /**
   * Set, change or (with null) remove the password. Signs every device out, and
   * returns a token for the one that asked. Throws if it can't be saved.
   */
  async setPassword(password: string | null): Promise<string> {
    const before = { saved: this.saved, tokens: this.tokens };
    const salt = crypto.randomBytes(16).toString('hex');
    this.saved = password === null ? null : { salt, hash: (await scrypt(password, salt, 32)).toString('hex') };
    this.tokens = new Map();
    try {
      if (this.saved) return this.issue(true);
      if (this.file) fs.rmSync(this.file, { force: true });
      return '';
    } catch (e) {
      ({ saved: this.saved, tokens: this.tokens } = before);
      throw e;
    }
  }

  logout(token: string): void {
    if (this.tokens.delete(sha256(token))) this.trySave();
  }

  private issue(mustSave = false): string {
    const now = Date.now();
    for (const [t, exp] of this.tokens) if (now >= exp) this.tokens.delete(t);
    // Oldest first. Companion takes a new one on every reconnect
    for (const t of this.tokens.keys()) if (this.tokens.size >= MAX_TOKENS) this.tokens.delete(t); else break;
    const token = crypto.randomBytes(32).toString('hex');
    this.tokens.set(sha256(token), now + TOKEN_TTL_MS);
    if (mustSave) this.save(); else this.trySave();
    return token;
  }

  private load(file: string): void {
    let text: string;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
      text = '';
    }
    try {
      const { salt, hash, tokens } = JSON.parse(text) as Saved;
      if (typeof salt !== 'string' || typeof hash !== 'string') throw new Error('incomplete');
      this.saved = { salt, hash };
      this.tokens = new Map(Object.entries(tokens ?? {}));
    } catch {
      // There was a password, so stay locked rather than open up to the whole network
      this.saved = { salt: '', hash: '' };
      console.error(`[Auth] Can't read "${file}", so nobody can sign in. Delete it and restart lites to go without a password.`);
    }
  }

  private save(): void {
    if (!this.file || !this.saved) return;
    const data: Saved = { ...this.saved, tokens: Object.fromEntries(this.tokens) };
    const tmp = `${this.file}.tmp`;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const fd = fs.openSync(tmp, 'w', 0o600);
    try {
      fs.writeSync(fd, JSON.stringify(data));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, this.file);
  }

  /** A sign-in that can't be saved still works until lites restarts. */
  private trySave(): void {
    try { this.save(); }
    catch (e) { console.error('[Auth] Could not save sign-ins:', (e as Error).message); }
  }
}
