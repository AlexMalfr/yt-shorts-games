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

const MUSIC_TRACKS = {
  action: [
    '/audio/music/8bit-battle-loop.ogg',
    '/audio/music/oldschool-action.mp3',
    '/audio/music/psycho-punch.ogg',
  ],
  tiebreaker: '/audio/music/fast-techno-action.ogg',
} as const;

const SFX_FILES: Readonly<Record<string, string>> = {};

const MUSIC_GAIN_BY_PHASE: Record<string, number> = {
  INTERMISSION: 0.08,
  PLAYING: 0.16,
  TIEBREAKER: 0.22,
  RESULTS: 0.09,
};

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
  private musicGain: GainNode | null = null;
  private currentMusicSource: AudioBufferSourceNode | null = null;
  private currentMusicUrl: string | null = null;
  private currentPhase: string | null = null;
  private actionTrackIndex = 0;
  private readonly bufferCache = new Map<string, AudioBuffer>();
  private readonly loadingUrls = new Set<string>();
  private readonly lastPlayedAt = new Map<string, number>();
  private readonly handleBroadcastAudio: (event: Event) => void;
  private disposed = false;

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
    if (!this.musicGain) {
      this.musicGain = this.context.createGain();
      this.musicGain.gain.setValueAtTime(0.1, this.context.currentTime);
      this.musicGain.connect(this.destination);
    }
    if (this.context.state === 'suspended') {
      void this.context.resume().catch(() => {});
    }
    void this.preloadAll();
    if (this.currentPhase) {
      this.syncMusicForPhase(this.currentPhase);
    }
  }

  private async preloadAll(): Promise<void> {
    const urls: string[] = [
      ...MUSIC_TRACKS.action,
      MUSIC_TRACKS.tiebreaker,
      ...Object.values(SFX_FILES),
    ];
    await Promise.all(urls.map((url) => this.loadBuffer(url)));
  }

  private async loadBuffer(url: string): Promise<AudioBuffer | null> {
    const cached = this.bufferCache.get(url);
    if (cached) {
      return cached;
    }
    const ctx = this.context;
    if (!ctx || this.disposed || this.loadingUrls.has(url)) {
      return null;
    }
    this.loadingUrls.add(url);
    try {
      const response = await fetch(url);
      if (!response.ok) {
        return null;
      }
      const data = await response.arrayBuffer();
      if (this.disposed || this.context !== ctx) {
        return null;
      }
      const buffer = await ctx.decodeAudioData(data);
      this.bufferCache.set(url, buffer);
      if (this.currentPhase && !this.currentMusicSource) {
        this.syncMusicForPhase(this.currentPhase);
      }
      return buffer;
    } catch {
      return null;
    } finally {
      this.loadingUrls.delete(url);
    }
  }

  public setPhase(phase: string): void {
    const normalized = phase.trim().toUpperCase();
    if (!normalized) {
      return;
    }
    const changed = normalized !== this.currentPhase;
    if (changed && normalized === 'PLAYING') {
      this.actionTrackIndex = (this.actionTrackIndex + 1) % MUSIC_TRACKS.action.length;
    }
    this.currentPhase = normalized;
    this.syncMusicForPhase(normalized);
  }

  private syncMusicForPhase(phase: string): void {
    const ctx = this.context;
    const gainNode = this.musicGain;
    if (!ctx || !gainNode || this.disposed) {
      return;
    }

    const targetGain = MUSIC_GAIN_BY_PHASE[phase] ?? 0.1;
    gainNode.gain.setTargetAtTime(targetGain, ctx.currentTime, 0.25);

    const desiredUrl =
      phase === 'TIEBREAKER'
        ? MUSIC_TRACKS.tiebreaker
        : (MUSIC_TRACKS.action[this.actionTrackIndex] ?? MUSIC_TRACKS.action[0]);

    if (this.currentMusicUrl === desiredUrl && this.currentMusicSource) {
      return;
    }

    const buffer = this.bufferCache.get(desiredUrl);
    if (!buffer) {
      void this.loadBuffer(desiredUrl);
      return;
    }

    this.stopMusicSource();
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.connect(gainNode);
    source.start(0);
    this.currentMusicSource = source;
    this.currentMusicUrl = desiredUrl;
  }

  private stopMusicSource(): void {
    if (this.currentMusicSource) {
      try {
        this.currentMusicSource.stop();
        this.currentMusicSource.disconnect();
      } catch {
        // Already stopped
      }
      this.currentMusicSource = null;
      this.currentMusicUrl = null;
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

    const sfxUrl = SFX_FILES[normalized];
    if (sfxUrl) {
      const sfxBuffer = this.bufferCache.get(sfxUrl);
      if (sfxBuffer) {
        const source = ctx.createBufferSource();
        const gainNode = ctx.createGain();
        gainNode.gain.setValueAtTime(0.32, ctx.currentTime);
        source.buffer = sfxBuffer;
        source.connect(gainNode);
        gainNode.connect(dest);
        source.start(0);
        return;
      }
      void this.loadBuffer(sfxUrl);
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
    this.disposed = true;
    this.stopMusicSource();
    if (this.musicGain) {
      try {
        this.musicGain.disconnect();
      } catch {
        // Ignore disconnect error
      }
      this.musicGain = null;
    }
    window.removeEventListener('broadcastaudio', this.handleBroadcastAudio);
    this.context = null;
    this.destination = null;
    this.lastPlayedAt.clear();
    this.bufferCache.clear();
    this.loadingUrls.clear();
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
