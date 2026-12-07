const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { randomBytes, createHash } = require('node:crypto');
const { isEmail } = require('validator');
const User = require('../models/user');
const { Job } = require('../models/operations');
const { field, requireThat } = require('../lib/domain');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const emailOf = (value) => field(value, 254).toLowerCase();
function passwordOf(value) {
  requireThat(
    typeof value === 'string' &&
      value.length >= 12 &&
      Buffer.byteLength(value) <= 72,
    'Use a password of at least 12 characters and at most 72 bytes.'
  );
  return value;
}
async function issue(user, kind, session) {
  const token = randomBytes(32).toString('hex');
  user[kind + 'Hash'] = hash(token);
  user[kind + 'Expires'] = new Date(Date.now() + 3600000);
  await user.save({ session });
  await Job.create(
    [
      {
        kind: 'email',
        payload: {
          to: user.email,
          subject:
            kind === 'reset' ? 'Reset your password' : 'Verify your email',
          text:
            'Open this link within one hour: ' +
            process.env.PUBLIC_ORIGIN +
            '/auth/' +
            kind +
            '/' +
            token,
          expires: user[kind + 'Expires'],
        },
      },
    ],
    { session }
  );
}
function form(name) {
  return (req, res) => res.render('auth/' + name, { errors: [], oldInput: {} });
}
async function login(req, user) {
  const dest = req.session.returnTo || '/';
  await new Promise((resolve, reject) =>
    req.session.regenerate((e) => (e ? reject(e) : resolve()))
  );
  req.session.userId = user.id;
  req.session.version = user.version;
  await new Promise((resolve, reject) =>
    req.session.save((e) => (e ? reject(e) : resolve()))
  );
  return dest;
}
exports.getLogin = form('login');
exports.getSignup = form('signup');
exports.postSignUp = async (req, res) => {
  const { firstName, lastName, userType, terms, confirmPassword } = req.body;
  try {
    const email = emailOf(req.body.email),
      password = passwordOf(req.body.password);
    requireThat(
      isEmail(email) &&
        password === confirmPassword &&
        terms === 'on' &&
        ['guest', 'host'].includes(userType),
      'Check email, password confirmation, account type and terms.'
    );
    const user = new User({
      email,
      password: await bcrypt.hash(password, 12),
      userType,
      firstName: field(firstName, 80),
      lastName: field(lastName || '', 80, false),
      termsAcceptedAt: new Date(),
    });
    await mongoose.connection.transaction((session) =>
      issue(user, 'verify', session)
    );
    const dest = await login(req, user);
    if (dest !== '/') req.session.afterVerification = dest;
    res.redirect(303, '/account');
  } catch (e) {
    if (e.status !== 422 && e.code !== 11000) throw e;
    res.status(422).render('auth/signup', {
      errors: [
        e.code === 11000
          ? 'Unable to create an account with those details.'
          : e.message,
      ],
      oldInput: { firstName, lastName, email: req.body.email, userType },
    });
  }
};
const dummy = bcrypt.hashSync(randomBytes(24).toString('hex'), 12);
exports.postLogin = async (req, res) => {
  const email = emailOf(req.body.email);
  const user = await User.findOne({ email }).select('+password +otpSecret');
  const matches = await bcrypt.compare(
    typeof req.body.password === 'string' ? req.body.password : '',
    user?.password || dummy
  );
  if (
    !matches ||
    !user ||
    user.disabledAt ||
    !(await require('../lib/two-factor').consume(user, req.body.code))
  )
    return res.status(422).render('auth/login', {
      errors: ['Invalid email or password.'],
      oldInput: { email },
    });
  res.redirect(303, await login(req, user));
};
exports.postLogout = async (req, res) => {
  await new Promise((resolve, reject) =>
    req.session.destroy((e) => (e ? reject(e) : resolve()))
  );
  res.clearCookie('sessionId');
  res.redirect(303, '/');
};
exports.requestToken = async (req, res) => {
  const kind = req.path === '/forgot' ? 'reset' : 'verify';
  const email = kind === 'verify' ? req.user.email : emailOf(req.body.email);
  await mongoose.connection.transaction(async (session) => {
    const user = await User.findOne({ email, disabledAt: null }).session(
      session
    );
    if (user && !(kind === 'verify' && user.verifiedAt))
      await issue(user, kind, session);
  });
  res.render('message', {
    title: 'Check your inbox',
    message: 'If eligible, the account will receive a single-use link.',
  });
};
exports.consume = async (req, res) => {
  const { kind, token } = req.params;
  requireThat(
    ['reset', 'verify'].includes(kind) && /^[a-f0-9]{64}$/.test(token),
    'Invalid account link.',
    400
  );
  const update =
    kind === 'verify'
      ? { $set: { verifiedAt: new Date() } }
      : {
          $set: {
            password: await bcrypt.hash(passwordOf(req.body.password), 12),
          },
          $inc: { version: 1 },
        };
  update.$unset = { [kind + 'Hash']: 1, [kind + 'Expires']: 1 };
  const user = await User.findOneAndUpdate(
    {
      [kind + 'Hash']: hash(token),
      [kind + 'Expires']: { $gt: new Date() },
      disabledAt: null,
    },
    update
  );
  requireThat(user, 'This link expired or has already been used.', 410);
  let dest = kind === 'verify' ? '/account' : '/auth/login';
  if (
    kind === 'verify' &&
    user.id === req.session.userId &&
    req.session.afterVerification
  ) {
    dest = req.session.afterVerification;
    delete req.session.afterVerification;
  }
  res.redirect(303, dest);
};
