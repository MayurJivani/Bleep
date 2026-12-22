const CODE = /^[BCDFGHJKLMNPQRSTVWXZ]{4}$/; // shared/engine ROOM_ALPHABET, 4 letters

/** Room code from scanned or heard text: a bare code or this site's own join URL, else null. */
export function parseRoomCode(raw: string, origin = location.origin): string | null {
  const t = raw.trim().toUpperCase();
  if (CODE.test(t)) return t;
  try {
    const u = new URL(raw.trim());
    const c = /^\/([a-z]{4})\/?$/i.exec(u.pathname)?.[1].toUpperCase();
    return u.origin === origin && c && CODE.test(c) ? c : null;
  } catch { return null; }
}
