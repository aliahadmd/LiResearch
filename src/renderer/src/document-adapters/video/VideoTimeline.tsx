import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject
} from 'react'
import { cn } from '@renderer/lib/cn'
import type { VideoBookmark } from '@shared/contracts'
import { formatVideoTimeRange, formatVideoTimestamp } from '@shared/video-notes'
import { COLOR_STYLES } from './video-constants'

interface VideoTimelineProps {
  videoRef: RefObject<HTMLVideoElement | null>
  sessionUrl: string
  duration: number
  playing: boolean
  fullscreen: boolean
  bookmarks: readonly VideoBookmark[]
  activeBookmarkId: string | null
  clipMark: { inSeconds: number | null; outSeconds: number | null }
  timecodeRef: RefObject<HTMLSpanElement | null>
  onSeek(seconds: number, endSeconds?: number): void
  onSkip(deltaSeconds: number): void
  onCommitSeek(): void
  onRangeSelect(startSeconds: number, endSeconds: number): void
  onMoveBookmark?(bookmark: VideoBookmark, nextStartSeconds: number): void
  onScrubStateChange?(scrubbing: boolean): void
}

interface HoverPreviewState {
  seconds: number
  percent: number
  bookmarkTitle?: string
}

export const VideoTimeline = memo(function VideoTimeline({
  videoRef,
  sessionUrl,
  duration,
  playing,
  fullscreen,
  bookmarks,
  activeBookmarkId,
  clipMark,
  timecodeRef,
  onSeek,
  onSkip,
  onCommitSeek,
  onRangeSelect,
  onMoveBookmark,
  onScrubStateChange
}: VideoTimelineProps): React.JSX.Element {
  const trackRef = useRef<HTMLDivElement>(null)
  const progressFillRef = useRef<HTMLDivElement>(null)
  const bufferedFillRef = useRef<HTMLDivElement>(null)
  const thumbRef = useRef<HTMLDivElement>(null)
  const hoverCardRef = useRef<HTMLDivElement>(null)
  const previewVideoRef = useRef<HTMLVideoElement>(null)
  const previewCanvasRef = useRef<HTMLCanvasElement>(null)

  const trackWidthRef = useRef(0)
  const scrubbingRef = useRef(false)
  const rangeDragStartRef = useRef<number | null>(null)
  const pinDragRef = useRef<{
    bookmark: VideoBookmark
    pointerId: number
    startClientX: number
    moved: boolean
    currentSeconds: number
  } | null>(null)
  const lastPreviewSeekAtRef = useRef(0)
  const pendingPreviewTimeRef = useRef<number | null>(null)
  const previewTimerRef = useRef<number | undefined>(undefined)

  const [hoverPreview, setHoverPreview] = useState<HoverPreviewState | null>(null)
  const [thumbnailReady, setThumbnailReady] = useState(false)
  const [dragRange, setDragRange] = useState<{ start: number; end: number } | null>(null)
  const [draggingPin, setDraggingPin] = useState<{ id: string; seconds: number } | null>(null)

  const paintProgress = useCallback((seconds: number): void => {
    const safeDuration = duration > 0 ? duration : 0
    const ratio = safeDuration > 0 ? Math.min(1, Math.max(0, seconds / safeDuration)) : 0
    if (progressFillRef.current) {
      progressFillRef.current.style.transform = `scaleX(${ratio})`
    }
    if (thumbRef.current) {
      const width = trackWidthRef.current || trackRef.current?.clientWidth || 0
      thumbRef.current.style.transform = `translate3d(${ratio * width}px, -50%, 0)`
    }
    if (timecodeRef.current) {
      timecodeRef.current.textContent = formatVideoTimestamp(seconds)
    }
    if (trackRef.current) {
      trackRef.current.setAttribute('aria-valuenow', String(Math.round(seconds)))
      trackRef.current.setAttribute(
        'aria-valuetext',
        `${formatVideoTimestamp(seconds)} of ${formatVideoTimestamp(safeDuration)}`
      )
    }
  }, [duration, timecodeRef])

  const paintBuffered = useCallback((): void => {
    const video = videoRef.current
    if (!video || !bufferedFillRef.current || duration <= 0) return
    const bufferedEnd = video.buffered.length > 0 ? video.buffered.end(video.buffered.length - 1) : 0
    const ratio = Math.min(1, Math.max(0, bufferedEnd / duration))
    bufferedFillRef.current.style.transform = `scaleX(${ratio})`
  }, [duration, videoRef])

  // Track container width via ResizeObserver so thumb uses pure GPU translate3d(px).
  useEffect(() => {
    const track = trackRef.current
    if (!track) return
    const updateWidth = (): void => {
      trackWidthRef.current = track.clientWidth
      if (videoRef.current) paintProgress(videoRef.current.currentTime || 0)
    }
    updateWidth()
    const observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(updateWidth)
    observer?.observe(track)
    return () => observer?.disconnect()
  }, [paintProgress, videoRef])

  // Drive smooth 60fps progress bar + thumb + timecode via rAF while playing,
  // and sync immediately on seeked/loadedmetadata/progress without parent re-renders.
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    let frame = 0

    const tick = (): void => {
      frame = 0
      if (!scrubbingRef.current) {
        paintProgress(video.currentTime || 0)
      }
      if (!video.paused && !video.ended) {
        frame = window.requestAnimationFrame(tick)
      }
    }

    const syncOnce = (): void => {
      if (!scrubbingRef.current) paintProgress(video.currentTime || 0)
    }

    paintProgress(video.currentTime || 0)
    paintBuffered()
    if (playing && !video.paused && !video.ended) {
      frame = window.requestAnimationFrame(tick)
    }

    video.addEventListener('seeked', syncOnce)
    video.addEventListener('timeupdate', syncOnce)
    video.addEventListener('loadedmetadata', syncOnce)
    video.addEventListener('progress', paintBuffered)

    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      video.removeEventListener('seeked', syncOnce)
      video.removeEventListener('timeupdate', syncOnce)
      video.removeEventListener('loadedmetadata', syncOnce)
      video.removeEventListener('progress', paintBuffered)
    }
  }, [paintBuffered, paintProgress, playing, videoRef])

  // Reset preview thumbnail & buffered bar cleanly when switching videos on a persistent timeline.
  useEffect(() => {
    setThumbnailReady(false)
    setHoverPreview(null)
    setDragRange(null)
    setDraggingPin(null)
    pendingPreviewTimeRef.current = null
    if (previewTimerRef.current) {
      window.clearTimeout(previewTimerRef.current)
      previewTimerRef.current = undefined
    }
    if (bufferedFillRef.current) bufferedFillRef.current.style.transform = 'scaleX(0)'
    if (progressFillRef.current) progressFillRef.current.style.transform = 'scaleX(0)'
    if (thumbRef.current) thumbRef.current.style.transform = 'translate3d(0px, -50%, 0)'
    if (timecodeRef.current) timecodeRef.current.textContent = '00:00'
  }, [sessionUrl, timecodeRef])

  // Cleanup preview throttle timer.
  useEffect(() => {
    return () => {
      if (previewTimerRef.current) window.clearTimeout(previewTimerRef.current)
    }
  }, [])

  const schedulePreviewThumbnail = useCallback((seconds: number): void => {
    const previewVideo = previewVideoRef.current
    if (!previewVideo || !sessionUrl || duration <= 0) return
    const now = Date.now()
    const elapsed = now - lastPreviewSeekAtRef.current
    const runSeek = (target: number): void => {
      lastPreviewSeekAtRef.current = Date.now()
      if (previewVideo.readyState >= 1) {
        const clamped = Math.min(Math.max(0, target), previewVideo.duration || duration)
        if (Math.abs(previewVideo.currentTime - clamped) > 0.08) {
          previewVideo.currentTime = clamped
        }
      }
    }
    if (elapsed >= 90) {
      pendingPreviewTimeRef.current = null
      runSeek(seconds)
    } else {
      pendingPreviewTimeRef.current = seconds
      if (!previewTimerRef.current) {
        previewTimerRef.current = window.setTimeout(() => {
          previewTimerRef.current = undefined
          if (pendingPreviewTimeRef.current !== null) {
            const next = pendingPreviewTimeRef.current
            pendingPreviewTimeRef.current = null
            runSeek(next)
          }
        }, 90 - elapsed)
      }
    }
  }, [duration, sessionUrl])

  const drawPreviewFrame = useCallback((): void => {
    const previewVideo = previewVideoRef.current
    const canvas = previewCanvasRef.current
    if (!previewVideo || !canvas || previewVideo.videoWidth === 0 || previewVideo.videoHeight === 0) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(previewVideo, 0, 0, canvas.width, canvas.height)
    setThumbnailReady(true)
  }, [])

  const positionFromClientX = useCallback((clientX: number): { seconds: number; percent: number } | null => {
    const track = trackRef.current
    if (!track || duration <= 0) return null
    const rect = track.getBoundingClientRect()
    if (rect.width <= 0) return null
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
    return { seconds: ratio * duration, percent: ratio * 100 }
  }, [duration])

  const findNearestBookmarkTitle = useCallback((seconds: number): string | undefined => {
    if (duration <= 0 || bookmarks.length === 0) return undefined
    const threshold = Math.max(1.5, duration * 0.015)
    let best: { dist: number; title: string } | null = null
    for (const bookmark of bookmarks) {
      const dist = Math.abs(bookmark.startSeconds - seconds)
      if (dist <= threshold && (!best || dist < best.dist)) {
        best = {
          dist,
          title: bookmark.title || formatVideoTimeRange(bookmark.startSeconds, bookmark.endSeconds)
        }
      }
    }
    return best?.title
  }, [bookmarks, duration])

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return
    const target = event.target as HTMLElement
    if (target.closest('[data-bookmark-pin]')) return
    const position = positionFromClientX(event.clientX)
    if (!position) return
    event.currentTarget.setPointerCapture(event.pointerId)
    scrubbingRef.current = true
    onScrubStateChange?.(true)

    if (event.shiftKey) {
      rangeDragStartRef.current = position.seconds
      setDragRange({ start: position.seconds, end: position.seconds })
    } else {
      rangeDragStartRef.current = null
      setDragRange(null)
    }

    paintProgress(position.seconds)
    onSeek(position.seconds)
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const position = positionFromClientX(event.clientX)
    if (!position) return
    setHoverPreview({
      seconds: position.seconds,
      percent: position.percent,
      bookmarkTitle: findNearestBookmarkTitle(position.seconds)
    })
    schedulePreviewThumbnail(position.seconds)

    if (scrubbingRef.current) {
      paintProgress(position.seconds)
      onSeek(position.seconds)
      if (rangeDragStartRef.current !== null) {
        const start = Math.min(rangeDragStartRef.current, position.seconds)
        const end = Math.max(rangeDragStartRef.current, position.seconds)
        setDragRange({ start, end })
      }
    }
  }

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!scrubbingRef.current) return
    scrubbingRef.current = false
    onScrubStateChange?.(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (rangeDragStartRef.current !== null) {
      const position = positionFromClientX(event.clientX)
      const anchor = rangeDragStartRef.current
      rangeDragStartRef.current = null
      setDragRange(null)
      if (position && Math.abs(position.seconds - anchor) >= 0.5) {
        onRangeSelect(Math.min(anchor, position.seconds), Math.max(anchor, position.seconds))
      }
    }
    onCommitSeek()
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      onSkip(-5)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      onSkip(5)
    } else if (event.key === 'Home') {
      event.preventDefault()
      onSeek(0)
    } else if (event.key === 'End' && duration > 0) {
      event.preventDefault()
      onSeek(duration)
    }
  }

  const handlePinPointerDown = (
    event: ReactPointerEvent<HTMLButtonElement>,
    bookmark: VideoBookmark
  ): void => {
    if (event.button !== 0) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    pinDragRef.current = {
      bookmark,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      moved: false,
      currentSeconds: bookmark.startSeconds
    }
  }

  const handlePinPointerMove = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    const drag = pinDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    if (!drag.moved && Math.abs(event.clientX - drag.startClientX) < 5) return
    const pos = positionFromClientX(event.clientX)
    if (!pos) return
    drag.moved = true
    drag.currentSeconds = pos.seconds
    setDraggingPin({ id: drag.bookmark.id, seconds: pos.seconds })
    setHoverPreview({
      seconds: pos.seconds,
      percent: pos.percent,
      bookmarkTitle: drag.bookmark.title || 'Move bookmark'
    })
  }

  const handlePinPointerUp = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    const drag = pinDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    event.stopPropagation()
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    pinDragRef.current = null
    setDraggingPin(null)
    if (drag.moved && onMoveBookmark) {
      onMoveBookmark(drag.bookmark, drag.currentSeconds)
    } else {
      onSeek(drag.bookmark.startSeconds, drag.bookmark.endSeconds)
    }
  }

  const activeRange = dragRange ?? (
    clipMark.inSeconds !== null && clipMark.outSeconds !== null && clipMark.outSeconds > clipMark.inSeconds
      ? { start: clipMark.inSeconds, end: clipMark.outSeconds }
      : null
  )

  return (
    <div className="relative mb-2">
      {/* Offscreen lightweight video decoder for hover frame preview thumbnails */}
      {sessionUrl && (
        <video
          ref={previewVideoRef}
          src={sessionUrl}
          muted
          playsInline
          preload="metadata"
          aria-hidden="true"
          tabIndex={-1}
          onSeeked={drawPreviewFrame}
          className="pointer-events-none absolute h-0 w-0 opacity-0"
        />
      )}

      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label="Video timeline"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={0}
        aria-valuetext={`00:00 of ${formatVideoTimestamp(duration)}`}
        className="group relative flex h-5 cursor-pointer items-center outline-none focus-visible:ring-2 focus-visible:ring-accent"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => {
          if (!scrubbingRef.current && !pinDragRef.current) setHoverPreview(null)
        }}
        onKeyDown={handleKeyDown}
      >
        {/* Hover preview card (frame thumbnail + timestamp + bookmark title) */}
        {hoverPreview && (
          <div
            ref={hoverCardRef}
            className="pointer-events-none absolute bottom-6 z-30 flex -translate-x-1/2 flex-col items-center overflow-hidden rounded-lg border border-white/15 bg-[#121218]/95 text-white shadow-xl backdrop-blur-md"
            style={{ left: `${Math.min(90, Math.max(10, hoverPreview.percent))}%` }}
          >
            <canvas
              ref={previewCanvasRef}
              width={160}
              height={90}
              className={cn(
                'block bg-black object-cover',
                thumbnailReady ? 'h-[78px] w-[138px]' : 'hidden'
              )}
            />
            <div className="flex max-w-[160px] flex-col items-center px-2 py-1 text-center">
              <span className="font-mono text-[11px] font-semibold tabular-nums leading-tight">
                {formatVideoTimestamp(hoverPreview.seconds)}
              </span>
              {hoverPreview.bookmarkTitle && (
                <span className="mt-0.5 max-w-[144px] truncate text-[10px] text-white/75">
                  {hoverPreview.bookmarkTitle}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Base rail — pure transform scaleY on hover (zero layout reflow) */}
        <div
          className={cn(
            'relative h-1.5 w-full overflow-visible rounded-full transition-transform duration-150 ease-fluid-out group-hover:scale-y-[1.35]',
            fullscreen ? 'bg-white/25' : 'bg-border-strong/75'
          )}
        >
          {/* Buffered fill */}
          <div
            ref={bufferedFillRef}
            className={cn(
              'absolute inset-0 origin-left rounded-full',
              fullscreen ? 'bg-white/30' : 'bg-foreground-muted/30'
            )}
            style={{ transform: 'scaleX(0)' }}
          />

          {/* Range bookmark highlights */}
          {duration > 0 && bookmarks.map((bookmark) => {
            if (bookmark.endSeconds === undefined || bookmark.endSeconds <= bookmark.startSeconds) return null
            const left = Math.min(100, (bookmark.startSeconds / duration) * 100)
            const width = Math.max(
              0.6,
              Math.min(100 - left, ((bookmark.endSeconds - bookmark.startSeconds) / duration) * 100)
            )
            return (
              <div
                key={`range-${bookmark.id}`}
                aria-hidden="true"
                className={cn('absolute inset-y-0 rounded-full', COLOR_STYLES[bookmark.color].range)}
                style={{ left: `${left}%`, width: `${width}%` }}
              />
            )
          })}

          {/* Active In/Out or Shift-drag clip selection */}
          {duration > 0 && activeRange && (
            <div
              aria-hidden="true"
              className="absolute inset-y-0 rounded-full bg-amber-400/75"
              style={{
                left: `${Math.min(100, (activeRange.start / duration) * 100)}%`,
                width: `${Math.max(0.8, ((activeRange.end - activeRange.start) / duration) * 100)}%`
              }}
            />
          )}

          {/* In-point marker when only In is marked */}
          {duration > 0 && clipMark.inSeconds !== null && (
            <div
              aria-hidden="true"
              className="absolute top-1/2 h-3 w-0.5 -translate-y-1/2 rounded-full bg-amber-400"
              style={{ left: `${Math.min(100, (clipMark.inSeconds / duration) * 100)}%` }}
            />
          )}

          {/* Played fill — GPU scaleX */}
          <div
            ref={progressFillRef}
            className="absolute inset-0 origin-left rounded-full bg-accent will-change-transform"
            style={{ transform: 'scaleX(0)' }}
          />
        </div>

        {/* Scrubber thumb — positioned on track via pure GPU translate3d */}
        <div
          ref={thumbRef}
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-0 -ml-1.5 h-3 w-3 rounded-full border-2 border-surface bg-accent shadow-sm transition-opacity duration-150 will-change-transform"
          style={{ transform: 'translate3d(0px, -50%, 0)' }}
        />

        {/* Clickable & draggable bookmark pins */}
        {duration > 0 && bookmarks.map((bookmark) => {
          const effectiveStart = draggingPin?.id === bookmark.id ? draggingPin.seconds : bookmark.startSeconds
          const left = Math.min(100, Math.max(0, (effectiveStart / duration) * 100))
          const active = bookmark.id === activeBookmarkId
          return (
            <button
              key={bookmark.id}
              type="button"
              data-bookmark-pin={bookmark.id}
              title={`${formatVideoTimeRange(bookmark.startSeconds, bookmark.endSeconds)}${bookmark.title ? ` — ${bookmark.title}` : ''} (drag to move)`}
              aria-label={`Jump to bookmark at ${formatVideoTimestamp(bookmark.startSeconds)}${bookmark.title ? `: ${bookmark.title}` : ''}`}
              className={cn(
                'absolute top-1/2 z-10 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border shadow-sm transition-transform hover:scale-125 active:cursor-grabbing',
                COLOR_STYLES[bookmark.color].pin,
                active && 'scale-125 ring-2 ring-accent'
              )}
              style={{ left: `${left}%` }}
              onPointerDown={(event) => handlePinPointerDown(event, bookmark)}
              onPointerMove={handlePinPointerMove}
              onPointerUp={handlePinPointerUp}
              onPointerCancel={handlePinPointerUp}
            />
          )
        })}
      </div>
    </div>
  )
})
