const { integer, field, requireThat } = require('./domain');
const MAX_PHOTOS = 12;
function currentPhotos(home) {
  if (home?.photos?.length)
    return home.photos.map((p) => ({
      _id: p._id,
      url: p.url,
      public_id: p.public_id,
      caption: p.caption || '',
    }));
  return home?.photo?.url
    ? [
        {
          _id: home._id,
          url: home.photo.url,
          public_id: home.photo.public_id,
          caption: '',
        },
      ]
    : [];
}
function planGallery(home, body, hasFile) {
  const previous = currentPhotos(home);
  const kept = previous.flatMap((photo, i) => {
    if (body['remove_' + photo._id] === 'on') return [];
    const position = integer(
      body['position_' + photo._id] ?? i + 1,
      1,
      MAX_PHOTOS
    );
    const caption = field(
      body['caption_' + photo._id] ?? photo.caption,
      180,
      false
    );
    return [{ position, photo: { ...photo, caption } }];
  });
  requireThat(
    new Set(kept.map((p) => p.position)).size === kept.length,
    'Give each retained photo a different position.'
  );
  const photos = kept
    .sort((a, b) => a.position - b.position)
    .map((p) => p.photo);
  const mode = body.uploadMode || 'replace';
  requireThat(
    ['append', 'replace'].includes(mode),
    'Choose a valid upload action.'
  );
  if (hasFile && mode === 'replace') photos.shift();
  const count = photos.length + Number(hasFile);
  requireThat(count <= MAX_PHOTOS, 'A listing can have up to twelve photos.');
  requireThat(
    count || body.status === 'draft',
    'Keep at least one photo to publish this listing.'
  );
  const caption = field(body.newCaption || '', 180, false);
  return { photos, mode, caption };
}
module.exports = { currentPhotos, planGallery };
