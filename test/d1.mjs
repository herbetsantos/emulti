// Simulador mínimo da API do D1 sobre node:sqlite, para testes locais.
import { DatabaseSync } from 'node:sqlite';

class Stmt {
  constructor(db, sql, params = []) { this.db = db; this.sql = sql; this.params = params; }
  bind(...p) { return new Stmt(this.db, this.sql, p.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v))); }
  _prep() { return this.db.prepare(this.sql); }
  async first(col) { const r = this._prep().get(...this.params); if (!r) return null; return col ? r[col] : { ...r }; }
  async all() { return { results: this._prep().all(...this.params).map((r) => ({ ...r })), success: true }; }
  async run() { const r = this._prep().run(...this.params); return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; }
  _runSync() {
    const st = this._prep();
    if (/^\s*(SELECT|WITH)/i.test(this.sql)) return { results: st.all(...this.params) };
    const r = st.run(...this.params);
    return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
}

export function novoD1(sqls) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const s of sqls) db.exec(s);
  return {
    _db: db,
    prepare: (sql) => new Stmt(db, sql),
    async batch(stmts) {
      db.exec('BEGIN');
      try { const out = stmts.map((s) => s._runSync()); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    async exec(sql) { db.exec(sql); }
  };
}
