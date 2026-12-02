# PATH CI GraphicDesign

Minimal Next.js (App Router + TypeScript) app at repository root, configured for Firebase App Hosting. Graphic design PATH tutorials app, forked from PATH-Template.

## Requirements

- Node.js `20.x`
- npm `10+` (recommended)

## Local development

```bash
npm install
npm run dev
```

## Build and run

```bash
npm run build
npm start
```

The app serves a single page that renders **PATH CI GraphicDesign**.

## Shared backend

This app shares the `printer-app-531a8` Firebase project with other PATH apps. Isolation is per-app:

- **Firestore:** its own named database (`FIREBASE_DATABASE_ID` / `FIREBASE_ADMIN_DATABASE_ID` = `path-ci-graphicdesign`), separate from the `(default)` database and other apps' named databases.
- **Storage:** one shared bucket, prefixed per app (`STORAGE_PATH_PREFIX` = `path-ci-graphicdesign`) so each app's uploads live under their own folder.
- **Cloud Functions:** exported function names are prefixed per app (`graphicDesignCleanupOrphanedImages`, `graphicDesignAuditOrphanedImages`) and use a distinct `codebase` in `firebase.json`, so they don't collide with another app's functions deployed to the same project.

## Setting up a new database

A new, empty database needs three small settings documents before the app can show anything: the levels of the guide (Machine > Workflow > Steps), the feature switches and tab names, and the home page text. `npm run seed-content` creates them.

- `npm run seed-content` is safe to run on live content. It only creates what is missing and never overwrites anything that exists. `npm run seed-content -- --dry-run` shows what it would do and changes nothing.
- `npm run seed-content -- --force --confirm=<database id>` overwrites the hierarchy and app settings with the defaults, which resets the level names, section titles and subtitles, tab names and tab on/off switches that admins have set. Preview it first with `--force --dry-run`.
- It needs `FIREBASE_DATABASE_ID` and the Firebase credentials in `.env.local`, and it refuses to run against the `(default)` database. It never touches steps, items, admins or images.

## Firebase App Hosting notes

- `apphosting.yaml` must live at the repository root.
- App Hosting framework detection requires `package.json` at the repository root.
- Node version is set using `package.json` `engines.node` (`20.x`).
- Build/start commands are configured in `apphosting.yaml` under `scripts`.

## Image retention safety

Automatic image deletion is disabled. The scheduled cleanup handler only logs;
legacy orphan queues must not be used to delete images. Audits are read-only and
use app-specific function names/codebases to prevent cross-app deployment collisions.
Run `npm test --prefix functions` before deploying functions.
The audit uses the app's named database and lists only its storage folder.
