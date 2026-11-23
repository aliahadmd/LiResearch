import { describe, expect, it } from 'vitest'
import {
  buildFrameAssetFilename,
  buildMediaTimeFragment,
  buildVideoTimestampMarkdownLink,
  computeVideoNoteFilename,
  convertSrtToWebVtt,
  createInitialVideoNotesMarkdown,
  deleteVideoBookmarkInMarkdown,
  formatBookmarksAsCsv,
  formatChaptersAsWebVtt,
  formatChaptersAsYouTube,
  formatVideoTimeRange,
  formatVideoTimestamp,
  parseMediaTimeFragment,
  parseVideoNotesMarkdown,
  parseVideoTimestampInput,
  parseWebVttCues,
  shiftWebVttTimestamps,
  upsertVideoBookmarkInMarkdown
} from '@shared/video-notes'

describe('video notes timestamp and fragment helpers', () => {
  it('formats and parses timestamps and clip ranges accurately', () => {
    expect(formatVideoTimestamp(0)).toBe('00:00')
    expect(formatVideoTimestamp(65)).toBe('01:05')
    expect(formatVideoTimestamp(3723)).toBe('1:02:03')
    expect(formatVideoTimeRange(725, 768)).toBe('12:05–12:48')
    expect(formatVideoTimeRange(725)).toBe('12:05')

    expect(parseVideoTimestampInput('04:12')).toBe(252)
    expect(parseVideoTimestampInput('1:02:03.5')).toBe(3723.5)
    expect(parseVideoTimestampInput('90')).toBe(90)
    expect(parseVideoTimestampInput('04:75')).toBeNull()
    expect(parseVideoTimestampInput('not-a-time')).toBeNull()
  })

  it('builds and parses W3C media fragment #t= ranges', () => {
    expect(buildMediaTimeFragment(252)).toBe('#t=252')
    expect(buildMediaTimeFragment(252.4, 290.25)).toBe('#t=252.4,290.25')
    expect(parseMediaTimeFragment('#t=252')).toEqual({ startSeconds: 252 })
    expect(parseMediaTimeFragment('#t=725,768.5')).toEqual({ startSeconds: 725, endSeconds: 768.5 })
    expect(parseMediaTimeFragment('#t=04:12,05:00')).toEqual({ startSeconds: 252, endSeconds: 300 })
    expect(parseMediaTimeFragment('#section-heading')).toBeNull()
  })

  it('disambiguates colliding video note filenames using parent subfolder slugs', () => {
    expect(computeVideoNoteFilename('interviews/day-1/session.mp4', new Set())).toBe('session.md')
    expect(
      computeVideoNoteFilename('lectures/week-2/session.mp4', new Set(['session.md']))
    ).toBe('week-2 — session.md')
    expect(
      computeVideoNoteFilename(
        'lectures/week-2/session.mp4',
        new Set(['session.md', 'week-2 — session.md'])
      )
    ).toBe('lectures-week-2 — session.md')
    expect(
      computeVideoNoteFilename(
        'session.mp4',
        new Set(['session.md'])
      )
    ).toBe('session (2).md')
  })

  it('creates filesystem-safe frame asset filenames', () => {
    expect(buildFrameAssetFilename('Field Interview #1.mp4', 252.4)).toBe('field-interview-1-04-12-400.png')
  })
})

