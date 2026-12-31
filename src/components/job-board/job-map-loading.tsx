const loadingPixels = ["nw", "n", "ne", "w", "c", "e", "sw", "s", "se"];

// Adapted from Beautiful UI's Loading State primitive.
// https://www.beautifului.dev/#loading-state
export function JobMapCanvasLoading() {
  return (
    <div
      aria-busy="true"
      className="job-map-canvas-wrap job-map-canvas-wrap--loading"
      id="job-map-canvas"
    >
      <output className="beautiful-loading-state beautiful-loading-state--orbit" aria-live="polite">
        <span className="beautiful-loading-pixels" aria-hidden="true">
          {loadingPixels.map((pixel) => <span key={pixel} />)}
        </span>
        <span className="beautiful-loading-label">Loading map</span>
      </output>
    </div>
  );
}
