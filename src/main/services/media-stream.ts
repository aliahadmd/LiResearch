import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'

export interface ByteRange {
  start: number
  end: number
}

export function parseByteRangeHeader(rangeHeader: string | null, totalSize: number): ByteRange | 'invalid' | null {
  if (!rangeHeader) return null
  if (!Number.isSafeInteger(totalSize) || totalSize <= 0) return 'invalid'
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim())
  if (!match) return 'invalid'
  const [, rawStart, rawEnd] = match
  if (!rawStart && !rawEnd) return 'invalid'

  if (!rawStart) {
    const suffixLength = Number(rawEnd)
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return 'invalid'
    const length = Math.min(suffixLength, totalSize)
    return { start: totalSize - length, end: totalSize - 1 }
  }

  const start = Number(rawStart)
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalSize) return 'invalid'
  if (!rawEnd) {
    return { start, end: totalSize - 1 }
  }

  const end = Number(rawEnd)
  if (!Number.isSafeInteger(end) || end < start) return 'invalid'
  return { start, end: Math.min(end, totalSize - 1) }
}

export function createRangeMediaResponse(options: {
  filePath: string
  fileSize: number
  mimeType: string
  method: string
  rangeHeader: string | null
}): Response {
  const { filePath, fileSize, mimeType, method, rangeHeader } = options
  const baseHeaders = new Headers({
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    'Content-Disposition': 'inline',
    'Content-Type': mimeType
  })

  const parsedRange = parseByteRangeHeader(rangeHeader, fileSize)
  if (parsedRange === 'invalid') {
    baseHeaders.set('Content-Range', `bytes */${fileSize}`)
    return new Response(null, { status: 416, headers: baseHeaders })
  }

  if (parsedRange) {
    const contentLength = parsedRange.end - parsedRange.start + 1
    baseHeaders.set('Content-Range', `bytes ${parsedRange.start}-${parsedRange.end}/${fileSize}`)
    baseHeaders.set('Content-Length', String(contentLength))
    if (method.toUpperCase() === 'HEAD') {
      return new Response(null, { status: 206, headers: baseHeaders })
    }
    const stream = Readable.toWeb(createReadStream(filePath, {
      start: parsedRange.start,
      end: parsedRange.end
    })) as ReadableStream<Uint8Array>
    return new Response(stream, { status: 206, headers: baseHeaders })
  }

  baseHeaders.set('Content-Length', String(fileSize))
  if (method.toUpperCase() === 'HEAD') {
    return new Response(null, { status: 200, headers: baseHeaders })
  }
  const stream = Readable.toWeb(createReadStream(filePath)) as ReadableStream<Uint8Array>
  return new Response(stream, { status: 200, headers: baseHeaders })
}
