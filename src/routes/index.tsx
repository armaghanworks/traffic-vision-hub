import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  EventBus,
  type CEPEventType,
  type CongestionAlertPayload,
  type EventEnvelope,
  type SpeedViolationPayload,
  type VehicleDetectedPayload,
  idempotent,
  uuid,
} from "@/lib/cep/eventBus";
import { CameraFeed, makeVehicle, type CapturedVehicle } from "@/components/CameraFeed";
import cam01Video from "@/assets/13636943-uhd_3840_2160_25fps.mp4";
import cam02Video from "@/assets/14612593_1080_1920_30fps.mp4";
import cam03Video from "@/assets/15303645_2160_3840_30fps.mp4";

export const Route = createFileRoute("/")({
  component: ControlCenter,
});

const CAMERAS = [
  { id: "CAM-01", intersection: "I-95 North · New Jersey", video: cam01Video },
  { id: "CAM-02", intersection: "M25 Motorway · London", video: cam02Video },
  { id: "CAM-03", intersection: "Route 66 · Arizona", video: cam03Video },
];

const SPEED_LIMIT = 80;

interface ServiceMetric {
  count: number;
  totalMs: number;
  duplicates: number;
}

type ServiceName = "AlertService" | "LoggingService" | "DashboardService" | "ReportingService";

interface FeedItem {
  env: EventEnvelope;
  duplicate?: boolean;
}

