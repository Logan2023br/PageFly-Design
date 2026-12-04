"use client";

import { RecoveringError } from "@/components/RecoveringError";

/* A page that failed to render: spin and try again — see RecoveringError. */
export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  return <RecoveringError error={error} retry={retry} />;
}
