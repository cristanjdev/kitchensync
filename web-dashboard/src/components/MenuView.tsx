import { useState } from 'react';
import { errorMessage, supabase } from '../supabase';
import type { MenuItem } from '../types';
import { LOW_PORTIONS, STATIONS, formatPeso } from '../menu';
import { useMenuCatalog } from '../useCatalog';

interface Draft {
  price: string;
  prep: string;
  available: boolean;
}

function draftOf(item: MenuItem): Draft {
  return { price: Number(item.price).toFixed(2), prep: String(item.prep_minutes), available: item.is_available };
}

export function MenuView() {
  const { menu, menuError, menuLoaded, reloadMenu } = useMenuCatalog();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [savedAt, setSavedAt] = useState<Record<string, number>>({});

  const draftFor = (item: MenuItem) => drafts[item.id] ?? draftOf(item);

  const isDirty = (item: MenuItem) => {
    const d = drafts[item.id];
    if (!d) return false;
    const base = draftOf(item);
    return (
      Number.parseFloat(d.price) !== Number.parseFloat(base.price) ||
      d.prep !== base.prep ||
      d.available !== base.available
    );
  };

  const edit = (item: MenuItem, patch: Partial<Draft>) => {
    setErrors(({ [item.id]: _removed, ...rest }) => rest);
    setDrafts((all) => ({ ...all, [item.id]: { ...draftFor(item), ...patch } }));
  };

  const save = async (item: MenuItem, override?: Partial<Draft>) => {
    const d = { ...draftFor(item), ...override };
    const price = Number.parseFloat(d.price);
    const prep = Number.parseInt(d.prep, 10);
    if (!Number.isFinite(price) || price < 0) {
      setErrors((e) => ({ ...e, [item.id]: 'Enter a valid price.' }));
      return;
    }
    if (!Number.isFinite(prep) || prep < 1 || prep > 180) {
      setErrors((e) => ({ ...e, [item.id]: 'Prep time must be 1–180 minutes.' }));
      return;
    }
    setSaving((s) => ({ ...s, [item.id]: true }));
    const { error } = await supabase.rpc('update_menu_item', {
      p_item_id: item.id,
      p_price: price,
      p_prep_minutes: prep,
      p_is_available: d.available,
    });
    setSaving(({ [item.id]: _removed, ...rest }) => rest);
    if (error) {
      setErrors((e) => ({ ...e, [item.id]: errorMessage(error) }));
      return;
    }
    void reloadMenu();
    setDrafts(({ [item.id]: _removed, ...rest }) => rest);
    setSavedAt((s) => ({ ...s, [item.id]: Date.now() }));
  };

  return (
    <section className="mgmt-view" aria-labelledby="menu-title">
      <header className="mgmt-header">
        <div>
          <h1 id="menu-title" className="mgmt-title">Menu &amp; Prices</h1>
          <p className="muted small">
            Prices shown to staff when taking orders. Changes apply to new orders immediately; orders already placed keep
            the price they were billed at.
          </p>
        </div>
      </header>

      {menuError && <p className="error-text small">{menuError}</p>}

      {!menuLoaded ? (
        <p className="empty-column">Loading Menu…</p>
      ) : (
        STATIONS.map((station) => {
          const items = menu.filter((m) => m.station === station.id);
          if (items.length === 0) return null;
          return (
            <div key={station.id} className="mgmt-panel">
              <div className="menu-panel-head">
                <h2 className="menu-panel-title">{station.label}</h2>
                <span className="menu-panel-meta">
                  {station.id === 'bar' ? 'Beverages' : 'Food'} · {items.length} {items.length === 1 ? 'Item' : 'Items'}
                </span>
              </div>
              <table className="mgmt-table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="num">Price (₱)</th>
                    <th className="num">Prep Time (Min)</th>
                    <th>Stock</th>
                    <th>Available</th>
                    <th className="actions-col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => {
                    const d = draftFor(item);
                    const dirty = isDirty(item);
                    const busy = !!saving[item.id];
                    const justSaved = savedAt[item.id] && Date.now() - savedAt[item.id] < 4000 && !dirty;
                    const portions = item.portions_left;
                    return (
                      <tr key={item.id} className={!item.is_available ? 'row-muted' : undefined}>
                        <td>
                          <div className="strong">{item.label}</div>
                          <div className="muted small">Current Price {formatPeso(item.price)}</div>
                        </td>
                        <td className="num">
                          <input
                            className="mgmt-input num-input"
                            inputMode="decimal"
                            aria-label={`${item.label} price`}
                            value={d.price}
                            onChange={(e) => edit(item, { price: e.target.value.replace(/[^\d.]/g, '') })}
                            onKeyDown={(e) => e.key === 'Enter' && dirty && void save(item)}
                          />
                        </td>
                        <td className="num">
                          <input
                            className="mgmt-input num-input short"
                            inputMode="numeric"
                            aria-label={`${item.label} prep time in minutes`}
                            value={d.prep}
                            onChange={(e) => edit(item, { prep: e.target.value.replace(/\D/g, '').slice(0, 3) })}
                            onKeyDown={(e) => e.key === 'Enter' && dirty && void save(item)}
                          />
                        </td>
                        <td>
                          {portions === null ? (
                            <span className="muted small">Not Tracked</span>
                          ) : (
                            <span
                              className={`pill ${
                                portions <= 0 ? 'pill-stock-out' : portions <= LOW_PORTIONS ? 'pill-stock-low' : 'pill-stock-ok'
                              }`}
                            >
                              {portions <= 0 ? 'Out of Stock' : `${portions} Portions Left`}
                            </span>
                          )}
                        </td>
                        <td>
                          <label className="switch">
                            <input
                              type="checkbox"
                              checked={d.available}
                              disabled={busy}
                              onChange={(e) => {
                                // Availability is a one-tap toggle: save straight away.
                                edit(item, { available: e.target.checked });
                                void save(item, { available: e.target.checked });
                              }}
                            />
                            <span>{d.available ? 'On Menu' : 'Hidden'}</span>
                          </label>
                        </td>
                        <td className="actions-col">
                          <div className="row-actions">
                            {dirty && (
                              <>
                                <button type="button" className="btn small-btn primary" disabled={busy} onClick={() => void save(item)}>
                                  {busy ? 'Saving…' : 'Save'}
                                </button>
                                <button
                                  type="button"
                                  className="btn small-btn subtle"
                                  disabled={busy}
                                  onClick={() => setDrafts(({ [item.id]: _removed, ...rest }) => rest)}
                                >
                                  Undo
                                </button>
                              </>
                            )}
                            {justSaved && <span className="saved-note">Saved</span>}
                          </div>
                          {errors[item.id] && <p className="error-text small">{errors[item.id]}</p>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          );
        })
      )}
    </section>
  );
}