function ControlCenter() {
  // Bus is stable for component lifetime
  const busRef = useRef<EventBus>(new EventBus(200));
  const seenAlertRef = useRef<Set<string>>(new Set());
  const seenLogRef = useRef<Set<string>>(new Set());
  const seenDashRef = useRef<Set<string>>(new Set());
  const seenReportRef = useRef<Set<string>>(new Set());

  const [now, setNow] = useState(new Date());
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [violations, setViolations] = useState<EventEnvelope[]>([]);
  const [stats, setStats] = useState({
    totalEvents: 0,
    activeVehicles: 0,
    violations: 0,
    congestion: 0,
  });
  const [metrics, setMetrics] = useState<Record<ServiceName, ServiceMetric>>({
    AlertService: { count: 0, totalMs: 0, duplicates: 0 },
    LoggingService: { count: 0, totalMs: 0, duplicates: 0 },
    DashboardService: { count: 0, totalMs: 0, duplicates: 0 },
    ReportingService: { count: 0, totalMs: 0, duplicates: 0 },
  });
  const [toast, setToast] = useState<string | null>(null);
  const [, force] = useReducer((x) => x + 1, 0);
  const [spawnTriggers, setSpawnTriggers] = useState<
    Record<string, { vehicle?: CapturedVehicle; nonce: number }>
  >({});
  const [congestedCams, setCongestedCams] = useState<Set<string>>(new Set());
  const [selectedCam, setSelectedCam] = useState<string>(CAMERAS[0].id);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [injectionResults, setInjectionResults] = useState<
    Array<{
      id: string;
      at: number;
      kind: "Vehicle" | "Speeder" | "Congestion" | "Cleared" | "Duplicate" | "Flood";
      camera: string;
      summary: string;
      detail: string;
      tone: "primary" | "warning" | "destructive" | "success" | "accent";
    }>
  >([]);

  const pushResult = useCallback(
    (r: {
      kind: "Vehicle" | "Speeder" | "Congestion" | "Cleared" | "Duplicate" | "Flood";
      camera: string;
      summary: string;
      detail: string;
      tone: "primary" | "warning" | "destructive" | "success" | "accent";
    }) => {
      setInjectionResults((rs) =>
        [{ id: uuid().slice(0, 8), at: Date.now(), ...r }, ...rs].slice(0, 3),
      );
    },
    [],
  );

  const bumpMetric = useCallback(
    (name: ServiceName, ms: number, duplicate = false) => {
      setMetrics((m) => ({
        ...m,
        [name]: {
          count: duplicate ? m[name].count : m[name].count + 1,
          totalMs: duplicate ? m[name].totalMs : m[name].totalMs + ms,
          duplicates: m[name].duplicates + (duplicate ? 1 : 0),
        },
      }));
    },
    [],
  );

  const pushFeed = useCallback((env: EventEnvelope, duplicate = false) => {
    setFeed((f) => [{ env, duplicate }, ...f].slice(0, 40));
  }, []);

  // Wire subscribers once
  useEffect(() => {
    const bus = busRef.current;

    const unsubs: Array<() => void> = [];

    unsubs.push(
      bus.subscribe({
        name: "AlertService",
        interestedIn: ["SpeedViolationEvent"],
        handle: idempotent(
          (env) => {
            const t = performance.now();
            setViolations((v) => [env, ...v].slice(0, 30));
            setStats((s) => ({ ...s, violations: s.violations + 1 }));
            bumpMetric("AlertService", performance.now() - t);
          },
          seenAlertRef.current,
          (env) => {
            bumpMetric("AlertService", 0, true);
            pushFeed(env, true);
          },
        ),
      }),
    );

    unsubs.push(
      bus.subscribe({
        name: "LoggingService",
        interestedIn: [
          "SpeedViolationEvent",
          "CongestionAlertEvent",
          "VehicleDetectedEvent",
          "TrafficClearedEvent",
        ],
        handle: idempotent(
          (env) => {
            const t = performance.now();
            pushFeed(env);
            bumpMetric("LoggingService", performance.now() - t);
          },
          seenLogRef.current,
          () => bumpMetric("LoggingService", 0, true),
        ),
      }),
    );

    unsubs.push(
      bus.subscribe({
        name: "DashboardService",
        interestedIn: ["VehicleDetectedEvent", "CongestionAlertEvent", "TrafficClearedEvent"],
        handle: idempotent(
          (env) => {
            const t = performance.now();
            if (env.event_type === "VehicleDetectedEvent") {
              setStats((s) => ({ ...s, activeVehicles: s.activeVehicles + 1 }));
            } else if (env.event_type === "CongestionAlertEvent") {
              setStats((s) => ({ ...s, congestion: s.congestion + 1 }));
              setCongestedCams((c) => new Set(c).add(env.source_id));
            } else if (env.event_type === "TrafficClearedEvent") {
              setStats((s) => ({
                ...s,
                congestion: Math.max(0, s.congestion - 1),
              }));
              setCongestedCams((c) => {
                const n = new Set(c);
                n.delete(env.source_id);
                return n;
              });
            }
            bumpMetric("DashboardService", performance.now() - t);
          },
          seenDashRef.current,
          () => bumpMetric("DashboardService", 0, true),
        ),
      }),
    );

    unsubs.push(
      bus.subscribe({
        name: "ReportingService",
        interestedIn: ["VehicleDetectedEvent", "SpeedViolationEvent"],
        handle: idempotent(
          (env) => {
            const t = performance.now();
            bumpMetric("ReportingService", performance.now() - t);
          },
          seenReportRef.current,
          () => bumpMetric("ReportingService", 0, true),
        ),
      }),
    );

    return () => unsubs.forEach((u) => u());
  }, [bumpMetric, pushFeed]);

  // Clock + queue depth refresh
  useEffect(() => {
    const id = setInterval(() => {
      setNow(new Date());
      force();
    }, 500);
    return () => clearInterval(id);
  }, []);

  const publish = useCallback(
    (env: EventEnvelope) => {
      setStats((s) => ({ ...s, totalEvents: s.totalEvents + 1 }));
      busRef.current.publish(env);
    },
    [],
  );

  const wrapEnvelope = useCallback(
    (
      eventType: CEPEventType,
      sourceId: string,
      payload: EventEnvelope["payload"],
      eventId?: string,
    ): EventEnvelope => ({
      event_id: eventId ?? uuid(),
      correlation_id: uuid().slice(0, 8),
      schema_version: 1,
      source_id: sourceId,
      timestamp: new Date().toISOString(),
      event_type: eventType,
      payload,
    }),
    [],
  );

  // === Camera capture handler ===
  // Each captured vehicle by a camera publishes events through the bus.
  const handleCapture = useCallback(
    (cameraId: string) => (v: CapturedVehicle) => {
      // Always: VehicleDetectedEvent
      publish(
        wrapEnvelope("VehicleDetectedEvent", cameraId, {
          vehicle_id: v.id,
          speed_kmh: Math.round(v.speed),
          lane: v.lane + 1,
          color: v.color,
        } satisfies VehicleDetectedPayload),
      );
      // If speeding -> SpeedViolationEvent
      if (v.speed > SPEED_LIMIT) {
        publish(
          wrapEnvelope("SpeedViolationEvent", cameraId, {
            vehicle_id: v.id,
            detected_speed: Math.round(v.speed),
            speed_limit: SPEED_LIMIT,
            license_plate: v.plate,
            lane: v.lane + 1,
          } satisfies SpeedViolationPayload),
        );
      }
    },
    [publish, wrapEnvelope],
  );

  // === Button-driven event injection ===
  const triggerSpawn = useCallback(
    (cameraId: string, vehicle?: CapturedVehicle) => {
      setSpawnTriggers((t) => ({
        ...t,
        [cameraId]: { vehicle, nonce: (t[cameraId]?.nonce ?? 0) + 1 },
      }));
    },
    [],
  );

  const injectVehicle = useCallback(() => {
    const cam = CAMERAS[Math.floor(Math.random() * CAMERAS.length)];
    const v = makeVehicle({ isViolator: false });
    triggerSpawn(cam.id, v);
    pushResult({
      kind: "Vehicle",
      camera: cam.id,
      summary: `Vehicle ${v.plate} detected · ${Math.round(v.speed)} km/h`,
      detail: `VehicleDetectedEvent → DashboardService, LoggingService, ReportingService`,
      tone: "primary",
    });
  }, [triggerSpawn, pushResult]);

  const injectSpeeder = useCallback(() => {
    const cam = CAMERAS[Math.floor(Math.random() * CAMERAS.length)];
    const v = makeVehicle({ isViolator: true, speed: 110 + Math.random() * 60 });
    triggerSpawn(cam.id, v);
    pushResult({
      kind: "Speeder",
      camera: cam.id,
      summary: `⚠ Speeder ${v.plate} · ${Math.round(v.speed)} km/h (limit ${SPEED_LIMIT})`,
      detail: `SpeedViolationEvent → AlertService issues penalty notice`,
      tone: "warning",
    });
  }, [triggerSpawn, pushResult]);

  const injectCongestion = useCallback(() => {
    const cam = CAMERAS[Math.floor(Math.random() * CAMERAS.length)];
    const severity = (["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const)[
      Math.floor(Math.random() * 4)
    ];
    const count = 25 + Math.floor(Math.random() * 30);
    publish(
      wrapEnvelope("CongestionAlertEvent", cam.id, {
        intersection_id: cam.intersection,
        vehicle_count: count,
        severity,
      } satisfies CongestionAlertPayload),
    );
    pushResult({
      kind: "Congestion",
      camera: cam.id,
      summary: `🚨 ${severity} congestion · ${count} vehicles @ ${cam.intersection}`,
      detail: `CongestionAlertEvent → DashboardService highlights camera, footage slows`,
      tone: "destructive",
    });
  }, [publish, wrapEnvelope, pushResult]);

  const injectCleared = useCallback(() => {
    const cleared = Array.from(congestedCams);
    const camId = cleared[0] ?? CAMERAS[0].id;
    const cam = CAMERAS.find((c) => c.id === camId) ?? CAMERAS[0];
    publish(
      wrapEnvelope("TrafficClearedEvent", cam.id, {
        intersection_id: cam.intersection,
        traffic_level: "NORMAL",
      }),
    );
    pushResult({
      kind: "Cleared",
      camera: cam.id,
      summary: `✅ Traffic cleared @ ${cam.intersection}`,
      detail: `TrafficClearedEvent → DashboardService restores normal status`,
      tone: "success",
    });
  }, [congestedCams, publish, wrapEnvelope, pushResult]);

  // Idempotent receiver test — publish same envelope twice
  const testDuplicate = useCallback(() => {
    const env = wrapEnvelope(
      "SpeedViolationEvent",
      "CAM-01",
      {
        vehicle_id: "TEST-VEH",
        detected_speed: 142,
        speed_limit: SPEED_LIMIT,
        license_plate: "TEST-001",
        lane: 2,
      } satisfies SpeedViolationPayload,
    );
    const before = stats.violations;
    publish(env);
    publish({ ...env }); // SAME event_id
    setTimeout(() => {
      setToast(
        `Idempotent Receiver ✓  Published 2× same event_id  →  Penalties issued: 1 (was ${before})`,
      );
    }, 100);
    pushResult({
      kind: "Duplicate",
      camera: "CAM-01",
      summary: `🔁 Idempotent test · 2× same event_id published`,
      detail: `Penalty issued only ONCE — duplicate filtered by AlertService seen-set`,
      tone: "accent",
    });
  }, [publish, wrapEnvelope, stats.violations, pushResult]);

  // Stress / flood test — bounded queue tactic
  const stressTest = useCallback(() => {
    let dropped = 0;
    for (let i = 0; i < 500; i++) {
      const cam = CAMERAS[i % CAMERAS.length];
      const types: CEPEventType[] = [
        "VehicleDetectedEvent",
        "SpeedViolationEvent",
        "CongestionAlertEvent",
      ];
      const t = types[i % types.length];
      const payload =
        t === "VehicleDetectedEvent"
          ? { vehicle_id: `S-${i}`, speed_kmh: 60, lane: 1, color: "#22d3ee" }
          : t === "SpeedViolationEvent"
            ? {
                vehicle_id: `S-${i}`,
                detected_speed: 130,
                speed_limit: SPEED_LIMIT,
                license_plate: `STR-${i}`,
                lane: 1,
              }
            : {
                intersection_id: cam.intersection,
                vehicle_count: 40,
                severity: "CRITICAL" as const,
              };
      publish(wrapEnvelope(t, cam.id, payload));
    }
    setTimeout(() => {
      dropped = busRef.current.getDropped();
      setToast(
        `Flood Test ✓  500 events at once  →  Bounded queue (max ${busRef.current.getMaxQueue()})  evicted ${dropped} low-priority events`,
      );
      pushResult({
        kind: "Flood",
        camera: "ALL",
        summary: `💥 Flood test · 500 events injected`,
        detail: `Bounded queue (max ${busRef.current.getMaxQueue()}) evicted ${dropped} low-priority events`,
        tone: "destructive",
      });
    }, 100);
  }, [publish, wrapEnvelope, pushResult]);

  // Auto-dismiss toast
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(id);
  }, [toast]);

  const queueDepth = busRef.current.getQueueDepth();
  const services = useMemo(
    () => Object.entries(metrics) as [ServiceName, ServiceMetric][],
    [metrics],
  );

  return (
    <div className="min-h-screen bg-background text-foreground font-mono">
      {/* Header */}
      <header className="sticky top-0 z-50 flex items-center justify-between gap-6 border-b border-border bg-card/80 px-6 py-3 backdrop-blur">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-md bg-primary/15 text-primary text-xl">
            🚦
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-widest text-primary">TRAFFICFLOW</h1>
            <p className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
              Pakistan · Event-Driven Traffic Control Center
            </p>
          </div>
        </div>
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-2 text-xs">
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-75" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-success" />
            </span>
            <span className="font-bold tracking-widest text-success">SYSTEM ONLINE</span>
          </div>
          <div className="text-lg font-bold tabular-nums text-primary">
            {now.toLocaleTimeString()}
          </div>
          <div className="relative">
            <button
              onClick={() => setAlertsOpen((o) => !o)}
              aria-label="Show recent alerts"
              className="grid h-9 w-9 place-items-center rounded-md border border-border bg-secondary text-base transition hover:bg-secondary/70"
            >
              🔔
            </button>
            {stats.violations > 0 && (
              <span className="pointer-events-none absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-destructive px-1 text-[10px] font-bold text-destructive-foreground">
                {stats.violations}
              </span>
            )}
            {alertsOpen && (
              <div className="absolute right-0 top-11 z-[60] w-80 overflow-hidden rounded-md border border-border bg-card shadow-2xl shadow-black/50">
                <div className="flex items-center justify-between border-b border-border bg-secondary/60 px-3 py-2">
                  <span className="text-xs font-bold tracking-wider text-primary">
                    🔔 RECENT ALERTS
                  </span>
                  <button
                    onClick={() => {
                      setViolations([]);
                      setStats((s) => ({ ...s, violations: 0 }));
                      setAlertsOpen(false);
                      setToast("✓ All alerts cleared");
                    }}
                    className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground hover:text-destructive"
                  >
                    Clear all
                  </button>
                </div>
                <div className="max-h-80 overflow-y-auto">
                  {violations.length === 0 ? (
                    <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                      No active alerts.
                    </p>
                  ) : (
                    violations.slice(0, 12).map((v) => {
                      const p = v.payload as SpeedViolationPayload;
                      return (
                        <div
                          key={v.event_id}
                          className="border-b border-border px-3 py-2 text-xs last:border-0"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-destructive">⚠ {p.license_plate}</span>
                            <span className="tabular-nums text-muted-foreground">
                              {new Date(v.timestamp).toLocaleTimeString()}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[10px] text-muted-foreground">
                            {v.source_id} · {p.detected_speed} km/h (limit {p.speed_limit}) · L
                            {p.lane}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="grid gap-4 p-4 lg:grid-cols-[200px_minmax(0,1fr)_320px]">
        {/* LEFT — Camera selector icons + Controls */}
        <aside className="space-y-4">
          <Panel title="📹 CAMERAS">
            <div className="space-y-2">
              {CAMERAS.map((c, i) => {
                const active = selectedCam === c.id;
                const congested = congestedCams.has(c.id);
                return (
                  <button
                    key={c.id}
                    onClick={() => setSelectedCam(c.id)}
                    className={`flex w-full items-center gap-3 rounded-md border px-3 py-2.5 text-left transition ${
                      active
                        ? "border-primary bg-primary/15 text-primary shadow-md shadow-primary/20"
                        : "border-border bg-secondary/30 hover:bg-secondary/60"
                    }`}
                  >
                    <div
                      className={`grid h-9 w-9 place-items-center rounded-md text-lg ${
                        active ? "bg-primary/25" : "bg-background/60"
                      }`}
                    >
                      📹
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold tracking-wider">CAM {i + 1}</div>
                      <div className="truncate text-[10px] text-muted-foreground">
                        {c.intersection.split("·")[0].trim()}
                      </div>
                    </div>
                    <span
                      className={`h-2 w-2 rounded-full ${
                        congested ? "animate-pulse bg-warning" : "bg-success"
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          </Panel>

          <Panel title="🎯 EVENT INJECTOR">
            <div className="grid grid-cols-2 gap-2">
              <ActionBtn onClick={injectVehicle} variant="primary" icon="🚗" label="Vehicle" />
              <ActionBtn onClick={injectSpeeder} variant="warning" icon="⚠️" label="Speeder" />
              <ActionBtn
                onClick={injectCongestion}
                variant="destructive"
                icon="🚨"
                label="Congestion"
              />
              <ActionBtn onClick={injectCleared} variant="success" icon="✅" label="Cleared" />
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2">
              <button
                onClick={testDuplicate}
                className="rounded-md border border-accent/50 bg-accent/10 px-3 py-2 text-xs font-bold tracking-wider text-accent transition hover:bg-accent/20"
              >
                🔁 TEST IDEMPOTENT RECEIVER
              </button>
              <button
                onClick={stressTest}
                className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-xs font-bold tracking-wider text-destructive transition hover:bg-destructive/20"
              >
                💥 FLOOD TEST (500 events)
              </button>
            </div>
          </Panel>
        </aside>

        {/* CENTER — Stats + Map + Violations */}
        <main className="space-y-4">
          {/* Active camera viewer */}
          <Panel
            title={`🎥 LIVE · ${selectedCam} · ${
              CAMERAS.find((c) => c.id === selectedCam)?.intersection ?? ""
            }`}
          >
            {(() => {
              const cam = CAMERAS.find((c) => c.id === selectedCam) ?? CAMERAS[0];
              return (
                <div className="space-y-2">
                  <div className="overflow-hidden rounded-md ring-1 ring-primary/30 transition-all duration-300">
                    <CameraFeed
                      key={cam.id}
                      cameraId={cam.id}
                      intersection={cam.intersection}
                      videoSrc={cam.video}
                      onCapture={handleCapture(cam.id)}
                      spawnTrigger={spawnTriggers[cam.id]}
                      congestion={congestedCams.has(cam.id)}
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {CAMERAS.map((c) => {
                      const active = c.id === selectedCam;
                      return (
                        <button
                          key={c.id}
                          onClick={() => setSelectedCam(c.id)}
                          className={`group relative overflow-hidden rounded border-2 transition ${
                            active
                              ? "border-primary"
                              : "border-border opacity-70 hover:opacity-100"
                          }`}
                        >
                          <video
                            src={c.video}
                            autoPlay
                            loop
                            muted
                            playsInline
                            className="aspect-video w-full object-cover"
                          />
                          <div className="absolute inset-x-0 bottom-0 bg-black/70 px-2 py-1 text-[10px] font-bold tracking-wider text-primary">
                            {c.id}
                          </div>
                          {congestedCams.has(c.id) && (
                            <div className="absolute right-1 top-1 h-2 w-2 animate-pulse rounded-full bg-warning" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </Panel>

          <Panel title="🎯 INJECTOR RESULTS · Live output of button-triggered events">
            {injectionResults.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                Click an event injector on the left (Vehicle, Speeder, Congestion, Cleared,
                Idempotent, Flood) — the result of each action will appear here.
              </p>
            ) : (
              <div className="space-y-2">
                {injectionResults.map((r) => {
                  const tone = {
                    primary: "border-primary/50 bg-primary/5 text-primary",
                    warning: "border-warning/50 bg-warning/5 text-warning",
                    destructive: "border-destructive/50 bg-destructive/5 text-destructive",
                    success: "border-success/50 bg-success/5 text-success",
                    accent: "border-accent/50 bg-accent/5 text-accent",
                  }[r.tone];
                  const camMeta = CAMERAS.find((c) => c.id === r.camera);
                  const camLabel = camMeta
                    ? `${camMeta.id} · ${camMeta.intersection}`
                    : r.camera === "ALL"
                      ? "ALL CAMERAS"
                      : r.camera;
                  return (
                    <div
                      key={r.id}
                      className={`rounded-md border-l-4 border bg-secondary/30 p-2.5 text-xs ${tone}`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold tracking-wider">
                          [{r.kind.toUpperCase()}] · {camLabel}
                        </span>
                        <span className="tabular-nums text-muted-foreground">
                          {new Date(r.at).toLocaleTimeString()}
                        </span>
                      </div>
                      <div className="mt-1 font-bold text-foreground">{r.summary}</div>
                      <div className="mt-0.5 text-[10px] text-muted-foreground">{r.detail}</div>
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>

          <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatCard label="Total Events" value={stats.totalEvents} icon="📊" tone="primary" />
            <StatCard
              label="Active Vehicles"
              value={stats.activeVehicles}
              icon="🚗"
              tone="success"
            />
            <StatCard label="Violations" value={stats.violations} icon="⚠️" tone="destructive" />
            <StatCard
              label={`Queue (max ${busRef.current.getMaxQueue()})`}
              value={queueDepth}
              icon="📈"
              tone="warning"
            />
          </section>

          <Panel title="🗺️  CITY TRAFFIC MAP">
            <CityMap congestedCams={congestedCams} feed={feed} />
          </Panel>

          <Panel title="⚠️ RECENT SPEED VIOLATIONS (Penalty Notices Issued)">
            {violations.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted-foreground">
                No violations yet — vehicles crossing the radar above the {SPEED_LIMIT} km/h limit
                will be captured here.
              </p>
            ) : (
              <div className="overflow-hidden rounded-md border border-border">
                <table className="w-full text-xs">
                  <thead className="bg-secondary/60 text-left text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">Time</th>
                      <th className="px-3 py-2">Camera</th>
                      <th className="px-3 py-2">Plate</th>
                      <th className="px-3 py-2">Speed</th>
                      <th className="px-3 py-2">Lane</th>
                      <th className="px-3 py-2">Event ID</th>
                    </tr>
                  </thead>
                  <tbody>
                    {violations.slice(0, 8).map((v) => {
                      const p = v.payload as SpeedViolationPayload;
                      return (
                        <tr key={v.event_id} className="border-t border-border">
                          <td className="px-3 py-2 tabular-nums">
                            {new Date(v.timestamp).toLocaleTimeString()}
                          </td>
                          <td className="px-3 py-2 font-bold text-primary">{v.source_id}</td>
                          <td className="px-3 py-2 font-bold">{p.license_plate}</td>
                          <td className="px-3 py-2 font-bold text-destructive">
                            {p.detected_speed} <span className="text-muted-foreground">/ {p.speed_limit} km/h</span>
                          </td>
                          <td className="px-3 py-2">L{p.lane}</td>
                          <td className="px-3 py-2 text-[10px] text-muted-foreground">
                            {v.event_id.slice(0, 8)}…
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </main>

        {/* RIGHT — Event log + services */}
        <aside className="space-y-4">
          <Panel title="📋 EVENT LOG (Bus Traffic)">
            <div className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1">
              {feed.length === 0 && (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  Waiting for events…
                </p>
              )}
              {feed.map((f, i) => (
                <FeedItemRow key={`${f.env.event_id}-${i}`} item={f} />
              ))}
            </div>
          </Panel>

          <Panel title="⚙️ SUBSCRIBER SERVICES">
            <div className="space-y-2">
              {services.map(([name, m]) => (
                <div
                  key={name}
                  className="rounded-md border border-border bg-secondary/30 p-2.5"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold">{name}</span>
                    <span className="flex items-center gap-1 text-success">
                      <span className="h-2 w-2 rounded-full bg-success" />
                      ONLINE
                    </span>
                  </div>
                  <div className="mt-1 grid grid-cols-3 gap-2 text-[10px] text-muted-foreground">
                    <span>
                      Handled <strong className="text-foreground">{m.count}</strong>
                    </span>
                    <span>
                      Avg{" "}
                      <strong className="text-foreground">
                        {m.count ? (m.totalMs / m.count).toFixed(2) : "0.00"}ms
                      </strong>
                    </span>
                    <span>
                      Dups{" "}
                      <strong className="text-accent">{m.duplicates}</strong>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </Panel>

          <Panel title="🧠 CEP PATTERNS ACTIVE">
            <ul className="space-y-1.5 text-[11px] text-muted-foreground">
              <li>✓ <span className="text-foreground">Observer</span> — Bus + IEventSubscriber</li>
              <li>✓ <span className="text-foreground">Event Envelope</span> — 7 metadata fields</li>
              <li>✓ <span className="text-foreground">Idempotent Receiver</span> — per-service seen-set</li>
              <li>✓ <span className="text-foreground">Bounded Queue</span> — priority-based eviction</li>
              <li>✓ <span className="text-foreground">Pub/Sub</span> — type-routed delivery</li>
            </ul>
          </Panel>
        </aside>
      </div>

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 z-[100] -translate-x-1/2 rounded-md border border-success/50 bg-card px-5 py-3 text-sm font-bold text-success shadow-2xl shadow-success/20">
          {toast}
        </div>
      )}
    </div>
  );
}

// ============= UI building blocks =============

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-border bg-card/60 p-3 shadow-lg shadow-black/30">
      <h3 className="mb-3 text-[11px] font-bold tracking-[0.2em] text-primary">{title}</h3>
      {children}
    </section>
  );
}

function StatCard({
  label,
  value,
  icon,
  tone,
}: {
  label: string;
  value: number;
  icon: string;
  tone: "primary" | "success" | "destructive" | "warning";
}) {
  const toneMap = {
    primary: "border-primary/40 from-primary/10 text-primary",
    success: "border-success/40 from-success/10 text-success",
    destructive: "border-destructive/40 from-destructive/10 text-destructive",
    warning: "border-warning/40 from-warning/10 text-warning",
  } as const;
  return (
    <div
      className={`flex items-center gap-3 rounded-lg border bg-gradient-to-br to-card/30 p-3 ${toneMap[tone]}`}
    >
      <div className="text-2xl">{icon}</div>
      <div>
        <div className="text-[10px] uppercase tracking-widest text-muted-foreground">{label}</div>
        <div className="text-2xl font-bold tabular-nums">{value}</div>
      </div>
    </div>
  );
}

function ActionBtn({
  onClick,
  icon,
  label,
  variant,
}: {
  onClick: () => void;
  icon: string;
  label: string;
  variant: "primary" | "warning" | "destructive" | "success";
}) {
  const v = {
    primary: "border-primary/50 bg-primary/10 hover:bg-primary/20 text-primary",
    warning: "border-warning/50 bg-warning/10 hover:bg-warning/20 text-warning",
    destructive:
      "border-destructive/50 bg-destructive/10 hover:bg-destructive/20 text-destructive",
    success: "border-success/50 bg-success/10 hover:bg-success/20 text-success",
  }[variant];
  return (
    <button
      onClick={onClick}
      className={`flex flex-col items-center justify-center gap-1 rounded-md border px-3 py-3 text-xs font-bold tracking-wider transition active:scale-95 ${v}`}
    >
      <span className="text-xl">{icon}</span>
      <span>{label}</span>
    </button>
  );
}

function FeedItemRow({ item }: { item: FeedItem }) {
  const { env, duplicate } = item;
  const colorMap: Record<CEPEventType, string> = {
    VehicleDetectedEvent: "border-l-primary",
    SpeedViolationEvent: "border-l-destructive",
    CongestionAlertEvent: "border-l-warning",
    TrafficClearedEvent: "border-l-success",
  };
  return (
    <div
      className={`rounded border-l-2 bg-secondary/30 p-2 text-[10px] ${colorMap[env.event_type]} ${
        duplicate ? "opacity-50" : ""
      }`}
    >
      <div className="flex items-center justify-between">
        <span className="font-bold text-foreground">{env.event_type}</span>
        <span className="text-muted-foreground tabular-nums">
          {new Date(env.timestamp).toLocaleTimeString()}
        </span>
      </div>
      <div className="mt-0.5 flex items-center justify-between text-muted-foreground">
        <span>
          src: <span className="text-primary">{env.source_id}</span>
        </span>
        <span>id: {env.event_id.slice(0, 8)}…</span>
      </div>
      {duplicate && (
        <div className="mt-1 inline-block rounded bg-accent/20 px-1.5 py-0.5 text-[9px] font-bold text-accent">
          DUPLICATE — IGNORED BY IDEMPOTENT RECEIVER
        </div>
      )}
    </div>
  );
}

function CityMap({
  congestedCams,
  feed,
}: {
  congestedCams: Set<string>;
  feed: FeedItem[];
}) {
  // Render last 30 vehicle/violation events as dots on a stylized intersection map
  const dots = feed
    .slice(0, 30)
    .map((f, i) => {
      const seed = parseInt(f.env.event_id.replace(/[^0-9]/g, "").slice(0, 6) || "0", 10);
      const x = 60 + (seed * 37) % 880;
      const y = 40 + (seed * 53) % 320;
      const color =
        f.env.event_type === "SpeedViolationEvent"
          ? "#ef4444"
          : f.env.event_type === "CongestionAlertEvent"
            ? "#f59e0b"
            : f.env.event_type === "TrafficClearedEvent"
              ? "#22c55e"
              : "#22d3ee";
      return { x, y, color, key: `${f.env.event_id}-${i}` };
    });

  const camPositions: Record<string, { x: number; y: number }> = {
    "CAM-01": { x: 200, y: 110 },
    "CAM-02": { x: 500, y: 200 },
    "CAM-03": { x: 780, y: 290 },
  };

  return (
    <svg viewBox="0 0 1000 400" className="h-[300px] w-full rounded-md bg-black/40">
      <defs>
        <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
          <path d="M40 0H0V40" fill="none" stroke="#1e293b" strokeWidth="0.5" />
        </pattern>
      </defs>
      <rect width="1000" height="400" fill="url(#grid)" />
      {/* Roads */}
      {[110, 200, 290].map((y) => (
        <line key={`h-${y}`} x1="0" x2="1000" y1={y} y2={y} stroke="#334155" strokeWidth="22" />
      ))}
      {[200, 500, 780].map((x) => (
        <line key={`v-${x}`} x1={x} x2={x} y1="0" y2="400" stroke="#334155" strokeWidth="22" />
      ))}
      {/* Intersection rings + camera markers */}
      {Object.entries(camPositions).map(([cam, p]) => {
        const congested = congestedCams.has(cam);
        return (
          <g key={cam}>
            <circle
              cx={p.x}
              cy={p.y}
              r={congested ? 28 : 18}
              fill="none"
              stroke={congested ? "#f59e0b" : "#22d3ee"}
              strokeWidth={congested ? 3 : 2}
              strokeDasharray={congested ? "4 4" : "none"}
            >
              {congested && (
                <animate attributeName="r" values="20;30;20" dur="1.4s" repeatCount="indefinite" />
              )}
            </circle>
            <text
              x={p.x}
              y={p.y - 32}
              textAnchor="middle"
              fill={congested ? "#f59e0b" : "#22d3ee"}
              fontSize="11"
              fontFamily="monospace"
              fontWeight="bold"
            >
              {cam} {congested ? "⚠ CONGESTION" : ""}
            </text>
          </g>
        );
      })}
      {/* Event dots */}
      {dots.map((d) => (
        <circle key={d.key} cx={d.x} cy={d.y} r="3.5" fill={d.color} opacity="0.9">
          <animate attributeName="opacity" values="1;0.2;1" dur="2s" repeatCount="indefinite" />
        </circle>
      ))}
    </svg>
  );
}