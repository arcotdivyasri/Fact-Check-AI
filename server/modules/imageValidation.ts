import { ALLOWED_IMAGE_MIME_TYPES, MAX_IMAGE_SIZE_BYTES } from '../config.ts';

export interface ValidatedImage {
  buffer: Buffer;
  mimeType: string;
  base64: string;
  sizeBytes: number;
  originalName: string;
}

export class ImageValidationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'ImageValidationError';
    this.status = status;
  }
}

function detectMimeFromMagicBytes(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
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
  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

const MIME_ALIAS_MAP: Record<string, string> = {
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'image/x-png': 'image/png',
};

export function validateUploadedImage(file: Express.Multer.File): ValidatedImage {
  if (!file || !file.buffer || file.buffer.length === 0) {
    throw new ImageValidationError('Uploaded image file is empty.');
  }
  if (file.size > MAX_IMAGE_SIZE_BYTES || file.buffer.length > MAX_IMAGE_SIZE_BYTES) {
    throw new ImageValidationError(
      `Image file exceeds the ${Math.round(MAX_IMAGE_SIZE_BYTES / (1024 * 1024))} MB limit.`,
      413
    );
  }
  const rawDeclaredMime = (file.mimetype || '').trim().toLowerCase();
  const normalizedDeclaredMime = MIME_ALIAS_MAP[rawDeclaredMime] ?? rawDeclaredMime;
  const deferToMagicBytes =
    normalizedDeclaredMime === '' || normalizedDeclaredMime === 'application/octet-stream';

  if (!deferToMagicBytes && !ALLOWED_IMAGE_MIME_TYPES.has(normalizedDeclaredMime)) {
    throw new ImageValidationError(
      'Unsupported image format. Please upload a JPEG, PNG, WebP, or GIF image.'
    );
  }
  const detectedMime = detectMimeFromMagicBytes(file.buffer);
  if (!detectedMime || !ALLOWED_IMAGE_MIME_TYPES.has(detectedMime)) {
    throw new ImageValidationError(
      'The uploaded file content does not match a valid JPEG, PNG, WebP, or GIF image.'
    );
  }
  const safeName = (file.originalname || 'uploaded-image')
    .replace(/[^\w.\- ]+/g, '_')
    .slice(0, 120);

  return {
    buffer: file.buffer,
    mimeType: detectedMime,
    base64: file.buffer.toString('base64'),
    sizeBytes: file.buffer.length,
    originalName: safeName,
  };
}
