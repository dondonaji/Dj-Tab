import React, { useEffect, useRef, useState } from 'react';
import { dspEngine, EQBand, STANDARD_FREQUENCIES } from '../audio/dspEngine';

interface FrequencyScopeProps {
  bands: EQBand[];
  eqEnabled: boolean;
  subPunchDb: number;
  displayMode: 'oled' | 'eink';
  onUpdateBandGain: (index: number, newGain: number) => void;
  selectedBandIndex: number;
  onSelectBand: (index: number) => void;
}

export const FrequencyScope: React.FC<FrequencyScopeProps> = ({
  bands,
  eqEnabled,
  subPunchDb,
  displayMode,
  onUpdateBandGain,
  selectedBandIndex,
  onSelectBand,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingBandRef = useRef<number | null>(null);

  // Spring-interpolated gains & Qs for 60fps technical curve morphing
  const smoothGainsRef = useRef<number[]>(bands.map((b) => b.gain));
  const smoothQsRef = useRef<number[]>(bands.map((b) => b.q));
  const smoothSubRef = useRef<number>(subPunchDb);

  // 180-point logarithmic FFT Peak-Hold & Smoothed Spectrum buffers
  const smoothPostSpecRef = useRef<Float32Array>(new Float32Array(180));
  const smoothPreSpecRef = useRef<Float32Array>(new Float32Array(180));
  const peakHoldSpecRef = useRef<Float32Array>(new Float32Array(180));

  const [probe, setProbe] = useState<{ x: number; y: number; freq: number; db: number } | null>(
    null
  );

  const PAD_X = 34;
  const PAD_Y = 22;

  const freqToX = (freq: number, width: number) => {
    const minLog = Math.log10(20);
    const maxLog = Math.log10(20000);
    const t = (Math.log10(Math.max(20, Math.min(20000, freq))) - minLog) / (maxLog - minLog);
    return PAD_X + t * (width - PAD_X * 2);
  };

  const xToFreq = (x: number, width: number) => {
    const minLog = Math.log10(20);
    const maxLog = Math.log10(20000);
    const t = Math.max(0, Math.min(1, (x - PAD_X) / (width - PAD_X * 2)));
    return Math.pow(10, minLog + t * (maxLog - minLog));
  };

  const dbToY = (db: number, height: number) => {
    const clamped = Math.max(-14, Math.min(14, db));
    const t = (14 - clamped) / 28;
    return PAD_Y + t * (height - PAD_Y * 2);
  };

  const yToDb = (y: number, height: number) => {
    const t = Math.max(0, Math.min(1, (y - PAD_Y) / (height - PAD_Y * 2)));
    const raw = 14 - t * 28;
    return Math.round(Math.max(-12, Math.min(12, raw)) * 10) / 10;
  };

  // Exact parametric band contribution at frequency f
  const evalBandDb = (
    freq: number,
    centerFreq: number,
    gain: number,
    q: number,
    type: BiquadFilterType
  ) => {
    if (Math.abs(gain) < 0.01) return 0;
    if (type === 'lowshelf') {
      const w = 1 / (1 + Math.exp((freq - centerFreq * 1.45) / (centerFreq * 0.42)));
      return gain * w;
    }
    if (type === 'highshelf') {
      const w = 1 / (1 + Math.exp(-(freq - centerFreq * 0.72) / (centerFreq * 0.26)));
      return gain * w;
    }
    const octDist = Math.log2(freq / centerFreq);
    const bw = 0.78 / Math.max(0.4, q * 0.65);
    return gain * Math.exp(-(octDist * octDist) / (2 * bw * bw));
  };

  useEffect(() => {
    let animId = 0;

    const render = () => {
      const canvas = canvasRef.current;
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

      const isOled = displayMode === 'oled';
      const bg = isOled ? '#080808' : '#E6E2D8';
      const fg = isOled ? '#F4F3EF' : '#121211';
      const gridLine = isOled ? '#191917' : '#D0CBBF';
      const zeroLine = isOled ? '#333330' : '#9E998E';
      const mutedText = isOled ? '#6E6D68' : '#66635B';
      const accent = '#FF3B00';

      // 1. Interpolate filter parameters smoothly
      for (let i = 0; i < bands.length; i++) {
        const targetG = eqEnabled ? bands[i].gain : 0;
        smoothGainsRef.current[i] += (targetG - smoothGainsRef.current[i]) * 0.25;
        smoothQsRef.current[i] += (bands[i].q - smoothQsRef.current[i]) * 0.25;
      }
      smoothSubRef.current += (subPunchDb - smoothSubRef.current) * 0.2;

      // Clear technical screen
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      // 2. Logarithmic Decade & dB Reticle Grid
      ctx.lineWidth = 1;
      const dbTicks = [12, 6, 0, -6, -12];
      ctx.font = '9px "JetBrains Mono", monospace';
      for (const db of dbTicks) {
        const y = Math.round(dbToY(db, H)) + 0.5;
        ctx.strokeStyle = db === 0 ? zeroLine : gridLine;
        ctx.beginPath();
        ctx.moveTo(PAD_X, y);
        ctx.lineTo(W - PAD_X, y);
        ctx.stroke();

        ctx.fillStyle = mutedText;
        const lbl = db > 0 ? `+${db}` : `${db}`;
        ctx.fillText(lbl, 6, y + 3);
      }

      for (const f of STANDARD_FREQUENCIES) {
        const x = Math.round(freqToX(f, W)) + 0.5;
        ctx.strokeStyle = gridLine;
        ctx.beginPath();
        ctx.moveTo(x, PAD_Y);
        ctx.lineTo(x, H - PAD_Y);
        ctx.stroke();

        // Top & bottom 3px calibration ticks
        ctx.strokeStyle = zeroLine;
        ctx.beginPath();
        ctx.moveTo(x, PAD_Y);
        ctx.lineTo(x, PAD_Y + 4);
        ctx.moveTo(x, H - PAD_Y - 4);
        ctx.lineTo(x, H - PAD_Y);
        ctx.stroke();

        ctx.fillStyle = mutedText;
        const lbl = f >= 1000 ? `${f / 1000}k` : `${f}`;
        ctx.fillText(lbl, x - lbl.length * 2.8, H - 7);
      }

      // 3. Real-Time Pre/Post FFT Spectrum & Ballistic Peak-Hold Contour (180 Log Points)
      const { freqData, preFreqData } = dspEngine.getTelemetry();
      const numPts = 180;
      const binCount = freqData.length || 1024;
      const sampleRate = 48000;

      for (let i = 0; i < numPts; i++) {
        const t = i / (numPts - 1);
        const px = PAD_X + t * (W - PAD_X * 2);
        const freq = xToFreq(px, W);
        const exactBin = (freq / (sampleRate / 2)) * binCount;
        const b0 = Math.max(1, Math.min(binCount - 1, Math.floor(exactBin)));
        const b1 = Math.min(binCount - 1, b0 + 1);
        const frac = exactBin - b0;

        const postVal = ((freqData[b0] || 0) * (1 - frac) + (freqData[b1] || 0) * frac) / 255;
        const preVal = ((preFreqData[b0] || 0) * (1 - frac) + (preFreqData[b1] || 0) * frac) / 255;

        smoothPostSpecRef.current[i] += (postVal - smoothPostSpecRef.current[i]) * 0.32;
        smoothPreSpecRef.current[i] += (preVal - smoothPreSpecRef.current[i]) * 0.32;

        if (smoothPostSpecRef.current[i] > peakHoldSpecRef.current[i]) {
          peakHoldSpecRef.current[i] = smoothPostSpecRef.current[i];
        } else {
          peakHoldSpecRef.current[i] = Math.max(0, peakHoldSpecRef.current[i] - 0.0035);
        }
      }

      const floorY = H - PAD_Y;
      const specSpan = H - PAD_Y * 2;

      // Draw Fine 1px Technical Vector Comb under the Post-EQ Spectrum
      ctx.strokeStyle = isOled ? 'rgba(244, 243, 239, 0.14)' : 'rgba(18, 18, 17, 0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < numPts; i += 2) {
        const val = smoothPostSpecRef.current[i];
        if (val > 0.02) {
          const px = Math.round(PAD_X + (i / (numPts - 1)) * (W - PAD_X * 2)) + 0.5;
          const py = floorY - val * specSpan * 0.85;
          ctx.moveTo(px, floorY);
          ctx.lineTo(px, py);
        }
      }
      ctx.stroke();

      // Draw Pre-EQ Input Ghost Spectrum Trace
      ctx.strokeStyle = isOled ? 'rgba(244, 243, 239, 0.25)' : 'rgba(18, 18, 17, 0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < numPts; i++) {
        const px = PAD_X + (i / (numPts - 1)) * (W - PAD_X * 2);
        const py = floorY - smoothPreSpecRef.current[i] * specSpan * 0.85;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();

      // Draw Peak-Hold Ballistic Envelope Trace (Dotted Technical Contour)
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = isOled ? 'rgba(255, 59, 0, 0.48)' : 'rgba(255, 59, 0, 0.6)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < numPts; i++) {
        const px = PAD_X + (i / (numPts - 1)) * (W - PAD_X * 2);
        const py = floorY - peakHoldSpecRef.current[i] * specSpan * 0.85;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      // 4. Individual Parametric Filter Component Skirts (Technical Bell/Shelf Decomposition)
      const zeroY = dbToY(0, H);
      bands.forEach((b, idx) => {
        const g = smoothGainsRef.current[idx];
        if (Math.abs(g) < 0.15) return;
        const isSel = selectedBandIndex === idx;

        ctx.save();
        ctx.strokeStyle = isSel
          ? 'rgba(255, 59, 0, 0.65)'
          : isOled
          ? 'rgba(244, 243, 239, 0.18)'
          : 'rgba(18, 18, 17, 0.18)';
        ctx.lineWidth = isSel ? 1.2 : 1;
        ctx.setLineDash(isSel ? [] : [2, 2]);
        ctx.beginPath();
        for (let i = 0; i < numPts; i++) {
          const px = PAD_X + (i / (numPts - 1)) * (W - PAD_X * 2);
          const f = xToFreq(px, W);
          const bandDb = evalBandDb(f, b.freq, g, smoothQsRef.current[idx], b.type);
          const py = dbToY(bandDb, H);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();

        // Fill selected band's filter skirt with fine vertical differential lines to 0dB
        if (isSel) {
          ctx.strokeStyle = 'rgba(255, 59, 0, 0.22)';
          ctx.beginPath();
          for (let i = 0; i < numPts; i += 3) {
            const px = Math.round(PAD_X + (i / (numPts - 1)) * (W - PAD_X * 2)) + 0.5;
            const f = xToFreq(px, W);
            const bandDb = evalBandDb(f, b.freq, g, smoothQsRef.current[idx], b.type);
            if (Math.abs(bandDb) > 0.2) {
              ctx.moveTo(px, zeroY);
              ctx.lineTo(px, dbToY(bandDb, H));
            }
          }
          ctx.stroke();
        }
        ctx.restore();
      });

      // 5. Master Summed Composite Transfer Curve
      ctx.beginPath();
      for (let i = 0; i < numPts; i++) {
        const px = PAD_X + (i / (numPts - 1)) * (W - PAD_X * 2);
        const f = xToFreq(px, W);
        let sumDb = 0;
        for (let b = 0; b < bands.length; b++) {
          sumDb += evalBandDb(
            f,
            bands[b].freq,
            smoothGainsRef.current[b],
            smoothQsRef.current[b],
            bands[b].type
          );
        }
        if (smoothSubRef.current > 0.1) {
          sumDb += evalBandDb(f, 55, smoothSubRef.current * 0.45, 1.2, 'peaking');
        }
        const py = dbToY(sumDb, H);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = eqEnabled ? fg : mutedText;
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // 6. Technical Node Reticles & Selected Band Precision Callout
      bands.forEach((b, idx) => {
        const x = Math.round(freqToX(b.freq, W));
        const y = Math.round(dbToY(smoothGainsRef.current[idx], H));
        const isSel = selectedBandIndex === idx;

        if (isSel) {
          // Full-height crosshair guide on active band
          ctx.strokeStyle = 'rgba(255, 59, 0, 0.35)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x + 0.5, PAD_Y);
          ctx.lineTo(x + 0.5, H - PAD_Y);
          ctx.stroke();

          // Outer reticle brackets
          ctx.strokeStyle = accent;
          ctx.strokeRect(x - 6.5, y - 6.5, 13, 13);
        }

        // Crisp node core
        ctx.fillStyle = bg;
        ctx.fillRect(x - 3, y - 3, 6, 6);
        ctx.fillStyle = !eqEnabled ? mutedText : isSel ? accent : fg;
        ctx.fillRect(x - 2, y - 2, 4, 4);
      });

      // Live Cursor Crosshair & Coordinate Readout
      if (probe) {
        ctx.strokeStyle = isOled ? 'rgba(244, 243, 239, 0.15)' : 'rgba(18, 18, 17, 0.15)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(probe.x, PAD_Y);
        ctx.lineTo(probe.x, H - PAD_Y);
        ctx.moveTo(PAD_X, probe.y);
        ctx.lineTo(W - PAD_X, probe.y);
        ctx.stroke();
      }

      ctx.restore();
      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animId);
  }, [bands, eqEnabled, subPunchDb, displayMode, selectedBandIndex, probe]);

  const findNearestBand = (x: number, width: number) => {
    let best = 0;
    let minD = Infinity;
    bands.forEach((b, i) => {
      const bx = freqToX(b.freq, width);
      const d = Math.abs(x - bx);
      if (d < minD) {
        minD = d;
        best = i;
      }
    });
    return best;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const idx = findNearestBand(x, rect.width);
    draggingBandRef.current = idx;
    onSelectBand(idx);
    if (eqEnabled) {
      const db = yToDb(y, rect.height);
      onUpdateBandGain(idx, db);
      dspEngine.triggerEncoderTick(bands[idx].freq);
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    setProbe({
      x,
      y,
      freq: xToFreq(x, rect.width),
      db: yToDb(y, rect.height),
    });

    if (draggingBandRef.current !== null && eqEnabled) {
      const idx = draggingBandRef.current;
      const db = yToDb(y, rect.height);
      if (bands[idx].gain !== db) {
        onUpdateBandGain(idx, db);
        dspEngine.triggerEncoderTick(bands[idx].freq);
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (draggingBandRef.current !== null) {
      draggingBandRef.current = null;
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const isOled = displayMode === 'oled';
  const selectedBand = bands[selectedBandIndex] || bands[0];

  return (
    <div className="space-y-2">
      {/* HIGH-PRECISION TECHNICAL SPECTRUM & TRANSFER CURVE DISPLAY */}
      <div
        className={`relative w-full h-60 overflow-hidden border ${
          isOled ? 'bg-[#080808] border-[#2B2B28]' : 'bg-[#E6E2D8] border-[#121211]'
        }`}
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={() => setProbe(null)}
          className="w-full h-full cursor-crosshair block"
        />

        {/* Technical Telemetry HUD Header inside Scope */}
        <div
          className={`absolute top-1.5 left-9 right-9 flex items-center justify-between pointer-events-none text-[10px] font-mono tabular-nums ${
            isOled ? 'text-[#8A8984]' : 'text-[#55534E]'
          }`}
        >
          <span>
            NODE [{String(selectedBandIndex + 1).padStart(2, '0')}] · {selectedBand.freq} HZ ·{' '}
            {selectedBand.type.toUpperCase()} · Q {selectedBand.q.toFixed(2)}
          </span>
          {probe ? (
            <span className="text-[#FF3B00]">
              CURSOR{' '}
              {probe.freq >= 1000
                ? `${(probe.freq / 1000).toFixed(2)}kHz`
                : `${Math.round(probe.freq)}Hz`}{' '}
              / {probe.db > 0 ? `+${probe.db.toFixed(1)}` : probe.db.toFixed(1)}dB
            </span>
          ) : (
            <span className={isOled ? 'text-[#F4F3EF]' : 'text-[#121211]'}>
              GAIN {selectedBand.gain > 0 ? `+${selectedBand.gain.toFixed(1)}` : selectedBand.gain.toFixed(1)} dB
            </span>
          )}
        </div>
      </div>

      {/* 10 PRECISION TECHNICAL MICRO-FADER STRIPS (WITH CALIBRATION RETICLES) */}
      <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5">
        {bands.map((band, idx) => {
          const isSelected = selectedBandIndex === idx;
          // Normalized position 0 (top = +12dB) to 1 (bottom = -12dB)
          const cursorTopPct = ((12 - band.gain) / 24) * 100;
          const zeroPct = 50;
          const fillTop = Math.min(zeroPct, cursorTopPct);
          const fillHeight = Math.abs(cursorTopPct - zeroPct);

          const handleStripPointer = (clientY: number, el: HTMLDivElement) => {
            const rect = el.getBoundingClientRect();
            const t = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
            const db = Math.round((12 - t * 24) * 10) / 10;
            onSelectBand(idx);
            if (band.gain !== db) {
              onUpdateBandGain(idx, db);
              dspEngine.triggerEncoderTick(band.freq);
            }
          };

          return (
            <div
              key={band.id}
              onClick={() => onSelectBand(idx)}
              onDoubleClick={() => {
                onUpdateBandGain(idx, 0);
                dspEngine.triggerEncoderTick(band.freq);
              }}
              onWheel={(e) => {
                e.preventDefault();
                const delta = e.deltaY < 0 ? 0.2 : -0.2;
                onSelectBand(idx);
                onUpdateBandGain(idx, band.gain + delta);
                dspEngine.triggerEncoderTick(band.freq);
              }}
              className={`p-2 border transition-colors flex flex-col items-center select-none ${
                isOled
                  ? isSelected
                    ? 'bg-[#0E0E0D] border-[#FF3B00]'
                    : 'bg-[#080808] border-[#262624] hover:border-[#3A3A36]'
                  : isSelected
                  ? 'bg-[#DCD7CC] border-[#FF3B00]'
                  : 'bg-[#E6E2D8] border-[#121211]/30 hover:border-[#121211]'
              }`}
            >
              {/* Frequency Header */}
              <span
                className={`text-[10px] font-mono tabular-nums ${
                  isSelected
                    ? 'text-[#FF3B00] font-bold'
                    : isOled
                    ? 'text-[#8A8984]'
                    : 'text-[#55534E]'
                }`}
              >
                {band.label}
              </span>

              {/* Precision Reticle Fader Track */}
              <div
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  handleStripPointer(e.clientY, e.currentTarget);
                }}
                onPointerMove={(e) => {
                  if (e.buttons === 1) {
                    handleStripPointer(e.clientY, e.currentTarget);
                  }
                }}
                className="relative w-full h-20 my-1.5 cursor-ns-resize flex justify-center"
                title="Drag for 0.1dB precision, scroll wheel to step, double-click to zero"
              >
                {/* Center 1px Rail */}
                <div
                  className={`w-[1px] h-full ${
                    isOled ? 'bg-[#262624]' : 'bg-[#B8B3A8]'
                  }`}
                />

                {/* Calibration Tick Marks (+12, +6, 0, -6, -12) */}
                {[0, 25, 50, 75, 100].map((pct) => (
                  <div
                    key={pct}
                    className={`absolute left-1/2 -translate-x-1/2 h-[1px] ${
                      pct === 50
                        ? isOled
                          ? 'w-5 bg-[#454540]'
                          : 'w-5 bg-[#7A766D]'
                        : isOled
                        ? 'w-2.5 bg-[#262624]'
                        : 'w-2.5 bg-[#B8B3A8]'
                    }`}
                    style={{ top: `${pct}%` }}
                  />
                ))}

                {/* Differential Stem from 0dB to Cursor */}
                <div
                  className="absolute left-1/2 -translate-x-1/2 w-[3px] bg-[#FF3B00]"
                  style={{
                    top: `${fillTop}%`,
                    height: `${Math.max(1, fillHeight)}%`,
                  }}
                />

                {/* Precision Fader Cap */}
                <div
                  className={`absolute left-1 right-1 h-[5px] -translate-y-1/2 border ${
                    isSelected
                      ? 'bg-[#FF3B00] border-[#FF3B00]'
                      : isOled
                      ? 'bg-[#F4F3EF] border-[#080808]'
                      : 'bg-[#121211] border-[#E6E2D8]'
                  }`}
                  style={{ top: `${cursorTopPct}%` }}
                />
              </div>

              {/* Exact 0.1 dB Tabular Readout */}
              <span
                className={`text-[10px] font-mono tabular-nums font-semibold ${
                  band.gain > 0
                    ? 'text-[#FF3B00]'
                    : band.gain < 0
                    ? isOled
                      ? 'text-[#F4F3EF]'
                      : 'text-[#121211]'
                    : isOled
                    ? 'text-[#575652]'
                    : 'text-[#7A7770]'
                }`}
              >
                {band.gain > 0 ? `+${band.gain.toFixed(1)}` : band.gain.toFixed(1)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
