import type { Feature, FeatureCollection, Point } from "geojson";
import type { LngLatBoundsLike } from "maplibre-gl";
import type { MapLayerMouseEvent, MapLayerTouchEvent, MapRef } from "react-map-gl/maplibre";

import type { JobMapPoint } from "@/lib/job-map";

import { interactiveLayerIds } from "./job-map-config";

const previewFields = ["applyUrl", "company", "location", "salary", "title"] as const;

export type JobPreview = Record<(typeof previewFields)[number], string> & { id: string };

type JobFeatureProperties = Omit<JobPreview, "id"> & {
  hasSalary: boolean;
  latitude: number;
  longitude: number;
  pointId: string;
};

export type ActivePopup = {
  count: number;
  jobs: JobPreview[];
  key: string;
  label: string;
  latitude: number;
  longitude: number;
  type: "cluster" | "job";
};

export type PopupSelection = {
  popup: ActivePopup;
  points: JobMapPoint[];
};

function previewFor({ id, job, label }: JobMapPoint): JobPreview {
  return {
    applyUrl: job.applyUrl ?? "",
    company: job.company,
    id,
    location: label,
    salary: job.salary?.label || "Salary not listed",
    title: job.title
  };
}

export function buildFeatureCollection(points: JobMapPoint[]): FeatureCollection<Point, JobFeatureProperties> {
  return {
    type: "FeatureCollection",
    features: points.map((point) => {
      const { id: pointId, ...preview } = previewFor(point);
      const { latitude, longitude } = point;
      return {
        type: "Feature",
        geometry: { coordinates: [longitude, latitude], type: "Point" },
        properties: { ...preview, hasSalary: Boolean(point.job.salary), latitude, longitude, pointId }
      };
    })
  };
}

/** The selected popup, unless its jobs no longer match the points on the map. */
export function getVisiblePopup(selection: PopupSelection | null, points: JobMapPoint[]) {
  if (!selection || selection.points !== points || selection.popup.jobs.length === 0) return null;
  const { popup } = selection;
  return popup.jobs.every((job) => matchesCurrentPoint(popup, job, points)) ? popup : null;
}

function matchesCurrentPoint(popup: ActivePopup, job: JobPreview, points: JobMapPoint[]) {
  const point = points.find(({ id }) => id === job.id) ?? points.find((candidate) => candidate.job.id === job.id);
  if (!point) return false;
  const current = previewFor(point);
  if (previewFields.some((field) => job[field] !== current[field])) return false;
  return popup.type === "cluster" || (
    popup.latitude === point.latitude && popup.longitude === point.longitude && popup.label === point.label
  );
}

export function selectHoveredPopup(
  current: PopupSelection | null,
  popup: ActivePopup,
  points: JobMapPoint[]
): PopupSelection {
  return current?.popup.key === popup.key && getVisiblePopup(current, points) ? current : { popup, points };
}

/** The cluster or job under the pointer. Touch events can arrive without features, so those query the map. */
export function getEventFeature({ features, point, target }: MapLayerMouseEvent | MapLayerTouchEvent) {
  return features?.[0] ?? target.queryRenderedFeatures(point, { layers: interactiveLayerIds })[0];
}

export function buildJobPopup(feature: Feature): ActivePopup | undefined {
  const preview = readJobPreview(feature);
  const tileCoordinates = getFeatureCoordinates(feature);
  if (!preview || !tileCoordinates) return undefined;
  return {
    count: 1,
    jobs: [preview],
    key: `job:${preview.id}`,
    label: preview.location,
    // Rendered tile geometry is quantized; preserve source precision for snapshot validation.
    latitude: getNumericProperty(feature, "latitude") ?? tileCoordinates[1],
    longitude: getNumericProperty(feature, "longitude") ?? tileCoordinates[0],
    type: "job"
  };
}

export function readJobPreview(feature: Feature): JobPreview | undefined {
  const text = (key: string) => {
    const value: unknown = feature.properties?.[key];
    return typeof value === "string" ? value : "";
  };
  const id = text("pointId") || text("jobId");
  const title = text("title");
  const company = text("company");
  if (!id || !title || !company) return undefined;
  return {
    applyUrl: text("applyUrl"),
    company,
    id,
    location: text("location") || "Mapped job",
    salary: text("salary") || "Salary not listed",
    title
  };
}

export function getFeatureCoordinates({ geometry }: Feature): [number, number] | undefined {
  if (geometry.type !== "Point") return undefined;
  const [longitude, latitude] = geometry.coordinates;
  return longitude === undefined || latitude === undefined ? undefined : [longitude, latitude];
}

export function getNumericProperty(feature: Feature, key: string) {
  const value: unknown = feature.properties?.[key];
  return typeof value === "number" ? value : undefined;
}

/** The largest cluster on screen, so zooming in heads for the most jobs. */
export function getBestRenderedFocus(map: MapRef) {
  const jobCount = (feature: Feature) => getNumericProperty(feature, "point_count") ?? 1;
  const [largest] = map.queryRenderedFeatures({ layers: interactiveLayerIds })
    .sort((first, second) => jobCount(second) - jobCount(first));
  return largest && getFeatureCoordinates(largest);
}

export function getJobBounds(points: JobMapPoint[]): LngLatBoundsLike {
  const longitudes = points.map((point) => point.longitude);
  const latitudes = points.map((point) => point.latitude);
  return [
    [Math.min(...longitudes), Math.min(...latitudes)],
    [Math.max(...longitudes), Math.max(...latitudes)]
  ];
}
