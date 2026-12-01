# O Show Não Pode Parar — Sorteador de Times

App web para sortear times equilibrados da pelada, com cadastro de atletas, votação de nível,
histórico de peladas e ranking (títulos, gols e cartões). Dados no Firebase Firestore.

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
cálculos do ranking (salvar/corrigir/excluir pelada), a votação e a validação de backup.

## Build de produção

```bash
npm run build     # gera a pasta dist/
npm run preview   # serve o build em http://localhost:4173
```

## Páginas

- `/` — sorteio (colar lista do WhatsApp → conferir → classificar → grupos de nível → times)
- `/?view=ranking` — ranking público
- `/?view=votacao&t=<código>` — votação pelo link pessoal de cada jogador (gerado no Admin)
- Botão **Admin** — cadastro, importação, peladas, revisão de níveis

## App instalável (PWA)

No celular, abra o site e use "Adicionar à tela inicial". O `dist/sw.js` é gerado no build a partir
de `pwa/sw.js`: as telas abrem mesmo sem internet (os dados continuam vindo ao vivo do Firestore).

## Estrutura

- `App.tsx` — fluxo do sorteio
- `components/` — telas (Admin, Ranking, Votação, editor de pelada) e componentes de UI
- `utils/sorting.ts` — algoritmos de sorteio (5 jogadores por time; nº de times = jogadores ÷ 5)
- `utils/peladas.ts` — histórico de peladas (gravações em transações atômicas)
- `utils/peladaStats.ts` — cálculos do ranking, sem acesso ao banco (testados)
- `utils/backup.ts` — exportar/restaurar o banco em JSON
- `utils/database.ts`, `utils/votes.ts` — jogadores, votos e links pessoais de votação
- `utils/whatsappParser.ts` — leitura tolerante das listas coladas do WhatsApp

## Regras do Firestore

As coleções usadas são `players`, `peladas`, `votes` e `voterLinks` (links pessoais de votação).
As regras do projeto precisam permitir leitura e escrita em todas elas.

## Segurança

O acesso ao Admin é verificado só no navegador e o Firestore aceita escrita sem login.
Para proteger os dados de verdade é preciso ativar o Firebase Authentication e publicar
regras do Firestore que exijam login para alterar jogadores e peladas.
