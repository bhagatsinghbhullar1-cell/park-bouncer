import "leaflet/dist/leaflet.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import L from "leaflet";
import { MapContainer, Marker, TileLayer } from "react-leaflet";
import { useQueryClient } from "@tanstack/react-query";
import {
  useListSpots,
  useGetSystemStatus,
  useDiscoverNearbySpots,
  getListSpotsQueryKey,
  getGetSystemStatusQueryKey,
  type ParkingSpot,
} from "@workspace/api-client-react";
import { Crosshair, Globe2, Search, X, ArrowUpRight, Radio, LocateFixed, Navigation } from "lucide-react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { CANADA_CENTER, DEMO_CENTER, STATUS_META } from "@/lib/pb";
import { BookingForm, SensorPairPanel, SpotSummary } from "@/components/pb-parts";

const CITIES: { name: string; c: [number, number]; z: number }[] = [
  { name: "Northeastern Toronto", c: DEMO_CENTER, z: 16 },
  { name: "Toronto", c: [43.6532, -79.3832], z: 14 },
  { name: "Montréal", c: [45.5019, -73.5674], z: 14 },
  { name: "Vancouver", c: [49.2827, -123.1207], z: 14 },
  { name: "Calgary", c: [51.0447, -114.0719], z: 14 },
  { name: "Ottawa", c: [45.4215, -75.6972], z: 14 },
  { name: "Edmonton", c: [53.5461, -113.4938], z: 14 },
  { name: "Winnipeg", c: [49.8951, -97.1384], z: 14 },
  { name: "Halifax", c: [44.6488, -63.5752], z: 14 },
  { name: "Québec City", c: [46.8139, -71.208], z: 14 },
];

function markerIcon(spot: ParkingSpot) {
  const m = STATUS_META[spot.status];
  return L.divIcon({
    className: "pb-marker",
    iconSize: [0, 0],
    html: `<div class="pb-pin ${spot.status === "UNAUTHORIZED" ? "alert" : ""}" style="--c:${m.color}"><div class="tag"><span class="p">PARK</span><span class="s">${m.label}</span></div><div class="stem"></div><div class="dot"></div></div>`,
  });
}

const liveLocationIcon = L.divIcon({
  className: "pb-marker",
  iconSize: [0, 0],
  html: `<div class="pb-me-pin"><div class="me-tag">YOU · LIVE</div><div class="me-dot"></div></div>`,
});

function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatDistance(km: number): string {
  if (km < 1) return `${Math.max(10, Math.round(km * 1000))} m`;
  return `${km.toFixed(1)} km`;
}

type Hit = { name: string; lat: number; lng: number };

