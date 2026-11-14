import { useData } from './useData';

const load = () => window.fox.tables.context?.() ?? Promise.resolve({ profile: 'legacy-v6' as const });
export function usePositionContext() {
  return useData(load);
}
