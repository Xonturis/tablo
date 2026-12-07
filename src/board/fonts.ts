// Fonts imported by users. They are stored in the project (so collaborators receive them with
// the boards) and registered with the browser and with Excalidraw.
//
// Excalidraw identifies a text's font by a number (element.fontFamily) and turns it into a CSS
// font name through its FONT_FAMILY table. Each imported font gets a large random number and a
// unique CSS name ("TabloFont123456"), added to that table: Excalidraw then draws, measures and
// wraps text with it like any built-in font. Excalidraw has no official API for this, so this
// relies on how version 0.18 looks fonts up (see the README).
import { useEffect, useState } from "react";
import { FONT_FAMILY } from "@excalidraw/excalidraw";
import type { ProjectDoc } from "../store/project";

export type FontFormat = "truetype" | "opentype" | "woff" | "woff2";

/** As stored in the project document (plain JSON, shared with collaborators). */
export type FontRecord = {
  id: number;
  name: string;
  format: FontFormat;
  /** the font file, base64 */
  data: string;
  size: number;
  addedAt: number;
  addedBy?: string;
};

export const MAX_FONT_BYTES = 5 * 1024 * 1024;
export const FIRST_CUSTOM_ID = 1000;
export const isCustomFont = (id: number) => id >= FIRST_CUSTOM_ID;
export const fontFamilyName = (id: number) => `TabloFont${id}`;
/** CSS font stack exactly as Excalidraw builds it for a font without special fallbacks. */
export const fontStack = (id: number) => `${fontFamilyName(id)}, Segoe UI Emoji`;

// ---- registry (this page) ------------------------------------------------------------------

type Loaded = { record: FontRecord; bytes: Uint8Array; ready: Promise<boolean> };
const registry = new Map<number, Loaded>();

const table = FONT_FAMILY as unknown as Record<string, number>;

function fromBase64(b64: string) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export function toBase64(bytes: Uint8Array) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Make a font usable on this page (once). Resolves to false if the browser can't read it. */
export function registerFont(record: FontRecord): Promise<boolean> {
  const known = registry.get(record.id);
  if (known) return known.ready;
  const name = fontFamilyName(record.id);
  table[name] = record.id; // Excalidraw now resolves this font number to our CSS name
  let bytes: Uint8Array;
  try {
    bytes = fromBase64(record.data);
  } catch {
    const ready = Promise.resolve(false);
    registry.set(record.id, { record, bytes: new Uint8Array(), ready });
    return ready;
  }
  const face = new FontFace(name, bytes.slice().buffer, { display: "block" });
  // Added before loading so the page's "fonts loaded" event fires: Excalidraw then redraws and
  // re-measures its text (it clears its caches on that event).
  document.fonts.add(face);
  const ready = face.load().then(
    () => true,
    () => {
      document.fonts.delete(face);
      return false;
    },
  );
  registry.set(record.id, { record, bytes, ready });
  return ready;
}

/** A registered font's file and details (for PDF export). */
export const loadedFont = (id: number) => registry.get(id);

