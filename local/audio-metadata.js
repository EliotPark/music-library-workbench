import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { promisify, TextDecoder } from 'node:util';

const run = promisify(execFile);
const tagLimit = 16 * 1024 * 1024;
const topLevelBoxLimit = 4096;
const tagNames = new Map([
  ['title', 'title'], ['artist', 'artist'], ['album', 'album'], ['genre', 'genre'],
  ['bpm', 'bpm'], ['tempo', 'bpm'], ['beatsperminute', 'bpm'],
  ['key', 'key'], ['initialkey', 'key'], ['musicalkey', 'key'], ['keysignature', 'key'],
  ['comment', 'comment'], ['comments', 'comment'], ['description', 'comment'],
  ['year', 'year'], ['date', 'year'], ['recordeddate', 'year'],
  ['rating', 'rating'], ['label', 'label'], ['publisher', 'label'],
  ['organization', 'label'], ['recordlabel', 'label'], ['remixer', 'remixer'],
  ['composer', 'composer'], ['mixname', 'mixName'], ['mix', 'mixName'],
  ['discnumber', 'discNumber'], ['disc', 'discNumber'],
  ['tracknumber', 'trackNumber'], ['track', 'trackNumber'],
]);
const id3Names = new Map([
  ['TIT2', 'title'], ['TT2', 'title'], ['TPE1', 'artist'], ['TP1', 'artist'],
  ['TALB', 'album'], ['TAL', 'album'], ['TCON', 'genre'], ['TCO', 'genre'],
  ['TBPM', 'bpm'], ['TBP', 'bpm'], ['TKEY', 'key'], ['TKE', 'key'],
  ['TDRC', 'year'], ['TYER', 'year'], ['TYE', 'year'], ['TPUB', 'label'], ['TPB', 'label'],
  ['TPE4', 'remixer'], ['TP4', 'remixer'], ['TCOM', 'composer'], ['TCM', 'composer'],
  ['TIT3', 'mixName'], ['TT3', 'mixName'], ['TPOS', 'discNumber'], ['TPA', 'discNumber'],
  ['TRCK', 'trackNumber'], ['TRK', 'trackNumber'],
]);
const encodings = ['latin1', 'utf-16le', 'utf-16be', 'utf-8'];
const mp4Names = new Map([
  ['©nam', 'title'], ['©ART', 'artist'], ['©alb', 'album'], ['©gen', 'genre'],
  ['©cmt', 'comment'], ['©day', 'year'], ['©wrt', 'composer'],
  ['tmpo', 'bpm'], ['trkn', 'trackNumber'], ['disk', 'discNumber'],
]);
const mp4Containers = new Set(['moov', 'udta', 'meta']);

function setTag(tags, name, value) {
  if (!name || typeof value !== 'string') return;
  let text = value.replaceAll('\uFEFF', '').trim();
  if (name === 'genre') text = text.replace(/^(?:\(\d+\))+\s*/, '');
  if (name === 'rating' && (!/^\d+(?:\.\d+)?$/.test(text) || Number(text) > 5)) return;
  if (text && tags[name] === undefined) tags[name] = text;
}

function setNamedTag(tags, key, value) {
  setTag(tags, tagNames.get(key.toLowerCase().replace(/[^a-z\d]/g, '')), value);
}

function decodeXml(text) {
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  return text.replace(/&(#(?:x[\da-f]+|\d+)|amp|lt|gt|quot|apos);/gi, (match, entity) => {
    if (entity[0] !== '#') return entities[entity] ?? match;
    const codePoint = entity[1]?.toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return codePoint <= 0x10FFFF ? String.fromCodePoint(codePoint) : match;
  });
}

