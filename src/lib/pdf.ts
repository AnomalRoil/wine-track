/**
 * A minimal one-page PDF 1.4 writer: Helvetica and Helvetica-Bold text in WinAnsiEncoding,
 * filled shapes and lines, and JPEG images. Coordinates are in points from the top left.
 */

export type Font = 'regular' | 'bold'
/** Red, green and blue, each 0–1. */
export type Rgb = readonly [number, number, number]

/** A4 in points. */
export const A4 = { width: 595.28, height: 841.89 } as const

// Advance widths of WinAnsi codes 32–255, in thousandths of the font size, from the Adobe Core 14 AFM files.
const REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, 0,
  556, 0, 222, 556, 333, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0,
  0, 222, 222, 333, 333, 350, 556, 1000, 333, 1000, 500, 333, 944, 0, 500, 667,
  278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333,
  400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611,
  667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278,
  722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
  556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500,
]

const BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584, 0,
  556, 0, 278, 556, 500, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0,
  0, 278, 278, 500, 500, 350, 556, 1000, 333, 1000, 556, 333, 944, 0, 500, 667,
  278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333,
  400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611,
  722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278,
  722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
  556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278,
  611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556,
]

/** WinAnsi codes 0x80–0x9F by the Unicode character they stand for. */
const WIN_ANSI_EXTRA: Record<string, number> = {
  '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88,
  '‰': 0x89, 'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e, '‘': 0x91, '’': 0x92, '“': 0x93,
  '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b,
  'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f,
}

/** Closest WinAnsi text for common characters outside it. */
const NEAREST: Record<string, string> = {
  ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ', '​': '',
  '‐': '-', '‑': '-', '‒': '-', '−': '-', '′': "'", '″': '"', 'ł': 'l', 'Ł': 'L',
  'đ': 'd', 'Đ': 'D', 'ı': 'i', '≤': '<=', '≥': '>=', '→': '->', '★': '*', '☆': '*',
}

function winAnsiCode(ch: string): number | null {
  const code = ch.codePointAt(0)!
  if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) return code
  return WIN_ANSI_EXTRA[ch] ?? null
}

/**
 * `text` as WinAnsi bytes, one char code per byte. A character outside WinAnsi becomes its
 * closest equivalent (its letter without accents, a plain space or hyphen), or "?".
 * Tabs and line breaks become spaces.
 */
export function winAnsi(text: string): string {
  let out = ''
  for (const ch of text.replace(/[\t\r\n]/g, ' ')) {
    const code = winAnsiCode(ch)
    if (code !== null) {
      out += String.fromCharCode(code)
      continue
    }
    const near = NEAREST[ch] ?? ch.normalize('NFKD').replace(/\p{M}/gu, '')
    const codes = [...near].map(winAnsiCode)
    out += near !== ch && codes.every((c) => c !== null) ? String.fromCharCode(...(codes as number[])) : '?'
  }
  return out
}

/** Width of `text` in points, as set in `font` at `size`. */
export function textWidth(text: string, font: Font, size: number): number {
  const widths = font === 'bold' ? BOLD : REGULAR
  let units = 0
  for (const byte of winAnsi(text)) units += widths[byte.charCodeAt(0) - 32] ?? 0
  return (units * size) / 1000
}

/**
 * `text` broken into lines no wider than `width`: at line breaks, then between words; a word
 * wider than a line is split between characters. Blank lines are kept.
 */
export function wrap(text: string, font: Font, size: number, width: number): string[] {
  const lines: string[] = []
  for (const paragraph of text.split(/\r?\n/)) {
    let line = ''
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word
      if (textWidth(candidate, font, size) <= width) {
        line = candidate
        continue
      }
      if (line) lines.push(line)
      line = ''
      for (const ch of word) {
        if (line && textWidth(line + ch, font, size) > width) {
          lines.push(line)
          line = ''
        }
        line += ch
      }
    }
    lines.push(line)
  }
  return lines
}

/** A JPEG to embed: its bytes and what its frame header says. */
export interface Jpeg {
  bytes: Uint8Array
  width: number
  height: number
  /** 1 for grayscale, 3 for color. */
  components: 1 | 3
}

/** Reads the size from a JPEG's frame header; null unless `bytes` is a grayscale or color JPEG. */
export function readJpeg(bytes: Uint8Array): Jpeg | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  let i = 2
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null
    const marker = bytes[i + 1]
    if (marker === 0xff) {
      i++
      continue
    }
    const length = (bytes[i + 2] << 8) | bytes[i + 3]
    // SOF0–SOF15, except DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = (bytes[i + 5] << 8) | bytes[i + 6]
      const width = (bytes[i + 7] << 8) | bytes[i + 8]
      const components = bytes[i + 9]
      if (width === 0 || height === 0 || (components !== 1 && components !== 3)) return null
      return { bytes, width, height, components }
    }
    i += 2 + length
  }
  return null
}

const num = (n: number) => String(Math.round(n * 100) / 100)

function literal(text: string): string {
  return `(${winAnsi(text).replace(/[\\()]/g, '\\$&')})`
}

function color(c: Rgb, op: 'rg' | 'RG'): string {
  return `${c.map(num).join(' ')} ${op}`
}

/** Bézier factor for a quarter circle. */
const KAPPA = 0.5523

/** One page being drawn. Every method appends to the page in painting order. */
export class PdfPage {
  readonly width: number
  readonly height: number
  #ops: string[] = []
  #images: Jpeg[] = []

  constructor(size: { width: number; height: number } = A4) {
    this.width = size.width
    this.height = size.height
  }

