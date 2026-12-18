// 测试一律使用临时状态目录，不读写本机的默认账号、绑定和 ID 缓存。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jcc-state-'));
process.env.JCC_PROFILE ??= path.join(dir, 'profile.json');
process.env.JCC_BINDINGS ??= path.join(dir, 'bindings.json');
process.env.JCC_IDS ??= path.join(dir, 'ids.json');
process.env.JCC_ZM_SESSION ??= path.join(dir, 'missing-session.json');
delete process.env.JCC_ZM_COOKIE;
process.on('exit', () => fs.rmSync(dir, {recursive: true, force: true}));
