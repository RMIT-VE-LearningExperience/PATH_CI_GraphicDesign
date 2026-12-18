# project-log

Feature and setup reference for **PATH GraphicDesign**. Written so the project can be replicated from this document. For the dated, item-by-item change history, see `docs/restructure-plan.md`.

## 1. Overview

A guide app for graphic design equipment. Students browse **Machines**, pick a **Workflow**, and follow its **Steps**. Staff manage the content in an admin CMS.

- Stack: Next.js 14 (App Router, TypeScript), React 18, MUI 5, `@hello-pangea/dnd`, Firebase (client 12, admin 13), `sharp`, `qrcode`.
- Hosting: Firebase App Hosting. Node 20.x for the app, Node 22 for Cloud Functions.
- Firebase project: `printer-app-531a8` (do not rename). Named Firestore database `path-ci-graphicdesign`. Storage paths use the prefix `path-ci-graphicdesign`.
- Environments:
  - Production backend `path-ci-graphicdesign` follows branch `main`.
  - Staging backend `graphicdesign-staging` follows branch `Staging-GraphicDesign`.
  - Production (`main`) has the Machine Overview rearrangement and all later admin/public changes as of commit `8da2820`. This project log is kept on Staging only.
  - Both use the same database and storage. Content edited in one is visible in the other.

## 2. Naming and hierarchy

Machine (level_1) > Machine Overview > Workflow (level_2) > Steps.

The overview is a page of its own between a machine and its workflows (see section 4). Overview and safety content is stored on the machine. Steps and Appendix are stored on the workflow.

- Names are singular ("Machine", "Workflow"). They live in Firestore `settings/hierarchy` (`levels[n].name` and `singularName`). Edit them in the Firebase console.
- Variable names, routes and UI text all use machine / workflow.
- Workflows are `type2`: created under a specific machine, each with its own settings. `type1` (search and link an existing item) exists in the code but is not used by this hierarchy.

## 3. Data model

### Firestore
| Path | Purpose |
|---|---|
| `settings/hierarchy` | Level names, types, order |
| `settings/appSettings` | `features` (copyLink, qrCode, canvasEmbed, fullItemListView), `stepTabs` (names), `stepTabsActive` (on/off) |
| `settings/homepage` | Home page title and description |
| `items/{levelId}/items/{itemId}` | name, description, thumbnailUrl, thumbnailAlt, slug, published, overviewPublished (machines only), createdAt, lastModified, modifiedBy |
| `links/{parentKey}/children/{childId}` | Parent/child links: childLevelId, published, order |
| `steps/{ownerId}/items/{stepId}` | title, contentHtml, imageUrls[], imageAlts[], videoUrl, section, stepType, parentStepId, order |
| `deletedItems` | Soft-delete bin: originalId, type, parentId, name, location, deletedAt, deletedBy, data |
| `previewTokens` | Preview links (3 hours, one active at a time) |
| `admins/{uid}` | name, email, staffNumber, role "admin", active, addedAt, lastLogin |
| `adminRequests` | name, email, staffNumber, status (pending/approved/rejected), requestedAt, reviewedBy, reviewedAt |

Details:
- Step `section`: `overview`, `steps`, `appendix` or `safety`. Overview and Safety steps are stored on the machine. Steps and Appendix are stored on the workflow. (Overview or Safety steps saved on a workflow before this change stay in the database but are no longer shown.)
- Step `stepType`: `main` or `sub`. A sub-step must share its parent's section. Order is kept per section.
- `imageAlts[i]`: text, `""` means decorative, `null` means not yet reviewed.
- Slug is generated from the item name. Slug paths look like `/machine-slug/workflow-slug`.
- Deleting an item moves it to `deletedItems` (soft delete). It can be restored or permanently deleted.

### Security rules
- Firestore: all client access denied. Every read and write goes through server routes using the Admin SDK.
- Storage: public read, no client writes. Uploads are server-side.

## 4. Public app features

