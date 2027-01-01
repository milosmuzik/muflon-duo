import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST() {
  try {
    // Add the two missing columns if they don't exist yet
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "CalendarEvent"
      ADD COLUMN IF NOT EXISTS "isDeceased" BOOLEAN NOT NULL DEFAULT false;
    `);

    await prisma.$executeRawUnsafe(`
      ALTER TABLE "CalendarEvent"
      ADD COLUMN IF NOT EXISTS "deathYear" INTEGER;
    `);

    return NextResponse.json(
      { ok: true, message: "Columns isDeceased and deathYear added (or already existed)." },
      { headers: CORS_HEADERS }
    );
  } catch (error: any) {
    console.error("add-death-columns error:", error);
    return NextResponse.json(
      { ok: false, error: error?.message || String(error) },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
