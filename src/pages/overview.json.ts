import { loadRecords } from "../lib/records";
import { overviewFromDemo, overviewFromRecords } from "../lib/overview.ts";

// The numbers behind the overview page. It is rebuilt on every publish.
export function GET() {
  const data = process.env.OVERVIEW_DEMO === "1" ? overviewFromDemo() : overviewFromRecords(loadRecords());
  return new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } });
}
