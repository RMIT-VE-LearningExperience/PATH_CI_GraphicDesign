// Usage (from the repo root, with credentials in .env.local):
//
//   npm run seed-content                      Safe mode (default). Creates settings that are missing and
//                                             fills in missing fields. Never overwrites anything that
//                                             already exists, so it is safe to run on live content.
//   npm run seed-content -- --dry-run         Shows what would happen and changes nothing.
//   npm run seed-content -- --force --dry-run Shows what a forced reset would overwrite, and changes nothing.
//   npm run seed-content -- --force --confirm=<database id>
//                                             Overwrites settings/hierarchy and settings/appSettings with the
//                                             defaults below, resetting the level names, section titles and
//                                             subtitles, tab names and tab on/off switches that admins have
//                                             set. The database id must be typed out as confirmation.
//
// What it sets up: the three settings documents a new database needs before the app can show anything.
//   settings/hierarchy   the levels of the guide: Machine > Workflow > Steps
//   settings/appSettings feature switches, the tab names, and which tabs are switched on
//   settings/homepage    the home page title and description
// It never touches steps, items, links, admins or images.

const { initializeApp, cert } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { readFileSync } = require("fs");

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const force = args.includes("--force");
const confirmed = args.find((a) => a.startsWith("--confirm="))?.slice("--confirm=".length);

function loadCredential() {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");

  if (projectId && clientEmail && privateKey) {
    return cert({ projectId, clientEmail, privateKey });
  }

  const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (credPath) {
    try {
      const sa = JSON.parse(readFileSync(credPath, "utf-8"));
      return cert(sa);
    } catch (err) {
      console.error("Failed to load service account from GOOGLE_APPLICATION_CREDENTIALS:", err.message);
      process.exit(1);
    }
  }

  console.error(
    "No credentials found. Set FIREBASE_PRIVATE_KEY (+ FIREBASE_PROJECT_ID and FIREBASE_CLIENT_EMAIL)\n" +
    "or GOOGLE_APPLICATION_CREDENTIALS in .env.local."
  );
  process.exit(1);
}

const databaseId = process.env.FIREBASE_DATABASE_ID;
if (!databaseId || databaseId === "(default)") {
  console.error(
    'FIREBASE_DATABASE_ID is not set (or is "(default)"). Set it in .env.local to this app\'s database,\n' +
    'for example path-ci-graphicdesign, so the settings never land in a database shared with another app.'
  );
  process.exit(1);
}

const app = initializeApp({ credential: loadCredential() });
const db = getFirestore(app, databaseId);

// ── Defaults ─────────────────────────────────────────────────────────

// Machine > Workflow > Steps. Workflows are type2 (created under each machine, with their
// own settings), so there is no shared "Paper Type" level. The names are singular on purpose
// ("Machine", "Workflow"), so the plural slot repeats them.
const hierarchy = {
  levels: [
    { id: "level_1", name: "Machine",  singularName: "Machine",  type: null,    enabled: true, order: 1 },
    { id: "level_2", name: "Workflow", singularName: "Workflow", type: "type2", enabled: true, order: 2 },
  ],
};

// The tab names and switches match DEFAULT_STEP_TAB_LABELS and DEFAULT_STEP_TAB_ACTIVE in
// lib/step-groups.ts. Keep the two in step. The app falls back to those defaults when a value is
// missing, so writing them here only makes them visible in the database.
const appSettings = {
  features: {
    copyLink: true,
    qrCode: true,
    canvasEmbed: true,
    fullItemListView: true,
  },
  stepTabs: {
    overview: "Machine Overview",
    steps: "Steps",
    appendix: "Appendix",
    safety: "Quick Safety Reminders",
  },
  stepTabsActive: {
    overview: true,
    steps: true,
    appendix: true,
    safety: true,
  },
};

const homepage = {
  title: "Welcome",
  description: "Select an option below to get started.",
};

