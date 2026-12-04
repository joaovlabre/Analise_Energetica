"""Grava a relação de TC no módulo WAGO 2857-570/024-005 pelo Modbus (ferramenta PONTUAL de ESCRITA).

O coletor é somente leitura; esta ferramenta existe porque o módulo não tem display e não temos o
cabo 750-923 do software da WAGO. Ela só escreve os parâmetros da relação de TC (manual v2.0.0, 4.7.2):
  - Parâmetro 7 a 10 (0x0058..0x005B, UINT16): divisor da relação do TC em L1, L2, L3 e N (1 a 2500)
  - Parâmetro 2 (0x004E, UINT16): bits 12..15 ativam a relação em L1, L2, L3 e N (os demais bits são mantidos)
e, com --sobrecorrente, o limite de sobrecorrente por fase (manual 4.7.2, tabelas 45 a 47):
  - Parâmetros 17 a 19 (0x006A, 0x006C, 0x006E, FLOAT32 big-endian): limite em A, comparado com a corrente
    já multiplicada pela relação de TC (0 = alarme desligado; máx. 100000 A). Acima dele o LED ERR pisca e a
    saída DO atua; a palavra de status marca os bits 4/7/10.

Uso:
  python -m ferramentas.configurar_wago_tc --config config/local/dispositivos.yaml --dispositivo WAGO_TR04 --rtc 1000/5
      -> SIMULAÇÃO: lê e mostra o que seria gravado, sem escrever nada
  python -m ferramentas.configurar_wago_tc ... --rtc 1000/5 --aplicar
      -> grava (FC 16), relê e confere
  python -m ferramentas.configurar_wago_tc ... --desligar --aplicar
      -> volta ao padrão de fábrica da relação (divisores = 1, bits 12..15 = 0)
  python -m ferramentas.configurar_wago_tc ... --sobrecorrente 1100 [--aplicar]
      -> limite de sobrecorrente de L1, L2 e L3 (A, no primário)

Cada gravação fica registrada em relatorios/saida/escritas_wago.log (antes/depois).
"""
from __future__ import annotations

import argparse
import asyncio
import struct
import sys
from datetime import datetime
from fractions import Fraction
from pathlib import Path

from pymodbus import FramerType
from pymodbus.client import AsyncModbusSerialClient, AsyncModbusTcpClient

from comum.config import Barramento, carregar_config

RAIZ = Path(__file__).resolve().parents[1]
LOG = RAIZ / "relatorios" / "saida" / "escritas_wago.log"

PRODUTO_ID = 0x36           # byte alto do registro de identificação (holding 0x0000) do 2857-570/024-005
REG_IDENTIFICACAO = 0x0000
REG_PARAMETRO_2 = 0x004E    # bits 12..15 = relação de TC ativa em L1, L2, L3, N
REG_DIVISOR_L1 = 0x0058     # 0x0058..0x005A = L1..L3, 0x005B = N
BITS_FASES = 0x7000
BIT_NEUTRO = 0x8000
DIVISOR_MAX = 2500
REG_SOBRECORRENTE_L1 = 0x006A   # 0x006A, 0x006C, 0x006E = L1, L2, L3 (FLOAT32, 2 registradores cada)
SOBRECORRENTE_MAX_A = 100000.0


class ErroConfiguracao(ValueError):
    pass


def divisor_da_rtc(rtc: str) -> int:
    """'1000/5' -> 200. A relação precisa dar um inteiro entre 1 e 2500 (limite do módulo)."""
    try:
        prim, sec = (Fraction(x.strip().replace(",", ".")) for x in rtc.split("/"))
    except ValueError as e:
        raise ErroConfiguracao(f"RTC inválida: {rtc!r} (use primário/secundário, ex.: 1000/5)") from e
    if prim <= 0 or sec <= 0:
        raise ErroConfiguracao(f"RTC inválida: {rtc!r}")
    rel = prim / sec
    if rel.denominator != 1:
        raise ErroConfiguracao(f"RTC {rtc} = {float(rel):g}: o módulo só aceita divisor inteiro")
    if not 1 <= rel <= DIVISOR_MAX:
        raise ErroConfiguracao(f"RTC {rtc} = {rel}: fora da faixa do módulo (1 a {DIVISOR_MAX})")
    return int(rel)


