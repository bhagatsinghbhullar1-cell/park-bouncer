import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  useBookSpot,
  useCreateSensorSession,
  useGetSpot,
  getGetSpotQueryKey,
  getListSpotsQueryKey,
  getListReservationsQueryKey,
  type ParkingSpot,
  type SensorPairingSession,
} from "@workspace/api-client-react";
import { Check, Copy, RefreshCw, Smartphone, Wifi, WifiOff } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { cad, fmtTime, LAST_RES_KEY, STATUS_META } from "@/lib/pb";
import { StatusPill } from "@/components/shell";

const DURATIONS = [30, 60, 120, 240, 480];

export function SensorBadge({ connected }: { connected: boolean }) {
  return (
    <span data-testid="status-sensor" className={`eyebrow inline-flex items-center gap-2 text-[10.5px] ${connected ? "text-go" : "text-muted-foreground"}`}>
      {connected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
      Sensor: {connected ? "Connected" : "Not Connected"}
    </span>
  );
}

export function SpotSummary({ spot }: { spot: ParkingSpot }) {
  const m = STATUS_META[spot.status];
  return (
    <div>
      <div className="eyebrow text-[10px] text-muted-foreground">PARK BOUNCER</div>
      <h2 className="font-display mt-1 text-4xl text-bone" data-testid="text-spot-name">Parking Spot #{spot.code}</h2>
      <p className="mt-1 text-sm text-muted-foreground">Location: {spot.locationLabel}</p>
      <div className={`mt-4 border-l-2 pl-3 ${m.border}`}>
        <div className={`text-[13px] font-extrabold tracking-[0.14em] ${m.text} ${spot.status === "UNAUTHORIZED" ? "pb-pulse" : ""}`}>{m.label}</div>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <StatusPill status={spot.status} />
          <SensorBadge connected={spot.sensorConnected} />
        </div>
      </div>
      {spot.lastWarningLine && (
        <blockquote className="font-display mt-4 border-y hair py-3 text-xl italic text-stop">"{spot.lastWarningLine}"</blockquote>
      )}
      <p className="mt-4 text-[11.5px] leading-relaxed text-muted-foreground" data-testid="text-disclaimer">
        {spot.disclaimer || "This is a demonstration parking spot near campus. It is not officially operated by Northeastern University."}
      </p>
    </div>
  );
}

export function BookingForm({ spot, onBooked }: { spot: ParkingSpot; onBooked?: () => void }) {
  const [name, setName] = useState("");
  const [dur, setDur] = useState(60);
  const [note, setNote] = useState("");
  const qc = useQueryClient();
  const [, nav] = useLocation();
  const { toast } = useToast();
  const book = useBookSpot();
  const total = (spot.hourlyRateCad * dur) / 60;
  const blocked = spot.status !== "AVAILABLE";

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    book.mutate(
      { spotId: spot.id, data: { guestName: name.trim(), durationMinutes: dur, vehicleNote: note.trim() || undefined } },
      {
        onSuccess: (r) => {
          localStorage.setItem(LAST_RES_KEY, r.reservation.id);
          qc.invalidateQueries({ queryKey: getListSpotsQueryKey() });
          qc.invalidateQueries({ queryKey: getListReservationsQueryKey() });
          qc.invalidateQueries({ queryKey: getGetSpotQueryKey(spot.id) });
          toast({ title: "Spot reserved", description: `Reservation ${r.reservation.id}. Check in on arrival.` });
          onBooked?.();
          nav("/booking");
        },
        onError: (err) => toast({ title: "Booking failed", description: String((err as { data?: { error?: string } })?.data?.error ?? err), variant: "destructive" }),
      },
    );
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <label className="block">
        <span className="eyebrow text-[10px] text-muted-foreground">Guest name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} required placeholder="Priya Ramanathan" data-testid="input-guest-name"
          className="mt-1.5 w-full border-b hair bg-transparent py-2 text-lg text-bone outline-none placeholder:text-muted-foreground/50 focus:border-go" />
      </label>
      <div>
        <span className="eyebrow text-[10px] text-muted-foreground">Duration</span>
        <div className="mt-2 grid grid-cols-5 border hair">
          {DURATIONS.map((d) => (
            <button type="button" key={d} onClick={() => setDur(d)} data-testid={`button-duration-${d}`}
              className={`py-2.5 text-sm font-semibold transition-colors ${dur === d ? "bg-bone text-background" : "text-muted-foreground hover:text-bone"}`}>
              {d < 60 ? `${d}m` : `${d / 60}h`}
            </button>
          ))}
        </div>
      </div>
      <label className="block">
        <span className="eyebrow text-[10px] text-muted-foreground">Vehicle note (optional)</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Red hatchback, toy model" data-testid="input-vehicle-note"
          className="mt-1.5 w-full border-b hair bg-transparent py-2 text-bone outline-none placeholder:text-muted-foreground/50 focus:border-go" />
      </label>
      <div className="flex items-end justify-between border-t hair pt-3">
        <div>
          <div className="eyebrow text-[10px] text-hold">Demo pricing — no charge</div>
          <div className="text-xs text-muted-foreground">{cad(spot.hourlyRateCad)} / hour</div>
        </div>
        <div className="font-display text-3xl text-bone" data-testid="text-demo-total">{cad(total)}</div>
      </div>
      <button type="submit" disabled={blocked || book.isPending || !name.trim()} data-testid="button-confirm-booking"
        className="w-full bg-go py-4 text-[15px] font-extrabold tracking-[0.16em] text-background transition-transform active:scale-[.98] disabled:opacity-40">
        {blocked ? `SPOT ${spot.status}` : book.isPending ? "RESERVING..." : "CONFIRM BOOKING"}
      </button>
    </form>
  );
}

