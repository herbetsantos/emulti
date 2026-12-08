// Olhar eMulti — repassador (conta apoiosaude).
// O sistema foi transferido para a conta Equipes Multi (Pages): https://olharemulti.pages.dev.
// Este Worker só: (1) recebe o código de repasse (handoff) emitido pelo portal Apoio, valida-o no
// banco do portal e entrega ao eMulti novo um código assinado (HMAC-SHA256), de uso único, válido por 60 s;
// (2) redireciona qualquer outro endereço para o eMulti novo.
const NOVO = "https://olharemulti.pages.dev";
const b64u = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const semCache = (url, status = 302) => new Response(null, { status, headers: { Location: url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const handoff = url.pathname === "/" ? url.searchParams.get("handoff") : null;
    if (!handoff) return new Response(null, { status: 308, headers: { Location: NOVO + url.pathname + url.search } });
    const chave = env.REPASSE_CHAVE;
    if (typeof chave !== "string" || chave.length < 32) return semCache(NOVO + "/?erro=handoff");
    try {
      const h = await env.DB.prepare("SELECT h.expires_at, h.used, h.user_id, u.username, u.active FROM handoff_tokens h JOIN users u ON u.id = h.user_id WHERE h.token = ?").bind(handoff).first();
      if (!h || h.used || !h.active || new Date(h.expires_at).getTime() < Date.now()) return semCache(NOVO + "/?erro=handoff");
      const upd = await env.DB.prepare("UPDATE handoff_tokens SET used = 1 WHERE token = ? AND used = 0").bind(handoff).run();
      if (!upd.meta?.changes) return semCache(NOVO + "/?erro=handoff");
      const j = [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, "0")).join("");
      const p = b64u(new TextEncoder().encode(JSON.stringify({ v: 1, a: String(h.user_id), u: String(h.username), exp: Math.floor(Date.now() / 1e3) + 60, j })));
      const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(chave), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      const s = b64u(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(p)));
      return semCache(NOVO + "/?repasse=" + p + "." + s);
    } catch (e) {
      console.error(e);
      return semCache(NOVO + "/?erro=handoff");
    }
  }
};
