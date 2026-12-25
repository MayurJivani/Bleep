import express from 'express';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, extname, join } from 'node:path';
import { Server, type Socket } from 'socket.io';
import * as E from '../shared/engine';
import { createClubSso } from './club-sso.js';
import { clubAuth } from './club';
import { limiter } from './limit';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.env.BLEEP_DATA ?? join(root, 'data');
const FILE = join(DATA, 'rooms.json');
const PORT = Number(process.env.PORT ?? 4410);
const LOBBY_GRACE_MS = Number(process.env.LOBBY_GRACE_MS ?? 20_000);
const ROOM_TTL_MS = 12 * 3600_000;

type Stored = E.Room & { touched: number };
const rooms = new Map<string, Stored>();
mkdirSync(DATA, { recursive: true });
if (existsSync(FILE)) {
  for (const r of JSON.parse(readFileSync(FILE, 'utf8')) as Stored[]) {
    r.players.forEach(p => (p.connected = false)); // sockets died with the old process
    rooms.set(r.code, r);
  }
}

let saveTimer: NodeJS.Timeout | null = null;
const save = () => {
  saveTimer ??= setTimeout(() => {
    saveTimer = null;
    const cutoff = Date.now() - ROOM_TTL_MS;
    for (const [k, r] of rooms) if (r.touched < cutoff) rooms.delete(k);
    writeFileSync(FILE + '.tmp', JSON.stringify([...rooms.values()]));
    renameSync(FILE + '.tmp', FILE);
  }, 250);
};

const app = express();
const server = createServer(app);
const io = new Server(server, { maxHttpBufferSize: 16_000, cors: process.env.NODE_ENV === 'production' ? undefined : { origin: true } });

app.disable('x-powered-by');
app.use((_q, s, n) => {
  // Scan QR and Listen need camera and mic; Jinx's Caddy only fills this header when the app leaves it unset.
  s.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=()');
  // blob: scripts for the Knock audio worklet; inline styles for Motion's injected <style>
  s.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob: mediastream:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  s.setHeader('X-Content-Type-Options', 'nosniff');
  s.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  n();
});
app.get('/healthz', (_q, s) => { s.json({ ok: true, rooms: rooms.size }); });
// PUBLIC_URL defaults to the Vite dev origin, which proxies /auth/club here
app.use(clubAuth(createClubSso({ client: 'bleep', publicUrl: process.env.PUBLIC_URL ?? 'http://localhost:5180', clubUrl: process.env.CLUB_URL })));
const dist = join(root, 'dist');
if (existsSync(dist)) {
  app.use('/assets', express.static(join(dist, 'assets'), { immutable: true, maxAge: '1y' })); // hashed names
  app.use(express.static(dist, { maxAge: '1h', index: false }));
  // a missing file stays a 404 instead of an HTML 200
  app.get(/.*/, (q, s, n) => (extname(q.path) ? n() : s.sendFile(join(dist, 'index.html'))));
}

interface Seat { room: string; pid: string | null }
const seat = (s: Socket) => s.data as Seat;

async function broadcast(room: Stored) {
  room.touched = Date.now();
  save();
  armSand(room);
  for (const s of await io.in(room.code).fetchSockets()) s.emit('state', E.view(room, (s.data as Seat).pid));
}

const sandTimers = new Map<string, NodeJS.Timeout>();
function armSand(room: Stored) {
  const at = room.game?.phase === 'encrypt' ? room.game.sandEndsAt : null;
  clearTimeout(sandTimers.get(room.code));
  if (at === null) return void sandTimers.delete(room.code);
  sandTimers.set(room.code, setTimeout(() => { if (E.expireSand(room, Date.now())) broadcast(room); }, Math.max(0, at - Date.now()) + 50));
}
rooms.forEach(armSand);
// lobby seats whose devices never come back after a restart are freed like any dropped seat
setTimeout(() => rooms.forEach(r => {
  const gone = r.game ? [] : r.players.filter(p => !p.connected);
  if (!gone.length) return;
  gone.forEach(p => E.drop(r, p.id));
  broadcast(r);
}), LOBBY_GRACE_MS);

const newCode = () => { let c; do c = E.roomCode(Math.random); while (rooms.has(c)); return c; };
const clean = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
type Ack = (r: unknown) => void;

// Behind a proxy every client shares its loopback address, so limits fall back to the socket unless TRUST_PROXY says the forwarded IP is honest.
const who = (s: Socket) => {
  const ip = process.env.TRUST_PROXY ? String(s.handshake.headers['x-forwarded-for'] ?? '').split(',')[0].trim() : s.handshake.address;
  return ip && !/^(::1|127\.|::ffff:127\.)/.test(ip) ? ip : s.id;
};
const events = limiter(100, 10_000); // per socket; drafts and picks stream while typing
const misses = limiter(30, 600_000); // wrong room codes: throttled by failure so guessing codes stays slow
const creates = limiter(20, 600_000);

