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

let s3ClientInstance = null;
let s3SdkCache = null;

function getMissingSpacesVars() {
  const missing = [];
  if (!env.doSpacesEndpoint) missing.push('DO_SPACES_ENDPOINT');
  if (!env.doSpacesRegion) missing.push('DO_SPACES_REGION');
  if (!env.doSpacesBucket) missing.push('DO_SPACES_BUCKET');
  if (!env.doSpacesKey) missing.push('DO_SPACES_KEY');
  if (!env.doSpacesSecret) missing.push('DO_SPACES_SECRET');
  return missing;
}

function isSpacesConfigured() {
  return getMissingSpacesVars().length === 0;
}

function logStorageStatus() {
  const missing = getMissingSpacesVars();
  if (missing.length === 0) {
    console.log(
      `[Attachments] Storage: DigitalOcean Spaces (bucket: ${env.doSpacesBucket}, endpoint: ${env.doSpacesEndpoint}, prefix: ${env.doSpacesRootFolder})`
    );
    return;
  }
  const hasAnyExplicit = Boolean(
    env.doSpacesEndpoint || env.doSpacesBucket || env.doSpacesKey || env.doSpacesSecret
  );
  if (hasAnyExplicit) {
    console.warn(
      `[Attachments] WARNING: Incomplete DigitalOcean Spaces config — missing: ${missing.join(', ')}. Falling back to local disk: ${ATTACHMENTS_ROOT}`
    );
    return;
  }
  console.log(`[Attachments] Storage: Local disk (${ATTACHMENTS_ROOT})`);
}

function getSpacesSdk() {
  if (!s3SdkCache) {
    s3SdkCache = require('@aws-sdk/client-s3');
  }
  return s3SdkCache;
}

function getSpacesClient() {
  if (!isSpacesConfigured()) return null;
  if (!s3ClientInstance) {
    const { S3Client } = getSpacesSdk();
    s3ClientInstance = new S3Client({
      endpoint: env.doSpacesEndpoint,
      region: env.doSpacesRegion,
      forcePathStyle: false,
      credentials: {
        accessKeyId: env.doSpacesKey,
        secretAccessKey: env.doSpacesSecret,
      },
    });
  }
  return s3ClientInstance;
}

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

function makeSpacesObjectKey(relativePath) {
  const root = String(env.doSpacesRootFolder || 'attachments').replace(/^\/+|\/+$/g, '');
  return root ? `${root}/${relativePath}` : relativePath;
}

async function ensureDir(dirPath) {
  await fsp.mkdir(dirPath, { recursive: true });
}

/**
 * Validates and persists a Buffer to DigitalOcean Spaces (when configured)
 * or falls back cleanly to local VPS disk inside ATTACHMENTS_ROOT.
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
      const err = new Error(`Inline image "${safeName}" must be PNG, JPEG, GIF, or WebP.`);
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

  const relativePath = makeStorageRelativePath(safeName);

  // Primary: DigitalOcean Spaces (private object storage)
  if (isSpacesConfigured()) {
    const client = getSpacesClient();
    const { PutObjectCommand } = getSpacesSdk();
    const storageKey = makeSpacesObjectKey(relativePath);

    await client.send(
      new PutObjectCommand({
        Bucket: env.doSpacesBucket,
        Key: storageKey,
        Body: buffer,
        ContentType: safeMime,
        ACL: 'private',
        Metadata: {
          filename: encodeURIComponent(safeName).slice(0, 500),
        },
      })
    );

    return {
      filename: safeName,
      contentType: safeMime,
      size: buffer.length,
      storageProvider: 'spaces',
      storageKey,
      storagePath: '',
      contentBase64: '',
      cid: safeCid,
      isInline: Boolean(isInline && safeCid),
    };
  }

  // Fallback: Local VPS disk
  const fullPath = resolveSafeStoragePath(relativePath);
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
    storageProvider: 'local',
    storageKey: '',
    storagePath: relativePath,
    contentBase64: '',
    cid: safeCid,
    isInline: Boolean(isInline && safeCid),
  };
}

/**
 * Reads an attachment Buffer from DigitalOcean Spaces, local VPS disk, or legacy MongoDB base64.
 */
