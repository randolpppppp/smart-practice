import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gradeAnswer, gradeBlanks, resolveAnswer } from '../src/index.js';

test('confirmed personal answer takes precedence; draft does not', () => {
  assert.equal(resolveAnswer('A', { value: 'B', confirmed: true }), 'B');
  assert.equal(resolveAnswer('A', { value: 'B', confirmed: false }), 'A');
  assert.equal(gradeAnswer('single', 'B', 'A', { value: 'B', confirmed: true }).status, 'correct');
});
test('single and judgment compare exact answers', () => {
  assert.equal(gradeAnswer('single', 'A', 'B').status, 'incorrect');
  assert.equal(gradeAnswer('judgment', 'true', 'true').status, 'correct');
});
test('multiple choice ignores order but rejects missing, extra and repeated options', () => {
  assert.equal(gradeAnswer('multiple', ['B', 'A'], ['A', 'B']).status, 'correct');
  for (const answer of [['A'], ['A', 'B', 'C'], ['A', 'A']]) {
    assert.equal(gradeAnswer('multiple', answer, ['A', 'B']).status, 'incorrect');
  }
});
test('missing or cleared answers are ungraded, not incorrect', () => {
  assert.equal(gradeAnswer('single', 'A').status, 'ungraded');
  assert.equal(gradeAnswer('single', 'A', 'A', { value: '', confirmed: true }).status, 'ungraded');
});
test('blank grading accepts per-blank alternatives, not fuzzy matching', () => {
  assert.equal(gradeBlanks(['北京', '2'], [['北京', '北京市'], ['2']]).status, 'correct');
  assert.equal(gradeBlanks([' 北京', '2'], [['北京'], ['2']]).status, 'incorrect');
  assert.equal(gradeBlanks(['北京'], [['北京'], ['2']]).status, 'incorrect');
  assert.equal(gradeBlanks(['北京'], [[]]).status, 'ungraded');
});
test('essay never silently falls back to exact automatic grading', () => {
  assert.equal(gradeAnswer('essay', '我的回答', '参考要点').status, 'ungraded');
});
