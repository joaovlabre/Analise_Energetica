"""Avaliação de alarmes por limite (lógica pura, sem banco).

Cada (regra, grandeza) de um dispositivo tem uma máquina de estados:
  normal --(violando por atraso_s seguidos)--> ativo --(normalizado por atraso_s seguidos)--> normal
Leitura sem dado (None) ou com qualidade diferente de 'ok' não conta para nenhum lado: zera as
contagens em andamento e mantém o estado (um alarme ativo continua ativo).
O início do alarme é o instante da primeira leitura violando; o fim, o da primeira leitura normalizada.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime

from comum.config import RegraAlarme


def violando(regra: RegraAlarme, valor: float) -> bool:
    if regra.condicao == "abaixo":
        return valor < regra.limite
    if regra.condicao == "acima":
        return valor > regra.limite
    return abs(valor) < regra.limite  # abs_abaixo


def normalizado(regra: RegraAlarme, valor: float) -> bool:
    """Fora da faixa de alarme com folga (histerese). Entre o limite e a histerese: nem viola nem normaliza."""
    if regra.condicao == "abaixo":
        return valor >= regra.limite + regra.histerese
    if regra.condicao == "acima":
        return valor <= regra.limite - regra.histerese
    return abs(valor) >= regra.limite + regra.histerese


def pior(regra: RegraAlarme, a: float | None, b: float) -> float:
    """O valor mais distante do normal entre a e b (para registrar o extremo do alarme)."""
    if a is None:
        return b
    if regra.condicao == "abaixo":
        return min(a, b)
    if regra.condicao == "acima":
        return max(a, b)
    return a if abs(a) <= abs(b) else b


@dataclass
class EstadoAlarme:
    ativo: bool = False
    alarme_id: int | None = None  # id no banco do alarme ativo
    ts_violacao: datetime | None = None  # primeira leitura violando (enquanto normal)
    valor_violacao: float | None = None
    ts_normal: datetime | None = None  # primeira leitura normalizada (enquanto ativo)
    extremo: float | None = None


@dataclass
class Transicao:
    tipo: str  # ativar | normalizar
    regra: RegraAlarme
    grandeza: str
    ts: datetime  # início (ativar) ou fim (normalizar) do alarme
    valor: float  # valor no início (ativar) ou no fim (normalizar)
    extremo: float | None
    alarme_id: int | None = None  # em 'normalizar': o alarme a fechar


def regras_do_dispositivo(regras: list[RegraAlarme], nome_dispositivo: str) -> list[RegraAlarme]:
    return [r for r in regras if r.dispositivos is None or nome_dispositivo in r.dispositivos]


class AvaliadorAlarmes:
    """Estados de alarme de um dispositivo."""

    def __init__(self, regras: list[RegraAlarme], grandezas_disponiveis: set[str]):
        # só os pares que o dispositivo pode medir
        self.pares = [(r, g) for r in regras for g in r.grandezas if g in grandezas_disponiveis]
        self.estados: dict[tuple[str, str], EstadoAlarme] = {(r.id, g): EstadoAlarme() for r, g in self.pares}

    @property
    def grandezas(self) -> set[str]:
        return {g for _, g in self.pares}

    def restaurar(self, regra_id: str, grandeza: str, alarme_id: int, extremo: float | None) -> bool:
        """Retoma um alarme que ficou ativo no banco (ex.: coletor reiniciado). False se a regra não existe mais."""
        est = self.estados.get((regra_id, grandeza))
        if est is None:
            return False
        est.ativo, est.alarme_id, est.extremo = True, alarme_id, extremo
        return True

    def avaliar(self, ts: datetime, leituras: dict[str, tuple[float | None, str]]) -> list[Transicao]:
        """leituras: grandeza -> (valor, qualidade). Devolve as transições ocorridas neste instante."""
        saida: list[Transicao] = []
        for regra, g in self.pares:
            if g not in leituras:
                continue
            valor, qualidade = leituras[g]
            est = self.estados[(regra.id, g)]
            if valor is None or qualidade != "ok" or (isinstance(valor, float) and not math.isfinite(valor)):
                est.ts_violacao = est.valor_violacao = est.ts_normal = None
                continue
            if not est.ativo:
                if violando(regra, valor):
                    if est.ts_violacao is None:
                        est.ts_violacao, est.valor_violacao, est.extremo = ts, valor, valor
                    else:
                        est.extremo = pior(regra, est.extremo, valor)
                    if (ts - est.ts_violacao).total_seconds() >= regra.atraso_s:
                        saida.append(Transicao("ativar", regra, g, est.ts_violacao, est.valor_violacao, est.extremo))
                        est.ativo, est.ts_normal = True, None
                        est.ts_violacao = est.valor_violacao = None
                else:
                    est.ts_violacao = est.valor_violacao = est.extremo = None
            else:
                if normalizado(regra, valor):
                    if est.ts_normal is None:
                        est.ts_normal = ts
                    if (ts - est.ts_normal).total_seconds() >= regra.atraso_s:
                        saida.append(Transicao("normalizar", regra, g, est.ts_normal, valor, est.extremo, est.alarme_id))
                        est.ativo, est.alarme_id, est.ts_normal, est.extremo = False, None, None, None
                else:
                    est.ts_normal = None
                    if violando(regra, valor):
                        est.extremo = pior(regra, est.extremo, valor)
        return saida
