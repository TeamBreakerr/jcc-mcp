import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {execFile} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';
import {
  WX_APP_ID, parseMode, wxQrSignature, parseWxPoll, requestWxQr, scanWx, exchangeWxCode,
} from '../login.mjs';

// 隔离登录脚本，连误入 QQ 分支时也只能调用本地替身。
async function fixture(t) {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'jcc-login-test-'));
  t.after(() => fs.rm(cwd, {recursive: true, force: true}));
  const session = path.join(cwd, 'session.json');
  const env = {HOME: cwd, TMPDIR: cwd, TEMP: cwd, TMP: cwd, JCC_ZM_SESSION: session};
  await fs.copyFile(new URL('../login.mjs', import.meta.url), path.join(cwd, 'login.mjs'));
  await fs.writeFile(path.join(cwd, 'player.mjs'), 'export const sessionFile = null, sessionCookie = null;');
  const mock = path.join(cwd, 'node_modules/playwright-core');
  await fs.mkdir(mock, {recursive: true});
  await fs.writeFile(path.join(mock, 'index.js'), `
    require('node:fs').writeFileSync('browser-imported', 'yes');
    exports.chromium = {launch: async () => { throw Error('offline'); }};
  `);
  const files = [session, 'wx', 'existing.png', 'jcc-zm-login-qr.png'].map(name => path.resolve(cwd, name));
  for (const file of files) await fs.writeFile(file, 'untouched', {mode: 0o600});
  const initial = await fs.readdir(cwd);
  async function run(args, extraEnv = {}) {
    return promisify(execFile)(process.execPath, ['login.mjs', ...args],
      {cwd, env: {...env, ...extraEnv}, timeout: 5000});
  }
  async function checkFiles() {
    for (const file of files) assert.equal(await fs.readFile(file, 'utf8'), 'untouched');
    assert.deepEqual(await fs.readdir(cwd), initial);
  }
  return {run, checkFiles, session, cwd};
}

test('parseMode distinguishes qq, wx, help, conflicts and invalid file paths', () => {
  assert.equal(parseMode([], {}), 'qq');
  assert.equal(parseMode(['qq'], {}), 'qq');
  assert.equal(parseMode(['--qq'], {}), 'qq');
  assert.equal(parseMode(['--help'], {}), 'help');
  assert.equal(parseMode(['-h'], {}), 'help');
  for (const arg of ['wx', 'WeChat', '--wx', '--wechat', 'weixin', '微信']) {
    assert.equal(parseMode([arg], {}), 'wx');
  }
  assert.equal(parseMode([], {npm_config_wx: 'true'}), 'wx');
  assert.equal(parseMode(['qq'], {npm_config_wx: 'true'}), null);
  assert.equal(parseMode(['wx'], {npm_config_qq: 'true'}), null);
  for (const args of [['unknown'], ['existing.png'], ['qq', 'existing.png'], ['wx', 'existing.png']]) {
    assert.equal(parseMode(args, {}), null);
  }
});

test('help, invalid options and existing paths never start login or become cleanup targets', async t => {
  const {run, checkFiles, session} = await fixture(t);
  assert.match((await run(['--help'])).stdout, /npm run login -- wx/);
  for (const args of [['unknown'], ['existing.png'], [session], ['qq', 'existing.png'], ['wx', 'existing.png']]) {
    await assert.rejects(run(args), {code: 2, stderr: /用法/, stdout: ''});
  }
  await checkFiles();
});

