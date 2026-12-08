-- Migração 009 — correção das lacunas (cancelamento, faltas, vagas e período dos grupos, encontros e presença). Em produção já foi aplicada em 08/12/2026.
-- Somente acréscimos: nenhuma coluna ou tabela existente é alterada ou removida.
ALTER TABLE guias ADD COLUMN n_faltas INTEGER NOT NULL DEFAULT 0;
ALTER TABLE grupos ADD COLUMN vagas INTEGER;
ALTER TABLE grupos ADD COLUMN data_inicio TEXT;
ALTER TABLE grupos ADD COLUMN data_fim TEXT;
ALTER TABLE grupos ADD COLUMN encontros_previstos INTEGER;
ALTER TABLE grupos ADD COLUMN local TEXT;
CREATE TABLE IF NOT EXISTS grupo_encontros (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  grupo_id TEXT NOT NULL,
  data TEXT NOT NULL,
  hora_inicio TEXT NOT NULL,
  tema TEXT,
  observacao TEXT,
  registrado_por_id TEXT,
  registrado_por TEXT,
  registrado_em TEXT NOT NULL,
  UNIQUE (grupo_id, data, hora_inicio),
  FOREIGN KEY (grupo_id) REFERENCES grupos(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS grupo_presencas (
  encontro_id INTEGER NOT NULL,
  guia_id INTEGER NOT NULL,
  presente INTEGER NOT NULL,
  justificativa TEXT,
  PRIMARY KEY (encontro_id, guia_id),
  FOREIGN KEY (encontro_id) REFERENCES grupo_encontros(id) ON DELETE CASCADE,
  FOREIGN KEY (guia_id) REFERENCES guias(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_encontros_grupo ON grupo_encontros (grupo_id, data);
CREATE INDEX IF NOT EXISTS idx_presencas_guia ON grupo_presencas (guia_id);
CREATE INDEX IF NOT EXISTS idx_guias_cpf_esp ON guias (cpf_paciente, especialidade);
-- Guias antigas sem unidade: recebem a unidade da equipe quando a equipe atende uma só unidade.
UPDATE guias SET unidade_id = (SELECT unidade_id FROM equipe_unidades WHERE equipe_id = guias.equipe_id)
  WHERE unidade_id IS NULL AND (SELECT COUNT(*) FROM equipe_unidades WHERE equipe_id = guias.equipe_id) = 1;
