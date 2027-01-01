import { useEffect, type RefObject } from "react";

/** Moves focus to the search box when "/" is pressed outside a text field. */
export function useSearchFocusShortcut(searchInputRef: RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const { target } = event;
      const typing = target instanceof HTMLElement
        && (target.isContentEditable || target.matches("input, textarea, select"));
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || typing) return;
      event.preventDefault();
      searchInputRef.current?.focus();
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [searchInputRef]);
}
