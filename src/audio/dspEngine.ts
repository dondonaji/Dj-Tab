export type DeckId = 'A' | 'B';
export type DeckSourceType = 'youtube' | 'tab' | 'synth' | 'file';
export type SynthPatternId =
  | 'y2k-break'
  | 'sonidero-cumbia'
  | 'house-90s'
  | 'acid-line'
  | 'reggaeton-old'
  | 'jungle-amen';

export interface EQBand {
  id: number;
  freq: number;
  gain: number;
  q: number;
  type: BiquadFilterType;
  label: string;
}

export interface DriveSettings {
  enabled: boolean;
  drive: number;
  subPunchDb: number;
  mix: number;
  mode: 'tube' | 'tape' | 'clip';
}

export interface CompressorSettings {
  enabled: boolean;
  threshold: number;
  ratio: number;
  attack: number;
  release: number;
  makeupGain: number;
}

export interface DeckState {
  id: DeckId;
  playing: boolean;
  sourceType: DeckSourceType;
  pattern: SynthPatternId;
  trackTitle: string;
  bpm: number;
  pitchPct: number; // -16 to +16 %
  volume: number; // 0 to 100 %
  filter: number; // -100 (LPF) to 0 (FLAT) to +100 (HPF)
  lowGain: number; // -12 to +6 dB
  midGain: number; // -12 to +6 dB
  highGain: number; // -12 to +6 dB
  lowKill: boolean;
  midKill: boolean;
  highKill: boolean;
  loopActive: boolean;
  loopLengthBeats: number; // 0.5, 1, 2, 4, 8
  loopStartSec: number;
  cues: [number, number, number, number];
  fileName: string | null;
  tabStreamActive: boolean;
  localAudioSuppressed: boolean; // True when Chrome silences the original source tab
  muteTabMonitor: boolean; // Manual anti-double-audio mute (keeps FFT & BPM active while muting speaker copy)
  youtubeUrl: string;
  youtubeVideoId: string;
  ytBackingBeat: boolean;
}

export interface CrateTrack {
  id: string;
  title: string;
  artist: string;
  bpm: number;
  sourceType: 'youtube' | 'synth';
  youtubeId?: string;
  pattern?: SynthPatternId;
  cues?: [number, number, number, number];
}

export const INITIAL_CRATE: CrateTrack[] = [
  {
    id: 'crate-1',
    title: 'Y2K Cyber Breakbeat 2000',
    artist: 'DJ Tab Internal Synth',
    bpm: 124,
    sourceType: 'synth',
    pattern: 'y2k-break',
    cues: [0, 4, 8, 12],
  },
  {
    id: 'crate-2',
    title: 'Cumbia Sonidera Rebajada',
    artist: 'Sonidero Zero Engine',
    bpm: 94,
    sourceType: 'synth',
    pattern: 'sonidero-cumbia',
    cues: [0, 4, 8, 12],
  },
  {
    id: 'crate-3',
    title: '90s Filter House Groove',
    artist: 'French Touch Synth',
    bpm: 126,
    sourceType: 'synth',
    pattern: 'house-90s',
    cues: [0, 4, 8, 12],
  },
  {
    id: 'crate-4',
    title: 'TB-303 Acid Warehouse',
    artist: 'Roland Pattern B',
    bpm: 132,
    sourceType: 'synth',
    pattern: 'acid-line',
    cues: [0, 4, 8, 12],
  },
  {
    id: 'crate-5',
    title: 'Amen Jungle Chopper 160',
    artist: 'London Pirate Radio',
    bpm: 160,
    sourceType: 'synth',
    pattern: 'jungle-amen',
    cues: [0, 4, 8, 12],
  },
  {
    id: 'crate-6',
    title: 'Lofi Hip-Hop Radio Beats',
    artist: 'YouTube Stream',
    bpm: 86,
    sourceType: 'youtube',
    youtubeId: 'jfKfPfyJRdk',
    cues: [0, 15, 30, 60],
  },
  {
    id: 'crate-7',
    title: 'Synthwave / Darksynth Mix',
    artist: 'YouTube Stream',
    bpm: 118,
    sourceType: 'youtube',
    youtubeId: '4xDzrJKXOOY',
    cues: [0, 20, 45, 90],
  },
  {
    id: 'crate-8',
    title: 'Old School Reggaeton Dembow',
    artist: 'San Juan 2001',
    bpm: 96,
    sourceType: 'synth',
    pattern: 'reggaeton-old',
    cues: [0, 4, 8, 12],
  },
];

export const STANDARD_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

export const DEFAULT_EQ_BANDS: EQBand[] = STANDARD_FREQUENCIES.map((freq, idx) => ({
  id: idx,
  freq,
  gain: 0,
  q: idx === 0 || idx === 9 ? 0.75 : 1.4,
  type: idx === 0 ? 'lowshelf' : idx === 9 ? 'highshelf' : 'peaking',
  label: freq >= 1000 ? `${freq / 1000}k` : `${freq}`,
}));

interface DeckChannelNodes {
  inputGain: GainNode;
  analyser: AnalyserNode;
  monitorGate: GainNode; // Allows muting duplicate speaker output while keeping FFT/BPM analyser active
  freqData: Uint8Array<ArrayBuffer>;
  timeData: Float32Array<ArrayBuffer>;
  lowIso: BiquadFilterNode;
  midIso: BiquadFilterNode;
  highIso: BiquadFilterNode;
  djFilter: BiquadFilterNode;
  channelGain: GainNode;
  crossfadeGain: GainNode;
  audioEl: HTMLAudioElement;
  mediaElementSource: MediaElementAudioSourceNode | null;
  tabStream: MediaStream | null;
  tabSource: MediaStreamAudioSourceNode | null;
  stepIndex: number;
  loopTimer: number | null;
  prevLowEnergy: number;
  lastPeakTime: number;
  intervals: number[];
  detectedBpm: number;
  beatPhase: number;
  platterAngle: number;
}

