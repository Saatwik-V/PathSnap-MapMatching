const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

export interface ModelRow {
  name: string;
  family: string | null;
  config: string | null;
  /** fractions 0..1 for accuracy, plain numbers for F1 and log loss, percent for continuity: same rule as SCHEMA.md */
  cvMacroF1: number | null;
  cvTop1Accuracy: number | null;
  trainTimeS: number | null;
  studentTestTop1Accuracy: number | null;
  studentTestMacroF1: number | null;
  routeContinuityPct: number | null;
}

export interface HmmCell {
  sigma: number;
  beta: number;
  accuracy: number | null;
  continuityAfterPct: number | null;
}

export interface DecodedModels {
  models: ModelRow[];
  histgbGapToBest: number | null;
  mlpToHistgbRatio: number | null;
  top1Range: [number, number] | null;
  f1Spread: number | null;
  tuning: { untunedCv: number | null; tunedCv: number | null; untunedTop1: number | null; tunedTop1: number | null } | null;
  hmm: { sigmas: number[]; betas: number[]; chosen: { sigma: number; beta: number } | null; cells: HmmCell[] } | null;
  scopes: { cv: string | null; studentTest: string | null; continuity: string | null };
}

/** Read /api/models tolerantly: any field may be missing and then shows as absent. Returns null when there is no usable model list. */
export function decodeModels(raw: unknown): DecodedModels | null {
  if (!isRecord(raw) || !Array.isArray(raw.models)) return null;
  const models: ModelRow[] = [];
  for (const m of raw.models) {
    if (!isRecord(m) || typeof m.name !== 'string') continue;
    models.push({
      name: m.name,
      family: str(m.family),
      config: str(m.config),
      cvMacroF1: num(m.cv_macro_f1),
      cvTop1Accuracy: num(m.cv_top1_accuracy),
      trainTimeS: num(m.train_time_s),
      studentTestTop1Accuracy: num(m.student_test_top1_accuracy),
      studentTestMacroF1: num(m.student_test_macro_f1),
      routeContinuityPct: num(m.route_continuity_pct),
    });
  }
  if (models.length === 0) return null;
  const d = isRecord(raw.derived) ? raw.derived : {};
  const range = Array.isArray(d.student_test_top1_accuracy_range) ? d.student_test_top1_accuracy_range : null;
  const t = isRecord(raw.tuning) ? raw.tuning : null;
  const un = t && isRecord(t.untuned) ? t.untuned : null;
  const tu = t && isRecord(t.tuned) ? t.tuned : null;
  const h = isRecord(raw.hmm_settings) ? raw.hmm_settings : null;
  let hmm: DecodedModels['hmm'] = null;
  if (h && Array.isArray(h.cells)) {
    const cells: HmmCell[] = [];
    for (const c of h.cells) {
      if (!isRecord(c)) continue;
      const sigma = num(c.sigma_m);
      const beta = num(c.beta_m);
      if (sigma === null || beta === null) continue;
      cells.push({ sigma, beta, accuracy: num(c.accuracy), continuityAfterPct: num(c.continuity_pct_after_repair) });
    }
    const ch = isRecord(h.chosen) ? h.chosen : null;
    const cs = ch ? num(ch.sigma_m) : null;
    const cb = ch ? num(ch.beta_m) : null;
    hmm = {
      sigmas: [...new Set(cells.map((c) => c.sigma))].sort((a, b) => a - b),
      betas: [...new Set(cells.map((c) => c.beta))].sort((a, b) => a - b),
      chosen: cs !== null && cb !== null ? { sigma: cs, beta: cb } : null,
      cells,
    };
  }
  const sc = isRecord(raw.scopes) ? raw.scopes : {};
  return {
    models,
    histgbGapToBest: num(d.histgb_gap_to_best_cv_macro_f1),
    mlpToHistgbRatio: num(d.mlp_to_histgb_train_time_ratio),
    top1Range: range && range.length === 2 && num(range[0]) !== null && num(range[1]) !== null ? [range[0] as number, range[1] as number] : null,
    f1Spread: num(d.student_test_macro_f1_spread),
    tuning: t
      ? {
          untunedCv: un ? num(un.cv_macro_f1) : null,
          tunedCv: tu ? num(tu.cv_macro_f1) : null,
          untunedTop1: un ? num(un.student_test_top1_accuracy) : null,
          tunedTop1: tu ? num(tu.student_test_top1_accuracy) : null,
        }
      : null,
    hmm,
    scopes: { cv: str(sc.cv), studentTest: str(sc.student_test), continuity: str(sc.route_continuity) },
  };
}
