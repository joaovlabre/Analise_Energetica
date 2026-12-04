"""Demanda e energia por posto tarifário (ponta / fora de ponta) a partir da energia por intervalo.

Funções puras: recebem os intervalos já lidos de `energia_intervalo` (energia ativa e reativa importadas,
consumo = diferença do totalizador) e devolvem as séries do dia (intervalos de 15 min e horas) ou do mês
(dias) e o resumo do período. Demanda de um intervalo = energia do intervalo × 60 / duração em minutos.

Reativo excedente (por intervalo): parte da energia reativa acima da permitida para o FP de referência,
max(0, kvarh − kWh × tg(arccos FP_ref)). Intervalo com FP baixo: kvarh > kWh × tg(arccos FP_ref).
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import date, datetime, timedelta

from comum.config import PostosTarifarios
from comum.tempo import para_local


@dataclass(frozen=True)
class Intervalo:
    inicio_utc: datetime
    minutos: int
    consumo: float
    qualidade: str = "ok"


def tg_referencia(fp_ref: float) -> float:
    """kvar permitido por kW para o FP de referência (0,92 -> 0,426)."""
    return math.tan(math.acos(fp_ref))


def _juntar(ativa: list[Intervalo], reativa: list[Intervalo]):
    """Intervalos por início (UTC), com kWh e kvarh (None quando a grandeza não tem o intervalo)."""
    chaves: dict[datetime, dict] = {}
    for nome, lista in (("kwh", ativa), ("kvarh", reativa)):
        for i in lista:
            c = chaves.setdefault(i.inicio_utc, {"inicio_utc": i.inicio_utc, "minutos": i.minutos, "kwh": None, "kvarh": None, "estimado": False})
            c[nome] = i.consumo
            c["estimado"] = c["estimado"] or i.qualidade != "ok"
    return [chaves[k] for k in sorted(chaves)]


def _posto(postos: PostosTarifarios | None, inicio_local: datetime) -> str:
    return "ponta" if postos is not None and postos.eh_ponta(inicio_local) else "fora_ponta"


def _resumo(linhas: list[dict], tg: float) -> dict:
    r = {"energia_ativa": {"fora_ponta": 0.0, "ponta": 0.0}, "energia_reativa": {"fora_ponta": 0.0, "ponta": 0.0},
         "demanda_ativa_max": {"fora_ponta": None, "ponta": None}, "demanda_reativa_max": {"fora_ponta": None, "ponta": None},
         "reativo_excedente_kvarh": 0.0, "intervalos": len(linhas), "intervalos_fp_baixo": 0, "horas": 0.0}
    for l in linhas:
        p, h = l["posto"], l["minutos"] / 60
        r["horas"] += h
        if l["kwh"] is not None:
            r["energia_ativa"][p] += l["kwh"]
            d = r["demanda_ativa_max"][p]
            r["demanda_ativa_max"][p] = l["kw"] if d is None else max(d, l["kw"])
        if l["kvarh"] is not None:
            r["energia_reativa"][p] += l["kvarh"]
            d = r["demanda_reativa_max"][p]
            r["demanda_reativa_max"][p] = l["kvar"] if d is None else max(d, l["kvar"])
        if l["kwh"] is not None and l["kvarh"] is not None:
            permitido = max(l["kwh"], 0.0) * tg
            r["reativo_excedente_kvarh"] += max(0.0, l["kvarh"] - permitido)
            if l["kvarh"] > permitido:
                r["intervalos_fp_baixo"] += 1
    ea = sum(r["energia_ativa"].values())
    eq = sum(r["energia_reativa"].values())
    dmax = max((v for v in r["demanda_ativa_max"].values() if v is not None), default=None)
    r["fator_carga"] = ea / (dmax * r["horas"]) if dmax and r["horas"] else None
    r["fp_medio"] = ea / math.hypot(ea, eq) if ea > 0 else None
    return r


def calcular(ativa: list[Intervalo], reativa: list[Intervalo], postos: PostosTarifarios | None, fp_ref: float,
             periodo: str, inicio_local: date) -> dict:
    """Séries e resumo do dia (`periodo='dia'`) ou do mês (`'mes'`) que começa em `inicio_local`.

    Os intervalos já devem estar filtrados para o período. Datas e horas da saída em horário local.
    """
    if periodo not in ("dia", "mes"):
        raise ValueError("período deve ser 'dia' ou 'mes'")
    tg = tg_referencia(fp_ref)
    linhas = []
    for l in _juntar(ativa, reativa):
        loc = para_local(l["inicio_utc"])
        fator = 60 / l["minutos"]
        linhas.append({**l, "local": loc, "posto": _posto(postos, loc.replace(tzinfo=None)),
                       "kw": l["kwh"] * fator if l["kwh"] is not None else None,
                       "kvar": l["kvarh"] * fator if l["kvarh"] is not None else None,
                       "kvarh_permitido": max(l["kwh"], 0.0) * tg if l["kwh"] is not None else None})
    saida = {"periodo": periodo, "inicio": inicio_local.isoformat(), "fp_referencia": fp_ref,
             "postos_configurados": postos is not None, "resumo": _resumo(linhas, tg)}
    if periodo == "dia":
        saida["intervalos"] = [dict(inicio=l["local"].isoformat(), kw=l["kw"], kvar=l["kvar"], kvar_permitido=l["kvarh_permitido"] * 60 / l["minutos"] if l["kvarh_permitido"] is not None else None,
                                    posto=l["posto"], estimado=l["estimado"]) for l in linhas]
        horas = {}
        for l in linhas:
            h = horas.setdefault(l["local"].hour, {"hora": l["local"].hour, "kwh": 0.0, "kvarh": 0.0, "kvarh_permitido": 0.0, "posto": l["posto"], "n": 0})
            h["kwh"] += l["kwh"] or 0.0
            h["kvarh"] += l["kvarh"] or 0.0
            h["kvarh_permitido"] += l["kvarh_permitido"] or 0.0
            h["n"] += 1
            if l["posto"] == "ponta":
                h["posto"] = "ponta"
        saida["horas"] = [horas[k] for k in sorted(horas)]
    else:
        dias = {}
        for l in linhas:
            d = dias.setdefault(l["local"].date(), [])
            d.append(l)
        saida["dias"] = []
        for dia in sorted(dias):
            r = _resumo(dias[dia], tg)
            saida["dias"].append(dict(dia=dia.isoformat(), energia_ativa=r["energia_ativa"], energia_reativa=r["energia_reativa"],
                                      demanda_ativa_max=r["demanda_ativa_max"], demanda_reativa_max=r["demanda_reativa_max"],
                                      kvarh_permitido=sum(l["kvarh_permitido"] or 0.0 for l in dias[dia]), intervalos=r["intervalos"]))
    return saida


def limites_periodo(periodo: str, dia_local: date) -> tuple[date, date]:
    """Primeiro dia e dia seguinte ao último do período que contém `dia_local` (horário local)."""
    if periodo == "dia":
        return dia_local, dia_local + timedelta(days=1)
    ini = dia_local.replace(day=1)
    fim = (ini + timedelta(days=32)).replace(day=1)
    return ini, fim
