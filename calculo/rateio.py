"""Rateio de energia de uma linha entre os produtos fabricados (funções puras).

Critério desta fase: proporcional às toneladas de cada produto no período (mesmo kWh/t para todos).
A energia do período vem da diferença do totalizador (nunca de integração de kW).
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime

from calculo.kpi import RegistroProducao, producao_na_janela


@dataclass(frozen=True)
class LancamentoProduto:
    produto: str | None
    inicio: datetime
    fim: datetime
    quantidade_t: float


@dataclass(frozen=True)
class ParcelaRateio:
    produto: str
    quantidade_t: float
    participacao: float  # fração da produção total (0..1)
    energia_kwh: float
    kwh_t: float
    custo: float | None  # R$ (None enquanto o preço do kWh não for informado)


SEM_PRODUTO = "(sem produto)"


def producao_por_produto(lancamentos: list[LancamentoProduto], inicio: datetime, fim: datetime) -> dict[str, float]:
    """Toneladas por produto em [inicio, fim); lançamento que cruza a janela entra proporcional à sobreposição."""
    total: dict[str, float] = defaultdict(float)
    for l in lancamentos:
        t = producao_na_janela([RegistroProducao(l.inicio, l.fim, l.quantidade_t)], inicio, fim)
        if t > 0:
            total[l.produto or SEM_PRODUTO] += t
    return dict(total)


def energia_por_totalizador(valor_inicio: float | None, valor_fim: float | None) -> float | None:
    """Energia entre duas leituras do totalizador. None sem leitura ou se o totalizador diminuiu (reset/troca)."""
    if valor_inicio is None or valor_fim is None or valor_fim < valor_inicio:
        return None
    return valor_fim - valor_inicio


def ratear_proporcional(energia_kwh: float, producao_t: dict[str, float], preco_kwh: float | None = None) -> list[ParcelaRateio]:
    """Divide a energia entre os produtos na proporção das toneladas. Ordem: maior produção primeiro."""
    total_t = sum(producao_t.values())
    if total_t <= 0:
        return []
    kwh_t = energia_kwh / total_t
    saida = []
    for produto, t in sorted(producao_t.items(), key=lambda kv: (-kv[1], kv[0])):
        energia = energia_kwh * t / total_t
        saida.append(ParcelaRateio(produto, t, t / total_t, energia, kwh_t, energia * preco_kwh if preco_kwh is not None else None))
    return saida
