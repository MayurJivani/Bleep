import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import { generateKeyPairSync, sign, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createClubSso } from './club-sso.js';
import { clubAuth, CLUB_COOKIE } from './club';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' };
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = (nonce: string) => {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: 'EdDSA', kid: 'k1' })}.${b64({ iss: 'https://club.futile.studio', aud: 'bleep', sub: 'u-1', email: 'a@b.c', name: 'Iris', nonce, iat: now, exp: now + 120, jti: randomUUID() })}`;
  return `${body}.${sign(null, Buffer.from(body), privateKey).toString('base64url')}`;
};

let srv: Server, base = '';
beforeAll(async () => {
  const app = express().use(clubAuth(createClubSso({ client: 'bleep', publicUrl: 'http://localhost:5180', fetchKeys: async () => ({ keys: [jwk] }) })));
  srv = app.listen(0);
  await new Promise(r => srv.once('listening', r));
  base = `http://localhost:${(srv.address() as AddressInfo).port}`;
});
afterAll(() => { srv.close(); });

const get = (path: string, cookie = '') => fetch(base + path, { redirect: 'manual', headers: { cookie } });

describe('Futile Club sign-in', () => {
  it('start sets the state cookie and redirects to Club', async () => {
    const r = await get('/auth/club/start');
    const loc = new URL(r.headers.get('location')!);
    expect(loc.origin + loc.pathname).toBe('https://club.futile.studio/sso/authorize');
    expect(loc.searchParams.get('redirect_uri')).toBe('http://localhost:5180/auth/club/callback');
    expect(r.headers.get('set-cookie')).toMatch(new RegExp(`club_sso_state=${loc.searchParams.get('state')};.*Path=/auth/club.*HttpOnly.*SameSite=Lax`));
  });

  it('callback keeps the Club player for the join screen', async () => {
    const state = 's'.repeat(24);
    const r = await get(`/auth/club/callback?state=${state}&token=${token(state)}`, `club_sso_state=${state}`);
    expect(r.headers.get('location')).toBe('/?club=ok');
    const v = r.headers.getSetCookie().find(c => c.startsWith(`${CLUB_COOKIE}=`))!.split(';')[0].split('=')[1];
    expect(JSON.parse(Buffer.from(v, 'base64url').toString())).toEqual({ sub: 'u-1', name: 'Iris' });
  });

  it('callback returns to the room the sign-in started from, and nowhere else', async () => {
    const state = 's'.repeat(24);
    const back = async (ret: string) => (await get(`/auth/club/callback?state=${state}&token=${token(state)}`, `club_sso_state=${state}; bleep_club_return=${ret}`)).headers.get('location');
    expect(await back('KVTR')).toBe('/KVTR?club=ok');
    expect(await back('%2F%2Fevil.com')).toBe('/?club=ok');
  });

  it('callback rejects a state that does not match the cookie', async () => {
    const state = 's'.repeat(24);
    const r = await get(`/auth/club/callback?state=${state}&token=${token(state)}`, `club_sso_state=${'x'.repeat(24)}`);
    expect(r.headers.get('location')).toBe('/?club=failed');
    expect(r.headers.getSetCookie().some(c => c.startsWith(`${CLUB_COOKIE}=`))).toBe(false);
  });
});
