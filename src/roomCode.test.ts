import { describe, it, expect } from 'vitest';
import { parseRoomCode } from './roomCode';

const origin = 'https://bleep.futile.studio';

describe('parseRoomCode', () => {
  it('accepts a bare code or this site join link', () => {
    expect(parseRoomCode(' kvtr ', origin)).toBe('KVTR');
    expect(parseRoomCode('https://bleep.futile.studio/KVTR', origin)).toBe('KVTR');
    expect(parseRoomCode('https://bleep.futile.studio/kvtr/', origin)).toBe('KVTR');
  });
  it('ignores anything else', () => {
    for (const raw of ['', 'KVT', 'KVTRX', 'ABCD', 'K1TR', 'https://evil.example/KVTR', 'https://bleep.futile.studio/KVTR/console',
      'https://bleep.futile.studio.evil.example/KVTR', 'javascript:alert(1)//KVTR', 'WIFI:S:home;T:WPA;P:secret;;'])
      expect(parseRoomCode(raw, origin)).toBeNull();
  });
});
