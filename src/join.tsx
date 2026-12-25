import { useEffect, useRef, useState } from 'react';
import { Key } from './ui';
import { parseRoomCode } from './roomCode';

// Ultrasonic profile from Chorusify: above hearing, and Firefox resamples the mic too low to receive it.
const CONFIG = { baseHz: 18000, spacingHz: 125, syncHz: 19125, symbolMs: 30, syncSymbols: 3 };
const VOLUME = 0.2;

const Beta = () => <span className="ml-2 rounded border border-current px-1 text-[8px] opacity-80">BETA</span>;
const keyCls = 'min-h-11 w-full px-3 text-[11px] font-bold tracking-[.14em]';

/** Host side: plays the room code as sound until toggled off or unmounted. Needs the tap to start audio. */
export function KnockAnnounce({ code }: { code: string }) {
  const [on, setOn] = useState(false);
  const [failed, setFailed] = useState(false);
  const tx = useRef<{ stop(): void } | null>(null);
  useEffect(() => () => { tx.current?.stop(); tx.current = null; }, []);

  const toggle = async () => {
    if (tx.current) { tx.current.stop(); tx.current = null; return setOn(false); }
    setFailed(false);
    try { const { broadcast } = await import('./vendor/knock'); tx.current = await broadcast(code, { ...CONFIG, volume: VOLUME }); setOn(true); } catch { setFailed(true); }
  };
  return (
    <div className="flex flex-col gap-1.5">
      <Key dark={!on} on={on} silent className={keyCls} onClick={toggle} aria-pressed={on}>
        {on ? 'ANNOUNCING' : 'ANNOUNCE BY SOUND'}<Beta />
      </Key>
      <span className="label">{failed ? 'THIS DEVICE WOULD NOT PLAY THE SIGNAL. SHARE THE CODE.' : 'SILENT, ABOVE HEARING. PHONES TAP LISTEN TO JOIN.'}</span>
    </div>
  );
}

type ListenState = 'idle' | 'starting' | 'listening' | 'unusable' | 'denied' | 'blocked';
const LISTEN_LABEL: Record<ListenState, string> = {
  idle: 'LISTEN', starting: 'STARTING', listening: 'LISTENING',
  unusable: 'CANNOT HEAR', denied: 'MIC BLOCKED', blocked: 'AUDIO FAILED',
};
const LISTEN_HELP: Partial<Record<ListenState, string>> = {
  listening: 'HOLD NEAR THE HOST SCREEN.',
  unusable: 'THIS BROWSER (FIREFOX) CANNOT HEAR THE SIGNAL. SCAN OR TYPE THE CODE.',
  denied: 'ALLOW MICROPHONE ACCESS, OR SCAN OR TYPE THE CODE.',
  blocked: 'THE BROWSER REFUSED THE AUDIO PROCESSOR. RELOAD, OR SCAN OR TYPE THE CODE.',
};

/** Joiner side: opt-in mic listener that stops on the first valid code. */
export function KnockListen({ onCode }: { onCode: (code: string) => void }) {
  const [state, setState] = useState<ListenState>('idle');
  const rx = useRef<{ stop(): void } | null>(null);
  const stop = () => { rx.current?.stop(); rx.current = null; };
  useEffect(() => stop, []);

  const start = async () => {
    if (rx.current) { stop(); return setState('idle'); }
    setState('starting');
    try {
      const { listen } = await import('./vendor/knock');
      const r = await listen(bytes => {
        // Anyone with a speaker can transmit and the CRC is not a signature: shape-check first.
        const c = parseRoomCode(new TextDecoder().decode(bytes));
        if (!c || !rx.current) return;
        stop(); setState('idle'); onCode(c);
      }, CONFIG);
      rx.current = r;
      if (r.usable) setState('listening'); else { stop(); setState('unusable'); }
    } catch (err) {
      // The mic opens before the worklet; only a permission error means the mic itself was refused.
      const name = err instanceof Error ? err.name : '';
      setState(name === 'NotAllowedError' || name === 'NotFoundError' ? 'denied' : 'blocked');
    }
  };
  return (
    <div className="flex flex-col gap-1.5">
      <Key dark={state !== 'listening'} on={state === 'listening'} className={keyCls} disabled={state === 'starting'} onClick={start} aria-pressed={state === 'listening'}>
        {LISTEN_LABEL[state]}<Beta />
      </Key>
      {LISTEN_HELP[state] && <span className="label" role="status">{LISTEN_HELP[state]}</span>}
    </div>
  );
}

type Detector = { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> };
type DetectorCtor = new (o?: { formats?: string[] }) => Detector;

/** Camera QR scanner on the browser's BarcodeDetector; says so plainly where that is missing. */
export function QrScanner({ onScan, onClose }: { onScan: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const done = useRef(onScan);
  done.current = onScan;

  useEffect(() => {
    let active = true, frame = 0, stream: MediaStream | null = null;
    const Ctor = (globalThis as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
    if (typeof Ctor !== 'function') { setError('THIS BROWSER CANNOT SCAN QR CODES. TYPE THE CODE INSTEAD.'); return; }
    const detector = new Ctor({ formats: ['qr_code'] });
    const tick = async () => {
      if (!active) return;
      const v = video.current;
      if (v && v.readyState === v.HAVE_ENOUGH_DATA) {
        try {
          for (const r of await detector.detect(v)) {
            const c = parseRoomCode(r.rawValue);
            if (c && active) { active = false; return done.current(c); }
          }
        } catch { /* blurry frame: try the next */ }
      }
      frame = requestAnimationFrame(() => void tick());
    };
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (!active || !video.current) return stream.getTracks().forEach(t => t.stop());
        video.current.srcObject = stream;
        await video.current.play();
        void tick();
      } catch (err) {
        if (active) setError(err instanceof DOMException && err.name === 'NotAllowedError' ? 'CAMERA PERMISSION DENIED. TYPE THE CODE INSTEAD.' : 'COULD NOT OPEN THE CAMERA. TYPE THE CODE INSTEAD.');
      }
    })();
    return () => { active = false; cancelAnimationFrame(frame); stream?.getTracks().forEach(t => t.stop()); };
  }, []);

  return (
    <div className="flex flex-col gap-3">
      <div className="screen relative aspect-square w-full">
        <video ref={video} playsInline muted className="h-full w-full object-cover" aria-label="Camera viewfinder" />
        <div className="pointer-events-none absolute inset-6 rounded-lg border-2 border-orange/70" />
        {error && <div role="alert" className="absolute inset-0 grid place-items-center bg-disp/90 p-6 text-center screen-text text-sm text-orange">{error}</div>}
      </div>
      <span className="label">POINT AT THE ROOM'S QR CODE</span>
      <Key dark className={keyCls} onClick={onClose}>CANCEL</Key>
    </div>
  );
}