describe('structured Markdown video notes round-trip', () => {
  const fixedNow = new Date('2026-11-23T12:00:00Z')

  it('creates initial frontmatter, inserts bookmarks chronologically, edits in place, and preserves user prose', () => {
    const initial = createInitialVideoNotesMarkdown({
      videoName: 'Session 01.mp4',
      videoProjectRelativePath: 'interviews/day-1/Session 01.mp4',
      relativeVideoHref: '../interviews/day-1/Session 01.mp4',
      videoDuration: 1842.5,
      now: fixedNow
    })
    const withManualProse = `${initial}\n## Summary\n\nOverall context written manually before bookmarks.\n`

    const afterFirst = upsertVideoBookmarkInMarkdown({
      existingMarkdown: withManualProse,
      videoName: 'Session 01.mp4',
      videoProjectRelativePath: 'interviews/day-1/Session 01.mp4',
      relativeVideoHref: '../interviews/day-1/Session 01.mp4',
      videoDuration: 1842.5,
      now: fixedNow,
      bookmark: {
        id: 'bm_late',
        startSeconds: 725,
        endSeconds: 768,
        title: 'Key quote',
        body: '> "We relocated in wave two."\n\n```md\n## Not a bookmark heading\n```',
        color: 'amber'
      }
    })

    const afterSecond = upsertVideoBookmarkInMarkdown({
      existingMarkdown: afterFirst,
      videoName: 'Session 01.mp4',
      videoProjectRelativePath: 'interviews/day-1/Session 01.mp4',
      relativeVideoHref: '../interviews/day-1/Session 01.mp4',
      videoDuration: 1842.5,
      now: fixedNow,
      bookmark: {
        id: 'bm_early',
        startSeconds: 252,
        title: 'Methodology caveat',
        body: '- Check `Survey results.xlsx`',
        color: 'indigo'
      }
    })

    const parsed = parseVideoNotesMarkdown(afterSecond)
    expect(parsed.videoPath).toBe('interviews/day-1/Session 01.mp4')
    expect(parsed.videoDuration).toBe(1842.5)
    expect(parsed.bookmarks.map((item) => item.id)).toEqual(['bm_early', 'bm_late'])
    expect(parsed.bookmarks[0]).toMatchObject({
      id: 'bm_early',
      startSeconds: 252,
      title: 'Methodology caveat',
      color: 'indigo',
      body: '- Check `Survey results.xlsx`'
    })
    expect(parsed.bookmarks[1]).toMatchObject({
      id: 'bm_late',
      startSeconds: 725,
      endSeconds: 768,
      title: 'Key quote',
      color: 'amber'
    })
    // Code fence containing `## ` stays inside bm_late instead of splitting.
    expect(parsed.bookmarks[1]?.body).toContain('## Not a bookmark heading')
    // Encodes spaces in Markdown link destination cleanly.
    expect(afterSecond).toContain('[04:12](../interviews/day-1/Session%2001.mp4#t=252)')
    expect(afterSecond).toContain('[12:05–12:48](../interviews/day-1/Session%2001.mp4#t=725,768)')
    // Preserves manual non-bookmark prose.
    expect(afterSecond).toContain('## Summary\n\nOverall context written manually before bookmarks.')

    const afterDelete = deleteVideoBookmarkInMarkdown({
      existingMarkdown: afterSecond,
      bookmarkId: 'bm_early',
      now: fixedNow
    })
    const parsedAfterDelete = parseVideoNotesMarkdown(afterDelete)
    expect(parsedAfterDelete.bookmarks.map((item) => item.id)).toEqual(['bm_late'])
    expect(afterDelete).toContain('Overall context written manually before bookmarks.')
  })

  it('parses hand-typed timestamp headings even without lr:bookmark HTML comment metadata', () => {
    const handWritten = [
      '---',
      'video: "lecture.mp4"',
      '---',
      '',
      '## [01:30](../lecture.mp4#t=90) — Hand typed note',
      '',
      'Typed directly in Markdown.'
    ].join('\n')
    const parsed = parseVideoNotesMarkdown(handWritten)
    expect(parsed.bookmarks).toHaveLength(1)
    expect(parsed.bookmarks[0]).toMatchObject({
      startSeconds: 90,
      title: 'Hand typed note',
      body: 'Typed directly in Markdown.',
      color: 'default'
    })
  })

  it('converts SRT to WebVTT, parses structured transcript cues, and exports chapters', () => {
    const srt = [
      '1',
      '00:00:01,250 --> 00:00:04,500',
      '<i>Hello</i> world!',
      '',
      '2',
      '00:01:02,000 --> 00:01:08,200',
      'Second line of',
      'transcript.'
    ].join('\r\n')

    const vtt = convertSrtToWebVtt(srt)
    expect(vtt).toMatch(/^WEBVTT\n\n00:00:01\.250 --> 00:00:04\.500/u)

    const cues = parseWebVttCues(vtt)
    expect(cues).toHaveLength(2)
    expect(cues[0]).toMatchObject({ startSeconds: 1.25, endSeconds: 4.5, text: 'Hello world!' })
    expect(cues[1]).toMatchObject({ startSeconds: 62, endSeconds: 68.2, text: 'Second line of transcript.' })

    expect(buildVideoTimestampMarkdownLink('../clips/demo 1.mp4', 75, 95)).toBe(
      '[01:15–01:35](../clips/demo%201.mp4#t=75,95)'
    )

    const bookmarks = [
      { id: 'b2', startSeconds: 90, title: 'Summary', body: 'Wrap up, "final"', color: 'indigo' as const },
      { id: 'b1', startSeconds: 15, endSeconds: 40, title: 'Intro', body: 'Opening note', color: 'default' as const }
    ]
    expect(formatChaptersAsYouTube(bookmarks)).toBe('00:15 Intro\n01:30 Summary')
    expect(formatChaptersAsWebVtt(bookmarks, 180)).toContain('00:00:15.000 --> 00:00:40.000\nIntro')
    expect(formatChaptersAsWebVtt(bookmarks, 180)).toContain('00:01:30.000 --> 00:03:00.000\nSummary')
    const csv = formatBookmarksAsCsv(bookmarks)
    expect(csv).toContain('Start,End,StartSeconds,EndSeconds,Category,Title,Note')
    expect(csv).toContain('"Wrap up, ""final"""')
  })

  it('shifts WebVTT cue timestamps forward and backward while clamping negative times to zero', () => {
    const vtt = [
      'WEBVTT',
      '',
      '00:00:01.000 --> 00:00:03.500 align:start',
      'First cue',
      '',
      '01:02.250 --> 01:05.000',
      'Second cue'
    ].join('\n')

    expect(shiftWebVttTimestamps(vtt, 0)).toBe(vtt)

    const delayed = shiftWebVttTimestamps(vtt, 1.5)
    expect(delayed).toContain('00:00:02.500 --> 00:00:05.000 align:start')
    expect(delayed).toContain('00:01:03.750 --> 00:01:06.500')

    const advanced = shiftWebVttTimestamps(vtt, -2)
    expect(advanced).toContain('00:00:00.000 --> 00:00:01.500 align:start')
    expect(advanced).toContain('00:01:00.250 --> 00:01:03.000')
  })
})
