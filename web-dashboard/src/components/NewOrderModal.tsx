import { useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage, supabase } from '../supabase';
import { ALLERGENS, ALLERGEN_LABEL, LOW_PORTIONS, STATIONS, formatPeso } from '../menu';
import type { Allergen, CreateOrderItem, MenuItem, Station } from '../types';
import { useMenuCatalog } from '../useCatalog';
import { useWaiters } from '../useWaiters';

const TOUCH_TABLES = Array.from({ length: 20 }, (_, i) => i + 1);
const MAX_QTY = 20;
const NOTES_MAX = 300;

/** Panels shown one at a time on phones and short screens (all at once on larger screens). */
type Pane = 'table' | 'menu' | 'allergies' | 'ticket';

interface Props {
  onClose: () => void;
  onCreated: () => void;
}

/** How many more of this dish can be added, or 0 when it cannot be ordered at all. */
function maxQuantity(item: MenuItem): number {
  if (!item.is_available) return 0;
  if (item.portions_left === null) return MAX_QTY;
  return Math.max(0, Math.min(MAX_QTY, item.portions_left));
}

function stockHint(item: MenuItem, qty: number): { text: string; tone: '' | 'warn' | 'out' } {
  if (!item.is_available) return { text: 'Unavailable', tone: 'out' };
  if (item.portions_left !== null && item.portions_left <= 0) return { text: 'Out of Stock', tone: 'out' };
  if (qty > 0) return { text: `${qty} in Order`, tone: '' };
  if (item.portions_left !== null && item.portions_left <= LOW_PORTIONS)
    return { text: `Only ${item.portions_left} Left`, tone: 'warn' };
  return { text: 'Tap to Add', tone: '' };
}

