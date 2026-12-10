import { useCallback, useEffect, useRef, useState } from "react";
import {
  useConnectSensor,
  useDisconnectSensor,
  useUpdateBouncerState,
  useAnalyzeSensorFrame,
  useGenerateBouncerSpeech,
  useGetSpot,
  getGetSpotQueryKey,
  type FrameAnalysisResult,
} from "@workspace/api-client-react";
import { Volume2, VolumeX } from "lucide-react";
import { STATUS_META, fmtTime } from "@/lib/pb";
import { StatusPill } from "@/components/shell";

type Roi = { x: number; y: number; w: number; h: number };
const SILENT = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=";
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export default function ConnectPage() {
  const params = new URLSearchParams(window.location.search);
  const spotId = params.get("spotId") ?? "";
  const token = params.get("token") ?? "";

  const connect = useConnectSensor();
  const disconnect = useDisconnectSensor();
  const bouncer = useUpdateBouncerState();
  const analyze = useAnalyzeSensorFrame();
  const speech = useGenerateBouncerSpeech();
  const { data: spot } = useGetSpot(spotId, { query: { enabled: !!spotId, queryKey: getGetSpotQueryKey(spotId) } });

  const [connected, setConnected] = useState(false);
  const [connErr, setConnErr] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [armed, setArmed] = useState(false);
  const [profanity, setProfanity] = useState(true);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [roi, setRoi] = useState<Roi>({ x: 0.15, y: 0.2, w: 0.7, h: 0.6 });
  const [result, setResult] = useState<FrameAnalysisResult | null>(null);
  const [lastLine, setLastLine] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [camErr, setCamErr] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const wakeRef = useRef<{ release: () => Promise<void> } | null>(null);
  const prevRef = useRef<Uint8ClampedArray | null>(null);
  const lastSentRef = useRef(0);
  const busyRef = useRef(false);
  const pendingConfirmRef = useRef(false);
  const state = useRef({ armed, profanity, muted, volume, roi });
  state.current = { armed, profanity, muted, volume, roi };
  const fns = useRef({ analyze: analyze.mutate, speech: speech.mutate, bouncer: bouncer.mutate });
  fns.current = { analyze: analyze.mutate, speech: speech.mutate, bouncer: bouncer.mutate };

  // Validate pairing token
  useEffect(() => {
    if (!spotId || !token) { setConnErr("Missing spotId or token. Scan the QR code again."); return; }
    connect.mutate(
      { data: { spotId, token, deviceLabel: navigator.userAgent.includes("iPhone") ? "iPhone sensor" : navigator.userAgent.includes("Android") ? "Android sensor" : "Browser sensor" } },
      { onSuccess: (s) => { setConnected(s.connected); setArmed(s.armed); setProfanity(s.profanityMode); setMuted(s.muted); setVolume(s.volume); }, onError: () => setConnErr("This pairing link is invalid or expired. Generate a new code.") },
    );
  }, [spotId, token]); // eslint-disable-line react-hooks/exhaustive-deps

  const pushConfig = (patch: { armed?: boolean; profanityMode?: boolean; muted?: boolean; volume?: number }) =>
    fns.current.bouncer({ spotId, data: { token, ...patch } });

  const unlockAudio = () => {
    if (!audioRef.current) audioRef.current = new Audio();
    const a = audioRef.current;
    a.src = SILENT;
    a.play().catch(() => undefined);
    try { window.speechSynthesis?.speak(new SpeechSynthesisUtterance("")); } catch { /* noop */ }
  };

  const playWarningHorn = () => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const master = ctx.createGain();
      master.gain.setValueAtTime(0.35 * state.current.volume, now);
      master.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      master.connect(ctx.destination);
      [140, 185, 280].forEach((freq) => {
        const osc = ctx.createOscillator();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(freq, now);
        osc.connect(master);
        osc.start(now);
        osc.stop(now + 0.45);
      });
    } catch { /* noop */ }
  };

  const speakBrowser = (line: string) => {
    const s = window.speechSynthesis;
    if (!s) return;
    s.cancel();
    const u = new SpeechSynthesisUtterance(line);
    const voices = s.getVoices();
    const heavyVoice = voices.find((v) => /daniel|alex|fred|aaron|google uk english male|male/i.test(v.name) && v.lang.startsWith("en"));
    if (heavyVoice) u.voice = heavyVoice;
    u.rate = 1.06;
    u.pitch = 0.52;
    u.volume = state.current.volume;
    u.onend = () => setSpeaking(false);
    setSpeaking(true);
    s.speak(u);
  };

  const fireBouncer = useCallback((isTest: boolean, customLine?: string) => {
    if (state.current.muted && !isTest) return;
    if (!state.current.muted) playWarningHorn();
    fns.current.speech(
      { data: { spotId, profanityMode: state.current.profanity, isTest, customLine } },
      {
        onSuccess: (r) => {
          setLastLine(r.line);
          if (state.current.muted) return;
          if (r.audioBase64) {
            if (!audioRef.current) audioRef.current = new Audio();
            const a = audioRef.current;
            a.src = `data:${r.mimeType ?? "audio/mpeg"};base64,${r.audioBase64}`;
            a.volume = state.current.volume;
            setSpeaking(true);
            a.onended = () => setSpeaking(false);
            a.play().catch(() => { speakBrowser(r.line); });
          } else if (r.fallbackToBrowserTts || r.line) {
            speakBrowser(r.line);
          }
        },
        onError: () => { if (customLine) speakBrowser(customLine); },
      },
    );
  }, [spotId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Capture loop
  useEffect(() => {
    if (!running) return;
    const canvas = document.createElement("canvas");
    const tiny = document.createElement("canvas");
    tiny.width = 32; tiny.height = 24;
    const id = setInterval(() => {
      const v = videoRef.current;
      if (!v || !v.videoWidth || busyRef.current) return;
      const { roi: r } = state.current;
      const sx = r.x * v.videoWidth, sy = r.y * v.videoHeight, sw = r.w * v.videoWidth, sh = r.h * v.videoHeight;
      const W = 512, H = Math.max(1, Math.round((sh / sw) * W));
      canvas.width = W; canvas.height = H;
      canvas.getContext("2d")!.drawImage(v, sx, sy, sw, sh, 0, 0, W, H);
      const tctx = tiny.getContext("2d", { willReadFrequently: true })!;
      tctx.drawImage(canvas, 0, 0, 32, 24);
      const px = tctx.getImageData(0, 0, 32, 24).data;
      let delta = 1;
      if (prevRef.current) {
        let sum = 0;
        for (let i = 0; i < px.length; i += 4) sum += Math.abs((px[i] + px[i + 1] + px[i + 2]) - (prevRef.current[i] + prevRef.current[i + 1] + prevRef.current[i + 2])) / 3;
        delta = sum / (px.length / 4) / 255;
      }
      prevRef.current = new Uint8ClampedArray(px);
      const now = Date.now();
      // Always send immediately if we are awaiting the 2nd confirmation frame for a state change
      if (!pendingConfirmRef.current && delta < 0.015 && now - lastSentRef.current < 8000) return;
      lastSentRef.current = now;
      busyRef.current = true;
      const imageBase64 = canvas.toDataURL("image/jpeg", 0.72);
      fns.current.analyze(
        { spotId, data: { token, imageBase64, frameDelta: Number(delta.toFixed(4)), roi: { x: r.x, y: r.y, width: r.w, height: r.h } } },
        {
          onSuccess: (res) => {
            setResult(res);
            pendingConfirmRef.current = res.consecutiveCount === 1;
            if (res.warningLine) setLastLine(res.warningLine);
            if (res.shouldTriggerAlarm && state.current.armed && !state.current.muted) fireBouncer(false, res.warningLine ?? undefined);
          },
          onSettled: () => { busyRef.current = false; },
        },
      );
    }, 2000);
    return () => clearInterval(id);
  }, [running, spotId, token, fireBouncer]);

  const start = async () => {
    setCamErr(null);
    unlockAudio();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      streamRef.current = stream;
      if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play().catch(() => undefined); }
      setRunning(true);
      // Automatically arm the bouncer when the live camera starts so no extra click is needed
      setArmed(true);
      pushConfig({ armed: true, profanityMode: state.current.profanity });
      try {
        const wl = (navigator as unknown as { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock;
        wakeRef.current = (await wl?.request("screen")) ?? null;
      } catch { /* wake lock unsupported */ }
    } catch (e) {
      setCamErr(e instanceof Error ? e.message : "Camera unavailable. Allow camera access and use HTTPS.");
    }
  };

  const stop = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setRunning(false);
    prevRef.current = null;
    wakeRef.current?.release().catch(() => undefined);
    wakeRef.current = null;
  };

  useEffect(() => () => stop(), []); // eslint-disable-line react-hooks/exhaustive-deps

  // ROI drag/resize
  const drag = (e: React.PointerEvent, kind: "move" | "resize") => {
    e.preventDefault(); e.stopPropagation();
    const stage = stageRef.current!.getBoundingClientRect();
    const start = { px: e.clientX, py: e.clientY, roi: { ...roi } };
    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - start.px) / stage.width, dy = (ev.clientY - start.py) / stage.height;
      if (kind === "move") setRoi({ ...start.roi, x: clamp(start.roi.x + dx, 0, 1 - start.roi.w), y: clamp(start.roi.y + dy, 0, 1 - start.roi.h) });
      else setRoi({ ...start.roi, w: clamp(start.roi.w + dx, 0.15, 1 - start.roi.x), h: clamp(start.roi.h + dy, 0.15, 1 - start.roi.y) });
    };
    const onUp = () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const status = spot?.status ?? "AVAILABLE";
  const meta = STATUS_META[status];
  const alert = status === "UNAUTHORIZED" || speaking;

  if (connErr)
    return (
      <div className="grid flex-1 place-items-center p-8 text-center">
        <div><div className="eyebrow text-[10px] text-stop">Sensor not connected</div><h1 className="font-display mt-2 text-4xl text-bone">{connErr}</h1></div>
      </div>
    );

  const Btn = ({ onClick, children, tone, id, disabled }: { onClick: () => void; children: React.ReactNode; tone: string; id: string; disabled?: boolean }) => (
    <button onClick={onClick} disabled={disabled} data-testid={id} className={`py-4 text-[13px] font-extrabold tracking-[0.14em] transition-transform active:scale-[.97] disabled:opacity-40 ${tone}`}>{children}</button>
  );

  return (
    <div className={`mx-auto w-full max-w-xl px-4 py-5 transition-colors ${alert ? "bg-stop/10" : ""}`}>
      <div className="flex items-center justify-between">
        <div>
          <div className="eyebrow text-[10px] text-muted-foreground">Phone sensor · Spot {spot ? `#${spot.code}` : spotId}</div>
          <div className={`text-lg font-extrabold tracking-[0.14em] ${connected ? "text-go" : "text-hold"}`} data-testid="status-sensor-connection">{connected ? "SENSOR CONNECTED" : connect.isPending ? "CONNECTING..." : "NOT CONNECTED"}</div>
        </div>
        <StatusPill status={status} />
      </div>

      <div ref={stageRef} className={`relative mt-4 aspect-[3/4] w-full touch-none overflow-hidden border-2 bg-black/60 ${alert ? "border-stop" : "hair"}`}>
        <video ref={videoRef} playsInline muted className="absolute inset-0 h-full w-full object-fill" />
        {!running && (
          <div className="absolute inset-0 grid place-items-center p-6 text-center">
            <div>
              <span className="eyebrow text-[10px] text-go">Camera &amp; Speaker Permission</span>
              <p className="font-display mt-2 text-3xl text-bone">Point me at the spot.</p>
              <p className="mt-2 text-sm text-muted-foreground">Tap START SENSOR below to grant rear-camera access, frame your toy-car rectangle, and tap ARM BOUNCER so the guard screams when a car rolls in.</p>
              {camErr && <p className="mt-3 text-sm text-stop">{camErr}</p>}
            </div>
          </div>
        )}
        {running && (
          <div onPointerDown={(e) => drag(e, "move")} data-testid="roi-box"
            className={`absolute cursor-move border-2 ${meta.border} bg-white/5`}
            style={{ left: `${roi.x * 100}%`, top: `${roi.y * 100}%`, width: `${roi.w * 100}%`, height: `${roi.h * 100}%` }}>
            <span className={`eyebrow absolute -top-6 left-0 px-1.5 py-0.5 text-[9px] text-background ${meta.bg}`}>Parking region</span>
            <span onPointerDown={(e) => drag(e, "resize")} className={`absolute -bottom-3 -right-3 h-7 w-7 cursor-nwse-resize border-2 border-background ${meta.bg}`} data-testid="roi-resize" />
          </div>
        )}
        {status === "UNAUTHORIZED" && (
          <div className="absolute inset-x-0 top-0 bg-stop py-2 text-center text-sm font-extrabold tracking-[0.16em] text-background pb-pulse">UNAUTHORIZED VEHICLE DETECTED</div>
        )}
        {running && <div className="absolute bottom-2 left-2 flex items-center gap-1.5 bg-background/70 px-2 py-1"><span className="h-2 w-2 rounded-full bg-stop pb-pulse" /><span className="eyebrow text-[9px] text-bone">REC · 2.5s</span></div>}
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2">
        {running ? <Btn id="button-stop-sensor" onClick={stop} tone="border hair text-bone">STOP SENSOR</Btn>
          : <Btn id="button-start-sensor" onClick={start} tone="bg-bone text-background" disabled={!connected}>START SENSOR</Btn>}
        {armed ? <Btn id="button-disarm" onClick={() => { setArmed(false); pushConfig({ armed: false }); }} tone="border border-hold text-hold">DISARM BOUNCER</Btn>
          : <Btn id="button-arm" onClick={() => { unlockAudio(); setArmed(true); pushConfig({ armed: true }); }} tone="bg-stop text-background">ARM BOUNCER</Btn>}
        <Btn id="button-test-alarm" onClick={() => { unlockAudio(); fireBouncer(true); }} tone="col-span-2 border-2 border-stop text-stop" disabled={speech.isPending}>{speech.isPending ? "GENERATING..." : "TEST ALARM"}</Btn>
      </div>

      <div className="mt-4 space-y-4 border hair p-4">
        <div className="grid grid-cols-2 border hair">
          {[false, true].map((p) => (
            <button key={String(p)} data-testid={p ? "button-profanity-mode" : "button-polite-mode"} onClick={() => { setProfanity(p); pushConfig({ profanityMode: p }); }}
              className={`py-2.5 text-[12px] font-bold tracking-[0.12em] ${profanity === p ? (p ? "bg-stop text-background" : "bg-bone text-background") : "text-muted-foreground"}`}>
              {p ? "DRAMATIC GUARD" : "POLITE MODE"}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          <button onClick={() => { const m = !muted; setMuted(m); pushConfig({ muted: m }); if (m) { window.speechSynthesis?.cancel(); audioRef.current?.pause(); } }} data-testid="button-mute"
            className={`grid h-10 w-10 shrink-0 place-items-center border ${muted ? "border-hold text-hold" : "hair text-bone"}`}>
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
          <input type="range" min={0} max={1} step={0.05} value={volume} data-testid="input-volume"
            onChange={(e) => { const v = Number(e.target.value); setVolume(v); if (audioRef.current) audioRef.current.volume = v; }}
            onPointerUp={() => pushConfig({ volume })} className="flex-1 accent-[hsl(142_82%_52%)]" />
          <span className="w-10 text-right font-mono text-xs text-muted-foreground">{Math.round(volume * 100)}</span>
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-px border hair bg-white/10 text-sm">
        {[
          ["Spot ID", spotId],
          ["Bouncer", armed ? (muted ? "ARMED · MUTED" : "ARMED") : "DISARMED"],
          ["AI detection", result ? `${result.rawStatus.toUpperCase()} · ${Math.round(result.confidence * 100)}%` : spot?.lastDetectionRawStatus?.toUpperCase() ?? "--"],
          ["Last detection", fmtTime(spot?.lastDetectionAt)],
        ].map(([k, v]) => (
          <div key={k} className="bg-background p-3"><dt className="eyebrow text-[9px] text-muted-foreground">{k}</dt><dd className="mt-1 truncate font-mono text-[12px] text-bone" data-testid={`text-${k.toLowerCase().replace(" ", "-")}`}>{v}</dd></div>
        ))}
      </dl>
      {result?.missingApiKey && <p className="mt-3 text-xs text-hold">AI vision needs OPENROUTER_API_KEY on the server. Frames are captured but not analyzed.</p>}
      {result?.error && !result.missingApiKey && <p className="mt-3 text-xs text-stop">{result.error}</p>}

      <div className="mt-4 border-t hair pt-4">
        <div className="eyebrow text-[9.5px] text-muted-foreground">Latest bouncer line</div>
        <p className={`font-display mt-1 text-2xl ${speaking ? "text-stop pb-pulse" : "text-bone"}`} data-testid="text-bouncer-line">
          {lastLine ?? spot?.lastWarningLine ?? "Silence. For now."}
        </p>
      </div>
      <button onClick={() => { stop(); disconnect.mutate({ spotId, data: { token } }, { onSuccess: () => setConnected(false) }); }} data-testid="button-disconnect"
        className="eyebrow mt-8 w-full py-3 text-[10px] text-muted-foreground hover:text-stop">Disconnect sensor</button>
    </div>
  );
}
