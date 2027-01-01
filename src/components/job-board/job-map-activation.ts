import type { Feature } from "geojson";
import type { GeoJSONSource } from "maplibre-gl";

import { maxZoom } from "./job-map-config";
import {
  getFeatureCoordinates,
  getNumericProperty,
  readJobPreview,
  type ActivePopup
} from "./job-map-features";

const maximumPopupJobs = 6;

export async function loadClusterSelection(
  source: Pick<GeoJSONSource, "getClusterLeaves" | "getClusterExpansionZoom">,
  feature: Feature,
  currentZoom: number,
  signal: AbortSignal
) {
  const center = getFeatureCoordinates(feature);
  const clusterId = getNumericProperty(feature, "cluster_id");
  const count = getNumericProperty(feature, "point_count");
  if (!center || clusterId === undefined || count === undefined) return undefined;

  const [leaves, expansionZoom] = await Promise.all([
    source.getClusterLeaves(clusterId, Math.min(count, maximumPopupJobs), 0),
    source.getClusterExpansionZoom(clusterId)
  ]);
  if (signal.aborted) return undefined;

  const jobs = leaves.flatMap((leaf) => readJobPreview(leaf) ?? []);
  const [longitude, latitude] = center;
  const popup: ActivePopup = {
    count,
    jobs,
    key: `cluster:${clusterId}:${count}`,
    label: jobs[0] ? `${count} jobs near ${jobs[0].location}` : `${count} jobs in this area`,
    latitude,
    longitude,
    type: "cluster"
  };
  return {
    popup,
    camera: { center, duration: 300, zoom: Math.min(maxZoom, expansionZoom, currentZoom + 1.15) }
  };
}
