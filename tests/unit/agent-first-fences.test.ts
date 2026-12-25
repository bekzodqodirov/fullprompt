import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * What stage 8's first part may never become: a second way to write to a customer nobody asked about. Read from the
 * source with comments stripped, because each rule is about who may reach a table or an API at all.
 */
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
const files = execSync('git ls-files -co --exclude-standard src scripts', { encoding: 'utf8' })
  .split('\n')
  .filter((f) => /\.tsx?$/.test(f));
const code = new Map(files.map((f) => [f, strip(readFileSync(f, 'utf8'))]));
const having = (re: RegExp) => [...code].filter(([, s]) => re.test(s)).map(([f]) => f).sort();

describe('stage 8, the first part', () => {
  it('one file lists people to be written to', () => {
    expect(having(/\.insert\(agentFirstPlans\)|INSERT INTO agent_first_plans/i)).toEqual(['src/modules/wms/agent/friday.ts']);
  });

  it('one file remembers a stop', () => {
    expect(having(/\.insert\(agentContactStops\)|INSERT INTO agent_contact_stops/i)).toEqual([
      'src/modules/platform/clients/contact-stops.ts',
    ]);
  });

  it('the greeting never calls a model and never leaves through the AI’s own number', () => {
    for (const f of ['src/modules/wms/agent/friday.ts', 'src/modules/wms/agent/friday-rules.ts', 'src/modules/platform/clients/contact-stops.ts']) {
      expect(code.get(f), f).not.toMatch(/callModel|anthropic|agentOutbox|agent_outbox|tgOutbox|gramjs/i);
    }
  });

  it('the sender asks about a stop before each message, and the button it draws is the one that is answered', () => {
    const send = code.get('src/modules/platform/broadcast/send.ts')!;
    expect(send).toMatch(/await isStopped\(chat, audience\.greeting \? 'greeting' : 'any'\)/);
    const data = /GREETINGS_OFF = '([^']+)'/.exec(send)![1]!;
    expect(code.get('src/modules/platform/telegram/client-cabinet.ts')).toContain(`callbackQuery('${data}'`);
  });

  it('nobody is looked up by phone: a chat we never had is not opened', () => {
    expect(having(/contacts\.(ResolvePhone|ImportContacts|Search|ResolveUsername)/)).toEqual([]);
  });
});
