const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const env = require('../../config/env');

const ATTACHMENTS_ROOT = path.resolve(env.attachmentsDir);
const INLINE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp']);
const BLOCKED_EXTENSIONS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.com',
  '.msi',
  '.scr',
  '.pif',
  '.vbs',
  '.vbe',
  '.js',
  '.jse',
  '.jar',
  '.ps1',
  '.sh',
  '.hta',
  '.cpl',
]);

function formatBytes(bytes = 0) {
  const num = Number(bytes) || 0;
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

function sanitizeFilename(rawName = 'attachment') {
  const base = path
    .basename(String(rawName || 'attachment'))
    .replace(/[\r\n\0<>:"/\\|?*]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  if (!base || base === '.' || base === '..') return 'attachment';
  return base.slice(0, 180);
}

function sanitizeCid(rawCid = '') {
  const cleaned = String(rawCid || '')
    .replace(/^<|>$/g, '')
    .trim();
  if (!cleaned) return '';
  return cleaned.replace(/[^a-zA-Z0-9._@-]/g, '').slice(0, 120);
}

function isBlockedExtension(filename = '') {
  const ext = path.extname(String(filename || '').toLowerCase());
  return Boolean(ext && BLOCKED_EXTENSIONS.has(ext));
}

function isAllowedInlineImage(contentType = '', filename = '') {
  const mime = String(contentType || '').toLowerCase().split(';')[0].trim();
  if (INLINE_IMAGE_TYPES.has(mime)) return true;
  const ext = path.extname(String(filename || '').toLowerCase());
  return ['.png', '.jpg', '.jpeg', '.gif', '.webp'].includes(ext);
}

function resolveSafeStoragePath(relativePath) {
  if (!relativePath || typeof relativePath !== 'string') return '';
  const normalized = path.normalize(relativePath).replace(/^(\.\.(\/|\\|$))+/, '');
  const fullPath = path.resolve(ATTACHMENTS_ROOT, normalized);
  if (fullPath !== ATTACHMENTS_ROOT && !fullPath.startsWith(ATTACHMENTS_ROOT + path.sep)) {
    return '';
  }
  return fullPath;
}

function makeStorageRelativePath(filename) {
  const now = new Date();
  const year = String(now.getUTCFullYear());
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  const rawExt = path.extname(String(filename || '').toLowerCase()).replace(/[^a-z0-9.]/g, '');
  const ext = rawExt && rawExt.length <= 12 && !BLOCKED_EXTENSIONS.has(rawExt) ? rawExt : '.bin';
  const name = `${crypto.randomUUID()}${ext}`;
  return path.posix.join(year, month, name);
}

async function ensureDir(dirPath) {
  await fsp.mkdir(dirPath, { recursive: true });
}

/**
 * Validates and persists a Buffer to VPS disk inside ATTACHMENTS_ROOT.
 */
async function saveAttachmentBuffer({
  buffer,
  filename = 'attachment',
  contentType = 'application/octet-stream',
  cid = '',
  isInline = false,
  strictValidation = true,
}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    const err = new Error(`Attachment "${filename}" is empty.`);
    err.status = 400;
    throw err;
  }

  const safeName = sanitizeFilename(filename);
  const safeMime =
    String(contentType || 'application/octet-stream')
      .toLowerCase()
      .split(';')[0]
      .trim() || 'application/octet-stream';
  const safeCid = sanitizeCid(cid);

  if (strictValidation) {
    if (isBlockedExtension(safeName)) {
      const err = new Error(`File type not allowed for security reasons: "${safeName}".`);
      err.status = 400;
      throw err;
    }
    if (isInline && !isAllowedInlineImage(safeMime, safeName)) {
      const err = new Error(
        `Inline image "${safeName}" must be PNG, JPEG, GIF, or WebP.`
      );
      err.status = 400;
      throw err;
    }
    if (buffer.length > env.maxAttachmentFileBytes) {
      const err = new Error(
        `"${safeName}" (${formatBytes(buffer.length)}) exceeds the ${formatBytes(
          env.maxAttachmentFileBytes
        )} per-file limit.`
      );
      err.status = 413;
      throw err;
    }
  } else if (buffer.length > env.maxAttachmentFileBytes) {
    return null;
  }

  const storagePath = makeStorageRelativePath(safeName);
  const fullPath = resolveSafeStoragePath(storagePath);
  if (!fullPath) {
    const err = new Error('Invalid attachment storage path');
    err.status = 500;
    throw err;
  }

  await ensureDir(path.dirname(fullPath));
  await fsp.writeFile(fullPath, buffer);

  return {
    filename: safeName,
    contentType: safeMime,
    size: buffer.length,
    storagePath,
    contentBase64: '',
    cid: safeCid,
    isInline: Boolean(isInline && safeCid),
  };
}

/**
 * Reads an attachment Buffer either from VPS disk (storagePath) or legacy MongoDB base64.
 */
async function readAttachmentBuffer(attachment) {
  if (!attachment) return null;
  if (attachment.storagePath) {
    const fullPath = resolveSafeStoragePath(attachment.storagePath);
    if (!fullPath) return null;
    try {
      return await fsp.readFile(fullPath);
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }
  if (attachment.contentBase64) {
    return Buffer.from(attachment.contentBase64, 'base64');
  }
  return null;
}

/**
 * Removes a single attachment file from disk (ignores missing files).
 */
async function deleteAttachmentFile(storagePath) {
  if (!storagePath) return;
  const fullPath = resolveSafeStoragePath(storagePath);
  if (!fullPath) return;
  try {
    await fsp.unlink(fullPath);
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.warn('[Attachments] Failed to remove file:', fullPath, err.message);
    }
  }
}

/**
 * Removes all disk-stored attachment files for an array of email docs.
 */
async function deleteEmailAttachmentFiles(emailDocs = []) {
  const paths = [];
  for (const doc of emailDocs) {
    if (!Array.isArray(doc?.attachments)) continue;
    for (const att of doc.attachments) {
      if (att?.storagePath) paths.push(att.storagePath);
    }
  }
  if (!paths.length) return;
  await Promise.allSettled(paths.map((p) => deleteAttachmentFile(p)));
}

/**
 * Decodes and validates incoming base64 attachment payloads from API requests.
 */
function parseBase64AttachmentInput(rawItem = {}) {
  const filename = sanitizeFilename(rawItem.filename || rawItem.name || 'attachment');
  const contentType =
    String(rawItem.contentType || rawItem.type || 'application/octet-stream')
      .toLowerCase()
      .split(';')[0]
      .trim() || 'application/octet-stream';
  const isInline = Boolean(rawItem.isInline);
  const cid = sanitizeCid(rawItem.cid || '');
  const rawBase64 = String(rawItem.contentBase64 || '').trim();

  if (!rawBase64) {
    const err = new Error(`Attachment "${filename}" is missing file data.`);
    err.status = 400;
    throw err;
  }

  // Strip optional data URL prefix safely
  const commaIdx = rawBase64.startsWith('data:') ? rawBase64.indexOf(',') : -1;
  const cleanBase64 = commaIdx !== -1 ? rawBase64.slice(commaIdx + 1) : rawBase64;
  const buffer = Buffer.from(cleanBase64, 'base64');

  if (!buffer.length) {
    const err = new Error(`Attachment "${filename}" could not be decoded.`);
    err.status = 400;
    throw err;
  }

  return { buffer, filename, contentType, isInline, cid };
}

/**
 * Builds Nodemailer attachment array from stored Email attachment subdocuments.
 */
async function buildNodemailerAttachments(attachmentDocs = []) {
  const list = [];
  for (const att of attachmentDocs) {
    const content = await readAttachmentBuffer(att);
    if (!content) continue;
    const item = {
      filename: sanitizeFilename(att.filename),
      content,
      contentType: att.contentType || 'application/octet-stream',
    };
    if (att.isInline && att.cid) {
      item.cid = sanitizeCid(att.cid);
      item.contentDisposition = 'inline';
    } else {
      item.contentDisposition = 'attachment';
    }
    list.push(item);
  }
  return list;
}

module.exports = {
  ATTACHMENTS_ROOT,
  INLINE_IMAGE_TYPES,
  formatBytes,
  sanitizeFilename,
  sanitizeCid,
  isBlockedExtension,
  isAllowedInlineImage,
  saveAttachmentBuffer,
  readAttachmentBuffer,
  deleteAttachmentFile,
  deleteEmailAttachmentFiles,
  parseBase64AttachmentInput,
  buildNodemailerAttachments,
};
