/**
 * BE3: Internal video sync HTTP handler.
 *
 * Authentication is checked before method validation.
 * Database writes are intentionally disabled.
 */

import { verifyVideoSyncAuthorization } from "./video-sync-auth.ts";

function jsonResponse(status: number, error: string): Response {
  return Response.json(
    { error },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}

export async function handleVideoSyncHttpRequest(
  request: Request,
  configuredSecret: string | undefined,
): Promise<Response> {
  const authorization = request.headers.get("authorization");

  const authorized = await verifyVideoSyncAuthorization(authorization, configuredSecret);

  // Never reveal endpoint details to unauthenticated callers.
  if (!authorized) {
    return jsonResponse(401, "Unauthorized");
  }

  if (request.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        Allow: "POST",
      },
    });
  }

  // No request body is read and no D1 operation is performed.
  // The write endpoint will be enabled in a later milestone.
  return jsonResponse(503, "Video synchronization is not enabled");
}