def planejar(parametro_2_atual: int, divisor: int, neutro: bool) -> dict[int, int]:
    """Registradores a gravar {endereço: valor}. Mantém os bits do parâmetro 2 que não são da relação de TC."""
    if not 1 <= divisor <= DIVISOR_MAX:
        raise ErroConfiguracao(f"divisor {divisor} fora da faixa 1 a {DIVISOR_MAX}")
    bits = BITS_FASES | (BIT_NEUTRO if neutro else 0)
    if divisor == 1:  # desligar: volta ao 1:1 de fábrica nas fases e no neutro
        novo_p2 = parametro_2_atual & ~(BITS_FASES | BIT_NEUTRO) & 0xFFFF
        divisores = {REG_DIVISOR_L1 + k: 1 for k in range(4)}
    else:
        novo_p2 = (parametro_2_atual | bits) & 0xFFFF
        divisores = {REG_DIVISOR_L1 + k: divisor for k in range(4 if neutro else 3)}
    return {**divisores, REG_PARAMETRO_2: novo_p2}


def float32_para_regs(valor: float) -> list[int]:
    alto, baixo = struct.unpack(">HH", struct.pack(">f", valor))
    return [alto, baixo]


def regs_para_float32(regs: list[int]) -> float:
    return struct.unpack(">f", struct.pack(">HH", regs[0], regs[1]))[0]


def planejar_sobrecorrente(limite_a: float) -> list[int]:
    """Registradores (6) a gravar a partir de 0x006A: o mesmo limite em L1, L2 e L3. 0 desliga o alarme."""
    if not 0 <= limite_a <= SOBRECORRENTE_MAX_A:
        raise ErroConfiguracao(f"limite de sobrecorrente {limite_a:g} A fora da faixa 0 a {SOBRECORRENTE_MAX_A:g} A")
    return float32_para_regs(float(limite_a)) * 3


def _cliente(b: Barramento):
    comum = dict(timeout=max(b.timeout_s, 1.0), retries=2, name=b.nome)
    if b.tipo == "serial":
        return AsyncModbusSerialClient(b.porta, framer=FramerType.RTU, baudrate=b.baudrate, parity=b.paridade,
                                       bytesize=b.bits_dados, stopbits=b.bits_parada, **comum)
    framer = FramerType.SOCKET if b.tipo == "tcp" else FramerType.RTU
    return AsyncModbusTcpClient(b.host, port=b.porta_tcp, framer=framer, **comum)


async def _ler(cli, endereco: int, quantidade: int, unidade: int) -> list[int]:
    rr = await cli.read_holding_registers(endereco, count=quantidade, device_id=unidade)
    if rr.isError():
        raise ErroConfiguracao(f"leitura de 0x{endereco:04X} recusada: {rr}")
    return list(rr.registers)


async def _estado(cli, unidade: int) -> dict[int, int]:
    p2 = (await _ler(cli, REG_PARAMETRO_2, 1, unidade))[0]
    div = await _ler(cli, REG_DIVISOR_L1, 4, unidade)
    return {REG_PARAMETRO_2: p2, **{REG_DIVISOR_L1 + k: v for k, v in enumerate(div)}}


def _mostrar(titulo: str, estado: dict[int, int]) -> None:
    p2 = estado[REG_PARAMETRO_2]
    nomes = ["L1", "L2", "L3", "N"]
    ativos = [n for k, n in enumerate(nomes) if p2 & (1 << (12 + k))]
    print(f"{titulo}: parâmetro 2 = 0x{p2:04X} (relação de TC ativa em: {', '.join(ativos) or 'nenhuma'})")
    print("   divisores: " + "  ".join(f"{n}={estado[REG_DIVISOR_L1 + k]}" for k, n in enumerate(nomes)))


async def _sobrecorrente(cli, args, disp, bar, unidade) -> int:
    regs = planejar_sobrecorrente(args.sobrecorrente)
    def mostrar(titulo, r):
        print(f"{titulo}: limite de sobrecorrente  " + "  ".join(
            f"L{k + 1}={regs_para_float32(r[2 * k:2 * k + 2]):g} A" for k in range(3)))
    antes = await _ler(cli, REG_SOBRECORRENTE_L1, 6, unidade)
    mostrar("Atual   ", antes)
    mostrar("Gravaria" if not args.aplicar else "Gravando", regs)
    if antes == regs:
        print("Nada a mudar: o módulo já está assim.")
        return 0
    if not args.aplicar:
        print("\nSIMULAÇÃO: nada foi gravado. Repita com --aplicar para gravar.")
        return 0
    rr = await cli.write_registers(REG_SOBRECORRENTE_L1, regs, device_id=unidade)
    if rr.isError():
        print(f"ERRO ao gravar o limite de sobrecorrente: {rr}")
        return 4
    lido = await _ler(cli, REG_SOBRECORRENTE_L1, 6, unidade)
    mostrar("Relido  ", lido)
    ok = lido == regs
    LOG.parent.mkdir(parents=True, exist_ok=True)
    with LOG.open("a", encoding="utf-8") as f:
        f.write(f"{datetime.now().isoformat(timespec='seconds')} {disp.nome} {bar.nome} id {unidade} "
                f"sobrecorrente antes={[round(regs_para_float32(antes[i:i + 2]), 3) for i in (0, 2, 4)]} "
                f"depois={[round(regs_para_float32(lido[i:i + 2]), 3) for i in (0, 2, 4)]} {'OK' if ok else 'DIVERGENTE'}\n")
    print("Gravação conferida." if ok else "ATENÇÃO: a releitura não bate com o que foi gravado.")
    print(f"Registro: {LOG}")
    return 0 if ok else 5


