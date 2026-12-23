import { useEffect, useLayoutEffect, useRef } from 'react';
import { useGameSocket } from '../hooks/useGameSocket';
import { StreamAudio } from '../stream/StreamAudio';
import {
  STREAM_HEIGHT,
  STREAM_WIDTH,
  StreamHudRenderer,
} from '../stream/StreamHudRenderer';
import styles from './StreamPage.module.css';

export default function StreamPage() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<StreamHudRenderer | null>(null);
  const audioRef = useRef<StreamAudio | null>(null);

  const { state } = useGameSocket('stream');

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return undefined;
    }

    const renderer = new StreamHudRenderer(canvas);
    const audio = new StreamAudio();
    rendererRef.current = renderer;
    audioRef.current = audio;

    const minFrameMs = 1000 / 30;
    let lastDrawMs = 0;
    let rafId = 0;
    const loop = (nowMs: number) => {
      if (nowMs - lastDrawMs >= minFrameMs - 1) {
        lastDrawMs = nowMs;
        renderer.render(nowMs);
      }
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);

    return () => {
      window.cancelAnimationFrame(rafId);
      renderer.dispose();
      audio.dispose();
      rendererRef.current = null;
      audioRef.current = null;
    };
  }, []);

  useEffect(() => {
    rendererRef.current?.setState(state);

    if (state && audioRef.current) {
      audioRef.current.setPhase(state.phase);
      for (const sfxId of state.sfx_events) {
        audioRef.current.playSfx(sfxId);
      }
    }
  }, [state]);

  return (
    <main className={styles['streamViewport']}>
      <canvas
        ref={canvasRef}
        data-stream-canvas
        width={STREAM_WIDTH}
        height={STREAM_HEIGHT}
        className={styles['streamCanvas']}
      />
    </main>
  );
}
