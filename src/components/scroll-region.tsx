"use client";

import { useCallback, useRef, useSyncExternalStore, type ReactNode } from "react";

/** Only scrollable content needs a keyboard focus stop for arrow-key scrolling. */
export function ScrollRegion({
  as: Region = "section",
  children,
  className,
  label
}: {
  as?: "section" | "pre";
  children: ReactNode;
  className?: string;
  label: string;
}) {
  const regionRef = useRef<HTMLElement>(null);
  const subscribe = useCallback((onChange: () => void) => {
    const region = regionRef.current;
    if (!region) return () => {};

    const sizes = new ResizeObserver(onChange);
    const observeSizes = () => {
      for (const element of [region, ...region.children]) sizes.observe(element);
    };
    const content = new MutationObserver(() => {
      observeSizes();
      onChange();
    });
    observeSizes();
    content.observe(region, { childList: true, subtree: true, characterData: true });
    return () => {
      sizes.disconnect();
      content.disconnect();
    };
  }, []);
  const scrollable = useSyncExternalStore(subscribe, () => overflows(regionRef.current), () => false);

  return (
    <Region
      ref={(node: HTMLElement | null) => {
        regionRef.current = node;
      }}
      aria-label={label}
      className={className}
      role={Region === "pre" ? "region" : undefined}
      tabIndex={scrollable ? 0 : undefined}
    >
      {children}
    </Region>
  );
}

function overflows(region: HTMLElement | null) {
  return region !== null
    && (region.scrollWidth > region.clientWidth || region.scrollHeight > region.clientHeight);
}
