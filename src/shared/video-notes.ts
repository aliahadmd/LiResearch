import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import {
  VIDEO_BOOKMARK_COLORS,
  type VideoBookmark,
  type VideoBookmarkColor
} from './contracts'

export const VIDEO_NOTES_FOLDER_NAME = 'LiResearch Notes'
export const VIDEO_NOTES_ASSETS_FOLDER_NAME = 'assets'
export const VIDEO_NOTES_KIND = 'video-notes'
export const VIDEO_NOTES_SCHEMA_VERSION = 1

export interface ParsedVideoNotes {
  title?: string
  videoPath?: string
  videoDuration?: number
  bookmarks: VideoBookmark[]
}

export interface VideoMediaFragment {
  startSeconds: number
  endSeconds?: number
}

interface ParsedSection {
  kind: 'prose' | 'bookmark'
  raw: string
  bookmark?: VideoBookmark
}

const BOOKMARK_MARKER_PATTERN = /<!--\s*lr:bookmark\s+([^>]*?)\s*-->\s*$/
const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/
const HEADING_LINK_PATTERN = /^##\s+\[([^\]]+)\]\(([^)]+)\)(?:\s+[—–-]\s+(.*?))?(?:\s+<!--\s*lr:bookmark\s+[^>]*?-->)?\s*$/

function clampSeconds(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds < 0) return 0
  return Math.round(seconds * 1000) / 1000
}

function formatNumericSeconds(seconds: number): string {
  const clamped = clampSeconds(seconds)
  if (Math.abs(clamped - Math.round(clamped)) < 0.001) return String(Math.round(clamped))
  return clamped.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')
}

export function formatVideoTimestamp(seconds: number): string {
  const whole = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0))
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor((whole % 3600) / 60)
  const secs = whole % 60
  const mm = String(minutes).padStart(2, '0')
  const ss = String(secs).padStart(2, '0')
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`
}

export function formatVideoTimeRange(startSeconds: number, endSeconds?: number): string {
  const startLabel = formatVideoTimestamp(startSeconds)
  if (endSeconds !== undefined && Number.isFinite(endSeconds) && endSeconds > startSeconds) {
    return `${startLabel}–${formatVideoTimestamp(endSeconds)}`
  }
  return startLabel
}

export function parseVideoTimestampInput(input: string): number | null {
  const trimmed = input.trim()
  if (!trimmed) return null
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const value = Number(trimmed)
    return Number.isFinite(value) && value >= 0 ? clampSeconds(value) : null
  }
  const parts = trimmed.split(':')
  if (parts.length !== 2 && parts.length !== 3) return null
  const numericParts = parts.map((part, index) => {
    const isLast = index === parts.length - 1
    if (isLast ? !/^\d{1,2}(?:\.\d+)?$/.test(part) : !/^\d{1,3}$/.test(part)) return Number.NaN
    return Number(part)
  })
  if (numericParts.some((value) => !Number.isFinite(value) || value < 0)) return null
  if (parts.length === 2) {
    const [minutes, seconds] = numericParts as [number, number]
    if (seconds >= 60) return null
    return clampSeconds(minutes * 60 + seconds)
  }
  const [hours, minutes, seconds] = numericParts as [number, number, number]
  if (minutes >= 60 || seconds >= 60) return null
  return clampSeconds(hours * 3600 + minutes * 60 + seconds)
}

export function buildMediaTimeFragment(startSeconds: number, endSeconds?: number): string {
  const start = formatNumericSeconds(startSeconds)
  if (endSeconds !== undefined && Number.isFinite(endSeconds) && endSeconds > startSeconds) {
    return `#t=${start},${formatNumericSeconds(endSeconds)}`
  }
  return `#t=${start}`
}

