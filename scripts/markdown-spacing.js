'use strict';

// 只处理顶层块之间的空行，代码、列表和引用内部仍交给 Marked 排版。
hexo.extend.filter.register('marked:use', function (use) {
  use({
    hooks: {
      processAllTokens(tokens) {
        for (let i = tokens.length - 2; i >= 0; i--) {
          const token = tokens[i];
          if (!i && token.type === 'space') continue;
          // 标题、表格等会把后面的空行收进自身的 raw。
          const raw = token.raw || '';
          const trailing = raw.slice(raw.trimEnd().length);
          // 两次换行构成普通分段，之后每次换行增加一个行高。
          const extra = (trailing.match(/\n/g) || []).length - 2;
          if (extra <= 0) continue;
          const text = '<div aria-hidden="true" style="line-height:var(--reader-line-height,inherit);height:' + extra + 'lh"></div>\n';
          tokens.splice(i + 1, 0, { type: 'html', raw: '', text, block: true });
        }
        return tokens;
      }
    }
  });
});
