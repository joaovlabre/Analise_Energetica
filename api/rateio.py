"""Rateio da energia de uma linha entre os produtos (energia pela diferença do totalizador x produção)."""
from __future__ import annotations

from datetime import datetime, timedelta

from sqlalchemy import and_, select
from sqlalchemy.engine import Connection, Engine

from armazenamento import esquema as E
from armazenamento.agregacao import QUALIDADES_VALIDAS
from calculo.rateio import LancamentoProduto, energia_por_totalizador, producao_por_produto, ratear_proporcional
from comum.config import Linha, Tarifas
from comum.tempo import para_local

# leitura usada a mais de isso do limite do período vira aviso (a energia não cobre o período pedido inteiro)
FOLGA_AVISO = timedelta(minutes=30)


def _iso(dt: datetime | None) -> str | None:
    return para_local(dt).isoformat(timespec="seconds") if dt else None


def _leitura(con: Connection, disp_id: int, grandeza: str, ts: datetime):
    """Leitura válida do totalizador mais próxima de `ts` (antes ou depois) para um limite do período."""
    L, P = E.leitura, E.ponto
    base = select(L.c.ts_utc, L.c.valor, L.c.qualidade, P.c.unidade).select_from(L.join(P, P.c.id == L.c.ponto_id)).where(
        P.c.dispositivo_id == disp_id, P.c.grandeza == grandeza, L.c.valor.is_not(None), L.c.qualidade.in_(QUALIDADES_VALIDAS))
    antes = con.execute(base.where(L.c.ts_utc <= ts).order_by(L.c.ts_utc.desc()).limit(1)).first()
    depois = con.execute(base.where(L.c.ts_utc > ts).order_by(L.c.ts_utc).limit(1)).first()
    candidatos = [r for r in (antes, depois) if r is not None]
    return min(candidatos, key=lambda r: abs((r.ts_utc - ts).total_seconds())) if candidatos else None


def consultar(engine: Engine, linha: Linha, tarifas: Tarifas, inicio: datetime, fim: datetime) -> dict:
    D, P = E.dispositivo, E.producao
    avisos: list[str] = []
    medidores = []
    energia_total = 0.0
    energia_ok = True
    with engine.connect() as con:
        for m in linha.eletricidade:
            disp_id = con.execute(select(D.c.id).where(D.c.nome == m.dispositivo)).scalar()
            li = _leitura(con, disp_id, m.grandeza, inicio) if disp_id else None
            lf = _leitura(con, disp_id, m.grandeza, fim) if disp_id else None
            energia = energia_por_totalizador(li.valor if li else None, lf.valor if lf else None)
            if li is not None and lf is not None and lf.ts_utc <= li.ts_utc:
                energia = None
            item = dict(dispositivo=m.dispositivo, grandeza=m.grandeza, fator=m.fator,
                        leitura_inicio=dict(ts=_iso(li.ts_utc), valor=li.valor, qualidade=li.qualidade) if li else None,
                        leitura_fim=dict(ts=_iso(lf.ts_utc), valor=lf.valor, qualidade=lf.qualidade) if lf else None,
                        energia_kwh=energia * m.fator if energia is not None else None)
            medidores.append(item)
            if energia is None:
                energia_ok = False
                avisos.append(f"{m.dispositivo}: sem leituras do totalizador que cubram o período (ou o totalizador diminuiu).")
                continue
            energia_total += energia * m.fator
            if abs(li.ts_utc - inicio) > FOLGA_AVISO or abs(lf.ts_utc - fim) > FOLGA_AVISO:
                avisos.append(f"{m.dispositivo}: não há leitura do totalizador perto dos limites do período; a energia é a medida "
                              f"de {para_local(li.ts_utc):%d/%m/%Y %H:%M} a {para_local(lf.ts_utc):%d/%m/%Y %H:%M}.")
            if "manual" in (li.qualidade, lf.qualidade):
                avisos.append(f"{m.dispositivo}: usa leitura manual do totalizador (informada pelo usuário).")

        lancs = con.execute(select(P.c.produto, P.c.ts_inicio_utc, P.c.ts_fim_utc, P.c.quantidade_t, P.c.origem, P.c.obs).where(and_(
            P.c.linha == linha.nome, P.c.ts_fim_utc > inicio, P.c.ts_inicio_utc < fim)).order_by(P.c.ts_inicio_utc)).all()

    lancamentos = [LancamentoProduto(l.produto, l.ts_inicio_utc, l.ts_fim_utc, l.quantidade_t) for l in lancs]
    if any(l.ts_inicio_utc < inicio or l.ts_fim_utc > fim for l in lancs):
        avisos.append("Há lançamentos de produção que cruzam o limite do período: entram proporcionais ao tempo dentro dele.")
    por_produto = producao_por_produto(lancamentos, inicio, fim)
    producao_t = sum(por_produto.values())
    preco = tarifas.preco_energia_em(para_local(inicio).date())
    preco_kwh = preco.preco_kwh if preco else None
    energia = energia_total if energia_ok and medidores else None
    parcelas = ratear_proporcional(energia, por_produto, preco_kwh) if energia is not None else []
    if not producao_t:
        avisos.append("Sem produção lançada no período.")
    return dict(
        linha=linha.nome,
        inicio=_iso(inicio), fim=_iso(fim),
        criterio="proporcional às toneladas produzidas",
        energia_kwh=energia,
        producao_t=producao_t,
        kwh_t=energia / producao_t if energia is not None and producao_t else None,
        preco=dict(preco_kwh=preco_kwh, vigencia_inicio=preco.vigencia_inicio.isoformat() if preco else None,
                   fonte=preco.fonte if preco else None),
        custo_total=energia * preco_kwh if energia is not None and preco_kwh is not None else None,
        medidores=medidores,
        parcelas=[dict(produto=p.produto, quantidade_t=p.quantidade_t, participacao=p.participacao,
                       energia_kwh=p.energia_kwh, kwh_t=p.kwh_t, custo=p.custo) for p in parcelas],
        lancamentos=[dict(produto=l.produto, inicio=_iso(l.ts_inicio_utc), fim=_iso(l.ts_fim_utc), quantidade_t=l.quantidade_t,
                          origem=l.origem, obs=l.obs) for l in lancs],
        avisos=avisos,
    )