async function readCoreAudio(filePath) {
  if (process.platform !== 'darwin') return {};
  const { stdout } = await run('/usr/bin/afinfo', ['-i', '-x', filePath], {
    encoding: 'utf8', timeout: 12000, maxBuffer: 1024 * 1024,
  });
  const tags = {};
  const dictionary = stdout.match(/<info_dict>([\s\S]*?)<\/info_dict>/)?.[1] ?? '';
  for (const [, key, value] of dictionary.matchAll(/<entry key="([^"]+)">([\s\S]*?)<\/entry>/g)) {
    setNamedTag(tags, decodeXml(key), decodeXml(value));
  }
  const sampleRate = stdout.match(/<sample_rate\b[^>]*>([\d.]+)<\/sample_rate>/)?.[1];
  const duration = stdout.match(/<duration\b[^>]*>([\d.]+)<\/duration>/)?.[1];
  const bitRate = stdout.match(/<bit_rate\b[^>]*>(\d+)<\/bit_rate>/)?.[1];
  const bitDepth = stdout.match(/<bit_depth\b[^>]*>(\d+)<\/bit_depth>/)?.[1];
  if (sampleRate) tags.sampleRateHz = Number(sampleRate);
  if (duration) tags.durationSeconds = Number(duration);
  if (bitRate) tags.bitrateKbps = Math.round(Number(bitRate) / 1000);
  if (bitDepth) tags.bitDepth = Number(bitDepth);
  return tags;
}

async function readBytes(file, position, length) {
  const buffer = Buffer.alloc(length);
  let offset = 0;
  while (offset < length) {
    const { bytesRead } = await file.read(buffer, offset, length - offset, position + offset);
    if (!bytesRead) break;
    offset += bytesRead;
  }
  return buffer.subarray(0, offset);
}

function syncSafe(buffer, offset) {
  return ((buffer[offset] & 127) << 21) | ((buffer[offset + 1] & 127) << 14) |
    ((buffer[offset + 2] & 127) << 7) | (buffer[offset + 3] & 127);
}

function undoUnsynchronization(bytes) {
  const result = Buffer.alloc(bytes.length);
  let length = 0;
  for (let index = 0; index < bytes.length; index++) {
    result[length++] = bytes[index];
    if (bytes[index] === 255 && bytes[index + 1] === 0) index++;
  }
  return result.subarray(0, length);
}

