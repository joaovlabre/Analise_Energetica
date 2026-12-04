"""Planejamento da gravação da relação de TC no WAGO 2857-570/024-005 (lógica pura, sem porta serial)."""
import pytest

from ferramentas.configurar_wago_tc import (
    ErroConfiguracao, divisor_da_rtc, planejar, planejar_sobrecorrente, regs_para_float32,
)


def test_divisor_da_rtc():
    assert divisor_da_rtc("1000/5") == 200
    assert divisor_da_rtc("800/5") == 160
    assert divisor_da_rtc("5/5") == 1
    for invalida in ("1000/3", "20000/5", "abc", "0/5", "1000"):
        with pytest.raises(ErroConfiguracao):
            divisor_da_rtc(invalida)


def test_planejar_fases_mantem_outros_bits():
    plano = planejar(0x0140, 200, neutro=False)  # bits 6 e 8 já usados por outra configuração
    assert plano == {0x58: 200, 0x59: 200, 0x5A: 200, 0x4E: 0x7140}


def test_planejar_com_neutro():
    plano = planejar(0x0000, 200, neutro=True)
    assert plano[0x5B] == 200 and plano[0x4E] == 0xF000


def test_desligar_volta_ao_padrao():
    plano = planejar(0xF140, 1, neutro=False)
    assert plano == {0x58: 1, 0x59: 1, 0x5A: 1, 0x5B: 1, 0x4E: 0x0140}


def test_divisor_fora_da_faixa():
    with pytest.raises(ErroConfiguracao):
        planejar(0, 2501, neutro=False)


def test_planejar_sobrecorrente():
    regs = planejar_sobrecorrente(1100)
    assert regs == [0x4489, 0x8000] * 3
    assert regs_para_float32([0x40B0, 0x0000]) == 5.5  # lido em campo antes da mudança
    assert planejar_sobrecorrente(0) == [0, 0] * 3
    with pytest.raises(ErroConfiguracao):
        planejar_sobrecorrente(100001)
