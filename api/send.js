import { createHash, timingSafeEqual } from 'crypto';

// Password for the Email Distribution Suite.
// Set APP_PASSWORD in Vercel (Settings > Environment Variables) to override it.
const APP_PASSWORD = process.env.APP_PASSWORD || '';

function passwordMatches(supplied) {
  if (typeof supplied !== 'string' || !supplied) return false;
  const a = createHash('sha256').update(supplied).digest();
  const b = createHash('sha256').update(APP_PASSWORD).digest();
  return timingSafeEqual(a, b);
}

const DEFAULT_LOGO = '';
const BLOB_HOST_SUFFIX = '.public.blob.vercel-storage.com';

// Attachment limits (keep in sync with the front end).
// Vercel caps request bodies at ~4.5 MB and base64 adds ~33%, so stay small.
const MAX_ATTACHMENT_COUNT = 5;
const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024;
const MAX_ATTACHMENTS_TOTAL_BYTES = 3 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set([
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
  'txt', 'csv', 'rtf', 'png', 'jpg', 'jpeg', 'zip'
]);

// Only accept HTTPS images that came from our own upload storage
function validateImageUrl(value) {
  const parsed = new URL(value);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password ||
      !parsed.hostname.endsWith(BLOB_HOST_SUFFIX)) {
    throw new Error('Invalid image URL');
  }
  return parsed.href;
}

// Validates attachments and returns Brevo's format
function validateAttachments(input) {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new Error('Attachments are invalid.');
  if (input.length > MAX_ATTACHMENT_COUNT) {
    throw new Error(`A maximum of ${MAX_ATTACHMENT_COUNT} attachments is allowed.`);
  }

  let total = 0;
  return input.map(item => {
    if (!item || typeof item.filename !== 'string' || typeof item.content !== 'string') {
      throw new Error('An attachment is invalid.');
    }

    const name = item.filename.split(/[\\/]/).pop().replace(/[\u0000-\u001f]/g, '').trim();
    const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';

    if (!name || name.length > 150 || !ALLOWED_EXTENSIONS.has(ext)) {
      throw new Error(`"${name || 'File'}" is not an allowed attachment type.`);
    }

    const content = item.content.replace(/\s/g, '');
    if (!content || !/^[A-Za-z0-9+/]+={0,2}$/.test(content)) {
      throw new Error(`"${name}" could not be read. Please attach it again.`);
    }

    const bytes = Buffer.from(content, 'base64').length;
    if (bytes === 0 || bytes > MAX_ATTACHMENT_BYTES) {
      throw new Error(`"${name}" is empty or larger than ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB.`);
    }

    total += bytes;
    if (total > MAX_ATTACHMENTS_TOTAL_BYTES) {
      throw new Error(`Attachments exceed the ${MAX_ATTACHMENTS_TOTAL_BYTES / 1024 / 1024} MB total limit.`);
    }

    return { name, content };
  });
}

