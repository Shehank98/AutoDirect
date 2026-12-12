// Firebase Admin wiring, tested without the internet: a throwaway service-account key is made here,
// so this checks that our code and the installed firebase-admin version still fit together.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({
  type: 'service_account', project_id: 'demo-test', private_key_id: 'test',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  client_email: 'test@demo-test.iam.gserviceaccount.com', client_id: '1',
});
process.env.FIREBASE_STORAGE_BUCKET = 'demo-test.appspot.com';
const fb = require('../src/firebase');

test('initialises from FIREBASE_SERVICE_ACCOUNT', () => {
  assert.strictEqual(fb.isConfigured(), true);
});

test('signs custom tokens with the service account (offline)', async () => {
  const token = await fb.init().auth().createCustomToken('user-1', { role: 'test' });
  const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
  assert.strictEqual(payload.uid, 'user-1');
  assert.strictEqual(payload.iss, 'test@demo-test.iam.gserviceaccount.com');
});

test('rejects a token that is not a real ID token', async () => {
  await assert.rejects(fb.verifyIdToken('not-a-token'));
});

test('opens the storage bucket', () => {
  const b = fb.bucket();
  assert.strictEqual(b.name, 'demo-test.appspot.com');
  assert.strictEqual(typeof b.file('x.jpg').save, 'function');
});

test('email action links and user lookup are still available', () => {
  const a = fb.init().auth();
  for (const f of ['generateEmailVerificationLink', 'generatePasswordResetLink', 'getUserByEmail', 'verifyIdToken']) assert.strictEqual(typeof a[f], 'function', f);
});
