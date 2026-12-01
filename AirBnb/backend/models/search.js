const { Schema, model } = require('mongoose');
// Cursor for the search index sync: the last (updatedAt, _id) pair already pushed.
module.exports = model('SearchSync', new Schema({ _id: String, at: Date, lastId: Schema.Types.ObjectId }, { collection: 'search_sync' }));
