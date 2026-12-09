import { useMemo, useState } from 'react';
import { supabase } from '../supabase';
import { STATION_LABEL, formatPeso } from '../menu';
import type { Station } from '../types';
import { useLiveQuery } from '../useLiveQuery';

type Bucket = 'day' | 'week' | 'month';
type ItemRange = 'today' | 'week' | 'month' | 'custom';
type CategoryFilter = 'all' | 'food' | 'beverage';

interface ReportRow {
  period_start: string;
  transactions: number;
  items_sold: number;
  revenue: number;
}

interface ItemRow {
  menu_item_id: string;
  menu_label: string;
  station: Station;
  category: 'food' | 'beverage';
  quantity: number;
  revenue: number;
}

const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Manila';
const EMPTY_REPORT: ReportRow[] = [];
const EMPTY_ITEMS: ItemRow[] = [];

const BUCKETS: { id: Bucket; label: string; current: string; previous: string; count: number }[] = [
  { id: 'day', label: 'Daily', current: 'Today', previous: 'Yesterday', count: 14 },
  { id: 'week', label: 'Weekly', current: 'This Week', previous: 'Last Week', count: 12 },
  { id: 'month', label: 'Monthly', current: 'This Month', previous: 'Last Month', count: 12 },
];

/** Local midnight at the start of the bucket containing `date` (weeks start Monday, like Postgres). */
function startOf(bucket: Bucket, date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  if (bucket === 'week') d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  if (bucket === 'month') d.setDate(1);
  return d;
}

function addBuckets(bucket: Bucket, date: Date, n: number): Date {
  const d = new Date(date);
  if (bucket === 'day') d.setDate(d.getDate() + n);
  if (bucket === 'week') d.setDate(d.getDate() + 7 * n);
  if (bucket === 'month') d.setMonth(d.getMonth() + n);
  return d;
}

function isoDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function periodLabel(bucket: Bucket, iso: string, long = false): string {
  const d = new Date(`${iso}T00:00`);
  if (bucket === 'month') return d.toLocaleDateString([], { month: long ? 'long' : 'short', year: 'numeric' });
  if (bucket === 'week') {
    const end = addBuckets('day', d, 6);
    const fmt: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
    return long
      ? `${d.toLocaleDateString([], fmt)} – ${end.toLocaleDateString([], fmt)}`
      : `Wk ${d.toLocaleDateString([], fmt)}`;
  }
  return d.toLocaleDateString([], long ? { weekday: 'short', month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric' });
}

const compactPeso = new Intl.NumberFormat('en-PH', {
  style: 'currency',
  currency: 'PHP',
  notation: 'compact',
  maximumFractionDigits: 1,
});

function delta(current: number, previous: number): { text: string; tone: 'up' | 'down' | 'flat' } | null {
  if (previous === 0) return current === 0 ? null : { text: 'New', tone: 'up' };
  const pct = ((current - previous) / previous) * 100;
  if (Math.abs(pct) < 0.5) return { text: 'No Change', tone: 'flat' };
  return { text: `${pct > 0 ? '▲' : '▼'} ${Math.abs(pct).toFixed(0)}%`, tone: pct > 0 ? 'up' : 'down' };
}

export function SalesView() {
  const [bucket, setBucket] = useState<Bucket>('day');
  const config = BUCKETS.find((b) => b.id === bucket)!;

  // Re-evaluated each render, so "today" rolls over at midnight.
  const currentStart = startOf(bucket, new Date());
  const rangeStart = addBuckets(bucket, currentStart, -(config.count - 1));
  const rangeEnd = addBuckets(bucket, currentStart, 1);

  const { data: report, error: reportError, loaded: reportLoaded } = useLiveQuery<ReportRow[]>(
    ['orders'],
    () =>
      supabase.rpc('sales_report', {
        p_from: rangeStart.toISOString(),
        p_to: rangeEnd.toISOString(),
        p_bucket: bucket,
        p_time_zone: TIME_ZONE,
      }),
    EMPTY_REPORT,
    `${bucket}:${isoDay(rangeStart)}`,
  );

  // Fill empty periods with zeros so the chart has one bar per period.
  const series = useMemo(() => {
    const byDay = new Map(report.map((r) => [r.period_start, r]));
    return Array.from({ length: config.count }, (_, i) => {
      const start = isoDay(addBuckets(bucket, rangeStart, i));
      const row = byDay.get(start);
      return {
        period_start: start,
        transactions: Number(row?.transactions ?? 0),
        items_sold: Number(row?.items_sold ?? 0),
        revenue: Number(row?.revenue ?? 0),
      };
    });
    // rangeStart is derived from bucket + date; the report identity changes when either does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, bucket, config.count]);

  const current = series[series.length - 1];
  const previous = series[series.length - 2];
  const totals = series.reduce(
    (acc, r) => ({
      revenue: acc.revenue + r.revenue,
      transactions: acc.transactions + r.transactions,
      items: acc.items + r.items_sold,
    }),
    { revenue: 0, transactions: 0, items: 0 },
  );

  const kpis = [
    { label: `Revenue · ${config.current}`, value: formatPeso(current?.revenue ?? 0), d: delta(current?.revenue ?? 0, previous?.revenue ?? 0) },
    { label: `Transactions · ${config.current}`, value: String(current?.transactions ?? 0), d: delta(current?.transactions ?? 0, previous?.transactions ?? 0) },
    {
      label: 'Average per Transaction',
      value: formatPeso(current && current.transactions > 0 ? current.revenue / current.transactions : 0),
      d: null,
    },
    { label: `Items Sold · ${config.current}`, value: String(current?.items_sold ?? 0), d: delta(current?.items_sold ?? 0, previous?.items_sold ?? 0) },
  ];

  return (
    <section className="mgmt-view" aria-labelledby="sales-title">
      <header className="mgmt-header">
        <div>
          <h1 id="sales-title" className="mgmt-title">Sales</h1>
          <p className="muted small">
            Every order that was not canceled counts as one transaction. Times are in {TIME_ZONE}.
          </p>
        </div>
        <div className="filter-tabs" role="tablist" aria-label="Report Period">
          {BUCKETS.map((b) => (
            <button
              key={b.id}
              type="button"
              role="tab"
              aria-selected={bucket === b.id}
              className={`filter-tab${bucket === b.id ? ' active' : ''}`}
              onClick={() => setBucket(b.id)}
            >
              {b.label}
            </button>
          ))}
        </div>
      </header>

      <div className="kpi-row kpi-row-4">
        {kpis.map((k) => (
          <div key={k.label} className="kpi">
            <span className="kpi-label">{k.label}</span>
            <span className="kpi-value">{k.value}</span>
            {k.d ? (
              <span className={`kpi-delta ${k.d.tone}`}>
                {k.d.text} <span className="muted">vs {config.previous}</span>
              </span>
            ) : (
              <span className="kpi-delta flat muted">&nbsp;</span>
            )}
          </div>
        ))}
      </div>

      {reportError && <p className="error-text small">Could not load sales: {reportError}</p>}

      <div className="mgmt-panel">
        <div className="chart-head">
          <h2 className="mgmt-panel-title">
            {config.label} Revenue · Last {config.count} {bucket === 'day' ? 'Days' : bucket === 'week' ? 'Weeks' : 'Months'}
          </h2>
          <span className="muted small">
            {formatPeso(totals.revenue)} from {totals.transactions} transactions · {totals.items} items
          </span>
        </div>
        {reportLoaded ? <RevenueChart bucket={bucket} rows={series} /> : <p className="empty-column">Loading Sales…</p>}

        <details className="table-toggle">
          <summary>Show as Table</summary>
          <table className="mgmt-table compact">
            <thead>
              <tr>
                <th>Period</th>
                <th className="num">Transactions</th>
                <th className="num">Items Sold</th>
                <th className="num">Revenue</th>
              </tr>
            </thead>
            <tbody>
              {[...series].reverse().map((r) => (
                <tr key={r.period_start}>
                  <td>{periodLabel(bucket, r.period_start, true)}</td>
                  <td className="num tabular">{r.transactions}</td>
                  <td className="num tabular">{r.items_sold}</td>
                  <td className="num tabular">{formatPeso(r.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </div>

      <ItemsSold />
    </section>
  );
}

/** A tidy gridline step (1, 2, 2.5 or 5 × 10^n) giving about four gridlines. */
function niceStep(max: number): number {
  if (max <= 0) return 1000;
  const raw = max / 4;
  const magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
  const multiple = [1, 2, 2.5, 5, 10].find((m) => raw / magnitude <= m) ?? 10;
  return multiple * magnitude;
}

function RevenueChart({ bucket, rows }: { bucket: Bucket; rows: ReportRow[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const width = 920;
  const height = 240;
  const pad = { top: 14, right: 12, bottom: 28, left: 62 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const max = Math.max(...rows.map((r) => r.revenue), 0);
  const step = niceStep(max);
  const top = Math.max(step * 4, step * Math.ceil(max / step));
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const slot = plotW / rows.length;
  const barW = Math.min(36, slot * 0.62);
  const y = (v: number) => pad.top + plotH - (v / top) * plotH;
  const labelEvery = rows.length > 12 ? 2 : 1;
  const hovered = hover !== null ? rows[hover] : null;

  return (
    <div className="chart-wrap" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${width} ${height}`} className="chart-svg" role="img" aria-label={`${bucket} revenue bar chart`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} className={t === 0 ? 'chart-baseline' : 'chart-grid'} />
            <text x={pad.left - 8} y={y(t)} className="chart-axis" textAnchor="end" dominantBaseline="middle">
              {compactPeso.format(t)}
            </text>
          </g>
        ))}
        {rows.map((r, i) => {
          const cx = pad.left + slot * i + slot / 2;
          const h = Math.max(0, y(0) - y(r.revenue));
          const r4 = Math.min(4, h / 2, barW / 2);
          const x0 = cx - barW / 2;
          const yTop = y(0) - h;
          return (
            <g key={r.period_start}>
              {h > 0 && (
                <path
                  className={`chart-bar${hover === i ? ' hover' : ''}`}
                  d={`M${x0},${y(0)} V${yTop + r4} Q${x0},${yTop} ${x0 + r4},${yTop} H${x0 + barW - r4} Q${x0 + barW},${yTop} ${x0 + barW},${yTop + r4} V${y(0)} Z`}
                />
              )}
              {i % labelEvery === (rows.length - 1) % labelEvery && (
                <text x={cx} y={height - 8} className="chart-axis" textAnchor="middle">
                  {periodLabel(bucket, r.period_start)}
                </text>
              )}
              {/* Hit target spans the whole slot, larger than the bar. */}
              <rect
                x={pad.left + slot * i}
                y={pad.top}
                width={slot}
                height={plotH}
                fill="transparent"
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                tabIndex={0}
                aria-label={`${periodLabel(bucket, r.period_start, true)}: ${formatPeso(r.revenue)}, ${r.transactions} transactions`}
              />
            </g>
          );
        })}
      </svg>
      {hovered && hover !== null && (
        <div
          className="chart-tooltip"
          style={{
            left: `${((pad.left + slot * hover + slot / 2) / width) * 100}%`,
          }}
        >
          <strong>{periodLabel(bucket, hovered.period_start, true)}</strong>
          <span>Revenue {formatPeso(hovered.revenue)}</span>
          <span>{hovered.transactions} Transactions · {hovered.items_sold} Items</span>
        </div>
      )}
    </div>
  );
}

function ItemsSold() {
  const todayIso = isoDay(new Date());
  const [range, setRange] = useState<ItemRange>('today');
  const [from, setFrom] = useState(isoDay(addBuckets('day', new Date(), -6)));
  const [to, setTo] = useState(todayIso);
  const [category, setCategory] = useState<CategoryFilter>('all');

  const now = new Date();
  const [start, end] =
    range === 'custom'
      ? [new Date(`${from}T00:00`), addBuckets('day', new Date(`${to}T00:00`), 1)]
      : range === 'week'
        ? [startOf('week', now), addBuckets('day', startOf('day', now), 1)]
        : range === 'month'
          ? [startOf('month', now), addBuckets('day', startOf('day', now), 1)]
          : [startOf('day', now), addBuckets('day', startOf('day', now), 1)];
  const validRange = !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && start < end;

  const { data, error, loaded } = useLiveQuery<ItemRow[]>(
    ['orders'],
    () =>
      validRange
        ? supabase.rpc('sales_item_summary', { p_from: start.toISOString(), p_to: end.toISOString() })
        : Promise.resolve({ data: [], error: null }),
    EMPTY_ITEMS,
    `${isoDay(start)}:${isoDay(end)}`,
  );

  const rows = data
    .map((r) => ({ ...r, quantity: Number(r.quantity), revenue: Number(r.revenue) }))
    .filter((r) => category === 'all' || r.category === category);
  const sold = rows.filter((r) => r.quantity > 0);
  const maxQty = Math.max(1, ...rows.map((r) => r.quantity));
  const totalQty = rows.reduce((s, r) => s + r.quantity, 0);
  const totalRevenue = rows.reduce((s, r) => s + r.revenue, 0);
  const best = sold[0];
  const least = rows.length > 1 ? rows[rows.length - 1] : undefined;

  const ranges: { id: ItemRange; label: string }[] = [
    { id: 'today', label: 'Today' },
    { id: 'week', label: 'This Week' },
    { id: 'month', label: 'This Month' },
    { id: 'custom', label: 'Custom Dates' },
  ];

  return (
    <>
      <div className="mgmt-section-head">
        <div>
          <h2 className="mgmt-subtitle">Items Sold</h2>
          <p className="muted small">Quantity of each food and beverage item sold in the selected period.</p>
        </div>
      </div>

      <div className="mgmt-toolbar">
        <div className="filter-tabs" role="tablist" aria-label="Items Sold Period">
          {ranges.map((r) => (
            <button
              key={r.id}
              type="button"
              role="tab"
              aria-selected={range === r.id}
              className={`filter-tab${range === r.id ? ' active' : ''}`}
              onClick={() => setRange(r.id)}
            >
              {r.label}
            </button>
          ))}
        </div>
        {range === 'custom' && (
          <div className="day-picker">
            <input type="date" className="mgmt-input" value={from} max={to} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
            <span className="muted small">to</span>
            <input type="date" className="mgmt-input" value={to} min={from} max={todayIso} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
          </div>
        )}
        <div className="filter-tabs" role="tablist" aria-label="Category">
          {(['all', 'food', 'beverage'] as CategoryFilter[]).map((c) => (
            <button
              key={c}
              type="button"
              role="tab"
              aria-selected={category === c}
              className={`filter-tab${category === c ? ' active' : ''}`}
              onClick={() => setCategory(c)}
            >
              {c === 'all' ? 'All Items' : c === 'food' ? 'Food' : 'Beverages'}
            </button>
          ))}
        </div>
      </div>

      <div className="kpi-row">
        <div className="kpi">
          <span className="kpi-label">Items Sold</span>
          <span className="kpi-value">{totalQty}</span>
        </div>
        <div className="kpi">
          <span className="kpi-label">Item Revenue</span>
          <span className="kpi-value">{formatPeso(totalRevenue)}</span>
        </div>
        <div className="kpi">
          <span className="kpi-label">Best Seller</span>
          <span className="kpi-value kpi-text">{best ? best.menu_label : '—'}</span>
          {best && <span className="kpi-delta flat muted">{best.quantity} Sold</span>}
        </div>
        <div className="kpi">
          <span className="kpi-label">Least Seller</span>
          <span className="kpi-value kpi-text">{least ? least.menu_label : '—'}</span>
          {least && <span className="kpi-delta flat muted">{least.quantity} Sold</span>}
        </div>
      </div>

      {error && <p className="error-text small">Could not load items sold: {error}</p>}

      <div className="mgmt-panel">
        {!validRange ? (
          <p className="empty-column">Choose a Valid Date Range</p>
        ) : !loaded ? (
          <p className="empty-column">Loading Items…</p>
        ) : (
          <table className="mgmt-table ranked">
            <thead>
              <tr>
                <th className="num">#</th>
                <th>Item</th>
                <th>Category</th>
                <th className="num">Qty Sold</th>
                <th className="share-col">Share of Items</th>
                <th className="num">Revenue</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.menu_item_id} className={r.quantity === 0 ? 'row-muted' : undefined}>
                  <td className="num muted tabular">{i + 1}</td>
                  <td>
                    <span className="strong">{r.menu_label}</span>
                    {best && r.menu_item_id === best.menu_item_id && <span className="pill pill-best">Best Seller</span>}
                    {least && r.menu_item_id === least.menu_item_id && <span className="pill pill-least">Least Seller</span>}
                  </td>
                  <td className="muted">
                    {r.category === 'beverage' ? 'Beverage' : 'Food'} · {STATION_LABEL[r.station] ?? r.station}
                  </td>
                  <td className="num tabular strong">{r.quantity}</td>
                  <td className="share-col">
                    <span className="share-bar" aria-hidden="true">
                      <span className="share-bar-fill" style={{ width: `${(r.quantity / maxQty) * 100}%` }} />
                    </span>
                    <span className="share-pct muted small tabular">
                      {totalQty > 0 ? `${((r.quantity / totalQty) * 100).toFixed(0)}%` : '0%'}
                    </span>
                  </td>
                  <td className="num tabular">{formatPeso(r.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
