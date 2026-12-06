// Etapa 6 / ADR-006 — todo erro sai como JSON `{error}`: sem HTML, sem stack trace, sem mensagem do
// Prisma. Diferente dos `contract-*.test.ts`, este arquivo NÃO descreve o comportamento original:
// nele o original falha de propósito (500 HTML com stack em `GET /contacts/abc`, 400 HTML em JSON
// malformado). Ver `docs/00-inventario.md` §6 e `docs/01-decisoes.md` ADR-006.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { notify, req, type Res } from '../helpers/api.ts';
import { startMemoryApi, type Api } from '../helpers/memory-api.ts';

const PORT = 3043;
let api: Api;

before(async () => {
  // sem banco: os caminhos exercitados aqui morrem antes de tocar em persistência
  api = await startMemoryApi({ port: PORT });
});

after(async () => {
  await api?.close();
});

/** Confere status, content-type e o formato `{ error: string }`, e que nada de interno vazou. */
function assertErroJson(res: Res, status: number): void {
  assert.equal(res.status, status, `corpo: ${res.text}`);
  assert.match(res.contentType, /application\/json/);
  assert.equal(typeof res.json?.error, 'string');
  assert.doesNotMatch(res.text, /<html|<pre| at .*\.ts:|PrismaClient|Unknown argument/i);
}

test('id não numérico em /contacts/:id devolve 400 em JSON', async () => {
  const res = await req(api.base, 'GET', '/contacts/abc');
  assertErroJson(res, 400);
  assert.match(res.json.error, /id inválido/i);
});

test('id não numérico em /notifications/:id devolve 400 em JSON', async () => {
  const res = await req(api.base, 'GET', '/notifications/abc');
  assertErroJson(res, 400);
  assert.match(res.json.error, /id inválido/i);
});

test('filtro ?contactId não numérico devolve 400 em JSON', async () => {
  const res = await req(api.base, 'GET', '/notifications?contactId=abc');
  assertErroJson(res, 400);
  assert.match(res.json.error, /contactId/i);
});

test('contactId não numérico no corpo devolve 400 em JSON, não 500', async () => {
  const res = await notify(api.base, { contactId: 'abc', channels: ['fake'], message: 'oi' });
  assertErroJson(res, 400);
});

test('corpo JSON malformado devolve 400 em JSON', async () => {
  const res = await req(api.base, 'POST', '/contacts', '{"name":');
  assertErroJson(res, 400);
  assert.match(res.json.error, /JSON/i);
});

test('rota inexistente devolve 404 em JSON', async () => {
  const res = await req(api.base, 'GET', '/rota-que-nao-existe');
  assertErroJson(res, 404);
  assert.match(res.json.error, /rota/i);
});
