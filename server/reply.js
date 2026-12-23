// j+k adventures: how the server answers a page: a small piece of JSON, never kept by the browser unless told otherwise.
// headers: extras, or a different Cache-Control for answers that may be kept for a while
export function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(headers || {}) }
  });
}
// an answer anyone may see, kept this many seconds
export function publicJson(body, seconds) { return json(body, 200, { 'Cache-Control': 'public, max-age=' + seconds }); }
