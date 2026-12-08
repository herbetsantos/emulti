// Dependências (Hono e JWT). O wrangler empacota tudo na publicação.
import { Hono as Hono3 } from "hono";
import { sign as sign2, verify as verify2 } from "hono/jwt";
// src/index.js — Olhar eMulti
var ST = {
  AGUARDANDO: "Aguardando agendamento",
  AGENDADO: "Agendamento realizado",
  GRUPO: "Grupo agendado",
  ENCERRADA: "Encerrada",
  ARQUIVADA: "Arquivada por falta de contato",
  CANCELADA: "Cancelada"
};
var FINALIZADOS = [ST.ENCERRADA, ST.ARQUIVADA, ST.CANCELADA];
var ESPECIALIDADES = ["Psicologia", "Fisioterapia", "Nutri\xE7\xE3o", "Fonoaudiologia", "Servi\xE7o Social", "Educa\xE7\xE3o F\xEDsica", "Terapia Ocupacional"];
var MEIOS = ["Telefone", "WhatsApp", "Visita domiciliar", "Outro"];
var RESULTADOS = ["Contato realizado", "Sem sucesso"];
var MOTIVOS_FALTA = [
  "Problema de sa\xFAde",
  "Sem transporte ou dificuldade de deslocamento",
  "Compromisso de trabalho",
  "Esqueceu a data",
  "N\xE3o tem mais interesse",
  "J\xE1 foi atendido em outro servi\xE7o",
  "Outro",
  "N\xE3o informado"
];
var MOTIVOS_CANCELAMENTO = [
  "Guia duplicada",
  "Lan\xE7ada por engano",
  "Paciente n\xE3o deseja mais o atendimento",
  "Paciente mudou de munic\xEDpio",
  "\xD3bito",
  "Outro"
];
var MIN_TENTATIVAS = 3;
var MIN_DIAS = 2;
var INTERVALO_MIN = 60;
var MODALIDADES = ["Atendimento Individual", "Atividade Coletiva"];
var MOTIVOS_GRUPO = ["Concluiu o ciclo de atividades", "Desistiu", "Faltas excessivas", "Outro"];
var DIAS = ["domingo", "segunda-feira", "ter\xE7a-feira", "quarta-feira", "quinta-feira", "sexta-feira", "s\xE1bado"];
var app = new Hono3();
var CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'"
].join("; ");
app.use("*", async (c, next) => {
  await next();
  const r = new Response(c.res.body, c.res);
  r.headers.set("Content-Security-Policy", CSP);
  r.headers.set("X-Frame-Options", "DENY");
  r.headers.set("X-Content-Type-Options", "nosniff");
  r.headers.set("Referrer-Policy", "no-referrer");
  r.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  r.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (c.req.path.startsWith("/api/")) r.headers.set("Cache-Control", "no-store");
  c.res = r;
});
var segredoFraco = (s) => typeof s !== "string" || s.length < 32 || /troque-por/i.test(s);
app.use("/api/*", async (c, next) => {
  if (segredoFraco(c.env.JWT_SECRET)) {
    console.error("JWT_SECRET ausente, com menos de 32 caracteres ou igual ao do exemplo.");
    return c.json({ erro: "Servidor mal configurado. Avise o administrador." }, 500);
  }
  await next();
});
var novoId = (p) => p + crypto.randomUUID().slice(0, 8);
var hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function derivar(senha, salt) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(senha), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 1e5 }, k, 256));
}
async function senhaConfere(senha, armazenado) {
  const [saltHex, hashHex] = String(armazenado).split(":");
  if (!saltHex || !hashHex) return false;
  const h = await derivar(senha, new Uint8Array(saltHex.match(/../g).map((x) => parseInt(x, 16))));
  let d = h.length ^ hashHex.length;
  for (let i = 0; i < h.length; i++) d |= h.charCodeAt(i) ^ (hashHex.charCodeAt(i) || 0);
  return d === 0;
}
function cpfValido(cpf) {
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1+$/.test(cpf)) return false;
  for (const n of [9, 10]) {
    let s = 0;
    for (let i = 0; i < n; i++) s += +cpf[i] * (n + 1 - i);
    if (s * 10 % 11 % 10 !== +cpf[n]) return false;
  }
  return true;
}
var txt = (v) => typeof v === "string" && v.trim() ? v.trim() : null;
var inteiroPos = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : NaN;
};
function escopo(u) {
  if (u.role === "Profissional Executante") return { sql: "equipe_id = ?", p: [u.eq ?? null] };
  if (u.role === "Gerenciamento Local")
    return { sql: "equipe_id IN (SELECT equipe_id FROM equipe_unidades WHERE unidade_id = ?)", p: [u.uni ?? null] };
  return { sql: "1=1", p: [] };
}
function escopoGuias(u, alias = "") {
  const a = alias ? alias + "." : "";
  if (u.role === "Profissional Executante") return { sql: `${a}equipe_id = ?`, p: [u.eq ?? null] };
  if (u.role === "Gerenciamento Local") return { sql: `${a}unidade_id = ?`, p: [u.uni ?? null] };
  return { sql: "1=1", p: [] };
}
var soUnidade = (u) => u.role === "Gerenciamento Local" ? { sql: " AND g.unidade_id = ?", p: [u.uni ?? null] } : { sql: "", p: [] };
async function podeEditarEspecialidade(db, u, esp) {
  if (u.role !== "Profissional Executante" || u.esp === esp) return true;
  const r = await db.prepare("SELECT 1 FROM permissoes_cruzadas WHERE especialidade_origem = ? AND especialidade_destino = ?").bind(u.esp ?? null, esp).first();
  return !!r;
}
var fmtSP = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23"
});
var agoraSP = (d = new Date()) => fmtSP.format(d).replace(" ", "T");
var hojeSP = () => agoraSP().slice(0, 10);
var dataValida = (v) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v ?? "")) return false;
  const d = new Date(v + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
var horaValida = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v ?? "");
var brData = (v) => String(v).split("-").reverse().join("/");
var consultaPassou = (g) => !!g.data_consulta && `${g.data_consulta}T${g.hora_consulta || "00:00"}:00` <= agoraSP();
var diasEntre = (a, b) => Math.round((new Date(b.slice(0, 10) + "T00:00:00Z") - new Date(a.slice(0, 10) + "T00:00:00Z")) / 864e5);
var mascaraCpf = (c) => String(c).replace(/^(\d{3})\d{6}(\d{2})$/, "$1.***.***-$2");
function validar(b, parcial = false) {
  const d = {
    cpf_paciente: String(b.cpf ?? "").replace(/\D/g, ""),
    nome_paciente: txt(b.nome),
    especialidade: txt(b.especialidade),
    prioridade: Number(b.prioridade),
    data_emissao: txt(b.data_emissao),
    motivo_encaminhamento: txt(b.motivo_encaminhamento),
    modalidade: txt(b.modalidade)
  };
  if (!cpfValido(d.cpf_paciente)) return { erro: "CPF inv\xE1lido." };
  if (!d.nome_paciente) return { erro: "Informe o nome do paciente." };
  if (!parcial && !d.especialidade) return { erro: "Informe a especialidade." };
  if (!parcial && !ESPECIALIDADES.includes(d.especialidade)) return { erro: "Especialidade inv\xE1lida." };
  if (![0, 1, 2, 3].includes(d.prioridade)) return { erro: "Prioridade deve ser de 0 a 3." };
  if (!dataValida(d.data_emissao)) return { erro: "Data de emiss\xE3o inv\xE1lida." };
  if (d.data_emissao > hojeSP()) return { erro: "A data de emiss\xE3o n\xE3o pode ser futura." };
  if (!d.motivo_encaminhamento) return { erro: "Informe o motivo do encaminhamento." };
  if (d.modalidade && !MODALIDADES.includes(d.modalidade)) return { erro: "Elegibilidade inv\xE1lida." };
  if (!parcial && !d.modalidade) return { erro: "Defina a elegibilidade: Atendimento Individual ou Atividade Coletiva." };
  return { dados: d };
}
function regraContato(contatos) {
  const semSucesso = contatos.filter((c) => c.resultado === "Sem sucesso").sort((x, y) => x.data_hora.localeCompare(y.data_hora));
  const validas = [];
  let ult = null;
  for (const c of semSucesso) {
    const t = new Date(c.data_hora).getTime();
    if (ult === null || t - ult >= INTERVALO_MIN * 6e4) {
      validas.push(c);
      ult = t;
    }
  }
  const dias = new Set(validas.map((c) => agoraSP(new Date(c.data_hora)).slice(0, 10))).size;
  return {
    tentativas: validas.length,
    registradas: semSucesso.length,
    dias,
    min_tentativas: MIN_TENTATIVAS,
    min_dias: MIN_DIAS,
    intervalo_min: INTERVALO_MIN,
    ok: validas.length >= MIN_TENTATIVAS && dias >= MIN_DIAS,
    comunicado: contatos.some((c) => c.resultado === "Contato realizado")
  };
}
// Contatos que valem para o agendamento (ou a alocação em grupo) atual.
var contatosVigentes = (g, contatos) => g.agendamento_registrado_em ? contatos.filter((c) => c.data_hora >= g.agendamento_registrado_em) : contatos;
var EM_COMUNICACAO = [ST.AGENDADO, ST.GRUPO];
async function resolverEtiquetas(db, lista) {
  if (!Array.isArray(lista)) return { ids: null };
  const ids = [...new Set(lista.map(String))];
  if (ids.length) {
    const { results } = await db.prepare(`SELECT id FROM etiquetas WHERE id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all();
    if (results.length !== ids.length) return { erro: "Etiqueta inexistente." };
  }
  return { ids };
}
var LOGIN_MAX = 5;
var LOGIN_BLOQUEIO_MIN = 15;
var chaveLogin = (c, login) => `${login.slice(0, 64)}|${c.req.header("CF-Connecting-IP") ?? "local"}`;
async function loginBloqueado(db, chave) {
  try {
    const r = await db.prepare("SELECT n, ate FROM login_falhas WHERE chave = ?").bind(chave).first();
    return !!r && r.n >= LOGIN_MAX && r.ate > new Date().toISOString();
  } catch (e) {
    console.error("login_falhas indispon\xEDvel:", e.message);
    return false;
  }
}
async function loginFalhou(db, chave) {
  const agora = new Date(), ate = new Date(agora.getTime() + LOGIN_BLOQUEIO_MIN * 6e4).toISOString();
  try {
    await db.prepare(`INSERT INTO login_falhas (chave, n, ate) VALUES (?, 1, ?)
      ON CONFLICT(chave) DO UPDATE SET n = CASE WHEN ate < ? THEN 1 ELSE n + 1 END, ate = ?`).bind(chave, ate, agora.toISOString(), ate).run();
  } catch (e) {
    console.error(e.message);
  }
}
var loginOk = (db, chave) => db.prepare("DELETE FROM login_falhas WHERE chave = ?").bind(chave).run().catch(() => {
});
async function emitirToken(c, u) {
  const user = { id: u.id, nome: u.nome_completo, role: u.nivel_acesso, esp: u.especialidade ?? null, eq: u.equipe_id ?? null, uni: u.unidade_id ?? null };
  const token = await sign2({ ...user, exp: Math.floor(Date.now() / 1e3) + 8 * 3600 }, c.env.JWT_SECRET, "HS256");
  return { token, user };
}
// ---------- Acesso pelo Apoio APS (repasse assinado emitido pelo Worker da conta apoiosaude) ----------
var ORIGEM_APOIO_EMULTI = "https://olharemulti.apoiosaude.workers.dev";
var b64urlBytes = (x) => {
  const s = String(x).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(s + "=".repeat((4 - s.length % 4) % 4)), (ch) => ch.charCodeAt(0));
};
async function lerRepasse(tok, chave) {
  const [p, s] = String(tok ?? "").split(".");
  if (!p || !s) return null;
  try {
    const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(chave), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    if (!await crypto.subtle.verify("HMAC", k, b64urlBytes(s), new TextEncoder().encode(p))) return null;
    const d = JSON.parse(new TextDecoder().decode(b64urlBytes(p)));
    if (!d || d.v !== 1 || typeof d.j !== "string" || d.j.length < 32 || !d.a || !d.u || typeof d.exp !== "number") return null;
    if (d.exp < Math.floor(Date.now() / 1e3) || d.exp > Math.floor(Date.now() / 1e3) + 120) return null;
    return { user_id: String(d.a), username: String(d.u), j: d.j, exp: d.exp };
  } catch {
    return null;
  }
}
app.get("/", async (c) => {
  const handoff = c.req.query("handoff"), repasse = c.req.query("repasse");
  if (handoff) return c.redirect(`${ORIGEM_APOIO_EMULTI}/?handoff=${encodeURIComponent(handoff)}`, 302);
  if (!repasse) return c.env.ASSETS.fetch(c.req.raw);
  if (segredoFraco(c.env.JWT_SECRET) || segredoFraco(c.env.REPASSE_CHAVE)) {
    console.error("JWT_SECRET ou REPASSE_CHAVE inv\xE1lido");
    return c.redirect("/?erro=handoff", 302);
  }
  c.header("Cache-Control", "no-store");
  try {
    const h = await lerRepasse(repasse, c.env.REPASSE_CHAVE);
    if (!h) return c.redirect("/?erro=handoff", 302);
    await c.env.DB_REGULACAO.prepare("DELETE FROM repasses_usados WHERE exp < ?").bind(Math.floor(Date.now() / 1e3) - 3600).run();
    const upd = await c.env.DB_REGULACAO.prepare("INSERT OR IGNORE INTO repasses_usados (jti, exp) VALUES (?, ?)").bind(h.j, h.exp).run();
    if (!upd.meta?.changes) return c.redirect("/?erro=handoff", 302);
    const db = c.env.DB_REGULACAO, apoioId = String(h.user_id);
    let u = await db.prepare("SELECT * FROM usuarios WHERE apoio_id = ?").bind(apoioId).first();
    if (u) {
      if (!u.ativo) return c.redirect("/?erro=sem-acesso", 302);
    } else {
      u = await db.prepare("SELECT * FROM usuarios WHERE lower(username) = ? AND ativo = 1").bind(String(h.username).trim().toLowerCase()).first();
      if (!u) return c.redirect("/?erro=sem-acesso", 302);
      if (u.apoio_id) return c.redirect("/?erro=vinculo", 302);
      if (u.nivel_acesso === "Super Administrador") return c.redirect("/?erro=admin-sso", 302);
      const v = await db.prepare("UPDATE usuarios SET apoio_id = ? WHERE id = ? AND apoio_id IS NULL").bind(apoioId, u.id).run();
      if (!v.meta?.changes) return c.redirect("/?erro=vinculo", 302);
    }
    const { token } = await emitirToken(c, u);
    return c.redirect(`/#sso=${token}`, 302);
  } catch (e) {
    console.error(e);
    return c.redirect("/?erro=handoff", 302);
  }
});
app.post("/api/login", async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const login = String(b.username ?? "").trim().toLowerCase(), db = c.env.DB_REGULACAO, chave = chaveLogin(c, login);
  if (await loginBloqueado(db, chave)) {
    c.header("Retry-After", String(LOGIN_BLOQUEIO_MIN * 60));
    return c.json({ erro: `Muitas tentativas. Aguarde ${LOGIN_BLOQUEIO_MIN} minutos e tente novamente.` }, 429);
  }
  const u = await db.prepare("SELECT * FROM usuarios WHERE username = ? AND ativo = 1").bind(login).first();
  const ok = await senhaConfere(String(b.senha ?? ""), u?.senha_hash ?? "00:00");
  if (!u || !ok) {
    await loginFalhou(db, chave);
    return c.json({ erro: "Usu\xE1rio ou senha incorretos." }, 401);
  }
  await loginOk(db, chave);
  return c.json(await emitirToken(c, u));
});
app.use("/api/*", async (c, next) => {
  if (c.req.path === "/api/login") return next();
  const t = (c.req.header("Authorization") || "").replace(/^Bearer /, "");
  let p;
  try {
    p = await verify2(t, c.env.JWT_SECRET, "HS256");
  } catch {
    return c.json({ erro: "Sess\xE3o inv\xE1lida ou expirada. Entre novamente." }, 401);
  }
  const u = await c.env.DB_REGULACAO.prepare("SELECT id, nome_completo, nivel_acesso, especialidade, equipe_id, unidade_id FROM usuarios WHERE id = ? AND ativo = 1").bind(String(p.id ?? "")).first();
  if (!u) return c.json({ erro: "Sess\xE3o inv\xE1lida ou expirada. Entre novamente." }, 401);
  c.set("user", { id: u.id, nome: u.nome_completo, role: u.nivel_acesso, esp: u.especialidade ?? null, eq: u.equipe_id ?? null, uni: u.unidade_id ?? null });
  await next();
});
app.onError((e, c) => {
  console.error(e);
  return c.json({ erro: "Erro interno. Tente novamente." }, 500);
});
var corpo = async (c) => await c.req.json().catch(() => ({})) || {};
app.get("/api/equipes", async (c) => {
  const u = c.get("user");
  const s = u.role === "Profissional Executante" ? { sql: "id = ?", p: [u.eq] } : u.role === "Gerenciamento Local" ? { sql: "id IN (SELECT equipe_id FROM equipe_unidades WHERE unidade_id = ?)", p: [u.uni] } : { sql: "1=1", p: [] };
  const db = c.env.DB_REGULACAO;
  const [eq, un] = await Promise.all([
    db.prepare(`SELECT id, nome FROM equipes WHERE ${s.sql} ORDER BY nome`).bind(...s.p).all(),
    db.prepare("SELECT eu.equipe_id, un.id, un.nome FROM equipe_unidades eu JOIN unidades un ON un.id = eu.unidade_id ORDER BY un.nome").all()
  ]);
  return c.json(eq.results.map((e) => ({ ...e, unidades: un.results.filter((x) => x.equipe_id === e.id).map(({ id, nome }) => ({ id, nome })) })));
});
app.get("/api/guias", async (c) => {
  const s = escopoGuias(c.get("user"));
  const { results } = await c.env.DB_REGULACAO.prepare(`SELECT guias.*, (SELECT group_concat(etiqueta_id) FROM guias_etiquetas WHERE guia_id = guias.id) AS etiquetas,
      (SELECT nome FROM equipes WHERE id = guias.equipe_id) AS equipe_nome,
      (SELECT nome FROM unidades WHERE id = guias.unidade_id) AS unidade_nome,
      (SELECT COUNT(*) FROM guia_contatos WHERE guia_id = guias.id AND (guias.agendamento_registrado_em IS NULL OR data_hora >= guias.agendamento_registrado_em)) AS n_contatos,
      (SELECT gr.id FROM grupo_guias gg JOIN grupos gr ON gr.id = gg.grupo_id WHERE gg.guia_id = guias.id ORDER BY gg.data_inclusao DESC LIMIT 1) AS grupo_id,
      (SELECT gr.nome FROM grupo_guias gg JOIN grupos gr ON gr.id = gg.grupo_id WHERE gg.guia_id = guias.id ORDER BY gg.data_inclusao DESC LIMIT 1) AS grupo_nome
      FROM guias WHERE ${s.sql} ORDER BY prioridade ASC, data_cadastro ASC`).bind(...s.p).all();
  return c.json(results.map((g) => ({ ...g, consulta_passou: g.status === ST.AGENDADO && consultaPassou(g) })));
});
app.get("/api/etiquetas", async (c) => {
  const { results } = await c.env.DB_REGULACAO.prepare("SELECT id, nome, escopo FROM etiquetas ORDER BY escopo, nome").all();
  return c.json(results);
});
var hist = (db, id, u, de, para, acao, detalhe) => db.prepare("INSERT INTO guia_historico (guia_id, data_hora, usuario_id, usuario_nome, status_anterior, status_novo, acao, detalhe) VALUES (?,?,?,?,?,?,?,?)").bind(id, new Date().toISOString(), u.id, u.nome, de, para, acao, detalhe ?? null);
async function resolverUnidade(db, u, equipeId, pedida) {
  const { results } = await db.prepare("SELECT un.id, un.nome FROM equipe_unidades eu JOIN unidades un ON un.id = eu.unidade_id WHERE eu.equipe_id = ?").bind(equipeId).all();
  if (!results.length) return { erro: "Esta equipe n\xE3o tem unidade vinculada. Vincule-a em Administra\xE7\xE3o → Equipes.", status: 400 };
  if (u.role === "Gerenciamento Local") {
    const m = results.find((x) => x.id === u.uni);
    return m ? m : { erro: "Esta equipe n\xE3o atende a sua unidade.", status: 403 };
  }
  const q = txt(pedida);
  if (q) {
    const m = results.find((x) => x.id === q);
    return m ? m : { erro: "A unidade escolhida n\xE3o \xE9 atendida por esta equipe.", status: 400 };
  }
  return results.length === 1 ? results[0] : { erro: "Informe a unidade da guia.", status: 400 };
}
// Guias em aberto do mesmo paciente na mesma especialidade (em qualquer equipe).
async function guiasEmAberto(db, cpf, esp, ignorarId) {
  const { results } = await db.prepare(`SELECT g.id, g.status, g.data_emissao, (SELECT nome FROM equipes WHERE id = g.equipe_id) AS equipe_nome
    FROM guias g WHERE g.cpf_paciente = ? AND g.especialidade = ? AND g.status NOT IN (?,?,?) AND g.id <> ? ORDER BY g.id`).bind(cpf, esp, ...FINALIZADOS, ignorarId ?? -1).all();
  return results;
}
app.post("/api/guias", async (c) => {
  const u = c.get("user");
  const db = c.env.DB_REGULACAO;
  const b = await c.req.json().catch(() => ({}));
  const v = validar(b);
  if (v.erro) return c.json({ erro: v.erro }, 400);
  const d = v.dados;
  const et = await resolverEtiquetas(db, b.etiquetas);
  if (et.erro) return c.json({ erro: et.erro }, 400);
  const equipeId = u.role === "Profissional Executante" ? u.eq : txt(b.equipe_id);
  if (!equipeId) return c.json({ erro: "Informe a equipe respons\xE1vel pela guia." }, 400);
  if (!await db.prepare("SELECT 1 FROM equipes WHERE id = ?").bind(equipeId).first()) return c.json({ erro: "Equipe inexistente." }, 400);
  const un = await resolverUnidade(db, u, equipeId, b.unidade_id);
  if (un.erro) return c.json({ erro: un.erro }, un.status);
  if (!await podeEditarEspecialidade(db, u, d.especialidade))
    return c.json({ erro: "Voc\xEA n\xE3o tem permiss\xE3o para cadastrar guias desta especialidade." }, 403);
  const abertas = await guiasEmAberto(db, d.cpf_paciente, d.especialidade);
  if (abertas.length && b.confirmar_duplicidade !== true) {
    const lista = abertas.map((x) => `n\xBA ${x.id} (${x.status}${x.equipe_nome ? ", " + x.equipe_nome : ""})`).join("; ");
    return c.json({ erro: `J\xE1 existe guia em aberto para este paciente em ${d.especialidade}: ${lista}.`, duplicada: true, guias: abertas }, 409);
  }
  try {
    const info = await db.prepare(`INSERT INTO guias (cpf_paciente, nome_paciente, especialidade, prioridade, data_emissao,
      motivo_encaminhamento, modalidade, status, equipe_id, unidade_id, n_faltas) VALUES (?,?,?,?,?,?,?,?,?,?,0)`).bind(d.cpf_paciente, d.nome_paciente, d.especialidade, d.prioridade, d.data_emissao, d.motivo_encaminhamento, d.modalidade, ST.AGUARDANDO, equipeId, un.id).run();
    const id = info.meta.last_row_id;
    const dup = abertas.length ? ` \xB7 Cadastrada com guia em aberto na mesma especialidade: ${abertas.map((x) => "n\xBA " + x.id).join(", ")}` : "";
    await db.batch([
      hist(db, id, u, null, ST.AGUARDANDO, "Guia cadastrada", `Elegibilidade: ${d.modalidade} \xB7 Unidade: ${un.nome}${dup}`),
      ...et.ids?.length ? et.ids.map((e) => db.prepare("INSERT INTO guias_etiquetas (guia_id, etiqueta_id) VALUES (?, ?)").bind(id, e)) : []
    ]);
    return c.json({ sucesso: true, id }, 201);
  } catch (e) {
    if (/FOREIGN KEY/i.test(e.message)) return c.json({ erro: "Equipe inexistente." }, 400);
    throw e;
  }
});
async function guiaEditavel(c) {
  const u = c.get("user"), db = c.env.DB_REGULACAO, id = Number(c.req.param("id")), s = escopoGuias(u);
  const guia = Number.isInteger(id) ? await db.prepare(`SELECT * FROM guias WHERE id = ? AND ${s.sql}`).bind(id, ...s.p).first() : null;
  if (!guia) return { resp: c.json({ erro: "Guia n\xE3o encontrada." }, 404) };
  if (!await podeEditarEspecialidade(db, u, guia.especialidade))
    return { resp: c.json({ erro: "Voc\xEA n\xE3o tem permiss\xE3o para alterar guias desta especialidade." }, 403) };
  return { u, db, id, guia };
}
app.put("/api/guias/:id", async (c) => {
  const r = await guiaEditavel(c);
  if (r.resp) return r.resp;
  const { u, db, id, guia } = r;
  if (FINALIZADOS.includes(guia.status)) return c.json({ erro: "Esta guia est\xE1 finalizada. Para corrigir os dados, pe\xE7a a reabertura ao Super Administrador." }, 409);
  const b = await c.req.json().catch(() => ({}));
  const v = validar(b, true);
  if (v.erro) return c.json({ erro: v.erro }, 400);
  const d = v.dados;
  const et = await resolverEtiquetas(db, b.etiquetas);
  if (et.erro) return c.json({ erro: et.erro }, 400);
  const mudouModal = d.modalidade && d.modalidade !== guia.modalidade;
  if (mudouModal && guia.status !== ST.AGUARDANDO)
    return c.json({ erro: "A elegibilidade s\xF3 pode ser alterada enquanto a guia est\xE1 aguardando agendamento." }, 409);
  const mud = [];
  if (d.nome_paciente !== guia.nome_paciente) mud.push(`Nome: ${guia.nome_paciente} → ${d.nome_paciente}`);
  if (d.cpf_paciente !== guia.cpf_paciente) mud.push(`CPF: ${mascaraCpf(guia.cpf_paciente)} → ${mascaraCpf(d.cpf_paciente)}`);
  if (d.prioridade !== Number(guia.prioridade)) mud.push(`Prioridade: ${guia.prioridade} → ${d.prioridade}`);
  if (d.data_emissao !== guia.data_emissao) mud.push(`Data de emiss\xE3o: ${brData(guia.data_emissao)} → ${brData(d.data_emissao)}`);
  if (d.motivo_encaminhamento !== guia.motivo_encaminhamento) mud.push("Motivo do encaminhamento alterado");
  if (et.ids) {
    const { results } = await db.prepare("SELECT etiqueta_id FROM guias_etiquetas WHERE guia_id = ?").bind(id).all();
    const antes = results.map((x) => x.etiqueta_id).sort().join(","), depois = [...et.ids].sort().join(",");
    if (antes !== depois) mud.push("Etiquetas alteradas");
  }
  await db.batch([
    db.prepare(`UPDATE guias SET cpf_paciente=?, nome_paciente=?, prioridade=?, data_emissao=?, motivo_encaminhamento=?, modalidade=COALESCE(?, modalidade) WHERE id=?`).bind(d.cpf_paciente, d.nome_paciente, d.prioridade, d.data_emissao, d.motivo_encaminhamento, d.modalidade, id),
    ...mudouModal ? [hist(db, id, u, guia.status, guia.status, "Elegibilidade alterada", `${guia.modalidade ?? "—"} → ${d.modalidade}`)] : [],
    ...mud.length ? [hist(db, id, u, guia.status, guia.status, "Dados da guia alterados", mud.join(" \xB7 "))] : [],
    ...et.ids ? [db.prepare("DELETE FROM guias_etiquetas WHERE guia_id = ?").bind(id), ...et.ids.map((e) => db.prepare("INSERT INTO guias_etiquetas (guia_id, etiqueta_id) VALUES (?, ?)").bind(id, e))] : []
  ]);
  return c.json({ sucesso: true });
});
// Frequência de uma guia nos encontros de um grupo.
async function frequenciaGuia(db, grupoId, guiaId) {
  const { results } = await db.prepare(`SELECT e.data, e.hora_inicio, p.presente FROM grupo_presencas p JOIN grupo_encontros e ON e.id = p.encontro_id
    WHERE e.grupo_id = ? AND p.guia_id = ? ORDER BY e.data, e.hora_inicio`).bind(grupoId, guiaId).all();
  return resumoFrequencia(results);
}
function resumoFrequencia(linhas) {
  const encontros = linhas.length, presencas = linhas.filter((x) => x.presente).length;
  let seguidas = 0;
  for (let i = linhas.length - 1; i >= 0 && !linhas[i].presente; i--) seguidas++;
  return { encontros, presencas, faltas: encontros - presencas, faltas_seguidas: seguidas, percentual: encontros ? Math.round(presencas / encontros * 100) : null };
}
app.get("/api/guias/:id/acompanhamento", async (c) => {
  const u = c.get("user"), db = c.env.DB_REGULACAO, id = Number(c.req.param("id")), s = escopoGuias(u);
  const guia = Number.isInteger(id) ? await db.prepare(`SELECT * FROM guias WHERE id = ? AND ${s.sql}`).bind(id, ...s.p).first() : null;
  if (!guia) return c.json({ erro: "Guia n\xE3o encontrada." }, 404);
  const gp = await db.prepare(`SELECT gr.*, (SELECT nome_completo FROM usuarios WHERE id = gr.profissional_id) AS profissional_nome
      FROM grupo_guias gg JOIN grupos gr ON gr.id = gg.grupo_id WHERE gg.guia_id = ? ORDER BY gg.data_inclusao DESC LIMIT 1`).bind(id).first();
  const hg = gp ? (await db.prepare("SELECT dia_semana, hora_inicio, hora_fim FROM grupo_horarios WHERE grupo_id = ? ORDER BY ((dia_semana + 6) % 7), hora_inicio").bind(gp.id).all()).results : [];
  const freq = gp ? await frequenciaGuia(db, gp.id, id) : null;
  const [ct, hs] = await Promise.all([
    db.prepare("SELECT id, data_hora, meio, resultado, observacao, usuario_nome FROM guia_contatos WHERE guia_id = ? ORDER BY data_hora, id").bind(id).all(),
    db.prepare("SELECT id, data_hora, usuario_nome, status_anterior, status_novo, acao, detalhe FROM guia_historico WHERE guia_id = ? ORDER BY data_hora, id").bind(id).all()
  ]);
  const ativoNoGrupo = !!gp && guia.status === ST.GRUPO;
  return c.json({
    guia: { ...guia, consulta_passou: guia.status === ST.AGENDADO && consultaPassou(guia) },
    contatos: ct.results.map((x) => ({ ...x, vigente: !guia.agendamento_registrado_em || x.data_hora >= guia.agendamento_registrado_em })),
    historico: hs.results,
    regra: regraContato(contatosVigentes(guia, ct.results)),
    meios: MEIOS,
    resultados: RESULTADOS,
    motivos_falta: MOTIVOS_FALTA,
    motivos_grupo: MOTIVOS_GRUPO,
    motivos_cancelamento: MOTIVOS_CANCELAMENTO,
    grupo: gp ? { id: gp.id, nome: gp.nome, profissional_nome: gp.profissional_nome, horarios: hg, local: gp.local, data_inicio: gp.data_inicio, data_fim: gp.data_fim, frequencia: freq, ativo: ativoNoGrupo } : null,
    pode_gerir_grupo: ativoNoGrupo && podeGerirGrupo(u, gp),
    pode_remover_grupo: ativoNoGrupo && podeAlocar(u, gp, guia),
    pode_cancelar: !FINALIZADOS.includes(guia.status),
    pode_reabrir: u.role === "Super Administrador" && FINALIZADOS.includes(guia.status)
  });
});
app.post("/api/guias/:id/agendamento", async (c) => {
  const r = await guiaEditavel(c);
  if (r.resp) return r.resp;
  const { u, db, id, guia } = r;
  const b = await corpo(c);
  if (guia.modalidade !== "Atendimento Individual") return c.json({ erro: "Somente guias eleg\xEDveis a atendimento individual t\xEAm consulta individual." }, 409);
  if (![ST.AGUARDANDO, ST.AGENDADO].includes(guia.status)) return c.json({ erro: "Esta guia n\xE3o est\xE1 em fase de agendamento." }, 409);
  const data = txt(b.data), hora = txt(b.hora);
  if (!dataValida(data) || !horaValida(hora)) return c.json({ erro: "Informe o dia e o hor\xE1rio da consulta." }, 400);
  if (data < guia.data_emissao) return c.json({ erro: "A consulta n\xE3o pode ser anterior \xE0 data de emiss\xE3o da guia." }, 400);
  const remarcou = guia.status === ST.AGENDADO;
  const agora = new Date().toISOString();
  const nFalta = Number(guia.n_faltas || 0);
  await db.batch([
    db.prepare("UPDATE guias SET status = ?, data_consulta = ?, hora_consulta = ?, agendamento_registrado_em = ?, comunicacao_realizada = NULL WHERE id = ?").bind(ST.AGENDADO, data, hora, agora, id),
    hist(
      db,
      id,
      u,
      guia.status,
      ST.AGENDADO,
      remarcou ? "Consulta remarcada" : nFalta ? "Novo agendamento ap\xF3s falta" : "Agendamento registrado",
      remarcou ? `${brData(guia.data_consulta)} ${guia.hora_consulta} → ${brData(data)} ${hora}` : `${nFalta ? "Consulta" : "Primeira consulta"}: ${brData(data)} \xE0s ${hora}`
    )
  ]);
  return c.json({ sucesso: true });
});
app.post("/api/guias/:id/contatos", async (c) => {
  const r = await guiaEditavel(c);
  if (r.resp) return r.resp;
  const { u, db, id, guia } = r;
  const b = await corpo(c);
  if (!EM_COMUNICACAO.includes(guia.status)) return c.json({ erro: "S\xF3 \xE9 poss\xEDvel registrar contato depois do agendamento da consulta ou da aloca\xE7\xE3o em grupo." }, 409);
  const meio = txt(b.meio), resultado = txt(b.resultado), obs = txt(b.observacao);
  if (!MEIOS.includes(meio)) return c.json({ erro: "Escolha o meio de contato." }, 400);
  if (!RESULTADOS.includes(resultado)) return c.json({ erro: "Informe se o contato foi realizado." }, 400);
  const { results } = await db.prepare("SELECT data_hora, resultado FROM guia_contatos WHERE guia_id = ?").bind(id).all();
  if (regraContato(contatosVigentes(guia, results)).comunicado) return c.json({ erro: "O paciente j\xE1 foi comunicado." }, 409);
  await db.batch([
    db.prepare("INSERT INTO guia_contatos (guia_id, data_hora, meio, resultado, observacao, usuario_id, usuario_nome) VALUES (?,?,?,?,?,?,?)").bind(id, new Date().toISOString(), meio, resultado, obs, u.id, u.nome),
    db.prepare("UPDATE guias SET comunicacao_realizada = ? WHERE id = ?").bind(resultado === "Contato realizado" ? "Sim" : "N\xE3o", id)
  ]);
  return c.json({ sucesso: true });
});
app.post("/api/guias/:id/arquivar", async (c) => {
  const r = await guiaEditavel(c);
  if (r.resp) return r.resp;
  const { u, db, id, guia } = r;
  if (!EM_COMUNICACAO.includes(guia.status)) return c.json({ erro: "Esta guia n\xE3o est\xE1 em fase de comunica\xE7\xE3o." }, 409);
  const { results } = await db.prepare("SELECT data_hora, resultado FROM guia_contatos WHERE guia_id = ?").bind(id).all();
  const rg = regraContato(contatosVigentes(guia, results));
  if (rg.comunicado) return c.json({ erro: "O paciente j\xE1 foi comunicado; n\xE3o \xE9 caso de arquivamento por falta de contato." }, 409);
  if (!rg.ok) return c.json({ erro: `Ainda n\xE3o \xE9 poss\xEDvel arquivar. A regra exige ${MIN_TENTATIVAS} tentativas em momentos diferentes (m\xEDnimo de ${INTERVALO_MIN} min entre elas) e em ${MIN_DIAS} dias diferentes. Hoje: ${rg.tentativas} tentativa(s) v\xE1lida(s) em ${rg.dias} dia(s).` }, 409);
  const gp = guia.status === ST.GRUPO ? await db.prepare("SELECT gr.nome FROM grupo_guias gg JOIN grupos gr ON gr.id = gg.grupo_id WHERE gg.guia_id = ? ORDER BY gg.data_inclusao DESC LIMIT 1").bind(id).first() : null;
  await db.batch([
    db.prepare("UPDATE guias SET status = ?, desfecho = ?, data_encerramento = ?, encerrado_por = ? WHERE id = ?").bind(ST.ARQUIVADA, "Falta de contato", new Date().toISOString(), u.nome, id),
    hist(db, id, u, guia.status, ST.ARQUIVADA, "Arquivada por falta de contato", `${rg.tentativas} tentativas em ${rg.dias} dias${gp ? " \xB7 Vaga liberada no grupo " + gp.nome : ""}`)
  ]);
  return c.json({ sucesso: true });
});
app.post("/api/guias/:id/desfecho", async (c) => {
  const r = await guiaEditavel(c);
  if (r.resp) return r.resp;
  const { u, db, id, guia } = r;
  const b = await corpo(c);
  if (guia.status !== ST.AGENDADO) return c.json({ erro: "Esta guia n\xE3o tem consulta aguardando desfecho." }, 409);
  if (!consultaPassou(guia)) return c.json({ erro: `A consulta ainda n\xE3o ocorreu (${brData(guia.data_consulta)} \xE0s ${guia.hora_consulta}).` }, 409);
  const res = txt(b.resultado);
  if (!["Compareceu", "Faltou"].includes(res)) return c.json({ erro: "Informe se o paciente compareceu ou faltou." }, 400);
  const agora = new Date().toISOString();
  if (res === "Compareceu") {
    await db.batch([
      db.prepare("UPDATE guias SET status = ?, desfecho = ?, motivo_falta = NULL, motivo_falta_obs = NULL, data_encerramento = ?, encerrado_por = ? WHERE id = ?").bind(ST.ENCERRADA, res, agora, u.nome, id),
      hist(db, id, u, guia.status, ST.ENCERRADA, "Paciente compareceu", `Consulta de ${brData(guia.data_consulta)} \xE0s ${guia.hora_consulta}`)
    ]);
    return c.json({ sucesso: true });
  }
  const motivo = txt(b.motivo_falta) ?? "N\xE3o informado", obs = txt(b.motivo_falta_obs);
  if (!MOTIVOS_FALTA.includes(motivo)) return c.json({ erro: "Motivo da falta inv\xE1lido." }, 400);
  if (motivo === "Outro" && !obs) return c.json({ erro: "Descreva o motivo da falta." }, 400);
  const apos = txt(b.apos_falta) ?? "encerrar";
  if (!["encerrar", "reagendar"].includes(apos)) return c.json({ erro: "Informe o que fazer ap\xF3s a falta: encerrar a guia ou devolver para novo agendamento." }, 400);
  const det = [`Consulta de ${brData(guia.data_consulta)} \xE0s ${guia.hora_consulta}`, motivo, obs].filter(Boolean).join(" — ");
  if (apos === "reagendar") {
    await db.batch([
      db.prepare(`UPDATE guias SET status = ?, n_faltas = COALESCE(n_faltas, 0) + 1, motivo_falta = ?, motivo_falta_obs = ?,
        data_consulta = NULL, hora_consulta = NULL, agendamento_registrado_em = NULL, comunicacao_realizada = NULL WHERE id = ?`).bind(ST.AGUARDANDO, motivo, obs, id),
      hist(db, id, u, guia.status, ST.AGUARDANDO, "Paciente faltou", det + " \xB7 Devolvida para novo agendamento")
    ]);
    return c.json({ sucesso: true });
  }
  await db.batch([
    db.prepare("UPDATE guias SET status = ?, desfecho = ?, n_faltas = COALESCE(n_faltas, 0) + 1, motivo_falta = ?, motivo_falta_obs = ?, data_encerramento = ?, encerrado_por = ? WHERE id = ?").bind(ST.ENCERRADA, res, motivo, obs, agora, u.nome, id),
    hist(db, id, u, guia.status, ST.ENCERRADA, "Paciente faltou", det + " \xB7 Guia encerrada")
  ]);
  return c.json({ sucesso: true });
});
app.post("/api/guias/:id/cancelar", async (c) => {
  const r = await guiaEditavel(c);
  if (r.resp) return r.resp;
  const { u, db, id, guia } = r;
  const b = await corpo(c);
  if (FINALIZADOS.includes(guia.status)) return c.json({ erro: "Esta guia j\xE1 est\xE1 finalizada." }, 409);
  const motivo = txt(b.motivo), obs = txt(b.observacao);
  if (!MOTIVOS_CANCELAMENTO.includes(motivo)) return c.json({ erro: "Informe o motivo do cancelamento." }, 400);
  if (motivo === "Outro" && !obs) return c.json({ erro: "Descreva o motivo do cancelamento." }, 400);
  await db.batch([
    db.prepare("UPDATE guias SET status = ?, desfecho = ?, data_encerramento = ?, encerrado_por = ? WHERE id = ?").bind(ST.CANCELADA, "Cancelada: " + motivo, new Date().toISOString(), u.nome, id),
    hist(db, id, u, guia.status, ST.CANCELADA, "Guia cancelada", [motivo, obs].filter(Boolean).join(" — "))
  ]);
  return c.json({ sucesso: true });
});
app.post("/api/guias/:id/reabrir", async (c) => {
  const u = c.get("user"), db = c.env.DB_REGULACAO, id = Number(c.req.param("id"));
  if (u.role !== "Super Administrador") return c.json({ erro: "Somente o Super Administrador pode reabrir uma guia." }, 403);
  const guia = Number.isInteger(id) ? await db.prepare("SELECT * FROM guias WHERE id = ?").bind(id).first() : null;
  if (!guia) return c.json({ erro: "Guia n\xE3o encontrada." }, 404);
  if (!FINALIZADOS.includes(guia.status)) return c.json({ erro: "Esta guia n\xE3o est\xE1 finalizada." }, 409);
  const novo = guia.data_consulta ? ST.AGENDADO : ST.AGUARDANDO;
  await db.batch([
    db.prepare("UPDATE guias SET status = ?, desfecho = NULL, motivo_falta = NULL, motivo_falta_obs = NULL, data_encerramento = NULL, encerrado_por = NULL WHERE id = ?").bind(novo, id),
    // guia coletiva reaberta volta a aguardar alocação (a frequência anterior fica registrada nos encontros)
    db.prepare("DELETE FROM grupo_guias WHERE guia_id = ?").bind(id),
    hist(db, id, u, guia.status, novo, "Guia reaberta", `Situa\xE7\xE3o anterior: ${guia.desfecho ?? guia.status}${guia.motivo_falta ? " (" + guia.motivo_falta + ")" : ""}`)
  ]);
  return c.json({ sucesso: true });
});
// ---------- Grupos ----------
var HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
var sobrepoe = (a, b) => a.dia_semana === b.dia_semana && a.hora_inicio < b.hora_fim && b.hora_inicio < a.hora_fim;
function validarHorarios(lista) {
  if (!Array.isArray(lista) || !lista.length) return { erro: "Informe ao menos um dia e hor\xE1rio para o grupo." };
  const hs = [];
  for (const h of lista) {
    const dia = Number(h.dia_semana), ini = String(h.hora_inicio ?? ""), fim = String(h.hora_fim ?? "");
    if (!Number.isInteger(dia) || dia < 0 || dia > 6) return { erro: "Dia da semana inv\xE1lido." };
    if (!HORA.test(ini) || !HORA.test(fim)) return { erro: "Informe hor\xE1rios v\xE1lidos." };
    if (ini >= fim) return { erro: "O hor\xE1rio de t\xE9rmino deve ser depois do hor\xE1rio de in\xEDcio." };
    hs.push({ dia_semana: dia, hora_inicio: ini, hora_fim: fim });
  }
  for (let i = 0; i < hs.length; i++)
    for (let j = i + 1; j < hs.length; j++)
      if (sobrepoe(hs[i], hs[j])) return { erro: `Os hor\xE1rios informados se sobrep\xF5em na ${DIAS[hs[i].dia_semana]}.` };
  return { hs };
}
// Dois grupos do mesmo profissional só conflitam se os períodos (início/fim) também se cruzam.
var periodosCruzam = (a, b) => (!a.fim || !b.ini || b.ini <= a.fim) && (!b.fim || !a.ini || a.ini <= b.fim);
async function conflitoProfissional(db, profId, hs, ignorarId, periodo) {
  const { results } = await db.prepare(`SELECT g.nome, g.data_inicio, g.data_fim, h.dia_semana, h.hora_inicio, h.hora_fim
    FROM grupo_horarios h JOIN grupos g ON g.id = h.grupo_id
    WHERE g.profissional_id = ? AND g.status = 'Ativo' AND g.id <> ?`).bind(profId, ignorarId ?? "").all();
  for (const n of hs)
    for (const r of results)
      if (sobrepoe(n, r) && periodosCruzam(periodo, { ini: r.data_inicio, fim: r.data_fim }))
        return `Conflito de hor\xE1rio com o grupo "${r.nome}" (${DIAS[r.dia_semana]}, ${r.hora_inicio} \xE0s ${r.hora_fim}). O mesmo profissional n\xE3o pode conduzir grupos com dias e hor\xE1rios que se sobrep\xF5em.`;
  return null;
}
var podeGerirGrupo = (u, g) => u.role === "Super Administrador" || u.role === "Profissional Executante" && g.profissional_id === u.id;
// Alocar ou retirar pacientes: o responsável, o Super Administrador e a gerência (a local, só para guias da sua unidade).
var podeAlocar = (u, g, guia) => podeGerirGrupo(u, g) || u.role === "Gerenciamento" || u.role === "Gerenciamento Local" && !!guia && guia.unidade_id === u.uni;
var membrosAtivos = async (db, gid) => (await db.prepare("SELECT COUNT(*) AS n FROM grupo_guias gg JOIN guias g ON g.id = gg.guia_id WHERE gg.grupo_id = ? AND g.status = ?").bind(gid, ST.GRUPO).first()).n;
var cicloEncerrado = (g) => !!g.data_fim && g.data_fim < hojeSP();
app.get("/api/grupos", async (c) => {
  const s = escopo(c.get("user")), db = c.env.DB_REGULACAO, ru = soUnidade(c.get("user"));
  const sub = `SELECT id FROM grupos WHERE ${s.sql}`;
  const [g, h, n, nt, us, en] = await Promise.all([
    db.prepare(`SELECT * FROM grupos WHERE ${s.sql} ORDER BY nome`).bind(...s.p).all(),
    db.prepare(`SELECT grupo_id, dia_semana, hora_inicio, hora_fim FROM grupo_horarios WHERE grupo_id IN (${sub}) ORDER BY ((dia_semana + 6) % 7), hora_inicio`).bind(...s.p).all(),
    db.prepare(`SELECT gg.grupo_id, COUNT(*) AS n FROM grupo_guias gg JOIN guias g ON g.id = gg.guia_id WHERE g.status = ? AND gg.grupo_id IN (${sub})${ru.sql} GROUP BY gg.grupo_id`).bind(ST.GRUPO, ...s.p, ...ru.p).all(),
    db.prepare(`SELECT gg.grupo_id, COUNT(*) AS n FROM grupo_guias gg JOIN guias g ON g.id = gg.guia_id WHERE g.status = ? AND gg.grupo_id IN (${sub}) GROUP BY gg.grupo_id`).bind(ST.GRUPO, ...s.p).all(),
    db.prepare(`SELECT id, nome_completo FROM usuarios WHERE id IN (SELECT profissional_id FROM grupos WHERE ${s.sql})`).bind(...s.p).all(),
    db.prepare(`SELECT grupo_id, COUNT(*) AS n, MAX(data) AS ultimo FROM grupo_encontros WHERE grupo_id IN (${sub}) GROUP BY grupo_id`).bind(...s.p).all()
  ]);
  return c.json(g.results.map((x) => {
    const ocupadas = nt.results.find((r) => r.grupo_id === x.id)?.n ?? 0;
    const e = en.results.find((r) => r.grupo_id === x.id);
    return {
      ...x,
      profissional_nome: us.results.find((u) => u.id === x.profissional_id)?.nome_completo ?? null,
      horarios: h.results.filter((r) => r.grupo_id === x.id).map(({ dia_semana, hora_inicio, hora_fim }) => ({ dia_semana, hora_inicio, hora_fim })),
      total_guias: n.results.find((r) => r.grupo_id === x.id)?.n ?? 0,
      ocupadas,
      vagas_livres: x.vagas ? Math.max(0, x.vagas - ocupadas) : null,
      encontros_realizados: e?.n ?? 0,
      ultimo_encontro: e?.ultimo ?? null,
      ciclo_encerrado: cicloEncerrado(x)
    };
  }));
});
async function salvarGrupo(c, id) {
  const u = c.get("user"), db = c.env.DB_REGULACAO, b = await corpo(c);
  const nome = txt(b.nome);
  if (!nome) return c.json({ erro: "Informe o nome do grupo." }, 400);
  const status = b.status === "Inativo" ? "Inativo" : "Ativo";
  const v = validarHorarios(b.horarios);
  if (v.erro) return c.json({ erro: v.erro }, 400);
  const vagas = inteiroPos(b.vagas), previstos = inteiroPos(b.encontros_previstos);
  const ini = txt(b.data_inicio), fim = txt(b.data_fim), local = txt(b.local);
  if (!vagas) return c.json({ erro: "Informe o n\xFAmero de vagas do grupo (n\xFAmero inteiro maior que zero)." }, 400);
  if (vagas > 200) return c.json({ erro: "N\xFAmero de vagas acima do permitido (m\xE1ximo 200)." }, 400);
  if (Number.isNaN(previstos)) return c.json({ erro: "N\xFAmero de encontros previstos inv\xE1lido." }, 400);
  if (!dataValida(ini)) return c.json({ erro: "Informe a data de in\xEDcio do ciclo." }, 400);
  if (fim && !dataValida(fim)) return c.json({ erro: "Data de t\xE9rmino do ciclo inv\xE1lida." }, 400);
  if (fim && fim < ini) return c.json({ erro: "O t\xE9rmino do ciclo deve ser depois do in\xEDcio." }, 400);
  if (!local) return c.json({ erro: "Informe o local dos encontros." }, 400);
  let atual = null;
  if (id) {
    atual = await db.prepare("SELECT * FROM grupos WHERE id = ?").bind(id).first();
    if (!atual) return c.json({ erro: "Grupo n\xE3o encontrado." }, 404);
  }
  let prof;
  if (u.role === "Profissional Executante") {
    if (!u.eq || !u.esp) return c.json({ erro: "Seu acesso ainda n\xE3o foi configurado." }, 403);
    if (atual && atual.profissional_id !== u.id) return c.json({ erro: "Somente o profissional respons\xE1vel pode alterar este grupo." }, 403);
    prof = { id: u.id, equipe_id: u.eq, especialidade: u.esp };
  } else if (u.role === "Super Administrador") {
    const r = await db.prepare("SELECT id, equipe_id, especialidade FROM usuarios WHERE id = ? AND nivel_acesso = 'Profissional Executante' AND ativo = 1").bind(txt(b.profissional_id) ?? atual?.profissional_id ?? "").first();
    if (!r || !r.equipe_id || !r.especialidade) return c.json({ erro: "Escolha um profissional respons\xE1vel com equipe e especialidade definidas." }, 400);
    prof = r;
  } else return c.json({ erro: "Voc\xEA n\xE3o tem permiss\xE3o para alterar grupos." }, 403);
  if (atual) {
    const n = await membrosAtivos(db, atual.id);
    if (n > 0 && status === "Inativo") return c.json({ erro: `Este grupo tem ${n} participante(s). Remova-os ou encerre a participa\xE7\xE3o antes de inativ\xE1-lo.` }, 409);
    if (n > 0 && (prof.equipe_id !== atual.equipe_id || prof.especialidade !== atual.especialidade))
      return c.json({ erro: "Este grupo tem participantes; n\xE3o \xE9 poss\xEDvel trocar o respons\xE1vel por algu\xE9m de outra equipe ou especialidade." }, 409);
    if (n > vagas) return c.json({ erro: `O grupo j\xE1 tem ${n} participantes; o n\xFAmero de vagas n\xE3o pode ser menor que isso.` }, 409);
    const prim = await db.prepare("SELECT MIN(data) AS d FROM grupo_encontros WHERE grupo_id = ?").bind(atual.id).first();
    if (prim?.d && prim.d < ini) return c.json({ erro: `J\xE1 h\xE1 encontro registrado em ${brData(prim.d)}; o in\xEDcio do ciclo n\xE3o pode ser posterior a essa data.` }, 409);
  }
  if (status === "Ativo") {
    const conf = await conflitoProfissional(db, prof.id, v.hs, id, { ini, fim });
    if (conf) return c.json({ erro: conf }, 409);
  }
  const gid = id || novoId("gr");
  await db.batch([
    id ? db.prepare("UPDATE grupos SET nome=?, especialidade=?, equipe_id=?, profissional_id=?, status=?, vagas=?, data_inicio=?, data_fim=?, encontros_previstos=?, local=? WHERE id=?").bind(nome, prof.especialidade, prof.equipe_id, prof.id, status, vagas, ini, fim, previstos, local, gid) : db.prepare("INSERT INTO grupos (id, nome, especialidade, equipe_id, profissional_id, status, vagas, data_inicio, data_fim, encontros_previstos, local) VALUES (?,?,?,?,?,?,?,?,?,?,?)").bind(gid, nome, prof.especialidade, prof.equipe_id, prof.id, status, vagas, ini, fim, previstos, local),
    db.prepare("DELETE FROM grupo_horarios WHERE grupo_id = ?").bind(gid),
    ...v.hs.map((h) => db.prepare("INSERT INTO grupo_horarios (grupo_id, dia_semana, hora_inicio, hora_fim) VALUES (?,?,?,?)").bind(gid, h.dia_semana, h.hora_inicio, h.hora_fim))
  ]);
  return c.json({ sucesso: true, id: gid });
}
app.post("/api/grupos", (c) => salvarGrupo(c));
app.put("/api/grupos/:id", (c) => salvarGrupo(c, c.req.param("id")));
app.delete("/api/grupos/:id", async (c) => {
  const u = c.get("user"), db = c.env.DB_REGULACAO, id = c.req.param("id");
  const g = await db.prepare("SELECT profissional_id FROM grupos WHERE id = ?").bind(id).first();
  if (!g) return c.json({ erro: "Grupo n\xE3o encontrado." }, 404);
  if (!podeGerirGrupo(u, g)) return c.json({ erro: "Voc\xEA n\xE3o tem permiss\xE3o para excluir este grupo." }, 403);
  if (await db.prepare("SELECT 1 FROM grupo_guias WHERE grupo_id = ?").bind(id).first())
    return c.json({ erro: "Este grupo tem guias alocadas. Marque-o como Inativo em vez de excluir." }, 409);
  if (await db.prepare("SELECT 1 FROM grupo_encontros WHERE grupo_id = ?").bind(id).first())
    return c.json({ erro: "Este grupo tem encontros registrados. Marque-o como Inativo em vez de excluir." }, 409);
  await db.prepare("DELETE FROM grupos WHERE id = ?").bind(id).run();
  return c.json({ sucesso: true });
});
async function grupoVisivel(c) {
  const u = c.get("user"), s = escopo(u);
  return c.env.DB_REGULACAO.prepare(`SELECT * FROM grupos WHERE id = ? AND ${s.sql}`).bind(c.req.param("id"), ...s.p).first();
}
async function participantes(db, g, u) {
  const ru = u ? soUnidade(u) : { sql: "", p: [] };
  const { results } = await db.prepare(`SELECT g.id, g.nome_paciente, g.cpf_paciente, g.prioridade, g.unidade_id, g.comunicacao_realizada, gg.data_inclusao
    FROM grupo_guias gg JOIN guias g ON g.id = gg.guia_id WHERE gg.grupo_id = ? AND g.status = ?${ru.sql} ORDER BY g.nome_paciente`).bind(g.id, ST.GRUPO, ...ru.p).all();
  return results;
}
app.get("/api/grupos/:id/guias", async (c) => {
  const u = c.get("user"), db = c.env.DB_REGULACAO, g = await grupoVisivel(c);
  if (!g) return c.json({ erro: "Grupo n\xE3o encontrado." }, 404);
  const lista = await participantes(db, g, u);
  const { results: pres } = await db.prepare(`SELECT p.guia_id, p.presente, e.data, e.hora_inicio FROM grupo_presencas p JOIN grupo_encontros e ON e.id = p.encontro_id
    WHERE e.grupo_id = ? ORDER BY e.data, e.hora_inicio`).bind(g.id).all();
  return c.json({
    grupo: { id: g.id, nome: g.nome, status: g.status, vagas: g.vagas, ocupadas: await membrosAtivos(db, g.id) },
    guias: lista.map((x) => ({ ...x, frequencia: resumoFrequencia(pres.filter((p) => p.guia_id === x.id)), pode_remover: podeAlocar(u, g, x) })),
    pode_gerir: podeGerirGrupo(u, g),
    motivos_grupo: MOTIVOS_GRUPO
  });
});
app.post("/api/grupos/:id/guias", async (c) => {
  const u = c.get("user"), db = c.env.DB_REGULACAO, b = await corpo(c), g = await grupoVisivel(c);
  if (!g) return c.json({ erro: "Grupo n\xE3o encontrado." }, 404);
  const gid = Number(b.guia_id);
  const guia = Number.isInteger(gid) ? await db.prepare("SELECT * FROM guias WHERE id = ? AND equipe_id = ?").bind(gid, g.equipe_id).first() : null;
  if (!guia) return c.json({ erro: "Guia n\xE3o encontrada nesta equipe." }, 404);
  if (!podeAlocar(u, g, guia)) return c.json({ erro: "Voc\xEA n\xE3o tem permiss\xE3o para alocar esta guia neste grupo." }, 403);
  if (g.status !== "Ativo") return c.json({ erro: "Este grupo est\xE1 inativo." }, 409);
  if (cicloEncerrado(g)) return c.json({ erro: `O ciclo deste grupo terminou em ${brData(g.data_fim)}.` }, 409);
  if (guia.modalidade !== "Atividade Coletiva") return c.json({ erro: "Somente guias eleg\xEDveis a atividade coletiva podem ser alocadas em grupo." }, 409);
  if (guia.especialidade !== g.especialidade) return c.json({ erro: `A guia \xE9 de ${guia.especialidade}; este grupo \xE9 de ${g.especialidade}.` }, 409);
  if (guia.status !== ST.AGUARDANDO) return c.json({ erro: "Esta guia n\xE3o est\xE1 aguardando aloca\xE7\xE3o." }, 409);
  if (g.vagas) {
    const n = await membrosAtivos(db, g.id);
    if (n >= g.vagas) return c.json({ erro: `O grupo est\xE1 com todas as ${g.vagas} vagas ocupadas.` }, 409);
  }
  const agora = new Date().toISOString();
  await db.batch([
    db.prepare("DELETE FROM grupo_guias WHERE guia_id = ?").bind(gid),
    db.prepare("INSERT INTO grupo_guias (grupo_id, guia_id, data_inclusao) VALUES (?,?,?)").bind(g.id, gid, agora),
    db.prepare("UPDATE guias SET status = ?, agendamento_registrado_em = ?, comunicacao_realizada = NULL WHERE id = ?").bind(ST.GRUPO, agora, gid),
    hist(db, gid, u, guia.status, ST.GRUPO, "Alocada em grupo", `${g.nome}${g.local ? " \xB7 " + g.local : ""} \xB7 Comunicar o paciente`)
  ]);
  return c.json({ sucesso: true });
});
app.delete("/api/grupos/:id/guias/:guiaId", async (c) => {
  const u = c.get("user"), db = c.env.DB_REGULACAO, g = await grupoVisivel(c), gid = Number(c.req.param("guiaId"));
  if (!g) return c.json({ erro: "Grupo n\xE3o encontrado." }, 404);
  const guia = Number.isInteger(gid) ? await db.prepare("SELECT g.* FROM guias g JOIN grupo_guias gg ON gg.guia_id = g.id WHERE gg.grupo_id = ? AND g.id = ?").bind(g.id, gid).first() : null;
  if (!guia || guia.status !== ST.GRUPO) return c.json({ erro: "Esta guia n\xE3o \xE9 participante ativa deste grupo." }, 404);
  if (!podeAlocar(u, g, guia)) return c.json({ erro: "Voc\xEA n\xE3o tem permiss\xE3o para remover participantes deste grupo." }, 403);
  await db.batch([
    db.prepare("DELETE FROM grupo_guias WHERE grupo_id = ? AND guia_id = ?").bind(g.id, gid),
    db.prepare("UPDATE guias SET status = ?, agendamento_registrado_em = NULL, comunicacao_realizada = NULL WHERE id = ?").bind(ST.AGUARDANDO, gid),
    hist(db, gid, u, ST.GRUPO, ST.AGUARDANDO, "Removida do grupo", g.nome)
  ]);
  return c.json({ sucesso: true });
});
app.post("/api/guias/:id/encerrar-grupo", async (c) => {
  const r = await guiaEditavel(c);
  if (r.resp) return r.resp;
  const { u, db, id, guia } = r, b = await corpo(c);
  if (guia.status !== ST.GRUPO) return c.json({ erro: "Esta guia n\xE3o est\xE1 em um grupo." }, 409);
  const g = await db.prepare("SELECT gr.* FROM grupo_guias gg JOIN grupos gr ON gr.id = gg.grupo_id WHERE gg.guia_id = ? ORDER BY gg.data_inclusao DESC LIMIT 1").bind(id).first();
  if (!g || !podeGerirGrupo(u, g)) return c.json({ erro: "Somente o profissional respons\xE1vel pelo grupo pode encerrar a participa\xE7\xE3o." }, 403);
  const motivo = txt(b.motivo), obs = txt(b.observacao);
  if (!MOTIVOS_GRUPO.includes(motivo)) return c.json({ erro: "Informe o motivo do encerramento." }, 400);
  if (motivo === "Outro" && !obs) return c.json({ erro: "Descreva o motivo do encerramento." }, 400);
  const f = await frequenciaGuia(db, g.id, id);
  if (motivo === "Faltas excessivas" && !f.faltas) return c.json({ erro: "N\xE3o h\xE1 falta registrada nos encontros deste grupo para este paciente." }, 409);
  const freq = f.encontros ? `Frequ\xEAncia: ${f.presencas}/${f.encontros} encontros (${f.percentual}%)` : "Sem encontros registrados";
  await db.batch([
    db.prepare("UPDATE guias SET status = ?, desfecho = ?, data_encerramento = ?, encerrado_por = ? WHERE id = ?").bind(ST.ENCERRADA, motivo, new Date().toISOString(), u.nome, id),
    hist(db, id, u, ST.GRUPO, ST.ENCERRADA, "Participa\xE7\xE3o em grupo encerrada", `${g.nome}: ${motivo}${obs ? " — " + obs : ""} \xB7 ${freq}`)
  ]);
  return c.json({ sucesso: true });
});
// ---------- Encontros e frequência ----------
app.get("/api/grupos/:id/encontros", async (c) => {
  const u = c.get("user"), db = c.env.DB_REGULACAO, g = await grupoVisivel(c);
  if (!g) return c.json({ erro: "Grupo n\xE3o encontrado." }, 404);
  const [en, pr] = await Promise.all([
    db.prepare("SELECT * FROM grupo_encontros WHERE grupo_id = ? ORDER BY data DESC, hora_inicio DESC").bind(g.id).all(),
    db.prepare(`SELECT p.encontro_id, p.guia_id, p.presente, p.justificativa, gu.nome_paciente FROM grupo_presencas p
      JOIN grupo_encontros e ON e.id = p.encontro_id JOIN guias gu ON gu.id = p.guia_id WHERE e.grupo_id = ? ORDER BY gu.nome_paciente`).bind(g.id).all()
  ]);
  const hs = (await db.prepare("SELECT dia_semana, hora_inicio, hora_fim FROM grupo_horarios WHERE grupo_id = ? ORDER BY ((dia_semana + 6) % 7), hora_inicio").bind(g.id).all()).results;
  return c.json({
    grupo: { id: g.id, nome: g.nome, status: g.status, data_inicio: g.data_inicio, data_fim: g.data_fim, encontros_previstos: g.encontros_previstos, local: g.local, horarios: hs },
    encontros: en.results.map((e) => {
      const ps = pr.results.filter((p) => p.encontro_id === e.id);
      return { ...e, presentes: ps.filter((p) => p.presente).length, ausentes: ps.filter((p) => !p.presente).length, presencas: ps.map(({ guia_id, presente, justificativa, nome_paciente }) => ({ guia_id, presente: !!presente, justificativa, nome_paciente })) };
    }),
    participantes: (await participantes(db, g)).map(({ id, nome_paciente, data_inclusao }) => ({ id, nome_paciente, data_inclusao })),
    pode_gerir: podeGerirGrupo(u, g)
  });
});
async function salvarEncontro(c, eid) {
  const u = c.get("user"), db = c.env.DB_REGULACAO, b = await corpo(c), g = await grupoVisivel(c);
  if (!g) return c.json({ erro: "Grupo n\xE3o encontrado." }, 404);
  if (!podeGerirGrupo(u, g)) return c.json({ erro: "Somente o profissional respons\xE1vel pelo grupo registra os encontros." }, 403);
  let atual = null;
  if (eid) {
    atual = await db.prepare("SELECT * FROM grupo_encontros WHERE id = ? AND grupo_id = ?").bind(Number(eid), g.id).first();
    if (!atual) return c.json({ erro: "Encontro n\xE3o encontrado." }, 404);
  }
  const data = txt(b.data), hora = txt(b.hora_inicio), tema = txt(b.tema), obs = txt(b.observacao);
  if (!dataValida(data) || !horaValida(hora)) return c.json({ erro: "Informe a data e o hor\xE1rio do encontro." }, 400);
  if (data > hojeSP()) return c.json({ erro: "Registre o encontro a partir do dia em que ele acontece." }, 400);
  if (g.data_inicio && data < g.data_inicio) return c.json({ erro: `O ciclo do grupo come\xE7a em ${brData(g.data_inicio)}.` }, 400);
  if (g.data_fim && data > g.data_fim) return c.json({ erro: `O ciclo do grupo terminou em ${brData(g.data_fim)}.` }, 400);
  if (!Array.isArray(b.presencas)) return c.json({ erro: "Informe a presen\xE7a dos participantes." }, 400);
  // Participantes esperados: os ativos incluídos até o dia do encontro; na edição, também os já registrados.
  const ativos = (await participantes(db, g)).filter((p) => String(p.data_inclusao).slice(0, 10) <= data);
  const esperados = new Map(ativos.map((p) => [p.id, p.nome_paciente]));
  if (atual) {
    const { results } = await db.prepare("SELECT p.guia_id, gu.nome_paciente FROM grupo_presencas p JOIN guias gu ON gu.id = p.guia_id WHERE p.encontro_id = ?").bind(atual.id).all();
    for (const r of results) esperados.set(r.guia_id, r.nome_paciente);
  }
  const vistos = new Map();
  for (const p of b.presencas) {
    const gid = Number(p?.guia_id);
    if (!esperados.has(gid)) return c.json({ erro: "H\xE1 paciente na lista que n\xE3o participa deste grupo nessa data." }, 400);
    if (typeof p.presente !== "boolean") return c.json({ erro: "Marque presente ou ausente para cada participante." }, 400);
    vistos.set(gid, { presente: p.presente, justificativa: p.presente ? null : txt(p.justificativa) });
  }
  const faltando = [...esperados.keys()].filter((k) => !vistos.has(k));
  if (faltando.length) return c.json({ erro: `Informe a presen\xE7a de todos os participantes. Faltam: ${faltando.map((k) => esperados.get(k)).join(", ")}.` }, 400);
  if (!vistos.size) return c.json({ erro: "O grupo n\xE3o tinha participantes nessa data." }, 400);
  const dup = await db.prepare("SELECT id FROM grupo_encontros WHERE grupo_id = ? AND data = ? AND hora_inicio = ? AND id <> ?").bind(g.id, data, hora, atual?.id ?? -1).first();
  if (dup) return c.json({ erro: "J\xE1 existe encontro registrado nesse dia e hor\xE1rio." }, 409);
  const agora = new Date().toISOString();
  let encId = atual?.id;
  if (!atual) {
    const info = await db.prepare("INSERT INTO grupo_encontros (grupo_id, data, hora_inicio, tema, observacao, registrado_por_id, registrado_por, registrado_em) VALUES (?,?,?,?,?,?,?,?)").bind(g.id, data, hora, tema, obs, u.id, u.nome, agora).run();
    encId = info.meta.last_row_id;
  }
  await db.batch([
    ...atual ? [db.prepare("UPDATE grupo_encontros SET data = ?, hora_inicio = ?, tema = ?, observacao = ?, registrado_por_id = ?, registrado_por = ?, registrado_em = ? WHERE id = ?").bind(data, hora, tema, obs, u.id, u.nome, agora, atual.id), db.prepare("DELETE FROM grupo_presencas WHERE encontro_id = ?").bind(atual.id)] : [],
    ...[...vistos].map(([gid, v]) => db.prepare("INSERT INTO grupo_presencas (encontro_id, guia_id, presente, justificativa) VALUES (?,?,?,?)").bind(encId, gid, v.presente ? 1 : 0, v.justificativa))
  ]);
  return c.json({ sucesso: true, id: encId });
}
app.post("/api/grupos/:id/encontros", (c) => salvarEncontro(c));
app.put("/api/grupos/:id/encontros/:eid", (c) => salvarEncontro(c, c.req.param("eid")));
app.delete("/api/grupos/:id/encontros/:eid", async (c) => {
  const u = c.get("user"), db = c.env.DB_REGULACAO, g = await grupoVisivel(c);
  if (!g) return c.json({ erro: "Grupo n\xE3o encontrado." }, 404);
  if (!podeGerirGrupo(u, g)) return c.json({ erro: "Somente o profissional respons\xE1vel pelo grupo pode excluir encontros." }, 403);
  const r = await db.prepare("DELETE FROM grupo_encontros WHERE id = ? AND grupo_id = ?").bind(Number(c.req.param("eid")), g.id).run();
  if (!r.meta?.changes) return c.json({ erro: "Encontro n\xE3o encontrado." }, 404);
  return c.json({ sucesso: true });
});
// ---------- Relatório ----------
var mediana = (l) => {
  if (!l.length) return null;
  const s = [...l].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};
