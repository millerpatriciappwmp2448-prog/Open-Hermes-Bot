export type ChatScrollMetrics = {
  offsetY: number;
  contentHeight: number;
  layoutHeight: number;
};

export type ChatScrollDecisionState = {
  prevShowScrollDown: boolean;
  isProgrammaticScroll: boolean;
  isUserDragging: boolean;
};

export type ChatScrollDecision = {
  nearBottom: boolean;
  showScrollDown: boolean;
  distanceFromBottom: number;
};

/**
 * Compute whether the chat transcript is pinned near the bottom and whether the
 * floating jump-to-bottom button should be shown. Uses hysteresis + programmatic
 * scroll suppression so streaming growth or keyboard layout shifts never flash
 * the arrow while the user is already at the latest message.
 */
export function computeChatScrollBottomState(
  metrics: ChatScrollMetrics,
  state: ChatScrollDecisionState,
): ChatScrollDecision {
  const contentHeight = Number.isFinite(metrics.contentHeight) ? Math.max(0, metrics.contentHeight) : 0;
  const layoutHeight = Number.isFinite(metrics.layoutHeight) ? Math.max(0, metrics.layoutHeight) : 0;
  const offsetY = Number.isFinite(metrics.offsetY) ? Math.max(0, metrics.offsetY) : 0;
  const maxScrollY = Math.max(0, contentHeight - layoutHeight);
  const distanceFromBottom = Math.max(0, maxScrollY - offsetY);

  if (maxScrollY <= 40) {
    return { nearBottom: true, showScrollDown: false, distanceFromBottom: 0 };
  }
  if (state.isProgrammaticScroll && !state.isUserDragging) {
    return { nearBottom: true, showScrollDown: false, distanceFromBottom };
  }
  if (distanceFromBottom <= 80) {
    return { nearBottom: true, showScrollDown: false, distanceFromBottom };
  }
  if (distanceFromBottom > 260) {
    return { nearBottom: false, showScrollDown: true, distanceFromBottom };
  }
  return {
    nearBottom: distanceFromBottom <= 120,
    showScrollDown: state.prevShowScrollDown && distanceFromBottom > 120,
    distanceFromBottom,
  };
}
