import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as db from './db'
import { downloadFile } from './download'
import { processPhoto } from './photo'
import { photoJpeg, shareFile } from './share'
import { fakeJpeg } from './testing'

vi.mock('./db')
vi.mock('./download')
vi.mock('./photo', () => ({ processPhoto: vi.fn() }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

const file = new File(['%PDF'], 'wine.pdf', { type: 'application/pdf' })

describe('shareFile', () => {
  it('shares the file when the browser can', async () => {
    const share = vi.fn(async () => {})
    vi.stubGlobal('navigator', { canShare: () => true, share })
    await shareFile(file)
    expect(share).toHaveBeenCalledWith({ files: [file] })
    expect(downloadFile).not.toHaveBeenCalled()
  })

  it('does nothing more when the user closes the share sheet', async () => {
    vi.stubGlobal('navigator', { canShare: () => true, share: vi.fn(async () => Promise.reject(new DOMException('', 'AbortError'))) })
    await shareFile(file)
    expect(downloadFile).not.toHaveBeenCalled()
  })

  const downloads = [
    { name: 'without the Web Share API', navigator: {} },
    { name: 'when files cannot be shared', navigator: { canShare: () => false, share: vi.fn() } },
    { name: 'when sharing is refused', navigator: { canShare: () => true, share: () => Promise.reject(new DOMException('', 'NotAllowedError')) } },
  ]
  it.each(downloads)('downloads $name', async ({ navigator }) => {
    vi.stubGlobal('navigator', navigator)
    await shareFile(file)
    expect(downloadFile).toHaveBeenCalledWith('wine.pdf', file)
  })
})

describe('photoJpeg', () => {
  it('reads a stored JPEG as is', async () => {
    vi.mocked(db.getPhoto).mockResolvedValue({ id: 'p', blob: new Blob([fakeJpeg(30, 40)]) })
    expect(await photoJpeg('p')).toMatchObject({ width: 30, height: 40 })
    expect(processPhoto).not.toHaveBeenCalled()
  })

  it('re-encodes a photo in another format', async () => {
    vi.mocked(db.getPhoto).mockResolvedValue({ id: 'p', blob: new Blob(['png']) })
    vi.mocked(processPhoto).mockResolvedValue(new Blob([fakeJpeg(8, 6)]))
    expect(await photoJpeg('p')).toMatchObject({ width: 8, height: 6 })
  })

  const missing = [
    { name: 'no cover', id: undefined, decode: false },
    { name: 'a photo gone from the store', id: 'gone', decode: false },
    { name: 'a photo that cannot be decoded', id: 'p', decode: true },
  ]
  it('gives null when the store cannot be read', async () => {
    vi.mocked(db.getPhoto).mockRejectedValue(new DOMException('', 'AbortError'))
    expect(await photoJpeg('p')).toBeNull()
  })

  it.each(missing)('gives null for $name', async ({ id, decode }) => {
    vi.mocked(db.getPhoto).mockResolvedValue(id === 'p' ? { id: 'p', blob: new Blob(['bad']) } : undefined)
    if (decode) vi.mocked(processPhoto).mockRejectedValue(new Error('decode'))
    expect(await photoJpeg(id)).toBeNull()
  })
})