export function parseMediaTimeFragment(fragment: string): VideoMediaFragment | null {
  const cleaned = fragment.trim().replace(/^#/, '')
  if (!cleaned) return null
  const params = cleaned.split('&')
  for (const param of params) {
    const match = /^t=(.+)$/i.exec(param.trim())
    if (!match) continue
    const rawRange = match[1]!.trim()
    const [rawStart, rawEnd, ...extra] = rawRange.split(',')
    if (extra.length > 0 || !rawStart) return null
    const startSeconds = parseVideoTimestampInput(rawStart)
    if (startSeconds === null) return null
    if (!rawEnd) return { startSeconds }
    const endSeconds = parseVideoTimestampInput(rawEnd)
    if (endSeconds === null || endSeconds <= startSeconds) return { startSeconds }
    return { startSeconds, endSeconds }
  }
  return null
}

export function encodeMarkdownRelativeHref(relativePosixPath: string): string {
  return relativePosixPath
    .split('/')
    .map((segment) => (segment === '' || segment === '.' || segment === '..' ? segment : encodeURIComponent(segment)))
    .join('/')
}

export function normalizeBookmarkColor(value: unknown): VideoBookmarkColor {
  return typeof value === 'string' && (VIDEO_BOOKMARK_COLORS as readonly string[]).includes(value)
    ? (value as VideoBookmarkColor)
    : 'default'
}

function sanitizeSingleLineTitle(title: string): string {
  return title.replace(/[\r\n]+/g, ' ').replaceAll('-->', '—>').trim()
}

function parseMarkerAttributes(raw: string): Record<string, string> {
  const result: Record<string, string> = {}
  const pattern = /([a-zA-Z0-9_-]+)=([^\s]+)/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(raw)) !== null) {
    result[match[1]!] = match[2]!
  }
  return result
}

function parseBookmarkHeading(line: string, fallbackIndex: number): Omit<VideoBookmark, 'body'> | null {
  const markerMatch = BOOKMARK_MARKER_PATTERN.exec(line)
  const linkMatch = HEADING_LINK_PATTERN.exec(line)
  if (!markerMatch && !linkMatch) return null

  const attrs = markerMatch ? parseMarkerAttributes(markerMatch[1]!) : {}
  const linkHref = linkMatch?.[2] ?? ''
  const hashIndex = linkHref.indexOf('#')
  const fragment = hashIndex >= 0 ? parseMediaTimeFragment(linkHref.slice(hashIndex)) : null
  const labelTimestamp = linkMatch?.[1] ? parseVideoTimestampInput(linkMatch[1].split(/[–-]/)[0] ?? '') : null

  const startFromAttr = attrs.t !== undefined ? Number(attrs.t) : Number.NaN
  const startSeconds = Number.isFinite(startFromAttr) && startFromAttr >= 0
    ? clampSeconds(startFromAttr)
    : fragment?.startSeconds ?? labelTimestamp
  if (startSeconds === null || startSeconds === undefined) return null

  const endFromAttr = attrs.end !== undefined ? Number(attrs.end) : Number.NaN
  const rawEnd = Number.isFinite(endFromAttr) && endFromAttr > startSeconds
    ? clampSeconds(endFromAttr)
    : fragment?.endSeconds
  const endSeconds = rawEnd !== undefined && rawEnd > startSeconds ? rawEnd : undefined

  const lineWithoutMarker = markerMatch ? line.slice(0, markerMatch.index).trimEnd() : line.trimEnd()
  let title = ''
  if (linkMatch) {
    title = (linkMatch[3] ?? '').trim()
  } else {
    title = lineWithoutMarker.replace(/^##\s+/, '').trim()
  }

  const id = attrs.id && /^[a-zA-Z0-9_-]{1,64}$/.test(attrs.id)
    ? attrs.id
    : `bm_${Math.round(startSeconds * 1000)}_${fallbackIndex}`

  return {
    id,
    startSeconds,
    ...(endSeconds !== undefined ? { endSeconds } : {}),
    title,
    color: normalizeBookmarkColor(attrs.color)
  }
}

export function extractVideoNotesFrontmatter(markdown: string): {
  rawFrontmatter: string | null
  data: Record<string, unknown>
  body: string
} {
  const normalized = markdown.replace(/\r\n/g, '\n')
  const match = FRONTMATTER_PATTERN.exec(normalized)
  if (!match) {
    return { rawFrontmatter: null, data: {}, body: normalized }
  }
  let data: Record<string, unknown> = {}
  try {
    const parsed: unknown = parseYaml(match[1]!)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      data = parsed as Record<string, unknown>
    }
  } catch {
    data = {}
  }
  return {
    rawFrontmatter: match[1]!,
    data,
    body: normalized.slice(match[0].length)
  }
}

