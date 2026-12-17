export interface BroadcastAudioDetail {
  context: AudioContext;
  destination: MediaStreamAudioDestinationNode;
}

type OscillatorShape = OscillatorType;

interface ToneStep {
  freqStart: number;
  freqEnd: number;
  durationSec: number;
  delaySec: number;
  type: OscillatorShape;
  gain: number;
}

const SFX_COOLDOWN_MS = 60;

const SFX_PRESETS: Record<string, readonly ToneStep[]> = {
  pull: [
    { freqStart: 280, freqEnd: 520, durationSec: 0.09, delaySec: 0, type: 'triangle', gain: 0.16 },
  ],
  action: [
    { freqStart: 340, freqEnd: 620, durationSec: 0.08, delaySec: 0, type: 'triangle', gain: 0.15 },
  ],
  command: [
    { freqStart: 420, freqEnd: 680, durationSec: 0.07, delaySec: 0, type: 'square', gain: 0.1 },
  ],
  ready: [
    { freqStart: 440, freqEnd: 440, durationSec: 0.07, delaySec: 0, type: 'triangle', gain: 0.15 },
    { freqStart: 660, freqEnd: 880, durationSec: 0.11, delaySec: 0.07, type: 'triangle', gain: 0.16 },
  ],
  score: [
    { freqStart: 523.25, freqEnd: 523.25, durationSec: 0.08, delaySec: 0, type: 'triangle', gain: 0.16 },
    { freqStart: 659.25, freqEnd: 659.25, durationSec: 0.08, delaySec: 0.07, type: 'triangle', gain: 0.16 },
    { freqStart: 783.99, freqEnd: 1046.5, durationSec: 0.14, delaySec: 0.14, type: 'triangle', gain: 0.18 },
  ],
  correct: [
    { freqStart: 587.33, freqEnd: 587.33, durationSec: 0.07, delaySec: 0, type: 'triangle', gain: 0.16 },
    { freqStart: 880, freqEnd: 1174.66, durationSec: 0.15, delaySec: 0.07, type: 'triangle', gain: 0.18 },
  ],
  phase: [
    { freqStart: 330, freqEnd: 660, durationSec: 0.14, delaySec: 0, type: 'sawtooth', gain: 0.11 },
    { freqStart: 660, freqEnd: 990, durationSec: 0.18, delaySec: 0.12, type: 'triangle', gain: 0.16 },
  ],
  tiebreaker: [
    { freqStart: 440, freqEnd: 220, durationSec: 0.12, delaySec: 0, type: 'sawtooth', gain: 0.13 },
    { freqStart: 587.33, freqEnd: 880, durationSec: 0.16, delaySec: 0.11, type: 'square', gain: 0.11 },
  ],
  win: [
    { freqStart: 523.25, freqEnd: 523.25, durationSec: 0.09, delaySec: 0, type: 'triangle', gain: 0.16 },
    { freqStart: 659.25, freqEnd: 659.25, durationSec: 0.09, delaySec: 0.08, type: 'triangle', gain: 0.16 },
    { freqStart: 783.99, freqEnd: 783.99, durationSec: 0.09, delaySec: 0.16, type: 'triangle', gain: 0.16 },
    { freqStart: 1046.5, freqEnd: 1046.5, durationSec: 0.24, delaySec: 0.24, type: 'triangle', gain: 0.2 },
  ],
  error: [
    { freqStart: 220, freqEnd: 120, durationSec: 0.18, delaySec: 0, type: 'sawtooth', gain: 0.12 },
  ],
};

const DEFAULT_STEPS: readonly ToneStep[] = [
  { freqStart: 480, freqEnd: 720, durationSec: 0.08, delaySec: 0, type: 'triangle', gain: 0.13 },
];

function isBroadcastAudioDetail(value: unknown): value is BroadcastAudioDetail {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as { context?: unknown; destination?: unknown };
  return (
    candidate.context instanceof AudioContext &&
    candidate.destination instanceof MediaStreamAudioDestinationNode
  );
}

let pendingBroadcastAudio: BroadcastAudioDetail | null = null;
let globalListenerInstalled = false;

