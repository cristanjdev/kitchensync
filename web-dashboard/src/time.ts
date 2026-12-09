/** Backend timestamps (timestamptz, e.g. "2026-11-16T12:00:00.123456+00:00") to epoch ms. */
export function toMillis(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

export function elapsedSeconds(fromIso: string | null | undefined, now: number): number {
  const from = toMillis(fromIso);
  if (from === null) return 0;
  return Math.max(0, Math.floor((now - from) / 1000));
}

export function formatDuration(totalSeconds: number): string {
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return `${minutes}m ${seconds.toString().padStart(2, '0')}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${(minutes % 60).toString().padStart(2, '0')}m`;
}

export function formatClock(iso: string | null | undefined): string {
  const ms = toMillis(iso);
  if (ms === null) return '';
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function orderLabel(orderNumber: number): string {
  return `#${orderNumber.toString().padStart(3, '0')}`;
}

export interface WaitPhase {
  key: 'pending' | 'preparing' | 'serving';
  label: string;
  seconds: number;
  /** The phase the order is in right now (its timer is still running). */
  active: boolean;
}

interface PhaseTimes {
  status: string;
  created_at: string;
  preparing_at: string | null;
  ready_at: string | null;
  picked_up_at: string | null;
  canceled_at: string | null;
}

/**
 * Waiting-time tracker: how long the order was (or has been) pending, being prepared, and
 * waiting to be served. Phases that have not started yet are omitted.
 */
export function orderPhases(order: PhaseTimes, now: number): WaitPhase[] {
  const created = toMillis(order.created_at) ?? now;
  const preparing = toMillis(order.preparing_at);
  const ready = toMillis(order.ready_at);
  const end = toMillis(order.picked_up_at) ?? toMillis(order.canceled_at) ?? now;
  const open = order.status !== 'picked_up' && order.status !== 'canceled';
  const secs = (from: number, to: number) => Math.max(0, Math.round((to - from) / 1000));

  const phases: WaitPhase[] = [];
  const pendingEnd = preparing ?? ready ?? end;
  phases.push({
    key: 'pending',
    label: 'Pending',
    seconds: secs(created, pendingEnd),
    active: open && preparing === null && ready === null,
  });
  if (preparing !== null) {
    phases.push({
      key: 'preparing',
      label: 'Preparing',
      seconds: secs(preparing, ready ?? end),
      active: open && ready === null,
    });
  }
  if (ready !== null) {
    phases.push({
      key: 'serving',
      label: 'Waiting to Serve',
      seconds: secs(ready, end),
      active: open,
    });
  }
  return phases;
}

/** Clock time without a leading zero: "1:05 PM". */
export function formatClockFriendly(iso: string | null | undefined): string {
  const ms = toMillis(iso);
  if (ms === null) return '';
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** Short duration in minutes for estimates: "6 Min", "1 Hr 5 Min". */
export function formatMinutes(totalSeconds: number): string {
  const minutes = Math.max(0, Math.round(totalSeconds / 60));
  if (minutes < 60) return `${minutes} Min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} Hr` : `${hours} Hr ${rest} Min`;
}

/** Plain-language duration for sentences: "under 1 min", "6 min", "1 hr 5 min". */
export function friendlyDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  if (seconds < 60) return 'under 1 min';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} hr` : `${hours} hr ${rest} min`;
}

/**
 * Estimated waiting time for guests. While cooking: "Estimated Ready at 1:05 PM" over
 * "6 Min Left" / "25 Min Late" (shown as a box in the waiting-time row). Once ready:
 * how long the kitchen took compared with the estimate.
 */
export function estimateText(
  order: { status: string; created_at: string; estimated_ready_at: string | null; ready_at: string | null },
  now: number,
): { text: string; late: boolean; label?: string; shortLabel?: string; value?: string } | null {
  const est = toMillis(order.estimated_ready_at);
  if (est === null) return null;
  if (order.status === 'preparing') {
    const diff = Math.round((est - now) / 1000);
    const clock = formatClockFriendly(order.estimated_ready_at);
    const label = `Estimated Ready at ${clock}`;
    // Used when the waiting-time row is too narrow for the full label.
    const shortLabel = `Est. Ready ${clock}`;
    const value = diff >= 0 ? `${formatMinutes(diff)} Left` : `${formatMinutes(-diff)} Late`;
    return { text: `${label} · ${value}`, late: diff < 0, label, shortLabel, value };
  }
  const ready = toMillis(order.ready_at);
  const created = toMillis(order.created_at);
  if (ready === null || created === null) return null;
  const quoted = Math.round((est - created) / 1000);
  const actual = Math.round((ready - created) / 1000);
  const gap = actual - quoted;
  const comparison =
    Math.abs(gap) < 60
      ? 'right on the estimate'
      : gap < 0
        ? `${friendlyDuration(-gap)} faster than estimated`
        : `${friendlyDuration(gap)} longer than estimated`;
  return { text: `Prepared in ${friendlyDuration(actual)} · ${comparison}`, late: gap >= 60 };
}
