import { useRef, useState } from 'react';
import type { ChangeEventHandler } from 'react';
import { Award, Check, Database, Download, FileText, GitPullRequest, Palette, RotateCcw, ShieldCheck, Upload, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { toast } from '../store/toastStore';
import { confirmAction } from '../store/confirmStore';
import { THEMES } from '../types';
import { clockTime, dateStr } from '../lib/date';
import { downloadBlob } from '../lib/misc';
import { Icon } from './Icon';
import { isTauriRuntime } from '../db/sqlite';
import type { V2MigrationReport } from '../db/migrateV2';
import { buildObsidianMarkdown } from '../db/m4';
import { AchievementsAndReportPanel, PatchQueuePanel } from './PatchAndReportPanel';
import { UpdatePanel } from './UpdatePanel';

type ProfileTab = 'visual' | 'report' | 'patch' | 'update' | 'data';

export function ProfileDrawer({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<ProfileTab>('visual');
  const theme = useAppStore(s => s.theme);
  const prefs = useAppStore(s => s.prefs);
  const lastSavedAt = useAppStore(s => s.lastSavedAt);
  const setTheme = useAppStore(s => s.setTheme);
  const setPref = useAppStore(s => s.setPref);
  const exportData = useAppStore(s => s.exportData);
  const importNativeBackup = useAppStore(s => s.importNativeBackup);
  const importV2Backup = useAppStore(s => s.importV2Backup);
  const resetDemo = useAppStore(s => s.resetDemo);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const v2FileRef = useRef<HTMLInputElement | null>(null);
  const [v2Report, setV2Report] = useState<V2MigrationReport | null>(null);
  const [importingV2, setImportingV2] = useState(false);
  const isDesktop = isTauriRuntime();

  const handleExport = () => {
    downloadBlob(`kno-os-b-preview-${dateStr(0)}.json`, exportData(), 'application/json');
    toast('已导出 JSON 备份');
  };

  const handleImport: ChangeEventHandler<HTMLInputElement> = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const raw = await file.text();
      const counts = await importNativeBackup(raw);
      toast(`已恢复备份：${counts.notes} 条便签 · ${counts.nodes} 个节点 · ${counts.excerpts} 张摘录`);
    } catch (error) {
      toast(error instanceof Error ? error.message : '导入失败', { tone: 'danger' });
    }
  };

  const handleImportV2: ChangeEventHandler<HTMLInputElement> = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportingV2(true);
    try {
      const raw = await file.text();
      const report = await importV2Backup(raw);
      setV2Report(report);
      toast(`V2 无损迁移完成：${report.notes} 便签 · ${report.nodes} 节点 · ${report.excerpts} 摘录 · ${report.tasks} 待办`);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'V2 备份导入失败', { tone: 'danger' });
    } finally {
      setImportingV2(false);
    }
  };

  const handleReset = async () => {
    const ok = await confirmAction({
      title: '恢复为示例数据？',
      message: '确定恢复为示例数据吗？',
      detail: '当前的数据、事件、设置和扩展资料会被示例数据覆盖；如果这是你的真实数据，请先「导出 JSON 备份」或取消。此操作不能撤销。',
      confirmLabel: '覆盖并恢复示例',
      tone: 'danger',
    });
    if (!ok) return;
    await resetDemo();
  };

  const handleExportObsidian = () => {
    try {
      const s = useAppStore.getState();
      const md = buildObsidianMarkdown(s);
      downloadBlob(`kno-os-obsidian-${dateStr(0)}.md`, md, 'text/markdown;charset=utf-8');
      toast(`已导出 Obsidian 兼容 Markdown 知识库（节点 ${s.nodes.length} 个 · 摘录 ${s.excerpts.length} 张）`);
    } catch (error) {
      toast(`导出 Markdown 失败：${error instanceof Error ? error.message : String(error)}`, { tone: 'danger' });
    }
  };

  return (
    <div className="drawer-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="个人中心">
        <div className="drawer-head">
          <div>
            <div className="eyebrow" style={{ color: 'var(--brand)', fontSize: 11, fontWeight: 800, letterSpacing: 1 }}>PERSONAL CENTER</div>
            <h2 className="t-title" style={{ fontSize: 24 }}>个人中心</h2>
            <div className="t-meta">主题外观、成就周报、图谱补丁审批、应用更新与本地数据。</div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭个人中心">
            <Icon icon={X} />
          </button>
        </div>

        <div className="chip-bar" role="tablist" aria-label="个人中心分页">
          <button type="button" data-profile-tab="visual" className={`chip${tab === 'visual' ? ' active' : ''}`} onClick={() => setTab('visual')}>
            <Icon icon={Palette} /> 外观与动效
          </button>
          <button type="button" data-profile-tab="report" className={`chip${tab === 'report' ? ' active' : ''}`} onClick={() => setTab('report')}>
            <Icon icon={Award} /> 成就周报
          </button>
          <button type="button" data-profile-tab="patch" className={`chip${tab === 'patch' ? ' active' : ''}`} onClick={() => setTab('patch')}>
            <Icon icon={GitPullRequest} /> 补丁 Diff
          </button>
          <button type="button" data-profile-tab="update" className={`chip${tab === 'update' ? ' active' : ''}`} onClick={() => setTab('update')}>
            <Icon icon={Download} /> 应用更新
          </button>
          <button type="button" data-profile-tab="data" className={`chip${tab === 'data' ? ' active' : ''}`} onClick={() => setTab('data')}>
            <Icon icon={Database} /> 数据与备份
          </button>
        </div>

        {tab === 'visual' && (
          <>
            <section className="card" style={{ padding: 15 }}>
              <div className="card-head">
                <div className="t-card">四套视觉主题</div>
                <span className="pill pill-info">Tokens 来自 V2</span>
              </div>
              <div className="grid-2" style={{ gap: 10 }}>
                {THEMES.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    className={`theme-card${theme === item.id ? ' active' : ''}`}
                    onClick={() => setTheme(item.id)}
                  >
                    <span className="theme-preview">
                      {item.swatches.map(c => <i key={c} style={{ background: c }} />)}
                    </span>
                    <span className="between" style={{ gap: 6 }}>
                      <span style={{ fontWeight: 800, fontSize: 13.5 }}>{item.emblem} {item.name}</span>
                      {theme === item.id && <Icon icon={Check} size={15} />}
                    </span>
                    <span className="t-cap" style={{ lineHeight: 1.5 }}>{item.desc}</span>
                  </button>
                ))}
              </div>
            </section>

            <section className="card" style={{ padding: 15 }}>
              <div className="card-head">
                <div className="t-card">视觉与动效偏好</div>
                <span className="t-cap">即时生效</span>
              </div>
              <label className="pref-row">
                <span>
                  <b>鼠标跟随光效</b><br />
                  <span className="t-cap">卡片悬停时的柔和光晕，关闭更极简省电</span>
                </span>
                <input type="checkbox" checked={prefs.mouseGlow} onChange={e => setPref('mouseGlow', e.target.checked)} />
              </label>
              <label className="pref-row">
                <span>
                  <b>页面切换转场</b><br />
                  <span className="t-cap">关闭后切换板块立即出现</span>
                </span>
                <input type="checkbox" checked={prefs.animations} onChange={e => setPref('animations', e.target.checked)} />
              </label>
              <label className="pref-row">
                <span>
                  <b>在中枢底部显示热力图</b><br />
                  <span className="t-cap">默认收起，保持首页清爽</span>
                </span>
                <input type="checkbox" checked={prefs.showDashHeatmap} onChange={e => setPref('showDashHeatmap', e.target.checked)} />
              </label>
            </section>
          </>
        )}

        {tab === 'report' && <AchievementsAndReportPanel />}
        {tab === 'patch' && <PatchQueuePanel />}
        {tab === 'update' && <UpdatePanel />}

        {tab === 'data' && (
          <>
            <section className="card" style={{ padding: 15 }}>
              <div className="card-head">
                <div className="t-card">数据与备份</div>
                <span className={`pill ${isDesktop ? 'pill-ok' : 'pill-warn'}`}>{isDesktop ? 'Tauri + SQLite 已连接' : '浏览器预览 · localStorage'}</span>
              </div>
              <div className="data-box">
                <p style={{ margin: '0 0 8px' }}>
                  {isDesktop
                    ? <>当前桌面版使用总库 SQLite（kno_os.db）保存共享数据，每片知识网独立保存为 <span className="mono">maps/&lt;id&gt;.db</span>；最近保存：<b className="mono">{lastSavedAt || clockTime()}</b>。删除空网会移入 <span className="mono">maps-trash/</span>；升级、导入与恢复示例前会自动备份到 <span className="mono">backups/</span>。</>
                    : <>当前是浏览器预览，先用 localStorage 保存数据，最近保存：<b className="mono">{lastSavedAt || clockTime()}</b>。</>}
                </p>
                <p className="t-cap" style={{ margin: '0 0 8px', lineHeight: 1.75 }}>
                  {isDesktop
                    ? '可以在桌面版里直接导入 kno-os-v2.html 导出的 JSON：便签、摘录、节点、待办、复盘、疑惑、专注历史会写入 SQLite，AI 对话、网课与电子书以扩展数据保留，原始 JSON 也会完整归档。'
                    : 'V2 的无损迁移只在 Tauri 桌面版里执行。浏览器预览不读写 V2 的存储，这里的导出备份不要用来覆盖 V2。'}
                </p>
                {isDesktop && (
                  <div className="data-actions" style={{ marginBottom: 8, paddingBottom: 10, borderBottom: '1px solid var(--border-soft)' }}>
                    <button type="button" className="btn btn-brand btn-sm" disabled={importingV2} onClick={() => v2FileRef.current?.click()}>
                      <Icon icon={Upload} /> {importingV2 ? '正在写入 SQLite…' : '导入 V2 备份 · 无损迁移'}
                    </button>
                    <input ref={v2FileRef} type="file" accept=".json,application/json" hidden onChange={handleImportV2} aria-label="导入 V2 备份文件" />
                  </div>
                )}
                <div className="data-actions">
                  <button type="button" className="btn btn-brand btn-sm" onClick={handleExport}>
                    <Icon icon={Download} /> 导出 JSON 备份
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => fileRef.current?.click()}>
                    <Icon icon={Upload} /> 导入 JSON 备份
                  </button>
                  <button type="button" id="export-obsidian-btn" className="btn btn-sm" onClick={handleExportObsidian}>
                    <Icon icon={FileText} /> 导出 Markdown (Obsidian)
                  </button>
                  <button type="button" className="btn btn-sm btn-quiet" onClick={handleReset}>
                    <Icon icon={RotateCcw} /> 恢复示例数据
                  </button>
                  <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={handleImport} aria-label="导入 JSON 备份文件" />
                </div>
                {v2Report && (
                  <div className="section-inset" style={{ marginTop: 12, fontSize: 12.5, lineHeight: 1.8 }}>
                    <div className="between" style={{ marginBottom: 4 }}>
                      <b>最近一次 V2 迁移结果</b>
                      <span className="pill pill-ok">已归档原始 JSON</span>
                    </div>
                    <div>知识节点 <b>{v2Report.nodes}</b> · 摘录 <b>{v2Report.excerpts}</b> · 便利签 <b>{v2Report.notes}</b> · 待办 <b>{v2Report.tasks}</b></div>
                    <div>复盘 <b>{v2Report.reflections}</b> · 疑惑 <b>{v2Report.doubts}</b> · 专注记录 <b>{v2Report.focusLogs}</b> · 回收站 <b>{v2Report.trash}</b></div>
                    <div>AI 对话 <b>{v2Report.aiChats}</b> · 网课 <b>{v2Report.videos}</b>（{v2Report.videoStamps} 条时间戳） · 电子书 <b>{v2Report.books}</b>（{v2Report.bookChapters} 章，{v2Report.annotations} 处涂鸦）</div>
                    <div className="t-cap">扩展记录已写入 SQLite；原始 V2 JSON 完整保存在 archive_imports。</div>
                  </div>
                )}
              </div>
            </section>
            <div className="section-inset" style={{ display: 'flex', gap: 9, alignItems: 'flex-start', fontSize: 12.5 }}>
              <Icon icon={ShieldCheck} style={{ color: 'var(--sem-ok)', marginTop: 3 }} />
              <span>数据和密钥只保存在这台电脑上。若之后导出的数据库备份里含 AI Key，请不要把它发给别人。外部 Agent（MCP）只能提交图谱补丁到待审批队列；本地 HTTP API 默认只监听本机，开放局域网前请设置访问令牌。</span>
            </div>
          </>
        )}
      </aside>
    </div>
  );
}
