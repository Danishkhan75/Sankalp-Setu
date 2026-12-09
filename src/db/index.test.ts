import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveSqlSslConfig } from './index.ts';

test('SQL SSL defaults to disabled for local PostgreSQL and Unix sockets', () => {
  assert.equal(resolveSqlSslConfig('localhost'), false);
  assert.equal(resolveSqlSslConfig('127.0.0.1'), false);
  assert.equal(resolveSqlSslConfig('::1'), false);
  assert.equal(resolveSqlSslConfig('/cloudsql/project:region:instance'), false);
});

test('SQL SSL stays enabled for remote hosts and can be explicitly overridden', () => {
  assert.deepEqual(resolveSqlSslConfig('db.example.test'), {
    rejectUnauthorized: false,
  });
  assert.equal(resolveSqlSslConfig('db.example.test', 'false'), false);
  assert.deepEqual(resolveSqlSslConfig('localhost', 'true'), {
    rejectUnauthorized: false,
  });
});

test('SQL SSL rejects unsupported configuration values', () => {
  assert.throws(() => resolveSqlSslConfig('localhost', 'off'), {
    message: 'SQL_SSL must be set to true or false.',
  });
});
