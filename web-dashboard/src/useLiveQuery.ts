import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, supabase } from './supabase';

type Fetcher<T> = () => PromiseLike<{ data: T | null; error: unknown }>;

const EVENT_DEBOUNCE_MS = 150;
const POLL_MS = 30_000;

let channelSeq = 0;

/**
 * Runs `fetcher` now, again whenever a row in one of `tables` changes (Supabase Realtime),
 * every 30 s as a safety net, and when the tab becomes visible again. Only the newest
 * response is applied. Change `key` to refetch with new parameters.
 */
export function useLiveQuery<T>(tables: string[], fetcher: Fetcher<T>, initial: T, key = '') {
  const [data, setData] = useState<T>(initial);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const seq = useRef(0);
  const timer = useRef<number | undefined>(undefined);

  const reload = useCallback(async () => {
    const mine = ++seq.current;
    const { data: next, error: err } = await fetcherRef.current();
    if (mine !== seq.current) return;
    if (err) {
      setError(errorMessage(err));
      return;
    }
    setData((next ?? initial) as T);
    setError(null);
    setLoaded(true);
    // `initial` is a stable default; re-running on its identity would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tablesKey = tables.join(',');

  useEffect(() => {
    setLoaded(false);
    void reload();
    const schedule = () => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void reload(), EVENT_DEBOUNCE_MS);
    };
    let channel = supabase.channel(`ks360-live-${tablesKey}-${++channelSeq}`);
    for (const table of tablesKey.split(',').filter(Boolean)) {
      channel = channel.on('postgres_changes', { event: '*', schema: 'public', table }, schedule);
    }
    channel.subscribe((state) => {
      if (state === 'SUBSCRIBED') schedule();
    });
    const poll = window.setInterval(() => void reload(), POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') schedule();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer.current);
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisible);
      void supabase.removeChannel(channel);
    };
  }, [tablesKey, key, reload]);

  return { data, error, loaded, reload };
}
