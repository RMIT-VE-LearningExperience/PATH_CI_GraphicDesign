"use client";

// Only one video plays at a time. Installed once per page (the public app and the admin app both call it), it
// watches every video on the page, including ones added later when a section is opened:
//   - a video file (<video>): pausing is direct.
//   - YouTube and Vimeo: the page listens to the player's own "playing" message and sends "pause" to the others.
//   - Canvas Studio (and anything else): its player cannot be listened to or paused from here. Clicking into it is
//     treated as starting it, and a Canvas Studio video that was started earlier is stopped by reloading it,
//     which puts it back at its start.

import { useEffect } from "react";

const YOUTUBE_ORIGINS = ["https://www.youtube.com", "https://www.youtube-nocookie.com"];
const VIMEO_ORIGIN = "https://player.vimeo.com";

type Kind = "youtube" | "vimeo" | "other";

function kindOf(frame: HTMLIFrameElement): Kind {
  const src = frame.getAttribute("src") ?? "";
  if (/^https:\/\/www\.youtube(-nocookie)?\.com\//.test(src)) return "youtube";
  if (src.startsWith(VIMEO_ORIGIN + "/")) return "vimeo";
  return "other";
}

function post(frame: HTMLIFrameElement, origin: string, message: object) {
  try {
    frame.contentWindow?.postMessage(JSON.stringify(message), origin);
  } catch {
    // The frame is gone or not ready; nothing to pause
  }
}

// Ask a player to start sending its play/pause events to this page
function subscribe(frame: HTMLIFrameElement) {
  const kind = kindOf(frame);
  if (kind === "youtube") {
    const origin = new URL(frame.src).origin;
    post(frame, origin, { event: "listening", id: 1, channel: "widget" });
    post(frame, origin, { event: "command", func: "addEventListener", args: ["onStateChange"] });
  } else if (kind === "vimeo") {
    post(frame, VIMEO_ORIGIN, { method: "addEventListener", value: "play" });
  }
}

function pauseFrame(frame: HTMLIFrameElement, startedOther: Set<HTMLIFrameElement>) {
  const kind = kindOf(frame);
  if (kind === "youtube") {
    post(frame, new URL(frame.src).origin, { event: "command", func: "pauseVideo", args: [] });
  } else if (kind === "vimeo") {
    post(frame, VIMEO_ORIGIN, { method: "pause" });
  } else if (startedOther.has(frame)) {
    // Cannot be paused from here: reload it so it stops
    startedOther.delete(frame);
    const src = frame.src;
    frame.src = "about:blank";
    frame.src = src;
  }
}

// Called when something starts playing: pause everything else on the page
function pauseOthers(current: Element, startedOther: Set<HTMLIFrameElement>) {
  document.querySelectorAll("video").forEach((v) => {
    if (v !== current && !v.paused) v.pause();
  });
  document.querySelectorAll("iframe").forEach((f) => {
    if (f !== current) pauseFrame(f, startedOther);
  });
}

function isPlayingMessage(origin: string, raw: unknown): boolean {
  let data: unknown = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch {
      return false;
    }
  }
  if (!data || typeof data !== "object") return false;
  const d = data as { event?: string; info?: unknown };
  if (YOUTUBE_ORIGINS.includes(origin)) {
    // playerState 1 means playing
    if (d.event === "onStateChange") return d.info === 1;
    if (d.event === "infoDelivery" && d.info && typeof d.info === "object") {
      return (d.info as { playerState?: number }).playerState === 1;
    }
    return false;
  }
  if (origin === VIMEO_ORIGIN) return d.event === "play";
  return false;
}

export function useSingleVideoPlayback() {
  useEffect(() => {
    const startedOther = new Set<HTMLIFrameElement>();
    const watched = new WeakSet<HTMLIFrameElement>();

    // Video files: "play" does not bubble, so listen while it travels down
    const onPlay = (e: Event) => {
      if (e.target instanceof HTMLVideoElement) pauseOthers(e.target, startedOther);
    };
    document.addEventListener("play", onPlay, true);

    // YouTube and Vimeo report when they start playing
    const onMessage = (e: MessageEvent) => {
      if (!isPlayingMessage(e.origin, e.data)) return;
      const frame = Array.from(document.querySelectorAll("iframe")).find((f) => f.contentWindow === e.source);
      if (frame) pauseOthers(frame, startedOther);
    };
    window.addEventListener("message", onMessage);

    // Clicking into any other video player moves focus into its frame
    const onBlur = () => {
      // Wait for focus to settle on the frame that was clicked
      window.setTimeout(() => {
        const active = document.activeElement;
        if (active instanceof HTMLIFrameElement && kindOf(active) === "other") {
          pauseOthers(active, startedOther);
          startedOther.add(active);
        }
      }, 0);
    };
    window.addEventListener("blur", onBlur);

    // Players are added as sections open: subscribe each one when it loads
    const watch = (frame: HTMLIFrameElement) => {
      if (watched.has(frame)) return;
      watched.add(frame);
      frame.addEventListener("load", () => subscribe(frame));
      subscribe(frame);
    };
    const scan = () => document.querySelectorAll("iframe").forEach(watch);
    scan();
    const observer = new MutationObserver(scan);
    observer.observe(document.body, { childList: true, subtree: true });

    return () => {
      document.removeEventListener("play", onPlay, true);
      window.removeEventListener("message", onMessage);
      window.removeEventListener("blur", onBlur);
      observer.disconnect();
    };
  }, []);
}
