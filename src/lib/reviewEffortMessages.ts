// The review-effort summary shown before signing a note: how long a note was
// reviewed across every visit, and which sections changed from the AI draft.
// Static interface copy only — {minutes}/{visits}/{sections} are numbers and
// already-translated section names (Subjective/Objective/...), never model
// output or clinical text.
// Order: French, Spanish, Brazilian Portuguese, Simplified Chinese, Japanese, Italian.
// Implementation drafts, not native-speaker clinical sign-off; see docs/multilingual-interface.md.
type Row = readonly [string, string, string, string, string, string];
export const REVIEW_EFFORT_MESSAGES = {
  'Reviewed for {minutes} min across {visits} visit(s) before signing': ['Révisée pendant {minutes} min sur {visits} visite(s) avant la signature', 'Revisada durante {minutes} min en {visits} visita(s) antes de firmar', 'Revisada por {minutes} min em {visits} visita(s) antes de assinar', '签署前共审阅 {minutes} 分钟，跨 {visits} 次访问', '署名前に合計 {minutes} 分、{visits} 回の訪問にわたって確認しました', 'Rivista per {minutes} min in {visits} visita/e prima della firma'],
  'Sections you edited from the draft: {sections}': ['Sections modifiées par rapport au brouillon : {sections}', 'Secciones editadas respecto al borrador: {sections}', 'Seções editadas em relação ao rascunho: {sections}', '您相对草稿修改的部分：{sections}', '下書きから編集したセクション：{sections}', 'Sezioni modificate rispetto alla bozza: {sections}'],
  'No sections edited from the draft': ['Aucune section modifiée par rapport au brouillon', 'Ninguna sección editada respecto al borrador', 'Nenhuma seção editada em relação ao rascunho', '未对草稿的任何部分进行修改', '下書きから編集されたセクションはありません', 'Nessuna sezione modificata rispetto alla bozza'],
} satisfies Record<string, Row>;