async def executar(args) -> int:
    cfg = carregar_config(args.config)
    disp = cfg.dispositivo(args.dispositivo)
    bar = cfg.barramento(disp.barramento)
    unidade = disp.endereco_modbus
    divisor = None if args.sobrecorrente is not None else (1 if args.desligar else divisor_da_rtc(args.rtc))

    cli = _cliente(bar)
    if not await cli.connect():
        print(f"ERRO: não foi possível abrir {bar.porta or bar.host}")
        return 2
    try:
        ident = (await _ler(cli, REG_IDENTIFICACAO, 1, unidade))[0]
        if ident >> 8 != PRODUTO_ID:
            print(f"ERRO: ID {unidade} não é um WAGO 2857-570/024-005 (identificação 0x{ident:04X}, esperado 0x36xx). Nada foi gravado.")
            return 3
        print(f"{disp.nome} via {bar.nome} ID {unidade}: WAGO 2857-570/024-005, firmware {ident & 0xFF}")
        if args.sobrecorrente is not None:
            return await _sobrecorrente(cli, args, disp, bar, unidade)
        antes = await _estado(cli, unidade)
        _mostrar("Atual   ", antes)
        plano = planejar(antes[REG_PARAMETRO_2], divisor, args.neutro)
        depois_previsto = {**antes, **plano}
        _mostrar("Gravaria" if not args.aplicar else "Gravando", depois_previsto)
        if plano.items() <= antes.items():
            print("Nada a mudar: o módulo já está assim.")
            return 0
        if not args.aplicar:
            print("\nSIMULAÇÃO: nada foi gravado. Repita com --aplicar para gravar.")
            return 0

        # 1) divisores (FC 16, um bloco), 2) bits de ativação no parâmetro 2
        regs_div = sorted(k for k in plano if k != REG_PARAMETRO_2)
        rr = await cli.write_registers(regs_div[0], [plano[k] for k in regs_div], device_id=unidade)
        if rr.isError():
            print(f"ERRO ao gravar os divisores: {rr}. Parâmetro 2 não foi alterado.")
            return 4
        rr = await cli.write_registers(REG_PARAMETRO_2, [plano[REG_PARAMETRO_2]], device_id=unidade)
        if rr.isError():
            print(f"ERRO ao gravar o parâmetro 2: {rr}")
            return 4

        lido = await _estado(cli, unidade)
        _mostrar("Relido  ", lido)
        ok = all(lido[k] == v for k, v in plano.items())
        LOG.parent.mkdir(parents=True, exist_ok=True)
        with LOG.open("a", encoding="utf-8") as f:
            f.write(f"{datetime.now().isoformat(timespec='seconds')} {disp.nome} {bar.nome} id {unidade} "
                    f"rtc={'desligada' if args.desligar else args.rtc} neutro={args.neutro} "
                    f"antes={ {hex(k): v for k, v in antes.items()} } depois={ {hex(k): v for k, v in lido.items()} } "
                    f"{'OK' if ok else 'DIVERGENTE'}\n")
        print("Gravação conferida." if ok else "ATENÇÃO: a releitura não bate com o que foi gravado.")
        print(f"Registro: {LOG}")
        return 0 if ok else 5
    finally:
        cli.close()


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config", required=True)
    ap.add_argument("--dispositivo", required=True)
    grupo = ap.add_mutually_exclusive_group(required=True)
    grupo.add_argument("--rtc", help="relação do TC, ex.: 1000/5")
    grupo.add_argument("--desligar", action="store_true", help="volta a relação ao 1:1 de fábrica")
    grupo.add_argument("--sobrecorrente", type=float, help="limite de sobrecorrente em L1, L2 e L3 (A no primário; 0 desliga)")
    ap.add_argument("--neutro", action="store_true", help="aplica a relação também ao TC do neutro")
    ap.add_argument("--aplicar", action="store_true", help="grava de verdade (sem isto é só simulação)")
    args = ap.parse_args(argv)
    try:
        return asyncio.run(executar(args))
    except ErroConfiguracao as e:
        print(f"ERRO: {e}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
