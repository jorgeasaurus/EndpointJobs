import type { ComponentPropsWithoutRef } from "react";

/** `next/link` as a plain anchor, for harness bundles that run outside Next. */
export default function Link({ children, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) {
  return <a {...props}>{children}</a>;
}
