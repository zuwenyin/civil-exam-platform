import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyzeWrongs, AiNotConfiguredError, extractJson } from '../ai.js';

describe('extractJson', () => {
  it('解析纯 JSON', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
  });

  it('容忍 markdown 代码块包裹', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });

  it('容忍前后杂字，取最外层花括号', () => {
    expect(extractJson('好的，如下：\n{"a":1}\n以上。')).toEqual({ a: 1 });
  });

  it('嵌套对象不截断', () => {
    const raw = '{"plan":[{"day":1,"tasks":["a","b"]}],"summary":"x"}';
    expect((extractJson(raw) as { plan: unknown[] }).plan).toHaveLength(1);
  });

  it('非 JSON 抛错', () => {
    expect(() => extractJson('抱歉，我无法输出 JSON')).toThrow('无法解析');
  });
});

const CANNED = {
  choices: [
    {
      message: {
        content: JSON.stringify({
          summary: '言语理解是主要短板',
          weaknesses: [
            { module: '言语理解', issue: '主旨概括题易选片面表述', suggestions: ['先找主题句', '排除以偏概全项'] },
          ],
          plan: [{ day: 1, focus: '主旨概括', tasks: ['每天 20 题', '错题本复盘'] }],
          overallAdvice: '先攻言语，再稳数量',
        }),
      },
    },
  ],
};

describe('analyzeWrongs', () => {
  const prevKey = process.env.LLM_API_KEY;

  afterEach(() => {
    vi.restoreAllMocks();
    if (prevKey === undefined) delete process.env.LLM_API_KEY;
    else process.env.LLM_API_KEY = prevKey;
  });

  it('未配置 key 抛 AiNotConfiguredError', async () => {
    delete process.env.LLM_API_KEY;
    await expect(
      analyzeWrongs({ modules: {}, samples: [], total: 3 }),
    ).rejects.toBeInstanceOf(AiNotConfiguredError);
  });

  it('调用兼容接口并解析为 WrongAnalysis', async () => {
    process.env.LLM_API_KEY = 'test-key';
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => CANNED,
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await analyzeWrongs({
      modules: { 言语理解: 5, 数量关系: 2 },
      samples: [{ stem: '下列对文段主旨概括最准确的一项是…', options: ['甲', '乙'], answer: ['A'], module: '言语理解' }],
      total: 7,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toBe('https://api.deepseek.com/v1/chat/completions');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer test-key');
    const body = JSON.parse(String(init.body)) as { model: string; messages: unknown[] };
    expect(body.model).toBe('deepseek-chat');
    expect(body.messages).toHaveLength(2);

    expect(result.summary).toBe('言语理解是主要短板');
    expect(result.weaknesses).toHaveLength(1);
    expect(result.weaknesses[0].module).toBe('言语理解');
    expect(result.plan).toHaveLength(1);
    expect(result.plan[0].day).toBe(1);
    expect(result.overallAdvice).toBe('先攻言语，再稳数量');
  });
});
