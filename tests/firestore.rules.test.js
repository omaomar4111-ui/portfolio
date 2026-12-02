/**
 * Firestore Security Rules Unit Tests (@firebase/rules-unit-testing)
 * Run with Firebase Emulator Suite:
 *   firebase emulators:exec --only firestore "node tests/firestore.rules.test.js"
 */
const fs = require('fs');
const assert = require('assert');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');

async function runTests() {
  const testEnv = await initializeTestEnvironment({
    projectId: 'portfolio-35032-test',
    firestore: {
      rules: fs.readFileSync('firestore.rules', 'utf8'),
      host: '127.0.0.1',
      port: 8080
    }
  });

  // Seed test data with security rules disabled
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await db.collection('shortVideos').doc('pub1').set({ title: 'Public', visibility: 'published' });
    await db.collection('shortVideos').doc('hid1').set({ title: 'Hidden', visibility: 'hidden' });
    await db.collection('shortVideos').doc('dft1').set({ title: 'Draft', visibility: 'draft' });
  });

  const guestDb = testEnv.unauthenticatedContext().firestore();
  const unverifiedAdminDb = testEnv.authenticatedContext('u1', { email: 'omaomar4111@gmail.com', email_verified: false }).firestore();
  const unauthorizedDb = testEnv.authenticatedContext('u2', { email: 'hacker@example.com', email_verified: true }).firestore();
  const verifiedAdminDb = testEnv.authenticatedContext('admin1', { email: 'omaomar4111@gmail.com', email_verified: true }).firestore();

  // 1. Guest can read published, cannot read hidden or draft, cannot write
  await assertSucceeds(guestDb.collection('shortVideos').doc('pub1').get());
  await assertFails(guestDb.collection('shortVideos').doc('hid1').get());
  await assertFails(guestDb.collection('shortVideos').doc('dft1').get());
  await assertFails(guestDb.collection('shortVideos').doc('pub1').set({ title: 'Hacked' }));

  // 2. Unverified admin & unauthorized user cannot write or read hidden/draft
  await assertFails(unverifiedAdminDb.collection('shortVideos').doc('hid1').get());
  await assertFails(unverifiedAdminDb.collection('shortVideos').doc('pub1').set({ title: 'No' }));
  await assertFails(unauthorizedDb.collection('shortVideos').doc('pub1').delete());

  // 3. Verified admin can read all states and write/delete
  await assertSucceeds(verifiedAdminDb.collection('shortVideos').doc('pub1').get());
  await assertSucceeds(verifiedAdminDb.collection('shortVideos').doc('hid1').get());
  await assertSucceeds(verifiedAdminDb.collection('shortVideos').doc('dft1').get());
  await assertSucceeds(verifiedAdminDb.collection('shortVideos').doc('new1').set({ title: 'New', visibility: 'draft' }));
  await assertSucceeds(verifiedAdminDb.collection('shortVideos').doc('new1').delete());

  console.log('ALL FIRESTORE SECURITY RULES TESTS PASSED!');
  await testEnv.cleanup();
}

runTests().catch((err) => {
  console.error('Rules test failed:', err);
  process.exit(1);
});
