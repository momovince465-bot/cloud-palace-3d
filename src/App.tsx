import { useCallback, useEffect, useState } from 'react';
import { PaintingSceneCanvas } from './components/PaintingSceneCanvas';
import { SceneHud } from './components/SceneHud';
import type { SeasonId } from './scene/seasons';

export default function App() {
  const [activeSeason, setActiveSeason] = useState<SeasonId>('spring');
  const [targetSeason, setTargetSeason] = useState<SeasonId>('spring');
  const [seasonJumpNonce, setSeasonJumpNonce] = useState(0);
  const [cycleProgress, setCycleProgress] = useState(0);

  // Auto-cycle seasons & gentle orbit enabled by default for living showcase
  const [autoCycle, setAutoCycle] = useState(true);
  const [autoRotate, setAutoRotate] = useState(false);

  const [activePresetId, setActivePresetId] = useState('panorama');
  const [presetNonce, setPresetNonce] = useState(0);

  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [showReference, setShowReference] = useState(false);

  const handleSeasonChange = useCallback((season: SeasonId, progress: number) => {
    setActiveSeason(season);
    setCycleProgress(progress);
  }, []);

  const handleSelectSeason = useCallback((season: SeasonId) => {
    setTargetSeason(season);
    setSeasonJumpNonce((n) => n + 1);
  }, []);

  const handleSelectPreset = useCallback((presetId: string) => {
    setActivePresetId(presetId);
    setPresetNonce((n) => n + 1);
  }, []);

  // Keyboard shortcut 'H' to toggle HUD controls for clean screenshot/viewing
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.key === 'h' || e.key === 'H') {
        setDockCollapsed((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#161a20]">
      <PaintingSceneCanvas
        targetSeason={targetSeason}
        seasonJumpNonce={seasonJumpNonce}
        autoCycle={autoCycle}
        cycleSpeed={1.0}
        autoRotate={autoRotate}
        activePresetId={activePresetId}
        presetNonce={presetNonce}
        onSeasonChange={handleSeasonChange}
      />
      <SceneHud
        activeSeason={activeSeason}
        cycleProgress={cycleProgress}
        autoCycle={autoCycle}
        autoRotate={autoRotate}
        activePresetId={activePresetId}
        dockCollapsed={dockCollapsed}
        showReference={showReference}
        onSelectSeason={handleSelectSeason}
        onToggleAutoCycle={() => setAutoCycle((v) => !v)}
        onToggleAutoRotate={() => setAutoRotate((v) => !v)}
        onSelectPreset={handleSelectPreset}
        onToggleDock={() => setDockCollapsed((v) => !v)}
        onToggleReference={() => setShowReference((v) => !v)}
      />
    </main>
  );
}