export default async function handler(req, res) {
  if (!APP_PASSWORD || !passwordMatches(req.headers['x-app-password'])) {
    return res.status(401).json({ error: 'Unauthorized: Invalid password' });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  // Used by the login screen to check the password
  if (req.body && req.body.action === 'verify') {
    return res.status(200).json({ ok: true });
  }

  const { subject, body, contentHtml, signatureUrl, logoUrl, recipients, attachments } = req.body || {};

  if (!process.env.BREVO_API_KEY || !process.env.SENDER_EMAIL || !process.env.SENDER_NAME) {
    return res.status(500).json({ error: 'Email server configuration is incomplete.' });
  }

  if (typeof subject !== 'string' || typeof body !== 'string' ||
      !subject.trim() || (!body.trim() && !(typeof contentHtml === 'string' && contentHtml.trim()))) {
    return res.status(400).json({ error: 'Subject and message are required.' });
  }

  if (subject.length > 180 || body.length > 30000 || (typeof contentHtml === 'string' && contentHtml.length > 60000)) {
    return res.status(400).json({ error: 'Subject or message exceeds the allowed length.' });
  }

  if (!Array.isArray(recipients) || recipients.length === 0 || recipients.length > 200) {
    return res.status(400).json({ error: 'Provide between 1 and 200 recipients per batch.' });
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const cleanRecipients = [...new Set(
    recipients.filter(email => typeof email === 'string')
      .map(email => email.trim().toLowerCase())
  )];

  if (cleanRecipients.length !== recipients.length ||
      cleanRecipients.some(email => !emailRegex.test(email))) {
    return res.status(400).json({
      error: 'The recipient list contains invalid or duplicate addresses.'
    });
  }

  let safeSignature = '';
  let safeLogo = DEFAULT_LOGO;
  try {
    if (signatureUrl) safeSignature = validateImageUrl(signatureUrl);
    if (logoUrl) safeLogo = validateImageUrl(logoUrl);
  } catch {
    return res.status(400).json({ error: 'Logo or signature image is invalid. Please upload it again.' });
  }

  let safeAttachments = [];
  try {
    safeAttachments = validateAttachments(attachments);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
  }

  function sanitizeEmailHTML(input) {
    if (typeof input !== 'string') return '';

    let html = input.replace(/<!--[^]*?-->/g, '')
      .replace(/<(script|style|iframe|object|embed|svg|math|form|input|button)[^>]*>[^]*?<\/\1\s*>/gi, '')
      .replace(/<(script|style|iframe|object|embed|svg|math|form|input|button)\b[^>]*\/?>/gi, '');

    const tags = new Set([
      'p','br','strong','b','em','i','u','ul','ol','li',
      'div','span','h2','h3','a','img',
      'table','tbody','thead','tr','td','th'
    ]);

    const attrsAllowed = new Set([
      'href','src','alt','title','width','height','align','valign',
      'colspan','rowspan','border','cellpadding','cellspacing',
      'role','target'
    ]);

    const voidTags = new Set(['br','img']);

    return html.replace(/<\/?([a-zA-Z0-9]+)\b([^>]*)>/g, (whole, rawTag, rawAttrs) => {
      const tag = rawTag.toLowerCase();

      if (!tags.has(tag)) return '';
      if (whole.startsWith('</')) return voidTags.has(tag) ? '' : `</${tag}>`;

      let attrs = '';

      rawAttrs.replace(/([a-zA-Z_:][a-zA-Z0-9:._-]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g,
        (m, rn, q, dv, sv, bv) => {
          const name = rn.toLowerCase();
          const value = dv ?? sv ?? bv ?? '';

          if (name === 'style') {
            const safe = new Set([
              'color','background-color','font-family','font-size','line-height',
              'margin','margin-top','margin-bottom','padding','padding-top',
              'padding-bottom','text-align','vertical-align','width','max-width',
              'height','display','border','border-collapse','text-decoration',
              'table-layout','border-radius','letter-spacing','font-weight'
            ]);

            const decl = value.split(';').map(part => {
              const i = part.indexOf(':');
              if (i < 1) return '';

              const prop = part.slice(0, i).trim().toLowerCase();
              const val = part.slice(i + 1).trim();

              if (!safe.has(prop) || !val ||
                  /url\s*\(|expression|javascript:|[<>]/i.test(val) ||
                  !/^[a-zA-Z0-9#(),.%\s"'!-]+$/.test(val)) {
                return '';
              }

              return `${prop}:${val}`;
            }).filter(Boolean);

            if (decl.length) attrs += ` style="${escapeHTML(decl.join(';'))}"`;
            return m;
          }

          if (!attrsAllowed.has(name)) return m;

          if (name === 'src') {
            try {
              const u = new URL(value);
              if (u.protocol !== 'https:' || u.username || u.password ||
                  !u.hostname.endsWith(BLOB_HOST_SUFFIX)) return m;
            } catch {
              return m;
            }
          }

          if (name === 'href') {
            try {
              const u = new URL(value);
              if (!['https:', 'mailto:'].includes(u.protocol) ||
                  u.username || u.password) return m;
            } catch {
              return m;
            }
          }

          if (name === 'target' && value !== '_blank') return m;

          attrs += ` ${name}="${escapeHTML(value)}"`;
          return m;
        });

      return `<${tag}${attrs}>`;
    });
  }

  const safeSubject = escapeHTML(subject.trim());

  const paragraphs = escapeHTML(body.trim())
    .split(/\n{2,}/)
    .map(paragraph => `
      <p style="margin:0 0 18px;line-height:1.9;color:#48483F;font-size:15px;">
        ${paragraph.replace(/\n/g, '<br>')}
      </p>
    `).join('');

  const signature = safeSignature ? `
    <img src="${escapeHTML(safeSignature)}" alt="Signature"
      style="display:block;max-width:240px;max-height:110px;height:auto;margin-top:22px;">
  ` : '';

  const logo = escapeHTML(safeLogo);
  const richMessage = typeof contentHtml === 'string' && contentHtml.trim()
    ? sanitizeEmailHTML(contentHtml)
    : '';

  const messageContent = richMessage || paragraphs;

  const htmlContent = `
  <!DOCTYPE html>
  <html>
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
  </head>
  <body style="margin:0;padding:0;background:#F5F1E8;font-family:Arial,sans-serif;">
    <table width="100%" cellpadding="0" cellspacing="0" border="0"
      style="background:#F5F1E8;padding:35px 12px;">
      <tr><td align="center">
        <table width="600" cellpadding="0" cellspacing="0" border="0"
          style="max-width:600px;width:100%;background:#FFFFFF;">

          <tr>
            <td align="center" style="background:#59664D;padding:22px 25px 24px;">
              ${logo ? `<img src="${logo}" width="110" height="110" alt="Zoe-Life Natural Linen" style="display:block;width:110px;height:110px;max-width:110px;max-height:110px;object-fit:contain;border:0;margin:0 auto 15px;">` : `<div style="font-family:Georgia,serif;font-size:25px;letter-spacing:2px;color:#FFFFFF;margin:0 auto 15px;">ZOE-LIFE</div>`}
              <div style="height:1px;line-height:1px;background:#B8A889;width:52px;margin:0 auto 13px;">&nbsp;</div>
              <div style="font-size:9px;letter-spacing:3px;color:#E8E1D3;">
                NATURALLY INSPIRED • THOUGHTFULLY CREATED
              </div>
            </td>
          </tr>

          <tr><td style="padding:38px 35px 12px;">
            <div style="width:42px;height:2px;background:#B8A889;"></div>
            <h1 style="font-family:Georgia,serif;font-weight:normal;font-size:25px;
              line-height:1.4;color:#59664D;margin:25px 0;">${safeSubject}</h1>
          </td></tr>

          <tr><td style="padding:0 35px 35px;">
            ${messageContent}
            ${signature}
          </td></tr>

          <tr>
            <td style="padding:25px 30px;background:#F5F1E8;border-top:1px solid #E7E0D4;">
              <table width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td valign="top" style="font-size:11px;color:#756F63;line-height:1.9;">
                    <div style="font-family:Georgia,serif;font-size:17px;letter-spacing:2px;
                      color:#59664D;margin-bottom:8px;">ZOE-LIFE NATURAL LINEN</div>
                    <strong style="font-weight:normal;color:#59664D;">Naturally inspired. Thoughtfully created.</strong><br>
                    <a href="mailto:comfort@zoelife.co.za" style="color:#59664D;text-decoration:none;">comfort@zoelife.co.za</a><br>
                    <a href="https://zoelife.co.za" style="color:#59664D;text-decoration:none;">zoelife.co.za</a>
                  </td>
                  <td width="88" align="right" valign="middle" style="padding-left:12px;">
                    ${logo ? `<img src="${logo}" width="56" height="56" alt="Zoe-Life Natural Linen logo" style="display:block;width:56px;height:56px;max-width:56px;max-height:56px;object-fit:contain;border:0;margin-left:auto;">` : ''}
                  </td>
                </tr>
                <tr>
                  <td colspan="2" style="font-size:9px;color:#A49D91;letter-spacing:1px;padding-top:17px;">
                    WOVEN WITH GRATITUDE.
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <tr>
            <td align="center" style="padding:18px 30px 22px;background:#FFFFFF;border-top:1px solid #E7E0D4;">
              <p style="margin:0;font-size:10px;line-height:1.7;color:#657B5A;text-align:center;">
                You are receiving this email from Zoe-Life Natural Linen.<br>
                If you would prefer not to receive further communication from us, please let us know.
              </p>
            </td>
          </tr>
        </table>
      </td></tr>
    </table>
  </body>
  </html>`;

  const results = [];

  for (const email of cleanRecipients) {
    try {
      const payload = {
        sender: {
          email: process.env.SENDER_EMAIL,
          name: process.env.SENDER_NAME
        },
        to: [{ email }],
        subject: subject.trim(),
        htmlContent,
        textContent: body.trim() + '\n\nYou are receiving this email from Zoe-Life Natural Linen.\nIf you would prefer not to receive further communication from us, please let us know.',
        tags: ['ZOE-LIFE-Email-Distribution']
      };

      if (safeAttachments.length) payload.attachment = safeAttachments;

      const response = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'accept': 'application/json',
          'content-type': 'application/json',
          'api-key': process.env.BREVO_API_KEY
        },
        body: JSON.stringify(payload)
      });

      const data = await response.json().catch(() => ({}));

      if (response.ok) {
        results.push({
          email,
          status: 'sent',
          messageId: data.messageId || null
        });
      } else {
        results.push({
          email,
          status: 'failed',
          error: data.message || data.code || 'Brevo rejected the email.'
        });
      }
    } catch (error) {
      results.push({
        email,
        status: 'failed',
        error: error.message
      });
    }
  }

  // Always send one copy of the email to the founder
  const COPY_TO = process.env.COPY_EMAIL || '';
  let copySent = false;
  if (COPY_TO) {
  try {
    const copyPayload = {
      sender: {
        email: process.env.SENDER_EMAIL,
        name: process.env.SENDER_NAME
      },
      to: [{ email: COPY_TO }],
      subject: '[Copy] ' + subject.trim(),
      htmlContent,
      textContent: body.trim(),
      tags: ['Zoe-Life-Natural-Linen', 'Copy']
    };
    if (safeAttachments.length) copyPayload.attachment = safeAttachments;

    const copyResponse = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'accept': 'application/json',
        'content-type': 'application/json',
        'api-key': process.env.BREVO_API_KEY
      },
      body: JSON.stringify(copyPayload)
    });
    copySent = copyResponse.ok;
  } catch {
    copySent = false;
  }
  }

  const successful = results.filter(result => result.status === 'sent').length;

  return res.status(200).json({
    total: results.length,
    successful,
    failed: results.length - successful,
    copySent,
    results
  });
}
