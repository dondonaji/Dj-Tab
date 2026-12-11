import React, { useEffect, useRef } from 'react';
import { CompressorSettings, DriveSettings, dspEngine } from '../audio/dspEngine';

interface PixelStepBarProps {
  label: string;
  valueText: string;
  normValue: number; // 0 to 1
  defaultNorm?: number;
  displayMode: 'oled' | 'eink';
  accentColor?: 'orange' | 'mono';
  onChangeNorm: (newNorm: number) => void;
}

export const PixelStepBar: React.FC<PixelStepBarProps> = ({
  label,
  valueText,
  normValue,
  defaultNorm = 0.5,
  displayMode,
  accentColor = 'orange',
  onChangeNorm,
}) => {
  const isOled = displayMode === 'oled';
  const totalCells = 16;
  const litCells = Math.round(Math.max(0, Math.min(1, normValue)) * totalCells);

  const handlePointer = (clientX: number, el: HTMLDivElement) => {
    const rect = el.getBoundingClientRect();
    const t = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onChangeNorm(t);
  };

  return (
    <div
      tabIndex={0}
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(normValue * 100)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
          e.preventDefault();
          onChangeNorm(Math.max(0, Math.min(1, normValue + 0.05)));
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
          e.preventDefault();
          onChangeNorm(Math.max(0, Math.min(1, normValue - 0.05)));
        }
      }}
      onDoubleClick={() => onChangeNorm(defaultNorm)}
      onWheel={(e) => {
        e.preventDefault();
        const step = e.deltaY < 0 ? 0.04 : -0.04;
        onChangeNorm(Math.max(0, Math.min(1, normValue + step)));
      }}
      className="space-y-1.5 select-none focus-visible:outline-none group"
      title="Drag horizontally, scroll wheel, arrow keys, or double-click to reset"
    >
      <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
        <span className={isOled ? 'text-[#8A8984]' : 'text-[#55534E]'}>{label}</span>
        <span className={isOled ? 'text-[#F4F3EF] font-semibold' : 'text-[#121211] font-semibold'}>
          {valueText}
        </span>
      </div>

      <div
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          handlePointer(e.clientX, e.currentTarget);
        }}
        onPointerMove={(e) => {
          if (e.buttons === 1) {
            handlePointer(e.clientX, e.currentTarget);
          }
        }}
        className={`grid grid-cols-[repeat(16,minmax(0,1fr))] gap-[2px] p-1 border cursor-ew-resize group-focus-visible:border-[#FF3B00] ${
          isOled ? 'bg-[#080808] border-[#262624]' : 'bg-[#E6E2D8] border-[#121211]/40'
        }`}
      >
        {Array.from({ length: totalCells }).map((_, idx) => {
          const active = idx < litCells;
          return (
            <div
              key={idx}
              className={`h-2.5 transition-colors ${
                active
                  ? accentColor === 'orange'
                    ? 'bg-[#FF3B00]'
                    : isOled
                    ? 'bg-[#F4F3EF]'
                    : 'bg-[#121211]'
                  : isOled
                  ? 'bg-[#1B1B19]'
                  : 'bg-[#CFCAC0]'
              }`}
            />
          );
        })}
      </div>
    </div>
  );
};

