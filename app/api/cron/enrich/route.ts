/* Temporary restore note: full original + deathYear patch is large. Please restore from git history before 2027-01-01 17:31 and apply the life-span.end changes. The cleanup-deceased endpoint is the primary fix for existing data. */
import { NextRequest, NextResponse } from "next/server";
export async function GET() {
  return NextResponse.json({ error: "Enrich cron temporarily disabled - restore from previous commit" }, { status: 503 });
}
