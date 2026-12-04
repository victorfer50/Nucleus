import { useCallback } from 'react';
import { create } from 'zustand';
import { DOLLARS, formatMoney, type Money } from '../../../shared/money';

interface MoneyState {
  /** Monnaie choisie (Réglages › Général) et taux appliqué aux montants calculés en dollars. */
  money: Money;
  /** Demande la monnaie au processus principal, qui met à jour les taux de la BCE en arrière-plan si besoin. */
  load: () => Promise<void>;
  /** Monnaie ou taux changés (événement du processus principal). */
  set: (money: Money) => void;
}

export const useMoney = create<MoneyState>()((set) => ({
  money: DOLLARS,
  load: async () => {
    try {
      set({ money: await window.nucleus.money.get() });
    } catch {
      // Monnaie précédente conservée.
    }
  },
  set: (money) => set({ money }),
}));

/** Écrit un montant calculé en dollars dans la monnaie choisie : « 12,34 € ». */
export function useFormatMoney(): (usd: number) => string {
  const money = useMoney((s) => s.money);
  return useCallback((usd: number) => formatMoney(usd, money), [money]);
}
