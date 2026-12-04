// ==UserScript==
// @name         LOFTER Helper Plus
// @name:zh-CN   LOFTER 合集/单篇导出助手（增强版）
// @namespace    https://github.com/HloYemi/LOFTER-Helper-Plus
// @version      3.7.0
// @description  LOFTER 一键导出合集/单篇。支持流式打包、自定义分卷大小（滑块+数值输入）开关、可缩放设置/筛选弹窗、日期滑块+数字联动、TXT/Markdown/HTML、API/页面解析切换、暂停/继续/取消、并发抓取、合集识别、关键词筛选、图片下载。
// @description:zh-CN  LOFTER 一键导出合集/单篇。支持流式打包、自定义分卷大小（滑块+数值输入）开关、可缩放设置/筛选弹窗、日期滑块+数字联动、TXT/Markdown/HTML、API/页面解析切换、暂停/继续/取消、并发抓取、合集识别、关键词筛选、图片下载。
// @author       Lumiarna, HloYemi
// @match        *://*.lofter.com/*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM.xmlHttpRequest
// @connect      api.lofter.com
// @connect      lofter.com
// @connect      lf127.net
// @connect      126.net
// @connect      127.net
// @connect      netease.com
// @connect      nos.netease.com
// @run-at       document-idle
// @license      MIT
// @require      https://cdn.jsdelivr.net/npm/fflate@0.8.2/umd/index.js
// @downloadURL https://update.greasyfork.org/scripts/597927/LOFTER%20Helper%20Plus.user.js
// @updateURL https://update.greasyfork.org/scripts/597927/LOFTER%20Helper%20Plus.meta.js
// ==/UserScript==

