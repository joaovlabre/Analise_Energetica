"""Diagramas unifilares definidos em YAML (fase atual: montados em configuração, sem editor).

Nada de potência, tensão ou medidor fixo no código: tudo vem do arquivo do diagrama.
Valor desconhecido fica nulo e aparece como "a definir" na tela.
"""
from __future__ import annotations

from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, Field

from comum.config import Config


class LinhaFases(BaseModel):
    """Linha da tabela compacta ao lado do ícone: uma grandeza por fase, na ordem A, B, C."""
    rotulo: str
    grandezas: list[str] = Field(min_length=3, max_length=3)
    casas: int = 2  # casas decimais na tela


class MedidorDiagrama(BaseModel):
    dispositivo: str  # nome do dispositivo em dispositivos.yaml
    icone: Literal["schneider_em3261", "weg_mmw02", "schneider_apf", "schneider_vpl12", "generico"] = "generico"
    grandeza: str = "potencia_ativa_total"
    unidade_exibicao: str | None = None  # ex.: W (converte de kW só na tela); o valor fica sempre ao lado do ícone
    # se preenchida, a caixa ao lado do ícone mostra uma tabela A/B/C (fonte menor) em vez do valor único
    fases: list[LinhaFases] = Field(default_factory=list)


class FiltroDiagrama(MedidorDiagrama):
    # true = o filtro usa o mesmo TC do medidor do trafo (secundário em série nos dois aparelhos)
    tc_do_medidor: bool = False


class BancoCapacitoresDiagrama(MedidorDiagrama):
    """Banco de capacitores automático no secundário, com o controlador de FP como equipamento do diagrama."""
    fase_tc: Literal["A", "B", "C"] = "A"  # o controlador mede a corrente de uma fase só (TC próprio)
    estagios: int | None = None  # saídas do controlador (VL12 = 12)
    potencia_kvar: float | None = None  # potência total do banco; nulo = "a definir"


class Transformador(BaseModel):
    nome: str
    area: str | None = None  # área / fábrica que o trafo alimenta (ex.: Ruminantes), mostrada abaixo do nome
    potencia_kva: float | None = None
    tensao_primaria_kv: float | None = None
    tensao_secundaria_kv: float | None = None  # entre fases
    tensao_secundaria_fn_kv: float | None = None  # fase-neutro
    impedancia_pct: float | None = None
    ligacao: str | None = None  # grupo de ligação (ex.: Dyn1)
    corrente_nominal_primaria_a: float | None = None
    medidor: MedidorDiagrama | None = None
    # filtro ativo de harmônicos (ou outro equipamento em derivação) ligado no secundário
    filtro: FiltroDiagrama | None = None
    banco_capacitores: BancoCapacitoresDiagrama | None = None


class Barra(BaseModel):
    nome: str
    tensao_kv: float | None = None


class Diagrama(BaseModel):
    slug: str
    nome: str
    descricao: str | None = None
    entrada: str | None = None  # rótulo da alimentação da barra
    barra: Barra
    transformadores: list[Transformador] = Field(default_factory=list)


def carregar_diagramas(cfg: Config) -> list[Diagrama]:
    nomes = {d.nome for d in cfg.dispositivos}
    saida: list[Diagrama] = []
    for caminho in cfg.diagramas:
        with Path(caminho).open(encoding="utf-8") as f:
            d = Diagrama.model_validate(yaml.safe_load(f))
        for t in d.transformadores:
            for papel, eq in (("medidor", t.medidor), ("filtro", t.filtro), ("banco_capacitores", t.banco_capacitores)):
                if eq and eq.dispositivo not in nomes:
                    raise ValueError(f"diagrama '{d.slug}': {t.nome} usa o {papel} '{eq.dispositivo}', que não está em dispositivos")
            if t.filtro and t.filtro.tc_do_medidor and not t.medidor:
                raise ValueError(f"diagrama '{d.slug}': {t.nome} tem filtro com tc_do_medidor, mas não tem medidor")
        if any(x.slug == d.slug for x in saida):
            raise ValueError(f"diagrama '{d.slug}' duplicado")
        saida.append(d)
    return saida
