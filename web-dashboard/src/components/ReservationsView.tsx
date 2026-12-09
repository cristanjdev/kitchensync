import { useEffect, useMemo, useState } from 'react';
import { errorMessage, supabase } from '../supabase';
import type { Reservation, ReservationStatus } from '../types';
import { useLiveQuery } from '../useLiveQuery';
import { formatClock } from '../time';

const STATUS_LABEL: Record<ReservationStatus, string> = {
  booked: 'Booked',
  seated: 'Seated',
  canceled: 'Canceled',
  no_show: 'No-Show',
};

const EMPTY: Reservation[] = [];

/** yyyy-mm-dd for a local date. */
function isoDay(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function shiftDay(day: string, delta: number): string {
  const date = new Date(`${day}T00:00`);
  date.setDate(date.getDate() + delta);
  return isoDay(date);
}

function dayLabel(day: string): string {
  return new Date(`${day}T00:00`).toLocaleDateString([], {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

function localTime(iso: string): string {
  const date = new Date(iso);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

interface FormState {
  id: string | null;
  guestName: string;
  tableNumber: string;
  date: string;
  time: string;
  partySize: string;
  notes: string;
}

function blankForm(day: string): FormState {
  return { id: null, guestName: '', tableNumber: '', date: day, time: '19:00', partySize: '2', notes: '' };
}

export function ReservationsView() {
  const today = isoDay(new Date());
  const [day, setDay] = useState(today);
  const [form, setForm] = useState<FormState | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const { data: reservations, error, loaded, reload } = useLiveQuery<Reservation[]>(
    ['reservations'],
    () => {
      const start = new Date(`${day}T00:00`);
      const end = new Date(`${shiftDay(day, 1)}T00:00`);
      return supabase
        .from('reservations')
        .select('id, guest_name, table_number, reserved_for, party_size, notes, status, created_at')
        .gte('reserved_for', start.toISOString())
        .lt('reserved_for', end.toISOString())
        .order('reserved_for', { ascending: true })
        .order('table_number', { ascending: true });
    },
    EMPTY,
    day,
  );

  const active = reservations.filter((r) => r.status === 'booked' || r.status === 'seated');
  const guests = active.reduce((sum, r) => sum + r.party_size, 0);

  const setStatus = async (reservation: Reservation, status: ReservationStatus) => {
    setBusyId(reservation.id);
    setActionError(null);
    const { error: rpcError } = await supabase.rpc('set_reservation_status', {
      p_id: reservation.id,
      p_status: status,
    });
    setBusyId(null);
    if (rpcError) setActionError(`Could not update ${reservation.guest_name}: ${errorMessage(rpcError)}`);
    void reload();
  };

  return (
    <section className="mgmt-view" aria-labelledby="reservations-title">
      <header className="mgmt-header">
        <div>
          <h1 id="reservations-title" className="mgmt-title">Reservations</h1>
          <p className="muted small">Guest name, table, date, time and party size for every booking.</p>
        </div>
        <button type="button" className="btn primary" onClick={() => setForm(blankForm(day))}>
          + New Reservation
        </button>
      </header>

      <div className="mgmt-toolbar">
        <div className="day-picker">
          <button type="button" className="btn subtle" onClick={() => setDay(shiftDay(day, -1))} aria-label="Previous day">
            ‹
          </button>
          <input type="date" className="mgmt-input" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
          <button type="button" className="btn subtle" onClick={() => setDay(shiftDay(day, 1))} aria-label="Next day">
            ›
          </button>
          {day !== today && (
            <button type="button" className="btn subtle" onClick={() => setDay(today)}>
              Today
            </button>
          )}
        </div>
        <span className="mgmt-day-label">{dayLabel(day)}</span>
      </div>

      <div className="kpi-row">
        <div className="kpi">
          <span className="kpi-label">Reservations</span>
          <span className="kpi-value">{active.length}</span>
        </div>
        <div className="kpi">
          <span className="kpi-label">Expected Guests</span>
          <span className="kpi-value">{guests}</span>
        </div>
        <div className="kpi">
          <span className="kpi-label">Seated</span>
          <span className="kpi-value">{reservations.filter((r) => r.status === 'seated').length}</span>
        </div>
        <div className="kpi">
          <span className="kpi-label">Canceled / No-Show</span>
          <span className="kpi-value">{reservations.length - active.length}</span>
        </div>
      </div>

      {(error || actionError) && <p className="error-text small">{actionError ?? error}</p>}

      <div className="mgmt-panel">
        {!loaded ? (
          <p className="empty-column">Loading Reservations…</p>
        ) : reservations.length === 0 ? (
          <p className="empty-column">No Reservations for This Day</p>
        ) : (
          <table className="mgmt-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Guest Name</th>
                <th className="num">Table</th>
                <th className="num">Guests</th>
                <th>Notes</th>
                <th>Status</th>
                <th className="actions-col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {reservations.map((r) => {
                const busy = busyId === r.id;
                const closed = r.status === 'canceled' || r.status === 'no_show';
                return (
                  <tr key={r.id} className={closed ? 'row-muted' : undefined}>
                    <td className="strong tabular">{formatClock(r.reserved_for)}</td>
                    <td className="strong">{r.guest_name}</td>
                    <td className="num">{r.table_number}</td>
                    <td className="num">{r.party_size}</td>
                    <td className="notes-cell">{r.notes ?? '—'}</td>
                    <td>
                      <span className={`pill pill-${r.status}`}>{STATUS_LABEL[r.status]}</span>
                    </td>
                    <td className="actions-col">
                      <div className="row-actions">
                        {r.status === 'booked' && (
                          <>
                            <button type="button" className="btn small-btn primary" disabled={busy} onClick={() => void setStatus(r, 'seated')}>
                              Seat
                            </button>
                            <button
                              type="button"
                              className="btn small-btn subtle"
                              disabled={busy}
                              onClick={() =>
                                setForm({
                                  id: r.id,
                                  guestName: r.guest_name,
                                  tableNumber: String(r.table_number),
                                  date: isoDay(new Date(r.reserved_for)),
                                  time: localTime(r.reserved_for),
                                  partySize: String(r.party_size),
                                  notes: r.notes ?? '',
                                })
                              }
                            >
                              Edit
                            </button>
                            <button type="button" className="btn small-btn subtle" disabled={busy} onClick={() => void setStatus(r, 'no_show')}>
                              No-Show
                            </button>
                            <button type="button" className="btn small-btn ghost-danger" disabled={busy} onClick={() => void setStatus(r, 'canceled')}>
                              Cancel
                            </button>
                          </>
                        )}
                        {r.status !== 'booked' && (
                          <button type="button" className="btn small-btn subtle" disabled={busy} onClick={() => void setStatus(r, 'booked')}>
                            Reopen
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {form && (
        <ReservationForm
          initial={form}
          onClose={() => setForm(null)}
          onSaved={(savedDay) => {
            setForm(null);
            setDay(savedDay);
            void reload();
          }}
        />
      )}
    </section>
  );
}

function ReservationForm({
  initial,
  onClose,
  onSaved,
}: {
  initial: FormState;
  onClose: () => void;
  onSaved: (day: string) => void;
}) {
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  const update = (patch: Partial<FormState>) => {
    setError(null);
    setForm((f) => ({ ...f, ...patch }));
  };

  const when = useMemo(() => new Date(`${form.date}T${form.time || '00:00'}`), [form.date, form.time]);

  const save = async () => {
    const table = Number.parseInt(form.tableNumber, 10);
    const party = Number.parseInt(form.partySize, 10);
    if (!form.guestName.trim()) return setError('Enter the guest name.');
    if (!Number.isFinite(table) || table < 1 || table > 999) return setError('Enter a table number between 1 and 999.');
    if (!form.date || !form.time || Number.isNaN(when.getTime())) return setError('Choose the date and time.');
    if (!Number.isFinite(party) || party < 1 || party > 50) return setError('Number of guests must be between 1 and 50.');
    setSaving(true);
    setError(null);
    const { error: rpcError } = await supabase.rpc('save_reservation', {
      p_id: form.id,
      p_guest_name: form.guestName.trim(),
      p_table_number: table,
      p_reserved_for: when.toISOString(),
      p_party_size: party,
      p_notes: form.notes.trim() || null,
    });
    setSaving(false);
    if (rpcError) return setError(errorMessage(rpcError));
    onSaved(form.date);
  };

  return (
    <div className="modal-backdrop" onMouseDown={() => !saving && onClose()}>
      <div
        className="modal modal-sm"
        role="dialog"
        aria-modal="true"
        aria-labelledby="reservation-form-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="modal-header">
          <h2 id="reservation-form-title">{form.id ? 'Edit Reservation' : 'New Reservation'}</h2>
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
            <span>Guest Name</span>
            <input
              autoFocus
              maxLength={80}
              placeholder="e.g. Maria Santos"
              value={form.guestName}
              onChange={(e) => update({ guestName: e.target.value })}
            />
          </label>
          <div className="form-grid-2">
            <label className="field">
              <span>Table Number</span>
              <input
                inputMode="numeric"
                placeholder="e.g. 5"
                value={form.tableNumber}
                onChange={(e) => update({ tableNumber: e.target.value.replace(/\D/g, '').slice(0, 3) })}
              />
            </label>
            <label className="field">
              <span>Number of Guests</span>
              <input
                inputMode="numeric"
                value={form.partySize}
                onChange={(e) => update({ partySize: e.target.value.replace(/\D/g, '').slice(0, 2) })}
              />
            </label>
            <label className="field">
              <span>Date</span>
              <input type="date" value={form.date} onChange={(e) => update({ date: e.target.value })} />
            </label>
            <label className="field">
              <span>Time</span>
              <input type="time" value={form.time} onChange={(e) => update({ time: e.target.value })} />
            </label>
          </div>
          <label className="field">
            <span>Notes (Optional)</span>
            <textarea
              rows={2}
              maxLength={300}
              placeholder="e.g. Birthday, high chair, window seat"
              value={form.notes}
              onChange={(e) => update({ notes: e.target.value })}
            />
          </label>
          {error && <p className="error-text small">{error}</p>}
          <div className="modal-actions mgmt-form-actions">
            <button type="button" className="btn subtle" onClick={onClose} disabled={saving}>
              Close
            </button>
            <button type="submit" className="btn primary" disabled={saving}>
              {saving ? 'Saving…' : form.id ? 'Save Changes' : 'Save Reservation'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
