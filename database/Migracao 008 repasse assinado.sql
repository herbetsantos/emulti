-- Migração 008 — login pelo Apoio APS via repasse assinado (transferência para a conta Equipes Multi, dez/2026).
-- Guarda os identificadores (jti) dos repasses já usados, para que cada código valha uma única vez.
-- Em produção já foi aplicada em 08/12/2026.
CREATE TABLE IF NOT EXISTS repasses_usados (jti TEXT PRIMARY KEY, exp INTEGER NOT NULL);
