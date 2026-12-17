import {editFriends} from './friends.mjs';

const [action] = process.argv.slice(2);
try {
  if (!['add','remove'].includes(action)) throw Error('用法：node roster.mjs add|remove < 名单文件。接受 JSON 数组或每行一个掌盟 ID。');
  let text='';
  process.stdin.setEncoding('utf8');
  for await (const part of process.stdin) text+=part;
  const raw=text.trim();
  const entries=raw.startsWith('[') ? JSON.parse(raw) : raw.split(/\r?\n/).map(x=>x.trim()).filter(Boolean).map(appId=>({appId}));
  console.log(await editFriends(action,entries));
} catch (e) {
  console.error(e instanceof SyntaxError ? '名单 JSON 格式错误，未修改。' : e.message);
  process.exitCode=1;
}
