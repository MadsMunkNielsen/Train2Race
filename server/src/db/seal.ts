import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

// Watch-platform tokens are encrypted at rest when TOKEN_ENCRYPTION_KEY is set
// (AES-256-GCM, key = SHA-256 of the variable). Values written before a key was set
// stay readable, and are sealed the next time they are saved.

const PREFIX = 'enc:v1:';

export class Sealer {
  private key?: Buffer;

  constructor(secret?: string) {
    if (secret) this.key = createHash('sha256').update(secret).digest();
  }

  get enabled(): boolean {
    return !!this.key;
  }

  seal(plain: string): string;
  seal(plain: string | undefined): string | undefined;
  seal(plain: string | undefined): string | undefined {
    if (plain === undefined || !this.key) return plain;
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
  }

  open(stored: string): string;
  open(stored: string | null | undefined): string | undefined;
  open(stored: string | null | undefined): string | undefined {
    if (stored === null || stored === undefined) return undefined;
    if (!stored.startsWith(PREFIX)) return stored;
    if (!this.key) throw new Error('A stored token is encrypted but TOKEN_ENCRYPTION_KEY is not set.');
    const raw = Buffer.from(stored.slice(PREFIX.length), 'base64');
    const decipher = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  }
}
