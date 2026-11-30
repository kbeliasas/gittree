import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export interface SessionOptions {
  /** The first sign-in token (printed at startup). Random unless given (the dev server passes one so restarts keep working). */
  token?: string;
  /** Cookie value a token is swapped for. Random unless given. */
  secret?: string;
  /** Where the first link leads once signed in. Default: the home page. */
  next?: string;
}

/** How long a sign-in link from a second `gittree` stays valid. */
export const LINK_TTL_MS = 10 * 60_000;
/** Sign-in links kept at once, besides the first one; the oldest go first. */
const MAX_LINKS = 20;

interface Link {
  token: string;
  /** A path on this server. */
  next: string;
  /** Milliseconds since the epoch; null: never (the first link). */
  expires: number | null;
  used: boolean;
}

export type Redeemed = { secret: string; next: string } | { failure: 'invalid' | 'used' | 'expired' };

/**
 * The CLI opens `/auth?token=…`; the server swaps the token, once, for an HttpOnly cookie holding
 * `secret`. Every other request must carry that cookie. A second `gittree` asks the running
 * server for another link (PLAN §8 single instance): each token works once and leads to the
 * repository that `gittree` was started for.
 */
export class Session {
  readonly token: string;
  readonly #secret: string;
  readonly #links: Link[];

  constructor(options: SessionOptions = {}) {
    this.token = options.token ?? randomSecret();
    this.#secret = options.secret ?? randomSecret();
    this.#links = [{ token: this.token, next: options.next ?? '/', expires: null, used: false }];
  }

  /** A new one-time sign-in token that leads to `next` (a path on this server), valid for LINK_TTL_MS. */
  issue(next: string, now: number = Date.now()): string {
    const token = randomSecret();
    this.#links.push({ token, next, expires: now + LINK_TTL_MS, used: false });
    const [first, ...others] = this.#links;
    const kept = others.filter((link) => !link.used && (link.expires ?? Infinity) > now).slice(-MAX_LINKS);
    this.#links.splice(0, this.#links.length, ...(first ? [first] : []), ...kept);
    return token;
  }

  /** Swaps a valid, unused token for the cookie secret and where its link leads. */
  redeem(candidate: string | undefined, now: number = Date.now()): Redeemed {
    const link = this.#find(candidate);
    if (!link) return { failure: 'invalid' };
    if (link.used) return { failure: 'used' };
    if (link.expires !== null && link.expires <= now) return { failure: 'expired' };
    link.used = true;
    return { secret: this.#secret, next: link.next };
  }

  /**
   * Where a link leads, for a browser that is signed in already (it just continues there). The
   * token is spent either way; null when it isn't one of this server's.
   */
  follow(candidate: string | undefined): string | null {
    const link = this.#find(candidate);
    if (!link) return null;
    link.used = true;
    return link.next;
  }

  isValidCookie(value: string | undefined): boolean {
    return value !== undefined && safeEqual(value, this.#secret);
  }

  #find(candidate: string | undefined): Link | undefined {
    if (candidate === undefined) return undefined;
    // Every token is compared (in constant time), so timing doesn't tell which one nearly matched.
    let found: Link | undefined;
    for (const link of this.#links) if (safeEqual(candidate, link.token)) found = link;
    return found;
  }
}

export function randomSecret(): string {
  return randomBytes(32).toString('base64url');
}

/** Constant-time comparison that doesn't leak the length either. */
export function safeEqual(a: string, b: string): boolean {
  const digestA = createHash('sha256').update(a).digest();
  const digestB = createHash('sha256').update(b).digest();
  return timingSafeEqual(digestA, digestB);
}
