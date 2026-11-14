// Historical schema/receipt identity, not current or future business configuration.
// Keep order and values byte-compatible with migration 1 at c218c234.
// New identities require a new schema/receipt contract; never extend these lists.
export const LEGACY_SCHEMA_V1_POSITIONS = Object.freeze({
  MAIN: Object.freeze(['M1','M2','M3','M4','M5','M6','M7','M8','M9','M10','M11','M12','M13']),
  BAR: Object.freeze(['SH1','SH2','SH3','SH4']),
  TERRACE: Object.freeze(['T1','T2','T3','T4','T5','T6','T7','T8','T9','T10']),
});
export const LEGACY_SCHEMA_V1_CODES: readonly string[] = Object.freeze([
  ...LEGACY_SCHEMA_V1_POSITIONS.MAIN,...LEGACY_SCHEMA_V1_POSITIONS.BAR,...LEGACY_SCHEMA_V1_POSITIONS.TERRACE,
]);
const quoted=(codes:readonly string[])=>codes.map(code=>`'${code}'`).join(',');
export const LEGACY_SCHEMA_V1_ALLOWED_CODES_SQL = quoted(LEGACY_SCHEMA_V1_CODES);
export const LEGACY_SCHEMA_V1_AREA_RULES_SQL = (['MAIN','BAR','TERRACE'] as const)
  .map(area=>`(area = '${area}' AND code IN (${quoted(LEGACY_SCHEMA_V1_POSITIONS[area])}))`).join(' OR ');