var contar = (l, f) => {
  const m = {};
  for (const x of l) {
    const k = f(x) || "N\xE3o informado";
    m[k] = (m[k] || 0) + 1;
  }
  return Object.entries(m).sort((a, b) => b[1] - a[1]);
};
app.get("/api/relatorio", async (c) => {
  const u = c.get("user"), db = c.env.DB_REGULACAO;
  const de = txt(c.req.query("de")), ate = txt(c.req.query("ate")), eq = txt(c.req.query("equipe_id")), un = txt(c.req.query("unidade_id")), esp = txt(c.req.query("especialidade"));
  if (de && !dataValida(de) || ate && !dataValida(ate)) return c.json({ erro: "Per\xEDodo inv\xE1lido." }, 400);
  const s = escopoGuias(u, "g");
  const cond = [s.sql], p = [...s.p];
  if (de) cond.push("g.data_emissao >= ?"), p.push(de);
  if (ate) cond.push("g.data_emissao <= ?"), p.push(ate);
  if (eq) cond.push("g.equipe_id = ?"), p.push(eq);
  if (un) cond.push("g.unidade_id = ?"), p.push(un);
  if (esp) cond.push("g.especialidade = ?"), p.push(esp);
  const where = cond.join(" AND ");
  const [gs, hs] = await Promise.all([
    db.prepare(`SELECT g.id, g.status, g.modalidade, g.especialidade, g.data_emissao, g.desfecho, g.comunicacao_realizada, g.n_faltas,
      (SELECT nome FROM equipes WHERE id = g.equipe_id) AS equipe_nome, (SELECT nome FROM unidades WHERE id = g.unidade_id) AS unidade_nome
      FROM guias g WHERE ${where}`).bind(...p).all(),
    db.prepare(`SELECT h.guia_id, h.data_hora, h.acao, h.detalhe FROM guia_historico h JOIN guias g ON g.id = h.guia_id WHERE ${where} ORDER BY h.data_hora`).bind(...p).all()
  ]);
  const guias = gs.results, hist2 = hs.results, hoje = hojeSP();
  const aguard = guias.filter((g) => g.status === ST.AGUARDANDO);
  const espera = aguard.map((g) => diasEntre(g.data_emissao, hoje));
  const primeiro = {};
  for (const h of hist2) if (["Agendamento registrado", "Alocada em grupo"].includes(h.acao) && !primeiro[h.guia_id]) primeiro[h.guia_id] = h.data_hora;
  const ateAcesso = guias.filter((g) => primeiro[g.id]).map((g) => Math.max(0, diasEntre(g.data_emissao, agoraSP(new Date(primeiro[g.id])))));
  const compareceu = hist2.filter((h) => h.acao === "Paciente compareceu").length, faltou = hist2.filter((h) => h.acao === "Paciente faltou").length;
  const emCom = guias.filter((g) => EM_COMUNICACAO.includes(g.status));
  // Grupos no escopo (e nos filtros de equipe/especialidade)
  const sg = escopo(u), cg = [sg.sql], pg = [...sg.p];
  if (eq) cg.push("equipe_id = ?"), pg.push(eq);
  if (esp) cg.push("especialidade = ?"), pg.push(esp);
  const grupos = (await db.prepare(`SELECT id, nome, especialidade, status, vagas, data_inicio, data_fim, encontros_previstos,
      (SELECT nome_completo FROM usuarios WHERE id = grupos.profissional_id) AS profissional_nome FROM grupos WHERE ${cg.join(" AND ")} ORDER BY nome`).bind(...pg).all()).results;
  const ids = grupos.map((g) => g.id), ph = ids.map(() => "?").join(",");
  const [oc, enc] = ids.length ? await Promise.all([
    db.prepare(`SELECT gg.grupo_id, COUNT(*) AS n FROM grupo_guias gg JOIN guias g ON g.id = gg.guia_id WHERE g.status = ? AND gg.grupo_id IN (${ph}) GROUP BY gg.grupo_id`).bind(ST.GRUPO, ...ids).all(),
    db.prepare(`SELECT e.grupo_id, e.id, SUM(p.presente) AS pres, COUNT(p.guia_id) AS tot FROM grupo_encontros e LEFT JOIN grupo_presencas p ON p.encontro_id = e.id
      WHERE e.grupo_id IN (${ph})${de ? " AND e.data >= ?" : ""}${ate ? " AND e.data <= ?" : ""} GROUP BY e.id`).bind(...ids, ...de ? [de] : [], ...ate ? [ate] : []).all()
  ]) : [{ results: [] }, { results: [] }];
  const linhasGrupos = grupos.map((g) => {
    const es = enc.results.filter((e) => e.grupo_id === g.id), pres = es.reduce((a, e) => a + (e.pres || 0), 0), tot = es.reduce((a, e) => a + (e.tot || 0), 0);
    const ocup = oc.results.find((r) => r.grupo_id === g.id)?.n ?? 0;
    return { ...g, participantes: ocup, ocupacao: g.vagas ? Math.round(ocup / g.vagas * 100) : null, encontros: es.length, frequencia: tot ? Math.round(pres / tot * 100) : null };
  });
  const totPres = enc.results.reduce((a, e) => a + (e.pres || 0), 0), totReg = enc.results.reduce((a, e) => a + (e.tot || 0), 0);
  return c.json({
    filtros: { de, ate, equipe_id: eq, unidade_id: un, especialidade: esp },
    total: guias.length,
    por_status: contar(guias, (g) => g.status),
    por_especialidade: contar(guias, (g) => g.especialidade),
    por_elegibilidade: contar(guias, (g) => g.modalidade),
    por_equipe: contar(guias, (g) => g.equipe_nome),
    por_unidade: contar(guias, (g) => g.unidade_nome),
    desfechos: contar(guias.filter((g) => g.desfecho), (g) => g.desfecho),
    fila: {
      individual: aguard.filter((g) => g.modalidade === "Atendimento Individual").length,
      coletiva: aguard.filter((g) => g.modalidade === "Atividade Coletiva").length,
      espera_mediana_dias: mediana(espera),
      acima_30_dias: espera.filter((d) => d > 30).length,
      acima_60_dias: espera.filter((d) => d > 60).length
    },
    acesso: { guias_com_acesso: ateAcesso.length, dias_mediana: mediana(ateAcesso) },
    consultas: { compareceu, faltou, taxa_falta: compareceu + faltou ? Math.round(faltou / (compareceu + faltou) * 100) : null },
    comunicacao: {
      aguardando: emCom.length,
      comunicados: emCom.filter((g) => g.comunicacao_realizada === "Sim").length,
      arquivadas_falta_contato: guias.filter((g) => g.status === ST.ARQUIVADA).length
    },
    grupos: {
      ativos: grupos.filter((g) => g.status === "Ativo").length,
      participantes: linhasGrupos.reduce((a, g) => a + g.participantes, 0),
      vagas: grupos.filter((g) => g.status === "Ativo").reduce((a, g) => a + (g.vagas || 0), 0),
      encontros: enc.results.length,
      frequencia_media: totReg ? Math.round(totPres / totReg * 100) : null,
      lista: linhasGrupos
    }
  });
});
// ---------- Administração ----------
var NIVEIS = ["Super Administrador", "Gerenciamento", "Gerenciamento Local", "Profissional Executante"];
app.use("/api/admin/*", async (c, next) => c.get("user").role === "Super Administrador" ? next() : c.json({ erro: "Acesso restrito ao Super Administrador." }, 403));
app.get("/api/admin/dados", async (c) => {
  const db = c.env.DB_REGULACAO;
  const [un, eq, eu, us] = await Promise.all([
    db.prepare("SELECT id, nome FROM unidades ORDER BY nome").all(),
    db.prepare("SELECT id, nome FROM equipes ORDER BY nome").all(),
    db.prepare("SELECT equipe_id, unidade_id FROM equipe_unidades").all(),
    db.prepare("SELECT id, username, nome_completo, nivel_acesso, especialidade, equipe_id, unidade_id, ativo FROM usuarios ORDER BY nome_completo").all()
  ]);
  const equipes = eq.results.map((e) => ({ ...e, unidades: eu.results.filter((r) => r.equipe_id === e.id).map((r) => r.unidade_id) }));
  const pc = await db.prepare("SELECT especialidade_origem, especialidade_destino, concedido_por FROM permissoes_cruzadas ORDER BY especialidade_origem, especialidade_destino").all();
  const permissoes = pc.results.map((r) => ({ id: r.especialidade_origem + "|" + r.especialidade_destino, ...r }));
  const et = await db.prepare("SELECT id, nome, escopo FROM etiquetas ORDER BY escopo, nome").all();
  return c.json({ unidades: un.results, equipes, usuarios: us.results, permissoes, etiquetas: et.results });
});
async function salvarUnidade(c, id) {
  const nome = txt((await corpo(c)).nome);
  if (!nome) return c.json({ erro: "Informe o nome da unidade." }, 400);
  const db = c.env.DB_REGULACAO;
  if (id) await db.prepare("UPDATE unidades SET nome = ? WHERE id = ?").bind(nome, id).run();
  else await db.prepare("INSERT INTO unidades (id, nome) VALUES (?, ?)").bind(novoId("un"), nome).run();
  return c.json({ sucesso: true });
}
// Profissional responsável por grupo com participantes não pode mudar de equipe/especialidade nem ser inativado.
async function bloqueioPorGrupos(db, userId) {
  const { results } = await db.prepare(`SELECT gr.nome, gr.equipe_id, gr.especialidade, (SELECT COUNT(*) FROM grupo_guias gg JOIN guias g ON g.id = gg.guia_id WHERE gg.grupo_id = gr.id AND g.status = ?) AS n
    FROM grupos gr WHERE gr.profissional_id = ? AND gr.status = 'Ativo'`).bind(ST.GRUPO, userId).all();
  return results.filter((r) => r.n > 0);
}
async function salvarEquipe(c, id) {
  const b = await corpo(c), nome = txt(b.nome);
  if (!nome) return c.json({ erro: "Informe o nome da equipe." }, 400);
  const db = c.env.DB_REGULACAO, eid = id || novoId("eq");
  const lista = (v) => Array.isArray(v) ? [...new Set(v.map(String))] : null;
  const ph = (a) => a.map(() => "?").join(",");
  const un = lista(b.unidades) ?? [], pr = lista(b.profissionais);
  if (un.length) {
    const { results } = await db.prepare(`SELECT id FROM unidades WHERE id IN (${ph(un)})`).bind(...un).all();
    if (results.length !== un.length) return c.json({ erro: "Unidade inexistente." }, 400);
  }
  if (pr) {
    const { results: atuais } = await db.prepare("SELECT id, equipe_id, nome_completo FROM usuarios WHERE nivel_acesso = 'Profissional Executante' AND (equipe_id = ?" + (pr.length ? ` OR id IN (${ph(pr)})` : "") + ")").bind(eid, ...pr).all();
    for (const p of atuais) {
      const sai = p.equipe_id === eid && !pr.includes(p.id), entra = p.equipe_id && p.equipe_id !== eid && pr.includes(p.id);
      if ((sai || entra) && (await bloqueioPorGrupos(db, p.id)).length)
        return c.json({ erro: `${p.nome_completo} conduz grupo com participantes na equipe atual. Transfira o grupo ou encerre as participa\xE7\xF5es antes de mudar a equipe.` }, 409);
    }
  }
  const ops = [
    id ? db.prepare("UPDATE equipes SET nome = ? WHERE id = ?").bind(nome, eid) : db.prepare("INSERT INTO equipes (id, nome) VALUES (?, ?)").bind(eid, nome),
    db.prepare("DELETE FROM equipe_unidades WHERE equipe_id = ?").bind(eid),
    ...un.map((x) => db.prepare("INSERT INTO equipe_unidades (equipe_id, unidade_id) VALUES (?, ?)").bind(eid, x))
  ];
  if (pr) {
    ops.push(db.prepare("UPDATE usuarios SET equipe_id = NULL WHERE equipe_id = ? AND nivel_acesso = 'Profissional Executante'").bind(eid));
    if (pr.length) ops.push(db.prepare(`UPDATE usuarios SET equipe_id = ? WHERE nivel_acesso = 'Profissional Executante' AND id IN (${ph(pr)})`).bind(eid, ...pr));
  }
  await db.batch(ops);
  return c.json({ sucesso: true });
}
async function salvarUsuario(c, id) {
  const b = await corpo(c), db = c.env.DB_REGULACAO;
  const d = { username: txt(b.username)?.toLowerCase(), nome: txt(b.nome), nivel: b.nivel, esp: txt(b.especialidade), eq: txt(b.equipe_id), uni: txt(b.unidade_id) };
  if (!d.username || !d.nome || !NIVEIS.includes(d.nivel)) return c.json({ erro: "Preencha usu\xE1rio, nome e n\xEDvel de acesso." }, 400);
  if (d.nivel === "Profissional Executante" && (!d.esp || !d.eq)) return c.json({ erro: "Profissional Executante precisa de especialidade e equipe." }, 400);
  if (d.nivel === "Profissional Executante" && !ESPECIALIDADES.includes(d.esp)) return c.json({ erro: "Especialidade inv\xE1lida." }, 400);
  if (d.nivel === "Gerenciamento Local" && !d.uni) return c.json({ erro: "Gerenciamento Local precisa de uma unidade." }, 400);
  if (d.nivel !== "Profissional Executante") {
    d.esp = null;
    d.eq = null;
  }
  if (d.nivel !== "Gerenciamento Local") d.uni = null;
  const senha = String(b.senha || "");
  if (senha && senha.length < 8) return c.json({ erro: "A senha deve ter ao menos 8 caracteres." }, 400);
  let hash = null;
  if (senha) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    hash = hex(salt) + ":" + await derivar(senha, salt);
  }
  const ativo = b.ativo === false || b.ativo === 0 ? 0 : 1;
  try {
    if (id) {
      if (id === c.get("user").id && (!ativo || d.nivel !== "Super Administrador"))
        return c.json({ erro: "Voc\xEA n\xE3o pode remover o seu pr\xF3prio acesso de administrador." }, 400);
      const atual = await db.prepare("SELECT nivel_acesso, especialidade, equipe_id, ativo FROM usuarios WHERE id = ?").bind(id).first();
      if (!atual) return c.json({ erro: "Usu\xE1rio n\xE3o encontrado." }, 404);
      const muda = atual.nivel_acesso === "Profissional Executante" && (d.nivel !== atual.nivel_acesso || d.esp !== atual.especialidade || d.eq !== atual.equipe_id || !ativo);
      if (muda) {
        const bl = await bloqueioPorGrupos(db, id);
        if (bl.length) return c.json({ erro: `Este profissional conduz grupo com participantes (${bl.map((x) => x.nome).join(", ")}). Transfira o grupo ou encerre as participa\xE7\xF5es antes de mudar n\xEDvel, equipe, especialidade ou situa\xE7\xE3o.` }, 409);
      }
      await db.prepare(`UPDATE usuarios SET username=?, nome_completo=?, nivel_acesso=?, especialidade=?, equipe_id=?, unidade_id=?, ativo=?${hash ? ", senha_hash=?" : ""} WHERE id=?`).bind(d.username, d.nome, d.nivel, d.esp, d.eq, d.uni, ativo, ...hash ? [hash] : [], id).run();
    } else {
      await db.prepare("INSERT INTO usuarios (id, username, senha_hash, nome_completo, nivel_acesso, especialidade, equipe_id, unidade_id, ativo) VALUES (?,?,?,?,?,?,?,?,?)").bind(novoId("u"), d.username, hash || "00:00", d.nome, d.nivel, d.esp, d.eq, d.uni, ativo).run();
    }
  } catch (e) {
    if (String(e).includes("UNIQUE")) return c.json({ erro: "J\xE1 existe um usu\xE1rio com esse login." }, 409);
    throw e;
  }
  return c.json({ sucesso: true });
}
app.post("/api/admin/permissoes", async (c) => {
  const b = await corpo(c), o = txt(b.origem), d = txt(b.destino);
  if (!o || !d || o === d) return c.json({ erro: "Escolha duas especialidades diferentes." }, 400);
  if (!ESPECIALIDADES.includes(o) || !ESPECIALIDADES.includes(d)) return c.json({ erro: "Especialidade inv\xE1lida." }, 400);
  await c.env.DB_REGULACAO.prepare("INSERT OR IGNORE INTO permissoes_cruzadas (especialidade_origem, especialidade_destino, concedido_por) VALUES (?, ?, ?)").bind(o, d, c.get("user").nome).run();
  return c.json({ sucesso: true });
});
app.delete("/api/admin/permissoes", async (c) => {
  await c.env.DB_REGULACAO.prepare("DELETE FROM permissoes_cruzadas WHERE especialidade_origem = ? AND especialidade_destino = ?").bind(c.req.query("origem") ?? "", c.req.query("destino") ?? "").run();
  return c.json({ sucesso: true });
});
app.post("/api/admin/unidades", (c) => salvarUnidade(c));
app.put("/api/admin/unidades/:id", (c) => salvarUnidade(c, c.req.param("id")));
app.post("/api/admin/equipes", (c) => salvarEquipe(c));
app.put("/api/admin/equipes/:id", (c) => salvarEquipe(c, c.req.param("id")));
app.post("/api/admin/usuarios", (c) => salvarUsuario(c));
app.put("/api/admin/usuarios/:id", (c) => salvarUsuario(c, c.req.param("id")));
async function salvarEtiqueta(c, id) {
  const b = await corpo(c), nome = txt(b.nome), cat = txt(b.escopo);
  if (!nome || !cat) return c.json({ erro: "Informe o nome e a categoria profissional da etiqueta." }, 400);
  if (!ESPECIALIDADES.includes(cat)) return c.json({ erro: "Categoria profissional inv\xE1lida." }, 400);
  const db = c.env.DB_REGULACAO;
  if (id) await db.prepare("UPDATE etiquetas SET nome = ?, escopo = ? WHERE id = ?").bind(nome, cat, id).run();
  else await db.prepare("INSERT INTO etiquetas (id, nome, escopo) VALUES (?, ?, ?)").bind(novoId("et"), nome, cat).run();
  return c.json({ sucesso: true });
}
app.post("/api/admin/etiquetas", (c) => salvarEtiqueta(c));
app.put("/api/admin/etiquetas/:id", (c) => salvarEtiqueta(c, c.req.param("id")));
app.delete("/api/admin/etiquetas/:id", async (c) => {
  await c.env.DB_REGULACAO.prepare("DELETE FROM etiquetas WHERE id = ?").bind(c.req.param("id")).run();
  return c.json({ sucesso: true });
});
app.delete("/api/admin/usuarios/:id", async (c) => {
  const id = c.req.param("id");
  if (id === c.get("user").id) return c.json({ erro: "Voc\xEA n\xE3o pode excluir o seu pr\xF3prio usu\xE1rio." }, 400);
  if (await c.env.DB_REGULACAO.prepare("SELECT 1 FROM grupos WHERE profissional_id = ?").bind(id).first())
    return c.json({ erro: "Este profissional \xE9 respons\xE1vel por grupos. Transfira ou exclua os grupos antes, ou apenas inative o usu\xE1rio." }, 409);
  await c.env.DB_REGULACAO.prepare("DELETE FROM usuarios WHERE id = ?").bind(id).run();
  return c.json({ sucesso: true });
});
app.delete("/api/admin/unidades/:id", async (c) => {
  const db = c.env.DB_REGULACAO, id = c.req.param("id");
  if (await db.prepare("SELECT 1 FROM usuarios WHERE unidade_id = ?").bind(id).first())
    return c.json({ erro: "H\xE1 usu\xE1rios vinculados a esta unidade. Altere o v\xEDnculo deles antes de excluir." }, 409);
  if (await db.prepare("SELECT 1 FROM guias WHERE unidade_id = ?").bind(id).first())
    return c.json({ erro: "H\xE1 guias registradas nesta unidade; ela n\xE3o pode ser exclu\xEDda. Para deixar de us\xE1-la, desvincule-a das equipes." }, 409);
  await db.prepare("DELETE FROM unidades WHERE id = ?").bind(id).run();
  return c.json({ sucesso: true });
});
app.delete("/api/admin/equipes/:id", async (c) => {
  const db = c.env.DB_REGULACAO, id = c.req.param("id");
  for (const t of ["usuarios", "guias", "grupos"])
    if (await db.prepare(`SELECT 1 FROM ${t} WHERE equipe_id = ?`).bind(id).first())
      return c.json({ erro: "Esta equipe ainda tem profissionais, guias ou grupos vinculados e n\xE3o pode ser exclu\xEDda." }, 409);
  await db.prepare("DELETE FROM equipes WHERE id = ?").bind(id).run();
  return c.json({ sucesso: true });
});
// ---------- Guia de uso: telas cujo guia a pessoa já viu (vale em qualquer aparelho) ----------
async function guiasVistos(db, id) {
  const r = await db.prepare("SELECT guias_vistos FROM usuarios WHERE id = ?").bind(id).first();
  try {
    const g = JSON.parse(r?.guias_vistos || "{}");
    return g && typeof g === "object" && !Array.isArray(g) ? g : {};
  } catch {
    return {};
  }
}
app.get("/api/eu", async (c) => {
  const u = c.get("user");
  return c.json({ ...u, guias: await guiasVistos(c.env.DB_REGULACAO, u.id) });
});
app.post("/api/eu/guia", async (c) => {
  const u = c.get("user"), db = c.env.DB_REGULACAO, b = await corpo(c);
  const tela = String(b.tela ?? ""), versao = Number(b.versao);
  if (!/^[a-z-]{2,30}$/.test(tela) || !Number.isInteger(versao) || versao < 1 || versao > 99) return c.json({ erro: "Tela inv\xE1lida." }, 400);
  const g = await guiasVistos(db, u.id);
  if (Object.keys(g).length >= 30 && !(tela in g)) return c.json({ erro: "Limite de telas atingido." }, 400);
  g[tela] = Math.max(Number(g[tela]) || 0, versao);
  await db.prepare("UPDATE usuarios SET guias_vistos = ? WHERE id = ?").bind(JSON.stringify(g), u.id).run();
  return c.json({ sucesso: true });
});
app.delete("/api/eu/guia", async (c) => {
  const u = c.get("user");
  await c.env.DB_REGULACAO.prepare("UPDATE usuarios SET guias_vistos = NULL WHERE id = ?").bind(u.id).run();
  return c.json({ sucesso: true });
});
var index_default = app;
export {
  index_default as default
};
