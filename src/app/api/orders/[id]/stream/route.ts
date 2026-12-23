import { authenticateRequest } from "@/lib/auth";
import { trackOrder } from "@/lib/commerce";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * G3: Server-Sent Events (SSE) live order tracking stream.
 * Serverless-safe: polls time-driven order state progression every 2.5s
 * and closes automatically once DELIVERED or CANCELLED (or after 90s).
 */
export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await authenticateRequest(req);
  if (!user) {
    return new Response("Unauthorized", { status: 401 });
  }
  const { id } = await context.params;
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      let lastKey = "";
      const maxTicks = 36; // ~90s before client reconnects cleanly

      const sendEvent = (event: string, data: unknown) => {
        if (closed) return;
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        );
      };

      for (let tick = 0; tick < maxTicks; tick++) {
        if (req.signal.aborted) break;
        try {
          const order = await trackOrder(user, id);
          const key = `${order.status}:${order.events.length}:${order.remainingEtaMinutes}:${order.riderLat ?? ""}`;
          if (key !== lastKey) {
            lastKey = key;
            sendEvent("order", order);
          } else {
            controller.enqueue(encoder.encode(": keep-alive\n\n"));
          }
          if (order.status === "DELIVERED" || order.status === "CANCELLED") {
            sendEvent("done", { status: order.status });
            break;
          }
        } catch (err) {
          sendEvent("error", {
            message: err instanceof Error ? err.message : "Order tracking error",
          });
          break;
        }
        await new Promise((r) => setTimeout(r, 2500));
      }

      if (!closed) {
        closed = true;
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
