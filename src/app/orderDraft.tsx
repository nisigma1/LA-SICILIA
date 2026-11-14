import { createContext, useContext, useState, type ReactNode } from 'react';
import type { CatalogProduct } from '../domain/types';

export interface DraftLine {
  productId: string;
  quantity: number;
  expectedUnitPriceCents: number;
  name: string;
}
export interface DraftRequest {
  requestId: string;
  tableId: string;
  expectedRevision: string | null;
  items: Omit<DraftLine, 'name'>[];
}
interface TableDraft {
  lines: DraftLine[];
  request?: DraftRequest;
  pending?: boolean;
}
const EMPTY_DRAFT: TableDraft = { lines: [] };
const Context = createContext<ReturnType<typeof useDraftState> | null>(null);

function useDraftState() {
  const [drafts, setDrafts] = useState<Record<string, TableDraft>>({});
  function change(tableId: string, update: (draft: TableDraft) => TableDraft) {
    setDrafts(current => {
      const next = update(current[tableId] ?? EMPTY_DRAFT);
      if (!next.lines.length) {
        const { [tableId]: removed, ...remaining } = current;
        return removed ? remaining : current;
      }
      return { ...current, [tableId]: next };
    });
  }
  return {
    get: (id: string) => drafts[id] ?? EMPTY_DRAFT,
    add(id: string, product: CatalogProduct) {
      const price = product.sellingPriceCents;
      if (price === null) return;
      change(id, draft => {
        if (draft.request) return draft;
        const line = draft.lines.find(item => item.productId === product.id);
        if (line && line.expectedUnitPriceCents !== price) return draft;
        return { lines: line
          ? draft.lines.map(item => item === line && item.quantity < 999 ? { ...item, quantity: item.quantity + 1 } : item)
          : [...draft.lines, { productId: product.id, name: product.name, quantity: 1, expectedUnitPriceCents: price }] };
      });
    },
    adjust(id: string, productId: string, delta: number) {
      change(id, draft => draft.request ? draft : { lines: draft.lines
        .map(line => line.productId === productId ? { ...line, quantity: Math.min(999, line.quantity + delta) } : line)
        .filter(line => line.quantity > 0) });
    },
    begin(request: DraftRequest) {
      change(request.tableId, draft => ({ ...draft, request, pending: true }));
    },
    finish(request: DraftRequest, outcome: 'saved' | 'rejected' | 'unknown') {
      change(request.tableId, draft => {
        if (draft.request?.requestId !== request.requestId) return draft;
        if (outcome === 'saved') return EMPTY_DRAFT;
        return outcome === 'unknown' ? { ...draft, pending: false } : { lines: draft.lines };
      });
    },
  };
}
export function OrderDraftProvider({ children }: { children: ReactNode }) {
  return <Context.Provider value={useDraftState()}>{children}</Context.Provider>;
}
export const useOrderDraft = () => useContext(Context);
