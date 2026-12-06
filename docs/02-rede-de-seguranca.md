# Etapa 1 — Rede de segurança (testes caixa-preta)

## Como rodar

```bash
npm test                                                # suíte completa: 58 testes
node --import tsx --test tests/e2e/contract-*.test.ts    # só a rede de segurança: 26 testes, ~5 s
APP_ENTRY=legacy/index.ts node --import tsx --test tests/e2e/contract-*.test.ts   # a mesma rede contra o original
npm run typecheck
```

Não há dependência nova: `node:test` + `fetch` nativos, `tsx` que já estava no projeto.

## Como funciona

- Cada arquivo de teste cria um **banco próprio e descartável** (`test-contacts.db`,
  `test-notifications.db`, `test-retry.db`) aplicando os SQL de `prisma/migrations/` — sem o CLI do Prisma.
  `errors-as-json.test.ts` é a exceção: sobe com `APP_STORAGE=memory`, porque todos os caminhos que ele
  exercita morrem antes de tocar em persistência.
- Cada teste sobe o entrypoint (`src/index.ts`) em um **processo separado**, com `PORT`,
  `DATABASE_URL` e `SMS_FAILURE_RATE` próprios, e fala com ele só por HTTP.
- Estas 26 asserções foram escritas quando `src/index.ts` ainda era o arquivo único original — que hoje
  está preservado em `legacy/index.ts` (idêntico, `diff` confirma). Elas não foram tocadas depois disso:
  continuam verdes rodando contra a implementação hexagonal. É essa a prova de "contrato preservado".
- O helper aceita `APP_ENTRY`; com `APP_ENTRY=legacy/index.ts` a mesma suíte roda contra o original
  (`26/26`). É o que sustenta a frase "escritos antes, nunca alterados" sem depender de confiança.
- `tests/helpers/api.ts` espera o servidor responder (`GET /contacts`) antes de liberar os testes;
  `tests/helpers/db.ts` cria/limpa o banco.
- Ordem: as portas são fixas por arquivo (3031, 3032, 3033, e 3043 para o de erros) e os arquivos rodam em
  paralelo, cada um com o seu banco.

## Cobertura da rede (26 testes)

| Arquivo | O que fixa |
| --- | --- |
| `contract-contacts.test.ts` | criação válida (201, formato, `trim`, `optOut` array), as 5 validações de entrada (400), listagem em ordem de id, detalhe 200/404 |
| `contract-notifications.test.ts` | envio pelos 3 canais (201, array, `SENT`, `attempts`, `providerId` por canal, `sentAt`), validações de entrada (400), contato inexistente (404), as 4 regras de canal virando `FAILED` + `lastError` (com 160/161 caracteres nos dois lados do limite), deduplicação de canais, limite de 5/min (429), **limite contando canais repetidos — D4/ADR-005**, filtros da listagem e ordem decrescente, detalhe com contato embutido, `/fake-inbox` |
| `contract-retry.test.ts` | 409 para `SENT`, 404, 422 para regra de canal (**D1/ADR-001**), 502 com `attempts` incrementado e 409 no limite de 3 tentativas, **reenvio fora do limite de 5/min — D3**, e o reenvio bem-sucedido depois que o provedor volta (dois processos sobre o mesmo banco) |

## O que dificultou (e virou argumento para as portas)

1. **Aleatoriedade**: só dá para controlar a falha do SMS reiniciando o processo com outro
   `SMS_FAILURE_RATE`. Para testar "falhou e depois funcionou" foi preciso derrubar e subir o servidor.
   → porta `Random` (ADR-003).
2. **Tempo**: o limite de 5/min depende de `Date.now()` e de 60 segundos reais. O teste funciona, mas não
   consegue exercitar a *borda* (o que acontece exatamente ao completar 1 minuto) sem esperar.
   → porta `Clock` (ADR-003).
3. **Estado do canal `fake`** só é observável por HTTP, porque o `fakeInbox` vive no módulo.
   → porta de leitura do canal `fake` (ADR-004).
4. **Nada é testável sem HTTP + SQLite**: as regras R7–R13 só existem dentro dos handlers.
5. **`prisma migrate deploy` não roda neste ambiente** (o CLI é bloqueado por exceder o limite de leitura
   de script). Os testes aplicam o `migration.sql` direto pelo `better-sqlite3` — o schema é o mesmo.

## O que ficou fora desta rede — e onde está coberto

A regra para decidir o que entra aqui é uma só: **só se fixa o que não vai mudar**. Cenário cujo
comportamento o trabalho manda corrigir não pode ser congelado antes da correção, senão o defeito vira
requisito.

| Cenário | Original | Versão nova | Entrou nesta rede? | Onde está coberto |
| --- | --- | --- | --- | --- |
| **D1** reenvio não revalida 160/`subject` | `200 SENT` para SMS de 161 chars | `422` | não — o ADR-001 manda unificar as duas cópias | `contract-retry.test.ts` (retry de notificação barrada devolve 422) e `use-cases.test.ts` |
| **D8** erro interno em HTML com stack | `500 text/html` | `400`/`404` JSON | não — o enunciado manda tratar o erro | `errors-as-json.test.ts` (6 testes, sobe sem banco) |
| **D2** envio `201+FAILED` × retry `422` | `422` no retry | igual | sim, depois da decisão | `contract-retry.test.ts` |
| **D3** retry fora do limite de 5/min | não barra | não barra | sim, depois da decisão | `contract-retry.test.ts` ("o limite de 5/min não é aplicado no reenvio") |
| **D4** limite conta canais repetidos | `429` com `[fake,fake]` | igual (ADR-005) | sim, depois da decisão | `contract-notifications.test.ts` ("o limite conta os canais pedidos, inclusive repetidos") |

Consequência verificável: os **26 testes de contrato passam contra `legacy/index.ts` e contra a versão
nova**. O único arquivo que não passa no original é `errors-as-json.test.ts` — de propósito, porque ali o
comportamento foi *decidido*, não preservado. Ver `00-inventario.md` seção 6.
