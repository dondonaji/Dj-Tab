import React, { useEffect, useRef, useState } from 'react';
import { Camera, Clock, Gamepad2, Waves } from 'lucide-react';
import { dspEngine } from '../audio/dspEngine';

type GlyphMode = 'sound' | 'clock' | 'camera' | 'game';

interface GlyphMatrixModuleProps {
  displayMode: 'oled' | 'eink';
  isPlaying: boolean;
  activePreset: string;
  onApplyPreset: (preset: 'flat' | 'sonidero' | 'warm' | 'sub') => void;
}

// 3x5 Pixel Bitmap Font for 0-9 and ':'
const PIXEL_DIGITS: Record<string, number[][]> = {
  '0': [
    [1, 1, 1],
    [1, 0, 1],
    [1, 0, 1],
    [1, 0, 1],
    [1, 1, 1],
  ],
  '1': [
    [0, 1, 0],
    [1, 1, 0],
    [0, 1, 0],
    [0, 1, 0],
    [1, 1, 1],
  ],
  '2': [
    [1, 1, 1],
    [0, 0, 1],
    [1, 1, 1],
    [1, 0, 0],
    [1, 1, 1],
  ],
  '3': [
    [1, 1, 1],
    [0, 0, 1],
    [1, 1, 1],
    [0, 0, 1],
    [1, 1, 1],
  ],
  '4': [
    [1, 0, 1],
    [1, 0, 1],
    [1, 1, 1],
    [0, 0, 1],
    [0, 0, 1],
  ],
  '5': [
    [1, 1, 1],
    [1, 0, 0],
    [1, 1, 1],
    [0, 0, 1],
    [1, 1, 1],
  ],
  '6': [
    [1, 1, 1],
    [1, 0, 0],
    [1, 1, 1],
    [1, 0, 1],
    [1, 1, 1],
  ],
  '7': [
    [1, 1, 1],
    [0, 0, 1],
    [0, 0, 1],
    [0, 1, 0],
    [0, 1, 0],
  ],
  '8': [
    [1, 1, 1],
    [1, 0, 1],
    [1, 1, 1],
    [1, 0, 1],
    [1, 1, 1],
  ],
  '9': [
    [1, 1, 1],
    [1, 0, 1],
    [1, 1, 1],
    [0, 0, 1],
    [1, 1, 1],
  ],
  ':': [
    [0],
    [1],
    [0],
    [1],
    [0],
  ],
};

