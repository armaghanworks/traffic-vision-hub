import { useEffect, useRef, useState } from "react";

export interface CapturedVehicle {
  id: string;
  lane: number; // 0,1,2
  speed: number; // px/sec progress
  color: string;
  isViolator: boolean;
  startedAt: number;
  capturedAt?: number;
  plate: string;
}

interface Props {
  cameraId: string;
  intersection: string;
  videoSrc: string;
  onCapture: (v: CapturedVehicle) => void;
  spawnTrigger?: { vehicle?: CapturedVehicle; nonce: number } | null;
  flashKey?: number;
  congestion?: boolean;
}

const COLORS = ["#22d3ee", "#fbbf24", "#f87171", "#a78bfa", "#34d399", "#f472b6"];
const PLATE_PREFIXES = ["ABC", "XYZ", "LHR", "KHI", "ISB", "FSD"];

function makeVehicle(force?: Partial<CapturedVehicle>): CapturedVehicle {
  const isViolator = force?.isViolator ?? Math.random() < 0.18;
  return {
    id: Math.random().toString(36).slice(2, 9),
    lane: force?.lane ?? Math.floor(Math.random() * 3),
    speed: force?.speed ?? (isViolator ? 110 + Math.random() * 60 : 50 + Math.random() * 40),
    color: force?.color ?? COLORS[Math.floor(Math.random() * COLORS.length)],
    isViolator,
    startedAt: performance.now(),
    plate:
      force?.plate ??
      `${PLATE_PREFIXES[Math.floor(Math.random() * PLATE_PREFIXES.length)]}-${Math.floor(
        1000 + Math.random() * 8999,
      )}`,
  };
}

interface DetectionBox {
  id: string;
  x: number; // %
  y: number;
  w: number;
  h: number;
  plate: string;
  speed: number;
  violator: boolean;
  bornAt: number;
}

export function CameraFeed({
  cameraId,
  intersection,
  videoSrc,
  onCapture,
  spawnTrigger,
  congestion,
}: Props) {
  const [boxes, setBoxes] = useState<DetectionBox[]>([]);
  const [flash, setFlash] = useState(0);
  const spawnNonceRef = useRef<number>(-1);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [now, setNow] = useState(() => new Date());

  const triggerCapture = (vehicle?: CapturedVehicle) => {
    const v = vehicle ?? makeVehicle();
    const box: DetectionBox = {
      id: v.id,
      x: 18 + Math.random() * 55,
      y: 25 + Math.random() * 45,
      w: 18 + Math.random() * 10,
      h: 14 + Math.random() * 8,
      plate: v.plate,
      speed: Math.round(v.speed),
      violator: v.isViolator,
      bornAt: performance.now(),
    };
    setBoxes((bs) => [...bs.slice(-4), box]);
    setFlash((f) => f + 1);
    onCapture({ ...v, capturedAt: performance.now() });
    // Auto-remove box after 1.6s
    setTimeout(() => {
      setBoxes((bs) => bs.filter((b) => b.id !== box.id));
    }, 1600);
  };

  // Externally-triggered capture (from buttons)
  useEffect(() => {
    if (!spawnTrigger || spawnTrigger.nonce === spawnNonceRef.current) return;
    spawnNonceRef.current = spawnTrigger.nonce;
    triggerCapture(spawnTrigger.vehicle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spawnTrigger]);

  // HUD clock tick
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  // Slow video down during congestion to imply heavy traffic
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = congestion ? 0.4 : 1;
    }
  }, [congestion]);

  return (
    <div className="relative aspect-video overflow-hidden rounded-md border border-border bg-black">
      <video
        ref={videoRef}
        src={videoSrc}
        autoPlay
        loop
        muted
        playsInline
        className="h-full w-full object-cover"
      />

      {/* Subtle scanline / vignette */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse at center, rgba(0,0,0,0) 50%, rgba(0,0,0,0.55) 100%)",
          mixBlendMode: "multiply",
        }}
      />

      {/* Detection bounding boxes */}
      {boxes.map((b) => (
        <div
          key={b.id}
          className="pointer-events-none absolute"
          style={{
            left: `${b.x}%`,
            top: `${b.y}%`,
            width: `${b.w}%`,
            height: `${b.h}%`,
            border: `2px solid ${b.violator ? "#ef4444" : "#22d3ee"}`,
            boxShadow: b.violator
              ? "0 0 12px rgba(239,68,68,0.8)"
              : "0 0 8px rgba(34,211,238,0.6)",
            animation: "boxIn 220ms ease-out",
          }}
        >
          <div
            className="absolute -top-5 left-0 whitespace-nowrap px-1.5 py-0.5 text-[9px] font-bold tracking-wider"
            style={{
              background: b.violator ? "#ef4444" : "#22d3ee",
              color: "#0b1220",
            }}
          >
            {b.plate} {b.violator ? `${b.speed} km/h ⚠` : `${b.speed} km/h`}
          </div>
        </div>
      ))}

      {/* HUD overlay */}
      <div className="pointer-events-none absolute inset-0 font-mono text-[10px] tracking-wider text-primary">
        <div className="absolute left-2 top-2 flex items-center gap-1.5">
          <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-destructive" />
          <span className="font-bold">REC</span>
          <span>{cameraId}</span>
        </div>
        <div className="absolute right-2 top-2 tabular-nums text-primary/80">
          {now.toLocaleTimeString([], { hour12: false })}
        </div>
        <div className="absolute bottom-2 left-2 text-[9px] text-primary/70">
          {intersection}
        </div>
        <div className="absolute bottom-2 right-2 text-[9px] text-primary/70">
          AI-DETECT · v2.1
        </div>
        {/* Crosshair */}
        <div className="absolute left-1/2 top-1/2 h-[1px] w-6 -translate-x-1/2 -translate-y-1/2 bg-primary/40" />
        <div className="absolute left-1/2 top-1/2 h-6 w-[1px] -translate-x-1/2 -translate-y-1/2 bg-primary/40" />
      </div>

      {/* Capture flash */}
      <div
        key={flash}
        className="pointer-events-none absolute inset-0 bg-white"
        style={{ animation: "camFlash 200ms ease-out forwards", opacity: 0 }}
      />

      {congestion && (
        <div className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 bg-warning/20 py-1 text-center text-[10px] font-bold tracking-widest text-warning">
          ⚠ HEAVY CONGESTION DETECTED
        </div>
      )}

      <style>{`
        @keyframes camFlash { 0% { opacity: 0.7 } 100% { opacity: 0 } }
        @keyframes boxIn { 0% { opacity: 0; transform: scale(1.2) } 100% { opacity: 1; transform: scale(1) } }
      `}</style>
    </div>
  );
}

export { makeVehicle };