export class MinimalDSPEngine {
  private ctx: AudioContext | null = null;
  private inputBus: GainNode | null = null;
  private preAnalyserNode: AnalyserNode | null = null;
  private preampNode: GainNode | null = null;
  private eqNodes: BiquadFilterNode[] = [];

  private decks: Record<DeckId, DeckChannelNodes | null> = { A: null, B: null };
  private deckStates: Record<DeckId, DeckState> = {
    A: {
      id: 'A',
      playing: false,
      sourceType: 'synth',
      pattern: 'y2k-break',
      trackTitle: 'Y2K Cyber Breakbeat 2000',
      bpm: 124,
      pitchPct: 0,
      volume: 92,
      filter: 0,
      lowGain: 0,
      midGain: 0,
      highGain: 0,
      lowKill: false,
      midKill: false,
      highKill: false,
      loopActive: false,
      loopLengthBeats: 4,
      loopStartSec: 0,
      cues: [0, 4, 8, 16],
      fileName: null,
      tabStreamActive: false,
      localAudioSuppressed: true,
      muteTabMonitor: false,
      youtubeUrl: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
      youtubeVideoId: 'jfKfPfyJRdk',
      ytBackingBeat: false,
    },
    B: {
      id: 'B',
      playing: false,
      sourceType: 'synth',
      pattern: 'house-90s',
      trackTitle: '90s Filter House Groove',
      bpm: 124,
      pitchPct: 0,
      volume: 92,
      filter: 0,
      lowGain: 0,
      midGain: 0,
      highGain: 0,
      lowKill: false,
      midKill: false,
      highKill: false,
      loopActive: false,
      loopLengthBeats: 4,
      loopStartSec: 0,
      cues: [0, 4, 8, 16],
      fileName: null,
      tabStreamActive: false,
      localAudioSuppressed: true,
      muteTabMonitor: false,
      youtubeUrl: 'https://www.youtube.com/watch?v=4xDzrJKXOOY',
      youtubeVideoId: '4xDzrJKXOOY',
      ytBackingBeat: false,
    },
  };

  private crossfader: number = 0; // -1 (Full A) to +1 (Full B)
  private crossfaderCurve: 'Blend' | 'Cut' = 'Blend';

  // Dub FX Delay Bus
  private fxDelayNode: DelayNode | null = null;
  private fxFeedbackGain: GainNode | null = null;
  private fxFilterNode: BiquadFilterNode | null = null;

  // Master Stage
  private subFilter: BiquadFilterNode | null = null;
  private dryDriveGain: GainNode | null = null;
  private wetDriveGain: GainNode | null = null;
  private waveShaper: WaveShaperNode | null = null;
  private postDriveBus: GainNode | null = null;
  private compressorNode: DynamicsCompressorNode | null = null;
  private makeupGainNode: GainNode | null = null;
  private masterGainNode: GainNode | null = null;