export const DriveWaveScope: React.FC<{
  drive: DriveSettings;
  isPlaying: boolean;
  displayMode: 'oled' | 'eink';
  onUpdateDrive: (patch: Partial<DriveSettings>) => void;
}> = ({ drive, isPlaying, displayMode, onUpdateDrive }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const phaseRef = useRef<number>(0);
  const smoothDriveRef = useRef<number>(drive.drive);
  const smoothSubRef = useRef<number>(drive.subPunchDb);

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
      const dimDot = isOled ? '#222220' : '#C5C0B4';
      const accent = '#FF3B00';

      const targetDrive = drive.enabled ? drive.drive : 0;
      const targetSub = drive.enabled ? drive.subPunchDb : 0;
      smoothDriveRef.current += (targetDrive - smoothDriveRef.current) * 0.2;
      smoothSubRef.current += (targetSub - smoothSubRef.current) * 0.2;

      const { timeData, rmsDb } = dspEngine.getTelemetry();
      const energy = isPlaying ? Math.max(0.18, (rmsDb + 60) / 52) : 0.32;
      phaseRef.current += 0.05 + energy * 0.05;

      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      // 1-Bit Dot-Matrix Substrate
      ctx.fillStyle = dimDot;
      for (let gx = 8; gx < W; gx += 8) {
        for (let gy = 8; gy < H; gy += 8) {
          ctx.fillRect(gx, gy, 1, 1);
        }
      }

      // Zero crossing & clipping threshold rails (1px dashed)
      ctx.fillStyle = dimDot;
      for (let x = 0; x < W; x += 4) {
        ctx.fillRect(x, Math.round(H / 2), 2, 1);
      }
      ctx.fillStyle = accent;
      for (let x = 0; x < W; x += 6) {
        ctx.fillRect(x, 20, 2, 1);
        ctx.fillRect(x, H - 20, 2, 1);
      }

      // Quantized 1-Bit Stepped Harmonic Waveform (Pixel block size = 3px)
      const stepPx = 3;
      const amt = smoothDriveRef.current / 100;
      let prevY = Math.round(H / 2);

      for (let px = 0; px < W; px += stepPx) {
        const t = px / W;
        const rawSample =
          isPlaying && timeData.length > 0
            ? timeData[Math.floor(t * (timeData.length - 1))] * 1.5
            : 0;
        const subWave =
          Math.sin(t * Math.PI * 2 + phaseRef.current * 0.5) * (smoothSubRef.current / 13);
        const xin =
          Math.sin(t * Math.PI * 4 + phaseRef.current) * 0.72 + subWave + rawSample * 0.55;

        let shaped = xin;
        if (amt > 0.005) {
          if (drive.mode === 'tube') {
            const k = 1 + amt * 10;
            const asym = xin + 0.14 * amt * (xin * xin);
            shaped = Math.tanh(k * asym) / Math.tanh(k);
          } else if (drive.mode === 'tape') {
            const k = 1 + amt * 7;
            shaped = (2 / Math.PI) * Math.atan(k * xin);
          } else {
            shaped = Math.max(-0.9, Math.min(0.9, xin * (1 + amt * 2.5)));
          }
        }

        const mixRatio = drive.enabled ? drive.mix / 100 : 0;
        const finalSample = xin * (1 - mixRatio) + shaped * mixRatio;
        const rawY = H / 2 - Math.max(-1.02, Math.min(1.02, finalSample)) * (H * 0.35);
        const qY = Math.round(rawY / stepPx) * stepPx;

        // Vertical harmonic stem when signal approaches saturation rails
        if (Math.abs(finalSample) > 0.72 && drive.enabled) {
          ctx.fillStyle = accent;
          const midY = Math.round(H / 2);
          const minS = Math.min(midY, qY);
          const maxS = Math.max(midY, qY);
          for (let sy = minS; sy <= maxS; sy += 6) {
            ctx.fillRect(px, sy, 2, 2);
          }
        }

        ctx.fillStyle = drive.enabled ? fg : dimDot;
        const top = Math.min(prevY, qY);
        const span = Math.max(stepPx, Math.abs(qY - prevY) + stepPx);
        ctx.fillRect(px, top, stepPx - 1, span);
        prevY = qY;
      }

      // XY Crosshair Guide & Cursor for Drive (X) and Sub Punch (Y)
      const cursorX = Math.round((drive.drive / 100) * (W - 24) + 12);
      const cursorY = Math.round((1 - drive.subPunchDb / 9) * (H - 40) + 20);

      // Subtle XY reticle hairlines
      ctx.fillStyle = 'rgba(255, 59, 0, 0.25)';
      ctx.fillRect(cursorX, 20, 1, H - 40);
      ctx.fillRect(12, cursorY, W - 24, 1);

      ctx.fillStyle = accent;
      ctx.fillRect(cursorX - 4, cursorY - 4, 9, 9);
      ctx.fillStyle = bg;
      ctx.fillRect(cursorX - 1, cursorY - 1, 3, 3);

      ctx.restore();
      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animId);
  }, [drive, isPlaying, displayMode]);

  const handleXYPointer = (clientX: number, clientY: number, el: HTMLCanvasElement) => {
    const rect = el.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
    const newDrive = Math.round(nx * 100);
    const newSub = Math.round(ny * 9 * 2) / 2;
    onUpdateDrive({ enabled: true, drive: newDrive, subPunchDb: newSub });
    dspEngine.triggerEncoderTick(200 + newDrive * 8);
  };

  const isOled = displayMode === 'oled';
  // Calculate estimated Total Harmonic Distortion (THD%) for technical readout
  const thdPct = drive.enabled
    ? ((drive.drive / 100) * (drive.mode === 'clip' ? 18.4 : drive.mode === 'tube' ? 9.2 : 6.4) * (drive.mix / 100)).toFixed(1)
    : '0.0';

  return (
    <div
      className={`relative w-full h-36 overflow-hidden border ${
        isOled ? 'bg-[#080808] border-[#2B2B28]' : 'bg-[#E6E2D8] border-[#121211]'
      }`}
    >
      <canvas
        ref={canvasRef}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          handleXYPointer(e.clientX, e.clientY, e.currentTarget);
        }}
        onPointerMove={(e) => {
          if (e.buttons === 1) {
            handleXYPointer(e.clientX, e.clientY, e.currentTarget);
          }
        }}
        className="w-full h-full block cursor-crosshair pixel-screen"
        title="Drag X: Drive % · Drag Y: 55Hz Sub Punch dB"
      />
      <div
        className={`absolute top-1.5 left-3 right-3 flex justify-between pointer-events-none text-[10px] font-mono tabular-nums ${
          isOled ? 'text-[#8A8984]' : 'text-[#55534E]'
        }`}
      >
        <span>XY SHAPER · X:DRIVE / Y:55HZ</span>
        <span className={isOled ? 'text-[#F4F3EF]' : 'text-[#121211]'}>
          THD {thdPct}% · {drive.mode === 'tube' ? 'H2 EVEN' : 'H3 ODD'}
        </span>
      </div>
      <div
        className={`absolute bottom-1.5 left-3 right-3 flex justify-between pointer-events-none text-[9px] font-mono tabular-nums ${
          isOled ? 'text-[#6E6D68]' : 'text-[#66635B]'
        }`}
      >
        <span>2X OVERSAMPLED</span>
        <span className="text-[#FF3B00]">
          DRIVE {drive.drive}% · +{drive.subPunchDb.toFixed(1)}dB
        </span>
      </div>
    </div>
  );
};

