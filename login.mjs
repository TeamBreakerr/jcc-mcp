// 掌盟扫码登录：支持 QQ（无界面 Chrome 打开授权页）与微信（官方扫码 SDK 接口，无需浏览器）。
// 二维码保存在本次登录专用的临时目录，结束时清理；会话写入只有本人可读的文件。全程不打印任何凭据。
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {sessionFile, sessionCookie} from './player.mjs';

export const usage = '用法：npm run login（默认 QQ）、npm run login -- qq 或 npm run login -- wx。截图使用独立临时目录，不接受文件路径。注意：同一掌盟账号移动端单设备互踢，建议本机用 QQ 小号登录以免顶掉手机主号。';

const ORIGIN = 'https://mlol.qt.qq.com';
const UA = 'lolapp/12.8.1 (Android)';
const QQ_APP_ID = '100543809';
export const WX_APP_ID = 'wx5a4a8ac0fd48303a';
const ANON_COOKIE = 'clientType=9; openid=null; access_token=null';
const WX_QR_CONNECT = 'https://open.weixin.qq.com/connect/sdk/qrconnect';
const WX_QR_POLL = 'https://long.open.weixin.qq.com/connect/l/qrconnect';
const timeout = 5 * 60 * 1000;

export function parseMode(args, env = process.env) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) return 'help';
  const envWx = ['wx', 'wechat', 'weixin'].some(key => env['npm_config_' + key]);
  const envQq = Boolean(env.npm_config_qq);
  if (args.length > 1) return null;
  if (args.length === 0) {
    if (envWx && envQq) return null;
    return envWx ? 'wx' : 'qq';
  }
  const arg = args[0].trim();
  if (/^(?:--)?(?:wx|wechat|weixin|微信)$/i.test(arg)) return envQq ? null : 'wx';
  if (/^(?:--)?qq$/i.test(arg)) return envWx ? null : 'qq';
  return null;
}

function parseJSON(text) {
  try { return JSON.parse(text); } catch {
    const split = String(text).indexOf('}{');
    if (split > 0) return JSON.parse(String(text).slice(0, split + 1));
    throw Error('上游返回格式无效');
  }
}

async function post(route, body, cookie = '', transport = fetch) {
  const res = await transport(ORIGIN + route, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: {'content-type': 'application/json', 'user-agent': UA, ...(cookie ? {cookie} : {})},
    body: JSON.stringify(body),
  });
  if (!res.ok) throw Error(`掌盟请求失败：HTTP ${res.status}`);
  return parseJSON(await res.text());
}

function authorizeURL() {
  // 掌盟安卓版通过 QQ 开放平台网页授权时使用的参数。签名由包名、证书摘要和时间戳组成。
  const time = String(Math.floor(Date.now() / 1000));
  const sign = crypto.createHash('md5').update(`com.tencent.qt.qtl_4fbb147f3a7bea78fb36cb38a63e92fb_${time}`).digest('hex');
  return 'https://openmobile.qq.com/oauth2.0/m_authorize?' + new URLSearchParams({
    format: 'json', status_os: '14', status_machine: 'Mac', status_version: '34', sdkv: '3.5.17.lite', sdkp: 'a',
    pf: 'openmobile_android', isadd: '1', scope: 'all', client_id: QQ_APP_ID, sign, time, display: 'mobile',
    response_type: 'token', redirect_uri: 'auth://tauth.qq.com/', cancel_display: '1', switch: '1', compat_v: '1',
    show_download_ui: 'false', style: 'qr',
  });
}

function parseGrant(text) {
  if (typeof text !== 'string' || !text.includes('access_token=') || !text.includes('openid=')) return null;
  const at = text.indexOf('#') >= 0 ? text.indexOf('#') : text.indexOf('?');
  const q = new URLSearchParams(text.slice(at + 1));
  return q.get('access_token') && q.get('openid') ? {access_token: q.get('access_token'), openid: q.get('openid')} : null;
}

