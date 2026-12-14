import { useCallback, useEffect, useMemo, useState } from 'react';
import { errorMessage, supabase } from './supabase';

export interface WaiterInfo {
  id: string;
  display_name: string;
  removed_at: string | null;
}

/**
 * The restaurant's waiters (row-level security limits the list to the signed-in user's
 * restaurant). Removed waiters stay in `all`, so past orders can still show their name.
 */
export function useWaiters(enabled = true) {
  const [all, setAll] = useState<WaiterInfo[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!enabled) return;
    const { data, error: queryError } = await supabase
      .from('profiles')
      .select('id, display_name, removed_at')
      .eq('role', 'waiter');
    if (queryError) {
      setError(errorMessage(queryError));
    } else {
      const list = ((data ?? []) as WaiterInfo[]).sort((a, b) => a.display_name.localeCompare(b.display_name));
      setAll(list);
      setError(null);
    }
    setLoaded(true);
  }, [enabled]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const active = useMemo(() => all.filter((w) => !w.removed_at), [all]);
  const nameById = useMemo(() => new Map(all.map((w) => [w.id, w.display_name])), [all]);

  return { all, active, nameById, loaded, error, reload };
}
