const MEASURE = String.raw`(?:\d+\s+\d+/\d+|\d+/\d+|\d+(?:\.\d+)?)`;
const DIMENSION = new RegExp(`(${MEASURE})\\s*[xX×]\\s*(${MEASURE})`, "g");

function tidyMeasure(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

/**
 * Display-only dimension spacing. Stored sizes are left as entered.
 * "15 3/4x20" becomes "15 3/4 x 20". Text that is not a pair of measurements is unchanged.
 */
export function formatDimensionDisplay(value: string): string {
  if (!value) return value;
  return value.replace(DIMENSION, (_match, left: string, right: string) => `${tidyMeasure(left)} x ${tidyMeasure(right)}`);
}
