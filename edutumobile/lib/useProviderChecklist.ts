import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useRef, useState } from 'react';

type Checklist = { key: string; fields: number[] };

// Store only field positions. Answers and document names stay out of local storage.
export function useProviderChecklist(owner: string | null, attemptId?: string, version?: number) {
  const key = owner && attemptId && version !== undefined
    ? 'provider-checklist:' + JSON.stringify([owner, attemptId, version]) : '';
  const [list, setList] = useState<Checklist | null>(null);
  const current = useRef<Checklist | null>(null);
  const writes = useRef(Promise.resolve());

  useEffect(() => {
    let active = true;
    current.current = null;
    if (!key) return;
    void writes.current.then(async () => {
      let fields: number[] = [];
      try {
        const raw = await AsyncStorage.getItem(key);
        const saved: unknown = raw && JSON.parse(raw);
        if (Array.isArray(saved)) fields = [...new Set(saved.filter(index => Number.isSafeInteger(index) && index >= 0))];
      } catch { /* The checklist also works in memory. */ }
      if (active) {
        current.current = { key, fields };
        setList(current.current);
      }
    });
    return () => { active = false; };
  }, [key]);

  function toggle(index: number) {
    const previous = current.current;
    if (!previous || previous.key !== key) return;
    const fields = previous.fields.includes(index)
      ? previous.fields.filter(field => field !== index) : [...previous.fields, index];
    current.current = { key, fields };
    setList(current.current);
    writes.current = writes.current.then(() => AsyncStorage.setItem(key, JSON.stringify(fields))).catch(() => {});
  }

  return { fields: list?.key === key ? list.fields : [], ready: list?.key === key, toggle };
}
