import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  useListReservations,
  useCheckInReservation,
  useReleaseReservation,
  getListReservationsQueryKey,
  getListSpotsQueryKey,
  type Reservation,
} from "@workspace/api-client-react";
import { ShieldCheck } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { cad, fmtTime, LAST_RES_KEY } from "@/lib/pb";

function ResCard({ r, mine }: { r: Reservation; mine: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const checkIn = useCheckInReservation();
  const release = useReleaseReservation();
  const done = () => {
    qc.invalidateQueries({ queryKey: getListReservationsQueryKey() });
    qc.invalidateQueries({ queryKey: getListSpotsQueryKey() });
  };
  const fail = (e: unknown) => toast({ title: "Action failed", description: String((e as { data?: { error?: string } })?.data?.error ?? e), variant: "destructive" });
  const authorized = r.authorized || r.status === "AUTHORIZED";

  return (
    <article className={`border bg-card/60 p-6 pb-rise md:p-8 ${mine ? "border-bone/40" : "hair"}`} data-testid={`card-reservation-${r.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="eyebrow text-[10px] text-muted-foreground">{mine ? "Your reservation" : "Guest reservation"}</div>
          <h2 className="font-display mt-1 text-4xl text-bone">{r.spotName}</h2>
          <p className="text-sm text-muted-foreground">{r.locationLabel}</p>
        </div>
        <span className={`eyebrow border px-2.5 py-1 text-[10.5px] ${authorized ? "border-go/50 text-go" : "border-hold/50 text-hold"}`} data-testid={`status-reservation-${r.id}`}>{authorized ? "Checked in" : r.status}</span>
      </div>
      <dl className="mt-6 grid grid-cols-2 gap-px border hair bg-white/10 md:grid-cols-4">
        {[
          ["Reservation ID", r.id],
          ["Guest", r.guestName],
          ["Duration", `${r.durationMinutes} min`],
          ["Expires", fmtTime(r.expiresAt)],
        ].map(([k, v]) => (
          <div key={k} className="bg-card p-3">
            <dt className="eyebrow text-[9.5px] text-muted-foreground">{k}</dt>
            <dd className="mt-1 truncate font-mono text-[12.5px] text-bone" data-testid={k === "Reservation ID" ? "text-reservation-id" : undefined}>{v}</dd>
          </div>
        ))}
      </dl>
      {r.vehicleNote && <p className="mt-3 text-sm text-muted-foreground">Vehicle: {r.vehicleNote}</p>}
      <div className="mt-4 flex items-baseline justify-between border-t hair pt-4">
        <span className="eyebrow text-[10px] text-hold">Demo pricing — no real charge</span>
        <span className="font-display text-3xl text-bone">{cad(r.demoTotalCad)}</span>
      </div>
      <div className="mt-6 grid gap-3 sm:grid-cols-[2fr_1fr]">
        <button disabled={authorized || checkIn.isPending} onClick={() => checkIn.mutate({ reservationId: r.id }, { onSuccess: () => { done(); toast({ title: "Checked in", description: "Vehicle authorized. The bouncer will stay quiet." }); }, onError: fail })}
          className="inline-flex items-center justify-center gap-2 bg-go py-5 text-lg font-extrabold tracking-[0.16em] text-background active:scale-[.98] disabled:opacity-50" data-testid={`button-check-in-${r.id}`}>
          <ShieldCheck className="h-5 w-5" /> {authorized ? "VEHICLE AUTHORIZED" : checkIn.isPending ? "CHECKING IN..." : "CHECK IN"}
        </button>
        <button disabled={release.isPending} onClick={() => { if (confirm("Release this space? It becomes available to others immediately.")) release.mutate({ reservationId: r.id }, { onSuccess: () => { done(); if (mine) localStorage.removeItem(LAST_RES_KEY); toast({ title: "Space released" }); }, onError: fail }); }}
          className="border hair py-5 text-sm font-bold tracking-[0.16em] text-muted-foreground hover:border-stop hover:text-stop" data-testid={`button-release-${r.id}`}>
          {release.isPending ? "RELEASING..." : "RELEASE SPACE"}
        </button>
      </div>
      {!authorized && <p className="mt-3 text-xs text-muted-foreground">Arrived? Check in so the bouncer knows this car belongs here. Until then, any car in the spot gets yelled at.</p>}
    </article>
  );
}

export default function BookingPage() {
  const { data, isLoading, isError, refetch } = useListReservations();
  const mineId = typeof window !== "undefined" ? localStorage.getItem(LAST_RES_KEY) : null;
  const active = (data ?? []).filter((r) => r.status !== "RELEASED").sort((a, b) => (a.id === mineId ? -1 : b.id === mineId ? 1 : 0));

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-10 md:px-8 md:py-16">
      <div className="eyebrow text-[10px] text-muted-foreground">My booking</div>
      <h1 className="font-display mt-2 text-5xl text-bone md:text-7xl">Your spot, <em className="text-hold">on hold.</em></h1>
      <div className="mt-10 space-y-6">
        {isLoading ? <Skeleton className="h-80 w-full" /> : isError ? (
          <div className="border border-stop/40 p-6 text-stop">Could not load reservations. <button onClick={() => refetch()} className="underline">Retry</button></div>
        ) : active.length === 0 ? (
          <div className="border hair p-10 text-center">
            <p className="font-display text-3xl text-bone">No active reservation.</p>
            <p className="mt-2 text-muted-foreground">Spot #001 near Northeastern Toronto is waiting.</p>
            <Link href="/" className="mt-6 inline-block bg-go px-6 py-3 text-sm font-extrabold tracking-[0.16em] text-background" data-testid="link-browse">FIND PARKING</Link>
          </div>
        ) : active.map((r) => <ResCard key={r.id} r={r} mine={r.id === mineId} />)}
      </div>
    </div>
  );
}
