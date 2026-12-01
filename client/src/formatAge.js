// Ipinapakita ang edad bilang "2 yrs 6 mos" imbes na kabuuang buwan.
// Ang kuwenta ng edad sa buwan (para sa backend, bakuna at WHO engine) ay hindi ginagalaw.
export function formatAge(totalMonths) {
  const m = Math.max(0, Math.floor(Number(totalMonths) || 0));
  const years = Math.floor(m / 12);
  const months = m % 12;
  const moText = `${months} ${months === 1 ? 'mo' : 'mos'}`;
  if (years === 0) return moText;
  const yrText = `${years} ${years === 1 ? 'yr' : 'yrs'}`;
  return months === 0 ? yrText : `${yrText} ${moText}`;
}
