require('dotenv').config();
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const express = require('express');
const session = require('express-session');
const MongoStore = require('connect-mongodb-session')(session);
const mongoose = require('mongoose');
const User = require('./models/user');
const { Job, Report } = require('./models/operations');
const { requireThat, field, money, equal, today } = require('./lib/domain');
const { csrf, authenticated, limit } = require('./lib/access');
const jobs = require('./lib/jobs');
const counts = new Map([
  ['booking_500', 0],
  ['booking_303', 0],
  ['booking_409', 0],
  ['slow_requests', 0],
  ['http_500', 0],
]);
// Route pattern (never the raw URL, which can carry tokens or search terms).
function routeOf(req) {
  const p = req.route?.path;
  return String(Array.isArray(p) ? p[0] : p || req.baseUrl || 'unmatched');
}
function record(key) {
  counts.set(key, (counts.get(key) || 0) + 1);
}
// Browsers may open the development server using either loopback spelling.
function localBrowserOrigin(origin, req, configured) {
  if (!origin || !configured) return false;
  try {
    const browser = new URL(origin);
    const app = new URL(configured);
    const loopback = ['localhost', '127.0.0.1', '[::1]'];
    return (
      loopback.includes(app.hostname) &&
      loopback.includes(browser.hostname) &&
      browser.protocol === app.protocol &&
      browser.port === app.port &&
      origin === browser.origin &&
      req.get('host') === browser.host
    );
  } catch {
    return false;
  }
}
function createApp(store) {
  const app = express(),
    frontend = path.join(__dirname, '../frontend');
  app.locals.locale = 'en';
  app.locals.t = (label) => label;
  app.locals.gstStates = require('./lib/gst').STATES;
  app.locals.assetV = process.env.RELEASE_ID || 'development';
  app.locals.discovery = require('./lib/discovery');
  const production = process.env.NODE_ENV === 'production';
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY_HOPS)
    app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS));
  app.set('view engine', 'ejs');
  app.set('views', path.join(frontend, 'views'));
  app.use((req, res, next) => {
    req.requestId = randomUUID();
    res.set('X-Request-Id', req.requestId);
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' https://tile.openstreetmap.org https://res.cloudinary.com; style-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; connect-src 'self' " +
        String(process.env.PUBLIC_ORIGIN || '').replace(/^http/, 'ws') +
        (require('./lib/payments').enabled()
          ? ' https://rzp.io https://rzp.io.in https://rzp.in https://pages.razorpay.com'
          : ''),
    });
    if (production) res.set('Strict-Transport-Security', 'max-age=31536000');
    const start = Date.now();
    res.on('finish', () => {
      record('http_' + res.statusCode);
      if (Date.now() - start > 1000) record('slow_requests');
      require('./lib/log').log.info('http', {
        requestId: req.requestId,
        method: req.method,
        path: routeOf(req),
        status: res.statusCode,
        ms: Date.now() - start,
        ...(req.user ? { user: String(req.user._id) } : {}),
      });
      if (req.method === 'POST' && req.path === '/book')
        record('booking_' + res.statusCode);
    });
    next();
  });
  app.post(
    '/webhooks/razorpay',
    express.raw({ type: 'application/json', limit: '128kb' }),
    async (req, res) => {
      const payments = require('./lib/payments');
      const event = payments.verifiedBody(
        req.body,
        req.get('x-razorpay-signature')
      );
      if (event.event === 'payment_link.paid')
        await payments.capturePayment(
          event.payload?.payment_link?.entity,
          event.payload?.payment?.entity
        );
      else if (event.event?.startsWith('payment.dispute.'))
        await payments.dispute(event);
      res.sendStatus(200);
    }
  );
  app.post(
    '/webhooks/identity',
    express.raw({ type: 'application/json', limit: '16kb' }),
    async (req, res) => {
      const identity = require('./lib/identity');
      const result = identity.verifyResult(req.body, req.get('x-signature'));
      await identity.applyResult(require('./models/user'), result);
      res.sendStatus(200);
    }
  );
  app.get('/health/version', (req, res) =>
    res.json({ release: process.env.RELEASE_ID || 'development' })
  );
  app.get('/health/live', (req, res) => res.sendStatus(200));
  app.get('/health/ready', async (req, res) => {
    try {
      // Fail fast: a probe that hangs while the database is down is worse than a 503.
      await Promise.race([
        mongoose.connection.db.admin().ping(),
        new Promise((resolve, reject) => setTimeout(() => reject(Error('timeout')), 2000)),
      ]);
      res.sendStatus(200);
    } catch {
      res.sendStatus(503);
    }
  });
  app.get('/metrics', async (req, res) => {
    if (
      !process.env.METRICS_TOKEN ||
      !equal(req.get('authorization'), 'Bearer ' + process.env.METRICS_TOKEN)
    )
      return res.sendStatus(403);
    const [pending, retrying, dead] = await Promise.all([
      Job.countDocuments({ deadAt: null }),
      Job.countDocuments({ attempts: { $gte: 3 } }),
      Job.countDocuments({ deadAt: { $type: 'date' } }),
    ]);
    res.type('text/plain').send(
      [...counts]
        .map(([k, v]) => 'stay_' + k + '_total ' + v)
        .concat(
          'stay_delivery_pending ' + pending,
          'stay_delivery_retrying ' + retrying,
          'stay_delivery_dead ' + dead
        )
        .join('\n') + '\n'
    );
  });
  app.get('/robots.txt', (req, res) => {
    const origin = new URL(process.env.PUBLIC_ORIGIN).origin;
    res
      .type('text')
      .send(
        'User-agent: *\nDisallow: /admin\nDisallow: /settings\nDisallow: /bookings\nDisallow: /inbox\nDisallow: /shared/\nSitemap: ' +
          origin +
          '/sitemap.xml\n'
      );
  });
  app.get('/sitemap.xml', async (req, res) => {
    const Home = require('./models/home'),
      origin = new URL(process.env.PUBLIC_ORIGIN).origin;
    const size = 1000,
      ns = 'http://www.sitemaps.org/schemas/sitemap/0.9';
    if (req.query.page === undefined) {
      const count = await Home.countDocuments({ status: 'published' }),
        pages = Math.max(1, Math.ceil(count / size));
      const links = Array.from(
        { length: pages },
        (_, i) =>
          '<sitemap><loc>' +
          origin +
          '/sitemap.xml?page=' +
          (i + 1) +
          '</loc></sitemap>'
      ).join('');
      return res
        .type('application/xml')
        .send('<sitemapindex xmlns="' + ns + '">' + links + '</sitemapindex>');
    }
    const page = require('./lib/domain').integer(req.query.page, 1, 50000);
    const homes = await Home.find({ status: 'published' })
      .sort({ _id: 1 })
      .skip((page - 1) * size)
      .limit(size)
      .select('_id')
      .lean();
    const paths = [
      ...(page === 1 ? ['/homes', '/explore', '/protection'] : []),
      ...homes.map((home) => '/homes/' + home._id),
    ];
    res
      .type('application/xml')
      .send(
        '<urlset xmlns="' +
          ns +
          '">' +
          paths
            .map((path) => '<url><loc>' + origin + path + '</loc></url>')
            .join('') +
          '</urlset>'
      );
  });
  app.use(require('compression')());
  // Static assets are referenced as /file?v=<release>; a matching version may be cached forever.
  const release = process.env.RELEASE_ID || 'development';
  const assetHeaders = (req, res) =>
    res.set(
      'Cache-Control',
      req.query.v === release && release !== 'development'
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=300, stale-while-revalidate=86400'
    );
  const sendAsset = (file) => (req, res) => {
    assetHeaders(req, res);
    res.sendFile(path.join(frontend, file));
  };
  const staticOptions = {
    setHeaders: (res, file) =>
      res.set(
        'Cache-Control',
        res.req.query.v === release && release !== 'development'
          ? 'public, max-age=31536000, immutable'
          : /\.(woff2|jpg|jpeg|png|webp|svg)$/.test(file)
            ? 'public, max-age=604800'
            : 'public, max-age=300, stale-while-revalidate=86400'
      ),
  };
  app.use(
    '/leaflet',
    express.static(path.dirname(require.resolve('leaflet')), { maxAge: '7d' })
  );
  app.get('/design-system', (req, res) =>
    res.render('components', { user: null, csrf: '' })
  );
  app.get('/manifest.webmanifest', (req, res) =>
    res.type('application/manifest+json').set('Cache-Control', 'public, max-age=3600').json({
      name: 'Aashray', short_name: 'Aashray', description: 'Find and book homes across India.',
      start_url: '/homes', scope: '/', display: 'standalone', background_color: '#ffffff', theme_color: '#91132e', lang: 'en',
      icons: [
        { src: '/design/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/design/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
        { src: '/design/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    })
  );
  app.get('/offline-worker.js', (req, res) =>
    res.sendFile(path.join(frontend, 'public/design/offline-worker.js'))
  );
  app.use('/design', express.static(path.join(frontend, 'public/design'), staticOptions));
  app.get('/discovery.js', sendAsset('public/discovery.js'));
  app.get('/map.css', sendAsset('public/map.css'));
  app.get('/gallery.js', sendAsset('public/gallery.js'));
  app.get('/output.css', sendAsset('public/output.css'));
  app.use(
    express.urlencoded({ extended: false, limit: '32kb', parameterLimit: 30 })
  );
  app.use(require('./lib/sanitize').noOperators);
  app.use(
    session({
      name: 'sessionId',
      secret: process.env.SESSION_SECRET,
      store,
      resave: false,
      saveUninitialized: false,
      cookie: {
        maxAge: 86400000,
        httpOnly: true,
        sameSite: 'lax',
        secure: production,
      },
    })
  );
  app.use(async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    req.user = req.session.userId
      ? await User.findById(req.session.userId)
      : null;
    if (
      req.session.userId &&
      (!req.user ||
        req.user.disabledAt ||
        req.user.version !== req.session.version)
    ) {
      await new Promise((ok, fail) =>
        req.session.regenerate((e) => (e ? fail(e) : ok()))
      );
      req.user = null;
    }
    const { supported, translate } = require('./lib/locale');
    if (req.method === 'GET' && supported.includes(req.query.lang))
      req.session.language = req.query.lang;
    const locale = req.session.language || 'en';
    const fx = require('./lib/fx');
    const fxCurrency = fx.choose(req.session.currency);
    const fxTable = fxCurrency === 'INR' ? {} : await fx.rates();
    Object.assign(res.locals, {
      locale,
      t: (label) => translate(locale, label),
      currency: fxCurrency,
      fxCurrencies: require('./lib/fx').SUPPORTED,
      approx: (minor) => require('./lib/fx').approx(minor, fxCurrency, fxTable),
      user: req.user,
      isLoggedIn: Boolean(req.user),
      userType: req.user?.userType,
      pageTitle: 'Aashray',
      currentPage: '',
      money,
      today,
      csrf: req.session.csrf || '',
    });
    if (req.method === 'POST') {
      const origin = req.get('origin');
      const trusted =
        Boolean(origin) &&
        (origin === process.env.PUBLIC_ORIGIN ||
          (!production &&
            localBrowserOrigin(origin, req, process.env.PUBLIC_ORIGIN)));
      requireThat(
        !origin || trusted,
        'Open the app at its configured address, reload the form, and submit again.',
        403
      );
      if (req.is('multipart/form-data')) {
        requireThat(
          trusted &&
            /^\/(host\/(add-home|edit-home\/[a-f\d]{24})|inbox\/[a-f\d]{24})$/.test(req.path),
          'Invalid upload origin or route.',
          403
        );
        return next();
      }
    }
    if (req.method === 'GET' && !req.user && !req.path.startsWith('/auth/'))
      return next();
    csrf(req, res, next);
  });
  app.use('/', require('./Routes/extras').r);
  app.use('/admin', require('./Routes/admin'));
  app.use('/', require('./Routes/settings'));
  app.use('/', require('./Routes/community'));
  app.use('/', require('./Routes/wishlists').router);
  app.use(require('./lib/device').issue);
  app.use('/', require('./Routes/support'));
  app.use('/', require('./Routes/trust'));
  app.use('/', require('./Routes/push'));
  app.use('/', require('./Routes/storeRouter'));
  app.use('/auth', require('./Routes/authRouter'));
  app.use('/host', require('./Routes/hostRouter'));
  app.get('/currency', (req, res) => {
    const fx = require('./lib/fx');
    if (fx.SUPPORTED.includes(req.query.code)) req.session.currency = req.query.code;
    res.redirect(303, /^\/(?![/\\])/.test(req.query.next || '') ? req.query.next : '/homes');
  });
  app.get('/account', authenticated, (req, res) => res.render('account'));
  app.get('/terms', (req, res) => res.render('terms'));
  app.post(
    '/support',
    authenticated,
    limit('support', 10, 3600000),
    async (req, res) => {
      const message = field(req.body.message, 2000);
      const report = await Report.create({
        userId: req.user._id,
        homeId: req.body.homeId || undefined,
        message,
      });
      res.render('message', {
        title: 'Support request received',
        message:
          'Your reference is ' +
          report.id +
          '. Support will reply to your account email.',
      });
    }
  );
  app.use((req, res) =>
    res.status(404).render('message', {
      title: 'Page not found',
      message: 'Check the address or browse available stays.',
    })
  );
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status =
      err.name === 'CastError'
        ? 400
        : err.code === 11000
          ? 409
          : err.name === 'MulterError'
            ? 413
            : err.status || 500;
    const message =
      err.code === 11000
        ? 'These dates or details are already in use.'
        : err.name === 'MulterError'
          ? 'Upload exceeds the allowed limits.'
          : err.name === 'CastError'
            ? 'Invalid identifier.'
            : err instanceof require('./lib/domain').Problem
              ? err.message
              : 'Unable to complete this request.';
    require('./lib/log').log.error('request_error', {
      requestId: req.requestId,
      status,
      type: err.name,
      path: routeOf(req),
    });
    if (!(status >= 400 && status < 500))
      require('./lib/monitoring').capture(err, {
        requestId: req.requestId,
        route: routeOf(req),
        status,
      });
    res
      .status(status >= 400 && status <= 599 ? status : 500)
      .render('message', {
        user: req.user || null,
        csrf: req.session?.csrf || '',
        title: 'Request unsuccessful',
        message,
        reference: req.requestId,
        recoveryUrl:
          status === 403 && req.method === 'POST'
            ? process.env.PUBLIC_ORIGIN
            : undefined,
      });
  });
  return app;
}
async function start() {
  for (const key of [
    'MONGODB_URI',
    'PUBLIC_ORIGIN',
    'SESSION_SECRET',
    'CLOUDINARY_CLOUD_NAME',
    'CLOUDINARY_API_KEY',
    'CLOUDINARY_API_SECRET',
    'MAIL_FROM',
    'RESEND_API_KEY',
  ]) {
    if (!process.env[key]) throw Error('Missing configuration: ' + key);
  }
  if (process.env.SESSION_SECRET.length < 32)
    throw Error('SESSION_SECRET must contain at least 32 characters');
  require('./lib/gst').parse(); // fail fast on a bad STAYS_GST_CONFIG
  const origin = new URL(process.env.PUBLIC_ORIGIN);
  if (
    origin.origin !== process.env.PUBLIC_ORIGIN ||
    (process.env.NODE_ENV === 'production' && origin.protocol !== 'https:')
  )
    throw Error('Invalid PUBLIC_ORIGIN');
  if (require('./lib/payments').enabled()) {
    if (
      !/^rzp_test_/.test(process.env.RAZORPAY_KEY_ID || '') ||
      !process.env.RAZORPAY_KEY_SECRET ||
      !process.env.RAZORPAY_WEBHOOK_SECRET
    )
      throw Error('Missing configuration: Razorpay test credentials');
  }
  await mongoose.connect(process.env.MONGODB_URI, {
    serverSelectionTimeoutMS: 5000,
    autoIndex: false,
  });
  await require('./lib/redis').connect();
  // Models disable autoIndex; this makes index changes in a release take effect (idempotent).
  if (process.env.ENSURE_INDEXES === 'true')
    await Promise.all(Object.values(mongoose.models).map((m) => m.createIndexes()));
  const db = mongoose.connection.db;
  const hello = await db.admin().command({ hello: 1 });
  if (!hello.setName && hello.msg !== 'isdbgrid')
    throw Error('MongoDB transactions require a replica set');
  if (
    !(await db
      .collection('schema_versions')
      .findOne({ _id: require('./scripts/migrate').galleryVersion }))
  )
    throw Error('Run the inventory migration before starting');
  if (
    require('./lib/payments').enabled() &&
    !(await db
      .collection('schema_versions')
      .findOne({ _id: 'booking-payments-v4' }))
  )
    throw Error('Run the payment migration before enabling checkout');
  if (
    !(await db.collection('schema_versions').findOne({ _id: 'community-v5' }))
  )
    throw Error('Apply the community index migration before starting');
  const store = new MongoStore({
    uri: process.env.MONGODB_URI,
    collection: 'sessions',
  });
  store.on('error', () => console.error('session_store_error'));
  await store.initialConnectionPromise;
  const app = createApp(store);
  const server = app.listen(process.env.PORT || 3000, () =>
    console.log('Aashray is ready at ' + origin.origin)
  );
  const redisOn = Boolean(require('./lib/redis').get());
  // WebSocket rooms live in one process: with several workers they need Redis fan-out.
  const clustered = Number(process.env.WEB_CONCURRENCY || 1) > 1;
  const wsOn = process.env.WS_ENABLED !== 'false' && (!clustered || redisOn);
  const busSub = wsOn && redisOn ? await require('./lib/bus').start() : null;
  if (wsOn)
    require('./lib/realtime').attach(
      server,
      require('./lib/chat').deps({
        store,
        secret: process.env.SESSION_SECRET,
        origin: origin.origin,
      })
    );
  let running = null;
  // WORKER_INLINE=false lets web-only processes skip the job loop (cluster.js runs it in one worker).
  const timer = setInterval(() => {
    if (process.env.WORKER_INLINE === 'false') return;
    if (!running)
      running = jobs
        .tick()
        .catch(() => console.error('job_worker_error'))
        .finally(() => {
          running = null;
        });
  }, 1000);
  const shutdown = () => {
    clearInterval(timer);
    server.close(async () => {
      await running;
      await store.client.close();
      if (busSub) await busSub.quit().catch(() => {});
      await require('./lib/redis').close();
      await mongoose.disconnect();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 15000).unref();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}
function run() {
  return start().catch((e) => {
    console.error(
      e.message.startsWith('Missing configuration:')
        ? e.message
        : 'Startup failed. Check configuration, replica set and migration status.'
    );
    process.exit(1);
  });
}
if (require.main === module) run();
module.exports = { createApp, run };