/** Font number from the CSS name Excalidraw writes in SVG ("TabloFont123, Segoe UI Emoji"). */
export function customIdFromFamily(family: string): number | null {
  const m = /^\s*["']?TabloFont(\d+)/.exec(family);
  return m ? Number(m[1]) : null;
}

// ---- reading font files ------------------------------------------------------------------

export function detectFormat(bytes: Uint8Array): FontFormat | null {
  if (bytes.length < 12) return null;
  const tag = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (tag === "wOFF") return "woff";
  if (tag === "wOF2") return "woff2";
  if (tag === "OTTO") return "opentype"; // PostScript (CFF) outlines
  if (tag === "true" || (bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0)) return "truetype";
  return null;
}

type Tables = Map<string, { offset: number; length: number }>;
function sfntTables(bytes: Uint8Array): Tables | null {
  const fmt = detectFormat(bytes);
  if (fmt !== "truetype" && fmt !== "opentype") return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = v.getUint16(4);
  const tables: Tables = new Map();
  for (let i = 0; i < n; i++) {
    const p = 12 + i * 16;
    if (p + 16 > bytes.length) break;
    const tag = String.fromCharCode(bytes[p], bytes[p + 1], bytes[p + 2], bytes[p + 3]);
    tables.set(tag, { offset: v.getUint32(p + 8), length: v.getUint32(p + 12) });
  }
  return tables;
}

/** The font's own name ("Caladea Regular"), from its name table, when it can be read. */
export function readFontName(bytes: Uint8Array): string | null {
  try {
    const t = sfntTables(bytes)?.get("name");
    if (!t) return null;
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = v.getUint16(t.offset + 2);
    const strings = t.offset + v.getUint16(t.offset + 4);
    const found: Record<number, string> = {};
    for (let i = 0; i < count; i++) {
      const r = t.offset + 6 + i * 12;
      const platform = v.getUint16(r), encoding = v.getUint16(r + 2), nameId = v.getUint16(r + 6);
      const len = v.getUint16(r + 8), off = strings + v.getUint16(r + 10);
      if (![1, 2, 4, 16].includes(nameId) || found[nameId]) continue;
      let s = "";
      if (platform === 3 || platform === 0) for (let k = 0; k + 1 < len; k += 2) s += String.fromCharCode(v.getUint16(off + k));
      else if (platform === 1 && encoding === 0) for (let k = 0; k < len; k++) s += String.fromCharCode(bytes[off + k]);
      if (s.trim()) found[nameId] = s.trim();
    }
    const family = found[16] ?? found[1];
    const style = found[2];
    return found[4] ?? (family ? (style && style !== "Regular" ? `${family} ${style}` : family) : null);
  } catch {
    return null;
  }
}

/** Characters the font has, as sorted [start, end, start, end...] ranges (TrueType/OpenType only). */
export function readCoverage(bytes: Uint8Array): Uint32Array | null {
  try {
    const t = sfntTables(bytes)?.get("cmap");
    if (!t) return null;
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const n = v.getUint16(t.offset + 2);
    let best = -1, bestFormat = 0;
    for (let i = 0; i < n; i++) {
      const r = t.offset + 4 + i * 8;
      const platform = v.getUint16(r), encoding = v.getUint16(r + 2);
      const sub = t.offset + v.getUint32(r + 4);
      const format = v.getUint16(sub);
      const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
      if (!unicode) continue;
      if ((format === 12 && bestFormat !== 12) || (format === 4 && bestFormat === 0)) {
        best = sub;
        bestFormat = format;
      }
    }
    if (best < 0) return null;
    const ranges: number[] = [];
    const push = (a: number, b: number) => {
      if (ranges.length && a <= ranges[ranges.length - 1] + 1) ranges[ranges.length - 1] = Math.max(ranges[ranges.length - 1], b);
      else ranges.push(a, b);
    };
    const pairs: [number, number][] = [];
    if (bestFormat === 12) {
      const groups = v.getUint32(best + 12);
      for (let i = 0; i < groups; i++) {
        const g = best + 16 + i * 12;
        if (v.getUint32(g + 8) !== 0 || v.getUint32(g) !== v.getUint32(g + 4)) pairs.push([v.getUint32(g), v.getUint32(g + 4)]);
      }
    } else {
      const segX2 = v.getUint16(best + 6);
      const ends = best + 14, starts = ends + segX2 + 2, deltas = starts + segX2, offsets = deltas + segX2;
      for (let s = 0; s < segX2 / 2; s++) {
        const end = v.getUint16(ends + s * 2), start = v.getUint16(starts + s * 2);
        if (start === 0xffff) continue;
        const ro = v.getUint16(offsets + s * 2);
        if (ro === 0) {
          pairs.push([start, end]); // every code in the segment maps (delta) to some glyph
          continue;
        }
        for (let c = start; c <= end; c++) {
          const glyph = v.getUint16(offsets + s * 2 + ro + (c - start) * 2);
          if (glyph) pairs.push([c, c]);
        }
      }
    }
    pairs.sort((a, b) => a[0] - b[0]);
    for (const [a, b] of pairs) push(a, b);
    return Uint32Array.from(ranges);
  } catch {
    return null;
  }
}

/** Read a font file chosen by the user into a record ready to store in the project. */
export async function fontRecordFromFile(file: File, addedBy?: string): Promise<FontRecord> {
  if (file.size > MAX_FONT_BYTES) throw new Error(`${file.name} is too large (${Math.round(file.size / 1024 / 1024)} MB, the limit is 5 MB).`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const format = detectFormat(bytes);
  if (!format) throw new Error(`${file.name} is not a font file (.ttf, .otf, .woff or .woff2).`);
  // Check that the browser can use it before sharing it with everyone
  const probe = new FontFace(`TabloProbe${Date.now()}`, bytes.slice().buffer);
  try {
    await probe.load();
  } catch {
    throw new Error(`${file.name} could not be read as a font.`);
  }
  const fallbackName = file.name.replace(/\.(ttf|otf|woff2?)$/i, "").replace(/[-_]+/g, " ").trim() || "Font";
  return {
    // large random number: two people importing at the same time won't pick the same one
    id: FIRST_CUSTOM_ID + 1 + Math.floor(Math.random() * 2_000_000_000),
    name: readFontName(bytes) ?? fallbackName,
    format,
    data: toBase64(bytes),
    size: bytes.length,
    addedAt: Date.now(),
    ...(addedBy ? { addedBy } : {}),
  };
}

// ---- project fonts ----------------------------------------------------------------------

export type FontEntry = { id: number; name: string; format: FontFormat; size: number; addedBy?: string };

export function listProjectFonts(project: ProjectDoc): FontEntry[] {
  const out: FontEntry[] = [];
  project.fonts.forEach((f) => out.push({ id: f.id, name: f.name, format: f.format, size: f.size, addedBy: f.addedBy }));
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Register the project's fonts now, then any a collaborator adds later. Returns an unsubscribe. */
export function watchProjectFonts(project: ProjectDoc, onReady?: () => void): () => void {
  const all = () => Promise.all(Array.from(project.fonts.values()).map(registerFont));
  void all().then(() => onReady?.());
  const observer = () => void all().then(() => onReady?.());
  project.fonts.observe(observer);
  return () => project.fonts.unobserve(observer);
}

/** Wait (a little) for the project's fonts, so boards open with the right text widths. */
export async function projectFontsReady(project: ProjectDoc, timeoutMs = 4000) {
  await Promise.race([
    Promise.all(Array.from(project.fonts.values()).map(registerFont)),
    new Promise((r) => setTimeout(r, timeoutMs)),
  ]);
}

/** The project's imported fonts, kept up to date. */
export function useProjectFonts(project: ProjectDoc | null): FontEntry[] {
  const [fonts, setFonts] = useState<FontEntry[]>(() => (project ? listProjectFonts(project) : []));
  useEffect(() => {
    if (!project) return setFonts([]);
    const update = () => setFonts(listProjectFonts(project));
    update();
    project.fonts.observe(update);
    return () => project.fonts.unobserve(update);
  }, [project]);
  return fonts;
}
