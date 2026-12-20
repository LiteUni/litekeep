import { Buffer } from 'node:buffer'

const pixelPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

export function buildSeedPngBytes(): Uint8Array<ArrayBuffer> {
  const decoded = Buffer.from(pixelPngBase64, 'base64')
  return new Uint8Array(decoded)
}

function escapePdfText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
}

/** Compute exact byte offsets so PDF parsers like unpdf can read the xref table cleanly */
export function buildSeedPdfBytes(text: string): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder()
  const stream = `BT\n/F1 16 Tf\n72 720 Td\n(${escapePdfText(text)}) Tj\nET\n`
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${encoder.encode(stream).byteLength} >>\nstream\n${stream}endstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ]

  const header = '%PDF-1.4\n'
  const parts: string[] = [header]
  const offsets: number[] = [0]
  let cursor = encoder.encode(header).byteLength

  for (const object of objects) {
    offsets.push(cursor)
    parts.push(object)
    cursor += encoder.encode(object).byteLength
  }

  const xrefOffset = cursor
  parts.push(`xref\n0 ${offsets.length}\n`)
  parts.push('0000000000 65535 f \n')
  for (let i = 1; i < offsets.length; i++) {
    parts.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`)
  }
  parts.push(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`)

  return encoder.encode(parts.join(''))
}
