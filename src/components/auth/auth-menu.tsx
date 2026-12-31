"use client";

import { LogIn, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { canShowSignInOffer } from "@/lib/auth/session";

import { AccountMenu } from "./account-menu";
import { AuthProviderButtons } from "./auth-provider-buttons";
import { closeDialogOnBackdrop } from "./dialog-backdrop";
import { registerSignInOpener } from "./open-sign-in";
import { useSignInSession } from "./sign-in-session";

export function AuthMenu() {
  const session = useSignInSession();
  if (canShowSignInOffer(session)) return <SignInOffer />;
  return session.account.kind === "none" ? null : <AccountMenu email={session.account.email} />;
}

function SignInOffer() {
  const dialogTitleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [providerReset, setProviderReset] = useState(0);
  const openSignIn = useCallback(() => {
    setProviderReset((value) => value + 1);
    dialogRef.current?.showModal();
  }, []);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    // showModal focuses the first provider button, then this key remounts it and
    // drops that focus onto the dialog. Put it back on Continue with Google.
    if (dialog?.open) dialog.querySelector<HTMLButtonElement>(".auth-provider")?.focus();
  }, [providerReset]);

  useEffect(() => registerSignInOpener(openSignIn), [openSignIn]);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.addEventListener("click", closeDialogOnBackdrop);
    dialog?.addEventListener("keydown", trapTab);
    return () => {
      dialog?.removeEventListener("click", closeDialogOnBackdrop);
      dialog?.removeEventListener("keydown", trapTab);
    };
  }, []);

  return (
    <>
      <button
        className="feedback-link auth-entry"
        type="button"
        aria-haspopup="dialog"
        onClick={openSignIn}
      >
        <LogIn size={15} aria-hidden="true" />
        <span className="auth-entry-label">Sign in</span>
      </button>
      <dialog
        ref={dialogRef}
        className="auth-dialog"
        aria-labelledby={dialogTitleId}
      >
        <form method="dialog" className="auth-dialog-body">
          <h2 id={dialogTitleId}>Sign in to Endpoint Jobs</h2>
          <p>{"Save jobs, keep your filters, and hide what you've seen."}</p>
          <AuthProviderButtons key={providerReset} />
          <p className="auth-dialog-privacy">
            By continuing you agree to the{" "}
            {/* Same-route navigation does not unmount this dialog, so the backdrop would stay up. */}
            <Link href="/privacy" onClick={() => dialogRef.current?.close()}>
              Privacy policy
            </Link>
          </p>
          <button className="auth-dialog-close" type="submit" aria-label="Close">
            <X size={18} aria-hidden="true" />
          </button>
        </form>
      </dialog>
    </>
  );
}

/** Keeps Tab on the dialog's controls. A modal dialog alone lets it leave for the browser's own. */
function trapTab(event: KeyboardEvent) {
  const dialog = event.currentTarget;
  if (event.key !== "Tab" || !(dialog instanceof HTMLDialogElement)) return;
  const stops = [...dialog.querySelectorAll<HTMLElement>("a[href], button:not([disabled])")];
  const active = document.activeElement;
  const leaving = event.shiftKey
    ? active === stops[0] || active === dialog || !dialog.contains(active)
    : active === stops.at(-1);
  if (!leaving) return;
  event.preventDefault();
  stops.at(event.shiftKey ? -1 : 0)?.focus();
}
