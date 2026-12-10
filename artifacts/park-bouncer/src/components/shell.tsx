import { type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { useGetSystemStatus, useListSpots } from "@workspace/api-client-react";
import { AlertTriangle, KeyRound } from "lucide-react";
import { useLiveEvents } from "@/lib/pb";

const NAV = [
  { href: "/", label: "Browse" },
  { href: "/booking", label: "My Booking" },
  { href: "/sensor/pair", label: "Sensor" },
  { href: "/activity", label: "Activity" },
];

export function Logo() {
  return (
    <Link href="/" className="flex items-center gap-3" data-testid="link-home">
      <span className="grid h-8 w-8 place-items-center border border-bone/80 font-sans text-[15px] font-extrabold text-bone">P</span>
      <span className="leading-none">
        <span className="font-display block text-[22px] text-bone">Park Bouncer</span>
        <span className="eyebrow block text-[8.5px] text-muted-foreground">We'll guard it</span>
      </span>
    </Link>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const [loc] = useLocation();
  const isSensorOnly = loc.startsWith("/sensor/connect");
  const live = useLiveEvents();
  const { data: sys } = useGetSystemStatus();
  const { data: spots } = useListSpots();
  const alertSpot = spots?.find((s) => s.status === "UNAUTHORIZED" || s.bouncerAlertActive);

  return (
    <div className="flex min-h-[100dvh] flex-col">
      <header className="sticky top-0 z-[1000] border-b hair bg-background/85 backdrop-blur-md">
        <div className="flex h-16 items-center gap-6 px-4 md:px-8">
          {isSensorOnly ? (
            <div className="flex items-center gap-3">
              <span className="grid h-8 w-8 place-items-center border border-bone/80 font-sans text-[15px] font-extrabold text-bone">P</span>
              <span className="leading-none">
                <span className="font-display block text-[22px] text-bone">Park Bouncer</span>
                <span className="eyebrow block text-[8.5px] text-go">Standalone Phone Sensor</span>
              </span>
            </div>
          ) : (
            <Logo />
          )}
          {!isSensorOnly && (
            <nav className="ml-auto hidden items-center gap-1 md:flex">
              {NAV.map((n) => {
                const active = n.href === "/" ? loc === "/" : loc.startsWith(n.href);
                return (
                  <Link key={n.href} href={n.href} data-testid={`link-nav-${n.label.toLowerCase().replace(" ", "-")}`}
                    className={`eyebrow px-3 py-2 transition-colors ${active ? "text-bone" : "text-muted-foreground hover:text-bone"}`}>
                    {n.label}
                    <span className={`mt-1 block h-px bg-go transition-transform origin-left ${active ? "scale-x-100" : "scale-x-0"}`} />
                  </Link>
                );
              })}
            </nav>
          )}
          <div className="ml-auto flex items-center gap-2 md:ml-4" data-testid="status-live">
            <span className={`h-2 w-2 rounded-full ${live ? "bg-go" : "bg-hold"}`} />
            <span className="eyebrow text-[10px] text-muted-foreground">{live ? "Live" : "Reconnecting"}</span>
          </div>
        </div>
        {!isSensorOnly && (
          <nav className="flex border-t hair md:hidden">
            {NAV.map((n) => {
              const active = n.href === "/" ? loc === "/" : loc.startsWith(n.href);
              return (
                <Link key={n.href} href={n.href} className={`eyebrow flex-1 py-2.5 text-center text-[9.5px] ${active ? "text-bone bg-white/5" : "text-muted-foreground"}`}>
                  {n.label}
                </Link>
              );
            })}
          </nav>
        )}
        {alertSpot && (
          <Link href={`/spots/${alertSpot.id}`} data-testid="banner-unauthorized"
            className="flex items-center gap-3 bg-stop px-4 py-2.5 text-background md:px-8">
            <AlertTriangle className="h-5 w-5 pb-pulse" />
            <span className="text-sm font-extrabold tracking-[0.14em]">UNAUTHORIZED VEHICLE DETECTED</span>
            <span className="hidden text-sm font-medium sm:inline">— {alertSpot.name}. The bouncer is handling it.</span>
          </Link>
        )}
        {sys && !sys.openrouterConfigured && (
          <div className="flex items-center gap-3 border-t border-hold/30 bg-hold/10 px-4 py-2 text-[12.5px] text-hold md:px-8" data-testid="banner-missing-key">
            <KeyRound className="h-4 w-4 shrink-0" />
            <span>
              AI vision and bouncer voice are offline. Add the secret <code className="font-mono font-semibold">OPENROUTER_API_KEY</code> to enable them — booking and sensors still work, voice falls back to browser speech.
            </span>
          </div>
        )}
      </header>
      <main className="flex flex-1 flex-col">{children}</main>
    </div>
  );
}

export function StatusPill({ status }: { status: string }) {
  const c = status === "AVAILABLE" ? "text-go border-go/50 bg-go/10" : status === "RESERVED" ? "text-hold border-hold/50 bg-hold/10" : "text-stop border-stop/60 bg-stop/10";
  return (
    <span data-testid="status-spot" className={`eyebrow inline-flex items-center gap-2 border px-2.5 py-1 text-[10.5px] ${c} ${status === "UNAUTHORIZED" ? "pb-pulse" : ""}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {status}
    </span>
  );
}
