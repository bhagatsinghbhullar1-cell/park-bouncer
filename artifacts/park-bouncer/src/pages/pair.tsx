import { useState } from "react";
import { useListSpots } from "@workspace/api-client-react";
import { Skeleton } from "@/components/ui/skeleton";
import { SensorPairPanel } from "@/components/pb-parts";

export default function PairPage() {
  const { data: spots, isLoading, isError, refetch } = useListSpots();
  const [picked, setPicked] = useState<string | null>(null);
  const spotId = picked ?? spots?.[0]?.id ?? "";

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-10 md:px-8 md:py-16">
      <div className="eyebrow text-[10px] text-muted-foreground">Sensor connection</div>
      <h1 className="font-display mt-2 text-5xl text-bone md:text-7xl">Give the spot <em className="text-go">eyes.</em></h1>
      <p className="mt-3 max-w-xl text-muted-foreground">Any phone becomes a camera sensor and a very loud bouncer. Scan, prop it up, frame the spot.</p>
      {spots && spots.length > 1 && (
        <div className="mt-6 flex flex-wrap gap-2">
          {spots.map((s) => (
            <button key={s.id} onClick={() => setPicked(s.id)} className={`eyebrow border px-3 py-2 text-[10px] ${s.id === spotId ? "border-bone text-bone" : "hair text-muted-foreground"}`}>#{s.code}</button>
          ))}
        </div>
      )}
      <div className="mt-10 border hair bg-card/60 p-6 md:p-10">
        {isLoading ? <Skeleton className="h-64 w-full" /> : isError ? (
          <p className="text-stop">Could not load spots. <button className="underline" onClick={() => refetch()}>Retry</button></p>
        ) : spotId ? <SensorPairPanel spotId={spotId} /> : <p className="text-muted-foreground">No spots available.</p>}
      </div>
    </div>
  );
}