function decodeId3Text(bytes, codec) {
  if (codec === 1 && bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder('utf-16be').decode(bytes);
  const encoding = encodings[codec];
  if (encoding === 'latin1') return bytes.toString('latin1');
  return encoding ? new TextDecoder(encoding).decode(bytes) : '';
}

function readId3Frame(tags, frameName, frame) {
  const encoding = frame[0];
  if (id3Names.has(frameName)) {
    const values = decodeId3Text(frame.subarray(1), encoding).split('\0').filter(Boolean);
    setTag(tags, id3Names.get(frameName), values.join(' / '));
  } else if (frameName === 'TXXX' || frameName === 'TXX') {
    const [key, ...values] = decodeId3Text(frame.subarray(1), encoding).split('\0');
    setNamedTag(tags, key, values.filter(Boolean).join(' / '));
  } else if (frameName === 'COMM' || frameName === 'COM') {
    const [, ...values] = decodeId3Text(frame.subarray(4), encoding).split('\0');
    setTag(tags, 'comment', values.filter(Boolean).join('\n'));
  } else if (frameName === 'POPM' || frameName === 'POP') {
    const index = frame.indexOf(0);
    const rating = index === -1 ? undefined : frame[index + 1];
    if (rating !== undefined) tags.rating ??= rating ? Math.max(1, Math.round(rating / 51)) : 0;
  }
}

function readId3Frames(tags, bytes, major, flags) {
  const isUnsynchronized = Boolean(flags & 0x80);
  const frames = major < 4 && isUnsynchronized ? undoUnsynchronization(bytes) : bytes;
  const headerSize = major === 2 ? 6 : 10;
  const nameLength = major === 2 ? 3 : 4;
  let offset = 0;
  if (major >= 3 && flags & 0x40 && frames.length >= 4) {
    offset = major === 4 ? syncSafe(frames, 0) : 4 + frames.readUInt32BE(0);
  }
  while (offset + headerSize <= frames.length) {
    const name = frames.toString('ascii', offset, offset + nameLength);
    if (!/^[A-Z\d]+$/.test(name)) break;
    let size;
    if (major === 2) size = frames.readUIntBE(offset + 3, 3);
    else if (major === 3) size = frames.readUInt32BE(offset + 4);
    else size = syncSafe(frames, offset + 4);
    const formatFlags = major === 2 ? 0 : frames[offset + 9];
    const start = offset + headerSize;
    const end = start + size;
    if (end > frames.length) break;
    offset = end;
    if (!size || (major === 3 && formatFlags & 0xE0) || (major === 4 && formatFlags & 0x4D)) continue;
    const data = frames.subarray(start, end);
    readId3Frame(tags, name, major === 4 && (isUnsynchronized || formatFlags & 2) ? undoUnsynchronization(data) : data);
  }
}

async function readId3(file, offset, tags, limit) {
  const header = await readBytes(file, offset, 10);
  if (header.length < 10 || header.toString('ascii', 0, 3) !== 'ID3') return offset;
  const major = header[3];
  const flags = header[5];
  const length = syncSafe(header, 6);
  if (major >= 2 && major <= 4 && length <= tagLimit && offset + 10 + length <= limit && !(major === 2 && flags & 0x40)) {
    const bytes = await readBytes(file, offset + 10, length);
    readId3Frames(tags, bytes, major, flags);
  }
  return offset + 10 + length + (major === 4 && flags & 0x10 ? 10 : 0);
}

function readVorbisComments(bytes, tags) {
  if (bytes.length < 8) return;
  let offset = 4 + bytes.readUInt32LE(0);
  if (offset + 4 > bytes.length) return;
  const count = bytes.readUInt32LE(offset);
  offset += 4;
  for (let index = 0; index < count && offset + 4 <= bytes.length; index++) {
    const end = offset + 4 + bytes.readUInt32LE(offset);
    const start = offset + 4;
    if (end > bytes.length) return;
    const entry = bytes.subarray(start, end);
    const equals = entry.indexOf(61);
    if (equals > 0) {
      setNamedTag(tags, entry.toString('utf8', 0, equals), entry.toString('utf8', equals + 1));
    }
    offset = end;
  }
}

async function readFlacTags(file, offset, size, tags) {
  for (let index = 0; index < topLevelBoxLimit && offset + 4 <= size; index++) {
    const header = await readBytes(file, offset, 4);
    if (header.length !== 4) return;
    const type = header[0] & 127;
    const length = header.readUIntBE(1, 3);
    offset += 4;
    if (offset + length > size) return;
    if (type === 0 && length === 34) {
      const info = await readBytes(file, offset, length);
      if (info.length !== 34) return;
      const sampleRate = info.readUIntBE(10, 3) >> 4;
      if (sampleRate > 0) {
        const samples = (info[13] & 15) * 2 ** 32 + info.readUInt32BE(14);
        tags.sampleRateHz = sampleRate;
        tags.bitDepth = (((info[12] & 1) << 4) | (info[13] >> 4)) + 1;
        if (samples > 0) tags.durationSeconds = samples / sampleRate;
      }
    } else if (type === 4 && length <= tagLimit) {
      readVorbisComments(await readBytes(file, offset, length), tags);
    }
    offset += length;
    if (header[0] & 128) {
      if (tags.durationSeconds && size > offset) {
        tags.bitrateKbps = Math.round((size - offset) * 8 / tags.durationSeconds / 1000);
      }
      break;
    }
  }
}

async function readChunkTags(file, header, size, tags) {
  const form = header.toString('ascii', 0, 4);
  const isAiff = form === 'FORM' && ['AIFF', 'AIFC'].includes(header.toString('ascii', 8, 12));
  const isWave = form === 'RIFF' && header.toString('ascii', 8, 12) === 'WAVE';
  if (!isAiff && !isWave) return;
  let offset = 12;
  for (let index = 0; index < topLevelBoxLimit && offset + 8 <= size; index++) {
    const chunk = await readBytes(file, offset, 8);
    if (chunk.length < 8) return;
    const kind = chunk.toString('ascii', 0, 4).toUpperCase();
    const length = isAiff ? chunk.readUInt32BE(4) : chunk.readUInt32LE(4);
    offset += 8;
    if (offset + length > size) return;
    if (kind === 'ID3 ' && length >= 10) await readId3(file, offset, tags, offset + length);
    offset += length + length % 2;
  }
}

async function* mp4Boxes(file, offset, end) {
  for (let index = 0; index < topLevelBoxLimit && offset + 8 <= end; index++) {
    const header = await readBytes(file, offset, 8);
    if (header.length < 8) return;
    const kind = header.toString('latin1', 4, 8);
    let start = offset + 8;
    let length = header.readUInt32BE(0);
    if (length === 1) {
      const extended = await readBytes(file, start, 8);
      if (extended.length < 8) return;
      length = Number(extended.readBigUInt64BE(0));
      start += 8;
    } else if (length === 0) {
      length = end - offset;
    }
    const next = offset + length;
    if (!Number.isSafeInteger(next) || next < start || next > end) return;
    yield { kind, start, end: next };
    offset = next;
  }
}

async function readMp4Value(file, item, tags) {
  const field = mp4Names.get(item.kind);
  if (!field && item.kind !== '----') return;
  let name;
  let value;
  let type;
  for await (const box of mp4Boxes(file, item.start, item.end)) {
    const length = box.end - box.start;
    if (length > 65536) continue;
    if (box.kind === 'name' && length >= 4) {
      name = (await readBytes(file, box.start + 4, length - 4)).toString('utf8');
    } else if (box.kind === 'data' && length >= 8 && !value) {
      const data = await readBytes(file, box.start, length);
      if (data.length < 8) continue;
      type = data.readUInt32BE(0) & 0xFFFFFF;
      value = data.subarray(8);
    }
  }
  if (!value?.length) return;
  if (field === 'bpm' && value.length === 2) {
    setTag(tags, field, String(value.readUInt16BE(0)));
    return;
  }
  if ((field === 'trackNumber' || field === 'discNumber') && value.length >= 4) {
    setTag(tags, field, String(value.readUInt16BE(2)));
    return;
  }
  const text = type === 1 ? value.toString('utf8')
    : type === 2 ? new TextDecoder('utf-16be').decode(value) : '';
  if (field) setTag(tags, field, text);
  else if (name) setNamedTag(tags, name, text);
}

async function readMp4Tags(file, start, end, tags, depth = 0) {
  for await (const box of mp4Boxes(file, start, end)) {
    if (box.kind === 'ilst') {
      for await (const item of mp4Boxes(file, box.start, box.end)) {
        await readMp4Value(file, item, tags);
      }
    } else if (mp4Containers.has(box.kind) && depth < 3) {
      // The metadata container starts with its four-byte version and flags.
      await readMp4Tags(file, box.start + (box.kind === 'meta' ? 4 : 0), box.end, tags, depth + 1);
    }
  }
}

async function readEmbeddedTags(filePath) {
  const file = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stats = await file.stat();
    if (!stats.isFile()) return {};
    const tags = {};
    const offset = await readId3(file, 0, tags, stats.size);
    const header = await readBytes(file, offset, 12);
    if (header.toString('ascii', 0, 4) === 'fLaC') {
      await readFlacTags(file, offset + 4, stats.size, tags);
    } else if (header.toString('ascii', 4, 8) === 'ftyp' || /\.(m4a|alac)$/i.test(filePath)) {
      await readMp4Tags(file, offset, stats.size, tags);
    } else if (offset === 0) {
      await readChunkTags(file, header, stats.size, tags);
    }
    return tags;
  } finally {
    await file.close();
  }
}

export async function readAudioMetadata(filePath) {
  const [embedded, core] = await Promise.allSettled([readEmbeddedTags(filePath), readCoreAudio(filePath)]);
  const tags = { ...core.value, ...embedded.value };
  if (!Object.keys(tags).length) throw new Error('Audio metadata is unavailable.');
  return tags;
}
