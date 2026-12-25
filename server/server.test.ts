import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { View } from '../shared/engine';

process.env.PORT = '4499';
process.env.BLEEP_DATA = mkdtempSync(join(tmpdir(), 'bleep-'));
process.env.LOBBY_GRACE_MS = '200';
// a lobby saved before a restart, with a device that never comes back
writeFileSync(join(process.env.BLEEP_DATA, 'rooms.json'), JSON.stringify([{ code: 'QQQQ', host: 'gone', game: null, touched: Date.now(),
  players: [{ id: 'gone', token: 't', name: 'GHOST', team: 0, connected: true }] }]));
const URL = 'http://localhost:4499';

let srv: typeof import('./index');
const clients: Socket[] = [];
beforeAll(async () => { srv = await import('./index'); });
afterAll(() => { clients.forEach(c => c.close()); srv.io.close(); srv.server.close(); });

class Device {
  s: Socket; v!: View; token = ''; room = '';
  private waiters: ((v: View) => void)[] = [];
  constructor() {
    this.s = connect(URL, { transports: ['websocket'], forceNew: true });
    clients.push(this.s);
    this.s.on('state', (v: View) => { this.v = v; this.waiters.splice(0).forEach(w => w(v)); });
  }
  call(ev: string, p: object): Promise<any> { return new Promise(r => this.s.emit(ev, p, r)); }
  act(type: string, p: object = {}) { return this.call('act', { type, ...p }); }
  next() { return new Promise<View>(r => this.waiters.push(r)); }
  async until(f: (v: View) => boolean) { while (!this.v || !f(this.v)) await this.next(); return this.v; }
}

async function lobby() {
  const host = new Device();
  const r = await host.call('create', { name: 'host' });
  host.token = r.token; host.room = r.room;
  const others = [new Device(), new Device(), new Device()];
  for (const [i, d] of others.entries()) { const j = await d.call('join', { room: r.room.toLowerCase(), name: `op${i}` }); d.token = j.token; d.room = r.room; }
  const all = [host, ...others];
  for (const [i, d] of all.entries()) expect(await d.act('team', { team: i % 2 })).toEqual({ ok: true });
  return all;
}

