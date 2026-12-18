/* Real image type detection + dimension parsing without third-party modules.
   Type detection is based on magic bytes, never on the client's Content-Type
   or the file extension. Dimensions are read for PNG, JPEG, GIF and WebP.
   SVG is intentionally NOT accepted for uploads (it can carry scripts). */
'use strict';

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function isPng(buf) {
  return buf.length >= 24 && buf.slice(0, 8).equals(PNG_SIG) && buf.slice(12, 16).toString('latin1') === 'IHDR';
}
function isJpeg(buf) {
  return buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}
function isGif(buf) {
  return buf.length >= 10 && (buf.slice(0, 6).toString('latin1') === 'GIF87a' || buf.slice(0, 6).toString('latin1') === 'GIF89a');
}
function isWebp(buf) {
  return buf.length >= 16 && buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP';
}

function pngSize(buf) {
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function gifSize(buf) {
  return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
}

function jpegSize(buf) {
  let offset = 2;
  while (offset + 9 < buf.length) {
    if (buf[offset] !== 0xff) { offset++; continue; }
    let marker = buf[offset + 1];
    while (marker === 0xff && offset + 2 < buf.length) { offset++; marker = buf[offset + 1]; }
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      offset += 2;
      continue;
    }
    const length = buf.readUInt16BE(offset + 2);
    if (length < 2) break;
    const isSof = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf);
    if (isSof && offset + 9 <= buf.length) {
      return { width: buf.readUInt16BE(offset + 7), height: buf.readUInt16BE(offset + 5) };
    }
    offset += 2 + length;
  }
  return null;
}

function webpSize(buf) {
  if (buf.length < 30) return null;
  const chunk = buf.slice(12, 16).toString('latin1');
  if (chunk === 'VP8 ') {
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return null;
    return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === 'VP8L') {
    const bits = buf.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8X') {
    const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
    const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    return { width, height };
  }
  return null;
}

/* Returns { mime, ext, width, height } or null when the bytes are not a
   supported raster image. Corrupt headers are rejected instead of trusted. */
function inspectImage(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) return null;
  let info = null;
  if (isPng(buf)) info = { mime: 'image/png', ext: '.png', ...(pngSize(buf) || {}) };
  else if (isJpeg(buf)) info = { mime: 'image/jpeg', ext: '.jpg', ...(jpegSize(buf) || {}) };
  else if (isGif(buf)) info = { mime: 'image/gif', ext: '.gif', ...(gifSize(buf) || {}) };
  else if (isWebp(buf)) info = { mime: 'image/webp', ext: '.webp', ...(webpSize(buf) || {}) };
  if (!info) return null;
  if (!Number.isInteger(info.width) || !Number.isInteger(info.height)) return null;
  if (info.width <= 0 || info.height <= 0 || info.width > 12000 || info.height > 12000) return null;
  return info;
}

module.exports = { inspectImage };
