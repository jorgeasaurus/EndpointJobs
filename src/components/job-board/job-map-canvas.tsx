"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { LocateFixed, X, ZoomIn, ZoomOut, type LucideIcon } from "lucide-react";
import type { GeoJSONSource, MapGeoJSONFeature } from "maplibre-gl";
import Map, { Layer, Popup, Source, type MapLayerMouseEvent, type MapRef } from "react-map-gl/maplibre";

import { buildJobMapPoints, type JobMapPoint, type JobMapRecord } from "@/lib/job-map";

import { loadClusterSelection } from "./job-map-activation";
import {
  clusterCountLayer,
  clusterLayer,
  clusterMaxZoom,
  darkRasterStyle,
  defaultCenter,
  getSelectedPointLayer,
  interactiveLayerIds,
  maxZoom,
  minZoom,
  sourceId,
  unclusteredLayerId,
  unclusteredPointLayer
} from "./job-map-config";
import {
  buildFeatureCollection,
  buildJobPopup,
  getBestRenderedFocus,
  getEventFeature,
  getJobBounds,
  getVisiblePopup,
  selectHoveredPopup,
  type ActivePopup,
  type PopupSelection
} from "./job-map-features";
import { JobMapPopupContent } from "./job-map-popup";

type PopupProps = { onClose: () => void; popup: ActivePopup };

export function JobMapCanvas({ jobs }: { jobs: readonly JobMapRecord[] }) {
  const mapRef = useRef<MapRef>(null);
  const points = useMemo(() => buildJobMapPoints(jobs), [jobs]);
  const { activate, cancel, close, hover, popup } = usePopupSelection(mapRef, points);
  const [zoomLevel, setZoomLevel] = useState(minZoom);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => fitToJobs(mapRef.current, points, 420));
    return () => window.cancelAnimationFrame(frame);
  }, [points]);

  return (
    <div
      className={popup ? "job-map-canvas-wrap job-map-canvas-wrap--active-popup" : "job-map-canvas-wrap"}
      id="job-map-canvas"
    >
      <Map
        ref={mapRef}
        attributionControl={false}
        cooperativeGestures={true}
        initialViewState={{ latitude: defaultCenter[1], longitude: defaultCenter[0], zoom: minZoom }}
        interactiveLayerIds={interactiveLayerIds}
        mapStyle={darkRasterStyle}
        maxZoom={maxZoom}
        minZoom={minZoom}
        workerUrl="/maplibre/maplibre-gl-worker.mjs"
        onClick={(event) => void activate(getEventFeature(event))}
        onLoad={() => window.requestAnimationFrame(() => fitToJobs(mapRef.current, points, 700))}
        onMouseLeave={(event) => {
          event.target.getCanvas().style.cursor = "";
        }}
        onMouseMove={hover}
        onMoveStart={cancel}
        onMove={(event) => {
          cancel();
          setZoomLevel(Number(event.viewState.zoom.toFixed(2)));
        }}
        onTouchEnd={(event) => void activate(getEventFeature(event))}
        renderWorldCopies={false}
        reuseMaps
        style={{ height: "100%", width: "100%" }}
      >
        <JobLayers points={points} selectedJobId={popup?.type === "job" ? popup.jobs[0]?.id : undefined} />

        {popup ? <DesktopPopup onClose={close} popup={popup} /> : null}
      </Map>

      <JobMapAttribution />
      <JobMapControls
        onFitJobs={() => fitToJobs(mapRef.current, points, 520)}
        onZoomIn={() => zoomIn(mapRef.current, points, popup)}
        onZoomOut={() => zoomOut(mapRef.current)}
        zoomLevel={zoomLevel}
      />

      {popup ? <JobMapMobileSheet onClose={close} popup={popup} /> : null}
    </div>
  );
}

function JobLayers({ points, selectedJobId }: { points: JobMapPoint[]; selectedJobId?: string }) {
  const data = useMemo(() => buildFeatureCollection(points), [points]);
  return (
    <Source id={sourceId} cluster clusterMaxZoom={clusterMaxZoom} clusterRadius={52} data={data} type="geojson">
      <Layer {...clusterLayer} />
      <Layer {...clusterCountLayer} />
      <Layer {...unclusteredPointLayer} />
      <Layer {...getSelectedPointLayer(selectedJobId)} />
    </Source>
  );
}

function DesktopPopup({ onClose, popup }: PopupProps) {
  return (
    <Popup
      className="job-map-popup"
      closeButton={false}
      closeOnClick={false}
      latitude={popup.latitude}
      longitude={popup.longitude}
      maxWidth="340px"
      offset={22}
      onClose={onClose}
    >
      <JobMapPopupContent popup={popup} />
    </Popup>
  );
}

