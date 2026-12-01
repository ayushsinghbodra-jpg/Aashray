const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const multer = require('multer');
const cloud = require('../config/cloudinary');
const { Job } = require('../models/operations');
const { requireThat, Problem } = require('./domain');
const upload1 = multer({
  storage: multer.memoryStorage(),
  limits: {
    files: 1,
    fileSize: 5 * 1024 * 1024,
    fields: 80,
    fieldSize: 8192,
    parts: 82,
  },
}).single('photo');
// Multer parses nested field names (a[$ne]); screen them like other input.
const parse = [upload1, require('./sanitize').noOperators];
async function decode(buffer) {
  const png = buffer
    .subarray(0, 8)
    .equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  requireThat(
    png || buffer.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')),
    'Choose a JPEG or PNG image.'
  );
  const input = (png ? 'png' : 'jpeg') + ':-[0]';
  async function run(args, maxBytes) {
    const fs = require('node:fs/promises');
    const path = require('node:path');
    const dir = await fs.mkdtemp(
      path.join(require('node:os').tmpdir(), 'stays-image-')
    );
    let source, output;
    try {
      const sourcePath = path.join(dir, 'source');
      await fs.writeFile(sourcePath, buffer, { mode: 0o600 });
      source = await fs.open(sourcePath, 'r');
      output = await fs.open(path.join(dir, 'result'), 'wx+', 0o600);
      await new Promise((resolve, reject) => {
        const child = spawn(
          'convert',
          [
            '-limit',
            'memory',
            '64MiB',
            '-limit',
            'map',
            '64MiB',
            '-limit',
            'disk',
            '0',
            '-limit',
            'thread',
            '1',
            ...args,
          ],
          {
            stdio: [source.fd, output.fd, 'ignore'],
            timeout: 12000,
            killSignal: 'SIGKILL',
          }
        );
        child.on('error', reject);
        child.on('close', (code) =>
          code === 0
            ? resolve()
            : reject(new Problem(422, 'Image is invalid or too large.'))
        );
      });
      requireThat(
        (await output.stat()).size <= maxBytes,
        'Image exceeds output limits.'
      );
      return await fs.readFile(path.join(dir, 'result'));
    } finally {
      await source?.close();
      await output?.close();
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
  const dims = (await run(['-ping', input, '-format', '%w %h', 'info:'], 64))
    .toString()
    .trim()
    .split(' ')
    .map(Number);
  requireThat(
    dims.length === 2 && dims[0] * dims[1] <= 16000000,
    'Image exceeds 16 megapixels.'
  );
  return run(
    [
      input,
      '-auto-orient',
      '-resize',
      '1600x1600>',
      '-strip',
      '-quality',
      '82',
      'jpeg:-',
    ],
    5 * 1024 * 1024
  );
}
async function upload(file) {
  const bytes = await decode(file.buffer);
  await require('./image-moderation').assertAllowed(bytes);
  const public_id = 'airbnb_clone/' + randomUUID();
  const cleanup = await Job.create({
    kind: 'media',
    payload: { public_id },
    due: new Date(Date.now() + 3600000),
  });
  const result = await new Promise((resolve, reject) =>
    cloud.uploader
      .upload_stream({ public_id, overwrite: false, timeout: 30000 }, (e, r) =>
        e
          ? reject(
              new Problem(
                503,
                'The photo service is temporarily unavailable. Your listing changes have not been saved.'
              )
            )
          : resolve(r)
      )
      .end(bytes)
  );
  return { photo: { url: result.secure_url, public_id }, cleanup: cleanup._id };
}
module.exports = { parse, upload, decode };
