import { useState } from 'react';
import { Download, ExternalLink, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { Icon } from './Icon';
import { isTauriRuntime } from '../db/sqlite';
import {
  APP_VERSION, DEFAULT_UPDATE_REPO, fetchLatestRelease, isNewerVersion, normalizeUpdateRepo,
  openGitHubUrl, releasesPageUrl, type UpdateRelease,
} from '../lib/update';

type CheckState = 'idle' | 'checking' | 'latest' | 'available' | 'error';

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function formatBytes(n: number): string {
  if (!n || n < 0) return '';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Manual update checker: reads the latest public GitHub Release and opens the release/download page.
 * It never silently downloads, runs, or installs anything on its own.
 */
export function UpdatePanel() {
  const savedRepo = useAppStore(s => s.prefs.updateRepo);
  const setPref = useAppStore(s => s.setPref);
  const isTauri = isTauriRuntime();
  const [repo, setRepo] = useState(() => (typeof savedRepo === 'string' && savedRepo.trim()) ? savedRepo.trim() : DEFAULT_UPDATE_REPO);
  const [state, setState] = useState<CheckState>('idle');
  const [release, setRelease] = useState<UpdateRelease | null>(null);
  const [error, setError] = useState('');
  const [linkError, setLinkError] = useState('');
  const [checkedAt, setCheckedAt] = useState('');

  const runCheck = async () => {
    setError('');
    setLinkError('');
    setRelease(null);
    let normalized: string;
    try {
      normalized = normalizeUpdateRepo(repo);
      if (!normalized) throw new Error('还没有填写更新仓库。请填写 GitHub 公开仓库的 owner/repo，例如 yourname/kno-os');
    } catch (e) {
      setState('error');
      setError(errorText(e));
      return;
    }
    setRepo(normalized);
    setPref('updateRepo', normalized);
    setState('checking');
    try {
      const latest = await fetchLatestRelease(normalized);
      setRelease(latest);
      setState(isNewerVersion(latest.version, APP_VERSION) ? 'available' : 'latest');
      setCheckedAt(new Date().toLocaleTimeString());
    } catch (e) {
      setState('error');
      setError(errorText(e));
    }
  };

  const openUrl = async (url: string) => {
    setLinkError('');
    try { await openGitHubUrl(url); }
    catch (e) { setLinkError(`${errorText(e)}。你可以手动复制链接：${url}`); }
  };

  const primaryAsset = release
    ? release.assets.find(a => /setup.*\.exe$/i.test(a.name) && /(x64|amd64)/i.test(a.name))
      ?? release.assets.find(a => /setup.*\.exe$/i.test(a.name))
      ?? release.assets.find(a => /\.exe$/i.test(a.name) && /(x64|amd64)/i.test(a.name))
      ?? release.assets.find(a => /\.exe$/i.test(a.name))
      ?? release.assets.find(a => /\.msi$/i.test(a.name) && /(x64|amd64)/i.test(a.name))
      ?? release.assets.find(a => /\.msi$/i.test(a.name))
      ?? null
    : null;

  let fallbackRepo = '';
  try { fallbackRepo = normalizeUpdateRepo(repo); } catch { /* invalid input -> no link */ }

  return (
    <div className="form-stack" style={{ gap: 14 }} id="update-panel">
      <section className="card" style={{ padding: 15 }}>
        <div className="card-head">
          <div className="t-card">应用更新</div>
          <span className="pill pill-info">当前版本 v{APP_VERSION}</span>
        </div>
        <div className="t-meta" style={{ lineHeight: 1.85 }}>
          从 GitHub Releases 检查新版本：这里只负责<strong>查看版本、更新说明和打开下载链接</strong>，不会在后台自动下载、不会自动运行安装包，也不会偷偷覆盖你的数据。下载安装包后由你自己运行它。
        </div>

        <div className="field-lbl" style={{ marginTop: 14 }}>
          GitHub 更新仓库（owner/repo）
          <div className="row-wrap" style={{ alignItems: 'stretch' }}>
            <input
              id="update-repo-input"
              className="input grow"
              value={repo}
              placeholder="yourname/kno-os"
              autoComplete="off"
              spellCheck={false}
              onChange={e => { setRepo(e.target.value); if (state !== 'checking') { setState('idle'); setError(''); setRelease(null); setLinkError(''); } }}
              onKeyDown={e => { if (e.key === 'Enter' && state !== 'checking') { e.preventDefault(); void runCheck(); } }}
              aria-label="GitHub 更新仓库 owner/repo"
            />
            <button type="button" id="update-check-btn" className="btn btn-brand" disabled={state === 'checking'} onClick={() => { void runCheck(); }}>
              <Icon icon={RefreshCw} size={15} className={state === 'checking' ? 'spin' : ''} /> {state === 'checking' ? '检查中…' : '检查更新'}
            </button>
          </div>
        </div>
        <div className="t-cap" style={{ marginTop: 6, lineHeight: 1.8 }}>
          填公开 GitHub 仓库的 <span className="mono">owner/repo</span>（也可以粘贴 <span className="mono">https://github.com/owner/repo</span>，会自动截成 owner/repo）。点「检查更新」会自动把这个仓库保存在本机偏好里；它不会上传你的学习数据。{DEFAULT_UPDATE_REPO
            ? `当前安装包预设的默认仓库是 ${DEFAULT_UPDATE_REPO}，你可以自行改成别的公开仓库。`
            : '当前安装包没有预设任何更新仓库（保持干净），填写后即可使用。'}
          {isTauri ? '' : ' 当前为浏览器预览，更新检查走浏览器网络请求。'}
        </div>
        <div className="update-privacy t-cap">
          <Icon icon={ShieldCheck} size={14} /> 只读取公开 Release 的版本号、说明和附件链接，不需要登录 GitHub，也不需要 Token。公开仓库私有或不存在时会提示失败；受限于 GitHub API 匿名访问限额（约每小时 60 次/IP）。
        </div>
      </section>

      {state === 'checking' && (
        <div className="section-inset update-panel-status" aria-live="polite">
          <Icon icon={RefreshCw} size={16} className="spin" /> 正在向 GitHub 查询 {repo.trim()} 的最新 Release…
        </div>
      )}

      {state === 'idle' && !error && (
        <div className="section-inset update-panel-status">
          <span className="t-cap">还没有检查更新。填好仓库后点右上角「检查更新」。</span>
        </div>
      )}

      {state === 'error' && (
        <div className="update-error-card" id="update-result" role="alert">
          <div className="t-card" style={{ color: 'var(--sem-danger)' }}>检查失败</div>
          <div style={{ marginTop: 4, fontSize: 13.5, lineHeight: 1.8, overflowWrap: 'anywhere' }}>{error || '未知错误'}</div>
          {fallbackRepo && (
            <div className="row-wrap" style={{ marginTop: 10 }}>
              <button type="button" id="update-open-release" className="btn btn-sm btn-brand" onClick={() => { void openUrl(releasesPageUrl(fallbackRepo)); }}>
                <Icon icon={ExternalLink} size={14} /> 打开 GitHub Releases 页面
              </button>
              <span className="t-cap">如果只是 API 限流或网络问题，仍可在 Releases 页手动下载安装包。</span>
            </div>
          )}
          {linkError && <div className="t-cap" style={{ color: 'var(--sem-danger)', marginTop: 8 }}>{linkError}</div>}
        </div>
      )}

      {state === 'latest' && release && (
        <div className="update-result-card ok" id="update-result">
          <div className="update-result-head">
            <div>
              <div className="eyebrow" style={{ color: 'var(--sem-ok)' }}>UP TO DATE</div>
              <div className="t-card" style={{ fontSize: 18 }}>已是最新版本 <span className="mono">v{APP_VERSION}</span></div>
              <div className="t-cap" style={{ marginTop: 4 }}>GitHub 仓库 {repo} 的最新 Release 是 {release.tag}{release.prerelease ? '（预发布版本）' : ''}；你当前是 v{APP_VERSION}。</div>
            </div>
            <span className="update-big-icon ok"><Icon icon={ShieldCheck} size={26} /></span>
          </div>
          <div className="row-wrap" style={{ marginTop: 12 }}>
            <button type="button" id="update-open-release" className="btn btn-sm" onClick={() => { void openUrl(release.htmlUrl); }}><Icon icon={ExternalLink} size={14} /> 打开 GitHub 发布页</button>
            <button type="button" className="btn btn-sm btn-quiet" onClick={() => { void runCheck(); }}><Icon icon={RefreshCw} size={14} /> 再查一次</button>
            {checkedAt && <span className="t-cap">检查时间 {checkedAt}</span>}
          </div>
          {linkError && <div className="t-cap" style={{ color: 'var(--sem-danger)', marginTop: 8 }}>{linkError}</div>}
        </div>
      )}

      {state === 'available' && release && (
        <div className="update-result-card available" id="update-result">
          <div className="update-result-head">
            <div>
              <div className="eyebrow" style={{ color: 'var(--brand)' }}>UPDATE AVAILABLE</div>
              <div className="t-card" style={{ fontSize: 18 }}>发现新版本 <span className="mono">v{release.version}</span>{release.prerelease ? '（预发布）' : ''}</div>
              <div className="t-cap" style={{ marginTop: 4 }}>
                当前 v{APP_VERSION} → GitHub 最新 {release.tag}{release.publishedAt ? ` · 发布于 ${new Date(release.publishedAt).toLocaleString()}` : ''}
              </div>
            </div>
            <span className="update-big-icon"><Icon icon={Sparkles} size={26} /></span>
          </div>

          <div className="row-wrap" style={{ marginTop: 12 }}>
            <button type="button" id="update-open-release" className="btn btn-brand" onClick={() => { void openUrl(release.htmlUrl); }}>
              <Icon icon={ExternalLink} size={15} /> 打开 GitHub 发布页
            </button>
            {primaryAsset && (
              <button type="button" id="update-download-primary" className="btn" onClick={() => { void openUrl(primaryAsset.browser_download_url); }}>
                <Icon icon={Download} size={15} /> 下载安装包 {primaryAsset.name}{primaryAsset.size ? `（${formatBytes(primaryAsset.size)}）` : ''}
              </button>
            )}
          </div>
          {linkError && <div className="t-cap" style={{ color: 'var(--sem-danger)', marginTop: 8, overflowWrap: 'anywhere' }}>{linkError}</div>}
          <div className="t-cap" style={{ marginTop: 8, lineHeight: 1.8 }}>
            点击按钮会在你的系统默认浏览器中打开 GitHub 页面/下载链接。下载完成后请自行运行安装包；它不会自动替你安装，也不会改动本机学习数据。安装前建议在「数据与备份」导出 JSON 备份。
          </div>

          <div className="update-notes-wrap">
            <div className="t-cap" style={{ fontWeight: 700, marginBottom: 4 }}>更新说明</div>
            <div className="update-notes">{release.notes.trim() || '（这个 Release 没有填写更新说明）'}</div>
          </div>

          {release.assets.length > 0 && (
            <details className="update-assets">
              <summary className="t-cap" style={{ cursor: 'pointer', fontWeight: 700 }}>发布页附件（{release.assets.length} 个）</summary>
              <div className="form-stack" style={{ gap: 5, marginTop: 8 }}>
                {release.assets.map(a => (
                  <button key={a.browser_download_url} type="button" className="btn btn-sm btn-quiet update-asset-link" title={a.browser_download_url} onClick={() => { void openUrl(a.browser_download_url); }}>
                    <Icon icon={Download} size={13} /> {a.name}{a.size ? ` · ${formatBytes(a.size)}` : ''}
                  </button>
                ))}
              </div>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
