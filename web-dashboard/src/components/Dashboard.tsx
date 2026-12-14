import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { errorMessage, supabase } from '../supabase';
import type { Order, OrderStatus, Profile } from '../types';
import { useLiveOrders, type LiveStatus } from '../useLiveOrders';
import { STATION_LABEL, UNACKNOWLEDGED_TIMEOUT_SECONDS, formatPeso, isLowStock } from '../menu';
import { useIngredients } from '../useCatalog';
import { useWaiters } from '../useWaiters';
import { elapsedSeconds, formatClock, formatDuration, orderLabel, toMillis } from '../time';
import { OrderCard } from './OrderCard';
import { NewOrderModal } from './NewOrderModal';
import { BrandLogo } from './BrandLogo';
import { ConfirmModal } from './ConfirmModal';
import { FloatingRefreshButton } from './FloatingRefreshButton';
import { allergySummary } from './OrderCard';
import { ReservationsView } from './ReservationsView';
import { SalesView } from './SalesView';
import { InventoryView } from './InventoryView';
import { MenuView } from './MenuView';
import { StationView } from './StationView';
import { WatchCodesView } from './WatchCodesView';

type ViewFilter = 'all' | 'active' | OrderStatus;
type Section = 'orders' | 'reservations' | 'sales' | 'inventory' | 'menu' | 'watch';

const SECTIONS: { id: Section; label: string }[] = [
  { id: 'orders', label: 'Orders' },
  { id: 'reservations', label: 'Reservations' },
  { id: 'sales', label: 'Sales' },
  { id: 'inventory', label: 'Inventory' },
  { id: 'menu', label: 'Menu & Prices' },
  { id: 'watch', label: 'Watch Codes' },
];

const COLUMNS: { status: OrderStatus; title: string; empty: string }[] = [
  { status: 'preparing', title: 'Preparing', empty: 'No Orders in Kitchen' },
  { status: 'ready', title: 'Ready', empty: 'No Orders Waiting for Waiter' },
  { status: 'acknowledged', title: 'Acknowledged', empty: 'No Acknowledged Orders' },
  { status: 'picked_up', title: 'Picked Up', empty: 'No Recent Pickups' },
];

const LIVE_LABEL: Record<LiveStatus, string> = {
  connecting: 'Connecting',
  live: 'Live',
  reconnecting: 'Reconnecting',
  offline: 'Offline',
};