export function SensorPairPanel({ spotId }: { spotId: string }) {
  const create = useCreateSensorSession();
  const [session, setSession] = useState<SensorPairingSession | null>(null);
  const [copied, setCopied] = useState(false);
  const { data: spot } = useGetSpot(spotId, { query: { enabled: !!spotId, queryKey: getGetSpotQueryKey(spotId) } });
  const mutRef = useRef(create.mutate);
  mutRef.current = create.mutate;

  const generate = () => mutRef.current({ data: { spotId, origin: window.location.origin } }, { onSuccess: setSession });
  useEffect(() => { if (spotId) generate(); }, [spotId]); // eslint-disable-line react-hooks/exhaustive-deps

  const connected = !!spot?.sensorConnected;

  return (
    <div className="grid gap-6 md:grid-cols-[auto_1fr] md:items-start">
      <div className={`relative grid h-64 w-64 place-items-center self-center justify-self-center border-2 bg-bone p-3 transition-colors ${connected ? "border-go" : "border-bone"}`}>
        {session ? (
          <img src={session.qrDataUrl} alt="Sensor pairing QR code" className={`h-full w-full ${connected ? "opacity-20" : ""}`} data-testid="img-qr" />
        ) : (
          <div className="h-full w-full animate-pulse bg-background/20" />
        )}
        {connected && (
          <div className="absolute inset-0 grid place-items-center bg-background/80 pb-rise">
            <div className="text-center">
              <Check className="mx-auto h-10 w-10 text-go" />
              <div className="mt-2 text-sm font-extrabold tracking-[0.16em] text-go">SENSOR CONNECTED</div>
              <div className="text-xs text-muted-foreground">{spot?.sensorDeviceLabel ?? "Phone sensor"}</div>
            </div>
          </div>
        )}
      </div>
      <div className="space-y-4">
        <div>
          <div className="eyebrow text-[10px] text-muted-foreground">Step 1</div>
          <p className="mt-1 text-bone">Scan with the phone you will prop up facing the spot.</p>
        </div>
        <div>
          <div className="eyebrow text-[10px] text-muted-foreground">Step 2</div>
          <p className="mt-1 text-bone">Tap START SENSOR, frame the spot, then ARM BOUNCER.</p>
        </div>
        {session && (
          <>
            <div className="flex items-center gap-2 border hair p-2">
              <code className="flex-1 truncate font-mono text-[11px] text-muted-foreground" data-testid="text-connect-url">{session.connectUrl}</code>
              <button type="button" data-testid="button-copy-link" className="shrink-0 p-1.5 text-bone hover:text-go"
                onClick={() => { navigator.clipboard?.writeText(session.connectUrl); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
              <span data-testid="text-expires">Expires {fmtTime(session.expiresAt)}</span>
              <button type="button" onClick={generate} className="inline-flex items-center gap-1.5 hover:text-bone" data-testid="button-new-code">
                <RefreshCw className={`h-3.5 w-3.5 ${create.isPending ? "animate-spin" : ""}`} /> New code
              </button>
              <a href={session.connectUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:text-bone" data-testid="link-open-sensor">
                <Smartphone className="h-3.5 w-3.5" /> Open here
              </a>
            </div>
          </>
        )}
        {create.isError && <p className="text-sm text-stop">Could not create a pairing session. <button className="underline" onClick={generate}>Retry</button></p>}
        <div className="flex items-center gap-2 pt-1">
          <span className={`h-2 w-2 rounded-full ${connected ? "bg-go" : "bg-hold pb-pulse"}`} />
          <span className="eyebrow text-[10px] text-muted-foreground">{connected ? "Phone is live" : "Waiting for phone..."}</span>
        </div>
      </div>
    </div>
  );
}