  /** Draws `text` with its baseline at `y`, starting at `x`. */
  text(text: string, x: number, y: number, style: { font?: Font; size: number; color?: Rgb }): void {
    const font = style.font === 'bold' ? 'F2' : 'F1'
    this.#ops.push(
      `BT /${font} ${num(style.size)} Tf ${color(style.color ?? [0, 0, 0], 'rg')} ${num(x)} ${num(this.height - y)} Td ${literal(text)} Tj ET`,
    )
  }

  /** Fills a rectangle with corners rounded by `radius`. */
  roundedRect(x: number, y: number, w: number, h: number, radius: number, fill: Rgb): void {
    this.#ops.push(`${color(fill, 'rg')} ${this.#roundedPath(x, y, w, h, radius)} f`)
  }

  /** Fills a circle centered on `cx`, `cy`. */
  circle(cx: number, cy: number, r: number, fill: Rgb): void {
    this.roundedRect(cx - r, cy - r, 2 * r, 2 * r, r, fill)
  }

  line(x1: number, y1: number, x2: number, y2: number, width: number, stroke: Rgb): void {
    this.#ops.push(`${color(stroke, 'RG')} ${num(width)} w 1 J ${num(x1)} ${num(this.height - y1)} m ${num(x2)} ${num(this.height - y2)} l S`)
  }

  /**
   * Draws `jpeg` scaled to cover the `w` × `h` box, centered, clipped to the box with corners
   * rounded by `radius`.
   */
  image(jpeg: Jpeg, x: number, y: number, w: number, h: number, radius = 0): void {
    this.#images.push(jpeg)
    const scale = Math.max(w / jpeg.width, h / jpeg.height)
    const iw = jpeg.width * scale
    const ih = jpeg.height * scale
    const ix = x + (w - iw) / 2
    const iy = this.height - (y + (h + ih) / 2)
    this.#ops.push(`q ${this.#roundedPath(x, y, w, h, radius)} W n ${num(iw)} 0 0 ${num(ih)} ${num(ix)} ${num(iy)} cm /Im${this.#images.length} Do Q`)
  }

  #roundedPath(x: number, top: number, w: number, h: number, radius: number): string {
    const r = Math.min(radius, w / 2, h / 2)
    const k = r * KAPPA
    const y = this.height - top - h
    const p = (...n: number[]) => n.map(num).join(' ')
    return [
      `${p(x + r, y)} m`,
      `${p(x + w - r, y)} l`,
      `${p(x + w - r + k, y, x + w, y + r - k, x + w, y + r)} c`,
      `${p(x + w, y + h - r)} l`,
      `${p(x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h)} c`,
      `${p(x + r, y + h)} l`,
      `${p(x + r - k, y + h, x, y + h - r + k, x, y + h - r)} c`,
      `${p(x, y + r)} l`,
      `${p(x, y + r - k, x + r - k, y, x + r, y)} c h`,
    ].join(' ')
  }

  /** The content stream and the images it draws, in `/Im1`, `/Im2`… order. */
  get content(): { ops: string; images: readonly Jpeg[] } {
    return { ops: this.#ops.join('\n'), images: this.#images }
  }
}

function utf16Hex(text: string): string {
  let hex = 'FEFF'
  for (let i = 0; i < text.length; i++) hex += text.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase()
  return `<${hex}>`
}

/** Bytes of a string whose char codes are all below 256. */
function bytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

/** The PDF file of `page`, with `title` in its document information. */
export function renderPdf(page: PdfPage, title: string): Uint8Array<ArrayBuffer> {
  const { ops, images } = page.content
  const font = (name: string) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`
  const imageRefs = images.map((_, i) => `/Im${i + 1} ${7 + i} 0 R`).join(' ')
  // Objects 1–6 are fixed; images follow, then the document information.
  const objects: (string | [string, Uint8Array])[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(page.width)} ${num(page.height)}] ` +
      `/Resources << /Font << /F1 4 0 R /F2 5 0 R >> /XObject << ${imageRefs} >> >> /Contents 6 0 R >>`,
    font('Helvetica'),
    font('Helvetica-Bold'),
    [`<< /Length ${ops.length} >>`, bytes(ops)],
    ...images.map((jpeg): [string, Uint8Array] => [
      `<< /Type /XObject /Subtype /Image /Width ${jpeg.width} /Height ${jpeg.height} ` +
        `/ColorSpace /${jpeg.components === 1 ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.bytes.length} >>`,
      jpeg.bytes,
    ]),
    `<< /Title ${utf16Hex(title)} /Producer (Cave Man) >>`,
  ]
  const chunks: Uint8Array[] = []
  let length = 0
  const push = (chunk: Uint8Array | string) => {
    const b = typeof chunk === 'string' ? bytes(chunk) : chunk
    chunks.push(b)
    length += b.length
  }
  push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')
  const offsets: number[] = []
  objects.forEach((object, i) => {
    offsets.push(length)
    if (typeof object === 'string') {
      push(`${i + 1} 0 obj\n${object}\nendobj\n`)
    } else {
      push(`${i + 1} 0 obj\n${object[0]}\nstream\n`)
      push(object[1])
      push('\nendstream\nendobj\n')
    }
  })
  const xref = length
  const size = objects.length + 1
  push(`xref\n0 ${size}\n0000000000 65535 f\r\n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n\r\n`).join('')}`)
  push(`trailer\n<< /Size ${size} /Root 1 0 R /Info ${objects.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  const out = new Uint8Array(length)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.length
  }
  return out
}
