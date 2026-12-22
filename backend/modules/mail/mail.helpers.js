const { simpleParser } = require('mailparser');
const { saveAttachmentBuffer, sanitizeCid } = require('./attachment.storage');

function extractAddressList(field) {
  if (!field || !Array.isArray(field.value)) return [];
  return field.value
    .filter((entry) => entry && entry.address)
    .map((entry) => ({
      name: entry.name || '',
      address: String(entry.address).trim().toLowerCase(),
    }));
}

function buildSnippet(text, html) {
  const plain = (text || html?.replace(/<[^>]+>/g, ' ') || '')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.slice(0, 160);
}

/**
 * Parses a raw RFC-822 email stream or Buffer into a normalized Email document payload.
 * Saves attachments and inline cid images to VPS disk instead of MongoDB base64.
 */
async function parseRawEmail(rawSource) {
  const parsed = await simpleParser(rawSource);

  const fromList = extractAddressList(parsed.from);
  const toList = extractAddressList(parsed.to);
  const ccList = extractAddressList(parsed.cc);

  const attachments = [];
  for (const att of parsed.attachments || []) {
    const buffer = att.content;
    if (!buffer || !buffer.length) continue;
    const rawCid = sanitizeCid(att.cid || att.contentId || '');
    const isInline = Boolean(
      rawCid &&
        (String(att.contentDisposition || '').toLowerCase() === 'inline' ||
          att.related ||
          String(att.contentType || '').toLowerCase().startsWith('image/'))
    );
    try {
      const saved = await saveAttachmentBuffer({
        buffer,
        filename: att.filename || 'attachment',
        contentType: att.contentType || 'application/octet-stream',
        cid: rawCid,
        isInline,
        strictValidation: false,
      });
      if (saved) attachments.push(saved);
    } catch (err) {
      console.warn('[MailParser] Skipped incoming attachment:', att.filename, err.message);
    }
  }

  const text = parsed.text || '';
  const html = typeof parsed.html === 'string' ? parsed.html : '';

  return {
    messageId: parsed.messageId || '',
    inReplyTo: parsed.inReplyTo || '',
    from: fromList[0] || { name: '', address: 'unknown@local.test' },
    to: toList,
    cc: ccList,
    subject: parsed.subject || '(No Subject)',
    snippet: buildSnippet(text, html),
    text,
    html,
    attachments,
    date: parsed.date ? new Date(parsed.date) : new Date(),
  };
}

module.exports = { parseRawEmail, buildSnippet };
