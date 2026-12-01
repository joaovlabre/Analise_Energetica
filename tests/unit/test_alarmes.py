"""Avaliador de alarmes por limite (lógica pura)."""
from datetime import datetime, timedelta

import pytest

from alarmes.avaliador import AvaliadorAlarmes, normalizado, pior, regras_do_dispositivo, violando
from comum.config import RegraAlarme

T0 = datetime(2026, 12, 1, 14, 0, 0)


def regra_fp(**kw) -> RegraAlarme:
    base = dict(id="fp_baixo", descricao="FP abaixo de 0,92", condicao="abs_abaixo", limite=0.92, histerese=0.01,
                atraso_s=60, grandezas=["fp_total", "fp_carga_a"])
    return RegraAlarme(**{**base, **kw})


def rodar(av, serie, grandeza="fp_total", passo_s=2):
    """serie: valores (ou (valor, qualidade)) a cada passo_s. Devolve [(segundo, tipo, ts, valor, extremo)]."""
    saida = []
    for i, v in enumerate(serie):
        valor, q = v if isinstance(v, tuple) else (v, "ok")
        for t in av.avaliar(T0 + timedelta(seconds=i * passo_s), {grandeza: (valor, q)}):
            saida.append((i * passo_s, t.tipo, t.ts, t.valor, t.extremo))
    return saida


@pytest.mark.parametrize("v, viola, normal", [
    (0.95, False, True), (0.93, False, True), (0.925, False, False), (0.92, False, False), (0.919, True, False),
    (-0.95, False, True), (-0.90, True, False),  # capacitivo (sinal negativo no formato IEC) também conta
])
def test_fp_indutivo_e_capacitivo(v, viola, normal):
    r = regra_fp()
    assert violando(r, v) is viola and normalizado(r, v) is normal


def test_abaixo_e_acima():
    abaixo = RegraAlarme(id="x", descricao="x", condicao="abaixo", limite=10, histerese=1, grandezas=["g"])
    acima = RegraAlarme(id="y", descricao="y", condicao="acima", limite=10, histerese=1, grandezas=["g"])
    assert violando(abaixo, 9.9) and not violando(abaixo, 10) and normalizado(abaixo, 11) and not normalizado(abaixo, 10.5)
    assert violando(acima, 10.1) and not violando(acima, 10) and normalizado(acima, 9) and not normalizado(acima, 9.5)
    assert pior(abaixo, 5, 3) == 3 and pior(acima, 5, 7) == 7 and pior(regra_fp(), -0.85, 0.88) == -0.85


def test_ativa_so_depois_do_atraso_e_registra_inicio_e_pior_valor():
    av = AvaliadorAlarmes([regra_fp()], {"fp_total"})
    # 0,95 normal; de 2 s a 62 s abaixo de 0,92 (31 leituras: 60 s de duração)
    serie = [0.95] + [0.90] * 10 + [0.85] + [0.90] * 19 + [0.90]
    eventos = rodar(av, serie)
    assert eventos == [(62, "ativar", T0 + timedelta(seconds=2), 0.90, 0.85)]
    assert av.estados[("fp_baixo", "fp_total")].ativo


def test_oscilacao_curta_nao_ativa():
    av = AvaliadorAlarmes([regra_fp()], {"fp_total"})
    serie = ([0.90] * 20 + [0.95]) * 5  # 40 s abaixo, volta a 0,95, repete
    assert rodar(av, serie) == []


def test_faixa_de_histerese_nao_zera_a_violacao_nem_normaliza():
    av = AvaliadorAlarmes([regra_fp()], {"fp_total"})
    # 0,925 está entre o limite (0,92) e limite + histerese (0,93): enquanto normal, conta como "não violando"
    assert rodar(av, [0.90] * 20 + [0.925] + [0.90] * 20) == []
    av = AvaliadorAlarmes([regra_fp()], {"fp_total"})
    serie = [0.90] * 31 + [0.925] * 40  # ativa e fica na faixa de histerese: não normaliza
    assert [e[1] for e in rodar(av, serie)] == ["ativar"]


def test_normaliza_depois_do_atraso_com_folga():
    av = AvaliadorAlarmes([regra_fp()], {"fp_total"})
    serie = [0.90] * 31 + [0.94] * 10 + [0.91] + [0.94] * 31
    ev = rodar(av, serie)
    assert [e[1] for e in ev] == ["ativar", "normalizar"]
    seg, tipo, ts, valor, extremo = ev[1]
    assert ts == T0 + timedelta(seconds=84) and seg == 144 and valor == 0.94 and extremo == 0.90  # recontou após o 0,91
    assert not av.estados[("fp_baixo", "fp_total")].ativo


def test_leitura_sem_dado_nao_conta_e_mantem_alarme_ativo():
    av = AvaliadorAlarmes([regra_fp()], {"fp_total"})
    serie = [0.90] * 20 + [(None, "fora_faixa")] + [0.90] * 20  # o sem dado reinicia a contagem
    assert rodar(av, serie) == []
    av = AvaliadorAlarmes([regra_fp()], {"fp_total"})
    serie = [0.90] * 31 + [(0.99, "timeout")] * 40 + [(float("nan"), "ok")] * 40
    assert [e[1] for e in rodar(av, serie)] == ["ativar"]


def test_so_grandezas_do_dispositivo_e_restauracao():
    av = AvaliadorAlarmes([regra_fp()], {"fp_carga_a", "corrente_a"})
    assert av.grandezas == {"fp_carga_a"}
    assert av.restaurar("fp_baixo", "fp_carga_a", 7, 0.8) and not av.restaurar("fp_baixo", "fp_total", 8, 0.8)
    ev = rodar(av, [0.95] * 31, grandeza="fp_carga_a")
    assert [(e[1], e[4]) for e in ev] == [("normalizar", 0.8)]


def test_regras_por_dispositivo():
    todos, so_um = regra_fp(), regra_fp(id="outro", dispositivos=["A"])
    assert regras_do_dispositivo([todos, so_um], "A") == [todos, so_um]
    assert regras_do_dispositivo([todos, so_um], "B") == [todos]
