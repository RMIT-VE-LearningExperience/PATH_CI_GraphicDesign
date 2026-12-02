"use client";

import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  IconButton,
  LinearProgress,
  Snackbar,
  Stack,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import {
  ArrowBack as ArrowBackIcon,
  AutoAwesome as AutoAwesomeIcon,
  Check as CheckIcon,
  Replay as ReplayIcon,
  Save as SaveIcon,
  WarningAmber as WarningAmberIcon,
} from "@mui/icons-material";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import { useAuth } from "../../auth-provider";
import { getAuthInstance } from "../../../lib/firebase-client";
import type { AltTextEntry, TutorialState } from "../../../lib/tutorial-store";
import { STEP_SECTIONS, stepLabels } from "../../../lib/step-groups";
import type { AltTextProposal, SkippedImage } from "../../../lib/alt-text-review";

const TEAL = "#000054";
const GENERATE_BATCH_SIZE = 8;

type Row = {
  key: string; // unique image key matching the review API: "item:<levelId>:<itemId>" / "step:<parentItemId>:<stepId>:<imageIndex>"
  kind: "item-thumbnail" | "step-image";
  levelId?: string;
  itemId?: string;
  parentItemId?: string;
  stepId?: string;
  location: string;
  imageUrl: string;
  // What is saved: undefined = nobody has decided yet, "" = decorative, anything else = the alt text
  currentAlt?: string;
  draftAlt: string;
  // Draft state of the Decorative button. While on, the alt text box is hidden and the image is saved as decorative.
  decorative: boolean;
  // The text that was in the box before Decorative was switched on, so switching it off brings it back
  lastText?: string;
  valNote?: string;
};

// A row has unsaved changes when what is on screen differs from what is saved
function isDirty(row: Row): boolean {
  if (row.decorative) return row.currentAlt !== "";
  const text = row.draftAlt.trim();
  if (text !== "") return text !== row.currentAlt;
  // No text and not decorative: only a change if something was saved (it was cleared, or Decorative was switched off)
  return row.currentAlt !== undefined;
}

// An empty box cannot be saved on its own, because an empty alt text means "decorative"
function needsText(row: Row): boolean {
  return !row.decorative && row.draftAlt.trim() === "" && isDirty(row);
}

function buildRows(state: TutorialState): Row[] {
  const rows: Row[] = [];
  const levels = state.hierarchy.levels
    .filter((l) => l.enabled)
    .sort((a, b) => a.order - b.order);

  for (const level of levels) {
    for (const item of state.items[level.id] ?? []) {
      if (!item.thumbnailUrl) continue;
      rows.push({
        key: `item:${level.id}:${item.id}`,
        kind: "item-thumbnail",
        levelId: level.id,
        itemId: item.id,
        location: `${level.name} → ${item.name}`,
        imageUrl: item.thumbnailUrl,
        currentAlt: item.thumbnailAlt,
        draftAlt: item.thumbnailAlt ?? "",
        decorative: item.thumbnailAlt === "",
      });
    }
  }

  const itemNames = new Map<string, string>();
  for (const level of levels) {
    for (const item of state.items[level.id] ?? []) itemNames.set(item.id, item.name);
  }
  const tabLabels = state.appSettings.stepTabs;

  for (const [parentItemId, allSteps] of Object.entries(state.steps)) {
    for (const section of STEP_SECTIONS) {
      const steps = allSteps.filter((step) => step.section === section);
      // Only the Steps tab is numbered; the other tabs list plain titled entries
      const labels = section === "steps" ? stepLabels(steps) : new Map<string, string>();
      const sectionPrefix = section === "steps" ? "" : `${tabLabels[section]} → `;

      steps.forEach((step) => {
        const label = labels.get(step.id);
        const noun = section === "steps" ? (step.stepType === "sub" ? "Sub-step" : "Step") : (step.stepType === "sub" ? "Sub-item" : "Item");
        const heading = label ? `${noun} ${label}: ${step.title}` : `${noun}: ${step.title}`;
        step.imageUrls.forEach((imageUrl, imageIndex) => {
          const currentAlt = step.imageAlts[imageIndex] ?? undefined;
          const imageLabel = step.imageUrls.length > 1 ? ` (image ${imageIndex + 1} of ${step.imageUrls.length})` : "";
          rows.push({
            key: `step:${parentItemId}:${step.id}:${imageIndex}`,
            kind: "step-image",
            parentItemId,
            stepId: step.id,
            location: `${itemNames.get(parentItemId) ?? parentItemId} → ${sectionPrefix}${heading}${imageLabel}`,
            imageUrl,
            currentAlt,
            draftAlt: currentAlt ?? "",
            decorative: currentAlt === "",
          });
        });
      });
    }
  }

  return rows;
}

