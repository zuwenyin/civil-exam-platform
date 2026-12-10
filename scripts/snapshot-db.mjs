/**
 * 打一份「可整机搬走」的数据库快照 —— 把本机题库 + 账号 + 作答记录同步到另一台电脑。
 *
 * 为什么不能直接拷 civil-exam.db：库跑在 WAL 模式（store.ts:290），运行中直接复制会拷到半截的
 * .db + .wal，轻则丢最近的写入，重则整库损坏。`VACUUM INTO` 由 SQLite 自己事务性写出独立、已整理、
 * journal_mode=delete 的副本，不带 -wal/-shm，拷走即可用。
 *
 * 用法：
 *   node scripts/snapshot-db.mjs                       # → data/civil-exam.db.bak-snapshot-<ts>
 *   node scripts/snapshot-db.mjs --out D:\sync\cep.db  # 指定位置（U 盘 / 网盘同步目录）
 *   node scripts/snapshot-db.mjs --out D:\sync\cep.db --gzip   # 额外压 .gz（130MB → 约 33MB）
 *
 * 换机还原：
 *   停服务 → node scripts/snapshot-db.mjs --restore D:\sync\cep.db → 启动
 *   （还原会先备份现有库，再覆盖 civil-exam.db 并清掉残留的 -wal/-shm）
 */
import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const argv = process.argv.slice(2).filter((a) => a !== '--'); // pnpm 会把 `--` 原样传进来
const argOf = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
// --data <dir> 可指向另一份数据目录（测试还原用，不必动本机库）
const DATA = resolve(argOf('data') ?? join(ROOT, 'packages/server/data'));
const APP_DB = join(DATA, 'civil-exam.db');
const mb = (file) => (statSync(file).size / 1048576).toFixed(1);
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '');

function restore(file) {
  file = resolve(file); // pnpm 在 Windows 上会把 `D:\sync\x.db` 传成 `D:\\sync\\x.db`，resolve 顺手把重复分隔符也压平
  if (!existsSync(file)) throw new Error(`找不到快照：${file}`);
  // 先备好源文件并验完整性，确认没问题再动现有库 —— 否则校验失败时用户的库已经被改名了。
  // .gz 是 --gzip 的产物，直接解压到临时文件再用，别指望 SQLite 能读压缩包。
  const isGz = file.endsWith('.gz');
  const src = isGz ? join(dirname(file), `.restore-tmp-${Date.now()}.db`) : file;
  try {
    if (isGz) writeFileSync(src, gunzipSync(readFileSync(file), { maxOutputLength: 4 * 1024 ** 3 }));

    const probe = new DatabaseSync(src, { readOnly: true });
    let ok;
    let c;
    try {
      ok = probe.prepare('PRAGMA integrity_check').get().integrity_check === 'ok';
      c = probe.prepare('SELECT (SELECT count(*) FROM questions) q, (SELECT count(*) FROM users) u,'
        + ' (SELECT count(*) FROM attempts) a').get();
    } catch (err) {
      throw new Error(`快照打不开，不是有效的 SQLite 库：${file}（现有库未改动）\n  ${err.message}`, { cause: err });
    } finally {
      probe.close();
    }
    if (!ok) throw new Error(`快照 integrity_check 未通过：${file}（现有库未改动）`);

    if (!existsSync(DATA)) mkdirSync(DATA, { recursive: true });
    if (existsSync(APP_DB)) {
      const bak = `${APP_DB}.bak-restore-${Date.now()}`;
      renameSync(APP_DB, bak);
      console.log(`现有库已改名备份: ${bak}`);
    }
    copyFileSync(src, APP_DB);
    for (const suffix of ['-wal', '-shm']) rmSync(`${APP_DB}${suffix}`, { force: true });
    console.log(`已还原 ${file} → ${APP_DB}（题 ${c.q} | 账号 ${c.u} | 作答 ${c.a}）`);
  } finally {
    if (isGz) rmSync(src, { force: true });
  }
}

function snapshot(out, gzip) {
  if (!existsSync(APP_DB)) throw new Error(`找不到库：${APP_DB}（先跑一次 pnpm dev 让示例题落库）`);
  // VACUUM INTO 只会在已存在的目录里建文件，父目录不存在时报的是含糊的
  // "unable to open database: D://sync//cep.db" ——先自己建目录，并用绝对路径避开 D:// 这种双斜杠。
  out = resolve(out);
  // 只给了目录（`--out D:\sync`）就当目录用，别把它当文件名删掉
  if (existsSync(out) && statSync(out).isDirectory()) out = join(out, `civil-exam.db.${stamp()}`);
  const parent = dirname(out);
  if (!existsSync(parent)) {
    try {
      mkdirSync(parent, { recursive: true });
    } catch (err) {
      throw new Error(`无法创建输出目录：${parent}\n  ${err.message}`, { cause: err });
    }
  }
  // --gzip 且路径已带 .gz 时，raw 先写临时文件，再把压缩包放到用户指定的那个名字上
  const raw = gzip && out.endsWith('.gz') ? `${out}.raw-${Date.now()}` : out;
  // VACUUM INTO 拒绝写已存在的文件（"output file already exists"），重复打卡同一路径得先清掉旧快照
  rmSync(raw, { force: true });
  // 边读边写：readOnly 连接也能读到 WAL 里的最新内容，VACUUM INTO 会等一致性快照
  const db = new DatabaseSync(APP_DB, { readOnly: true });
  if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') {
    db.close();
    throw new Error('源库 integrity_check 未通过，先排查再迁移（别把坏库搬过去）');
  }
  try {
    db.exec(`VACUUM INTO '${raw.replace(/\\/g, '/').replace(/'/g, "''")}'`);
  } catch (err) {
    db.close();
    rmSync(raw, { force: true });
    throw new Error(`写不出快照：${raw}\n  检查该路径是否可写（U 盘写保护？目录被占用？盘符不存在？）\n  ${err.message}`, { cause: err });
  }
  db.close();

  const snap = new DatabaseSync(raw, { readOnly: true });
  const c = snap.prepare('SELECT (SELECT count(*) FROM questions) q, (SELECT count(*) FROM materials) m,'
    + ' (SELECT count(*) FROM users) u, (SELECT count(*) FROM attempts) a').get();
  snap.close();

  if (gzip) {
    const gz = out.endsWith('.gz') ? out : `${out}.gz`;
    writeFileSync(gz, gzipSync(readFileSync(raw), { level: 6 }));
    // 要的就是那个小文件；130MB 的裸库留在 U 盘上纯属占地方
    if (raw !== gz) rmSync(raw, { force: true });
    console.log(`快照已写出: ${gz}（压缩包）`);
    console.log(`  ${mb(gz)} MB | 题 ${c.q} | 材料 ${c.m} | 账号 ${c.u} | 作答 ${c.a}`);
    return;
  }
  console.log(`快照已写出: ${out}`);
  console.log(`  ${mb(out)} MB | 题 ${c.q} | 材料 ${c.m} | 账号 ${c.u} | 作答 ${c.a}`);
}

const restoreFrom = argOf('restore');
if (restoreFrom) restore(restoreFrom);
else snapshot(argOf('out') ?? join(DATA, `civil-exam.db.bak-snapshot-${Date.now()}`), argv.includes('--gzip'));
