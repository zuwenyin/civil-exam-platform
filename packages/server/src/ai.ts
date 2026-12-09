import type { WrongAnalysis } from '@cep/shared';

export interface AiConfig {
  /** OpenAI 兼容的 chat/completions 根地址 */
  baseUrl: string;
  apiKey: string;
  model: string;
}

export class AiNotConfiguredError extends Error {
  constructor() {
    super('AI 未配置：请在服务端设置 LLM_API_KEY 环境变量');
    this.name = 'AiNotConfiguredError';
  }
}

/** 从环境变量读取 LLM 配置（默认 DeepSeek，OpenAI 兼容协议） */
export function getAiConfig(): AiConfig {
  return {
    baseUrl: (process.env.LLM_BASE_URL ?? 'https://api.deepseek.com/v1').replace(/\/$/, ''),
    apiKey: process.env.LLM_API_KEY ?? '',
    model: process.env.LLM_MODEL ?? 'deepseek-chat',
  };
}

export interface WrongAnalysisInput {
  /** 模块 -> 错题数 */
  modules: Record<string, number>;
  /** 代表性错题样本（题干/选项/正确答案） */
  samples: { stem: string; options: string[]; answer: string[]; module: string }[];
  /** 错题总数 */
  total: number;
}

const SYSTEM_PROMPT = [
  '你是公务员考试（行测）备考教练。根据用户的错题数据做智能诊断。',
  '要求：',
  '1. 只输出一个 JSON 对象，不要输出任何解释文字或 markdown 代码块标记以外的内容。',
  '2. JSON 结构：',
  '{"summary":"一句话总体诊断","weaknesses":[{"module":"模块名","issue":"该模块的具体问题（结合样本错题）","suggestions":["建议1","建议2"]}],',
  '"plan":[{"day":1,"focus":"当日主题","tasks":["任务1","任务2"]}],"overallAdvice":"学习方向与整体建议"}',
  '3. weaknesses 按严重程度排序，plan 生成 7 天专项错题训练计划，每天 focus 与 tasks 具体可执行（结合错题模块与题型）。',
  '4. 语言用简体中文，issue/suggestions/focus/tasks 要具体到题型与方法，不要空话。',
  '5. 样本不足或数据少时也要给出合理建议，不要拒绝。',
].join('\n');

/** 从模型输出中提取 JSON 对象（容忍代码块包裹与前后杂字） */
export function extractJson(text: string): unknown {
  const cleaned = text.replace(/```json|```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('模型输出无法解析为 JSON');
  return JSON.parse(cleaned.slice(start, end + 1));
}

function validateAnalysis(raw: unknown): WrongAnalysis {
  if (typeof raw !== 'object' || raw === null) throw new Error('模型输出不是 JSON 对象');
  const obj = raw as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  return {
    summary: str(obj.summary),
    weaknesses: arr(obj.weaknesses).filter((w) => typeof w === 'object' && w !== null).map((w) => {
      const item = w as Record<string, unknown>;
      return {
        module: str(item.module),
        issue: str(item.issue),
        suggestions: arr(item.suggestions).map((s) => str(s)),
      };
    }),
    plan: arr(obj.plan).filter((p) => typeof p === 'object' && p !== null).map((p) => {
      const item = p as Record<string, unknown>;
      return {
        day: Number(item.day) || 0,
        focus: str(item.focus),
        tasks: arr(item.tasks).map((t) => str(t)),
      };
    }),
    overallAdvice: str(obj.overallAdvice),
  };
}

/** 调用大模型生成错题智能分析；未配置 key 抛 AiNotConfiguredError */
export async function analyzeWrongs(input: WrongAnalysisInput): Promise<WrongAnalysis> {
  const cfg = getAiConfig();
  if (!cfg.apiKey) throw new AiNotConfiguredError();

  const sampleLines = input.samples.slice(0, 8).map((s, i) => {
    const stem = s.stem.length > 120 ? `${s.stem.slice(0, 120)}…` : s.stem;
    return `${i + 1}. [${s.module}] ${stem}（正确答案：${s.answer.join('')}）`;
  });
  const moduleLines = Object.entries(input.modules)
    .sort((a, b) => b[1] - a[1])
    .map(([m, n]) => `- ${m}：${n} 题`)
    .join('\n');

  const userPrompt = [
    `错题总数：${input.total}`,
    `模块分布：\n${moduleLines || '（暂无）'}`,
    `代表性错题样本：\n${sampleLines.join('\n') || '（暂无）'}`,
    '请输出诊断 JSON。',
  ].join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0.3,
        max_tokens: 1200,
        response_format: { type: 'json_object' },
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`LLM 接口错误 ${res.status}: ${detail.slice(0, 200)}`);
    }
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw new Error('LLM 返回内容为空');
    return validateAnalysis(extractJson(content));
  } finally {
    clearTimeout(timer);
  }
}
