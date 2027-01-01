import { describe, expectTypeOf, it } from 'vitest';
import {
  createCustomIdCodec,
  createServiceToken,
  defineComponent,
  definePlugin,
  type InferConfig,
  type PluginContext,
  type PluginDisposer,
} from '../src/index.js';

describe('compile-time TypeScript inference', () => {
  it('infers config schema types accurately', () => {
    const schema = {
      greeting: { type: 'string', default: 'hi' },
      retries: { type: 'number', required: true },
      mode: { type: 'enum', choices: ['fast', 'safe'] as const, default: 'fast' },
      optionalNote: { type: 'string' },
    } as const;

    type Cfg = InferConfig<typeof schema>;

    expectTypeOf<Cfg['greeting']>().toEqualTypeOf<string>();
    expectTypeOf<Cfg['retries']>().toEqualTypeOf<number>();
    expectTypeOf<Cfg['mode']>().toEqualTypeOf<'fast' | 'safe'>();
    expectTypeOf<Cfg['optionalNote']>().toEqualTypeOf<string | undefined>();
  });

  it('infers typed customId params, service tokens, and disposer on PluginContext', () => {
    const btnCodec = createCustomIdCodec('vote', {
      pollId: 'string',
      choice: 'number',
      anon: 'boolean',
    });

    const DbToken = createServiceToken<{ query(sql: string): Promise<string[]> }>('db');

    const plugin = definePlugin({
      name: 'type-check',
      config: {
        limit: { type: 'number', default: 10 },
      },
      commands: [
        {
          kind: 'slash',
          name: 'test',
          description: 'type test',
          execute({ plugin: ctx }) {
            expectTypeOf(ctx.config.limit).toEqualTypeOf<number>();
            expectTypeOf(ctx.disposer).toEqualTypeOf<PluginDisposer>();
            const db = ctx.getService(DbToken);
            expectTypeOf(db).toEqualTypeOf<{ query(sql: string): Promise<string[]> } | undefined>();
          },
        },
      ],
      components: [
        defineComponent({
          kind: 'button',
          customId: btnCodec,
          execute({ params }) {
            expectTypeOf(params.pollId).toEqualTypeOf<string>();
            expectTypeOf(params.choice).toEqualTypeOf<number>();
            expectTypeOf(params.anon).toEqualTypeOf<boolean>();
          },
        }),
      ],
      onLoad(ctx) {
        expectTypeOf(ctx).toMatchTypeOf<PluginContext<{ readonly limit: number }>>();
      },
    });

    expectTypeOf(plugin.name).toEqualTypeOf<string>();
  });
});
