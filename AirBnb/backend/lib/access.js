const { createHash, randomBytes } = require('node:crypto');
const { Rate } = require('../models/operations');
const { requireThat, equal } = require('./domain');
function authenticated(req, res, next) {
  if (req.user) return next();
  if (req.method === 'GET')
    req.session.returnTo = /^\/(?![\/\\])/.test(req.originalUrl)
      ? req.originalUrl
      : '/';
  return res.redirect(303, '/auth/login');
}
function verified(req, res, next) {
  if (!req.user?.verifiedAt) {
    if (req.method === 'GET' && /^\/(?:book|host)\//.test(req.originalUrl))
      req.session.afterVerification = req.originalUrl;
    return res.redirect(303, '/account');
  }
  next();
}
function host(req, res, next) {
  requireThat(req.user?.userType === 'host', 'Host access required.', 403);
  next();
}
function csrf(req, res, next) {
  req.session.csrf ||= randomBytes(32).toString('hex');
  res.locals.csrf = req.session.csrf;
  if (req.method === 'POST')
    requireThat(
      equal(req.session.csrf, req.body?._csrf || req.get('x-csrf-token')),
      'Form expired. Reload the page and try again.',
      403
    );
  next();
}
function limit(scope, max, windowMs) {
  return async (req, res, next) => {
    const window = Math.floor(Date.now() / windowMs);
    const id = createHash('sha256')
      .update([scope, req.ip, window].join('|'))
      .digest('hex');
    const counter = await Rate.findOneAndUpdate(
      { _id: id },
      {
        $inc: { count: 1 },
        $setOnInsert: { expires: new Date((window + 1) * windowMs) },
      },
      { upsert: true, returnDocument: 'after' }
    );
    requireThat(
      counter.count <= max,
      'Too many requests. Try again later.',
      429
    );
    next();
  };
}
module.exports = { authenticated, verified, host, csrf, limit };
