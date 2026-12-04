"""Exportação do histórico de um equipamento para Excel (.xlsx): uma planilha (aba) por grandeza.

`gerar_planilha` é pura (não acessa o banco): recebe as séries já lidas, com `ts_utc` em UTC ingênuo, e
devolve os bytes do arquivo. Datas e horas na planilha ficam no fuso de exibição (America/Araguaina).
"""
from __future__ import annotations

import io
import re
from dataclasses import dataclass, field
from datetime import date, datetime

from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell
from openpyxl.styles import Font

from comum.tempo import para_local

LIMITE_NOME_ABA = 31
PROIBIDOS_ABA = re.compile(r"[\[\]:*?/\\]")
FORMATO_DATA = "dd/mm/yyyy hh:mm:ss"


@dataclass
class Serie:
    grandeza: str
    descricao: str
    unidade: str
    linhas: list[tuple[datetime, float | None, str]] = field(default_factory=list)  # (ts_utc, valor, qualidade)


def nomes_abas(grandezas: list[str]) -> list[str]:
    """Nome de aba válido e único para cada grandeza (até 31 caracteres; repetido ganha ~2, ~3...)."""
    usados: set[str] = set()
    saida = []
    for g in grandezas:
        base = PROIBIDOS_ABA.sub("_", g)[:LIMITE_NOME_ABA] or "dados"
        nome, n = base, 1
        while nome.lower() in usados:
            n += 1
            suf = f"~{n}"
            nome = base[: LIMITE_NOME_ABA - len(suf)] + suf
        usados.add(nome.lower())
        saida.append(nome)
    return saida


def nome_arquivo(dispositivo: str, inicio: date, fim: date) -> str:
    seguro = re.sub(r"[^A-Za-z0-9_.-]+", "_", dispositivo).strip("_") or "equipamento"
    return f"{seguro}_{inicio:%Y%m%d}_{fim:%Y%m%d}.xlsx"


def gerar_planilha(equipamento: str, series: list[Serie], inicio: date, fim: date) -> bytes:
    """`equipamento`: texto do cabeçalho (nome · modelo · local). `inicio`/`fim`: datas locais (fim inclusive)."""
    wb = Workbook(write_only=True)
    negrito = Font(bold=True)

    def cel(ws, v, bold=False, fmt=None):
        c = WriteOnlyCell(ws, value=v)
        if bold:
            c.font = negrito
        if fmt:
            c.number_format = fmt
        return c

    for nome, s in zip(nomes_abas([x.grandeza for x in series]), series):
        ws = wb.create_sheet(nome)
        ws.column_dimensions["A"].width = 22
        ws.column_dimensions["B"].width = 18
        ws.column_dimensions["C"].width = 14
        ws.freeze_panes = "A8"
        desc = s.descricao if s.descricao and s.descricao != s.grandeza else ""
        for rot, val in (("Equipamento", equipamento), ("Grandeza", f"{desc} ({s.grandeza})" if desc else s.grandeza),
                         ("Unidade", s.unidade or "—"), ("Período", f"{inicio:%d/%m/%Y} a {fim:%d/%m/%Y}"),
                         ("Horário", "America/Araguaina (UTC−3)")):
            ws.append([cel(ws, rot, True), val])
        ws.append([])
        ws.append([cel(ws, "Data/hora (local)", True), cel(ws, f"Valor ({s.unidade})" if s.unidade else "Valor", True), cel(ws, "Qualidade", True)])
        if not s.linhas:
            ws.append(["Sem leituras no período"])
        for ts, valor, qualidade in s.linhas:
            ws.append([cel(ws, para_local(ts).replace(tzinfo=None), fmt=FORMATO_DATA), valor, qualidade])
    if not series:
        wb.create_sheet("vazio").append(["Nenhuma grandeza selecionada"])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
