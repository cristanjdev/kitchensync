import { useCallback, useEffect, useMemo, useState } from 'react';
import { errorMessage, supabase } from '../supabase';
import { toMillis } from '../time';
import { ConfirmModal } from './ConfirmModal';

interface WaiterCode {
  waiter_id: string;
  display_name: string;
  code: string | null;
  code_created_at: string | null;
  last_used_at: string | null;
}

interface AddedWaiter {
  waiter_id: string;
  display_name: string;
  code: string;
}

/** Same limit as the database. */
const NAME_MAX = 40;
/** The search box appears once the list is this long. */
const SEARCH_FROM = 8;

/** "482913" -> "482 913": easier to read out to a waiter. */
function formatCode(code: string): string {
  return `${code.slice(0, 3)} ${code.slice(3)}`;
}

function spokenCode(code: string): string {
  return `Code ${code.split('').join(' ')}`;
}

function tidyName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

function formatLastUsed(iso: string | null): string {
  const ms = toMillis(iso);
  if (ms === null) return 'Never Used';
  const when = new Date(ms);
  const time = when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (when.toDateString() === today.toDateString()) return `Today, ${time}`;
  if (when.toDateString() === yesterday.toDateString()) return `Yesterday, ${time}`;
  return `${when.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
}

/** Closes a dialog with Escape, unless it is busy saving. */
function useEscape(onClose: () => void, busy: boolean) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, busy]);
}

/**
 * Controller: the restaurant's waiters and their 6-digit watch sign-in codes. A waiter is just a
 * name and a code: no email. Codes are hidden until shown, so the screen can be left open.
 */
export function WatchCodesView() {
  const [rows, setRows] = useState<WaiterCode[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [freshCode, setFreshCode] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [renameTarget, setRenameTarget] = useState<WaiterCode | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<WaiterCode | null>(null);
  const [replaceError, setReplaceError] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<WaiterCode | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('list_waiter_codes');
    if (error) {
      setLoadError(errorMessage(error));
    } else {
      setRows((data ?? []) as WaiterCode[]);
      setLoadError(null);
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!freshCode) return;
    const timer = window.setTimeout(() => setFreshCode(null), 6000);
    return () => window.clearTimeout(timer);
  }, [freshCode]);

  const visibleRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? rows.filter((row) => row.display_name.toLowerCase().includes(q)) : rows;
  }, [rows, query]);

  /** Shows a waiter's new code and marks it for a few seconds. */
  const reveal = (waiterId: string) => {
    setShown((s) => ({ ...s, [waiterId]: true }));
    setFreshCode(waiterId);
  };

  /** Creates or replaces a code. Returns an error message, or null when it worked. */
  const makeCode = async (row: WaiterCode): Promise<string | null> => {
    setBusy((b) => ({ ...b, [row.waiter_id]: true }));
    setRowErrors(({ [row.waiter_id]: _removed, ...rest }) => rest);
    const { error } = await supabase.rpc('reset_waiter_code', { p_waiter_id: row.waiter_id });
    setBusy(({ [row.waiter_id]: _removed, ...rest }) => rest);
    if (error) return errorMessage(error);
    reveal(row.waiter_id);
    await load();
    return null;
  };

  const createFirstCode = async (row: WaiterCode) => {
    const message = await makeCode(row);
    if (message) setRowErrors((e) => ({ ...e, [row.waiter_id]: message }));
  };

  const confirmReplace = async () => {
    if (!replaceTarget) return;
    setReplaceError(null);
    const message = await makeCode(replaceTarget);
    if (message) {
      setReplaceError(message);
    } else {
      setReplaceTarget(null);
    }
  };

  const confirmRemove = async () => {
    if (!removeTarget) return;
    setRemoving(true);
    setRemoveError(null);
    const { error } = await supabase.rpc('remove_waiter', { p_waiter_id: removeTarget.waiter_id });
    setRemoving(false);
    if (error) {
      setRemoveError(errorMessage(error));
      return;
    }
    setRemoveTarget(null);
    await load();
  };

  const closeAdd = useCallback(() => setAdding(false), []);
  const closeRename = useCallback(() => setRenameTarget(null), []);

  return (
    <section className="mgmt-view" aria-labelledby="watch-codes-title">
      <header className="mgmt-header">
        <div>
          <h1 id="watch-codes-title" className="mgmt-title">
            Watch Codes
          </h1>
          <p className="muted small">
            Add each waiter by name. Each one gets a 6-digit code to sign in on their watch, with no email or password.
            After one sign-in, the watch stays signed in.
          </p>
        </div>
        <button type="button" className="btn primary" onClick={() => setAdding(true)}>
          + Add Waiter
        </button>
      </header>

      {loadError && <p className="error-text small">{loadError}</p>}

      {!loaded ? (
        <p className="empty-column">Loading Waiters…</p>
      ) : rows.length === 0 ? (
        <div className="mgmt-panel watch-codes-empty">
          <p className="empty-column">No Waiters Yet</p>
          <p className="muted small watch-codes-empty-hint">
            Add your first waiter. You get their code straight away.
          </p>
          <button type="button" className="btn primary" onClick={() => setAdding(true)}>
            + Add Waiter
          </button>
        </div>
      ) : (
        <div className="mgmt-panel">
          <div className="watch-codes-toolbar">
            <span className="muted small">{rows.length === 1 ? '1 Waiter' : `${rows.length} Waiters`}</span>
            {rows.length >= SEARCH_FROM && (
              <input
                type="search"
                className="mgmt-input watch-codes-search"
                placeholder="Search Waiters"
                aria-label="Search waiters"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            )}
          </div>
          <table className="mgmt-table watch-codes-table">
            <thead>
              <tr>
                <th>Waiter</th>
                <th>Watch Code</th>
                <th>Last Used</th>
                <th className="actions-col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => {
                const isBusy = !!busy[row.waiter_id];
                const isShown = !!shown[row.waiter_id];
                return (
                  <tr key={row.waiter_id}>
                    <td>
                      <span className="strong">{row.display_name}</span>
                    </td>
                    <td>
                      {row.code ? (
                        <div className="code-cell">
                          <span
                            className={`watch-code${isShown ? '' : ' masked'}`}
                            aria-label={isShown ? spokenCode(row.code) : 'Code hidden'}
                          >
                            {isShown ? formatCode(row.code) : '••• •••'}
                          </span>
                          <button
                            type="button"
                            className="btn small-btn subtle"
                            onClick={() => setShown((s) => ({ ...s, [row.waiter_id]: !isShown }))}
                          >
                            {isShown ? 'Hide' : 'Show'}
                          </button>
                          {freshCode === row.waiter_id && <span className="saved-note">New Code Ready</span>}
                        </div>
                      ) : (
                        <span className="muted small">No Code Yet</span>
                      )}
                    </td>
                    <td>
                      <span className={row.last_used_at ? undefined : 'muted small'}>
                        {formatLastUsed(row.last_used_at)}
                      </span>
                    </td>
                    <td className="actions-col">
                      <div className="row-actions">
                        {row.code ? (
                          <button
                            type="button"
                            className="btn small-btn subtle"
                            disabled={isBusy}
                            onClick={() => {
                              setReplaceError(null);
                              setReplaceTarget(row);
                            }}
                          >
                            New Code
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn small-btn primary"
                            disabled={isBusy}
                            onClick={() => void createFirstCode(row)}
                          >
                            {isBusy ? 'Creating…' : 'Create Code'}
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn small-btn subtle"
                          disabled={isBusy}
                          onClick={() => setRenameTarget(row)}
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          className="btn small-btn ghost-danger"
                          disabled={isBusy}
                          onClick={() => {
                            setRemoveError(null);
                            setRemoveTarget(row);
                          }}
                        >
                          Remove
                        </button>
                      </div>
                      {rowErrors[row.waiter_id] && <p className="error-text small">{rowErrors[row.waiter_id]}</p>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {visibleRows.length === 0 && <p className="empty-column">No Waiters Match “{query.trim()}”</p>}
          <p className="muted small watch-codes-note">
            A new code replaces the old one straight away, and that waiter&apos;s watch is signed out within the hour
            until they type the new code. After 8 wrong codes in 15 minutes, a watch has to wait before trying again.
          </p>
        </div>
      )}

      {adding && <AddWaiterModal onClose={closeAdd} onAdded={(added) => { reveal(added.waiter_id); void load(); }} />}

      {renameTarget && (
        <RenameWaiterModal
          waiter={renameTarget}
          onClose={closeRename}
          onRenamed={() => {
            setRenameTarget(null);
            void load();
          }}
        />
      )}

      {replaceTarget && (
        <ConfirmModal
          title={`New Code for ${replaceTarget.display_name}?`}
          confirmLabel={busy[replaceTarget.waiter_id] ? 'Creating…' : 'Create New Code'}
          busy={!!busy[replaceTarget.waiter_id]}
          error={replaceError}
          onCancel={() => setReplaceTarget(null)}
          onConfirm={() => void confirmReplace()}
        >
          <p>
            The current code stops working right away. {replaceTarget.display_name}&apos;s watch is signed out within
            the hour and asks for the new code.
          </p>
        </ConfirmModal>
      )}

      {removeTarget && (
        <ConfirmModal
          title={`Remove ${removeTarget.display_name}?`}
          confirmLabel={removing ? 'Removing…' : 'Remove Waiter'}
          tone="danger"
          busy={removing}
          error={removeError}
          onCancel={() => setRemoveTarget(null)}
          onConfirm={() => void confirmRemove()}
        >
          <p>
            {removeTarget.display_name}&apos;s code stops working right away, and their watch stops getting orders.
            Orders still waiting for them go to your other waiters. Past orders keep their name.
          </p>
        </ConfirmModal>
      )}
    </section>
  );
}

function AddWaiterModal({ onClose, onAdded }: { onClose: () => void; onAdded: (added: AddedWaiter) => void }) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<AddedWaiter | null>(null);
  useEscape(onClose, saving);

  const save = async () => {
    const tidy = tidyName(name);
    if (!tidy) {
      setError('Enter the waiter’s name.');
      return;
    }
    setSaving(true);
    setError(null);
    const { data, error: rpcError } = await supabase.rpc('add_waiter', { p_name: tidy });
    setSaving(false);
    if (rpcError) {
      setError(errorMessage(rpcError));
      return;
    }
    const result = data as AddedWaiter;
    setAdded(result);
    onAdded(result);
  };

  return (
    <div className="modal-backdrop" onMouseDown={() => !saving && onClose()}>
      <div
        className="modal modal-sm"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-waiter-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="modal-header">
          <h2 id="add-waiter-title">{added ? 'Waiter Added' : 'Add Waiter'}</h2>
          <button type="button" className="modal-close" onClick={onClose} disabled={saving} aria-label="Close">
            ✕
          </button>
        </header>
        {added ? (
          <div className="mgmt-form">
            <p>
              Give <strong>{added.display_name}</strong> this code to type on their watch:
            </p>
            <p className="watch-code-big" aria-label={spokenCode(added.code)}>
              {formatCode(added.code)}
            </p>
            <p className="muted small">You can see it again on this page any time with Show.</p>
            <div className="modal-actions mgmt-form-actions">
              <button
                type="button"
                className="btn subtle"
                onClick={() => {
                  setAdded(null);
                  setName('');
                }}
              >
                Add Another
              </button>
              <button type="button" className="btn primary" onClick={onClose} autoFocus>
                Done
              </button>
            </div>
          </div>
        ) : (
          <form
            className="mgmt-form"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <label className="field">
              <span>Waiter Name</span>
              <input
                autoFocus
                maxLength={NAME_MAX}
                placeholder="e.g. Juan D."
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setError(null);
                }}
              />
            </label>
            <p className="muted small">No email needed. You get the waiter&apos;s 6-digit watch code next.</p>
            {error && <p className="error-text small">{error}</p>}
            <div className="modal-actions mgmt-form-actions">
              <button type="button" className="btn subtle" onClick={onClose} disabled={saving}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={saving}>
                {saving ? 'Adding…' : 'Add Waiter'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function RenameWaiterModal({
  waiter,
  onClose,
  onRenamed,
}: {
  waiter: WaiterCode;
  onClose: () => void;
  onRenamed: () => void;
}) {
  const [name, setName] = useState(waiter.display_name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEscape(onClose, saving);

  const save = async () => {
    const tidy = tidyName(name);
    if (!tidy) {
      setError('Enter the waiter’s name.');
      return;
    }
    if (tidy === waiter.display_name) {
      onClose();
      return;
    }
    setSaving(true);
    setError(null);
    const { error: rpcError } = await supabase.rpc('rename_waiter', {
      p_waiter_id: waiter.waiter_id,
      p_name: tidy,
    });
    setSaving(false);
    if (rpcError) {
      setError(errorMessage(rpcError));
      return;
    }
    onRenamed();
  };

  return (
    <div className="modal-backdrop" onMouseDown={() => !saving && onClose()}>
      <div
        className="modal modal-sm"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rename-waiter-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="modal-header">
          <h2 id="rename-waiter-title">Rename Waiter</h2>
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
            <span>Waiter Name</span>
            <input
              autoFocus
              maxLength={NAME_MAX}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setError(null);
              }}
            />
          </label>
          <p className="muted small">Their code stays the same.</p>
          {error && <p className="error-text small">{error}</p>}
          <div className="modal-actions mgmt-form-actions">
            <button type="button" className="btn subtle" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save Name'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
