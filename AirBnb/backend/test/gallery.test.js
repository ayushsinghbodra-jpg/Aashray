const { test } = require('node:test');
const assert = require('node:assert/strict');
const { currentPhotos, planGallery } = require('../lib/gallery');

test('gallery limits allow replacement at capacity and reject ambiguous ordering', () => {
  const photos = Array.from({ length: 12 }, (_, index) => ({
    _id: String(index),
    url: 'https://example.test/' + index,
    caption: '',
  }));
  const home = { photos };
  assert.throws(
    () =>
      planGallery(home, { status: 'published', uploadMode: 'append' }, true),
    (e) => e.status === 422,
  );
  assert.equal(
    planGallery(home, { status: 'published', uploadMode: 'replace' }, true)
      .photos.length,
    11,
  );
  assert.throws(
    () => planGallery(home, { status: 'published', position_1: '1' }, false),
    (e) => e.status === 422,
  );
  assert.throws(
    () =>
      planGallery(
        home,
        { status: 'published', caption_0: 'x'.repeat(181) },
        false,
      ),
    (e) => e.status === 422,
  );
});

test('legacy cover survives metadata-only edits and supports replacement by older clients', () => {
  const home = {
    _id: 'stable-id',
    photo: { url: 'https://example.test/legacy' },
  };
  assert.equal(currentPhotos(home)[0]._id, home._id);
  assert.equal(
    planGallery(home, { status: 'published' }, false).photos[0].url,
    home.photo.url,
  );
  assert.equal(
    planGallery(home, { status: 'published' }, true).photos.length,
    0,
  );
});
