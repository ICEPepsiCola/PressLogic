import { describe, expect, test } from "vitest";
import { formatTime, stageRows } from "../src/format";

describe("formatTime", () => {
  test("没有时间时显示未设置", () => {
    expect(formatTime(null)).toBe("未设置时间");
    expect(formatTime("")).toBe("未设置时间");
  });

  test("解析失败时原样显示用户原话", () => {
    expect(formatTime("提前一天")).toBe("提前一天");
  });

  test("ISO 时间按本地时区格式化", () => {
    const text = formatTime("2027-01-05T01:00:00.000Z");
    expect(text).toContain("1/5");
    expect(text).toMatch(/09:00|9:00/);
  });
});

describe("stageRows", () => {
  test("排队时只有入队是进行中", () => {
    const rows = stageRows("queued", "");
    expect(rows.map((row) => [row.status, row.cls, row.note])).toEqual([
      ["queued", "active", "进行中"],
      ["transcribing", "", "等待中"],
      ["agent_processing", "", "等待中"],
    ]);
  });

  test("转写中时入队已完成", () => {
    const rows = stageRows("transcribing", "");
    expect(rows[0]).toMatchObject({ status: "queued", cls: "done", note: "完成" });
    expect(rows[1]).toMatchObject({ status: "transcribing", cls: "active", note: "进行中" });
  });

  test("完成后各阶段都标完成", () => {
    const rows = stageRows("completed", "");
    expect(rows.every((row) => row.cls === "done" && row.note === "完成")).toBe(true);
  });

  test("失败时追加失败原因", () => {
    const rows = stageRows("failed", "模型超时");
    expect(rows.at(-1)).toEqual({
      status: "failed",
      label: "失败",
      cls: "failed",
      note: "模型超时",
    });
  });
});
