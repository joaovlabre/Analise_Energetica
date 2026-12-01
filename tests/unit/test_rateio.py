"""Rateio proporcional da energia entre produtos (funções puras)."""
from datetime import datetime

import pytest

from calculo.rateio import LancamentoProduto, energia_por_totalizador, producao_por_produto, ratear_proporcional


def test_rateio_proporcional_com_e_sem_preco():
    partes = ratear_proporcional(1000.0, {"A": 30.0, "B": 10.0, "C": 60.0})
    assert [p.produto for p in partes] == ["C", "A", "B"]  # maior produção primeiro
    assert [round(p.energia_kwh, 6) for p in partes] == [600.0, 300.0, 100.0]
    assert all(p.kwh_t == 10.0 for p in partes) and sum(p.participacao for p in partes) == pytest.approx(1.0)
    assert all(p.custo is None for p in partes)
    com_preco = ratear_proporcional(1000.0, {"A": 30.0, "B": 10.0}, preco_kwh=0.5)
    assert [p.custo for p in com_preco] == [375.0, 125.0]


def test_sem_producao_nao_rateia():
    assert ratear_proporcional(500.0, {}) == [] and ratear_proporcional(500.0, {"A": 0.0}) == []


def test_energia_por_totalizador():
    assert energia_por_totalizador(0.0, 2290.546) == pytest.approx(2290.546)
    assert energia_por_totalizador(100.0, 90.0) is None  # totalizador diminuiu (reset/troca): não inventa consumo
    assert energia_por_totalizador(None, 10.0) is None


def test_producao_por_produto_soma_e_corta_na_janela():
    d = datetime
    lancs = [
        LancamentoProduto("Pasto Zero", d(2026, 11, 28, 15, 55), d(2026, 11, 28, 16, 25), 4.0),
        LancamentoProduto("Pasto Zero", d(2026, 11, 30, 3), d(2026, 12, 1, 3), 34.0),
        LancamentoProduto("Pasto Verde 20", d(2026, 11, 28, 13), d(2026, 11, 28, 15, 30), 18.0),
        LancamentoProduto(None, d(2026, 11, 30, 3), d(2026, 12, 1, 3), 2.0),
    ]
    assert producao_por_produto(lancs, d(2026, 11, 28), d(2026, 12, 2)) == {"Pasto Zero": 38.0, "Pasto Verde 20": 18.0, "(sem produto)": 2.0}
    meio_dia = producao_por_produto(lancs, d(2026, 11, 30, 15), d(2026, 12, 2))  # metade do dia 30 (lançado no dia inteiro)
    assert meio_dia["Pasto Zero"] == pytest.approx(17.0) and "Pasto Verde 20" not in meio_dia
