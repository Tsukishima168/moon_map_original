import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

// Never combine device points or URL awards with the member balance.
export function useMemberBalance(client: SupabaseClient | null | undefined, owner?: string | null) {
  const [record, setRecord] = useState<{id: string; points: number} | null>(null);
  useEffect(() => {
    setRecord(null);
    if (!client || !owner) return;
    let sequence = 0;
    const refresh = async () => {
      const current = ++sequence;
      try {
        const { data, error } = await client.from('profiles')
          .select('id,points').eq('id', owner).maybeSingle();
        if (sequence === current) setRecord(!error && data?.id === owner &&
          Number.isSafeInteger(data.points) && data.points >= 0 ? {id: owner, points: data.points} : null);
      } catch {
        if (sequence === current) setRecord(null);
      }
    };
    void refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      sequence++;
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, [client, owner]);
  return record && record.id === owner ? record.points : null;
}
