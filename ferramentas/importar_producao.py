"""Importa lançamentos de produção (toneladas por linha e produto) de um CSV para a tabela `producao`.

Uso:
  python -m ferramentas.importar_producao --config config/local/dispositivos.yaml --csv dados/producao/arquivo.csv [--origem manual] [--usuario local]

CSV (UTF-8, separador ';' ou ','), horários no fuso de exibição (America/Araguaina):
  inicio;fim;linha;produto;quantidade_t;obs
  2026-11-28 10:00;2026-11-28 12:30;Ruminantes;Pasto Verde 20;18;
  2026-11-30;2026-11-30;Ruminantes;Pasto Zero;34;horário não informado

Só a data (sem hora) em início e fim = o dia inteiro (00:00 do início até 00:00 do dia seguinte ao fim).
Só INSERT: um lançamento idêntico já gravado (linha, produto, início, fim, quantidade) é ignorado.
"""
from __future__ import annotations

import argparse
import csv
import sys
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy import and_, insert, select

from armazenamento import esquema as E
from comum.config import carregar_config, carregar_hierarquia, url_sem_senha
from comum.tempo import FUSO_EXIBICAO, agora_utc, para_utc_ingenuo


def _para_utc(texto: str, fim: bool) -> datetime:
    """Data/hora local do CSV -> UTC ingênuo. Só a data no fim = 00:00 do dia seguinte (dia inteiro)."""
    texto = texto.strip()
    local = datetime.fromisoformat(texto)
    if len(texto) == 10 and fim:
        local += timedelta(days=1)
    return para_utc_ingenuo(local.replace(tzinfo=FUSO_EXIBICAO))


def ler_csv(caminho: Path) -> list[dict]:
    texto = caminho.read_text(encoding="utf-8-sig")
    separador = ";" if texto.splitlines()[0].count(";") >= texto.splitlines()[0].count(",") else ","
    linhas = []
    for n, r in enumerate(csv.DictReader(texto.splitlines(), delimiter=separador), start=2):
        try:
            ini, fim = _para_utc(r["inicio"], False), _para_utc(r["fim"], True)
            qtd = float(str(r["quantidade_t"]).replace(",", "."))
        except (KeyError, ValueError) as e:
            raise ValueError(f"linha {n} do CSV inválida: {e}") from e
        if fim <= ini or qtd <= 0:
            raise ValueError(f"linha {n} do CSV: fim deve ser depois do início e a quantidade positiva")
        linhas.append(dict(ts_inicio_utc=ini, ts_fim_utc=fim, linha=r["linha"].strip(), produto=(r.get("produto") or "").strip() or None,
                           quantidade_t=qtd, obs=(r.get("obs") or "").strip() or None))
    return linhas


def importar(engine, registros: list[dict], origem: str, usuario: str, linhas_validas: set[str]) -> tuple[int, int]:
    P = E.producao
    novos = repetidos = 0
    agora = agora_utc()
    with engine.begin() as con:
        for r in registros:
            if r["linha"] not in linhas_validas:
                raise ValueError(f"linha '{r['linha']}' não está na hierarquia ({', '.join(sorted(linhas_validas))})")
            existe = con.execute(select(P.c.id).where(and_(
                P.c.linha == r["linha"], P.c.produto.is_(None) if r["produto"] is None else P.c.produto == r["produto"],
                P.c.ts_inicio_utc == r["ts_inicio_utc"], P.c.ts_fim_utc == r["ts_fim_utc"], P.c.quantidade_t == r["quantidade_t"],
            ))).first()
            if existe:
                repetidos += 1
                continue
            con.execute(insert(P).values(**r, origem=origem, usuario=usuario, ts_registro_utc=agora))
            novos += 1
    return novos, repetidos


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config", required=True)
    ap.add_argument("--csv", required=True, type=Path)
    ap.add_argument("--origem", default="manual", choices=["manual", "importacao", "erp", "clp", "balanca"])
    ap.add_argument("--usuario", default="local")
    a = ap.parse_args(argv)
    cfg = carregar_config(a.config)
    linhas_validas = {l.nome for l in carregar_hierarquia(cfg).linhas}
    registros = ler_csv(a.csv)
    engine = E.criar_engine(cfg.banco.url)
    E.criar_tabelas(engine)
    novos, repetidos = importar(engine, registros, a.origem, a.usuario, linhas_validas)
    print(f"{novos} lançamento(s) gravado(s), {repetidos} já existiam (banco {url_sem_senha(cfg.banco.url)})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
