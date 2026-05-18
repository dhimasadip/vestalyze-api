// PRD Appendix D defines per-industry metric sets; until that artefact is wired in
// Phase 5, we use these working defaults. Phase 7 fundamentals will populate the
// underlying columns.

export type ComparisonPreset = 'generic' | 'banking' | 'insurance';

export interface ComparisonMetricDef {
  key: string;
  label: string;
  source: 'quote' | 'valuation' | 'health';
  field: string;
  format?: 'multiplier' | 'percent' | 'idr';
}

const QUOTE_METRICS: ComparisonMetricDef[] = [
  { key: 'price', label: 'Harga', source: 'quote', field: 'price', format: 'idr' },
  {
    key: 'changePercent',
    label: 'Perubahan 1H (%)',
    source: 'quote',
    field: 'changePercent',
    format: 'percent',
  },
  { key: 'mktCap', label: 'Market Cap', source: 'quote', field: 'mktCap', format: 'idr' },
];

const VALUATION_METRICS: ComparisonMetricDef[] = [
  { key: 'per', label: 'PER', source: 'valuation', field: 'per', format: 'multiplier' },
  { key: 'pbv', label: 'PBV', source: 'valuation', field: 'pbv', format: 'multiplier' },
];

const HEALTH_METRICS: ComparisonMetricDef[] = [
  { key: 'profitability', label: 'Profitabilitas', source: 'health', field: 'profitability' },
  { key: 'growth', label: 'Pertumbuhan', source: 'health', field: 'growth' },
  { key: 'liquidity', label: 'Likuiditas', source: 'health', field: 'liquidity' },
  { key: 'dividend', label: 'Dividen', source: 'health', field: 'dividend' },
  { key: 'overall', label: 'Skor Total', source: 'health', field: 'overall' },
];

export const COMPARISON_PRESETS: Record<ComparisonPreset, ComparisonMetricDef[]> = {
  generic: [...QUOTE_METRICS, ...VALUATION_METRICS, ...HEALTH_METRICS],
  // Banking emphasises valuation + balance-sheet strength; growth-axis less central.
  banking: [
    ...QUOTE_METRICS,
    { key: 'per', label: 'PER', source: 'valuation', field: 'per', format: 'multiplier' },
    { key: 'pbv', label: 'PBV', source: 'valuation', field: 'pbv', format: 'multiplier' },
    { key: 'profitability', label: 'Profitabilitas', source: 'health', field: 'profitability' },
    { key: 'liquidity', label: 'Likuiditas', source: 'health', field: 'liquidity' },
    { key: 'overall', label: 'Skor Total', source: 'health', field: 'overall' },
  ],
  // Insurance: solvency proxies via liquidity + valuation axis.
  insurance: [
    ...QUOTE_METRICS,
    { key: 'pbv', label: 'PBV', source: 'valuation', field: 'pbv', format: 'multiplier' },
    { key: 'liquidity', label: 'Likuiditas', source: 'health', field: 'liquidity' },
    { key: 'profitability', label: 'Profitabilitas', source: 'health', field: 'profitability' },
    { key: 'dividend', label: 'Dividen', source: 'health', field: 'dividend' },
  ],
};
