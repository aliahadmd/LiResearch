import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createRangeMediaResponse, parseByteRangeHeader } from '@main/services/media-stream'

const created: string[] = []

afterEach(async () => {
  await Promise.all(created.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('RFC 9110 byte-range media streaming', () => {
  it('parses standard, open-ended, suffix, and invalid Range headers', () => {
    expect(parseByteRangeHeader(null, 1000)).toBeNull()
    expect(parseByteRangeHeader('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 })
    expect(parseByteRangeHeader('bytes=500-', 1000)).toEqual({ start: 500, end: 999 })
    expect(parseByteRangeHeader('bytes=-100', 1000)).toEqual({ start: 900, end: 999 })
    expect(parseByteRangeHeader('bytes=0-5000', 1000)).toEqual({ start: 0, end: 999 })
    expect(parseByteRangeHeader('bytes=1000-1005', 1000)).toBe('invalid')
    expect(parseByteRangeHeader('bytes=500-200', 1000)).toBe('invalid')
    expect(parseByteRangeHeader('items=0-5', 1000)).toBe('invalid')
  })

  it('streams 206 partial content, 200 full responses, HEAD metadata, and 416 errors', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'liresearch-media-stream-'))
    created.push(dir)
    const filePath = join(dir, 'sample.mp4')
    const payload = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz')
    await writeFile(filePath, payload)

    const partial = createRangeMediaResponse({
      filePath,
      fileSize: payload.byteLength,
      mimeType: 'video/mp4',
      method: 'GET',
      rangeHeader: 'bytes=10-15'
    })
    expect(partial.status).toBe(206)
    expect(partial.headers.get('accept-ranges')).toBe('bytes')
    expect(partial.headers.get('content-range')).toBe(`bytes 10-15/${payload.byteLength}`)
    expect(partial.headers.get('content-length')).toBe('6')
    expect(await partial.text()).toBe('abcdef')

    const head = createRangeMediaResponse({
      filePath,
      fileSize: payload.byteLength,
      mimeType: 'video/mp4',
      method: 'HEAD',
      rangeHeader: 'bytes=0-9'
    })
    expect(head.status).toBe(206)
    expect(head.headers.get('content-length')).toBe('10')
    expect((await head.arrayBuffer()).byteLength).toBe(0)

    const full = createRangeMediaResponse({
      filePath,
      fileSize: payload.byteLength,
      mimeType: 'video/mp4',
      method: 'GET',
      rangeHeader: null
    })
    expect(full.status).toBe(200)
    expect(await full.text()).toBe(payload.toString('utf8'))

    const invalid = createRangeMediaResponse({
      filePath,
      fileSize: payload.byteLength,
      mimeType: 'video/mp4',
      method: 'GET',
      rangeHeader: 'bytes=999-1000'
    })
    expect(invalid.status).toBe(416)
    expect(invalid.headers.get('content-range')).toBe(`bytes */${payload.byteLength}`)
  })
})
