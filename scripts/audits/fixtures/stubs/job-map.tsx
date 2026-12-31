import type { BoardMap } from "@/components/job-board/use-board-results";

/** Every status the map was given, in order. */
export const mapStatuses: string[] = [];

/** The map without its WebGL canvas, for harness bundles. */
export function JobMap({ map, onExpandedChange }: { map: BoardMap; onExpandedChange: (expanded: boolean) => void }) {
  if (mapStatuses.at(-1) !== map.status) mapStatuses.push(map.status);
  return (
    <button type="button" onClick={() => onExpandedChange(map.status === "idle")}>
      {map.status === "idle" ? "Show map" : "Hide map"}
    </button>
  );
}
