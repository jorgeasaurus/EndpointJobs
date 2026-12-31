"use client";

import { UserRound } from "lucide-react";
import Link from "next/link";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { accountMenuWidth, placeAccountMenuPanel } from "@/lib/auth/account-menu-placement";
import { SIGN_OUT_PATH } from "@/lib/auth/sign-out-navigation";

export function AccountMenu({ email }: { email: string }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    if (!open || !trigger || !panel) return undefined;

    const stopPlacing = keepPanelPlaced(trigger, panel);
    // Focus the panel, not Sign out. A held Enter that opened the menu must not
    // land on the submit button. Tab moves to Account, then Sign out.
    panel.focus();
    const stopDismissing = dismissPanel(trigger, panel, () => {
      setOpen(false);
      requestAnimationFrame(() => trigger.focus());
    });
    return () => {
      stopPlacing();
      stopDismissing();
    };
  }, [open]);

  const panel = (
    <div
      ref={panelRef}
      id={panelId}
      className="auth-menu-panel"
      hidden={!open}
      tabIndex={-1}
      aria-label="Account"
    >
      <p className="auth-menu-email" title={email}>
        {email}
      </p>
      <Link className="auth-menu-action" href="/account">Account</Link>
      <SignOutForm />
    </div>
  );

  return (
    <div className="auth-menu">
      <button
        ref={triggerRef}
        className="feedback-link auth-entry"
        type="button"
        aria-label={`Account menu for ${email}`}
        aria-expanded={open}
        aria-controls={panelId}
        onKeyDown={(event) => {
          if (event.repeat) event.preventDefault();
        }}
        onClick={() => setOpen((value) => !value)}
      >
        <UserRound size={15} aria-hidden="true" />
        <span className="auth-entry-label">{email}</span>
      </button>
      {open ? createPortal(panel, document.body) : panel}
    </div>
  );
}

/** A native POST reloads the document. A server-action redirect to / would keep this email state. */
function SignOutForm() {
  return (
    <form action={SIGN_OUT_PATH} method="post">
      <button className="auth-menu-action" type="submit">
        Sign out
      </button>
    </form>
  );
}

function keepPanelPlaced(trigger: HTMLElement, panel: HTMLElement) {
  let frame = 0;
  const schedule = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => placePanel(trigger, panel));
  };
  const observer = new ResizeObserver(schedule);

  placePanel(trigger, panel);
  observer.observe(panel);
  window.addEventListener("resize", schedule);
  window.addEventListener("scroll", schedule, { capture: true, passive: true });
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    window.removeEventListener("resize", schedule);
    window.removeEventListener("scroll", schedule, true);
  };
}

function placePanel(trigger: HTMLElement, panel: HTMLElement) {
  const viewport = { width: document.documentElement.clientWidth, height: window.innerHeight };
  const width = accountMenuWidth(viewport.width);
  panel.style.width = `${width}px`;
  const { height } = panel.getBoundingClientRect();
  const { left, top } = placeAccountMenuPanel(trigger.getBoundingClientRect(), viewport, { width, height });
  Object.assign(panel.style, { position: "fixed", top: `${top}px`, left: `${left}px` });
  // Fixed coordinates are viewport-relative unless an ancestor (the header's
  // backdrop-filter, for example) becomes the containing block. One measurement
  // corrects that drift. Portaling to body also escapes the page's overflow clip.
  const actual = panel.getBoundingClientRect();
  panel.style.left = `${left - (actual.left - left)}px`;
  panel.style.top = `${top - (actual.top - top)}px`;
  panel.dataset.placed = "true";
}

/** Closes on Escape or an outside press, and keeps Tab inside the panel. */
function dismissPanel(trigger: HTMLElement, panel: HTMLElement, close: () => void) {
  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== "Escape" && event.key !== "Tab") return;
    event.preventDefault();
    if (event.key === "Escape") {
      close();
      return;
    }
    const stops = [panel, ...panel.querySelectorAll<HTMLElement>("a[href], button:not([disabled])")];
    const index = stops.findIndex((stop) => stop === document.activeElement);
    const next = event.shiftKey ? stops.at(Math.max(index, 0) - 1) : stops[(index + 1) % stops.length];
    next?.focus();
  }

  function onPointerDown({ button, target }: PointerEvent) {
    const inside = target instanceof Node && (trigger.contains(target) || panel.contains(target));
    if (button === 0 && !inside) close();
  }

  document.addEventListener("keydown", onKeyDown);
  document.addEventListener("pointerdown", onPointerDown);
  return () => {
    document.removeEventListener("keydown", onKeyDown);
    document.removeEventListener("pointerdown", onPointerDown);
  };
}
