import { describe, it, expect } from 'vitest';
import { parseConvocationList } from '../utils/whatsappParser';

const parse = (text: string) => parseConvocationList(text);
const pairs = (text: string) => parse(text).lines.map(l => [l.name, l.code]);

describe('parseConvocationList', () => {
  it('lê "Nome Código" simples', () => {
    expect(pairs('João 7\nZé 12')).toEqual([['João', '7'], ['Zé', '12']]);
  });

  it('ignora a numeração do início da linha', () => {
    expect(pairs('1 - João 7\n2. Zé 12\n3) Pedro 3')).toEqual([['João', '7'], ['Zé', '12'], ['Pedro', '3']]);
  });

  it('prioriza o número entre asteriscos', () => {
    expect(pairs('1 - João *7* chega 20 min atrasado')).toEqual([['João', '7']]);
  });

  it('ignora valores em dinheiro e créditos', () => {
    expect(pairs('João 7 pagou R$ 20')).toEqual([['João', '7']]);
    expect(pairs('Zé 12 tem 5 créditos')).toEqual([['Zé', '12']]);
    expect(pairs('Pedro 3 20,00')).toEqual([['Pedro', '3']]);
  });

  it('remove emojis e formatação do nome', () => {
    expect(pairs('⚽ _João_ 7 ✅')).toEqual([['João', '7']]);
  });

  it('para de ler a partir da seção de goleiros', () => {
    const r = parse('João 7\nGoleiros\nCarlos 99');
    expect(r.lines.map(l => l.name)).toEqual(['João']);
    expect(r.discardedLines).toEqual(['Goleiros', 'Carlos 99']);
  });

  it('descarta cabeçalhos, avisos e linhas sem código', () => {
    const r = parse('Pelada de hoje 20h\nPix: 123\nSó o nome\n\nJoão 7');
    expect(r.lines.map(l => l.name)).toEqual(['João']);
    expect(r.discardedLines).toHaveLength(3);
  });

  it('gera ids únicos por linha', () => {
    const ids = parse('A 1\nB 2\nC 3').lines.map(l => l.id);
    expect(new Set(ids).size).toBe(3);
  });
});
