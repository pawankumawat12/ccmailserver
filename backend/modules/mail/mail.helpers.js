const { simpleParser } = require('mailparser');

const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024; // 2 MB inline cap for MongoDB doc safety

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
 */
async function parseRawEmail(rawSource) {
  const parsed = await simpleParser(rawSource);

  const fromList = extractAddressList(parsed.from);
  const toList = extractAddressList(parsed.to);
  const ccList = extractAddressList(parsed.cc);

  const attachments = (parsed.attachments || []).map((att) => {
    const buffer = att.content;
    const size = att.size || (buffer ? buffer.length : 0);
    const shouldStore = buffer && size <= MAX_ATTACHMENT_BYTES;
    return {
      filename: att.filename || 'attachment',
      contentType: att.contentType || 'application/octet-stream',
      size,
      contentBase64: shouldStore ? buffer.toString('base64') : '',
    };
  });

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
