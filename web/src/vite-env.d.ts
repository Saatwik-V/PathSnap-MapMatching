declare module 'virtual:trip-facts' {
  /** trip id to the SVG path of its reference route in a 100 by 64 box, made at build time */
  export const shapes: Record<string, string>;
  /** per stage, wrong readings over the ten student-test trips and how many of them are on the opposite-direction twin */
  export const twinTotals: Partial<Record<'nearest' | 'classifier' | 'hmm' | 'repair', { wrong: number; twin: number }>>;
}