  private analyserNode: AnalyserNode | null = null;
  private timeDomainData: Float32Array<ArrayBuffer> = new Float32Array(new ArrayBuffer(2048 * 4));
  private freqDomainData: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(1024));
  private preFreqDomainData: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(1024));
  private emptyFreqData: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(512));
  private bandEnergies: number[] = new Array(10).fill(0);

  private isPlaying: boolean = false;
  private lastTickTime: number = 0;

  private currentBands: EQBand[] = DEFAULT_EQ_BANDS;
  private eqEnabled: boolean = true;
  private currentDrive: DriveSettings = {
    enabled: true,
    drive: 24,
    subPunchDb: 3.5,
    mix: 50,
    mode: 'tube',
  };
  private currentComp: CompressorSettings = {
    enabled: true,
    threshold: -20,
    ratio: 4.0,
    attack: 0.012,
    release: 0.18,
    makeupGain: 3.0,
  };

  private createDeckNodes(ctx: AudioContext, id: DeckId): DeckChannelNodes {
    const inputGain = ctx.createGain();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.76;

    // Monitor gate sits after the analyser so FFT & BPM detection always work even if audio output is muted
    const monitorGate = ctx.createGain();
    monitorGate.gain.value = 1.0;

    const lowIso = ctx.createBiquadFilter();
    lowIso.type = 'lowshelf';
    lowIso.frequency.value = 250;

    const midIso = ctx.createBiquadFilter();
    midIso.type = 'peaking';
    midIso.frequency.value = 1000;
    midIso.Q.value = 0.9;

    const highIso = ctx.createBiquadFilter();
    highIso.type = 'highshelf';
    highIso.frequency.value = 4000;

    const djFilter = ctx.createBiquadFilter();
    djFilter.type = 'lowpass';
    djFilter.frequency.value = 20000;
    djFilter.Q.value = 0.707;

    const channelGain = ctx.createGain();
    const crossfadeGain = ctx.createGain();

    inputGain.connect(analyser);
    inputGain.connect(monitorGate);
    monitorGate.connect(lowIso);
    lowIso.connect(midIso);
    midIso.connect(highIso);
    highIso.connect(djFilter);
    djFilter.connect(channelGain);
    channelGain.connect(crossfadeGain);
    if (this.inputBus) {
      crossfadeGain.connect(this.inputBus);
    }

    const audioEl = new Audio();
    audioEl.crossOrigin = 'anonymous';
    audioEl.loop = true;

    return {
      inputGain,
      analyser,
      monitorGate,
      freqData: new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount)),
      timeData: new Float32Array(new ArrayBuffer(analyser.fftSize * 4)),
      lowIso,
      midIso,
      highIso,
      djFilter,
      channelGain,
      crossfadeGain,
      audioEl,
      mediaElementSource: null,
      tabStream: null,
      tabSource: null,
      stepIndex: 0,
      loopTimer: null,
      prevLowEnergy: 0,
      lastPeakTime: 0,
      intervals: [],
      detectedBpm: this.deckStates[id].bpm,
      beatPhase: 0,
      platterAngle: 0,
    };
  }

  public init(): AudioContext {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
      return this.ctx;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AudioCtx({ latencyHint: 'interactive' });

    this.inputBus = this.ctx.createGain();
    this.preAnalyserNode = this.ctx.createAnalyser();
    this.preAnalyserNode.fftSize = 2048;
    this.preAnalyserNode.smoothingTimeConstant = 0.82;

    this.preampNode = this.ctx.createGain();

    this.eqNodes = STANDARD_FREQUENCIES.map((freq, index) => {
      const filter = this.ctx!.createBiquadFilter();
      filter.type =
        index === 0
          ? 'lowshelf'
          : index === STANDARD_FREQUENCIES.length - 1
          ? 'highshelf'
          : 'peaking';
      filter.frequency.value = freq;
      filter.Q.value = index === 0 || index === STANDARD_FREQUENCIES.length - 1 ? 0.75 : 1.4;
      filter.gain.value = 0;
      return filter;
    });

    this.subFilter = this.ctx.createBiquadFilter();
    this.subFilter.type = 'peaking';
    this.subFilter.frequency.value = 55;
    this.subFilter.Q.value = 1.15;
    this.subFilter.gain.value = 0;

    this.dryDriveGain = this.ctx.createGain();
    this.wetDriveGain = this.ctx.createGain();
    this.waveShaper = this.ctx.createWaveShaper();
    this.waveShaper.oversample = '2x';
    this.postDriveBus = this.ctx.createGain();

    this.compressorNode = this.ctx.createDynamicsCompressor();
    this.makeupGainNode = this.ctx.createGain();
    this.masterGainNode = this.ctx.createGain();
    this.masterGainNode.gain.value = 0.88;

    this.analyserNode = this.ctx.createAnalyser();
    this.analyserNode.fftSize = 2048;
    this.analyserNode.smoothingTimeConstant = 0.78;
    this.timeDomainData = new Float32Array(new ArrayBuffer(this.analyserNode.fftSize * 4));
    this.freqDomainData = new Uint8Array(new ArrayBuffer(this.analyserNode.frequencyBinCount));
    this.preFreqDomainData = new Uint8Array(new ArrayBuffer(this.preAnalyserNode.frequencyBinCount));

    // Dub FX Delay Chain
    this.fxDelayNode = this.ctx.createDelay(1.0);
    this.fxDelayNode.delayTime.value = 0.24;
    this.fxFeedbackGain = this.ctx.createGain();
    this.fxFeedbackGain.gain.value = 0.42;
    this.fxFilterNode = this.ctx.createBiquadFilter();
    this.fxFilterNode.type = 'bandpass';
    this.fxFilterNode.frequency.value = 1100;
    this.fxFilterNode.Q.value = 0.9;

    this.fxDelayNode.connect(this.fxFilterNode);
    this.fxFilterNode.connect(this.fxFeedbackGain);
    this.fxFeedbackGain.connect(this.fxDelayNode);
    this.fxFilterNode.connect(this.inputBus);

    this.decks.A = this.createDeckNodes(this.ctx, 'A');
    this.decks.B = this.createDeckNodes(this.ctx, 'B');

    this.inputBus.connect(this.preAnalyserNode);
    this.inputBus.connect(this.preampNode);
    let node: AudioNode = this.preampNode;
    for (const eq of this.eqNodes) {
      node.connect(eq);
      node = eq;
    }

    node.connect(this.subFilter);
    this.subFilter.connect(this.dryDriveGain);
    this.dryDriveGain.connect(this.postDriveBus);

    this.subFilter.connect(this.waveShaper);
    this.waveShaper.connect(this.wetDriveGain);
    this.wetDriveGain.connect(this.postDriveBus);

    this.postDriveBus.connect(this.compressorNode);
    this.compressorNode.connect(this.makeupGainNode);
    this.makeupGainNode.connect(this.masterGainNode);
    this.masterGainNode.connect(this.analyserNode);
    this.analyserNode.connect(this.ctx.destination);

    this.applyDeckDSP('A');
    this.applyDeckDSP('B');
    this.applyCrossfader();
    this.updateEQ(this.currentBands, this.eqEnabled);
    this.updateDrive(this.currentDrive);
    this.updateCompressor(this.currentComp);

    return this.ctx;
  }

  public getDeckState(id: DeckId): DeckState {
    return { ...this.deckStates[id] };
  }

  public updateDeckState(id: DeckId, patch: Partial<DeckState>): DeckState {
    this.init();
    const prev = this.deckStates[id];
    const next = { ...prev, ...patch };

    // If switching away from 'tab' source, release any captured tab stream so it never plays in the background
    if (prev.sourceType === 'tab' && next.sourceType !== 'tab') {
      this.stopDeck(id, true);
      next.tabStreamActive = false;
    }
    // If switching sourceType while playing, restart deck cleanly on the new source only
    const sourceChanged = prev.sourceType !== next.sourceType;
    const ytBeatChanged = prev.ytBackingBeat !== next.ytBackingBeat;

    this.deckStates[id] = next;
    this.applyDeckDSP(id);

    if ((sourceChanged || ytBeatChanged) && next.playing) {
      this.startDeck(id);
    }

    return { ...this.deckStates[id] };
  }

  private applyDeckDSP(id: DeckId) {
    if (!this.ctx) return;
    const d = this.decks[id];
    const st = this.deckStates[id];
    if (!d) return;

    const now = this.ctx.currentTime;
    // Anti-double-audio monitor gate (0 when user mutes monitor copy, 1 when normal DSP output)
    const gateVal = st.sourceType === 'tab' && st.muteTabMonitor ? 0.0 : 1.0;
    d.monitorGate.gain.setTargetAtTime(gateVal, now, 0.01);

    d.lowIso.gain.setTargetAtTime(st.lowKill ? -36 : st.lowGain, now, 0.012);
    d.midIso.gain.setTargetAtTime(st.midKill ? -36 : st.midGain, now, 0.012);
    d.highIso.gain.setTargetAtTime(st.highKill ? -36 : st.highGain, now, 0.012);

    if (st.filter < -3) {
      const norm = Math.abs(st.filter) / 100;
      const freq = 18000 * Math.pow(130 / 18000, norm);
      d.djFilter.type = 'lowpass';
      d.djFilter.frequency.setTargetAtTime(freq, now, 0.015);
      d.djFilter.Q.setTargetAtTime(1.8 + norm * 1.6, now, 0.015);
    } else if (st.filter > 3) {
      const norm = st.filter / 100;
      const freq = 25 * Math.pow(2800 / 25, norm);
      d.djFilter.type = 'highpass';
      d.djFilter.frequency.setTargetAtTime(freq, now, 0.015);
      d.djFilter.Q.setTargetAtTime(1.8 + norm * 1.6, now, 0.015);
    } else {
      d.djFilter.type = 'lowpass';
      d.djFilter.frequency.setTargetAtTime(20000, now, 0.015);
      d.djFilter.Q.setTargetAtTime(0.707, now, 0.015);
    }

    d.channelGain.gain.setTargetAtTime(Math.max(0, Math.min(1, st.volume / 100)), now, 0.012);

    if (d.audioEl) {
      const rate = Math.max(0.5, Math.min(1.5, 1 + st.pitchPct / 100));
      d.audioEl.playbackRate = rate;
    }
  }

  public getCrossfaderGains(
    xf: number = this.crossfader,
    curve: 'Blend' | 'Cut' = this.crossfaderCurve
  ): { gainA: number; gainB: number } {
    const x = (xf + 1) / 2;
    if (curve === 'Cut') {
      const gainA = x > 0.92 ? 0 : x > 0.75 ? (0.92 - x) / 0.17 : 1;
      const gainB = x < 0.08 ? 0 : x < 0.25 ? (x - 0.08) / 0.17 : 1;
      return { gainA, gainB };
    }
    return {
      gainA: Math.cos(x * 0.5 * Math.PI),
      gainB: Math.sin(x * 0.5 * Math.PI),
    };
  }

  public getEffectiveYouTubeVolume(id: DeckId): number {
    const st = this.deckStates[id];
    const { gainA, gainB } = this.getCrossfaderGains();
    const xfGain = id === 'A' ? gainA : gainB;
    let eqFactor = 1.0;
    if (st.lowKill) eqFactor -= 0.28;
    if (st.midKill) eqFactor -= 0.38;
    if (st.highKill) eqFactor -= 0.24;
    const fltAtten = 1 - (Math.abs(st.filter) / 100) * 0.35;
    return Math.round(
      Math.max(0, Math.min(100, st.volume * xfGain * Math.max(0.08, eqFactor) * fltAtten))
    );
  }

  public setCrossfader(val: number, curve: 'Blend' | 'Cut' = this.crossfaderCurve) {
    this.init();
    this.crossfader = Math.max(-1, Math.min(1, val));
    this.crossfaderCurve = curve;
    this.applyCrossfader();
  }

  private applyCrossfader() {
    if (!this.ctx || !this.decks.A || !this.decks.B) return;
    const now = this.ctx.currentTime;
    const { gainA, gainB } = this.getCrossfaderGains();
    this.decks.A.crossfadeGain.gain.setTargetAtTime(gainA, now, 0.01);
    this.decks.B.crossfadeGain.gain.setTargetAtTime(gainB, now, 0.01);
  }

  public toggleDeckPlay(id: DeckId): boolean {
    const ctx = this.init();
    if (ctx.state === 'suspended') {
      ctx.resume();
    }
    const st = this.deckStates[id];
    if (st.playing) {
      this.stopDeck(id, false);
    } else {
      this.startDeck(id);
    }
    this.isPlaying = this.deckStates.A.playing || this.deckStates.B.playing;
    return this.deckStates[id].playing;
  }

  public startDeck(id: DeckId) {
    const ctx = this.init();
    if (ctx.state === 'suspended') {
      ctx.resume();
    }
    const d = this.decks[id];
    const st = this.deckStates[id];
    if (!d) return;

    this.stopDeck(id, false);
    st.playing = true;
    this.isPlaying = true;
    this.applyDeckDSP(id);

    if (st.sourceType === 'file') {
      d.audioEl.play().catch(() => {});
      return;
    }

    if (st.sourceType === 'tab') {
      if (d.tabSource) {
        try {
          d.tabSource.connect(d.inputGain);
        } catch {}
      }
      return;
    }

    if (st.sourceType === 'youtube' && !st.ytBackingBeat) {
      return;
    }

    d.stepIndex = 0;
    this.scheduleDeckStep(id);
  }

  public stopDeck(id: DeckId, killTab: boolean = false) {
    const d = this.decks[id];
    const st = this.deckStates[id];
    if (!d) return;

    st.playing = false;
    if (d.loopTimer !== null) {
      window.clearTimeout(d.loopTimer);
      d.loopTimer = null;
    }
    if (!d.audioEl.paused) {
      d.audioEl.pause();
    }
    if (killTab) {
      if (d.tabSource) {
        try {
          d.tabSource.disconnect();
        } catch {}
        d.tabSource = null;
      }
      if (d.tabStream) {
        d.tabStream.getTracks().forEach((t) => t.stop());
        d.tabStream = null;
      }
      st.tabStreamActive = false;
    } else if (st.sourceType === 'tab' && d.tabSource) {
      try {
        d.tabSource.disconnect();
      } catch {}
    }
    this.isPlaying = this.deckStates.A.playing || this.deckStates.B.playing;
  }

  public triggerHotCue(id: DeckId, cueIndex: number = 0) {
    this.init();
    const d = this.decks[id];
    const st = this.deckStates[id];
    if (!d) return;
    this.triggerEncoderTick(1350 + cueIndex * 120);
    const targetSec = st.cues[cueIndex] || 0;
    if (st.sourceType === 'file') {
      d.audioEl.currentTime = targetSec;
      if (!st.playing) this.startDeck(id);
    } else {
      d.stepIndex = (cueIndex * 4) % 16;
      if (!st.playing) this.startDeck(id);
    }
  }

  public nudgeDeck(id: DeckId, deltaPct: number) {
    const d = this.decks[id];
    if (!d) return;
    this.triggerEncoderTick(deltaPct > 0 ? 1480 : 780);
    d.platterAngle += deltaPct * 0.25;
    if (this.deckStates[id].sourceType === 'file' && d.audioEl) {
      d.audioEl.currentTime = Math.max(0, d.audioEl.currentTime + deltaPct * 0.05);
    }
  }

  public syncDeckTempo(targetId: DeckId) {
    const sourceId: DeckId = targetId === 'A' ? 'B' : 'A';
    const src = this.deckStates[sourceId];
    const tgt = this.deckStates[targetId];
    const effectiveSourceBpm = src.bpm * (1 + src.pitchPct / 100);
    const neededPitch = (effectiveSourceBpm / tgt.bpm - 1) * 100;
    const clampedPitch = Math.round(Math.max(-16, Math.min(16, neededPitch)) * 10) / 10;
    this.updateDeckState(targetId, { pitchPct: clampedPitch });
    if (this.decks[sourceId] && this.decks[targetId]) {
      this.decks[targetId]!.stepIndex = this.decks[sourceId]!.stepIndex;
      this.decks[targetId]!.beatPhase = this.decks[sourceId]!.beatPhase;
    }
    this.triggerEncoderTick(1600);
    return clampedPitch;
  }

  public loadDeckFile(id: DeckId, file: File): string {
    this.init();
    const d = this.decks[id];
    if (!d || !this.ctx) return '';
    this.stopDeck(id, true);
    const url = URL.createObjectURL(file);
    d.audioEl.src = url;
    d.audioEl.load();

    if (!d.mediaElementSource) {
      d.mediaElementSource = this.ctx.createMediaElementSource(d.audioEl);
      d.mediaElementSource.connect(d.inputGain);
    }
    this.deckStates[id].sourceType = 'file';
    this.deckStates[id].fileName = file.name;
    this.deckStates[id].trackTitle = file.name.replace(/\.[^/.]+$/, '');
    this.startDeck(id);
    return url;
  }

  public async captureDeckTabAudio(
    id: DeckId,
    onEnded?: () => void
  ): Promise<'ok' | 'no-audio' | 'blocked'> {
    this.init();
    const d = this.decks[id];
    if (!this.ctx || !d) return 'blocked';
    try {
      this.stopDeck(id, true);
      // Request Chrome 109+ suppressLocalAudioPlayback so the source tab does NOT play a duplicate signal!
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          suppressLocalAudioPlayback: true,
        } as MediaTrackConstraints,
        suppressLocalAudioPlayback: true,
        selfBrowserSurface: 'exclude',
      } as DisplayMediaStreamOptions);

      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) {
        stream.getTracks().forEach((t) => t.stop());
        return 'no-audio';
      }
      stream.getVideoTracks().forEach((vt) => vt.stop());

      const audioTrack = audioTracks[0];
      // Reinforce local audio suppression via applyConstraints if supported by browser
      try {
        await audioTrack.applyConstraints({
          suppressLocalAudioPlayback: true,
        } as MediaTrackConstraints);
      } catch {}

      const settings = audioTrack.getSettings() as MediaTrackSettings & {
        suppressLocalAudioPlayback?: boolean;
      };
      const isSuppressed = settings.suppressLocalAudioPlayback !== false;

      const label = audioTrack.label || `Chrome Tab ${id}`;
      audioTrack.onended = () => {
        this.stopDeck(id, true);
        if (onEnded) onEnded();
      };

      d.tabStream = stream;
      d.tabSource = this.ctx.createMediaStreamSource(stream);
      d.tabSource.connect(d.inputGain);
      this.deckStates[id].sourceType = 'tab';
      this.deckStates[id].tabStreamActive = true;
      this.deckStates[id].localAudioSuppressed = isSuppressed;
      this.deckStates[id].muteTabMonitor = false;
      this.deckStates[id].trackTitle = label;
      this.deckStates[id].playing = true;
      this.applyDeckDSP(id);
      this.isPlaying = true;
      return 'ok';
    } catch {
      return 'blocked';
    }
  }

  private scheduleDeckStep(id: DeckId) {
    const d = this.decks[id];
    const st = this.deckStates[id];
    if (!d || !st.playing || !this.ctx) return;

    const effectiveBpm = Math.max(50, Math.min(200, st.bpm * (1 + st.pitchPct / 100)));
    const sixteenthMs = (60 / effectiveBpm / 4) * 1000;
    const now = this.ctx.currentTime;

    const loopSteps = st.loopActive ? Math.max(2, Math.round(st.loopLengthBeats * 4)) : 16;
    const step = d.stepIndex % loopSteps;
    d.beatPhase = (step % 4) / 4;
    d.platterAngle = (d.platterAngle + 0.19) % (Math.PI * 2);

    const pat = st.pattern;
    const dest = d.inputGain;
    const gainScale = st.sourceType === 'youtube' ? 0.45 : 1.0;

    if (pat === 'y2k-break') {
      if (step === 0 || step === 6 || step === 10) {
        this.playSubKickTo(dest, now, 118, 42, 0.2, 0.72 * gainScale);
      }
      if (step === 4 || step === 12 || step === 15) {
        this.playPercTo(dest, now, 0.09, 2400, (step === 15 ? 0.22 : 0.42) * gainScale);
      }
      if (step % 2 === 0 || step === 7 || step === 11) {
        this.playPercTo(dest, now, 0.035, 7600, 0.2 * gainScale);
      }
      const bass = [55, 55, 0, 65.41, 0, 82.41, 55, 0, 49, 0, 55, 0, 73.42, 65.41, 0, 82.41][
        step % 16
      ];
      if (bass > 0) {
        this.playBassPluckTo(dest, now, bass, 0.18, 0.52 * gainScale);
      }
    } else if (pat === 'sonidero-cumbia') {
      if (step % 4 === 0) {
        this.playSubKickTo(dest, now, 95, 44, 0.24, 0.7 * gainScale);
      }
      if (step % 4 === 2 || step % 4 === 3) {
        this.playPercTo(
          dest,
          now,
          step % 4 === 2 ? 0.065 : 0.035,
          5400,
          (step % 4 === 2 ? 0.28 : 0.16) * gainScale
        );
      }
      const tumbao = [55, 0, 0, 82.41, 65.41, 0, 0, 55, 49, 0, 0, 73.42, 61.74, 0, 0, 49][
        step % 16
      ];
      if (tumbao > 0) {
        this.playBassPluckTo(dest, now, tumbao, 0.25, 0.56 * gainScale);
      }
      const accordion = [
        null,
        null,
        440,
        null,
        523.25,
        null,
        659.25,
        null,
        null,
        null,
        392,
        null,
        493.88,
        null,
        587.33,
        null,
      ][step % 16];
      if (accordion) {
        this.playChordStabTo(dest, now, accordion, 0.15, 0.22 * gainScale);
      }
    } else if (pat === 'house-90s') {
      if (step % 4 === 0) {
        this.playSubKickTo(dest, now, 122, 40, 0.22, 0.75 * gainScale);
      }
      if (step % 4 === 2) {
        this.playPercTo(dest, now, 0.06, 7900, 0.28 * gainScale);
      }
      if (step === 4 || step === 12) {
        this.playPercTo(dest, now, 0.085, 2100, 0.36 * gainScale);
      }
      const houseBass = [
        0, 55, 65.41, 0, 0, 73.42, 82.41, 0, 0, 55, 65.41, 0, 98, 0, 82.41, 73.42,
      ][step % 16];
      if (houseBass > 0) {
        this.playBassPluckTo(dest, now, houseBass, 0.19, 0.54 * gainScale);
      }
      if (step === 2 || step === 6 || step === 14) {
        this.playChordStabTo(dest, now, 329.63, 0.14, 0.24 * gainScale);
      }
    } else if (pat === 'acid-line') {
      if (step % 4 === 0) {
        this.playSubKickTo(dest, now, 130, 38, 0.22, 0.75 * gainScale);
      }
      if (step % 4 === 2) {
        this.playPercTo(dest, now, 0.055, 8200, 0.26 * gainScale);
      }
      const acidNotes = [
        55, 110, 55, 130.81, 55, 110, 146.83, 55, 65.41, 130.81, 55, 110, 98, 55, 110, 164.81,
      ][step % 16];
      this.playChordStabTo(dest, now, acidNotes, 0.12, (step % 3 === 0 ? 0.36 : 0.22) * gainScale);
    } else if (pat === 'reggaeton-old') {
      if (step % 4 === 0) {
        this.playSubKickTo(dest, now, 105, 42, 0.24, 0.78 * gainScale);
      }
      if (step === 3 || step === 6 || step === 11 || step === 14) {
        this.playPercTo(dest, now, 0.08, 1850, 0.44 * gainScale);
      }
      const dembowBass = [55, 0, 0, 55, 0, 0, 65.41, 0, 49, 0, 0, 49, 0, 0, 61.74, 0][step % 16];
      if (dembowBass > 0) {
        this.playBassPluckTo(dest, now, dembowBass, 0.22, 0.58 * gainScale);
      }
    } else {
      if (step === 0 || step === 2 || step === 10) {
        this.playSubKickTo(dest, now, 128, 36, 0.18, 0.74 * gainScale);
      }
      if (step === 4 || step === 7 || step === 9 || step === 12 || step === 15) {
        this.playPercTo(dest, now, 0.075, 2800, 0.42 * gainScale);
      }
      this.playPercTo(dest, now, 0.03, 9200, 0.18 * gainScale);
      if (step === 0 || step === 6 || step === 12) {
        this.playBassPluckTo(dest, now, step === 6 ? 49 : 41.2, 0.32, 0.68 * gainScale);
      }
    }

    d.stepIndex = (d.stepIndex + 1) % 64;
    d.loopTimer = window.setTimeout(() => this.scheduleDeckStep(id), sixteenthMs);
  }

  public triggerSoundFX(type: 'siren' | 'laser' | 'airhorn' | 'spinback') {
    const ctx = this.init();
    if (!this.inputBus || !this.fxDelayNode) return;
    if (ctx.state === 'suspended') ctx.resume();

    const now = ctx.currentTime;
    if (type === 'siren') {
      const carrier = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      const env = ctx.createGain();

      carrier.type = 'square';
      carrier.frequency.setValueAtTime(580, now);
      lfo.type = 'triangle';
      lfo.frequency.setValueAtTime(5.5, now);
      lfoGain.gain.setValueAtTime(220, now);

      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(0.22, now + 0.02);
      env.gain.setValueAtTime(0.22, now + 0.55);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 0.85);

      lfo.connect(lfoGain);
      lfoGain.connect(carrier.frequency);
      carrier.connect(env);
      env.connect(this.inputBus);
      env.connect(this.fxDelayNode);

      carrier.start(now);
      lfo.start(now);
      carrier.stop(now + 0.88);
      lfo.stop(now + 0.88);
    } else if (type === 'laser') {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const env = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(2800, now);
      osc.frequency.exponentialRampToValueAtTime(65, now + 0.36);

      filter.type = 'bandpass';
      filter.Q.value = 4.0;
      filter.frequency.setValueAtTime(2400, now);
      filter.frequency.exponentialRampToValueAtTime(120, now + 0.36);

      env.gain.setValueAtTime(0.28, now);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);

      osc.connect(filter);
      filter.connect(env);
      env.connect(this.inputBus);
      env.connect(this.fxDelayNode);

      osc.start(now);
      osc.stop(now + 0.4);
    } else if (type === 'airhorn') {
      const freqs = [466.16, 587.33, 698.46, 932.33];
      const masterEnv = ctx.createGain();
      masterEnv.gain.setValueAtTime(0.001, now);
      masterEnv.gain.linearRampToValueAtTime(0.2, now + 0.015);
      masterEnv.gain.setValueAtTime(0.2, now + 0.42);
      masterEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);

      masterEnv.connect(this.inputBus);
      masterEnv.connect(this.fxDelayNode);

      freqs.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(f * 0.94, now);
        osc.frequency.linearRampToValueAtTime(f * (1 + idx * 0.003), now + 0.045);
        osc.connect(masterEnv);
        osc.start(now);
        osc.stop(now + 0.68);
      });
    } else if (type === 'spinback') {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(1900, now + 0.25);
      osc.frequency.exponentialRampToValueAtTime(45, now + 0.65);

      env.gain.setValueAtTime(0.01, now);
      env.gain.linearRampToValueAtTime(0.26, now + 0.22);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 0.68);

      osc.connect(env);
      env.connect(this.inputBus);
      env.connect(this.fxDelayNode);
      osc.start(now);
      osc.stop(now + 0.7);
    }
  }

  public triggerEncoderTick(freqHint: number = 1200) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = performance.now();
    if (now - this.lastTickTime < 28) return;
    this.lastTickTime = now;

    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(Math.max(180, Math.min(3200, freqHint * 0.5 + 400)), t);
    g.gain.setValueAtTime(0.015, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.008);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + 0.009);
  }

  public makeTransferCurve(
    drivePercent: number,
    mode: 'tube' | 'tape' | 'clip'
  ): Float32Array<ArrayBuffer> {
    const samples = 4096;
    const curve = new Float32Array(new ArrayBuffer(samples * 4));
    const amount = Math.max(0, drivePercent) / 100;

    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      if (amount <= 0.001) {
        curve[i] = x;
        continue;
      }
      if (mode === 'tube') {
        const k = 1 + amount * 14;
        const asym = x + 0.14 * amount * (x * x);
        curve[i] = Math.tanh(k * asym) / Math.tanh(k);
      } else if (mode === 'tape') {
        const k = 1 + amount * 9;
        curve[i] = (2 / Math.PI) * Math.atan(k * x);
      } else {
        const k = amount * 32;
        curve[i] = ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
      }
    }
    return curve;
  }

  public updateEQ(bands: EQBand[], enabled: boolean) {
    this.currentBands = bands;
    this.eqEnabled = enabled;
    if (!this.ctx || !this.preampNode || this.eqNodes.length === 0) return;

    const now = this.ctx.currentTime;
    if (!enabled) {
      this.preampNode.gain.setTargetAtTime(1.0, now, 0.015);
      for (const n of this.eqNodes) {
        n.gain.setTargetAtTime(0, now, 0.015);
      }
      return;
    }

    const maxBoost = Math.max(0, ...bands.map((b) => b.gain));
    const autoPreampDb = -maxBoost * 0.65;
    this.preampNode.gain.setTargetAtTime(Math.pow(10, autoPreampDb / 20), now, 0.015);

    bands.forEach((b, idx) => {
      const node = this.eqNodes[idx];
      if (!node) return;
      node.frequency.setTargetAtTime(b.freq, now, 0.015);
      node.Q.setTargetAtTime(b.q, now, 0.015);
      node.gain.setTargetAtTime(b.gain, now, 0.015);
    });
  }

  public updateDrive(drive: DriveSettings) {
    this.currentDrive = drive;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    if (!drive.enabled) {
      this.subFilter?.gain.setTargetAtTime(0, now, 0.02);
      this.dryDriveGain?.gain.setTargetAtTime(1.0, now, 0.02);
      this.wetDriveGain?.gain.setTargetAtTime(0.0, now, 0.02);
      return;
    }

    this.subFilter?.gain.setTargetAtTime(drive.subPunchDb, now, 0.02);
    if (this.waveShaper) {
      this.waveShaper.curve = this.makeTransferCurve(drive.drive, drive.mode);
    }
    const wet = Math.max(0, Math.min(1, drive.mix / 100));
    this.dryDriveGain?.gain.setTargetAtTime(1 - wet * 0.45, now, 0.02);
    this.wetDriveGain?.gain.setTargetAtTime(wet, now, 0.02);
  }

  public updateCompressor(comp: CompressorSettings) {
    this.currentComp = comp;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    if (!comp.enabled) {
      this.compressorNode?.threshold.setTargetAtTime(0, now, 0.02);
      this.compressorNode?.ratio.setTargetAtTime(1, now, 0.02);
      this.makeupGainNode?.gain.setTargetAtTime(1.0, now, 0.02);
      return;
    }

    this.compressorNode?.threshold.setTargetAtTime(comp.threshold, now, 0.02);
    this.compressorNode?.ratio.setTargetAtTime(comp.ratio, now, 0.02);
    this.compressorNode?.attack.setTargetAtTime(comp.attack, now, 0.02);
    this.compressorNode?.release.setTargetAtTime(comp.release, now, 0.02);
    this.compressorNode?.knee.setTargetAtTime(10, now, 0.02);
    this.makeupGainNode?.gain.setTargetAtTime(Math.pow(10, comp.makeupGain / 20), now, 0.02);
  }

  public startPlayback() {
    this.init();
    if (!this.deckStates.A.playing && !this.deckStates.B.playing) {
      this.startDeck('A');
      this.startDeck('B');
    } else {
      if (!this.deckStates.A.playing) this.startDeck('A');
    }
    this.isPlaying = true;
  }

  public stopPlayback(killTabStream: boolean = false) {
    this.stopDeck('A', killTabStream);
    this.stopDeck('B', killTabStream);
    this.isPlaying = false;
  }

  private playSubKickTo(
    dest: AudioNode,
    time: number,
    startFreq: number,
    endFreq: number,
    duration: number,
    gainVal: number
  ) {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startFreq, time);
    osc.frequency.exponentialRampToValueAtTime(Math.max(24, endFreq), time + duration);
    gain.gain.setValueAtTime(gainVal, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + duration);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(time);
    osc.stop(time + duration + 0.02);
  }

  private playBassPluckTo(
    dest: AudioNode,
    time: number,
    freq: number,
    duration: number,
    gainVal: number
  ) {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(freq * 3.8, time);
    filter.frequency.exponentialRampToValueAtTime(freq * 1.3, time + duration);
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(gainVal, time + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, time + duration);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    osc.start(time);
    osc.stop(time + duration + 0.02);
  }

  private playPercTo(
    dest: AudioNode,
    time: number,
    duration: number,
    centerFreq: number,
    gainVal: number
  ) {
    if (!this.ctx) return;
    const bufferSize = Math.floor(this.ctx.sampleRate * duration);
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.4));
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(centerFreq, time);
    filter.Q.value = 2.0;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(gainVal, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + duration);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    noise.start(time);
  }

  private playChordStabTo(
    dest: AudioNode,
    time: number,
    freq: number,
    duration: number,
    gainVal: number
  ) {
    if (!this.ctx) return;
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, time);
    osc2.frequency.setValueAtTime(freq * 1.5, time);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(freq * 3.2, time);
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(gainVal, time + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, time + duration);
    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    osc1.start(time);
    osc2.start(time);
    osc1.stop(time + duration + 0.02);
    osc2.stop(time + duration + 0.02);
  }

  private updateDeckBpmDetector(id: DeckId) {
    const d = this.decks[id];
    const st = this.deckStates[id];
    if (!d) return;

    d.analyser.getByteFrequencyData(d.freqData);
    d.analyser.getFloatTimeDomainData(d.timeData);

    let lowSum = 0;
    for (let b = 1; b <= 4; b++) {
      lowSum += d.freqData[b] || 0;
    }
    const lowEnergy = lowSum / (4 * 255);
    const flux = lowEnergy - d.prevLowEnergy;
    d.prevLowEnergy = lowEnergy * 0.7 + d.prevLowEnergy * 0.3;

    const now = performance.now();
    if (flux > 0.14 && lowEnergy > 0.35 && now - d.lastPeakTime > 290) {
      const interval = now - d.lastPeakTime;
      d.lastPeakTime = now;
      if (interval > 310 && interval < 950) {
        d.intervals.push(interval);
        if (d.intervals.length > 8) d.intervals.shift();
        const avgMs = d.intervals.reduce((a, b) => a + b, 0) / d.intervals.length;
        const rawBpm = 60000 / avgMs;
        d.detectedBpm = Math.round(rawBpm * 10) / 10;
      }
    }

    if (st.sourceType === 'synth' || (st.sourceType === 'youtube' && st.ytBackingBeat)) {
      d.detectedBpm = Math.round(st.bpm * (1 + st.pitchPct / 100) * 10) / 10;
    }
  }

  public getDeckTelemetry(id: DeckId) {
    const d = this.decks[id];
    const st = this.deckStates[id];
    if (!d) {
      return {
        freqData: this.emptyFreqData,
        rmsDb: -60,
        detectedBpm: st.bpm,
        beatPhase: 0,
        lowEnergy: 0,
        platterAngle: 0,
      };
    }
    this.updateDeckBpmDetector(id);
    let sumSq = 0;
    for (let i = 0; i < d.timeData.length; i++) {
      const s = d.timeData[i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / d.timeData.length);
    const rmsDb = rms > 0.0001 ? Math.max(-60, 20 * Math.log10(rms)) : -60;
    return {
      freqData: d.freqData,
      rmsDb,
      detectedBpm: d.detectedBpm,
      beatPhase: d.beatPhase,
      lowEnergy: d.prevLowEnergy,
      platterAngle: d.platterAngle,
    };
  }

  public getTelemetry() {
    if (!this.analyserNode || !this.compressorNode) {
      return {
        rmsDb: -60,
        peakDb: -60,
        gainReductionDb: 0,
        freqData: this.freqDomainData,
        preFreqData: this.preFreqDomainData,
        timeData: this.timeDomainData,
        bandEnergies: this.bandEnergies,
      };
    }

    this.analyserNode.getFloatTimeDomainData(this.timeDomainData);
    this.analyserNode.getByteFrequencyData(this.freqDomainData);
    this.preAnalyserNode?.getByteFrequencyData(this.preFreqDomainData);

    let sumSquares = 0;
    let peak = 0;
    for (let i = 0; i < this.timeDomainData.length; i++) {
      const s = Math.abs(this.timeDomainData[i]);
      sumSquares += s * s;
      if (s > peak) peak = s;
    }
    const rms = Math.sqrt(sumSquares / this.timeDomainData.length);
    const rmsDb = rms > 0.0001 ? Math.max(-60, 20 * Math.log10(rms)) : -60;
    const peakDb = peak > 0.0001 ? Math.max(-60, 20 * Math.log10(peak)) : -60;
    const gainReductionDb = this.compressorNode.reduction || 0;

    const sampleRate = this.ctx?.sampleRate || 48000;
    const binCount = this.freqDomainData.length;
    for (let b = 0; b < STANDARD_FREQUENCIES.length; b++) {
      const f = STANDARD_FREQUENCIES[b];
      const centerBin = Math.min(
        binCount - 1,
        Math.max(1, Math.round((f / (sampleRate / 2)) * binCount))
      );
      this.bandEnergies[b] = this.freqDomainData[centerBin] / 255;
    }

    return {
      rmsDb,
      peakDb,
      gainReductionDb,
      freqData: this.freqDomainData,
      preFreqData: this.preFreqDomainData,
      timeData: this.timeDomainData,
      bandEnergies: this.bandEnergies,
    };
  }
}

export const dspEngine = new MinimalDSPEngine();
