/**
 * 题库导入 CLI：
 *   pnpm import:data -- data/extra-papers.json
 *   pnpm import:data -- data/extra-papers.json --merge
 *
 * 数据文件格式（数组，按试卷分组）：
 * [
 *   {
 *     "paperId": "江苏省-2022",
 *     "province": "江苏省",
 *     "year": 2022,
 *     "subject": "行测",
 *     "materials": [ { "id": "js-2022-m1", "title": "材料一", "text": "..." } ],
 *     "questions": [
 *       {
 *         "id": "js-2022-q1",
 *         "module": "常识判断",
 *         "type": "single | multiple | judge",
 *         "stem": "题干",
 *         "options": ["A项", "B项", "C项", "D项"],
 *         "answer": ["A"],
 *         "explanation": "解析",
 *         "points": 1,
 *         "materialId": "js-2022-m1"   // 资料分析题可带材料分组
 *       }
 *     ]
 *   }
 * ]
 * 说明：id 可省略（自动生成）；判断题 options 自动补为 ["正确","错误"]。
 */
import { readFile } from 'node:fs/promises';
import { createStore } from './store.js';

interface ImportPaper {
  paperId: string;
  province: string;
  year: number;
  subject?: string;
  materials?: { id: string; title: string; text: string }[];
  questions: {
    id?: string;
    module?: string;
    type?: 'single' | 'multiple' | 'judge';
    stem: string;
    options?: string[];
    answer: string[];
    explanation?: string;
    points?: number;
    materialId?: string;
  }[];
}

const LETTERS = 'ABCDEFGH';

function normalizeAnswer(answer: string[]): string[] {
  return answer.map((a) => {
    const upper = a.trim().toUpperCase();
    return LETTERS.includes(upper) ? upper : a.trim();
  });
}

async function main() {
  const args = process.argv.slice(2);
  const fileIdx = args.indexOf('--');
  const file = fileIdx >= 0 ? args[fileIdx + 1] : undefined;
  const merge = args.includes('--merge');

  if (!file) {
    console.error('用法: pnpm import:data -- <data-file.json> [--merge]');
    process.exit(1);
  }

  const parsed = JSON.parse(await readFile(file, 'utf8')) as unknown;
  if (!Array.isArray(parsed)) {
    // 最常见的误用：把 data/patches/*.json 当成导入文件。补丁是服务启动时自动应用的，无需导入。
    const looksLikePatch = typeof parsed === 'object' && parsed !== null && 'bindings' in parsed;
    console.error(looksLikePatch
      ? `${file} 是内容补丁（data/patches/），服务启动时会自动应用，不需要 import:data。`
        + '\n重启 pnpm dev 即可；要搬题库请用 node scripts/snapshot-db.mjs。'
      : `${file} 不是导入用的数组（顶层应为 [{ paperId, province, year, questions }]）。`);
    process.exit(1);
  }
  const raw = parsed as ImportPaper[];
  const store = createStore();

  for (const paper of raw) {
    const paperId = paper.paperId;
    if (!paperId || !paper.province || !paper.year) {
      console.error(`跳过无效试卷条目（缺 paperId/province/year）:`, paper);
      continue;
    }
    const questions = paper.questions.map((q, i) => ({
      id: q.id ?? `${paperId}-q${i + 1}`,
      paperId,
      province: paper.province,
      year: paper.year,
      subject: paper.subject ?? '行测',
      module: q.module ?? '其他',
      type: q.type ?? 'single',
      materialId: q.materialId,
      stem: q.stem,
      options:
        q.type === 'judge'
          ? ['正确', '错误']
          : q.options ?? q.answer.map((_, idx) => `选项${String.fromCharCode(65 + idx)}`),
      answer: normalizeAnswer(q.answer),
      explanation: q.explanation ?? '',
      points: q.points ?? 1,
    }));
    const materials = (paper.materials ?? []).map((m) => ({
      id: m.id,
      title: m.title,
      text: m.text,
    }));
    if (merge) {
      // 追加模式：保留该试卷已有题目，仅新增
      const existing = await store.listQuestions({ page: 1, pageSize: Number.MAX_SAFE_INTEGER });
      const already = new Set(
        existing.items.filter((q) => q.paperId === paperId).map((q) => q.id),
      );
      const fresh = questions.filter((q) => !already.has(q.id));
      if (fresh.length === 0) {
        console.log(`已存在，--merge 模式下无新题: ${paperId}`);
        continue;
      }
      await store.writeSeedMerge(paperId, fresh, materials);
      console.log(`已追加导入: ${paperId}（新增 ${fresh.length} 题，${materials.length} 份材料）`);
    } else {
      await store.writeSeed(paperId, questions, materials);
      console.log(`已导入: ${paperId}（${questions.length} 题，${materials.length} 份材料）`);
    }
  }
  console.log('导入完成。');
}

main().catch((err) => {
  console.error('导入失败:', err);
  process.exit(1);
});
