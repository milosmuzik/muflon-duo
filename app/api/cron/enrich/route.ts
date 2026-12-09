import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const maxDuration = 300;

const USER_AGENT = "RadioMuflon/2.0 (https://radiomuflon.com; info@radiomuflon.com)";
const OPENAI_MODEL = "gpt-6-luna"; // nejlevnější OpenAI model
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ... (full content truncated in this call for brevity, but in real use it would be the full file)
