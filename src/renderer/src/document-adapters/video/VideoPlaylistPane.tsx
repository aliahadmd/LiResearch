import { memo } from 'react'
import { Clock, Film, Play } from 'lucide-react'
import { cn } from '@renderer/lib/cn'
import type { VideoPlaylistState } from '@shared/contracts'
import { formatVideoTimestamp } from '@shared/video-notes'

interface VideoPlaylistPaneProps {
  playlist: VideoPlaylistState | null
  autoPlayNext: boolean
  onToggleAutoPlayNext(next: boolean): void
  onSelectVideo(siblingName: string): void
}

export const VideoPlaylistPane = memo(function VideoPlaylistPane({
  playlist,
  autoPlayNext,
  onToggleAutoPlayNext,
  onSelectVideo
}: VideoPlaylistPaneProps): React.JSX.Element {
  if (!playlist || playlist.items.length === 0) {
    return (
      <div className="p-4 text-center">
        <Film size={20} className="mx-auto text-foreground-muted" />
        <p className="mt-2.5 mb-1 text-[12px] font-medium text-foreground">No other videos in this folder</p>
        <p className="m-0 text-[11px] leading-relaxed text-foreground-muted">
          When a folder contains multiple videos, they appear here in natural order for continuous playback.
        </p>
      </div>
    )
  }

  return (
    <div className="grid h-full min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)]">
      <div className="flex min-w-0 items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="min-w-0">
          <span className="block truncate text-[11px] font-semibold text-foreground" title={playlist.folderLabel}>
            {playlist.folderLabel}
          </span>
          <span className="block text-[10px] text-foreground-muted tabular-nums">
            {playlist.currentIndex + 1} of {playlist.items.length} {playlist.items.length === 1 ? 'video' : 'videos'}
          </span>
        </div>
        <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-[11px] text-foreground-soft">
          <input
            type="checkbox"
            checked={autoPlayNext}
            onChange={(event) => onToggleAutoPlayNext(event.target.checked)}
            className="accent-accent"
          />
          Auto-next
        </label>
      </div>

      <div className="min-h-0 min-w-0 overflow-y-auto overflow-x-hidden p-2">
        <ol className="m-0 flex list-none flex-col gap-1 p-0">
          {playlist.items.map((item, index) => (
            <li key={item.name} className="min-w-0">
              <button
                type="button"
                aria-current={item.current ? 'true' : undefined}
                onClick={() => {
                  if (!item.current) onSelectVideo(item.name)
                }}
                className={cn(
                  'flex w-full min-w-0 items-center gap-2 rounded-md border px-2.5 py-2 text-left transition-[transform,background-color,border-color,color] duration-[140ms] ease-fluid-out active:scale-[.99]',
                  item.current
                    ? 'border-accent-muted bg-accent-soft/75 text-foreground'
                    : 'border-transparent bg-transparent text-foreground-soft hover:bg-surface-hover hover:text-foreground'
                )}
              >
                <span className="grid h-5 w-5 shrink-0 place-items-center rounded font-mono text-[10px] font-semibold text-foreground-muted tabular-nums">
                  {item.current ? <Play size={11} className="fill-accent text-accent" /> : index + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={cn('block truncate text-[12px]', item.current ? 'font-semibold text-foreground' : 'font-medium')}>
                    {item.name}
                  </span>
                  {item.resumePositionSeconds !== undefined && !item.current && (
                    <span className="mt-0.5 inline-flex items-center gap-1 font-mono text-[10px] text-accent tabular-nums">
                      <Clock size={10} />
                      Resume {formatVideoTimestamp(item.resumePositionSeconds)}
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
})
