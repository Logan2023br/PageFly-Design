"use client";

import { useEffect } from "react";

/* ==========================================================================
   GTM never runs on an admin screen. Its snippet (components/GoogleTagManager)
   skips admin paths, but only on the first page load: an admin who opened a
   public page first and then came here by a client-side link would carry the
   container's tags into admin, where they could read lead emails and phones.
   So if the container is loaded, the page is loaded again — fresh, at this
   admin URL, where the snippet does not start it.
   ========================================================================== */
export function NoTagManager() {
  useEffect(() => {
    if ((window as { google_tag_manager?: unknown }).google_tag_manager) window.location.reload();
  }, []);
  return null;
}
