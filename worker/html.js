import sanitizeHtml from 'sanitize-html';

const OPTIONS = {
  allowedTags: 'p br div h1 h2 h3 h4 ul ol li b strong i em u s code pre blockquote a'.split(' '),
  allowedAttributes: { a: ['href', 'rel'] },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowProtocolRelative: false,
  transformTags: { a: (tagName, { href }) => ({ tagName, attribs: { ...(href && { href }), rel: 'noopener noreferrer' } }) },
};

/* Every piece of user-written HTML passes through here before it is stored. */
export const cleanHtml = html => sanitizeHtml(html, OPTIONS);

/* Plain text as a piece of HTML, in the same form as cleanHtml would store it. */
export const escapeHtml = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
