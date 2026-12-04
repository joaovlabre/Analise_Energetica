"""Exportação para Excel: uma aba por grandeza (função pura)."""
import io
from datetime import date, datetime

from openpyxl import load_workbook

from api.exportacao import Serie, gerar_planilha, nome_arquivo, nomes_abas


def test_uma_aba_por_grandeza_com_hora_local():
    series = [
        Serie("potencia_ativa_total", "Potência ativa total", "kW",
              [(datetime(2026, 12, 3, 13, 0), 120.5, "ok"), (datetime(2026, 12, 3, 13, 1), 121.0, "timeout")]),
        Serie("corrente_n", "", "A", []),
    ]
    wb = load_workbook(io.BytesIO(gerar_planilha("MED · MMW02 · TR-04", series, date(2026, 12, 3), date(2026, 12, 3))))
    assert wb.sheetnames == ["potencia_ativa_total", "corrente_n"]
    ws = wb["potencia_ativa_total"]
    assert ws["B1"].value == "MED · MMW02 · TR-04"
    assert ws["B2"].value == "Potência ativa total (potencia_ativa_total)"
    assert ws["B4"].value == "03/12/2026 a 03/12/2026"
    assert ws["B7"].value == "Valor (kW)"
    assert ws["A8"].value == datetime(2026, 12, 3, 10, 0)  # UTC-3
    assert (ws["B8"].value, ws["C9"].value) == (120.5, "timeout")
    vazia = wb["corrente_n"]
    assert vazia["B2"].value == "corrente_n" and vazia["A8"].value == "Sem leituras no período"


def test_nomes_de_aba_validos_e_unicos():
    longo = "x" * 40
    assert nomes_abas([longo, longo, "a/b"]) == ["x" * 31, "x" * 29 + "~2", "a_b"]
    assert nome_arquivo("SIM WEG/MMW02", date(2026, 12, 1), date(2026, 12, 4)) == "SIM_WEG_MMW02_20261201_20261204.xlsx"