export const GlyphMatrixModule: React.FC<GlyphMatrixModuleProps> = ({
  displayMode,
  isPlaying,
  activePreset,
  onApplyPreset,
}) => {
  const [glyphMode, setGlyphMode] = useState<GlyphMode>('sound');
  const [camError, setCamError] = useState<boolean>(false);
  const [score, setScore] = useState<number>(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const offscreenCamRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Mini-game Pong/Bounce state on 28x12 coarse grid
  const gameRef = useRef({
    ballX: 14,
    ballY: 6,
    vx: 0.42,
    vy: 0.32,
    paddleX: 11,
    bricks: Array.from({ length: 28 }, (_, i) => (i >= 4 && i <= 23 ? 1 : 0)),
  });

  const [meters, setMeters] = useState({ rmsDb: -60, peakDb: -60, grDb: 0 });

  // Manage real camera lifecycle when 'camera' mode is selected
  useEffect(() => {
    if (glyphMode === 'camera') {
      setCamError(false);
      navigator.mediaDevices
        .getUserMedia({ video: { width: 56, height: 24, facingMode: 'user' }, audio: false })
        .then((stream) => {
          streamRef.current = stream;
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            videoRef.current.play().catch(() => {});
          }
        })
        .catch(() => {
          setCamError(true);
        });
    } else {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    }
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [glyphMode]);

  useEffect(() => {
    let animId = 0;
    const COLS = 28;
    const ROWS = 12;

    if (!offscreenCamRef.current) {
      const c = document.createElement('canvas');
      c.width = COLS;
      c.height = ROWS;
      offscreenCamRef.current = c;
    }

    let tickCounter = 0;

    const render = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const t = dspEngine.getTelemetry();
      tickCounter++;
      if (tickCounter % 3 === 0) {
        setMeters({
          rmsDb: isPlaying ? t.rmsDb : -60,
          peakDb: isPlaying ? t.peakDb : -60,
          grDb: isPlaying ? t.gainReductionDb : 0,
        });
      }

      const isOled = displayMode === 'oled';
      const bg = isOled ? '#060606' : '#E2DDD2';
      const unlit = isOled ? '#1A1A18' : '#C8C3B7';
      const litPrimary = isOled ? '#F4F3EF' : '#121211';
      const litAccent = '#FF3B00';

      // Coarse Big-Pixel Grid Buffer (0 = unlit, 1 = primary lit, 2 = accent orange lit)
      const grid: number[][] = Array.from({ length: ROWS }, () => new Array(COLS).fill(0));

      if (glyphMode === 'sound') {
        // Big-Pixel Audio Visualizer & Dancing Glyph Matrix
        for (let c = 0; c < COLS; c++) {
          const bandIdx = Math.min(9, Math.floor((c / COLS) * 10));
          const energy = isPlaying ? t.bandEnergies[bandIdx] || 0 : 0;
          const idleWave =
            Math.sin(performance.now() * 0.004 + c * 0.45) * 0.5 + 0.5;
          const level = isPlaying
            ? Math.round(energy * (ROWS - 1))
            : Math.round(idleWave * 3 + 1);

          for (let r = 0; r < level; r++) {
            const rowFromBottom = ROWS - 1 - r;
            if (rowFromBottom >= 0 && rowFromBottom < ROWS) {
              grid[rowFromBottom][c] = r >= ROWS - 3 ? 2 : 1;
            }
          }
        }
      } else if (glyphMode === 'clock') {
        // Real-Time Big-Pixel Clock (HH:MM) + Seconds Bar + Audio Beat Pulse
        const now = new Date();
        const hh = String(now.getHours()).padStart(2, '0');
        const mm = String(now.getMinutes()).padStart(2, '0');
        const ss = now.getSeconds();
        const blink = now.getMilliseconds() < 500;
        const str = `${hh}:${mm}`;

        let cursorX = 5;
        const startY = 2;
        for (const ch of str) {
          const bmp = PIXEL_DIGITS[ch];
          if (!bmp) continue;
          const charW = bmp[0].length;
          for (let r = 0; r < bmp.length; r++) {
            for (let c = 0; c < charW; c++) {
              if (bmp[r][c]) {
                if (ch === ':' && !blink) continue;
                grid[startY + r][cursorX + c] = ch === ':' ? 2 : 1;
              }
            }
          }
          cursorX += charW + 1;
        }

        // Bottom row: seconds progress bar & audio energy corners
        const secCols = Math.floor((ss / 59) * (COLS - 4));
        for (let c = 2; c < 2 + secCols; c++) {
          grid[ROWS - 2][c] = c === 2 + secCols - 1 ? 2 : 1;
        }
        if (isPlaying && t.bandEnergies[1] > 0.45) {
          grid[1][1] = 2;
          grid[1][COLS - 2] = 2;
        }
      } else if (glyphMode === 'camera') {
        // Real 1-Bit / 2-Bit Big-Pixel Live Camera Matrix
        const vid = videoRef.current;
        const off = offscreenCamRef.current;
        if (vid && off && vid.readyState >= 2 && !camError) {
          const octx = off.getContext('2d', { willReadFrequently: true });
          if (octx) {
            octx.save();
            // Mirror horizontally like a front-facing Glyph mirror
            octx.translate(COLS, 0);
            octx.scale(-1, 1);
            octx.drawImage(vid, 0, 0, COLS, ROWS);
            octx.restore();
            const img = octx.getImageData(0, 0, COLS, ROWS).data;
            // Audio sub-bass modulates the luminance threshold slightly
            const bassMod = isPlaying ? (t.bandEnergies[1] || 0) * 35 : 0;
            for (let r = 0; r < ROWS; r++) {
              for (let c = 0; c < COLS; c++) {
                const idx = (r * COLS + c) * 4;
                const lum = 0.299 * img[idx] + 0.587 * img[idx + 1] + 0.114 * img[idx + 2];
                if (lum > 165 - bassMod) {
                  grid[r][c] = 2;
                } else if (lum > 95 - bassMod * 0.5) {
                  grid[r][c] = 1;
                }
              }
            }
          }
        } else {
          // Camera standby / animated lens reticle
          const cx = Math.floor(COLS / 2);
          const cy = Math.floor(ROWS / 2);
          const rPulse = 2 + Math.round((Math.sin(performance.now() * 0.006) + 1) * 1.2);
          for (let r = 0; r < ROWS; r++) {
            for (let c = 0; c < COLS; c++) {
              const d = Math.hypot(c - cx, r - cy);
              if (Math.abs(d - rPulse) < 0.8) grid[r][c] = 2;
            }
          }
          grid[cy][cx] = 1;
        }
      } else if (glyphMode === 'game') {
        // Playable Audio-Reactive Breakout / Pong on the 28x12 Big-Pixel Matrix
        const g = gameRef.current;
        const speedBoost = 1 + (isPlaying ? (t.bandEnergies[1] || 0) * 0.85 : 0);
        g.ballX += g.vx * speedBoost;
        g.ballY += g.vy * speedBoost;

        if (g.ballX <= 1 || g.ballX >= COLS - 2) {
          g.vx *= -1;
          g.ballX = Math.max(1, Math.min(COLS - 2, g.ballX));
        }
        if (g.ballY <= 1) {
          g.vy = Math.abs(g.vy);
        }

        // Check brick collision at row 1 & 2
        const bx = Math.round(g.ballX);
        const by = Math.round(g.ballY);
        if (by <= 2 && g.bricks[bx] === 1) {
          g.bricks[bx] = 0;
          g.vy = Math.abs(g.vy);
          setScore((s) => s + 10);
          dspEngine.triggerEncoderTick(1600);
          if (g.bricks.every((b) => b === 0)) {
            g.bricks = Array.from({ length: COLS }, (_, i) => (i >= 4 && i <= 23 ? 1 : 0));
          }
        }

        // Check paddle collision at bottom row (ROWS - 2)
        if (g.ballY >= ROWS - 2.3) {
          if (g.ballX >= g.paddleX - 1 && g.ballX <= g.paddleX + 6) {
            g.vy = -Math.abs(g.vy);
            const hitOffset = (g.ballX - (g.paddleX + 2.5)) * 0.15;
            g.vx = Math.max(-0.55, Math.min(0.55, g.vx + hitOffset));
            dspEngine.triggerEncoderTick(920);
          } else if (g.ballY >= ROWS - 1) {
            g.ballX = 14;
            g.ballY = 5;
            g.vy = 0.32;
          }
        }

        // Draw Bricks
        for (let c = 0; c < COLS; c++) {
          if (g.bricks[c]) {
            grid[1][c] = 1;
          }
        }
        // Draw Paddle (width 6)
        for (let p = 0; p < 6; p++) {
          const px = Math.max(0, Math.min(COLS - 1, Math.round(g.paddleX) + p));
          grid[ROWS - 1][px] = 1;
        }
        // Draw Ball
        const rx = Math.max(0, Math.min(COLS - 1, Math.round(g.ballX)));
        const ry = Math.max(0, Math.min(ROWS - 1, Math.round(g.ballY)));
        grid[ry][rx] = 2;
      }

      // Render Big Pixels (Each pixel is a 6x6 block with a 2px gap!)
      const W = canvas.width;
      const H = canvas.height;
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      const cellW = Math.floor(W / COLS);
      const cellH = Math.floor(H / ROWS);
      const dotW = Math.max(2, cellW - 2);
      const dotH = Math.max(2, cellH - 2);

      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const state = grid[r][c];
          ctx.fillStyle = state === 2 ? litAccent : state === 1 ? litPrimary : unlit;
          ctx.fillRect(c * cellW + 1, r * cellH + 1, dotW, dotH);
        }
      }

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animId);
  }, [glyphMode, displayMode, isPlaying, camError]);

  const isOled = displayMode === 'oled';
  const outPct = Math.max(0, Math.min(100, ((meters.rmsDb + 60) / 60) * 100));
  const grPct = Math.max(0, Math.min(100, (Math.abs(meters.grDb) / 20) * 100));

  return (
    <div
      className={`grid grid-cols-1 lg:grid-cols-12 gap-4 items-center pb-5 border-b ${
        isOled ? 'border-[#262624]' : 'border-[#121211]'
      }`}
    >
      {/* Hidden video element for live 1-bit camera sampling */}
      <video ref={videoRef} playsInline muted className="hidden" />

      {/* LEFT: PHYSICAL BIG-PIXEL MULTIPURPOSE GLYPH MATRIX SCREEN (28x12 BIG PIXELS) */}
      <div className="lg:col-span-5 flex items-center gap-3">
        <div
          className={`relative border p-1.5 shrink-0 ${
            isOled ? 'bg-[#060606] border-[#32322E]' : 'bg-[#E2DDD2] border-[#121211]'
          }`}
        >
          <canvas
            ref={canvasRef}
            width={224}
            height={96}
            onClick={() => {
              if (glyphMode !== 'game') {
                const order: GlyphMode[] = ['sound', 'clock', 'camera', 'game'];
                const next = order[(order.indexOf(glyphMode) + 1) % order.length];
                setGlyphMode(next);
                dspEngine.triggerEncoderTick(1150);
              }
            }}
            onPointerDown={(e) => {
              if (glyphMode === 'game') {
                e.currentTarget.setPointerCapture(e.pointerId);
                const rect = e.currentTarget.getBoundingClientRect();
                const normX = (e.clientX - rect.left) / rect.width;
                gameRef.current.paddleX = Math.max(0, Math.min(22, normX * 28 - 3));
              }
            }}
            onPointerMove={(e) => {
              if (glyphMode === 'game') {
                const rect = e.currentTarget.getBoundingClientRect();
                const normX = (e.clientX - rect.left) / rect.width;
                gameRef.current.paddleX = Math.max(0, Math.min(22, normX * 28 - 3));
              }
            }}
            className="w-[224px] h-[96px] block pixel-screen cursor-pointer touch-none"
            title={
              glyphMode === 'game'
                ? 'Move or drag cursor to control paddle'
                : 'Click screen to cycle Glyph Matrix mode'
            }
          />
          <div className="mt-1 flex items-center justify-between text-[9px] font-mono uppercase tracking-wider text-[#8A8984]">
            <span>GLYPH 28×12 · {glyphMode}</span>
            {glyphMode === 'game' && <span className="text-[#FF3B00]">PTS {score}</span>}
            {glyphMode === 'camera' && (
              <span className="text-[#FF3B00]">{camError ? 'NO CAM' : '1-BIT LIVE'}</span>
            )}
            {(glyphMode === 'sound' || glyphMode === 'clock') && (
              <span>PK {meters.peakDb <= -59 ? '-∞' : `${meters.peakDb.toFixed(0)}dB`}</span>
            )}
          </div>
        </div>

        {/* Multipurpose Mode Selector Buttons (Sound / Clock / Camera / Mini-Game) */}
        <div className="flex flex-col gap-1.5 text-[10px] font-mono">
          {[
            { id: 'sound', label: 'SOUND', icon: Waves },
            { id: 'clock', label: 'CLOCK', icon: Clock },
            { id: 'camera', label: 'CAM 1B', icon: Camera },
            { id: 'game', label: 'PONG', icon: Gamepad2 },
          ].map((item) => {
            const Icon = item.icon;
            const active = glyphMode === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setGlyphMode(item.id as GlyphMode);
                  dspEngine.triggerEncoderTick(1100);
                }}
                className={`flex items-center gap-1.5 px-2.5 py-1 border transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#FF3B00] border-[#FF3B00] text-[#F4F3EF] font-bold'
                    : isOled
                    ? 'bg-[#080808] border-[#262624] text-[#8A8984] hover:text-[#F4F3EF]'
                    : 'bg-[#E6E2D8] border-[#121211]/40 text-[#55534E] hover:text-[#121211]'
                }`}
              >
                <Icon className="w-3 h-3 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* CENTER: REAL-TIME MASTER OUTPUT & GAIN REDUCTION BALLISTICS */}
      <div className="lg:col-span-4 space-y-2.5 px-1 font-mono tabular-nums text-xs">
        <div className="space-y-1">
          <div className="flex justify-between text-[11px]">
            <span className={isOled ? 'text-[#8A8984]' : 'text-[#55534E]'}>MASTER OUT</span>
            <span className="font-semibold">
              {meters.rmsDb <= -59 ? '-∞ dB' : `${meters.rmsDb.toFixed(1)} dB`}
            </span>
          </div>
          <div
            className={`w-full h-2.5 border p-[1px] ${
              isOled ? 'bg-[#080808] border-[#262624]' : 'bg-[#E6E2D8] border-[#121211]/40'
            }`}
          >
            <div
              className={`h-full transition-all duration-75 ${
                isOled ? 'bg-[#F4F3EF]' : 'bg-[#121211]'
              }`}
              style={{ width: `${outPct}%` }}
            />
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex justify-between text-[11px]">
            <span className={isOled ? 'text-[#8A8984]' : 'text-[#55534E]'}>ATTENUATION (GR)</span>
            <span className="text-[#FF3B00] font-semibold">{meters.grDb.toFixed(1)} dB</span>
          </div>
          <div
            className={`w-full h-2.5 border p-[1px] ${
              isOled ? 'bg-[#080808] border-[#262624]' : 'bg-[#E6E2D8] border-[#121211]/40'
            }`}
          >
            <div
              className="h-full bg-[#FF3B00] transition-all duration-75"
              style={{ width: `${grPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* RIGHT: SONIC SNAPSHOT PRESETS (AFFECTING EQ + DRIVE + COMPRESSOR) */}
      <div className="lg:col-span-3 space-y-1.5">
        <div
          className={`text-[10px] font-mono uppercase ${
            isOled ? 'text-[#8A8984]' : 'text-[#55534E]'
          }`}
        >
          DEVICE SNAPSHOTS
        </div>
        <div className="grid grid-cols-2 gap-1.5 text-[11px] font-mono">
          {[
            { id: 'sonidero', label: 'SONIDERO' },
            { id: 'warm', label: 'WARM TUBE' },
            { id: 'sub', label: 'SUB WEIGHT' },
            { id: 'flat', label: 'FLAT ZERO' },
          ].map((p) => {
            const isSel = activePreset === p.id;
            return (
              <button
                key={p.id}
                onClick={() => onApplyPreset(p.id as 'flat' | 'sonidero' | 'warm' | 'sub')}
                className={`py-2 px-2 border text-center transition-colors whitespace-nowrap shrink-0 ${
                  isSel
                    ? 'bg-[#FF3B00] border-[#FF3B00] text-[#F4F3EF] font-bold'
                    : isOled
                    ? 'bg-[#080808] border-[#2B2B28] text-[#8A8984] hover:text-[#F4F3EF]'
                    : 'bg-[#E6E2D8] border-[#121211]/40 text-[#121211] hover:border-[#121211]'
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