export default function Browse() {
  const qc = useQueryClient();
  const { data: spots, isLoading, isError, refetch } = useListSpots();
  const { data: sys } = useGetSystemStatus();
  const discover = useDiscoverNearbySpots();

  const [map, setMap] = useState<L.Map | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setMode] = useState<"info" | "book">("info");
  const [pairOpen, setPairOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [searching, setSearching] = useState(false);

  // Live user geolocation state
  const [userPos, setUserPos] = useState<[number, number] | null>(null);
  const [locating, setLocating] = useState(false);
  const [locStatus, setLocStatus] = useState<"idle" | "live" | "denied">("idle");
  const watchIdRef = useRef<number | null>(null);
  const discoveredNearUserRef = useRef(false);

  const selected = useMemo(() => spots?.find((s) => s.id === selectedId) ?? null, [spots, selectedId]);
  const primary = spots?.[0];

  const fly = useCallback((c: [number, number], z: number) => map?.flyTo(c, z, { duration: 1.2 }), [map]);

  const discoverAt = useCallback(
    (lat: number, lng: number, label: string, count = 3) => {
      discover.mutate(
        { data: { lat, lng, label, count } },
        {
          onSuccess: () => {
            qc.invalidateQueries({ queryKey: getListSpotsQueryKey() });
            qc.invalidateQueries({ queryKey: getGetSystemStatusQueryKey() });
          },
        },
      );
    },
    [discover, qc],
  );

  const requestLiveLocation = useCallback(
    (flyToUser: boolean) => {
      if (!("geolocation" in navigator)) {
        setLocStatus("denied");
        return;
      }
      setLocating(true);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const coords: [number, number] = [pos.coords.latitude, pos.coords.longitude];
          setUserPos(coords);
          setLocStatus("live");
          setLocating(false);
          if (flyToUser) {
            fly(coords, 15);
          }
          if (!discoveredNearUserRef.current || flyToUser) {
            discoveredNearUserRef.current = true;
            discoverAt(coords[0], coords[1], "Near your live location", 3);
          }
          if (watchIdRef.current === null) {
            watchIdRef.current = navigator.geolocation.watchPosition(
              (update) => {
                setUserPos([update.coords.latitude, update.coords.longitude]);
              },
              () => {
                /* ignore transient watch errors */
              },
              { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 },
            );
          }
        },
        () => {
          setLocating(false);
          setLocStatus("denied");
        },
        { enableHighAccuracy: true, timeout: 10000 },
      );
    },
    [discoverAt, fly],
  );

  // Ask for live location on initial load so the browser prompts right away
  useEffect(() => {
    requestLiveLocation(false);
    return () => {
      if (watchIdRef.current !== null && "geolocation" in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const nearbyUserSpots = useMemo(() => {
    if (!userPos || !spots?.length) return [];
    return spots
      .map((s) => ({ spot: s, km: distanceKm(userPos[0], userPos[1], s.lat, s.lng) }))
      .sort((a, b) => a.km - b.km)
      .slice(0, 3);
  }, [userPos, spots]);

  const jumpToCity = (city: { name: string; c: [number, number]; z: number }) => {
    fly(city.c, city.z);
    discoverAt(city.c[0], city.c[1], city.name, 3);
  };

  const search = async (e: React.FormEvent) => {
    e.preventDefault();
    const term = q.trim();
    if (!term) return;
    const local = CITIES.filter(
      (c) => c.name.toLowerCase().includes(term.toLowerCase()) || (/northeastern|neu|campus|queen/i.test(term) && c.z === 16),
    );
    if (local.length) {
      jumpToCity(local[0]);
      setHits([]);
      return;
    }
    setSearching(true);
    try {
      const r = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&countrycodes=ca&limit=5&q=${encodeURIComponent(term)}`,
        { headers: { Accept: "application/json" } },
      );
      const j = (await r.json()) as { display_name: string; lat: string; lon: string }[];
      const list = j.map((x) => ({ name: x.display_name, lat: Number(x.lat), lng: Number(x.lon) }));
      setHits(list);
      if (list[0]) {
        const shortLabel = list[0].name.split(",").slice(0, 2).join(", ");
        fly([list[0].lat, list[0].lng], 15);
        discoverAt(list[0].lat, list[0].lng, shortLabel, 3);
      }
    } catch {
      setHits([]);
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="relative flex-1 min-h-[calc(100dvh-64px)]">
      <MapContainer ref={setMap} center={DEMO_CENTER} zoom={16} zoomControl={false} className="absolute inset-0 z-0" style={{ height: "100%", width: "100%", position: "absolute" }}>
        <TileLayer className="pb-tiles" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' />
        {userPos && <Marker position={userPos} icon={liveLocationIcon} zIndexOffset={1000} />}
        {spots?.map((s) => (
          <Marker key={s.id} position={[s.lat, s.lng]} icon={markerIcon(s)}
            eventHandlers={{ click: () => { setSelectedId(s.id); setMode("info"); } }} />
        ))}
      </MapContainer>

      {/* Headline + search */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-[500] p-4 md:p-8">
        <div className="pointer-events-auto max-w-md pb-rise">
          <h1 className="font-display text-[40px] leading-[0.95] text-bone drop-shadow-lg md:text-6xl">Book your spot.<br /><em className="text-go">We'll guard it.</em></h1>
          <form onSubmit={search} className="mt-5 flex items-center border hair bg-background/90 backdrop-blur">
            <Search className="ml-3 h-4 w-4 text-muted-foreground" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search any Canadian city or address" data-testid="input-search"
              className="flex-1 bg-transparent px-3 py-3 text-sm text-bone outline-none placeholder:text-muted-foreground" />
            {q && <button type="button" onClick={() => { setQ(""); setHits([]); }} className="p-2 text-muted-foreground"><X className="h-4 w-4" /></button>}
            <button type="submit" className="eyebrow bg-bone px-4 py-3.5 text-[10px] text-background" data-testid="button-search">{searching ? "..." : "Go"}</button>
          </form>
          {hits.length > 0 && (
            <ul className="border-x border-b hair bg-background/95">
              {hits.map((h, i) => (
                <li key={i}>
                  <button
                    onClick={() => {
                      const shortLabel = h.name.split(",").slice(0, 2).join(", ");
                      fly([h.lat, h.lng], 15);
                      discoverAt(h.lat, h.lng, shortLabel, 3);
                      setHits([]);
                    }}
                    className="w-full truncate px-4 py-2.5 text-left text-xs text-muted-foreground hover:bg-white/5 hover:text-bone"
                    data-testid={`button-hit-${i}`}
                  >
                    {h.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex flex-wrap gap-1.5">
            <button
              onClick={() => requestLiveLocation(true)}
              data-testid="button-near-me"
              className={`eyebrow inline-flex items-center gap-1.5 border px-2.5 py-1.5 text-[9.5px] transition-colors ${
                locStatus === "live"
                  ? "border-[hsl(204_95%_58%)] bg-[hsl(204_95%_58%/.15)] text-[hsl(204_95%_70%)]"
                  : "border-go/60 bg-go/10 text-go hover:bg-go hover:text-background"
              }`}
            >
              <LocateFixed className={`h-3 w-3 ${locating ? "animate-spin" : ""}`} />
              {locating ? "Locating..." : locStatus === "live" ? "Near me (Live)" : "Use my location"}
            </button>
            {CITIES.slice(1, 6).map((c) => (
              <button key={c.name} onClick={() => jumpToCity(c)} className="eyebrow border hair bg-background/80 px-2.5 py-1.5 text-[9.5px] text-muted-foreground hover:text-bone" data-testid={`button-city-${c.name}`}>{c.name}</button>
            ))}
          </div>

          {nearbyUserSpots.length > 0 && (
            <div className="mt-3 border hair bg-background/90 p-3 backdrop-blur" data-testid="panel-nearby-spots">
              <div className="flex items-center justify-between">
                <span className="eyebrow inline-flex items-center gap-1.5 text-[9.5px] text-[hsl(204_95%_70%)]">
                  <Navigation className="h-3 w-3" /> Parking spots near you
                </span>
                <span className="font-mono text-[10px] text-muted-foreground">{nearbyUserSpots.length} closest</span>
              </div>
              <div className="mt-2 grid gap-1.5">
                {nearbyUserSpots.map(({ spot, km }) => (
                  <button
                    key={spot.id}
                    onClick={() => {
                      setSelectedId(spot.id);
                      setMode("info");
                      fly([spot.lat, spot.lng], 16);
                    }}
                    className="flex items-center justify-between border hair bg-white/[0.02] px-2.5 py-2 text-left transition-colors hover:bg-white/[0.06]"
                    data-testid={`button-nearby-${spot.id}`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${STATUS_META[spot.status].bg}`} />
                      <span className="truncate text-xs font-semibold text-bone">{spot.name}</span>
                    </span>
                    <span className="ml-2 shrink-0 font-mono text-[11px] text-go">{formatDistance(km)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Map controls */}
      <div className="absolute right-4 top-4 z-[500] flex flex-col border hair bg-background/90 backdrop-blur md:right-8 md:top-8">
        <button onClick={() => map?.zoomIn()} className="h-11 w-11 text-xl text-bone hover:bg-white/5" data-testid="button-zoom-in" aria-label="Zoom in">+</button>
        <button onClick={() => map?.zoomOut()} className="h-11 w-11 border-t hair text-xl text-bone hover:bg-white/5" data-testid="button-zoom-out" aria-label="Zoom out">−</button>
        <button onClick={() => requestLiveLocation(true)} className="grid h-11 w-11 place-items-center border-t hair text-[hsl(204_95%_70%)] hover:bg-white/5" title="Find parking near my live location" data-testid="button-locate-me"><LocateFixed className={`h-4 w-4 ${locating ? "animate-spin" : ""}`} /></button>
        <button onClick={() => fly(CANADA_CENTER, 4)} className="grid h-11 w-11 place-items-center border-t hair text-bone hover:bg-white/5" title="View all of Canada" data-testid="button-view-canada"><Globe2 className="h-4 w-4" /></button>
        <button onClick={() => fly(DEMO_CENTER, 16)} className="grid h-11 w-11 place-items-center border-t hair text-go hover:bg-white/5" title="Northeastern University demo spot" data-testid="button-view-demo"><Crosshair className="h-4 w-4" /></button>
      </div>

      {/* Bottom telemetry strip */}
      <div className="absolute inset-x-0 bottom-0 z-[500] border-t hair bg-background/90 backdrop-blur">
        {isLoading ? (
          <div className="flex gap-4 p-4"><Skeleton className="h-10 w-48" /><Skeleton className="h-10 w-48" /></div>
        ) : isError ? (
          <div className="flex items-center gap-4 p-4 text-sm text-stop">Could not reach parking network. <button className="underline" onClick={() => refetch()}>Retry</button></div>
        ) : (
          <div className="flex flex-wrap items-center gap-x-8 gap-y-3 px-4 py-3 md:px-8">
            {primary && (
              <button onClick={() => { setSelectedId(primary.id); setMode("info"); fly([primary.lat, primary.lng], 17); }} className="flex items-center gap-3 text-left" data-testid="button-open-primary">
                <span className={`h-2.5 w-2.5 rounded-full ${STATUS_META[primary.status].bg} ${primary.status === "UNAUTHORIZED" ? "pb-pulse" : ""}`} />
                <span>
                  <span className="eyebrow block text-[9.5px] text-muted-foreground">Spot #{primary.code}</span>
                  <span className={`text-[12px] font-bold tracking-[0.12em] ${STATUS_META[primary.status].text}`}>{STATUS_META[primary.status].label}</span>
                </span>
              </button>
            )}
            {sys && (
              <div className="hidden gap-8 font-mono text-xs text-muted-foreground sm:flex">
                <span>AVAIL <b className="text-go">{sys.availableSpots}</b></span>
                <span>RSVD <b className="text-hold">{sys.reservedSpots}</b></span>
                <span>SENSORS <b className="text-bone">{sys.connectedSensors}</b></span>
                <span>ALERTS <b className="text-stop">{sys.unauthorizedAlerts}</b></span>
              </div>
            )}
            <button onClick={() => { if (!selectedId && primary) setSelectedId(primary.id); setPairOpen(true); }} disabled={!primary}
              className="ml-auto inline-flex items-center gap-2 border border-bone px-4 py-2.5 text-[12px] font-bold tracking-[0.16em] text-bone hover:bg-bone hover:text-background" data-testid="button-connect-sensor-bar">
              <Radio className="h-4 w-4" /> CONNECT SENSOR
            </button>
          </div>
        )}
      </div>

      {/* Spot drawer */}
      {selected && (
        <aside className="absolute inset-x-0 bottom-0 z-[600] max-h-[85dvh] overflow-y-auto border-t hair bg-card/97 p-6 backdrop-blur-xl pb-rise md:inset-x-auto md:bottom-8 md:right-8 md:top-auto md:w-[420px] md:border" data-testid="panel-spot-info">
          <button onClick={() => setSelectedId(null)} className="absolute right-4 top-4 text-muted-foreground hover:text-bone" data-testid="button-close-panel"><X className="h-5 w-5" /></button>
          <SpotSummary spot={selected} />
          {mode === "info" ? (
            <div className="mt-6 grid gap-3">
              <button onClick={() => setMode("book")} disabled={selected.status !== "AVAILABLE"} data-testid="button-book-spot"
                className="bg-go py-4 text-[15px] font-extrabold tracking-[0.16em] text-background transition-transform active:scale-[.98] disabled:bg-muted disabled:text-muted-foreground">
                {selected.status === "AVAILABLE" ? "BOOK PARKING SPOT" : `SPOT ${selected.status}`}
              </button>
              <button onClick={() => setPairOpen(true)} data-testid="button-connect-sensor"
                className="border-2 border-bone py-4 text-[15px] font-extrabold tracking-[0.16em] text-bone transition-colors hover:bg-bone hover:text-background">
                CONNECT SENSOR
              </button>
              <Link href={`/spots/${selected.id}`} className="eyebrow mt-1 inline-flex items-center justify-center gap-1 text-[10px] text-muted-foreground hover:text-bone" data-testid="link-spot-details">
                Full spot details <ArrowUpRight className="h-3 w-3" />
              </Link>
            </div>
          ) : (
            <div className="mt-6 border-t hair pt-5">
              <button onClick={() => setMode("info")} className="eyebrow mb-4 text-[10px] text-muted-foreground hover:text-bone">Back</button>
              <BookingForm spot={selected} />
            </div>
          )}
        </aside>
      )}

      <Dialog open={pairOpen} onOpenChange={setPairOpen}>
        <DialogContent className="z-[2000] max-w-2xl rounded-none border hair bg-card p-8">
          <DialogTitle className="font-display text-4xl font-normal text-bone">Connect a sensor</DialogTitle>
          <DialogDescription className="text-muted-foreground">Turn any phone into the eyes and the voice of Spot #{(selected ?? primary)?.code}.</DialogDescription>
          {(selected ?? primary) && <SensorPairPanel spotId={(selected ?? primary)!.id} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
