import { loadFromBlob } from "@excalidraw/excalidraw";
import type { ProjectDoc } from "../store/project";
import { type FontRecord, registerFont } from "./fonts";
import { boardToExcalidrawFile } from "./BoardCanvas";

type Json = Record<string, unknown>;

export type ProjectFile = {
  type: "tablo-project";
  version: 1;
  name: string;
  exportedAt: string;
  boards: { name: string; scene: ReturnType<typeof boardToExcalidrawFile> }[];
  /** fonts imported into the project */
  fonts?: FontRecord[];
};

const isFontRecord = (f: unknown): f is FontRecord =>
  !!f && typeof f === "object" && typeof (f as FontRecord).id === "number" && typeof (f as FontRecord).data === "string" && typeof (f as FontRecord).name === "string";

/** Add fonts that came with an imported file, unless the project already has them. */
async function addFonts(project: ProjectDoc, fonts: unknown) {
  if (!Array.isArray(fonts)) return;
  for (const f of fonts) {
    if (!isFontRecord(f) || project.fonts.has(String(f.id))) continue;
    await registerFont(f);
    project.addFont(f);
  }
}

const baseName = (fileName: string) => fileName.replace(/\.(excalidraw|json)$/i, "") || "Imported board";

/** Read one .excalidraw file into { name, elements, files } (normalised by Excalidraw). */
export async function readExcalidrawFile(file: File) {
  const scene = await loadFromBlob(file, null, null);
  return {
    name: baseName(file.name),
    elements: scene.elements.filter((e) => !e.isDeleted) as unknown as Json[],
    files: (scene.files || {}) as unknown as Record<string, Json>,
  };
}

/** Add each .excalidraw file as a new board. Returns the ids of the created boards. */
export async function importBoards(project: ProjectDoc, files: FileList | File[]): Promise<{ ids: string[]; errors: string[] }> {
  const ids: string[] = [];
  const errors: string[] = [];
  for (const f of Array.from(files)) {
    try {
      const b = await readExcalidrawFile(f);
      try {
        await addFonts(project, JSON.parse(await f.text()).tabloFonts);
      } catch {
        /* not JSON with fonts: fine */
      }
      ids.push(project.createBoard(b.name, b.elements, b.files));
    } catch (e) {
      errors.push(`${f.name}: ${(e as Error).message || "not an Excalidraw file"}`);
    }
  }
  return { ids, errors };
}

export function exportProject(project: ProjectDoc, name: string): ProjectFile {
  return {
    type: "tablo-project",
    version: 1,
    name,
    exportedAt: new Date().toISOString(),
    boards: project.listBoards().map((b) => ({ name: b.name, scene: boardToExcalidrawFile(project, b.id) })),
    fonts: Array.from(project.fonts.values()),
  };
}

export async function readProjectFile(file: File): Promise<ProjectFile | null> {
  try {
    const data = JSON.parse(await file.text());
    return data?.type === "tablo-project" && Array.isArray(data.boards) ? (data as ProjectFile) : null;
  } catch {
    return null;
  }
}

export async function importProjectFile(project: ProjectDoc, data: ProjectFile) {
  await addFonts(project, data.fonts);
  for (const b of data.boards) {
    project.createBoard(
      b.name,
      (b.scene.elements || []) as Json[],
      (b.scene.files || {}) as Record<string, Json>,
    );
  }
}

export function download(fileName: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const safeFileName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, "_").trim() || "untitled";
