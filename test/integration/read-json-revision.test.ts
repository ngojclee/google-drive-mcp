import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { authorized } from '../../src/connector/policy.js';
import { setupTestServer, callTool, type TestContext } from '../helpers/setup-server.js';

process.env.GOOGLE_DRIVE_MCP_API_TIMEOUT = '100';
process.env.GOOGLE_DRIVE_MCP_RETRY_MAX = '0';

describe('readJsonRevision', () => {
  let ctx: TestContext;
  const body = Buffer.from('{"name":"test","items":[1,2,3]}', 'utf8');
  const sha = createHash('sha256').update(body).digest('hex');
  const metadata = {
    id: 'revision-1',
    mimeType: 'application/json',
    size: String(body.length),
    modifiedTime: '2026-08-29T10:13:09.346Z',
    md5Checksum: createHash('md5').update(body).digest('hex'),
    originalFilename: 'unified_map.json',
    lastModifyingUser: { displayName: 'Test Author' },
  };
  const args = { fileId: 'file-1', revisionId: 'revision-1' };

  before(async () => { ctx = await setupTestServer(); });
  after(async () => { await ctx.cleanup(); });
  beforeEach(() => {
    ctx.mocks.drive.tracker.reset();
    ctx.mocks.drive.service.revisions.get._setImpl(async (request: any) => ({
      data: request.alt === 'media' ? Readable.from([body]) : metadata,
    }));
  });
  afterEach(() => { ctx.mocks.drive.service.revisions.get._resetImpl(); });

  it('returns verifiable bounded chunks of the same exact revision', async () => {
    const first = await callTool(ctx.client, 'readJsonRevision', { ...args, length: 10 });
    assert.equal(first.isError, false);
    const a = JSON.parse(first.content[0].text!);
    assert.equal(a.sha256, sha);
    assert.equal(a.byteLength, body.length);
    assert.equal(a.modifiedTime, metadata.modifiedTime);
    assert.equal(a.nextOffset, 10);
    const second = await callTool(ctx.client, 'readJsonRevision', {
      ...args, offset: a.nextOffset, expectedSha256: a.sha256,
    });
    assert.equal(second.isError, false);
    const b = JSON.parse(second.content[0].text!);
    assert.equal(b.nextOffset, null);
    assert.deepEqual(Buffer.concat([
      Buffer.from(a.contentBase64, 'base64'),
      Buffer.from(b.contentBase64, 'base64'),
    ]), body);
    const calls = ctx.mocks.drive.tracker.getCalls('revisions.get');
    assert.equal(calls.length, 4);
    assert.ok(calls.every((call) => call.args[0].fileId === args.fileId
      && call.args[0].revisionId === args.revisionId));
    assert.equal(ctx.mocks.drive.tracker.getCalls('files.update').length, 0);
    assert.equal(ctx.mocks.drive.tracker.getCalls('files.create').length, 0);
  });

  it('requires the first full hash for subsequent chunks', async () => {
    const res = await callTool(ctx.client, 'readJsonRevision', { ...args, offset: 1 });
    assert.equal(res.isError, true);
    assert.equal(ctx.mocks.drive.tracker.getCalls('revisions.get').length, 0);
  });

  it('rejects a changed hash without returning any content', async () => {
    const res = await callTool(ctx.client, 'readJsonRevision', {
      ...args, offset: 1, expectedSha256: '0'.repeat(64),
    });
    assert.equal(res.isError, true);
    assert.ok(!res.content[0].text!.includes('contentBase64'));
  });

  it('detects changed bytes across independently fetched chunks', async () => {
    let mediaReads = 0;
    ctx.mocks.drive.service.revisions.get._setImpl(async (request: any) => {
      if (request.alt !== 'media') return { data: { ...metadata, md5Checksum: null } };
      mediaReads++;
      return { data: Readable.from([mediaReads === 1 ? body : Buffer.alloc(body.length, 0x20)]) };
    });
    const first = await callTool(ctx.client, 'readJsonRevision', { ...args, length: 5 });
    assert.equal(first.isError, false);
    const a = JSON.parse(first.content[0].text!);
    const second = await callTool(ctx.client, 'readJsonRevision', {
      ...args, offset: a.nextOffset, expectedSha256: a.sha256,
    });
    assert.equal(second.isError, true);
    assert.ok(!second.content[0].text!.includes('contentBase64'));
  });

  it('rejects partial media and checksum mismatches', async () => {
    ctx.mocks.drive.service.revisions.get._setImpl(async (request: any) => ({
      data: request.alt === 'media' ? Readable.from([body.subarray(0, -1)]) : metadata,
    }));
    let res = await callTool(ctx.client, 'readJsonRevision', args);
    assert.equal(res.isError, true);
    assert.ok(!res.content[0].text!.includes('contentBase64'));
    ctx.mocks.drive.service.revisions.get._setImpl(async (request: any) => ({
      data: request.alt === 'media' ? Readable.from([body]) : { ...metadata, md5Checksum: '0'.repeat(32) },
    }));
    res = await callTool(ctx.client, 'readJsonRevision', args);
    assert.equal(res.isError, true);
  });

  it('rejects media larger than its declared size', async () => {
    ctx.mocks.drive.service.revisions.get._setImpl(async (request: any) => ({
      data: request.alt === 'media' ? Readable.from([Buffer.concat([body, body])]) : metadata,
    }));
    const res = await callTool(ctx.client, 'readJsonRevision', args);
    assert.equal(res.isError, true);
    assert.ok(!res.content[0].text!.includes('contentBase64'));
  });

  it('rejects non-JSON, mismatched IDs, and missing provenance metadata', async () => {
    for (const change of [
      { mimeType: 'application/vnd.google-apps.document' },
      { id: 'different' },
      { size: null },
      { modifiedTime: null },
    ]) {
      ctx.mocks.drive.service.revisions.get._setImpl(async () => ({ data: { ...metadata, ...change } }));
      const res = await callTool(ctx.client, 'readJsonRevision', args);
      assert.equal(res.isError, true);
    }
  });

  it('rejects oversize content and out-of-range chunks before media read', async () => {
    ctx.mocks.drive.service.revisions.get._setImpl(async () => ({
      data: { ...metadata, size: String(8 * 1024 * 1024 + 1) },
    }));
    let res = await callTool(ctx.client, 'readJsonRevision', args);
    assert.equal(res.isError, true);
    assert.equal(ctx.mocks.drive.tracker.getCalls('revisions.get').length, 1);
    res = await callTool(ctx.client, 'readJsonRevision', { ...args, length: 65537 });
    assert.equal(res.isError, true);
  });

  it('fails closed when revision access fails', async () => {
    ctx.mocks.drive.service.revisions.get._setImpl(async () => { throw new Error('unavailable'); });
    const res = await callTool(ctx.client, 'readJsonRevision', args);
    assert.equal(res.isError, true);
    assert.ok(!res.content[0].text!.includes('contentBase64'));
  });

  it('times out and destroys a stalled media stream without returning bytes', async () => {
    let stream: Readable | undefined;
    ctx.mocks.drive.service.revisions.get._setImpl(async (request: any) => {
      if (request.alt !== 'media') return { data: metadata };
      stream = new Readable({ read() {} });
      return { data: stream };
    });
    const res = await callTool(ctx.client, 'readJsonRevision', args);
    assert.equal(res.isError, true);
    assert.ok(!res.content[0].text!.includes('contentBase64'));
    assert.equal(stream?.destroyed, true);
  });

  it('is allowed only with workspace:read and rejects caller account overrides in Business connector policy', () => {
    assert.equal(authorized('readJsonRevision', ['workspace:read'], args), true);
    assert.equal(authorized('readJsonRevision', ['gmail:read'], args), false);
    assert.equal(authorized('readJsonRevision', ['workspace:read'], { ...args, account: 'other' }), false);
  });
});