- Deactivated entries are not public. The server does not send them (or their steps) to visitors, and a direct address or saved location for one shows "not found". A workflow's state is per link: it can be active under one machine and deactivated under another.
- Flow: Home (`/`), choosing a machine opens its Machine Overview (`/roland/overview`), a "Continue to workflows" button leads to the workflow list (`/roland`), then a workflow's Steps and Appendix (`/roland/poster`, `/roland/poster?tab=appendix`). The overview always shows before the workflows while it is switched on. A machine with nothing in its overview (or with it switched off) goes straight to its workflows, and `/roland/overview` then redirects to `/roland`. The back arrow from the workflow list returns to the overview. "overview" is a reserved name: no workflow can use it.
- Last location is remembered in `localStorage` (`path_guide_progress_v1`, including whether it was the overview).
- A workflow page has the tabs Steps and Appendix. A tab that is empty or switched off is hidden. Deep link with `?tab=`. The overview page has no tab row.
- Accordions on Overview and Appendix. All sections open when there are three or fewer. Sub-step boxes sit inside. Anchor ids like `overview-1`, `appendix-2-1`. Deep link with `#id`.
- Steps tab: step cards with a counter ("STEP X OF Y", main steps only). Sub-steps are numbered 1.1, 1.2 and have anchors like `step-2-1`. A sub-step card is the same width as its main step, sitting close beneath it.
- Previous and next arrows. On accordion tabs (Overview, Appendix) they move between sections and show only while at least one entry is expanded. On the Steps tab they move between steps.
- The heading on `/<machine>/overview` is the name of the Overview tab as set in admin (default "Machine Overview"), so renaming the tab changes the heading.
- Sticky title and tab strip. Pinned footer. Back-to-top button (text and arrow at 600px and above, icon only below).
- Images: gallery and viewer with previous/next and zoom.
- Video: YouTube, Vimeo, Canvas Studio embed, or a direct file (see section 7).
- Quick Safety Reminders pop-up. It belongs to the machine and appears only on the machine's overview page, not on workflow pages. It opens on the first visit to a machine and the button must be scrolled to the end before it can be closed. A red "Quick Safety Reminders" button sits at the bottom left of the overview, with the "Continue to workflows" button at the bottom right (below 650px wide they stack and are centred), and can reopen it without the scroll gate.
- 24-hour reset: if the user has been away for more than 24 hours, the safety pop-up opens again as for a first visit. Keys: `path_last_visit_at`, `path_safety_seen_<machineId>`. The timestamp refreshes on activity.
- Google Analytics events: `select_machine`, `select_workflow`, `view_tab`, `view_step`, `complete_guide`, `admin_login`.
- Accessibility: checked with axe (0 violations at the last scan). Print hides floating buttons.
- Footer: copyright year, contact mailto, "Learning & Teaching Innovation · RMIT College of Vocational Education".

## 5. Admin CMS features

### Access
- Sign in with staff number (e-number, upper-cased). `/api/admin-login` finds an active `admins` doc and returns a custom token. The client signs in with it, then `/api/verify-auth` sets claims and an `adminSession` cookie (httpOnly, sameSite strict, 8 hours). `middleware.ts` sends `/admin` visitors without the cookie to `/login`.
- The login page has two tabs: Login, and Request access (writes a pending `adminRequests` doc).
- Client session expires after 8 hours (`SESSION_DURATION_MS`).

### Content
- Sidebar: View App (the live app, shows only active entries), Preview current page (preview link that also shows deactivated entries), level lists and full item list, Image Alt Text, Deleted Items, Statistics, sign out.
- Tables with publish switches. Top-level items use `item.published`, deeper items use the relationship's `published`.
- Add and edit item dialog with thumbnail crop (JPEG, PNG or GIF, up to 700 KB).
- Unlink (removes the link only) versus delete (soft delete to the bin).
- Share tools: copy link, QR code (PNG download), Canvas embed code (iframe). They are greyed out (tooltip "Activate this entry to share its link") while the entry is deactivated. A machine's shared link points to its overview (`/<machine>/overview`).
- Information dialogs for items and steps.
- Homepage and level section titles and subtitles are editable. On a machine's page the Section Title and Subtitle fields sit side by side, with the Add button at the right. The machine's Overview table and the Workflows table share one set of column widths (actions 196, last edited 160, status 120 px) so they line up; the "Last Edited" head is centred over its dates.

