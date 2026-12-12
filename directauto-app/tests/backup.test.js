// Backup ZIP round trip: photos and data go in, and come back out byte for byte.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const B = require('../src/backupPhotos');

const PHOTO = '/assets/brand/icon.png';
const data = { counts: { vehicle: 1 }, tables: { vehicle: [{ id: 1, images: [PHOTO, '/assets/missing-photo.jpg'] }], testimonials: [] } };

test('writes a backup zip and reads it back', async () => {
  const z = await B.zipToBuffer(data, 50 * 1024 * 1024);
  assert.ok(z && z.buffer.length > 0, 'zip was made');
  assert.strictEqual(z.photos, 1);
  assert.strictEqual(z.missing, 1);

  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bk-')), 'b.zip');
  fs.writeFileSync(file, z.buffer);
  const zip = await B.openZip(file);
  try {
    const manifest = JSON.parse((await zip.read('data.json', B.MAX_DATA)).toString('utf8'));
    assert.strictEqual(manifest.version, 2);
    assert.strictEqual(manifest.images.files.length, 1);
    const entry = manifest.images.files[0];
    const photo = await zip.read(entry.path, B.MAX_PHOTO);
    assert.ok(photo.equals(fs.readFileSync(path.join(__dirname, '..', 'public', PHOTO))), 'photo is identical');
    assert.ok(zip.has('README.txt'));
  } finally { zip.close(); }
});

test('gives up when the photos are larger than allowed', async () => {
  assert.strictEqual(await B.zipToBuffer(data, 10), null);
});