function splitBodySections(body: string): ParsedSection[] {
  const lines = body.split('\n')
  const sections: ParsedSection[] = []
  let currentLines: string[] = []
  let currentBookmarkMeta: Omit<VideoBookmark, 'body'> | null = null
  let inFence: { char: '`' | '~'; length: number } | null = null
  let fallbackIndex = 0

  const flush = (): void => {
    if (currentLines.length === 0) return
    const raw = currentLines.join('\n')
    if (currentBookmarkMeta) {
      const bodyLines = currentLines.slice(1)
      const noteBody = bodyLines.join('\n').trim()
      sections.push({
        kind: 'bookmark',
        raw,
        bookmark: {
          ...currentBookmarkMeta,
          body: noteBody
        }
      })
    } else {
      sections.push({ kind: 'prose', raw })
    }
    currentLines = []
    currentBookmarkMeta = null
  }

  for (const line of lines) {
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line)
    if (fenceMatch) {
      const marker = fenceMatch[1]!
      const char = marker[0] as '`' | '~'
      if (!inFence) {
        inFence = { char, length: marker.length }
      } else if (inFence.char === char && marker.length >= inFence.length && /^\s*$/.test(line.slice(fenceMatch[0].length))) {
        inFence = null
      }
    }

    if (!inFence && /^#{1,2}\s+/.test(line)) {
      const bookmarkMeta = line.startsWith('## ') ? parseBookmarkHeading(line, fallbackIndex) : null
      if (bookmarkMeta) {
        flush()
        fallbackIndex += 1
        currentBookmarkMeta = bookmarkMeta
        currentLines = [line]
        continue
      }
      if (currentBookmarkMeta) {
        flush()
      }
    }
    currentLines.push(line)
  }
  flush()
  return sections
}

export function parseVideoNotesMarkdown(markdown: string): ParsedVideoNotes {
  const { data, body } = extractVideoNotesFrontmatter(markdown)
  const sections = splitBodySections(body)
  const bookmarks = sections
    .filter((section): section is ParsedSection & { bookmark: VideoBookmark } => section.kind === 'bookmark' && Boolean(section.bookmark))
    .map((section) => section.bookmark)

  return {
    title: typeof data.title === 'string' ? data.title : undefined,
    videoPath: typeof data.video === 'string' ? data.video : undefined,
    videoDuration: typeof data.video_duration === 'number' && Number.isFinite(data.video_duration)
      ? data.video_duration
      : undefined,
    bookmarks
  }
}

export function formatBookmarkSection(
  bookmark: VideoBookmark,
  relativeVideoHref: string
): string {
  const start = clampSeconds(bookmark.startSeconds)
  const end = bookmark.endSeconds !== undefined && bookmark.endSeconds > start
    ? clampSeconds(bookmark.endSeconds)
    : undefined
  const label = formatVideoTimeRange(start, end)
  const encodedHref = `${encodeMarkdownRelativeHref(relativeVideoHref)}${buildMediaTimeFragment(start, end)}`
  const cleanTitle = sanitizeSingleLineTitle(bookmark.title)
  const markerParts = [
    `id=${bookmark.id}`,
    `t=${formatNumericSeconds(start)}`,
    ...(end !== undefined ? [`end=${formatNumericSeconds(end)}`] : []),
    ...(bookmark.color !== 'default' ? [`color=${bookmark.color}`] : [])
  ]
  const titleSuffix = cleanTitle ? ` — ${cleanTitle}` : ''
  const heading = `## [${label}](${encodedHref})${titleSuffix} <!-- lr:bookmark ${markerParts.join(' ')} -->`
  const cleanBody = bookmark.body.replace(/\r\n/g, '\n').trim()
  return cleanBody ? `${heading}\n\n${cleanBody}` : heading
}