io.on('connection', socket => {
  socket.data = { room: '', pid: null } satisfies Seat;

  const handle = (fn: (...a: any[]) => unknown) => (payload: any, ack?: Ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    if (events.hit(socket.id)) return reply({ error: 'Too many signals. Slow down.' });
    try { reply({ ok: true, ...(fn(payload ?? {}) as object) }); }
    catch (e) {
      if (e instanceof E.RuleError) return reply({ error: e.message });
      console.error(e);
      reply({ error: 'Device fault. Try again.' });
    }
  };

  const lookup = (code: unknown, miss: string) => {
    if (misses.over(who(socket))) throw new E.RuleError('Too many wrong codes. Wait a few minutes.');
    const room = rooms.get(clean(code));
    if (!room) { misses.hit(who(socket)); throw new E.RuleError(miss); }
    return room;
  };

  const enter = (room: Stored, pid: string | null) => {
    const prev = seat(socket);
    // a socket holds one seat: the one it leaves goes offline instead of staying a connected ghost
    if (prev.room && (prev.room !== room.code || prev.pid !== pid)) { socket.leave(prev.room); release(prev); }
    socket.data = { room: room.code, pid } satisfies Seat;
    socket.join(room.code);
    broadcast(room);
  };
  const current = () => rooms.get(seat(socket).room) ?? (() => { throw new E.RuleError('Not connected to a room.'); })();

  socket.on('create', handle(({ name }) => {
    if (creates.hit(who(socket))) throw new E.RuleError('Too many rooms opened. Wait a few minutes.');
    const room: Stored = { ...E.createRoom(newCode()), touched: Date.now() };
    const pid = randomUUID(), token = randomUUID();
    E.join(room, pid, token, name);
    rooms.set(room.code, room);
    enter(room, pid);
    return { room: room.code, token };
  }));

  socket.on('join', handle(({ room: code, name }) => {
    const room = lookup(code, 'No device broadcasting on that code.');
    const pid = randomUUID(), token = randomUUID();
    E.join(room, pid, token, name);
    enter(room, pid);
    return { room: room.code, token };
  }));

  socket.on('resume', handle(({ room: code, token }) => {
    // reconnects skip the wrong-code gate: the token proves the seat, and one typo-heavy NAT must not lock out its players
    const known = rooms.get(clean(code));
    const room = known?.players.some(p => p.token === String(token)) ? known : lookup(code, 'That room has closed.');
    const p = E.reconnect(room, String(token));
    enter(room, p.id);
    return { room: room.code };
  }));

  socket.on('watch', handle(({ room: code }) => {
    const room = lookup(code, 'No device broadcasting on that code.');
    enter(room, null);
    return { room: room.code };
  }));

  socket.on('act', handle(({ type, ...a }) => {
    const room = current();
    const pid = seat(socket).pid ?? (() => { throw new E.RuleError('The console is read-only.'); })();
    const now = Date.now();
    switch (type) {
      case 'team': E.setTeam(room, pid, a.team); break;
      case 'start': E.start(room, pid, Math.random); break;
      case 'clues': E.submitClues(room, pid, a.clues, now); break;
      case 'draft': E.saveDraft(room, pid, a.clues); return {}; // private, no broadcast needed
      case 'takeover': E.takeOver(room, pid); break;
      case 'guess': E.submitGuess(room, pid, a.code); break;
      case 'advance': E.advance(room, pid, a.key, Math.random); break;
      case 'tiebreak': E.submitTiebreak(room, pid, a.words); break;
      case 'rematch': E.rematch(room, pid); break;
      case 'pick': E.sharePick(room, pid, a.digits); break;
      case 'leave': E.disconnect(room, pid); E.drop(room, pid); socket.leave(room.code); socket.data = { room: '', pid: null }; break;
      default: throw new E.RuleError('Unknown control.');
    }
    broadcast(room);
    return {};
  }));

  socket.on('disconnect', () => release(seat(socket)));
});

async function release({ room: code, pid }: Seat) {
  const room = rooms.get(code);
  if (!room || !pid) return;
  // another tab of the same device may still be attached
  if ((await io.in(code).fetchSockets()).some(s => (s.data as Seat).pid === pid)) return;
  E.disconnect(room, pid);
  broadcast(room);
  if (!room.game) setTimeout(() => { E.drop(room, pid); broadcast(room); }, LOBBY_GRACE_MS);
}

server.listen(PORT, () => console.log(`BLEEP / SYSTEM 004 listening on :${PORT}`));
export { server, io };