### Steps editor
- On a machine's page the Workflows table is preceded by a separate one-row table, "<machine> Overview", with no table head, copy link, QR code and Canvas embed icons, a Last edited date (newest change to the machine's overview or safety steps, "N/A" if none) and a status toggle. The toggle is stored on the machine as `overviewPublished` (missing means on); off hides the overview page and its safety reminders from visitors and greys out the icons. Selecting the name opens an editor titled "<machine> Overview" (subtext beside "+ Add Item" explains the tab) with two tabs, Machine Overview and Quick Safety Reminders, saved on the machine. A workflow's editor has two tabs, Steps and Appendix.
- Tabs have inline renaming (pencil, tick, X) and Shown/Hidden switches. Hidden tabs are dimmed. Names up to 40 characters, app-wide. Switching Overview or Safety off hides that content from visitors.
- Nested drag and drop for steps and sub-steps.
- Step dialog: title, rich text, multiple images (drag to reorder, crop), video link, step type and parent.
- Rich text editor: bold, italic, underline, bullets, numbered list, lettered list (a/b/c), up to three indent levels, links.
- Main area has no sideways scroll at 700px and above.

### Alt text tool (VAL)
- Covers thumbnails, step images and sub-step images.
- Server-side calls to VAL using secret `VAL_API_KEY` (default base URL, model and reasoning effort are in `lib/val-client.ts`).
- Per-image rows with a Decorative button. When Decorative is on, the alt text box is hidden.
- Counters for missing alt text and decorative images. Empty saves are blocked. "Reset to last save" restores the stored value.
- The prompt never returns empty or decorative text on its own. It retries once, and an image that still fails is skipped with a reason.

### Statistics
- `/api/analytics` uses the GA4 Data API: 30-day views, users, sessions, bounce rate, average duration, top pages and a 14-day series.

## 6. API routes

All admin routes require an active admin.

| Route | Purpose |
|---|---|
| `/api/tutorial` GET | Returns state. Published only, unless an admin token or valid preview token is sent |
| `/api/tutorial` POST | Actions: addItem, updateItem, deleteItem, linkItem, unlinkItem, updateRelationship, addStep, updateStep, deleteStep, reorderStep, reorderMainStep, reorderSubStep, restoreDeletedItem, permanentlyDeleteItem, removeInvalidChildren, updateHomepageSettings, updateLevelSettings, updateAppSettings, applyAltText |
| `/api/admin-login`, `/api/verify-auth`, `/api/logout` | Sign-in, session cookie, sign-out |
| `/api/admin-register` | Access request (public) |
| `/api/admin-list`, `/api/admin-requests`, `/api/admin-approve`, `/api/admin-manage` | Admin management (no screen yet, see section 10) |
| `/api/preview-token` | Creates a preview link |
| `/api/alt-text` | Generates alt text through VAL |
| `/api/analytics` | GA4 statistics |

## 7. Video links (`lib/video-embed.ts`)

Accepted: YouTube (`watch?v=` or `youtu.be`, 11-character id), Vimeo, Canvas Studio embed (`https://*.instructuremedia.com/embed/...`, or a pasted `<iframe>` snippet), and direct `.mp4`, `.webm` or `.ogg` files. An unsupported link blocks Save and shows a message.

One video at a time (`lib/single-video.ts`, hook `useSingleVideoPlayback`, used by the public app and the admin app): starting a video pauses the others. Video files pause directly. YouTube (embed link carries `enablejsapi=1`) and Vimeo report "playing" by postMessage and are paused by postMessage. Canvas Studio players cannot be listened to or paused from outside, so clicking into one counts as starting it, and a Canvas Studio video started earlier is reloaded (back to its start) when another video starts. Tested with simulated player messages. Canvas Studio confirmed working on the live player by the project owner; YouTube and Vimeo not yet tried on live players.

