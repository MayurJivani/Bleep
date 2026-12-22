import { Router, type Request } from 'express';
import { STATE_COOKIE, type createClubSso } from './club-sso.js';

// Room-only game (SSO.md category 3): the Club player lives in a cookie the join screen reads to fill the call sign.
export const CLUB_COOKIE = 'bleep_club';
const RETURN_COOKIE = 'bleep_club_return';
// Only a room code survives the round trip, so the return cannot become an open redirect.
const roomOf = (p: unknown) => (typeof p === 'string' && /^\/?[A-Za-z]{4}$/.test(p) ? p.replace('/', '') : '');

const cookie = (q: Request, name: string) =>
  (q.headers.cookie ?? '').split(';').map(c => c.trim().split('=')).find(([k]) => k === name)?.[1];
const https = (q: Request) => q.secure || q.get('x-forwarded-proto') === 'https';

export function clubAuth(club: ReturnType<typeof createClubSso>) {
  const r = Router();
  r.get('/auth/club/start', (q, s) => {
    const { url, state } = club.start();
    const opts = { httpOnly: true, secure: https(q), sameSite: 'lax', maxAge: 600_000, path: '/auth/club' } as const;
    s.cookie(STATE_COOKIE, state, opts);
    s.cookie(RETURN_COOKIE, roomOf(q.query.return), opts);
    s.redirect(url);
  });
  r.get('/auth/club/callback', async (q, s) => {
    s.clearCookie(STATE_COOKIE, { path: '/auth/club' });
    s.clearCookie(RETURN_COOKIE, { path: '/auth/club' });
    const room = roomOf(cookie(q, RETURN_COOKIE));
    try {
      const p = await club.finish(q.query, cookie(q, STATE_COOKIE));
      const value = Buffer.from(JSON.stringify({ sub: p.sub, name: p.name ?? '' })).toString('base64url');
      s.cookie(CLUB_COOKIE, value, { secure: https(q), sameSite: 'lax', maxAge: 30 * 86400_000, path: '/' });
      s.redirect(`/${room}?club=ok`);
    } catch (e) {
      console.warn('club sign-in failed:', (e as Error).message);
      s.redirect('/?club=failed');
    }
  });
  return r;
}
