import test from "node:test";
import assert from "node:assert/strict";
import { normalizeUtterance } from "../src/core/validate.js";

test("界面示例两侧的引号和多余空白会被拿掉", () => {
  assert.equal(normalizeUtterance("「 明天下午三点交房租 」"), "明天下午三点交房租");
  assert.equal(normalizeUtterance("明天下午三点交房租」"), "明天下午三点交房租");
  assert.equal(normalizeUtterance("  明天下午三点交房租  "), "明天下午三点交房租");
});

test("句子中间的引号保持不动", () => {
  assert.equal(normalizeUtterance("跟张总说「报价按上次」"), "跟张总说「报价按上次」");
});
