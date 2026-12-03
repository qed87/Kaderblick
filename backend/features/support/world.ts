import { After, setWorldConstructor, World } from '@cucumber/cucumber';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { Trainer } from '../../src/config.ts';
import { buildTestApp, testConfig } from '../../test/helpers/app.ts';
import { InMemoryFileStore } from '../../test/helpers/inMemoryFileStore.ts';
import { ScenarioTeamEvents } from './scenarioTeamEvents.ts';
import { TeamScenario } from './teamScenario.ts';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

/**
 * Gemeinsamer Zustand eines Szenarios. Domänen-Szenarien nutzen `team`; API-Szenarien die App,
 * die erst bei der ersten Anfrage gestartet wird. Wie ein Browser hebt die World die Cookies aus
 * den Antworten auf und schickt sie bei jeder weiteren Anfrage mit.
 */
export class KaderblickWorld extends World {
  readonly team = new TeamScenario();
  readonly teamEvents = new ScenarioTeamEvents();
  readonly files = new InMemoryFileStore();
  trainers: Trainer[] = testConfig.trainers;

  #app: FastifyInstance | undefined;
  #response: LightMyRequestResponse | undefined;
  readonly #cookies = new Map<string, string>();

  get response(): LightMyRequestResponse {
    if (!this.#response) throw new Error('Es wurde noch keine Anfrage gestellt.');
    return this.#response;
  }

  async request(method: Method, url: string, body?: unknown): Promise<LightMyRequestResponse> {
    this.#app ??= await buildTestApp({
      config: { trainers: this.trainers },
      subscribeToTeamEvents: this.teamEvents.subscribe,
      fileStore: this.files,
    });
    const response = await this.#app.inject({
      method,
      url,
      cookies: Object.fromEntries(this.#cookies),
      ...(body === undefined ? {} : { payload: body as object }),
    });
    for (const cookie of response.cookies) {
      const expired = cookie.value === '' || (cookie.expires !== undefined && cookie.expires.getTime() <= Date.now());
      if (expired) this.#cookies.delete(cookie.name);
      else this.#cookies.set(cookie.name, cookie.value);
    }
    this.#response = response;
    return response;
  }

  /** Startet das Backend neu, z. B. nach einer Änderung der Trainer-Konfiguration; Cookies bleiben. */
  async restart(): Promise<void> {
    await this.stop();
    this.#app = undefined;
  }

  async stop(): Promise<void> {
    await this.#app?.close();
  }
}

setWorldConstructor(KaderblickWorld);

After(async function (this: KaderblickWorld) {
  await this.stop();
});
