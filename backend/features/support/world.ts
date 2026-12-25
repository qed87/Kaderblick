import { randomUUID } from 'node:crypto';
import { After, setWorldConstructor, World } from '@cucumber/cucumber';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { Trainer } from '../../src/config.ts';
import { buildTestApp, testConfig } from '../../test/helpers/app.ts';
import { InMemoryFileStore } from '../../test/helpers/inMemoryFileStore.ts';
import { InMemoryTeamRepository } from '../../test/helpers/inMemoryTeamRepository.ts';
import { ScenarioTeamEvents } from '../../test/helpers/scenarioTeamEvents.ts';
import { TeamScenario } from './teamScenario.ts';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

/** Ein Teil eines `multipart/form-data`-Requests; mit `filename` eine Datei, sonst ein Feld. */
export type FormPart = { name: string; content: string | Buffer; filename?: string; contentType?: string };

function multipartPayload(parts: readonly FormPart[]): { payload: Buffer; contentType: string } {
  const boundary = `kaderblick-${randomUUID()}`;
  const chunks = parts.flatMap((part) => {
    const filename = part.filename === undefined ? '' : `; filename="${part.filename}"`;
    const type = part.contentType === undefined ? '' : `Content-Type: ${part.contentType}\r\n`;
    const head = `--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"${filename}\r\n${type}\r\n`;
    return [Buffer.from(head), Buffer.from(part.content), Buffer.from('\r\n')];
  });
  return {
    payload: Buffer.concat([...chunks, Buffer.from(`--${boundary}--\r\n`)]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

/**
 * Gemeinsamer Zustand eines Szenarios. Domänen-Szenarien nutzen `team`; API-Szenarien die App,
 * die erst bei der ersten Anfrage gestartet wird. Teams speichern API-Szenarien wie die App über
 * das Repository; jedes gespeicherte Event erreicht die Read-Models wie über die Subscription. Wie ein Browser hebt die World die Cookies aus
 * den Antworten auf und schickt sie bei jeder weiteren Anfrage mit.
 */
export class KaderblickWorld extends World {
  readonly team = new TeamScenario();
  readonly teamEvents = new ScenarioTeamEvents();
  readonly teamRepository = new InMemoryTeamRepository((teamId, event) => {
    this.teamEvents.record(teamId, event);
    if (event.type === 'PlayerProfileChanged') this.teamsWithProfileChange.push(teamId);
  });
  /** Teams, in denen eine Profiländerung vermerkt wurde, in der Reihenfolge der Events. */
  readonly teamsWithProfileChange: number[] = [];
  readonly files = new InMemoryFileStore();
  trainers: Trainer[] = testConfig.trainers;

  #app: FastifyInstance | undefined;
  #response: LightMyRequestResponse | undefined;
  readonly #cookies = new Map<string, string>();

  get response(): LightMyRequestResponse {
    if (!this.#response) throw new Error('Es wurde noch keine Anfrage gestellt.');
    return this.#response;
  }

  async request(
    method: Method,
    url: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<LightMyRequestResponse> {
    this.#app ??= await buildTestApp({
      config: { trainers: this.trainers },
      subscribeToTeamEvents: this.teamEvents.subscribe,
      teamRepository: this.teamRepository,
      fileStore: this.files,
    });
    const response = await this.#app.inject({
      method,
      url,
      headers,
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

  async requestMultipart(method: Method, url: string, parts: readonly FormPart[]): Promise<LightMyRequestResponse> {
    const { payload, contentType } = multipartPayload(parts);
    return this.request(method, url, payload, { 'content-type': contentType });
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
