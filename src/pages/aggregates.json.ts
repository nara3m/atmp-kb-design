import { loadRecords } from "../lib/records";
import { buildAggregates } from "../lib/aggregates";

// Written into the build output on every build. It is never committed.
export function GET() {
  const body = JSON.stringify(buildAggregates(loadRecords()));
  return new Response(body, { headers: { "Content-Type": "application/json" } });
}