export function Dashboard({ profile }: { profile: Profile }) {
  const { orders, status, syncError, loaded, refreshing, refresh, forceRefresh } = useLiveOrders(true);
  const [now, setNow] = useState(() => Date.now());
  const [viewFilter, setViewFilter] = useState<ViewFilter>('all');
  const [showNewOrder, setShowNewOrder] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<Order | null>(null);
  const [cancelModalError, setCancelModalError] = useState<string | null>(null);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({});
  const canControl = profile.role === 'controller';
  const isWaiter = profile.role === 'waiter';
  const isKitchen = profile.role === 'kitchen';
  const [section, setSection] = useState<Section>('orders');
  const { ingredients } = useIngredients();
  const lowStock = useMemo(() => ingredients.filter(isLowStock), [ingredients]);
  const waiters = useWaiters(canControl);
  const reloadWaiters = waiters.reload;
  const lastWaiterReload = useRef(0);

  // Waiters may have been added, renamed or removed on the Watch Codes page.
  useEffect(() => {
    if (section === 'orders') void reloadWaiters();
  }, [section, reloadWaiters]);

  // An order for a waiter added on another screen: fetch the names again (at most once a minute).
  useEffect(() => {
    if (!canControl || !waiters.loaded) return;
    const unknown = orders.some((o) => o.assigned_waiter_id && !waiters.nameById.has(o.assigned_waiter_id));
    if (unknown && Date.now() - lastWaiterReload.current > 60_000) {
      lastWaiterReload.current = Date.now();
      void reloadWaiters();
    }
  }, [orders, canControl, waiters.loaded, waiters.nameById, reloadWaiters]);

  /**
   * The waiter shown on an order card (Controller only). With one waiter every order is theirs, so
   * names appear once there are several, plus Any Waiter and removed waiters' orders.
   */
  const waiterTagFor = (order: Order): { name: string; any: boolean } | undefined => {
    if (!canControl || !waiters.loaded) return undefined;
    if (!order.assigned_waiter_id) return { name: 'Any Waiter', any: true };
    const name = waiters.nameById.get(order.assigned_waiter_id);
    if (!name) return undefined;
    const isActive = waiters.active.some((w) => w.id === order.assigned_waiter_id);
    if (waiters.active.length > 1 || !isActive) return { name, any: false };
    return undefined;
  };

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const grouped = useMemo(() => {
    const byStatus: Record<string, Order[]> = {};
    for (const column of COLUMNS) byStatus[column.status] = [];
    for (const order of orders) {
      // Waiters (like on the phone app) don't see orders assigned to another waiter.
      if (isWaiter && order.assigned_waiter_id && order.assigned_waiter_id !== profile.id) continue;
      byStatus[order.status]?.push(order);
    }
    return byStatus;
  }, [orders, isWaiter, profile.id]);

  const overdueOrders = useMemo(
    () =>
      grouped.ready.filter(
        (order) => elapsedSeconds(order.ready_at, now) >= UNACKNOWLEDGED_TIMEOUT_SECONDS,
      ),
    [grouped.ready, now],
  );

  const visibleColumns = useMemo(() => {
    if (viewFilter === 'all') return COLUMNS;
    if (viewFilter === 'active') return COLUMNS.filter((c) => c.status !== 'picked_up');
    return COLUMNS.filter((c) => c.status === viewFilter);
  }, [viewFilter]);

  const activeTotal =
    grouped.preparing.length + grouped.ready.length + grouped.acknowledged.length;

  const cancelOrder = async (orderId: string) => {
    setPending((p) => ({ ...p, [orderId]: true }));
    setCancelModalError(null);
    setCardErrors(({ [orderId]: _removed, ...rest }) => rest);
    const { error } = await supabase.rpc('cancel_order', { p_order_id: orderId });
    setPending(({ [orderId]: _removed, ...rest }) => rest);
    if (error) {
      const msg = `Cancel Failed: ${errorMessage(error)}`;
      setCancelModalError(msg);
      setCardErrors((e) => ({ ...e, [orderId]: msg }));
      return;
    }
    setCancelTarget(null);
    refresh(0);
  };

  /** Waiter steps: Ready → Acknowledge, Acknowledged → Mark Picked Up. */
  const runWaiterStep = async (orderId: string, rpc: 'acknowledge_order' | 'mark_order_picked_up') => {
    setPending((p) => ({ ...p, [orderId]: true }));
    setCardErrors(({ [orderId]: _removed, ...rest }) => rest);
    const { error } = await supabase.rpc(rpc, { p_order_id: orderId });
    setPending(({ [orderId]: _removed, ...rest }) => rest);
    if (error) {
      const action = rpc === 'acknowledge_order' ? 'Acknowledge' : 'Pickup';
      setCardErrors((e) => ({ ...e, [orderId]: `${action} Failed: ${errorMessage(error)}` }));
      return;
    }
    refresh(0);
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    setSignOutError(null);
    // This browser only. The default ('global') also ends the account's sessions on every
    // other screen, phone and watch, which then silently stop receiving orders.
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    setSigningOut(false);
    if (error) {
      setSignOutError(errorMessage(error));
      return;
    }
    setConfirmSignOut(false);
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.();
  };

  // 'app': full screen started from our button (we can exit it). 'browser': the browser's own full
  // screen (F11), which a page cannot exit, so the button is hidden then. 'off': normal window.
  const [fullscreenMode, setFullscreenMode] = useState<'off' | 'app' | 'browser'>('off');
  useEffect(() => {
    const update = () => {
      if (document.fullscreenElement) setFullscreenMode('app');
      else if (
        window.matchMedia('(display-mode: fullscreen)').matches ||
        (window.innerHeight >= window.screen.height - 1 && window.innerWidth >= window.screen.width - 1)
      )
        setFullscreenMode('browser');
      else setFullscreenMode('off');
    };
    update();
    document.addEventListener('fullscreenchange', update);
    window.addEventListener('resize', update);
    return () => {
      document.removeEventListener('fullscreenchange', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  /** Scrolls to an order's card and flashes it; switches the board filter if the card is hidden. */
  const focusOrder = (orderId: string) => {
    const visibleFilters: ViewFilter[] = ['all', 'active', 'ready'];
    if (!visibleFilters.includes(viewFilter)) setViewFilter('ready');
    window.setTimeout(() => {
      const card = document.getElementById(`order-card-${orderId}`);
      if (!card) return;
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      card.classList.remove('card-flash');
      void card.offsetWidth; // restart the animation
      card.classList.add('card-flash');
      window.setTimeout(() => card.classList.remove('card-flash'), 1800);
    }, 60);
  };

  const filterTabs: { id: ViewFilter; label: string; count: number }[] = [
    { id: 'all', label: 'All Columns', count: orders.length },
    { id: 'active', label: 'Active Only', count: activeTotal },
    { id: 'preparing', label: 'Preparing', count: grouped.preparing.length },
    { id: 'ready', label: 'Ready', count: grouped.ready.length },
    { id: 'acknowledged', label: 'Acknowledged', count: grouped.acknowledged.length },
    { id: 'picked_up', label: 'Picked Up', count: grouped.picked_up.length },
  ];

  return (
    <div className="dashboard">
      <header className="topbar">
        {canControl ? (
          <nav className="section-nav topbar-sections" aria-label="Dashboard Sections">
            {SECTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`section-tab${section === s.id ? ' active' : ''}`}
                aria-current={section === s.id ? 'page' : undefined}
                onClick={() => setSection(s.id)}
              >
                {s.label}
                {s.id === 'inventory' && lowStock.length > 0 && (
                  <span
                    className="section-tab-alert"
                    title={`${lowStock.length} ${lowStock.length === 1 ? 'ingredient is' : 'ingredients are'} low on stock`}
                    aria-label={`${lowStock.length} low on stock`}
                  >
                    {lowStock.length}
                  </span>
                )}
              </button>
            ))}
          </nav>
        ) : (
          <div className="topbar-brand-block">
            <span className="topbar-logo" aria-hidden="true">
              <BrandLogo />
            </span>
            <span className="topbar-brand-name">KitchenSync 360</span>
          </div>
        )}

        <span className="clock">
          {status !== 'live' && (
            <span className={`status-badge status-${status}`} title={syncError ?? undefined}>
              <span className="status-dot" />
              {LIVE_LABEL[status]}
            </span>
          )}
          <span className="clock-time">
            {/* "December 8, 2026 Tuesday"; "Dec 8, 2026 Tue" when space is tight. */}
            <span className="clock-date clock-date-full">
              {`${new Date(now).toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' })} ${new Date(now).toLocaleDateString([], { weekday: 'long' })}`}
            </span>
            <span className="clock-date clock-date-short">
              {`${new Date(now).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })} ${new Date(now).toLocaleDateString([], { weekday: 'short' })}`}
            </span>
            <span className="clock-sep" aria-hidden="true">·</span>
            <span className="clock-hm">
              {new Date(now).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
            </span>
          </span>
        </span>

        <div className="topbar-actions">
          {canControl && (
            <button className="btn primary" onClick={() => setShowNewOrder(true)}>
              + New Order
            </button>
          )}
          {fullscreenMode !== 'browser' && (
            <button className="btn subtle" onClick={toggleFullscreen}>
              {fullscreenMode === 'app' ? 'Exit Full Screen' : 'Full Screen'}
            </button>
          )}
          <button
            className="btn subtle"
            onClick={() => {
              setSignOutError(null);
              setConfirmSignOut(true);
            }}
            title={`Signed In as ${profile.email}`}
          >
            Sign Out
          </button>
        </div>
      </header>

      {section === 'orders' && !isKitchen && (
        <div className="board-filter-bar">
          <nav className="filter-tabs board-filters" aria-label="Board View Filter">
            {filterTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`filter-tab filter-tab-${tab.id}${viewFilter === tab.id ? ' active' : ''}`}
                onClick={() => setViewFilter(tab.id)}
              >
                <span>{tab.label}</span>
                <span className="filter-tab-count">{tab.count}</span>
              </button>
            ))}
          </nav>
        </div>
      )}

      {syncError && (
        <div className="banner warn" role="status">
          <div className="alert-headline">
            <span className="alert-dot warn" aria-hidden="true" />
            <strong className="alert-title">Connection Issue — Retrying Automatically</strong>
            <span className="alert-subtitle">{syncError}</span>
          </div>
          <button
            type="button"
            className="btn alert-retry-btn"
            disabled={refreshing}
            onClick={() => void forceRefresh()}
          >
            {refreshing ? 'Retrying…' : 'Retry Now'}
          </button>
        </div>
      )}

      {section === 'orders' && !isKitchen && overdueOrders.length > 0 && (
        <div className="banner danger alert-overdue" role="alert">
          <div className="alert-overdue-text">
            <span className="alert-overdue-icon" aria-hidden="true">!</span>
            <div>
              <strong className="alert-overdue-title">
                {overdueOrders.length === 1
                  ? isWaiter
                    ? '1 Order Ready to Serve'
                    : '1 Order Ready, No Waiter Yet'
                  : isWaiter
                    ? `${overdueOrders.length} Orders Ready to Serve`
                    : `${overdueOrders.length} Orders Ready, No Waiter Yet`}
              </strong>
            </div>
          </div>
          <div className="alert-chips">
            {[...overdueOrders]
              .sort((x, y) => elapsedSeconds(y.ready_at, now) - elapsedSeconds(x.ready_at, now))
              .map((o) => (
                <button
                  key={o.id}
                  type="button"
                  className="alert-chip alert-chip-action"
                  onClick={() => focusOrder(o.id)}
                  title={`Show Table ${o.table_number} on the board`}
                >
                  <span className="alert-chip-table">Table {o.table_number}</span>
                </button>
              ))}
          </div>
          {viewFilter !== 'ready' && (
            <button type="button" className="btn alert-jump-btn" onClick={() => setViewFilter('ready')}>
              Show Ready Orders ({grouped.ready.length})
            </button>
          )}
        </div>
      )}

      {section === 'reservations' && <ReservationsView />}
      {section === 'sales' && <SalesView />}
      {section === 'inventory' && <InventoryView />}
      {section === 'menu' && <MenuView />}
      {section === 'watch' && <WatchCodesView />}

      {isKitchen && <StationView orders={orders} now={now} onChanged={() => refresh(0)} />}

      {section === 'orders' && !isKitchen && (
      <main
        className="board"
        style={{ '--cols': visibleColumns.length } as CSSProperties}
      >
        {visibleColumns.map((column) => {
          const list = grouped[column.status] ?? [];
          const isSingleColumnView = visibleColumns.length === 1;
          return (
            <section
              key={column.status}
              className={`column column-${column.status}${isSingleColumnView ? ' column-single' : ''}`}
            >
              <header className="column-header">
                <h2 className="column-title">{column.title}</h2>
                <span className="column-count">{list.length}</span>
              </header>

              <div className="column-body">
                {!loaded ? (
                  <p className="empty-column">Loading Orders…</p>
                ) : list.length === 0 ? (
                  <p className="empty-column">{column.empty}</p>
                ) : (
                  list.map((order) => (
                    <OrderCard
                      key={order.id}
                      order={order}
                      now={now}
                      canControl={canControl}
                      pending={!!pending[order.id]}
                      error={cardErrors[order.id]}
                      waiter={waiterTagFor(order)}
                      onCancel={() => {
                        setCancelModalError(null);
                        setCancelTarget(order);
                      }}
                      waiterAction={
                        !isWaiter
                          ? undefined
                          : order.status === 'ready'
                            ? {
                                label: 'Acknowledge',
                                busyLabel: 'Acknowledging…',
                                tone: 'primary',
                                onClick: () => void runWaiterStep(order.id, 'acknowledge_order'),
                              }
                            : order.status === 'acknowledged'
                              ? {
                                  label: 'Mark Picked Up',
                                  busyLabel: 'Saving…',
                                  tone: 'blue',
                                  onClick: () => void runWaiterStep(order.id, 'mark_order_picked_up'),
                                }
                              : undefined
                      }
                    />
                  ))
                )}
              </div>
            </section>
          );
        })}
      </main>
      )}

      {showNewOrder && (
        <NewOrderModal
          onClose={() => setShowNewOrder(false)}
          onCreated={() => {
            setShowNewOrder(false);
            refresh(0);
          }}
        />
      )}

      {cancelTarget && (() => {
        const totalQty = cancelTarget.order_items.reduce((sum, item) => sum + item.quantity, 0);
        const statusLabel =
          cancelTarget.status === 'preparing'
            ? 'Preparing'
            : cancelTarget.status === 'ready'
              ? 'Ready'
              : 'Acknowledged';
        let timingLabel = 'Elapsed';
        let timingValue = formatDuration(elapsedSeconds(cancelTarget.created_at, now));
        if (cancelTarget.status === 'ready') {
          timingLabel = 'Waiting';
          timingValue = formatDuration(elapsedSeconds(cancelTarget.ready_at, now));
        } else if (cancelTarget.status === 'acknowledged') {
          const readyMs = toMillis(cancelTarget.ready_at);
          const ackMs = toMillis(cancelTarget.acknowledged_at);
          const ackSec =
            readyMs !== null && ackMs !== null ? Math.max(0, Math.round((ackMs - readyMs) / 1000)) : null;
          timingLabel = 'Waiter Ack';
          timingValue = ackSec !== null ? `${formatDuration(ackSec)}` : 'Confirmed';
        }
        const statusImpact =
          cancelTarget.status === 'preparing'
            ? cancelTarget.order_items.every((i) => i.status === 'pending')
              ? 'Removes this ticket from the kitchen displays and returns its ingredients to stock.'
              : 'Removes this ticket from the kitchen displays. Cooking already started, so ingredients stay deducted.'
            : cancelTarget.status === 'ready'
              ? 'Clears the active ready alert from the waiter phone and paired Wear OS watch.'
              : 'The waiter already acknowledged this alert. Notify them directly if items were already plated.';

        return (
          <ConfirmModal
            title={`Cancel Table ${cancelTarget.table_number}`}
            subtitle={`Order ${orderLabel(cancelTarget.order_number)} · Placed ${formatClock(cancelTarget.created_at)}`}
            confirmLabel={pending[cancelTarget.id] ? 'Canceling…' : 'Yes, Cancel Order'}
            cancelLabel="Keep Order"
            tone="danger"
            busy={!!pending[cancelTarget.id]}
            error={cancelModalError}
            onCancel={() => {
              if (!pending[cancelTarget.id]) {
                setCancelModalError(null);
                setCancelTarget(null);
              }
            }}
            onConfirm={() => void cancelOrder(cancelTarget.id)}
          >
            <div className="confirm-summary-card">
              <div className="confirm-meta-grid confirm-meta-3">
                <div className="confirm-meta-cell">
                  <span className="confirm-meta-label">Status</span>
                  <span className={`confirm-meta-value status-text-${cancelTarget.status}`}>
                    {statusLabel}
                  </span>
                </div>
                <div className="confirm-meta-cell">
                  <span className="confirm-meta-label">Items</span>
                  <span className="confirm-meta-value">
                    {totalQty} · {formatPeso(cancelTarget.total_amount)}
                  </span>
                </div>
                <div className="confirm-meta-cell">
                  <span className="confirm-meta-label">{timingLabel}</span>
                  <span className="confirm-meta-value">{timingValue}</span>
                </div>
              </div>

              <ul className="confirm-items">
                {cancelTarget.order_items.map((item) => (
                  <li key={item.id} className="confirm-item-row">
                    <span className="qty">{item.quantity}×</span>
                    <span className="confirm-item-name">{item.menu_label}</span>
                    <span className={`item-meta ${item.status}`}>
                      {STATION_LABEL[item.station] ?? item.station} ·{' '}
                      {item.status === 'ready'
                        ? 'Ready'
                        : item.status === 'preparing'
                          ? 'Preparing'
                          : 'Pending'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {allergySummary(cancelTarget) && (
              <div className="allergy-alert compact" role="note">
                <strong>Allergy Alert</strong>
                <span>{allergySummary(cancelTarget)}</span>
              </div>
            )}

            <div className="confirm-notice danger">
              <strong>Action Cannot Be Undone</strong>
              <span>{statusImpact}</span>
            </div>
          </ConfirmModal>
        );
      })()}

      {confirmSignOut && (
        <ConfirmModal
          className="confirm-formal"
          icon={
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <path d="M16 17l5-5-5-5" />
              <path d="M21 12H9" />
            </svg>
          }
          title="Sign Out"
          subtitle="Live updates and order controls on this screen will stop until you sign back in."
          confirmLabel={signingOut ? 'Signing Out…' : 'Sign Out'}
          cancelLabel="Stay Signed In"
          tone="primary"
          busy={signingOut}
          error={signOutError}
          onCancel={() => {
            if (!signingOut) {
              setSignOutError(null);
              setConfirmSignOut(false);
            }
          }}
          onConfirm={() => void handleSignOut()}
        >
          <dl className="confirm-details">
            <div>
              <dt>Account</dt>
              <dd>{profile.display_name}</dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd>{profile.email}</dd>
            </div>
            <div>
              <dt>Role</dt>
              <dd>{profile.role.charAt(0).toUpperCase() + profile.role.slice(1)}</dd>
            </div>
            <div>
              <dt>Connection</dt>
              <dd>
                <span className={`confirm-dot ${status === 'live' ? 'ok' : 'warn'}`} aria-hidden="true" />
                {LIVE_LABEL[status]}
              </dd>
            </div>
            <div>
              <dt>Open Orders</dt>
              <dd>
                {grouped.preparing.length} Preparing · {grouped.ready.length} Ready · {grouped.acknowledged.length}{' '}
                Acknowledged
              </dd>
            </div>
          </dl>

          {overdueOrders.length > 0 && (
            <p className="confirm-formal-notice">
              {overdueOrders.length === 1
                ? '1 ready order is still waiting for a waiter.'
                : `${overdueOrders.length} ready orders are still waiting for a waiter.`}
            </p>
          )}
        </ConfirmModal>
      )}

      <FloatingRefreshButton refreshing={refreshing} onRefresh={() => void forceRefresh()} />
    </div>
  );
}
