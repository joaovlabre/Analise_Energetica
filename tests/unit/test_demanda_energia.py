"""Demanda e energia por posto tarifário (cálculo puro)."""
from datetime import date, datetime, time, timedelta

import pytest

from calculo.demanda_energia import Intervalo, calcular, limites_periodo, tg_referencia
from comum.config import PostosTarifarios

POSTOS = PostosTarifarios(ponta_inicio=time(18), ponta_fim=time(21), feriados=[date(2026, 11, 20)])


def dia_utc(d: date, kw, kvar):
    """96 intervalos de 15 min do dia local `d` (UTC-3) com demanda constante kw/kvar."""
    ini = datetime(d.year, d.month, d.day, 3, 0)  # 00:00 local = 03:00 UTC
    at = [Intervalo(ini + timedelta(minutes=15 * i), 15, kw / 4) for i in range(96)]
    re = [Intervalo(ini + timedelta(minutes=15 * i), 15, kvar / 4) for i in range(96)]
    return at, re


def test_tg_referencia():
    assert tg_referencia(0.92) == pytest.approx(0.426, abs=1e-3)


def test_eh_ponta():
    assert POSTOS.eh_ponta(datetime(2026, 12, 3, 18, 0))          # quinta 18:00
    assert POSTOS.eh_ponta(datetime(2026, 12, 3, 20, 45))
    assert not POSTOS.eh_ponta(datetime(2026, 12, 3, 21, 0))
    assert not POSTOS.eh_ponta(datetime(2026, 12, 3, 17, 45))
    assert not POSTOS.eh_ponta(datetime(2026, 12, 5, 19, 0))      # sábado
    assert not POSTOS.eh_ponta(datetime(2026, 11, 20, 19, 0))     # feriado
    with pytest.raises(ValueError):
        PostosTarifarios(ponta_inicio=time(21), ponta_fim=time(18))


def test_dia_por_posto():
    d = date(2026, 12, 3)  # quinta-feira
    at, re = dia_utc(d, 100.0, 80.0)
    r = calcular(at, re, POSTOS, 0.92, "dia", d)
    assert len(r["intervalos"]) == 96 and len(r["horas"]) == 24
    assert r["intervalos"][0]["inicio"].startswith("2026-12-03T00:00")
    assert sum(1 for i in r["intervalos"] if i["posto"] == "ponta") == 12
    assert r["intervalos"][0]["kw"] == pytest.approx(100.0)
    res = r["resumo"]
    assert res["energia_ativa"]["ponta"] == pytest.approx(300.0)          # 3 h × 100 kW
    assert res["energia_ativa"]["fora_ponta"] == pytest.approx(2100.0)
    assert res["demanda_ativa_max"] == {"fora_ponta": pytest.approx(100.0), "ponta": pytest.approx(100.0)}
    assert res["fator_carga"] == pytest.approx(1.0)
    assert res["fp_medio"] == pytest.approx(100 / (100 ** 2 + 80 ** 2) ** 0.5)
    assert res["intervalos_fp_baixo"] == 96
    assert res["reativo_excedente_kvarh"] == pytest.approx(24 * (80 - 100 * tg_referencia(0.92)))
    assert [h["posto"] for h in r["horas"]].count("ponta") == 3


def test_mes_e_dias_sem_ponta():
    ati, rea = [], []
    for k in range(30):
        a, r = dia_utc(date(2026, 11, 1) + timedelta(days=k), 50.0, 10.0)
        ati += a
        rea += r
    r = calcular(ati, rea, POSTOS, 0.92, "mes", date(2026, 11, 1))
    assert len(r["dias"]) == 30
    por_dia = {x["dia"]: x for x in r["dias"]}
    assert por_dia["2026-11-01"]["energia_ativa"]["ponta"] == 0          # domingo
    assert por_dia["2026-11-20"]["energia_ativa"]["ponta"] == 0          # feriado
    assert por_dia["2026-11-03"]["energia_ativa"]["ponta"] == pytest.approx(150.0)
    assert r["resumo"]["reativo_excedente_kvarh"] == 0                  # FP 0,98
    assert r["resumo"]["intervalos_fp_baixo"] == 0


def test_sem_postos_tudo_fora_ponta_e_lacunas():
    d = date(2026, 12, 3)
    at, re = dia_utc(d, 100.0, 80.0)
    r = calcular(at[:10], re[:5], None, 0.92, "dia", d)
    assert not r["postos_configurados"]
    assert all(i["posto"] == "fora_ponta" for i in r["intervalos"])
    assert r["intervalos"][7]["kvar"] is None                           # intervalo sem reativa
    assert r["resumo"]["intervalos_fp_baixo"] == 5


def test_limites_periodo():
    assert limites_periodo("dia", date(2026, 12, 3)) == (date(2026, 12, 3), date(2026, 12, 4))
    assert limites_periodo("mes", date(2026, 12, 3)) == (date(2026, 12, 1), date(2027, 1, 1))
    with pytest.raises(ValueError):
        calcular([], [], None, 0.92, "ano", date(2026, 1, 1))
