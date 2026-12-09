import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OptionText, StemView } from '../components/StemView.js';

describe('renderRich 题干富文本', () => {
  it('纯文本原样输出', () => {
    const html = renderToStaticMarkup(<StemView text="下列说法正确的是？" />);
    expect(html).toContain('下列说法正确的是？');
    expect(html).not.toContain('<img');
  });

  it('{{img:路径}} 渲染为 <img src="/api/images/路径">', () => {
    const html = renderToStaticMarkup(<StemView text="读材料回答{{img:90-图片/题目图/a.webp}}问题" />);
    expect(html).toContain('/api/images/90-图片/题目图/a.webp');
    expect(html).toContain('alt="题目图片"');
    expect(html).toContain('loading="lazy"');
  });

  it('多张图片按顺序渲染，文本与图片交替', () => {
    const html = renderToStaticMarkup(<StemView text="甲{{img:a.webp}}乙{{img:b.webp}}丙" />);
    expect(html.indexOf('甲')).toBeLessThan(html.indexOf('/api/images/a.webp'));
    expect(html.indexOf('/api/images/a.webp')).toBeLessThan(html.indexOf('乙'));
    expect(html.indexOf('乙')).toBeLessThan(html.indexOf('/api/images/b.webp'));
    expect(html.indexOf('/api/images/b.webp')).toBeLessThan(html.indexOf('丙'));
  });

  it('图片路径含空格/中文时原样保留', () => {
    const html = renderToStaticMarkup(<StemView text="{{img:90-图片/资料分析/图表 一.png}}" />);
    expect(html).toContain('/api/images/90-图片/资料分析/图表 一.png');
  });

  it('未闭合的标记当普通文本', () => {
    const html = renderToStaticMarkup(<StemView text="{{img:abc.webp" />);
    expect(html).toContain('{{img:abc.webp');
  });
});

describe('OptionText 选项富文本', () => {
  it('选项中的图片标记被渲染', () => {
    const html = renderToStaticMarkup(<OptionText text="图形{{img:90-图片/判断推理/x.webp}}" />);
    expect(html).toContain('/api/images/90-图片/判断推理/x.webp');
    expect(html).not.toContain('q-stem'); // 选项不套题干容器
  });

  it('普通选项无 img 节点', () => {
    const html = renderToStaticMarkup(<OptionText text="甲" />);
    expect(html).toBe('<span><span>甲</span></span>');
    expect(html).not.toContain('<img');
  });
});
