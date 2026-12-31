/** `next/navigation` for harness bundles that run outside Next: a replace only rewrites the address bar. */
const router = {
  replace: (url: string) => window.history.replaceState(null, "", url)
};

export function useRouter() {
  return router;
}
