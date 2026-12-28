import { useEffect, useRef } from "react";
import { type BackendEvent } from "@/lib/ipc";

/** Subscribe to streaming backend events, optionally filtered by request id. */
export function useBackendEvents(
  handler: (event: BackendEvent) => void,
  filterId?: string | null,
): void {
  const cb = useRef(handler);
  cb.current = handler;
  useEffect(() => {
    return window.conxa.onEvent((event) => {
      if (filterId != null && event.id !== filterId) return;
      cb.current(event);
    });
  }, [filterId]);
}
