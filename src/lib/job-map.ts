import type { Job } from "@/types/job";

export type JobMapRecord = Pick<
  Job,
  "applyUrl" | "attributionLabel" | "company" | "id" | "mapLocation" | "salary" | "title"
>;

export type JobMapPoint = {
  id: string;
  job: JobMapRecord;
  label: string;
  latitude: number;
  longitude: number;
};

/** One point per mapped job. Jobs at the same coordinates are adjacent and share the first one's pin. */
export function buildJobMapPoints(jobs: readonly JobMapRecord[]) {
  const pointsByCoordinate = new Map<string, JobMapPoint[]>();

  for (const job of jobs) {
    if (!job.mapLocation) continue;
    const coordinate = `${job.mapLocation.latitude.toFixed(3)},${job.mapLocation.longitude.toFixed(3)}`;
    const points = pointsByCoordinate.get(coordinate) ?? [];
    const { label, latitude, longitude } = points[0] ?? job.mapLocation;
    points.push({ id: `${coordinate}:${job.id}`, job, label, latitude, longitude });
    pointsByCoordinate.set(coordinate, points);
  }

  return [...pointsByCoordinate.values()].flat();
}
