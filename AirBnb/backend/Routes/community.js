const router = require('express').Router();
const mongoose = require('mongoose');
const { authenticated, verified, limit, csrf } = require('../lib/access');
const { requireThat, field, integer } = require('../lib/domain');
const { Thread, Message, Notice } = require('../models/community');
const Booking = require('../models/booking');
const Home = require('../models/home');
const members = (id) => ({ $or: [{ guestId: id }, { hostId: id }] });
async function threadFor(req) {
  const thread = await Thread.findOne({
    _id: req.params.id,
    ...members(req.user._id),
  });
  requireThat(thread, 'Conversation unavailable.', 404);
  return thread;
}
function side(thread, user) {
  return String(thread.hostId) === user.id ? 'host' : 'guest';
}
async function send(thread, user, text, session, image) {
  const booked = await Booking.exists({
    homeId: thread.homeId,
    userId: thread.guestId,
    hostId: thread.hostId,
    status: { $in: ['confirmed', 'checked-in', 'completed'] },
  }).session(session);
  requireThat(
    booked ||
      !/(?:@|https?:|www\.|whats\s*app|(?:\d[\s().+-]*){7,})/iu.test(
        text.normalize('NFKC')
      ),
    'Keep contact details in Aashray until the reservation is confirmed.'
  );
  require('../lib/moderation').enforce(text, { allow: booked ? ['email', 'phone', 'link'] : [] });
  const [message] = await Message.create(
    [{ threadId: thread._id, author: user._id, text, ...(image ? { image } : {}) }],
    { session }
  );
  const authorSide = side(thread, user);
  await Thread.updateOne(
    { _id: thread._id },
    {
      $set: {
        [authorSide + 'Read']: message._id,
        [authorSide + 'Typing']: null,
      },
    },
    { session }
  );
  await Notice.create(
    [
      {
        userId: authorSide === 'host' ? thread.guestId : thread.hostId,
        text: 'New message about ' + thread.title,
        path: '/inbox/' + thread.id,
      },
    ],
    { session }
  );
}
router.post(
  '/homes/:id/inquire',
  authenticated,
  verified,
  limit('inquiry', 10, 60000),
  async (req, res) => {
    const text = field(req.body.message, 2000);
    const home = await Home.findOne({
      _id: req.params.id,
      status: 'published',
    });
    requireThat(
      home && !home.hostId.equals(req.user._id),
      'Listing unavailable.',
      404
    );
    const key = {
      homeId: home._id,
      guestId: req.user._id,
      hostId: home.hostId,
    };
    const thread = await mongoose.connection.transaction(async (session) => {
      const record = await Thread.findOneAndUpdate(
        key,
        { $setOnInsert: { ...key, title: home.houseName } },
        { upsert: true, returnDocument: 'after', session }
      );
      await send(record, req.user, text, session);
      return record;
    });
    res.redirect(303, '/inbox/' + thread.id);
  }
);
router.get('/inbox', authenticated, async (req, res) => {
  const page = integer(req.query.page || 1, 1, 10000);
  const threads = await Thread.find(members(req.user._id))
    .sort({ updatedAt: -1, _id: -1 })
    .skip((page - 1) * 20)
    .limit(21);
  const rows = await Promise.all(
    threads.slice(0, 20).map(async (thread) => {
      const last = thread[side(thread, req.user) + 'Read'];
      const unread = await Message.countDocuments({
        threadId: thread._id,
        author: { $ne: req.user._id },
        ...(last ? { _id: { $gt: last } } : {}),
      });
      return { thread, unread };
    })
  );
  res.render('store/inbox', { rows, page, more: threads.length > 20 });
});
router.get('/inbox/:id', authenticated, async (req, res) => {
  const thread = await threadFor(req);
  const page = integer(req.query.page || 1, 1, 10000);
  const messages = await Message.find({ threadId: thread._id })
    .sort({ _id: -1 })
    .skip((page - 1) * 50)
    .limit(51);
  if (page === 1 && messages.length)
    await Thread.updateOne(
      { _id: thread._id },
      { $max: { [side(thread, req.user) + 'Read']: messages[0]._id } }
    );
  const peer = side(thread, req.user) === 'host' ? 'guest' : 'host';
  res.render('store/thread', {
    thread,
    messages: messages.slice(0, 50).reverse(),
    peerRead: thread[peer + 'Read'],
    page,
    more: messages.length > 50,
  });
});
router.post(
  '/inbox/:id',
  authenticated,
  verified,
  limit('chat', 45, 60000),
  ...require('../lib/media').parse,
  csrf,
  async (req, res) => {
    const thread = await threadFor(req);
    const text = field(req.body.message || '', 2000, !req.file);
    // One image per message. It is re-encoded, moderated and stored before the message commits;
    // an asset whose message fails to save is removed by its cleanup job within the hour.
    const media = req.file ? await require('../lib/media').upload(req.file) : null;
    await mongoose.connection.transaction(async (s) => {
      await send(thread, req.user, text, s, media?.photo);
      if (media) await require('../models/operations').Job.deleteOne({ _id: media.cleanup }, { session: s });
    });
    await require('../lib/chat').announceMessage(thread).catch(() => {});
    res.redirect(303, '/inbox/' + thread.id);
  }
);
router.post(
  '/inbox/:id/typing',
  authenticated,
  verified,
  limit('typing', 40, 60000),
  async (req, res) => {
    const thread = await threadFor(req);
    await Thread.updateOne(
      { _id: thread._id },
      {
        $set: {
          [side(thread, req.user) + 'Typing']: new Date(Date.now() + 6000),
        },
      }
    );
    res.sendStatus(204);
  }
);
router.get('/inbox/:id/events', authenticated, async (req, res) => {
  const thread = await threadFor(req);
  const peer = side(thread, req.user) === 'host' ? 'guest' : 'host';
  // Short SSE responses reconnect through normal session/ownership middleware.
  res.type('text/event-stream').set('Cache-Control', 'no-store');
  res.write('retry: 3500\n');
  const latest = await Message.findOne({ threadId: thread._id })
    .sort({ _id: -1 })
    .select('_id');
  res.end(
    'data: ' +
      JSON.stringify({
        latest: latest?.id,
        typing: thread[peer + 'Typing'] > new Date(),
        read: thread[peer + 'Read'],
      }) +
      '\n\n'
  );
});
router.get('/notifications', authenticated, async (req, res) => {
  const page = integer(req.query.page || 1, 1, 10000);
  const rows = await Notice.find({ userId: req.user._id })
    .sort({ _id: -1 })
    .skip((page - 1) * 30)
    .limit(31);
  res.render('store/notifications', {
    rows: rows.slice(0, 30),
    more: rows.length > 30,
    page,
  });
});
router.post('/notifications/read', authenticated, async (req, res) => {
  await Notice.updateMany(
    { userId: req.user._id, read: false },
    { $set: { read: true } }
  );
  res.redirect(303, '/notifications');
});
router.get('/reviews/:id', authenticated, async (req, res) => {
  const b = await Booking.findOne({
    _id: req.params.id,
    status: 'completed',
    $or: [{ userId: req.user._id }, { hostId: req.user._id }],
  });
  requireThat(b, 'Completed stay unavailable.', 404);
  res.render('store/review', {
    b,
    guest: b.userId.equals(req.user._id),
    categories: require('../lib/reviews').categories,
  });
});
router.post('/reviews/:id', authenticated, verified, async (req, res) => {
  await require('../lib/reviews').submit(req.params.id, req.user, req.body);
  res.redirect(303, '/reviews/' + req.params.id);
});
router.post('/reviews/:id/reply', authenticated, verified, async (req, res) => {
  const result = await Booking.updateOne(
    {
      _id: req.params.id,
      hostId: req.user._id,
      reviewsVisible: true,
      'guestReview.text': { $exists: true },
    },
    { $set: { hostReply: field(req.body.reply, 1500) } }
  );
  requireThat(result.matchedCount, 'Review unavailable.', 404);
  res.redirect(303, '/reviews/' + req.params.id);
});
router.post('/homes/:id/watch', authenticated, verified, async (req, res) => {
  const { PriceWatch } = require('../models/community');
  const home = await Home.findOne({ _id: req.params.id, status: 'published' });
  requireThat(home, 'Listing unavailable.', 404);
  const key = { homeId: home._id, userId: req.user._id };
  if (req.body.watch === 'on')
    await PriceWatch.updateOne(
      key,
      { $set: { threshold: home.nightlyMinor } },
      { upsert: true }
    );
  else await PriceWatch.deleteOne(key);
  res.redirect(303, '/homes/' + home.id);
});
module.exports = router;
