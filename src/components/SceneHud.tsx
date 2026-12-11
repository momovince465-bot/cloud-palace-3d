import {
  ChevronDown,
  ChevronUp,
  Image as ImageIcon,
  Pause,
  Play,
  RotateCw,
  X,
} from 'lucide-react';
import { SEASON_ORDER, SEASONS, type SeasonId } from '../scene/seasons';
import { CAMERA_PRESETS } from '../scene/terrainMath';

export interface SceneHudProps {
  activeSeason: SeasonId;
  cycleProgress: number;
  autoCycle: boolean;
  autoRotate: boolean;
  activePresetId: string;
  dockCollapsed: boolean;
  showReference: boolean;
  onSelectSeason: (season: SeasonId) => void;
  onToggleAutoCycle: () => void;
  onToggleAutoRotate: () => void;
  onSelectPreset: (presetId: string) => void;
  onToggleDock: () => void;
  onToggleReference: () => void;
}

export function SceneHud({
  activeSeason,
  cycleProgress,
  autoCycle,
  autoRotate,
  activePresetId,
  dockCollapsed,
  showReference,
  onSelectSeason,
  onToggleAutoCycle,
  onToggleAutoRotate,
  onSelectPreset,
  onToggleDock,
  onToggleReference,
}: SceneHudProps) {
  const seasonMeta = SEASONS[activeSeason];
  const seasonIndex = SEASON_ORDER.indexOf(activeSeason);
  const progressPercent = Math.round((cycleProgress / 4) * 100);

  return (
    <>
      {/* Minimal Top-Left Exhibition Title & Active Season Readout (Zero Pills, Zero Pulsing Dots) */}
      <header className="pointer-events-none fixed left-5 top-5 z-10 flex flex-col gap-1.5 select-none">
        <div className="pointer-events-auto inline-flex items-baseline gap-3 rounded-xl border border-[#DFB973]/25 bg-[#11151B]/82 px-4 py-2.5 shadow-lg">
          <h1 className="font-editorial text-lg font-semibold tracking-wide text-[#FAF5EB] whitespace-nowrap sm:text-xl">
            仙山楼阁
          </h1>
          <span aria-hidden="true" className="text-[#DFB973]/55">
            ·
          </span>
          <span className="text-xs font-medium tracking-wider text-[#DFB973] whitespace-nowrap">
            青绿山水三维重塑
          </span>
        </div>

        <div className="pointer-events-auto inline-flex items-center gap-2.5 rounded-lg border border-white/10 bg-[#11151B]/75 px-3.5 py-1.5 text-xs text-[#E8E0D2]">
          <span
            className="inline-block h-2 w-2 rounded-xs"
            style={{ backgroundColor: seasonMeta.accentHex }}
            aria-hidden="true"
          />
          <span className="font-editorial font-semibold text-[#FAF5EB] whitespace-nowrap">
            {seasonMeta.nameZh}
          </span>
          <span aria-hidden="true" className="text-white/30">
            /
          </span>
          <span className="text-[#C8BFA8] whitespace-nowrap">
            {seasonMeta.subtitleZh}
          </span>
        </div>
      </header>

      {/* Top-Right Compact Reference Painting Toggle (Single Action) */}
      <div className="fixed right-5 top-5 z-20 flex items-center gap-2">
        <button
          type="button"
          onClick={onToggleReference}
          aria-expanded={showReference}
          className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#DFB973] ${
            showReference
              ? 'border-[#DFB973] bg-[#DFB973] text-[#14171D]'
              : 'border-[#DFB973]/30 bg-[#11151B]/82 text-[#F5EFE4] hover:border-[#DFB973]/70 hover:bg-[#1B212B]/90'
          }`}
        >
          <ImageIcon className="h-3.5 w-3.5 shrink-0" />
          <span>{showReference ? '关闭原画' : '原画对照'}</span>
        </button>
      </div>

      {/* Original Painting Comparison Drawer */}
      {showReference && (
        <aside
          aria-label="原画参考对照"
          className="fixed right-5 top-16 z-20 w-[260px] sm:w-[300px] overflow-hidden rounded-xl border border-[#DFB973]/30 bg-[#11151B]/92 p-3 shadow-2xl"
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="font-editorial text-xs font-semibold text-[#F5EFE4]">
              古代青绿山水楼阁原画
            </span>
            <button
              type="button"
              onClick={onToggleReference}
              aria-label="关闭原画对照面板"
              className="rounded-md p-1 text-[#C8BFA8] hover:bg-white/10 hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="overflow-hidden rounded-lg border border-white/10 bg-[#251E15]">
            <img
              src="/assets/aistudio/image_e3f2ab96.png"
              alt="古代青绿山水重檐楼阁画作原图"
              referrerPolicy="no-referrer"
              className="h-[340px] w-full object-contain sm:h-[400px]"
            />
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-[#BEB5A4]">
            拖拽画布可自由环绕 360° 俯仰欣赏，滚轮缩放细节，四季风光随时间自动流转。
          </p>
        </aside>
      )}

      {/* Collapsible Bottom Control Dock (Zero Center Viewport Occlusion, No backdrop-blur) */}
      <div className="fixed bottom-4 left-1/2 z-20 flex w-[min(920px,94vw)] -translate-x-1/2 flex-col items-center pointer-events-none">
        {/* Collapse / Expand Toggle */}
        <button
          type="button"
          onClick={onToggleDock}
          aria-expanded={!dockCollapsed}
          aria-label={dockCollapsed ? '展开控制面板' : '收起控制面板'}
          className="pointer-events-auto mb-2 inline-flex items-center gap-1.5 rounded-lg border border-[#DFB973]/28 bg-[#11151B]/86 px-3 py-1 text-[11px] font-medium text-[#E8DFD0] hover:border-[#DFB973]/70 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="h-3.5 w-3.5 text-[#DFB973]" />
              <span>展开控制</span>
            </>
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5 text-[#DFB973]" />
              <span>收起控制</span>
            </>
          )}
        </button>

        {!dockCollapsed && (
          <nav
            aria-label="四季与视角控制栏"
            className="pointer-events-auto w-full rounded-2xl border border-[#DFB973]/25 bg-[#11151B]/88 px-3.5 py-2.5 shadow-2xl"
          >
            {/* Subtle seasonal cycle progress hairline */}
            <div className="mb-2.5 h-0.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full transition-[width] duration-200"
                style={{
                  width: `${Math.max(4, progressPercent)}%`,
                  backgroundColor: seasonMeta.accentHex,
                }}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5">
              {/* Four Seasons Controls */}
              <div className="flex flex-wrap items-center gap-1.5">
                <div
                  role="group"
                  aria-label="选择季节"
                  className="flex items-center gap-1 rounded-xl bg-white/5 p-1"
                >
                  {SEASON_ORDER.map((id, idx) => {
                    const s = SEASONS[id];
                    const isActive = activeSeason === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onSelectSeason(id)}
                        aria-pressed={isActive}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#DFB973] ${
                          isActive
                            ? 'bg-[#E5C17A] text-[#14171D] shadow-sm'
                            : 'text-[#D6CEC0] hover:bg-white/8 hover:text-white'
                        }`}
                      >
                        <span
                          className="h-1.5 w-1.5 rounded-xs shrink-0"
                          style={{
                            backgroundColor: isActive ? '#14171D' : s.accentHex,
                          }}
                          aria-hidden="true"
                        />
                        <span>{s.nameZh}</span>
                        <span className="sr-only">{idx === seasonIndex ? '当前季节' : ''}</span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={onToggleAutoCycle}
                  aria-pressed={autoCycle}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    autoCycle
                      ? 'border-[#DFB973]/60 bg-[#DFB973]/18 text-[#F5D692]'
                      : 'border-white/12 bg-white/5 text-[#C8BFA8] hover:text-white'
                  }`}
                >
                  {autoCycle ? (
                    <Pause className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <Play className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>{autoCycle ? '四季流转中' : '已暂停流转'}</span>
                </button>
              </div>

              {/* Camera Presets & Orbit Toggle */}
              <div className="flex flex-wrap items-center gap-1.5">
                <div
                  role="group"
                  aria-label="预设机位视角"
                  className="flex flex-wrap items-center gap-1 rounded-xl bg-white/5 p-1"
                >
                  {CAMERA_PRESETS.map((preset) => {
                    const active = activePresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => onSelectPreset(preset.id)}
                        aria-pressed={active}
                        className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? 'bg-white/18 text-white'
                            : 'text-[#C8BFA8] hover:bg-white/8 hover:text-white'
                        }`}
                      >
                        {preset.labelZh}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={onToggleAutoRotate}
                  aria-pressed={autoRotate}
                  title="开启或关闭自动缓慢环绕"
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    autoRotate
                      ? 'border-[#DFB973]/60 bg-[#DFB973]/18 text-[#F5D692]'
                      : 'border-white/12 bg-white/5 text-[#C8BFA8] hover:text-white'
                  }`}
                >
                  <RotateCw className="h-3.5 w-3.5 shrink-0" />
                  <span>自动环绕</span>
                </button>
              </div>
            </div>
          </nav>
        )}
      </div>
    </>
  );
}
