# Handoff

## 2026-12-25 pass (branch swarm/2026-12-25)

What changed:

- Deps: all on latest (vitest 5, motion 15, TypeScript 7.1, Vite 8.4). `npm audit` shows 0 vulnerabilities. Docker base and CI on Node 26 (current LTS).
- Security: CSP, nosniff, Referrer-Policy, no X-Powered-By. Rate limits in `server/limit.ts`: 100 socket events per 10 s per socket, 20 rooms per 10 min per client, and 30 wrong room codes per 10 min per client before entry is refused, so codes cannot be guessed fast. A reconnect with a valid seat token skips that gate, so a venue NAT that tripped it still gets its players back. The encryptor (and the other channel in round 1) can no longer send live picks, which could leak the code. A socket that enters a second room leaves its old seat instead of staying a connected ghost.
- Bugs: a rematch drops seats that went offline during the game. Lobby seats saved before a restart are freed after the grace period if their device never comes back. Missing static files return 404 instead of index.html.
- Performance: fonts are files, no longer base64 inside the CSS (CSS 50 kB to 31 kB). Hashed assets are cached as immutable. Knock (sound join) loads only when used.
- UI: the console QR no longer gets clipped when the display is narrow (desktop middle column and phone). Room errors show a BACK TO HOME link. Labels on the display glass got more contrast. Landing keys have more padding on phones.
- Features: phones hold a screen wake lock during a game, so a dimmed phone does not drop its seat. A phone buzzes (where the browser supports vibration) when it becomes the encryptor, decoder or interceptor.
- Words: 911 keywords (was 471). `shared/words.test.ts` checks for duplicates, plurals and format.
- `npm run e2e` takes `CHROME=/path/to/chrome` for a local Chromium.

What failed and the fix:

| Problem | Fix |
| --- | --- |
| The pass was cut off by a usage limit after the handoff commit | Resumed on the same branch; all earlier commits were already pushed |
| The wrong-code gate also blocked reconnects, so one NAT with typos could lock out its own players | `resume` with a token that matches a seat skips the gate; a forged token still counts against it (test in `server/server.test.ts`) |
| `npm run e2e` could not find a Playwright Chromium on Xeno | `CHROME=~/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome npm run e2e` |

Left for the owner:

- Rate limits use the socket address. Behind Caddy every client shares one address, so the server falls back to per-socket limits. Set `TRUST_PROXY=1` in the app env on Jinx so the limits use `X-Forwarded-For` per client. This only makes sense if Caddy is the only way in.
- "Remove chat from Bleep" is already done: chat was dropped in `6b3eb08` on main. Nothing left to remove.
- Review and merge `swarm/2026-12-25` into main, then deploy as usual.

Next-session prompt:

> Work in ~/Projects/FRC/Bleep. Read HANDOFF.md and GUIDELINES.md first. Check that `swarm/2026-12-25` was merged and that `TRUST_PROXY=1` is set on Jinx. Then play a full game on one phone (390px) and one desktop with `npm run e2e` and the frc-multiplayer-playthrough skill, and fix any visual bug you find. Keep `npm test`, `npm run typecheck` and `npm run build` green.
