import { memo } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import * as Popover from '@radix-ui/react-popover'
import {
  Cpu,
  Download,
  FolderOpen,
  HelpCircle,
  RotateCw,
  SlidersHorizontal,
  Volume2,
  ZoomIn
} from 'lucide-react'
import { cn } from '@renderer/lib/cn'
import {
  dropdownContentClasses,
  dropdownItemClasses,
  dropdownLabelClasses
} from '@renderer/lib/ui-styles'
import type { VideoMediaCapabilities } from '@shared/contracts'
import {
  AUDIO_GAIN_PRESETS,
  VIDEO_SHORTCUTS,
  ZOOM_LEVELS,
  formatAspectRatio
} from './video-constants'

interface VideoStagePopoversProps {
  fullscreen: boolean
  audioGain: number
  monoAudio: boolean
  zoom: number
  rotation: number
  videoDimensions: { width: number; height: number }
  subtitleCount: number
  bookmarkCount: number
  capabilities: VideoMediaCapabilities | null
  playbackQuality: { dropped: number; total: number } | null
  onAudioGainChange(gain: number): void
  onMonoAudioChange(mono: boolean): void
  onZoomChange(zoom: number): void
  onRotate(): void
  onResetView(): void
  onLoadExternalSubtitle(): void
  onExportChapters(format: 'youtube' | 'vtt' | 'csv'): void
}