// ── Helpers ──────────────────────────────────────────────────────────

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// Works out what is missing from `existing` compared with `defaults`. Values that already exist always
// win. Returns the names of the missing fields (dotted, e.g. "stepTabs.overview") and a patch holding
// only those fields, ready to merge in.
function findMissing(existing, defaults, path = "") {
  const base = isPlainObject(existing) ? existing : {};
  const missing = [];
  const patch = {};
  for (const [key, wanted] of Object.entries(defaults)) {
    const here = path ? `${path}.${key}` : key;
    if (base[key] === undefined) {
      patch[key] = wanted;
      missing.push(here);
    } else if (isPlainObject(wanted) && isPlainObject(base[key])) {
      const inner = findMissing(base[key], wanted, here);
      if (inner.missing.length > 0) {
        patch[key] = inner.patch;
        missing.push(...inner.missing);
      }
    }
  }
  return { missing, patch };
}

// ── Run ──────────────────────────────────────────────────────────────

async function seedContent() {
  const mode = force ? "FORCE (overwrite)" : "safe (add what is missing)";
  console.log(`\nSeeding settings in the "${databaseId}" database. Mode: ${mode}${dryRun ? ", dry run" : ""}\n`);

  const docs = [
    // overwrite: true means --force replaces the whole document; false means --force still only fills in gaps
    { id: "hierarchy", wanted: hierarchy, wholeDocument: true, overwriteWithForce: true },
    { id: "appSettings", wanted: appSettings, wholeDocument: false, overwriteWithForce: true },
    { id: "homepage", wanted: homepage, wholeDocument: false, overwriteWithForce: false },
  ];

  const plan = [];
  for (const doc of docs) {
    const ref = db.collection("settings").doc(doc.id);
    const snap = await ref.get();
    const label = `settings/${doc.id}`;

    if (force && doc.overwriteWithForce) {
      plan.push({ ref, label, action: snap.exists ? "overwrite" : "create", write: () => ref.set(doc.wanted) });
    } else if (!snap.exists) {
      plan.push({ ref, label, action: "create", write: () => ref.set(doc.wanted) });
    } else if (doc.wholeDocument) {
      plan.push({ ref, label, action: "keep", note: "already exists, left untouched" });
    } else {
      const { missing, patch } = findMissing(snap.data(), doc.wanted);
      if (missing.length === 0) plan.push({ ref, label, action: "keep", note: "already complete" });
      else plan.push({ ref, label, action: "fill", note: missing.join(", "), write: () => ref.set(patch, { merge: true }) });
    }
  }

  const verbs = { create: "create", overwrite: "OVERWRITE", fill: "add missing fields", keep: "leave as is" };
  for (const step of plan) {
    const verb = dryRun ? `would ${verbs[step.action]}` : verbs[step.action];
    console.log(`  ${verb.padEnd(dryRun ? 24 : 18)} ${step.label}${step.note ? `  (${step.note})` : ""}`);
  }

  const writes = plan.filter((step) => step.write);
  const overwrites = plan.filter((step) => step.action === "overwrite");
  console.log("");

  if (dryRun) {
    console.log(writes.length === 0 ? "Nothing to do. Nothing was changed." : "Dry run only. Nothing was changed.");
    process.exit(0);
  }

  if (overwrites.length > 0 && confirmed !== databaseId) {
    console.error(
      `--force would overwrite live settings in "${databaseId}" (see OVERWRITE above) and reset what admins have set.\n` +
      `Nothing was changed. If that is what you want, run again with:  --force --confirm=${databaseId}`
    );
    process.exit(1);
  }

  for (const step of writes) {
    await step.write();
  }
  console.log(writes.length === 0 ? "Nothing to do. Everything was already in place." : `Done. ${writes.length} document(s) written.`);
  process.exit(0);
}

seedContent().catch((err) => {
  console.error("Script failed:", err);
  process.exit(1);
});
