import { extractJson, parseWrongAnalysis } from '@cep/shared';
import type { WrongAnalysis } from '@cep/shared';

/**
 * 单次生成的最大 token 配额。推理模型（deepseek-reasoner / xing4.1-preview 等）的
 * 思维链 reasoning_content 与最终答案 content 共用这一配额；配额偏小会先在思维链
 * 上耗尽，正文被截断（finish_reason=length）从而产出半截 JSON。
 */
const MAX_TOKENS = Number(process.env.LLM_MAX_TOKENS) || 16384;
/** 输出被配额截断时的统一报错（可据此提示调大 LLM_MAX_TOKENS） */
function truncatedError(): Error {
  return new Error(`LLM 输出被 max_tokens（${MAX_TOKENS}）截断，JSON 不完整；可调大 LLM_MAX_TOKENS 后重试`);
}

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

/** 构建发给大模型的 user prompt（analyzeWrongs 与 streamWrongsAnalysis 共用） */
function buildUserPrompt(input: WrongAnalysisInput): string {
  const sampleLines = input.samples.slice(0, 8).map((s, i) => {
    const stem = s.stem.length > 120 ? `${s.stem.slice(0, 120)}…` : s.stem;
    return `${i + 1}. [${s.module}] ${stem}（正确答案：${s.answer.join('')}）`;
  });
  const moduleLines = Object.entries(input.modules)
    .sort((a, b) => b[1] - a[1])
    .map(([m, n]) => `- ${m}：${n} 题`)
    .join('\n');

  return [
    `错题总数：${input.total}`,
    `模块分布：\n${moduleLines || '（暂无）'}`,
    `代表性错题样本：\n${sampleLines.join('\n') || '（暂无）'}`,
    '请输出诊断 JSON。',
  ].join('\n');
}

/** 调用大模型生成错题智能分析；未配置 key 抛 AiNotConfiguredError */
export async function analyzeWrongs(input: WrongAnalysisInput): Promise<WrongAnalysis> {
  const cfg = getAiConfig();
  if (!cfg.apiKey) throw new AiNotConfiguredError();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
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
          { role: 'user', content: buildUserPrompt(input) },
        ],
        temperature: 0.3,
        max_tokens: MAX_TOKENS,
        response_format: { type: 'json_object' },
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`LLM 接口错误 ${res.status}: ${detail.slice(0, 200)}`);
    }
    const data = (await res.json()) as {
      choices?: { message?: { content?: string; reasoning_content?: string }; finish_reason?: string }[];
    };
    const choice = data.choices?.[0];
    if (choice?.finish_reason === 'length') throw truncatedError();
    // 推理模型（xing4.1-preview / deepseek-reasoner 等）把思维链放在 reasoning_content，
    // 最终答案放在 content；content 为空时回退思维链（部分模型把答案附在思考末尾）
    const raw = choice?.message?.content || choice?.message?.reasoning_content;
    if (!raw) throw new Error('LLM 返回内容为空');
    return parseWrongAnalysis(extractJson(raw));
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 流式调用大模型生成错题智能分析。
 * 每收到一个 token 增量就调用 onChunk(text)，全部接收完后返回解析后的 WrongAnalysis。
 */
export async function streamWrongsAnalysis(
  input: WrongAnalysisInput,
  onChunk: (text: string) => void,
): Promise<WrongAnalysis> {
  const cfg = getAiConfig();
  if (!cfg.apiKey) throw new AiNotConfiguredError();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);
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
          { role: 'user', content: buildUserPrompt(input) },
        ],
        temperature: 0.3,
        max_tokens: MAX_TOKENS,
        response_format: { type: 'json_object' },
        stream: true,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`LLM 接口错误 ${res.status}: ${detail.slice(0, 200)}`);
    }

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let fullText = '';
    let reasoningText = '';
    let buffer = '';
    let finishReason = '';

    // 逐条处理 SSE 行；末尾可能没有换行收尾，故抽成函数以便结束时冲洗残余
    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) return;
      const data = trimmed.slice(5).trim();
      if (data === '[DONE]') return;
      try {
        const json = JSON.parse(data) as {
          choices?: { delta?: { content?: string; reasoning_content?: string }; finish_reason?: string }[];
        };
        const choice = json.choices?.[0];
        if (choice?.finish_reason) finishReason = choice.finish_reason;
        const delta = choice?.delta;
        // 只流式推送 content（实际回答），忽略 reasoning_content（思维链）
        const contentChunk = delta?.content ?? '';
        const reasoningChunk = delta?.reasoning_content ?? '';
        if (contentChunk) {
          fullText += contentChunk;
          onChunk(contentChunk);
        }
        if (reasoningChunk) {
          reasoningText += reasoningChunk;
        }
      } catch {
        // 跳过畸形 chunk
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop()!; // 保留不完整行
      for (const line of lines) handleLine(line);
    }
    handleLine(buffer + decoder.decode());

    // 输出被 max_tokens 截断：JSON 必然残缺，明确报错而不是让下游抛 SyntaxError
    if (finishReason === 'length') throw truncatedError();
    // content 为空时回退到 reasoning_content（部分推理模型把最终答案附在思考末尾）
    const result = fullText || reasoningText;
    if (!result) throw new Error('LLM 返回内容为空');
    return parseWrongAnalysis(extractJson(result));
  } finally {
    clearTimeout(timer);
  }
}
