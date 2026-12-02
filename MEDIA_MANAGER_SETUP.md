# Portfolio Media Manager

This update adds a separate, code-owned media administration page while preserving the existing admin page and assets.

## Files added or changed

- `media-manager.html` — responsive media manager UI.
- `media-manager.js` — Firebase Auth, Firestore media CRUD, Google Drive public-file/folder importer, and read-only-first catalog reconciliation.
- `featured-ids.js` — preserves the current 25-item featured seed order during first migration.
- `index.html` / `work.html` — Long-form is visible; the public catalog reads only published Firestore records after a verified migration flag is enabled; Best Work uses `isFeatured` / `featuredOrder`.
- `admin.html` — adds a link to the new manager, redirects legacy content/import tabs to it, requires verified admin email, and removes the unsafe legacy suggestion to publish allow-all Firestore rules.
- `firestore.rules` — public reads are limited to explicitly published records; admin read/write requires the exact verified admin identity.
- `tests/firestore.rules.test.js`, `package.json` — rules emulator tests and command.

## Google Drive import setup

1. Enable Google Drive API v3 in the Google Cloud project associated with the API key.
2. Create an API key and restrict it to the portfolio website's HTTP referrers and the Google Drive API only.
3. Share the folder/files as **Anyone with the link — Viewer**. The browser importer only handles publicly accessible items.
4. Open `media-manager.html`, sign in with the authorized, email-verified admin account, paste a single file or folder URL, enter the restricted API key, and fetch the preview.
5. Folder results are paginated using `nextPageToken`. All file rows start unselected. Choose exactly the items you want, edit title/category/section/visibility, then save.
6. Newly imported items default to `draft`; publish them deliberately from the library after review.

Private Drive folders/files need a server-side OAuth flow or a secured backend function. Never put a service-account JSON key or OAuth client secret in this browser page.

## Catalog reconciliation and activation

1. Open **ترحيل الكتالوج بأمان** and run the read-only dry run.
2. Review all conflicts and unmatched documents. Unmatched records are never deleted. Conflicts block execution.
3. Run reconciliation only after the report is acceptable. Each file's canonical write and legacy-document deletions are committed together in a Firestore batch. The operation is chunked below Firestore's write limit and can be re-run safely.
4. After a fresh read verifies every catalog File ID exists exactly once and there are no conflicting duplicate IDs, the manager sets `settings/main.firestoreCatalogAuthoritative = true`. Until then, the public site continues showing its static catalog.
5. After activation, the public site queries `visibility == 'published'`; hidden/draft/archived documents are not returned to visitors. Admin reads all documents.

## Firestore rules tests

Install dependencies and run the local emulator test:

```bash
npm install
npm run test:rules
```

The tests use the Firestore Emulator and `@firebase/rules-unit-testing`. The combined test suite is `npm test`; the rules suite runs under the isolated demo project ID `demo-portfolio-rules-tests` and requires Firebase CLI dependencies. Do not deploy the new rules until emulator tests pass and the updated public queries are deployed together.

## Important behavior

- Google Drive import stores metadata and a Drive preview URL. It does not transfer the binary video to Firebase Storage.
- Permanent delete removes the Firestore record(s) for that Drive File ID only; the original Drive file remains untouched.
- Hide/archive does not delete the record.
- Existing record title/category/status/featured/order values are preserved during importer updates and catalog reconciliation.
- The existing `admin.html` is kept for profile settings; its content/import tabs route to `media-manager.html` to avoid old random-ID/localStorage import paths.

## Deployment sequence

1. Run `npm install` and `npm run test:rules` locally.
2. Review `firestore.rules` in Firebase Emulator.
3. Back up Firestore.
4. Deploy the updated project files and rules only after confirming the front-end and admin are in the same release.
5. Sign into `media-manager.html`, run the dry run, inspect conflicts, and reconcile.
6. Confirm the migration report shows all catalog records present exactly once before the authoritative flag is set.
7. Test a new draft, publish, hide, featured change, archive, restore, and permanent delete from a second browser/device.


## Media Manager behavior

- Archive remembers the previous visibility (`published`, `hidden`, or `draft`) and Restore returns to that state instead of publishing every archived item.
- Stable Google Drive IDs are required; arbitrary non-Drive URLs are rejected by the importer.
- `media-manager-core.js` contains the pure Drive parsing and reconciliation logic. Its tests run with `npm run test:core` without Firebase credentials.
