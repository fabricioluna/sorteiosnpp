# O Show Não Pode Parar — Sorteador de Times

App web para sortear times equilibrados da pelada, com cadastro de atletas,
histórico de peladas e ranking (títulos, gols, cartões e presenças). Dados no Firebase Firestore.

## Rodar localmente

Pré-requisito: Node.js 20+

```bash
npm install
npm run dev       # http://localhost:3000
```

## Testes

```bash
npm test            # roda todos os testes uma vez
npm run test:watch  # roda de novo a cada alteração
```

Cobrem o sorteio (equilíbrio, tamanhos de time, campeões), o leitor de listas do WhatsApp, os
cálculos do ranking (salvar/corrigir/excluir pelada), o sorteio especial e a validação de backup.

## Build de produção

```bash
npm run build     # gera a pasta dist/
npm run preview   # serve o build em http://localhost:4173
```

## Páginas

- `/` — sorteio (colar lista do WhatsApp → conferir → classificar → grupos de nível → times)
  - **Confirmar Time do Dia** grava a pelada e dá presença aos jogadores escalados; depois disso, **Lançar Gols e Cartões** (pede a senha de admin) credita gols e cartões, com o campeão opcional
  - com 4 times, mostra a **Fase Inicial** (1x2, 3x4, 1x3, 2x4, 2x3, 1x4): o admin cadastra os placares e a classificação é ordenada por pontos (V 3, E 1, D 0), saldo, gols marcados e confronto direto
- `/?view=ranking` — ranking público (títulos, gols, cartões e presenças), com filtro de período (mês atual, ano ou datas escolhidas); presenças contam a partir de 01/01/2027
- Botão **Sorteio Especial** (tela inicial) — times e goleiros com quantidade de jogadores, times e estrelas (1 a 10) à escolha
  - o andamento fica salvo no aparelho por 24h (atualizar a página ou perder a conexão não perde nada); **Limpar Tudo** apaga
  - **Copiar link para conferência**: gera um link só de leitura (`/?view=confira#d=...`) com o resultado dentro do próprio link, sem banco de dados
- Botão **Admin** — cadastro, importação, peladas, revisão de níveis

## App instalável (PWA)

No celular, abra o site e use "Adicionar à tela inicial". O `dist/sw.js` é gerado no build a partir
de `pwa/sw.js`: as telas abrem mesmo sem internet (os dados continuam vindo ao vivo do Firestore).

## Estrutura

- `App.tsx` — fluxo do sorteio
- `components/` — telas (Admin, Ranking, Sorteio Especial, editor de pelada) e componentes de UI
- `utils/sorting.ts` — algoritmos de sorteio (5 jogadores por time; nº de times = jogadores ÷ 5)
- `utils/peladas.ts` — histórico de peladas (gravações em transações atômicas)
- `utils/peladaStats.ts` — cálculos do ranking, presenças e filtro de período, sem acesso ao banco (testados)
- `utils/matches.ts` — sequência da fase inicial e classificação por placares (testados)
- `utils/backup.ts` — exportar/restaurar o banco em JSON
- `utils/specialDraw.ts` — sorteio especial (times por estrelas e sorteio de goleiros); `specialStorage.ts` (cache de 24h) e `specialShare.ts` (link de conferência)
- `utils/database.ts` — jogadores
- `utils/whatsappParser.ts` — leitura tolerante das listas coladas do WhatsApp

## Regras do Firestore

As coleções usadas são `players` e `peladas`. As regras do projeto precisam permitir leitura e escrita nelas.

## Segurança

O acesso ao Admin é verificado só no navegador e o Firestore aceita escrita sem login.
Para proteger os dados de verdade é preciso ativar o Firebase Authentication e publicar
regras do Firestore que exijam login para alterar jogadores e peladas.
