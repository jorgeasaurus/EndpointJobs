export const accountMenuMargin = 12;
export const accountMenuGap = 8;
const accountMenuPreferredWidth = 280;

type Size = { width: number; height: number };

/**
 * The panel used to be absolutely positioned with its right edge on the
 * trigger. On a phone the trigger is a 44px icon left of the other header
 * controls, so a ~273px panel started near x = -44. Keep the right-edge
 * anchor, then shift and narrow until both sides keep the margin.
 */
export function placeAccountMenuPanel(
  trigger: { top: number; right: number; bottom: number; left: number },
  viewport: Size,
  panel: Size
) {
  const width = Math.min(panel.width, availableWidth(viewport.width));
  const maxLeft = viewport.width - accountMenuMargin - width;
  const left = Math.max(accountMenuMargin, Math.min(trigger.right - width, maxLeft));

  const below = trigger.bottom + accountMenuGap;
  const above = trigger.top - accountMenuGap - panel.height;
  const lowestTop = viewport.height - accountMenuMargin - panel.height;
  if (below <= lowestTop) return { top: below, left, width };
  return { top: above >= accountMenuMargin ? above : Math.max(accountMenuMargin, lowestTop), left, width };
}

export function accountMenuWidth(viewportWidth: number) {
  return Math.min(accountMenuPreferredWidth, availableWidth(viewportWidth));
}

function availableWidth(viewportWidth: number) {
  return Math.max(0, viewportWidth - accountMenuMargin * 2);
}
