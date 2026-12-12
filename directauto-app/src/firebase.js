// Firebase Admin SDK - used to (1) verify Firebase Auth ID tokens sent by the browser,
// and (2) upload car images to Firebase Storage from the admin panel.
//
// It initialises lazily and degrades gracefully: if no service-account credentials are
// configured yet, auth-protected routes return 503 but the public buyer-facing site still
// works. Configure it by setting FIREBASE_SERVICE_ACCOUNT (the full service-account JSON as
// a single-line string) and FIREBASE_STORAGE_BUCKET in the Railway variables.
let admin = null;     // { app, auth(), storage() } once initialised
let initError = null;

// firebase-admin 14 has only the modular API (firebase-admin/app, /auth, /storage), so the pieces are
// loaded separately and wrapped in one small object the rest of this file uses.
function init() {
  if (admin || initError) return admin;
  try {
    const { initializeApp, getApps, cert } = require('firebase-admin/app');
    let app = getApps()[0];
    if (!app) {
      const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
      if (!raw) {
        initError = new Error('FIREBASE_SERVICE_ACCOUNT is not set');
        console.warn('[firebase] not configured - auth & image upload are disabled until FIREBASE_SERVICE_ACCOUNT is set.');
        return null;
      }
      const serviceAccount = JSON.parse(raw);
      app = initializeApp({
        credential: cert(serviceAccount),
        storageBucket: process.env.FIREBASE_STORAGE_BUCKET || undefined,
      });
      console.log('[firebase] initialised for project:', serviceAccount.project_id);
    }
    const { getAuth } = require('firebase-admin/auth');
    const { getStorage } = require('firebase-admin/storage');
    admin = { app, auth: () => getAuth(app), storage: () => getStorage(app) };
  } catch (err) {
    initError = err;
    console.error('[firebase] initialisation failed:', err.message);
  }
  return admin;
}

function isConfigured() {
  return !!init();
}

async function verifyIdToken(idToken) {
  const sdk = init();
  if (!sdk) throw new Error('Firebase is not configured on the server');
  return sdk.auth().verifyIdToken(idToken);
}

function bucket() {
  const sdk = init();
  if (!sdk) throw new Error('Firebase is not configured on the server');
  return sdk.storage().bucket();
}

// A one-time link for "verify email" or "reset password". We email it ourselves (see authmail.js), so the
// message comes from the business address instead of Firebase's generic sender.
async function actionLink(kind, email, continueUrl) {
  const sdk = init();
  if (!sdk) throw new Error('Firebase is not configured on the server');
  const a = sdk.auth();
  const make = (settings) => (kind === 'verify' ? a.generateEmailVerificationLink(email, settings) : a.generatePasswordResetLink(email, settings));
  try { return await make(continueUrl ? { url: continueUrl } : undefined); }
  catch (e) {
    // The website address is not in Authentication > Settings > Authorized domains yet: still send a working link.
    if (continueUrl && /domain|continue|allowlist|authorized/i.test(`${e.code} ${e.message}`)) return make(undefined);
    throw e;
  }
}

// True when Firebase has an account for this email. Used so a reset link is only ever created for real accounts.
async function userExists(email) {
  const sdk = init();
  if (!sdk) throw new Error('Firebase is not configured on the server');
  try { await sdk.auth().getUserByEmail(email); return true; }
  catch (e) { if (/user-not-found|email-not-found/i.test(`${e.code} ${e.message}`)) return false; throw e; }
}

module.exports = { init, isConfigured, verifyIdToken, bucket, actionLink, userExists };
