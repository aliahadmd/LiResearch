import { memo, useState } from 'react'
import { ChevronDown, ChevronUp, Clock, Link2, Pencil, Repeat, Trash2 } from 'lucide-react'
import { MarkdownContent } from '@renderer/components/MarkdownContent'
import { cn } from '@renderer/lib/cn'
import type { VideoBookmark } from '@shared/contracts'
import { formatVideoTimeRange, formatVideoTimestamp } from '@shared/video-notes'
import { COLOR_STYLES } from './video-constants'

interface VideoBookmarkCardProps {
  bookmark: VideoBookmark
  active: boolean
  isLoopingThis: boolean
  dark: boolean
  markdownContextDocId: string
  onSeek(startSeconds: number, endSeconds?: number): void
  onToggleLoop(bookmark: VideoBookmark, isLooping: boolean): void
  onCopyLink(bookmark: VideoBookmark): void
  onEdit(bookmark: VideoBookmark): void
  onDelete(bookmarkId: string): void
  onOpenExternal(target: string): void
  onOpenRelativeDocument(target: string): void
}

export const VideoBookmarkCard = memo(function VideoBookmarkCard({
  bookmark,
  active,
  isLoopingThis,
  dark,
  markdownContextDocId,
  onSeek,
  onToggleLoop,
  onCopyLink,
  onEdit,
  onDelete,
  onOpenExternal,
  onOpenRelativeDocument
}: VideoBookmarkCardProps): React.JSX.Element {
  const [collapsed, setCollapsed] = useState(false)
  const hasRange = bookmark.endSeconds !== undefined && bookmark.endSeconds > bookmark.startSeconds
  const isLongNote = bookmark.body.length > 260 || bookmark.body.split('\n').length > 6

  return (
    <li
      className={cn(
        'group min-w-0 rounded-lg border border-border bg-surface-elevated p-2.5 transition-colors duration-[140ms]',
        active && 'border-accent-muted ring-1 ring-accent-muted'
      )}
    >
      <div className="flex min-w-0 items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onSeek(bookmark.startSeconds, bookmark.endSeconds)}
            className={cn(
              'inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums transition-[transform,opacity] duration-[140ms] ease-fluid-out active:scale-[.97] hover:opacity-85',
              COLOR_STYLES[bookmark.color].badge
            )}
            title={`Seek to ${formatVideoTimeRange(bookmark.startSeconds, bookmark.endSeconds)}`}
          >
            <Clock size={11} />
            {formatVideoTimeRange(bookmark.startSeconds, bookmark.endSeconds)}
          </button>
          {bookmark.title && (
            <strong className="min-w-0 break-words text-[12px] font-semibold text-foreground">
              {bookmark.title}
            </strong>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5 opacity-80 transition-opacity group-hover:opacity-100">
          {hasRange && (
            <button
              type="button"
              onClick={() => onToggleLoop(bookmark, isLoopingThis)}
              className={cn(
                'rounded p-1 transition-[transform,background-color,color] duration-[140ms] ease-fluid-out active:scale-[.94] hover:bg-surface-hover',
                isLoopingThis ? 'bg-amber-500/15 text-amber-500' : 'text-foreground-muted hover:text-foreground'
              )}
              aria-label={isLoopingThis ? 'Stop looping clip' : 'Loop clip'}
              title={isLoopingThis ? 'Stop looping clip' : 'Loop this clip (A-B)'}
            >
              <Repeat size={12} />
            </button>
          )}
          <button
            type="button"
            onClick={() => onCopyLink(bookmark)}
            className="rounded p-1 text-foreground-muted transition-[transform,background-color,color] duration-[140ms] ease-fluid-out active:scale-[.94] hover:bg-surface-hover hover:text-foreground"
            aria-label={`Copy timestamp link for ${bookmark.title || formatVideoTimestamp(bookmark.startSeconds)}`}
            title="Copy Markdown timestamp link"
          >
            <Link2 size={12} />
          </button>
          <button
            type="button"
            onClick={() => onEdit(bookmark)}
            className="rounded p-1 text-foreground-muted transition-[transform,background-color,color] duration-[140ms] ease-fluid-out active:scale-[.94] hover:bg-surface-hover hover:text-foreground"
            aria-label={`Edit bookmark ${bookmark.title || formatVideoTimestamp(bookmark.startSeconds)}`}
            title="Edit bookmark"
          >
            <Pencil size={12} />
          </button>
          <button
            type="button"
            onClick={() => onDelete(bookmark.id)}
            className="rounded p-1 text-foreground-muted transition-[transform,background-color,color] duration-[140ms] ease-fluid-out active:scale-[.94] hover:bg-surface-hover hover:text-danger"
            aria-label={`Delete bookmark ${bookmark.title || formatVideoTimestamp(bookmark.startSeconds)}`}
            title="Delete bookmark"
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>

      {bookmark.body && (
        <div className="mt-2 min-w-0">
          {!collapsed && (
            <div className="video-bookmark-markdown min-w-0 overflow-hidden break-words text-[12px] leading-relaxed text-foreground-soft [&_img]:mt-1.5 [&_img]:max-h-44 [&_img]:max-w-full [&_img]:rounded-md [&_img]:border [&_img]:border-border [&_p]:my-1 [&_ul]:my-1">
              <MarkdownContent
                content={bookmark.body}
                documentId={markdownContextDocId}
                fallbackTitle={bookmark.title || formatVideoTimestamp(bookmark.startSeconds)}
                theme={dark ? 'dark' : 'light'}
                onOpenExternal={onOpenExternal}
                onOpenRelativeDocument={onOpenRelativeDocument}
              />
            </div>
          )}
          {isLongNote && (
            <button
              type="button"
              onClick={() => setCollapsed((value) => !value)}
              className="mt-1 inline-flex items-center gap-1 rounded px-1 py-0.5 text-[10px] font-medium text-foreground-muted transition-colors hover:bg-surface-hover hover:text-foreground"
            >
              {collapsed ? <ChevronDown size={11} /> : <ChevronUp size={11} />}
              {collapsed ? 'Show note' : 'Collapse note'}
            </button>
          )}
        </div>
      )}
    </li>
  )
})
