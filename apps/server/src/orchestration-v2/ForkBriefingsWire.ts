import { forkBotWireReport } from "@t3tools/contracts/forkBots";
import type { OrchestrationV2AppThread, OrchestrationV2DomainEvent } from "@t3tools/contracts";

/** Months of briefings must not travel with every open thread and each of its events. */
export function forkBotThreadForWire<Thread extends Pick<OrchestrationV2AppThread, "botReport">>(
  thread: Thread,
): Thread {
  const report = thread.botReport;
  return report?.briefings || report?.today
    ? { ...thread, botReport: forkBotWireReport(report) }
    : thread;
}

export function forkBotEventForWire(event: OrchestrationV2DomainEvent): OrchestrationV2DomainEvent {
  if (
    !("botReport" in event.payload) ||
    (!event.payload.botReport?.briefings && !event.payload.botReport?.today)
  )
    return event;
  return {
    ...event,
    payload: forkBotThreadForWire(event.payload),
  } as OrchestrationV2DomainEvent;
}
