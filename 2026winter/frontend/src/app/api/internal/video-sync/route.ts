/**
 * BE3: Internal video synchronization API route.
 *
 * Authentication is handled by video-sync-http.ts.
 * Database writes remain disabled.
 *
 * No production secret is configured yet.
 */

import { env } from "cloudflare:workers";

import { handleVideoSyncHttpRequest } from "../../../../lib/d1/video-sync-http.ts";

export const dynamic = "force-dynamic";

// Read the Worker secret without embedding a value
// in the frontend bundle or repository.
function getVideoSyncSecret(): string | undefined {
  const bindings = env as unknown as Record<string, unknown>;

  const secret = bindings.VIDEO_SYNC_API_TOKEN;

  return typeof secret === "string" ? secret : undefined;
}

export async function POST(request: Request): Promise<Response> {
  return handleVideoSyncHttpRequest(request, getVideoSyncSecret());
}

export async function GET(request: Request): Promise<Response> {
  return handleVideoSyncHttpRequest(request, getVideoSyncSecret());
}
