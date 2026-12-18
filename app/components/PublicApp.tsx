"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Card,
  CardContent,
  CircularProgress,
  Collapse,
  Container,
  Divider,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Fab,
  Grid,
  IconButton,
  Modal,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from "@mui/material";
import {
  Add as AddIcon,
  ArrowBack as ArrowBackIcon,
  ArrowForward as ArrowForwardIcon,
  ChevronLeft as ChevronLeftIcon,
  ChevronRight as ChevronRightIcon,
  Close as CloseIcon,
  ErrorOutline as ErrorOutlineIcon,
  ExpandMore as ExpandMoreIcon,
  Home as HomeIcon,
  Image as ImageIcon,
  Info as InfoIcon,
  KeyboardArrowDown as KeyboardArrowDownIcon,
  KeyboardArrowUp as KeyboardArrowUpIcon,
  VerticalAlignTop as VerticalAlignTopIcon,
  Remove as RemoveIcon,
} from "@mui/icons-material";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { trackEvent } from "./GoogleAnalytics";
import Footer from "./Footer";
import type { Item, Level, RelationshipEntry, Step, TutorialState } from "../../lib/tutorial-store";
import { getVideoEmbedUrl, isDirectVideoFile } from "../../lib/video-embed";
import { useSingleVideoPlayback } from "../../lib/single-video";
import { DEFAULT_STEP_TAB_ACTIVE, DEFAULT_STEP_TAB_LABELS, groupSteps, isStepSection, type StepGroup, type StepSection } from "../../lib/step-groups";

// ── Constants ─────────────────────────────────────────────────────────

const PROGRESS_KEY = "path_guide_progress_v1";

// A visitor who has been away for more than 24 hours counts as a new visit: the workflow opens on Machine
// Overview again and the Quick Safety Reminders pop-up shows again. The time of their last visit is kept in
// the browser (localStorage), together with which workflows they have already seen it for, so it works across
// tabs and after the browser is closed. Nothing is stored on the server.
const LAST_VISIT_KEY = "path_last_visit_at";
const NEW_VISIT_AFTER_MS = 24 * 60 * 60 * 1000;
const SEEN_KEY_PREFIXES = ["path_overview_seen_", "path_safety_seen_"];

function readLastVisit(): number | null {
  try {
    const raw = window.localStorage.getItem(LAST_VISIT_KEY);
    const value = raw === null ? NaN : Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

// True when there is no usable last-visit time, it is more than 24 hours old, or it is in the future
// (the device clock was changed). A future time must not lock the reset out until that moment.
function isNewVisit(lastVisit: number | null, now: number): boolean {
  return lastVisit === null || now - lastVisit > NEW_VISIT_AFTER_MS || lastVisit - now > 5 * 60 * 1000;
}

function clearSeenFlags() {
  try {
    const stale: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && SEEN_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) stale.push(key);
    }
    stale.forEach((key) => window.localStorage.removeItem(key));
  } catch { /* storage unavailable: the in-memory record is cleared by the caller */ }
}

const colors = {
  primary: "#000054",
  darkBg: "#45443F",
  lightBg: "#f2f2f2",
  lightBorder: "#E5E1D7",
  text: "#45443F",
  lightText: "#62615C",
  cardBg: "#FFFFFF",
  cardShadow: "0 2px 8px rgba(69, 68, 63, 0.08)",
  cardShadowHover: "0 8px 16px rgba(69, 68, 63, 0.12)",
};

// Visually hides content while keeping it in the accessibility tree.
const srOnlySx = {
  position: "absolute",
  // Pixel strings on purpose: in MUI's sx a bare 1 means 100%
  width: "1px",
  height: "1px",
  padding: 0,
  margin: "-1px",
  overflow: "hidden",
  clip: "rect(0, 0, 0, 0)",
  whiteSpace: "nowrap",
  border: 0,
} as const;

// Applied to the <main> landmark, which is given programmatic focus after
// every in-app navigation. :focus-visible (not :focus) keeps the ring hidden
// after a mouse click and shown after keyboard activation.
const mainFocusSx = {
  outline: "none",
  "&:focus-visible": {
    outline: `3px solid ${colors.primary}`,
    outlineOffset: "-2px",
  },
} as const;

// ── Helpers ───────────────────────────────────────────────────────────

function scrollToTop() {
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
}

function sanitizeHtml(html: string): string {
  return html
    // blockquote carries the editor's indent buttons
    .replace(/<(?!\/?(p|br|ul|ol|li|b|strong|i|em|h3|a|blockquote)(\s+[^>]*)?>)[^>]*>/gi, "")
    // The editor adds inline styles (e.g. the indent margin); the page styles blockquote itself
    .replace(/<blockquote\s+[^>]*>/gi, "<blockquote>")
    .replace(/<a\s+[^>]*href=(\"|')(.*?)\1[^>]*>/gi, (_m, _q, href: string) => {
      const safe = /^(https?:\/\/|mailto:)/i.test(href) ? href : "#";
      return `<a href="${safe}" target="_blank" rel="noreferrer">`;
    });
}

// The editor leaves a lone <br>, an empty paragraph or &nbsp; behind when its text is cleared. That has
// no visible content, so it must not render an empty block with spacing around it.
function hasVisibleContent(html: string): boolean {
  const text = html
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#160;|\u00a0/gi, " ")
    .trim();
  return text.length > 0;
}

// ── Skip link ─────────────────────────────────────────────────────────
// Hidden until focused, so keyboard users can jump past the preview banner
// and top navigation straight to the main content of the current view.

function SkipLink() {
  return (
    <Box
      component="a"
      href="#main-content"
      sx={{
        ...srOnlySx,
        "&:focus": {
          position: "fixed",
          top: 8,
          left: 8,
          width: "auto",
          height: "auto",
          margin: 0,
          padding: "8px 16px",
          overflow: "visible",
          clip: "auto",
          whiteSpace: "normal",
          zIndex: 2000,
          bgcolor: colors.darkBg,
          color: "#fff",
          borderRadius: 1,
          fontWeight: 700,
          textDecoration: "none",
        },
      }}
    >
      Skip to content
    </Box>
  );
}

// ── Nav icon button ───────────────────////////////////////////////////

function NavIconButton({
  onClick,
  ariaLabel,
  children,
}: {
  onClick: () => void;
  ariaLabel: string;
  children: React.ReactNode;
}) {
  return (
    <IconButton
      onClick={onClick}
      aria-label={ariaLabel}
      sx={{
        "&:focus-visible": { outline: `3px solid ${colors.primary}`, outlineOffset: 2 },
        color: colors.text,
        border: `1px solid ${colors.lightBorder}`,
        borderRadius: "6px",
        transition: "all 0.2s ease",
        "&:hover": { bgcolor: colors.lightBorder },
      }}
    >
      {children}
    </IconButton>
  );
}

// ── Item card ─────────────────────────────────────────────────────────

