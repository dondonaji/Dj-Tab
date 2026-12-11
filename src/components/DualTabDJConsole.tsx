import React, { useEffect, useRef, useState } from 'react';
import {
  CrateTrack,
  DeckId,
  DeckSourceType,
  DeckState,
  dspEngine,
  INITIAL_CRATE,
  SynthPatternId,
} from '../audio/dspEngine';
import { PixelStepBar } from './DynamicScopes';

// Minimal TypeScript declarations for YouTube IFrame Player API
interface YTPlayer {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  setVolume: (volume: number) => void;
  getCurrentTime: () => number;
  setPlaybackRate: (suggestedRate: number) => void;
  loadVideoById: (videoId: string) => void;
  destroy: () => void;
}

declare global {
  interface Window {
    YT?: {
      Player: new (
        elementId: string,
        config: {
          videoId: string;
          playerVars?: Record<string, number | string>;
          events?: {
            onReady?: (e: { target: YTPlayer }) => void;
          };
        }
      ) => YTPlayer;
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

interface DualTabDJConsoleProps {
  displayMode: 'oled' | 'eink';
  deckA: DeckState;
  deckB: DeckState;
  crossfader: number; // -1 to +1
  crossfaderCurve: 'Blend' | 'Cut';
  onUpdateDeck: (id: DeckId, patch: Partial<DeckState>) => void;
  onToggleDeckPlay: (id: DeckId) => void;
  onCaptureDeckTab: (id: DeckId) => void;
  onLoadDeckFile: (id: DeckId, file: File) => void;
  onSyncDeck: (id: DeckId) => void;
  onChangeCrossfader: (val: number, curve?: 'Blend' | 'Cut') => void;
}

export function extractYouTubeId(input: string): string {
  const trimmed = input.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  const match = trimmed.match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([a-zA-Z0-9_-]{11})/);
  return match ? match[1] : 'jfKfPfyJRdk';
}

function formatSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export const DualTabDJConsole: React.FC<DualTabDJConsoleProps> = ({
  displayMode,
  deckA,
  deckB,
  crossfader,
  crossfaderCurve,
  onUpdateDeck,
  onToggleDeckPlay,
  onCaptureDeckTab,
  onLoadDeckFile,
  onSyncDeck,
  onChangeCrossfader,
}) => {
  const dualScopeRef = useRef<HTMLCanvasElement | null>(null);
  const platterRefA = useRef<HTMLCanvasElement | null>(null);
  const platterRefB = useRef<HTMLCanvasElement | null>(null);
  const fileRefA = useRef<HTMLInputElement | null>(null);
  const fileRefB = useRef<HTMLInputElement | null>(null);
  const tapTimesRef = useRef<Record<DeckId, number[]>>({ A: [], B: [] });

  // YouTube IFrame API Players
  const ytPlayersRef = useRef<Record<DeckId, YTPlayer | null>>({ A: null, B: null });
  const ytReadyRef = useRef<Record<DeckId, boolean>>({ A: false, B: false });
  const [ytApiLoaded, setYtApiLoaded] = useState<boolean>(false);
  const [cueRecordMode, setCueRecordMode] = useState<Record<DeckId, boolean>>({
    A: false,
    B: false,
  });

  // Track Crate State
  const [crate, setCrate] = useState<CrateTrack[]>(INITIAL_CRATE);
  const [newYtUrl, setNewYtUrl] = useState<string>('');
  const [newYtTitle, setNewYtTitle] = useState<string>('');
  const [newYtBpm, setNewYtBpm] = useState<string>('120');

  // Auto-Crossfade Transition State
  const [autoFadeTarget, setAutoFadeTarget] = useState<DeckId | null>(null);

  const smoothSpecARef = useRef<Float32Array>(new Float32Array(96));
  const smoothSpecBRef = useRef<Float32Array>(new Float32Array(96));
  const waveHistARef = useRef<number[]>(new Array(72).fill(0));
  const waveHistBRef = useRef<number[]>(new Array(72).fill(0));

  const [liveBpms, setLiveBpms] = useState<{ A: number; B: number }>({
    A: deckA.bpm,
    B: deckB.bpm,
  });

  // Load YouTube IFrame API script once
  useEffect(() => {
    if (window.YT && window.YT.Player) {
      setYtApiLoaded(true);
      return;
    }
    const existing = document.getElementById('yt-iframe-api-script');
    if (!existing) {
      const tag = document.createElement('script');
      tag.id = 'yt-iframe-api-script';
      tag.src = 'https://www.youtube.com/iframe_api';
      document.body.appendChild(tag);
    }
    const prevCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (prevCallback) prevCallback();
      setYtApiLoaded(true);
    };
    const checkTimer = window.setInterval(() => {
      if (window.YT && window.YT.Player) {
        setYtApiLoaded(true);
        window.clearInterval(checkTimer);
      }
    }, 300);
    return () => window.clearInterval(checkTimer);
  }, []);

  // Initialize / Sync YouTube Player for Deck A and Deck B when in 'youtube' mode
  useEffect(() => {
    if (!ytApiLoaded || !window.YT?.Player) return;

    (['A', 'B'] as DeckId[]).forEach((id) => {
      const st = id === 'A' ? deckA : deckB;
      const containerId = `yt-deck-player-${id}`;
      const el = document.getElementById(containerId);

      if (st.sourceType === 'youtube' && el && !ytPlayersRef.current[id]) {
        ytReadyRef.current[id] = false;
        ytPlayersRef.current[id] = new window.YT!.Player(containerId, {
          videoId: st.youtubeVideoId,
          playerVars: {
            playsinline: 1,
            rel: 0,
            modestbranding: 1,
            controls: 1,
          },
          events: {
            onReady: (ev) => {
              ytReadyRef.current[id] = true;
              ev.target.setVolume(dspEngine.getEffectiveYouTubeVolume(id));
              if (dspEngine.getDeckState(id).playing) {
                ev.target.playVideo();
              }
            },
          },
        });
      } else if (st.sourceType !== 'youtube' && ytPlayersRef.current[id]) {
        try {
          ytPlayersRef.current[id]?.destroy();
        } catch {}
        ytPlayersRef.current[id] = null;
        ytReadyRef.current[id] = false;
      }
    });
  }, [ytApiLoaded, deckA.sourceType, deckB.sourceType, deckA.youtubeVideoId, deckB.youtubeVideoId]);

  // Sync Play/Pause, Volume, and PlaybackRate to YouTube Players
  useEffect(() => {
    (['A', 'B'] as DeckId[]).forEach((id) => {
      const player = ytPlayersRef.current[id];
      const ready = ytReadyRef.current[id];
      const st = id === 'A' ? deckA : deckB;
      if (!player || !ready || st.sourceType !== 'youtube') return;

      try {
        const effVol = dspEngine.getEffectiveYouTubeVolume(id);
        player.setVolume(effVol);

        const rate =
          st.pitchPct <= -10
            ? 0.75
            : st.pitchPct >= 10
            ? 1.25
            : 1.0;
        player.setPlaybackRate(rate);

        if (st.playing) {
          player.playVideo();
        } else {
          player.pauseVideo();
        }
      } catch {}
    });
  }, [
    deckA.playing,
    deckB.playing,
    deckA.volume,
    deckB.volume,
    deckA.lowKill,
    deckA.midKill,
    deckA.highKill,
    deckB.lowKill,
    deckB.midKill,
    deckB.highKill,
    deckA.filter,
    deckB.filter,
    deckA.pitchPct,
    deckB.pitchPct,
    crossfader,
    crossfaderCurve,
  ]);

  // Handle YouTube Beat-Looping
  useEffect(() => {
    const timer = window.setInterval(() => {
      (['A', 'B'] as DeckId[]).forEach((id) => {
        const st = id === 'A' ? deckA : deckB;
        const player = ytPlayersRef.current[id];
        if (
          st.sourceType === 'youtube' &&
          st.playing &&
          st.loopActive &&
          player &&
          ytReadyRef.current[id]
        ) {
          try {
            const cur = player.getCurrentTime();
            const beatSec = 60 / Math.max(60, st.bpm);
            const loopDur = beatSec * st.loopLengthBeats;
            if (cur >= st.loopStartSec + loopDur) {
              player.seekTo(st.loopStartSec, true);
            }
          } catch {}
        }
      });
    }, 120);
    return () => window.clearInterval(timer);
  }, [deckA, deckB]);

  // Auto-Crossfader Transition Engine
  useEffect(() => {
    if (!autoFadeTarget) return;
    const targetVal = autoFadeTarget === 'A' ? -1 : 1;
    const timer = window.setInterval(() => {
      const diff = targetVal - crossfader;
      if (Math.abs(diff) <= 0.04) {
        onChangeCrossfader(targetVal);
        setAutoFadeTarget(null);
      } else {
        onChangeCrossfader(Math.round((crossfader + Math.sign(diff) * 0.04) * 100) / 100);
      }
    }, 45);
    return () => window.clearInterval(timer);
  }, [autoFadeTarget, crossfader, onChangeCrossfader]);

  // 60FPS Dual-Deck Overlapping Real Spectrum, Scrolling Beatgrid & Platter Renderer
  useEffect(() => {
    let animId = 0;
    let frame = 0;

    const renderPlatter = (
      canvas: HTMLCanvasElement | null,
      deck: DeckState,
      tel: ReturnType<typeof dspEngine.getDeckTelemetry>,
      isOled: boolean
    ) => {
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      if (
        canvas.width !== Math.floor(rect.width * dpr) ||
        canvas.height !== Math.floor(rect.height * dpr)
      ) {
        canvas.width = Math.floor(rect.width * dpr);
        canvas.height = Math.floor(rect.height * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      const W = rect.width;
      const H = rect.height;

      const bg = isOled ? '#060606' : '#E2DDD2';
      const fg = isOled ? '#F4F3EF' : '#121211';
      const dim = isOled ? '#222220' : '#C5C0B4';
      const accent = '#FF3B00';

      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      // Dot grid background
      ctx.fillStyle = dim;
      for (let x = 8; x < W; x += 8) {
        for (let y = 8; y < H; y += 8) {
          ctx.fillRect(x, y, 1, 1);
        }
      }

      // Left: 1-Bit Pixel Vinyl Jog Platter
      const cx = 56;
      const cy = Math.round(H / 2);
      const rOuter = Math.min(42, Math.floor(H * 0.42));

      // Outer strobe ring (16 pixel dots rotating with platterAngle)
      for (let i = 0; i < 16; i++) {
        const a = tel.platterAngle + (i / 16) * Math.PI * 2;
        const sx = Math.round(cx + Math.cos(a) * rOuter);
        const sy = Math.round(cy + Math.sin(a) * rOuter);
        ctx.fillStyle = i % 4 === 0 ? accent : fg;
        ctx.fillRect(sx - 1, sy - 1, 3, 3);
      }

      // Inner groove ring
      for (let i = 0; i < 12; i++) {
        const a = -tel.platterAngle * 0.5 + (i / 12) * Math.PI * 2;
        const sx = Math.round(cx + Math.cos(a) * (rOuter * 0.62));
        const sy = Math.round(cy + Math.sin(a) * (rOuter * 0.62));
        ctx.fillStyle = dim;
        ctx.fillRect(sx, sy, 2, 2);
      }

      // Platter needle arm / cue marker
      const nx = Math.round(cx + Math.cos(tel.platterAngle) * (rOuter - 4));
      const ny = Math.round(cy + Math.sin(tel.platterAngle) * (rOuter - 4));
      ctx.strokeStyle = deck.id === 'B' ? accent : fg;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(nx, ny);
      ctx.stroke();

      // Center spindle pixel
      ctx.fillStyle = accent;
      ctx.fillRect(cx - 3, cy - 3, 6, 6);

      // Right of platter: Live Deck Scrolling Beat-Waveform & Filter Skirt Preview
      const waveLeft = 112;
      const waveW = W - waveLeft - 10;
      const hist = deck.id === 'A' ? waveHistARef.current : waveHistBRef.current;
      const midY = Math.round(H / 2);

      // Center zero line
      ctx.fillStyle = dim;
      ctx.fillRect(waveLeft, midY, waveW, 1);

      const barStep = waveW / hist.length;
      for (let i = 0; i < hist.length; i++) {
        const amp = hist[i];
        const bh = Math.max(2, Math.round(amp * (H * 0.72)));
        const bx = Math.round(waveLeft + i * barStep);
        const by = Math.round(midY - bh / 2);
        const isPlayhead = i === hist.length - 8;
        ctx.fillStyle = isPlayhead ? accent : deck.id === 'B' ? accent : fg;
        ctx.fillRect(bx, by, Math.max(1, Math.floor(barStep - 1)), bh);
      }

      // Playhead vertical cursor
      const phX = Math.round(waveLeft + (hist.length - 8) * barStep);
      ctx.fillStyle = accent;
      ctx.fillRect(phX, 6, 1, H - 12);

      ctx.restore();
    };

    const render = () => {
      const canvas = dualScopeRef.current;
      const isOled = displayMode === 'oled';
      const telA = dspEngine.getDeckTelemetry('A');
      const telB = dspEngine.getDeckTelemetry('B');

      frame++;
      if (frame % 2 === 0) {
        waveHistARef.current.push(deckA.playing ? Math.min(1, telA.lowEnergy * 1.45) : 0.04);
        if (waveHistARef.current.length > 72) waveHistARef.current.shift();

        waveHistBRef.current.push(deckB.playing ? Math.min(1, telB.lowEnergy * 1.45) : 0.04);
        if (waveHistBRef.current.length > 72) waveHistBRef.current.shift();
      }

      if (frame % 6 === 0) {
        setLiveBpms({
          A: telA.detectedBpm,
          B: telB.detectedBpm,
        });
      }

      renderPlatter(platterRefA.current, deckA, telA, isOled);
      renderPlatter(platterRefB.current, deckB, telB, isOled);

      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const dpr = window.devicePixelRatio || 1;
          const rect = canvas.getBoundingClientRect();
          if (
            canvas.width !== Math.floor(rect.width * dpr) ||
            canvas.height !== Math.floor(rect.height * dpr)
          ) {
            canvas.width = Math.floor(rect.width * dpr);
            canvas.height = Math.floor(rect.height * dpr);
          }

          ctx.save();
          ctx.scale(dpr, dpr);
          const W = rect.width;
          const H = rect.height;

          const bg = isOled ? '#070707' : '#E6E2D8';
          const fgA = isOled ? '#F4F3EF' : '#121211';
          const fgB = '#FF3B00';
          const dimGrid = isOled ? '#1F1F1D' : '#CFCAC0';

          ctx.fillStyle = bg;
          ctx.fillRect(0, 0, W, H);

          // 1-Bit Dot-Matrix Grid
          ctx.fillStyle = dimGrid;
          for (let gx = 10; gx < W; gx += 10) {
            for (let gy = 10; gy < H; gy += 10) {
              ctx.fillRect(gx, gy, 1, 1);
            }
          }

          // Top Beat-Phase Alignment & Transient Sync Meter
          const phaseBarY = 20;
          const phaseBarW = Math.min(320, W * 0.45);
          const phaseBarX = (W - phaseBarW) / 2;
          ctx.strokeStyle = dimGrid;
          ctx.strokeRect(phaseBarX + 0.5, phaseBarY + 0.5, phaseBarW, 12);

          // Center beat lock line
          ctx.fillStyle = fgB;
          ctx.fillRect(Math.round(W / 2), phaseBarY - 2, 1, 16);

          const posA = phaseBarX + (telA.beatPhase % 1) * (phaseBarW - 8);
          const posB = phaseBarX + (telB.beatPhase % 1) * (phaseBarW - 8);
          ctx.fillStyle = fgA;
          ctx.fillRect(Math.round(posA), phaseBarY + 1, 7, 4);
          ctx.fillStyle = fgB;
          ctx.fillRect(Math.round(posB), phaseBarY + 7, 7, 4);

          // Sample 96 logarithmic frequency bins for Deck A and Deck B
          const numBins = 96;
          const binCount = telA.freqData.length || 512;
          const padX = 16;
          const floorY = H - 8;
          const maxSpecH = H - 44;

          for (let i = 0; i < numBins; i++) {
            const t = i / (numBins - 1);
            const freq = 25 * Math.pow(18000 / 25, t);
            const bin = Math.max(1, Math.min(binCount - 1, Math.round((freq / 24000) * binCount)));
            const valA = deckA.playing ? (telA.freqData[bin] || 0) / 255 : 0;
            const valB = deckB.playing ? (telB.freqData[bin] || 0) / 255 : 0;

            smoothSpecARef.current[i] += (valA - smoothSpecARef.current[i]) * 0.35;
            smoothSpecBRef.current[i] += (valB - smoothSpecBRef.current[i]) * 0.35;
          }

          const stepW = (W - padX * 2) / numBins;

          // Deck A Spectrum (1-Bit Pixel Comb in White/Ink)
          ctx.fillStyle = fgA;
          for (let i = 0; i < numBins; i++) {
            const vA = smoothSpecARef.current[i];
            if (vA > 0.02) {
              const x = Math.round(padX + i * stepW);
              const hA = Math.round((vA * maxSpecH) / 3) * 3;
              for (let py = floorY - hA; py < floorY; py += 3) {
                ctx.fillRect(x, py, Math.max(2, Math.floor(stepW - 2)), 2);
              }
            }
          }

          // Deck B Spectrum (Stepped Contour in International Orange #FF3B00)
          ctx.fillStyle = fgB;
          for (let i = 0; i < numBins; i++) {
            const vB = smoothSpecBRef.current[i];
            if (vB > 0.02) {
              const x = Math.round(padX + i * stepW);
              const hB = Math.round((vB * maxSpecH) / 3) * 3;
              ctx.fillRect(x, floorY - hB, Math.max(2, Math.floor(stepW - 1)), 3);
              if (i % 2 === 0) {
                ctx.fillRect(x + 1, floorY - hB, 1, hB);
              }
            }
          }

          ctx.restore();
        }
      }

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animId);
  }, [displayMode, deckA, deckB]);

  const handleTapBpm = (id: DeckId) => {
    const now = performance.now();
    const list = tapTimesRef.current[id].filter((t) => now - t < 3500);
    list.push(now);
    tapTimesRef.current[id] = list;
    dspEngine.triggerEncoderTick(1280);

    if (list.length >= 2) {
      let sum = 0;
      for (let i = 1; i < list.length; i++) {
        sum += list[i] - list[i - 1];
      }
      const avgMs = sum / (list.length - 1);
      const tappedBpm = Math.round(Math.max(60, Math.min(180, 60000 / avgMs)) * 10) / 10;
      onUpdateDeck(id, { bpm: tappedBpm, pitchPct: 0 });
    }
  };

  const handleHotCueClick = (id: DeckId, idx: number) => {
    const st = id === 'A' ? deckA : deckB;
    const player = ytPlayersRef.current[id];

    if (cueRecordMode[id]) {
      // Save current timestamp to this Hot Cue slot
      let nowSec = idx * 4;
      if (st.sourceType === 'youtube' && player && ytReadyRef.current[id]) {
        try {
          nowSec = Math.round(player.getCurrentTime());
        } catch {}
      }
      const nextCues: [number, number, number, number] = [...st.cues] as [
        number,
        number,
        number,
        number,
      ];
      nextCues[idx] = nowSec;
      onUpdateDeck(id, { cues: nextCues });
      setCueRecordMode((prev) => ({ ...prev, [id]: false }));
      dspEngine.triggerEncoderTick(1650);
      return;
    }

    // Trigger Hot Cue
    const targetSec = st.cues[idx] || 0;
    if (st.sourceType === 'youtube' && player && ytReadyRef.current[id]) {
      try {
        player.seekTo(targetSec, true);
        player.playVideo();
      } catch {}
    }
    dspEngine.triggerHotCue(id, idx);
    onUpdateDeck(id, { playing: true, loopStartSec: targetSec });
  };

  const handleLoadCrateTrack = (id: DeckId, track: CrateTrack) => {
    dspEngine.triggerEncoderTick(1120);
    if (track.sourceType === 'youtube' && track.youtubeId) {
      if (ytPlayersRef.current[id] && ytReadyRef.current[id]) {
        try {
          ytPlayersRef.current[id]?.loadVideoById(track.youtubeId);
        } catch {}
      }
      onUpdateDeck(id, {
        sourceType: 'youtube',
        trackTitle: track.title,
        bpm: track.bpm,
        pitchPct: 0,
        youtubeVideoId: track.youtubeId,
        youtubeUrl: `https://www.youtube.com/watch?v=${track.youtubeId}`,
        cues: track.cues || [0, 15, 30, 60],
      });
    } else if (track.sourceType === 'synth' && track.pattern) {
      onUpdateDeck(id, {
        sourceType: 'synth',
        pattern: track.pattern,
        trackTitle: track.title,
        bpm: track.bpm,
        pitchPct: 0,
        cues: track.cues || [0, 4, 8, 12],
      });
      dspEngine.startDeck(id);
    }
  };

  const handleAddCustomYouTubeToCrate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newYtUrl.trim()) return;
    const vid = extractYouTubeId(newYtUrl);
    const bpmNum = Math.max(60, Math.min(180, parseInt(newYtBpm, 10) || 120));
    const entry: CrateTrack = {
      id: `crate-${Date.now()}`,
      title: newYtTitle.trim() || `YouTube Track (${vid})`,
      artist: 'Custom YouTube Tab',
      bpm: bpmNum,
      sourceType: 'youtube',
      youtubeId: vid,
      cues: [0, 16, 32, 64],
    };
    setCrate((prev) => [entry, ...prev]);
    setNewYtUrl('');
    setNewYtTitle('');
    dspEngine.triggerEncoderTick(1400);
  };

  const isOled = displayMode === 'oled';
  const effBpmA = (deckA.bpm * (1 + deckA.pitchPct / 100)).toFixed(1);
  const effBpmB = (deckB.bpm * (1 + deckB.pitchPct / 100)).toFixed(1);
  const bpmDelta = Math.abs(parseFloat(effBpmA) - parseFloat(effBpmB)).toFixed(1);

  const renderDeckStrip = (
    deck: DeckState,
    fileInputRef: React.RefObject<HTMLInputElement | null>,
    platterRef: React.RefObject<HTMLCanvasElement | null>
  ) => {
    const isA = deck.id === 'A';
    const effBpm = (deck.bpm * (1 + deck.pitchPct / 100)).toFixed(1);
    const detected = liveBpms[deck.id].toFixed(1);

    return (
      <div
        className={`border p-3.5 space-y-3 ${
          isOled ? 'bg-[#0B0B0A] border-[#262624]' : 'bg-[#E6E2D8] border-[#121211]'
        }`}
      >
        {/* CHROME BROWSER TAB HEADER BAR */}
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-current/15">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`px-1.5 py-0.5 text-[10px] font-mono font-bold whitespace-nowrap shrink-0 ${
                isA
                  ? isOled
                    ? 'bg-[#F4F3EF] text-[#080808]'
                    : 'bg-[#121211] text-[#E6E2D8]'
                  : 'bg-[#FF3B00] text-[#F4F3EF]'
              }`}
            >
              TAB_{isA ? '01' : '02'} [{deck.id}]
            </span>
            <span className="text-xs font-display font-bold uppercase tracking-wider truncate">
              {deck.trackTitle}
            </span>
          </div>

          {/* LIVE BPM TELEMETRY READOUT */}
          <div className="text-right font-mono tabular-nums shrink-0">
            <span className="text-sm font-bold text-[#FF3B00]">
              {deck.sourceType === 'tab' ? detected : effBpm}
            </span>
            <span className={`text-[10px] ml-1 ${isOled ? 'text-[#8A8984]' : 'text-[#55534E]'}`}>
              BPM
            </span>
          </div>
        </div>

        {/* 4-WAY CHROME DJ TAB SOURCE SELECTOR */}
        <div className="grid grid-cols-4 gap-1 text-[10px] font-mono">
          {(
            [
              { id: 'synth', label: 'DJ LOOPS' },
              { id: 'youtube', label: 'YOUTUBE' },
              { id: 'tab', label: 'CHROME TAB' },
              { id: 'file', label: 'MP3/WAV' },
            ] as { id: DeckSourceType; label: string }[]
          ).map((src) => {
            const active = deck.sourceType === src.id;
            return (
              <button
                key={src.id}
                onClick={() => {
                  if (src.id === 'tab') {
                    onCaptureDeckTab(deck.id);
                  } else if (src.id === 'file') {
                    fileInputRef.current?.click();
                  } else {
                    onUpdateDeck(deck.id, { sourceType: src.id });
                    dspEngine.triggerEncoderTick(950);
                  }
                }}
                className={`py-1 px-1.5 border text-center transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#FF3B00] border-[#FF3B00] text-[#F4F3EF] font-bold'
                    : isOled
                    ? 'bg-[#080808] border-[#262624] text-[#8A8984] hover:text-[#F4F3EF]'
                    : 'bg-[#DCD7CC] border-[#121211]/40 text-[#121211]'
                }`}
              >
                {src.label}
              </button>
            );
          })}
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onLoadDeckFile(deck.id, f);
            }}
            className="hidden"
          />
        </div>

        {/* PLATTER / YOUTUBE DECK VIEWPORT */}
        {deck.sourceType === 'youtube' ? (
          <div className="space-y-1.5">
            {/* YouTube URL / Video ID Bar */}
            <div className="flex gap-1">
              <input
                type="text"
                value={deck.youtubeUrl}
                onChange={(e) => {
                  const vid = extractYouTubeId(e.target.value);
                  onUpdateDeck(deck.id, {
                    youtubeUrl: e.target.value,
                    youtubeVideoId: vid,
                    trackTitle: `YT Stream (${vid})`,
                  });
                  if (ytPlayersRef.current[deck.id] && ytReadyRef.current[deck.id]) {
                    try {
                      ytPlayersRef.current[deck.id]?.loadVideoById(vid);
                    } catch {}
                  }
                }}
                placeholder="Paste YouTube URL or 11-char ID..."
                className={`flex-1 min-w-0 px-2 py-1 text-[10px] font-mono border focus:outline-none focus:border-[#FF3B00] ${
                  isOled
                    ? 'bg-[#050505] border-[#262624] text-[#F4F3EF]'
                    : 'bg-[#EFECE4] border-[#121211] text-[#121211]'
                }`}
              />
              <button
                onClick={() =>
                  onUpdateDeck(deck.id, { ytBackingBeat: !deck.ytBackingBeat })
                }
                className={`px-2 py-1 text-[10px] font-mono border whitespace-nowrap shrink-0 ${
                  deck.ytBackingBeat
                    ? 'bg-[#FF3B00] border-[#FF3B00] text-[#F4F3EF] font-bold'
                    : isOled
                    ? 'border-[#262624] text-[#8A8984]'
                    : 'border-[#121211]/40 text-[#55534E]'
                }`}
                title="Layer internal beat-locked drum groove under YouTube player"
              >
                {deck.ytBackingBeat ? 'BEAT ON' : 'BEAT OFF'}
              </button>
              <button
                onClick={() => onCaptureDeckTab(deck.id)}
                className={`px-2 py-1 text-[10px] font-mono border whitespace-nowrap shrink-0 ${
                  isOled
                    ? 'border-[#262624] text-[#F4F3EF] hover:border-[#FF3B00]'
                    : 'border-[#121211] text-[#121211]'
                }`}
                title="Capture this tab's raw audio stream into Web Audio EQ & Spectrum"
              >
                CAP DSP
              </button>
            </div>

            {/* Real Programmatic YouTube IFrame Player Container */}
            <div className="w-full h-32 border border-[#262624] overflow-hidden bg-black relative">
              <div id={`yt-deck-player-${deck.id}`} className="w-full h-full" />
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            {/* 6-Pattern Quick Selector when in DJ LOOPS mode */}
            {deck.sourceType === 'synth' && (
              <div className="grid grid-cols-3 gap-1 text-[9px] font-mono">
                {(
                  [
                    { id: 'y2k-break', label: 'Y2K BREAK 124', bpm: 124 },
                    { id: 'sonidero-cumbia', label: 'CUMBIA 94', bpm: 94 },
                    { id: 'house-90s', label: '90s HOUSE 126', bpm: 126 },
                    { id: 'acid-line', label: '303 ACID 132', bpm: 132 },
                    { id: 'reggaeton-old', label: 'DEMBOW 96', bpm: 96 },
                    { id: 'jungle-amen', label: 'AMEN 160', bpm: 160 },
                  ] as { id: SynthPatternId; label: string; bpm: number }[]
                ).map((pat) => (
                  <button
                    key={pat.id}
                    onClick={() => {
                      onUpdateDeck(deck.id, {
                        pattern: pat.id,
                        bpm: pat.bpm,
                        trackTitle: pat.label,
                      });
                      dspEngine.triggerEncoderTick(820);
                    }}
                    className={`py-1 px-1.5 border text-left truncate transition-colors whitespace-nowrap shrink-0 ${
                      deck.pattern === pat.id
                        ? isOled
                          ? 'bg-[#F4F3EF] border-[#F4F3EF] text-[#080808] font-bold'
                          : 'bg-[#121211] border-[#121211] text-[#E6E2D8] font-bold'
                        : isOled
                        ? 'border-[#262624] text-[#8A8984] hover:text-[#F4F3EF]'
                        : 'border-[#121211]/30 text-[#55534E] hover:text-[#121211]'
                    }`}
                  >
                    {pat.label}
                  </button>
                ))}
              </div>
            )}

            {/* 1-Bit Pixel Vinyl Platter & Live Deck Beat-Waveform Canvas */}
            <div
              className={`relative w-full h-24 border overflow-hidden ${
                isOled ? 'bg-[#060606] border-[#262624]' : 'bg-[#E2DDD2] border-[#121211]'
              }`}
            >
              <canvas
                ref={platterRef}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  dspEngine.nudgeDeck(deck.id, 1);
                }}
                onPointerMove={(e) => {
                  if (e.buttons === 1) {
                    dspEngine.nudgeDeck(deck.id, e.movementX * 0.25);
                  }
                }}
                className="w-full h-full block cursor-ew-resize pixel-screen"
                title="Drag horizontally on platter to pitch-nudge / scratch"
              />
              <div className="absolute top-1 right-2 pointer-events-none text-[9px] font-mono text-[#8A8984]">
                JOG PLATTER & TRANSIENT STREAM
              </div>
            </div>

            {/* ANTI-DOUBLE-AUDIO routing control when in CHROME TAB mode */}
            {deck.sourceType === 'tab' && (
              <div
                className={`flex items-center justify-between gap-2 px-2 py-1 border text-[10px] font-mono ${
                  isOled ? 'bg-[#080808] border-[#262624]' : 'bg-[#DCD7CC] border-[#121211]/40'
                }`}
              >
                <span className={deck.localAudioSuppressed ? 'text-[#FF3B00]' : ''}>
                  {deck.muteTabMonitor
                    ? 'ANTI-ECHO: SPEAKER MUTED (FFT ACTIVE)'
                    : deck.localAudioSuppressed
                    ? 'SINGLE SIGNAL: SOURCE TAB SILENCED'
                    : 'TAB STREAM ROUTED TO MIXER'}
                </span>
                <button
                  onClick={() => {
                    onUpdateDeck(deck.id, { muteTabMonitor: !deck.muteTabMonitor });
                    dspEngine.triggerEncoderTick(900);
                  }}
                  className={`px-2 py-0.5 border font-bold transition-colors whitespace-nowrap shrink-0 ${
                    deck.muteTabMonitor
                      ? 'bg-[#FF3B00] border-[#FF3B00] text-[#F4F3EF]'
                      : isOled
                      ? 'border-[#3A3A36] text-[#F4F3EF] hover:border-[#FF3B00]'
                      : 'border-[#121211] text-[#121211]'
                  }`}
                  title="If your browser still plays the original tab out loud, click to mute duplicate output while keeping FFT Spectrum & BPM active"
                >
                  {deck.muteTabMonitor ? 'UNMUTE DSP OUT' : 'KILL DOUBLE AUDIO'}
                </button>
              </div>
            )}
          </div>
        )}

        {/* MAIN DJ TRANSPORT, NUDGE, TAP BPM & SYNC */}
        <div className="grid grid-cols-5 gap-1 text-[10px] font-mono">
          <button
            onClick={() => onToggleDeckPlay(deck.id)}
            className={`col-span-2 py-1.5 px-2 border font-bold transition-colors whitespace-nowrap shrink-0 ${
              deck.playing
                ? 'bg-[#FF3B00] border-[#FF3B00] text-[#F4F3EF]'
                : isOled
                ? 'bg-[#F4F3EF] border-[#F4F3EF] text-[#080808]'
                : 'bg-[#121211] border-[#121211] text-[#E6E2D8]'
            }`}
          >
            {deck.playing ? '■ PAUSE DECK' : '▶ PLAY DECK'}
          </button>

          <button
            onClick={() => handleHotCueClick(deck.id, 0)}
            className={`py-1.5 px-1.5 border transition-colors whitespace-nowrap shrink-0 ${
              isOled
                ? 'bg-[#080808] border-[#262624] text-[#F4F3EF] hover:border-[#FF3B00]'
                : 'bg-[#DCD7CC] border-[#121211] text-[#121211]'
            }`}
          >
            CUE
          </button>

          <button
            onClick={() => handleTapBpm(deck.id)}
            className={`py-1.5 px-1.5 border transition-colors whitespace-nowrap shrink-0 ${
              isOled
                ? 'bg-[#080808] border-[#262624] text-[#8A8984] hover:text-[#F4F3EF]'
                : 'bg-[#DCD7CC] border-[#121211]/50 text-[#121211]'
            }`}
          >
            TAP
          </button>

          <button
            onClick={() => onSyncDeck(deck.id)}
            className={`py-1.5 px-1.5 border font-bold transition-colors whitespace-nowrap shrink-0 ${
              Math.abs(parseFloat(effBpmA) - parseFloat(effBpmB)) < 0.25
                ? 'border-[#FF3B00] text-[#FF3B00]'
                : isOled
                ? 'border-[#262624] text-[#F4F3EF] hover:border-[#FF3B00]'
                : 'border-[#121211] text-[#121211]'
            }`}
          >
            SYNC
          </button>
        </div>

        {/* 4 HOT CUE PADS (C1-C4) + SET CUE BUTTON */}
        <div className="grid grid-cols-5 gap-1 text-[10px] font-mono">
          {deck.cues.map((cueSec, idx) => (
            <button
              key={idx}
              onClick={() => handleHotCueClick(deck.id, idx)}
              className={`py-1 px-1 border text-center transition-colors whitespace-nowrap shrink-0 ${
                cueRecordMode[deck.id]
                  ? 'border-[#FF3B00] text-[#FF3B00] animate-pulse'
                  : isOled
                  ? 'bg-[#080808] border-[#262624] text-[#F4F3EF] hover:border-[#FF3B00]'
                  : 'bg-[#EFECE4] border-[#121211]/50 text-[#121211] hover:border-[#FF3B00]'
              }`}
              title="Jump to Hot Cue timestamp"
            >
              C{idx + 1}·{formatSec(cueSec)}
            </button>
          ))}
          <button
            onClick={() => {
              setCueRecordMode((prev) => ({ ...prev, [deck.id]: !prev[deck.id] }));
              dspEngine.triggerEncoderTick(1050);
            }}
            className={`py-1 px-1 border text-center transition-colors whitespace-nowrap shrink-0 ${
              cueRecordMode[deck.id]
                ? 'bg-[#FF3B00] border-[#FF3B00] text-[#F4F3EF] font-bold'
                : isOled
                ? 'border-[#262624] text-[#8A8984]'
                : 'border-[#121211]/40 text-[#55534E]'
            }`}
            title="Arm to save current timestamp into next clicked Hot Cue pad"
          >
            SET CUE
          </button>
        </div>

        {/* PITCH FADER (±16%) & RESONANT DJ FILTER (LPF / HPF) */}
        <div className="grid grid-cols-2 gap-2.5 pt-0.5">
          <PixelStepBar
            label="TEMPO PITCH"
            valueText={`${deck.pitchPct >= 0 ? '+' : ''}${deck.pitchPct.toFixed(1)}%`}
            normValue={(deck.pitchPct + 16) / 32}
            defaultNorm={0.5}
            displayMode={displayMode}
            accentColor="orange"
            onChangeNorm={(t) => {
              const pitch = Math.round((-16 + t * 32) * 10) / 10;
              onUpdateDeck(deck.id, { pitchPct: Math.abs(pitch) < 0.4 ? 0 : pitch });
              dspEngine.triggerEncoderTick(600 + pitch * 15);
            }}
          />

          <PixelStepBar
            label="DJ FILTER"
            valueText={
              deck.filter < -4
                ? `LPF ${deck.filter}%`
                : deck.filter > 4
                ? `HPF +${deck.filter}%`
                : 'FLAT'
            }
            normValue={(deck.filter + 100) / 200}
            defaultNorm={0.5}
            displayMode={displayMode}
            accentColor="mono"
            onChangeNorm={(t) => {
              const flt = Math.round(-100 + t * 200);
              onUpdateDeck(deck.id, { filter: Math.abs(flt) <= 5 ? 0 : flt });
              dspEngine.triggerEncoderTick(500 + Math.abs(flt) * 8);
            }}
          />
        </div>

        {/* 3-BAND ISOLATOR KILL SWITCHES & AUTO BEAT-LOOP ROLL */}
        <div className="flex items-center justify-between gap-1.5 pt-0.5 text-[10px] font-mono">
          <div className="flex items-center gap-1">
            <span className={isOled ? 'text-[#8A8984]' : 'text-[#55534E]'}>EQ KILL:</span>
            {(
              [
                { key: 'lowKill', label: 'LOW' },
                { key: 'midKill', label: 'MID' },
                { key: 'highKill', label: 'HI' },
              ] as const
            ).map((k) => {
              const killed = deck[k.key];
              return (
                <button
                  key={k.key}
                  onClick={() => {
                    onUpdateDeck(deck.id, { [k.key]: !killed });
                    dspEngine.triggerEncoderTick(killed ? 980 : 320);
                  }}
                  className={`px-2 py-0.5 border transition-colors whitespace-nowrap shrink-0 ${
                    killed
                      ? 'bg-[#FF3B00] border-[#FF3B00] text-[#F4F3EF] font-bold'
                      : isOled
                      ? 'border-[#262624] text-[#8A8984] hover:text-[#F4F3EF]'
                      : 'border-[#121211]/40 text-[#55534E]'
                  }`}
                >
                  {k.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1">
            <button
              onClick={() => {
                let startSec = deck.loopStartSec;
                const player = ytPlayersRef.current[deck.id];
                if (
                  !deck.loopActive &&
                  deck.sourceType === 'youtube' &&
                  player &&
                  ytReadyRef.current[deck.id]
                ) {
                  try {
                    startSec = player.getCurrentTime();
                  } catch {}
                }
                onUpdateDeck(deck.id, {
                  loopActive: !deck.loopActive,
                  loopStartSec: startSec,
                });
                dspEngine.triggerEncoderTick(1100);
              }}
              className={`px-2 py-0.5 border transition-colors whitespace-nowrap shrink-0 ${
                deck.loopActive
                  ? 'bg-[#FF3B00] border-[#FF3B00] text-[#F4F3EF] font-bold'
                  : isOled
                  ? 'border-[#262624] text-[#8A8984]'
                  : 'border-[#121211]/40 text-[#55534E]'
              }`}
            >
              LOOP {deck.loopLengthBeats}B
            </button>
            {[1, 2, 4, 8].map((b) => (
              <button
                key={b}
                onClick={() => {
                  let startSec = deck.loopStartSec;
                  const player = ytPlayersRef.current[deck.id];
                  if (
                    deck.sourceType === 'youtube' &&
                    player &&
                    ytReadyRef.current[deck.id]
                  ) {
                    try {
                      startSec = player.getCurrentTime();
                    } catch {}
                  }
                  onUpdateDeck(deck.id, {
                    loopLengthBeats: b,
                    loopActive: true,
                    loopStartSec: startSec,
                  });
                  dspEngine.triggerEncoderTick(1200);
                }}
                className={`px-1.5 py-0.5 border whitespace-nowrap shrink-0 ${
                  deck.loopActive && deck.loopLengthBeats === b
                    ? isOled
                      ? 'border-[#F4F3EF] text-[#F4F3EF] font-bold'
                      : 'border-[#121211] text-[#121211] font-bold'
                    : isOled
                    ? 'border-[#262624] text-[#6E6D68]'
                    : 'border-[#121211]/30 text-[#66635B]'
                }`}
              >
                {b}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  };

  return (
    <section className="space-y-4">
      {/* SECTION HEADER & Y2K DUB FX PADS */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <h1 className="font-display text-sm font-bold uppercase tracking-wider">
            01. Chrome Dual-Tab DJ Workstation
          </h1>
          <span className={`text-[11px] font-mono ${isOled ? 'text-[#8A8984]' : 'text-[#55534E]'}`}>
            Δ {bpmDelta} BPM · {parseFloat(bpmDelta) < 0.3 ? 'BEAT LOCKED' : 'PITCH DRIFT'}
          </span>
        </div>

        {/* Y2K SOUNDSYSTEM DUB FX PADS */}
        <div className="flex items-center gap-1.5 text-[10px] font-mono">
          <span className={isOled ? 'text-[#8A8984]' : 'text-[#55534E]'}>DUB FX BOX:</span>
          {(
            [
              { id: 'siren', label: 'DUB SIREN' },
              { id: 'laser', label: 'LASER ZAP' },
              { id: 'airhorn', label: 'AIRHORN' },
              { id: 'spinback', label: 'REWIND' },
            ] as const
          ).map((fx) => (
            <button
              key={fx.id}
              onPointerDown={() => dspEngine.triggerSoundFX(fx.id)}
              className={`px-2.5 py-1 border transition-colors active:bg-[#FF3B00] active:border-[#FF3B00] active:text-[#F4F3EF] whitespace-nowrap shrink-0 ${
                isOled
                  ? 'bg-[#080808] border-[#262624] text-[#F4F3EF] hover:border-[#FF3B00]'
                  : 'bg-[#E6E2D8] border-[#121211]/50 text-[#121211] hover:border-[#FF3B00]'
              }`}
            >
              {fx.label}
            </button>
          ))}
        </div>
      </div>

      {/* OVERLAPPING DUAL-DECK REAL SPECTRUM & BEAT-PHASE ALIGNMENT SCOPE */}
      <div
        className={`relative w-full h-28 overflow-hidden border ${
          isOled ? 'bg-[#070707] border-[#2B2B28]' : 'bg-[#E6E2D8] border-[#121211]'
        }`}
      >
        <canvas ref={dualScopeRef} className="w-full h-full block pixel-screen" />
        <div
          className={`absolute top-1.5 left-3 right-3 flex items-center justify-between pointer-events-none text-[10px] font-mono tabular-nums ${
            isOled ? 'text-[#8A8984]' : 'text-[#55534E]'
          }`}
        >
          <span className={isOled ? 'text-[#F4F3EF]' : 'text-[#121211]'}>
            ■ TAB A [{deckA.sourceType.toUpperCase()}]: {effBpmA} BPM
          </span>
          <span>BEAT-PHASE LOCK & OVERLAPPING DUAL FFT SPECTRUM</span>
          <span className="text-[#FF3B00]">
            ■ TAB B [{deckB.sourceType.toUpperCase()}]: {effBpmB} BPM
          </span>
        </div>
      </div>

      {/* DUAL TAB DECKS + CENTER 2-CHANNEL BATTLE MIXER */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-stretch">
        {/* DECK A (5 COLS) */}
        <div className="lg:col-span-5">{renderDeckStrip(deckA, fileRefA, platterRefA)}</div>

        {/* CENTER 2-TAB BATTLE MIXER & AUTO-TRANSITION (2 COLS) */}
        <div
          className={`lg:col-span-2 border p-3 flex flex-col justify-between space-y-3 ${
            isOled ? 'bg-[#0B0B0A] border-[#262624]' : 'bg-[#E6E2D8] border-[#121211]'
          }`}
        >
          <div className="flex items-center justify-between text-[10px] font-mono">
            <span className={isOled ? 'text-[#8A8984]' : 'text-[#55534E]'}>2-TAB MIXER</span>
            <button
              onClick={() => {
                const next = crossfaderCurve === 'Blend' ? 'Cut' : 'Blend';
                onChangeCrossfader(crossfader, next);
                dspEngine.triggerEncoderTick(1100);
              }}
              className={`px-1.5 py-0.5 border whitespace-nowrap shrink-0 ${
                crossfaderCurve === 'Cut'
                  ? 'border-[#FF3B00] text-[#FF3B00]'
                  : isOled
                  ? 'border-[#262624] text-[#8A8984]'
                  : 'border-[#121211]/40 text-[#55534E]'
              }`}
              title="Toggle Smooth Constant-Power Blend vs Battle Sharp Cut"
            >
              {crossfaderCurve.toUpperCase()}
            </button>
          </div>

          {/* CHANNEL VOLUMES & 3-BAND ISOLATOR TRIM */}
          <div className="space-y-2.5">
            <PixelStepBar
              label="CH A VOL"
              valueText={`${deckA.volume}%`}
              normValue={deckA.volume / 100}
              defaultNorm={0.92}
              displayMode={displayMode}
              accentColor="mono"
              onChangeNorm={(t) => onUpdateDeck('A', { volume: Math.round(t * 100) })}
            />
            <PixelStepBar
              label="CH B VOL"
              valueText={`${deckB.volume}%`}
              normValue={deckB.volume / 100}
              defaultNorm={0.92}
              displayMode={displayMode}
              accentColor="orange"
              onChangeNorm={(t) => onUpdateDeck('B', { volume: Math.round(t * 100) })}
            />
            <PixelStepBar
              label="BASS A / B"
              valueText={`${deckA.lowGain >= 0 ? '+' : ''}${deckA.lowGain}/${
                deckB.lowGain >= 0 ? '+' : ''
              }${deckB.lowGain}dB`}
              normValue={(deckB.lowGain + 12) / 18}
              defaultNorm={12 / 18}
              displayMode={displayMode}
              accentColor="mono"
              onChangeNorm={(t) => {
                const dbB = Math.round(-12 + t * 18);
                const dbA = Math.round(-12 + (1 - t) * 18);
                onUpdateDeck('A', { lowGain: Math.min(4, dbA), lowKill: false });
                onUpdateDeck('B', { lowGain: Math.min(4, dbB), lowKill: false });
              }}
            />
          </div>

          {/* CROSSFADER A <-> B + AUTO TRANSITION */}
          <div className="space-y-1.5">
            <PixelStepBar
              label="XFADER A/B"
              valueText={
                Math.abs(crossfader) < 0.08
                  ? 'CENTER'
                  : crossfader < 0
                  ? `A ${Math.round(Math.abs(crossfader) * 100)}%`
                  : `B ${Math.round(crossfader * 100)}%`
              }
              normValue={(crossfader + 1) / 2}
              defaultNorm={0.5}
              displayMode={displayMode}
              accentColor="orange"
              onChangeNorm={(t) => {
                setAutoFadeTarget(null);
                const xf = Math.round((-1 + t * 2) * 100) / 100;
                onChangeCrossfader(Math.abs(xf) < 0.06 ? 0 : xf);
              }}
            />

            <div className="grid grid-cols-3 gap-1 text-[9px] font-mono">
              <button
                onClick={() => {
                  setAutoFadeTarget(null);
                  onChangeCrossfader(-1);
                  dspEngine.triggerEncoderTick(700);
                }}
                className={`py-1 border whitespace-nowrap shrink-0 ${
                  crossfader <= -0.95
                    ? 'bg-[#FF3B00] border-[#FF3B00] text-[#F4F3EF] font-bold'
                    : isOled
                    ? 'border-[#262624] text-[#8A8984]'
                    : 'border-[#121211]/40 text-[#55534E]'
                }`}
              >
                CUT A
              </button>
              <button
                onClick={() => {
                  setAutoFadeTarget(null);
                  onChangeCrossfader(0);
                  dspEngine.triggerEncoderTick(1000);
                }}
                className={`py-1 border whitespace-nowrap shrink-0 ${
                  Math.abs(crossfader) < 0.08
                    ? isOled
                      ? 'border-[#F4F3EF] text-[#F4F3EF] font-bold'
                      : 'border-[#121211] text-[#121211] font-bold'
                    : isOled
                    ? 'border-[#262624] text-[#8A8984]'
                    : 'border-[#121211]/40 text-[#55534E]'
                }`}
              >
                50/50
              </button>
              <button
                onClick={() => {
                  setAutoFadeTarget(null);
                  onChangeCrossfader(1);
                  dspEngine.triggerEncoderTick(1300);
                }}
                className={`py-1 border whitespace-nowrap shrink-0 ${
                  crossfader >= 0.95
                    ? 'bg-[#FF3B00] border-[#FF3B00] text-[#F4F3EF] font-bold'
                    : isOled
                    ? 'border-[#262624] text-[#8A8984]'
                    : 'border-[#121211]/40 text-[#55534E]'
                }`}
              >
                CUT B
              </button>
            </div>

            <button
              onClick={() => {
                const nextTarget: DeckId = crossfader <= 0 ? 'B' : 'A';
                setAutoFadeTarget(nextTarget);
                dspEngine.triggerEncoderTick(1250);
              }}
              className={`w-full py-1.5 border text-[9px] font-mono font-bold transition-colors whitespace-nowrap shrink-0 ${
                autoFadeTarget
                  ? 'bg-[#FF3B00] border-[#FF3B00] text-[#F4F3EF]'
                  : isOled
                  ? 'bg-[#080808] border-[#262624] text-[#F4F3EF] hover:border-[#FF3B00]'
                  : 'bg-[#DCD7CC] border-[#121211] text-[#121211]'
              }`}
            >
              {autoFadeTarget
                ? `FADING → TAB ${autoFadeTarget}...`
                : `AUTO XFADE → TAB ${crossfader <= 0 ? 'B' : 'A'}`}
            </button>
          </div>
        </div>

        {/* DECK B (5 COLS) */}
        <div className="lg:col-span-5">{renderDeckStrip(deckB, fileRefB, platterRefB)}</div>
      </div>

      {/* 1PX STRUCTURAL RULE */}
      <div className={`border-t ${isOled ? 'border-[#262624]' : 'border-[#121211]'}`} />

      {/* MODULE 02: TRACK CRATE & CHROME EXPLORER TAB ROUTING DOCK */}
      <div id="track-crate" className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1">
        {/* LEFT 8 COLS: DJ TRACK CRATE (LOAD TO TAB A OR TAB B) */}
        <div className="lg:col-span-8 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-bold uppercase tracking-wider">
              02. DJ Tab Track Crate (YouTube & Y2K Breakbeats)
            </h2>
            <form onSubmit={handleAddCustomYouTubeToCrate} className="flex items-center gap-1.5">
              <input
                type="text"
                value={newYtTitle}
                onChange={(e) => setNewYtTitle(e.target.value)}
                placeholder="Track title..."
                className={`w-28 px-2 py-1 text-[10px] font-mono border focus:outline-none focus:border-[#FF3B00] ${
                  isOled
                    ? 'bg-[#060606] border-[#262624] text-[#F4F3EF]'
                    : 'bg-[#EFECE4] border-[#121211] text-[#121211]'
                }`}
              />
              <input
                type="text"
                value={newYtUrl}
                onChange={(e) => setNewYtUrl(e.target.value)}
                placeholder="Paste YouTube URL..."
                className={`w-36 sm:w-44 px-2 py-1 text-[10px] font-mono border focus:outline-none focus:border-[#FF3B00] ${
                  isOled
                    ? 'bg-[#060606] border-[#262624] text-[#F4F3EF]'
                    : 'bg-[#EFECE4] border-[#121211] text-[#121211]'
                }`}
              />
              <input
                type="number"
                value={newYtBpm}
                onChange={(e) => setNewYtBpm(e.target.value)}
                placeholder="BPM"
                className={`w-14 px-1.5 py-1 text-[10px] font-mono border focus:outline-none focus:border-[#FF3B00] ${
                  isOled
                    ? 'bg-[#060606] border-[#262624] text-[#F4F3EF]'
                    : 'bg-[#EFECE4] border-[#121211] text-[#121211]'
                }`}
              />
              <button
                type="submit"
                className="px-2.5 py-1 text-[10px] font-mono font-bold bg-[#FF3B00] text-[#F4F3EF] whitespace-nowrap shrink-0"
              >
                + CRATE
              </button>
            </form>
          </div>

          <div
            className={`border divide-y max-h-48 overflow-y-auto text-xs font-mono ${
              isOled
                ? 'bg-[#080808] border-[#262624] divide-[#1E1E1C]'
                : 'bg-[#E6E2D8] border-[#121211] divide-[#121211]/20'
            }`}
          >
            {crate.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-[#FF3B00]/10 transition-colors"
              >
                <div className="min-w-0 flex items-center gap-2.5">
                  <span
                    className={`text-[10px] uppercase ${
                      item.sourceType === 'youtube'
                        ? 'text-[#FF3B00] font-bold'
                        : isOled
                        ? 'text-[#8A8984]'
                        : 'text-[#55534E]'
                    }`}
                  >
                    {item.sourceType === 'youtube' ? 'YT' : 'LOOP'}
                  </span>
                  <span className="font-semibold truncate">{item.title}</span>
                  <span className={`text-[10px] hidden sm:inline ${isOled ? 'text-[#6E6D68]' : 'text-[#66635B]'}`}>
                    · {item.artist}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0 tabular-nums">
                  <span className={`text-[11px] ${isOled ? 'text-[#8A8984]' : 'text-[#55534E]'}`}>
                    {item.bpm} BPM
                  </span>
                  <button
                    onClick={() => handleLoadCrateTrack('A', item)}
                    className={`px-2 py-0.5 text-[10px] border transition-colors whitespace-nowrap shrink-0 ${
                      isOled
                        ? 'border-[#262624] text-[#F4F3EF] hover:border-[#F4F3EF]'
                        : 'border-[#121211] text-[#121211]'
                    }`}
                  >
                    → TAB A
                  </button>
                  <button
                    onClick={() => handleLoadCrateTrack('B', item)}
                    className="px-2 py-0.5 text-[10px] border border-[#FF3B00] text-[#FF3B00] hover:bg-[#FF3B00] hover:text-[#F4F3EF] transition-colors whitespace-nowrap shrink-0"
                  >
                    → TAB B
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* RIGHT 4 COLS: CHROME EXPLORER BENEFITS & LIMITATIONS GUIDE */}
        <div
          className={`lg:col-span-4 border p-3.5 flex flex-col justify-between space-y-2.5 text-xs font-mono ${
            isOled ? 'bg-[#080808] border-[#262624]' : 'bg-[#E6E2D8] border-[#121211]'
          }`}
        >
          <div className="space-y-1.5">
            <div className="font-display text-xs font-bold uppercase tracking-wider text-[#FF3B00]">
              Single-Signal Chrome Tab Routing
            </div>
            <p className={`text-[11px] leading-relaxed ${isOled ? 'text-[#8A8984]' : 'text-[#55534E]'}`}>
              1. <strong className={isOled ? 'text-[#F4F3EF]' : 'text-[#121211]'}>AUTO TAB SILENCING</strong>:
              Capturing a Chrome tab enables <code className="text-[#FF3B00]">suppressLocalAudioPlayback</code>, silencing the original tab so you only hear the DJ Tab mixer output.
            </p>
            <p className={`text-[11px] leading-relaxed ${isOled ? 'text-[#8A8984]' : 'text-[#55534E]'}`}>
              2. <strong className={isOled ? 'text-[#F4F3EF]' : 'text-[#121211]'}>KILL DOUBLE AUDIO</strong>:
              If your browser still plays the source tab out loud, click <strong className={isOled ? 'text-[#F4F3EF]' : 'text-[#121211]'}>KILL DOUBLE AUDIO</strong> on the deck to keep live FFT & BPM active with zero echo.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-1.5 pt-1 text-[10px]">
            <button
              onClick={() => onCaptureDeckTab('A')}
              className={`py-1.5 px-2 border text-center font-bold transition-colors whitespace-nowrap shrink-0 ${
                deckA.tabStreamActive
                  ? 'bg-[#FF3B00] border-[#FF3B00] text-[#F4F3EF]'
                  : isOled
                  ? 'border-[#262624] text-[#F4F3EF] hover:border-[#FF3B00]'
                  : 'border-[#121211] text-[#121211]'
              }`}
            >
              CAPTURE → TAB A
            </button>
            <button
              onClick={() => onCaptureDeckTab('B')}
              className={`py-1.5 px-2 border text-center font-bold transition-colors whitespace-nowrap shrink-0 ${
                deckB.tabStreamActive
                  ? 'bg-[#FF3B00] border-[#FF3B00] text-[#F4F3EF]'
                  : isOled
                  ? 'border-[#262624] text-[#F4F3EF] hover:border-[#FF3B00]'
                  : 'border-[#121211] text-[#121211]'
              }`}
            >
              CAPTURE → TAB B
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
