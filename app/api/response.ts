const noStore = { 'Cache-Control': 'no-store' };

export function json(data: object, status = 200): Response {
  return Response.json(data, { status, headers: noStore });
}

export function apiError(
  status: number,
  code: string,
  message: string,
): Response {
  return json({ error: { code, message } }, status);
}

export function noContent(): Response {
  return new Response(null, { status: 204, headers: noStore });
}
