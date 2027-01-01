import type { Route } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { onPlainClick } from "./link-click";

export function ToggleButton({
  activeClassName,
  children,
  href,
  inactiveClassName,
  isActive,
  onClick
}: {
  activeClassName: string;
  children: ReactNode;
  href?: Route<`/${string}`>;
  inactiveClassName: string;
  isActive: boolean;
  onClick: () => void;
}) {
  const className = isActive ? activeClassName : inactiveClassName;
  if (href) {
    return (
      <Link
        aria-current={isActive ? "page" : undefined}
        className={className}
        href={href}
        onClick={onPlainClick(onClick)}
      >
        {children}
      </Link>
    );
  }
  return (
    <button className={className} type="button" aria-pressed={isActive} onClick={onClick}>
      {children}
    </button>
  );
}
