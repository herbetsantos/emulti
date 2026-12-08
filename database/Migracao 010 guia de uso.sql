-- Migração 010 — guia de uso (registro, por usuário, das telas cujo guia já foi visto). Em produção já foi aplicada em 08/12/2026.
-- Migração 006 (dez/2026): guia de uso — telas cujo guia cada pessoa já viu (JSON: {"tela": versão}).
ALTER TABLE usuarios ADD COLUMN guias_vistos TEXT;
