// ===== Complex Event Processing core =====
// Implements: Event Envelope, Observer (EventBus), Idempotent Receiver, Bounded Queue.

export type CEPEventType =
  | "VehicleDetectedEvent"
  | "SpeedViolationEvent"
  | "CongestionAlertEvent"
  | "TrafficClearedEvent";

export interface VehicleDetectedPayload {
  vehicle_id: string;
  speed_kmh: number;
  lane: number;
  color: string;
}
export interface SpeedViolationPayload {
  vehicle_id: string;
  detected_speed: number;
  speed_limit: number;
  license_plate: string;
  lane: number;
}
export interface CongestionAlertPayload {
  intersection_id: string;
  vehicle_count: number;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
}
export interface TrafficClearedPayload {
  intersection_id: string;
  traffic_level: "NORMAL";
}

export type EventPayload =
  | VehicleDetectedPayload
  | SpeedViolationPayload
  | CongestionAlertPayload
  | TrafficClearedPayload;

export interface EventEnvelope<T extends EventPayload = EventPayload> {
  event_id: string;
  correlation_id: string;
  schema_version: number;
  source_id: string; // camera id
  timestamp: string;
  event_type: CEPEventType;
  payload: T;
}

export interface IEventSubscriber {
  name: string;
  interestedIn: CEPEventType[];
  handle: (envelope: EventEnvelope) => void;
}

export function uuid(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

const SEVERITY_RANK: Record<string, number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
};

function eventPriority(env: EventEnvelope): number {
  // Critical congestion > speed violation > congestion > vehicle/cleared
  if (env.event_type === "CongestionAlertEvent") {
    const sev = (env.payload as CongestionAlertPayload).severity;
    return 50 + (SEVERITY_RANK[sev] ?? 1) * 10;
  }
  if (env.event_type === "SpeedViolationEvent") return 70;
  if (env.event_type === "TrafficClearedEvent") return 20;
  return 10;
}

export class EventBus {
  private subscribers: IEventSubscriber[] = [];
  private queue: EventEnvelope[] = [];
  private maxQueue: number;
  private dropped = 0;
  private draining = false;

  constructor(maxQueue = 200) {
    this.maxQueue = maxQueue;
  }

  subscribe(sub: IEventSubscriber): () => void {
    this.subscribers.push(sub);
    return () => {
      this.subscribers = this.subscribers.filter((s) => s !== sub);
    };
  }

  publish(envelope: EventEnvelope): void {
    // Bounded queue with priority-based eviction
    if (this.queue.length >= this.maxQueue) {
      // Find lowest-priority oldest event to evict
      let evictIdx = 0;
      let minPri = Infinity;
      for (let i = 0; i < this.queue.length; i++) {
        const p = eventPriority(this.queue[i]);
        if (p < minPri) {
          minPri = p;
          evictIdx = i;
        }
      }
      // Only evict if incoming is more important than the lowest
      if (eventPriority(envelope) >= minPri) {
        this.queue.splice(evictIdx, 1);
        this.dropped++;
      } else {
        this.dropped++;
        return;
      }
    }
    this.queue.push(envelope);
    if (!this.draining) {
      this.draining = true;
      setTimeout(() => this.drainOne(), 0);
    }
  }

  private drainOne() {
    const env = this.queue.shift();
    if (!env) {
      this.draining = false;
      return;
    }
    for (const sub of this.subscribers) {
      if (!sub.interestedIn.includes(env.event_type)) continue;
      try {
        sub.handle(env);
      } catch (e) {
        console.error(`[${sub.name}] handler error`, e);
      }
    }
    if (this.queue.length > 0) {
      setTimeout(() => this.drainOne(), 0);
    } else {
      this.draining = false;
    }
  }

  getQueueDepth() {
    return this.queue.length;
  }
  getDropped() {
    return this.dropped;
  }
  getMaxQueue() {
    return this.maxQueue;
  }
}

/** Idempotent Receiver helper — wraps a handler so duplicate event_ids are ignored. */
export function idempotent(
  inner: (env: EventEnvelope) => void,
  seen: Set<string>,
  onDuplicate?: (env: EventEnvelope) => void,
) {
  return (env: EventEnvelope) => {
    if (seen.has(env.event_id)) {
      onDuplicate?.(env);
      return;
    }
    seen.add(env.event_id);
    inner(env);
  };
}