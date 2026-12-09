import { useEffect, useMemo, useState } from 'react';
import { errorMessage, supabase } from '../supabase';
import type { Ingredient, InventoryMovement, MenuItem, RecipeItem } from '../types';
import { formatStock, isLowStock } from '../menu';
import { useLiveQuery } from '../useLiveQuery';
import { useIngredients } from '../useCatalog';

type Filter = 'all' | 'low';
type Mode = 'restock' | 'count' | 'level';

const REASON_LABEL: Record<InventoryMovement['reason'], string> = {
  sale: 'Sold',
  cancel_return: 'Returned (Canceled)',
  restock: 'Restocked',
  count: 'Stock Count',
};

const MODE_TITLE: Record<Mode, string> = {
  restock: 'Restock',
  count: 'Stock Count',
  level: 'Low-Stock Level',
};

type RecipeRow = RecipeItem & { menu_items: Pick<MenuItem, 'label'> | null };
const EMPTY_RECIPES: RecipeRow[] = [];
const EMPTY_MOVES: InventoryMovement[] = [];

function stockState(i: Ingredient): 'out' | 'low' | 'ok' {
  if (Number(i.stock) <= 0) return 'out';
  return isLowStock(i) ? 'low' : 'ok';
}

export function InventoryView() {
  const { ingredients, ingredientsError, ingredientsLoaded, reloadIngredients } = useIngredients();
  const [filter, setFilter] = useState<Filter>('all');
  const [editing, setEditing] = useState<{ ingredient: Ingredient; mode: Mode } | null>(null);

  const { data: recipes } = useLiveQuery<RecipeRow[]>(
    ['recipe_items'],
    () =>
      supabase
        .from('recipe_items')
        .select('menu_item_id, ingredient_id, quantity, menu_items(label)')
        .returns<RecipeRow[]>(),
    EMPTY_RECIPES,
  );
  const { data: movements, error: movementsError } = useLiveQuery<InventoryMovement[]>(
    ['ingredients'],
    () =>
      supabase
        .from('inventory_movements')
        .select('id, ingredient_id, change, stock_after, reason, order_id, note, created_at')
        .order('created_at', { ascending: false })
        .limit(25),
    EMPTY_MOVES,
  );

  const usedIn = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const r of recipes) {
      const label = r.menu_items?.label ?? r.menu_item_id;
      map.set(r.ingredient_id, [...(map.get(r.ingredient_id) ?? []), label]);
    }
    return map;
  }, [recipes]);

  const byId = useMemo(() => new Map(ingredients.map((i) => [i.id, i])), [ingredients]);
  const low = ingredients.filter((i) => stockState(i) !== 'ok');
  const out = ingredients.filter((i) => stockState(i) === 'out');
  const rows = filter === 'low' ? low : ingredients;

  return (
    <section className="mgmt-view" aria-labelledby="inventory-title">
      <header className="mgmt-header">
        <div>
          <h1 id="inventory-title" className="mgmt-title">Inventory</h1>
          <p className="muted small">
            Ingredients are deducted automatically from each order's recipe and returned if an order is canceled before
            cooking starts.
          </p>
        </div>
      </header>

      <div className="kpi-row">
        <div className="kpi">
          <span className="kpi-label">Ingredients Tracked</span>
          <span className="kpi-value">{ingredients.length}</span>
        </div>
        <div className={`kpi${low.length > 0 ? ' kpi-warn' : ''}`}>
          <span className="kpi-label">Low Stock</span>
          <span className="kpi-value">{low.length}</span>
        </div>
        <div className={`kpi${out.length > 0 ? ' kpi-danger' : ''}`}>
          <span className="kpi-label">Out of Stock</span>
          <span className="kpi-value">{out.length}</span>
        </div>
      </div>

      {low.length > 0 && (
        <div className="stock-alert" role="alert">
          <strong>Low Stock Alert</strong>
          <span>
            {low.map((i) => `${i.name} (${formatStock(i.stock, i.unit)} left)`).join(' · ')}
          </span>
        </div>
      )}

      {ingredientsError && <p className="error-text small">{ingredientsError}</p>}

      <div className="mgmt-toolbar">
        <div className="filter-tabs" role="tablist" aria-label="Inventory Filter">
          <button type="button" className={`filter-tab${filter === 'all' ? ' active' : ''}`} onClick={() => setFilter('all')}>
            All Ingredients <span className="filter-tab-count">{ingredients.length}</span>
          </button>
          <button type="button" className={`filter-tab${filter === 'low' ? ' active' : ''}`} onClick={() => setFilter('low')}>
            Low Stock <span className="filter-tab-count">{low.length}</span>
          </button>
        </div>
      </div>

      <div className="mgmt-panel">
        {!ingredientsLoaded ? (
          <p className="empty-column">Loading Inventory…</p>
        ) : rows.length === 0 ? (
          <p className="empty-column">{filter === 'low' ? 'All Ingredients Are Well Stocked' : 'No Ingredients'}</p>
        ) : (
          <table className="mgmt-table">
            <thead>
              <tr>
                <th>Ingredient</th>
                <th className="num">In Stock</th>
                <th className="num">Low-Stock Level</th>
                <th>Status</th>
                <th>Used In</th>
                <th className="actions-col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => {
                const state = stockState(i);
                const level = Number(i.low_stock_level);
                const ratio = level > 0 ? Math.min(1, Number(i.stock) / (level * 3)) : 1;
                return (
                  <tr key={i.id}>
                    <td className="strong">{i.name}</td>
                    <td className="num">
                      <div className="stock-cell">
                        <span className={`stock-amount stock-${state}`}>{formatStock(i.stock, i.unit)}</span>
                        <span className="stock-meter" aria-hidden="true">
                          <span className={`stock-meter-fill stock-${state}`} style={{ width: `${Math.round(ratio * 100)}%` }} />
                        </span>
                      </div>
                    </td>
                    <td className="num muted">{formatStock(i.low_stock_level, i.unit)}</td>
                    <td>
                      <span className={`pill pill-stock-${state}`}>
                        {state === 'out' ? 'Out of Stock' : state === 'low' ? 'Low Stock' : 'In Stock'}
                      </span>
                    </td>
                    <td className="notes-cell">{(usedIn.get(i.id) ?? []).join(', ') || '—'}</td>
                    <td className="actions-col">
                      <div className="row-actions">
                        <button type="button" className="btn small-btn primary" onClick={() => setEditing({ ingredient: i, mode: 'restock' })}>
                          Restock
                        </button>
                        <button type="button" className="btn small-btn subtle" onClick={() => setEditing({ ingredient: i, mode: 'count' })}>
                          Count
                        </button>
                        <button type="button" className="btn small-btn subtle" onClick={() => setEditing({ ingredient: i, mode: 'level' })}>
                          Set Level
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <h2 className="mgmt-subtitle">Recent Stock Movements</h2>
      {movementsError && <p className="error-text small">{movementsError}</p>}
      <div className="mgmt-panel">
        {movements.length === 0 ? (
          <p className="empty-column">No Stock Movements Yet</p>
        ) : (
          <table className="mgmt-table compact">
            <thead>
              <tr>
                <th>Time</th>
                <th>Ingredient</th>
                <th>Reason</th>
                <th className="num">Change</th>
                <th className="num">Stock After</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {movements.map((m) => {
                const ing = byId.get(m.ingredient_id);
                const unit = ing?.unit ?? '';
                const change = Number(m.change);
                return (
                  <tr key={m.id}>
                    <td className="tabular muted">
                      {new Date(m.created_at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </td>
                    <td>{ing?.name ?? m.ingredient_id}</td>
                    <td>{REASON_LABEL[m.reason]}</td>
                    <td className={`num tabular ${change < 0 ? 'neg' : 'pos'}`}>
                      {change > 0 ? '+' : ''}
                      {formatStock(change, unit)}
                    </td>
                    <td className="num tabular">{formatStock(m.stock_after, unit)}</td>
                    <td className="notes-cell">{m.note ?? '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {editing && <AdjustStockModal ingredient={editing.ingredient} mode={editing.mode} onClose={() => setEditing(null)} onSaved={() => void reloadIngredients()} />}
    </section>
  );
}

function AdjustStockModal({
  ingredient,
  mode,
  onClose,
  onSaved,
}: {
  ingredient: Ingredient;
  mode: Mode;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [amount, setAmount] = useState(mode === 'level' ? String(Number(ingredient.low_stock_level)) : '');
  const [note, setNote] = useState(mode === 'restock' ? 'Supplier Delivery' : '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  const value = Number.parseFloat(amount);
  const valid = Number.isFinite(value) && value >= 0 && (mode !== 'restock' || value > 0);
  const preview =
    mode === 'restock' && valid
      ? Number(ingredient.stock) + value
      : mode === 'count' && valid
        ? value
        : Number(ingredient.stock);

  const save = async () => {
    if (!valid) {
      setError(mode === 'restock' ? 'Enter an amount greater than 0.' : 'Enter an amount of 0 or more.');
      return;
    }
    setSaving(true);
    setError(null);
    const { error: rpcError } = await supabase.rpc('adjust_ingredient', {
      p_ingredient_id: ingredient.id,
      p_mode: mode,
      p_amount: mode === 'level' ? null : value,
      p_low_stock_level: mode === 'level' ? value : null,
      p_note: note.trim() || null,
    });
    setSaving(false);
    if (rpcError) return setError(errorMessage(rpcError));
    onSaved();
    onClose();
  };

  const label =
    mode === 'restock'
      ? `Amount Received (${ingredient.unit})`
      : mode === 'count'
        ? `Counted Stock (${ingredient.unit})`
        : `Alert When Stock Is At or Below (${ingredient.unit})`;

  return (
    <div className="modal-backdrop" onMouseDown={() => !saving && onClose()}>
      <div
        className="modal modal-sm"
        role="dialog"
        aria-modal="true"
        aria-labelledby="adjust-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="modal-header">
          <div>
            <h2 id="adjust-title">
              {MODE_TITLE[mode]} · {ingredient.name}
            </h2>
            <p className="muted small">Currently {formatStock(ingredient.stock, ingredient.unit)} in stock.</p>
          </div>
          <button type="button" className="modal-close" onClick={onClose} disabled={saving} aria-label="Close">
            ✕
          </button>
        </header>
        <form
          className="mgmt-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label className="field">
            <span>{label}</span>
            <input
              autoFocus
              inputMode="decimal"
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value.replace(/[^\d.]/g, ''));
                setError(null);
              }}
            />
          </label>
          {mode !== 'level' && (
            <label className="field">
              <span>Note (Optional)</span>
              <input maxLength={120} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
          )}
          {mode !== 'level' && (
            <p className="muted small">
              New stock: <strong className="text-strong">{formatStock(preview, ingredient.unit)}</strong>
            </p>
          )}
          {error && <p className="error-text small">{error}</p>}
          <div className="modal-actions mgmt-form-actions">
            <button type="button" className="btn subtle" onClick={onClose} disabled={saving}>
              Close
            </button>
            <button type="submit" className="btn primary" disabled={saving}>
              {saving ? 'Saving…' : `Save ${MODE_TITLE[mode]}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
