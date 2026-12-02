export type SceneSound = 'drop' | 'impact' | 'win';

/** Two independent AudioContexts. Only the scene context has a media destination. */
class AudioEngine {
  private sceneContext?: AudioContext;
  private uiContext?: AudioContext;
  private sceneGain?: GainNode;
  private monitorGain?: GainNode;
  private destination?: MediaStreamAudioDestinationNode;
  private sceneVolume = 0.65;
  private uiVolume = 0.35;
  private monitor = true;

  async unlockScene() {
    if (!this.sceneContext) {
      const ctx = new AudioContext({ sampleRate: 48000 });
      this.sceneContext = ctx;
      this.sceneGain = ctx.createGain();
      this.sceneGain.gain.value = this.sceneVolume;
      this.monitorGain = ctx.createGain();
      this.monitorGain.gain.value = this.monitor ? 1 : 0;
      this.destination = ctx.createMediaStreamDestination();
      this.destination.channelCount = 2;
      this.sceneGain.connect(this.destination); // THE ONLY audio sent to the stream.
      this.sceneGain.connect(this.monitorGain);
      this.monitorGain.connect(ctx.destination);
      // A silent running source keeps a timestamped audio track even between SFX.
      const silence = ctx.createConstantSource();
      silence.offset.value = 0;
      silence.connect(this.sceneGain);
      silence.start();
    }
    await this.sceneContext.resume();
  }

  get streamTrack() { return this.destination?.stream.getAudioTracks()[0]; }
  setSceneVolume(value: number) {
    this.sceneVolume = value;
    if (this.sceneContext && this.sceneGain) this.sceneGain.gain.setTargetAtTime(value, this.sceneContext.currentTime, 0.015);
  }
  setUiVolume(value: number) { this.uiVolume = value; }
  setMonitor(enabled: boolean) {
    this.monitor = enabled;
    if (this.sceneContext && this.monitorGain) this.monitorGain.gain.setTargetAtTime(enabled ? 1 : 0, this.sceneContext.currentTime, 0.015);
  }
  private tone(ctx: AudioContext, output: AudioNode, frequency: number, end: number, duration: number, start = ctx.currentTime, volume = 0.25, type: OscillatorType = 'sine') {
    const osc = ctx.createOscillator();
    const envelope = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, start);
    osc.frequency.exponentialRampToValueAtTime(end, start + duration);
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(volume, start + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(envelope);
    envelope.connect(output);
    osc.start(start);
    osc.stop(start + duration + 0.02);
    osc.onended = () => { osc.disconnect(); envelope.disconnect(); };
  }
  scene(sound: SceneSound) {
    const ctx = this.sceneContext;
    if (!ctx || !this.sceneGain || ctx.state !== 'running') return;
    if (sound === 'drop') this.tone(ctx, this.sceneGain, 560, 120, 0.35, ctx.currentTime, 0.3, 'triangle');
    if (sound === 'impact') {
      this.tone(ctx, this.sceneGain, 155, 45, 0.28, ctx.currentTime, 0.65);
      this.tone(ctx, this.sceneGain, 880, 330, 0.15, ctx.currentTime, 0.13, 'triangle');
    }
    if (sound === 'win') [523.25, 659.25, 783.99, 1046.5].forEach((frequency, i) => {
      this.tone(ctx, this.sceneGain!, frequency, frequency, 0.38, ctx.currentTime + i * 0.1, 0.22, 'triangle');
    });
  }
  async ui() {
    this.uiContext ??= new AudioContext();
    await this.uiContext.resume();
    this.tone(this.uiContext, this.uiContext.destination, 1500, 1000, 0.06, this.uiContext.currentTime, this.uiVolume * 0.12);
  }
}

export const audio = new AudioEngine();
