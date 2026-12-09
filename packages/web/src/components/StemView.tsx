import type { ReactNode } from 'react';

/** 把题干里的 {{img:路径}} 标记渲染为 <img src="/api/images/路径"> */
export function renderRich(text: string): ReactNode[] {
  const parts = text.split(/(\{\{img:[^}]+\}\})/g);
  return parts.map((part, i) => {
    const m = /^\{\{img:(.+?)\}\}$/.exec(part);
    if (!m) return <span key={i}>{part}</span>;
    return (
      <img
        key={i}
        src={`/api/images/${m[1]}`}
        alt="题目图片"
        loading="lazy"
        style={{ maxWidth: '100%', borderRadius: 8, margin: '8px 0', display: 'block' }}
      />
    );
  });
}

export function StemView({ text }: { text: string }) {
  return <div className="q-stem">{renderRich(text)}</div>;
}

/** 选项文本：同样支持 {{img:路径}} 图片标记 */
export function OptionText({ text }: { text: string }) {
  return <span>{renderRich(text)}</span>;
}
