import type { Order, Station } from '../types';
import { ALLERGEN_LABEL, STATIONS, STATION_LABEL, UNACKNOWLEDGED_TIMEOUT_SECONDS, formatPeso } from '../menu';
import {
  elapsedSeconds,
  estimateText,
  formatClock,
  formatDuration,
  orderLabel,
  orderPhases,
  toMillis,
} from '../time';

type StationState = 'not_required' | 'pending' | 'preparing' | 'ready';

const STATION_STATE_LABEL: Record<StationState, string> = {
  not_required: 'Not Required',
  pending: 'Pending',
  preparing: 'Preparing',
  ready: 'Ready',
};

function stationState(order: Order, station: Station): StationState {
  const items = order.order_items.filter((item) => item.station === station);
  if (items.length === 0) return 'not_required';
  if (items.every((item) => item.status === 'ready')) return 'ready';
  if (items.some((item) => item.status !== 'pending')) return 'preparing';
  return 'pending';
}

/** "Peanuts · Dairy · No pork" or null when the guest declared no allergies. */
export function allergySummary(order: Pick<Order, 'allergens' | 'allergy_notes'>): string | null {
  const parts = [...(order.allergens ?? []).map((a) => ALLERGEN_LABEL[a] ?? a)];
  if (order.allergy_notes?.trim()) parts.push(order.allergy_notes.trim());
  return parts.length > 0 ? parts.join(' · ') : null;
}

interface Props {
  order: Order;
  now: number;
  canControl: boolean;
  pending: boolean;
  error?: string;
  onCancel: () => void;
  /** Waiter accounts: the next step for this order (Acknowledge / Mark Picked Up). */
  waiterAction?: { label: string; busyLabel: string; tone: 'primary' | 'blue'; onClick: () => void };
  /** Controller: whose order this is, or Any Waiter. */
  waiter?: { name: string; any: boolean };
}

export function OrderCard({ order, now, canControl, pending, error, onCancel, waiterAction, waiter }: Props) {
  const readyFor = elapsedSeconds(order.ready_at, now);
  const overdue = order.status === 'ready' && readyFor >= UNACKNOWLEDGED_TIMEOUT_SECONDS;
  const cancellable =
    canControl &&
    (order.status === 'preparing' || order.status === 'ready' || order.status === 'acknowledged');
  const allergies = allergySummary(order);
  const phases = orderPhases(order, now);
  const estimate = estimateText(order, now);
  const requiredStations = STATIONS.filter((s) => stationState(order, s.id) !== 'not_required');

  let timingBadgeText: string;
  switch (order.status) {
    case 'preparing':
      timingBadgeText = formatDuration(elapsedSeconds(order.created_at, now));
      break;
    case 'ready':
      timingBadgeText = overdue ? `Overdue · ${formatDuration(readyFor)}` : `Ready ${readyFor}s`;
      break;
    case 'acknowledged': {
      const ready = toMillis(order.ready_at);
      const acked = toMillis(order.acknowledged_at);
      const took = ready !== null && acked !== null ? Math.max(0, Math.round((acked - ready) / 1000)) : null;
      timingBadgeText = took !== null ? `Ack in ${formatDuration(took)}` : 'Acknowledged';
      break;
    }
    case 'picked_up':
      timingBadgeText = formatClock(order.picked_up_at);
      break;
    default:
      timingBadgeText = '';
  }

  return (
    <article
      id={`order-card-${order.id}`}
      className={`card card-${order.status}${overdue ? ' overdue' : ''}${allergies ? ' has-allergy' : ''}`}>
      <div className="card-head">
        <div className="card-head-left">
          <span className="table-no">Table {order.table_number}</span>
          <span className="order-no">{orderLabel(order.order_number)}</span>
          {waiter && (
            <span className={`order-waiter${waiter.any ? ' any' : ''}`} title={waiter.any ? 'Any waiter can take this order' : `Waiter: ${waiter.name}`}>
              {waiter.name}
            </span>
          )}
        </div>
        {timingBadgeText && <span className="timing-badge">{timingBadgeText}</span>}
      </div>

      {allergies && (
        <div className="allergy-alert" role="note">
          <strong>Allergy Alert</strong>
          <span>{allergies}</span>
        </div>
      )}

      {order.status !== 'picked_up' && requiredStations.length > 0 && (
        <div
          className={`stations${requiredStations.length === 1 ? ' single' : ''}`}
          style={{ gridTemplateColumns: `repeat(${requiredStations.length}, minmax(0, 1fr))` }}>
          {requiredStations.map((station) => {
            const state = stationState(order, station.id);
            return (
              <div key={station.id} className={`station state-${state}`}>
                <span className="station-name">{station.label}</span>
                <span className="station-state">{STATION_STATE_LABEL[state]}</span>
              </div>
            );
          })}
        </div>
      )}

      <ul className="items">
        {order.order_items.map((item) => {
          const showLiveItemStatus = order.status === 'preparing';
          return (
            <li key={item.id} className="item item-priced">
              <span className="qty">{item.quantity}×</span>
              <span className="label">{item.menu_label}</span>
              {showLiveItemStatus ? (
                <span className={`item-meta ${item.status}`}>
                  {item.status === 'ready' ? 'Ready' : item.status === 'preparing' ? 'Preparing' : 'Pending'}
                </span>
              ) : (
                <span className="item-meta">{STATION_LABEL[item.station] ?? item.station}</span>
              )}
              <span className="item-price">{formatPeso(Number(item.unit_price) * item.quantity)}</span>
            </li>
          );
        })}
      </ul>

      <div className="wait-tracker" aria-label="Waiting time">
        {phases.map((phase) => (
          <span key={phase.key} className={`wait-phase wait-${phase.key}${phase.active ? ' active' : ''}`}>
            <span className="wait-phase-label">{phase.label}</span>
            <span className="wait-phase-time">{formatDuration(phase.seconds)}</span>
          </span>
        ))}
        {estimate?.label && (
          <span className={`wait-phase wait-estimate-box${estimate.late ? ' late' : ''}`}>
            <span className="wait-phase-label" title={estimate.label}>
              <span className="est-label-full">{estimate.label}</span>
              <span className="est-label-short">{estimate.shortLabel}</span>
            </span>
            <span className="wait-phase-time">{estimate.value}</span>
          </span>
        )}
      </div>
      {estimate && !estimate.label && (
        <p className={`wait-estimate${estimate.late ? ' late' : ''}`}>{estimate.text}</p>
      )}

      {error && <p className="error-text small">{error}</p>}

      <div className="card-total">
        {cancellable && (
          <button type="button" className="btn ghost-danger small-btn" onClick={onCancel} disabled={pending}>
            {pending ? 'Canceling…' : 'Cancel Order'}
          </button>
        )}
        {waiterAction && (
          <button
            type="button"
            className={`btn waiter-action-btn ${waiterAction.tone === 'primary' ? 'primary' : 'waiter-action-blue'}`}
            onClick={waiterAction.onClick}
            disabled={pending}
          >
            {pending ? waiterAction.busyLabel : waiterAction.label}
          </button>
        )}
        <span className="card-total-amount">
          <span>Total</span>
          <strong>{formatPeso(order.total_amount)}</strong>
        </span>
      </div>
    </article>
  );
}
