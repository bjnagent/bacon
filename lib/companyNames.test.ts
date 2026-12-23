import { beforeEach, describe, expect, it, vi } from "vitest";

const register = vi.hoisted(() => ({ list: [] as { symbol: string; name: string }[], fail: false }));
vi.mock("./fundamentals", () => ({ companyList: async () => { if (register.fail) throw new Error("down"); return register.list; } }));
import { callCompany, companyNamer } from "./companyNames";

beforeEach(() => {
  register.fail = false;
  register.list = [{ symbol: "FRO", name: "Frontline" }, { symbol: "BRK-B", name: "Berkshire Hathaway" }, { symbol: "HG", name: "Hamilton Insurance" }];
});

describe("companyNamer", () => {
  it("names a company however its ticker is written, and the big funds by what they hold", async () => {
    const name = await companyNamer();
    expect(name("fro")).toBe("Frontline");
    expect(name("BRK.B")).toBe("Berkshire Hathaway");
    expect(name("GDX")).toBe("Gold miners");
  });
  it("won't guess at letters that are also a commodity, or name something that isn't a company", async () => {
    const name = await companyNamer();
    expect(name("HG")).toBeNull();
    expect(name("HG", "Commodity")).toBeNull();
    expect(name("HG", "Equity / Stock")).toBe("Hamilton Insurance");
    expect(name("BTC", "Crypto")).toBeNull();
    expect(name("—")).toBeNull();
    expect(name(null)).toBeNull();
  });
  it("leaves the tickers when the register can't be reached", async () => {
    register.fail = true;
    expect((await companyNamer())("FRO")).toBeNull();
  });
});

describe("callCompany", () => {
  it("goes by what the call was graded on, and leaves property alone", async () => {
    const name = await companyNamer();
    expect(callCompany(name, { instrument: "HG", source: "brief", gradedSymbol: "HG=F" })).toBeNull();
    expect(callCompany(name, { instrument: "Frontline (FRO)", source: "brief", gradedSymbol: "FRO" })).toBe("Frontline");
    expect(callCompany(name, { instrument: "FRO", source: "property" })).toBeNull();
  });
});