test('WeChat QR signature, poll parsing, refresh, scan and token exchange work offline without a browser', async t => {
  assert.equal(
    wxQrSignature({appid: WX_APP_ID, noncestr: 'abc', ticket: 'tkt', timestamp: '1700000000'}),
    crypto.createHash('sha1').update(`appid=${WX_APP_ID}&noncestr=abc&sdk_ticket=tkt&timestamp=1700000000`).digest('hex')
  );
  assert.deepEqual(parseWxPoll('{"wx_errcode":408, "wx_code":""}'), {errcode: 408, code: ''});
  assert.deepEqual(parseWxPoll("window.wx_errcode=405;window.wx_code='CODE123';"), {errcode: 405, code: 'CODE123'});

  const qrImg1 = Buffer.from('fake-jpeg-1').toString('base64');
  const qrImg2 = Buffer.from('fake-jpeg-2').toString('base64');
  const calls = [];
  let qrCount = 0;
  const pollReplies = [
    '{"wx_errcode":408, "wx_code":""}',
    '{"wx_errcode":402, "wx_code":""}',
    '{"wx_errcode":404, "wx_code":""}',
    '{"wx_errcode":405, "wx_code":"wx-auth-code"}',
  ];
  const transport = async (url, opts) => {
    const u = new URL(url);
    calls.push({host: u.host, pathname: u.pathname, params: Object.fromEntries(u.searchParams), cookie: opts?.headers?.cookie});
    if (u.pathname === '/go/auth/get_sdk_ticket') {
      assert.equal(opts.headers.cookie, 'clientType=9; openid=null; access_token=null');
      return new Response(JSON.stringify({result: 0, data: {ticket: 'sdk-ticket-' + (++qrCount)}}));
    }
    if (u.pathname === '/connect/sdk/qrconnect') {
      assert.equal(u.searchParams.get('appid'), WX_APP_ID);
      return new Response(JSON.stringify({
        errcode: 0,
        uuid: 'uuid-' + qrCount,
        appname: '掌上英雄联盟',
        qrcode: {qrcodebase64: qrCount === 1 ? qrImg1 : qrImg2},
      }));
    }
    if (u.pathname === '/connect/l/qrconnect') {
      return new Response(pollReplies.shift());
    }
    assert.fail('unexpected url ' + url);
  };

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jcc-wx-test-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const qrPath = path.join(dir, 'qr.jpg');
  const logs = [];
  const code = await scanWx(qrPath, {transport, log: m => logs.push(m), wait: async () => {}});
  assert.equal(code, 'wx-auth-code');
  assert.equal(await fs.readFile(qrPath, 'utf8'), 'fake-jpeg-2');
  assert.ok(logs.some(m => m.includes('掌上英雄联盟')));
  assert.ok(logs.some(m => m.includes('二维码已过期，已刷新')));
  assert.ok(logs.some(m => m.includes('已扫码')));
  const pollCalls = calls.filter(c => c.pathname === '/connect/l/qrconnect');
  assert.equal(pollCalls[3].params.last, '404');

  // Test cancel (403)
  let seq = 0;
  await assert.rejects(scanWx(qrPath, {
    transport: async url => {
      const p = new URL(url).pathname;
      if (p === '/go/auth/get_sdk_ticket') return new Response(JSON.stringify({result: 0, data: {ticket: 't'}}));
      if (p === '/connect/sdk/qrconnect') return new Response(JSON.stringify({errcode: 0, uuid: 'u', qrcode: {qrcodebase64: qrImg1}}));
      seq++;
      return new Response('{"wx_errcode":403, "wx_code":""}');
    },
    log: () => {},
    wait: async () => {},
  }), /取消登录/);
  assert.equal(seq, 1);

  // Test exchangeWxCode picks third_openid over '*' and verifies via get_web_ticket
  const exCalls = [];
  const session = await exchangeWxCode('wx-auth-code', async (url, opts) => {
    const p = new URL(url).pathname;
    exCalls.push({p, cookie: opts.headers.cookie, body: JSON.parse(opts.body)});
    if (p === '/go/auth/login_by_wechat') {
      return new Response(JSON.stringify({
        result: 0,
        data: {
          login_info: {
            openid: '*',
            third_openid: 'real-wx-openid',
            ct: 'ct-wx',
            wt: 'wt-initial',
            sk: 'sk-wx',
            user_id: '123456',
            refresh_ct_span: 604800,
            refresh_wt_span: 1800,
          },
        },
      }));
    }
    if (p === '/go/auth/get_web_ticket') {
      return new Response(JSON.stringify({result: 0, data: {wt: 'wt-verified', refresh_wt_span: 1800}}));
    }
    assert.fail('unexpected route ' + p);
  }, () => Date.parse('2026-12-16T06:00:00Z'));

  assert.equal(exCalls[0].body.mappid, 10011);
  assert.equal(exCalls[0].body.login_info.appid, WX_APP_ID);
  assert.equal(exCalls[0].body.login_info.code, 'wx-auth-code');
  assert.match(exCalls[1].cookie, /appid=wx5a4a8ac0fd48303a; acctype=wx; openid=real-wx-openid;/);
  assert.equal(session.channel, 'wx');
  assert.equal(session.openid, 'real-wx-openid');
  assert.equal(session.wt, 'wt-verified');
  assert.equal(session.user_id, '123456');

  // Verify requestWxQr fails cleanly on non-zero result
  await assert.rejects(requestWxQr(async () => new Response(JSON.stringify({result: 1001, msg: 'bad'}))), /票据失败/);
});

test('a failed browser launch cleans up only the newly created directory', async t => {
  const {run, checkFiles, cwd} = await fixture(t);
  for (const args of [[], ['qq']]) {
    await assert.rejects(run(args), {code: 1, stderr: /无法启动 Google Chrome/});
    await fs.unlink(path.join(cwd, 'browser-imported'));
    await checkFiles();
  }
});

test('WeChat CLI never loads the browser and cleans up its temp dir on failure', async t => {
  const {run, checkFiles, cwd} = await fixture(t);
  const preload = path.join(cwd, 'offline-fetch.mjs');
  await fs.writeFile(preload, 'globalThis.fetch = async () => { throw Error("offline"); };');
  await assert.rejects(run(['wx'], {NODE_OPTIONS: `--import=${preload}`}), {code: 1, stderr: /offline/});
  await fs.unlink(preload);
  await checkFiles();
});
