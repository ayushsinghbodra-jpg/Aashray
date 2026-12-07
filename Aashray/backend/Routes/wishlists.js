const express = require('express');
const { randomBytes } = require('node:crypto');
const { Schema, model } = require('mongoose');
const { authenticated } = require('../lib/access');
const { field, integer, requireThat } = require('../lib/domain');
const Home = require('../models/home');
const schema = new Schema(
  {
    owner: { type: Schema.Types.ObjectId, required: true },
    name: { type: String, required: true },
    homes: [Schema.Types.ObjectId],
    shareKey: { type: String, select: false },
  },
  { timestamps: true }
);
schema.index({ owner: 1, _id: -1 });
const List = model('Wishlist', schema);
const router = express.Router();
async function renderList(req, res, list, shared) {
  requireThat(list, 'Wishlist unavailable.', 404);
  const page = integer(req.query.page || 1, 1, 10000);
  const homes = await Home.find({
    _id: { $in: list.homes },
    status: 'published',
  })
    .sort({ _id: -1 })
    .skip((page - 1) * 20)
    .limit(21);
  res.render('store/wishlist', {
    list,
    shared,
    homes: homes.slice(0, 20),
    page,
    more: homes.length > 20,
    shareUrl:
      !shared && list.shareKey
        ? process.env.PUBLIC_ORIGIN + '/shared/' + list.shareKey
        : null,
  });
}
router.get('/shared/:token', async (req, res) => {
  requireThat(
    /^[a-f0-9]{48}$/.test(req.params.token),
    'Wishlist unavailable.',
    404
  );
  await renderList(
    req,
    res,
    await List.findOne({ shareKey: req.params.token }),
    true
  );
});
router.get('/wishlists', authenticated, async (req, res) => {
  const page = integer(req.query.page || 1, 1, 10000);
  const rows = await List.find({ owner: req.user._id })
    .sort({ _id: -1 })
    .skip((page - 1) * 20)
    .limit(21);
  res.render('store/wishlists', {
    lists: rows.slice(0, 20),
    page,
    more: rows.length > 20,
  });
});
router.post('/wishlists', authenticated, async (req, res) => {
  const list = await List.create({
    owner: req.user._id,
    name: field(req.body.name, 80),
  });
  res.redirect(303, '/wishlists/' + list.id);
});
router.get('/wishlists/:id', authenticated, async (req, res) =>
  renderList(
    req,
    res,
    await List.findOne({ _id: req.params.id, owner: req.user._id }).select(
      '+shareKey'
    ),
    false
  )
);
router.post('/wishlists/:id/share', authenticated, async (req, res) => {
  const query = { _id: req.params.id, owner: req.user._id };
  const result = await List.updateOne(
    query,
    req.body.share === 'on'
      ? { $set: { shareKey: randomBytes(24).toString('hex') } }
      : { $unset: { shareKey: 1 } }
  );
  requireThat(result.matchedCount, 'Wishlist unavailable.', 404);
  res.redirect(303, '/wishlists/' + req.params.id);
});
router.post('/wishlists/:id/homes', authenticated, async (req, res) => {
  const remove = req.body.remove === '1',
    id = req.body.homeId;
  if (!remove)
    requireThat(
      await Home.exists({ _id: id, status: 'published' }),
      'Listing unavailable.',
      404
    );
  const result = await List.updateOne(
    { _id: req.params.id, owner: req.user._id },
    remove ? { $pull: { homes: id } } : { $addToSet: { homes: id } }
  );
  requireThat(result.matchedCount, 'Wishlist unavailable.', 404);
  res.redirect(303, '/wishlists/' + req.params.id);
});
module.exports = { router, List };
