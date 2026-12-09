import { useMemo, useState } from 'react';
import { errorMessage, supabase } from '../supabase';
import type { Order, Station } from '../types';
import { STATIONS } from '../menu';
import { elapsedSeconds, formatClockFriendly, formatDuration, toMillis } from '../time';
import { allergySummary } from './OrderCard';

/** Kitchen status for one station's part of an order. */
type KitchenStatus = 'pending' | 'preparing' | 'ready';
type StationFilter = 'active' | 'ready';

const STORAGE_KEY = 'ks360_station_display_v1';

const STATUS_BUTTONS: { id: KitchenStatus; label: string }[] = [
  { id: 'pending', label: 'Pending' },
  { id: 'preparing', label: 'Preparing' },
  { id: 'ready', label: 'Ready to Serve' },
];

function loadStation(): Station | null {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return STATIONS.some((s) => s.id === saved) ? (saved as Station) : null;
  } catch {
    return null;
  }
}

function stationStatus(order: Order, station: Station): KitchenStatus | null {
  const items = order.order_items.filter((item) => item.station === station);
  if (items.length === 0) return null;
  if (items.every((item) => item.status === 'ready')) return 'ready';
  if (items.some((item) => item.status !== 'pending')) return 'preparing';
  return 'pending';
}

interface Props {
  orders: Order[];
  now: number;
  onChanged: () => void;
}

/**
 * Kitchen account on the web: a full-screen monitor for ONE station (Grill, Fryer, Pastry or Bar),
 * like the separate station screens in the client's design. Each monitor remembers its station.
 */