## 8. Settings, secrets and environment variables

Set in `apphosting.yaml` (secrets in Secret Manager):
- Server: `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` (secret), `FIREBASE_STORAGE_BUCKET`, `FIREBASE_DATABASE_ID`, `FIREBASE_ADMIN_DATABASE_ID`, `STORAGE_PATH_PREFIX`.
- Client: `NEXT_PUBLIC_FIREBASE_*` (api key, auth domain, project id, storage bucket, messaging sender id, app id), `NEXT_PUBLIC_GA_MEASUREMENT_ID`.
- Analytics: `GA_PROPERTY_ID`, `ANALYTICS_CLIENT_EMAIL`, `ANALYTICS_PRIVATE_KEY` (secret).
- VAL: `VAL_API_KEY` (secret, runtime).

## 9. Cloud Functions and scripts

Functions (codebase `path-ci-graphicdesign`, Node 22):
- `graphicDesignCleanupOrphanedImages`: daily 00:00 Melbourne. Kept as a compatibility export. Automatic deletion is disabled.
- `graphicDesignAuditOrphanedImages`: weekly, Sunday 02:00. Read-only audit.

Scripts:
- `npm run seed-content`: safe by default. Creates missing settings and fills missing fields only. `--dry-run` changes nothing. `--force --confirm=<database id>` overwrites `settings/hierarchy` and `settings/appSettings`. It refuses `(default)` or a missing `FIREBASE_DATABASE_ID`, and never touches steps, items, links, admins or images.
- `npm run seed-admins`: reads an untracked `scripts/admins.json`.
- Pushing never runs a seed. App Hosting only runs `npm run build` and `npm run start`.

## 10. Replication checklist

1. Create or choose a Firebase project. Create a named Firestore database and enable Storage and Authentication.
2. Deploy `firestore.rules` and `storage.rules` (client access denied, public read).
3. Create a service account. Add the env vars and secrets from section 8.
4. Run `npm ci`, then `npm run seed-content -- --dry-run`, then `npm run seed-content`.
5. Add the first admin with `npm run seed-admins`.
6. Create App Hosting backends for production (`main`) and staging (`Staging-GraphicDesign`).
7. Deploy Cloud Functions.
8. Edit `settings/hierarchy` names in the console if different naming is wanted.
9. Add the VAL secret and Analytics credentials if those features are needed.

## 11. Known limits

- Staging and production share one database. Two people editing the same item: last save wins, with no merge or rollback. Soft delete is the only undo.
- A separate staging database has not been decided.
- Production backend rollout and the `VAL_API_KEY` secret must be confirmed in the Firebase console.
- Live level names (and `stepTabs.overview` if custom) must be edited in the console. Seeding does not overwrite them.
- Old "Paper Type" items under `items/level_2` are removed by hand, one at a time.
- Real VAL and Canvas player behaviour could not be tested from the build environment.

## 12. Notes and future work

### Admin management (noted, not built)
The server routes `/api/admin-list`, `/api/admin-requests`, `/api/admin-approve` and `/api/admin-manage` (addDirect, deactivate, reactivate; an admin cannot deactivate themself) exist, but there is no screen. Proposed screen:
- Pending requests with Approve and Reject.
- Admins list with status and last login.
- On/off switch per admin, not available for yourself.
- Visible to every active admin, since there is only one role.

Until then, approve by hand in the Firebase console: create `admins/{uid}` for the person (name, email, staffNumber, role "admin", active true) and mark the request approved. A request marked approved in `adminRequests` does not by itself grant access.

### Backporting
Bringing this work to the other PATH apps, especially PATH-Template, is parked until GraphicDesign is settled.

### Related documents
- `docs/restructure-plan.md`: plan, phases and item-by-item progress.
- `CLAUDE.md`: git and content-import rules.