export const CompressorBallisticsScope: React.FC<{
  comp: CompressorSettings;
  isPlaying: boolean;
  displayMode: 'oled' | 'eink';
  onUpdateComp: (patch: Partial<CompressorSettings>) => void;
}> = ({ comp, isPlaying, displayMode, onUpdateComp }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const grHistoryRef = useRef<number[]>(new Array(44).fill(0));
  const smoothInputDbRef = useRef<number>(-45);

  useEffect(() => {
    let animId = 0;
    let frameCount = 0;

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
      const dimDot = isOled ? '#222220' : '#C5C0B4';
      const accent = '#FF3B00';

      const { rmsDb, gainReductionDb } = dspEngine.getTelemetry();
      const targetInDb = isPlaying ? Math.max(-54, rmsDb + 12) : -48;
      smoothInputDbRef.current += (targetInDb - smoothInputDbRef.current) * 0.22;

      frameCount++;
      if (frameCount % 2 === 0) {
        const currentGr = comp.enabled ? Math.abs(gainReductionDb) : 0;
        grHistoryRef.current.push(currentGr);
        if (grHistoryRef.current.length > 44) {
          grHistoryRef.current.shift();
        }
      }

      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      // 1-Bit Dot-Matrix Substrate
      ctx.fillStyle = dimDot;
      for (let gx = 8; gx < W; gx += 8) {
        for (let gy = 8; gy < H; gy += 8) {
          ctx.fillRect(gx, gy, 1, 1);
        }
      }

      // RIGHT REGION: 1-Bit Glyph Waterfall Gain Reduction Matrix
      const boxSize = H - 36;
      const bx = 14;
      const by = 18;
      const waterfallLeft = bx + boxSize + 14;
      const waterfallW = W - waterfallLeft - 12;
      const hist = grHistoryRef.current;
      const colStep = waterfallW / hist.length;

      // Horizontal dB reference lines across waterfall
      ctx.fillStyle = dimDot;
      for (let r = 0; r <= 3; r++) {
        const ry = Math.round(by + (r / 3) * boxSize);
        ctx.fillRect(waterfallLeft, ry, waterfallW, 1);
      }

      for (let i = 0; i < hist.length; i++) {
        const grVal = hist[i];
        const cellsDown = Math.min(14, Math.ceil((grVal / 18) * 14));
        const cx = Math.floor(waterfallLeft + i * colStep);
        for (let c = 0; c < cellsDown; c++) {
          const cy = by + c * 6;
          ctx.fillStyle = c === cellsDown - 1 ? accent : fg;
          ctx.fillRect(cx, cy, Math.max(2, Math.floor(colStep - 2)), 4);
        }
      }

      // LEFT REGION: 1px Stepped Compression Knee Box
      ctx.strokeStyle = isOled ? '#3A3A36' : '#8A867C';
      ctx.lineWidth = 1;
      ctx.strokeRect(bx + 0.5, by + 0.5, boxSize, boxSize);

      // 1:1 Unity Reference Diagonal (dotted)
      ctx.fillStyle = dimDot;
      for (let d = 0; d <= boxSize; d += 4) {
        ctx.fillRect(bx + d, by + boxSize - d, 1, 1);
      }

      // Stepped Knee Transfer Curve in 2px blocks
      const threshNorm = (comp.threshold + 48) / 48; // 0..1
      for (let px = 0; px <= boxSize; px += 2) {
        const inNorm = px / boxSize;
        let outNorm = inNorm;
        if (comp.enabled && inNorm > threshNorm) {
          outNorm = threshNorm + (inNorm - threshNorm) / comp.ratio;
        }
        const py = by + (1 - Math.min(1, outNorm)) * boxSize;
        ctx.fillStyle = comp.enabled ? fg : dimDot;
        ctx.fillRect(bx + px, Math.round(py) - 1, 2, 2);
      }

      // Threshold Handle Node & Crosshair
      const tx = Math.round(bx + threshNorm * boxSize);
      const ty = Math.round(by + (1 - threshNorm) * boxSize);
      ctx.fillStyle = 'rgba(255, 59, 0, 0.25)';
      ctx.fillRect(tx, by, 1, boxSize);
      ctx.fillStyle = accent;
      ctx.fillRect(tx - 3, ty - 3, 6, 6);

      // Live Bouncing Signal Pixel on Knee Curve
      const inNorm = Math.max(0.02, Math.min(0.98, (smoothInputDbRef.current + 48) / 48));
      let outNorm = inNorm;
      if (comp.enabled && inNorm > threshNorm) {
        outNorm = threshNorm + (inNorm - threshNorm) / comp.ratio;
      }
      const dotX = Math.round(bx + inNorm * boxSize);
      const dotY = Math.round(by + (1 - outNorm) * boxSize);
      ctx.fillStyle = fg;
      ctx.fillRect(dotX - 4, dotY - 4, 8, 8);
      ctx.fillStyle = accent;
      ctx.fillRect(dotX - 2, dotY - 2, 4, 4);

      ctx.restore();
      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animId);
  }, [comp, isPlaying, displayMode]);

  const handleKneeDrag = (clientX: number, clientY: number, el: HTMLCanvasElement) => {
    const rect = el.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
    const newThresh = Math.round(-48 + nx * 48);
    const newRatio = Math.round((1 + (1 - ny) * 15) * 2) / 2;
    onUpdateComp({ enabled: true, threshold: newThresh, ratio: newRatio });
    dspEngine.triggerEncoderTick(600 + newRatio * 60);
  };

  const isOled = displayMode === 'oled';

  return (
    <div
      className={`relative w-full h-36 overflow-hidden border ${
        isOled ? 'bg-[#080808] border-[#2B2B28]' : 'bg-[#E6E2D8] border-[#121211]'
      }`}
    >
      <canvas
        ref={canvasRef}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          handleKneeDrag(e.clientX, e.clientY, e.currentTarget);
        }}
        onPointerMove={(e) => {
          if (e.buttons === 1) {
            handleKneeDrag(e.clientX, e.clientY, e.currentTarget);
          }
        }}
        className="w-full h-full block cursor-crosshair pixel-screen"
        title="Drag X: Threshold dB · Drag Y: Compression Ratio"
      />
      <div
        className={`absolute top-1.5 left-3 right-3 flex justify-between pointer-events-none text-[10px] font-mono tabular-nums ${
          isOled ? 'text-[#8A8984]' : 'text-[#55534E]'
        }`}
      >
        <span>KNEE & GR WATERFALL</span>
        <span className={isOled ? 'text-[#F4F3EF]' : 'text-[#121211]'}>
          ATK {Math.round(comp.attack * 1000)}ms · REL {Math.round(comp.release * 1000)}ms
        </span>
      </div>
      <div
        className={`absolute bottom-1.5 left-3 right-3 flex justify-between pointer-events-none text-[9px] font-mono tabular-nums ${
          isOled ? 'text-[#6E6D68]' : 'text-[#66635B]'
        }`}
      >
        <span>HARD/SOFT KNEE 10dB</span>
        <span className="text-[#FF3B00]">
          {comp.threshold}dB · {comp.ratio.toFixed(1)}:1
        </span>
      </div>
    </div>
  );
};