export function StationView({ orders, now, onChanged }: Props) {
  const [station, setStationState] = useState<Station | null>(loadStation);
  const [filter, setFilter] = useState<StationFilter>('active');
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});

  const setStation = (next: Station | null) => {
    setStationState(next);
    try {
      if (next) window.localStorage.setItem(STORAGE_KEY, next);
      else window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* private mode: the choice just isn't remembered */
    }
  };

  const tickets = useMemo(() => {
    if (!station) return { active: [], ready: [] };
    const active: Order[] = [];
    const ready: Order[] = [];
    for (const order of orders) {
      if (order.status === 'canceled' || order.status === 'picked_up') continue;
      const state = stationStatus(order, station);
      if (state === null) continue;
      (state === 'ready' ? ready : active).push(order);
    }
    const byAge = (a: Order, b: Order) => (toMillis(a.created_at) ?? 0) - (toMillis(b.created_at) ?? 0);
    return { active: active.sort(byAge), ready: ready.sort(byAge) };
  }, [orders, station]);

  if (!station) {
    return (
      <main className="station-picker">
        <h1>Which station is this screen for?</h1>
        <p className="muted">This screen will remember your choice. You can change it later.</p>
        <div className="station-picker-grid">
          {STATIONS.map((s) => (
            <button key={s.id} type="button" className={`station-picker-btn station-${s.id}`} onClick={() => setStation(s.id)}>
              <span className="station-picker-name">{s.label}</span>
              <span className="station-picker-sub">{s.id === 'bar' ? 'Drinks' : 'Kitchen'}</span>
            </button>
          ))}
        </div>
      </main>
    );
  }

  const label = STATIONS.find((s) => s.id === station)?.label ?? station;
  const cooking = tickets.active.filter((o) => stationStatus(o, station) === 'preparing').length;
  const waiting = tickets.active.length - cooking;
  const list = filter === 'active' ? tickets.active : tickets.ready;

  const setStatus = async (order: Order, status: KitchenStatus) => {
    setBusy((b) => ({ ...b, [order.id]: true }));
    setErrors(({ [order.id]: _removed, ...rest }) => rest);
    const { error } = await supabase.rpc('set_station_status', {
      p_order_id: order.id,
      p_station: station,
      p_status: status,
    });
    setBusy(({ [order.id]: _removed, ...rest }) => rest);
    if (error) {
      setErrors((e) => ({ ...e, [order.id]: errorMessage(error) }));
      return;
    }
    onChanged();
  };

  return (
    <div className={`station-display station-${station}`}>
      <div className="station-head">
        <div className="station-head-title">
          <span className="station-swatch" aria-hidden="true" />
          <h1>{label} Station</h1>
        </div>

        <div className="station-head-metrics" aria-label="Station order counts">
          <span className={`station-metric${waiting > 0 ? ' is-pending' : ''}`}>
            <span className="station-metric-value">{waiting}</span>
            <span className="station-metric-label">Pending</span>
          </span>
          <span className={`station-metric${cooking > 0 ? ' is-preparing' : ''}`}>
            <span className="station-metric-value">{cooking}</span>
            <span className="station-metric-label">Preparing</span>
          </span>
          <span className={`station-metric${tickets.ready.length > 0 ? ' is-ready' : ''}`}>
            <span className="station-metric-value">{tickets.ready.length}</span>
            <span className="station-metric-label">Ready</span>
          </span>
        </div>

        <nav className="filter-tabs station-filters" aria-label="Station Tickets">
          {(
            [
              ['active', 'To Prepare', tickets.active.length],
              ['ready', 'Ready to Serve', tickets.ready.length],
            ] as [StationFilter, string, number][]
          ).map(([id, text, count]) => (
            <button
              key={id}
              type="button"
              className={`filter-tab${filter === id ? ' active' : ''}`}
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
            >
              <span>{text}</span>
              <span className="filter-tab-count">{count}</span>
            </button>
          ))}
        </nav>

        <button type="button" className="btn subtle station-change-btn" onClick={() => setStation(null)}>
          Change Station
        </button>
      </div>

      <main className="station-board">
        {list.length === 0 ? (
          <p className="station-empty">
            {filter === 'active' ? `No ${label} Orders to Prepare` : `No ${label} Orders Ready`}
          </p>
        ) : (
          list.map((order) => {
            const state = stationStatus(order, station) ?? 'pending';
            const items = order.order_items.filter((item) => item.station === station);
            const allergies = allergySummary(order);
            const orderLocked = order.status !== 'preparing';
            const eta = toMillis(order.estimated_ready_at);
            const late = eta !== null && now > eta && state !== 'ready';
            return (
              <article key={order.id} className={`station-ticket ticket-${state}${allergies ? ' has-allergy' : ''}`}>
                <div className="station-ticket-head">
                  <span className="station-ticket-table">Table {order.table_number}</span>
                  <span className={`station-ticket-time${late ? ' late' : ''}`}>
                    {formatDuration(elapsedSeconds(order.created_at, now))}
                  </span>
                </div>

                {allergies && (
                  <div className="allergy-alert" role="note">
                    <strong>Allergy Alert</strong>
                    <span>{allergies}</span>
                  </div>
                )}

                <ul className="station-ticket-items">
                  {items.map((item) => (
                    <li key={item.id}>
                      <span className="station-ticket-qty">{item.quantity}×</span>
                      <span>{item.menu_label}</span>
                    </li>
                  ))}
                </ul>

                {eta !== null && state !== 'ready' && (
                  <p className={`station-ticket-eta${late ? ' late' : ''}`}>
                    Estimated Ready at {formatClockFriendly(order.estimated_ready_at)}
                  </p>
                )}

                {errors[order.id] && <p className="error-text small">{errors[order.id]}</p>}

                <div className="station-ticket-actions" role="group" aria-label={`Table ${order.table_number} status`}>
                  {STATUS_BUTTONS.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      className={`station-status-btn status-${b.id}${state === b.id ? ' active' : ''}`}
                      aria-pressed={state === b.id}
                      disabled={!!busy[order.id] || orderLocked || state === b.id}
                      onClick={() => void setStatus(order, b.id)}
                    >
                      {b.label}
                    </button>
                  ))}
                </div>
              </article>
            );
          })
        )}
      </main>
    </div>
  );
}
