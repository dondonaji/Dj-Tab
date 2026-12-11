import React, { useEffect, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import {
  CompressorSettings,
  DeckId,
  DeckState,
  DEFAULT_EQ_BANDS,
  DriveSettings,
  dspEngine,
  EQBand,
} from './audio/dspEngine';
import { DualTabDJConsole } from './components/DualTabDJConsole';
import { GlyphMatrixModule } from './components/GlyphMatrixModule';

export default function App() {
  // Display Substrate Mode: 'oled' (1-Bit Black OLED) or 'eink' (Waveshare E-Paper)
  const [displayMode, setDisplayMode] = useState<'oled' | 'eink'>('oled');

  // Dual-Tab DJ Deck State
  const [deckA, setDeckA] = useState<DeckState>(() => dspEngine.getDeckState('A'));
  const [deckB, setDeckB] = useState<DeckState>(() => dspEngine.getDeckState('B'));
  const [crossfader, setCrossfader] = useState<number>(0);
  const [crossfaderCurve, setCrossfaderCurve] = useState<'Blend' | 'Cut'>('Blend');

  // Master Transport & Notice State
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [tabNotice, setTabNotice] = useState<string | null>(null);
  const [activePreset, setActivePreset] = useState<string>('sonidero');

  // Under-the-hood Master SoundSystem Bus (controlled via 1-click Master Profiles)
  const [bands, setBands] = useState<EQBand[]>(() =>
    DEFAULT_EQ_BANDS.map((b, i) => ({
      ...b,
      gain: [3.0, 3.5, 2.0, 0.0, -1.0, 0.0, 1.5, -2.0, 1.5, 2.5][i] || 0,
    }))
  );
  const [drive, setDrive] = useState<DriveSettings>({
    enabled: true,
    drive: 28,
    subPunchDb: 4.0,
    mix: 55,
    mode: 'tube',
  });
  const [comp, setComp] = useState<CompressorSettings>({
    enabled: true,
    threshold: -20,
    ratio: 4.0,
    attack: 0.012,
    release: 0.18,
    makeupGain: 3.0,
  });

  useEffect(() => {
    dspEngine.updateEQ(bands, true);
  }, [bands]);

  useEffect(() => {
    dspEngine.updateDrive(drive);
  }, [drive]);

  useEffect(() => {
    dspEngine.updateCompressor(comp);
  }, [comp]);

  const syncDecksFromEngine = () => {
    const a = dspEngine.getDeckState('A');
    const b = dspEngine.getDeckState('B');
    setDeckA(a);
    setDeckB(b);
    setIsPlaying(a.playing || b.playing);
  };

  const handleUpdateDeck = (id: DeckId, patch: Partial<DeckState>) => {
    dspEngine.updateDeckState(id, patch);
    syncDecksFromEngine();
  };

  const handleToggleDeckPlay = (id: DeckId) => {
    setTabNotice(null);
    const st = dspEngine.getDeckState(id);
    if (!st.playing && st.sourceType === 'tab' && !st.tabStreamActive) {
      handleCaptureDeckTab(id);
      return;
    }
    dspEngine.toggleDeckPlay(id);
    syncDecksFromEngine();
  };

  const handleCaptureDeckTab = async (id: DeckId) => {
    setTabNotice(
      `[TAB ${id}] Select a Chrome Tab (e.g. YouTube) and enable "Also share tab audio"...`
    );
    const status = await dspEngine.captureDeckTabAudio(id, () => {
      syncDecksFromEngine();
      setTabNotice(`[TAB ${id}] Browser tab audio stream ended`);
    });
    syncDecksFromEngine();
    if (status === 'ok') {
      const st = dspEngine.getDeckState(id);
      setTabNotice(
        st.localAudioSuppressed
          ? `SINGLE SIGNAL LOCKED ON DECK ${id}: Original Chrome tab silenced automatically`
          : `TAB STREAM ACTIVE ON DECK ${id}: Click "KILL DOUBLE AUDIO" on Deck ${id} if you hear the original tab`
      );
    } else if (status === 'no-audio') {
      setTabNotice(
        `[TAB ${id}] No audio track shared — check "Also share tab audio" in the Chrome prompt`
      );
    } else {
      setTabNotice(
        `[TAB ${id}] Tab capture canceled or requires opening Dj Tab in a standalone browser tab`
      );
    }
  };

  const handleLoadDeckFile = (id: DeckId, file: File) => {
    setTabNotice(`LOADED "${file.name.toUpperCase()}" INTO DECK ${id}`);
    dspEngine.loadDeckFile(id, file);
    syncDecksFromEngine();
  };

  const handleSyncDeck = (id: DeckId) => {
    dspEngine.syncDeckTempo(id);
    syncDecksFromEngine();
  };

  const handleChangeCrossfader = (val: number, curve: 'Blend' | 'Cut' = crossfaderCurve) => {
    setCrossfader(val);
    setCrossfaderCurve(curve);
    dspEngine.setCrossfader(val, curve);
  };

  const handleToggleMasterPlay = () => {
    setTabNotice(null);
    if (isPlaying) {
      dspEngine.stopPlayback(false);
    } else {
      dspEngine.startPlayback();
    }
    syncDecksFromEngine();
  };

  // Apply 1-Click Master SoundSystem Profile
  const handleApplyDevicePreset = (preset: 'flat' | 'sonidero' | 'warm' | 'sub') => {
    setActivePreset(preset);
    dspEngine.triggerEncoderTick(720);

    if (preset === 'flat') {
      setBands((prev) => prev.map((b) => ({ ...b, gain: 0 })));
      setDrive((prev) => ({ ...prev, enabled: false, drive: 0, subPunchDb: 0 }));
      setComp((prev) => ({ ...prev, enabled: false, threshold: -18, ratio: 2, makeupGain: 0 }));
    } else if (preset === 'sonidero') {
      const curve = [3.2, 3.8, 2.2, 0.0, -1.2, 0.0, 1.6, -2.2, 1.8, 2.6];
      setBands((prev) => prev.map((b, i) => ({ ...b, gain: curve[i] })));
      setDrive({ enabled: true, drive: 34, subPunchDb: 4.5, mix: 62, mode: 'tube' });
      setComp({
        enabled: true,
        threshold: -22,
        ratio: 4.5,
        attack: 0.012,
        release: 0.18,
        makeupGain: 3.5,
      });
    } else if (preset === 'warm') {
      const curve = [2.4, 2.6, 1.8, 0.8, 0.0, -0.5, -1.4, -2.6, -1.8, -2.4];
      setBands((prev) => prev.map((b, i) => ({ ...b, gain: curve[i] })));
      setDrive({ enabled: true, drive: 22, subPunchDb: 2.5, mix: 48, mode: 'tape' });
      setComp({
        enabled: true,
        threshold: -18,
        ratio: 2.5,
        attack: 0.02,
        release: 0.28,
        makeupGain: 2.0,
      });
    } else if (preset === 'sub') {
      const curve = [5.8, 5.2, 2.6, 0.4, -1.0, -0.4, 0.8, 1.2, 1.4, 1.0];
      setBands((prev) => prev.map((b, i) => ({ ...b, gain: curve[i] })));
      setDrive({ enabled: true, drive: 42, subPunchDb: 6.5, mix: 68, mode: 'clip' });
      setComp({
        enabled: true,
        threshold: -26,
        ratio: 8.0,
        attack: 0.008,
        release: 0.14,
        makeupGain: 4.5,
      });
    }
  };

  // Global DJ OS Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        (e.target instanceof HTMLElement && e.target.getAttribute('role') === 'slider')
      ) {
        return;
      }
      if (e.code === 'Digit1') handleApplyDevicePreset('sonidero');
      else if (e.code === 'Digit2') handleApplyDevicePreset('warm');
      else if (e.code === 'Digit3') handleApplyDevicePreset('sub');
      else if (e.code === 'Digit4') handleApplyDevicePreset('flat');
      else if (e.code === 'KeyA') handleChangeCrossfader(-1);
      else if (e.code === 'KeyS') handleChangeCrossfader(0);
      else if (e.code === 'KeyD') handleChangeCrossfader(1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [crossfaderCurve]);

  const isOled = displayMode === 'oled';

  return (
    <div
      className={`min-h-screen flex flex-col justify-between transition-colors duration-150 ${
        isOled ? 'glyph-substrate-dark text-[#F4F3EF]' : 'glyph-substrate-eink text-[#121211]'
      }`}
    >
      {/* STRICT 3-ZONE TOP BAR CONTRACT */}
      <header
        className={`flex items-center justify-between gap-4 px-6 py-3.5 border-b ${
          isOled ? 'bg-[#0A0A09] border-[#262624]' : 'bg-[#E6E2D8] border-[#121211]'
        }`}
      >
        {/* Zone 1: Single text element wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            dspEngine.triggerEncoderTick(1000);
          }}
          className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0"
        >
          Dj Tab
        </a>

        {/* Zone 2: Clean text DJ OS workspace & tab capture links */}
        <nav className="flex items-center gap-4 sm:gap-6 text-xs font-mono overflow-x-auto">
          <a
            href="#dual-decks"
            className={`transition-colors whitespace-nowrap shrink-0 hover:underline underline-offset-8 ${
              isOled ? 'text-[#F4F3EF]' : 'text-[#121211]'
            }`}
          >
            Decks & Mixer
          </a>
          <a
            href="#track-crate"
            className={`transition-colors whitespace-nowrap shrink-0 hover:underline underline-offset-8 ${
              isOled ? 'text-[#8A8984] hover:text-[#F4F3EF]' : 'text-[#55534E] hover:text-[#121211]'
            }`}
          >
            Track Crate
          </a>
          <button
            onClick={() => handleCaptureDeckTab('A')}
            className={`transition-colors whitespace-nowrap shrink-0 ${
              deckA.sourceType === 'tab' && deckA.tabStreamActive
                ? 'text-[#FF3B00] font-bold underline underline-offset-8'
                : isOled
                ? 'text-[#8A8984] hover:text-[#F4F3EF]'
                : 'text-[#55534E] hover:text-[#121211]'
            }`}
          >
            Capture Tab A
          </button>
          <button
            onClick={() => handleCaptureDeckTab('B')}
            className={`transition-colors whitespace-nowrap shrink-0 ${
              deckB.sourceType === 'tab' && deckB.tabStreamActive
                ? 'text-[#FF3B00] font-bold underline underline-offset-8'
                : isOled
                ? 'text-[#8A8984] hover:text-[#F4F3EF]'
                : 'text-[#55534E] hover:text-[#121211]'
            }`}
          >
            Capture Tab B
          </button>
        </nav>

        {/* Zone 3: 2 Primary Actions (Screen Substrate Toggle + Master Decks Start/Stop) */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            onClick={() => {
              setDisplayMode((prev) => (prev === 'oled' ? 'eink' : 'oled'));
              dspEngine.triggerEncoderTick(1400);
            }}
            className={`px-3 py-1.5 text-xs font-mono border transition-colors whitespace-nowrap shrink-0 ${
              isOled
                ? 'bg-[#121211] border-[#3A3A36] text-[#F4F3EF] hover:border-[#F4F3EF]'
                : 'bg-[#DCD7CC] border-[#121211] text-[#121211] font-semibold'
            }`}
          >
            {isOled ? '1-BIT OLED' : 'E-INK PAPER'}
          </button>

          <button
            onClick={handleToggleMasterPlay}
            className={`flex items-center gap-2 px-4 py-1.5 text-xs font-mono font-bold border transition-colors whitespace-nowrap shrink-0 ${
              isPlaying
                ? 'bg-[#FF3B00] border-[#FF3B00] text-[#F4F3EF]'
                : isOled
                ? 'bg-[#F4F3EF] border-[#F4F3EF] text-[#080808]'
                : 'bg-[#121211] border-[#121211] text-[#E6E2D8]'
            }`}
          >
            {isPlaying ? (
              <>
                <Pause className="w-3.5 h-3.5 fill-current shrink-0" />
                <span>STOP ALL</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                <span>SYNC & PLAY</span>
              </>
            )}
          </button>
        </div>
      </header>

      {/* Y2K HIGH-PIXEL-DENSITY CHROME DJ OS CHASSIS */}
      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-4">
        <div
          className={`w-full max-w-[1180px] border p-4 sm:p-6 space-y-5 ${
            isOled ? 'bg-[#111110] border-[#2E2E2B]' : 'bg-[#EFECE4] border-[#121211]'
          }`}
        >
          {/* Optional Chrome Tab Stream Status Notice */}
          {tabNotice && (
            <div className="px-3 py-1.5 border border-[#FF3B00] bg-[#FF3B00]/10 text-xs font-mono flex items-center justify-between gap-4">
              <span>{tabNotice}</span>
              <button
                onClick={() => setTabNotice(null)}
                className="underline text-[10px] whitespace-nowrap shrink-0"
              >
                DISMISS
              </button>
            </div>
          )}

          {/* TOP BAR: 28x12 GLYPH MATRIX + MASTER LEVEL METERS + 1-CLICK SOUND PROFILES */}
          <GlyphMatrixModule
            displayMode={displayMode}
            isPlaying={isPlaying}
            activePreset={activePreset}
            onApplyPreset={handleApplyDevicePreset}
          />

          {/* MAIN WORKSPACE: Y2K CHROME DUAL-TAB DJ CONSOLE & TRACK CRATE */}
          <div id="dual-decks">
            <DualTabDJConsole
              displayMode={displayMode}
              deckA={deckA}
              deckB={deckB}
              crossfader={crossfader}
              crossfaderCurve={crossfaderCurve}
              onUpdateDeck={handleUpdateDeck}
              onToggleDeckPlay={handleToggleDeckPlay}
              onCaptureDeckTab={handleCaptureDeckTab}
              onLoadDeckFile={handleLoadDeckFile}
              onSyncDeck={handleSyncDeck}
              onChangeCrossfader={handleChangeCrossfader}
            />
          </div>
        </div>
      </main>
    </div>
  );
}
