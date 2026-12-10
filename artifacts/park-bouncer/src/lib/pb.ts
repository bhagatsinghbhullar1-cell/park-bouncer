import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetSystemStatusQueryKey,
  getListSpotsQueryKey,
  getListReservationsQueryKey,
  getListActivityQueryKey,
  type SpotStatus,
} from "@workspace/api-client-react";

export const DEMO_CENTER: [number, number] = [43.6489564, -79.3937897];
export const CANADA_CENTER: [number, number] = [56.1304, -106.3468];
export const LAST_RES_KEY = "pb:lastReservationId";

export const STATUS_META: Record<SpotStatus, { label: string; color: string; text: string; bg: string; border: string }> = {
  AVAILABLE: { label: "PARKING SPOT AVAILABLE", color: "hsl(142 82% 52%)", text: "text-go", bg: "bg-go", border: "border-go" },
  RESERVED: { label: "PARKING SPOT RESERVED", color: "hsl(28 100% 56%)", text: "text-hold", bg: "bg-hold", border: "border-hold" },
  OCCUPIED: { label: "PARKING SPOT OCCUPIED", color: "hsl(356 90% 58%)", text: "text-stop", bg: "bg-stop", border: "border-stop" },
  UNAUTHORIZED: { label: "UNAUTHORIZED VEHICLE DETECTED", color: "hsl(356 90% 58%)", text: "text-stop", bg: "bg-stop", border: "border-stop" },
};

export const cad = (n: number) => new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" }).format(n);

export function fmtTime(iso?: string | null) {
  if (!iso) return "--";
  return new Date(iso).toLocaleTimeString("en-CA", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

const EVENT_NAMES = [
  "message", "connected", "update", "spot", "spots", "spot_updated",
  "booking_created", "booking_updated", "sensor_connected", "sensor_disconnected",
  "bouncer_updated", "unauthorized_alert", "activity_added",
  "reservation", "activity", "sensor", "snapshot", "status",
  "SPOT_BOOKED", "SENSOR_CONNECTED", "SENSOR_DISCONNECTED", "SPACE_OCCUPIED", "SPACE_CLEARED", "UNAUTHORIZED_DETECTED",
  "BOUNCER_ARMED", "BOUNCER_DISARMED", "BOUNCER_ACTIVATED", "WARNING_PLAYED", "OWNER_CHECKED_IN", "SPACE_RELEASED",
];

/** Opens one SSE stream and invalidates every live query on any event. */
export function useLiveEvents() {
  const qc = useQueryClient();
  const [live, setLive] = useState(false);
  useEffect(() => {
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        qc.invalidateQueries({ queryKey: getListSpotsQueryKey() });
        qc.invalidateQueries({ queryKey: getListReservationsQueryKey() });
        qc.invalidateQueries({ queryKey: getListActivityQueryKey() });
        qc.invalidateQueries({ queryKey: getGetSystemStatusQueryKey() });
        qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/spots/") });
      }, 60);
    };
    const open = () => {
      es = new EventSource(`${import.meta.env.BASE_URL}api/events`);
      es.onopen = () => { setLive(true); refresh(); };
      es.onerror = () => {
        setLive(false);
        es?.close();
        retry = setTimeout(open, 2500);
      };
      EVENT_NAMES.forEach((n) => es!.addEventListener(n, refresh));
    };
    open();
    return () => { es?.close(); clearTimeout(retry); clearTimeout(timer); };
  }, [qc]);
  return live;
}
