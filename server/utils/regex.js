/** Escapes text so it is matched literally inside a regular expression (search boxes). */
const escapeRegex = (s) => String(s ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

module.exports = { escapeRegex };
