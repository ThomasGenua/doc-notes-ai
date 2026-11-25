export type ScribePhrase=import('./api/database.types').SavedScribePhrase;
const normalized=(s:string)=>s.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();
export const spokenName=(p:ScribePhrase)=>p.spokenTrigger||p.shortcut.slice(1).replace(/[_-]+/g,' ');
/** Only a complete insertion command can *select* a phrase. Never fuzzy-match clinical speech. */
export function spokenPhrase(text:string,phrases:readonly ScribePhrase[]){
  const command=normalized(text).replace(/[.!?。！？]+$/u,'').trim();
  const match=/^(?:(?:insert|insérer|inserta|insertar|insira|inserir|inserisci)\s+|(?:插入|挿入)\s*)(.+)$/u.exec(command);
  if(!match)return null;
  const rows=phrases.filter(p=>normalized(spokenName(p))===match[1]);
  return rows.length===1?rows[0]:null;
}
const PLACEHOLDER = /\{\{([a-zA-Z][a-zA-Z0-9_ ]{0,39})\}\}/g;
export function phraseFields(body: string): string[] { return [...new Set([...body.matchAll(PLACEHOLDER)].map(match => match[1]))]; }
export function expandPhrase(body: string, values: Record<string, string>): string {
  if (phraseFields(body).some(field => !values[field]?.trim())) throw new Error('Fill every placeholder before inserting');
  return body.replace(PLACEHOLDER, (_, field: string) => values[field].trim());
}
/** Only the shortcut immediately before the cursor is replaced, never a global edit. */
export function insertPhrase(text: string, cursor: number, shortcut: string, expansion: string): { text: string; cursor: number } {
  if (!Number.isInteger(cursor) || cursor < 0 || cursor > text.length) throw new Error('Select an insertion point first');
  const prefix = text.slice(0, cursor);
  const hasShortcut = prefix.endsWith(shortcut) && (prefix.length === shortcut.length || /\s/.test(prefix[prefix.length-shortcut.length-1]));
  const start = hasShortcut ? cursor-shortcut.length : cursor;
  return { text: text.slice(0,start) + expansion + text.slice(cursor), cursor: start + expansion.length };
}
