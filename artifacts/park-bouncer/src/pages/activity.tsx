import { useListActivity } from "@workspace/api-client-react";
import { Skeleton } from "@/components/ui/skeleton";
import { fmtTime } from "@/lib/pb";

const SEV: Record<string, string> = { info: "bg-bone/60", success: "bg-go", warning: "bg-hold", danger: "bg-stop" };
const SEVT: Record<string, string> = { info: "text-muted-foreground", success: "text-go", warning: "text-hold", danger: "text-stop" };

export default function ActivityPage() {
  const { data, isLoading, isError, refetch } = useListActivity();
  const items = [...(data ?? [])].sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-10 md:px-8 md:py-16">
      <div className="eyebrow text-[10px] text-muted-foreground">Activity feed — live</div>
      <h1 className="font-display mt-2 text-5xl text-bone md:text-7xl">Everything the <em className="text-stop">bouncer</em> saw.</h1>
      <div className="mt-10 border-t hair">
        {isLoading ? [0, 1, 2, 3].map((i) => <Skeleton key={i} className="my-3 h-14 w-full" />) : isError ? (
          <p className="py-6 text-stop">Feed unavailable. <button className="underline" onClick={() => refetch()}>Retry</button></p>
        ) : items.length === 0 ? (
          <div className="py-16 text-center"><p className="font-display text-3xl text-bone">Quiet night.</p><p className="mt-2 text-muted-foreground">Bookings, sensors and alerts will stream in here as they happen.</p></div>
        ) : (
          <ol>
            {items.map((e) => (
              <li key={e.id} className="grid grid-cols-[72px_12px_1fr] gap-4 border-b hair py-4 pb-rise md:grid-cols-[96px_12px_1fr]" data-testid={`row-activity-${e.id}`}>
                <time className="pt-0.5 font-mono text-[11.5px] text-muted-foreground">{fmtTime(e.timestamp)}</time>
                <span className={`mt-1.5 h-2 w-2 rounded-full ${SEV[e.severity] ?? "bg-bone"}`} />
                <div>
                  <div className="flex flex-wrap items-baseline gap-x-3">
                    <span className="text-[15px] font-semibold text-bone">{e.title}</span>
                    <span className={`eyebrow text-[9.5px] ${SEVT[e.severity] ?? ""}`}>{e.type.replace(/_/g, " ")}</span>
                  </div>
                  <p className={`mt-0.5 text-sm ${e.type === "WARNING_PLAYED" ? "font-display text-lg italic text-stop" : "text-muted-foreground"}`}>{e.message}</p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