function ItemCard({
  item,
  isLastLevel,
  isPublished,
  isPreview,
  onClick,
}: {
  item: Item;
  isLastLevel: boolean;
  isPublished: boolean;
  isPreview: boolean;
  onClick: () => void;
}) {
  const isUnpublished = isPreview && !isPublished;
  const titleId = useId();

  return (
    <Card
      sx={{
        position: "relative",
        cursor: "pointer",
        height: "100%",
        borderRadius: "8px",
        border: isUnpublished ? "2px solid #f59e0b" : "none",
        backgroundColor: colors.cardBg,
        boxShadow: colors.cardShadow,
        transition: "all 0.3s cubic-bezier(0.4, 0, 0.2, 1)",
        "&:hover": { boxShadow: colors.cardShadowHover, transform: "translateY(-4px)" },
        "&:active": { transform: "translateY(-2px)" },
        "@media (prefers-reduced-motion: reduce)": {
          transition: "none",
          "&:hover, &:active": { transform: "none" },
        },
      }}
    >
      {/* Card-wide native button so the whole card is keyboard/AT operable */}
      <Box
        component="button"
        type="button"
        onClick={onClick}
        aria-labelledby={titleId}
        sx={{
          position: "absolute", inset: 0, zIndex: 1,
          width: "100%", height: "100%", m: 0, p: 0,
          border: "none", background: "none", appearance: "none",
          cursor: "pointer", borderRadius: "8px",
          "&:focus-visible": { outline: `3px solid ${colors.primary}`, outlineOffset: "-3px" },
        }}
      />
      {/* Thumbnail */}
      <Box
        sx={{
          position: "relative",
          width: "100%",
          paddingBottom: "66.67%",
          overflow: "hidden",
          bgcolor: "#f2f2f2",
        }}
      >
        {item.thumbnailUrl ? (
          <Image
            src={item.thumbnailUrl}
            alt={item.thumbnailAlt ?? ""}
            fill
            style={{ objectFit: "cover" }}
            sizes="(max-width: 600px) 100vw, (max-width: 960px) 50vw, 33vw"
          />
        ) : (
          <Box
            sx={{
              position: "absolute",
              inset: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              bgcolor: "#E5E1D7",
            }}
          >
            <ImageIcon sx={{ color: "#C2BDB1", fontSize: 40 }} />
          </Box>
        )}
      </Box>

      {/* Content */}
      <CardContent sx={{ p: { xs: 2, sm: 2.5 } }}>
        {isLastLevel ? (
          /* Last level: description as bullet list */
          <Stack spacing={1.5}>
            <Typography
              variant="h6"
              component="h2"
              id={titleId}
              sx={{ fontSize: { xs: "1rem", sm: "1.1rem" }, fontWeight: 600, color: colors.text, lineHeight: 1.4 }}
            >
              {item.name}
            </Typography>
            {item.description && (
              <Box
                component="ul"
                sx={{
                  m: 0, pl: 2,
                  fontSize: { xs: "0.85rem", sm: "0.9rem" },
                  color: colors.lightText,
                  lineHeight: 1.4,
                  wordBreak: "break-word",
                }}
              >
                {item.description.split("\n").filter(Boolean).map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </Box>
            )}
          </Stack>
        ) : (
          /* Other levels: description as info tooltip */
          <Stack direction="row" spacing={1} alignItems="flex-start">
            <Typography
              variant="h6"
              component="h2"
              id={titleId}
              sx={{ fontSize: { xs: "1rem", sm: "1.1rem" }, fontWeight: 600, color: colors.text, flex: 1, lineHeight: 1.4 }}
            >
              {item.name}
            </Typography>
            {item.description && (
              <Tooltip title={item.description} arrow placement="top">
                <IconButton
                  size="small"
                  aria-label={`More information about ${item.name}`}
                  sx={{
                    position: "relative", zIndex: 2,
                    color: colors.primary, width: 44, height: 44, m: "-10px",
                    "&:hover": { bgcolor: "rgba(0,0,84,0.1)" },
                    "&:focus-visible": { outline: `3px solid ${colors.primary}`, outlineOffset: -3 },
                  }}
                >
                  <InfoIcon sx={{ fontSize: 18 }} />
                </IconButton>
              </Tooltip>
            )}
          </Stack>
        )}
      </CardContent>
    </Card>
  );
}

// ── Step image (click to enlarge) ─────────────────────────────────────

function StepImage({ src, alt, onClick }: { src: string; alt: string; onClick: () => void }) {
  return (
    <Box
      component="button"
      type="button"
      onClick={onClick}
      aria-label={`Enlarge image${alt ? `: ${alt}` : ""}`}
      sx={{
        // p: 0 must come before paddingBottom: the padding is what gives the box its 60% height
        m: 0, p: 0, paddingBottom: "60%",
        position: "relative", width: "100%",
        overflow: "hidden", borderRadius: 1, bgcolor: "#f2f2f2",
        display: "block", border: "none",
        font: "inherit", appearance: "none",
        cursor: "pointer", transition: "all 0.2s ease",
        "&:hover": { boxShadow: colors.cardShadowHover },
        "&:focus-visible": { outline: `3px solid ${colors.primary}`, outlineOffset: 2 },
      }}
    >
      <Image
        src={src}
        alt=""
        fill
        style={{ objectFit: "contain" }}
        sizes="(max-width: 600px) 100vw, (max-width: 960px) 90vw, 800px"
      />
    </Box>
  );
}

// ── Accordion ─────────────────────────────────────────────────────────
// A heading whose button expands a region (the WAI-ARIA accordion pattern).
// MUI's own Accordion nests the heading inside the button, which drops its
// heading role, so this is built directly.

type AccordionAnchor = { id: string; stepId: string; parentStepId: string | null };
// "3" -> "step-3", "3.1" -> "step-3-1"
const stepAnchorId = (label: string) => `step-${label.replace(".", "-")}`;
const NO_ANCHORS: AccordionAnchor[] = [];

// Gap left between the sticky strip (title + tabs) and a section it has been scrolled to
const ANCHOR_GAP = 16;

type AccordionProps = {
  anchorId: string;
  title: string;
  open: boolean;
  onToggle: () => void;
  // "main" is a full-width card; "sub" is a smaller box nested inside its parent's panel
  level: "main" | "sub";
  // How far to keep this section below the top of the window when scrolled to (the sticky strip's height)
  scrollMargin: number;
  children: React.ReactNode;
};

function AccordionSection({ anchorId, title, open, onToggle, level, scrollMargin, children }: AccordionProps) {
  const isSub = level === "sub";
  return (
    <Card
      id={anchorId}
      sx={{
        borderRadius: "8px", overflow: "hidden", scrollMarginTop: `${scrollMargin}px`,
        ...(isSub
          ? { mt: 2, backgroundColor: colors.lightBg, border: `1px solid ${colors.lightBorder}`, boxShadow: "none" }
          : { mb: 2, backgroundColor: colors.cardBg, border: "none", boxShadow: colors.cardShadow }),
      }}
    >
      <Typography component={isSub ? "h3" : "h2"} sx={{ m: 0, fontSize: "inherit" }}>
        <ButtonBase
          id={`${anchorId}-header`}
          aria-expanded={open}
          aria-controls={`${anchorId}-panel`}
          onClick={onToggle}
          sx={{
            width: "100%", minHeight: isSub ? 48 : 56, px: isSub ? { xs: 2, sm: 2.5 } : { xs: 2.5, sm: 3.5 }, py: isSub ? 1 : 1.5,
            display: "flex", justifyContent: "space-between", alignItems: "center", gap: 2, textAlign: "left",
            fontFamily: "inherit", fontSize: isSub ? { xs: "1rem", sm: "1.1rem" } : { xs: "1.05rem", sm: "1.2rem" }, fontWeight: 700, color: colors.primary,
            "&:focus-visible": { outline: `3px solid ${colors.primary}`, outlineOffset: -3 },
          }}
        >
          <span>{title}</span>
          <ExpandMoreIcon aria-hidden="true" sx={{ transition: "transform 0.2s ease", transform: open ? "rotate(180deg)" : "none", "@media (prefers-reduced-motion: reduce)": { transition: "none" } }} />
        </ButtonBase>
      </Typography>
      <Collapse in={open} timeout="auto" unmountOnExit={false}>
        <Box
          id={`${anchorId}-panel`}
          role="region"
          aria-labelledby={`${anchorId}-header`}
          sx={isSub ? { px: { xs: 2, sm: 2.5 }, pb: { xs: 2, sm: 2.5 } } : { px: { xs: 2.5, sm: 3.5 }, pb: { xs: 2.5, sm: 3.5 } }}
        >
          {children}
        </Box>
      </Collapse>
    </Card>
  );
}

// ── Path helpers ──────────────────────────────────────────────────────

type NavEntry = { levelId: string; itemId: string };

// Address segment of a machine's overview page (a workflow cannot use this name)
const OVERVIEW_SLUG = "overview";

// Used inside loadData before state is stored in useState.
function resolvePathFromIds(selections: NavEntry[], st: TutorialState, overview = false): string {
  if (selections.length === 0) return "/";
  const parts = selections.map((entry) => {
    const items = st.items[entry.levelId] ?? [];
    return items.find((i) => i.id === entry.itemId)?.slug ?? entry.itemId;
  });
  // The machine's overview page is /<machine>/overview
  if (overview && selections.length === 1) parts.push(OVERVIEW_SLUG);
  return "/" + parts.join("/");
}

// A machine's overview page is worth showing when it has overview or safety content that is switched on
function overviewIsLive(st: TutorialState, machineId: string, levelCount: number, ignoreSwitch = false): boolean {
  if (levelCount < 2) return false;
  const machine = Object.values(st.items).flat().find((i) => i.id === machineId);
  if (!ignoreSwitch && machine?.overviewPublished === false) return false;
  const on = st.appSettings?.stepTabsActive ?? DEFAULT_STEP_TAB_ACTIVE;
  const steps = st.steps[machineId] ?? [];
  return (on.overview && steps.some((x) => x.section === "overview")) || (on.safety && steps.some((x) => x.section === "safety"));
}

// True when every entry in the path is reachable through its parent's link in the data we hold.
// In the public view that data only has active links, so a deactivated entry reads as not found.
function pathIsLive(stack: NavEntry[], st: TutorialState, levelIds: string[]): boolean {
  for (let i = 0; i < stack.length; i++) {
    if (!(st.items[stack[i].levelId] ?? []).some((it) => it.id === stack[i].itemId)) return false;
    if (i === 0) continue;
    const relKey = i >= 2 ? `${stack[i - 2].itemId}:${stack[i - 1].itemId}` : stack[0].itemId;
    const rels = st.relationships[levelIds[i - 1]]?.[relKey] ?? [];
    if (!rels.some((r) => r.childItemId === stack[i].itemId)) return false;
  }
  return true;
}

// ── Main component ─────────────────────────────────────────────────────

export default function PublicApp({ initialSlugs }: { initialSlugs: string[] }) {
  const router = useRouter();
  // Only one video plays at a time
  useSingleVideoPlayback();

  const [state, setAppState] = useState<TutorialState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isPreviewMode, setIsPreviewMode] = useState(false);
  const [notFound, setNotFound] = useState(false);

  const [selectionStack, setSelectionStack] = useState<NavEntry[]>([]);
  const [activeStepIndex, setActiveStepIndex] = useState(0);
  // Debounced copy of activeStepIndex for the screen-reader status region,
  // so scroll jitter doesn't trigger a flood of announcements
  const [announcedStepIndex, setAnnouncedStepIndex] = useState(0);
  const [enlargedGallery, setEnlargedGallery] = useState<{ items: { url: string; alt: string }[]; index: number } | null>(null);
  const [imgZoom, setImgZoom] = useState(1);
  const imgZoomRef = useRef(1);
  imgZoomRef.current = imgZoom;

  // Arrow keys move through a step's images while the viewer is open
  useEffect(() => {
    if (!enlargedGallery || enlargedGallery.items.length < 2) return;
    function handleKeyDown(e: KeyboardEvent) {
      const delta = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
      if (!delta) return;
      // While zoomed, the arrow keys pan the image instead
      if (imgZoomRef.current > 1) return;
      setEnlargedGallery((g) => (g && g.index + delta >= 0 && g.index + delta < g.items.length ? { ...g, index: g.index + delta } : g));
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [enlargedGallery]);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const selectionStackRef = useRef<NavEntry[]>([]);
  selectionStackRef.current = selectionStack;

  const stepRefs = useRef<(HTMLDivElement | null)[]>([]);
  const visibleStepsRef = useRef(new Map<number, number>());
  const mainRef = useRef<HTMLDivElement>(null);
  const isFirstRenderRef = useRef(true);
  const lastTrackedStep = useRef(-1);

  // ── Derived ─────────────────────────────────────────────────────────

  const activeLevels = useMemo(
    (): Level[] =>
      (state?.hierarchy.levels ?? [])
        .filter((l) => l.enabled)
        .sort((a, b) => a.order - b.order),
    [state],
  );

  const atSteps = selectionStack.length === activeLevels.length && activeLevels.length > 0;
  // A machine's overview is its own page between the machine and its workflows
  const [overviewOpen, setOverviewOpen] = useState(false);
  const overviewOpenRef = useRef(false);
  overviewOpenRef.current = overviewOpen;
  const atOverview = overviewOpen && selectionStack.length === 1 && activeLevels.length > 1;
  // The overview page and a workflow's page share the same layout and behaviour
  const atGuide = atSteps || atOverview;
  const currentLevel: Level | undefined = atSteps ? undefined : activeLevels[selectionStack.length];
  const parentEntry = selectionStack.length > 0 ? selectionStack[selectionStack.length - 1] : null;
  const parentLevel: Level | undefined =
    selectionStack.length > 0 ? activeLevels[selectionStack.length - 1] : undefined;

  const isLastSelectionLevel = !atSteps && currentLevel !== undefined &&
    activeLevels.indexOf(currentLevel) === activeLevels.length - 1;

  const visibleItems = useMemo((): Item[] => {
    if (!state || !currentLevel) return [];
    const all = state.items[currentLevel.id] ?? [];
    if (selectionStack.length === 0) return all;
    const relKey = selectionStack.length >= 2
      ? `${selectionStack[selectionStack.length - 2].itemId}:${parentEntry!.itemId}`
      : parentEntry!.itemId;
    const rels = (state.relationships[parentLevel!.id]?.[relKey] ?? []).slice() as RelationshipEntry[];
    rels.sort((a, b) => a.order - b.order);
    return rels
      .map((r) => all.find((i) => i.id === r.childItemId))
      .filter(Boolean) as Item[];
  }, [state, currentLevel, selectionStack, parentLevel, parentEntry]);

  const currentSteps = useMemo((): Step[] => {
    if (!state || !atSteps || !parentEntry) return [];
    return (state.steps[parentEntry.itemId] ?? []).filter((step) => step.section === "steps");
  }, [state, atSteps, parentEntry]);

  // Main steps with their sub-steps, flattened back into reading order. Each
  // entry carries its display label ("3" or "3.1") and the main-step number it
  // sits under, which keeps the "STEP X OF Y" counter to main steps only.
  const stepEntries = useMemo(() => {
    const groups = groupSteps(currentSteps);
    const entries: { step: Step; label: string; isMain: boolean; mainStepNumber: number }[] = [];
    groups.forEach((group, mainIdx) => {
      entries.push({ step: group.main, label: `${mainIdx + 1}`, isMain: true, mainStepNumber: mainIdx + 1 });
      group.subSteps.forEach((sub, subIdx) => {
        entries.push({ step: sub, label: `${mainIdx + 1}.${subIdx + 1}`, isMain: false, mainStepNumber: mainIdx + 1 });
      });
    });
    return { entries, totalMainSteps: groups.length };
  }, [currentSteps]);

  // ── Tabs on the Steps page ──────────────────────────────────────────
  // Machine Overview (written once per machine), Steps, and Appendix are tabs.
  // Quick Safety Reminders is a pop-up. A tab with nothing in it is hidden.

  const tabLabels = state?.appSettings?.stepTabs ?? DEFAULT_STEP_TAB_LABELS;
  const workflowId = parentEntry?.itemId ?? "";
  const machineId = selectionStack[0]?.itemId ?? "";

  // Tabs an admin has switched off are hidden here, whatever they contain
  const tabActive = state?.appSettings?.stepTabsActive ?? DEFAULT_STEP_TAB_ACTIVE;

  const sectionGroups = useMemo(() => {
    const pick = (ownerId: string, section: StepSection): StepGroup[] =>
      tabActive[section] ? groupSteps((state?.steps[ownerId] ?? []).filter((step) => step.section === section)) : [];
    if (!state || !atGuide || !workflowId) return { overview: [], appendix: [], safety: [] } as Record<"overview" | "appendix" | "safety", StepGroup[]>;
    // Overview and safety belong to the machine and show on its overview page; a workflow has Steps and Appendix
    if (atOverview) return { overview: pick(machineId, "overview"), appendix: [], safety: pick(machineId, "safety") };
    return { overview: [], appendix: pick(workflowId, "appendix"), safety: [] };
  }, [state, atGuide, atOverview, workflowId, machineId, tabActive]);

  const visibleTabs = useMemo((): StepSection[] => {
    const tabs: StepSection[] = [];
    if (sectionGroups.overview.length > 0 || sectionGroups.safety.length > 0) tabs.push("overview");
    if (stepEntries.entries.length > 0 && tabActive.steps) tabs.push("steps");
    if (sectionGroups.appendix.length > 0) tabs.push("appendix");
    return tabs;
  }, [sectionGroups, stepEntries, tabActive]);

  // The tab a visitor picked (or arrived on through ?tab=), tied to the workflow
  // it was chosen for so moving to another workflow starts on Steps again
  const [tabChoice, setTabChoice] = useState<{ itemId: string; tab: StepSection } | null>(null);
  const urlTabRef = useRef<StepSection | null>(null);
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("tab");
    if (isStepSection(requested)) urlTabRef.current = requested;
  }, []);
  useEffect(() => {
    if (atGuide && workflowId && urlTabRef.current) {
      setTabChoice({ itemId: workflowId, tab: urlTabRef.current });
      urlTabRef.current = null;
    }
  }, [atGuide, workflowId]);

  const defaultTab: StepSection =
    visibleTabs.includes("overview") ? "overview" : visibleTabs.includes("steps") ? "steps" : (visibleTabs[0] ?? "steps");
  const activeTab: StepSection =
    tabChoice && tabChoice.itemId === workflowId && visibleTabs.includes(tabChoice.tab)
      ? tabChoice.tab
      : defaultTab;

  function selectTab(tab: StepSection) {
    if (tab !== activeTab) {
      // A new tab is a new page of the guide: start at its top (instantly) instead of keeping the scroll
      // position from the previous tab, which would land the reader part-way down the list (e.g. at step 4)
      setActiveStepIndex(0);
      window.scrollTo({ top: 0, behavior: "auto" });
    }
    setTabChoice({ itemId: workflowId, tab });
    // Keep the address linkable to this tab without adding history entries
    const url = new URL(window.location.href);
    url.searchParams.set("tab", tab);
    window.history.replaceState({}, "", `${url.pathname}${url.search}`);
    trackEvent("view_tab", { tab });
  }

  function handleTabKeyDown(e: React.KeyboardEvent) {
    const index = visibleTabs.indexOf(activeTab);
    let next = -1;
    if (e.key === "ArrowRight") next = (index + 1) % visibleTabs.length;
    else if (e.key === "ArrowLeft") next = (index - 1 + visibleTabs.length) % visibleTabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = visibleTabs.length - 1;
    if (next < 0) return;
    e.preventDefault();
    selectTab(visibleTabs[next]);
    document.getElementById(`step-tab-${visibleTabs[next]}`)?.focus();
  }

  // Quick Safety Reminders: shown once per browser session for each workflow
  const [safetyOpen, setSafetyOpen] = useState(false);
  // When the pop-up opens by itself, "I have read..." stays locked until the visitor has scrolled
  // to the end. Reopening it from the "!" button is not locked.
  const [safetyMustRead, setSafetyMustRead] = useState(false);
  const [safetyReached, setSafetyReached] = useState(false); // scrolled to the end
  const [safetyFits, setSafetyFits] = useState(false); // everything is visible without scrolling
  const [safetyScroller, setSafetyScroller] = useState<HTMLDivElement | null>(null);
  const safetyCanClose = !safetyMustRead || safetyReached || safetyFits;
  const safetySeenRef = useRef(new Set<string>());

  // Watch the scroll area: a short pop-up needs no scrolling, and images that load late can make it taller
  useEffect(() => {
    if (!safetyScroller) return;
    const measure = () => setSafetyFits(safetyScroller.scrollHeight <= safetyScroller.clientHeight + 2);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(safetyScroller);
    Array.from(safetyScroller.children).forEach((child) => observer.observe(child));
    return () => observer.disconnect();
  }, [safetyScroller, safetyOpen]);

  function openSafety(automatic: boolean) {
    setSafetyMustRead(automatic);
    setSafetyReached(false);
    setSafetyOpen(true);
  }
  useEffect(() => {
    if (!atOverview || !workflowId || sectionGroups.safety.length === 0) return;
    const key = `path_safety_seen_${workflowId}`;
    let seen = safetySeenRef.current.has(key);
    try { seen = seen || window.localStorage.getItem(key) === "1"; } catch { /* storage unavailable: fall back to the in-memory record */ }
    if (seen) return;
    safetySeenRef.current.add(key);
    try { window.localStorage.setItem(key, "1"); } catch { /* ignore */ }
    openSafety(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [atOverview, workflowId, sectionGroups.safety.length]);

  // Keeps the last-visit time up to date while the app is in use, and starts a new visit (forgetting which
  // workflows the overview and the safety pop-up were shown for) when the visitor comes back after more than 24 hours.
  useEffect(() => {
    if (isPreviewMode) return;
    let lastCheck = 0;
    const touch = () => {
      const now = Date.now();
      if (isNewVisit(readLastVisit(), now)) {
        clearSeenFlags();
        safetySeenRef.current.clear();
      }
      try { window.localStorage.setItem(LAST_VISIT_KEY, String(now)); } catch { /* ignore */ }
      lastCheck = now;
    };
    // Activity events are frequent, so only look again after a short pause
    const touchSometimes = () => { if (Date.now() - lastCheck > 5000) touch(); };
    const onVisible = () => { if (document.visibilityState === "visible") touch(); };
    touch();
    window.addEventListener("pointerdown", touchSometimes, { passive: true });
    window.addEventListener("keydown", touchSometimes);
    window.addEventListener("scroll", touchSometimes, { passive: true });
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("pointerdown", touchSometimes);
      window.removeEventListener("keydown", touchSometimes);
      window.removeEventListener("scroll", touchSometimes);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [isPreviewMode]);

  // A step's text, images and video, shared by the step cards, the accordions
  // and the safety pop-up
  function renderStepBody(step: Step) {
    const embedUrl = step.videoUrl ? getVideoEmbedUrl(step.videoUrl) : null;
    const isDirectVideo = isDirectVideoFile(step.videoUrl ?? "");
    const safeHtml = step.contentHtml ? sanitizeHtml(step.contentHtml) : "";
    return (
      <>
    {hasVisibleContent(safeHtml) && (
      <Box
        sx={{
          fontSize: { xs: "0.95rem", sm: "1rem" }, color: colors.text, lineHeight: 1.6,
          mb: { xs: 2, sm: 3 }, wordBreak: "break-word",
          "& p": { mb: 1 }, "& ul, & ol": { pl: 2, mb: 1 }, "& li": { mb: 0.5 },
          "& blockquote": { m: 0, ml: { xs: 2.5, sm: 5 }, p: 0, border: "none" },
          "& strong, & b": { fontWeight: 700 }, "& em, & i": { fontStyle: "italic" },
          "& a": { color: colors.primary, textDecoration: "underline", "&:hover": { opacity: 0.8 } },
        }}
        dangerouslySetInnerHTML={{ __html: safeHtml }}
      />
    )}

    {step.imageUrls.length > 0 && (
      <Box
        sx={{
          display: "grid", gap: 2, mb: embedUrl ? { xs: 2, sm: 3 } : 0,
          gridTemplateColumns: step.imageUrls.length > 1 ? { xs: "1fr", sm: "repeat(auto-fit, minmax(240px, 1fr))" } : "1fr",
        }}
      >
        {step.imageUrls.map((url, i) => {
          // Stored alt text wins; an empty string means decorative. Unreviewed images fall back to the step title.
          const fallback = step.imageUrls.length > 1 ? `${step.title} — image ${i + 1}` : step.title;
          const alt = step.imageAlts[i] ?? fallback;
          return (
            <StepImage
              key={`${url}-${i}`}
              src={url}
              alt={alt}
              onClick={() => {
                setEnlargedGallery({
                  items: step.imageUrls.map((u, j) => ({
                    url: u,
                    alt: step.imageAlts[j] ?? (step.imageUrls.length > 1 ? `${step.title} — image ${j + 1}` : (step.title || "Step image")),
                  })),
                  index: i,
                });
                setImgZoom(1);
              }}
            />
          );
        })}
      </Box>
    )}

    {embedUrl && (
      isDirectVideo ? (
        <Box component="video" controls sx={{ width: "100%", borderRadius: 1 }}>
          <source src={step.videoUrl} />
        </Box>
      ) : (
        <Box sx={{ position: "relative", width: "100%", paddingBottom: "56.25%", borderRadius: 1, overflow: "hidden" }}>
          <Box
            component="iframe"
            src={embedUrl}
            title={step.title || "Step video"}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            sx={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", border: "none" }}
          />
        </Box>
      )
    )}
      </>
    );
  }

  // Reopens the Quick Safety Reminders pop-up. The text is the safety tab's name, so it follows any rename.
  const safetyButton = (
    <Button
      onClick={() => openSafety(false)}
      variant="contained"
      startIcon={<ErrorOutlineIcon aria-hidden="true" />}
      aria-haspopup="dialog"
      sx={{
        minHeight: 44, px: 2.5, textTransform: "none", fontWeight: 700, fontSize: "1rem", textAlign: "left",
        bgcolor: "#B3261E", color: "#FFFFFF", boxShadow: "none",
        "&:hover": { bgcolor: "#8C1D18", boxShadow: "none" },
        "&:focus-visible": { outline: `3px solid ${colors.primary}`, outlineOffset: 2 },
      }}
    >
      {tabLabels.safety}
    </Button>
  );

  // ── Accordion anchors, open state and up/down navigation ─────────────
  // Every entry and sub-item in Machine Overview and Appendix has an id such as
  // "appendix-2" or "appendix-2-1". A link to one opens its tab and the sections
  // around it and scrolls to it, and the arrows step through them in order.

  const accordionTab: "overview" | "appendix" | null = activeTab === "overview" || activeTab === "appendix" ? activeTab : null;
  // The arrows work on the Steps tab as well, where every step and sub-step is an anchor ("step-2", "step-2-1")
  const hasAnchorTab = accordionTab !== null || activeTab === "steps";

  // Open or closed, by step id. Anything not listed follows the default: three entries or fewer
  // start open, and so do three sub-items or fewer under one entry.
  const [accordionOverrides, setAccordionOverrides] = useState<Record<string, boolean>>({});
  const isAccordionOpen = (stepId: string, defaultOpen: boolean) => accordionOverrides[stepId] ?? defaultOpen;
  const setAccordionOpen = (stepId: string, open: boolean) => setAccordionOverrides((prev) => ({ ...prev, [stepId]: open }));

  const accordionAnchors = useMemo(() => {
    if (activeTab === "steps") {
      return stepEntries.entries.map(({ step, label }): AccordionAnchor => ({ id: stepAnchorId(label), stepId: step.id, parentStepId: null }));
    }
    if (!accordionTab) return NO_ANCHORS;
    const anchors: AccordionAnchor[] = [];
    sectionGroups[accordionTab].forEach((group, i) => {
      anchors.push({ id: `${accordionTab}-${i + 1}`, stepId: group.main.id, parentStepId: null });
      group.subSteps.forEach((sub, j) => anchors.push({ id: `${accordionTab}-${i + 1}-${j + 1}`, stepId: sub.id, parentStepId: group.main.id }));
    });
    return anchors;
  }, [activeTab, accordionTab, sectionGroups, stepEntries]);

  const stripRef = useRef<HTMLDivElement | null>(null);
  // The sticky strip's height (plus the preview banner when shown), so a section scrolled to
  // sits just below it, whatever the screen size
  const [stripHeight, setStripHeight] = useState(0);
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip || !atGuide) return;
    const measure = () => setStripHeight(Math.round(strip.getBoundingClientRect().height));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [atGuide, activeTab, visibleTabs.length]);
  const anchorScrollMargin = stripHeight + (isPreviewMode ? 36 : 0) + ANCHOR_GAP;
  const [anchorView, setAnchorView] = useState<{ active: string | null; visible: string[] }>({ active: null, visible: [] });
  // The section we last scrolled to on purpose. Near the end of a page it cannot always reach the top of the
  // window, so it stays the "current" one until the reader scrolls or presses a key themselves.
  const arrivedAtRef = useRef<string | null>(null);
  const arrivedYRef = useRef<number | null>(null); // scroll position once the move has settled
  const settleUntilRef = useRef(0); // while a scroll we started is still running

  // Which anchor the reader is at (the last one above the sticky strip) and which ones are on the page
  // right now (those inside a closed section are not)
  useEffect(() => {
    if (!atGuide || accordionAnchors.length === 0) {
      setAnchorView((prev) => (prev.active === null && prev.visible.length === 0 ? prev : { active: null, visible: [] }));
      return;
    }
    let frame = 0;
    const update = () => {
      frame = 0;
      const threshold = (stripRef.current?.getBoundingClientRect().bottom ?? 0) + ANCHOR_GAP + 8;
      const visible: string[] = [];
      let active: string | null = null;
      for (const anchor of accordionAnchors) {
        const el = document.getElementById(anchor.id);
        if (!el || getComputedStyle(el).visibility === "hidden") continue;
        visible.push(anchor.id);
        if (el.getBoundingClientRect().top <= threshold) active = anchor.id;
      }
      // Once our own scroll has settled, remember where it ended. If the reader later ends up somewhere else
      // (scrollbar, back to top, a link), they are no longer "at" the section we scrolled to.
      if (arrivedAtRef.current && performance.now() >= settleUntilRef.current) {
        if (arrivedYRef.current === null) arrivedYRef.current = window.scrollY;
        else if (Math.abs(window.scrollY - arrivedYRef.current) > 40) arrivedAtRef.current = null;
      }
      if (arrivedAtRef.current && visible.includes(arrivedAtRef.current)) active = arrivedAtRef.current;
      setAnchorView((prev) => (prev.active === active && prev.visible.join("|") === visible.join("|") ? prev : { active, visible }));
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    // The reader taking over (wheel, touch or keys) ends the "arrived on purpose" state
    const takeOver = () => { arrivedAtRef.current = null; schedule(); };
    update();
    window.addEventListener("wheel", takeOver, { passive: true });
    window.addEventListener("touchmove", takeOver, { passive: true });
    window.addEventListener("keydown", takeOver);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    // Sections change height as they open and close, so measure again once that settles
    const timer = window.setTimeout(update, 400);
    return () => {
      window.removeEventListener("wheel", takeOver);
      window.removeEventListener("touchmove", takeOver);
      window.removeEventListener("keydown", takeOver);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.clearTimeout(timer);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [atGuide, accordionAnchors, accordionOverrides]);

  // Scroll to an anchor. The sections around it always open. The section itself opens only when the
  // reader followed a link to it, not when they stepped to it with the arrows.
  function goToAnchor(anchorId: string, openTarget: boolean) {
    const anchor = accordionAnchors.find((a) => a.id === anchorId);
    if (!anchor) return;
    if (accordionTab) {
      if (anchor.parentStepId) setAccordionOpen(anchor.parentStepId, true);
      if (openTarget) setAccordionOpen(anchor.stepId, true);
    }
    arrivedAtRef.current = anchorId;
    arrivedYRef.current = null;
    settleUntilRef.current = performance.now() + 1200;
    // Look again once the smooth scroll has finished
    window.setTimeout(() => window.dispatchEvent(new Event("scroll")), 1300);
    // A short page may not scroll at all, so mark where we are now rather than waiting for a scroll event
    setAnchorView((prev) => (prev.active === anchorId ? prev : { ...prev, active: anchorId }));
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    window.setTimeout(() => {
      const el = document.getElementById(anchorId);
      if (!el) return;
      el.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
      // An accordion heading takes focus; a step card is focusable by script only, so it can too
      (document.getElementById(`${anchorId}-header`) ?? el).focus({ preventScroll: true });
      // Keep the address pointing at this section, without adding a history entry
      window.history.replaceState({}, "", `${window.location.pathname}${window.location.search}#${anchorId}`);
    }, 60);
  }

  // A link such as #appendix-2-1, on load or typed in later, opens its tab and goes to the section
  const hashTargetRef = useRef<string | null>(null);
  const [hashTick, setHashTick] = useState(0);
  useEffect(() => {
    const read = () => {
      const hash = window.location.hash.slice(1);
      if (/^(overview|appendix|step)-\d+(-\d+)?$/.test(hash)) { hashTargetRef.current = hash; setHashTick((n) => n + 1); }
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  useEffect(() => {
    const target = hashTargetRef.current;
    if (!target || !atGuide || !workflowId) return;
    const prefix = target.split("-")[0];
    const tab: StepSection = prefix === "step" ? "steps" : (prefix as "overview" | "appendix");
    if (!visibleTabs.includes(tab)) return;
    if (activeTab !== tab) { setTabChoice({ itemId: workflowId, tab }); return; }
    if (!accordionAnchors.some((a) => a.id === target)) { hashTargetRef.current = null; return; }
    hashTargetRef.current = null;
    goToAnchor(target, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hashTick, atGuide, workflowId, visibleTabs, activeTab, accordionAnchors]);

  // On an accordion tab (Overview, Appendix) the arrows show only while at least one entry is expanded
  const anyAccordionOpen = accordionTab === null
    || sectionGroups[accordionTab].some((group) => isAccordionOpen(group.main.id, sectionGroups[accordionTab].length <= 3));
  const anchorIndex = anchorView.visible.indexOf(anchorView.active ?? "");
  const previousAnchor = anchorIndex > 0 ? anchorView.visible[anchorIndex - 1] : null;
  const nextAnchor = anchorIndex + 1 < anchorView.visible.length ? anchorView.visible[anchorIndex + 1] : null;

  // An accordion entry: the main item, with its sub-items as boxes of their own beneath it
  function renderAccordion(groups: StepGroup[], tab: "overview" | "appendix") {
    const mainsOpen = groups.length <= 3;
    return groups.map((group, i) => {
      const subsOpen = group.subSteps.length <= 3;
      return (
        <AccordionSection
          key={group.main.id}
          level="main"
          scrollMargin={anchorScrollMargin}
          anchorId={`${tab}-${i + 1}`}
          title={group.main.title || "Untitled"}
          open={isAccordionOpen(group.main.id, mainsOpen)}
          onToggle={() => setAccordionOpen(group.main.id, !isAccordionOpen(group.main.id, mainsOpen))}
        >
          {renderStepBody(group.main)}
          {group.subSteps.map((sub, j) => (
            <AccordionSection
              key={sub.id}
              level="sub"
              scrollMargin={anchorScrollMargin}
              anchorId={`${tab}-${i + 1}-${j + 1}`}
              title={sub.title || "Untitled"}
              open={isAccordionOpen(sub.id, subsOpen)}
              onToggle={() => setAccordionOpen(sub.id, !isAccordionOpen(sub.id, subsOpen))}
            >
              {renderStepBody(sub)}
            </AccordionSection>
          ))}
        </AccordionSection>
      );
    });
  }

  // Name of whatever the user is looking at now, for the document title
  const currentPageName = useMemo((): string => {
    if (!state) return "";
    if (selectionStack.length === 0) return state.homepageTitle || activeLevels[0]?.name || "Guide";
    const parentItem = parentEntry
      ? (state.items[parentLevel?.id ?? ""] ?? []).find((i) => i.id === parentEntry.itemId)
      : undefined;
    return parentItem?.name ?? currentLevel?.sectionTitle ?? "";
  }, [state, selectionStack, activeLevels, parentEntry, parentLevel, currentLevel]);

  const itemPublishedMap = useMemo((): Record<string, boolean> => {
    if (!state || !currentLevel) return {};
    if (selectionStack.length === 0) {
      return Object.fromEntries(
        (state.items[currentLevel.id] ?? []).map((i) => [i.id, i.published]),
      );
    }
    const relKey = selectionStack.length >= 2
      ? `${selectionStack[selectionStack.length - 2].itemId}:${parentEntry!.itemId}`
      : parentEntry!.itemId;
    const rels = (state.relationships[parentLevel!.id]?.[relKey] ?? []) as RelationshipEntry[];
    return Object.fromEntries(rels.map((r) => [r.childItemId, r.published]));
  }, [state, currentLevel, selectionStack, parentLevel, parentEntry]);

  // ── Path builder (uses state closure) ────────────────────────────────

  function buildPath(stack: NavEntry[], overview = false): string {
    if (!state) return "/";
    return resolvePathFromIds(stack, state, overview);
  }

  // ── Data loading ─────────────────────────────────────────────────────

  useEffect(() => {
    async function loadData() {
      try {
        const params = new URLSearchParams(window.location.search);
        const previewToken = params.get("previewToken");

        const url = previewToken
          ? `/api/tutorial?previewToken=${encodeURIComponent(previewToken)}`
          : "/api/tutorial";

        const res = await fetch(url, { cache: "no-store" });
        const result = (await res.json()) as
          | { state: TutorialState; isPreviewMode?: boolean }
          | { error: string };

        if (!res.ok || "error" in result) {
          setError("Could not load guide data.");
          return;
        }

        const { state: newState, isPreviewMode: preview } = result as {
          state: TutorialState;
          isPreviewMode?: boolean;
        };

        setAppState(newState);
        setIsPreviewMode(!!preview);

        const levels = (newState.hierarchy.levels ?? [])
          .filter((l) => l.enabled)
          .sort((a, b) => a.order - b.order);

        // Preview mode: resolve from ?l1=id&l2=id query params
        if (preview) {
          const previewSelections: NavEntry[] = [];
          for (let i = 0; i < levels.length; i++) {
            const idParam = params.get(`l${i + 1}`);
            if (!idParam) break;
            previewSelections.push({ levelId: levels[i].id, itemId: idParam });
          }
          if (previewSelections.length > 0) setSelectionStack(previewSelections);
          if (previewSelections.length === 1 && params.get("overview") === "1") setOverviewOpen(true);
          return;
        }

        // Resolve from path-based slugs (primary flow). /<machine>/overview is that machine's overview page.
        if (initialSlugs.length > 0) {
          const wantsOverview = levels.length > 1 && initialSlugs.length === 2 && initialSlugs[1] === OVERVIEW_SLUG;
          const slugs = wantsOverview ? initialSlugs.slice(0, 1) : initialSlugs;
          const resolved: NavEntry[] = [];
          for (let i = 0; i < slugs.length && i < levels.length; i++) {
            const item = (newState.items[levels[i].id] ?? []).find(
              (it) => it.slug === slugs[i],
            );
            if (!item) { setNotFound(true); return; }
            resolved.push({ levelId: levels[i].id, itemId: item.id });
          }
          if (!pathIsLive(resolved, newState, levels.map((l) => l.id))) { setNotFound(true); return; }
          setSelectionStack(resolved);
          if (wantsOverview) {
            // A machine with nothing in its overview goes straight to its workflows
            if (overviewIsLive(newState, resolved[0].itemId, levels.length)) setOverviewOpen(true);
            else window.history.replaceState({}, "", resolvePathFromIds(resolved, newState));
          }
          return;
        }

        // Backward compat: legacy ?l1=id params → redirect to slug path
        if (params.get("l1")) {
          const selections: NavEntry[] = [];
          for (let i = 0; i < levels.length; i++) {
            const idParam = params.get(`l${i + 1}`);
            if (!idParam) break;
            const matched = (newState.items[levels[i].id] ?? []).find((item) => item.id === idParam);
            if (!matched) break;
            selections.push({ levelId: levels[i].id, itemId: matched.id });
          }
          if (selections.length > 0 && pathIsLive(selections, newState, levels.map((l) => l.id))) {
            setSelectionStack(selections);
            window.history.replaceState({}, "", resolvePathFromIds(selections, newState));
          }
          return;
        }

        // "View App" button from CMS — show homepage, skip saved progress
        if (params.get("home")) {
          window.history.replaceState({}, "", window.location.pathname);
          return;
        }

        // Restore saved progress from localStorage
        try {
          const stored = window.localStorage.getItem(PROGRESS_KEY);
          if (stored) {
            const parsed = JSON.parse(stored) as { selections?: NavEntry[]; overview?: boolean };
            if (parsed.selections?.length) {
              const valid = parsed.selections.every((entry, i) => {
                const level = levels[i];
                return level && (newState.items[level.id] ?? []).some((item) => item.id === entry.itemId);
              }) && pathIsLive(parsed.selections, newState, levels.map((l) => l.id));
              if (valid) {
                const toOverview = !!parsed.overview && parsed.selections.length === 1
                  && overviewIsLive(newState, parsed.selections[0].itemId, levels.length);
                setSelectionStack(parsed.selections);
                setOverviewOpen(toOverview);
                window.history.replaceState(
                  {},
                  "",
                  resolvePathFromIds(parsed.selections, newState, toOverview),
                );
              }
            }
          }
        } catch { /* ignore */ }
      } catch {
        setError("Could not load guide data.");
      } finally {
        setLoading(false);
      }
    }
    void loadData();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Popstate — browser back/forward ──────────────────────────────────

  useEffect(() => {
    if (!state) return;
    function onPopState() {
      // Moving between sections with a #hash changes only the hash; the page itself has not changed
      if (window.location.pathname === resolvePathFromIds(selectionStackRef.current, state!, overviewOpenRef.current)) return;
      let slugParts = window.location.pathname.split("/").filter(Boolean);
      const levels = (state!.hierarchy.levels ?? [])
        .filter((l) => l.enabled)
        .sort((a, b) => a.order - b.order);
      // /<machine>/overview is the machine's overview page
      const wantsOverview = levels.length > 1 && slugParts.length === 2 && slugParts[1] === OVERVIEW_SLUG;
      if (wantsOverview) slugParts = slugParts.slice(0, 1);

      if (slugParts.length === 0) {
        setSelectionStack([]);
        setOverviewOpen(false);
        setActiveStepIndex(0);
        window.scrollTo({ top: 0 });
        return;
      }

      const resolved: NavEntry[] = [];
      for (let i = 0; i < slugParts.length && i < levels.length; i++) {
        const item = (state!.items[levels[i].id] ?? []).find((it) => it.slug === slugParts[i]);
        if (!item) { setSelectionStack([]); setOverviewOpen(false); return; }
        resolved.push({ levelId: levels[i].id, itemId: item.id });
      }
      if (!pathIsLive(resolved, state!, levels.map((l) => l.id))) { setSelectionStack([]); setOverviewOpen(false); return; }
      setSelectionStack(resolved);
      setOverviewOpen(wantsOverview && overviewIsLive(state!, resolved[0].itemId, levels.length));
      setActiveStepIndex(0);
      window.scrollTo({ top: 0 });
    }

    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [state]);

  // ── Scroll / back-to-top ──────────────────────────────────────────────

  useEffect(() => {
    if (!atGuide) { setShowBackToTop(false); return; }
    function onScroll() { setShowBackToTop(window.scrollY > 400); }
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [atGuide]);

  // ── Step intersection observer ────────────────────────────────────────

  useEffect(() => {
    if (!atSteps || activeTab !== "steps" || stepEntries.entries.length === 0) return;
    visibleStepsRef.current.clear();
    lastTrackedStep.current = -1;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const idx = Number(entry.target.getAttribute("data-step-index"));
          if (entry.isIntersecting) {
            visibleStepsRef.current.set(idx, entry.intersectionRatio);
          } else {
            visibleStepsRef.current.delete(idx);
          }
        });
        // Pick the most visible step (lowest index wins ties) so tall step
        // cards don't keep the previous step active after scrolling past it
        let best = -1;
        let bestRatio = -1;
        [...visibleStepsRef.current.entries()]
          .sort((a, b) => a[0] - b[0])
          .forEach(([idx, ratio]) => {
            if (ratio > bestRatio) { best = idx; bestRatio = ratio; }
          });
        if (best >= 0) setActiveStepIndex(best);
      },
      { threshold: [0, 0.2, 0.4, 0.6, 0.8, 1] },
    );

    stepRefs.current.forEach((el) => el && observer.observe(el));
    return () => observer.disconnect();
  }, [atSteps, activeTab, stepEntries]);

  // ── Screen-reader step announcements (debounced) ──────────────────────

  useEffect(() => {
    const timer = setTimeout(() => setAnnouncedStepIndex(activeStepIndex), 800);
    return () => clearTimeout(timer);
  }, [activeStepIndex]);

  // ── Title + focus on in-app navigation ────────────────────────────────
  // A client-side navigation triggers no page load, so screen reader users
  // get no signal that anything changed unless we update the title and move
  // focus ourselves. Keyed on selectionStack (not currentPageName) so it only
  // fires on a real navigation, and skipped on the very first render.

  useEffect(() => {
    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      return;
    }
    if (!currentPageName) return;
    document.title = atOverview ? `${currentPageName} overview` : currentPageName;
    mainRef.current?.focus();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionStack, overviewOpen]);

  // The catch-all route renders this view for unknown slugs, so it is the
  // app's real 404 page and needs its own title
  useEffect(() => {
    if (notFound) document.title = `Page not found · ${state?.homepageTitle || "PATH CI GraphicDesign"}`;
  }, [notFound, state?.homepageTitle]);

  // ── GA step tracking ──────────────────────────────────────────────────

  useEffect(() => {
    if (!atSteps || activeStepIndex === lastTrackedStep.current) return;
    lastTrackedStep.current = activeStepIndex;
    const entry = stepEntries.entries[activeStepIndex];
    if (entry) {
      trackEvent("view_step", { step_number: entry.label, step_title: entry.step.title });
    }
    if (stepEntries.entries.length > 0 && activeStepIndex === stepEntries.entries.length - 1) {
      trackEvent("complete_guide", { total_steps: stepEntries.totalMainSteps });
    }
  }, [activeStepIndex, atSteps, stepEntries]);

  // ── Navigation ────────────────────────────────────────────────────────

  const saveProgress = useCallback(
    (stack: NavEntry[], overview = false) => {
      if (isPreviewMode) return;
      try {
        window.localStorage.setItem(PROGRESS_KEY, JSON.stringify({ selections: stack, overview }));
      } catch { /* ignore */ }
    },
    [isPreviewMode],
  );

  function handleSelect(item: Item, levelId: string) {
    const newStack = [...selectionStack, { levelId, itemId: item.id }];
    // Choosing a machine opens its overview first (when it has one); the workflows follow from there
    const toOverview = selectionStack.length === 0 && state !== null && overviewIsLive(state, item.id, activeLevels.length, isPreviewMode);
    setSelectionStack(newStack);
    setOverviewOpen(toOverview);
    setActiveStepIndex(0);
    stepRefs.current = [];
    lastTrackedStep.current = -1;

    if (!isPreviewMode) {
      window.history.pushState({}, "", buildPath(newStack, toOverview));
    }

    trackEvent(`select_${activeLevels.find((l) => l.id === levelId)?.singularName?.toLowerCase() ?? "item"}`, {
      name: item.name, id: item.id,
    });

    saveProgress(newStack, toOverview);
    scrollToTop();
  }

  function handleBack(targetDepth: number) {
    const newStack = selectionStack.slice(0, targetDepth);
    setSelectionStack(newStack);
    setOverviewOpen(false);

    if (!isPreviewMode) {
      window.history.pushState({}, "", buildPath(newStack));
    }

    saveProgress(newStack);
    scrollToTop();
  }

  // The overview's "continue" button: on to this machine's workflows
  function handleProceed() {
    setOverviewOpen(false);
    if (!isPreviewMode) window.history.pushState({}, "", buildPath(selectionStack));
    saveProgress(selectionStack);
    scrollToTop();
  }

  // The back arrow: from a machine's workflows it returns to that machine's overview (when it has one)
  function handleBackStep() {
    if (selectionStack.length === 1 && !overviewOpen && state && overviewIsLive(state, selectionStack[0].itemId, activeLevels.length, isPreviewMode)) {
      setOverviewOpen(true);
      if (!isPreviewMode) window.history.pushState({}, "", buildPath(selectionStack, true));
      saveProgress(selectionStack, true);
      scrollToTop();
      return;
    }
    handleBack(selectionStack.length - 1);
  }

  // ── Preview banner ────────────────────────────────────────────────────

  const previewBanner = isPreviewMode ? (
    <Box
      sx={{
        position: "fixed",
        top: 0, left: 0, right: 0,
        zIndex: 1000,
        bgcolor: "#f59e0b",
        color: "#45443F",
        textAlign: "center",
        py: 0.75,
        px: 2,
        fontSize: "0.8rem",
        fontWeight: 700,
        letterSpacing: "0.06em",
      }}
    >
      PREVIEW MODE — Includes unpublished content
    </Box>
  ) : null;

  const previewPt = isPreviewMode
    ? { xs: "calc(2rem + 36px)", sm: "calc(2.5rem + 36px)", md: "calc(3.5rem + 36px)" }
    : undefined;

  // ── Loading ───────────────────────────────────────────────────────────

  if (loading) {
    return (
      <Box role="status" sx={{ position: "fixed", inset: 0, bgcolor: colors.lightBg, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Box component="span" sx={srOnlySx}>Loading guide…</Box>
        <Box aria-hidden="true" sx={{ position: "relative", display: "inline-flex" }}>
          <CircularProgress variant="determinate" value={100} size={48} thickness={4} sx={{ color: "rgba(0,0,84,0.15)" }} />
          <CircularProgress size={48} thickness={4} sx={{ color: colors.primary, position: "absolute", left: 0, "& .MuiCircularProgress-circle": { strokeLinecap: "round" } }} />
        </Box>
      </Box>
    );
  }

  // ── Not found ─────────────────────────────────────────────────────────

  if (notFound) {
    return (
      <Box component="main" sx={{ minHeight: "100vh", bgcolor: colors.lightBg, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Stack spacing={3} alignItems="center" sx={{ textAlign: "center", px: 3 }}>
          <Typography variant="h4" component="h1" fontWeight={700} color={colors.text}>Item not found</Typography>
          <Typography variant="body1" color={colors.lightText}>
            This link is no longer available or has been removed.
          </Typography>
          <Box
            component="button"
            onClick={() => router.push("/")}
            sx={{
              bgcolor: colors.primary, color: "#fff", fontWeight: 700,
              textTransform: "none", borderRadius: 2, px: 3, py: 1,
              border: "none", cursor: "pointer", fontSize: "1rem",
              "&:hover": { bgcolor: colors.darkBg },
            }}
          >
            Back to Homepage
          </Box>
        </Stack>
      </Box>
    );
  }

  // ── Error ─────────────────────────────────────────────────────────────

  if (error) {
    return (
      <Box component="main" sx={{ minHeight: "100vh", bgcolor: colors.lightBg, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Alert severity="error">{error}</Alert>
      </Box>
    );
  }

  if (!state?.hierarchyConfigured) {
    return (
      <Box component="main" sx={{ minHeight: "100vh", bgcolor: colors.lightBg, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Alert severity="info">This guide is not yet configured.</Alert>
      </Box>
    );
  }

  // ── Homepage (level 1 selection) ──────────────────────────────────────

  if (selectionStack.length === 0) {
    return (
      <Box
        sx={{
          minHeight: "100vh",
          bgcolor: colors.lightBg,
          pt: isPreviewMode ? { xs: "calc(4rem + 36px)", sm: "calc(5rem + 36px)", md: "calc(7rem + 36px)" } : { xs: 4, sm: 5, md: 7 },
          pb: 0,
          display: "flex",
          flexDirection: "column",
        }}
      >
        <SkipLink />
        {previewBanner}
        <Container maxWidth="md" component="main" id="main-content" ref={mainRef} tabIndex={-1} sx={mainFocusSx}>
          <Stack spacing={2} sx={{ mb: { xs: 5, sm: 6, md: 8 }, textAlign: "center" }}>
            <Typography
              variant="h1"
              sx={{
                fontSize: { xs: "2.25rem", sm: "2.75rem", md: "3.5rem" },
                fontWeight: 800,
                letterSpacing: "-0.02em",
                color: colors.text,
              }}
            >
              {state.homepageTitle || activeLevels[0]?.name || "Guide"}
            </Typography>
            <Typography
              variant="body1"
              sx={{ fontSize: { xs: "1rem", sm: "1.125rem" }, color: colors.lightText, lineHeight: 1.6 }}
            >
              {state.homepageDescription || `Select a ${(activeLevels[0]?.singularName ?? "item").toLowerCase()} to begin.`}
            </Typography>
          </Stack>

          {activeLevels[0]?.sectionSubtitle && (
            <Typography
              variant="body1"
              sx={{ fontSize: { xs: "0.95rem", sm: "1.05rem" }, color: colors.text, mb: { xs: 3, sm: 4 }, fontWeight: 500, textAlign: "center", letterSpacing: "0.01em" }}
            >
              {activeLevels[0].sectionSubtitle}
            </Typography>
          )}

          {visibleItems.length === 0 ? (
            <Alert severity="info">No items available yet.</Alert>
          ) : (
            <Grid container spacing={{ xs: 2, sm: 2.5, md: 3 }}>
              {visibleItems.map((item) => (
                <Grid item xs={12} sm={6} md={4} key={item.id}>
                  <ItemCard
                    item={item}
                    isLastLevel={isLastSelectionLevel}
                    isPublished={itemPublishedMap[item.id] ?? false}
                    isPreview={isPreviewMode}
                    onClick={() => handleSelect(item, currentLevel!.id)}
                  />
                </Grid>
              ))}
            </Grid>
          )}
        </Container>
        <Box sx={{ mt: "auto" }}>
          <Footer year={new Date().getFullYear()} isAdmin={false} />
        </Box>
      </Box>
    );
  }

  // ── Inner selection (level 2+) ────────────────────────────────────────

  if (!atSteps && !atOverview && currentLevel) {
    const level1Item = state.items[activeLevels[0]?.id ?? ""]?.find((i) => i.id === selectionStack[0]?.itemId);
    const level2Item = selectionStack.length > 1
      ? state.items[activeLevels[1]?.id ?? ""]?.find((i) => i.id === selectionStack[1]?.itemId)
      : null;

    return (
      <Box
        sx={{
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          bgcolor: colors.lightBg,
          pt: previewPt ?? { xs: 4, sm: 5, md: 7 },
          pb: 0,
        }}
      >
        <SkipLink />
        {previewBanner}
        <Container maxWidth="md">
          <Stack component="nav" aria-label="Guide navigation" direction="row" spacing={1.5} sx={{ mb: { xs: 4, sm: 5 }, alignItems: "center" }}>
            <NavIconButton onClick={handleBackStep} ariaLabel="Back">
              <ArrowBackIcon />
            </NavIconButton>
            <Stack spacing={0.25} sx={{ flex: 1, textAlign: "center" }}>
              <Typography variant="body2" sx={{ fontSize: { xs: "0.85rem", sm: "0.95rem" }, fontWeight: 500, color: colors.lightText }}>
                {level1Item?.name ?? ""}
              </Typography>
              {level2Item && (
                <Typography variant="caption" sx={{ fontSize: { xs: "0.75rem", sm: "0.8rem" }, fontWeight: 600, color: colors.primary, letterSpacing: "0.05em", textTransform: "uppercase" }}>
                  {level2Item.name}
                </Typography>
              )}
            </Stack>
            <NavIconButton onClick={() => handleBack(0)} ariaLabel="Home">
              <HomeIcon />
            </NavIconButton>
          </Stack>
          <Box component="main" id="main-content" ref={mainRef} tabIndex={-1} sx={mainFocusSx}>

            {!currentLevel.sectionTitle && (
              <Typography component="h1" sx={srOnlySx}>{currentLevel.name}</Typography>
            )}
            {(currentLevel.sectionTitle || currentLevel.sectionSubtitle) && (
              <Stack spacing={2} sx={{ mb: { xs: 4, sm: 5 }, textAlign: "center" }}>
                {currentLevel.sectionTitle && (
                  <Typography
                    variant="h2"
                    component="h1"
                    sx={{ fontSize: { xs: "1.75rem", sm: "2.25rem", md: "2.5rem" }, fontWeight: 800, letterSpacing: "-0.02em", color: colors.text }}
                  >
                    {currentLevel.sectionTitle}
                  </Typography>
                )}
                {currentLevel.sectionSubtitle && (
                  <Typography variant="body1" sx={{ fontSize: { xs: "0.95rem", sm: "1.05rem" }, color: colors.lightText, lineHeight: 1.5 }}>
                    {currentLevel.sectionSubtitle}
                  </Typography>
                )}
              </Stack>
            )}

            {visibleItems.length === 0 ? (
              <Alert severity="info">No items available yet.</Alert>
            ) : (
              <Grid container spacing={{ xs: 2, sm: 2.5, md: 3 }}>
                {visibleItems.map((item) => (
                  <Grid item xs={12} sm={6} md={4} key={item.id}>
                    <ItemCard
                      item={item}
                      isLastLevel={isLastSelectionLevel}
                      isPublished={itemPublishedMap[item.id] ?? false}
                      isPreview={isPreviewMode}
                      onClick={() => handleSelect(item, currentLevel.id)}
                    />
                  </Grid>
                ))}
              </Grid>
            )}
          </Box>
        </Container>
        <Box sx={{ mt: "auto" }}>
          <Footer year={new Date().getFullYear()} isAdmin={false} />
        </Box>
      </Box>
    );
  }

  // ── Steps view ────────────────────────────────────────────────────────

  if (atGuide) {
    const level1Item = state.items[activeLevels[0]?.id ?? ""]?.find((i) => i.id === selectionStack[0]?.itemId);
    const level2Item = selectionStack.length > 1
      ? state.items[activeLevels[1]?.id ?? ""]?.find((i) => i.id === selectionStack[1]?.itemId)
      : null;
    const lastItem = parentEntry
      ? (state.items[parentLevel?.id ?? ""] ?? []).find((i) => i.id === parentEntry.itemId)
      : null;

    if (visibleTabs.length === 0) {
      return (
        <Box sx={{ minHeight: "100vh", display: "flex", flexDirection: "column", bgcolor: colors.lightBg, py: { xs: 4, sm: 5, md: 7 }, pt: previewPt }}>
          <SkipLink />
          {previewBanner}
          <Container maxWidth="md">
            <Stack component="nav" aria-label="Guide navigation" direction="row" spacing={1.5} sx={{ mb: { xs: 4, sm: 5 }, alignItems: "center" }}>
              <NavIconButton onClick={handleBackStep} ariaLabel="Back">
                <ArrowBackIcon />
              </NavIconButton>
              <Stack spacing={0.25} sx={{ flex: 1, textAlign: "center" }}>
                <Typography variant="body2" sx={{ fontSize: { xs: "0.85rem", sm: "0.95rem" }, fontWeight: 500, color: colors.lightText }}>
                  {level1Item?.name ?? ""}
                </Typography>
                {level2Item && (
                  <Typography variant="caption" sx={{ fontSize: { xs: "0.75rem", sm: "0.8rem" }, fontWeight: 600, color: colors.primary, letterSpacing: "0.05em", textTransform: "uppercase" }}>
                    {level2Item.name}
                  </Typography>
                )}
              </Stack>
              <NavIconButton onClick={() => handleBack(0)} ariaLabel="Home">
                <HomeIcon />
              </NavIconButton>
            </Stack>
            <Box component="main" id="main-content" ref={mainRef} tabIndex={-1} sx={mainFocusSx}>
              <Stack alignItems="center" sx={{ mt: { xs: 6, sm: 8 }, textAlign: "center" }}>
                <Alert severity="info">Content unavailable, check with staff</Alert>
              </Stack>
            </Box>
          </Container>
          <Box sx={{ mt: "auto" }}>
            <Footer year={new Date().getFullYear()} isAdmin={false} />
          </Box>
        </Box>
      );
    }

    return (
      <Box sx={{ minHeight: "100vh", "@supports (min-height: 100dvh)": { minHeight: "100dvh" }, bgcolor: colors.lightBg, display: "flex", flexDirection: "column" }}>
        <SkipLink />
        {previewBanner}
        <Box sx={{ height: 3, bgcolor: colors.primary, mt: isPreviewMode ? "36px" : 0 }} />

        <Box sx={{ py: { xs: 4, sm: 5, md: 7 } }}>
          <Container maxWidth="md">
            <Stack component="nav" aria-label="Guide navigation" direction="row" spacing={1.5} sx={{ mb: { xs: 4, sm: 5 }, alignItems: "center" }}>
              <NavIconButton onClick={handleBackStep} ariaLabel="Back">
                <ArrowBackIcon />
              </NavIconButton>
              <Stack spacing={0.25} sx={{ flex: 1, textAlign: "center" }}>
                <Typography variant="body2" sx={{ fontSize: { xs: "0.85rem", sm: "0.95rem" }, fontWeight: 500, color: colors.lightText }}>
                  {level1Item?.name ?? ""}
                </Typography>
                {level2Item && (
                  <Typography variant="caption" sx={{ fontSize: { xs: "0.75rem", sm: "0.8rem" }, fontWeight: 600, color: colors.primary, letterSpacing: "0.05em", textTransform: "uppercase" }}>
                    {level2Item.name}
                  </Typography>
                )}
              </Stack>
              <NavIconButton onClick={() => handleBack(0)} ariaLabel="Home">
                <HomeIcon />
              </NavIconButton>
            </Stack>
            <Box component="main" id="main-content" ref={mainRef} tabIndex={-1} sx={mainFocusSx}>

              <Box
                ref={stripRef}
                sx={{
                  position: "sticky",
                  top: isPreviewMode ? "36px" : 0,
                  zIndex: 10,
                  bgcolor: colors.lightBg,
                  pb: { xs: 1, sm: 2 }, pt: { xs: 0.5, sm: 1 },
                  mb: { xs: 1.5, sm: 3 },
                  textAlign: "center",
                }}
              >
                <Typography
                  variant="h2"
                  component="h1"
                  sx={{ fontSize: { xs: "1.4rem", sm: "2.25rem", md: "2.5rem" }, lineHeight: { xs: 1.2, sm: 1.235 }, fontWeight: 800, letterSpacing: "-0.02em", color: colors.text, mb: { xs: 0.25, sm: 1 } }}
                >
                  {atOverview ? tabLabels.overview : (lastItem?.name ?? "")}
                </Typography>
                {activeTab !== "steps" && (
                  // Overview and Appendix have no step counter; keep its height so the strip does not change size between tabs
                  <Typography
                    variant="body1"
                    aria-hidden="true"
                    sx={{ visibility: "hidden", fontSize: { xs: "0.8rem", sm: "1rem" }, lineHeight: { xs: 1.3, sm: 1.5 }, fontWeight: 600, letterSpacing: "0.05em" }}
                  >
                    STEP 1 OF 1
                  </Typography>
                )}
                {activeTab === "steps" && (
                  <>
                    <Typography
                      variant="body1"
                      sx={{ fontSize: { xs: "0.8rem", sm: "1rem" }, lineHeight: { xs: 1.3, sm: 1.5 }, fontWeight: 600, color: colors.text, letterSpacing: "0.05em" }}
                    >
                      STEP {stepEntries.entries.length === 0 ? 0 : (stepEntries.entries[activeStepIndex]?.mainStepNumber ?? 1)} OF {stepEntries.totalMainSteps}
                    </Typography>
                    {/* Debounced screen-reader announcement of the visual counter above */}
                    <Box component="p" role="status" sx={srOnlySx}>
                      {stepEntries.entries.length > 0 ? `Step ${stepEntries.entries[announcedStepIndex]?.mainStepNumber ?? 1} of ${stepEntries.totalMainSteps}` : ""}
                    </Box>
                  </>
                )}
                {/* Tabs: Machine Overview, Steps and Appendix, each shown only when it has content. They share the sticky strip with the title so they stay in view while scrolling. */}
                {visibleTabs.length > 1 && (
                  <ToggleButtonGroup
                    exclusive
                    value={activeTab}
                    role="tablist"
                    aria-label="Sections of this guide"
                    onKeyDown={handleTabKeyDown}
                    sx={{
                      display: "flex", mt: { xs: 0.75, sm: 1.5 }, bgcolor: "white", width: "100%",
                      "& .MuiToggleButton-root": {
                        flex: 1, px: { xs: 0.5, sm: 3 }, py: { xs: 0.25, sm: 0.75 }, minHeight: { xs: 36, sm: 48 },
                        fontSize: { xs: "0.8rem", sm: "0.875rem" }, lineHeight: { xs: 1.2, sm: 1.75 },
                        textTransform: "none", fontWeight: 700, color: colors.text,
                      },
                      "& .Mui-selected": { color: `${colors.primary} !important` },
                    }}
                  >
                    {visibleTabs.map((tab) => (
                      <ToggleButton
                        key={tab}
                        value={tab}
                        id={`step-tab-${tab}`}
                        role="tab"
                        aria-selected={activeTab === tab}
                        aria-pressed={undefined}
                        aria-controls={`step-tabpanel-${tab}`}
                        tabIndex={activeTab === tab ? 0 : -1}
                        onClick={() => selectTab(tab)}
                      >
                        {tabLabels[tab]}
                      </ToggleButton>
                    ))}
                  </ToggleButtonGroup>
                )}
              </Box>

              {/* Quick Safety Reminders can be reopened from the overview (or from here when there is no overview) */}
              {sectionGroups.safety.length > 0 && !visibleTabs.includes("overview") && (
                <Box sx={{ display: "flex", justifyContent: "flex-start", mb: 2 }}>{safetyButton}</Box>
              )}

              {activeTab === "overview" && (
                <Box
                  role={visibleTabs.length > 1 ? "tabpanel" : undefined}
                  id="step-tabpanel-overview"
                  aria-labelledby={visibleTabs.length > 1 ? "step-tab-overview" : undefined}
                  sx={{ pb: { xs: 6, sm: 8 } }}
                >
                  {/* On the machine overview the safety button sits at the bottom left and "Continue" at the bottom right */}
                  {sectionGroups.safety.length > 0 && !atOverview && <Box sx={{ display: "flex", justifyContent: "flex-start", mb: 2 }}>{safetyButton}</Box>}
                  {renderAccordion(sectionGroups.overview, "overview")}
                  {atOverview && (
                    <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: sectionGroups.safety.length > 0 ? "space-between" : "flex-end", gap: 2, mt: { xs: 4, sm: 5 },
                      // Too narrow for both side by side: stack them and centre them
                      "@media (max-width:650px)": { flexDirection: "column", justifyContent: "center" } }}>
                      {sectionGroups.safety.length > 0 && safetyButton}
                      <Button
                        onClick={handleProceed}
                        variant="contained"
                        endIcon={<ArrowForwardIcon aria-hidden="true" />}
                        sx={{
                          minHeight: 48, px: 4, textTransform: "none", fontWeight: 700, fontSize: "1rem",
                          bgcolor: colors.primary, boxShadow: "none",
                          "&:hover": { bgcolor: colors.darkBg, boxShadow: "none" },
                          "&:focus-visible": { outline: `3px solid ${colors.primary}`, outlineOffset: 2 },
                        }}
                      >
                        Continue to {activeLevels[1]?.name.toLowerCase() ?? "workflows"}s
                      </Button>
                    </Box>
                  )}
                </Box>
              )}

              {activeTab === "appendix" && (
                <Box
                  role={visibleTabs.length > 1 ? "tabpanel" : undefined}
                  id="step-tabpanel-appendix"
                  aria-labelledby={visibleTabs.length > 1 ? "step-tab-appendix" : undefined}
                  sx={{ pb: { xs: 6, sm: 8 } }}
                >
                  {renderAccordion(sectionGroups.appendix, "appendix")}
                </Box>
              )}

              {activeTab === "steps" && (

              <Box
                role={visibleTabs.length > 1 ? "tabpanel" : undefined}
                id="step-tabpanel-steps"
                aria-labelledby={visibleTabs.length > 1 ? "step-tab-steps" : undefined}
                sx={{ pb: { xs: 6, sm: 8 } }}
              >
                {stepEntries.entries.map(({ step, label, isMain }, index) => {
                  return (
                    <Card
                      key={step.id}
                      ref={(el) => { stepRefs.current[index] = el; }}
                      id={stepAnchorId(label)}
                      tabIndex={-1}
                      data-step-index={index}
                      sx={{
                        borderRadius: "8px", border: "none", backgroundColor: colors.cardBg, boxShadow: colors.cardShadow, overflow: "hidden",
                        scrollMarginTop: `${anchorScrollMargin}px`, outline: "none",
                        // A sub-step sits close under its main step and is indented
                        mt: index === 0 ? 0 : isMain ? { xs: 3, sm: 4 } : 1,
                        ml: isMain ? 0 : { xs: 2, sm: 4 },
                      }}
                    >
                      <CardContent sx={{ p: isMain ? { xs: 2.5, sm: 3.5 } : { xs: 2, sm: 2.5 } }}>
                        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: { xs: 2, sm: 2.5 } }}>
                          <Box
                            sx={{
                              display: "inline-flex", alignItems: "center", justifyContent: "center",
                              minWidth: isMain ? 40 : 36, height: isMain ? 40 : 32, px: isMain ? 0 : 0.75,
                              bgcolor: colors.darkBg, color: colors.lightBg,
                              fontWeight: 700, borderRadius: 1, fontSize: isMain ? "1.1rem" : "0.95rem", flexShrink: 0,
                            }}
                          >
                            {label}
                          </Box>
                          {step.title && (
                            <Typography variant="h6" component={isMain ? "h2" : "h3"} sx={{ fontSize: { xs: "1rem", sm: "1.1rem" }, fontWeight: isMain ? 600 : 500, color: colors.primary }}>
                              {step.title}
                            </Typography>
                          )}
                        </Stack>

                        {renderStepBody(step)}
                      </CardContent>
                    </Card>
                  );
                })}
              </Box>
              )}
            </Box>
          </Container>
        </Box>

        {/* The footer is pushed to the bottom of the window on every tab, so it neither floats under short content nor jumps when an accordion closes */}
        <Box sx={{ mt: "auto" }}>
          <Footer year={new Date().getFullYear()} isAdmin={false} />
        </Box>

        {/* Quick Safety Reminders: opens once per browser session, and from the "!" button */}
        <Dialog
          open={safetyOpen}
          // Escape and clicking outside only work once the visitor is allowed to close it
          onClose={() => { if (safetyCanClose) setSafetyOpen(false); }}
          maxWidth="sm"
          fullWidth
          scroll="paper"
          aria-labelledby="safety-dialog-title"
        >
          <DialogTitle id="safety-dialog-title" sx={{ display: "flex", alignItems: "center", gap: 1, color: "#B3261E", fontWeight: 800 }}>
            <ErrorOutlineIcon aria-hidden="true" />
            {tabLabels.safety}
          </DialogTitle>
          <DialogContent
            dividers
            ref={setSafetyScroller}
            // A scrollable area must be reachable by keyboard, so it is focusable and named
            tabIndex={0}
            role="region"
            aria-label={safetyCanClose ? tabLabels.safety : `${tabLabels.safety}. Scroll to the end to unlock the confirm button.`}
            onScroll={(e) => {
              const el = e.currentTarget;
              if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) setSafetyReached(true);
            }}
            sx={{ "&:focus-visible": { outline: `3px solid ${colors.primary}`, outlineOffset: -3 } }}
          >
            {sectionGroups.safety.map((group, index) => (
              <Box key={group.main.id}>
                {index > 0 && <Divider sx={{ my: 3 }} />}
                {group.main.title && (
                  <Typography component="h3" sx={{ fontSize: "1.1rem", fontWeight: 700, color: colors.primary, mb: 1 }}>
                    {group.main.title}
                  </Typography>
                )}
                {renderStepBody(group.main)}
                {group.subSteps.map((sub) => (
                  <Box key={sub.id} sx={{ mt: 2, pl: 2, borderLeft: `3px solid ${colors.lightBorder}` }}>
                    {sub.title && (
                      <Typography component="h4" sx={{ fontSize: "1rem", fontWeight: 700, color: colors.primary, mb: 1 }}>
                        {sub.title}
                      </Typography>
                    )}
                    {renderStepBody(sub)}
                  </Box>
                ))}
              </Box>
            ))}
          </DialogContent>
          <DialogActions sx={{ p: 2 }}>
            <Button
              onClick={() => setSafetyOpen(false)}
              disabled={!safetyCanClose}
              variant="contained"
              fullWidth
              sx={{ minHeight: 44, textTransform: "none", fontWeight: 700, bgcolor: colors.primary, "&:hover": { bgcolor: colors.darkBg } }}
            >
              I have read and understood the {tabLabels.safety}.
            </Button>
          </DialogActions>
        </Dialog>

        {/* Image zoom modal */}
        <Modal
          open={!!enlargedGallery}
          onClose={() => { setEnlargedGallery(null); setImgZoom(1); }}
          sx={{ display: "flex", alignItems: "center", justifyContent: "center", bgcolor: "rgba(0,0,0,0.85)" }}
        >
          <Box
            role="dialog"
            aria-modal="true"
            aria-label={enlargedGallery ? `Enlarged image${enlargedGallery.items.length > 1 ? ` ${enlargedGallery.index + 1} of ${enlargedGallery.items.length}` : ""}${enlargedGallery.items[enlargedGallery.index]?.alt ? `: ${enlargedGallery.items[enlargedGallery.index].alt}` : ""}` : "Enlarged image"}
            sx={{ position: "relative", outline: "none", display: "flex", flexDirection: "column", alignItems: "center", gap: 1 }}
          >
            <IconButton
              onClick={() => { setEnlargedGallery(null); setImgZoom(1); }}
              aria-label="Close image viewer"
              sx={{
                position: "absolute", top: 8, right: 8, zIndex: 1,
                color: "white", width: 44, height: 44,
                bgcolor: "rgba(0,0,0,0.6)",
                "&:hover": { bgcolor: "rgba(0,0,0,0.8)" },
              }}
            >
              <CloseIcon />
            </IconButton>
            <Box
              // A scrollable region must be keyboard operable: focusable with a
              // name while zoomed, so the arrow keys pan the image
              tabIndex={imgZoom > 1 ? 0 : undefined}
              role={imgZoom > 1 ? "group" : undefined}
              aria-label={imgZoom > 1 ? "Zoomed image. Use the arrow keys to pan." : undefined}
              sx={{
                overflow: "auto", maxWidth: "90vw", maxHeight: "80vh", borderRadius: "8px", bgcolor: "#111", lineHeight: 0,
                "&:focus-visible": { outline: "3px solid #fff", outlineOffset: 2 },
              }}
            >
              {enlargedGallery && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={enlargedGallery.items[enlargedGallery.index].url}
                  alt={enlargedGallery.items[enlargedGallery.index].alt}
                  style={{ display: "block", width: `${imgZoom * 100}%`, height: "auto", cursor: imgZoom > 1 ? "zoom-out" : "zoom-in" }}
                  onClick={() => setImgZoom((z) => (z > 1 ? 1 : 1.5))}
                />
              )}
            </Box>
            <Stack direction="row" alignItems="center" spacing={1} sx={{ bgcolor: "rgba(0,0,0,0.6)", borderRadius: 2, px: 1.5, py: 0.5 }}>
              {enlargedGallery && enlargedGallery.items.length > 1 && (
                <>
                  <IconButton
                    onClick={() => { setEnlargedGallery((g) => (g ? { ...g, index: g.index - 1 } : g)); setImgZoom(1); }}
                    disabled={enlargedGallery.index === 0}
                    aria-label="Previous image"
                    sx={{ color: "white", width: 44, height: 44, "&.Mui-disabled": { color: "rgba(255,255,255,0.4)" } }}
                  >
                    <ChevronLeftIcon fontSize="small" />
                  </IconButton>
                  <Typography variant="caption" sx={{ color: "white", minWidth: 44, textAlign: "center" }}>
                    {enlargedGallery.index + 1} / {enlargedGallery.items.length}
                  </Typography>
                  <IconButton
                    onClick={() => { setEnlargedGallery((g) => (g ? { ...g, index: g.index + 1 } : g)); setImgZoom(1); }}
                    disabled={enlargedGallery.index === enlargedGallery.items.length - 1}
                    aria-label="Next image"
                    sx={{ color: "white", width: 44, height: 44, "&.Mui-disabled": { color: "rgba(255,255,255,0.4)" } }}
                  >
                    <ChevronRightIcon fontSize="small" />
                  </IconButton>
                  <Box aria-hidden="true" sx={{ width: "1px", height: 24, bgcolor: "rgba(255,255,255,0.3)", mx: 0.5 }} />
                </>
              )}
              <IconButton
                onClick={() => setImgZoom((z) => Math.max(1, z - 0.5))}
                disabled={imgZoom <= 1}
                aria-label="Zoom out"
                sx={{ color: "white", width: 44, height: 44, "&.Mui-disabled": { color: "rgba(255,255,255,0.4)" } }}
              >
                <RemoveIcon fontSize="small" />
              </IconButton>
              <Typography variant="caption" sx={{ color: "white", minWidth: 36, textAlign: "center" }}>
                {Math.round(imgZoom * 100)}%
              </Typography>
              <IconButton
                onClick={() => setImgZoom((z) => Math.min(1.5, z + 0.5))}
                disabled={imgZoom >= 1.5}
                aria-label="Zoom in"
                sx={{ color: "white", width: 44, height: 44, "&.Mui-disabled": { color: "rgba(255,255,255,0.4)" } }}
              >
                <AddIcon fontSize="small" />
              </IconButton>
            </Stack>
          </Box>
        </Modal>

        {/* Floating shortcuts sit in a landmark so no content is outside one */}
        <Box component="nav" aria-label="Page shortcuts">
        {hasAnchorTab && anyAccordionOpen && anchorView.visible.length > 1 && (
          <Stack spacing={1} sx={{ position: "fixed", bottom: 128, right: 24, zIndex: 20, "@media print": { display: "none" } }}>
            {([
              { label: activeTab === "steps" ? "Previous step" : "Previous section", target: previousAnchor, Icon: KeyboardArrowUpIcon },
              { label: activeTab === "steps" ? "Next step" : "Next section", target: nextAnchor, Icon: KeyboardArrowDownIcon },
            ] as const).map(({ label, target, Icon }) => (
              <Fab
                key={label}
                component="a"
                href={target ? `#${target}` : undefined}
                size="small"
                aria-label={label}
                aria-disabled={!target}
                tabIndex={target ? 0 : -1}
                onClick={(e: React.MouseEvent) => { e.preventDefault(); if (target) goToAnchor(target, false); }}
                sx={{
                  bgcolor: target ? colors.primary : colors.lightBorder,
                  color: target ? "#ffffff" : colors.lightText,
                  pointerEvents: target ? "auto" : "none",
                  "&:hover": { bgcolor: target ? colors.darkBg : colors.lightBorder },
                  boxShadow: "0 4px 12px rgba(0,0,0,0.2)",
                }}
              >
                <Icon />
              </Fab>
            ))}
          </Stack>
        )}

        {showBackToTop && (
          // White pill with the words on the left and the "to the top" arrow (an arrow under a line) on the right.
          // That arrow is deliberately unlike the chevrons on the Previous/Next buttons above it.
          // On phones it is just the round arrow, which takes less room and is harder to hit by mistake.
          <Button
            onClick={scrollToTop}
            variant="contained"
            aria-label="Back to top"
            endIcon={<VerticalAlignTopIcon aria-hidden="true" />}
            sx={{
              position: "fixed", bottom: 72, right: 24, zIndex: 20,
              minHeight: 44, minWidth: 44, width: { xs: 44, sm: "auto" },
              pl: { xs: 0, sm: 2.25 }, pr: { xs: 0, sm: 1.75 },
              borderRadius: { xs: "50%", sm: "22px" }, textTransform: "none", fontWeight: 700, fontSize: "0.95rem", whiteSpace: "nowrap",
              "& .MuiButton-endIcon": { ml: { xs: 0, sm: 1 }, mr: { xs: 0, sm: -0.5 } },
              bgcolor: "#FFFFFF", color: colors.primary, border: "1px solid rgba(0,0,84,0.18)",
              boxShadow: "0 4px 12px rgba(0,0,0,0.2)",
              "&:hover": { bgcolor: "#EEF0F8", boxShadow: "0 4px 12px rgba(0,0,0,0.25)" },
              "&:focus-visible": { outline: `3px solid ${colors.primary}`, outlineOffset: 2 },
              "@media print": { display: "none" },
            }}
          >
            <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>Back to top</Box>
          </Button>
        )}
        </Box>
      </Box>
    );
  }

  return null;
}
