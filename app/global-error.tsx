"use client";

import { RecoveringError } from "@/components/RecoveringError";

/* The root layout itself failed: the same spinner, in a page of its own. */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0 }}>
        <RecoveringError error={error} retry={retry} />
      </body>
    </html>
  );
}
