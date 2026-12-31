// Publication types may be the only notice on a record. This module is also
// used by the web client so a source is selectable under the same conditions.
type Source = { notices: string[]; publicationTypes: string[] };
export function publicationNotices(source: Source) {
  return [
    ...new Set([
      ...source.notices,
      ...source.publicationTypes.filter((t) =>
        /erratum|retract|expression of concern|corrected and republished/i.test(t),
      ),
    ]),
  ];
}
export function hasPublicationNotice(source: Source) {
  return publicationNotices(source).length > 0;
}
