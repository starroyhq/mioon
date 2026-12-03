import assert from 'node:assert/strict';
import {closeSync, fstatSync, lstatSync, openSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import type {ProjectStore} from '../../packages/business/src/project-file/store.ts';
import {outputFileIdentity, sameOutputIdentity} from '../../packages/business/src/project-output-owner.ts';
import {projectOutputPublicationReceiptSchema, type ProjectOutputPublicationProof} from '../../packages/contracts/src/project-output-publication.ts';

/** Seed the v0.5.0 receipt at the private-intent boundary. Its target identity
 * is the empty file, while the public name has the bytes left by the copy. */
export function leaveLegacyPublication(store: ProjectStore, proof: ProjectOutputPublicationProof, bytes: Buffer) {
  const receiptFile = path.join(store.tempDir, 'publications', `${proof.publicationId}.json`);
  const readReceipt = () => projectOutputPublicationReceiptSchema.parse(JSON.parse(readFileSync(receiptFile, 'utf8')));
  const intent = readReceipt();
  assert.equal(intent.phase, 'intent');
  assert.equal(intent.targetIdentity, null);
  assert.deepEqual(intent.proof, proof);
  const target = path.join(store.projectDir, proof.relativePath);
  const fd = openSync(target, 'wx');
  let empty: ReturnType<typeof outputFileIdentity>;
  try {
    empty = outputFileIdentity(fstatSync(fd, {bigint: true}));
    writeFileSync(fd, bytes);
  } finally {closeSync(fd);}
  const identity = outputFileIdentity(lstatSync(target, {bigint: true}));
  // Some drivers keep the assigned value even after close. Inject the exact
  // stale-identity condition on those drivers instead of making it timing-based.
  const targetIdentity = sameOutputIdentity(empty, identity) ? {...empty, ino: String(BigInt(identity.ino) - 1n)} : empty;
  const legacy = {...intent, targetIdentity, mode: 'copy', phase: 'copying'};
  writeFileSync(receiptFile, JSON.stringify(legacy));
  const stageFile = path.join(store.tempDir, intent.stageRelativePath);
  const assertOriginalFile = () => {
    assert.deepEqual(outputFileIdentity(lstatSync(target, {bigint: true})), identity);
    assert.deepEqual(readFileSync(target), bytes);
  };
  const assertRetained = () => {
    assert.deepEqual(readReceipt(), legacy);
    assertOriginalFile();
  };
  assertRetained();
  return {target, receiptFile, stageFile, assertOriginalFile, assertRetained};
}