(function () {
  'use strict';

  try {
    if (window.self !== window.top) return;
  } catch (e) {
    return;
  }

  const CONTENT_SELECTORS = [
    '.post-text', '.post-content', '.article-desc', '.article-content',
    '.content .text', '.text', '.ct', '.m-post',
  ];

  const API_PRODUCT = 'lofter-android-7.6.12';
  const LOOSE_API_PRODUCT = 'lofter-android-7.9.10';
  const SCROLL_MAX_ATTEMPTS = 40;
  const SCROLL_INTERVAL = 1500;
  const FETCH_DELAY = 200;
  const IMG_DELAY = 0;
  const FETCH_CONCURRENCY = 5;
  const IMG_CONCURRENCY = 6;
  const COLLECTION_PAGE_SIZE = 100;
  const LOOSE_LIMIT = 10000;
  const MAX_LOOSE_OFFSET = 50_000;
  const HTTP_RETRIES = 2;
  const HTTP_RETRY_DELAY = 1000;
  const IMG_RETRIES = 1;
  const LONG_PRESS_MS = 500;
  const MIN_ZIP_PART_MB = 50;
  const MAX_ZIP_PART_MB = 2048;
  const DEFAULT_ZIP_PART_MB = 300;

  const FAB_POS_KEY = 'lofter_helper_fab_pos';
  const isArchive = !location.pathname.includes('/post/');
  const isAuthorHome = location.pathname === '/' || location.pathname === '' || location.pathname === '/view' || location.pathname === '/view/';

  const GROUP_STRATEGY = { MERGE: 'merge', SINGLE: 'single', SKIP: 'skip' };
  const EXPORT_MODE = { ARCHIVE: 'archive', ORIGIN: 'origin' };
  const FETCH_MODE = { API: 'api', PAGE: 'page' };

  const COLLECTION_SETTINGS_KEY = 'lofter_helper_collection_settings';
  const LEGACY_COLLECTION_STRATEGY_KEY = 'lofter_helper_collection_strategy';

  let lastFetchFailures = [];
  let author = '';
  let archiveCollections = [];
  let collectionsLoadError = '';
  let apiPostLinks = [];
  let apiPostLinksBlogdomain = '';
  let currentCollectionName = '';

  let fabEl = null;
  let fabSettingsPanel = null;
  let fabSettingsBtn = null;
  let fabPauseBtn = null;
  let fabCancelBtn = null;
  let currentExport = false;
  let postLongPressModalOpen = false;
  let hideFab = GM_getValue('lofter_helper_hide_fab', false);

  let settingsRequestId = 0;
  let panelJustOpened = false;

  let lhToastEl = null;
  let uiLogs = [];

  const delay = ms => new Promise(r => setTimeout(r, ms));
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function clampPartMb(val) {
    const n = parseInt(val, 10);
    if (!Number.isFinite(n)) return DEFAULT_ZIP_PART_MB;
    return Math.max(MIN_ZIP_PART_MB, Math.min(MAX_ZIP_PART_MB, n));
  }

  function safeFileName(name, maxLen = 200) {
    return name.replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim().slice(0, maxLen);
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[char]));
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  }

  function showToast(msg) {
    if (!lhToastEl) {
      lhToastEl = document.createElement('div');
      lhToastEl.className = 'lh-toast';
      document.body.appendChild(lhToastEl);
    }
    lhToastEl.textContent = msg;
    lhToastEl.classList.add('show');
    clearTimeout(lhToastEl._timer);
    lhToastEl._timer = setTimeout(() => {
      lhToastEl.classList.remove('show');
    }, 3000);
  }

  function addLog(msg) {
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    uiLogs.unshift(`[${time}] ${msg}`);
    if (uiLogs.length > 5) uiLogs.pop();
    if (fabSettingsPanel) {
      const container = fabSettingsPanel.querySelector('.lh-log-container');
      if (container) {
        container.innerHTML = '<div style="font-weight:600; margin-bottom:4px;">最近任务日志</div>' +
          uiLogs.map(m => `<div class="lh-log-item" title="${escapeHtml(m)}">${escapeHtml(m)}</div>`).join('');
      }
    }
  }

  function downloadBlob(blob, fileName) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 15_000);
  }

  class StreamZipBuilder {
    constructor(baseName, { enableSplit = true, partSizeMb = DEFAULT_ZIP_PART_MB } = {}) {
      this.baseName = baseName;
      this.enableSplit = enableSplit;
      this.partSizeMb = clampPartMb(partSizeMb);
      this.maxPartBytes = this.partSizeMb * 1024 * 1024;
      this.partIndex = 1;
      this.totalBytesWritten = 0;
      this.bytesSinceLastYield = 0;
      this._initPart();
    }

    _initPart() {
      this.chunks = [];
      this.partBytes = 0;
      this.zipError = null;
      this.zipEnded = false;
      this.zip = new fflate.Zip((err, chunk, final) => {
        if (err) { this.zipError = err; return; }
        if (chunk?.length) {
          this.chunks.push(chunk);
          this.partBytes += chunk.length;
          this.totalBytesWritten += chunk.length;
        }
        if (final) this.zipEnded = true;
      });
    }

    async addFile(path, uint8Data, { compress = true } = {}) {
      if (this.zipError) throw this.zipError;
      if (!(uint8Data instanceof Uint8Array)) uint8Data = new Uint8Array(uint8Data);

      if (this.enableSplit && this.partBytes > 0 && this.partBytes + uint8Data.byteLength > this.maxPartBytes) {
        await this.flushPart(true);
        this.partIndex++;
        this._initPart();
      }

      const stream = compress ? new fflate.ZipDeflate(path, { level: 6 }) : new fflate.ZipPassThrough(path);
      this.zip.add(stream);
      stream.push(uint8Data, true);
      if (this.zipError) throw this.zipError;

      this.bytesSinceLastYield += uint8Data.byteLength;
      if (this.bytesSinceLastYield >= 16 * 1024 * 1024) {
        this.bytesSinceLastYield = 0;
        await delay(0);
      }
    }

    async flushPart(isSplitting = false) {
      if (this.partBytes === 0 && this.chunks.length === 0) return;
      this.zip.end();
      while (!this.zipEnded && !this.zipError) await delay(10);
      if (this.zipError) throw this.zipError;

      const usePartSuffix = isSplitting || this.partIndex > 1;
      const fileName = usePartSuffix ? `${this.baseName}_part${this.partIndex}.zip` : `${this.baseName}.zip`;
      const blob = new Blob(this.chunks, { type: 'application/zip' });
      this.chunks = [];
      this.zip = null;
      downloadBlob(blob, fileName);
      await delay(300);
    }

    async finish() {
      await this.flushPart(false);
      return { parts: this.partIndex, totalBytes: this.totalBytesWritten };
    }
  }

  function formatDate(ts) {
    const d = new Date(ts);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function isMd() { return settings.format === 'markdown'; }
  function isHtml() { return settings.format === 'html'; }
  function fileExt() { return isHtml() ? 'html' : isMd() ? 'md' : 'txt'; }

  function sequenceWidth(value) { return String(Math.max(1, value || 0)).length; }

  function imageExt(url) {
    const m = url.match(/\.(jpe?g|png|gif|webp|bmp)/i);
    return m ? m[1].toLowerCase() : 'jpg';
  }

  function rewriteImageHost(url) {
    const m = url.match(/^https?:\/\/nos\.netease\.com\/(imglf\d+|img)\/(.+)$/);
    if (m) return `https://${m[1]}.lf127.net/${m[2]}`;
    const m2 = url.match(/^https?:\/\/nos\.netease\.com\/(.+)$/);
    if (m2) return `https://lf127.net/${m2[1]}`;
    return url;
  }

  const taskControl = {
    paused: false, cancelled: false, pauseResolvers: [],
    reset() { this.paused = false; this.cancelled = false; this.pauseResolvers = []; },
    pause() { this.paused = true; },
    resume() { this.paused = false; const resolvers = this.pauseResolvers; this.pauseResolvers = []; resolvers.forEach(r => r()); },
    cancel() { this.cancelled = true; this.resume(); },
    async checkpoint() {
      if (this.cancelled) throw new Error('CANCELLED');
      while (this.paused && !this.cancelled) { await new Promise(r => this.pauseResolvers.push(r)); }
      if (this.cancelled) throw new Error('CANCELLED');
    },
    isCancelled() { return this.cancelled; }
  };

  function readCollectionStrategies() {
    const raw = GM_getValue(COLLECTION_SETTINGS_KEY, '{}');
    if (raw && typeof raw === 'object') return raw;
    try {
      const parsed = JSON.parse(raw || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch { return {}; }
  }

  const settings = {
    format: GM_getValue('lofter_helper_format', 'txt'),
    fetchMode: GM_getValue('lofter_helper_fetch_mode', FETCH_MODE.API),
    looseStrategy: GM_getValue('lofter_helper_loose_strategy', GROUP_STRATEGY.SINGLE),
    skipImages: GM_getValue('lofter_helper_skip_images', false),
    splitZip: GM_getValue('lofter_helper_split_zip', true),
    splitZipMb: clampPartMb(GM_getValue('lofter_helper_split_zip_mb', DEFAULT_ZIP_PART_MB)),
    collectionStrategies: readCollectionStrategies(),
  };

  function normalizeStrategy(value, fallback = GROUP_STRATEGY.MERGE) {
    if (value === GROUP_STRATEGY.SINGLE || value === GROUP_STRATEGY.SKIP) return value;
    return value === GROUP_STRATEGY.MERGE ? GROUP_STRATEGY.MERGE : fallback;
  }

  function persistCollectionStrategies() {
    GM_setValue(COLLECTION_SETTINGS_KEY, JSON.stringify(settings.collectionStrategies));
  }

  function getCollectionStrategy(collectionName) {
    return normalizeStrategy(settings.collectionStrategies[collectionName], GROUP_STRATEGY.MERGE);
  }

  function setCollectionStrategy(collectionName, strategy) {
    settings.collectionStrategies[collectionName] = normalizeStrategy(strategy, GROUP_STRATEGY.MERGE);
    persistCollectionStrategies();
  }

  function syncCollectionStrategies(collections) {
    const next = {};
    const legacyDefault = normalizeStrategy(GM_getValue(LEGACY_COLLECTION_STRATEGY_KEY, GROUP_STRATEGY.MERGE), GROUP_STRATEGY.MERGE);
    for (const collection of collections) {
      next[collection.name] = normalizeStrategy(settings.collectionStrategies[collection.name], legacyDefault);
    }
    settings.collectionStrategies = next;
    persistCollectionStrategies();
  }

  function getArchiveBlogdomain() { return location.hostname; }

  function getPageAuthor() {
    if (isArchive) {
      const links = $$('.w-bttl2.w-bttl-hd > a');
      return links[links.length - 1]?.textContent.trim();
    }
    return document.querySelector('h1 > a, .m-nick > a')?.textContent.trim();
  }

  function formatArticle(a, { showTitle = true } = {}) {
    if (isMd()) {
      const imgBlock = a.images?.length ? a.images.map(src => `![](${src})`).join('\n') + '\n\n' : '';
      const lines = [];
      if (showTitle) lines.push(`## ${a.title}`, '');
      lines.push(`> 原文地址：${a.url}`, `> 发布时间：${a.publishTime}`, '', imgBlock + a.content.trim());
      return lines.join('\n');
    }
    const lines = [];
    if (showTitle) lines.push(`☆ ${a.title}`, '');
    lines.push(`原文地址：${a.url}`, `发布时间：${a.publishTime}`, '', a.content.trim());
    return lines.join('\n');
  }

  function buildSinglePrefix(article) {
    const parts = ['LOFTER'];
    if (author) parts.push(author);
    if (article.collectionName) parts.push(article.collectionName);
    parts.push(article.title);
    return safeFileName(parts.join('_'));
  }

  const FileNames = {
    singleTextFile(article) { return `${buildSinglePrefix(article)}.${fileExt()}`; },
    singleImageFile(article, index, url, indexWidth) {
      const imageIndexPadded = String(index + 1).padStart(indexWidth, '0');
      const articleUrl = (article.url || location.href).replace(/^https?:\/\//, '');
      return `${buildSinglePrefix(article)}_${safeFileName(articleUrl)}_${imageIndexPadded}.${imageExt(url)}`;
    },
    archiveFolder({ keyword = '' } = {}) {
      return safeFileName(keyword ? `${keyword}_${author}` : author);
    },
    archiveMergedTextFile(folder, collectionName = '') {
      return `${folder}/${safeFileName(collectionName ? `${collectionName}_${author}` : `散章_${author}`)}.${fileExt()}`;
    },
    archiveEntryPrefix(article, { itemWidth, seq }) {
      const posPadded = String(article.pos).padStart(itemWidth, '0');
      const seqPadded = String(seq).padStart(itemWidth, '0');
      return article.collectionName
        ? `${safeFileName(article.collectionName)}/${posPadded}_${safeFileName(article.title)}`
        : `${seqPadded}_${safeFileName(article.title)}`;
    },
    archiveArticleTextFile(folder, article, ctx) {
      return `${folder}/${this.archiveEntryPrefix(article, ctx)}.${fileExt()}`;
    },
    archiveImageFile(folder, article, ctx, imgIndex, url, imageWidth) {
      const prefix = this.archiveEntryPrefix(article, ctx);
      const imageIndexPadded = String(imgIndex + 1).padStart(imageWidth, '0');
      const articleUrl = (article.url || location.href).replace(/^https?:\/\//, '');
      return `${folder}/${prefix}_${safeFileName(articleUrl)}_${imageIndexPadded}.${imageExt(url)}`;
    },
  };

  function htmlToMarkdown(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent;
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const tag = node.tagName.toLowerCase();
    const children = () => Array.from(node.childNodes).map(htmlToMarkdown).join('');
    switch (tag) {
      case 'br': return '\n';
      case 'b': case 'strong': return `**${children().trim()}**`;
      case 'i': case 'em': return `*${children().trim()}*`;
      case 'a': {
        const href = node.getAttribute('href') || '';
        const text = children().trim();
        return href ? `[${text}](${href})` : text;
      }
      case 'img': {
        const src = node.getAttribute('src') || node.getAttribute('data-src') || '';
        const alt = node.getAttribute('alt') || '';
        return src ? `![${alt}](${src})` : '';
      }
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': {
        const level = '#'.repeat(Number(tag[1]));
        return `\n${level} ${children().trim()}\n`;
      }
      case 'blockquote': {
        const inner = children().trim().split('\n').map(l => `> ${l}`).join('\n');
        return `\n${inner}\n`;
      }
      case 'pre': {
        const code = node.querySelector('code');
        return `\n\`\`\`\n${(code ? code.textContent : node.textContent).trim()}\n\`\`\`\n`;
      }
      case 'code': return `\`${node.textContent}\``;
      case 'ul': return '\n' + Array.from(node.children).map(li => `- ${htmlToMarkdown(li).trim()}`).join('\n') + '\n';
      case 'ol': return '\n' + Array.from(node.children).map((li, i) => `${i + 1}. ${htmlToMarkdown(li).trim()}`).join('\n') + '\n';
      case 'li': return children();
      case 'p': case 'div': return `${children().trim()}\n\n`;
      default: return children();
    }
  }

  function extractText(root) {
    for (const sel of CONTENT_SELECTORS) {
      const elems = root.querySelectorAll(sel);
      if (!elems.length) continue;
      const text = Array.from(elems).map(e => isMd() ? htmlToMarkdown(e).trim() : e.textContent.trim()).join('\n\n');
      if (text.length > 0) return text;
    }
    return '';
  }

  function sanitizeContentHtml(html) {
    if (!html) return '';
    const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
    const root = doc.body.firstChild;
    if (!root) return '';
    root.querySelectorAll('script, iframe, style, link, meta, object, embed').forEach(el => el.remove());
    root.querySelectorAll('*').forEach(el => {
      [...el.attributes].forEach(attr => { if (/^on/i.test(attr.name)) el.removeAttribute(attr.name); });
    });
    return root.innerHTML;
  }

  function collectImagesFromHtml(html) {
    const urls = [];
    if (!html) return urls;
    const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
    for (const img of doc.querySelectorAll('img')) {
      const src = img.getAttribute('src') || img.getAttribute('data-src') || '';
      if (!src) continue;
      const clean = rewriteImageHost(src.split('?')[0]);
      if (clean && !urls.includes(clean)) urls.push(clean);
    }
    return urls;
  }

  function rewriteHtmlImages(html, map) {
    if (!html) return '';
    const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
    const root = doc.body.firstChild;
    if (!root) return '';
    for (const img of root.querySelectorAll('img')) {
      const src = img.getAttribute('src') || img.getAttribute('data-src') || '';
      const clean = src ? rewriteImageHost(src.split('?')[0]) : '';
      const replacement = clean ? map.get(clean) : '';
      if (replacement) {
        img.setAttribute('src', replacement);
      } else {
        img.remove();
        continue;
      }
      img.removeAttribute('data-src');
      img.removeAttribute('srcset');
    }
    return root.innerHTML;
  }

  function hashUrl(url) {
    let h = 0;
    for (let i = 0; i < url.length; i++) h = (h * 31 + url.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  function wrapHtml(title, bodyHtml, { toc = '' } = {}) {
    return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>body{max-width:820px;margin:0 auto;padding:24px 16px;font:16px/1.8 -apple-system,sans-serif;color:#333;background:#f5f6f8}article{background:#fff;padding:24px 32px;border-radius:8px;box-shadow:0 1px 4px rgba(0,0,0,.06);margin-bottom:24px}h1{font-size:24px;border-bottom:2px solid #1e90ff;padding-bottom:8px;margin-top:0}h2{font-size:20px;margin-top:0}.meta{color:#888;font-size:13px;margin-bottom:16px;line-height:1.6}.meta a{color:#1e90ff;word-break:break-all}.content img{max-width:100%;height:auto;border-radius:4px;margin:8px 0;display:block}.content p{margin:0 0 12px}.content blockquote{border-left:3px solid #ddd;margin:12px 0;padding:4px 16px;color:#666;background:#f7f7f7}.content pre{background:#f4f4f4;padding:12px;border-radius:4px;overflow-x:auto}.content code{background:#f0f0f0;padding:2px 4px;border-radius:3px;font-size:.9em}.toc{background:#fff;padding:16px 24px;border-radius:8px;margin-bottom:24px;box-shadow:0 1px 4px rgba(0,0,0,.06)}.toc h2{font-size:18px;margin:0 0 12px}.toc ol{margin:0;padding-left:20px}.toc a{color:#1e90ff;text-decoration:none}.toc a:hover{text-decoration:underline}hr.sep{border:none;border-top:1px dashed #ddd;margin:32px 0}</style></head><body>${toc}${bodyHtml}</body></html>`;
  }

  function articleTimestamp(article) {
    const p = article?.publishTime;
    if (!p) return null;
    if (typeof p === 'number') return p;
    const m = String(p).match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{1,2}))?/);
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]) || 0, Number(m[5]) || 0).getTime() : null;
  }

  function matchesDateFilter(article, { before, after, exact }) {
    if (!before && !after && !exact) return true;
    const ts = articleTimestamp(article);
    if (ts === null) return false;
    if (before && ts >= before.getTime()) return false;
    if (after && ts < after.getTime()) return false;
    if (exact && (ts < exact.start.getTime() || ts >= exact.end.getTime())) return false;
    return true;
  }

  function hasDateFilter({ before, after, exact }) { return Boolean(before || after || exact); }

  function getCookie(name) {
    const m = document.cookie.match(new RegExp('(?:^|; )' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : '';
  }

  async function requestWithRetry(opts, { retries = HTTP_RETRIES, delayMs = HTTP_RETRY_DELAY } = {}) {
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const resp = await GM.xmlHttpRequest(opts);
        if (resp.status === 200) return resp;
        lastErr = new Error(`HTTP ${resp.status}`);
        if (resp.status >= 400 && resp.status < 500 && resp.status !== 408 && resp.status !== 429) throw lastErr;
      } catch (e) {
        lastErr = e;
        if (e.message && /^HTTP 4\d\d$/.test(e.message) && e.message !== 'HTTP 408' && e.message !== 'HTTP 429') throw e;
      }
      if (attempt < retries) await delay(delayMs);
    }
    throw lastErr || new Error('请求失败');
  }

  async function fetchCollectionPosts(collectionId, offset = 0) {
    await taskControl.checkpoint();
    const auth = getCookie('LOFTER-PHONE-LOGIN-AUTH');
    const resp = await requestWithRetry({
      method: 'POST', url: `https://api.lofter.com/v1.1/postCollection.api?product=${API_PRODUCT}`,
      headers: { 'Accept-Encoding': 'br,gzip', 'content-type': 'application/x-www-form-urlencoded; charset=utf-8', ...(auth ? { 'lofter-phone-login-auth': auth } : {}) },
      data: `method=getCollectionDetail&offset=${offset}&limit=${COLLECTION_PAGE_SIZE}&collectionid=${collectionId}&order=1`, timeout: 30_000,
    });
    try {
      const data = JSON.parse(resp.responseText);
      return { items: data?.response?.items || [], total: Number(data?.response?.collection?.postCount) || 0 };
    } catch { return { items: [], total: 0 }; }
  }

  async function fetchAuthorLoosePostsByApi(onProgress) {
    const blogdomain = getArchiveBlogdomain();
    const allPosts = []; const seen = new Set(); let offset = 0; let total = 0;
    while (offset < MAX_LOOSE_OFFSET) {
      await taskControl.checkpoint();
      onProgress?.(`获取散章 offset=${offset}…`);
      const body = new URLSearchParams({ method: 'getPostLists', blogdomain, offset: String(offset), limit: String(LOOSE_LIMIT) });
      let resp;
      try { resp = await requestWithRetry({ method: 'POST', url: `https://api.lofter.com/v2.0/blogHomePage.api?product=${LOOSE_API_PRODUCT}`, headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' }, data: body.toString(), timeout: 30_000 }); } catch { break; }
      let data; try { data = JSON.parse(resp.responseText); } catch { break; }
      const posts = data?.response?.posts || [];
      if (!Array.isArray(posts) || !posts.length) break;
      const respTotal = Number(data?.response?.total); if (respTotal > 0) total = respTotal;
      let newCount = 0;
      for (const raw of posts) {
        const post = raw.post || raw;
        const url = post.blogPageUrl || post.postUrl || '';
        if (!url || seen.has(url)) continue;
        seen.add(url); newCount++;
        if (post.postCollection?.name) continue;
        allPosts.push({ url, title: post.title || post.noticeLinkTitle || '', tags: Array.isArray(post.tagList) ? post.tagList.filter(Boolean).join(' ') : '', postId: post.id || post.postId || 0, collectionName: '', publishTime: post.publishTime || 0 });
      }
      if (total > 0 && seen.size >= total) break;
      if (newCount === 0) break;
      offset += posts.length;
      if (total === 0 && posts.length < 100) break;
      await delay(500);
    }
    return allPosts;
  }

  async function fetchAuthorPostsByApi(onProgress) {
    const allPosts = []; const seen = new Set();
    const pushPost = (url, title, tags, postId, collectionName, publishTime) => {
      if (!url || seen.has(url)) return;
      seen.add(url);
      allPosts.push({ url, title, tags, postId, collectionName, publishTime: publishTime || 0 });
    };
    let collections = [];
    try { collections = await fetchAuthorCollections(); } catch { collections = []; }
    if (collections.length) {
      for (let idx = 0; idx < collections.length; idx++) {
        const collection = collections[idx];
        await taskControl.checkpoint();
        onProgress?.(`获取合集 ${idx + 1}/${collections.length}：${collection.name}`);
        try {
          let offset = 0, fetched = 0;
          while (true) {
            const { items, total } = await fetchCollectionPosts(collection.id, offset);
            if (!items.length) break;
            for (const item of items) {
              const post = item.post || item;
              pushPost(post.blogPageUrl || post.postUrl || '', post.title || post.noticeLinkTitle || '', Array.isArray(post.tagList) ? post.tagList.filter(Boolean).join(' ') : '', post.id || post.postId || 0, collection.name, post.publishTime);
            }
            fetched += items.length;
            if (items.length < COLLECTION_PAGE_SIZE || (total > 0 && fetched >= total)) break;
            offset += COLLECTION_PAGE_SIZE; await delay(500);
          }
          await delay(300);
        } catch (e) { if (e.message === 'CANCELLED') throw e; }
      }
    }
    try {
      const loosePosts = await fetchAuthorLoosePostsByApi(onProgress);
      for (const p of loosePosts) pushPost(p.url, p.title, p.tags, p.postId, p.collectionName, p.publishTime);
    } catch (e) { if (e.message === 'CANCELLED') throw e; }
    return allPosts;
  }

  async function tryFetchDetailApi(parsed, auth, digest) {
    try {
      const resp = await requestWithRetry({
        method: 'POST', url: `https://api.lofter.com/oldapi/post/detail.api?product=${API_PRODUCT}`,
        headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://www.lofter.com/', 'lofproduct': API_PRODUCT, ...(auth ? { 'lofter-phone-login-auth': auth } : {}), 'Content-Type': 'application/x-www-form-urlencoded' },
        data: new URLSearchParams({ targetblogid: String(parsed.blogId), postid: String(parsed.postId), supportposttypes: '1,2,3,4,5,6', offset: '0', requestType: '0', postdigestnew: digest, checkpwd: '1', needgetpoststat: '1' }).toString(),
        timeout: 15_000
      }, { retries: 1, delayMs: 500 });
      const post = JSON.parse(resp.responseText)?.response?.posts?.[0]?.post || null;
      return { post, reason: post ? '' : 'empty' };
    } catch (e) { return { post: null, reason: e.message || 'network' }; }
  }

  async function fetchPostDetail(url) {
    await taskControl.checkpoint();
    const parsed = url.match(/https?:\/\/([^/]+\.lofter\.com)\/post\/([0-9a-f]+)_([0-9a-f]+)/i);
    if (!parsed) return { post: null, reason: '无法解析 URL' };
    const auth = getCookie('LOFTER-PHONE-LOGIN-AUTH'); let lastReason = '';
    for (const digest of ['0', '1']) {
      const { post, reason } = await tryFetchDetailApi({ blogId: parseInt(parsed[2], 16), postId: parseInt(parsed[3], 16) }, auth, digest);
      if (post) return { post, reason: '' };
      lastReason = reason;
    }
    return { post: null, reason: lastReason || 'unknown' };
  }

  async function fetchArticleFromHtml(url) {
    try {
      const resp = await requestWithRetry({ method: 'GET', url, timeout: 15_000, headers: { 'User-Agent': 'Mozilla/5.0' } }, { retries: 1, delayMs: 500 });
      const doc = new DOMParser().parseFromString(resp.responseText, 'text/html');
      const title = doc.querySelector('.post-title, h1.title, .m-title, .article-title')?.textContent.trim() || '';
      const bodyEl = doc.querySelector('.post-content, .m-post, .article-content, .content, .text');
      if (!bodyEl) return null;
      const content = extractText(bodyEl); if (!content) return null;
      const contentHtml = sanitizeContentHtml(bodyEl.innerHTML);
      const images = [];
      for (const img of bodyEl.querySelectorAll('img')) {
        const src = img.getAttribute('src') || img.getAttribute('data-src') || '';
        if (src) { const clean = rewriteImageHost(src.split('?')[0]); if (!images.includes(clean)) images.push(clean); }
      }
      return { url, title: title || '未命名', content, contentHtml, images, publishTime: '', collectionId: '', collectionName: '', pos: 0 };
    } catch { return null; }
  }

  async function fetchArticle(url) {
    const { post, reason } = await fetchPostDetail(url);
    if (post) return parseApiArticle(post);
    const htmlArticle = await fetchArticleFromHtml(url);
    if (htmlArticle) return htmlArticle;
    throw new Error(`详情 API（${reason}）与 HTML 抓取均失败`);
  }

  async function fetchAuthorCollections() {
    const auth = getCookie('LOFTER-PHONE-LOGIN-AUTH');
    if (!auth) throw new Error('未找到 LOFTER 登录 Cookie');
    const resp = await requestWithRetry({
      method: 'GET', url: `https://api.lofter.com/v1.1/postCollection.api?method=getCollectionList&needViewCount=1&blogdomain=${getArchiveBlogdomain()}&product=${API_PRODUCT}`,
      headers: { 'Accept-Encoding': 'br,gzip', 'content-type': 'application/x-www-form-urlencoded; charset=utf-8', 'lofter-phone-login-auth': auth }, timeout: 10_000
    });
    const response = JSON.parse(resp.responseText).response;
    if (Array.isArray(response)) return response.map(normalizeCollectionMeta).filter(Boolean);
    for (const c of [response.collections, response.postCollections, response.postCollectionList, response.data, response.list, response.result]) {
      if (Array.isArray(c)) return c.map(normalizeCollectionMeta).filter(Boolean);
    }
    return [];
  }

  function normalizeCollectionMeta(collection) {
    const name = collection?.name?.trim();
    return name ? { id: String(collection.id ?? ''), name, postCount: Number(collection.postCount) || 0 } : null;
  }

  function extractImages(post) {
    const result = []; const push = u => { if (!u) return; const clean = rewriteImageHost(u.split('?')[0]); if (!result.includes(clean)) result.push(clean); };
    try {
      let links = typeof post.photoLinks === 'string' ? JSON.parse(post.photoLinks || '[]') : post.photoLinks;
      if (Array.isArray(links)) links.forEach(p => push(p?.raw || p?.orign || p?.origin || ''));
    } catch { }
    if (result.length) return result;
    if (post.content) {
      const doc = new DOMParser().parseFromString(post.content, 'text/html');
      doc.querySelectorAll('img').forEach(img => push(img.getAttribute('src') || img.getAttribute('data-src') || ''));
    }
    if (result.length) return result;
    try {
      let first = typeof post.firstImageUrl === 'string' ? JSON.parse(post.firstImageUrl || '[]') : post.firstImageUrl;
      if (Array.isArray(first)) { const best = first.filter(Boolean).pop(); if (best) push(best); }
    } catch { }
    return result;
  }

  function parseApiArticle(post) {
    const doc = new DOMParser().parseFromString(`<div class="post-content">${post.content}</div>`, 'text/html');
    const content = extractText(doc.body);
    const contentHtml = sanitizeContentHtml(post.content || '');
    const images = extractImages(post);
    const captionText = (post.caption || '').replace(/<[^>]+>/g, '').trim();
    return {
      url: post.blogPageUrl || '', title: post.title || post.noticeLinkTitle || captionText || post.postCollection?.name || '未命名',
      content, contentHtml, images, publishTime: post.publishTime ? formatDate(post.publishTime) : '',
      collectionId: post.postCollection?.id ? String(post.postCollection.id) : '', collectionName: post.postCollection?.name || '', pos: post.pos || 0
    };
  }

  async function autoScrollAndCollect(onProgress) {
    const collected = new Map();
    const record = () => {
      for (const el of $$("a[href*='/post/']")) {
        if (collected.has(el.href)) continue;
        collected.set(el.href, { url: el.href, title: el.querySelector('h3')?.textContent.trim() || el.querySelector('p')?.textContent.replace(/\s+/g, ' ').trim() || '' });
      }
    };
    record();
    const observer = new MutationObserver(record); observer.observe(document.body, { childList: true, subtree: true });
    let lastCount = collected.size, stable = 0;
    try {
      for (let i = 0; i < SCROLL_MAX_ATTEMPTS; i++) {
        await taskControl.checkpoint();
        window.scrollTo(0, document.body.scrollHeight);
        await delay(SCROLL_INTERVAL); record();
        onProgress?.(`页面滚动中，已收集 ${collected.size} 篇…`);
        if (collected.size === lastCount) { if (++stable >= 3) break; } else { stable = 0; lastCount = collected.size; }
      }
    } finally { observer.disconnect(); }
    return [...collected.values()];
  }

  async function fetchAll(articles, onProgress) {
    const results = new Array(articles.length); const failures = []; let completed = 0, cursor = 0;
    async function worker() {
      while (true) {
        if (taskControl.isCancelled()) return;
        const i = cursor++; if (i >= articles.length) return;
        await taskControl.checkpoint();
        try { results[i] = await fetchArticle(articles[i].url); }
        catch (e) { if (e.message === 'CANCELLED') return; results[i] = null; failures.push({ url: articles[i].url, reason: e.message }); }
        completed++; onProgress?.(completed, articles.length);
        if (FETCH_DELAY > 0) await delay(FETCH_DELAY);
      }
    }
    await Promise.all(Array.from({ length: Math.min(FETCH_CONCURRENCY, articles.length) }, () => worker()));
    if (taskControl.isCancelled()) throw new Error('CANCELLED');
    lastFetchFailures = failures;
    return results.filter(Boolean);
  }

  async function retryFailedFetch(setStatus) {
    if (!lastFetchFailures.length) return [];
    const retryLinks = lastFetchFailures.map(f => ({ url: f.url, title: '' }));
    lastFetchFailures = [];
    setStatus(`重试失败文章（${retryLinks.length} 篇）…`);
    return fetchAll(retryLinks, (cur, tot) => setStatus(`重试抓取 ${cur}/${tot}…`));
  }

  function exportSingle(article) {
    downloadBlob(new Blob([`${formatArticle(article)}\n`], { type: 'text/plain;charset=utf-8' }), FileNames.singleTextFile(article));
  }

  async function exportSingleHtml(article, onProgress) {
    const urls = collectImagesFromHtml(article.contentHtml || '');
    const urlToData = new Map(); let done = 0;
    for (const u of urls) {
      await taskControl.checkpoint();
      const blob = await fetchImageAsBlob(u);
      if (blob) urlToData.set(u, await blobToDataUrl(blob));
      done++; onProgress?.(`下载图片 ${done}/${urls.length}`);
    }
    const html = wrapHtml(article.title, `<article><h1>${escapeHtml(article.title)}</h1><div class="meta">原文地址：<a href="${escapeHtml(article.url)}">${escapeHtml(article.url)}</a><br>发布时间：${escapeHtml(article.publishTime || '未知')}</div><div class="content">${rewriteHtmlImages(article.contentHtml || '', urlToData)}</div></article>`);
    downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), FileNames.singleTextFile(article));
  }

  function mergeArticles(articles, { collectionName = '', skipSort = false } = {}) {
    const sorted = skipSort ? articles : [...articles].sort((a, b) => a.pos - b.pos);
    return (isMd() && collectionName ? `# ${collectionName}\n\n` : '') + sorted.map(a => `${formatArticle(a, { showTitle: true })}\n\n${'─'.repeat(36)}\n`).join('\n');
  }

  async function exportArchive(articles, keyword, onProgress) {
    const folder = FileNames.archiveFolder({ keyword });
    const zipBuilder = new StreamZipBuilder(folder, { enableSplit: settings.splitZip, partSizeMb: settings.splitZipMb });
    const collectionGroups = new Map(); const looseArticles = [];
    let fileCount = 0;

    for (const a of articles) {
      if (a.collectionName) {
        if (!collectionGroups.has(a.collectionName)) collectionGroups.set(a.collectionName, []);
        collectionGroups.get(a.collectionName).push(a);
      } else looseArticles.push(a);
    }

    for (const [name, group] of collectionGroups) {
      const strategy = getCollectionStrategy(name);
      if (strategy === GROUP_STRATEGY.SKIP) continue;
      if (strategy === GROUP_STRATEGY.MERGE) {
        await zipBuilder.addFile(FileNames.archiveMergedTextFile(folder, name), fflate.strToU8(mergeArticles(group, { collectionName: name })), { compress: true });
        fileCount++;
      } else {
        const sorted = [...group].sort((a, b) => a.pos - b.pos);
        const itemWidth = sequenceWidth(Math.max(...sorted.map(a => a.pos || 0), 1));
        for (const article of sorted) {
          const ctx = { index: 0, total: sorted.length, itemWidth, seq: 0 };
          await zipBuilder.addFile(FileNames.archiveArticleTextFile(folder, article, ctx), fflate.strToU8(formatArticle(article)), { compress: true });
          fileCount++;
        }
      }
    }

    if (settings.looseStrategy === GROUP_STRATEGY.MERGE && looseArticles.length) {
      await zipBuilder.addFile(FileNames.archiveMergedTextFile(folder, keyword), fflate.strToU8(mergeArticles([...looseArticles].reverse(), { skipSort: true })), { compress: true });
      fileCount++;
    } else if (settings.looseStrategy === GROUP_STRATEGY.SINGLE) {
      const looseWidth = sequenceWidth(looseArticles.length);
      for (let i = 0; i < looseArticles.length; i++) {
        await zipBuilder.addFile(FileNames.archiveArticleTextFile(folder, looseArticles[i], { index: i, total: looseArticles.length, itemWidth: looseWidth, seq: i + 1 }), fflate.strToU8(formatArticle(looseArticles[i])), { compress: true });
        fileCount++;
      }
    }

    if (!settings.skipImages) {
      const exportedArticles = articles.filter(a => a.collectionName ? getCollectionStrategy(a.collectionName) !== GROUP_STRATEGY.SKIP : settings.looseStrategy !== GROUP_STRATEGY.SKIP);
      const allSorted = [...exportedArticles].sort((a, b) => a.collectionName !== b.collectionName ? a.collectionName.localeCompare(b.collectionName) : a.pos - b.pos);
      const imageTasks = [];
      for (let i = 0; i < allSorted.length; i++) {
        const article = allSorted[i];
        if (!article.images?.length) continue;
        const imageWidth = sequenceWidth(article.images.length);
        let itemWidth, seq;
        if (article.collectionName) {
          itemWidth = sequenceWidth(Math.max(...collectionGroups.get(article.collectionName).map(a => a.pos || 0), 1)); seq = 0;
        } else {
          itemWidth = sequenceWidth(looseArticles.length); seq = looseArticles.indexOf(article) + 1;
        }
        const ctx = { index: i, total: allSorted.length, itemWidth, seq };
        for (let j = 0; j < article.images.length; j++) {
          imageTasks.push({ url: article.images[j], path: FileNames.archiveImageFile(folder, article, ctx, j, article.images[j], imageWidth) });
        }
      }
      if (imageTasks.length > 0) {
        let cursor = 0, completed = 0; const totalImgs = imageTasks.length;
        let writeChain = Promise.resolve();
        async function imgWorker() {
          while (true) {
            if (taskControl.isCancelled()) return;
            const idx = cursor++; if (idx >= totalImgs) return;
            await taskControl.checkpoint();
            const task = imageTasks[idx];
            const blob = await fetchImageAsBlob(task.url);
            if (blob) {
              const buf = new Uint8Array(await blob.arrayBuffer());
              writeChain = writeChain.then(async () => {
                if (taskControl.isCancelled()) return;
                await zipBuilder.addFile(task.path, buf, { compress: false });
                fileCount++;
              });
              await writeChain;
            }
            completed++;
            onProgress?.(`图片 ${completed}/${totalImgs}（${formatBytes(zipBuilder.totalBytesWritten)}）`);
            if (IMG_DELAY > 0) await delay(IMG_DELAY);
          }
        }
        await Promise.all(Array.from({ length: Math.min(IMG_CONCURRENCY, totalImgs) }, () => imgWorker()));
        await writeChain;
      }
    }

    if (taskControl.isCancelled()) throw new Error('CANCELLED');
    if (fileCount === 0) throw new Error('当前设置会跳过全部内容，没有可导出的文章');
    onProgress?.('正在完成最后封装…');
    const result = await zipBuilder.finish();
    if (result.parts > 1) addLog(`已按 ${settings.splitZipMb}MB 分卷导出为 ${result.parts} 个 ZIP`);
  }

  async function exportArchiveHtml(articles, keyword, onProgress) {
    const folder = FileNames.archiveFolder({ keyword });
    const zipBuilder = new StreamZipBuilder(folder, { enableSplit: settings.splitZip, partSizeMb: settings.splitZipMb });
    const collectionGroups = new Map(); const looseArticles = [];
    let fileCount = 0;

    for (const a of articles) {
      if (a.collectionName) {
        if (!collectionGroups.has(a.collectionName)) collectionGroups.set(a.collectionName, []);
        collectionGroups.get(a.collectionName).push(a);
      } else looseArticles.push(a);
    }

    const urlToPath = new Map();
    if (!settings.skipImages) {
      const allUrlsSet = new Set();
      for (const a of articles) {
        const skipped = a.collectionName ? getCollectionStrategy(a.collectionName) === GROUP_STRATEGY.SKIP : settings.looseStrategy === GROUP_STRATEGY.SKIP;
        if (!skipped) collectImagesFromHtml(a.contentHtml || '').forEach(u => allUrlsSet.add(u));
      }
      const uniqueUrls = Array.from(allUrlsSet);
      if (uniqueUrls.length > 0) {
        let cursor = 0, imgDone = 0; const imgTotal = uniqueUrls.length;
        let writeChain = Promise.resolve();
        async function imgWorker() {
          while (true) {
            if (taskControl.isCancelled()) return;
            const idx = cursor++; if (idx >= imgTotal) return;
            await taskControl.checkpoint();
            const url = uniqueUrls[idx];
            const blob = await fetchImageAsBlob(url);
            if (blob) {
              const path = `images/${hashUrl(url)}.${imageExt(url)}`;
              const buf = new Uint8Array(await blob.arrayBuffer());
              writeChain = writeChain.then(async () => {
                if (taskControl.isCancelled()) return;
                await zipBuilder.addFile(`${folder}/${path}`, buf, { compress: false });
                urlToPath.set(url, path);
                fileCount++;
              });
              await writeChain;
            }
            imgDone++;
            onProgress?.(`图片 ${imgDone}/${imgTotal}（${formatBytes(zipBuilder.totalBytesWritten)}）`);
          }
        }
        await Promise.all(Array.from({ length: Math.min(IMG_CONCURRENCY, imgTotal) }, () => imgWorker()));
        await writeChain;
      }
    }

    const makeArticleBlock = (a, id) => `<article id="${id}"><h2>${escapeHtml(a.title)}</h2><div class="meta">原文地址：<a href="${escapeHtml(a.url)}">${escapeHtml(a.url)}</a><br>发布时间：${escapeHtml(a.publishTime || '未知')}${a.collectionName ? `<br>合集：${escapeHtml(a.collectionName)}` : ''}</div><div class="content">${rewriteHtmlImages(a.contentHtml || '', urlToPath)}</div></article>`;
    const writeMerged = async (name, list) => {
      const sorted = [...list].sort((a, b) => a.pos - b.pos);
      const toc = sorted.length > 1 ? `<div class="toc"><h2>目录</h2><ol>${sorted.map((a, i) => `<li><a href="#a${i}">${escapeHtml(a.title)}</a></li>`).join('')}</ol></div>` : '';
      const htmlStr = wrapHtml(name || `散章 - ${author}`, sorted.map((a, i) => makeArticleBlock(a, `a${i}`)).join('\n<hr class="sep">\n'), { toc });
      await zipBuilder.addFile(`${folder}/${safeFileName(name ? `${name} - ${author}` : `散章 - ${author}`)}.html`, fflate.strToU8(htmlStr), { compress: true });
      fileCount++;
    };
    const writeSingles = async (list, prefix) => {
      const sorted = [...list].sort((a, b) => a.pos - b.pos); const width = sequenceWidth(sorted.length);
      for (let i = 0; i < sorted.length; i++) {
        const a = sorted[i];
        const htmlStr = wrapHtml(a.title, `<article><h1>${escapeHtml(a.title)}</h1><div class="meta">原文地址：<a href="${escapeHtml(a.url)}">${escapeHtml(a.url)}</a><br>发布时间：${escapeHtml(a.publishTime || '未知')}</div><div class="content">${rewriteHtmlImages(a.contentHtml || '', urlToPath)}</div></article>`);
        await zipBuilder.addFile(`${folder}/${prefix ? `${prefix}/` : ''}${String(i + 1).padStart(width, '0')}_${safeFileName(a.title)}.html`, fflate.strToU8(htmlStr), { compress: true });
        fileCount++;
      }
    };

    for (const [name, group] of collectionGroups) {
      const strategy = getCollectionStrategy(name);
      if (strategy === GROUP_STRATEGY.SKIP) continue;
      if (strategy === GROUP_STRATEGY.MERGE) await writeMerged(name, group); else await writeSingles(group, safeFileName(name));
    }
    if (settings.looseStrategy === GROUP_STRATEGY.MERGE && looseArticles.length) await writeMerged(keyword || '', [...looseArticles].reverse());
    else if (settings.looseStrategy === GROUP_STRATEGY.SINGLE) await writeSingles(looseArticles, '');

    if (taskControl.isCancelled()) throw new Error('CANCELLED');
    if (fileCount === 0) throw new Error('当前设置会跳过全部内容，没有可导出的文章');
    onProgress?.('正在完成最后封装…');
    const result = await zipBuilder.finish();
    if (result.parts > 1) addLog(`已按 ${settings.splitZipMb}MB 分卷导出为 ${result.parts} 个 ZIP`);
  }

  async function downloadImages(article, onProgress) {
    if (!article.images?.length) return;
    const imageWidth = sequenceWidth(article.images.length); let cursor = 0, completed = 0;
    async function worker() {
      while (true) {
        if (taskControl.isCancelled()) return;
        const i = cursor++; if (i >= article.images.length) return;
        await taskControl.checkpoint();
        const blob = await fetchImageAsBlob(article.images[i]);
        if (blob) downloadBlob(blob, FileNames.singleImageFile(article, i, article.images[i], imageWidth));
        completed++; onProgress?.(`下载图片 ${completed}/${article.images.length}`);
        if (IMG_DELAY > 0) await delay(IMG_DELAY);
      }
    }
    await Promise.all(Array.from({ length: Math.min(IMG_CONCURRENCY, article.images.length) }, () => worker()));
  }

  async function fetchImageAsBlob(imgUrl) {
    const cleanUrl = rewriteImageHost(imgUrl.split('?')[0]).replace(/^http:/, 'https:');
    for (let attempt = 0; attempt <= IMG_RETRIES; attempt++) {
      try {
        const resp = await GM.xmlHttpRequest({ method: 'GET', url: cleanUrl, responseType: 'blob', timeout: 30_000, headers: { 'Referer': 'https://www.lofter.com/', 'User-Agent': 'Mozilla/5.0' } });
        if (resp.status !== 200 || !resp.response || resp.response.size === 0) {
          if (attempt < IMG_RETRIES) { await delay(500); continue; } return null;
        }
        return resp.response;
      } catch {
        if (attempt < IMG_RETRIES) { await delay(500); continue; } return null;
      }
    }
    return null;
  }

  const STYLE_ID = 'lh-helper-styles';

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      .lh-export-btn { display: inline-flex; align-items: center; justify-content: center; height: 20px; min-width: 26px; padding: 0 6px; margin-left: 8px; background: #ff8200; color: #fff; border-radius: 3px; font-size: 11px; font-weight: 600; cursor: pointer; vertical-align: middle; white-space: nowrap; box-sizing: border-box; user-select: none; font-family: inherit; line-height: 1; transition: background-color .15s, opacity .15s; letter-spacing: .02em; }
      .lh-export-btn:hover { background: #ff6a00; }
      .lh-export-btn.lh-disabled { opacity: .55; cursor: not-allowed; pointer-events: none; }
      .lh-fab { position: fixed; right: 20px; bottom: 20px; z-index: 2147483647; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; font: 13px/1.5 system-ui, sans-serif; pointer-events: none; }
      .lh-fab > * { pointer-events: auto; }
      .lh-fab-bar { display: flex; align-items: center; gap: 4px; padding: 6px 10px; background: rgba(255, 255, 255, 0.96); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); border-radius: 999px; border: 1px solid #e5e7eb; box-shadow: 0 6px 24px rgba(0, 0, 0, 0.12); user-select: none; }
      .lh-fab-handle { cursor: grab; padding: 4px 6px; color: #9ca3af; font-size: 15px; line-height: 1; letter-spacing: -2px; user-select: none; touch-action: none; }
      .lh-fab-handle:active { cursor: grabbing; }
      .lh-fab-btn { width: 30px; height: 30px; border-radius: 50%; border: none; background: #f3f4f6; color: #374151; cursor: pointer; font-size: 14px; display: flex; align-items: center; justify-content: center; transition: background-color .15s, transform .1s; padding: 0; font-family: inherit; }
      .lh-fab-btn:hover { background: #e5e7eb; }
      .lh-fab-btn:active { transform: scale(0.94); }
      .lh-fab-settings { color: #1d4ed8; } .lh-fab-pause { color: #b45309; } .lh-fab-pause.lh-paused { color: #15803d; } .lh-fab-cancel { color: #b91c1c; }
      .lh-settings-panel { position: fixed; z-index: 2147483646; width: 280px; height: 420px; min-width: 240px; min-height: 220px; max-width: 80vw; max-height: 80vh; overflow: auto; resize: both; padding: 14px 16px; background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; box-shadow: 0 8px 32px rgba(0, 0, 0, 0.15); color: #374151; font: 13px/1.55 system-ui, sans-serif; display: none; box-sizing: border-box; }
      .lh-settings-panel::-webkit-scrollbar { width: 6px; height: 6px; } .lh-settings-panel::-webkit-scrollbar-thumb { background: #d1d5db; border-radius: 3px; }
      .lh-settings-title { margin: 0 0 12px; font-size: 14px; font-weight: 600; color: #111827; text-align: center; }
      .lh-setting-group { margin-bottom: 12px; }
      .lh-setting-label { font-size: 12px; color: #6b7280; font-weight: 600; margin-bottom: 6px; }
      .lh-setting-options-row, .lh-setting-options-row-3, .lh-setting-options-vertical { display: flex; gap: 6px; }
      .lh-setting-options-row-3 { flex-wrap: wrap; } .lh-setting-options-vertical { flex-direction: column; }
      .lh-setting-radio { display: inline-flex; align-items: center; gap: 4px; padding: 4px 8px; border: 1px solid #e5e7eb; border-radius: 6px; background: #fff; cursor: pointer; font-size: 12px; color: #374151; transition: border-color .15s, background-color .15s; flex: 1 1 auto; min-width: 0; justify-content: center; }
      .lh-setting-radio:hover { border-color: #d1d5db; background: #f9fafb; }
      .lh-setting-radio:has(input:checked) { border-color: #93c5fd; background: #eff6ff; color: #1d4ed8; }
      .lh-setting-radio input { margin: 0; accent-color: #2563eb; }
      .lh-setting-checkbox { display: inline-flex; align-items: center; gap: 6px; padding: 4px 8px; border: 1px solid #e5e7eb; border-radius: 6px; background: #fff; cursor: pointer; font-size: 12px; color: #374151; width: 100%; box-sizing: border-box; transition: border-color .15s, background-color .15s; }
      .lh-setting-checkbox:has(input:checked) { border-color: #fbbf24; background: #fffbeb; color: #b45309; }
      .lh-setting-checkbox input { margin: 0; accent-color: #f59e0b; }
      .lh-split-box { margin-top: 6px; padding: 8px; border: 1px solid #e5e7eb; border-radius: 8px; background: #fafafa; display: flex; flex-direction: column; gap: 6px; }
      .lh-split-controls { display: flex; align-items: center; gap: 6px; }
      .lh-split-controls input[type="range"] { flex: 1; min-width: 60px; accent-color: #f59e0b; cursor: pointer; }
      .lh-split-num { width: 64px; padding: 3px 5px; border: 1px solid #d1d5db; border-radius: 6px; font-size: 12px; text-align: center; background: #fff; color: #111827; }
      .lh-collection-display { font-size: 12px; color: #6b7280; padding: 6px 8px; background: #f9fafb; border-radius: 6px; word-break: break-all; text-align: center; }
      .lh-setting-note { margin-top: 8px; font-size: 11px; color: #b45309; text-align: center; line-height: 1.5; }
      .lh-retry-collections { color: #2563eb; text-decoration: underline; cursor: pointer; }
      .lh-fab-loading { padding: 12px; text-align: center; color: #9ca3af; }
      .lh-modal-overlay { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.32); -webkit-backdrop-filter: blur(10px); backdrop-filter: blur(10px); z-index: 2147483648; display: flex; align-items: center; justify-content: center; padding: 16px; box-sizing: border-box; font: 14px/1.6 system-ui, sans-serif; transition: opacity .2s ease; }
      .lh-modal { width: 100%; max-width: 420px; background: #fff; border-radius: 16px; box-shadow: 0 20px 60px rgba(0, 0, 0, 0.25); display: flex; flex-direction: column; overflow: hidden; color: #1f2937; }
      .lh-filter-modal { width: 100%; max-width: 520px; min-width: 320px; min-height: 280px; max-height: 85vh; resize: both; overflow: auto; background: #fff; border-radius: 16px; box-shadow: 0 20px 60px rgba(0, 0, 0, 0.25); display: flex; flex-direction: column; color: #1f2937; box-sizing: border-box; }
      .lh-filter-row { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border: 1px solid #e5e7eb; border-radius: 10px; background: #fafafa; }
      .lh-filter-row-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 13px; font-weight: 600; }
      .lh-date-controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .lh-date-controls input[type="range"] { flex: 1 1 140px; accent-color: #ea580c; cursor: pointer; }
      .lh-date-num-group { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: #4b5563; }
      .lh-date-num { width: 58px; padding: 3px 6px; border: 1px solid #d1d5db; border-radius: 6px; font-size: 12px; text-align: center; background: #fff; color: #111827; }
      .lh-kw-input { width: 100%; padding: 8px 10px; border: 1px solid #d1d5db; border-radius: 8px; font-size: 13px; box-sizing: border-box; color: #111827; }
      .lh-kw-input:focus, .lh-date-num:focus, .lh-split-num:focus { outline: none; border-color: #ea580c; }
      .lh-modal-header { padding: 16px 18px 14px; border-bottom: 1px solid #f1f5f9; }
      .lh-modal-title { font-size: 15px; font-weight: 600; color: #1f2937; }
      .lh-modal-body { padding: 14px 18px; display: flex; flex-direction: column; gap: 10px; }
      .lh-modal-item { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border: 1px solid #e5e7eb; border-radius: 10px; background: #fff; cursor: pointer; user-select: none; font-size: 14px; transition: border-color .15s, background-color .15s; }
      .lh-modal-item:hover { border-color: #fdba74; background: #fffaf3; }
      .lh-modal-item:has(input:checked) { border-color: #fb923c; background: #fff7ed; }
      .lh-modal-item input { margin: 0; accent-color: #ea580c; flex: 0 0 auto; width: 16px; height: 16px; }
      .lh-modal-actions { padding: 14px 18px 18px; border-top: 1px solid #f1f5f9; display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
      .lh-modal-btn { min-width: 80px; height: 34px; padding: 0 14px; border-radius: 999px; border: 1px solid transparent; font-size: 13px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; transition: background-color .15s; font-family: inherit; box-sizing: border-box; }
      .lh-modal-btn-cancel { background: #fff; border-color: #e5e7eb; color: #475569; }
      .lh-modal-btn-cancel:hover { background: #f8fafc; }
      .lh-modal-btn-all { background: #fff; border-color: #bfdbfe; color: #1d4ed8; }
      .lh-modal-btn-all:hover { background: #eff6ff; }
      .lh-modal-btn-confirm { background: #ea580c; color: #fff; }
      .lh-modal-btn-confirm:hover { background: #c2410c; }
      .lh-toast { position: fixed; top: 20px; left: 50%; transform: translateX(-50%) translateY(-20px); background: rgba(0, 0, 0, 0.8); color: #fff; padding: 10px 20px; border-radius: 6px; font-size: 14px; z-index: 2147483647; opacity: 0; transition: all 0.3s ease; pointer-events: none; box-shadow: 0 4px 12px rgba(0,0,0,0.15); }
      .lh-toast.show { transform: translateX(-50%) translateY(0); opacity: 1; }
      .lh-log-container { margin-top: 12px; border-top: 1px solid #f3f4f6; padding-top: 8px; font-size: 12px; color: #6b7280; }
      .lh-log-item { margin-bottom: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    `;
    document.head.appendChild(style);
  }

  function initFab() {
    if (fabEl) return fabEl;
    document.querySelectorAll('.lh-fab, .lh-settings-panel').forEach(el => el.remove());
    injectStyles();

    const fab = document.createElement('div');
    fab.className = 'lh-fab';
    const bar = document.createElement('div');
    bar.className = 'lh-fab-bar';

    const handle = document.createElement('div'); handle.className = 'lh-fab-handle'; handle.textContent = '⋮⋮'; handle.title = '拖动';
    const settingsBtn = document.createElement('button'); settingsBtn.type = 'button'; settingsBtn.className = 'lh-fab-btn lh-fab-settings'; settingsBtn.textContent = '⚙'; settingsBtn.title = '设置';
    const pauseBtn = document.createElement('button'); pauseBtn.type = 'button'; pauseBtn.className = 'lh-fab-btn lh-fab-pause'; pauseBtn.textContent = '⏸'; pauseBtn.title = '暂停'; pauseBtn.style.display = 'none';
    const cancelBtn = document.createElement('button'); cancelBtn.type = 'button'; cancelBtn.className = 'lh-fab-btn lh-fab-cancel'; cancelBtn.textContent = '✕'; cancelBtn.title = '取消'; cancelBtn.style.display = 'none';

    bar.appendChild(handle); bar.appendChild(settingsBtn); bar.appendChild(pauseBtn); bar.appendChild(cancelBtn);
    fab.appendChild(bar);

    const panel = document.createElement('div');
    panel.className = 'lh-settings-panel';

    document.body.appendChild(fab);
    document.body.appendChild(panel);

    fabEl = fab; fabSettingsPanel = panel; fabSettingsBtn = settingsBtn; fabPauseBtn = pauseBtn; fabCancelBtn = cancelBtn;

    applySavedFabPosition();
    setupFabDrag(fab, handle);

    settingsBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const isHidden = panel.style.display === 'none' || !panel.style.display;
      if (!isHidden) { closeSettingsPanel(); return; }
      await openSettingsPanel();
    });

    pauseBtn.addEventListener('click', () => {
      if (taskControl.paused) { taskControl.resume(); pauseBtn.textContent = '⏸'; pauseBtn.title = '暂停'; pauseBtn.classList.remove('lh-paused'); }
      else { taskControl.pause(); pauseBtn.textContent = '▶'; pauseBtn.title = '继续'; pauseBtn.classList.add('lh-paused'); }
    });

    cancelBtn.addEventListener('click', () => { taskControl.cancel(); showToast('已发送取消指令'); });

    document.addEventListener('pointerdown', (e) => {
      if (panelJustOpened) return;
      if (!fab.contains(e.target) && !panel.contains(e.target) && panel.style.display !== 'none') {
        closeSettingsPanel();
      }
    });

    renderSettingsPanel();
    updateFabVisibility();
    return fab;
  }

  async function openSettingsPanel() {
    if (!fabEl) initFab();
    fabEl.style.display = 'flex';

    panelJustOpened = true;
    setTimeout(() => { panelJustOpened = false; }, 300);

    const currentId = ++settingsRequestId;
    fabSettingsPanel.style.display = 'block';

    if (isArchive && !archiveCollections.length && !collectionsLoadError) {
      fabSettingsPanel.innerHTML = '<div class="lh-fab-loading">加载合集…</div>';
      try {
        const cols = await fetchAuthorCollections();
        if (currentId !== settingsRequestId) return;
        archiveCollections = cols;
        syncCollectionStrategies(archiveCollections);
        if (!archiveCollections.length) collectionsLoadError = '当前作者无公开合集。';
      } catch (err) {
        if (currentId !== settingsRequestId) return;
        collectionsLoadError = `合集配置加载失败：${err.message}`;
      }
    }

    if (currentId !== settingsRequestId) return;
    renderSettingsPanel();
    fabSettingsPanel.style.display = 'block';
    requestAnimationFrame(positionSettingsPanel);
  }

  function closeSettingsPanel() {
    settingsRequestId++;
    if (fabSettingsPanel) fabSettingsPanel.style.display = 'none';
    updateFabVisibility();
  }

  function setupFabDrag(fab, handle) {
    let dragStart = null, initialLeft = 0, initialTop = 0;
    handle.addEventListener('pointerdown', (e) => {
      if (fabSettingsPanel) fabSettingsPanel.style.display = 'none';
      e.preventDefault();
      const rect = fab.getBoundingClientRect();
      dragStart = { x: e.clientX, y: e.clientY }; initialLeft = rect.left; initialTop = rect.top;
      fab.style.right = 'auto'; fab.style.bottom = 'auto'; fab.style.left = rect.left + 'px'; fab.style.top = rect.top + 'px';
      handle.setPointerCapture?.(e.pointerId); handle.style.cursor = 'grabbing';
    });
    handle.addEventListener('pointermove', (e) => {
      if (!dragStart) return;
      let left = initialLeft + e.clientX - dragStart.x;
      let top = initialTop + e.clientY - dragStart.y;
      const w = fab.offsetWidth, h = fab.offsetHeight;
      left = Math.max(4, Math.min(window.innerWidth - w - 4, left));
      top = Math.max(4, Math.min(window.innerHeight - h - 4, top));
      fab.style.left = left + 'px'; fab.style.top = top + 'px';
    });
    const onUp = () => {
      if (!dragStart) return; dragStart = null; handle.style.cursor = '';
      const rect = fab.getBoundingClientRect();
      GM_setValue(FAB_POS_KEY, JSON.stringify({ x: rect.left, y: rect.top }));
    };
    handle.addEventListener('pointerup', onUp); handle.addEventListener('pointercancel', onUp);
  }

  function applySavedFabPosition() {
    if (!fabEl) return;
    const raw = GM_getValue(FAB_POS_KEY, '');
    if (!raw) return;
    try {
      const pos = JSON.parse(raw);
      if (typeof pos.x === 'number' && typeof pos.y === 'number') {
        fabEl.style.right = 'auto'; fabEl.style.bottom = 'auto';
        fabEl.style.left = pos.x + 'px'; fabEl.style.top = pos.y + 'px';
        requestAnimationFrame(clampFab);
      }
    } catch { }
  }

  function clampFab() {
    if (!fabEl) return;
    const rect = fabEl.getBoundingClientRect(), w = fabEl.offsetWidth, h = fabEl.offsetHeight;
    const left = Math.max(4, Math.min(window.innerWidth - w - 4, rect.left));
    const top = Math.max(4, Math.min(window.innerHeight - h - 4, rect.top));
    if (left !== rect.left || top !== rect.top) {
      fabEl.style.right = 'auto'; fabEl.style.bottom = 'auto';
      fabEl.style.left = left + 'px'; fabEl.style.top = top + 'px';
    }
  }

  function positionSettingsPanel() {
    if (!fabEl || !fabSettingsPanel || fabSettingsPanel.style.display === 'none') return;
    const fabRect = fabEl.getBoundingClientRect();
    const panelWidth = fabSettingsPanel.offsetWidth || 280, panelHeight = fabSettingsPanel.offsetHeight || 420, margin = 8;
    let left = Math.max(margin, Math.min(window.innerWidth - panelWidth - margin, fabRect.left + fabRect.width / 2 - panelWidth / 2));
    let top;
    if (fabRect.top - margin >= panelHeight) top = fabRect.top - panelHeight - margin;
    else if (window.innerHeight - fabRect.bottom - margin >= panelHeight) top = fabRect.bottom + margin;
    else top = fabRect.top - margin > window.innerHeight - fabRect.bottom - margin ? margin : window.innerHeight - panelHeight - margin;
    top = Math.max(margin, Math.min(window.innerHeight - panelHeight - margin, top));
    fabSettingsPanel.style.left = left + 'px'; fabSettingsPanel.style.top = top + 'px';
  }

  window.addEventListener('resize', () => { clampFab(); positionSettingsPanel(); });

  function updateFabVisibility() {
    if (!fabEl) return;
    if (hideFab && !currentExport) {
      fabEl.style.display = 'none';
      if (fabSettingsPanel) fabSettingsPanel.style.display = 'none';
    } else {
      fabEl.style.display = 'flex';
    }
  }

  function showTaskControls() {
    if (fabPauseBtn) fabPauseBtn.style.display = '';
    if (fabCancelBtn) fabCancelBtn.style.display = '';
    if (fabEl && hideFab) fabEl.style.display = 'flex';
  }
  function hideTaskControls() {
    if (fabPauseBtn) { fabPauseBtn.style.display = 'none'; fabPauseBtn.textContent = '⏸'; fabPauseBtn.title = '暂停'; fabPauseBtn.classList.remove('lh-paused'); }
    if (fabCancelBtn) fabCancelBtn.style.display = 'none';
    updateFabVisibility();
  }

  function renderSettingsPanel() {
    if (!fabSettingsPanel) return;
    let collectionGroupsHtml = '';
    if (isArchive && archiveCollections.length) {
      collectionGroupsHtml = archiveCollections.map((collection, index) => {
        const strategy = getCollectionStrategy(collection.name);
        const countText = collection.postCount > 0 ? ` (${collection.postCount})` : '';
        return `<div class="lh-setting-group"><div class="lh-setting-label">${escapeHtml(collection.name)}${countText}</div><div class="lh-setting-options-row-3">
          <label class="lh-setting-radio"><input type="radio" name="lh-col-${index}" value="${GROUP_STRATEGY.MERGE}" data-collection-name="${escapeHtml(collection.name)}"${strategy === GROUP_STRATEGY.MERGE ? ' checked' : ''}> 合并</label>
          <label class="lh-setting-radio"><input type="radio" name="lh-col-${index}" value="${GROUP_STRATEGY.SINGLE}" data-collection-name="${escapeHtml(collection.name)}"${strategy === GROUP_STRATEGY.SINGLE ? ' checked' : ''}> 单篇</label>
          <label class="lh-setting-radio"><input type="radio" name="lh-col-${index}" value="${GROUP_STRATEGY.SKIP}" data-collection-name="${escapeHtml(collection.name)}"${strategy === GROUP_STRATEGY.SKIP ? ' checked' : ''}> 跳过</label>
        </div></div>`;
      }).join('');
    }
    const collectionStatusHtml = isArchive && collectionsLoadError ? `<div class="lh-setting-note">${escapeHtml(collectionsLoadError)} <a href="#" class="lh-retry-collections">重试</a></div>` : '';
    fabSettingsPanel.innerHTML = `
      <h3 class="lh-settings-title">设置（可拖右下角调大小）</h3>
      <div class="lh-setting-group"><div class="lh-setting-label">导出格式</div><div class="lh-setting-options-vertical">
        <label class="lh-setting-radio"><input type="radio" name="lh-fmt" value="markdown"${settings.format === 'markdown' ? ' checked' : ''}> Markdown</label>
        <label class="lh-setting-radio"><input type="radio" name="lh-fmt" value="txt"${settings.format === 'txt' ? ' checked' : ''}> TXT</label>
        <label class="lh-setting-radio"><input type="radio" name="lh-fmt" value="html"${settings.format === 'html' ? ' checked' : ''}> HTML</label>
      </div></div>
      <div class="lh-setting-group"><div class="lh-setting-label">抓取方式</div><div class="lh-setting-options-row">
        <label class="lh-setting-radio"><input type="radio" name="lh-fetch-mode" value="${FETCH_MODE.API}"${settings.fetchMode === FETCH_MODE.API ? ' checked' : ''}> API</label>
        <label class="lh-setting-radio"><input type="radio" name="lh-fetch-mode" value="${FETCH_MODE.PAGE}"${settings.fetchMode === FETCH_MODE.PAGE ? ' checked' : ''}> 页面</label>
      </div></div>
      <div class="lh-setting-group"><label class="lh-setting-checkbox"><input type="checkbox" name="lh-skip-images"${settings.skipImages ? ' checked' : ''}> 跳过图片</label></div>
      <div class="lh-setting-group">
        <label class="lh-setting-checkbox"><input type="checkbox" name="lh-split-zip"${settings.splitZip ? ' checked' : ''}> 自动分卷</label>
        <div class="lh-split-box" id="lh-split-box" style="${settings.splitZip ? '' : 'display:none;'}">
          <div style="display:flex;justify-content:space-between;font-size:11px;color:#6b7280;">
            <span>单卷上限</span>
            <span id="lh-split-preview">${settings.splitZipMb} MB</span>
          </div>
          <div class="lh-split-controls">
            <input type="range" id="lh-split-range" min="${MIN_ZIP_PART_MB}" max="${MAX_ZIP_PART_MB}" step="10" value="${settings.splitZipMb}">
            <input type="number" class="lh-split-num" id="lh-split-num" min="${MIN_ZIP_PART_MB}" max="${MAX_ZIP_PART_MB}" value="${settings.splitZipMb}">
            <span style="font-size:11px;color:#6b7280;">MB</span>
          </div>
        </div>
      </div>
      <div class="lh-setting-group"><label class="lh-setting-checkbox"><input type="checkbox" name="lh-hide-fab"${hideFab ? ' checked' : ''}> 隐藏悬浮球</label></div>
      ${!isArchive ? `<div class="lh-setting-group"><div class="lh-setting-label">所属合集</div><div class="lh-collection-display">${escapeHtml(currentCollectionName || '未加入合集')}</div></div>` : ''}
      ${isArchive ? `<div class="lh-setting-group"><div class="lh-setting-label">散章</div><div class="lh-setting-options-row-3">
        <label class="lh-setting-radio"><input type="radio" name="lh-loose-strategy" value="${GROUP_STRATEGY.MERGE}"${settings.looseStrategy === GROUP_STRATEGY.MERGE ? ' checked' : ''}> 合并</label>
        <label class="lh-setting-radio"><input type="radio" name="lh-loose-strategy" value="${GROUP_STRATEGY.SINGLE}"${settings.looseStrategy === GROUP_STRATEGY.SINGLE ? ' checked' : ''}> 单篇</label>
        <label class="lh-setting-radio"><input type="radio" name="lh-loose-strategy" value="${GROUP_STRATEGY.SKIP}"${settings.looseStrategy === GROUP_STRATEGY.SKIP ? ' checked' : ''}> 跳过</label>
      </div></div>${collectionGroupsHtml}${collectionStatusHtml}` : ''}
      <div class="lh-log-container"><div style="font-weight:600; margin-bottom:4px;">最近任务日志</div>${uiLogs.map(m => `<div class="lh-log-item" title="${escapeHtml(m)}">${escapeHtml(m)}</div>`).join('')}</div>
    `;

    fabSettingsPanel.querySelectorAll('input[name="lh-fmt"]').forEach(r => r.addEventListener('change', () => { settings.format = r.value; GM_setValue('lofter_helper_format', r.value); }));
    fabSettingsPanel.querySelectorAll('input[name="lh-fetch-mode"]').forEach(r => r.addEventListener('change', () => { settings.fetchMode = r.value; GM_setValue('lofter_helper_fetch_mode', r.value); apiPostLinks = []; apiPostLinksBlogdomain = ''; }));
    fabSettingsPanel.querySelectorAll('input[data-collection-name]').forEach(r => r.addEventListener('change', () => setCollectionStrategy(r.dataset.collectionName, r.value)));
    fabSettingsPanel.querySelectorAll('input[name="lh-loose-strategy"]').forEach(r => r.addEventListener('change', () => { settings.looseStrategy = r.value; GM_setValue('lofter_helper_loose_strategy', r.value); }));
    const skipCb = fabSettingsPanel.querySelector('input[name="lh-skip-images"]');
    if (skipCb) skipCb.addEventListener('change', () => { settings.skipImages = skipCb.checked; GM_setValue('lofter_helper_skip_images', skipCb.checked); });

    const splitCb = fabSettingsPanel.querySelector('input[name="lh-split-zip"]');
    const splitBox = fabSettingsPanel.querySelector('#lh-split-box');
    const splitRange = fabSettingsPanel.querySelector('#lh-split-range');
    const splitNum = fabSettingsPanel.querySelector('#lh-split-num');
    const splitPreview = fabSettingsPanel.querySelector('#lh-split-preview');

    if (splitCb) {
      splitCb.addEventListener('change', () => {
        settings.splitZip = splitCb.checked;
        GM_setValue('lofter_helper_split_zip', splitCb.checked);
        if (splitBox) splitBox.style.display = splitCb.checked ? '' : 'none';
      });
    }

    const syncSplitSize = (source) => {
      const rawVal = source === 'range' ? splitRange.value : splitNum.value;
      const val = clampPartMb(rawVal);
      settings.splitZipMb = val;
      GM_setValue('lofter_helper_split_zip_mb', val);
      if (splitRange) splitRange.value = String(val);
      if (splitNum && source === 'range') splitNum.value = String(val);
      if (splitPreview) splitPreview.textContent = `${val} MB`;
    };

    if (splitRange) splitRange.addEventListener('input', () => syncSplitSize('range'));
    if (splitNum) splitNum.addEventListener('input', () => {
      const n = parseInt(splitNum.value, 10);
      if (Number.isFinite(n) && n >= MIN_ZIP_PART_MB && n <= MAX_ZIP_PART_MB) {
        settings.splitZipMb = n;
        GM_setValue('lofter_helper_split_zip_mb', n);
        if (splitRange) splitRange.value = String(n);
        if (splitPreview) splitPreview.textContent = `${n} MB`;
      }
    });
    if (splitNum) splitNum.addEventListener('change', () => syncSplitSize('num'));

    const hideFabCb = fabSettingsPanel.querySelector('input[name="lh-hide-fab"]');
    if (hideFabCb) hideFabCb.addEventListener('change', () => {
      hideFab = hideFabCb.checked;
      GM_setValue('lofter_helper_hide_fab', hideFab);
      if (hideFab) showToast('悬浮球将在关闭设置后隐藏');
    });
    const retryLink = fabSettingsPanel.querySelector('.lh-retry-collections');
    if (retryLink) {
      retryLink.addEventListener('click', async (e) => {
        e.preventDefault(); collectionsLoadError = ''; retryLink.textContent = '加载中…';
        try { archiveCollections = await fetchAuthorCollections(); syncCollectionStrategies(archiveCollections); if (!archiveCollections.length) collectionsLoadError = '当前作者无公开合集。'; }
        catch (err) { collectionsLoadError = `合集配置加载失败：${err.message}`; }
        renderSettingsPanel(); requestAnimationFrame(positionSettingsPanel);
      });
    }
  }

  function updateCollectionDisplay(name) {
    currentCollectionName = name || '';
    const el = fabSettingsPanel?.querySelector('.lh-collection-display');
    if (el) el.textContent = currentCollectionName || '未加入合集';
  }

  function createExportBtn(label) {
    injectStyles();
    const btn = document.createElement('span');
    btn.className = 'lh-export-btn'; btn.textContent = label;
    return btn;
  }

  function insertExportBtn(btn, { retries = 15, delayMs = 300 } = {}) {
    const tryInsert = () => {
      if (!document.body.contains(btn)) {
        document.querySelectorAll('.lh-export-btn').forEach(el => { if (el !== btn) el.remove(); });
        const targets = [document.querySelector('.selfinfo h1'), document.querySelector('.g-hd .w-bttl2.w-bttl-hd, .w-bttl2.w-bttl-hd'), document.querySelector('.m-nick')];
        for (const t of targets) if (t) { t.appendChild(btn); return true; }
      } else return true;
      return false;
    };
    if (tryInsert()) return;
    let attempts = 0;
    const timer = setInterval(() => {
      attempts++;
      if (tryInsert() || attempts >= retries) clearInterval(timer);
    }, delayMs);
  }

  function countPostImages() {
    const urls = new Set();
    document.querySelectorAll('.postwrapper .content img, .postwrapper .img img').forEach(img => {
      const src = img.getAttribute('src') || img.getAttribute('data-src') || '';
      if (src && !src.includes('/rsc/') && !src.includes('avatar') && !src.includes('/img/icon')) urls.add(src.split('?')[0]);
    });
    return urls.size;
  }

  function getArchivePostCount() {
    const n = parseInt(document.querySelector('.m-txtsch .currt span')?.textContent, 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function bindLongPress(btn, action) {
    let timer = null, triggered = false;
    btn.addEventListener('contextmenu', e => e.preventDefault());
    btn.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); });
    btn.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault(); e.stopPropagation(); triggered = false;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { triggered = true; clearTimeout(timer); try { action.onLongPress(btn); } catch { } }, LONG_PRESS_MS);
    });
    btn.addEventListener('pointerup', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      const wasLong = triggered; if (timer) clearTimeout(timer); triggered = false;
      if (!wasLong) runExport({ mode: action.mode, btn });
    });
    btn.addEventListener('pointerleave', () => { if (timer) clearTimeout(timer); });
    btn.addEventListener('pointercancel', () => { if (timer) clearTimeout(timer); });
  }

  function showPostLongPressMenu() {
    return new Promise(resolve => {
      injectStyles();
      const overlay = document.createElement('div'); overlay.className = 'lh-modal-overlay';
      overlay.innerHTML = `<div class="lh-modal"><div class="lh-modal-header"><div class="lh-modal-title">下载选项</div></div><div class="lh-modal-body">
        <label class="lh-modal-item"><input type="checkbox" data-opt="text" checked><span>导出正文（${fileExt().toUpperCase()}）</span></label>
        <label class="lh-modal-item"><input type="checkbox" data-opt="images" checked><span>下载图片</span></label>
      </div><div class="lh-modal-actions" style="justify-content:space-between;">
        <button type="button" class="lh-modal-btn lh-modal-btn-settings" style="border-color:transparent; color:#6b7280;">⚙ 设置</button>
        <div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:flex-end;">
          <button type="button" class="lh-modal-btn lh-modal-btn-cancel">取消</button>
          <button type="button" class="lh-modal-btn lh-modal-btn-all">下载作者全部</button>
          <button type="button" class="lh-modal-btn lh-modal-btn-confirm">下载所选</button>
        </div>
      </div></div>`;
      document.body.appendChild(overlay); postLongPressModalOpen = true;

      const cleanup = () => { overlay.remove(); document.removeEventListener('keydown', onKeyDown); postLongPressModalOpen = false; };
      const close = res => { cleanup(); resolve(res); };
      const onKeyDown = e => { if (e.key === 'Escape') close(null); };

      overlay.addEventListener('click', e => { if (e.target === overlay) close(null); });
      document.addEventListener('keydown', onKeyDown);
      overlay.querySelector('.lh-modal').addEventListener('click', e => e.stopPropagation());

      overlay.querySelector('.lh-modal-btn-settings').addEventListener('click', (e) => {
        e.stopPropagation();
        overlay.style.opacity = '0';
        close(null);
        openSettingsPanel();
      });
      overlay.querySelector('.lh-modal-btn-cancel').addEventListener('click', () => close(null));
      overlay.querySelector('.lh-modal-btn-confirm').addEventListener('click', () => {
        const textC = overlay.querySelector('[data-opt="text"]').checked, imgC = overlay.querySelector('[data-opt="images"]').checked;
        if (!textC && !imgC) return showToast('请至少选择一项内容');
        close({ skipText: !textC, skipImages: !imgC });
      });
      overlay.querySelector('.lh-modal-btn-all').addEventListener('click', () => {
        if (settings.fetchMode === FETCH_MODE.PAGE) return showToast('页面解析模式无法下载全部，请切换为 API 模式');
        close({ archive: true });
      });
    });
  }

  async function handlePostLongPress(btn) {
    if (currentExport) return showToast('已有导出任务在进行中');
    if (postLongPressModalOpen) return;
    const choice = await showPostLongPressMenu();
    if (!choice) return;
    if (choice.archive) runExport({ mode: EXPORT_MODE.ARCHIVE, btn });
    else runExport({ mode: EXPORT_MODE.ORIGIN, btn, options: { skipText: choice.skipText, skipImages: choice.skipImages } });
  }

  function showFilterModal({ totalCount, enableDate }) {
    return new Promise(resolve => {
      injectStyles();
      const nowYear = new Date().getFullYear();
      const overlay = document.createElement('div');
      overlay.className = 'lh-modal-overlay';

      const dateSectionHtml = enableDate ? `
        <div class="lh-filter-row">
          <div class="lh-filter-row-head">
            <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;">
              <input type="checkbox" id="lh-after-enabled"> 起始日期（之后含当天）
            </label>
            <span id="lh-after-preview" style="font-size:12px;color:#6b7280;">2015-01-01</span>
          </div>
          <div class="lh-date-controls">
            <input type="range" id="lh-after-range" min="2008" max="${nowYear}" value="2015">
            <span class="lh-date-num-group">年<input type="number" class="lh-date-num" id="lh-after-y" min="2008" max="${nowYear}" value="2015"></span>
            <span class="lh-date-num-group">月<input type="number" class="lh-date-num" id="lh-after-m" min="1" max="12" value="1"></span>
            <span class="lh-date-num-group">日<input type="number" class="lh-date-num" id="lh-after-d" min="1" max="31" value="1"></span>
          </div>
        </div>
        <div class="lh-filter-row">
          <div class="lh-filter-row-head">
            <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;">
              <input type="checkbox" id="lh-before-enabled"> 截止日期（之前不含当天）
            </label>
            <span id="lh-before-preview" style="font-size:12px;color:#6b7280;">${nowYear}-12-31</span>
          </div>
          <div class="lh-date-controls">
            <input type="range" id="lh-before-range" min="2008" max="${nowYear}" value="${nowYear}">
            <span class="lh-date-num-group">年<input type="number" class="lh-date-num" id="lh-before-y" min="2008" max="${nowYear}" value="${nowYear}"></span>
            <span class="lh-date-num-group">月<input type="number" class="lh-date-num" id="lh-before-m" min="1" max="12" value="12"></span>
            <span class="lh-date-num-group">日<input type="number" class="lh-date-num" id="lh-before-d" min="1" max="31" value="31"></span>
          </div>
        </div>
      ` : `<div style="font-size:12px;color:#6b7280;">页面解析模式无发布时间信息，仅支持关键词筛选。</div>`;

      overlay.innerHTML = `
        <div class="lh-filter-modal">
          <div class="lh-modal-header">
            <div class="lh-modal-title">导出筛选（已获取 ${totalCount} 篇 · 可拖右下角调大小）</div>
          </div>
          <div class="lh-modal-body" style="overflow-y:auto;flex:1;">
            <div class="lh-filter-row">
              <div class="lh-filter-row-head"><span>关键词（多个用 | 分隔，留空导出全部）</span></div>
              <input type="text" class="lh-kw-input" id="lh-kw-input" placeholder="输入标题 / 标签 / 合集关键词…">
            </div>
            ${dateSectionHtml}
          </div>
          <div class="lh-modal-actions">
            <button type="button" class="lh-modal-btn lh-modal-btn-cancel" id="lh-filter-cancel">取消</button>
            <button type="button" class="lh-modal-btn lh-modal-btn-confirm" id="lh-filter-confirm">开始导出</button>
          </div>
        </div>
      `;

      document.body.appendChild(overlay);

      const bindDatePicker = (prefix) => {
        const rangeEl = overlay.querySelector(`#lh-${prefix}-range`);
        const yEl = overlay.querySelector(`#lh-${prefix}-y`);
        const mEl = overlay.querySelector(`#lh-${prefix}-m`);
        const dEl = overlay.querySelector(`#lh-${prefix}-d`);
        const previewEl = overlay.querySelector(`#lh-${prefix}-preview`);
        const cbEl = overlay.querySelector(`#lh-${prefix}-enabled`);
        if (!rangeEl || !yEl || !mEl || !dEl || !previewEl) return null;

        const clampDay = (y, m, d) => {
          const maxD = new Date(y, m, 0).getDate();
          return Math.max(1, Math.min(maxD, d));
        };

        const sync = (source) => {
          let y = parseInt(yEl.value, 10) || nowYear;
          if (source === 'range') y = parseInt(rangeEl.value, 10) || nowYear;
          y = Math.max(2008, Math.min(nowYear, y));
          let m = Math.max(1, Math.min(12, parseInt(mEl.value, 10) || 1));
          let d = clampDay(y, m, parseInt(dEl.value, 10) || 1);

          rangeEl.value = String(y);
          yEl.value = String(y);
          mEl.value = String(m);
          dEl.value = String(d);

          const pad = n => String(n).padStart(2, '0');
          previewEl.textContent = `${y}-${pad(m)}-${pad(d)}`;
          if (cbEl && source !== 'init') cbEl.checked = true;
        };

        rangeEl.addEventListener('input', () => sync('range'));
        yEl.addEventListener('input', () => sync('num'));
        mEl.addEventListener('input', () => sync('num'));
        dEl.addEventListener('input', () => sync('num'));
        sync('init');

        return () => {
          if (!cbEl?.checked) return null;
          const y = parseInt(yEl.value, 10);
          const m = parseInt(mEl.value, 10) - 1;
          const d = parseInt(dEl.value, 10);
          return new Date(y, m, d);
        };
      };

      const getAfterDate = enableDate ? bindDatePicker('after') : null;
      const getBeforeDate = enableDate ? bindDatePicker('before') : null;

      const cleanup = () => { overlay.remove(); document.removeEventListener('keydown', onKeyDown); };
      const close = val => { cleanup(); resolve(val); };
      const onKeyDown = e => { if (e.key === 'Escape') close(null); };

      overlay.addEventListener('click', e => { if (e.target === overlay) close(null); });
      document.addEventListener('keydown', onKeyDown);
      overlay.querySelector('.lh-filter-modal').addEventListener('click', e => e.stopPropagation());
      overlay.querySelector('#lh-filter-cancel').addEventListener('click', () => close(null));
      overlay.querySelector('#lh-filter-confirm').addEventListener('click', () => {
        const rawKw = overlay.querySelector('#lh-kw-input').value || '';
        const texts = rawKw.split('|').map(k => k.trim().toLowerCase()).filter(Boolean);
        close({
          texts,
          after: getAfterDate ? getAfterDate() : null,
          before: getBeforeDate ? getBeforeDate() : null,
          exact: null,
        });
      });
    });
  }

  async function filterLinksWithModal(sourceLinks, { totalCount, enableDate, matchFn }) {
    const filter = await showFilterModal({ totalCount, enableDate });
    if (!filter) return null;
    let links = [...sourceLinks];
    if (filter.texts.length) links = links.filter(a => filter.texts.some(k => matchFn(a).includes(k)));
    if (enableDate && hasDateFilter(filter)) links = links.filter(a => matchesDateFilter(a, filter));
    if (!links.length) { showToast('未找到匹配的文章'); return null; }
    return { keyword: filter.texts.join('-'), links };
  }

  async function resolveExportContext(setStatus) {
    if (!isArchive) return { keyword: '', links: [{ url: location.href, title: '' }] };

    if (settings.fetchMode === FETCH_MODE.PAGE) {
      setStatus('页面解析模式，正在滚动收集…');
      const collected = await autoScrollAndCollect(setStatus);
      if (!collected.length) { showToast('页面未收集到任何文章链接'); return null; }
      setStatus(`已收集 ${collected.length} 篇，等待筛选…`);
      return filterLinksWithModal(collected, {
        totalCount: collected.length,
        enableDate: false,
        matchFn: a => `${a.title || ''}`.toLowerCase(),
      });
    }

    const currentBlogdomain = getArchiveBlogdomain();
    if (!apiPostLinks.length || apiPostLinksBlogdomain !== currentBlogdomain) {
      setStatus('正在通过 API 获取文章列表…');
      apiPostLinks = await fetchAuthorPostsByApi(setStatus);
      apiPostLinksBlogdomain = currentBlogdomain;
    }

    if (apiPostLinks.length > 0) {
      setStatus(`API 获取到 ${apiPostLinks.length} 篇文章，等待筛选…`);
      return filterLinksWithModal(apiPostLinks, {
        totalCount: apiPostLinks.length,
        enableDate: true,
        matchFn: a => `${a.title} ${a.tags || ''} ${a.collectionName || ''}`.toLowerCase(),
      });
    }

    setStatus('API 获取失败，回退到页面解析…');
    const collected = await autoScrollAndCollect(setStatus);
    return filterLinksWithModal(collected, {
      totalCount: collected.length,
      enableDate: false,
      matchFn: a => `${a.title || ''}`.toLowerCase(),
    });
  }

  async function runExport({ mode, btn, options = {} }) {
    if (currentExport) return showToast('已有导出任务在进行中');
    currentExport = true; taskControl.reset();

    const defaultLabel = btn.textContent;
    const setStatus = msg => { btn.textContent = msg; };

    try {
      btn.classList.add('lh-disabled'); showTaskControls();
      const context = await resolveExportContext(setStatus);
      if (!context) return;

      setStatus(`正在抓取正文（共 ${context.links.length} 篇）…`);
      let articles = await fetchAll(context.links, (cur, tot) => setStatus(`抓取正文 ${cur}/${tot}…`));
      if (mode === EXPORT_MODE.ORIGIN) updateCollectionDisplay(articles[0]?.collectionName);

      if (lastFetchFailures.length > 0) {
        setStatus(`自动重试失败文章（${lastFetchFailures.length} 篇）…`);
        articles = [...articles, ...(await retryFailedFetch(setStatus))];
      }

      if (mode === EXPORT_MODE.ARCHIVE) {
        if (isHtml()) {
          setStatus(`正在导出 ${articles.length} 篇（HTML 流式打包）…`);
          await exportArchiveHtml(articles, context.keyword, setStatus);
        } else {
          setStatus(`正在导出 ${articles.length} 篇（流式打包）…`);
          await exportArchive(articles, context.keyword, setStatus);
        }
      } else {
        if (!articles.length) throw new Error('抓取失败，没有可导出的文章');
        if (isHtml()) {
          setStatus(`正在生成 HTML：${articles[0].title}`);
          await exportSingleHtml(articles[0], setStatus);
        } else {
          if (!options.skipText) exportSingle(articles[0]);
          if (!options.skipImages && articles[0].images.length) {
            setStatus(`下载图片：${articles[0].title}`);
            await downloadImages(articles[0], setStatus);
          }
        }
      }

      const parts = [];
      if (mode === EXPORT_MODE.ARCHIVE) {
        parts.push(`共 ${articles.length} 篇文章`);
      } else {
        if (!options.skipText && !isHtml()) parts.push('正文');
        if (!options.skipImages && articles[0].images.length) parts.push(`${articles[0].images.length} 张图片`);
      }
      const failCount = lastFetchFailures.length;
      const msg = `导出完成，${parts.join(' + ')}${failCount > 0 ? `（${failCount}篇失败）` : ''}`;
      showToast(msg); addLog(msg);

    } catch (e) {
      if (e.message === 'CANCELLED') { showToast('导出已取消'); addLog('导出已取消'); }
      else { showToast(`导出出错：${e.message}`); addLog(`导出出错：${e.message}`); }
    } finally {
      btn.textContent = defaultLabel;
      btn.classList.remove('lh-disabled');
      currentExport = false;
      hideTaskControls(); taskControl.reset();
    }
  }

  async function init() {
    document.querySelectorAll('.lh-fab, .lh-export-btn, .lh-modal-overlay, .settings-btn, .settings-panel, .pause-btn, .cancel-btn').forEach(el => el.remove());
    const oldHost = document.getElementById('lofter-helper-host');
    if (oldHost) oldHost.remove();

    fabEl = null; fabSettingsPanel = null; fabSettingsBtn = null; fabPauseBtn = null; fabCancelBtn = null;

    author = getPageAuthor() || 'LOFTER';
    initFab();

    if (isAuthorHome || isArchive) {
      const btn = createExportBtn(isArchive ? (getArchivePostCount() > 0 ? `↓全部(${getArchivePostCount()})` : '↓全部') : '↓');
      insertExportBtn(btn);
      bindLongPress(btn, { mode: EXPORT_MODE.ARCHIVE, onLongPress: () => openSettingsPanel() });
      return;
    }

    const btn = createExportBtn(countPostImages() > 0 ? `↓${countPostImages()}` : '↓');
    insertExportBtn(btn);
    bindLongPress(btn, { mode: EXPORT_MODE.ORIGIN, onLongPress: handlePostLongPress });
    fetchPostDetail(location.href).then(({ post }) => updateCollectionDisplay(post?.postCollection?.name || '')).catch(() => updateCollectionDisplay(''));
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(init, 800));
  } else {
    setTimeout(init, 800);
  }
})();