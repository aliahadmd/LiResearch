import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { FolderOpen, Minus, Plus, Quote, Search, Subtitles } from 'lucide-react'
import { cn } from '@renderer/lib/cn'
import type { VideoSubtitleTrack } from '@shared/contracts'
import { formatVideoTimestamp, parseWebVttCues, shiftWebVttTimestamps, type SubtitleCue } from '@shared/video-notes'
import type { SubtitleSize } from './video-constants'

interface VideoTranscriptPaneProps {
  tracks: readonly VideoSubtitleTrack[]
  selectedTrackId: string
  activeCueIndex: number
  subtitleOffsetSeconds: number
  subtitleSize: SubtitleSize
  onSelectTrack(trackId: string): void
  onLoadExternalSubtitle(): void
  onSubtitleOffsetChange(offsetSeconds: number): void
  onSubtitleSizeChange(size: SubtitleSize): void
  onSeek(seconds: number): void
  onQuoteCue(cue: SubtitleCue): void
}

export const VideoTranscriptPane = memo(function VideoTranscriptPane({
  tracks,
  selectedTrackId,
  activeCueIndex,
  subtitleOffsetSeconds,
  subtitleSize,
  onSelectTrack,
  onLoadExternalSubtitle,
  onSubtitleOffsetChange,
  onSubtitleSizeChange,
  onSeek,
  onQuoteCue
}: VideoTranscriptPaneProps): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [autoFollow, setAutoFollow] = useState(true)
  const activeButtonRef = useRef<HTMLButtonElement | null>(null)

  const activeTrack = useMemo(
    () => tracks.find((track) => track.id === selectedTrackId) ?? tracks[0] ?? null,
    [selectedTrackId, tracks]
  )

  const cues = useMemo(() => {
    if (!activeTrack) return []
    const effectiveVtt = Math.abs(subtitleOffsetSeconds) >= 0.001
      ? shiftWebVttTimestamps(activeTrack.vttContent, subtitleOffsetSeconds)
      : activeTrack.vttContent
    return parseWebVttCues(effectiveVtt)
  }, [activeTrack, subtitleOffsetSeconds])

  const filteredCues = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return cues.map((cue, index) => ({ cue, index }))
    return cues
      .map((cue, index) => ({ cue, index }))
      .filter(({ cue }) =>
        cue.text.toLowerCase().includes(needle) ||
        formatVideoTimestamp(cue.startSeconds).includes(needle)
      )
  }, [cues, query])

  useEffect(() => {
    if (!autoFollow || query.trim() || activeCueIndex < 0) return
    if (typeof activeButtonRef.current?.scrollIntoView === 'function') {
      activeButtonRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }, [activeCueIndex, autoFollow, query])

  if (tracks.length === 0) {
    return (
      <div className="p-4 text-center">
        <Subtitles size={20} className="mx-auto text-foreground-muted" />
        <p className="mt-2.5 mb-1 text-[12px] font-medium text-foreground">No transcript loaded</p>
        <p className="m-0 text-[11px] leading-relaxed text-foreground-muted">
          Place a matching <code className="font-mono">.vtt</code> or <code className="font-mono">.srt</code> file
          next to this video, or load one from disk to browse, search, sync, and quote lines into Markdown bookmarks.
        </p>
        <button
          type="button"
          onClick={onLoadExternalSubtitle}
          className="mt-3 inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-surface-elevated px-3 text-[11px] font-medium text-foreground transition-[transform,background-color] duration-[140ms] active:scale-[.97] hover:bg-surface-hover"
        >
          <FolderOpen size={12} />
          Load .srt / .vtt…
        </button>
      </div>
    )
  }

  return (
    <div className="grid h-full min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)]">
      <div className="min-w-0 border-b border-border px-3 py-2">
        <div className="flex min-w-0 items-center justify-between gap-2">
          {tracks.length > 1 ? (
            <select
              aria-label="Subtitle track"
              value={activeTrack?.id ?? ''}
              onChange={(event) => onSelectTrack(event.target.value)}
              className="h-7 min-w-0 flex-1 rounded-md border border-border bg-surface-elevated px-2 text-[11px] font-medium text-foreground outline-none focus:border-accent"
            >
              {tracks.map((track) => (
                <option key={track.id} value={track.id}>
                  {track.label}
                </option>
              ))}
            </select>
          ) : (
            <span className="truncate text-[11px] font-medium text-foreground-soft">
              {activeTrack?.label} ({cues.length} lines)
            </span>
          )}
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onLoadExternalSubtitle}
              className="inline-flex h-6 items-center gap-1 rounded border border-border bg-surface-elevated px-1.5 text-[10px] font-medium text-foreground-soft transition-colors hover:bg-surface-hover hover:text-foreground"
              title="Load external .srt or .vtt subtitle file"
            >
              <FolderOpen size={11} />
              Load
            </button>
            <label className="flex shrink-0 cursor-pointer items-center gap-1 text-[11px] text-foreground-muted">
              <input
                type="checkbox"
                checked={autoFollow}
                onChange={(event) => setAutoFollow(event.target.checked)}
                className="accent-accent"
              />
              Follow
            </label>
          </div>
        </div>

        {/* Subtitle size + timing offset row */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-foreground-muted">
          <div className="inline-flex items-center gap-1">
            <span>Size</span>
            <div className="inline-flex rounded border border-border bg-surface-elevated p-0.5">
              {(['small', 'normal', 'large'] as const).map((size) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => onSubtitleSizeChange(size)}
                  className={cn(
                    'rounded px-1.5 py-0.5 text-[10px] font-medium capitalize transition-colors',
                    subtitleSize === size ? 'bg-accent-soft text-accent' : 'text-foreground-muted hover:text-foreground'
                  )}
                >
                  {size[0]!.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <div className="inline-flex items-center gap-1">
            <span>Sync</span>
            <button
              type="button"
              onClick={() => onSubtitleOffsetChange(Math.max(-10, Math.round((subtitleOffsetSeconds - 0.25) * 100) / 100))}
              className="grid h-5 w-5 place-items-center rounded border border-border bg-surface-elevated text-foreground-soft hover:bg-surface-hover hover:text-foreground"
              aria-label="Delay subtitles -0.25s"
              title="Shift subtitles earlier (-0.25s)"
            >
              <Minus size={10} />
            </button>
            <button
              type="button"
              onClick={() => onSubtitleOffsetChange(0)}
              className="min-w-[40px] rounded px-1 py-0.5 text-center font-mono text-[10px] tabular-nums text-foreground-soft hover:bg-surface-hover"
              title="Click to reset subtitle timing offset"
            >
              {subtitleOffsetSeconds >= 0 ? `+${subtitleOffsetSeconds.toFixed(2)}s` : `${subtitleOffsetSeconds.toFixed(2)}s`}
            </button>
            <button
              type="button"
              onClick={() => onSubtitleOffsetChange(Math.min(10, Math.round((subtitleOffsetSeconds + 0.25) * 100) / 100))}
              className="grid h-5 w-5 place-items-center rounded border border-border bg-surface-elevated text-foreground-soft hover:bg-surface-hover hover:text-foreground"
              aria-label="Advance subtitles +0.25s"
              title="Shift subtitles later (+0.25s)"
            >
              <Plus size={10} />
            </button>
          </div>
        </div>

        <div className="relative mt-2">
          <Search
            size={12}
            className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-foreground-muted"
          />
          <input
            type="search"
            size={1}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search transcript…"
            aria-label="Search transcript"
            className="h-7 w-full min-w-0 rounded-md border border-border bg-surface-elevated pr-2.5 pl-7 text-[11px] text-foreground placeholder:text-foreground-muted outline-none focus:border-accent"
          />
        </div>
      </div>

      <div className="min-h-0 min-w-0 overflow-y-auto overflow-x-hidden p-2">
        {filteredCues.length === 0 ? (
          <div className="py-8 text-center text-[11px] text-foreground-muted">
            No matching lines in transcript.
          </div>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {filteredCues.map(({ cue, index }) => {
              const isActive = index === activeCueIndex
              return (
                <li
                  key={cue.id}
                  className={cn(
                    'group flex min-w-0 items-start gap-2 rounded-md border border-transparent px-2 py-1.5 transition-colors hover:bg-surface-hover',
                    isActive && 'border-accent-muted bg-accent-soft/65'
                  )}
                >
                  <button
                    ref={isActive ? activeButtonRef : undefined}
                    type="button"
                    onClick={() => onSeek(cue.startSeconds)}
                    className="flex min-w-0 flex-1 items-start gap-2 border-0 bg-transparent p-0 text-left"
                  >
                    <span className="mt-0.5 shrink-0 font-mono text-[10px] font-semibold text-accent tabular-nums">
                      {formatVideoTimestamp(cue.startSeconds)}
                    </span>
                    <span className="min-w-0 flex-1 break-words text-[12px] leading-snug text-foreground-soft group-hover:text-foreground">
                      {cue.text}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onQuoteCue(cue)}
                    className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded border border-border bg-surface-elevated px-1.5 py-0.5 text-[10px] font-medium text-foreground-soft opacity-0 transition-[opacity,transform,background-color,color] duration-[140ms] ease-fluid-out group-hover:opacity-100 group-focus-within:opacity-100 active:scale-[.95] hover:border-accent-muted hover:text-accent"
                    title="Quote this line into a timestamped Markdown bookmark"
                    aria-label={`Quote line at ${formatVideoTimestamp(cue.startSeconds)}`}
                  >
                    <Quote size={10} />
                    Quote
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
})
