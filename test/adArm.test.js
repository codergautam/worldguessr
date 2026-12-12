import { describe, it, expect, beforeEach, vi } from "vitest";

const DESKTOP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0";
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile";

function setup({ tz, ua, touch = 0, stored = null, random = 0.1 }) {
  const store = new Map(stored ? [["wg_ad_arm", stored]] : []);
  vi.stubGlobal("localStorage", {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  });
  vi.stubGlobal("navigator", { userAgent: ua, maxTouchPoints: touch });
  const gtag = vi.fn();
  vi.stubGlobal("window", { gtag });
  vi.spyOn(Intl, "DateTimeFormat").mockReturnValue({ resolvedOptions: () => ({ timeZone: tz }) });
  vi.spyOn(Math, "random").mockReturnValue(random);
  return { store, gtag };
}

async function freshArm() {
  vi.resetModules();
  vi.doMock("../components/utils/playwire", () => ({ loadRampScript: vi.fn(), preloadRampScript: vi.fn() }));
  return (await import("../components/utils/adArm")).getAdArm();
}

describe("getAdArm", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("splits US desktop players and remembers the arm", async () => {
    const { store, gtag } = setup({ tz: "America/Chicago", ua: DESKTOP_UA, random: 0.1 });
    expect(await freshArm()).toBe("infolinks");
    expect(store.get("wg_ad_arm")).toBe("infolinks");
    expect(gtag).toHaveBeenCalledWith("set", "user_properties", { ad_arm: "infolinks" });
    setup({ tz: "America/Chicago", ua: DESKTOP_UA, random: 0.9 });
    expect(await freshArm()).toBe("playwire");
  });

  it("covers zone families like Indiana", async () => {
    setup({ tz: "America/Indiana/Indianapolis", ua: DESKTOP_UA });
    expect(await freshArm()).toBe("infolinks");
  });

  it("keeps everyone else on Playwire without assigning", async () => {
    for (const c of [
      { tz: "America/Toronto", ua: DESKTOP_UA },
      { tz: "Europe/London", ua: DESKTOP_UA },
      { tz: "America/New_York", ua: IPHONE_UA },
      { tz: "America/New_York", ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", touch: 5 },
    ]) {
      const { store, gtag } = setup(c);
      expect(await freshArm()).toBe("playwire");
      expect(store.has("wg_ad_arm")).toBe(false);
      expect(gtag).not.toHaveBeenCalled();
    }
  });

  it("keeps a stored arm", async () => {
    setup({ tz: "Europe/London", ua: DESKTOP_UA, stored: "infolinks" });
    expect(await freshArm()).toBe("infolinks");
  });

  it("starts the ad stack only once the gate is open and a slot exists", async () => {
    setup({ tz: "Europe/London", ua: DESKTOP_UA });
    vi.resetModules();
    const loadRampScript = vi.fn();
    const preloadRampScript = vi.fn();
    vi.doMock("../components/utils/playwire", () => ({ loadRampScript, preloadRampScript }));
    const { loadAdStack, preloadAdStack, noteAdSlot } = await import("../components/utils/adArm");

    preloadAdStack();
    loadAdStack();
    expect(preloadRampScript).not.toHaveBeenCalled();
    expect(loadRampScript).not.toHaveBeenCalled();

    noteAdSlot();
    expect(loadRampScript).toHaveBeenCalledOnce();
    noteAdSlot();
    expect(loadRampScript).toHaveBeenCalledOnce();
  });

  it("waits for the gate when the slot comes first", async () => {
    setup({ tz: "Europe/London", ua: DESKTOP_UA });
    vi.resetModules();
    const loadRampScript = vi.fn();
    const preloadRampScript = vi.fn();
    vi.doMock("../components/utils/playwire", () => ({ loadRampScript, preloadRampScript }));
    const { loadAdStack, preloadAdStack, noteAdSlot } = await import("../components/utils/adArm");

    noteAdSlot();
    expect(loadRampScript).not.toHaveBeenCalled();
    preloadAdStack();
    expect(preloadRampScript).toHaveBeenCalledOnce();
    loadAdStack();
    expect(loadRampScript).toHaveBeenCalledOnce();
  });
});
