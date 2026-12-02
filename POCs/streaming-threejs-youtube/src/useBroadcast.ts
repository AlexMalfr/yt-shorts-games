import { useCallback, useEffect, useRef, useState } from 'react';
import { audio } from './audio';

export const profiles = {
  '720p': { width: 720, height: 1280, fps: 30 },
  '1080p': { width: 1080, height: 1920, fps: 30 },
};
export type Profile = keyof typeof profiles;
export type Platform = 'youtube' | 'tiktok' | 'x' | 'instagram';
export type Destination = { id: Platform; enabled: boolean; server: string; key: string };
export type TargetState = { state: 'encoding' | 'error' | 'done'; frames?: number; message?: string };
type Status = 'idle' | 'connecting' | 'streaming' | 'stopping';
type Session = {
  socket: WebSocket; recorder?: MediaRecorder; stream?: MediaStream;
  started: number; bytes: number; timer?: ReturnType<typeof setTimeout>;
};

export function useBroadcast({ stopWhenHidden = true }: { stopWhenHidden?: boolean } = {}) {
  const [status, setStatus] = useState<Status>('idle');
  const [mode, setMode] = useState<'record' | 'live'>('record');
  const [error, setError] = useState('');
  const [targets, setTargets] = useState<Record<string, TargetState>>({});
  const [files, setFiles] = useState<string[]>([]);
  const [elapsed, setElapsed] = useState(0);
  const [bytes, setBytes] = useState(0);
  const current = useRef<Session | null>(null);

  const stop = useCallback(() => {
    const session = current.current;
    if (!session) return;
    setStatus('stopping');
    if (session.recorder && session.recorder.state !== 'inactive') session.recorder.stop();
    else if (session.socket.readyState === WebSocket.OPEN) session.socket.send(JSON.stringify({ type: 'stop' }));
    else session.socket.close();
    // Last dataavailable fires before onstop: the final WebM chunk must precede stop.
  }, []);

  const start = useCallback(async (canvas: HTMLCanvasElement, profile: Profile, nextMode: 'record' | 'live', destinations: Destination[]) => {
    if (current.current) return;
    setError(''); setFiles([]); setTargets({}); setElapsed(0); setBytes(0); setMode(nextMode);
    if (!canvas.captureStream || typeof MediaRecorder === 'undefined') { setError('Utilisez un navigateur Chromium récent (Chrome ou Edge).'); return; }
    const mimeType = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus'].find(type => MediaRecorder.isTypeSupported(type));
    if (!mimeType) { setError('Encodage WebM/Opus indisponible dans ce navigateur.'); return; }
    const selected = destinations.filter(destination => destination.enabled);
    if (nextMode === 'live' && (!selected.length || selected.some(d => !d.server.trim() || !d.key.trim()))) {
      setError('Renseignez une URL RTMP et une clé pour chaque destination activée.'); return;
    }
    setStatus('connecting');
    try {
      await audio.unlockScene();
      if (canvas.width !== profiles[profile].width || canvas.height !== profiles[profile].height) throw new Error('Le canvas n’a pas encore la résolution demandée. Réessayez.');
      const stream = canvas.captureStream(30);
      if (!audio.streamTrack) throw new Error('Piste audio de la scène indisponible.');
      stream.addTrack(audio.streamTrack.clone());
      const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/stream`);
      const session: Session = { socket, stream, started: 0, bytes: 0 };
      current.current = session;
      const cleanup = () => {
        clearTimeout(session.timer);
        if (session.recorder) {
          session.recorder.onstop = null;
          session.recorder.ondataavailable = null;
          session.recorder.onerror = null;
          if (session.recorder.state !== 'inactive') session.recorder.stop();
        }
        session.stream?.getTracks().forEach(track => track.stop());
        if (current.current === session) { current.current = null; setStatus('idle'); }
      };
      session.timer = setTimeout(() => { setError('Délai de réponse du relais dépassé.'); socket.close(); }, 20000);
      socket.onopen = () => socket.send(JSON.stringify({
        type: 'start', mode: nextMode, profile,
        targets: selected.map(({ id, server, key }) => ({ id, server: server.trim(), key: key.trim() })),
      }));
      socket.onmessage = event => {
        const message = JSON.parse(event.data);
        if (message.type === 'ready') {
          clearTimeout(session.timer);
          const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: profile === '720p' ? 5_000_000 : 8_000_000, audioBitsPerSecond: 128_000 });
          session.recorder = recorder;
          recorder.ondataavailable = event => {
            if (!event.data.size || socket.readyState !== WebSocket.OPEN) return;
            if (socket.bufferedAmount > 8 * 1024 * 1024) {
              setError('Connexion saturée. Capture arrêtée pour éviter une accumulation de latence.');
              stop(); return;
            }
            socket.send(event.data);
            session.bytes += event.data.size;
          };
          recorder.onstop = () => {
            stream.getTracks().forEach(track => track.stop());
            if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'stop' }));
            session.timer = setTimeout(() => { setError('Finalisation du relais trop longue. Vérifiez la sortie.'); socket.close(); }, 18000);
          };
          recorder.onerror = () => { setError('La capture MediaRecorder a échoué.'); stop(); };
          try {
            recorder.start(250);
            session.started = Date.now();
            setStatus('streaming');
          } catch { setError('Impossible de démarrer la capture.'); socket.close(); }
        }
        if (message.type === 'target') setTargets(previous => ({ ...previous, [message.id]: message }));
        if (message.type === 'error') { setError(message.message); stop(); }
        if (message.type === 'stopped') { setFiles(message.files || []); cleanup(); socket.close(); }
      };
      socket.onerror = () => setError('Relais inaccessible. Lancez npm run dev et vérifiez FFmpeg.');
      socket.onclose = event => {
        if (current.current === session && event.code !== 1000) setError(previous => previous || 'Connexion au relais interrompue. La session a été arrêtée.');
        cleanup();
      };
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Échec de la capture.'); setStatus('idle'); }
  }, [stop]);

  useEffect(() => {
    const timer = setInterval(() => {
      const session = current.current;
      if (session?.started) { setElapsed(Math.floor((Date.now() - session.started) / 1000)); setBytes(session.bytes); }
    }, 500);
    const onUnload = () => {
      const session = current.current;
      if (session?.recorder?.state === 'recording') session.recorder.stop();
      session?.stream?.getTracks().forEach(track => track.stop());
      session?.socket.close();
    };
    const onVisibility = () => {
      if (stopWhenHidden && document.hidden && current.current) {
        setError('Session arrêtée : onglet masqué. Le navigateur peut suspendre le rendu 3D en arrière-plan.');
        stop();
      }
    };
    window.addEventListener('pagehide', onUnload);
    document.addEventListener('visibilitychange', onVisibility);
    return () => { clearInterval(timer); onUnload(); window.removeEventListener('pagehide', onUnload); document.removeEventListener('visibilitychange', onVisibility); };
  }, [stop, stopWhenHidden]);

  return { status, mode, error, targets, files, elapsed, bytes, start, stop, busy: status !== 'idle' };
}
