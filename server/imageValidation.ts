// Pure-TypeScript binary image validation (zero native dependencies; compatible with Vercel & AI Studio).
// Validates actual file signatures, structural integrity, and dimension/pixel bounds for PNG, JPEG, WebP, and GIF
// without modifying image bytes, quality, transparency, aspect ratio, or GIF animation frames.

export type AllowedImageMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGE_DIMENSION = 8192;
export const MAX_IMAGE_PIXELS = 25_000_000;

export interface ImageValidationResult {
  ok: boolean;
  error?: string;
  buffer?: Buffer;
  mimeType?: AllowedImageMime;
  ext?: 'png' | 'jpg' | 'webp' | 'gif';
  width?: number;
  height?: number;
}

const MIME_TO_EXT: Record<AllowedImageMime, 'png' | 'jpg' | 'webp' | 'gif'> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

function detectImageMime(buf: Buffer): AllowedImageMime | null {
  if (buf.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }

  // GIF: GIF87a or GIF89a
  if (
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) &&
    buf[5] === 0x61
  ) {
    return 'image/gif';
  }

  // WebP: RIFF <size> WEBP
  if (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}

function parsePngDimensions(buf: Buffer): { width: number; height: number } | null {
  // Minimal valid PNG requires signature(8) + IHDR chunk(25) + IEND chunk(12)
  if (buf.length < 33) return null;
  const ihdrLen = buf.readUInt32BE(8);
  const ihdrType = buf.toString('ascii', 12, 16);
  if (ihdrLen !== 13 || ihdrType !== 'IHDR') return null;

  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width === 0 || height === 0) return null;

  // Verify PNG terminates with IEND chunk marker (tolerate trailing zero padding if absent)
  const iendPos = buf.lastIndexOf(Buffer.from('IEND', 'ascii'));
  if (iendPos < 24 || iendPos + 8 > buf.length) return null;

  return { width, height };
}

function parseGifDimensions(buf: Buffer): { width: number; height: number } | null {
  // Header(6) + Logical Screen Descriptor(7) + Trailer(1)
  if (buf.length < 14) return null;
  const width = buf.readUInt16LE(6);
  const height = buf.readUInt16LE(8);
  if (width === 0 || height === 0) return null;

  // Standard GIF trailer byte is 0x3B
  const tailSlice = buf.subarray(Math.max(0, buf.length - 8));
  if (!tailSlice.includes(0x3b)) return null;

  return { width, height };
}

function parseJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 10) return null;
  let offset = 2;
  let dims: { width: number; height: number } | null = null;

  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) break;
    // Skip fill bytes
    while (offset < buf.length && buf[offset] === 0xff) offset++;
    if (offset >= buf.length) break;

    const marker = buf[offset++];
    // Standalone markers without length
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9) break; // EOI
    if (marker === 0xda) break; // Start of Scan — frame header must precede scan

    if (offset + 2 > buf.length) break;
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.length) return null;

    // SOF0/SOF1/SOF2/SOF3/SOF5/SOF6/SOF7/SOF9/SOF10/SOF11/SOF13/SOF14/SOF15
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);

    if (isSof && segLen >= 7) {
      const height = buf.readUInt16BE(offset + 3);
      const width = buf.readUInt16BE(offset + 5);
      if (width > 0 && height > 0) {
        dims = { width, height };
        break;
      }
      return null;
    }

    offset += segLen;
  }

  // Require JPEG EOI marker (FF D9) near end of file
  const tail = buf.subarray(Math.max(0, buf.length - 16));
  let hasEoi = false;
  for (let i = 0; i < tail.length - 1; i++) {
    if (tail[i] === 0xff && tail[i + 1] === 0xd9) {
      hasEoi = true;
      break;
    }
  }
  if (!hasEoi) return null;

  return dims;
}

function parseWebpDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 21) return null;
  const riffSize = buf.readUInt32LE(4);
  if (riffSize + 8 > buf.length + 1) return null;

  let offset = 12;
  while (offset + 8 <= buf.length) {
    const fourcc = buf.toString('ascii', offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const payload = offset + 8;
    if (payload + chunkSize > buf.length) return null;

    if (fourcc === 'VP8X' && chunkSize >= 10) {
      const width = 1 + (buf[payload + 4] | (buf[payload + 5] << 8) | (buf[payload + 6] << 16));
      const height = 1 + (buf[payload + 7] | (buf[payload + 8] << 8) | (buf[payload + 9] << 16));
      return width > 0 && height > 0 ? { width, height } : null;
    }

    if (fourcc === 'VP8L' && chunkSize >= 5 && buf[payload] === 0x2f) {
      const b1 = buf[payload + 1];
      const b2 = buf[payload + 2];
      const b3 = buf[payload + 3];
      const b4 = buf[payload + 4];
      const width = 1 + (((b2 & 0x3f) << 8) | b1);
      const height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
      return width > 0 && height > 0 ? { width, height } : null;
    }

    if (fourcc === 'VP8 ' && chunkSize >= 10) {
      // Lossy VP8 bitstream frame header start code: 9D 01 2A
      if (buf[payload + 3] === 0x9d && buf[payload + 4] === 0x01 && buf[payload + 5] === 0x2a) {
        const width = buf.readUInt16LE(payload + 6) & 0x3fff;
        const height = buf.readUInt16LE(payload + 8) & 0x3fff;
        return width > 0 && height > 0 ? { width, height } : null;
      }
      return null;
    }

    offset = payload + chunkSize + (chunkSize & 1);
  }

  return null;
}

function extractDimensions(buf: Buffer, mime: AllowedImageMime): { width: number; height: number } | null {
  switch (mime) {
    case 'image/png':
      return parsePngDimensions(buf);
    case 'image/gif':
      return parseGifDimensions(buf);
    case 'image/jpeg':
      return parseJpegDimensions(buf);
    case 'image/webp':
      return parseWebpDimensions(buf);
  }
}

export function validateUploadedImage(rawBase64: string, declaredMime: AllowedImageMime): ImageValidationResult {
  const trimmed = String(rawBase64 || '').trim();
  const dataUrlMatch = trimmed.match(/^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i);
  const payload = (dataUrlMatch ? dataUrlMatch[2] : trimmed).replace(/\s+/g, '');

  if (dataUrlMatch) {
    const dataMime = dataUrlMatch[1].toLowerCase();
    if (dataMime !== declaredMime) {
      return { ok: false, error: 'Image MIME type does not match data URL header.' };
    }
  }

  if (!payload || payload.length < 16 || !/^[A-Za-z0-9+/]+=*$/.test(payload) || payload.length % 4 === 1) {
    return { ok: false, error: 'Invalid or corrupted base64 image data.' };
  }

  // Guard memory before decoding overly large payloads (> ~6.8M base64 chars for 5 MB)
  if (payload.length > Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 16) {
    return { ok: false, error: 'Image size must be 5 MB or less.' };
  }

  const buffer = Buffer.from(payload, 'base64');
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_IMAGE_BYTES) {
    return { ok: false, error: 'Image size must be 5 MB or less.' };
  }

  // Reject markup/script smuggling disguised as images
  const headText = buffer.subarray(0, Math.min(256, buffer.length)).toString('utf8').toLowerCase();
  if (/<svg|<!doctype|<html|<script|<\?xml/.test(headText)) {
    return { ok: false, error: 'Unsupported or unsafe file content detected.' };
  }

  const detectedMime = detectImageMime(buffer);
  if (!detectedMime) {
    return { ok: false, error: 'File signature is not a valid PNG, JPEG, WebP, or GIF image.' };
  }

  if (detectedMime !== declaredMime) {
    return { ok: false, error: 'Image content does not match the declared file type.' };
  }

  const dims = extractDimensions(buffer, detectedMime);
  if (!dims) {
    return { ok: false, error: 'Image file appears corrupted or malformed.' };
  }

  if (dims.width > MAX_IMAGE_DIMENSION || dims.height > MAX_IMAGE_DIMENSION) {
    return {
      ok: false,
      error: `Image dimensions exceed the maximum allowed size (${MAX_IMAGE_DIMENSION}x${MAX_IMAGE_DIMENSION} px).`,
    };
  }

  if (dims.width * dims.height > MAX_IMAGE_PIXELS) {
    return {
      ok: false,
      error: 'Image resolution exceeds the maximum allowed pixel limit.',
    };
  }

  return {
    ok: true,
    buffer,
    mimeType: detectedMime,
    ext: MIME_TO_EXT[detectedMime],
    width: dims.width,
    height: dims.height,
  };
}
