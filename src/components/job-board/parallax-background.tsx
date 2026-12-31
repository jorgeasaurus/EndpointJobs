"use client";

import { useEffect, useRef } from "react";

export function ParallaxBackground() {
  const hostRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    const field = fieldRef.current;
    if (!host || !field || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return undefined;

    let unmounted = false;
    let cleanup: (() => void) | undefined;
    void import("./dither-field").then(({ mountDitherField }) => {
      if (!unmounted) cleanup = mountDitherField(host, field);
    });
    return () => {
      unmounted = true;
      cleanup?.();
    };
  }, []);

  return (
    <div ref={fieldRef} className="parallax-field" aria-hidden="true">
      <div ref={hostRef} className="parallax-dither-host" />
    </div>
  );
}