async function readAttachmentBuffer(attachment) {
  if (!attachment) return null;

  if (attachment.storageKey && isSpacesConfigured()) {
    const client = getSpacesClient();
    const { GetObjectCommand } = getSpacesSdk();
    try {
      const response = await client.send(
        new GetObjectCommand({
          Bucket: env.doSpacesBucket,
          Key: attachment.storageKey,
        })
      );
      if (!response?.Body) return null;
      const bytes = await response.Body.transformToByteArray();
      return Buffer.from(bytes);
    } catch (err) {
      if (err.name === 'NoSuchKey' || err.$metadata?.httpStatusCode === 404) {
        return null;
      }
      throw err;
    }
  }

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
 * Removes a single attachment file from DigitalOcean Spaces or local VPS disk.
 */
async function deleteAttachmentFile(target) {
  if (!target) return;

  // Accept either string (legacy local storagePath or Spaces key) or attachment ref object
  const storageKey =
    typeof target === 'object' ? target.storageKey || '' : '';
  const storagePath =
    typeof target === 'object' ? target.storagePath || '' : String(target || '');

  if (storageKey && isSpacesConfigured()) {
    try {
      const client = getSpacesClient();
      const { DeleteObjectCommand } = getSpacesSdk();
      await client.send(
        new DeleteObjectCommand({
          Bucket: env.doSpacesBucket,
          Key: storageKey,
        })
      );
    } catch (err) {
      console.warn('[Attachments] Failed to delete Spaces object:', storageKey, err.message);
    }
  }

  if (storagePath) {
    const fullPath = resolveSafeStoragePath(storagePath);
    if (!fullPath) return;
    try {
      await fsp.unlink(fullPath);
    } catch (err) {
      if (err.code !== 'ENOENT') {
        console.warn('[Attachments] Failed to remove local file:', fullPath, err.message);
      }
    }
  }
}

/**
 * Removes all stored attachment files (Spaces + local disk) for an array of email docs.
 */
async function deleteEmailAttachmentFiles(emailDocs = []) {
  const targets = [];
  for (const doc of emailDocs) {
    if (!Array.isArray(doc?.attachments)) continue;
    for (const att of doc.attachments) {
      if (att?.storageKey || att?.storagePath) {
        targets.push({
          storageKey: att.storageKey || '',
          storagePath: att.storagePath || '',
        });
      }
    }
  }
  if (!targets.length) return;
  await Promise.allSettled(targets.map((t) => deleteAttachmentFile(t)));
}

/**
 * Removes attachment files for deleted email docs ONLY if no other email doc still references them.
 * Must be called AFTER the email docs have been deleted from MongoDB.
 */
async function deleteUnreferencedAttachmentFiles(emailDocs = []) {
  const uniqueMap = new Map();
  for (const doc of emailDocs) {
    if (!Array.isArray(doc?.attachments)) continue;
    for (const att of doc.attachments) {
      const storageKey = att?.storageKey || '';
      const storagePath = att?.storagePath || '';
      if (!storageKey && !storagePath) continue;
      uniqueMap.set(`${storageKey}|${storagePath}`, { storageKey, storagePath });
    }
  }
  const candidates = [...uniqueMap.values()];
  if (!candidates.length) return;

  const keys = candidates.map((c) => c.storageKey).filter(Boolean);
  const paths = candidates.map((c) => c.storagePath).filter(Boolean);

  const Email = require('./email.model');
  const [stillUsedKeys, stillUsedPaths] = await Promise.all([
    keys.length
      ? Email.distinct('attachments.storageKey', { 'attachments.storageKey': { $in: keys } })
      : [],
    paths.length
      ? Email.distinct('attachments.storagePath', { 'attachments.storagePath': { $in: paths } })
      : [],
  ]);

  const usedKeySet = new Set(stillUsedKeys);
  const usedPathSet = new Set(stillUsedPaths);
  const deletable = candidates.filter(
    (c) =>
      (!c.storageKey || !usedKeySet.has(c.storageKey)) &&
      (!c.storagePath || !usedPathSet.has(c.storagePath))
  );
  if (!deletable.length) return;
  await Promise.allSettled(deletable.map((t) => deleteAttachmentFile(t)));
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
  isSpacesConfigured,
  getMissingSpacesVars,
  logStorageStatus,
  formatBytes,
  sanitizeFilename,
  sanitizeCid,
  isBlockedExtension,
  isAllowedInlineImage,
  saveAttachmentBuffer,
  readAttachmentBuffer,
  deleteAttachmentFile,
  deleteEmailAttachmentFiles,
  deleteUnreferencedAttachmentFiles,
  parseBase64AttachmentInput,
  buildNodemailerAttachments,
};
