import { useState } from "react";
import { Link, useParams } from "wouter";
import { useGetSpot, getGetSpotQueryKey } from "@workspace/api-client-react";
import { ArrowLeft, Radio } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { BookingForm, SensorPairPanel, SpotSummary } from "@/components/pb-parts";
import { cad, fmtTime } from "@/lib/pb";

export default function SpotPage() {
  const { spotId = "" } = useParams<{ spotId: string }>();
  const { data: spot, isLoading, isError, refetch } = useGetSpot(spotId, { query: { enabled: !!spotId, queryKey: getGetSpotQueryKey(spotId) } });
  const [pair, setPair] = useState(false);

  if (isLoading) return <div className="mx-auto w-full max-w-6xl space-y-4 p-8"><Skeleton className="h-16 w-1/2" /><Skeleton className="h-72 w-full" /></div>;
  if (isError || !spot)
    return (
      <div className="grid flex-1 place-items-center p-8 text-center">
        <div><h1 className="font-display text-5xl text-bone">Spot not found.</h1>
          <p className="mt-2 text-muted-foreground">The bouncer checked twice.</p>
          <div className="mt-6 flex justify-center gap-4"><button onClick={() => refetch()} className="eyebrow border hair px-4 py-2 text-bone">Retry</button><Link href="/" className="eyebrow bg-bone px-4 py-2 text-background">Back to map</Link></div></div>
      </div>
    );

  const rows: [string, string][] = [
    ["Address", spot.address],
    ["Rate", `${cad(spot.hourlyRateCad)} / hr (demo)`],
    ["Occupancy", spot.occupancy.toUpperCase()],
    ["Bouncer", spot.sensorArmed ? "ARMED" : "DISARMED"],
    ["Last detection", spot.lastDetectionAt ? `${fmtTime(spot.lastDetectionAt)} · ${spot.lastDetectionConfidence != null ? Math.round(spot.lastDetectionConfidence * 100) + "%" : "--"}` : "--"],
    ["Coordinates", `${spot.lat.toFixed(5)}, ${spot.lng.toFixed(5)}`],
  ];

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-10 px-4 py-10 md:grid-cols-[1.2fr_1fr] md:px-8 md:py-16">
      <section className="pb-rise">
        <Link href="/" className="eyebrow mb-8 inline-flex items-center gap-2 text-[10px] text-muted-foreground hover:text-bone"><ArrowLeft className="h-3 w-3" /> Map</Link>
        <SpotSummary spot={spot} />
        <dl className="mt-8 border-t hair">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4 border-b hair py-3 text-sm">
              <dt className="eyebrow text-[10px] text-muted-foreground">{k}</dt>
              <dd className="text-right font-mono text-[12.5px] text-bone">{v}</dd>
            </div>
          ))}
        </dl>
        <button onClick={() => setPair(true)} data-testid="button-connect-sensor"
          className="mt-8 inline-flex w-full items-center justify-center gap-2 border-2 border-bone py-4 text-[15px] font-extrabold tracking-[0.16em] text-bone hover:bg-bone hover:text-background">
          <Radio className="h-4 w-4" /> CONNECT SENSOR
        </button>
      </section>
      <section className="border hair bg-card/60 p-6 pb-rise md:p-8" style={{ animationDelay: ".1s" }}>
        <div className="eyebrow text-[10px] text-muted-foreground">Guest booking</div>
        <h2 className="font-display mb-6 mt-1 text-4xl text-bone">Hold this spot.</h2>
        <BookingForm spot={spot} />
      </section>
      <Dialog open={pair} onOpenChange={setPair}>
        <DialogContent className="max-w-2xl rounded-none border hair bg-card p-8">
          <DialogTitle className="font-display text-4xl font-normal text-bone">Connect a sensor</DialogTitle>
          <DialogDescription>Pair a phone to watch Spot #{spot.code}.</DialogDescription>
          <SensorPairPanel spotId={spot.id} />
        </DialogContent>
      </Dialog>
    </div>
  );
}