function serializeFrontmatter(data: Record<string, unknown>): string {
  const yamlText = stringifyYaml(data, { lineWidth: 0 }).trimEnd()
  return `---\n${yamlText}\n---`
}

function todayIsoDate(now = new Date()): string {
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function createInitialVideoNotesMarkdown(options: {
  videoName: string
  videoProjectRelativePath: string
  relativeVideoHref: string
  videoDuration?: number
  now?: Date
}): string {
  const stem = options.videoName.replace(/\.[^.]+$/, '') || options.videoName
  const title = `${stem} — Video Notes`
  const today = todayIsoDate(options.now)
  const frontmatter: Record<string, unknown> = {
    title,
    liresearch_kind: VIDEO_NOTES_KIND,
    liresearch_schema: VIDEO_NOTES_SCHEMA_VERSION,
    video: options.videoProjectRelativePath,
    ...(options.videoDuration !== undefined && Number.isFinite(options.videoDuration) && options.videoDuration > 0
      ? { video_duration: clampSeconds(options.videoDuration) }
      : {}),
    created: today,
    updated: today
  }
  const encodedSourceHref = encodeMarkdownRelativeHref(options.relativeVideoHref)
  const durationSuffix = options.videoDuration !== undefined && Number.isFinite(options.videoDuration) && options.videoDuration > 0
    ? ` · \`${formatVideoTimestamp(options.videoDuration)}\``
    : ''
  return [
    serializeFrontmatter(frontmatter),
    '',
    `# ${title}`,
    '',
    '> [!NOTE] Source video',
    `> [${options.videoProjectRelativePath}](${encodedSourceHref})${durationSuffix}`,
    ''
  ].join('\n')
}

function joinSections(sections: ParsedSection[]): string {
  const nonEmpty = sections
    .map((section) => section.raw.trim())
    .filter((chunk) => chunk.length > 0)
  return nonEmpty.length > 0 ? `${nonEmpty.join('\n\n')}\n` : ''
}

export function upsertVideoBookmarkInMarkdown(options: {
  existingMarkdown?: string
  videoName: string
  videoProjectRelativePath: string
  relativeVideoHref: string
  bookmark: VideoBookmark
  videoDuration?: number
  now?: Date
}): string {
  const baseMarkdown = options.existingMarkdown && options.existingMarkdown.trim().length > 0
    ? options.existingMarkdown
    : createInitialVideoNotesMarkdown({
        videoName: options.videoName,
        videoProjectRelativePath: options.videoProjectRelativePath,
        relativeVideoHref: options.relativeVideoHref,
        videoDuration: options.videoDuration,
        now: options.now
      })

  const { data, body } = extractVideoNotesFrontmatter(baseMarkdown)
  const nextFrontmatter: Record<string, unknown> = {
    ...data,
    liresearch_kind: data.liresearch_kind ?? VIDEO_NOTES_KIND,
    liresearch_schema: data.liresearch_schema ?? VIDEO_NOTES_SCHEMA_VERSION,
    video: options.videoProjectRelativePath,
    ...(options.videoDuration !== undefined && Number.isFinite(options.videoDuration) && options.videoDuration > 0
      ? { video_duration: clampSeconds(options.videoDuration) }
      : {}),
    updated: todayIsoDate(options.now)
  }

  const sections = splitBodySections(body)
  const formatted = formatBookmarkSection(options.bookmark, options.relativeVideoHref)
  const nextSection: ParsedSection = {
    kind: 'bookmark',
    raw: formatted,
    bookmark: options.bookmark
  }

  const existingIndex = sections.findIndex(
    (section) => section.kind === 'bookmark' && section.bookmark?.id === options.bookmark.id
  )

  if (existingIndex >= 0) {
    const existingStart = sections[existingIndex]!.bookmark!.startSeconds
    if (Math.abs(existingStart - options.bookmark.startSeconds) < 0.001) {
      sections[existingIndex] = nextSection
    } else {
      sections.splice(existingIndex, 1)
      insertBookmarkChronologically(sections, nextSection)
    }
  } else {
    insertBookmarkChronologically(sections, nextSection)
  }

  const serializedBody = joinSections(sections)
  return `${serializeFrontmatter(nextFrontmatter)}\n\n${serializedBody}`
}

function insertBookmarkChronologically(sections: ParsedSection[], nextSection: ParsedSection): void {
  const targetTime = nextSection.bookmark!.startSeconds
  const firstLaterIndex = sections.findIndex(
    (section) => section.kind === 'bookmark' && (section.bookmark?.startSeconds ?? 0) > targetTime
  )
  if (firstLaterIndex >= 0) {
    sections.splice(firstLaterIndex, 0, nextSection)
    return
  }
  let lastBookmarkIndex = -1
  for (let index = sections.length - 1; index >= 0; index -= 1) {
    if (sections[index]!.kind === 'bookmark') {
      lastBookmarkIndex = index
      break
    }
  }
  if (lastBookmarkIndex >= 0) {
    sections.splice(lastBookmarkIndex + 1, 0, nextSection)
    return
  }
  sections.push(nextSection)
}

export function deleteVideoBookmarkInMarkdown(options: {
  existingMarkdown: string
  bookmarkId: string
  now?: Date
}): string {
  const { data, body } = extractVideoNotesFrontmatter(options.existingMarkdown)
  const sections = splitBodySections(body).filter(
    (section) => !(section.kind === 'bookmark' && section.bookmark?.id === options.bookmarkId)
  )
  const nextFrontmatter: Record<string, unknown> = {
    ...data,
    updated: todayIsoDate(options.now)
  }
  const serializedBody = joinSections(sections)
  if (Object.keys(data).length === 0) return serializedBody
  return `${serializeFrontmatter(nextFrontmatter)}\n\n${serializedBody}`
}

function sanitizeFilenameSegment(input: string): string {
  const cleaned = input
    .trim()
    .replace(/[\\/:*?"<>|\0]+/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
    .trim()
  return cleaned || 'video'
}

export function computeVideoNoteFilename(
  videoRelativePosixPath: string,
  occupiedLowercaseNames: ReadonlySet<string>
): string {
  const segments = videoRelativePosixPath.split('/').filter(Boolean)
  const filename = segments[segments.length - 1] ?? 'video'
  const rawStem = filename.replace(/\.[^.]+$/, '') || filename
  const stem = sanitizeFilenameSegment(rawStem)
  const folders = segments.slice(0, -1).map(sanitizeFilenameSegment).filter(Boolean)

  const direct = `${stem}.md`
  if (!occupiedLowercaseNames.has(direct.toLowerCase())) return direct

  for (let depth = 1; depth <= folders.length; depth += 1) {
    const prefix = folders.slice(folders.length - depth).join('-')
    const candidate = `${prefix} — ${stem}.md`
    if (!occupiedLowercaseNames.has(candidate.toLowerCase())) return candidate
  }

  for (let suffix = 2; suffix < 10_000; suffix += 1) {
    const candidate = `${stem} (${suffix}).md`
    if (!occupiedLowercaseNames.has(candidate.toLowerCase())) return candidate
  }
  return `${stem}-${Date.now()}.md`
}

export function buildFrameAssetFilename(videoName: string, timestampSeconds: number): string {
  const stem = sanitizeFilenameSegment(videoName.replace(/\.[^.]+$/, '') || 'video')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'video'
  const stamp = formatVideoTimestamp(timestampSeconds).replaceAll(':', '-')
  const ms = String(Math.floor((clampSeconds(timestampSeconds) % 1) * 1000)).padStart(3, '0')
  return `${stem}-${stamp}-${ms}.png`
}

export interface SubtitleCue {
  id: string
  startSeconds: number
  endSeconds: number
  text: string
}

function formatVttTimestamp(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0)
  const totalMs = Math.round(safe * 1000)
  const hours = Math.floor(totalMs / 3_600_000)
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000)
  const secs = Math.floor((totalMs % 60_000) / 1000)
  const ms = totalMs % 1000
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`
}

function parseSubtitleCueTime(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.')
  const match = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?$/.exec(cleaned)
  if (!match) return null
  const hours = match[1] ? Number(match[1]) : 0
  const minutes = Number(match[2]!)
  const seconds = Number(match[3]!)
  const millis = match[4] ? Number(match[4].padEnd(3, '0')) : 0
  if (minutes >= 60 || seconds >= 60) return null
  return clampSeconds(hours * 3600 + minutes * 60 + seconds + millis / 1000)
}

export function convertSrtToWebVtt(srt: string): string {
  const normalized = srt.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim()
  if (!normalized) return 'WEBVTT\n'
  if (/^WEBVTT(?:\s|$)/u.test(normalized)) return `${normalized}\n`

  const blocks = normalized.split(/\n{2,}/)
  const outBlocks: string[] = []
  const timePattern = /^(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})(.*)$/

  for (const block of blocks) {
    const lines = block.split('\n').map((line) => line.trimEnd())
    const timeLineIndex = lines.findIndex((line) => timePattern.test(line.trim()))
    if (timeLineIndex < 0) continue
    const match = timePattern.exec(lines[timeLineIndex]!.trim())
    if (!match) continue
    const start = match[1]!.replace(',', '.')
    const end = match[2]!.replace(',', '.')
    const settings = match[3] ?? ''
    const payload = lines.slice(timeLineIndex + 1).join('\n').trim()
    if (!payload) continue
    outBlocks.push(`${start} --> ${end}${settings}\n${payload}`)
  }

  return outBlocks.length > 0 ? `WEBVTT\n\n${outBlocks.join('\n\n')}\n` : 'WEBVTT\n'
}

function stripCueMarkup(text: string): string {
  return text
    .replace(/<\d{1,2}:\d{2}(?::\d{2})?\.\d{1,3}>/g, '')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function parseWebVttCues(vtt: string): SubtitleCue[] {
  const normalized = vtt.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const blocks = normalized.split(/\n{2,}/)
  const cues: SubtitleCue[] = []
  let index = 0

  for (const rawBlock of blocks) {
    const trimmed = rawBlock.trim()
    if (!trimmed) continue
    if (/^(?:WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/u.test(trimmed)) continue

    const lines = trimmed.split('\n')
    const timingIndex = lines.findIndex((line) => line.includes('-->'))
    if (timingIndex < 0) continue
    const timingLine = lines[timingIndex]!
    const [rawStart, rawEndPart] = timingLine.split('-->')
    if (!rawStart || !rawEndPart) continue
    const rawEnd = rawEndPart.trim().split(/\s+/)[0] ?? ''
    const startSeconds = parseSubtitleCueTime(rawStart)
    const endSeconds = parseSubtitleCueTime(rawEnd)
    if (startSeconds === null || endSeconds === null || endSeconds < startSeconds) continue

    const text = stripCueMarkup(lines.slice(timingIndex + 1).join(' '))
    if (!text) continue
    cues.push({
      id: `cue_${index}_${Math.round(startSeconds * 1000)}`,
      startSeconds,
      endSeconds,
      text
    })
    index += 1
  }

  return cues
}

export function shiftWebVttTimestamps(vtt: string, offsetSeconds: number): string {
  if (!Number.isFinite(offsetSeconds) || Math.abs(offsetSeconds) < 0.001) return vtt
  const normalized = vtt.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const timingPattern = /^((?:\d{1,3}:)?\d{1,2}:\d{1,2}(?:[.,]\d{1,3})?)\s*-->\s*((?:\d{1,3}:)?\d{1,2}:\d{1,2}(?:[.,]\d{1,3})?)(.*)$/
  return normalized
    .split('\n')
    .map((line) => {
      const match = timingPattern.exec(line.trim())
      if (!match) return line
      const start = parseSubtitleCueTime(match[1]!)
      const end = parseSubtitleCueTime(match[2]!)
      if (start === null || end === null) return line
      const shiftedStart = Math.max(0, start + offsetSeconds)
      const shiftedEnd = Math.max(shiftedStart + 0.05, end + offsetSeconds)
      return `${formatVttTimestamp(shiftedStart)} --> ${formatVttTimestamp(shiftedEnd)}${match[3] ?? ''}`
    })
    .join('\n')
}

export function buildVideoTimestampMarkdownLink(
  videoLinkPath: string,
  startSeconds: number,
  endSeconds?: number,
  label?: string
): string {
  const encodedHref = encodeMarkdownRelativeHref(videoLinkPath)
  const fragment = buildMediaTimeFragment(startSeconds, endSeconds)
  const linkLabel = label?.trim() || formatVideoTimeRange(startSeconds, endSeconds)
  return `[${linkLabel}](${encodedHref}${fragment})`
}

export function formatChaptersAsYouTube(bookmarks: readonly VideoBookmark[]): string {
  return [...bookmarks]
    .sort((left, right) => left.startSeconds - right.startSeconds)
    .map((bookmark) => {
      const stamp = formatVideoTimestamp(bookmark.startSeconds)
      const label = bookmark.title.trim() || bookmark.body.split('\n')[0]?.trim() || 'Bookmark'
      return `${stamp} ${label}`
    })
    .join('\n')
}

export function formatChaptersAsWebVtt(
  bookmarks: readonly VideoBookmark[],
  videoDuration?: number
): string {
  const sorted = [...bookmarks].sort((left, right) => left.startSeconds - right.startSeconds)
  if (sorted.length === 0) return 'WEBVTT\n'
  const blocks = sorted.map((bookmark, index) => {
    const nextStart = sorted[index + 1]?.startSeconds
    const fallbackEnd = videoDuration && videoDuration > bookmark.startSeconds
      ? videoDuration
      : bookmark.startSeconds + 5
    const endSeconds = bookmark.endSeconds && bookmark.endSeconds > bookmark.startSeconds
      ? bookmark.endSeconds
      : nextStart !== undefined && nextStart > bookmark.startSeconds
        ? nextStart
        : fallbackEnd
    const title = bookmark.title.trim() || `Chapter ${index + 1}`
    return `${formatVttTimestamp(bookmark.startSeconds)} --> ${formatVttTimestamp(endSeconds)}\n${title}`
  })
  return `WEBVTT\n\n${blocks.join('\n\n')}\n`
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`
  }
  return value
}

export function formatBookmarksAsCsv(bookmarks: readonly VideoBookmark[]): string {
  const header = ['Start', 'End', 'StartSeconds', 'EndSeconds', 'Category', 'Title', 'Note'].join(',')
  const rows = [...bookmarks]
    .sort((left, right) => left.startSeconds - right.startSeconds)
    .map((bookmark) => [
      formatVideoTimestamp(bookmark.startSeconds),
      bookmark.endSeconds !== undefined ? formatVideoTimestamp(bookmark.endSeconds) : '',
      String(bookmark.startSeconds),
      bookmark.endSeconds !== undefined ? String(bookmark.endSeconds) : '',
      bookmark.color,
      bookmark.title,
      bookmark.body
    ].map(escapeCsvCell).join(','))
  return `${header}\n${rows.join('\n')}\n`
}
