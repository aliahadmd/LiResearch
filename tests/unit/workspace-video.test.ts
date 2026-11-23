import { access, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AppDatabase } from '@main/services/database'
import { WorkspaceService } from '@main/services/workspace'
import { ALL_PROJECT_DOCUMENT_KINDS } from '@shared/documents'
import { VIDEO_NOTES_FOLDER_NAME } from '@shared/video-notes'

const created: string[] = []
const services: WorkspaceService[] = []
const databases: AppDatabase[] = []

// Minimal valid ISO-BMFF header (`ftypisom`) and EBML header (`1A 45 DF A3`).
const MINIMAL_MP4 = Buffer.from([
  0x00, 0x00, 0x00, 0x18,
  0x66, 0x74, 0x79, 0x70, // ftyp
  0x69, 0x73, 0x6f, 0x6d, // isom
  0x00, 0x00, 0x02, 0x00,
  0x69, 0x73, 0x6f, 0x6d,
  0x6d, 0x70, 0x34, 0x31
])
const MINIMAL_WEBM = Buffer.from([
  0x1a, 0x45, 0xdf, 0xa3, // EBML
  0x9f, 0x42, 0x86, 0x81,
  0x01, 0x42, 0xf7, 0x81,
  0x01, 0x42, 0xf2, 0x81
])
const TINY_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

