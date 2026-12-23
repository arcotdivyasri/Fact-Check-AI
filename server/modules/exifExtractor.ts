import exifr from 'exifr';
import { imageSize } from 'image-size';
import type { ExifMetadataResult } from '../../src/types/verification.ts';

const NA = 'Not Available';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(val: unknown): string {
  if (!val) return NA;
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  }
  if (typeof val === 'string' && val.trim().length > 0) {
    return val.trim();
  }
  return NA;
}

function formatExposure(data: Record<string, unknown>): string {
  const parts: string[] = [];
  if (typeof data.FNumber === 'number' && data.FNumber > 0) {
    parts.push(`f/${data.FNumber}`);
  }
  if (typeof data.ExposureTime === 'number' && data.ExposureTime > 0) {
    const exp =
      data.ExposureTime < 1
        ? `1/${Math.round(1 / data.ExposureTime)}s`
        : `${data.ExposureTime.toFixed(1)}s`;
    parts.push(exp);
  }
  if (typeof data.ISO === 'number' && data.ISO > 0) {
    parts.push(`ISO ${data.ISO}`);
  }
  if (typeof data.FocalLength === 'number' && data.FocalLength > 0) {
    parts.push(`${data.FocalLength}mm`);
  }
  return parts.length > 0 ? parts.join(' · ') : NA;
}

function formatOrientation(val: unknown): string {
  if (val === undefined || val === null) return NA;
  if (typeof val === 'string' && val.trim()) return val.trim();
  const map: Record<number, string> = {
    1: 'Horizontal (normal)',
    2: 'Mirror horizontal',
    3: 'Rotate 180°',
    4: 'Mirror vertical',
    5: 'Mirror horizontal & rotate 270°',
    6: 'Rotate 90° CW',
    7: 'Mirror horizontal & rotate 90°',
    8: 'Rotate 270° CW',
  };
  if (typeof val === 'number' && map[val]) return map[val];
  return String(val);
}

function formatColorSpace(val: unknown): string {
  if (val === undefined || val === null) return NA;
  if (val === 1 || val === 'sRGB') return 'sRGB';
  if (val === 65535 || val === 'Uncalibrated') return 'Uncalibrated';
  return String(val);
}

export async function extractExifMetadata(
  buffer: Buffer,
  mimeType: string
): Promise<ExifMetadataResult> {
  const notes: string[] = [];
  let dimensions = NA;

  try {
    const dim = imageSize(buffer);
    if (dim.width && dim.height) {
      dimensions = `${dim.width} × ${dim.height} px`;
    }
  } catch {
    notes.push('Pixel dimensions could not be parsed from image header.');
  }

  let parsed: Record<string, unknown> | null = null;
  let gps: { latitude?: number; longitude?: number } | null = null;

  try {
    parsed = (await exifr.parse(buffer, {
      tiff: true,
      exif: true,
      gps: true,
      jfif: true,
    })) as Record<string, unknown> | null;
  } catch {
    notes.push('EXIF metadata header is absent or unreadable for this file.');
  }

  try {
    gps = (await exifr.gps(buffer)) as { latitude?: number; longitude?: number } | null;
  } catch {
    gps = null;
  }

  const rawMake = typeof parsed?.Make === 'string' && parsed.Make.trim() ? parsed.Make.trim() : NA;
  const rawModel =
    typeof parsed?.Model === 'string' && parsed.Model.trim() ? parsed.Model.trim() : NA;

  let camera = NA;
  if (rawMake !== NA && rawModel !== NA) {
    camera = rawModel.toLowerCase().startsWith(rawMake.toLowerCase())
      ? rawModel
      : `${rawMake} ${rawModel}`;
  } else if (rawModel !== NA) {
    camera = rawModel;
  } else if (rawMake !== NA) {
    camera = rawMake;
  }

  const dateTime = formatDate(
    parsed?.DateTimeOriginal ?? parsed?.CreateDate ?? parsed?.ModifyDate
  );

  const lens =
    typeof parsed?.LensModel === 'string' && parsed.LensModel.trim()
      ? parsed.LensModel.trim()
      : NA;

  let gpsCoordinates = NA;
  if (
    gps &&
    typeof gps.latitude === 'number' &&
    typeof gps.longitude === 'number' &&
    !Number.isNaN(gps.latitude) &&
    !Number.isNaN(gps.longitude)
  ) {
    const latDir = gps.latitude >= 0 ? 'N' : 'S';
    const lonDir = gps.longitude >= 0 ? 'E' : 'W';
    gpsCoordinates = `${Math.abs(gps.latitude).toFixed(5)}° ${latDir}, ${Math.abs(gps.longitude).toFixed(5)}° ${lonDir}`;
  }

  const software =
    typeof parsed?.Software === 'string' && parsed.Software.trim()
      ? parsed.Software.trim()
      : NA;

  const orientation = formatOrientation(parsed?.Orientation);
  const exposureInfo = parsed ? formatExposure(parsed) : NA;
  const colorSpace = formatColorSpace(parsed?.ColorSpace);
  const fileFormat = mimeType.replace('image/', '').toUpperCase();
  const fileSize = formatBytes(buffer.length);

  if (dimensions === NA && typeof parsed?.ExifImageWidth === 'number' && typeof parsed?.ExifImageHeight === 'number') {
    dimensions = `${parsed.ExifImageWidth} × ${parsed.ExifImageHeight} px`;
  }

  const trackedFields = [dateTime, camera, lens, gpsCoordinates, software, exposureInfo, colorSpace];
  const availableCount = trackedFields.filter((v) => v !== NA).length;

  if (availableCount === 0) {
    notes.push(
      'No embedded camera, date, or GPS EXIF metadata was found. Images shared via social media or messaging apps commonly strip EXIF headers.'
    );
  } else {
    notes.push(
      'EXIF metadata is user-editable and can be removed or modified; treat timestamps and GPS coordinates as supporting signals rather than definitive proof.'
    );
  }

  return {
    dateTime,
    cameraMake: rawMake,
    cameraModel: rawModel,
    camera,
    lens,
    gpsCoordinates,
    dimensions,
    fileFormat,
    fileSize,
    software,
    orientation,
    exposureInfo,
    colorSpace,
    availableCount,
    notes,
  };
}
