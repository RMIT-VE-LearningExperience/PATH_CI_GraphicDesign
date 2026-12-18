// Which video links a step accepts, shared by the admin editor, the admin preview and the public page so they
// always agree. Client-safe: no server imports.
//
// Accepted:
//   YouTube        youtube.com/watch?v=<id> or youtu.be/<id>
//   Vimeo          vimeo.com/<number>
//   Canvas Studio  an embed link: https://<school>.instructuremedia.com/embed/...
//   A video file   a direct link ending in .mp4, .webm or .ogg

const DIRECT_FILE = /\.(mp4|webm|ogg)(\?.*)?$/i;

export const VIDEO_LINK_HELP = "YouTube, Vimeo, a Canvas Studio embed link, or a direct .mp4, .webm or .ogg link";

export const VIDEO_LINK_UNSUPPORTED =
  "This link type is not supported. Use a YouTube or Vimeo link, a Canvas Studio embed link, or a direct .mp4, .webm or .ogg link.";

export function isDirectVideoFile(url: string): boolean {
  return DIRECT_FILE.test(url.trim());
}

// Canvas Studio's Embed option hands out an <iframe ...> snippet. If that is what was pasted, use the link
// inside its src, so people can paste either the snippet or the bare link.
export function extractVideoUrl(input: string): string {
  const text = input.trim();
  const iframe = text.match(/<iframe\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  const src = iframe ? (iframe[1] ?? iframe[2] ?? "") : "";
  // The snippet's src may have HTML-escaped ampersands
  return src ? src.replace(/&amp;/gi, "&").trim() : text;
}

// Only real Canvas Studio hosts are accepted. Matching the text anywhere in the link would let a link to any
// other site through (for example https://example.com/?instructuremedia.com/embed/), and the page would then
// load that site inside an iframe.
function isCanvasStudioEmbed(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  return (
    parsed.protocol === "https:" &&
    (host === "instructuremedia.com" || host.endsWith(".instructuremedia.com")) &&
    parsed.pathname.startsWith("/embed/")
  );
}

// The address to play, or null when the link is not one we can show.
export function getVideoEmbedUrl(input: string): string | null {
  const url = extractVideoUrl(input);
  if (!url) return null;
  const youtube = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  // enablejsapi lets the page pause this player when another video starts (lib/single-video.ts)
  if (youtube) return `https://www.youtube.com/embed/${youtube[1]}?enablejsapi=1`;
  const vimeo = url.match(/vimeo\.com\/(\d+)/);
  if (vimeo) return `https://player.vimeo.com/video/${vimeo[1]}`;
  if (isDirectVideoFile(url)) return url;
  if (isCanvasStudioEmbed(url)) return url;
  return null;
}
