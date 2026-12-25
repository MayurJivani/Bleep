# Handoff

## 2026-12-25 pass (branch swarm/2026-12-25)

What changed:

- Deps: all on latest (vitest 5, motion 15, TypeScript 7.1, Vite 8.4). `npm audit` shows 0 vulnerabilities. Docker base and CI on Node 26 (current LTS).
- Security: CSP, nosniff, Referrer-Policy, no X-Powered-By. Rate limits in `server/limit.ts`: 100 socket events per 10 s per socket, 20 rooms per 10 min per client, and 30 wrong room codes per 10 min per client before entry is refused, so codes cannot be guessed fast. The encryptor (and the other channel in round 1) can no longer send live picks, which could leak the code. A socket that enters a second room leaves its old seat instead of staying a connected ghost.
- Bugs: a rematch drops seats that went offline during the game. Lobby seats saved before a restart are freed after the grace period if their device never comes back. Missing static files return 404 instead of index.html.
- Performance: fonts are files, no longer base64 inside the CSS (CSS 50 kB to 31 kB). Hashed assets are cached as immutable. Knock (sound join) loads only when used.
- UI: the console QR no longer gets clipped when the display is narrow (desktop middle column and phone). Room errors show a BACK TO HOME link. Labels on the display glass got more contrast. Landing keys have more padding on phones.
- Words: 911 keywords (was 471). `shared/words.test.ts` checks for duplicates, plurals and format.
- `npm run e2e` takes `CHROME=/path/to/chrome` for a local Chromium.

Left for the owner:

- Rate limits use the socket address. Behind Caddy every client shares one address, so the server falls back to per-socket limits. Set `TRUST_PROXY=1` in the app env on Jinx so the limits use `X-Forwarded-For` per client. This only makes sense if Caddy is the only way in.
- "Remove chat from Bleep": Bleep has no chat in the code, so nothing was removed. Check whether this was meant for another app.
- No features were added this pass. The repo has no backlog list to pick from.
