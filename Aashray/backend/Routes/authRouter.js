const r = require('express').Router();
const c = require('../Controllers/authController');
const { authenticated, limit } = require('../lib/access');
const throttle = limit('accounts', 20, 900000);
r.get('/login', c.getLogin);
r.post('/login', throttle, c.postLogin);
r.get('/signup', c.getSignup);
r.post('/signup', throttle, c.postSignUp);
r.post('/logout', c.postLogout);
r.get('/forgot', (req, res) =>
  res.render('auth/token', { kind: 'forgot', action: '/auth/forgot' })
);
r.post('/forgot', throttle, c.requestToken);
r.post('/verify', authenticated, throttle, c.requestToken);
for (const kind of ['reset', 'verify']) {
  r.get('/' + kind + '/:token', (req, res) =>
    res.render('auth/token', { kind, action: req.originalUrl.split('?')[0] })
  );
  r.post('/' + kind + '/:token', throttle, (req, res) => {
    req.params.kind = kind;
    return c.consume(req, res);
  });
}
module.exports = r;