describe('multiplayer over sockets', () => {
  it('plays a transmission with private state isolated per device', async () => {
    const all = await lobby();
    const screen = new Device();
    await screen.call('watch', { room: all[0].room });
    expect(await all[1].act('start')).toMatchObject({ error: /host/ });
    expect(await all[0].act('start')).toEqual({ ok: true });
    const views = await Promise.all(all.map(d => d.until(v => v.phase === 'encrypt')));
    await screen.until(v => v.phase === 'encrypt');

    const kwA = views[0].secret!.keywords, kwB = views[1].secret!.keywords;
    expect(views[2].secret!.keywords).toEqual(kwA);
    const enc = (t: number) => all.find(d => d.v.me!.id === d.v.encryptors![t])!;
    const encA = enc(0), encB = enc(1);
    const code = encA.v.secret!.code!;
    expect(code).toHaveLength(3);
    for (const d of all.filter(d => d !== encA)) expect(d.v.secret!.code).not.toEqual(code);
    for (const d of all.filter(d => d.v.me!.team === 1)) for (const w of kwA) expect(JSON.stringify(d.v)).not.toContain(`"${w}"`);
    for (const w of [...kwA, ...kwB]) expect(JSON.stringify(screen.v)).not.toContain(`"${w}"`);
    expect(await screen.act('start')).toMatchObject({ error: /read-only/ });

    expect(await encA.act('clues', { clues: ['night', 'nature', 'value'] })).toEqual({ ok: true });
    expect(await encB.act('clues', { clues: ['x', 'y', 'z'] })).toEqual({ ok: true });
    await screen.until(v => v.phase === 'guess');
    expect(screen.v.live).toEqual(['NIGHT', 'NATURE', 'VALUE']);

    // two teammates press submit at the same instant: exactly one lands
    const mates = all.filter(d => d.v.me!.team === 0 && d !== encA);
    const extra = new Device();
    extra.s.emit('resume', { room: mates[0].room, token: mates[0].token }, () => {});
    await extra.until(v => v.phase === 'guess');
    const res = await Promise.all([mates[0].act('guess', { code }), extra.act('guess', { code })]);
    expect(res.filter(r => r.ok)).toHaveLength(1);
    expect(res.filter(r => r.error)).toHaveLength(1);
    const after = await screen.until(v => v.phase === 'reveal');
    expect(after.history[0]).toMatchObject({ code, decodeOk: true });
    expect(await screen.act('advance', { key: after.stepKey })).toMatchObject({ error: /read-only/ });
  });

  it('reconnects a dropped device to its seat and secrets', async () => {
    const all = await lobby();
    await all[0].act('start');
    await all[3].until(v => v.phase === 'encrypt');
    const before = all[3].v;
    all[3].s.close();
    await all[0].until(v => v.players.find(p => p.id === before.me!.id)!.connected === false);
    const back = new Device();
    const r = await back.call('resume', { room: all[3].room, token: all[3].token });
    expect(r).toMatchObject({ ok: true });
    const v = await back.until(v => v.me?.id === before.me!.id);
    expect(v.secret!.keywords).toEqual(before.secret!.keywords);
    expect(await new Device().call('resume', { room: all[3].room, token: 'forged' })).toMatchObject({ error: /not recognised/ });
  });

  it('sends security headers', async () => {
    const r = await fetch(`${URL}/healthz`);
    expect(r.headers.get('content-security-policy')).toMatch(/frame-ancestors 'none'/);
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('x-powered-by')).toBeNull();
    expect((await fetch(`${URL}/missing.png`)).status).toBe(404);
  });

  it('takes a socket out of its old seat when it enters another room', async () => {
    const [host, other] = await lobby();
    const a = new Device();
    const r = await a.call('create', { name: 'roamer' });
    const mine = (await a.until(v => !!v.me)).me!.id;
    expect(await a.call('join', { room: host.room, name: 'roamer' })).toMatchObject({ ok: true });
    await a.until(v => v.room === host.room);
    const watcher = new Device();
    await watcher.call('watch', { room: r.room });
    const v = await watcher.until(v => v.room === r.room);
    expect(v.players.find(p => p.id === mine)!.connected).toBe(false);
    expect(other.v.room).toBe(host.room);
  });

  it('throttles room code guessing by failure', async () => {
    const [host] = await lobby();
    const g = new Device();
    for (let i = 0; i < 30; i++) expect(await g.call('watch', { room: 'ZZZZ' })).toMatchObject({ error: /No device/ });
    expect(await g.call('watch', { room: host.room })).toMatchObject({ error: /Too many wrong codes/ });
    // a seat token is proof enough: a NAT that tripped the gate still reconnects its players
    expect(await g.call('resume', { room: host.room, token: 'forged' })).toMatchObject({ error: /Too many wrong codes/ });
    expect(await g.call('resume', { room: host.room, token: host.token })).toMatchObject({ ok: true });
    expect(await new Device().call('watch', { room: host.room })).toMatchObject({ ok: true });
  });

  it('limits room creation and event floods per client', async () => {
    const d = new Device();
    for (let i = 0; i < 20; i++) expect(await d.call('create', { name: 'spam' })).toMatchObject({ ok: true });
    expect(await d.call('create', { name: 'spam' })).toMatchObject({ error: /Too many rooms/ });
    const f = new Device();
    const res = await Promise.all(Array.from({ length: 101 }, () => f.act('nope')));
    expect(res.at(-1)).toMatchObject({ error: /Slow down/ });
  });

  it('frees lobby seats that do not come back after a restart', async () => {
    const w = new Device();
    await w.call('watch', { room: 'QQQQ' });
    expect((await w.until(v => !v.players.length)).host).toBeNull();
  });

  it('frees a lobby seat after the grace period and moves host', async () => {
    const all = await lobby();
    const hostId = all[0].v.me!.id;
    all[0].s.close();
    const v = await all[1].until(v => !v.players.some(p => p.id === hostId));
    expect(v.host).toBe(v.players[0].id);
  });
});
