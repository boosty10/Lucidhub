export interface StageProfile {
  reduced: boolean;
  dpr: number | [number, number];
  coarse: boolean;
}

/** Full effects on a desktop. Phones, reduced-motion, and save-data skip bloom and physics. `?fx=0` or `?fx=1` overrides. */
export function stageProfile(): StageProfile {
  const params = new URLSearchParams(location.search);
  const forced = params.get("fx");
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const narrow = window.matchMedia("(max-width: 800px)").matches;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
  const cores = navigator.hardwareConcurrency || 4;
  const auto = reduce || saveData || cores <= 2 || (coarse && narrow);
  const reduced = forced === "1" ? false : forced === "0" ? true : auto;
  return { reduced, dpr: reduced ? 1 : [1, 1.5], coarse };
}
