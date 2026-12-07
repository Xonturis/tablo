import { useRef, useState } from "react";
import type { ProjectDoc } from "../store/project";
import { fontFamilyName, fontRecordFromFile, registerFont, useProjectFonts } from "../board/fonts";

const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const FORMAT_LABEL = { truetype: "TrueType", opentype: "OpenType (CFF)", woff: "WOFF", woff2: "WOFF2" } as const;

/** Fonts imported into the project: add, preview, remove. */
export function FontsDialog({ project, userName, onClose }: { project: ProjectDoc; userName: string; onClose: () => void }) {
  const fonts = useProjectFonts(project);
  const input = useRef<HTMLInputElement>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<number | null>(null);

  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    const errs: string[] = [];
    for (const f of Array.from(files)) {
      try {
        const rec = await fontRecordFromFile(f, userName || undefined);
        await registerFont(rec);
        project.addFont(rec);
      } catch (e) {
        errs.push((e as Error).message);
      }
    }
    setErrors(errs);
    setBusy(false);
    if (input.current) input.current.value = "";
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal fonts-dialog" role="dialog" aria-modal="true" aria-labelledby="fonts-title" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <h2 id="fonts-title">Fonts</h2>
        <p className="muted small">
          Fonts you add are part of this project: everyone you share it with receives them and sees your boards as you do.
          Pick them in <b>Tablo tools → Font</b>. Only add fonts whose licence allows sharing them (Google Fonts and other
          SIL Open Font License fonts do). For selectable text in PDF exports, prefer <b>.ttf</b> files; other formats are
          exported as images.
        </p>
        <ul className="font-list">
          {fonts.map((f) => {
            const used = project.fontUsage(f.id);
            return (
              <li key={f.id}>
                <div className="font-sample" style={{ fontFamily: `${fontFamilyName(f.id)}, sans-serif` }}>{f.name}</div>
                <div className="muted small">
                  {FORMAT_LABEL[f.format]} · {kb(f.size)}
                  {f.addedBy ? ` · added by ${f.addedBy}` : ""} · {used ? `used by ${used} text${used > 1 ? "s" : ""}` : "not used yet"}
                  {f.format !== "truetype" && " · PDF: as image"}
                </div>
                {confirm === f.id ? (
                  <span className="row">
                    <span className="small">{used ? `Its ${used} text${used > 1 ? "s" : ""} will show in a standard font.` : "Remove it?"}</span>
                    <button className="small danger" onClick={() => { project.removeFont(f.id); setConfirm(null); }}>Remove</button>
                    <button className="ghost small" onClick={() => setConfirm(null)}>Keep</button>
                  </span>
                ) : (
                  <button className="ghost small" onClick={() => setConfirm(f.id)} aria-label={`Remove ${f.name}`}>Remove</button>
                )}
              </li>
            );
          })}
          {!fonts.length && <li className="muted small empty">No fonts added yet.</li>}
        </ul>
        {errors.length > 0 && <div className="notice small bad">{errors.map((e) => <div key={e}>{e}</div>)}</div>}
        <input ref={input} type="file" accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2" multiple hidden onChange={(e) => add(e.target.files)} aria-label="Font files" />
        <div className="modal-actions">
          <button className="ghost" onClick={onClose}>Close</button>
          <button className="primary" onClick={() => input.current?.click()} disabled={busy}>{busy ? "Adding…" : "Add fonts…"}</button>
        </div>
      </div>
    </div>
  );
}
