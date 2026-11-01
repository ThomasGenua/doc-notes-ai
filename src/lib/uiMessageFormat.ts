export type UiParams = Record<string, string | number>;
export type Translate = (source: string, params?: UiParams) => string;
/** English formatting must not require downloading all clinical translations. */
export const inEnglish: Translate = (source, params = {}) => source.replace(
  /\{(\w+)\}/g,
  (match, key: string) => Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match,
);