export default function AltTextPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();

  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [tab, setTab] = useState<"all" | "item-thumbnail" | "step-image">("all");
  const [missingOnly, setMissingOnly] = useState(false);
  const [generating, setGenerating] = useState<{ done: number; total: number } | null>(null);
  const [applying, setApplying] = useState(false);
  // Each admin supplies their own VAL key; kept in this browser only and
  // sent per-request — the server never stores it
  const [valApiKey, setValApiKey] = useState("");

  useEffect(() => {
    try {
      setValApiKey(window.localStorage.getItem("valApiKey") ?? "");
    } catch {
      // Private browsing: no remembered key
    }
  }, []);
  const [toast, setToast] = useState<{ message: string; severity: "success" | "error" | "warning" } | null>(null);

  const getAuthToken = useCallback(async (): Promise<string> => {
    try {
      const auth = getAuthInstance();
      return (await auth.currentUser?.getIdToken()) ?? "";
    } catch {
      return "";
    }
  }, []);

  const loadState = useCallback(async () => {
    try {
      setLoading(true);
      const token = await getAuthToken();
      const res = await fetch("/api/tutorial", {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as { state?: TutorialState; error?: string };
      if (!res.ok || !data.state) {
        setToast({ message: data.error ?? "Failed to load content", severity: "error" });
        return;
      }
      setRows(buildRows(data.state));
    } catch {
      setToast({ message: "Failed to load content", severity: "error" });
    } finally {
      setLoading(false);
    }
  }, [getAuthToken]);

  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.replace("/login"); return; }
    void loadState();
  }, [authLoading, user, router, loadState]);

  const visibleRows = useMemo(
    () =>
      rows.filter(
        (row) =>
          (tab === "all" || row.kind === tab) &&
          (!missingOnly || row.currentAlt === undefined),
      ),
    [rows, tab, missingOnly],
  );

  const dirtyRows = useMemo(() => rows.filter(isDirty), [rows]);
  // Only rows that can actually be saved; the rest are waiting for text or for Decorative to be switched on
  const savableRows = useMemo(() => dirtyRows.filter((row) => !needsText(row)), [dirtyRows]);
  const blockedCount = dirtyRows.length - savableRows.length;
  const missingCount = rows.filter((r) => r.currentAlt === undefined).length;
  const decorativeCount = rows.filter((r) => r.currentAlt === "").length;
  const allVisibleSelected =
    visibleRows.length > 0 && visibleRows.every((row) => selected.has(row.key));

  function updateValApiKey(value: string) {
    setValApiKey(value);
    try {
      if (value) window.localStorage.setItem("valApiKey", value);
      else window.localStorage.removeItem("valApiKey");
    } catch {
      // Private browsing: key still works for this visit, just not remembered
    }
  }

  function updateRow(key: string, patch: Partial<Row>) {
    setRows((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  function toggleDecorative(key: string) {
    setRows((prev) =>
      prev.map((row) => {
        if (row.key !== key) return row;
        // Off again: bring back the text that was in the box (empty if it was saved as decorative)
        if (row.decorative) return { ...row, decorative: false, draftAlt: row.lastText ?? (row.currentAlt ?? ""), lastText: undefined };
        return { ...row, decorative: true, lastText: row.draftAlt, valNote: undefined };
      }),
    );
  }

  function toggleSelected(key: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleSelectAllVisible() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) visibleRows.forEach((row) => next.delete(row.key));
      else visibleRows.forEach((row) => next.add(row.key));
      return next;
    });
  }

  // ── VAL generation ────────────────────────────────────────────────────

  // A whole selection leaves rows marked decorative alone, so a deliberate choice is not overridden. Pressing
  // the sparkle button on one row asks for that row explicitly, so it is included.
  const generateForIds = useCallback(
    async (requested: string[], options: { includeDecorative: boolean } = { includeDecorative: false }) => {
      const decorativeKeys = new Set(rows.filter((r) => r.decorative).map((r) => r.key));
      const ids = options.includeDecorative ? requested : requested.filter((id) => !decorativeKeys.has(id));
      const leftAlone = requested.length - ids.length;
      if (requested.length > 0 && ids.length === 0) {
        setToast({ message: "Those images are marked decorative, so VAL left them alone. Use the sparkle button on a row to generate for it anyway.", severity: "warning" });
        return;
      }
      if (ids.length === 0 || generating) return;
      setGenerating({ done: 0, total: ids.length });
      const token = await getAuthToken();
      let skippedCount = 0;
      let proposalCount = 0;

      try {
        for (let i = 0; i < ids.length; i += GENERATE_BATCH_SIZE) {
          const batch = ids.slice(i, i + GENERATE_BATCH_SIZE);
          const res = await fetch("/api/alt-text", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
              ...(valApiKey.trim() ? { "X-VAL-API-Key": valApiKey.trim() } : {}),
            },
            body: JSON.stringify({ ids: batch }),
          });
          const data = (await res.json()) as {
            proposals?: AltTextProposal[];
            skipped?: SkippedImage[];
            error?: string;
          };
          if (!res.ok) {
            setToast({ message: data.error ?? "VAL request failed", severity: "error" });
            return;
          }

          setRows((prev) =>
            prev.map((row) => {
              const failed = data.skipped?.find((x) => x.key === row.key);
              // An image VAL could not review keeps what is in the box and says why underneath it
              if (failed) return { ...row, valNote: `Not reviewed: ${failed.reason}` };
              const proposal = data.proposals?.find((p) => p.key === row.key);
              if (!proposal) return row;
              // A description is never empty, so the image is no longer decorative
              if (proposal.proposedAlt.trim() === "") return { ...row, valNote: "Not reviewed: VAL gave no description" };
              return {
                ...row,
                draftAlt: proposal.proposedAlt,
                decorative: false,
                lastText: undefined,
                valNote: proposal.needsAttention,
              };
            }),
          );
          skippedCount += data.skipped?.length ?? 0;
          proposalCount += data.proposals?.length ?? 0;
          setGenerating({ done: Math.min(i + batch.length, ids.length), total: ids.length });
        }

        if (skippedCount > 0) {
          setToast({ message: `Done, but ${skippedCount} image(s) could not be reviewed. The reason is shown under each one.`, severity: "warning" });
        } else if (proposalCount === 0) {
          // The request worked but nothing came back, so do not report success
          setToast({ message: "VAL did not return any suggestions. Try again, or refresh this page if the content changed recently.", severity: "warning" });
        } else {
          setToast({
            message: `VAL proposals generated${leftAlone > 0 ? `. ${leftAlone} decorative image(s) were left alone.` : ""}`,
            severity: "success",
          });
        }
      } catch {
        setToast({ message: "VAL request failed", severity: "error" });
      } finally {
        setGenerating(null);
      }
    },
    [rows, generating, getAuthToken, valApiKey],
  );

  // ── Apply ─────────────────────────────────────────────────────────────

  async function applyChanges() {
    if (savableRows.length === 0 || applying) return;
    setApplying(true);
    try {
      const altFor = (row: Row) => (row.decorative ? "" : row.draftAlt.trim());
      const entries: AltTextEntry[] = savableRows.map((row) =>
        row.kind === "item-thumbnail"
          ? { kind: "item-thumbnail", levelId: row.levelId!, itemId: row.itemId!, alt: altFor(row) }
          : { kind: "step-image", parentItemId: row.parentItemId!, stepId: row.stepId!, imageUrl: row.imageUrl, alt: altFor(row) },
      );
      const savedKeys = new Set(savableRows.map((row) => row.key));
      const token = await getAuthToken();
      const res = await fetch("/api/tutorial", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: "applyAltText", payload: { entries } }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setToast({ message: data.error ?? "Failed to save alt text", severity: "error" });
        return;
      }
      setRows((prev) =>
        prev.map((row) =>
          savedKeys.has(row.key)
            ? { ...row, currentAlt: altFor(row), draftAlt: altFor(row), decorative: row.decorative, lastText: undefined }
            : row,
        ),
      );
      setToast(
        blockedCount > 0
          ? { message: `Saved ${entries.length} image(s). ${blockedCount} not saved: they need alt text, or Decorative switched on.`, severity: "warning" }
          : { message: `Saved alt text for ${entries.length} image(s)`, severity: "success" },
      );
    } catch {
      setToast({ message: "Failed to save alt text", severity: "error" });
    } finally {
      setApplying(false);
    }
  }

  // ── Render ────────────────────────────────────────────────────────────

  if (authLoading || loading) {
    return (
      <Box role="status" sx={{ display: "flex", justifyContent: "center", alignItems: "center", minHeight: "100vh" }}>
        <CircularProgress sx={{ color: TEAL }} aria-label="Loading images" />
      </Box>
    );
  }

  return (
    <Box component="main" sx={{ minHeight: "100vh", bgcolor: "#f2f2f2" }}>
      {/* Header */}
      <Box
        component="header"
        sx={{
          position: "sticky", top: 0, zIndex: 10,
          bgcolor: "#45443F", color: "#E5E1D7",
          px: 3, py: 1.5,
          display: "flex", alignItems: "center", gap: 2,
        }}
      >
        <IconButton onClick={() => router.push("/admin")} sx={{ color: "inherit" }} aria-label="Back to dashboard">
          <ArrowBackIcon />
        </IconButton>
        <Box sx={{ flex: 1 }}>
          <Typography variant="h6" component="h1" sx={{ lineHeight: 1.2 }}>Image Alt Text</Typography>
          <Typography variant="caption" sx={{ opacity: 0.85 }}>
            Bulk review with RMIT VAL · edit and apply alt tags across all content images
          </Typography>
        </Box>
        <Tooltip title="Your personal VAL API key — used only for your requests, remembered in this browser only">
          <TextField
            size="small"
            type="password"
            label="VAL API key"
            value={valApiKey}
            onChange={(e) => updateValApiKey(e.target.value)}
            autoComplete="off"
            sx={{
              width: 190,
              "& .MuiInputBase-input": { color: "#E5E1D7" },
              "& .MuiOutlinedInput-root": {
                "& fieldset": { borderColor: "rgba(255,255,255,0.3)" },
                "&:hover fieldset": { borderColor: "rgba(255,255,255,0.45)" },
                "&.Mui-focused fieldset": { borderColor: TEAL },
              },
              "& .MuiInputLabel-root": {
                color: "rgba(255,255,255,0.6)",
                "&.Mui-focused": { color: TEAL },
              },
            }}
          />
        </Tooltip>
        <Button
          variant="outlined"
          startIcon={generating ? <CircularProgress size={16} sx={{ color: "inherit" }} /> : <AutoAwesomeIcon />}
          disabled={selected.size === 0 || !!generating || applying}
          onClick={() => void generateForIds(rows.filter((r) => selected.has(r.key)).map((r) => r.key))}
          sx={{ color: "#E5E1D7", borderColor: "rgba(255,255,255,0.3)", textTransform: "none" }}
        >
          {generating
            ? `Generating ${generating.done}/${generating.total}…`
            : `Generate with VAL (${selected.size})`}
        </Button>
        <Button
          variant="contained"
          startIcon={applying ? <CircularProgress size={16} sx={{ color: "inherit" }} /> : <SaveIcon />}
          disabled={savableRows.length === 0 || applying || !!generating}
          onClick={() => void applyChanges()}
          sx={{ bgcolor: TEAL, "&:hover": { bgcolor: "#00003f" }, textTransform: "none" }}
        >
          Apply {savableRows.length > 0 ? `${savableRows.length} change(s)` : "changes"}
        </Button>
        {blockedCount > 0 && (
          <Typography role="status" variant="caption" sx={{ color: "#F0C36D", maxWidth: 190, lineHeight: 1.3 }}>
            {blockedCount} image(s) need alt text or Decorative before they can be saved
          </Typography>
        )}
      </Box>

      {generating && <LinearProgress aria-label="Alt text generation progress" sx={{ "& .MuiLinearProgress-bar": { bgcolor: TEAL } }} variant="determinate" value={(generating.done / generating.total) * 100} />}

      {/* Filters */}
      <Box sx={{ px: 3, pt: 1, display: "flex", alignItems: "center", gap: 2, borderBottom: "1px solid #E3DFD5", bgcolor: "#FFF" }}>
        <Tabs aria-label="Filter images by type" value={tab} onChange={(_, v: typeof tab) => setTab(v)} sx={{ "& .Mui-selected": { color: `${TEAL} !important` }, "& .MuiTabs-indicator": { bgcolor: TEAL } }}>
          <Tab value="all" label={`All (${rows.length})`} sx={{ textTransform: "none" }} />
          <Tab value="item-thumbnail" label={`Thumbnails (${rows.filter((r) => r.kind === "item-thumbnail").length})`} sx={{ textTransform: "none" }} />
          <Tab value="step-image" label={`Step images (${rows.filter((r) => r.kind === "step-image").length})`} sx={{ textTransform: "none" }} />
        </Tabs>
        <Box sx={{ flex: 1 }} />
        <Button
          size="small"
          onClick={() => setMissingOnly((v) => !v)}
          aria-pressed={missingOnly}
          variant={missingOnly ? "contained" : "text"}
          sx={{
            textTransform: "none",
            ...(missingOnly ? { bgcolor: TEAL, "&:hover": { bgcolor: "#00003f" } } : { color: TEAL }),
          }}
        >
          Missing alt only ({missingCount})
        </Button>
        <Chip
          size="small"
          variant="outlined"
          label={`Decorative: ${decorativeCount}`}
          aria-label={`${decorativeCount} image(s) saved as decorative`}
          sx={{ color: "#45443F", borderColor: "#B5B1A5", fontWeight: 600 }}
        />
      </Box>

      {/* Table */}
      <Box sx={{ p: 3 }}>
        {/* Header row */}
        <Box sx={{ display: "flex", alignItems: "center", gap: 2, px: 2, pb: 1, color: "#62615C", fontSize: "0.75rem", textTransform: "uppercase", letterSpacing: 0.5 }}>
          <Checkbox
            size="small"
            checked={allVisibleSelected}
            indeterminate={!allVisibleSelected && visibleRows.some((row) => selected.has(row.key))}
            onChange={toggleSelectAllVisible}
            inputProps={{ "aria-label": "Select all visible images" }}
            sx={{ "&.Mui-checked, &.MuiCheckbox-indeterminate": { color: TEAL } }}
          />
          <Box sx={{ width: 96 }}>Image</Box>
          <Box sx={{ flex: 1.2 }}>Location</Box>
          <Box sx={{ flex: 2 }}>Alt text</Box>
          <Box sx={{ width: 76 }} />
        </Box>

        <Stack component="ul" spacing={1} sx={{ listStyle: "none", m: 0, p: 0 }}>
          {visibleRows.map((row) => (
            <Box
              component="li"
              key={row.key}
              sx={{
                display: "flex", alignItems: "center", gap: 2,
                bgcolor: "#FFF", borderRadius: 2, px: 2, py: 1.5,
                border: "1px solid",
                borderColor: isDirty(row) ? TEAL : "#E3DFD5",
              }}
            >
              <Checkbox
                size="small"
                checked={selected.has(row.key)}
                onChange={() => toggleSelected(row.key)}
                inputProps={{ "aria-label": `Select ${row.location}` }}
                sx={{ "&.Mui-checked": { color: TEAL } }}
              />
              <Box
                component="a"
                href={row.imageUrl}
                target="_blank"
                rel="noreferrer"
                aria-label={`View full-size image: ${row.location} (opens in a new tab)`}
                sx={{ width: 96, height: 64, flexShrink: 0, borderRadius: 1, overflow: "hidden", bgcolor: "#EDE9DF", display: "block" }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={row.imageUrl}
                  alt=""
                  loading="lazy"
                  style={{ width: "100%", height: "100%", objectFit: "cover" }}
                />
              </Box>
              <Box sx={{ flex: 1.2, minWidth: 0 }}>
                <Typography variant="body2" sx={{ fontWeight: 500, overflowWrap: "break-word" }}>
                  {row.location}
                </Typography>
                <Stack direction="row" spacing={0.5} sx={{ mt: 0.5, flexWrap: "wrap" }}>
                  <Chip
                    size="small"
                    label={row.kind === "item-thumbnail" ? "Thumbnail" : "Step image"}
                    sx={{ fontSize: "0.65rem", height: 20 }}
                  />
                  {row.currentAlt === undefined ? (
                    <Chip size="small" label="No alt set" variant="outlined" sx={{ fontSize: "0.65rem", height: 20, color: "#7A5C00", borderColor: "#7A5C00" }} />
                  ) : null}
                  {isDirty(row) && (
                    <Chip size="small" label="Unsaved" sx={{ fontSize: "0.65rem", height: 20, bgcolor: TEAL, color: "#FFF" }} />
                  )}
                </Stack>
              </Box>
              <Box sx={{ flex: 2, display: "flex", flexDirection: "column", gap: 0.75 }}>
                {/* Decorative button: on, the image is saved as decorative and the box is hidden */}
                <Button
                  size="small"
                  onClick={() => toggleDecorative(row.key)}
                  aria-pressed={row.decorative}
                  aria-label={`Decorative: ${row.location}`}
                  variant={row.decorative ? "contained" : "outlined"}
                  startIcon={row.decorative ? <CheckIcon fontSize="small" /> : undefined}
                  sx={{
                    alignSelf: "flex-start", textTransform: "none", fontWeight: 600, minHeight: 32,
                    ...(row.decorative
                      ? { bgcolor: TEAL, color: "#FFF", "&:hover": { bgcolor: "#00003f" } }
                      : { color: TEAL, borderColor: TEAL }),
                  }}
                >
                  Decorative
                </Button>
                {row.decorative ? (
                  <Typography variant="body2" sx={{ color: "#62615C" }}>
                    Marked decorative: screen readers will skip this image.
                  </Typography>
                ) : (
                  <TextField
                    fullWidth
                    size="small"
                    multiline
                    maxRows={3}
                    placeholder="Describe the image"
                    value={row.draftAlt}
                    error={needsText(row)}
                    helperText={needsText(row) ? "Enter alt text or mark the image as decorative." : undefined}
                    inputProps={{ "aria-label": `Alt text for ${row.location}` }}
                    onChange={(e) => updateRow(row.key, { draftAlt: e.target.value })}
                    sx={{ "& .MuiOutlinedInput-root.Mui-focused fieldset": { borderColor: TEAL } }}
                  />
                )}
                {!row.decorative && row.valNote && (
                  <Typography variant="caption" sx={{ display: "flex", alignItems: "flex-start", gap: 0.5, color: "#7A5C00" }}>
                    <WarningAmberIcon aria-hidden="true" sx={{ fontSize: 16, mt: "1px" }} />
                    <span><strong>VAL note:</strong> {row.valNote}</span>
                  </Typography>
                )}
              </Box>
              <Stack direction="row" sx={{ width: 76, justifyContent: "flex-end" }}>
                <Tooltip title="Generate with VAL">
                  <span>
                    <IconButton
                      size="small"
                      disabled={!!generating || applying}
                      aria-label={`Generate alt text with VAL for ${row.location}`}
                      onClick={() => void generateForIds([row.key], { includeDecorative: true })}
                      sx={{ color: TEAL }}
                    >
                      <AutoAwesomeIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
                <Tooltip title="Reset to last save">
                  <span>
                    <IconButton
                      size="small"
                      disabled={!isDirty(row)}
                      aria-label={`Reset alt text to last save for ${row.location}`}
                      onClick={() => updateRow(row.key, { draftAlt: row.currentAlt ?? "", decorative: row.currentAlt === "", lastText: undefined, valNote: undefined })}
                    >
                      <ReplayIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
              </Stack>
            </Box>
          ))}

          {visibleRows.length === 0 && (
            <Typography variant="body2" sx={{ textAlign: "center", py: 6, color: "#62615C" }}>
              No images match the current filter.
            </Typography>
          )}
        </Stack>
      </Box>

      <Snackbar
        open={!!toast}
        autoHideDuration={5000}
        onClose={() => setToast(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
      >
        <Alert severity={toast?.severity ?? "info"} onClose={() => setToast(null)} variant="filled">
          {toast?.message}
        </Alert>
      </Snackbar>
    </Box>
  );
}