async function scanQq(qrPath) {
  const {chromium} = await import('playwright-core').catch(() => {
    throw Error('缺少 playwright-core，请先在仓库根目录运行 npm ci --ignore-scripts');
  });
  const browser = await chromium.launch({channel: 'chrome', headless: true}).catch(() => {
    throw Error('无法启动 Google Chrome，请确认本机已安装');
  });
  try {
    const context = await browser.newContext({viewport: {width: 420, height: 760}, locale: 'zh-CN',
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'});
    const page = await context.newPage();
    let grant = null;
    const watch = text => { grant ??= parseGrant(text); };
    // 授权完成后页面会跳到 auth:// 开头的 App 专用地址，浏览器打不开，只能在导航请求里截获。
    const cdp = await context.newCDPSession(page);
    await cdp.send('Page.enable');
    cdp.on('Page.frameRequestedNavigation', e => watch(e.url));
    context.on('request', r => watch(r.url()));
    context.on('response', r => watch(r.headers().location));
    page.on('framenavigated', f => watch(f.url()));
    await page.goto(authorizeURL(), {waitUntil: 'domcontentloaded', timeout: 30000});
    console.log(`请用手机 QQ 扫描二维码：${qrPath}`);
    const deadline = Date.now() + timeout;
    while (!grant && Date.now() < deadline) {
      const text = await page.evaluate(() => document.body?.innerText || '').catch(() => '');
      if (/失效|过期/.test(text)) {
        await page.goto(authorizeURL(), {waitUntil: 'domcontentloaded'});
        console.log('二维码已过期，已刷新截图');
      }
      await page.screenshot({path: qrPath}).catch(() => {});
      await new Promise(r => setTimeout(r, 1500));
    }
    if (!grant) throw Error('5 分钟内没有完成扫码授权');
    return grant;
  } finally {
    await browser.close();
  }
}

export function wxQrSignature({appid = WX_APP_ID, noncestr, ticket, timestamp}) {
  return crypto.createHash('sha1')
    .update(`appid=${appid}&noncestr=${noncestr}&sdk_ticket=${ticket}&timestamp=${timestamp}`)
    .digest('hex');
}

export function parseWxPoll(text) {
  const raw = String(text ?? '');
  const errMatch = raw.match(/"wx_errcode"\s*:\s*(\d+)/) || raw.match(/wx_errcode=(\d+)/);
  const codeMatch = raw.match(/"wx_code"\s*:\s*"([^"]*)"/) || raw.match(/wx_code=['"]([^'"]*)['"]/);
  return {errcode: errMatch ? Number(errMatch[1]) : null, code: codeMatch ? codeMatch[1] : ''};
}

export async function requestWxQr(transport = fetch, now = () => Date.now(), nonce = () => crypto.randomBytes(8).toString('hex')) {
  const env = await post('/go/auth/get_sdk_ticket', {
    clienttype: 9,
    config_params: {client_dev_name: 'Mac', lang_type: 0},
  }, ANON_COOKIE, transport);
  const ticket = env?.data?.ticket;
  if (env?.result !== 0 || !ticket) throw Error(`获取掌盟微信授权票据失败：${env?.msg || env?.result}`);
  const noncestr = nonce();
  const timestamp = String(Math.floor(now() / 1000));
  const signature = wxQrSignature({appid: WX_APP_ID, noncestr, ticket, timestamp});
  const url = new URL(WX_QR_CONNECT);
  url.searchParams.set('appid', WX_APP_ID);
  url.searchParams.set('noncestr', noncestr);
  url.searchParams.set('timestamp', timestamp);
  url.searchParams.set('scope', 'snsapi_userinfo');
  url.searchParams.set('signature', signature);
  const res = await transport(url.toString(), {redirect: 'error', signal: AbortSignal.timeout(15000), headers: {'user-agent': UA}});
  if (!res.ok) throw Error(`获取微信二维码失败：HTTP ${res.status}`);
  const json = parseJSON(await res.text());
  const base64 = json?.qrcode?.qrcodebase64;
  if (json?.errcode !== 0 || !json?.uuid || !base64) {
    throw Error(`微信未返回有效二维码：errcode=${json?.errcode}${json?.errmsg ? ' ' + json.errmsg : ''}`);
  }
  return {uuid: json.uuid, appName: json.appname || '掌上英雄联盟', image: Buffer.from(base64, 'base64')};
}

export async function pollWxQr(uuid, last = null, transport = fetch) {
  const url = new URL(WX_QR_POLL);
  url.searchParams.set('f', 'json');
  url.searchParams.set('uuid', uuid);
  if (last) url.searchParams.set('last', String(last));
  url.searchParams.set('_', String(Date.now()));
  try {
    const res = await transport(url.toString(), {redirect: 'error', signal: AbortSignal.timeout(30000), headers: {'user-agent': UA}});
    if (!res.ok) return {errcode: null, code: ''};
    return parseWxPoll(await res.text());
  } catch {
    return {errcode: null, code: ''};
  }
}

export async function scanWx(qrPath, {
  transport = fetch,
  log = console.log,
  wait = ms => new Promise(r => setTimeout(r, ms)),
  now = () => Date.now(),
  deadlineMs = timeout,
} = {}) {
  let qr = await requestWxQr(transport, now);
  await fs.writeFile(qrPath, qr.image, {mode: 0o600});
  log(`请用手机微信扫描二维码（${qr.appName}）：${qrPath}`);
  const deadline = now() + deadlineMs;
  let last = null;
  while (now() < deadline) {
    const started = now();
    const res = await pollWxQr(qr.uuid, last, transport);
    if (res.errcode === 405 && res.code) return res.code;
    if (res.errcode === 403) throw Error('已在手机微信上取消登录');
    if (res.errcode === 500) throw Error('微信登录服务异常，请稍后重试');
    if (res.errcode === 402) {
      qr = await requestWxQr(transport, now);
      await fs.writeFile(qrPath, qr.image, {mode: 0o600});
      last = null;
      log(`二维码已过期，已刷新：${qrPath}`);
      continue;
    }
    if (res.errcode === 404) {
      if (last !== 404) log('已扫码，请在手机微信上点击「确认登录」');
      last = 404;
    } else if (res.errcode === 408) {
      last = null;
    }
    if (now() - started < 500) await wait(500);
  }
  throw Error('5 分钟内没有完成微信扫码授权');
}

function pickField(sources, keys) {
  for (const src of sources) {
    for (const key of keys) {
      const value = src?.[key];
      if (value !== undefined && value !== null && String(value) !== '' && String(value) !== '*') {
        return String(value);
      }
    }
  }
  return '';
}

export async function exchangeWxCode(code, transport = fetch, now = () => Date.now()) {
  const env = await post('/go/auth/login_by_wechat', {
    clienttype: 9,
    mappid: 10011,
    config_params: {client_dev_name: 'Mac', lang_type: 0},
    login_info: {appid: WX_APP_ID, check_third_type: 1, code: String(code), wx_info_type: 1},
  }, ANON_COOKIE, transport);
  const data = env?.data || {};
  const info = data.login_info || data;
  if (env?.result !== 0 || !info?.ct || !info?.user_id) {
    const detail = env?.msg || env?.errMsg || env?.err_msg || env?.result;
    throw Error(`掌盟微信登录失败：${detail}`);
  }
  const openid = pickField([info, data], ['third_openid', 'openid', 'open_id', 'third_userid']);
  const tokens = [...new Set([
    pickField([info, data], ['access_token', 'accessToken', 'token']),
    pickField([info, data], ['wt', 'wtoken']),
    pickField([info, data], ['sk']),
  ].filter(Boolean))];
  const ts = now();
  const base = {
    channel: 'wx',
    appid: WX_APP_ID,
    acctype: 'wx',
    account_type: 5,
    openid,
    access_token: tokens[0] || '',
    ct: String(info.ct),
    wt: String(info.wt || ''),
    uin: info.uin ? String(info.uin) : '',
    user_id: String(info.user_id),
    refresh_ct_span: Number(info.refresh_ct_span) || 0,
    refresh_wt_span: Number(info.refresh_wt_span) || 0,
    refresh_at_span: 3600,
    logged_in_at: new Date(ts).toISOString(),
    ct_at: ts,
    wt_at: ts,
    at_at: ts,
  };
  let lastErr;
  for (const account_type of [5, 2]) {
    for (const access_token of tokens.length ? tokens : ['']) {
      const candidate = {...base, account_type, access_token};
      const check = await post('/go/auth/get_web_ticket',
        {config_params: {lang_type: 0}, ct: candidate.ct, user_id: candidate.user_id},
        sessionCookie(candidate), transport);
      if (check?.result === 0 && check.data?.wt) {
        candidate.wt = String(check.data.wt);
        candidate.refresh_wt_span = Number(check.data.refresh_wt_span) || candidate.refresh_wt_span;
        return candidate;
      }
      lastErr = check?.msg || check?.result;
    }
  }
  throw Error(`掌盟微信会话校验失败：${lastErr}`);
}

async function inTempDir(fileName, fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jcc-zm-'));
  const qrPath = path.join(dir, fileName);
  try {
    return await fn(qrPath);
  } finally {
    await fs.rm(qrPath, {force: true});
    await fs.rmdir(dir);
  }
}

async function saveSession(session) {
  const file = sessionFile();
  await fs.mkdir(path.dirname(file), {recursive: true, mode: 0o700});
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(session), {mode: 0o600});
  await fs.rename(tmp, file);
  return file;
}

async function runCli() {
  const mode = parseMode(process.argv.slice(2));
  if (mode === 'help') {
    console.log(usage);
    process.exit(0);
  }
  if (!mode) {
    console.error(usage);
    process.exit(2);
  }
  if (mode === 'wx') {
    const code = await inTempDir('qr.jpg', qrPath => scanWx(qrPath));
    console.log('已获得微信授权，正在登录掌盟');
    const session = await exchangeWxCode(code);
    const file = await saveSession(session);
    console.log(`掌盟微信登录成功，会话已保存到 ${file}`);
    return;
  }
  const grant = await inTempDir('qr.png', qrPath => scanQq(qrPath));
  console.log('已获得 QQ 授权，正在登录掌盟');
  const env = await post('/go/auth/login_by_qq', {
    clienttype: 9, mappid: 10011, config_params: {client_dev_name: 'Mac', lang_type: 0},
    login_info: {appid: Number(QQ_APP_ID), openid: grant.openid, qq_info_type: 5, sig: grant.access_token, uin: 0},
  });
  const info = env.data?.login_info;
  if (env.result !== 0 || !info?.ct || !info?.user_id) throw Error(`掌盟登录失败：${env.msg || env.result}`);
  const now = Date.now();
  const session = {
    channel: 'qq', openid: info.third_openid || grant.openid, access_token: grant.access_token, ct: info.ct, wt: info.wt,
    uin: String(info.uin || ''), user_id: String(info.user_id), refresh_ct_span: Number(info.refresh_ct_span) || 0,
    refresh_wt_span: Number(info.refresh_wt_span) || 0, logged_in_at: new Date(now).toISOString(), ct_at: now, wt_at: now,
  };
  const check = await post('/go/auth/get_web_ticket',
    {config_params: {lang_type: 0}, ct: session.ct, user_id: session.user_id}, sessionCookie(session));
  if (check.result !== 0 || !check.data?.wt) throw Error(`掌盟会话校验失败：${check.msg || check.result}`);
  session.wt = check.data.wt;
  const file = await saveSession(session);
  console.log(`掌盟登录成功，会话已保存到 ${file}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await runCli();
}
