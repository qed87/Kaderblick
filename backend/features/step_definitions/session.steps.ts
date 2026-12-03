import assert from 'node:assert/strict';
import { type DataTable, Given, Then, When } from '@cucumber/cucumber';
import { SESSION_COOKIE } from '../../src/plugins/authentication.ts';
import type { KaderblickWorld } from '../support/world.ts';

const INVALID_ACCESS_KEY = 'not-a-valid-access-key-0123456789ab';

function sessionCookie(world: KaderblickWorld) {
  return world.response.cookies.find((cookie) => cookie.name === SESSION_COOKIE);
}

function accessKeyOf(world: KaderblickWorld, trainerId: string): string {
  const trainer = world.trainers.find((candidate) => candidate.trainerId === trainerId);
  assert.ok(trainer, `${trainerId} steht nicht in der Trainer-Konfiguration`);
  return trainer.accessKey;
}

async function logIn(world: KaderblickWorld, accessKey: string) {
  return world.request('POST', '/api/v1/session', { accessKey });
}

Given('the trainer configuration:', function (this: KaderblickWorld, table: DataTable) {
  this.trainers = table.hashes().map((row) => ({
    trainerId: row.trainerId ?? '',
    name: row.name ?? '',
    accessKey: row.accessKey ?? '',
  }));
});

Given('{string} is logged in', async function (this: KaderblickWorld, trainerId: string) {
  const response = await logIn(this, accessKeyOf(this, trainerId));
  assert.equal(response.statusCode, 204);
});

Given('a visitor has failed to log in {int} times', async function (this: KaderblickWorld, times: number) {
  for (let attempt = 0; attempt < times; attempt += 1) {
    assert.equal((await logIn(this, INVALID_ACCESS_KEY)).statusCode, 401);
  }
});

Given('a visitor has logged in with the access key {string}', async function (this: KaderblickWorld, accessKey: string) {
  assert.equal((await logIn(this, accessKey)).statusCode, 204);
});

When('a visitor logs in with the access key {string}', async function (this: KaderblickWorld, accessKey: string) {
  await logIn(this, accessKey);
});

When('the visitor asks who is logged in', async function (this: KaderblickWorld) {
  await this.request('GET', '/api/v1/me');
});

When('the trainer logs out', async function (this: KaderblickWorld) {
  await this.request('DELETE', '/api/v1/session');
});

When(
  'the backend restarts without {string} in the trainer configuration',
  async function (this: KaderblickWorld, trainerId: string) {
    this.trainers = this.trainers.filter((trainer) => trainer.trainerId !== trainerId);
    await this.restart();
  },
);

Then('a session cookie is set', function (this: KaderblickWorld) {
  assert.ok(sessionCookie(this)?.value);
});

Then('no session cookie is set', function (this: KaderblickWorld) {
  assert.equal(sessionCookie(this), undefined);
});

Then('the session cookie is removed', function (this: KaderblickWorld) {
  const cookie = sessionCookie(this);
  assert.ok(cookie, 'die Antwort setzt das Cookie neu');
  assert.ok(cookie.value === '' || (cookie.expires !== undefined && cookie.expires.getTime() <= Date.now()));
});

Then(
  'the logged-in trainer is {string} with the email {string}',
  function (this: KaderblickWorld, name: string, email: string) {
    assert.deepEqual(this.response.json(), { name, email });
  },
);
