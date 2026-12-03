import assert from 'node:assert/strict';
import { Then, When } from '@cucumber/cucumber';
import { TEST_VERSION } from '../../test/helpers/app.ts';
import type { KaderblickWorld } from '../support/world.ts';

When('a visitor asks for the backend version', async function (this: KaderblickWorld) {
  await this.request('GET', '/api/v1/version');
});

Then('the response status is {int}', function (this: KaderblickWorld, status: number) {
  assert.equal(this.response.statusCode, status);
});

Then('the response contains the version of the backend', function (this: KaderblickWorld) {
  assert.deepEqual(this.response.json(), { version: TEST_VERSION });
});

Then('the response is an error {string} with status {int}', function (this: KaderblickWorld, type: string, status: number) {
  assert.equal(this.response.statusCode, status);
  assert.match(this.response.headers['content-type'] ?? '', /^application\/problem\+json/);
  assert.equal(this.response.json<{ type: string }>().type, type);
});