afterEach(async () => {
  await Promise.all(services.splice(0).map((service) => service.close()))
  for (const db of databases.splice(0)) db.close()
  await Promise.all(created.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function createHarness(): Promise<{
  rootDir: string
  projectDir: string
  database: AppDatabase
  workspace: WorkspaceService
}> {
  const rootDir = await realpath(await mkdtemp(join(tmpdir(), 'liresearch-video-ws-')))
  created.push(rootDir)
  const userDataDir = join(rootDir, 'user-data')
  const projectDir = join(rootDir, 'Research Project')
  await Promise.all([mkdir(userDataDir, { recursive: true }), mkdir(projectDir, { recursive: true })])

  const database = new AppDatabase(userDataDir)
  databases.push(database)
  const env = database.createEnvironment('Research')
  const workspace = new WorkspaceService(database, () => undefined)
  services.push(workspace)
  await workspace.activateEnvironment(env.id)
  return { rootDir, projectDir, database, workspace }
}

describe('WorkspaceService video player and project-root Markdown bookmark notes', () => {
  it('stores notes in <ProjectRoot>/LiResearch Notes/ even when the video lives in a nested subfolder', async () => {
    const { projectDir, workspace } = await createHarness()
    const nestedDir = join(projectDir, 'interviews', 'day-1')
    await mkdir(nestedDir, { recursive: true })
    const videoPath = join(nestedDir, 'session-01.mp4')
    await writeFile(videoPath, MINIMAL_MP4)
    await writeFile(join(nestedDir, 'session-01.vtt'), 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello world\n')

    const snapshot = await workspace.addProjectPath(projectDir, {
      scopeMode: 'all',
      includePaths: [],
      excludePatterns: [],
      enabledDocumentKinds: [...ALL_PROJECT_DOCUMENT_KINDS],
      pinned: false
    })
    const project = snapshot.projects[0]!

    const opened = await workspace.openDocument({
      kind: 'project',
      projectId: project.id,
      relativePath: 'interviews/day-1/session-01.mp4'
    })
    expect(opened.documentKind).toBe('video')

    // Lazy creation: reading notes before any bookmark must NOT create LiResearch Notes/ on disk.
    const initialNotes = await workspace.getVideoNotes(opened.id)
    expect(initialNotes.exists).toBe(false)
    expect(initialNotes.noteRelativePath).toBe(`${VIDEO_NOTES_FOLDER_NAME}/session-01.md`)
    expect(initialNotes.subtitleVtt).toContain('WEBVTT')
    await expect(access(join(projectDir, VIDEO_NOTES_FOLDER_NAME))).rejects.toThrow()

    // Saving the first bookmark creates <ProjectRoot>/LiResearch Notes/session-01.md (NOT in interviews/day-1/).
    const saved = await workspace.saveVideoBookmark({
      fileId: opened.id,
      videoDuration: 620,
      bookmark: {
        startSeconds: 125,
        endSeconds: 150,
        title: 'Key finding',
        body: 'Important insight from **participant 1**.',
        color: 'amber'
      }
    })
    expect(saved.exists).toBe(true)
    expect(saved.bookmarks).toHaveLength(1)
    expect(saved.noteFullPath).toBe(join(projectDir, VIDEO_NOTES_FOLDER_NAME, 'session-01.md'))
    await expect(access(join(nestedDir, 'session-01.md'))).rejects.toThrow()

    const diskContent = await readFile(saved.noteFullPath, 'utf8')
    expect(diskContent).toContain('video: interviews/day-1/session-01.mp4')
    expect(diskContent).toContain('[02:05–02:30](../interviews/day-1/session-01.mp4#t=125,150)')
    expect(diskContent).toContain('Important insight from **participant 1**.')

    // Opening the notes document and clicking the relative #t= link back resolves the video.
    const notesDoc = await workspace.openVideoNotesDocument(opened.id)
    expect(notesDoc.documentKind).toBe('markdown')
    const reopenedVideo = await workspace.openRelativeDocument(
      notesDoc.id,
      '../interviews/day-1/session-01.mp4#t=125,150'
    )
    expect(reopenedVideo.id).toBe(opened.id)
    expect(reopenedVideo.documentKind).toBe('video')

    // Renaming the Markdown note file inside LiResearch Notes/ preserves binding via YAML frontmatter.
    const renamedNotePath = join(projectDir, VIDEO_NOTES_FOLDER_NAME, 'Participant 01 Analysis.md')
    await rename(saved.noteFullPath, renamedNotePath)
    const afterRename = await workspace.getVideoNotes(opened.id)
    expect(afterRename.exists).toBe(true)
    expect(afterRename.noteFullPath).toBe(renamedNotePath)
    expect(afterRename.bookmarks).toHaveLength(1)
  })

  it('disambiguates colliding video names from different subfolders inside LiResearch Notes/', async () => {
    const { projectDir, workspace } = await createHarness()
    await mkdir(join(projectDir, 'interviews', 'day-1'), { recursive: true })
    await mkdir(join(projectDir, 'lectures', 'week-2'), { recursive: true })
    await writeFile(join(projectDir, 'interviews', 'day-1', 'session.mp4'), MINIMAL_MP4)
    await writeFile(join(projectDir, 'lectures', 'week-2', 'session.webm'), MINIMAL_WEBM)

    const snapshot = await workspace.addProjectPath(projectDir, {
      scopeMode: 'all',
      includePaths: [],
      excludePatterns: [],
      enabledDocumentKinds: [...ALL_PROJECT_DOCUMENT_KINDS],
      pinned: false
    })
    const project = snapshot.projects[0]!

    const firstVideo = await workspace.openDocument({
      kind: 'project',
      projectId: project.id,
      relativePath: 'interviews/day-1/session.mp4'
    })
    const secondVideo = await workspace.openDocument({
      kind: 'project',
      projectId: project.id,
      relativePath: 'lectures/week-2/session.webm'
    })

    const firstNotes = await workspace.saveVideoBookmark({
      fileId: firstVideo.id,
      bookmark: { startSeconds: 10, title: 'First', body: 'Note A', color: 'default' }
    })
    const secondNotes = await workspace.saveVideoBookmark({
      fileId: secondVideo.id,
      bookmark: { startSeconds: 20, title: 'Second', body: 'Note B', color: 'indigo' }
    })

    expect(firstNotes.noteRelativePath).toBe(`${VIDEO_NOTES_FOLDER_NAME}/session.md`)
    expect(secondNotes.noteRelativePath).toBe(`${VIDEO_NOTES_FOLDER_NAME}/week-2 — session.md`)
    expect(firstNotes.noteFullPath).not.toBe(secondNotes.noteFullPath)
  })

  it('auto-includes LiResearch Notes for selective projects and supports standalone videos with a selected project', async () => {
    const { rootDir, projectDir, database, workspace } = await createHarness()
    await mkdir(join(projectDir, 'clips'), { recursive: true })
    await writeFile(join(projectDir, 'clips', 'demo.mp4'), MINIMAL_MP4)

    const snapshot = await workspace.addProjectPath(projectDir, {
      scopeMode: 'selected',
      includePaths: ['clips'],
      excludePatterns: [],
      enabledDocumentKinds: ['video'],
      pinned: false
    })
    const project = snapshot.projects[0]!

    const projectVideo = await workspace.openDocument({
      kind: 'project',
      projectId: project.id,
      relativePath: 'clips/demo.mp4'
    })
    await workspace.saveVideoBookmark({
      fileId: projectVideo.id,
      bookmark: { startSeconds: 5, title: 'Start', body: 'Hello', color: 'default' }
    })

    const updatedProject = database.getProject(project.id)!
    expect(updatedProject.includePaths).toContain(VIDEO_NOTES_FOLDER_NAME)
    expect(updatedProject.enabledDocumentKinds).toContain('markdown')

    // Standalone video outside the project directory still saves into the user's selected project root!
    const externalVideoPath = join(rootDir, 'outside-lecture.mp4')
    await writeFile(externalVideoPath, MINIMAL_MP4)
    const standalone = await workspace.openAbsoluteDocument(externalVideoPath)
    const standaloneNotes = await workspace.saveVideoBookmark({
      fileId: standalone.id,
      preferredProjectId: project.id,
      bookmark: { startSeconds: 30, title: 'External clip', body: 'Saved to selected project', color: 'emerald' }
    })
    expect(standaloneNotes.noteFullPath).toBe(join(projectDir, VIDEO_NOTES_FOLDER_NAME, 'outside-lecture.md'))
  })

  it('captures validated PNG frames into LiResearch Notes/assets, serves them via readAsset, and rejects bad files', async () => {
    const { projectDir, workspace } = await createHarness()
    await writeFile(join(projectDir, 'talk.mp4'), MINIMAL_MP4)
    await writeFile(join(projectDir, 'fake.mp4'), Buffer.from('not a real video'))

    const snapshot = await workspace.addProjectPath(projectDir, {
      scopeMode: 'all',
      includePaths: [],
      excludePatterns: [],
      enabledDocumentKinds: [...ALL_PROJECT_DOCUMENT_KINDS],
      pinned: false
    })
    const project = snapshot.projects[0]!

    await expect(
      workspace.openDocument({ kind: 'project', projectId: project.id, relativePath: 'fake.mp4' })
    ).rejects.toThrow(/valid MP4\/QuickTime video signature/i)

    const video = await workspace.openDocument({
      kind: 'project',
      projectId: project.id,
      relativePath: 'talk.mp4'
    })
    const captured = await workspace.captureVideoFrame({
      fileId: video.id,
      timestampSeconds: 65.2,
      pngBase64: `data:image/png;base64,${TINY_PNG_BASE64}`
    })
    expect(captured.relativeAssetPath).toMatch(/^assets\/talk-01-05-200\.png$/)
    expect(captured.markdownSnippet).toBe(`![Frame at 01:05](${captured.relativeAssetPath})`)

    const asset = await workspace.readAsset(video.id, captured.relativeAssetPath)
    expect(asset.mimeType).toBe('image/png')
    expect(asset.data.byteLength).toBeGreaterThan(8)

    await expect(
      workspace.captureVideoFrame({
        fileId: video.id,
        timestampSeconds: 1,
        pngBase64: Buffer.from('not a png').toString('base64')
      })
    ).rejects.toThrow(/not a valid PNG/i)

    workspace.saveVideoPlaybackState({ fileId: video.id, positionSeconds: 42, playbackRate: 1.25 })
    expect(workspace.getVideoPlaybackState(video.id)).toMatchObject({
      positionSeconds: 42,
      playbackRate: 1.25
    })
  })

  it('discovers multi-track .vtt and .srt sidecar subtitles, converts SRT to WebVTT, and exposes videoLinkPath', async () => {
    const { projectDir, workspace } = await createHarness()
    const clipsDir = join(projectDir, 'lectures')
    await mkdir(clipsDir, { recursive: true })
    await writeFile(join(clipsDir, 'keynote.mp4'), MINIMAL_MP4)
    await writeFile(
      join(clipsDir, 'keynote.srt'),
      '1\n00:00:02,000 --> 00:00:05,500\nPrimary SRT line.\n'
    )
    await writeFile(
      join(clipsDir, 'keynote.en.vtt'),
      'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nEnglish VTT line.\n'
    )

    const snapshot = await workspace.addProjectPath(projectDir, {
      scopeMode: 'all',
      includePaths: [],
      excludePatterns: [],
      enabledDocumentKinds: [...ALL_PROJECT_DOCUMENT_KINDS],
      pinned: false
    })
    const project = snapshot.projects[0]!
    const video = await workspace.openDocument({
      kind: 'project',
      projectId: project.id,
      relativePath: 'lectures/keynote.mp4'
    })

    const notes = await workspace.getVideoNotes(video.id)
    expect(notes.videoLinkPath).toBe('../lectures/keynote.mp4')
    expect(notes.subtitleTracks).toHaveLength(2)
    expect(notes.subtitleTracks?.[0]).toMatchObject({
      format: 'srt',
      label: 'keynote.srt'
    })
    expect(notes.subtitleTracks?.[0]?.vttContent).toContain('00:00:02.000 --> 00:00:05.500')
    expect(notes.subtitleTracks?.[1]).toMatchObject({
      format: 'vtt',
      language: 'en',
      label: 'en (VTT)'
    })
    expect(notes.subtitleVtt).toContain('Primary SRT line.')
  })

  it('lists sibling videos in natural numeric order with unfinished resume positions and opens siblings safely', async () => {
    const { projectDir, workspace } = await createHarness()
    const folder = join(projectDir, 'course')
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'Lecture 1.mp4'), MINIMAL_MP4)
    await writeFile(join(folder, 'Lecture 2.mp4'), MINIMAL_MP4)
    await writeFile(join(folder, 'Lecture 10.mp4'), MINIMAL_MP4)
    await writeFile(join(folder, 'notes.md'), '# Ignored in video playlist\n')

    const snapshot = await workspace.addProjectPath(projectDir, {
      scopeMode: 'all',
      includePaths: [],
      excludePatterns: [],
      enabledDocumentKinds: [...ALL_PROJECT_DOCUMENT_KINDS],
      pinned: false
    })
    const project = snapshot.projects[0]!

    const lecture1 = await workspace.openDocument({
      kind: 'project',
      projectId: project.id,
      relativePath: 'course/Lecture 1.mp4'
    })
    const lecture2 = await workspace.openDocument({
      kind: 'project',
      projectId: project.id,
      relativePath: 'course/Lecture 2.mp4'
    })
    const lecture10 = await workspace.openDocument({
      kind: 'project',
      projectId: project.id,
      relativePath: 'course/Lecture 10.mp4'
    })

    // Lecture 2 is unfinished (85s), Lecture 10 finished (reset to 0s).
    workspace.saveVideoPlaybackState({ fileId: lecture2.id, positionSeconds: 85, playbackRate: 1.25 })
    workspace.saveVideoPlaybackState({ fileId: lecture10.id, positionSeconds: 0, playbackRate: 1 })

    const playlist = await workspace.listVideoPlaylist(lecture1.id)
    expect(playlist.folderLabel).toBe('course')
    expect(playlist.currentIndex).toBe(0)
    expect(playlist.items.map((item) => item.name)).toEqual([
      'Lecture 1.mp4',
      'Lecture 2.mp4',
      'Lecture 10.mp4'
    ])
    expect(playlist.items[0]?.current).toBe(true)
    expect(playlist.items[1]?.resumePositionSeconds).toBe(85)
    expect(playlist.items[2]?.resumePositionSeconds).toBeUndefined()

    const openedNext = await workspace.openSiblingVideo(lecture1.id, 'Lecture 2.mp4')
    expect(openedNext.id).toBe(lecture2.id)
    expect(openedNext.documentKind).toBe('video')

    await expect(workspace.openSiblingVideo(lecture1.id, '../outside.mp4')).rejects.toThrow(/Sibling filename is invalid/i)
    await expect(workspace.openSiblingVideo(lecture1.id, 'notes.md')).rejects.toThrow(/supported video file/i)
  })

  it('loads external .srt and .vtt subtitle files and rejects unsupported extensions', async () => {
    const { rootDir, workspace } = await createHarness()
    const externalSrt = join(rootDir, 'captions.es.srt')
    const externalVtt = join(rootDir, 'captions.vtt')
    const unsupported = join(rootDir, 'notes.txt')
    await writeFile(externalSrt, '1\n00:00:04,000 --> 00:00:07,500\nHola mundo\n')
    await writeFile(externalVtt, 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nDirect VTT\n')
    await writeFile(unsupported, 'plain text')

    const srtTrack = await workspace.readExternalSubtitleFile(externalSrt)
    expect(srtTrack).toMatchObject({
      format: 'srt',
      label: 'captions.es.srt (External)'
    })
    expect(srtTrack.vttContent).toContain('WEBVTT')
    expect(srtTrack.vttContent).toContain('00:00:04.000 --> 00:00:07.500')

    const vttTrack = await workspace.readExternalSubtitleFile(externalVtt)
    expect(vttTrack).toMatchObject({
      format: 'vtt',
      label: 'captions.vtt (External)'
    })
    expect(vttTrack.vttContent).toContain('Direct VTT')

    await expect(workspace.readExternalSubtitleFile(unsupported)).rejects.toThrow(/Only \.vtt and \.srt/i)
  })
})
