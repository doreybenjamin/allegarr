// The advice beside the choices of a title: the one that frees the most space for what it counts on the tracker. Pure: no
// network, no database. It only names a choice; it never starts, hides or reorders anything.

export interface TradeoffChoice {
  id: number;
  gainBytes: number;
  /** What the tracker counts as downloaded; null when unknown. */
  downloadCostBytes: number | null;
  freeleech: boolean;
  lowerScore: boolean;
  outOfRange: boolean;
}

/** Space freed per byte counted. A download that counts nothing beats any other; between those, the larger gain. */
const worth = (c: TradeoffChoice): number => (c.downloadCostBytes === 0 ? Number.POSITIVE_INFINITY : c.gainBytes / c.downloadCostBytes!);

/**
 * The id of the choice with the best gain for its cost, among those that free space, keep the score, fit the rules and have a
 * known cost. null when it is the first choice already (the "Meilleur choix"), or when there is nothing to compare.
 */
export function bestTradeoff(choices: readonly TradeoffChoice[]): number | null {
  if (choices.length < 2) return null;
  const eligible = choices.filter((c) => c.gainBytes > 0 && !c.lowerScore && !c.outOfRange && c.downloadCostBytes !== null);
  let best: TradeoffChoice | null = null;
  for (const c of eligible) {
    if (!best || worth(c) > worth(best) || (worth(c) === worth(best) && c.gainBytes > best.gainBytes)) best = c;
  }
  return best && best.id !== choices[0]!.id ? best.id : null;
}
