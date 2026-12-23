import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assetLook } from "./assetLook";

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

describe("assetLook", () => {
  it("only uses colours that white reads on (4.5:1)", () => {
    const colours = [...new Set(readFileSync("lib/assetLook.ts", "utf8").match(/#[0-9A-F]{6}/gi)!)];
    expect(colours.length).toBeGreaterThan(80);
    expect(colours.filter((c) => 1.05 / (luminance(c) + 0.05) < 4.5)).toEqual([]);
  });

  it("gives a company its initial, from its name when there is one", () => {
    expect(assetLook("NKE", "Equity / Stock", "Nike")).toEqual({ bg: "#111111", icon: null, text: "N" });
    expect(assetLook("CCJ", "Equity / Stock", "Cameco").text).toBe("C");
    expect(assetLook("0941.HK", "Equity / Stock").text).toBe("0");
  });

  it("looks the same every time for a company it has no colour for", () => {
    expect(assetLook("ZZZZ", "Equity / Stock")).toEqual(assetLook("ZZZZ", "Equity / Stock"));
  });

  it("draws what an asset is when it isn't a company", () => {
    expect(assetLook("CL=F", "Commodity").icon).toBe("oil");
    expect(assetLook("HG=F", "Commodity").icon).toBe("metal");
    expect(assetLook("BTC", "Crypto").icon).toBe("crypto");
    expect(assetLook("USDJPY", "FX / Currency").text).toBe("¥");
  });

  it("gives a home its market's colour, so the two read as a pair", () => {
    expect(assetLook("sg-hdb", "Property", "Our flat")).toEqual({ ...assetLook("sg-hdb", "Property"), icon: "home" });
  });

  it("marks something with nothing tradeable behind it as a theme, not a company", () => {
    expect(assetLook(null, null, "Compliance deadlines")).toMatchObject({ icon: "theme", text: "" });
  });
});