export function NewOrderModal({ onClose, onCreated }: Props) {
  const { menu, menuError, menuLoaded } = useMenuCatalog();
  const [table, setTable] = useState('12');
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [allergens, setAllergens] = useState<Allergen[]>([]);
  const [allergyNotes, setAllergyNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeStation, setActiveStation] = useState<Station>('grill');
  const [pane, setPane] = useState<Pane>('table');
  // '' = Any Waiter: every waiter's watch alerts, and the first to accept takes the order.
  const [waiterId, setWaiterId] = useState('');
  const { active: waiters, loaded: waitersLoaded, error: waitersError } = useWaiters();
  const chooseWaiter = waiters.length > 1;

  // A waiter removed while this was open can't be picked any more.
  useEffect(() => {
    if (waiterId && waitersLoaded && !waiters.some((w) => w.id === waiterId)) setWaiterId('');
  }, [waiterId, waiters, waitersLoaded]);

  const requestRef = useRef<{ fingerprint: string; id: string } | null>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !inFlight.current) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const menuById = useMemo(() => new Map(menu.map((m) => [m.id, m])), [menu]);

  const setQty = (id: string, next: number) => {
    const item = menuById.get(id);
    if (!item) return;
    setError(null);
    setQuantities((q) => {
      const clamped = Math.max(0, Math.min(maxQuantity(item), next));
      if (clamped === 0) {
        const copy = { ...q };
        delete copy[id];
        return copy;
      }
      return { ...q, [id]: clamped };
    });
  };

  const toggleAllergen = (id: Allergen) => {
    setError(null);
    setAllergens((list) => (list.includes(id) ? list.filter((a) => a !== id) : [...list, id]));
  };

  const parsedTable = Number.parseInt(table, 10);
  const hasValidTable = Number.isFinite(parsedTable) && parsedTable > 0 && parsedTable <= 999;

  const stepTable = (delta: number) => {
    const base = hasValidTable ? parsedTable : 1;
    const next = Math.max(1, Math.min(999, base + delta));
    setTable(String(next));
    setError(null);
  };

  const selectedEntries = menu.filter((m) => (quantities[m.id] ?? 0) > 0);
  const totalItems = selectedEntries.reduce((sum, m) => sum + (quantities[m.id] ?? 0), 0);
  const totalAmount = selectedEntries.reduce((sum, m) => sum + Number(m.price) * (quantities[m.id] ?? 0), 0);
  const trimmedNotes = allergyNotes.trim();
  const hasAllergyAlert = allergens.length > 0 || trimmedNotes.length > 0;
  const orderedAllergens = ALLERGENS.filter((a) => allergens.includes(a.id)).map((a) => a.id);

  const submit = async () => {
    if (inFlight.current) return;
    const tableNumber = Number.parseInt(table, 10);
    const items: CreateOrderItem[] = selectedEntries.map((m) => ({
      menu_item_id: m.id,
      menu_label: m.label,
      quantity: quantities[m.id],
      station: m.station,
    }));
    if (!Number.isFinite(tableNumber) || tableNumber <= 0 || tableNumber > 999) {
      setError('Select or enter a table number between 1 and 999.');
      return;
    }
    if (items.length === 0) {
      setError('Tap at least one dish to add it to the order.');
      return;
    }

    const fingerprint = JSON.stringify([tableNumber, items, orderedAllergens, trimmedNotes, waiterId]);
    if (!requestRef.current || requestRef.current.fingerprint !== fingerprint) {
      requestRef.current = { fingerprint, id: crypto.randomUUID() };
    }

    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    const { error: rpcError } = await supabase.rpc('create_order', {
      p_table_number: tableNumber,
      p_items: items,
      p_request_id: requestRef.current.id,
      p_allergens: orderedAllergens,
      p_allergy_notes: trimmedNotes || null,
      // Only sent when a waiter is picked. Otherwise the server uses the only waiter, or Any Waiter.
      ...(waiterId ? { p_waiter_id: waiterId } : {}),
    });
    inFlight.current = false;
    setSubmitting(false);
    if (rpcError) {
      setError(`Could not send order: ${errorMessage(rpcError)}`);
      return;
    }
    requestRef.current = null;
    onCreated();
  };

  return (
    <div className="modal-backdrop" onMouseDown={() => !inFlight.current && onClose()}>
      <div
        className="modal order-modal-touch order-modal-fit"
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-order-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="modal-header order-touch-header">
          <div>
            <h2 id="new-order-title">New Table Order</h2>
            <p className="muted small order-touch-subtitle">
              Tap a table number, add dishes and drinks, then note any guest allergies.
            </p>
          </div>
          <button
            type="button"
            className="modal-close touch-close-btn"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close"
          >
            ✕
          </button>
        </header>

        <nav className="order-steps" aria-label="Order Steps">
          {(
            [
              ['table', hasValidTable ? `Table ${parsedTable}` : 'Table', null],
              ['menu', 'Menu', totalItems || null],
              ['allergies', 'Allergies', allergens.length + (trimmedNotes ? 1 : 0) || null],
              ['ticket', 'Ticket', totalItems || null],
            ] as [Pane, string, number | null][]
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              className={`order-step${pane === id ? ' active' : ''}${id === 'allergies' && count ? ' alert' : ''}`}
              aria-current={pane === id ? 'step' : undefined}
              onClick={() => setPane(id)}
            >
              {label}
              {count ? <span className="order-step-count">{count}</span> : null}
            </button>
          ))}
        </nav>

        <div className="order-touch-workspace">
          <div className="order-touch-main">
            <section
              className={`order-table-touch-panel order-pane${pane === 'table' ? ' is-active' : ''}`}
              aria-label="Table selection"
            >
              <div className="order-table-touch-top">
                <span className="order-section-label">1. Select Table</span>
                <div className="order-table-stepper">
                  <button
                    type="button"
                    className="touch-step-btn"
                    onClick={() => stepTable(-1)}
                    disabled={hasValidTable && parsedTable <= 1}
                    aria-label="Previous table"
                  >
                    −
                  </button>
                  <label className="order-table-input-box" aria-label="Table number">
                    <span className="order-table-hash">Table #</span>
                    <input
                      inputMode="numeric"
                      placeholder="12"
                      value={table}
                      onChange={(e) => {
                        setTable(e.target.value.replace(/\D/g, '').slice(0, 3));
                        setError(null);
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="touch-step-btn"
                    onClick={() => stepTable(1)}
                    aria-label="Next table"
                  >
                    +
                  </button>
                </div>
              </div>

              <div className="touch-table-grid">
                {TOUCH_TABLES.map((num) => (
                  <button
                    key={num}
                    type="button"
                    className={`touch-table-btn${table === String(num) ? ' active' : ''}`}
                    onClick={() => {
                      setTable(String(num));
                      setError(null);
                      setPane('menu');
                    }}
                  >
                    {num}
                  </button>
                ))}
              </div>
            </section>

            <section
              className={`order-dishes-section order-pane${pane === 'menu' ? ' is-active' : ''}`}
              aria-label="Menu items by station"
            >
              <div className="order-dishes-header">
                <span className="order-section-label">2. Tap Dishes and Drinks to Add</span>
                <span className="muted small order-dishes-hint">Tap a tile again to add more</span>
              </div>

              {menuError && <p className="error-text small">Could not load the menu: {menuError}</p>}
              {!menuLoaded && !menuError && <p className="muted small">Loading Menu…</p>}

              <div className="menu-station-tabs" role="tablist" aria-label="Stations">
                {STATIONS.map((station) => {
                  const stationItems = menu.filter((m) => m.station === station.id);
                  if (stationItems.length === 0) return null;
                  const stationQty = stationItems.reduce((sum, m) => sum + (quantities[m.id] ?? 0), 0);
                  return (
                    <button
                      key={station.id}
                      type="button"
                      role="tab"
                      aria-selected={activeStation === station.id}
                      className={`menu-station-tab${activeStation === station.id ? ' active' : ''}`}
                      onClick={() => setActiveStation(station.id)}
                    >
                      {station.label}
                      <span className={`menu-station-badge${stationQty > 0 ? ' active' : ''}`}>{stationQty}</span>
                    </button>
                  );
                })}
              </div>

              <div className="menu-station-items menu-station-grid" role="tabpanel">
                  {menu
                  .filter((m) => m.station === activeStation)
                  .map((m) => {
                    const qty = quantities[m.id] ?? 0;
                    const limit = maxQuantity(m);
                    const blocked = limit === 0;
                    const hint = stockHint(m, qty);
                    return (
                      <div
                        key={m.id}
                        role="button"
                        tabIndex={blocked ? -1 : 0}
                        aria-disabled={blocked}
                        className={`menu-item touch-dish-card${qty > 0 ? ' selected' : ''}${
                          blocked ? ' blocked' : ''
                        }`}
                        onClick={() => !blocked && setQty(m.id, qty + 1)}
                        onKeyDown={(e) => {
                          if (!blocked && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault();
                            setQty(m.id, qty + 1);
                          }
                        }}
                      >
                        <div className="dish-tile-top">
                          <span className="menu-item-name">{m.label}</span>
                          {hint.tone && <span className={`dish-stock-pill hint-${hint.tone}`}>{hint.text}</span>}
                        </div>
                        <div className="dish-tile-bottom">
                        <span className="dish-price">{formatPeso(m.price)}</span>
                        {!blocked && (
                          <div className="stepper" onClick={(e) => e.stopPropagation()}>
                            {qty > 0 ? (
                              <>
                                <button
                                  type="button"
                                  className="stepper-btn"
                                  onClick={() => setQty(m.id, qty - 1)}
                                  aria-label={`Decrease ${m.label}`}
                                >
                                  −
                                </button>
                                <span className="qty" aria-label={`Quantity ${qty}`}>{qty}</span>
                                <button
                                  type="button"
                                  className="stepper-btn"
                                  onClick={() => setQty(m.id, qty + 1)}
                                  disabled={qty >= limit}
                                  aria-label={`Increase ${m.label}`}
                                >
                                  +
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                className="stepper-add-btn"
                                onClick={() => setQty(m.id, 1)}
                                aria-label={`Add ${m.label}`}
                              >
                                + Add
                              </button>
                            )}
                          </div>
                        )}
                        </div>
                      </div>
                    );
                  })}
              </div>
            </section>

            <section
              className={`order-allergy-section order-pane${pane === 'allergies' ? ' is-active' : ''}`}
              aria-label="Guest allergies"
            >
              <div className="order-dishes-header">
                <span className="order-section-label">3. Guest Allergies</span>
              </div>
              <div className="allergen-chips" role="group" aria-label="Common allergens">
                {ALLERGENS.map((a) => {
                  const on = allergens.includes(a.id);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      className={`allergen-chip${on ? ' active' : ''}`}
                      aria-pressed={on}
                      onClick={() => toggleAllergen(a.id)}
                    >
                      {a.label}
                    </button>
                  );
                })}
              </div>
              <label className="field allergy-notes-field">
                <span>Other Allergies or Dietary Restrictions</span>
                <input
                  className="mgmt-input"
                  maxLength={NOTES_MAX}
                  placeholder="e.g. Sesame allergy, no pork, vegetarian, cook in separate oil"
                  value={allergyNotes}
                  onChange={(e) => {
                    setAllergyNotes(e.target.value);
                    setError(null);
                  }}
                />
              </label>
            </section>
          </div>

          <aside className={`order-ticket-rail${pane === 'ticket' ? ' is-active' : ''}`} aria-label="Live order ticket">
            <div className="order-ticket-rail-header">
              <div>
                <div className="order-ticket-table-title">
                  {hasValidTable ? `Table ${parsedTable}` : 'Select Table'}
                </div>
              </div>
              {totalItems > 0 && (
                <button
                  type="button"
                  className="btn subtle ticket-clear-btn"
                  onClick={() => {
                    setQuantities({});
                    setError(null);
                  }}
                >
                  Clear
                </button>
              )}
            </div>

            {chooseWaiter && (
              <div className="order-waiter-field">
                <label htmlFor="order-waiter-select">Waiter</label>
                <select
                  id="order-waiter-select"
                  className="mgmt-input"
                  value={waiterId}
                  disabled={submitting}
                  onChange={(e) => {
                    setWaiterId(e.target.value);
                    setError(null);
                  }}
                >
                  <option value="">Any Waiter</option>
                  {waiters.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.display_name}
                    </option>
                  ))}
                </select>
                {!waiterId && (
                  <p className="muted small order-waiter-hint">Every waiter&apos;s watch buzzes. The first to accept takes it.</p>
                )}
              </div>
            )}
            {waitersLoaded && !waitersError && waiters.length === 0 && (
              <p className="error-text small order-waiter-hint">Add a waiter on the Watch Codes page before sending orders.</p>
            )}

            {hasAllergyAlert && (
              <div className="allergy-alert compact" role="note">
                <strong>Allergy Alert</strong>
                <span>
                  {[...orderedAllergens.map((a) => ALLERGEN_LABEL[a]), trimmedNotes].filter(Boolean).join(' · ')}
                </span>
              </div>
            )}

            <div className="order-ticket-rail-body">
              {selectedEntries.length > 0 ? (
                <ul className="order-ticket-list">
                  {selectedEntries.map((m) => {
                    const qty = quantities[m.id] ?? 0;
                    return (
                      <li key={m.id} className="order-ticket-row">
                        <div className="order-ticket-row-info">
                          <span className="order-ticket-row-name">{m.label}</span>
                          <span className="order-ticket-row-price">{formatPeso(Number(m.price) * qty)}</span>
                        </div>
                        <div className="stepper">
                          <button
                            type="button"
                            className="stepper-btn"
                            onClick={() => setQty(m.id, qty - 1)}
                            aria-label={`Decrease ${m.label}`}
                          >
                            −
                          </button>
                          <span className="qty" aria-label={`Quantity ${qty}`}>{qty}</span>
                          <button
                            type="button"
                            className="stepper-btn"
                            onClick={() => setQty(m.id, qty + 1)}
                            disabled={qty >= maxQuantity(m)}
                            aria-label={`Increase ${m.label}`}
                          >
                            +
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="order-ticket-empty-state">
                  <p className="order-ticket-empty-title">No Dishes Added Yet</p>
                  <p className="muted small">
                    Tap any dish on the left to add it to{' '}
                    {hasValidTable ? `Table ${parsedTable}'s` : 'this'} ticket.
                  </p>
                </div>
              )}
            </div>

            {error && <p className="error-text small ticket-error">{error}</p>}

            <div className="order-ticket-total">
              <span>Total</span>
              <strong>{formatPeso(totalAmount)}</strong>
            </div>

            <div className="order-ticket-rail-footer">
              <button
                type="button"
                className="btn subtle touch-cancel-btn"
                onClick={onClose}
                disabled={submitting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn primary touch-send-btn"
                onClick={() => void submit()}
                disabled={submitting || totalItems === 0 || !hasValidTable}
              >
                {submitting
                  ? 'Sending to Kitchen…'
                  : totalItems > 0
                    ? `Send to Kitchen (${totalItems})`
                    : 'Select Dishes to Send'}
              </button>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