function ensureGlobalBroadcastAudioListener(): void {
  if (globalListenerInstalled || typeof window === 'undefined') {
    return;
  }
  globalListenerInstalled = true;
  window.addEventListener('broadcastaudio', (event: Event) => {
    if (!(event instanceof CustomEvent)) {
      return;
    }
    if (!isBroadcastAudioDetail(event.detail)) {
      return;
    }
    pendingBroadcastAudio = event.detail;
  });
}

ensureGlobalBroadcastAudioListener();

export class StreamAudio {
  private context: AudioContext | null = null;
  private destination: MediaStreamAudioDestinationNode | null = null;
  private readonly lastPlayedAt = new Map<string, number>();
  private readonly handleBroadcastAudio: (event: Event) => void;

  constructor() {
    ensureGlobalBroadcastAudioListener();
    if (pendingBroadcastAudio !== null) {
      this.attach(pendingBroadcastAudio);
    }

    this.handleBroadcastAudio = (event: Event) => {
      if (!(event instanceof CustomEvent)) {
        return;
      }
      if (!isBroadcastAudioDetail(event.detail)) {
        return;
      }
      pendingBroadcastAudio = event.detail;
      this.attach(event.detail);
    };

    window.addEventListener('broadcastaudio', this.handleBroadcastAudio);
  }

  private attach(detail: BroadcastAudioDetail): void {
    this.context = detail.context;
    this.destination = detail.destination;
    if (this.context.state === 'suspended') {
      void this.context.resume().catch(() => {});
    }
  }

  public get isAttached(): boolean {
    return this.context !== null && this.destination !== null;
  }

  public playSfx(sfxId: string): void {
    const ctx = this.context;
    const dest = this.destination;
    if (!ctx || !dest) {
      return;
    }

    const normalized = sfxId.trim().toLowerCase();
    if (!normalized) {
      return;
    }

    const nowMs = performance.now();
    const prevMs = this.lastPlayedAt.get(normalized) ?? 0;
    if (nowMs - prevMs < SFX_COOLDOWN_MS) {
      return;
    }
    this.lastPlayedAt.set(normalized, nowMs);

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const steps = this.resolveSteps(normalized);
    const baseTime = ctx.currentTime;

    for (const step of steps) {
      const startTime = baseTime + step.delaySec;
      const endTime = startTime + step.durationSec;

      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();

      osc.type = step.type;
      osc.frequency.setValueAtTime(Math.max(40, step.freqStart), startTime);
      if (step.freqEnd !== step.freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, step.freqEnd), endTime);
      }

      gainNode.gain.setValueAtTime(0.0001, startTime);
      gainNode.gain.linearRampToValueAtTime(step.gain, startTime + 0.01);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, endTime);

      osc.connect(gainNode);
      gainNode.connect(dest);

      osc.start(startTime);
      osc.stop(endTime + 0.015);
    }
  }

  public dispose(): void {
    window.removeEventListener('broadcastaudio', this.handleBroadcastAudio);
    this.context = null;
    this.destination = null;
    this.lastPlayedAt.clear();
  }

  private resolveSteps(sfxId: string): readonly ToneStep[] {
    const exact = SFX_PRESETS[sfxId];
    if (exact) {
      return exact;
    }
    if (sfxId.includes('win') || sfxId.includes('victory')) {
      return SFX_PRESETS['win'] ?? DEFAULT_STEPS;
    }
    if (sfxId.includes('score') || sfxId.includes('point') || sfxId.includes('correct')) {
      return SFX_PRESETS['score'] ?? DEFAULT_STEPS;
    }
    if (sfxId.includes('tie') || sfxId.includes('alert')) {
      return SFX_PRESETS['tiebreaker'] ?? DEFAULT_STEPS;
    }
    if (sfxId.includes('error') || sfxId.includes('wrong') || sfxId.includes('fail')) {
      return SFX_PRESETS['error'] ?? DEFAULT_STEPS;
    }
    if (sfxId.includes('ready') || sfxId.includes('join')) {
      return SFX_PRESETS['ready'] ?? DEFAULT_STEPS;
    }
    if (sfxId.includes('pull') || sfxId.includes('hit')) {
      return SFX_PRESETS['pull'] ?? DEFAULT_STEPS;
    }
    return DEFAULT_STEPS;
  }
}
