import fs from 'node:fs';
import path from 'node:path';

export type McpNote = { key: string; text: string; updatedAt: number };

const MAX_NOTES = 60;
export const MAX_NOTE_KEY = 60;
export const MAX_NOTE_TEXT = 2_000;

/** Facts an assistant saves per profile (commands, menus, what gets alts kicked) for later conversations. */
export class McpNotes {
  private readonly file: string;
  private notes: Record<string, McpNote[]>;

  constructor(directory: string) {
    this.file = path.join(directory, 'notes.json');
    try {
      this.notes = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      this.notes = {};
    }
  }

  list(profileKey: string, query?: string): McpNote[] {
    const notes = this.notes[profileKey] ?? [];
    const text = query?.trim().toLowerCase();
    return text
      ? notes.filter((note) => `${note.key}\n${note.text}`.toLowerCase().includes(text))
      : notes;
  }

  /** Saves a note under `key` (replacing it); empty text deletes it. */
  save(profileKey: string, key: string, text: string) {
    const notes = (this.notes[profileKey] ?? []).filter((note) => note.key.toLowerCase() !== key.toLowerCase());
    if (text.trim()) {
      if (notes.length >= MAX_NOTES)
        throw new Error(`A profile keeps at most ${MAX_NOTES} notes. Merge or delete old notes first.`);
      notes.push({ key, text: text.trim(), updatedAt: Date.now() });
    }
    this.notes[profileKey] = notes;
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.notes), { mode: 0o600 });
    fs.renameSync(`${this.file}.tmp`, this.file);
    return { key, saved: Boolean(text.trim()), notes: notes.length };
  }
}

export default McpNotes;
