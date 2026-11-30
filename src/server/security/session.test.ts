import { describe, expect, it } from 'vitest';

import { LINK_TTL_MS, Session } from './session.ts';

describe('Session', () => {
  it('lets the first link sign in once, and leads where it was made for', () => {
    const session = new Session({ next: '/r/0123456789ab/history' });
    expect(session.redeem(session.token)).toEqual({ secret: expect.any(String), next: '/r/0123456789ab/history' });
    expect(session.redeem(session.token)).toEqual({ failure: 'used' });
    expect(new Session().redeem(new Session().token)).toEqual({ failure: 'invalid' });
  });

  it('issues further links: each works once, for ten minutes', () => {
    const session = new Session();
    const t0 = 1_000_000;
    const a = session.issue('/a', t0);
    const b = session.issue('/b', t0);
    expect(session.redeem(b, t0 + 1_000)).toEqual({ secret: expect.any(String), next: '/b' });
    expect(session.redeem(a, t0 + LINK_TTL_MS)).toEqual({ failure: 'expired' });
    expect(session.redeem('guess')).toEqual({ failure: 'invalid' });
    expect(session.redeem(undefined)).toEqual({ failure: 'invalid' });
  });

  it('sends a signed-in browser where a link leads, used or not, and spends it', () => {
    const session = new Session({ next: '/x' });
    session.redeem(session.token);
    expect(session.follow(session.token)).toBe('/x');
    const c = session.issue('/c');
    expect(session.follow(c)).toBe('/c');
    expect(session.redeem(c)).toEqual({ failure: 'used' });
    expect(session.follow('guess')).toBeNull();
  });

  it('keeps the 20 newest unused links besides the first', () => {
    const session = new Session();
    const tokens = Array.from({ length: 25 }, (_, i) => session.issue(`/${i}`));
    expect(session.redeem(tokens[0])).toEqual({ failure: 'invalid' });
    expect(session.redeem(tokens[24])).toMatchObject({ next: '/24' });
    expect(session.redeem(session.token)).toMatchObject({ next: '/' });
  });

  it('accepts only its own cookie secret', () => {
    const session = new Session({ secret: 's3cret' });
    expect(session.isValidCookie('s3cret')).toBe(true);
    expect(session.isValidCookie('other')).toBe(false);
    expect(session.isValidCookie(undefined)).toBe(false);
  });
});
