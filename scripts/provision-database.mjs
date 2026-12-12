// Administrative bootstrap only. Credentials arrive on stdin, never through argv or tracked files.
import { createInterface } from 'node:readline';
import mysql from 'mysql2/promise';
const database = 'smart_practice';
const input = createInterface({ input: process.stdin, terminal: false });
console.log('等待通过标准输入提供数据库连接 JSON（不会回显凭据）。');
const credentials = await new Promise((resolve, reject) => {
  input.once('line', line => { try { resolve(JSON.parse(line)); } catch { reject(new Error('Invalid JSON')); } input.close(); });
  input.once('close', () => reject(new Error('No connection input')));
});
let connection;
try {
  connection = await mysql.createConnection({
    host: credentials.host ?? '127.0.0.1', port: credentials.port ?? 3306,
    user: credentials.user, password: credentials.password,
    connectTimeout: 5000, multipleStatements: false,
  });
  const [rows] = await connection.execute(
    'SELECT SCHEMA_NAME FROM INFORMATION_SCHEMA.SCHEMATA WHERE SCHEMA_NAME = ?', [database],
  );
  if (rows.length) {
    console.log(`连接成功；${database} 已存在，本次未修改该库。继续迁移前必须核实项目归属。`);
  } else {
    await connection.query('CREATE DATABASE `smart_practice` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
    console.log(`连接成功；已创建本项目专用空数据库 ${database}，未修改其他数据库。`);
  }
} catch (error) {
  console.error('数据库验证/创建失败：', error.code ?? 'INPUT_OR_CONNECTION_ERROR');
  process.exitCode = 1;
} finally {
  await connection?.end();
}
