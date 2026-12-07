// Content moderation: PII, off-platform payment and profanity detection.
const { requireThat } = require('./domain');
const PATTERNS = {
  email: /[\p{L}\p{N}._%+-]+\s?(?:@|\[at\]|\(at\))\s?[\p{L}\p{N}.-]+\.[a-z]{2,}/iu,
  phone: /(?:\+?\d[\s().-]*){10,}/u,
  link: /(?:https?:\/\/|www\.)\S+/iu,
  'off-platform-payment': /\b(?:pay(?:ing)?\s+(?:me\s+)?(?:directly|outside|cash|offline)|(?:upi|gpay|google\s?pay|phonepe|paytm|venmo|paypal|bank\s+transfer|wire|western\s+union)\b.{0,30}\b(?:to|me|id|number)|whats\s?app|telegram)\b/iu,
  profanity: /\b(?:fuck\w*|shit\w*|bitch\w*|bastard|asshole|cunt|madarchod|bhenchod|chutiya)\b/iu,
};
function scan(text) {
  const t = String(text || '').normalize('NFKC');
  return Object.entries(PATTERNS).filter(([, re]) => re.test(t)).map(([k]) => k);
}
const MESSAGE = {
  email: 'Keep contact details in Aashray.',
  phone: 'Keep contact details in Aashray.',
  link: 'Links are not allowed here.',
  'off-platform-payment': 'Payments must stay on Aashray.',
  profanity: 'Please keep the language respectful.',
};
// allow: categories permitted in this context (e.g. ['link'] for nothing).
function enforce(text, { allow = [] } = {}) {
  const found = scan(text).filter((k) => !allow.includes(k));
  requireThat(!found.length, found.length ? MESSAGE[found[0]] : '', 422);
  return text;
}
module.exports = { scan, enforce, PATTERNS };
