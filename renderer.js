(() => {
  'use strict';
  const api = globalThis.claudePlugins;
  if (!api) return;
  const ID = 'claude-zh-cn';

  api.registerSettingsPage(ID, {
    async render(container, ui) {
      async function draw() {
        container.textContent = '';
        let s = null;
        try { s = await api.invoke(ID, 'status'); } catch (e) { s = null; }
        if (!s) {
          container.append(ui.group('简体中文',
            ui.row({ title: '无法读取插件状态', description: '请查看 plugin-host.log 里的 [claude-zh-cn] 日志' },
              ui.button('重试', draw, { primary: true }))));
          return;
        }
        const keys = s.catalogs || {};
        const c = s.counters || {};
        container.append(ui.group('简体中文（接管词库）',
          ui.row({ title: '运行状态', description: s.patched ? '已接管前端词库加载' : '未接管：请查看 plugin-host.log' }, ui.button('刷新', draw)),
          ui.row({ title: '基础词库', description: (keys['/i18n/zh-Hans.json'] || 0) + ' 条（/i18n/zh-Hans.json）' }, ui.button('刷新', draw)),
          ui.row({ title: 'frame-shell 词库', description: (keys['/i18n/frame-shell/zh-Hans.json'] || 0) + ' 条' }, ui.button('刷新', draw)),
          ui.row({ title: '动态词库', description: (keys['/i18n/dynamic/zh-Hans.json'] || 0) + ' 条' }, ui.button('刷新', draw)),
          ui.row({ title: '拦截统计', description: '请求 ' + (c.requests || 0) + ' 次 · 改写 ' + (c.rewritten || 0) + ' 次 · 词库命中 ' + (c.catalogHits || 0) + ' 次 · 错误 ' + (c.errors || 0) + ' 次' }, ui.button('刷新', draw))));
      }
      await draw();
    },
  });
})();
