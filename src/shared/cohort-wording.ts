const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;
const MINUTE_MS = 60_000;

const two = (n: number): string => String(n).padStart(2, '0');

function parts(iso: string) {
  const at = new Date(iso);
  return {
    date: `${String(at.getUTCDate())} ${MONTHS[at.getUTCMonth()] ?? ''} ${String(at.getUTCFullYear())}`,
    time: `${two(at.getUTCHours())}:${two(at.getUTCMinutes())}`,
  };
}

/** Day, month and year in UTC, from an ISO date or time. */
export const formatDate = (iso: string): string => parts(iso).date;

/** Day, month and year, then the 24-hour time, always in UTC. */
export function formatUtc(iso: string): string {
  const { date, time } = parts(iso);
  return `${date} ${time} UTC`;
}

/** Like formatUtc, with the seconds. */
export function formatUtcSeconds(iso: string): string {
  const seconds = two(new Date(iso).getUTCSeconds());
  return formatUtc(iso).replace(/(\d\d:\d\d) UTC$/, `$1:${seconds} UTC`);
}

/** The time of day in UTC, with the date added when it is not today. */
export function formatFetched(iso: string, now: Date = new Date()): string {
  const { date, time } = parts(iso);
  return date === parts(now.toISOString()).date
    ? `${time} UTC`
    : `${date} ${time} UTC`;
}

/** The window as UTC times. A cohort window never exceeds a day. */
export function formatWindow(from: string, to: string): string {
  const start = parts(from);
  const end = parts(to);
  if (start.date === end.date)
    return `${start.date}, ${start.time} to ${end.time} UTC`;
  return `${start.date}, ${start.time} to ${end.date}, ${end.time} UTC`;
}

/**
 * How a post names the launch window without a digit, since a digit would
 * need its own figure. Anything but 1 minute or 1 hour stays vague.
 */
export function windowPhrase(from: string, to: string): string {
  const half = (Date.parse(to) - Date.parse(from)) / 2 / MINUTE_MS;
  if (Math.round(half) === 1) return 'within a minute either side of';
  if (Math.round(half) === 60) return 'within an hour either side of';
  return 'around the same time as';
}

/** A zero median of a 24h count or volume means most peers did not trade, not that the figure is missing. */
export const IDLE_PEERS = 'most peers had no trades in the last day';
export const isIdleMedian = (median: {
  value: number;
  unit: string;
}): boolean => median.value === 0 && median.unit !== '%';