export const VideoStagePopovers = memo(function VideoStagePopovers({
  fullscreen,
  audioGain,
  monoAudio,
  zoom,
  rotation,
  videoDimensions,
  subtitleCount,
  bookmarkCount,
  capabilities,
  playbackQuality,
  onAudioGainChange,
  onMonoAudioChange,
  onZoomChange,
  onRotate,
  onResetView,
  onLoadExternalSubtitle,
  onExportChapters
}: VideoStagePopoversProps): React.JSX.Element {
  const controlBtn = cn(
    'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-[transform,background-color,color] duration-[140ms] ease-fluid-out active:scale-[.96]',
    fullscreen
      ? 'text-white/80 hover:bg-white/15 hover:text-white'
      : 'text-foreground-soft hover:bg-surface-hover hover:text-foreground'
  )

  const audioBoosted = audioGain > 1.01 || monoAudio
  const stageTransformed = zoom > 1 || rotation !== 0

  return (
    <div className="flex shrink-0 items-center gap-0.5">
      {/* Audio boost, stage zoom/rotate, external subtitles & hardware decoder diagnostics */}
      <Popover.Root>
        <Popover.Trigger asChild>
          <button
            type="button"
            className={cn(
              controlBtn,
              (audioBoosted || stageTransformed) &&
                (fullscreen ? 'bg-white/20 text-white' : 'bg-accent-soft text-accent')
            )}
            aria-label="Audio and video adjustments"
            title="Audio boost, zoom, subtitles & hardware decode info"
          >
            <SlidersHorizontal size={14} />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            className={cn(dropdownContentClasses, 'w-[266px] p-3 outline-none')}
            side="top"
            align="end"
            sideOffset={8}
          >
            {/* Audio Gain Boost */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
                  <Volume2 size={13} className="text-accent" />
                  Audio boost
                </span>
                <span className="font-mono text-[11px] font-medium text-foreground-muted tabular-nums">
                  {Math.round(audioGain * 100)}%
                </span>
              </div>
              <div className="mt-2 grid grid-cols-4 gap-1">
                {AUDIO_GAIN_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => onAudioGainChange(preset)}
                    className={cn(
                      'h-6 rounded-md border text-[11px] font-medium tabular-nums transition-[transform,background-color,color] duration-[140ms] active:scale-[.97]',
                      Math.abs(audioGain - preset) < 0.05
                        ? 'border-accent bg-accent-soft text-accent'
                        : 'border-border bg-surface text-foreground-soft hover:bg-surface-hover hover:text-foreground'
                    )}
                  >
                    {Math.round(preset * 100)}%
                  </button>
                ))}
              </div>
              <label className="mt-2 flex cursor-pointer items-center justify-between gap-2 text-[11px] text-foreground-soft">
                <span>Mono downmix (single-ear fix)</span>
                <input
                  type="checkbox"
                  checked={monoAudio}
                  onChange={(event) => onMonoAudioChange(event.target.checked)}
                  className="accent-accent"
                />
              </label>
            </div>

            <div className="my-2.5 h-px bg-border" />

            {/* Stage Zoom & Rotate */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
                  <ZoomIn size={13} className="text-accent" />
                  Stage view
                </span>
                {stageTransformed && (
                  <button
                    type="button"
                    onClick={onResetView}
                    className="rounded px-1.5 py-0.5 text-[10px] font-medium text-accent hover:bg-accent-soft"
                  >
                    Reset
                  </button>
                )}
              </div>
              <div className="mt-2 grid grid-cols-4 gap-1">
                {ZOOM_LEVELS.map((level) => (
                  <button
                    key={level}
                    type="button"
                    onClick={() => onZoomChange(level)}
                    className={cn(
                      'h-6 rounded-md border text-[11px] font-medium tabular-nums transition-[transform,background-color,color] duration-[140ms] active:scale-[.97]',
                      zoom === level
                        ? 'border-accent bg-accent-soft text-accent'
                        : 'border-border bg-surface text-foreground-soft hover:bg-surface-hover hover:text-foreground'
                    )}
                  >
                    {level}×
                  </button>
                ))}
              </div>
              <div className="mt-2 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={onRotate}
                  className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 text-[11px] font-medium text-foreground-soft transition-[transform,background-color,color] duration-[140ms] active:scale-[.97] hover:bg-surface-hover hover:text-foreground"
                >
                  <RotateCw size={12} />
                  Rotate 90° ({rotation}°)
                </button>
                <button
                  type="button"
                  onClick={onLoadExternalSubtitle}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-surface px-2 text-[11px] font-medium text-foreground-soft transition-[transform,background-color,color] duration-[140ms] active:scale-[.97] hover:bg-surface-hover hover:text-foreground"
                  title="Load an external .srt or .vtt subtitle file"
                >
                  <FolderOpen size={12} />
                  Subtitles…
                </button>
              </div>
            </div>

            <div className="my-2.5 h-px bg-border" />

            {/* Hardware decode & live playback telemetry */}
            <div className="grid gap-1 text-[10px] text-foreground-muted">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 font-medium text-foreground-soft">
                  <Cpu size={11} className="text-accent" />
                  Decoding
                </span>
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 font-mono text-[10px] font-medium',
                    capabilities?.hardwareDecodeActive
                      ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-300'
                      : 'bg-surface text-foreground-muted'
                  )}
                >
                  {capabilities
                    ? capabilities.hardwareDecodeActive
                      ? 'Hardware (GPU)'
                      : 'Software'
                    : 'Auto'}
                </span>
              </div>
              {videoDimensions.width > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <span>Resolution</span>
                  <span className="font-mono tabular-nums text-foreground-soft">
                    {videoDimensions.width}×{videoDimensions.height}
                    {formatAspectRatio(videoDimensions.width, videoDimensions.height)
                      ? ` · ${formatAspectRatio(videoDimensions.width, videoDimensions.height)}`
                      : ''}
                  </span>
                </div>
              )}
              {playbackQuality && playbackQuality.total > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <span>Dropped frames</span>
                  <span className="font-mono tabular-nums text-foreground-soft">
                    {playbackQuality.dropped.toLocaleString()} / {playbackQuality.total.toLocaleString()}
                  </span>
                </div>
              )}
              {subtitleCount > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <span>Subtitle tracks</span>
                  <span className="font-mono tabular-nums text-foreground-soft">{subtitleCount}</span>
                </div>
              )}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>

      {/* Export bookmarks / chapters */}
      {bookmarkCount > 0 && (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              className={controlBtn}
              aria-label="Export bookmarks"
              title="Copy chapters (YouTube, WebVTT, CSV)"
            >
              <Download size={14} />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content className={dropdownContentClasses} side="top" align="end" sideOffset={8}>
              <DropdownMenu.Label className={dropdownLabelClasses}>Copy bookmarks as</DropdownMenu.Label>
              <DropdownMenu.Item
                className={dropdownItemClasses()}
                onSelect={() => onExportChapters('youtube')}
              >
                <span className="font-mono text-[10px] text-foreground-muted">00:</span>
                YouTube chapter list
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className={dropdownItemClasses()}
                onSelect={() => onExportChapters('vtt')}
              >
                <span className="font-mono text-[10px] text-foreground-muted">VTT</span>
                WebVTT chapters
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className={dropdownItemClasses()}
                onSelect={() => onExportChapters('csv')}
              >
                <span className="font-mono text-[10px] text-foreground-muted">CSV</span>
                Spreadsheet table (CSV)
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      )}

      {/* Keyboard shortcuts cheat sheet */}
      <Popover.Root>
        <Popover.Trigger asChild>
          <button
            type="button"
            className={controlBtn}
            aria-label="Keyboard shortcuts"
            title="Video keyboard shortcuts (?)"
          >
            <HelpCircle size={14} />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            className={cn(dropdownContentClasses, 'w-[288px] p-3 outline-none')}
            side="top"
            align="end"
            sideOffset={8}
          >
            <strong className="block text-[12px] font-semibold text-foreground">
              Video shortcuts
            </strong>
            <div className="mt-2 grid gap-1.5">
              {VIDEO_SHORTCUTS.map((item) => (
                <div key={item.keys} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-foreground-soft">{item.label}</span>
                  <kbd className="shrink-0 rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-foreground-muted">
                    {item.keys}
                  </kbd>
                </div>
              ))}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  )
})
