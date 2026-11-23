import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Quote, Search, Subtitles } from 'lucide-react'
import { cn } from '@renderer/lib/cn'
import type { VideoSubtitleTrack } from '@shared/contracts'
import { formatVideoTimestamp, parseWebVttCues, type SubtitleCue } from '@shared/video-notes'

interface VideoTranscriptPaneProps {
  tracks: readonly VideoSubtitleTrack[]
  selectedTrackId: string
  activeCueIndex: number
  onSelectTrack(trackId: string): void
  onSeek(seconds: number): void
  onQuoteCue(cue: SubtitleCue): void
}

export const VideoTranscriptPane = memo(function VideoTranscriptPane({
  tracks,
  selectedTrackId,
  activeCueIndex,
  onSelectTrack,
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

  const cues = useMemo(
    () => (activeTrack ? parseWebVttCues(activeTrack.vttContent) : []),
    [activeTrack]
  )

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
        <p className="mt-2.5 mb-1 text-[12px] font-medium text-foreground">No transcript found</p>
        <p className="m-0 text-[11px] leading-relaxed text-foreground-muted">
          Place a matching <code className="font-mono">.vtt</code> or <code className="font-mono">.srt</code> file
          next to this video (e.g. <code className="font-mono">video.en.srt</code>) to browse, search, and quote lines
          directly into Markdown bookmarks.
        </p>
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
          <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-[11px] text-foreground-muted">
            <input
              type="checkbox"
              checked={autoFollow}
              onChange={(event) => setAutoFollow(event.target.checked)}
              className="accent-accent"
            />
            Follow
          </label>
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