/** Owns the open popup and the cluster read that may still be loading one. */
function usePopupSelection(mapRef: { current: MapRef | null }, points: JobMapPoint[]) {
  const [selection, setSelection] = useState<PopupSelection | null>(null);
  const activationRef = useRef<AbortController | null>(null);
  const cancel = () => activationRef.current?.abort();

  useEffect(() => () => activationRef.current?.abort(), [points]);

  function close() {
    cancel();
    setSelection(null);
  }

  function hover(event: MapLayerMouseEvent) {
    const feature = event.features?.[0];
    event.target.getCanvas().style.cursor = feature ? "pointer" : "";
    const popup = feature?.layer.id === unclusteredLayerId ? buildJobPopup(feature) : undefined;
    if (!popup) return;
    cancel();
    setSelection((current) => selectHoveredPopup(current, popup, points));
  }

  async function activate(feature: MapGeoJSONFeature | undefined) {
    close();
    if (!feature) return;
    if (feature.layer.id === unclusteredLayerId) {
      const popup = buildJobPopup(feature);
      if (popup) setSelection({ popup, points });
      return;
    }

    const map = mapRef.current;
    const source = map?.getMap().getSource<GeoJSONSource>(sourceId);
    if (!map || !source) return;
    const activation = new AbortController();
    activationRef.current = activation;
    try {
      const cluster = await loadClusterSelection(source, feature, map.getZoom(), activation.signal);
      if (!cluster) return;
      // The completed selection owns its camera move; later motion cancels only pending work.
      activationRef.current = null;
      setSelection({ popup: cluster.popup, points });
      map.easeTo(cluster.camera);
    } catch (error) {
      // Source updates can invalidate worker cluster IDs while a selection loads.
      if (!activation.signal.aborted) console.warn("Unable to select map cluster", error);
    }
  }

  return { activate, cancel, close, hover, popup: getVisiblePopup(selection, points) };
}

function fitToJobs(map: MapRef | null, points: JobMapPoint[], duration: number) {
  const [first] = points;
  if (!first) {
    map?.easeTo({ center: defaultCenter, duration, zoom: 2.2 });
  } else if (points.length === 1) {
    map?.easeTo({ center: [first.longitude, first.latitude], duration, zoom: 8.2 });
  } else {
    const narrow = window.matchMedia("(max-width: 760px)").matches;
    map?.fitBounds(getJobBounds(points), {
      duration,
      maxZoom: points.length < 8 ? 8.4 : 5.8,
      padding: narrow
        ? { bottom: 72, left: 42, right: 42, top: 34 }
        : { bottom: 74, left: 54, right: 54, top: 50 }
    });
  }
}

function zoomIn(map: MapRef | null, points: JobMapPoint[], popup: ActivePopup | null) {
  if (!map) return;
  const middle = popup ?? points[Math.floor(points.length / 2)];
  const target: [number, number] = middle ? [middle.longitude, middle.latitude] : defaultCenter;
  map.easeTo({
    center: popup ? target : getBestRenderedFocus(map) ?? target,
    duration: 180,
    zoom: Math.min(maxZoom, map.getZoom() + 1)
  });
}

function zoomOut(map: MapRef | null) {
  map?.easeTo({ duration: 220, zoom: Math.max(minZoom, map.getZoom() - 1) });
}

function JobMapAttribution() {
  return (
    <div className="job-map-attribution">
      <a href="https://www.openstreetmap.org/copyright" rel="noopener noreferrer" target="_blank">
        OpenStreetMap
      </a>
      <span>/</span>
      <a href="https://carto.com/attributions" rel="noopener noreferrer" target="_blank">
        CARTO
      </a>
    </div>
  );
}

function JobMapControls({
  onFitJobs,
  onZoomIn,
  onZoomOut,
  zoomLevel
}: {
  onFitJobs: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  zoomLevel: number;
}) {
  const atMaximum = zoomLevel >= maxZoom - 0.01;
  const atMinimum = zoomLevel <= minZoom + 0.01;

  return (
    <div className="job-map-controls" aria-label="Map zoom controls">
      <ControlButton Icon={ZoomIn} disabled={atMaximum} label="Zoom in map" onClick={onZoomIn} title="Zoom in" />
      <ControlButton Icon={ZoomOut} disabled={atMinimum} label="Zoom out map" onClick={onZoomOut} title="Zoom out" />
      <ControlButton Icon={LocateFixed} label="Fit map to jobs" onClick={onFitJobs} title="Fit jobs" />
      <span className="job-map-zoom-readout">{Math.round(zoomLevel * 100)}%</span>
    </div>
  );
}

function ControlButton({
  Icon,
  label,
  ...attributes
}: {
  Icon: LucideIcon;
  disabled?: boolean;
  label: string;
  onClick: () => void;
  title: string;
}) {
  return (
    <button aria-label={label} className="job-map-control-button" {...attributes} type="button">
      <Icon size={15} aria-hidden="true" />
    </button>
  );
}

function JobMapMobileSheet({ onClose, popup }: PopupProps) {
  return (
    <div className="job-map-mobile-sheet">
      <button aria-label="Close selected job" className="job-map-sheet-close" onClick={onClose} type="button">
        <X size={15} aria-hidden="true" />
      </button>
      <JobMapPopupContent popup={popup} />
    </div>
  );
}
