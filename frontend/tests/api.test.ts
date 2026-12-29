import { afterEach, describe, expect, test, vi } from "vitest";
import { api, ApiRequestError, errorMessage } from "../src/api";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("api", () => {
  test("成功时返回 JSON，并带上 cookie", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ user: { id: "u1" } }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(api("/api/me")).resolves.toEqual({ user: { id: "u1" } });
    expect(fetchMock).toHaveBeenCalledWith("/api/me", {
      method: "GET",
      headers: undefined,
      body: undefined,
      credentials: "include",
    });
  });

  test("有 body 时按 JSON 提交", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ sent: true }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await api("/api/auth/code", { method: "POST", body: { account: "ui@example.com" } });
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ account: "ui@example.com" }),
      credentials: "include",
    });
  });

  test("失败时带上服务端错误、额度和重试信息", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 409,
        json: async () => ({
          error: "这条处理上次失败了，可以直接重试它",
          quota: { remaining: 3 },
          details: { retryable: true, jobId: "job_1" },
        }),
      })
    );

    try {
      await api("/api/process", { method: "POST", body: { text: "hello" } });
      throw new Error("应该失败");
    } catch (error) {
      expect(error).toBeInstanceOf(ApiRequestError);
      const apiError = error as ApiRequestError;
      expect(apiError.message).toBe("这条处理上次失败了，可以直接重试它");
      expect(apiError.quota).toEqual({ remaining: 3 });
      expect(apiError.details).toEqual({ retryable: true, jobId: "job_1" });
    }
  });

  test("响应不是 JSON 时给出状态码", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        json: async () => {
          throw new Error("invalid json");
        },
      })
    );

    await expect(api("/api/me")).rejects.toMatchObject({
      name: "ApiRequestError",
      message: "请求失败 (502)",
    });
  });
});

describe("errorMessage", () => {
  test("普通异常取出 message，其他值给默认文案", () => {
    expect(errorMessage(new Error("请先登录"))).toBe("请先登录");
    expect(errorMessage("boom")).toBe("请求失败");
  });
});
